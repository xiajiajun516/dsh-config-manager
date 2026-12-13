import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { EnvironmentLockManager, EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts';
import type { ContentHash, ManifestV2 } from '../contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import { createBaselineStore } from '../engine/baseline-store.ts';
import { createSyncV2ConflictStore } from './conflict-store.ts';
import { createSyncV2Ledger } from './ledger.ts';
import { createStateWriteLockGuard } from './state-lock.ts';
import { PersistentTaskQueue } from './task-queue.ts';

const H1 = `sha256:${'a'.repeat(64)}` as ContentHash;

function dummyManifest(): ManifestV2 {
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    deviceId: 'dev-1',
    providerId: 'git:test',
    objects: {},
    sections: {} as ManifestV2['sections'],
    tombstones: {},
    capabilitiesUsed: ['list', 'read'],
  };
}

test('BUG-20：四域状态写路径（task-queue / baseline / conflicts / ledger）统一走 env-lock 互斥', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-state-lock-'));
  try {
    const holder = new EnvironmentLockManager({ dataDir: dir });
    const contender = new EnvironmentLockManager({ dataDir: dir });

    const queue = new PersistentTaskQueue({
      dir: join(dir, 'v2'),
      withWriteLock: createStateWriteLockGuard(contender, 'sync-v2-queue-write'),
    });
    const baseline = createBaselineStore({
      syncDir: dir,
      writeLock: createStateWriteLockGuard(contender, 'sync-v2-baseline-write'),
    });
    const conflicts = createSyncV2ConflictStore({
      syncDir: dir,
      writeLock: createStateWriteLockGuard(contender, 'sync-v2-conflict-write'),
    });
    const ledger = createSyncV2Ledger({
      syncDir: dir,
      writeLock: createStateWriteLockGuard(contender, 'sync-v2-ledger-write'),
    });

    // 另一持有者占着锁时，四域写全部被 EnvironmentLockError 拒绝（绝不绕锁裸写）
    const acquired = await holder.acquire({ op: 'external-writer' });
    assert.equal(acquired.state, 'ACQUIRED');
    assert.ok(acquired.token !== null);
    try {
      await assert.rejects(
        () =>
          queue.enqueue({
            kind: 'sync',
            groupId: 'default',
            providerId: 'p1',
            priority: 1,
            idempotencyKey: 'k1',
            payload: { sectionId: 'settings', trigger: 'manual' },
          }),
        EnvironmentLockUnavailableError,
        'task-queue 写必须被他持有者锁挡住',
      );
      await assert.rejects(
        () => baseline.write('default', dummyManifest()),
        EnvironmentLockUnavailableError,
        'baseline 写必须被他持有者锁挡住',
      );
      await assert.rejects(
        () =>
          conflicts.record({
            path: 'settings/a.json',
            reason: 'both-modified-same-region',
            detectedAt: '2026-12-13T00:00:00.000Z',
          }),
        EnvironmentLockUnavailableError,
        'conflicts 写必须被他持有者锁挡住',
      );
      await assert.rejects(
        () => ledger.putBlob(new TextEncoder().encode('hello')),
        EnvironmentLockUnavailableError,
        'ledger 写必须被他持有者锁挡住',
      );
      // 只读查询不受写锁阻塞
      assert.deepEqual(await queue.list(), []);
    } finally {
      await holder.release(acquired.token);
    }

    // 锁释放后，四域均正常获取锁并落盘
    const enq = await queue.enqueue({
      kind: 'sync',
      groupId: 'default',
      providerId: 'p1',
      priority: 1,
      idempotencyKey: 'k1',
      payload: { sectionId: 'settings', trigger: 'manual' },
    });
    assert.equal(enq.state, 'queued');
    await baseline.write('default', dummyManifest());
    assert.ok((await baseline.read('default')) !== null);
    await conflicts.record({
      path: 'settings/a.json',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      local: { hash: H1, modifiedAt: null },
    });
    assert.ok((await conflicts.get('settings/a.json')) !== null);
    const h = await ledger.putBlob(new TextEncoder().encode('hello'));
    assert.ok((await ledger.readBlob(h)) !== null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('BUG-20：本进程已持锁（isHolding=true）时四域状态写不自锁死', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-state-lock-reenter-'));
  try {
    const lock = new EnvironmentLockManager({ dataDir: dir });
    const guard = createStateWriteLockGuard(lock, 'sync-v2-state-write')!;
    const acquired = await lock.acquire({ op: 'sync-v2-run' });
    assert.equal(acquired.state, 'ACQUIRED');
    assert.ok(acquired.token !== null);
    try {
      const value = await guard(async () => 42);
      assert.equal(value, 42);
    } finally {
      await lock.release(acquired.token);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
