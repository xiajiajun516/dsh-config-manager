/**
 * 按 `syncDir` 分桶的 v2 任务队列实例注册表。
 *
 * 为什么单独一个模块：`assemble.ts` 与 `runtime.ts` 都要拿同一个队列实例，
 * 而 `assemble.ts` 又要转出 runtime —— 放在其中任一个里都会形成循环依赖。
 * 队列写者必须唯一：同一个 `<syncDir>/v2` 开两个实例，就是两个进程内写者交错追加 journal。
 *
 * T4A 锁协议：
 * - 队列实例**创建即带锁**：写/读侧自愈走独立跨进程 queue lock（`state/queue-lock.ts`）；
 * - 首开崩溃回收（BUG-09）走 GLOBAL（`SyncV2LockScope.runExclusive`），无 active task 才回收，
 *   拿不到 GLOBAL 记 deferred 并放行只读列表；
 * - 生产装配（`index.ts`）在构造队列前注册 `lockScope` + queue lock，不再依赖"先无锁后补挂"。
 */
import { join, resolve } from 'node:path'

import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { MutationLockPort } from '../../../utils/env-lock.ts'
import { PersistentTaskQueue } from '../state/task-queue.ts'
import type { RecoveryLockGuard } from '../state/task-queue.ts'
import type { MutationLockSource } from '../state/state-lock.ts'
import { getSyncV2QueueLock } from '../state/queue-lock.ts'
import type { SyncV2QueueLock } from '../state/queue-lock.ts'
import { bindSyncV2LockContext, createSyncV2LockScope } from '../coordinator/lock-scope.ts'

export type { MutationLockSource }
export { bindSyncV2LockContext, createSyncV2LockScope }
type SyncV2LockScopeHandle = ReturnType<typeof createSyncV2LockScope>

const queues = new Map<string, PersistentTaskQueue>()

/** 首开回收在环境锁里登记的操作名（锁占用提示与诊断都按它显示）。 */
export const SYNC_V2_QUEUE_RECOVER_OP = 'sync-v2-queue-recover'
/** 队列写操作在环境锁里登记的操作名（BUG-20 / queue lock）。 */
export const SYNC_V2_QUEUE_WRITE_OP = 'sync-v2-queue-write'

export interface SyncV2QueueOptions {
  /** 兼容旧路径：GLOBAL 端口/scope（仅用于首开回收，不再作为队列写锁）。 */
  readonly mutationLock?: MutationLockSource
  /** 首选：宿主 GLOBAL `SyncV2LockScope`（回收时 runExclusive）。 */
  readonly lockScope?: SyncV2LockScopeHandle
  /** 独立跨进程 queue lock；缺省按 syncDir 取默认实例（创建即带锁）。 */
  readonly queueLock?: SyncV2QueueLock
}

function portOf(value: MutationLockPort | SyncV2LockScopeHandle): MutationLockPort {
  return typeof (value as SyncV2LockScopeHandle).runExclusive === 'function'
    ? (value as SyncV2LockScopeHandle).port
    : value as MutationLockPort
}

export function getSyncV2Queue(syncDir: string, options: SyncV2QueueOptions = {}): PersistentTaskQueue {
  // B-17 canonical syncDir：同一目录的相对路径/尾斜杠写法必须命中同一实例与同一 queue lock。
  const canonicalDir = resolve(syncDir)
  const queueLock = options.queueLock ?? getSyncV2QueueLock(canonicalDir)
  const recoveryGuard = resolveRecoveryGuard(options)
  const existing = queues.get(canonicalDir)
  if (existing !== undefined) {
    // 测试/旧调用后置注入的兼容路径；生产在造队列前注册，不依赖这里。
    if (options.queueLock !== undefined) existing.attachWriteLock(queueLock.guard)
    if (recoveryGuard !== undefined) existing.attachRecoveryLock(recoveryGuard)
    return existing
  }
  const queue = new PersistentTaskQueue({
    dir: join(canonicalDir, 'v2'),
    withWriteLock: queueLock.guard,
    ...(recoveryGuard === undefined ? {} : { withRecoveryLock: recoveryGuard }),
  })
  queues.set(canonicalDir, queue)
  return queue
}

function resolveRecoveryGuard(options: SyncV2QueueOptions): RecoveryLockGuard | undefined {
  if (options.lockScope !== undefined) {
    const scope = options.lockScope
    return async (run) => await scope.runExclusive(SYNC_V2_QUEUE_RECOVER_OP, async () => await run())
  }
  const source = options.mutationLock
  if (source === undefined) return undefined
  return async (run) => {
    const target = typeof source === 'function' ? source() : source
    if (target === undefined) {
      throw new EnvironmentLockUnavailableError(SYNC_V2_QUEUE_RECOVER_OP, 'unavailable', 'mutation lock port not ready')
    }
    const scope = createSyncV2LockScope(portOf(target))
    return await scope.runExclusive(SYNC_V2_QUEUE_RECOVER_OP, async () => await run())
  }
}

/**
 * 生产装配入口：构造 GLOBAL `SyncV2LockScope` 并在队列首次被创建之前完成锁注册，
 * 使 `getSyncV2Queue` 从创建起即带 GLOBAL 回收守卫与独立 queue lock。
 */
export function configureSyncV2QueueLocks(
  syncDir: string,
  mutationLock: MutationLockPort | undefined,
): SyncV2LockScopeHandle | undefined {
  if (mutationLock === undefined) return undefined
  const canonicalDir = resolve(syncDir)
  const lockScope = createSyncV2LockScope(mutationLock)
  getSyncV2Queue(canonicalDir, { lockScope, queueLock: getSyncV2QueueLock(canonicalDir) })
  return lockScope
}
