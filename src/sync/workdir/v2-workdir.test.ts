import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { zhMsg } from '../../core/messages.ts';
import { withWorkdirLock } from '../../utils/workdir-lock.ts';
import { GitTransportError } from '../git/git-transport.ts';
import { GIT_V2_DEFAULT_BRANCH } from '../v2/providers/git-provider.ts';
import { rebuildWorkdirChecked } from './rebuild-guard.ts';
import { createInMemoryGitHub } from '../../../tests/helpers/in-memory-git.ts';
import {
  clearV2WorkdirInspectCache,
  invalidateV2WorkdirInspectCache,
  V2GitWorkDir,
} from './v2-workdir.ts';

const memGit = createInMemoryGitHub();
const defaultGitExec = memGit.exec;

async function runGit(cwd: string, args: string[]): Promise<string> {
  const res = await defaultGitExec('git', args, {
    cwd,
    timeoutMs: 30_000,
    env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
  });
  assert.equal(res.code, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

async function makeTempDir(t: test.TestContext, prefix = 'dshcm-v2-workdir-'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(async () => {
    clearV2WorkdirInspectCache();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

async function makeBareRepo(dir: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  await runGit(dir, ['init', '--bare']);
  return dir;
}

/** 在给定远端 bare 仓库的指定分支写入文件并提交推送。 */
async function seedRemoteBranch(
  bareDir: string,
  scratchDir: string,
  branch: string,
  files: Record<string, string>,
): Promise<void> {
  await fs.mkdir(scratchDir, { recursive: true });
  await runGit(scratchDir, ['init']);
  await runGit(scratchDir, ['remote', 'add', 'origin', bareDir]);
  await runGit(scratchDir, ['checkout', '--orphan', branch]);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(scratchDir, ...rel.split('/'));
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf8');
  }
  await runGit(scratchDir, ['add', '-A']);
  await runGit(scratchDir, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', 'seed']);
  await runGit(scratchDir, ['push', 'origin', `HEAD:${branch}`]);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

test('v2 工作副本不存在时 inspectWorkDir 返回 exists:false 且不创建目录', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const controller = new V2GitWorkDir({ workDir: v2Work, repoUrl: 'https://example.invalid/repo.git', exec: memGit.exec });

  const facts = await controller.inspectWorkDir({ detail: true });
  assert.equal(facts.path, v2Work);
  assert.equal(facts.exists, false);
  assert.equal(facts.match, false);
  assert.equal(facts.origin, null);
  assert.equal(facts.ahead, null);
  assert.equal(facts.remoteSnapshots, null);
  await assert.rejects(fs.stat(v2Work), '只读自检绝不能创建不存在的工作副本目录');
});

test('v2 工作副本自检：孤立空分支 → 推送后 remoteSnapshots > 0 → 未推提交与脏树准确识别', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const bare = await makeBareRepo(path.join(root, 'remote.git'));
  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const controller = new V2GitWorkDir({ workDir: v2Work, repoUrl: bare, branch: GIT_V2_DEFAULT_BRANCH, exec: memGit.exec });

  // 通过 relink 初始化空 v2 工作副本（unborn dsh-sync-v2 分支）
  await controller.rebuildWorkDir('relink');
  const initial = await controller.inspectWorkDir({ detail: true });
  assert.equal(initial.exists, true);
  assert.equal(initial.match, true);
  assert.equal(initial.ahead, 0, 'unborn 分支领先提交数应确知为 0');
  assert.deepEqual(initial.commits, []);
  assert.equal(initial.dirty, false);
  assert.equal(initial.remoteSnapshots, 0);

  // 本地提交并推送到远端 dsh-sync-v2
  await fs.mkdir(path.join(v2Work, 'objects'), { recursive: true });
  await fs.writeFile(path.join(v2Work, 'objects', 'manifest.json'), '{"schemaVersion":2}', 'utf8');
  await runGit(v2Work, ['add', '-A']);
  await runGit(v2Work, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', 'first v2 sync']);
  await runGit(v2Work, ['push', '-u', 'origin', GIT_V2_DEFAULT_BRANCH]);

  invalidateV2WorkdirInspectCache(v2Work);
  const synced = await controller.inspectWorkDir({ detail: true });
  assert.equal(synced.ahead, 0);
  assert.deepEqual(synced.commits, []);
  assert.equal(synced.dirty, false);
  assert.equal(synced.remoteSnapshots, 1);

  // 再做一个本地未推提交 + 脏文件
  await fs.writeFile(path.join(v2Work, 'objects', 'a.json'), '{"a":1}', 'utf8');
  await runGit(v2Work, ['add', '-A']);
  await runGit(v2Work, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', 'local unpushed']);
  await fs.writeFile(path.join(v2Work, 'objects', 'dirty.tmp'), 'x', 'utf8');

  invalidateV2WorkdirInspectCache(v2Work);
  const dirtyAhead = await controller.inspectWorkDir({ detail: true });
  assert.equal(dirtyAhead.ahead, 1);
  assert.equal(dirtyAhead.commits?.length, 1);
  assert.equal(dirtyAhead.commits?.[0]?.subject, 'local unpushed');
  assert.equal(dirtyAhead.dirty, true);
  assert.equal(dirtyAhead.remoteSnapshots, 1);
});

test('更换仓库地址后 inspect 报 mismatch，relink 非破坏更新 origin 且保留本地提交', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const bareA = await makeBareRepo(path.join(root, 'remote-a.git'));
  const bareB = await makeBareRepo(path.join(root, 'remote-b.git'));
  const v2Work = path.join(root, 'sync', 'v2', 'work');

  const ctrlA = new V2GitWorkDir({ workDir: v2Work, repoUrl: bareA, exec: memGit.exec });
  await ctrlA.rebuildWorkDir('relink');
  await fs.mkdir(path.join(v2Work, 'objects'), { recursive: true });
  await fs.writeFile(path.join(v2Work, 'objects', 'keep.txt'), 'local-data', 'utf8');
  await runGit(v2Work, ['add', '-A']);
  await runGit(v2Work, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', 'keep me']);

  // 配置地址换成 bareB
  const ctrlB = new V2GitWorkDir({ workDir: v2Work, repoUrl: bareB, exec: memGit.exec });
  const before = await ctrlB.inspectWorkDir({ detail: true });
  assert.equal(before.exists, true);
  assert.equal(before.match, false);
  assert.equal(before.origin, bareA);

  const after = await rebuildWorkdirChecked(ctrlB, 'relink', zhMsg);
  assert.equal(after.match, true);
  assert.equal(after.origin, bareB);
  assert.equal(after.pushUrl, bareB);
  assert.equal(await fs.readFile(path.join(v2Work, 'objects', 'keep.txt'), 'utf8'), 'local-data');
});

test('阶段1：自动模式 rebuild 解析默认分支并签出，不产生 shallow 历史截断', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const bare = await makeBareRepo(path.join(root, 'remote.git'));
  await runGit(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  await seedRemoteBranch(bare, path.join(root, 'seed'), 'main', {
    'snapshots/s1.json': '{"v1":true}\n',
    'objects/manifest.json': '{"v2":true}\n',
  });
  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const controller = new V2GitWorkDir({ workDir: v2Work, repoUrl: bare, exec: memGit.exec });
  await controller.rebuildWorkDir('relink');
  const facts = await controller.inspectWorkDir({ detail: true });
  assert.equal(facts.exists, true);
  assert.equal(facts.remoteSnapshots, 1, '自动解析 main 并统计 objects/ 下对象');
  const branch = await runGit(v2Work, ['rev-parse', '--abbrev-ref', 'HEAD']);
  assert.equal(branch, 'main');
  await assert.rejects(fs.stat(path.join(v2Work, '.git', 'shallow')), '自动探测不得把 workdir 变成 shallow');
});

test('reclone 重建 <syncDir>/v2/work 并恢复远端 dsh-sync-v2 分支；非空无 .git 目录拒绝删除', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const bare = await makeBareRepo(path.join(root, 'remote.git'));
  await seedRemoteBranch(bare, path.join(root, 'seed'), GIT_V2_DEFAULT_BRANCH, {
    'objects/manifest.json': '{"from":"remote"}',
  });

  // 安全边界：非空且无 .git 必须拒绝
  const foreignDir = path.join(root, 'foreign-dir');
  await fs.mkdir(foreignDir, { recursive: true });
  await fs.writeFile(path.join(foreignDir, 'important.txt'), 'do-not-delete', 'utf8');
  const foreignCtrl = new V2GitWorkDir({ workDir: foreignDir, repoUrl: bare, exec: memGit.exec });
  await assert.rejects(
    () => foreignCtrl.rebuildWorkDir('reclone'),
    (err: unknown) => err instanceof GitTransportError,
  );
  assert.equal(await fs.readFile(path.join(foreignDir, 'important.txt'), 'utf8'), 'do-not-delete');

  // 正常工作副本 reclone：丢弃本地提交并签出远端 dsh-sync-v2
  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const ctrl = new V2GitWorkDir({ workDir: v2Work, repoUrl: bare, exec: memGit.exec });
  await ctrl.rebuildWorkDir('relink');
  await fs.writeFile(path.join(v2Work, 'local-only.txt'), 'discard', 'utf8');

  const rebuilt = await rebuildWorkdirChecked(ctrl, 'reclone', zhMsg);
  assert.equal(rebuilt.exists, true);
  assert.equal(rebuilt.match, true);
  const detailed = await ctrl.inspectWorkDir({ detail: true });
  assert.equal(detailed.ahead, 0);
  assert.equal(detailed.remoteSnapshots, 1);
  assert.equal(await runGit(v2Work, ['rev-parse', '--abbrev-ref', 'HEAD']), GIT_V2_DEFAULT_BRANCH);
  assert.equal(
    await fs.readFile(path.join(v2Work, 'objects', 'manifest.json'), 'utf8'),
    '{"from":"remote"}',
  );
  await assert.rejects(fs.stat(path.join(v2Work, 'local-only.txt')));
});

test('adopt：脏工作树拒绝；非法远端目录拒绝；合法不相交历史成功合并且不丢本地提交', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const bareGood = await makeBareRepo(path.join(root, 'remote-good.git'));
  await seedRemoteBranch(bareGood, path.join(root, 'seed-good'), GIT_V2_DEFAULT_BRANCH, {
    'objects/remote.json': '{"side":"remote"}',
  });
  const bareBad = await makeBareRepo(path.join(root, 'remote-bad.git'));
  await seedRemoteBranch(bareBad, path.join(root, 'seed-bad'), GIT_V2_DEFAULT_BRANCH, {
    'unrelated-app/index.js': 'console.log(1)',
  });

  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const ctrlInit = new V2GitWorkDir({ workDir: v2Work, repoUrl: bareGood, exec: memGit.exec });
  await ctrlInit.rebuildWorkDir('relink');
  await fs.mkdir(path.join(v2Work, 'objects'), { recursive: true });
  await fs.writeFile(path.join(v2Work, 'objects', 'local.json'), '{"side":"local"}', 'utf8');
  await runGit(v2Work, ['add', '-A']);
  await runGit(v2Work, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', 'local history']);

  // ① 工作树脏 → 拒绝
  await fs.writeFile(path.join(v2Work, 'objects', 'untracked.txt'), 'dirty', 'utf8');
  await assert.rejects(
    () => ctrlInit.rebuildWorkDir('adopt'),
    (err: unknown) => err instanceof GitTransportError,
  );
  await fs.rm(path.join(v2Work, 'objects', 'untracked.txt'));

  // ② 远端顶层含非 objects 目录 → 拒绝
  const ctrlBad = new V2GitWorkDir({ workDir: v2Work, repoUrl: bareBad, exec: memGit.exec });
  await assert.rejects(
    () => ctrlBad.rebuildWorkDir('adopt'),
    (err: unknown) => err instanceof GitTransportError,
  );

  // ③ 合法远端不相交历史 → 合并成功，两侧文件都在
  const after = await rebuildWorkdirChecked(ctrlInit, 'adopt', zhMsg);
  assert.equal(after.match, true);
  assert.equal(await fs.readFile(path.join(v2Work, 'objects', 'local.json'), 'utf8'), '{"side":"local"}');
  assert.equal(await fs.readFile(path.join(v2Work, 'objects', 'remote.json'), 'utf8'), '{"side":"remote"}');
});

describe('v2-workdir lock-busy', { concurrency: true }, () => {
test('工作副本锁感知：外部持 <syncDir>/v2/work 锁时 inspect 返回 busy 且 profile 正确推导', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const ctrl = new V2GitWorkDir({ workDir: v2Work, repoUrl: 'https://example.invalid/repo.git', exec: memGit.exec });

  let holding = false;
  const holdPromise = withWorkdirLock(v2Work, async () => {
    holding = true;
    await sleep(2_400);
  }, { owner: { op: 'v2-sync' } });

  while (!holding) await sleep(20);

  const facts = await ctrl.inspectWorkDir({ detail: false });
  await holdPromise;

  assert.notEqual(facts.busy, undefined, '撞锁必须返回 busy 而不是抛错');
  assert.equal(facts.busy?.pid, process.pid);
  assert.equal(facts.busy?.op, 'v2-sync');
  assert.equal(facts.busy?.profile, 'web', 'v2/work 的 profile 应还原为 web 而不是 v2');
  assert.equal(facts.busy?.readOnly, false, '同步写锁不是只读锁');
});

test('工作副本锁感知：只读时间线持锁时 busy 带 readOnly=true（不得被当成同步中）', async (t) => {
  clearV2WorkdirInspectCache();
  const root = await makeTempDir(t);
  const v2Work = path.join(root, 'sync', 'v2', 'work');
  const ctrl = new V2GitWorkDir({ workDir: v2Work, repoUrl: 'https://example.invalid/repo.git', exec: memGit.exec });

  let holding = false;
  const holdPromise = withWorkdirLock(v2Work, async () => {
    holding = true;
    await sleep(2_400);
  }, { owner: { op: 'v2-timeline', readOnly: true } });

  while (!holding) await sleep(20);

  const facts = await ctrl.inspectWorkDir({ detail: false });
  await holdPromise;

  assert.equal(facts.busy?.op, 'v2-timeline');
  assert.equal(facts.busy?.readOnly, true, '只读锁必须带 readOnly=true，状态接口据此不报同步中');
});
});
