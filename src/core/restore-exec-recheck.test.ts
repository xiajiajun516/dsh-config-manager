/**
 * P1-6（执行期复查目标）：计划生成之后、真正写盘之前，目标侧必须**再判一次**。
 *
 * 为什么计划期那道闸不够：`assertPlanTargetsSafe` 只看「规划那一刻」的真实落点。计划与执行
 * 之间有一个真实窗口 —— 用户 / 另一个进程把中间目录换成 junction（Windows）或目录 symlink
 * （POSIX），或把目标文件本身换成链接。`atomicCopyFile(..., {symlink:'reject'})` 只挡**目标
 * 自身**是链接那一半（原子写原语的 final-component 检查），中间目录被换成链接时它照写不误 ——
 * 写穿到 home 之外，而链接结构不变、肉眼无痕。
 *
 * 判据（P1-6）：任一动盘目标在执行期判不安全 ⇒ 该动作 **attention**（绝不记 done），不硬写。
 * 复用 `createTargetSafetyChecker` 与 `WRITE_TARGET_KINDS`，不造第二套判定。
 *
 * 触发窗口用的是 `opts.onAction`：它在每个动作执行**之前**回调（restore.ts 的循环里），
 * 因此在 index=1 的回调里换链接，正好落在「已规划、未写盘」的那一段。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { planRestore, restore } from './restore.ts';
import type { RestoreJournalPort } from './restore-wal.ts';
import type { Snapshot } from './types.ts';

const SNAP_ID = 'snap-exec-recheck';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-exec-recheck-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

interface Fixture {
  homeDir: string;
  outsideDir: string;
  snapshotDir: string;
}

/** legacy 形状快照（无 manifest / 无 readiness）——LEGACY 放行，测的是执行期复查，不是完整性。 */
async function makeFixture(
  root: string,
  backups: Array<{ relPath: string; blobPath: string; existed: boolean }>,
): Promise<Fixture> {
  const homeDir = path.join(root, 'home');
  const outsideDir = path.join(root, 'outside');
  const snapshotDir = path.join(root, 'data', 'snapshots', SNAP_ID);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
  await fs.writeFile(path.join(outsideDir, 'keep.txt'), 'OUTSIDE-KEEP', 'utf8');
  for (const b of backups) {
    if (b.existed) await fs.writeFile(path.join(snapshotDir, b.blobPath), 'SNAP-payload', 'utf8');
  }
  const snapshot: Snapshot = {
    id: SNAP_ID,
    createdAt: '2026-12-05T00:00:00.000Z',
    sourceZip: 'audit.zip',
    entries: [],
    status: 'done',
    beforePlugins: [],
    hostFileBackups: backups,
  };
  await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  return { homeDir, outsideDir, snapshotDir };
}

/** 把一个已存在的真实目录换成指向 outside 的目录链接（Windows 用 junction，无需管理员）。 */
function swapDirToJunction(realDir: string, outsideDir: string): void {
  fssync.rmSync(realDir, { recursive: true, force: true });
  fssync.symlinkSync(outsideDir, realDir, 'junction');
}

test('P1-6a intermediate dir swapped to a junction after planning => action attention, no write-through', async (t) => {
  const root = workdir(t);
  const f = await makeFixture(root, [{ relPath: 'sub/x.yaml', blobPath: 'blobs/host/x', existed: true }]);
  await fs.mkdir(path.join(f.homeDir, 'sub'), { recursive: true });

  // 计划期必须是干净的：sub 是真目录 ⇒ 计划放行。
  const plan = await planRestore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });
  assert.equal(plan.actions.filter((a) => a.kind === 'hostFileRestore').length, 1);

  let swapped = false;
  const steps: Array<{ ref: string; status?: string }> = [];
  const journal: RestoreJournalPort = {
    bindSnapshot: async () => undefined,
    markApplying: async () => undefined,
    recordStep: async (rec) => {
      steps.push({ ref: rec.ref, status: rec.status });
    },
  };
  const report = await restore({
    snapshotDir: f.snapshotDir,
    homeDir: f.homeDir,
    profile: 'web',
    journal,
    onAction: ({ index }) => {
      if (index !== 1) return;
      try {
        swapDirToJunction(path.join(f.homeDir, 'sub'), f.outsideDir);
        swapped = true;
      } catch {
        /* 建不出链接的平台：swapped 保持 false，下面跳过 */
      }
    },
  });
  if (!swapped) {
    t.skip('cannot create a directory link on this host; POSIX: ln -s <outside> home/sub');
    return;
  }

  // 判据一：不写穿 —— outside 目录里不得出现被恢复的文件
  await assert.rejects(fs.access(path.join(f.outsideDir, 'x.yaml')), 'must not write through a junction into outside home');
  assert.deepEqual(await fs.readdir(f.outsideDir), ['keep.txt']);
  // 判据二：动作可见地失败，且不冒充成功
  assert.equal(report.restored.includes('sub/x.yaml'), false, 'the action must not be reported as restored');
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0]!.item, 'sub/x.yaml');
  assert.ok(report.failed[0]!.reason.length > 0);
  // 判据三：WAL 里该步必须是 attention（绝不记 done —— reconcile 会因此把半成品判成完成）
  const attention = steps.filter((s) => s.status === 'attention');
  assert.equal(attention.length, 1, 'exactly one step must be attention');
  assert.ok(attention[0]!.ref.replace(/\\/g, '/').endsWith('home/sub/x.yaml'), `unexpected attention ref: ${attention[0]!.ref}`);
});

test('P1-6b target replaced by a symlink after planning => attention, link not deleted', async (t) => {
  const root = workdir(t);
  // 快照说「当时不存在」⇒ 计划里是 hostFileRemove（本机现在有同名文件）
  const f = await makeFixture(root, [{ relPath: 'gone.yaml', blobPath: '', existed: false }]);
  await fs.writeFile(path.join(f.homeDir, 'gone.yaml'), 'CURRENT', 'utf8');

  const plan = await planRestore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });
  assert.equal(plan.actions.filter((a) => a.kind === 'hostFileRemove').length, 1);

  const linkTarget = path.join(f.outsideDir, 'keep.txt');
  let swapped = false;
  const report = await restore({
    snapshotDir: f.snapshotDir,
    homeDir: f.homeDir,
    profile: 'web',
    onAction: ({ index }) => {
      if (index !== 1) return;
      try {
        fssync.rmSync(path.join(f.homeDir, 'gone.yaml'), { force: true });
        fssync.symlinkSync(linkTarget, path.join(f.homeDir, 'gone.yaml'), 'file');
        swapped = true;
      } catch {
        /* 平台不支持：跳过 */
      }
    },
  });
  if (!swapped) {
    t.skip('cannot create a file symlink on this host; POSIX: ln -s <outside>/keep.txt home/gone.yaml');
    return;
  }

  assert.equal(report.failed.length, 1, 'an unsafe target must land in failed, not in restored');
  assert.equal(report.failed[0]!.item, 'gone.yaml');
  assert.equal(report.restored.includes('gone.yaml'), false);
  assert.equal(await fs.readFile(linkTarget, 'utf8'), 'OUTSIDE-KEEP', 'the link target must stay untouched');
  assert.ok(fssync.lstatSync(path.join(f.homeDir, 'gone.yaml')).isSymbolicLink(), 'the swapped link must not be deleted');
});
