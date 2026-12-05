/**
 * P1-7（导出 / 恢复互斥）：恢复也是一种「读写同一批文件字节」的操作，必须与导出/导入同处一把
 * 单互斥里 —— 恢复进行中导出得到的包是一份**半恢复**的盘面（ZIP 完整、manifest 自洽、内容却是
 * 写了一半的样子），用户会拿它当备份。
 *
 * 判据（P1-7）：`ExportImportKind` 增加 `'restore'`；恢复期导出必须 busy，反之亦然；恢复结束必须
 * 释放（含抛错路径 —— 否则一次失败恢复会把导出永久锁死）。
 *
 * 本文件只验语义，不验路由层 HTTP 形状（409 归路由）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  exportImportBusyMessage, exportImportLockHolder, isExportImportBusy, resetExportImportLockForTests,
  tryAcquireExportLock,
} from './export-import-lock.ts';
import { zhMsg } from './messages.ts';
import { restore } from './restore.ts';
import type { Snapshot } from './types.ts';

const SNAP_ID = 'snap-lock';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-lock-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  t.after(() => resetExportImportLockForTests());
  return dir;
}

/** 最小可执行恢复夹具（legacy 形状：无 manifest，P0-3 的 LEGACY 放行路径）。 */
async function makeFixture(root: string): Promise<{ homeDir: string; snapshotDir: string }> {
  const homeDir = path.join(root, 'home');
  const snapshotDir = path.join(root, 'data', 'snapshots', SNAP_ID);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  await fs.writeFile(path.join(homeDir, 'a.yaml'), 'CURRENT', 'utf8');
  await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', 'a'), 'SNAP', 'utf8');
  const snapshot: Snapshot = {
    id: SNAP_ID,
    createdAt: '2026-12-05T00:00:00.000Z',
    sourceZip: 'audit.zip',
    entries: [],
    status: 'done',
    beforePlugins: [],
    hostFileBackups: [{ relPath: 'a.yaml', blobPath: 'blobs/host/a', existed: true }],
  };
  await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  return { homeDir, snapshotDir };
}

test('P1-7a restore holds the lock => export is busy with holder restore', async (t) => {
  const f = await makeFixture(workdir(t));
  // 用对象属性承载回调里写出的观测值：TS 的控制流分析会把「只在回调里赋值」的 let 变量窄化成初始值。
  const seen: { holder: string | null; exportOk: boolean | null } = { holder: null, exportOk: null };

  await restore({
    snapshotDir: f.snapshotDir,
    homeDir: f.homeDir,
    profile: 'web',
    onAction: () => {
      seen.holder = exportImportLockHolder();
      const attempt = tryAcquireExportLock('export');
      seen.exportOk = attempt.ok;
      if (attempt.ok) attempt.release();
    },
  });

  assert.equal(seen.holder, 'restore', 'restore must hold the mutex while it writes');
  assert.equal(seen.exportOk, false, 'an export started during restore must be refused');
});

test('P1-7b export held => restore refuses instead of racing', async (t) => {
  const f = await makeFixture(workdir(t));
  const exportLock = tryAcquireExportLock('export');
  assert.equal(exportLock.ok, true);
  if (!exportLock.ok) return;

  try {
    await assert.rejects(
      () => restore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message, exportImportBusyMessage(zhMsg, 'restore'));
        return true;
      },
      'restore must refuse while an export holds the mutex',
    );
    // 一个字节都没写：目标仍是原值
    assert.equal(await fs.readFile(path.join(f.homeDir, 'a.yaml'), 'utf8'), 'CURRENT');
  } finally {
    exportLock.release();
  }
});

test('P1-7c restore releases the lock on success and on failure', async (t) => {
  const f = await makeFixture(workdir(t));

  await restore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' });
  assert.equal(isExportImportBusy(), false, 'a finished restore must release the mutex');

  const again = tryAcquireExportLock('export');
  assert.equal(again.ok, true, 'export must be acquirable right after restore');
  if (again.ok) again.release();

  await assert.rejects(
    () => restore({ snapshotDir: path.join(f.homeDir, 'no-such-snapshot'), homeDir: f.homeDir, profile: 'web' }),
    () => true,
  );
  assert.equal(isExportImportBusy(), false, 'a failed restore must release the mutex too');
});

test('P1-7d isExportImportBusy(restore) reports busy for any holder', async (t) => {
  workdir(t);
  const held = tryAcquireExportLock('export');
  assert.equal(held.ok, true);
  if (!held.ok) return;
  assert.equal(isExportImportBusy('restore'), true, 'restore must see a held export lock as busy');
  held.release();
  assert.equal(isExportImportBusy('restore'), false);
});

test('P1-7e a restore holder gets its own message, not the export/import fallback', async (t) => {
  workdir(t);
  const held = tryAcquireExportLock('restore');
  assert.equal(held.ok, true);
  if (!held.ok) return;
  const text = exportImportBusyMessage(zhMsg, 'export');
  held.release();
  assert.match(text, /恢复/, 'the user must be told a restore is running, not "an export / import is running"');
  assert.notEqual(text, zhMsg('core.lock.busyGeneric', { kind: 'export' }), 'the fallback text must not be reused');
});
