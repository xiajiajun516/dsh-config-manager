/**
 * git provider 测试（WS-C）。
 *
 * 用**真实 git 仓库**跑，不打桩 git 命令：`defaultGitExec` 本来就有超时与进程树 kill，
 * 用假执行器反而测不到「落盘 → add → commit → 版本」这条真实链路。
 *
 * 钉三件事：
 *   1. 能力如实：git 的 CAS 在分支 ref 级，不是对象级 ⇒ 不声明 conditional-write；
 *   2. R-03 三态 list：对象根不存在 = missing、子目录不存在 = ok([])、根是个文件 = corrupt；
 *   3. 版本是真的：`getVersion` 返回该路径最后一次提交的 40 位 sha，且与 `write` 返回来的一致。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import { GitProvider } from './git-provider.ts';
import { hashBytes } from '../core/handlers/conflict.ts';

/** 建一个空的 git 工作副本。 */
async function makeRepo(): Promise<string> {
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-git-'));
  await defaultGitExec('git', ['init', '-q'], { cwd: workdir });
  await defaultGitExec('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], {
    cwd: workdir,
  });
  return workdir;
}

function provider(workdir: string): GitProvider {
  return new GitProvider({ workdir, remote: '', id: 'git:test' });
}

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

test('能力如实：声明 5 项、不声明 conditional-write，条件删除被拒', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    assert.deepEqual([...p.capabilities].sort(), ['delete', 'list', 'object-version', 'read', 'write']);
    await assert.rejects(p.remove('objects/a.json', { ifMatch: 'v1' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'protocol');
      assert.equal(err.code, 'provider-unsupported');
      return true;
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('R-03 三态 list：对象根不存在 = missing；前缀子目录不存在 = ok([])（确知为空）', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    const outcome = await p.listDetailed('');
    assert.equal(outcome.kind, 'missing');
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-missing');
      return true;
    });

    await p.write('objects/a.json', enc('{"a":1}'));
    const empty = await p.listDetailed('nonexistent-prefix/');
    assert.equal(empty.kind, 'ok', '根在、子目录不在 = 确知为空，不是 missing');
    if (empty.kind === 'ok') assert.deepEqual(empty.objects, []);
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('R-03 三态 list：对象根是个文件 = corrupt，绝不报成空', async () => {
  const workdir = await makeRepo();
  try {
    await writeFile(join(workdir, 'objects'), 'not a directory');
    const p = provider(workdir);
    const outcome = await p.listDetailed('');
    assert.equal(outcome.kind, 'corrupt');
    if (outcome.kind === 'corrupt') assert.equal(outcome.reason, 'objects-root-not-directory');
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-corrupt');
      return true;
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('写入 → 提交 → 版本：返回 40 位 sha，getVersion 一致，read 往返一致', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    const body = enc('{"manifest":true}');
    const ref = await p.write('objects/manifest.json', body);
    assert.equal(ref.key, 'objects/manifest.json');
    assert.equal(ref.size, body.byteLength);
    assert.match(ref.version ?? '', /^[0-9a-f]{40}$/u, '版本必须是真实提交 sha');

    assert.equal(await p.getVersion('objects/manifest.json'), ref.version);
    assert.deepEqual(await p.read(ref), body);

    const listed = await p.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') {
      assert.deepEqual(listed.objects.map((o) => o.key), ['objects/manifest.json']);
      assert.equal(listed.objects[0]?.size, body.byteLength);
    }

    assert.equal(await p.checkIntegrity(ref, hashBytes(body)), 'ok');
    assert.equal(await p.checkIntegrity(ref, hashBytes(enc('other'))), 'mismatch');
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('删除幂等：不存在的 key 直接返回；存在则提交删除后不再出现在列表', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    await p.remove('objects/never-existed.json');
    await p.write('objects/a.json', enc('x'));
    await p.remove('objects/a.json');
    const listed = await p.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') assert.deepEqual(listed.objects, []);
    assert.equal(await p.getVersion('objects/a.json'), undefined);
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('自检与取消：test() 在真仓库返回 ok；已取消的 signal 立刻失败', async () => {
  const workdir = await makeRepo();
  try {
    const p = provider(workdir);
    const probe = await p.test();
    assert.equal(probe.ok, true);

    const controller = new AbortController();
    controller.abort();
    p.setSignal(controller.signal);
    await assert.rejects(p.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'provider-aborted');
      return true;
    });
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});
