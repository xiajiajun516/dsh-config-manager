/**
 * 按 `syncDir` 分桶的 v2 任务队列实例注册表。
 *
 * 为什么单独一个模块：`assemble.ts` 与 `runtime.ts` 都要拿同一个队列实例，
 * 而 `assemble.ts` 又要转出 runtime —— 放在其中任一个里都会形成循环依赖。
 * 队列写者必须唯一：同一个 `<syncDir>/v2` 开两个实例，就是两个进程内写者交错追加 journal。
 *
 * 首开自愈（BUG-09）：队列既是生产者也是消费者，崩溃残留的 `running` 任务只有在「打开队列」
 * 这个时点才可能被回收。所以把实例交出去的同时顺手装上一个守卫，队列首次读盘结束时在
 * **跨进程锁内**执行一次 `recover()`（`state/task-queue.ts` 的 `autoRecover`）。
 *
 * 锁端口为什么是 getter：实例在 boot 期（`assemble`）就建好，那时 `host.mutationLock` 还没
 * 创建（`index.ts` 里锁比 v2 引擎更晚赋值）；把端口写成值，等于把 `undefined` 固化进闭包，
 * 接线就白做了。
 */
import { join } from 'node:path'

import { PersistentTaskQueue } from '../state/task-queue.ts'
import { createStateWriteLockGuard } from '../state/state-lock.ts'
import type { MutationLockSource } from '../state/state-lock.ts'

export type { MutationLockSource }

const queues = new Map<string, PersistentTaskQueue>()

/** 首开回收在环境锁里登记的操作名（锁占用提示与诊断都按它显示）。 */
export const SYNC_V2_QUEUE_RECOVER_OP = 'sync-v2-queue-recover'
/** 队列写操作在环境锁里登记的操作名（BUG-20）。 */
export const SYNC_V2_QUEUE_WRITE_OP = 'sync-v2-queue-write'

export interface SyncV2QueueOptions {
  /** 首开回收与写操作用的跨进程锁端口；缺省 = 无锁环境。 */
  readonly mutationLock?: MutationLockSource
}

export function getSyncV2Queue(syncDir: string, options: SyncV2QueueOptions = {}): PersistentTaskQueue {
  const recoveryGuard = createStateWriteLockGuard(options.mutationLock, SYNC_V2_QUEUE_RECOVER_OP)
  const writeGuard = createStateWriteLockGuard(options.mutationLock, SYNC_V2_QUEUE_WRITE_OP)
  const existing = queues.get(syncDir)
  if (existing !== undefined) {
    // 后置补锁：boot 期以无端口形态建过实例，`runtime` 带端口再来一次时补上守卫
    if (recoveryGuard !== undefined) existing.attachRecoveryLock(recoveryGuard)
    if (writeGuard !== undefined) existing.attachWriteLock(writeGuard)
    return existing
  }
  const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2') })
  if (recoveryGuard !== undefined) queue.attachRecoveryLock(recoveryGuard)
  if (writeGuard !== undefined) queue.attachWriteLock(writeGuard)
  queues.set(syncDir, queue)
  return queue
}
