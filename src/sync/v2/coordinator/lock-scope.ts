/**
 * Sync V2 GLOBAL 锁作用域（T4A）：按**异步调用链**（AsyncLocalStorage）复用宿主的
 * 单一 `MutationLockPort`，绝不新建第二把 GLOBAL，也绝不使用进程级 `port.isHolding`
 * 判定可重入（R-3：进程级属性会让同进程另一条并发请求绕过锁）。
 *
 * - `runExclusive`：当前调用链已持同一 `port` 且 token 仍有效 → 复用；否则经
 *   `runWithMutationLock` 真取 GLOBAL（忙/失败按其语义抛 `EnvironmentLockUnavailableError`）。
 * - `stateGuard`：仅同链复用；不在持锁链内则取 GLOBAL（store 写兜底）。
 * - `bindSyncV2LockContext`：把路由 `withMutationGate` 已取得的锁上下文绑定进 ALS，
 *   使 handler 内任意深度的 `stateGuard` / `host-run.runOnce` / `restoreVersion` 复用同一把锁。
 */
import { AsyncLocalStorage } from 'node:async_hooks'

import { EnvironmentLockUnavailableError, runWithMutationLock } from '../../../utils/env-lock.ts'
import type { MutationLockContext, MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'

interface HeldLock {
  readonly port: MutationLockPort
  readonly token: MutationLockToken
  readonly context: MutationLockContext
}

/** 模块级 ALS：同一 port 的不同 scope 实例共享同一调用链持有事实。 */
type LockScope = {
  readonly port: MutationLockPort
  runExclusive<T>(op: string, fn: (ctx: MutationLockContext) => Promise<T>): Promise<T>
  stateGuard<T>(op: string, fn: () => Promise<T>): Promise<T>
}

const held = new AsyncLocalStorage<HeldLock>()
const scopes = new WeakMap<MutationLockPort, LockScope>()

function reusedContext(port: MutationLockPort): MutationLockContext | undefined {
  const current = held.getStore()
  if (current === undefined || current.port !== port) return undefined
  // 同链比对 port+token：token 必须仍被该端口认可（绝不用 isHolding）。
  if (!port.validate(current.token)) return undefined
  return current.context
}

export function createSyncV2LockScope(port: MutationLockPort): LockScope {
  const cached = scopes.get(port)
  if (cached !== undefined) return cached

  const scope: LockScope = {
    port,
    async runExclusive<T>(op: string, fn: (ctx: MutationLockContext) => Promise<T>): Promise<T> {
      const reused = reusedContext(port)
      if (reused !== undefined) return await fn(reused)
      return await runWithMutationLock(port, { op }, async (ctx) => {
        if (ctx === null) {
          throw new EnvironmentLockUnavailableError(op, 'unavailable', 'mutation lock context unavailable')
        }
        return await held.run({ port, token: ctx.token, context: ctx }, () => fn(ctx))
      })
    },
    async stateGuard<T>(op: string, fn: () => Promise<T>): Promise<T> {
      if (reusedContext(port) !== undefined) return await fn()
      return await scope.runExclusive(op, async () => await fn())
    },
  }
  scopes.set(port, scope)
  return scope
}

/**
 * 把已由上层（路由 `withMutationGate`）取得的 GLOBAL 锁上下文绑定到 ALS，
 * 使同一调用链内的下游复用而不二次 acquire。无 scope/无上下文时原样执行（测试无锁路径）。
 */
export async function bindSyncV2LockContext<T>(
  scope: LockScope | undefined,
  context: MutationLockContext | null | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (scope === undefined || context === null || context === undefined) return await fn()
  if (!scope.port.validate(context.token)) {
    throw new EnvironmentLockUnavailableError('sync-v2-lock-context', 'unavailable', 'invalid mutation lock context')
  }
  return await held.run({ port: scope.port, token: context.token, context }, fn)
}
