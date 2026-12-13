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

import { EnvironmentLockUnavailableError, runWithMutationLock } from '../../../utils/env-lock.ts'
import type { MutationLockPort } from '../../../utils/env-lock.ts'
import { PersistentTaskQueue } from '../state/task-queue.ts'
import type { RecoveryLockGuard } from '../state/task-queue.ts'

const queues = new Map<string, PersistentTaskQueue>()

/** 首开回收在环境锁里登记的操作名（锁占用提示与诊断都按它显示）。 */
export const SYNC_V2_QUEUE_RECOVER_OP = 'sync-v2-queue-recover'

/**
 * 锁端口来源。
 *
 * - 值形态：测试或已持端口的调用点直接用；
 * - 函数形态（生产）：`() => host.mutationLock`，**必须**是 getter，理由见文件头。
 */
export type MutationLockSource = MutationLockPort | (() => MutationLockPort | undefined)

export interface SyncV2QueueOptions {
  /** 首开回收用的跨进程锁端口；缺省（或 getter 返回 undefined）= 无锁环境，队列不回收。 */
  readonly mutationLock?: MutationLockSource
}

export function getSyncV2Queue(syncDir: string, options: SyncV2QueueOptions = {}): PersistentTaskQueue {
  const guard = recoveryGuardOf(options.mutationLock)
  const existing = queues.get(syncDir)
  if (existing !== undefined) {
    // 后置补锁：boot 期以无端口形态建过实例，`runtime` 带端口再来一次时补上守卫
    // （同一实例才谈得上「一条任务只被跑一次」，不另开第二代队列）。
    if (guard !== undefined) existing.attachRecoveryLock(guard)
    return existing
  }
  const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2') })
  if (guard !== undefined) queue.attachRecoveryLock(guard)
  queues.set(syncDir, queue)
  return queue
}

/**
 * 把锁端口包成队列认的守卫。
 *
 * 两个要点都不许省：
 * 1. **本进程已持锁 → 直接执行**：`sync-v2-run` 的 handler 全程持同一把全局锁，队列正在它内部
 *    首开；此时再 acquire 会被自己挡住（`LOCKED`），僵尸于是永远回收不了。`isHolding` 为真
 *    证明我们本来就在那个临界区内，写账本仍在锁内（INV-11 成立），不是「绕过锁」。
 * 2. **端口缺失 → 抛 `EnvironmentLockUnavailableError`**，让队列走「本次不回收、下次再试」，
 *    而不是裸写一次账本。
 */
function recoveryGuardOf(source: MutationLockSource | undefined): RecoveryLockGuard | undefined {
  if (source === undefined) return undefined
  return async <T>(run: () => Promise<T>): Promise<T> => {
    const port = typeof source === 'function' ? source() : source
    if (port === undefined) {
      throw new EnvironmentLockUnavailableError(
        SYNC_V2_QUEUE_RECOVER_OP,
        'unavailable',
        'mutation lock port not ready',
      )
    }
    if (holdsLock(port)) return await run()
    return await runWithMutationLock(port, { op: SYNC_V2_QUEUE_RECOVER_OP }, async () => await run())
  }
}

/** `EnvironmentLockManager` 的 `isHolding` 是既有诊断面；实现里没有它时一律按「未持有」处理。 */
function holdsLock(port: MutationLockPort): boolean {
  return (port as { readonly isHolding?: unknown }).isHolding === true
}
