/**
 * R4-4 双进程真锁验证子进程入口（由 `tests/sync-v2-dual-process-lock.test.ts` 通过 `child_process.spawn` 拉起）。
 *
 * 模式（argv[2]）：
 * - `hold <dir>`: 获取 `EnvironmentLockManager` 跨进程锁，打印 `LOCKED:<pid>` 后等待 stdin `RELEASE` 指令再释放；
 * - `contend-all <dir> <tag>`: 经 `createStateWriteLockGuard` 依次写 v2 四域（task-queue / baseline / conflicts / ledger），
 *   向 stdout 输出 JSON 结果（每域为 `ok` 或 `locked`）；
 * - `hammer <dir> <tag> <rounds>`: 并发争抢循环，每轮尝试经 `state-lock` 写四域，遇 `EnvironmentLockUnavailableError` 短暂退避重试。
 */
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { EnvironmentLockManager, EnvironmentLockUnavailableError } from '../../src/utils/env-lock.ts';
import type { ContentHash, ManifestV2 } from '../../src/sync/v2/contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../../src/sync/v2/contracts.ts';
import { hashBytes } from '../../src/sync/v2/core/handlers/conflict.ts';
import { createBaselineStore } from '../../src/sync/v2/engine/baseline-store.ts';
import { createSyncV2ConflictStore } from '../../src/sync/v2/state/conflict-store.ts';
import { createSyncV2Ledger } from '../../src/sync/v2/state/ledger.ts';
import { createStateWriteLockGuard } from '../../src/sync/v2/state/state-lock.ts';
import { PersistentTaskQueue } from '../../src/sync/v2/state/task-queue.ts';

function makeManifest(tag: string, gen: number): ManifestV2 {
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: gen,
    parentGeneration: gen > 1 ? gen - 1 : null,
    createdAt: new Date().toISOString(),
    deviceId: `dev-${tag}`,
    providerId: 'mem:dual-proc',
    objects: {},
    sections: {} as ManifestV2['sections'],
    tombstones: {},
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  };
}

function makeStores(dir: string, lockMgr: EnvironmentLockManager) {
  return {
    queue: new PersistentTaskQueue({
      dir: join(dir, 'v2'),
      withWriteLock: createStateWriteLockGuard(lockMgr, 'sync-v2-queue-write'),
    }),
    baseline: createBaselineStore({
      syncDir: dir,
      writeLock: createStateWriteLockGuard(lockMgr, 'sync-v2-baseline-write'),
    }),
    conflicts: createSyncV2ConflictStore({
      syncDir: dir,
      writeLock: createStateWriteLockGuard(lockMgr, 'sync-v2-conflict-write'),
    }),
    ledger: createSyncV2Ledger({
      syncDir: dir,
      writeLock: createStateWriteLockGuard(lockMgr, 'sync-v2-ledger-write'),
    }),
  };
}

async function runDomainOp(fn: () => Promise<void>): Promise<'ok' | 'locked'> {
  try {
    await fn();
    return 'ok';
  } catch (err) {
    if (err instanceof EnvironmentLockUnavailableError) return 'locked';
    throw err;
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const [, , mode, dir, tag = 'worker', roundsArg = '5'] = process.argv;
  if (mode === undefined || dir === undefined) {
    process.stderr.write('usage: sync-v2-lock-worker.ts <hold|contend-all|hammer> <dir> [tag] [rounds]\n');
    process.exit(2);
  }

  const lockMgr = new EnvironmentLockManager({ dataDir: dir });

  if (mode === 'hold') {
    const acquired = await lockMgr.acquire({ op: `hold-${tag}` });
    if (acquired.state !== 'ACQUIRED' || acquired.token === null) {
      process.stdout.write(`HOLD_FAILED:${acquired.state}\n`);
      process.exit(1);
    }
    process.stdout.write(`LOCKED:${process.pid}\n`);
    const rl = createInterface({ input: process.stdin });
    await new Promise<void>((resolve) => {
      rl.on('line', (line) => {
        if (line.trim() === 'RELEASE') {
          rl.close();
          resolve();
        }
      });
      rl.on('close', () => resolve());
    });
    await lockMgr.release(acquired.token);
    process.stdout.write(`RELEASED:${process.pid}\n`);
    return;
  }

  if (mode === 'contend-all') {
    const stores = makeStores(dir, lockMgr);
    const bytes = new TextEncoder().encode(`blob-${tag}`);
    const hash: ContentHash = hashBytes(bytes);

    const queue = await runDomainOp(async () => {
      await stores.queue.enqueue({
        kind: 'sync',
        groupId: 'default',
        providerId: 'p1',
        priority: 1,
        idempotencyKey: `key-${tag}`,
        payload: { sectionId: 'settings', trigger: 'manual' },
      });
    });
    const baseline = await runDomainOp(async () => {
      await stores.baseline.write('default', makeManifest(tag, 1));
    });
    const conflicts = await runDomainOp(async () => {
      await stores.conflicts.record({
        path: `settings/${tag}.json`,
        reason: 'both-modified-same-region',
        detectedAt: new Date().toISOString(),
        local: { hash, modifiedAt: null },
      });
    });
    const ledger = await runDomainOp(async () => {
      const h = await stores.ledger.putBlob(bytes);
      const txId = `tx-${tag}`;
      await stores.ledger.appendRecord(txId, {
        seq: 1,
        txId,
        at: new Date().toISOString(),
        path: `settings/${tag}.json`,
        beforeHash: h,
        source: 'remote',
      });
      await stores.ledger.commitTx(txId);
    });

    process.stdout.write(`${JSON.stringify({ pid: process.pid, results: { queue, baseline, conflicts, ledger } })}\n`);
    return;
  }

  if (mode === 'hammer') {
    const rounds = Number.parseInt(roundsArg, 10) || 5;
    const stores = makeStores(dir, lockMgr);
    let succeededRounds = 0;
    let lockContentionHits = 0;

    for (let r = 1; r <= rounds; r += 1) {
      const bytes = new TextEncoder().encode(`hammer-${tag}-${r}`);
      const hash: ContentHash = hashBytes(bytes);
      const retryUntilOk = async (op: () => Promise<void>): Promise<void> => {
        for (let attempt = 0; attempt < 80; attempt += 1) {
          const outcome = await runDomainOp(op);
          if (outcome === 'ok') return;
          lockContentionHits += 1;
          await sleep(10 + ((attempt * 7 + process.pid) % 25));
        }
        throw new Error(`timed out waiting for env-lock in ${tag} round ${r}`);
      };

      await retryUntilOk(async () => {
        await stores.queue.enqueue({
          kind: 'sync',
          groupId: 'default',
          providerId: 'p1',
          priority: 1,
          idempotencyKey: `hammer-${tag}-${r}`,
          payload: { sectionId: 'settings', trigger: 'manual' },
        });
      });
      await retryUntilOk(async () => {
        await stores.baseline.write('default', makeManifest(`${tag}-${r}`, r));
      });
      await retryUntilOk(async () => {
        await stores.conflicts.record({
          path: `settings/${tag}-${r}.json`,
          reason: 'both-modified-same-region',
          detectedAt: new Date().toISOString(),
          local: { hash, modifiedAt: null },
        });
      });
      await retryUntilOk(async () => {
        const h = await stores.ledger.putBlob(bytes);
        const txId = `tx-${tag}-${r}`;
        await stores.ledger.appendRecord(txId, {
          seq: 1,
          txId,
          at: new Date().toISOString(),
          path: `settings/${tag}-${r}.json`,
          beforeHash: h,
          source: 'remote',
        });
        await stores.ledger.commitTx(txId);
      });
      succeededRounds += 1;
    }

    process.stdout.write(`${JSON.stringify({ pid: process.pid, tag, succeededRounds, lockContentionHits })}\n`);
    return;
  }

  process.stderr.write(`unknown mode: ${mode}\n`);
  process.exit(2);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
