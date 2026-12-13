import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MigrationError } from './types.ts';
import { V1_STATE_FILE, V2_STATE_FILE, V2_SUBDIR } from './plan.ts';
import {
  executeMigrationWithPlanId,
  planMigrationWithId,
  resetCorruptMigrationState,
} from './bridge.ts';

async function makeTempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

test('Phase 3：三段式迁移 planId 一致时执行并验证通过，盘面变化时以 plan-changed 拒绝', async () => {
  const syncDir = await makeTempDir('dcm-mig-bridge-');
  try {
    const v1State = {
      schemaVersion: 3,
      lastSyncAt: '2026-12-01T00:00:00.000Z',
      lastSnapshotId: 'sync-1',
      ancestorId: 'sync-1',
      deviceId: 'dev-1',
      deviceName: 'TestPC',
      sections: { settings: { hash: 'sha256:aaa', updatedAt: '2026-12-01T00:00:00.000Z' } },
    };
    await writeFile(join(syncDir, V1_STATE_FILE), JSON.stringify(v1State), 'utf8');

    const planned = await planMigrationWithId({ syncDir, groupId: 'default', providerId: 'git:test' });
    assert.equal(planned.plan.status, 'ready');
    assert.match(planned.planId, /^[0-9a-f]{16}$/);

    // 盘面被并发修改 → 用旧 planId 执行必须拒绝（plan-changed）
    await writeFile(
      join(syncDir, V1_STATE_FILE),
      JSON.stringify({ ...v1State, lastSnapshotId: 'sync-2' }),
      'utf8',
    );
    await assert.rejects(
      () => executeMigrationWithPlanId({ syncDir, groupId: 'default', providerId: 'git:test' }, planned.planId),
      (err: unknown) => err instanceof MigrationError && err.detail === 'plan-changed',
    );

    // 重新预览后用新 planId 执行 → 成功且 verify 通过
    const fresh = await planMigrationWithId({ syncDir, groupId: 'default', providerId: 'git:test' });
    const { run, verify } = await executeMigrationWithPlanId(
      { syncDir, groupId: 'default', providerId: 'git:test' },
      fresh.planId,
    );
    assert.equal(run.status, 'applied');
    assert.equal(verify.ok, true);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('Phase 3：resetCorruptMigrationState 先完整归档备份再清理损坏状态', async () => {
  const syncDir = await makeTempDir('dcm-mig-reset-');
  const archiveDir = await makeTempDir('dcm-mig-archive-');
  try {
    const corruptRaw = '{not valid json';
    await writeFile(join(syncDir, V1_STATE_FILE), corruptRaw, 'utf8');

    const blocked = await planMigrationWithId({ syncDir });
    assert.equal(blocked.plan.status, 'blocked');
    assert.equal(blocked.plan.blockers[0]?.reason, 'state-corrupt');

    const res = await resetCorruptMigrationState({
      syncDir,
      archiveDir,
      includeV1State: true,
    });
    assert.equal(res.archivedFiles.length, 1);
    assert.equal(res.removedFiles.length, 1);
    assert.equal(await readFile(join(archiveDir, V1_STATE_FILE), 'utf8'), corruptRaw, '损坏原字节完整保留在归档目录');

    // 清理后不再 blocked（变为干净机器 nothing-to-migrate）
    const after = await planMigrationWithId({ syncDir });
    assert.equal(after.plan.status, 'nothing-to-migrate');
    assert.equal(after.plan.blockers.length, 0);
    // 确认 v2 产物未被误建
    await assert.rejects(() => readFile(join(syncDir, V2_SUBDIR, V2_STATE_FILE)));
  } finally {
    await rm(syncDir, { recursive: true, force: true });
    await rm(archiveDir, { recursive: true, force: true });
  }
});
