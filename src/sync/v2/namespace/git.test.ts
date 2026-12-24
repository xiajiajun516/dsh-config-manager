import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitExecFn } from '../../git/git-transport.ts';
import { resolveGitV2Namespace } from './git.ts';

const git: GitExecFn = defaultGitExec;

async function run(cwd: string, args: string[]): Promise<void> {
  const res = await git('git', args, { cwd });
  if (res.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
}

async function setupRepo(root: string): Promise<{ bare: string; work: string }> {
  const bare = path.join(root, 'remote.git');
  const work = path.join(root, 'work');
  await run(root, ['init', '--bare', bare]);
  await run(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  await run(root, ['init', '-b', 'main', work]);
  await run(work, ['config', 'user.name', 'Test']);
  await run(work, ['config', 'user.email', 'test@example.com']);
  await run(work, ['remote', 'add', 'origin', bare]);
  return { bare, work };
}

async function commitFile(work: string, rel: string, content: string, message = 'commit'): Promise<void> {
  const abs = path.join(work, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf8');
  await run(work, ['add', rel]);
  await run(work, ['commit', '-m', message]);
}

async function pushBranch(work: string, branch: string): Promise<void> {
  await run(work, ['push', 'origin', `${branch}:${branch}`]);
}

function runGit(cwd: string): (args: string[]) => Promise<{ stdout: string; stderr: string; code: number }> {
  return (args) => git('git', args, { cwd });
}

test('T2 自动分支：空远端使用本地默认分支（unified）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-empty-'));
  try {
    const { bare, work } = await setupRepo(root);
    const res = await resolveGitV2Namespace({
      run: runGit(work), repoUrl: bare, objectsRoot: 'objects',
    });
    assert.equal(res.effectiveBranch, 'main');
    assert.equal(res.mode, 'unified');
    assert.equal(res.defaultBranch, 'main');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：仅 v1 数据的默认分支 → 选默认分支（不再 branch-missing）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-v1-'));
  try {
    const { bare, work } = await setupRepo(root);
    await commitFile(work, 'snapshots/s1.json', '{}');
    await pushBranch(work, 'main');
    const res = await resolveGitV2Namespace({ run: runGit(work), repoUrl: bare, objectsRoot: 'objects' });
    assert.equal(res.effectiveBranch, 'main');
    assert.equal(res.mode, 'unified');
    assert.equal(res.defaultHasV2, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：默认分支有 v2 对象 → 优先默认分支（忽略旧分支）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-unified-'));
  try {
    const { bare, work } = await setupRepo(root);
    await commitFile(work, 'snapshots/s1.json', '{}');
    await commitFile(work, 'objects/manifest.json', '{}');
    await pushBranch(work, 'main');
    await run(work, ['checkout', '--orphan', 'dsh-sync-v2']);
    await commitFile(work, 'objects/manifest.json', '{"legacy":true}');
    await pushBranch(work, 'dsh-sync-v2');
    const res = await resolveGitV2Namespace({ run: runGit(work), repoUrl: bare, objectsRoot: 'objects' });
    assert.equal(res.effectiveBranch, 'main');
    assert.equal(res.mode, 'unified');
    assert.equal(res.defaultHasV2, true);
    assert.equal(res.legacyHasV2, true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：默认分支仅 v1 + dsh-sync-v2 有 v2 → legacy 继续旧分支', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-legacy-'));
  try {
    const { bare, work } = await setupRepo(root);
    await commitFile(work, 'snapshots/s1.json', '{}');
    await pushBranch(work, 'main');
    await run(work, ['checkout', '--orphan', 'dsh-sync-v2']);
    await commitFile(work, 'objects/manifest.json', '{}');
    await pushBranch(work, 'dsh-sync-v2');
    const res = await resolveGitV2Namespace({ run: runGit(work), repoUrl: bare, objectsRoot: 'objects' });
    assert.equal(res.effectiveBranch, 'dsh-sync-v2');
    assert.equal(res.mode, 'legacy');
    assert.equal(res.legacyBranchPresent, true);
    assert.equal(res.legacyHasV2, true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：identity 旧分支优先于泛化 dsh-sync-v2（两者都含 v2）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-identity-'));
  try {
    const { bare, work } = await setupRepo(root);
    await commitFile(work, 'snapshots/s1.json', '{}');
    await pushBranch(work, 'main');
    await run(work, ['checkout', '--orphan', 'dsh-sync-v2']);
    await commitFile(work, 'objects/manifest.json', '{}');
    await pushBranch(work, 'dsh-sync-v2');
    await run(work, ['checkout', '--orphan', 'my-old-v2']);
    await commitFile(work, 'objects/manifest.json', '{}');
    await pushBranch(work, 'my-old-v2');
    const res = await resolveGitV2Namespace({
      run: runGit(work), repoUrl: bare, objectsRoot: 'objects', identityBranch: 'my-old-v2',
    });
    assert.equal(res.effectiveBranch, 'my-old-v2');
    assert.equal(res.mode, 'legacy');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：无 HEAD symref 且多 head、无旧 v2 → 报 git-default-branch-unknown', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-unknown-'));
  try {
    const { bare, work } = await setupRepo(root);
    await commitFile(work, 'snapshots/s1.json', '{}');
    await pushBranch(work, 'main');
    await run(work, ['checkout', '--orphan', 'other']);
    await commitFile(work, 'snapshots/s2.json', '{}');
    await pushBranch(work, 'other');
    await run(bare, ['symbolic-ref', 'HEAD', 'refs/heads/missing-default']);
    await assert.rejects(
      () => resolveGitV2Namespace({ run: runGit(work), repoUrl: bare, objectsRoot: 'objects' }),
      (err: unknown) => (err as { code?: string }).code === 'git-default-branch-unknown',
    );
    const res = await resolveGitV2Namespace({
      run: runGit(work), repoUrl: bare, objectsRoot: 'objects', configuredBranch: 'other',
    });
    assert.equal(res.effectiveBranch, 'other');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：无 HEAD symref 单 head 时取该 head；显式 branch 缺失留给 provider 报 branch-missing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-single-'));
  try {
    const { bare, work } = await setupRepo(root);
    await commitFile(work, 'snapshots/s1.json', '{}');
    await pushBranch(work, 'main');
    await run(bare, ['symbolic-ref', 'HEAD', 'refs/heads/missing-default']);
    const res = await resolveGitV2Namespace({ run: runGit(work), repoUrl: bare, objectsRoot: 'objects' });
    assert.equal(res.effectiveBranch, 'main');
    assert.equal(res.defaultBranch, 'main');
    const explicit = await resolveGitV2Namespace({
      run: runGit(work), repoUrl: bare, objectsRoot: 'objects', configuredBranch: 'release',
    });
    assert.equal(explicit.effectiveBranch, 'release');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：探测失败（远端不可访问）向上抛错，不切换命名空间', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-fail-'));
  try {
    const missing = path.join(root, 'missing.git');
    await assert.rejects(
      () => resolveGitV2Namespace({ run: runGit(root), repoUrl: missing, objectsRoot: 'objects' }),
      (err: unknown) => err instanceof Error,
    );
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T2 自动分支：远端仅剩 dsh-sync-v2 且含 v2 对象 → 按 legacy 继续，不误当默认分支', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-legacy-only-'));
  try {
    const { bare, work } = await setupRepo(root);
    await run(work, ['checkout', '--orphan', 'dsh-sync-v2']);
    await commitFile(work, 'objects/manifest.json', '{"legacy":1}');
    await pushBranch(work, 'dsh-sync-v2');
    const res = await resolveGitV2Namespace({ run: runGit(work), repoUrl: bare, objectsRoot: 'objects' });
    assert.equal(res.effectiveBranch, 'dsh-sync-v2');
    assert.equal(res.mode, 'legacy');
    assert.equal(res.defaultBranch, null);
    assert.equal(res.legacyBranchPresent, true);
    assert.equal(res.legacyHasV2, true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
