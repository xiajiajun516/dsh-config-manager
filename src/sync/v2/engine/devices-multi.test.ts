/**
 * A5 多设备夹具：3 台设备的记录必须互不覆盖，`isCurrent` 只标本机一台；
 * 本机身份取不到时一个都不标（不是标第一台、也不是全标）。
 *
 * 数据来自真实读入器（快照 manifest + sync-state.json），不是手搓 `SyncV2Device[]`。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createSyncV2LocalReaders } from './local-readers.ts';
import { createSyncV2Sources } from './sources.ts';

async function makeSyncDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-devices-multi-'));
}

async function writeDeviceSnapshot(
  syncDir: string,
  id: string,
  deviceId: string,
  deviceName: string,
  createdAt: string,
): Promise<void> {
  const dir = join(syncDir, 'snapshots', id);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id,
      createdAt,
      manifest: { deviceId, deviceName, sectionIds: [] },
      sectionHashes: {},
    }),
    'utf8',
  );
}

test('A5：3 台设备全部列出、deviceId 互不覆盖，isCurrent 只标本机那一台', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeDeviceSnapshot(syncDir, 'sync-1', 'device-a', 'A', '2026-11-01T00:00:00.000Z');
    await writeDeviceSnapshot(syncDir, 'sync-2', 'device-b', 'B', '2026-11-02T00:00:00.000Z');
    await writeDeviceSnapshot(syncDir, 'sync-3', 'device-c', 'C', '2026-11-03T00:00:00.000Z');
    await writeFile(
      join(syncDir, 'sync-state.json'),
      JSON.stringify({
        schemaVersion: 3,
        lastSyncAt: '',
        sections: {},
        lastSnapshotId: '',
        ancestorId: '',
        deviceId: 'device-b',
        deviceName: 'B',
      }),
      'utf8',
    );
    const readers = createSyncV2LocalReaders({ syncDir });
    const bundle = createSyncV2Sources({
      readDeviceRecords: readers.readDeviceRecords,
      countActiveDevices: readers.countActiveDevices,
      localDeviceId: readers.currentDeviceId,
    });
    assert.ok(bundle.devices !== undefined);
    // list() 先读记录（顺带解析本机身份），再惰性取 currentDeviceId。
    const rows = await bundle.devices.list();
    assert.equal(rows.length, 3);
    assert.deepEqual(
      rows.map((row) => row.deviceId).sort(),
      ['device-a', 'device-b', 'device-c'],
    );
    const current = rows.filter((row) => row.isCurrent);
    assert.equal(current.length, 1);
    assert.equal(current[0]?.deviceId, 'device-b');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A5：本机身份取不到时一个都不标 isCurrent', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeDeviceSnapshot(syncDir, 'sync-1', 'device-a', 'A', '2026-11-01T00:00:00.000Z');
    await writeDeviceSnapshot(syncDir, 'sync-2', 'device-b', 'B', '2026-11-02T00:00:00.000Z');
    const readers = createSyncV2LocalReaders({ syncDir });
    const bundle = createSyncV2Sources({
      readDeviceRecords: readers.readDeviceRecords,
      countActiveDevices: readers.countActiveDevices,
      localDeviceId: readers.currentDeviceId,
    });
    assert.ok(bundle.devices !== undefined);
    const rows = await bundle.devices.list();
    assert.equal(rows.length, 2);
    assert.equal(rows.some((row) => row.isCurrent), false);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
