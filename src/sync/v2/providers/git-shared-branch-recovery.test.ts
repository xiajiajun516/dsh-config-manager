import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitProvider } from './git-provider.ts';
import type { GitWorkdirNotice } from './git-remote-view.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';
import { isSyncTransportError } from '../../transport.ts';
import { createInMemoryGitHub } from '../../../../tests/helpers/in-memory-git.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const memGit = createInMemoryGitHub();

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args);
}

async function seedRemote(root: string): Promise<{ bare: string; seed: string }> {
  const bare = join(root, 'remote.git');
  const seed = join(root, 'seed');
  git(root, ['init', '--bare', bare]);
  git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(root, ['init', '-b', 'main', seed]);
  git(seed, ['config', 'user.name', 'T']);
  git(seed, ['config', 'user.email', 't@e']);
  git(seed, ['remote', 'add', 'origin', bare]);
  await mkdir(join(seed, 'snapshots'), { recursive: true });
  await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":1}\n');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'v1 seed']);
  git(seed, ['push', 'origin', 'main']);
  return { bare, seed };
}

async function commitAndPushV1(seed: string, rel: string, content: string): Promise<string> {
  const abs = join(seed, rel);
  await mkdir(join(abs, '..'), { recursive: true });
  await writeFile(abs, content);
  git(seed, ['add', rel]);
  git(seed, ['commit', '-m', `v1 ${rel}`]);
  git(seed, ['push', 'origin', 'main']);
  return git(seed, ['rev-parse', 'HEAD']);
}

async function commitAndPushV2(seed: string, key: string, content: string): Promise<string> {
  git(seed, ['fetch', 'origin', 'main']);
  git(seed, ['checkout', '-B', 'main', 'origin/main']);
  const abs = join(seed, key);
  await mkdir(join(abs, '..'), { recursive: true });
  await writeFile(abs, content);
  git(seed, ['add', key]);
  git(seed, ['commit', '-m', `v2 ${key}`]);
  git(seed, ['push', 'origin', 'main']);
  return git(seed, ['rev-parse', 'HEAD']);
}

test('T4①：v1 并发提交期间 v2 push 非快进 → fetch+merge+重试成功，双方数据保留', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-recover-v1-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const { bare, seed } = await seedRemote(root);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:recover-v1', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('skills/mine.md', enc('mine\n'));
    const v1Oid = await commitAndPushV1(seed, 'snapshots/s2.json', '{"v1":2}\n');
    await p.flushBatch('v2 with v1 race');
    const files = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(files.includes('snapshots/s2.json'), '并发 v1 文件必须保留');
    assert.ok(files.includes('objects/skills/mine.md'), 'v2 对象必须成功推送');
    assert.equal(git(bare, ['show', 'main:snapshots/s2.json']), '{"v1":2}');
    const head = git(bare, ['rev-parse', 'main']);
    assert.notEqual(head, v1Oid);
    assert.equal(git(bare, ['merge-base', '--is-ancestor', v1Oid, 'main']) === '' ? 'ok' : 'no', 'ok');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T4②：v2 并发改动 objectsRoot → 不覆盖不 force；managed workdir 回到远端 pin 并清理 objectsRoot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-recover-v2-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const { bare, seed } = await seedRemote(root);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:recover-v2', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('skills/mine.md', enc('mine\n'));
    const remoteTip = await commitAndPushV2(seed, 'objects/skills/theirs.md', 'theirs\n');
    await assert.rejects(() => p.flushBatch('v2 conflict'), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'git-non-fast-forward');
      return true;
    });
    const files = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(files.includes('objects/skills/theirs.md'), '对方对象不得被覆盖');
    assert.ok(!files.includes('objects/skills/mine.md'), '冲突方对象不得强行推送');
    assert.equal(git(bare, ['rev-parse', 'main']), remoteTip);
    assert.equal(git(workdir, ['rev-parse', 'HEAD']), remoteTip, 'managed workdir 应重置到远端 pin');
    const workFiles = git(workdir, ['ls-files']).split('\n').filter((f) => f.startsWith('objects/'));
    assert.deepEqual(workFiles, ['objects/skills/theirs.md'], 'objectsRoot 应清理为远端内容');
    // 下一轮可正常基于远端同步
    await p.openRemotePin();
    await p.beginBatch();
    await p.write('skills/next.md', enc('next\n'));
    await p.flushBatch('next round');
    const after = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(after.includes('objects/skills/next.md'));
    assert.ok(after.includes('objects/skills/theirs.md'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T4③：非 managed workdir 冲突仍失败且不清用户目录', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-recover-nonmanaged-'));
  const workdir = join(root, 'plain-work');
  try {
    const { bare, seed } = await seedRemote(root);
    git(root, ['clone', bare, workdir]);
    git(workdir, ['config', 'user.name', 'T']);
    git(workdir, ['config', 'user.email', 't@e']);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:recover-nonmanaged', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('skills/mine.md', enc('mine\n'));
    await commitAndPushV2(seed, 'objects/skills/theirs.md', 'theirs\n');
    await assert.rejects(() => p.flushBatch('nonmanaged conflict'), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'git-non-fast-forward');
      return true;
    });
    assert.equal(git(workdir, ['status', '--porcelain']), '', '非 managed 目录不得被 reset/clean 破坏');
    const files = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(!files.includes('objects/skills/mine.md'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T4④：managed reconcile 遇到 head/pin 分叉 → reset+clean 并 notice，不再永久 git-non-fast-forward', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-recover-diverged-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const { bare, seed } = await seedRemote(root);
    const notices: GitWorkdirNotice[] = [];
    const p = new GitProvider({
      workdir, repoUrl: bare, isolatedBranch: true, id: 'git:diverged',
      exec: memGit.exec, execBytes: memGit.execBytes,
      onNotice: (n) => { notices.push(n); },
    });
    await p.connect();
    // 本地制造一个未推送提交
    git(workdir, ['config', 'user.name', 'T']);
    git(workdir, ['config', 'user.email', 't@e']);
    await mkdir(join(workdir, 'objects'), { recursive: true });
    await writeFile(join(workdir, 'objects', 'local-only.json'), 'local\n');
    git(workdir, ['add', 'objects/local-only.json']);
    git(workdir, ['commit', '-m', 'local unpushed']);
    // 远端同时推进
    await commitAndPushV1(seed, 'snapshots/s3.json', '{"v1":3}\n');
    const remoteTip = git(bare, ['rev-parse', 'main']);
    await p.openRemotePin();
    assert.equal(git(workdir, ['rev-parse', 'HEAD']), remoteTip);
    assert.ok(notices.some((n) => n.kind === 'workdir-recovered' && n.reason === 'diverged'), '应发出 diverged notice');
    const workFiles = git(workdir, ['ls-files']).split('\n').filter(Boolean);
    assert.ok(!workFiles.includes('objects/local-only.json'));
    assert.ok(workFiles.includes('snapshots/s3.json'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B1：非 managed 仓库自动探测失败后历史与工作树不被改动、不产生 shallow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-b1-nonmanaged-'));
  const workdir = join(root, 'plain-work');
  try {
    const { bare, seed } = await seedRemote(root);
    git(root, ['clone', bare, workdir]);
    git(workdir, ['config', 'user.name', 'T']);
    git(workdir, ['config', 'user.email', 't@e']);
    await writeFile(join(workdir, 'snapshots', 'local.json'), '{"local":1}\n');
    git(workdir, ['add', 'snapshots/local.json']);
    git(workdir, ['commit', '-m', 'local diverge']);
    const countBefore = git(workdir, ['rev-list', '--count', 'HEAD']);
    await commitAndPushV1(seed, 'snapshots/s2.json', '{"v1":2}\n');
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:b1-nonmanaged', exec: memGit.exec, execBytes: memGit.execBytes });
    await assert.rejects(() => p.connect());
    assert.equal(git(workdir, ['rev-list', '--count', 'HEAD']), countBefore, '非 managed 历史不得被截断');
    await assert.rejects(stat(join(workdir, '.git', 'shallow')), '非 managed 不得产生 shallow');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
