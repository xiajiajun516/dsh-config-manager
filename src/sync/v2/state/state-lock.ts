/**
 * Sync 2.0 四域状态写锁统一入口（BUG-20）：复用 `src/utils/env-lock.ts`。
 *
 * 覆盖四域：
 * 1. `task-queue`（队列持久化）
 * 2. `baseline`（基线清单）
 * 3. `conflicts`（对象级冲突账本）
 * 4. `ledger`（撤销账本 blobs / jsonl / .done）
 *
 * 两条不变量：
 * - **本进程已持锁（`isHolding === true`）直接重入执行**：`/sync/v2/run` 与写门在整轮期间持同一把
 *   GLOBAL 环境锁，其内部写基线/账本/队列或在飞取消时不能被自己的锁挡死；
 * - **未持锁时必须经 `runWithMutationLock` 获取跨进程锁**，端口缺失或他进程持锁一律 fail-closed，
 *   绝不静默降级为无锁写。
 */
import { EnvironmentLockUnavailableError, runWithMutationLock } from '../../../utils/env-lock.ts';
import type { MutationLockPort } from '../../../utils/env-lock.ts';

export type StateWriteLockGuard = <T>(run: () => Promise<T>) => Promise<T>;
export type MutationLockSource = MutationLockPort | (() => MutationLockPort | undefined);

function holdsLock(port: MutationLockPort): boolean {
  return (port as { readonly isHolding?: unknown }).isHolding === true;
}

export function createStateWriteLockGuard(
  source: MutationLockSource | undefined,
  op: string,
): StateWriteLockGuard | undefined {
  if (source === undefined) return undefined;
  return async <T>(run: () => Promise<T>): Promise<T> => {
    const port = typeof source === 'function' ? source() : source;
    if (port === undefined) {
      throw new EnvironmentLockUnavailableError(op, 'unavailable', 'mutation lock port not ready');
    }
    if (holdsLock(port)) return await run();
    return await runWithMutationLock(port, { op }, async () => await run());
  };
}
