/**
 * Sync 2.0 引擎端口的**装配点**（唯一一处：宿主组合根只调 `makeSyncV2Engine(syncDir)`）。
 *
 * 为什么单独一个文件而不是塞进 `routes/route-support.ts`：`port.ts` 为了取路由侧的形状类型
 * import 了 `routes/sync-v2.ts`，而后者 import `route-support.ts`。把装配放进 route-support
 * 立刻成环（实测 `no-circular: route-support.ts → engine/port.ts → routes/sync-v2.ts → route-support.ts`）。
 * 放在本文件后依赖方向是单向的：`index.ts → engine/assemble.ts → engine/port.ts → routes/sync-v2.ts`。
 *
 * 队列落 `<syncDir>/v2`，与 v1 的同步状态同树（同一把写锁、同一份 SAFE MODE 覆盖它）。
 * 只接 `queue`：`diff`/`devices`/`conflicts`/`versions`/`undo` 五个源在 v2 里还没有实体
 * 实现（`SyncGroup` 只有 `run()`，没有 preview；v1 的 `SyncState` 完全没有设备字段），
 * 缺源时端口报 `capability-missing`、端点如实回 `state-unreadable` —— 绝不
 * `available:true` 配空数组冒充「没有差异 / 没有设备」。
 *
 * 惰性单例按 `syncDir` 分桶：`makeRouteEnv()` 被调多次时不得对同一目录开第二个队列实例
 * （journal 会被两个进程内写者同时追加）；不同 profile 各自的 `<syncDir>/v2` 各持一个。
 */

import { join } from 'node:path'

import { PersistentTaskQueue } from '../state/task-queue.ts'
import { createSyncV2Engine, type SyncV2Engine } from './port.ts'

const engines = new Map<string, SyncV2Engine>()

export function makeSyncV2Engine(syncDir: string): SyncV2Engine {
  const existing = engines.get(syncDir)
  if (existing !== undefined) return existing
  const engine = createSyncV2Engine({ queue: new PersistentTaskQueue({ dir: join(syncDir, 'v2') }) })
  engines.set(syncDir, engine)
  return engine
}
