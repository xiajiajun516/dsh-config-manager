/**
 * T1 committed-tree 远端真值（S-03 / S-08 / S-10 相关读面）。
 *
 * 受管测试：把 AUDIT-G1/G2 复现转正（保留 S-ID 注释），全部使用 mkdtemp 创建的真实
 * 裸远端与真实 v2 workdir（`<syncDir>/v2/work`），不触碰任何真实用户仓库。
 */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from './git-provider.ts';
import type { GitProviderOptions } from './git-provider.ts';
import { isSyncTransportError } from '../../transport.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitExecFn } from '../../git/git-transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SYNC_V2_MAX_OBJECT_BYTES } from '../contracts.ts';
import type { ProviderReadPin } from '../repair-contracts.ts';
import { classifyError } from '../coordinator/errors.ts';
import { resetWorkdirLockChainsForTest, withWorkdirLock } from '../../../utils/workdir-lock.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const encBuf = (text: string): Buffer => Buffer.from(text, 'utf8');
// CI 运行器无全局 git 身份：所有 plumbing 子进程显式带测试身份（含 commit-tree）。
const GIT_TEST_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
}

function gitAsync(args: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' } },
      (err, stdout, stderr) => {
        if (err !== null) {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr)}`));
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

function gitInput(args: string[], cwd: string, input: Buffer): string {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }).trim();
}

function gitStdout(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }).trim();
}

async function makeEnv(prefix: string): Promise<{ root: string; bare: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bare = join(root, 'remote.git');
  const workdir = join(root, 'sync', 'v2', 'work');
  await gitAsync(['init', '--bare', '-q', bare], root);
  return { root, bare, workdir };
}

async function seedFiles(bare: string, branch: string, files: Record<string, string | Buffer>): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-t1-seed-'));
  try {
    await gitAsync(['init', '-q', '-b', branch], seed);
    await gitAsync(['config', 'user.email', 't@t'], seed);
    await gitAsync(['config', 'user.name', 't'], seed);
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(seed, ...rel.split('/'));
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, body);
    }
    await gitAsync(['add', '-A'], seed);
    await gitAsync(['commit', '-q', '-m', 'seed'], seed);
    await gitAsync(['push', '-q', bare, `HEAD:refs/heads/${branch}`], seed);
    return (await gitAsync(['rev-parse', 'HEAD'], seed)).stdout.trim();
  } finally {
    await rm(seed, { recursive: true, force: true });
  }
}

async function advanceRemote(
  bare: string,
  branch: string,
  mutate: (dir: string) => Promise<void>,
): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-t1-advance-'));
  try {
    await gitAsync(['clone', '-q', '-b', branch, bare, seed], tmpdir());
    await gitAsync(['config', 'user.email', 't@t'], seed);
    await gitAsync(['config', 'user.name', 't'], seed);
    await mutate(seed);
    await gitAsync(['add', '-A'], seed);
    await gitAsync(['commit', '-q', '-m', 'advance'], seed);
    await gitAsync(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], seed);
    return (await gitAsync(['rev-parse', 'HEAD'], seed)).stdout.trim();
  } finally {
    await rm(seed, { recursive: true, force: true });
  }
}

function gitProvider(workdir: string, bare: string, extra: Partial<GitProviderOptions> = {}): GitProvider {
  return new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    id: 'git:t1',
    ...extra,
  });
}

function treeBlobOid(bare: string, treeish: string, path: string): string {
  return gitStdout(['--git-dir', bare, 'rev-parse', `${treeish}:${path}`], tmpdir());
}

function commitOidInBare(bare: string, branch: string): string {
  return gitStdout(['--git-dir', bare, 'rev-parse', `refs/heads/${branch}`], tmpdir());
}

function emptyCommit(bare: string): string {
  const emptyTree = gitInput(['--git-dir', bare, 'mktree'], tmpdir(), Buffer.alloc(0));
  return gitInput(['--git-dir', bare, 'commit-tree', emptyTree, '-m', 'empty'], tmpdir(), Buffer.alloc(0));
}

interface RawTreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  readonly name: Buffer;
}

function writeTreeCommit(bare: string, branch: string, entries: RawTreeEntry[]): string {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    parts.push(Buffer.from(`${entry.mode} ${entry.type} ${entry.oid}\t`, 'ascii'), entry.name, Buffer.from([0]));
  }
  const inner = gitInput(['--git-dir', bare, 'mktree', '-z'], tmpdir(), Buffer.concat(parts));
  const outerParts = [Buffer.from(`040000 tree ${inner}\tobjects\0`, 'ascii')];
  const outer = gitInput(['--git-dir', bare, 'mktree', '-z'], tmpdir(), Buffer.concat(outerParts));
  const commit = gitInput(
    ['--git-dir', bare, 'commit-tree', outer, '-m', 'plumbing'],
    tmpdir(),
    Buffer.alloc(0),
  );
  gitStdout(['--git-dir', bare, 'update-ref', `refs/heads/${branch}`, commit], tmpdir());
  return commit;
}

function blobInBare(bare: string, data: Buffer): string {
  return gitInput(['--git-dir', bare, 'hash-object', '-w', '--stdin'], tmpdir(), data);
}

function pinOidOf(pin: ProviderReadPin | undefined): string {
  assert.ok(pin !== undefined, 'pin must be established');
  assert.equal(pin.kind, 'git-commit');
  if (pin.kind !== 'git-commit') throw new Error('expected git-commit pin');
  return pin.oid;
}

/* ------------------------------------------------------------------ */
/* S-03：固定 pin 的 committed tree 是读面唯一真值                     */
/* ------------------------------------------------------------------ */

test('S-03 固定 pin 下四读面同源：list/read/getVersion/checkIntegrity 与真实 git tree 一致（含二进制/空文件）', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-tree-');
  try {
    const binary = Buffer.from([0x00, 0xff, 0x01, 0x00, 0x02, 0x7f, 0x80]);
    const files = {
      'objects/manifest.json': '{"generation":1}',
      'objects/bin.dat': binary,
      'objects/empty.txt': '',
      'objects/settings/a.json': '{"a":1}',
    };
    const remoteHead = await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, files);
    const provider = gitProvider(workdir, bare);
    await provider.connect();

    const pinOid = pinOidOf(provider.defaultReadPin);
    assert.equal(pinOid, remoteHead, 'pin 必须是远端分支提交 OID');
    assert.equal(pinOid, commitOidInBare(bare, GIT_V2_DEFAULT_BRANCH));

    const outcome = await provider.listDetailed('');
    assert.equal(outcome.kind, 'ok');
    if (outcome.kind !== 'ok') return;
    assert.deepEqual(outcome.objects.map((o) => o.key), ['bin.dat', 'empty.txt', 'manifest.json', 'settings/a.json']);
    const sizeByKey = new Map(outcome.objects.map((o) => [o.key, o.size]));
    assert.equal(sizeByKey.get('bin.dat'), binary.byteLength);
    assert.equal(sizeByKey.get('empty.txt'), 0);

    for (const [rel, body] of Object.entries(files)) {
      const key = rel.slice('objects/'.length);
      const expected = typeof body === 'string' ? encBuf(body) : body;
      const bytes = await provider.read({ key });
      assert.deepEqual(Buffer.from(bytes), expected, `${key} 字节必须与真实树一致`);
      assert.equal(await provider.getVersion(key), treeBlobOid(bare, pinOid, rel));
      assert.equal(await provider.checkIntegrity({ key }, hashBytes(expected)), 'ok');
    }
    assert.equal(
      await provider.checkIntegrity({ key: 'manifest.json' }, `sha256:${'0'.repeat(64)}`),
      'mismatch',
    );

    // 前缀：子树内对象以根相对 key 返回；不存在的前缀 = 确知为空（ok([])）
    const prefixed = await provider.listDetailed('settings/');
    assert.equal(prefixed.kind, 'ok');
    if (prefixed.kind === 'ok') assert.deepEqual(prefixed.objects.map((o) => o.key), ['settings/a.json']);
    const emptyPrefix = await provider.listDetailed('does-not-exist/');
    assert.equal(emptyPrefix.kind, 'ok');
    if (emptyPrefix.kind === 'ok') assert.deepEqual(emptyPrefix.objects, []);

    // 真实 git tree 与 provider 列表一致
    const realTree = gitStdout(['--git-dir', bare, 'ls-tree', '-r', '--name-only', pinOid], tmpdir())
      .split('\n')
      .filter((l) => l.startsWith('objects/'))
      .map((l) => l.slice('objects/'.length))
      .sort((a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')));
    assert.deepEqual(outcome.objects.map((o) => o.key), realTree);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 工作树未提交/未追踪/已删除文件不影响读面：只认固定 pin tree', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-worktree-');
  try {
    const original = '{"v":1}';
    const bin = Buffer.from([1, 2, 3, 4]);
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': original,
      'objects/bin.dat': bin,
    });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const pinOid = pinOidOf(provider.defaultReadPin);

    // 工作树被弄脏：新增未追踪、改写已追踪、删除已追踪
    await writeFile(join(workdir, 'objects', 'ghost.json'), 'ghost');
    await writeFile(join(workdir, 'objects', 'manifest.json'), 'EVIL');
    await rm(join(workdir, 'objects', 'bin.dat'));

    const outcome = await provider.listDetailed('');
    assert.equal(outcome.kind, 'ok');
    if (outcome.kind === 'ok') {
      assert.deepEqual(outcome.objects.map((o) => o.key), ['bin.dat', 'manifest.json']);
    }
    assert.deepEqual(Buffer.from(await provider.read({ key: 'manifest.json' })), encBuf(original));
    assert.deepEqual(Buffer.from(await provider.read({ key: 'bin.dat' })), bin);
    assert.equal(await provider.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc(original))), 'ok');
    await assert.rejects(() => provider.read({ key: 'ghost.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.equal(await provider.getVersion('ghost.json'), undefined);
    assert.equal(await provider.checkIntegrity({ key: 'ghost.json' }, hashBytes(enc('ghost'))), 'missing');
    assert.equal(await provider.getVersion('manifest.json'), treeBlobOid(bare, pinOid, 'objects/manifest.json'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 AUDIT-G1：commit 失败后的未提交工作树残留不出现在 list/read/getVersion/checkIntegrity', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-g1-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
    });
    let failCommit = false;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (failCommit && args.includes('commit-tree')) {
        return { stdout: '', stderr: 'simulated pre-commit failure', code: 1 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProvider(workdir, bare, { exec });
    await provider.connect();
    const pinBefore = provider.defaultReadPin;
    assert.ok(pinBefore !== undefined);

    failCommit = true;
    await assert.rejects(() => provider.write('ghost.json', enc('{"ghost":true}')), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.retryable, false);
      return true;
    });

    // 新写路径走对象库 plumbing：提交失败发生在触碰工作树之前，不得留下未提交对象文件
    assert.equal(existsSync(join(workdir, 'objects', 'ghost.json')), false);

    const outcome = await provider.listDetailed('');
    assert.equal(outcome.kind, 'ok');
    if (outcome.kind === 'ok') {
      assert.deepEqual(outcome.objects.map((o) => o.key), ['manifest.json'], '未提交残留不得被当成远端对象');
    }
    await assert.rejects(() => provider.read({ key: 'ghost.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.equal(await provider.getVersion('ghost.json'), undefined);
    assert.equal(await provider.checkIntegrity({ key: 'ghost.json' }, hashBytes(enc('{"ghost":true}'))), 'missing');
    assert.deepEqual(provider.defaultReadPin, pinBefore, '失败的写不得移动 defaultPin');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-08 AUDIT-G2：持 workdir 锁时四个读面等待、不并发读取，结果仍来自固定 pin tree', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-g2-');
  try {
    const body = '{"v":1}';
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': body });
    const provider = gitProvider(workdir, bare, { timeoutMs: 5000 });
    await provider.connect();
    const pinOid = pinOidOf(provider.defaultReadPin);
    const blobOid = treeBlobOid(bare, pinOid, 'objects/manifest.json');

    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const lockEntered = new Promise<void>((r) => { entered = r; });
    const hold = withWorkdirLock(workdir, async () => {
      entered();
      await gate;
    }, { timeoutMs: 5000 });
    await lockEntered;

    let completedWhileHeld = 0;
    const listPromise = provider.listDetailed('').then((o) => { completedWhileHeld += 1; return o; });
    const readPromise = provider.read({ key: 'manifest.json' }).then((b) => { completedWhileHeld += 1; return b; });
    const versionPromise = provider.getVersion('manifest.json').then((v) => { completedWhileHeld += 1; return v; });
    const integrityPromise = provider.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc(body)))
      .then((v) => { completedWhileHeld += 1; return v; });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(completedWhileHeld, 0, 'workdir 锁被持有时四个读面都不得并发完成');
    release();
    await hold;
    const listed = await listPromise;
    const bytes = await readPromise;
    const version = await versionPromise;
    const verdict = await integrityPromise;
    assert.equal(completedWhileHeld, 4);
    assert.equal(listed.kind, 'ok');
    assert.deepEqual(Buffer.from(bytes), encBuf(body));
    assert.equal(version, blobOid);
    assert.equal(verdict, 'ok');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-08 等 workdir 锁超时：四个读面都报 workdir-busy（kind:timeout, retryable:true）', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-g2-busy-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const provider = gitProvider(workdir, bare, { timeoutMs: 5000 });
    await provider.connect();
    const pin = provider.defaultReadPin;
    pinOidOf(pin);
    const busy = gitProvider(workdir, bare, { timeoutMs: 250 });

    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const lockEntered = new Promise<void>((r) => { entered = r; });
    const hold = withWorkdirLock(workdir, async () => {
      entered();
      await gate;
    }, { timeoutMs: 5000 });
    await lockEntered;

    const calls: Array<Promise<unknown>> = [
      busy.listDetailed('', pin),
      busy.read({ key: 'manifest.json' }, pin),
      busy.getVersion('manifest.json', pin),
      busy.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc('{"v":1}')), pin),
    ];
    const settled = await Promise.all(calls.map((call) => call.then(
      () => ({ ok: true as const, error: null as unknown }),
      (error: unknown) => ({ ok: false as const, error }),
    )));
    release();
    await hold;
    for (const item of settled) {
      assert.equal(item.ok, false, '锁被持有且超时必须失败，不得并发读取');
      const err = item.error;
      assert.ok(err !== null, '锁被持有且超时必须失败，不得并发读取');
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'workdir-busy');
      assert.equal(err.kind, 'timeout');
      assert.equal(err.retryable, true);
      assert.equal(classifyError(err).class, 'transient');
    }
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 origin 推进后同一 pin 下四个读面都仍读旧 tree；openRemotePin 才切到新 tree', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-origin-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/a.json': '{"a":1}',
    });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const pin1 = provider.defaultReadPin;
    const pin1Oid = pinOidOf(pin1);
    const oldHash = hashBytes(enc('{"v":1}'));
    const oldBlob = treeBlobOid(bare, pin1Oid, 'objects/manifest.json');

    const remoteHead2 = await advanceRemote(bare, GIT_V2_DEFAULT_BRANCH, async (dir) => {
      await writeFile(join(dir, 'objects', 'manifest.json'), '{"v":2}');
      await writeFile(join(dir, 'objects', 'b.json'), '{"b":2}');
    });
    assert.notEqual(remoteHead2, pin1Oid);

    // 同一轮/同一 pin：即使远端已推进，读面仍基于 pin1（不读工作树，不偷偷跟 HEAD）
    const listedOld = await provider.listDetailed('');
    assert.equal(listedOld.kind, 'ok');
    if (listedOld.kind === 'ok') {
      assert.deepEqual(listedOld.objects.map((o) => o.key), ['a.json', 'manifest.json']);
    }
    assert.deepEqual(Buffer.from(await provider.read({ key: 'manifest.json' })), encBuf('{"v":1}'));
    assert.equal(await provider.getVersion('manifest.json'), oldBlob);
    assert.equal(await provider.checkIntegrity({ key: 'manifest.json' }, oldHash), 'ok');
    await assert.rejects(() => provider.read({ key: 'b.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });

    const pin2 = await provider.openRemotePin();
    assert.equal(pin2.kind, 'git-commit');
    if (pin2.kind === 'git-commit') assert.equal(pin2.oid, remoteHead2);
    assert.deepEqual(provider.defaultReadPin, pin2);

    const listedNew = await provider.listDetailed('');
    assert.equal(listedNew.kind, 'ok');
    if (listedNew.kind === 'ok') {
      assert.deepEqual(listedNew.objects.map((o) => o.key), ['a.json', 'b.json', 'manifest.json']);
    }
    assert.deepEqual(Buffer.from(await provider.read({ key: 'manifest.json' })), encBuf('{"v":2}'));
    const newBlob = treeBlobOid(bare, remoteHead2, 'objects/manifest.json');
    assert.equal(await provider.getVersion('manifest.json'), newBlob);
    assert.notEqual(newBlob, oldBlob);
    assert.equal(await provider.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc('{"v":2}'))), 'ok');

    // 显式传旧 pin 仍读旧 tree（同源隔离）
    const explicitList = await provider.listDetailed('', pin1);
    assert.equal(explicitList.kind, 'ok');
    if (explicitList.kind === 'ok') {
      assert.deepEqual(explicitList.objects.map((o) => o.key), ['a.json', 'manifest.json']);
    }
    assert.deepEqual(Buffer.from(await provider.read({ key: 'manifest.json' }, pin1)), encBuf('{"v":1}'));
    assert.equal(await provider.getVersion('manifest.json', pin1), oldBlob);
    assert.equal(await provider.checkIntegrity({ key: 'manifest.json' }, oldHash, pin1), 'ok');
    assert.equal(await provider.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc('{"v":2}')), pin1), 'mismatch');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 写/flush/remove 不移动 defaultPin；下一次 openRemotePin 才看到新远端提交', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-writepin-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const pin1 = provider.defaultReadPin;
    assert.ok(pin1 !== undefined);

    const extra = enc('{"x":1}');
    const ref = await provider.write('extra.json', extra);
    assert.deepEqual(provider.defaultReadPin, pin1, 'write 不移动 defaultPin');
    const listedAfterWrite = await provider.listDetailed('');
    assert.equal(listedAfterWrite.kind, 'ok');
    if (listedAfterWrite.kind === 'ok') assert.deepEqual(listedAfterWrite.objects.map((o) => o.key), ['manifest.json']);
    assert.equal(await provider.getVersion('extra.json'), undefined);
    await assert.rejects(() => provider.read({ key: 'extra.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });

    const pin2 = await provider.openRemotePin();
    assert.notDeepEqual(pin2, pin1);
    const listedNew = await provider.listDetailed('');
    assert.equal(listedNew.kind, 'ok');
    if (listedNew.kind === 'ok') assert.deepEqual(listedNew.objects.map((o) => o.key), ['extra.json', 'manifest.json']);
    assert.equal(await provider.getVersion('extra.json'), ref.version);
    assert.deepEqual(Buffer.from(await provider.read({ key: 'extra.json' })), encBuf('{"x":1}'));

    // batch：beginBatch 记录当轮 pin；flush 也不移动 defaultPin
    await provider.beginBatch();
    assert.deepEqual(provider.batchReadPin, pin2);
    await provider.write('batch.json', enc('{"batch":1}'));
    await provider.flushBatch('batch pin test');
    assert.deepEqual(provider.defaultReadPin, pin2, 'flushBatch 不移动 defaultPin');
    const listedAfterFlush = await provider.listDetailed('');
    assert.equal(listedAfterFlush.kind, 'ok');
    if (listedAfterFlush.kind === 'ok') {
      assert.deepEqual(listedAfterFlush.objects.map((o) => o.key), ['extra.json', 'manifest.json']);
    }
    const pin3 = await provider.openRemotePin();
    const listedPin3 = await provider.listDetailed('');
    assert.equal(listedPin3.kind, 'ok');
    if (listedPin3.kind === 'ok') {
      assert.deepEqual(listedPin3.objects.map((o) => o.key), ['batch.json', 'extra.json', 'manifest.json']);
    }
    assert.equal(await provider.getVersion('batch.json'), treeBlobOid(bare, pinOidOf(pin3), 'objects/batch.json'));

    // remove：提交并推送删除，但 defaultPin 不移动
    await provider.remove('batch.json');
    assert.deepEqual(provider.defaultReadPin, pin3, 'remove 不移动 defaultPin');
    const stillOld = await provider.listDetailed('');
    assert.equal(stillOld.kind, 'ok');
    if (stillOld.kind === 'ok') {
      assert.ok(stillOld.objects.some((o) => o.key === 'batch.json'), 'remove 后旧 pin 仍看到旧 tree');
    }
    const pin4 = await provider.openRemotePin();
    assert.notDeepEqual(pin4, pin3);
    const listedPin4 = await provider.listDetailed('');
    assert.equal(listedPin4.kind, 'ok');
    if (listedPin4.kind === 'ok') {
      assert.deepEqual(listedPin4.objects.map((o) => o.key), ['extra.json', 'manifest.json']);
    }
    assert.equal(await provider.getVersion('batch.json'), undefined);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 未建立 pin 时四个读面都报 remote-pin-unavailable，绝不回退工作树', async () => {
  const { root, workdir } = await makeEnv('dsh-t1-nopin-');
  try {
    const provider = new GitProvider({ workdir, remote: '', id: 'git:nopin' });
    const calls: Array<Promise<unknown>> = [
      provider.listDetailed(''),
      provider.read({ key: 'manifest.json' }),
      provider.getVersion('manifest.json'),
      provider.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc('x'))),
    ];
    for (const call of calls) {
      const err = await call.then(() => null, (e: unknown) => e);
      assert.ok(err !== null);
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'remote-pin-unavailable');
      assert.equal(err.kind, 'config');
      assert.equal(err.retryable, false);
    }
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 fail-closed：symlink(120000)/gitlink(160000) 不得被当普通文件返回', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-symlink-');
  try {
    const okBlob = blobInBare(bare, encBuf('{"ok":1}'));
    const linkTarget = blobInBare(bare, encBuf('/etc/passwd'));
    const subCommit = emptyCommit(bare);
    const commit = writeTreeCommit(bare, GIT_V2_DEFAULT_BRANCH, [
      { mode: '100644', type: 'blob', oid: okBlob, name: Buffer.from('ok.json') },
      { mode: '120000', type: 'blob', oid: linkTarget, name: Buffer.from('link') },
      { mode: '160000', type: 'commit', oid: subCommit, name: Buffer.from('sub') },
    ]);
    assert.ok(commit.length >= 40);

    const provider = gitProvider(workdir, bare);
    await provider.connect();

    const outcome = await provider.listDetailed('');
    assert.equal(outcome.kind, 'corrupt');
    if (outcome.kind === 'corrupt') {
      assert.equal(outcome.reason, 'unsupported-entry-type');
    }
    for (const key of ['link', 'sub']) {
      await assert.rejects(() => provider.read({ key }), (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.code, 'unsupported-entry-type');
        return true;
      });
      await assert.rejects(() => provider.getVersion(key), (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.code, 'unsupported-entry-type');
        return true;
      });
      await assert.rejects(
        () => provider.checkIntegrity({ key }, hashBytes(enc('/etc/passwd'))),
        (err: unknown) => {
          assert.ok(isSyncTransportError(err));
          assert.equal(err.code, 'unsupported-entry-type');
          return true;
        },
      );
    }
    // 同树里的普通 blob 仍按 pin tree 正常读取（证明不是整棵树不可用）
    assert.deepEqual(Buffer.from(await provider.read({ key: 'ok.json' })), encBuf('{"ok":1}'));
    assert.equal(await provider.getVersion('ok.json'), okBlob);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 fail-closed：非法 UTF-8 树内路径报 corrupt:git-path-encoding', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-utf8-');
  try {
    const okBlob = blobInBare(bare, encBuf('{"ok":1}'));
    // 先让 connect() 落在合法树上：macOS 的 APFS 无法在检出时创建非法 UTF-8 文件名，
    // 因此把含非法路径的提交只放进对象库，用显式 pin 验证树读取面（不依赖工作副本检出）。
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/seed.json': '{"seed":1}' });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const badName = Buffer.from([0x62, 0x61, 0x64, 0xff]);
    const badCommit = writeTreeCommit(bare, GIT_V2_DEFAULT_BRANCH, [
      { mode: '100644', type: 'blob', oid: okBlob, name: Buffer.from('ok.json') },
      { mode: '100644', type: 'blob', oid: okBlob, name: badName },
    ]);
    gitStdout(['fetch', '-q', bare, `refs/heads/${GIT_V2_DEFAULT_BRANCH}`], workdir);
    const pin: ProviderReadPin = { kind: 'git-commit', oid: badCommit };

    const outcome = await provider.listDetailed('', pin);
    assert.equal(outcome.kind, 'corrupt');
    if (outcome.kind === 'corrupt') {
      assert.equal(outcome.reason, 'git-path-encoding');
      assert.match(outcome.detail, /git-path-encoding/);
    }
    await assert.rejects(() => provider.list('', pin), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-corrupt');
      return true;
    });
    // 合法 key 的精确树查找不因兄弟条目非法编码而读错
    assert.deepEqual(Buffer.from(await provider.read({ key: 'ok.json' }, pin)), encBuf('{"ok":1}'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 fail-closed：超过 SYNC_V2_MAX_OBJECT_BYTES 的对象 read/checkIntegrity 明确拒绝', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-size-');
  try {
    const bigPath = join(root, 'big.bin');
    const bigSize = SYNC_V2_MAX_OBJECT_BYTES + 1;
    await writeFile(bigPath, Buffer.alloc(bigSize, 0x61));
    const bigBlob = gitStdout(['--git-dir', bare, 'hash-object', '-w', bigPath], root);
    writeTreeCommit(bare, GIT_V2_DEFAULT_BRANCH, [
      { mode: '100644', type: 'blob', oid: bigBlob, name: Buffer.from('big.bin') },
    ]);
    const provider = gitProvider(workdir, bare);
    await provider.connect();

    const listed = await provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') {
      assert.equal(listed.objects[0]?.key, 'big.bin');
      assert.equal(listed.objects[0]?.size, bigSize);
    }
    await assert.rejects(() => provider.read({ key: 'big.bin' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-too-large');
      assert.equal(err.retryable, false);
      return true;
    });
    await assert.rejects(
      () => provider.checkIntegrity({ key: 'big.bin' }, `sha256:${'0'.repeat(64)}`),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.code, 'object-too-large');
        return true;
      },
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* S-08：同一 provider 实例并发不得绕过 workdir 锁（移除实例级重入）     */
/* ------------------------------------------------------------------ */

test('S-08 同一 provider 实例并发：openRemotePin 持锁 fetch 时 list/read/write 等待，不重叠执行', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-sameinst-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    let armed = false;
    let entered!: () => void;
    let release!: () => void;
    const gateEntered = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (armed && args.includes('fetch')) {
        armed = false;
        entered();
        await gate;
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProvider(workdir, bare, { exec, timeoutMs: 5000 });
    await provider.connect();

    armed = true;
    let pinDone = false;
    let listDone = false;
    let readDone = false;
    let writeDone = false;
    const pinPromise = provider.openRemotePin().then((p) => { pinDone = true; return p; });
    await gateEntered;
    const listPromise = provider.listDetailed('').then((o) => { listDone = true; return o; });
    const readPromise = provider.read({ key: 'manifest.json' }).then((b) => { readDone = true; return b; });
    const writePromise = provider.write('concurrent.json', enc('{"c":1}')).then((r) => { writeDone = true; return r; });

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(pinDone, false);
    assert.equal(listDone, false, 'openRemotePin 持锁时同实例 listDetailed 不得并发完成');
    assert.equal(readDone, false, 'openRemotePin 持锁时同实例 read 不得并发完成');
    assert.equal(writeDone, false, 'openRemotePin 持锁时同实例 write 不得并发完成');

    release();
    const [pin, listed, bytes, ref] = await Promise.all([pinPromise, listPromise, readPromise, writePromise]);
    assert.equal(pin.kind, 'git-commit');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') assert.deepEqual(listed.objects.map((o) => o.key), ['manifest.json']);
    assert.deepEqual(Buffer.from(bytes), encBuf('{"v":1}'));
    assert.equal(ref.key, 'concurrent.json');
    const remoteKeys = gitStdout(
      ['--git-dir', bare, 'ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH],
      tmpdir(),
    ).split('\n').filter(Boolean).sort();
    assert.deepEqual(remoteKeys, ['objects/concurrent.json', 'objects/manifest.json']);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-08 同一 provider 实例并发：持锁 fetch 期间另一调用按超时返回 workdir-busy', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-sameinst-busy-');
  let release: (() => void) | undefined;
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    let armed = false;
    let entered!: () => void;
    const gateEntered = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (armed && args.includes('fetch')) {
        armed = false;
        entered();
        await gate;
      }
      return await defaultGitExec(cmd, args, opts);
    };
    // Windows CI 上 git init/rev-parse 可能偶发超过 350ms；等锁超时同时是 git 命令超时，
    // 这里放宽到 5000ms，避免进程启动抖动把「先 fetch 再 init 等待」误判为命令超时。
    const provider = gitProvider(workdir, bare, { exec, timeoutMs: 5000 });
    await provider.connect();

    armed = true;
    const pinPromise = provider.openRemotePin();
    await gateEntered;
    const error = await provider.listDetailed('').then(() => null, (e: unknown) => e);
    assert.ok(error !== null, '同实例并发读不得在持锁期间完成');
    assert.ok(isSyncTransportError(error));
    assert.equal(error.code, 'workdir-busy');
    assert.equal(error.kind, 'timeout');
    assert.equal(error.retryable, true);
    release?.();
    release = undefined;
    const pin = await pinPromise;
    assert.equal(pin.kind, 'git-commit');
  } finally {
    release?.();
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
