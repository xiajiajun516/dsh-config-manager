/**
 * T1 connect 错误传播与空仓判据（S-10）。
 *
 * 认证/网络/超时/非快进/仓库无效都必须显式抛出并保留既有 retryable 语义；
 * 只有 `ls-remote` 确证远端完全为空才允许初始化空仓；失败不得移动既有 pin 或改动远端。
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from './git-provider.ts';
import type { GitProviderOptions } from './git-provider.ts';
import { isSyncTransportError } from '../../transport.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitExecFn } from '../../git/git-transport.ts';
import { classifyError } from '../coordinator/errors.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const encBuf = (text: string): Buffer => Buffer.from(text, 'utf8');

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

async function makeEnv(prefix: string): Promise<{ root: string; bare: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bare = join(root, 'remote.git');
  const workdir = join(root, 'sync', 'v2', 'work');
  await gitAsync(['init', '--bare', '-q', bare], root);
  return { root, bare, workdir };
}

async function seedFiles(bare: string, branch: string, files: Record<string, string>): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-t1-err-seed-'));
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
  const seed = await mkdtemp(join(tmpdir(), 'dsh-t1-err-adv-'));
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
    id: 'git:conn',
    ...extra,
  });
}

function remoteTree(bare: string, branch: string): Promise<string[]> {
  return gitAsync(['--git-dir', bare, 'ls-tree', '-r', '--name-only', branch], tmpdir()).then((r) =>
    r.stdout.split('\n').filter(Boolean).sort());
}

async function expectPinUnavailableReads(provider: GitProvider): Promise<void> {
  const calls: Array<Promise<unknown>> = [
    provider.listDetailed(''),
    provider.read({ key: 'manifest.json' }),
    provider.getVersion('manifest.json'),
    provider.checkIntegrity({ key: 'manifest.json' }, hashBytes(enc('x'))),
  ];
  for (const call of calls) {
    const err = await call.then(() => null, (e: unknown) => e);
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'remote-pin-unavailable');
  }
}

async function expectAuthFailure(promise: Promise<unknown>): Promise<void> {
  const err = await promise.then(() => null, (e: unknown) => e);
  assert.ok(err !== null, '认证失败必须抛出，不得被吞');
  assert.ok(isSyncTransportError(err));
  assert.equal(err.kind, 'auth');
  assert.equal(err.retryable, false);
  assert.equal(classifyError(err).class, 'auth');
}

async function expectNetworkFailure(promise: Promise<unknown>): Promise<void> {
  const err = await promise.then(() => null, (e: unknown) => e);
  assert.ok(err !== null, '网络失败必须抛出，不得被吞');
  assert.ok(isSyncTransportError(err));
  assert.equal(err.kind, 'network');
  assert.equal(err.retryable, true);
  assert.equal(classifyError(err).class, 'transient');
}

test('S-10 fetch 认证失败明确抛出 auth（不可重试），不建立 pin 且 list/read 零变化', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-auth-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const before = await remoteTree(bare, GIT_V2_DEFAULT_BRANCH);
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (args.includes('fetch')) {
        return { stdout: '', stderr: 'fatal: Authentication failed for https://oauth2:ghp_secret@github.com/a/b.git', code: 128 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProvider(workdir, bare, { exec });
    await expectAuthFailure(provider.connect());
    assert.equal(provider.defaultReadPin, undefined);
    await expectPinUnavailableReads(provider);
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), before);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 ls-remote 认证失败不得被当作空远端/初始化空仓', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-lsauth-');
  try {
    let headBefore: string | undefined;
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (args.includes('ls-remote')) {
        return { stdout: '', stderr: 'fatal: Authentication failed for https://oauth2:ghp_secret@github.com/a/b.git', code: 128 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProvider(workdir, bare, { exec });
    await expectAuthFailure(provider.connect());
    assert.equal(provider.defaultReadPin, undefined);
    // 初始化空仓前不得创建本地空根提交
    const head = await gitAsync(['rev-parse', '--verify', 'HEAD'], workdir).then((r) => r.stdout.trim(), () => undefined);
    headBefore = head;
    assert.equal(headBefore, undefined, '认证失败的 ls-remote 不得触发空仓 bootstrap 提交');
    // 远端仍然为空（没有分支被创建）
    const refs = await gitAsync(['--git-dir', bare, 'show-ref'], tmpdir()).then((r) => r.stdout.trim(), () => '');
    assert.equal(refs, '');
    await expectPinUnavailableReads(provider);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 fetch 网络失败明确抛出 network（可重试 transient），不建立 pin 且远端不变', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-net-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const before = await remoteTree(bare, GIT_V2_DEFAULT_BRANCH);
    const exec: GitExecFn = async (cmd, args, opts) => {
      if (args.includes('fetch')) {
        return { stdout: '', stderr: "fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com", code: 128 };
      }
      return await defaultGitExec(cmd, args, opts);
    };
    const provider = gitProvider(workdir, bare, { exec });
    await expectNetworkFailure(provider.connect());
    assert.equal(provider.defaultReadPin, undefined);
    await expectPinUnavailableReads(provider);
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), before);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 远端历史分叉（非快进）：connect/openRemotePin 抛 conflict 且旧 pin 读面/远端/本地提交零变化', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-diverge-');
  try {
    const pinA = await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/base.json': '{"base":1}',
    });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    assert.equal(provider.defaultReadPin?.kind, 'git-commit');
    if (provider.defaultReadPin?.kind === 'git-commit') assert.equal(provider.defaultReadPin.oid, pinA);

    // 本地分叉提交 C（不是远端真值）
    await gitAsync(['config', 'user.email', 't@t'], workdir);
    await gitAsync(['config', 'user.name', 't'], workdir);
    await writeFile(join(workdir, 'objects', 'local.json'), '{"local":1}');
    await gitAsync(['add', '-A'], workdir);
    await gitAsync(['commit', '-q', '-m', 'local crash commit'], workdir);
    const localHead = (await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim();
    assert.notEqual(localHead, pinA);

    // 远端也前进到 D（与 C 分叉）
    const remoteHeadD = await advanceRemote(bare, GIT_V2_DEFAULT_BRANCH, async (dir) => {
      await writeFile(join(dir, 'objects', 'manifest.json'), '{"v":2}');
      await writeFile(join(dir, 'objects', 'remote.json'), '{"remote":1}');
    });
    assert.notEqual(remoteHeadD, pinA);

    const err = await provider.openRemotePin().then(() => null, (e: unknown) => e);
    assert.ok(err !== null, '分叉必须报非快进错误，不得静默重置');
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'conflict');
    assert.equal(err.retryable, false);
    assert.equal(err.code, 'git-non-fast-forward');
    assert.equal(classifyError(err).class, 'conflict');

    // 旧 pin 保留且读面仍是 A tree
    const pin = provider.defaultReadPin;
    assert.ok(pin !== undefined && pin.kind === 'git-commit');
    if (pin?.kind === 'git-commit') assert.equal(pin.oid, pinA);
    const listed = await provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') assert.deepEqual(listed.objects.map((o) => o.key), ['base.json', 'manifest.json']);
    assert.deepEqual(Buffer.from(await provider.read({ key: 'manifest.json' })), encBuf('{"v":1}'));
    assert.equal(await provider.getVersion('remote.json'), undefined);
    // 失败不得销毁本地提交与远端
    assert.equal((await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim(), localHead);
    assert.equal(await readFile(join(workdir, 'objects', 'local.json'), 'utf8'), '{"local":1}');
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), [
      'objects/base.json',
      'objects/manifest.json',
      'objects/remote.json',
    ]);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 非专属目录 merge --ff-only 失败（脏工作树）明确抛出，不吞错、不改旧 pin', async () => {
  const { root, bare } = await makeEnv('dsh-t1-mergefail-');
  const workdirB = join(root, 'work-b');
  try {
    const pinA = await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/a.txt': 'A',
    });
    await gitAsync(['clone', '-q', '-b', GIT_V2_DEFAULT_BRANCH, bare, workdirB], root);
    const provider = new GitProvider({
      workdir: workdirB,
      remote: 'origin',
      branch: GIT_V2_DEFAULT_BRANCH,
      id: 'git:mergefail',
    });
    await provider.connect();
    const oldPin = provider.defaultReadPin;
    assert.ok(oldPin !== undefined && oldPin.kind === 'git-commit');
    if (oldPin?.kind === 'git-commit') assert.equal(oldPin.oid, pinA);
    assert.equal((await provider.listDetailed('')).kind, 'ok');

    await advanceRemote(bare, GIT_V2_DEFAULT_BRANCH, async (dir) => {
      await writeFile(join(dir, 'objects', 'manifest.json'), '{"v":2}');
    });
    // 本地改动将被远端更新覆盖 → merge --ff-only 必失败
    await writeFile(join(workdirB, 'objects', 'manifest.json'), 'LOCAL-DIRTY');

    const err = await provider.connect().then(() => null, (e: unknown) => e);
    assert.ok(err !== null, 'merge 失败必须抛出，不得被 tryGit 吞掉');
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'conflict');
    assert.equal(err.retryable, false);
    assert.equal(classifyError(err).class, 'conflict');

    // 非专属目录绝不被 reset/clean；旧 pin 保留且读面仍是旧 tree
    assert.equal(await readFile(join(workdirB, 'objects', 'manifest.json'), 'utf8'), 'LOCAL-DIRTY');
    assert.deepEqual(provider.defaultReadPin, oldPin);
    assert.deepEqual(Buffer.from(await provider.read({ key: 'manifest.json' })), encBuf('{"v":1}'));
    const listed = await provider.listDetailed('');
    assert.equal(listed.kind, 'ok');
    if (listed.kind === 'ok') assert.deepEqual(listed.objects.map((o) => o.key), ['a.txt', 'manifest.json']);
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/a.txt', 'objects/manifest.json']);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 空远端才初始化：空仓 connect 成功且 pin 为空树；写入推送后 tree 正确', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-empty-');
  try {
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const pin = provider.defaultReadPin;
    assert.ok(pin !== undefined && pin.kind === 'git-commit');
    const listed = await provider.listDetailed('');
    assert.equal(listed.kind, 'missing', '空树没有 objects 根 → missing');
    await assert.rejects(() => provider.read({ key: 'manifest.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    await assert.rejects(() => provider.list(''), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'object-list-missing');
      return true;
    });
    // connect 不创建远端分支（仅在本地合成空 tree commit 对象承载 pin，不写引用/工作树）
    const remoteBranch = await gitAsync(
      ['--git-dir', bare, 'rev-parse', '--verify', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`],
      tmpdir(),
    ).then((r) => r.stdout.trim(), () => '');
    assert.equal(remoteBranch, '');

    // 空远端连续两次 connect 不得互相破坏（轮次级重连仍应稳定建立空树 pin）
    await provider.connect();
    const pinAfterReconnect = provider.defaultReadPin;
    assert.ok(pinAfterReconnect !== undefined && pinAfterReconnect.kind === 'git-commit');
    const listedAgain = await provider.listDetailed('');
    assert.equal(listedAgain.kind, 'missing');

    const body = enc('{"empty":false}');
    await provider.write('a.json', body);
    assert.deepEqual(provider.defaultReadPin, pinAfterReconnect, 'write 不移动 defaultPin');
    const remotePin = await provider.openRemotePin();
    assert.notDeepEqual(remotePin, pin);
    const keys = await provider.listDetailed('');
    assert.equal(keys.kind, 'ok');
    if (keys.kind === 'ok') assert.deepEqual(keys.objects.map((o) => o.key), ['a.json']);
    assert.deepEqual(Buffer.from(await provider.read({ key: 'a.json' })), encBuf('{"empty":false}'));
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/a.json']);
    assert.equal(await provider.checkIntegrity({ key: 'a.json' }, hashBytes(body)), 'ok');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 非空远端但目标分支缺失：拒绝初始化（不得把其他分支的仓当空仓）', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-otherbranch-');
  try {
    await seedFiles(bare, 'other-branch', { 'objects/other.json': '{"other":1}' });
    const provider = gitProvider(workdir, bare);
    const err = await provider.connect().then(() => null, (e: unknown) => e);
    assert.ok(isSyncTransportError(err), `expected SyncTransportError, got: ${String(err)}`);
    assert.equal(err.code, 'git-remote-branch-missing');
    assert.equal(err.kind, 'conflict');
    assert.equal(err.retryable, false);
    assert.equal(provider.defaultReadPin, undefined);
    // 远端目标分支仍不存在，也没有被静默创建
    const target = await gitAsync(
      ['--git-dir', bare, 'rev-parse', '--verify', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`],
      tmpdir(),
    ).then((r) => r.stdout.trim(), () => '');
    assert.equal(target, '');
    assert.deepEqual(await remoteTree(bare, 'other-branch'), ['objects/other.json']);
    await expectPinUnavailableReads(provider);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 远端仓库地址无效 → config 错误（不初始化、不建立 pin）', async () => {
  const { root, workdir } = await makeEnv('dsh-t1-badremote-');
  try {
    const missing = join(root, 'does-not-exist.git');
    const provider = gitProvider(workdir, missing);
    const err = await provider.connect().then(() => null, (e: unknown) => e);
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'git-repository-invalid');
    assert.equal(err.kind, 'config');
    assert.equal(err.retryable, false);
    assert.equal(provider.defaultReadPin, undefined);
    await expectPinUnavailableReads(provider);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 非专属目录无 HEAD：不 reset/clean 用户工作区，显式失败且远端不变', async () => {
  const { root, bare } = await makeEnv('dsh-t1-nonmanaged-unborn-');
  const workdir = join(root, 'work-unborn');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    await mkdir(workdir, { recursive: true });
    await gitAsync(['init', '-q', '-b', 'main'], workdir);
    const before = await remoteTree(bare, GIT_V2_DEFAULT_BRANCH);

    const provider = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      id: 'git:nonmanaged-unborn',
    });
    const err = await provider.connect().then(() => null, (e: unknown) => e);
    assert.ok(err !== null, '非专属目录 head 未建立时不得偷偷 reset 填充工作树');
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'git-workdir-not-isolated');
    assert.equal(err.kind, 'config');
    assert.equal(err.retryable, false);
    assert.equal(provider.defaultReadPin, undefined);

    // 工作树未被填充/清理：既没有新对象文件，HEAD 仍未出生
    const head = await gitAsync(['rev-parse', '--verify', '--quiet', 'HEAD'], workdir)
      .then((r) => r.stdout.trim(), () => '');
    assert.equal(head, '');
    await assert.rejects(() => gitAsync(['cat-file', '-e', 'HEAD:objects/manifest.json'], workdir));
    assert.equal(await readFile(join(workdir, '.git', 'HEAD'), 'utf8')
      .then((t) => t.startsWith('ref: ')), true);
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), before);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
