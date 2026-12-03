/**
 * Sync 2.0 引擎端口的**装配点**（唯一一处：宿主组合根只调 `makeSyncV2Engine(syncDir)`）。
 *
 * 为什么单独一个文件而不是塞进 `routes/route-support.ts`：`port.ts` 为了取路由侧的形状类型
 * import 了 `routes/sync-v2.ts`，而后者 import `route-support.ts`。把装配放进 route-support
 * 立刻成环（实测 `no-circular: route-support.ts → engine/port.ts → routes/sync-v2.ts → route-support.ts`）。
 * 放在本文件后依赖方向是单向的：`index.ts → engine/assemble.ts → engine/port.ts → routes/sync-v2.ts`。
 *
 * 队列落 `<syncDir>/v2`，与 v1 的同步状态同树（同一把写锁、同一份 SAFE MODE 覆盖它）。
 *
 * **接了哪些源、为什么只接这些**（R-04：取不到就别接线，绝不 `available:true` 配空数组）：
 * - `devices`：本机磁盘上真有的两份数据 —— 历史快照 `manifest.json` 的 `deviceId/deviceName/createdAt`
 *   与 `sync-state.json` 的本机身份（`local-readers.ts`）。给的是「这台机器见过的设备」。
 * - `versions`：`resolve` 面接上了（本机快照里逐文件 hash 可查）；`restore` 需要 home 根与
 *   mutation gate，装配点拿不到 ⇒ 按 F9 由 `sources.ts` 如实报 `version-restore-unavailable`，
 *   整个 versions 源仍然是可用的（读侧不该被写门拦）。
 * - `diff` 需要**注入**才能接：它要本机扫描器（`scan.ts`）与远端观测器（通道 observer），
 *   两者都由调用方按 profile 组装好传进来（`options.diff`）。装配点自己造不出 provider 与
 *   凭据，也不该造 —— 缺注入时照旧报 `capability-missing`、端点回 `state-unreadable`，
 *   **绝不** `available:true` 配空数组。
 * - `conflicts` 不接：`pendingMerge.sections` 是 `SectionId[]`、reviewQueue 条目只有
 *   `kind/description`，都拼不出对象级三侧 hash。
 * - `undo` 不接：v2 变更账本（`ChangeRecord` 流）还没有生产者。
 * 不接的源在端口上照旧报 `capability-missing`、端点如实回 `state-unreadable`。
 *
 * 惰性单例按 `syncDir` 分桶：`makeRouteEnv()` 被调多次时不得对同一目录开第二个队列实例
 * （journal 会被两个进程内写者同时追加）；不同 profile 各自的 `<syncDir>/v2` 各持一个。
 */

import { join } from 'node:path'

import { PersistentTaskQueue } from '../state/task-queue.ts'
import { createSyncV2LocalReaders, type SyncV2LocalReaders } from './local-readers.ts'
import { createSyncV2Engine, type SyncV2Engine } from './port.ts'
import { createSyncV2Sources } from './sources.ts'
import type { SyncV2DiffSource } from './port.ts'

const engines = new Map<string, SyncV2Engine>()

/** 装配注入点：只为测试替换读入器/时钟，生产调用方不需要传。 */
export interface SyncV2AssembleOptions {
  readonly readers?: SyncV2LocalReaders
  readonly now?: () => number
  /** 差异源（本机扫描器 + 远端观测器 + 基线存储的成品）；缺省时 `diff` 报 `capability-missing`。 */
  readonly diff?: SyncV2DiffSource
}

export function makeSyncV2Engine(syncDir: string, options: SyncV2AssembleOptions = {}): SyncV2Engine {
  const existing = engines.get(syncDir)
  if (existing !== undefined) return existing
  const readers = options.readers ?? createSyncV2LocalReaders({
    syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const sources = createSyncV2Sources({
    readDeviceRecords: readers.readDeviceRecords,
    countActiveDevices: readers.countActiveDevices,
    // 惰性：`sync-state.json` 要异步读，装配期同步函数拿不到值（见 `sources.ts` 该字段注释）。
    localDeviceId: readers.currentDeviceId,
    resolveVersion: readers.resolveVersion,
    ...(options.diff === undefined ? {} : { diffSource: options.diff }),
  })
  const engine = createSyncV2Engine({
    queue: new PersistentTaskQueue({ dir: join(syncDir, 'v2') }),
    ...sources,
  })
  engines.set(syncDir, engine)
  return engine
}
