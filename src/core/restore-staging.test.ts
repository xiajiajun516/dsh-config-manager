/**
 * P1-4（区域级 staging + 写后复核）：缺省关；打开后按区域先 staged 再提交，**同一区域失败整体回退**，
 * 绝不留下「一半新一半旧」的混合态。
 *
 * 区域判据 = 目标相对路径的第一段（`skills/a.yaml` 与 `skills/sub/b.yaml` 同属 `skills`）。
 * 本文件只验语义（写没写、回没回、staging 清没清），不验磁盘占用。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { restore } from './restore.ts';
import type { Snapshot } from './types.ts';

const SNAP_ID = 'snap-staging';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-staging-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

interface Fixture {
  homeDir: string;
  snapshotDir: string;
}

/** 两个同区域文件（`skills/a.yaml`、`skills/sub/b.yaml`）+ 本机已有旧内容。 */
async function makeFixture(root: string): Promise<Fixture> {
  const homeDir = path.join(root, 'home');
  const snapshotDir = path.join(root, 'data', 'snapshots', SNAP_ID);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(path.join(homeDir, 'skills', 'sub'), { recursive: true });
  await fs.writeFile(path.join(homeDir, 'skills', 'a.yaml'), 'OLD-a', 'utf8');
  await fs.writeFile(path.join(homeDir, 'skills', 'sub', 'b.yaml'), 'OLD-b', 'utf8');
  await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', 'a'), 'SNAP-a', 'utf8');
  await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', 'b'), 'SNAP-b', 'utf8');
  const snapshot: Snapshot = {
    id: SNAP_ID,
    createdAt: '2026-12-05T00:00:00.000Z',
    sourceZip: 'audit.zip',
    entries: [],
    status: 'done',
    beforePlugins: [],
    hostFileBackups: [
      { relPath: 'skills/a.yaml', blobPath: 'blobs/host/a', existed: true },
      { relPath: 'skills/sub/b.yaml', blobPath: 'blobs/host/b', existed: true },
    ],
  };
  await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  return { homeDir, snapshotDir };
}

test('P1-4a staged write succeeds, staging is cleaned up', async (t) => {
  const f = await makeFixture(workdir(t));
  const report = await restore({
    snapshotDir: f.snapshotDir,
    homeDir: f.homeDir,
    profile: 'web',
    stagedWrite: true,
  });

  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.restored.slice().sort(), ['skills/a.yaml', 'skills/sub/b.yaml']);
  assert.equal(await fs.readFile(path.join(f.homeDir, 'skills', 'a.yaml'), 'utf8'), 'SNAP-a');
  assert.equal(await fs.readFile(path.join(f.homeDir, 'skills', 'sub', 'b.yaml'), 'utf8'), 'SNAP-b');
  // staging 不得留在快照目录里（否则快照会无声变大）
  assert.equal(fssync.existsSync(path.join(f.snapshotDir, 'staging')), false, 'staging must be removed after the run');
});

test('P1-4b mid-area failure rolls the whole area back (no mixed state)', async (t) => {
  const f = await makeFixture(workdir(t));

  // 第二个动作执行前，把 `skills/sub`（真目录）换成**普通文件** ⇒ 该目标写不进去（ENOTDIR）。
  // 同区域的第一个文件此时已写成 SNAP-a —— 正是「混合态」的现场。
  let sabotaged = false;
  const report = await restore({
    snapshotDir: f.snapshotDir,
    homeDir: f.homeDir,
    profile: 'web',
    stagedWrite: true,
    onAction: ({ index }) => {
      if (index !== 2) return;
      fssync.rmSync(path.join(f.homeDir, 'skills', 'sub'), { recursive: true, force: true });
      fssync.writeFileSync(path.join(f.homeDir, 'skills', 'sub'), 'NOT-A-DIR');
      sabotaged = true;
    },
  });
  assert.equal(sabotaged, true);

  // 判据：该区域整体回退 —— 第一个文件回到旧内容，绝不留下「一半新一半旧」
  assert.equal(report.failed.length, 1, 'exactly the sabotaged action fails');
  assert.equal(await fs.readFile(path.join(f.homeDir, 'skills', 'a.yaml'), 'utf8'), 'OLD-a', 'the area must be rolled back');
  assert.equal(fssync.existsSync(path.join(f.homeDir, 'skills', 'sub')), true);
  assert.equal(await fs.readFile(path.join(f.homeDir, 'skills', 'sub'), 'utf8') === 'NOT-A-DIR', true);
  assert.equal(report.restored.includes('skills/a.yaml'), false, 'a rolled-back file must not be reported as restored');
});

test('P1-4c switch off keeps the old behaviour (no staging dir at all)', async (t) => {
  const f = await makeFixture(workdir(t));
  const report = await restore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });

  assert.deepEqual(report.failed, []);
  assert.equal(await fs.readFile(path.join(f.homeDir, 'skills', 'a.yaml'), 'utf8'), 'SNAP-a');
  assert.equal(await fs.readFile(path.join(f.homeDir, 'skills', 'sub', 'b.yaml'), 'utf8'), 'SNAP-b');
  assert.equal(fssync.existsSync(path.join(f.snapshotDir, 'staging')), false, 'default off must not create staging');
});
