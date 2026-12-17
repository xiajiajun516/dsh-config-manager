/**
 * Sync 2.0 状态写锁统一入口（BUG-20 / T4A R-3）：改为委托 `SyncV2LockScope.stateGuard`。
 *
 * 覆盖持久化状态域：
 * 1. `baseline` / `conflicts` / `ledger` / `unlanded`（GLOBAL）
 * 2. `task-queue`（生产改用独立 queue lock；本入口仍可被测试/兼容注入）
 *
 * 两条不变量：
 * - **仅同一异步调用链已持同一 GLOBAL 端口时复用**（ALS 比对 port+token）：
 *   绝不再用 `port.isHolding` 判定可重入 —— 进程级属性会让同进程另一条并发请求绕过锁；
 * - **未持锁时必须经 `runExclusive` 真取 GLOBAL**，端口缺失或他进程/他请求持锁一律
 *   fail-closed，绝不静默降级为无锁写。
 */
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { MutationLockPort } from '../../../utils/env-lock.ts'
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts'

export type StateWriteLockGuard = <T>(run: () => Promise<T>) => Promise<T>
type LockScopeHandle = ReturnType<typeof createSyncV2LockScope>
export type MutationLockSource =
  | MutationLockPort
  | LockScopeHandle
  | (() => MutationLockPort | LockScopeHandle | undefined)

function isSyncV2LockScope(value: unknown): value is LockScopeHandle {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<LockScopeHandle>
  return typeof candidate.runExclusive === 'function'
    && typeof candidate.stateGuard === 'function'
    && typeof candidate.port === 'object'
    && candidate.port !== null
}

export function createStateWriteLockGuard(
  source: MutationLockSource | undefined,
  op: string,
): StateWriteLockGuard | undefined {
  if (source === undefined) return undefined
  return async <T>(run: () => Promise<T>): Promise<T> => {
    const target = typeof source === 'function' ? source() : source
    if (target === undefined) {
      throw new EnvironmentLockUnavailableError(op, 'unavailable', 'mutation lock port not ready')
    }
    if (isSyncV2LockScope(target)) return await target.stateGuard(op, async () => await run())
    const scope = createSyncV2LockScope(target)
    return await scope.stateGuard(op, async () => await run())
  }
}
