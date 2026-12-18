/**
 * T1 v2 workdir 隔离/崩溃恢复（S-03/S-08/S-10，计划 §2.5）。
 *
 * 真实裸远端 + 真实 `<syncDir>/v2/work`；子进程崩溃用真实 `spawn` + kill/exit 注入，
 * 断言最终工作树/远端 tree 与身份文件事实；不触碰任何真实用户仓库。
 */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from './git-provider.ts';
import { normalizeGitRepoUrl } from './git-remote-view.ts';
import type { GitWorkdirNotice } from './git-remote-view.ts';
import { isSyncTransportError } from '../../transport.ts';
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

async function makeEnv(prefix: string): Promise<{ root: string; bare: string; syncDir: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const bare = join(root, 'remote.git');
  const syncDir = join(root, 'sync');
  const workdir = join(syncDir, 'v2', 'work');
  await gitAsync(['init', '--bare', '-q', bare], root);
  return { root, bare, syncDir, workdir };
}

async function seedFiles(bare: string, branch: string, files: Record<string, string>): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-t1-rec-seed-'));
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

function gitProvider(
  workdir: string,
  repoUrl: string,
  notices: GitWorkdirNotice[] = [],
  extra: Record<string, unknown> = {},
): GitProvider {
  return new GitProvider({
    workdir,
    repoUrl,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    id: 'git:recovery',
    onNotice: (notice) => { notices.push(notice); },
    ...extra,
  });
}

async function listedKeys(provider: GitProvider): Promise<string[]> {
  const outcome = await provider.listDetailed('');
  if (outcome.kind !== 'ok') return [`<${outcome.kind}>`];
  return outcome.objects.map((o) => o.key);
}

async function staleSiblings(syncDir: string): Promise<string[]> {
  const v2 = join(syncDir, 'v2');
  const names = await readdir(v2).catch(() => [] as string[]);
  return names.filter((n) => n.startsWith('work.stale-')).sort();
}

function remoteTree(bare: string, branch: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', branch], { encoding: 'utf8' }, (err, stdout) => {
      if (err !== null) reject(err);
      else resolve(String(stdout).split('\n').filter(Boolean).sort());
    });
  });
}

/* ------------------------------------------------------------------ */
/* 身份隔离                                                           */
/* ------------------------------------------------------------------ */

test('S-10：repoUrl 切换 → 旧 workdir 隔离改名到 work.stale-*，新树完整、旧树不可见，不碰用户其它目录', async () => {
  const { root, bare: bareA, syncDir, workdir } = await makeEnv('dsh-t1-switch-');
  const bareB = join(root, 'remote-b.git');
  await gitAsync(['init', '--bare', '-q', bareB], root);
  try {
    await seedFiles(bareA, GIT_V2_DEFAULT_BRANCH, {
      'objects/old.json': '{"from":"A"}',
      'objects/manifest.json': '{"v":"A"}',
    });
    await seedFiles(bareB, GIT_V2_DEFAULT_BRANCH, {
      'objects/new.json': '{"from":"B"}',
      'objects/manifest.json': '{"v":"B"}',
    });
    const userDir = join(root, 'user-repo');
    await mkdir(userDir, { recursive: true });
    await writeFile(join(userDir, 'keep.txt'), 'do-not-touch');
    const userHeadBefore = await readFile(join(userDir, 'keep.txt'), 'utf8');

    const noticesA: GitWorkdirNotice[] = [];
    const providerA = gitProvider(workdir, bareA, noticesA);
    await providerA.connect();
    assert.deepEqual(await listedKeys(providerA), ['manifest.json', 'old.json']);
    assert.equal(noticesA.length, 0, '首次建立不应触发重建');

    const identityPath = join(syncDir, 'v2', 'work-identity.json');
    const identityA = JSON.parse(await readFile(identityPath, 'utf8')) as Record<string, unknown>;
    assert.equal(identityA['schemaVersion'], 1);
    assert.equal(identityA['repoUrlNormalized'], normalizeGitRepoUrl(bareA));
    assert.equal(identityA['branch'], GIT_V2_DEFAULT_BRANCH);
    assert.equal(identityA['objectsRoot'], 'objects');

    const noticesB: GitWorkdirNotice[] = [];
    const providerB = gitProvider(workdir, bareB, noticesB);
    await providerB.connect();
    const rebuilt = noticesB.find((n) => n.kind === 'workdir-rebuilt');
    assert.ok(rebuilt !== undefined, 'repoUrl 不符必须触发 workdir-rebuilt notice');
    if (rebuilt.kind === 'workdir-rebuilt') assert.equal(rebuilt.reason, 'repo-url-mismatch');

    const stale = await staleSiblings(syncDir);
    assert.equal(stale.length, 1, '旧 workdir 必须改名隔离为 work.stale-*');
    assert.ok(stale[0]?.startsWith('work.stale-'));
    const staleStat = await stat(join(syncDir, 'v2', stale[0] as string, '.git'));
    assert.equal(staleStat.isDirectory(), true, '隔离目录保留旧仓库内容');
    const staleFile = await readFile(join(syncDir, 'v2', stale[0] as string, 'objects', 'old.json'), 'utf8');
    assert.equal(staleFile, '{"from":"A"}');

    const identityB = JSON.parse(await readFile(identityPath, 'utf8')) as Record<string, unknown>;
    assert.equal(identityB['repoUrlNormalized'], normalizeGitRepoUrl(bareB));
    assert.deepEqual(await listedKeys(providerB), ['manifest.json', 'new.json']);
    assert.deepEqual(Buffer.from(await providerB.read({ key: 'new.json' })), encBuf('{"from":"B"}'));
    await assert.rejects(() => providerB.read({ key: 'old.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.equal(await providerB.getVersion('old.json'), undefined);

    // 远端各自保持自己的 tree；用户目录未被触碰
    assert.deepEqual(await remoteTree(bareA, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json', 'objects/old.json']);
    assert.deepEqual(await remoteTree(bareB, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json', 'objects/new.json']);
    assert.equal(await readFile(join(userDir, 'keep.txt'), 'utf8'), userHeadBefore);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10：身份文件损坏 → 隔离重建并恢复新 pin', async () => {
  const { root, bare, syncDir, workdir } = await makeEnv('dsh-t1-idcorrupt-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const providerA = gitProvider(workdir, bare);
    await providerA.connect();

    await writeFile(join(syncDir, 'v2', 'work-identity.json'), '{not-json', 'utf8');
    const notices: GitWorkdirNotice[] = [];
    const providerB = gitProvider(workdir, bare, notices);
    await providerB.connect();
    const rebuilt = notices.find((n) => n.kind === 'workdir-rebuilt');
    assert.ok(rebuilt !== undefined, '身份损坏必须隔离重建');
    if (rebuilt.kind === 'workdir-rebuilt') assert.equal(rebuilt.reason, 'identity-corrupt');
    assert.equal((await staleSiblings(syncDir)).length, 1);
    assert.deepEqual(await listedKeys(providerB), ['manifest.json']);
    assert.deepEqual(Buffer.from(await providerB.read({ key: 'manifest.json' })), encBuf('{"v":1}'));
    const restored = JSON.parse(await readFile(join(syncDir, 'v2', 'work-identity.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(restored['repoUrlNormalized'], normalizeGitRepoUrl(bare));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03：工作副本损坏（.git/HEAD 非法）→ 隔离重建并报告 workdir-rebuilt', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-corrupt-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const providerA = gitProvider(workdir, bare);
    await providerA.connect();
    await writeFile(join(workdir, '.git', 'HEAD'), 'garbage-not-a-ref\n', 'utf8');

    const notices: GitWorkdirNotice[] = [];
    const providerB = gitProvider(workdir, bare, notices);
    await providerB.connect();
    const rebuilt = notices.find((n) => n.kind === 'workdir-rebuilt');
    assert.ok(rebuilt !== undefined, '损坏 workdir 必须隔离重建，不得把旧损坏当正常');
    assert.deepEqual(await listedKeys(providerB), ['manifest.json']);
    assert.deepEqual(Buffer.from(await providerB.read({ key: 'manifest.json' })), encBuf('{"v":1}'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 批崩溃恢复（真实子进程）                                            */
/* ------------------------------------------------------------------ */

function childScript(): string {
  const providerUrl = new URL('./git-provider.ts', import.meta.url).href;
  const transportUrl = new URL('../../git/git-transport.ts', import.meta.url).href;
  return `
import { GitProvider } from ${JSON.stringify(providerUrl)};
import { defaultGitExec } from ${JSON.stringify(transportUrl)};

const [workdir, repoUrl, branch, mode] = process.argv.slice(2);
const exec = mode === 'commit-then-die'
  ? async (cmd, args, opts) => {
      if (args.includes('push')) process.exit(9);
      return await defaultGitExec(cmd, args, opts);
    }
  : undefined;
const provider = new GitProvider({
  workdir,
  repoUrl,
  branch,
  isolatedBranch: true,
  id: 'git:child',
  ...(exec === undefined ? {} : { exec }),
});
await provider.connect();
if (mode === 'dirty-batch') {
  await provider.beginBatch();
  await provider.write('staged.json', new TextEncoder().encode('{"staged":true}'));
  // 模拟旧版/外部流程留下的脏工作树残留（新版批内写只缓冲，不落工作树）
  const { writeFile: writeRaw } = await import('node:fs/promises');
  const { join: joinPath } = await import('node:path');
  await writeRaw(joinPath(workdir, 'objects', 'staged.json'), '{"staged":true}', 'utf8');
  process.stdout.write('READY\\n');
  setInterval(() => {}, 1000);
} else if (mode === 'commit-then-die') {
  await provider.beginBatch();
  await provider.write('unpushed.json', new TextEncoder().encode('{"unpushed":true}'));
  await provider.flushBatch('crash before push').catch(() => undefined);
}
`;
}

async function writeChildScript(root: string): Promise<string> {
  const file = join(root, 'crash-child.mts');
  await writeFile(file, childScript(), 'utf8');
  return file;
}

function waitReady(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    const timer = setTimeout(() => reject(new Error(`child READY timeout: ${err}`)), 20_000);
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
      if (out.includes('READY')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => { err += chunk.toString('utf8'); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!out.includes('READY')) reject(new Error(`child exited before READY code=${String(code)} err=${err}`));
    });
  });
}

function waitExit(child: ReturnType<typeof spawn>): Promise<number | null> {
  return new Promise((resolve) => {
    child.on('exit', (code) => resolve(code));
  });
}

test('S-03 崩溃注入：批写入后子进程被强杀（工作树脏）→ 重启 connect 清理脏文件且残留永不出现在列表', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-crash-dirty-');
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const script = await writeChildScript(root);
    child = spawn(process.execPath, [script, workdir, bare, GIT_V2_DEFAULT_BRANCH, 'dirty-batch'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitReady(child);
    await stat(join(workdir, 'objects', 'staged.json'));
    child.kill('SIGKILL');
    await waitExit(child);

    const notices: GitWorkdirNotice[] = [];
    const provider = gitProvider(workdir, bare, notices);
    await provider.connect();
    const recovered = notices.find((n) => n.kind === 'workdir-recovered');
    assert.ok(recovered !== undefined, '脏工作树 must trigger recovery');
    if (recovered.kind === 'workdir-recovered') assert.equal(recovered.reason, 'dirty-objects');

    await assert.rejects(() => stat(join(workdir, 'objects', 'staged.json')));
    assert.equal((await gitAsync(['status', '--porcelain'], workdir)).stdout.trim(), '');
    assert.deepEqual(await listedKeys(provider), ['manifest.json']);
    await assert.rejects(() => provider.read({ key: 'staged.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.equal(await provider.getVersion('staged.json'), undefined);
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
  } finally {
    if (child !== undefined && child.exitCode === null) child.kill('SIGKILL');
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 崩溃注入：commit 后 push 前子进程退出 → 重启 connect 丢弃未推送提交，远端 tree 不变', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-crash-push-');
  let child: ReturnType<typeof spawn> | undefined;
  try {
    const pinOid = await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const script = await writeChildScript(root);
    child = spawn(process.execPath, [script, workdir, bare, GIT_V2_DEFAULT_BRANCH, 'commit-then-die'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exitCode = await waitExit(child);
    assert.equal(exitCode, 9, '子进程必须在 push 前退出（模拟崩溃）');

    const headAfterCrash = (await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim();
    assert.notEqual(headAfterCrash, pinOid, '崩溃后本地 HEAD 应停留在未推送提交');
    await stat(join(workdir, 'objects', 'unpushed.json'));

    const notices: GitWorkdirNotice[] = [];
    const provider = gitProvider(workdir, bare, notices);
    const pin = await provider.openRemotePin();
    assert.equal(pin.kind, 'git-commit');
    if (pin.kind === 'git-commit') assert.equal(pin.oid, pinOid);
    const recovered = notices.find((n) => n.kind === 'workdir-recovered');
    assert.ok(recovered !== undefined, '未推送本地提交必须被恢复清理');
    if (recovered.kind === 'workdir-recovered') assert.equal(recovered.reason, 'local-ahead');

    assert.equal((await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim(), pinOid);
    await assert.rejects(() => stat(join(workdir, 'objects', 'unpushed.json')));
    assert.equal((await gitAsync(['status', '--porcelain'], workdir)).stdout.trim(), '');
    assert.deepEqual(await listedKeys(provider), ['manifest.json']);
    await assert.rejects(() => provider.read({ key: 'unpushed.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
    assert.equal(
      (await gitAsync(['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`], root)).stdout.trim(),
      pinOid,
      '远端分支必须保持崩溃前提交',
    );
  } finally {
    if (child !== undefined && child.exitCode === null) child.kill('SIGKILL');
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-03 abortBatch 幂等：回滚未推送批改动并清理 objectsRoot，defaultPin/远端不变', async () => {
  const { root, bare, workdir } = await makeEnv('dsh-t1-abort-');
  try {
    await seedFiles(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    const pin = provider.defaultReadPin;
    assert.ok(pin !== undefined);

    await provider.beginBatch();
    await provider.write('tmp.json', enc('{"tmp":true}'));
    // 批内写只缓冲：flush 之前不触碰工作树
    await assert.rejects(() => stat(join(workdir, 'objects', 'tmp.json')));
    await provider.abortBatch();
    // abort 丢弃缓冲，工作树保持干净
    await assert.rejects(() => stat(join(workdir, 'objects', 'tmp.json')));
    await provider.abortBatch(); // 幂等
    assert.deepEqual(provider.defaultReadPin, pin);
    assert.equal((await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim(),
      (await gitAsync(['--git-dir', bare, 'rev-parse', `refs/heads/${GIT_V2_DEFAULT_BRANCH}`], root)).stdout.trim());
    assert.equal((await gitAsync(['status', '--porcelain'], workdir)).stdout.trim(), '');
    assert.deepEqual(await listedKeys(provider), ['manifest.json']);
    await assert.rejects(() => provider.read({ key: 'tmp.json' }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'notfound');
      return true;
    });
    assert.deepEqual(await remoteTree(bare, GIT_V2_DEFAULT_BRANCH), ['objects/manifest.json']);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 空远端 + 本地残留旧分支/旧对象：managed v2 workdir 隔离重建，首次写入是独立根提交且旧对象不出现', async () => {
  const { root, bare, syncDir, workdir } = await makeEnv('dsh-t1-empty-stale-');
  const branch = GIT_V2_DEFAULT_BRANCH;
  try {
    const oldOid = await seedFiles(bare, branch, {
      'objects/old.json': '{"old":true}',
      'objects/manifest.json': '{"v":1}',
    });
    const provider = gitProvider(workdir, bare);
    await provider.connect();
    assert.deepEqual(await listedKeys(provider), ['manifest.json', 'old.json']);
    assert.equal(
      (await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim(),
      oldOid,
    );

    // 远端被清空（分支引用删除；旧对象仍在裸仓对象库但不再可达）
    await gitAsync(['--git-dir', bare, 'update-ref', '-d', `refs/heads/${branch}`], tmpdir());
    await gitAsync(['--git-dir', bare, 'symbolic-ref', '-d', 'HEAD'], tmpdir()).catch(() => undefined);
    const refsBefore = await gitAsync(['--git-dir', bare, 'show-ref'], tmpdir()).then((r) => r.stdout.trim(), () => '');
    assert.equal(refsBefore, '');

    const notices: GitWorkdirNotice[] = [];
    const provider2 = gitProvider(workdir, bare, notices);
    const pin = await provider2.openRemotePin();
    assert.equal(pin.kind, 'git-commit');
    const rebuilt = notices.find((n) => n.kind === 'workdir-rebuilt');
    assert.ok(rebuilt !== undefined, '空远端 + 本地旧历史必须隔离重建 managed v2 workdir');
    if (rebuilt.kind === 'workdir-rebuilt') assert.equal(rebuilt.reason, 'empty-remote-stale-state');
    assert.equal((await staleSiblings(syncDir)).length, 1, '旧 workdir 保留在 work.stale-*');
    assert.equal((await provider2.listDetailed('')).kind, 'missing');

    const body = { 'objects/new.json': '{"new":true}' };
    await provider2.write('new.json', enc('{"new":true}'));
    assert.deepEqual(await remoteTree(bare, branch), Object.keys(body));
    assert.equal(
      (await gitAsync(['--git-dir', bare, 'cat-file', 'blob', `${branch}:objects/new.json`], tmpdir())).stdout,
      '{"new":true}',
    );
    // 独立根提交：远端分支只有本次新提交，无旧祖先
    assert.equal((await gitAsync(['--git-dir', bare, 'rev-list', '--count', branch], tmpdir())).stdout.trim(), '1');
    const parentLine = (await gitAsync(['--git-dir', bare, 'rev-list', '--parents', '-n', '1', branch], tmpdir())).stdout.trim();
    assert.equal(parentLine.split(/\s+/).length, 1, '首次写入必须是独立根提交（无旧父提交）');
    const reachable = (await gitAsync(['--git-dir', bare, 'rev-list', branch], tmpdir())).stdout.trim().split('\n');
    assert.equal(reachable.includes(oldOid), false, '远端分支历史不得包含旧提交');
    // 旧对象不再出现在新 pin/工作树中
    const remoteKeys = await remoteTree(bare, branch);
    assert.equal(remoteKeys.includes('objects/old.json'), false);
    assert.equal(await provider2.read({ key: 'old.json' }).then(() => true, () => false), false);
    await assert.rejects(() => stat(join(workdir, 'objects', 'old.json')));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('S-10 空远端 + 非 managed 目录有本地历史：显式失败，不 reset/clean 用户工作区', async () => {
  const { root, bare } = await makeEnv('dsh-t1-empty-nonmanaged-');
  const workdir = join(root, 'user-history');
  try {
    await gitAsync(['init', '-q', '-b', 'main', workdir], root);
    await gitAsync(['config', 'user.email', 't@t'], workdir);
    await gitAsync(['config', 'user.name', 't'], workdir);
    await writeFile(join(workdir, 'old.json'), '{"old":true}');
    await gitAsync(['add', '-A'], workdir);
    await gitAsync(['commit', '-q', '-m', 'user commit'], workdir);
    const headBefore = (await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim();

    const provider = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:nonmanaged-empty',
    });
    const err = await provider.connect().then(() => null, (e: unknown) => e);
    assert.ok(err !== null, '非 managed 有历史目录在空远端必须显式失败');
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'git-empty-remote-local-history');
    assert.equal(err.kind, 'config');
    assert.equal(err.retryable, false);
    assert.equal(provider.defaultReadPin, undefined);

    // 用户工作区完全未被 reset/clean
    assert.equal((await gitAsync(['rev-parse', 'HEAD'], workdir)).stdout.trim(), headBefore);
    assert.equal(await readFile(join(workdir, 'old.json'), 'utf8'), '{"old":true}');
    assert.equal((await gitAsync(['status', '--porcelain'], workdir)).stdout.trim(), '');
    // 远端仍为空
    const refs = await gitAsync(['--git-dir', bare, 'show-ref'], tmpdir()).then((r) => r.stdout.trim(), () => '');
    assert.equal(refs, '');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
