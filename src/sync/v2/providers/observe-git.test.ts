/**
 * git 观测测试（Wave 7）—— 真裸仓，零网络。
 *
 * 三条判据：三态读数（ok / missing / unparsable+sealed-unreadable）、密文下 objects 仍可信、
 * 能力位如实（git 没有对象级条件写）。另加两条**过程性证据**：
 *   1. `remote.origin.url` 就是本地裸仓路径（所以整条链没有出网）；
 *   2. 跑完把临时目录删干净，`existsSync` 为 false —— 不在磁盘上留垃圾。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInMemoryGitHub } from '../../../../tests/helpers/in-memory-git.ts';
import { openWithKey, sealWithKey } from '../security/sealed-blob.ts';
import { createGitObserver, gitObserverCapabilities } from './observe-git.ts';

const memGit = createInMemoryGitHub();

function git(args: readonly string[], cwd?: string): { code: number; stdout: string; stderr: string } {
  const res = { code: 0, stdout: '', stderr: '' };
  try {
    res.stdout = memGit.gitSync(cwd ?? process.cwd(), [...args]);
  } catch (err) {
    res.code = 1;
    res.stderr = err instanceof Error ? err.message : String(err);
  }
  return res;
}

function manifestJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: 'dsh-sync-manifest',
    schemaVersion: 2,
    groupId: 'group-golden',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'git:origin',
    objects: {},
    tombstones: {},
    sections: {},
    capabilitiesUsed: [],
    ...overrides,
  });
}

interface Fixture {
  readonly base: string;
  readonly bare: string;
  readonly work: string;
}

/** 造一个「工作副本 + 本地裸仓远端」的夹具；`files` 写进对象根。 */
function makeFixture(files: Record<string, string>, options: { push?: boolean } = {}): Fixture {
  const base = mkdtempSync(join(tmpdir(), 'dsh-cm-observe-git-'));
  const bare = join(base, 'remote.git');
  const work = join(base, 'work');
  assert.equal(git(['init', '--bare', bare]).code, 0);
  assert.equal(git(['init', '-b', 'main', work]).code, 0);
  git(['config', 'user.email', 'obs@test.local'], work);
  git(['config', 'user.name', 'observe test'], work);
  assert.equal(git(['remote', 'add', 'origin', bare], work).code, 0);

  const objectsRoot = join(work, 'objects');
  mkdirSync(objectsRoot, { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(objectsRoot, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, body, 'utf8');
  }
  if (options.push !== false) {
    assert.equal(git(['add', '-A'], work).code, 0);
    assert.equal(git(['commit', '-m', 'seed'], work).code, 0);
    assert.equal(git(['push', 'origin', 'HEAD:main'], work).code, 0);
  }
  return { base, bare, work };
}

function cleanup(fixture: Fixture): void {
  rmSync(fixture.base, { recursive: true, force: true });
  assert.equal(existsSync(fixture.base), false, 'temp fixture must be gone after the test');
}

test('ok：清单可解，objects 是对象根下的真实对象（且不含清单自身）', async (t) => {
  const fixture = makeFixture({
    'manifest.json': manifestJson(),
    'a.json': '{"a":1}',
    'b.json': '{"b":2}',
  });
  t.after(() => cleanup(fixture));

  const observation = await createGitObserver({ workdir: fixture.work, exec: memGit.exec, execBytes: memGit.execBytes }).observe();

  assert.equal(observation.status, 'ok');
  assert.equal(observation.manifest?.generation, 1);
  assert.deepEqual(observation.objects?.map((ref) => ref.key), ['a.json', 'b.json']);

  // 零外网证据：origin 指向本地裸仓，且这次 commit 真的在里面。
  const url = git(['remote', 'get-url', 'origin'], fixture.work);
  assert.equal(url.stdout.trim(), fixture.bare);
  const head = git(['--git-dir', fixture.bare, 'rev-parse', 'main']);
  assert.match(head.stdout.trim(), /^[0-9a-f]{40}$/, 'bare repo must carry the pushed commit');
});

test('missing：远端没有清单 → not-found（对象清单照给，它是真的）', async (t) => {
  const fixture = makeFixture({ 'keep.txt': 'no manifest here' });
  t.after(() => cleanup(fixture));

  const observation = await createGitObserver({ workdir: fixture.work, exec: memGit.exec, execBytes: memGit.execBytes }).observe();

  assert.equal(observation.status, 'missing');
  assert.equal(observation.reason, 'not-found');
  assert.equal(observation.manifest, undefined);
  assert.deepEqual(observation.objects?.map((ref) => ref.key), ['keep.txt']);
});

test('unparsable：清单在但解不开 → corrupt，objects 仍可用', async (t) => {
  const fixture = makeFixture({ 'manifest.json': '{"schema":"dsh-sync-manifest","schemaVersion":9}', 'a.json': '{"a":1}' });
  t.after(() => cleanup(fixture));

  const observation = await createGitObserver({ workdir: fixture.work, exec: memGit.exec, execBytes: memGit.execBytes }).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'unparsable');
  assert.equal(observation.manifest, undefined);
  assert.deepEqual(observation.objects?.map((ref) => ref.key), ['a.json']);
});

test('sealed-unreadable：密文清单 + 没有解密能力 → corrupt，objects 仍可用（ADV-15）', async (t) => {
  const sealed = sealWithKey(
    new Uint8Array(32).fill(7),
    { keyId: 'k1', keyVersion: 1 },
    new TextEncoder().encode(manifestJson()),
    'manifest.json',
  );
  const fixture = makeFixture({ 'manifest.json': JSON.stringify(sealed), 'a.json': '{"a":1}', 'b.json': '{"b":2}' });
  t.after(() => cleanup(fixture));

  const observation = await createGitObserver({ workdir: fixture.work, exec: memGit.exec, execBytes: memGit.execBytes }).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'sealed-unreadable');
  assert.equal(observation.manifest, undefined);
  assert.equal(observation.objects?.length, 2, 'ciphertext objects stay trustworthy even when sealed');
});

test('sealed + 正确密钥 → ok（同一份密文不是「永远读不出」）', async (t) => {
  const key = new Uint8Array(32).fill(7);
  const sealed = sealWithKey(
    key,
    { keyId: 'k1', keyVersion: 1 },
    new TextEncoder().encode(manifestJson()),
    'manifest.json',
  );
  const fixture = makeFixture({ 'manifest.json': JSON.stringify(sealed), 'a.json': '{"a":1}' });
  t.after(() => cleanup(fixture));

  const observation = await createGitObserver({
    workdir: fixture.work,
    exec: memGit.exec,
    execBytes: memGit.execBytes,
    openSealed: async (blob) => openWithKey(key, blob),
  }).observe();

  assert.equal(observation.status, 'ok');
  assert.equal(observation.manifest?.groupId, 'group-golden');

  // 错密钥必须是 sealed-unreadable，而不是 ok 或 missing。
  const wrong = await createGitObserver({
    workdir: fixture.work,
    exec: memGit.exec,
    execBytes: memGit.execBytes,
    openSealed: async (blob) => openWithKey(new Uint8Array(32).fill(9), blob),
  }).observe();
  assert.equal(wrong.status, 'corrupt');
  assert.equal(wrong.reason, 'sealed-unreadable');
});

test('能力位如实：git 没有对象级条件写', () => {
  const fixture = makeFixture({ 'manifest.json': manifestJson() });
  try {
    const observer = createGitObserver({ workdir: fixture.work, exec: memGit.exec, execBytes: memGit.execBytes });
    assert.deepEqual(observer.capabilities(), gitObserverCapabilities());
    assert.ok(!observer.capabilities().includes('conditional-write'), 'git CAS is at branch-ref level, not object level');
    assert.ok(!observer.capabilities().includes('write'), 'observation capabilities exclude write/delete');
  } finally {
    cleanup(fixture);
  }
});
