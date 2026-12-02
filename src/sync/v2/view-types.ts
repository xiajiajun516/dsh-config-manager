/**
 * Sync 2.0 数据面：引擎与界面之间的零依赖视图类型（WS-H）。
 *
 * 为什么单独一层：`src/sync/v2/**` 是引擎实现层，`src/ui/**` 是界面层。实现层直接 import
 * 界面层会让依赖方向倒挂（depcruise `impl-layers-no-ui-no-react`）。这些形状只描述端口与
 * 视图之间交换的数据，既不碰 node 内置模块也不碰 React，因此放在两层之间。
 *
 * 本文件只允许 import `contracts.ts` 的纯类型；不得 import `src/ui/**`、`src/client/**`、
 * node 模块或 React。既有导出名由 `src/ui/sync-v2/` 两个模块 re-export，引用点不变。
 */

import type { ContentHash, DeviceId, MergeConflictReason, ObjectPath } from './contracts.ts'

/* -------------------------------------------------------------- Dashboard */

/**
 * 审计 §3.3 第 2 项的五个计数（**全部**由引擎给出）。
 *
 * 为什么是全量或全不给：给一半的仪表盘等于给一张会说谎的表 —— 缺的那项在界面上只能显示 0，
 * 而 0 与「算不出来」在视觉上完全一样。
 */
export interface SyncV2DashboardCounts {
  localOnly: number
  remoteOnly: number
  conflicts: number
  failedTasks: number
  activeDevices: number
}

/* ------------------------------------------------------------------ 差异 */

/**
 * 计划 §10 A7 的差异类（分类由引擎做，路由只负责结构与计数）。
 *
 * `unknown` = 引擎无法判定该路径的差异（读不出 / 形状不符）。它必须能与「无差异」区分开：
 * 前者在 `byClass` 里以非零计数出现，后者根本不产条目。
 */
export const SYNC_V2_DIFF_CLASSES = ['local-only', 'remote-only', 'both', 'new', 'conflict', 'unknown'] as const

/** 差异类别。 */
export type SyncV2DiffClass = (typeof SYNC_V2_DIFF_CLASSES)[number]

/** 一条差异。 */
export interface SyncV2DiffEntry {
  path: ObjectPath
  class: SyncV2DiffClass
}

/* ------------------------------------------------------------------ 设备 */

/**
 * 一台设备（审计 §3.3 第 4 项）。
 *
 * `lastSeenAt` 为 null 表示**引擎不知道**，不是「从未上线」也不是 epoch 0 ——
 * 界面对这两种情况要说不同的话，所以数据面必须能表达「不知道」。
 */
export interface SyncV2Device {
  deviceId: DeviceId
  deviceName: string
  lastSeenAt: string | null
  isCurrent: boolean
}

/* ------------------------------------------------------------------ 冲突 */

/**
 * 冲突的一侧。
 *
 * `text` 为 null = 引擎拿不到原文（二进制、过大、被脱敏）。行级 diff 因此做不了 ——
 * 这一层不猜「两边一样」，见 `lineDiffReady`。
 */
export interface SyncV2ConflictSide {
  hash: ContentHash | null
  text: string | null
}

/** 审计 §3.3 第 6 项：`ancestor / local / remote` 三值 + 冲突原因。 */
export interface SyncV2ConflictTriple {
  path: ObjectPath
  reason: MergeConflictReason
  ancestor: SyncV2ConflictSide
  local: SyncV2ConflictSide
  remote: SyncV2ConflictSide
}

/* -------------------------------------------------------------- 历史恢复 */

/**
 * 审计 §3.3 第 5 项：按 `(path, hash)` 恢复某一版内容的结果。
 *
 * `safetyCopy` 是「恢复前安全副本」的**可见凭证**：界面必须能把这串 token 交给用户，
 * 否则「可回滚」只是句空话。引擎没建副本就是 null —— 绝不在这里补一个假 token。
 */
export interface SyncV2RestoreResult {
  path: ObjectPath
  hash: ContentHash
  /** `restored` = 已写入目标版本；`noop` = 目标内容已经就是这一版（不写盘）。 */
  action: 'restored' | 'noop'
  safetyCopy: { token: string; createdAt: string } | null
}

/* ------------------------------------------------------------------ 缺失 */

/**
 * 引擎用来表达「这条记录不存在」的唯一方式。
 *
 * 为什么要有独立错误类：`not-found` 与 `state-unreadable` 在界面上是两句完全不同的话
 * （「没有这条任务」vs「状态读不出，请重试」）。同理，端口**不得**用 `undefined` /
 * 空对象表示不存在 —— 那会在类型上退化成「有数据」。
 */
export class SyncV2NotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncV2NotFoundError'
  }
}
