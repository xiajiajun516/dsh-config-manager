/**
 * 按 `syncDir` 分桶的 v2 任务队列实例注册表。
 *
 * 为什么单独一个模块：`assemble.ts` 与 `runtime.ts` 都要拿同一个队列实例，
 * 而 `assemble.ts` 又要转出 runtime —— 放在其中任一个里都会形成循环依赖。
 * 队列写者必须唯一：同一个 `<syncDir>/v2` 开两个实例，就是两个进程内写者交错追加 journal。
 */
import { join } from 'node:path'

import { PersistentTaskQueue } from '../state/task-queue.ts'

const queues = new Map<string, PersistentTaskQueue>()

export function getSyncV2Queue(syncDir: string): PersistentTaskQueue {
  const existing = queues.get(syncDir)
  if (existing !== undefined) return existing
  const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2') })
  queues.set(syncDir, queue)
  return queue
}
