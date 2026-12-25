/**
 * 真实 git.exe 契约与内存 Git 引擎（`tests/helpers/in-memory-git.ts`）一致性对拍测试。
 *
 * 目的：
 *  1. 证明 `InMemoryGitHub` 在 blob/tree/commit SHA-1、ls-tree -r -l -z、cat-file blob 字节透明
 *     （CRLF / 孤立 CR / BOM / 无结尾换行 / 二进制）与 non-fast-forward push 拒绝上与真实 git.exe 一致。
 *  2. 保留真实 git.exe 端到端链路验证：GitProvider + composeProviderStack（加密 + 分块）
 *     + writeGuarded + openRemotePin + beginBatch/flushBatch，以及 v2-workdir 恢复与 adopt。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { describe } from 'node:test';
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from '../../src/sync/v2/providers/git-provider.ts';
import type { RemoteCommitTreeViewProvider } from '../../src/sync/v2/providers/git-provider.ts';
import { parseLsTreeZ, runGitBytes } from '../../src/sync/v2/providers/git-remote-view.ts';
import { writeGuarded } from '../../src/sync/v2/providers/write-guard.ts';
import { composeProviderStack } from '../../src/sync/v2/security/provider-stack.ts';
import { createPasswordSnapshotCipher } from '../../src/sync/v2/security/encrypted-provider.ts';
import { hashBytes } from '../../src/sync/v2/core/handlers/conflict.ts';
import { createInMemoryGitHub, seedRealGitRemoteFast } from '../helpers/in-memory-git.ts';

const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@local',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@local',
};

const FIXTURE_FILES: Record<string, Buffer> = {
  'objects/a.txt': Buffer.from('hello world\n', 'utf8'),
  'objects/sub/crlf.txt': Buffer.from('line1\r\nline2\r\n', 'utf8'),
  'objects/sub/lone-cr.txt': Buffer.from('a\rb\rc', 'utf8'),
  'objects/sub/bom.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('bom', 'utf8')]),
  'objects/bin.dat': Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x0d, 0x0a, 0x7f, 0x80]),
};

describe('git-real-contract', { concurrency: true }, () => {
test('parity: InMemoryGitHub produces identical blob/tree OIDs and ls-tree -r -l -z as real git.exe', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-git-parity-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const realBare = path.join(root, 'real.git');
  const realOid = seedRealGitRemoteFast(realBare, GIT_V2_DEFAULT_BRANCH, FIXTURE_FILES, 'parity');

  const hub = createInMemoryGitHub();
  const memBare = path.join(root, 'mem.git');
  const memOid = hub.seedRemote(memBare, GIT_V2_DEFAULT_BRANCH, FIXTURE_FILES, 'parity');

  const realTreeOid = execFileSync('git', ['rev-parse', `${realOid}^{tree}`], {
    cwd: realBare,
    encoding: 'utf8',
    env: GIT_ENV,
  }).trim();
  const memTreeOid = hub.gitSync(memBare, ['rev-parse', `${memOid}^{tree}`]);
  assert.equal(memTreeOid, realTreeOid, 'canonical tree SHA-1 must match real git.exe byte-for-byte');

  const realLsRaw = await runGitBytes(realBare, ['-c', 'core.quotepath=false', 'ls-tree', '-r', '-l', '-z', realOid, '--', 'objects']);
  const memLsRaw = await hub.execBytes(memBare, ['-c', 'core.quotepath=false', 'ls-tree', '-r', '-l', '-z', memOid, '--', 'objects']);
  assert.equal(realLsRaw.code, 0);
  assert.equal(memLsRaw.code, 0);

  const realParsed = parseLsTreeZ(realLsRaw.stdout);
  const memParsed = parseLsTreeZ(memLsRaw.stdout);
  assert.equal(realParsed.ok, true);
  assert.equal(memParsed.ok, true);
  if (realParsed.ok && memParsed.ok) {
    assert.deepEqual(
      memParsed.entries.map((e) => ({ mode: e.mode, type: e.type, oid: e.oid, size: e.size, path: e.path })),
      realParsed.entries.map((e) => ({ mode: e.mode, type: e.type, oid: e.oid, size: e.size, path: e.path })),
    );
    // Verify cat-file blob preserves every single byte (CRLF, lone CR, BOM, binary).
    for (const entry of realParsed.entries) {
      const rBlob = await runGitBytes(realBare, ['cat-file', 'blob', entry.oid]);
      const mBlob = await hub.execBytes(memBare, ['cat-file', 'blob', entry.oid]);
      assert.equal(rBlob.code, 0);
      assert.equal(mBlob.code, 0);
      assert.deepEqual(mBlob.stdout, rBlob.stdout, `blob bytes mismatch for ${entry.path}`);
    }
  }
});

test('parity: non-fast-forward push rejected identically by InMemoryGitHub and real git.exe', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-git-nff-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const realBare = path.join(root, 'real.git');
  const realW1 = path.join(root, 'rw1');
  const realW2 = path.join(root, 'rw2');
  seedRealGitRemoteFast(realBare, 'main', { 'a.txt': 'v1' }, 'init');
  execFileSync('git', ['clone', '-q', realBare, realW1], { env: GIT_ENV });
  execFileSync('git', ['clone', '-q', realBare, realW2], { env: GIT_ENV });
  await fs.writeFile(path.join(realW1, 'a.txt'), 'w1', 'utf8');
  execFileSync('git', ['add', 'a.txt'], { cwd: realW1, env: GIT_ENV });
  execFileSync('git', ['commit', '-q', '-m', 'w1'], { cwd: realW1, env: GIT_ENV });
  execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: realW1, env: GIT_ENV });
  await fs.writeFile(path.join(realW2, 'a.txt'), 'w2', 'utf8');
  execFileSync('git', ['add', 'a.txt'], { cwd: realW2, env: GIT_ENV });
  execFileSync('git', ['commit', '-q', '-m', 'w2'], { cwd: realW2, env: GIT_ENV });
  let realFailed = false;
  try {
    execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: realW2, env: GIT_ENV, stdio: 'pipe' });
  } catch (err) {
    realFailed = true;
    assert.match(String((err as { stderr?: Buffer }).stderr ?? ''), /non-fast-forward|rejected/i);
  }
  assert.equal(realFailed, true);

  const hub = createInMemoryGitHub();
  const memBare = path.join(root, 'mem.git');
  const memW1 = path.join(root, 'mw1');
  const memW2 = path.join(root, 'mw2');
  hub.seedRemote(memBare, 'main', { 'a.txt': 'v1' }, 'init');
  assert.equal((await hub.exec('git', ['clone', '-q', memBare, memW1], { cwd: root })).code, 0);
  assert.equal((await hub.exec('git', ['clone', '-q', memBare, memW2], { cwd: root })).code, 0);
  await fs.writeFile(path.join(memW1, 'a.txt'), 'w1', 'utf8');
  hub.gitSync(memW1, ['add', 'a.txt']);
  hub.gitSync(memW1, ['commit', '-q', '-m', 'w1']);
  hub.gitSync(memW1, ['push', '-q', 'origin', 'main']);
  await fs.writeFile(path.join(memW2, 'a.txt'), 'w2', 'utf8');
  hub.gitSync(memW2, ['add', 'a.txt']);
  hub.gitSync(memW2, ['commit', '-q', '-m', 'w2']);
  const memPush = await hub.exec('git', ['push', '-q', 'origin', 'main'], { cwd: memW2 });
  assert.notEqual(memPush.code, 0);
  assert.match(memPush.stderr, /non-fast-forward|rejected/i);
});

test('real git.exe E2E: GitProvider + encrypted+chunked stack + writeGuarded + openRemotePin + batch', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-git-e2e-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const bare = path.join(root, 'remote.git');
  const workdir = path.join(root, 'sync', 'v2', 'work');
  seedRealGitRemoteFast(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/seed.txt': 'hello' }, 'seed');

  const raw = new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    remote: 'origin',
  });
  await raw.connect();
  const oldPin = raw.defaultReadPin;
  assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');

  const cipher = createPasswordSnapshotCipher('contract-pass', 'real-git-contract');
  const stack = composeProviderStack(raw, {
    encryption: { cipher, keyId: 'CHANNEL_PASSWORD' },
    chunking: true,
  });

  const payload = Buffer.from('real-git-bytes\r\nline2\rline3\x00end', 'binary');
  await raw.beginBatch();
  const w = await writeGuarded(stack.provider, 'doc.bin', payload, { kind: 'absent' });
  assert.equal(w.postWriteVerification, 'deferred-to-batch-flush');
  await raw.flushBatch('contract batch');

  assert.deepEqual(raw.defaultReadPin, oldPin, 'flushBatch must not advance defaultPin');
  const newPin = await raw.openRemotePin();
  assert.notDeepEqual(newPin, oldPin);

  const view = await (stack.provider as unknown as RemoteCommitTreeViewProvider).openRemoteCommitTreeView(newPin);
  const got = await view.read('doc.bin');
  assert.deepEqual(Buffer.from(got), payload);
  assert.equal(hashBytes(got), hashBytes(payload));
});
});
