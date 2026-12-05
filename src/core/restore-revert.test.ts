/**
 * P1-5（revert plan）：恢复写盘的同时留一份**机读计划**（不落明文），误恢复可一键反向执行。
 *
 * 判据：
 *  ① `revertRestore` 按 plan.json 反向执行：覆盖过的用反悔副本拷回，本次新建的删掉，
 *     被删掉的用反悔副本放回 —— 「一键回退」不能要求用户知道哪个文件原来是哪一版。
 *  ② plan.json **绝不带文件内容**（敏感目标不落明文）：只记路径、种类、反悔副本位置与写后 sha256。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { restore, revertRestore } from './restore.ts';
import type { Snapshot } from './types.ts';

const SNAP_ID = 'snap-revert';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-revert-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function makeFixture(root: string, home: Record<string, string>, snap: Record<string, string>): Promise<{
  homeDir: string; snapshotDir: string;
}> {
  const homeDir = path.join(root, 'home');
  const snapshotDir = path.join(root, 'data', 'snapshots', SNAP_ID);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  const backups: Array<{ relPath: string; blobPath: string; existed: boolean }> = [];
  let n = 0;
  for (const [rel, body] of Object.entries(snap)) {
    n += 1;
    const dir = path.dirname(path.join(homeDir, rel));
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', String(n)), body, 'utf8');
    backups.push({ relPath: rel, blobPath: `blobs/host/${String(n)}`, existed: true });
  }
  for (const [rel, body] of Object.entries(home)) {
    await fs.mkdir(path.dirname(path.join(homeDir, rel)), { recursive: true });
    await fs.writeFile(path.join(homeDir, rel), body, 'utf8');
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
  return { homeDir, snapshotDir };
}

test('P1-5a revertRestore puts the pre-restore state back', async (t) => {
  const root = workdir(t);
  const f = await makeFixture(root, { 'a.yaml': 'OLD-a', 'b.yaml': 'OLD-b' }, { 'a.yaml': 'SNAP-a', 'b.yaml': 'SNAP-b' });

  await restore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });
  assert.equal(await fs.readFile(path.join(f.homeDir, 'a.yaml'), 'utf8'), 'SNAP-a');

  const report = await revertRestore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });
  assert.deepEqual(report.failed, []);
  assert.equal(await fs.readFile(path.join(f.homeDir, 'a.yaml'), 'utf8'), 'OLD-a', 'a.yaml must be rolled back');
  assert.equal(await fs.readFile(path.join(f.homeDir, 'b.yaml'), 'utf8'), 'OLD-b', 'b.yaml must be rolled back');
});

test('P1-5b plan.json never carries file contents (sensitive targets stay out of plaintext)', async (t) => {
  const root = workdir(t);
  const secretHome = 'super-secret-value-42';
  const secretSnap = 'snapshot-secret-value-7';
  const f = await makeFixture(root, { 'settings.yaml': secretHome }, { 'settings.yaml': secretSnap });

  await restore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });

  const planPath = path.join(f.snapshotDir, 'restore-plan.json');
  const raw = await fs.readFile(planPath, 'utf8');
  assert.equal(raw.includes(secretHome), false, 'the plan must not contain the overwritten file body');
  assert.equal(raw.includes(secretSnap), false, 'the plan must not contain the restored file body');
  assert.match(raw, /"target"/, 'the plan still identifies what was touched');

  const report = await revertRestore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });
  assert.deepEqual(report.failed, []);
  assert.equal(await fs.readFile(path.join(f.homeDir, 'settings.yaml'), 'utf8'), secretHome);
});
