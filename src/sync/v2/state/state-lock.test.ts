import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { EnvironmentLockManager, EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts';
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts';
import type { ContentHash, ManifestV2 } from '../contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import { createBaselineStore } from '../engine/baseline-store.ts';
import { createSyncV2ConflictStore } from './conflict-store.ts';
import { createSyncV2Ledger } from './ledger.ts';
import { createStateWriteLockGuard } from './state-lock.ts';
import { PersistentTaskQueue } from './task-queue.ts';
import { createSyncV2QueueLock } from './queue-lock.ts';
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts';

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

test('BUG-20/T4A：baseline/conflicts/ledger 走 GLOBAL 互斥；task-queue 走独立队列锁（两锁可分别持有）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-state-lock-'));
  try {
    const holder = new EnvironmentLockManager({ dataDir: dir });
    const contender = new EnvironmentLockManager({ dataDir: dir });
    const queueLock = createSyncV2QueueLock(dir, { acquireTimeoutMs: 0, heartbeatIntervalMs: 50 });
    const queue = new PersistentTaskQueue({
      dir: join(dir, 'v2'),
      withWriteLock: queueLock.guard,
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

    // 1) 另一持有者占着 GLOBAL：GLOBAL 域全部被拒；队列用独立 queue lock 照常可写可读。
    const acquiredGlobal = await holder.acquire({ op: 'external-writer' });
    assert.equal(acquiredGlobal.state, 'ACQUIRED');
    assert.ok(acquiredGlobal.token !== null);
    try {
      await assert.rejects(
        () => baseline.write('default', dummyManifest()),
        EnvironmentLockUnavailableError,
        'baseline 写必须被他持有者 GLOBAL 锁挡住',
      );
      await assert.rejects(
        () =>
          conflicts.record({
            path: 'settings/a.json',
            reason: 'both-modified-same-region',
            detectedAt: '2026-12-13T00:00:00.000Z',
          }),
        EnvironmentLockUnavailableError,
        'conflicts 写必须被他持有者 GLOBAL 锁挡住',
      );
      await assert.rejects(
        () => ledger.putBlob(new TextEncoder().encode('hello')),
        EnvironmentLockUnavailableError,
        'ledger 写必须被他持有者 GLOBAL 锁挡住',
      );
      const first = await queue.enqueue({
        kind: 'sync',
        groupId: 'default',
        providerId: 'p1',
        priority: 1,
        idempotencyKey: 'k-independent',
        payload: { sectionId: 'settings', trigger: 'manual' },
      });
      assert.equal(first.state, 'queued', 'GLOBAL 被占不得挡队列独立锁的写入');
      assert.deepEqual((await queue.list()).map((task) => task.id), [first.id], '只读查询不受 GLOBAL 写锁阻塞');
    } finally {
      await holder.release(acquiredGlobal.token);
    }

    // 2) 另一持有者占着 queue lock：队列写被拒；GLOBAL 域照常成功（两锁独立）。
    const acquiredQueue = await queueLock.port.acquire({ op: 'external-queue-writer' });
    assert.equal(acquiredQueue.state, 'ACQUIRED');
    assert.ok(acquiredQueue.token !== null);
    try {
      assert.ok((await stat(join(dir, 'v2', 'locks', 'queue.lock'))).isFile(), '队列锁落在独立 queue.lock');
      await assert.rejects(
        () =>
          queue.enqueue({
            kind: 'sync',
            groupId: 'default',
            providerId: 'p1',
            priority: 1,
            idempotencyKey: 'k-blocked',
            payload: { sectionId: 'settings', trigger: 'manual' },
          }),
        EnvironmentLockUnavailableError,
        'task-queue 写必须被独立 queue lock 持有者挡住',
      );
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
      await queueLock.port.release(acquiredQueue.token);
    }

    // 3) 两把锁释放后，各域写均恢复。
    const second = await queue.enqueue({
      kind: 'sync',
      groupId: 'default',
      providerId: 'p1',
      priority: 1,
      idempotencyKey: 'k-after',
      payload: { sectionId: 'settings', trigger: 'manual' },
    });
    assert.equal(second.state, 'queued');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('T4A：stateGuard 只按 ALS 同链 port+token 复用；isHolding=true 不再绕过锁', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-state-lock-reenter-'));
  try {
    const real = new EnvironmentLockManager({ dataDir: dir });
    const guard = createStateWriteLockGuard(real, 'sync-v2-state-write')!;
    const manual = await real.acquire({ op: 'sync-v2-run' });
    assert.equal(manual.state, 'ACQUIRED');
    const manualToken = manual.token;
    assert.ok(manualToken !== null);
    assert.equal(real.isHolding, true);
    try {
      await assert.rejects(
        () => guard(async () => 42),
        EnvironmentLockUnavailableError,
        'isHolding=true 只是进程级事实，非同链持有证据，必须真取锁并按忙拒绝',
      );
    } finally {
      await real.release(manualToken);
    }

    let acquires = 0;
    const counting: MutationLockPort = {
      async acquire(opts) {
        acquires += 1;
        return await real.acquire(opts);
      },
      async release(token) {
        await real.release(token);
      },
      validate(value): value is MutationLockToken {
        return real.validate(value);
      },
    };
    const scope = createSyncV2LockScope(counting);
    const scopedGuard = createStateWriteLockGuard(counting, 'sync-v2-state-write')!;
    const directScopeGuard = createStateWriteLockGuard(scope, 'sync-v2-state-write')!;
    let inner = 0;
    const value = await scope.runExclusive('sync-v2-run', async () => {
      assert.equal(await scopedGuard(async () => ++inner), 1);
      assert.equal(await directScopeGuard(async () => ++inner), 2);
      return inner;
    });
    assert.equal(value, 2);
    assert.equal(acquires, 1, '同链 stateGuard 必须复用已持 GLOBAL，不得二次 acquire');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
