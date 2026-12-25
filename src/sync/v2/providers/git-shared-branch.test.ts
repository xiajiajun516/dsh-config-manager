import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitProvider } from './git-provider.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';
import { isSyncTransportError } from '../../transport.ts';
import { createInMemoryGitHub } from '../../../../tests/helpers/in-memory-git.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const memGit = createInMemoryGitHub();
const defaultGitExec = memGit.exec;

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args);
}

async function makeBare(root: string, withV1: boolean): Promise<string> {
  const bare = join(root, 'remote.git');
  git(root, ['init', '--bare', bare]);
  git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  if (withV1) {
    const seed = join(root, 'seed');
    git(root, ['init', '-b', 'main', seed]);
    git(seed, ['config', 'user.name', 'T']);
    git(seed, ['config', 'user.email', 't@e']);
    git(seed, ['remote', 'add', 'origin', bare]);
    await mkdir(join(seed, 'snapshots'), { recursive: true });
    await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":true}\n');
    await mkdir(join(seed, 'blobs'), { recursive: true });
    await writeFile(join(seed, 'blobs', 'b1.bin'), 'blob\n');
    git(seed, ['add', '.']);
    git(seed, ['commit', '-m', 'v1 seed']);
    git(seed, ['push', 'origin', 'main']);
  }
  return bare;
}

async function addLegacyBranch(root: string, bare: string): Promise<void> {
  const seed = join(root, 'legacy-seed');
  git(root, ['init', '-b', 'dsh-sync-v2', seed]);
  git(seed, ['config', 'user.name', 'T']);
  git(seed, ['config', 'user.email', 't@e']);
  git(seed, ['remote', 'add', 'origin', bare]);
  await mkdir(join(seed, 'objects'), { recursive: true });
  await writeFile(join(seed, 'objects', 'manifest.json'), '{"legacy":true}\n');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'legacy v2']);
  git(seed, ['push', 'origin', 'dsh-sync-v2']);
}

test('T3：v1-only 远端自动选默认分支，写入 objects/ 且保留 v1 文件字节', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-shared-v1-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, true);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:v1-only', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('manifest.json', enc('{"v2":true}\n'));
    await p.write('skills/a.md', enc('alpha\n'));
    await p.flushBatch('v2 write');
    const files = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.deepEqual(files, ['blobs/b1.bin', 'objects/manifest.json', 'objects/skills/a.md', 'snapshots/s1.json']);
    const blob = git(bare, ['show', 'main:snapshots/s1.json']);
    assert.equal(blob, '{"v1":true}');
    const tip = await p.probeRemoteTip();
    assert.equal(tip.kind, 'ok');
    assert.match(tip.token, /^present:[0-9a-f]{40,64}$/);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T3：旧 dsh-sync-v2 数据自动继续旧分支，不写默认分支', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-shared-legacy-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, true);
    await addLegacyBranch(root, bare);
    const mainBefore = git(bare, ['rev-parse', 'refs/heads/main']);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:legacy', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('skills/b.md', enc('beta\n'));
    await p.flushBatch('legacy write');
    assert.equal(git(bare, ['rev-parse', 'refs/heads/main']), mainBefore, '默认分支不得被自动写入');
    const legacyFiles = git(bare, ['ls-tree', '-r', '--name-only', 'dsh-sync-v2']).split('\n').filter(Boolean).sort();
    assert.deepEqual(legacyFiles, ['objects/manifest.json', 'objects/skills/b.md']);
    assert.equal(git(bare, ['show', 'main:snapshots/s1.json']), '{"v1":true}');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T3：显式 git.branch 缺失 → git-remote-branch-missing；存在则直接使用', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-shared-explicit-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, true);
    const missing = new GitProvider({ workdir, repoUrl: bare, branch: 'release', isolatedBranch: true, id: 'git:missing', exec: memGit.exec, execBytes: memGit.execBytes });
    await assert.rejects(() => missing.connect(), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'git-remote-branch-missing');
      return true;
    });
    const p = new GitProvider({ workdir: join(root, 'v2b', 'work'), repoUrl: bare, branch: 'main', isolatedBranch: true, id: 'git:explicit', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('manifest.json', enc('{"v2":true}\n'));
    await p.flushBatch('explicit write');
    const files = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.deepEqual(files, ['blobs/b1.bin', 'objects/manifest.json', 'snapshots/s1.json']);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T3：空远端用本地默认分支初始化，推送后远端只有 objects/', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-shared-empty-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, false);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:empty', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    await p.beginBatch();
    await p.write('manifest.json', enc('{"v2":true}\n'));
    await p.flushBatch('empty init');
    const branches = git(bare, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']).split('\n').filter(Boolean);
    assert.equal(branches.length, 1, '空远端只建一个本地默认分支');
    const files = git(bare, ['ls-tree', '-r', '--name-only', branches[0]!]).split('\n').filter(Boolean).sort();
    assert.deepEqual(files, ['objects/manifest.json']);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T5：managed v2 workdir 只落地 objectsRoot，HEAD 树仍含 v1 全树，推送保留 v1', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-sparse-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, true);
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:sparse', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    const workFiles = git(workdir, ['ls-files', '-t']).split('\n').filter((l) => l.startsWith('H ')).map((l) => l.slice(2)).sort();
    assert.deepEqual(workFiles, [], '初始工作树不应落地 v1 snapshots/blobs');
    const headTree = git(workdir, ['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(Boolean).sort();
    assert.ok(headTree.includes('snapshots/s1.json'), 'HEAD 树必须仍含 v1 全树');
    assert.ok(headTree.includes('blobs/b1.bin'));
    await p.beginBatch();
    await p.write('manifest.json', enc('{"v2":true}\n'));
    await p.write('skills/a.md', enc('alpha\n'));
    await p.flushBatch('sparse write');
    const remoteFiles = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(remoteFiles.includes('snapshots/s1.json'));
    assert.ok(remoteFiles.includes('objects/manifest.json'));
    const workAfter = git(workdir, ['ls-files', '-t']).split('\n').filter((l) => l.startsWith('H ')).map((l) => l.slice(2)).sort();
    assert.deepEqual(workAfter, ['objects/manifest.json', 'objects/skills/a.md'], '工作树只落地 objectsRoot');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('T5：传输层拒绝 --filter 时回落全量 fetch，仍可读写推送', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-sparse-fallback-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, true);
    let filterRejected = 0;
    const p = new GitProvider({
      workdir, repoUrl: bare, isolatedBranch: true, id: 'git:sparse-fallback',
      execBytes: memGit.execBytes,
      exec: async (cmd, args, opts) => {
        if (args.includes('fetch') && args.includes('--filter=blob:none')) {
          filterRejected += 1;
          return { stdout: '', stderr: 'fatal: filtering not supported by server', code: 128 };
        }
        return await defaultGitExec(cmd, args, opts);
      },
    });
    await p.connect();
    assert.ok(filterRejected > 0, '应尝试过 partial fetch');
    await p.beginBatch();
    await p.write('manifest.json', enc('{"v2":true}\n'));
    await p.flushBatch('fallback write');
    const remoteFiles = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(remoteFiles.includes('snapshots/s1.json'));
    assert.ok(remoteFiles.includes('objects/manifest.json'));
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});

test('B1：managed connect 自动分支探测后无 .git/shallow，历史提交数不变', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-git-b1-connect-'));
  const workdir = join(root, 'v2', 'work');
  try {
    const bare = await makeBare(root, true);
    const extra = join(root, 'extra');
    git(root, ['clone', bare, extra]);
    git(extra, ['config', 'user.name', 'T']);
    git(extra, ['config', 'user.email', 't@e']);
    for (let i = 2; i <= 4; i += 1) {
      await writeFile(join(extra, 'snapshots', `s${i}.json`), `{"v1":${i}}\n`);
      git(extra, ['add', '.']);
      git(extra, ['commit', '-m', `commit ${i}`]);
      git(extra, ['push', 'origin', 'main']);
    }
    const p = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:b1-connect', exec: memGit.exec, execBytes: memGit.execBytes });
    await p.connect();
    assert.equal(git(workdir, ['rev-list', '--count', 'HEAD']), '4', '自动探测不得截断历史');
    await assert.rejects(stat(join(workdir, '.git', 'shallow')), 'managed workdir 不得变成 shallow');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(root, { recursive: true, force: true });
  }
});
