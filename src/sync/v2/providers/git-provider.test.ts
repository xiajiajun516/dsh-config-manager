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
import { classifyError } from '../coordinator/errors.ts';
import { resetWorkdirLockChainsForTest, workdirLockPath } from '../../../utils/workdir-lock.ts';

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

/* -------------------------------------------------- SYNC-BUSY-02：等锁超时不许落 permanent */

/** 写一把「活进程持有」的新鲜锁，让 provider 的短超时立刻失败。 */
async function holdLockForTest(workdir: string): Promise<string> {
  const lockPath = workdirLockPath(workdir);
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, workDir: workdir }));
  return lockPath;
}

test('SYNC-BUSY-02-01 锁超时 → 可重试 + code=workdir-busy（classifyError 判 transient，不是 permanent）', async () => {
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-busy-'));
  let lockPath = '';
  try {
    lockPath = await holdLockForTest(workdir);
    // timeoutMs 压到 30ms：等待语义不变，只是别让单测等满 120s。
    const p = new GitProvider({ workdir, remote: '', id: 'git:test', timeoutMs: 30 });
    const error = await p.connect().then(() => null, (e: unknown) => e);

    assert.ok(error !== null, '持锁时必须失败，不能悄悄跑起来');
    assert.ok(isSyncTransportError(error), '必须转成 v2 传输层错误，而不是裸抛 WorkdirLockError');
    assert.equal(error.code, 'workdir-busy', 'code 必须保留：客户端 isWorkdirBusyError 与 /diff detail 靠它');
    assert.equal(error.kind, 'timeout', '映射到既有档位 timeout（不新造 kind）');
    assert.equal(error.retryable, true);
    assert.match(error.message, /workdir-busy/, 'message 也写明：/diff 折错误时可能只留 message');

    const failure = classifyError(error);
    assert.equal(failure.class, 'transient', '等锁超时是可重试的时间问题，不是配置错误');
    assert.equal(failure.retryable, true, '必须给 /run 重试机会');
    assert.notEqual(failure.class, 'permanent', '绝不能被归成永久失败');
  } finally {
    if (lockPath !== '') await rm(lockPath, { force: true });
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});

test('SYNC-BUSY-02-02 非锁错误原样抛：不许把所有失败都说成可重试', async () => {
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-busy-'));
  try {
    // 假 exec 第一条 git 命令就抛普通错误：withLock 只拦 WorkdirLockError，其余必须原样上行。
    const p = new GitProvider({
      workdir,
      remote: '',
      id: 'git:test',
      exec: async () => { throw new Error('boom-not-a-lock'); },
    });
    const error = await p.connect().then(() => null, (e: unknown) => e);
    assert.ok(error !== null);
    assert.equal((error as { code?: unknown }).code, undefined, '不许被包成 workdir-busy');
    assert.match(String((error as Error).message), /boom-not-a-lock/);
    // 对照：同一条普通错误仍按既有分类走（不因为本卡把未知错误洗成可重试）。
    assert.equal(classifyError(error).class, 'permanent', '未知错误照旧 permanent');
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
});

test('Phase 1.1：isolatedBranch 创建孤立分支 dsh-sync-v2，不污染原 v1 分支根目录', async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFile } = await import('node:fs/promises');
  const { GIT_V2_DEFAULT_BRANCH } = await import('./git-provider.ts');
  const workdir = await mkdtemp(join(tmpdir(), 'dsh-v2-isolated-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: workdir, stdio: 'ignore' });
    await writeFile(join(workdir, 'v1-snapshot.txt'), 'v1-data', 'utf8');
    execFileSync('git', ['add', 'v1-snapshot.txt'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'v1 commit'], { cwd: workdir, stdio: 'ignore' });

    const p = new GitProvider({
      workdir,
      remote: '',
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:isolated',
    });
    await p.connect();
    await p.write('manifest.json', new TextEncoder().encode('{"ok":true}'));

    const currentBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: workdir, encoding: 'utf8' }).trim();
    assert.equal(currentBranch, GIT_V2_DEFAULT_BRANCH);

    const v2Files = execFileSync('git', ['ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH], { cwd: workdir, encoding: 'utf8' })
      .trim().split('\n').filter(Boolean);
    assert.deepEqual(v2Files, ['objects/manifest.json'], 'v2 孤立分支只含 objects/，不携带 v1 分支文件');

    const mainFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', 'main'], { cwd: workdir, encoding: 'utf8' })
      .trim().split('\n').filter(Boolean);
    assert.deepEqual(mainFiles, ['v1-snapshot.txt'], 'v1 main 分支完全未被 objects/ 污染');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});

test('BUG-26：git push 失败时回滚未推送的本地提交，防止工作副本残留脏对象', async () => {
  const { execFileSync } = await import('node:child_process');
  const workdir = await mkdtemp(join(tmpdir(), 'dcm-git-push-fail-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: workdir, stdio: 'ignore' });
    // 先有一个初始提交 + 指向不存在的远端（push 必失败）
    execFileSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: workdir, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', join(workdir, 'nonexistent-bare.git')], { cwd: workdir, stdio: 'ignore' });
    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workdir, encoding: 'utf8' }).trim();

    const p = new GitProvider({ workdir, remote: 'origin', branch: 'main', id: 'git:push-fail' });
    await assert.rejects(() => p.write('settings/a.json', new TextEncoder().encode('{"a":1}')));

    const headAfter = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workdir, encoding: 'utf8' }).trim();
    assert.equal(headAfter, headBefore, 'push 失败后 HEAD 必须回滚到 push 前');
    await assert.rejects(
      () => p.read({ key: 'settings/a.json' }),
      'push 失败的对象绝不能留在工作副本被误读成远端已存在',
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(workdir, { recursive: true, force: true });
  }
});
