/**
 * Sync 2.0 数据面：引擎与界面之间的零依赖视图类型（WS-H）。
 *
 * 为什么单独一层：`src/sync/v2/**` 是引擎实现层，`src/ui/**` 是界面层。实现层直接 import
 * 界面层会让依赖方向倒挂（depcruise `impl-layers-no-ui-no-react`）。这些形状只描述端口与
 * 视图之间交换的数据，既不碰 node 内置模块也不碰 React，因此放在两层之间。
 *
 * 本文件只允许 import `contracts.ts` 与 `src/schema/types.ts` 的纯类型（后者是 contracts.ts
 * 自己也用的同一份纯类型，零运行时）；不得 import `src/ui/**`、`src/client/**`、node 模块或
 * React。既有导出名由 `src/ui/sync-v2/` 两个模块 re-export，引用点不变。
 */

import type { SectionId } from '../../schema/types.ts'
import type { ContentHash, DeviceId, MergeConflictReason, ObjectPath, UndoPlan } from './contracts.ts'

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

/** 冲突三段式裁决动作（BUG-11）。 */
export type SyncV2ConflictResolutionChoice = 'keep-local' | 'use-remote' | 'delete'

/** 未裁决冲突列表的一条只读摘要（`POST /sync/v2/conflict { action: 'list' }`）。 */
export interface SyncV2ConflictSummary {
  path: ObjectPath
  reason: MergeConflictReason
  detectedAt: string
  planId: string
  ancestorHash: ContentHash | null
  localHash: ContentHash | null
  remoteHash: ContentHash | null
  /** T3：本机归一冲突标识（与 planId 同构；仅本机，不是跨设备分布式键）。 */
  conflictId?: string
  /** T3：open / resolved-pending（旧响应兼容：可选字段）。 */
  state?: 'open' | 'resolved-pending'
}

/** 冲突裁决执行结果（`POST /sync/v2/conflict { action: 'resolve', path, choice, planId }`）。 */
export interface SyncV2ConflictResolveResult {
  path: ObjectPath
  choice: SyncV2ConflictResolutionChoice
  planId: string
  resolvedAt: string
  restore?: SyncV2RestoreResult
  /** T3：resolve 只持久化裁决意图，不做用户文件/远端写入 ⇒ 恒为 pending。 */
  state?: 'pending' | 'converged'
  /** T3：本机归一冲突标识（与 planId 同构）。 */
  conflictId?: string
}

/**
 * 纯 JS 确定性冲突裁决指纹（零 Node 依赖，engine / route / ui 共用）。
 *
 * 覆盖 `path` + `reason` + 三侧 hash：任一侧变化即产生新 `planId`，
 * 写门内重算比对即可拦住把旧确认套到新盘面（HTTP 409 `plan-changed`）。
 */
export function computeConflictPlanId(input: {
  readonly path: ObjectPath
  readonly reason: MergeConflictReason
  readonly ancestorHash: ContentHash | null
  readonly localHash: ContentHash | null
  readonly remoteHash: ContentHash | null
}): string {
  const text = [
    `P:${input.path}`,
    `R:${input.reason}`,
    `A:${input.ancestorHash ?? 'null'}`,
    `L:${input.localHash ?? 'null'}`,
    `M:${input.remoteHash ?? 'null'}`,
  ].join('\n')
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
  }
  return `conflict-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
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

/** 精确撤销（`POST /sync/v2/undo { action: 'apply', txId, planId }`）的执行报告。 */
export interface SyncV2UndoApplyResult {
  txId: string
  planId: string
  restored: SyncV2RestoreResult[]
  deleted: ObjectPath[]
  skipped: Array<{ path: ObjectPath; reason: 'moved-on' | 'missing' | 'conflict' | 'not-recreatable' }>
  failed: Array<{ path: ObjectPath; reason: string }>
}

/** 一条已提交可撤销同步事务的只读摘要（`POST /sync/v2/undo { action: 'list' }`）。 */
export interface SyncV2UndoTxSummary {
  txId: string
  /** 事务记录里的最新时间戳（ISO-8601）；读不到时为 null。 */
  at: string | null
  /** 事务触及的去重对象路径总数。 */
  objectCount: number
  /** 前几条代表性路径（升序，供列表展示）。 */
  paths: ObjectPath[]
}

/**
 * 纯 JS 确定性撤销计划指纹（零 Node 依赖，engine / route / ui 共用）。
 *
 * 覆盖 `txId` + 排序后的 `restores` / `deletions` / `skipped`：盘面一旦变化（某个路径变为 `moved-on` 或 hash 改变），
 * `planId` 必然变化，写门内重算比对即可拦住过期确认。
 */
export function computeUndoPlanId(plan: UndoPlan): string {
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
  const parts: string[] = [`tx:${plan.txId}`]
  const restores = [...plan.restores].sort((a, b) => cmp(a.path, b.path))
  for (const r of restores) {
    parts.push(`R:${r.path}:${r.expectedCurrentHash ?? 'null'}:${r.bytes === undefined ? 'null' : String(r.bytes.byteLength)}`)
  }
  const deletions = [...plan.deletions].sort((a, b) => cmp(a.path, b.path))
  for (const d of deletions) {
    parts.push(`D:${d.path}:${d.expectedCurrentHash ?? 'null'}`)
  }
  const skipped = [...plan.skipped].sort((a, b) => cmp(a.path, b.path))
  for (const s of skipped) {
    parts.push(`S:${s.path}:${s.reason}`)
  }
  const text = parts.join('\n')
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0
  }
  return `undo-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/* -------------------------------------------------- 快照对象清单（恢复的数据源） */

/**
 * 一份历史快照里的一个对象。
 *
 * `size` 为 null = **快照没记字节数**（外置引用或老快照），不拿 0 冒充空文件。
 */
export interface SyncV2SnapshotObject {
  path: ObjectPath
  hash: ContentHash
  size: number | null
}

/**
 * 「按 snapshotId 列对象」的答案（`POST /restore` 的 `(path, hash)` 入参就从此处来）。
 *
 * 三个字段一起才说得清「这份清单是不是全部」：
 * - `objects` 只含**有对象形态且可恢复**的条目；
 * - `nonObjectSections` 是快照里有、但 v2 里没有对象形态的分区（JSON 分区 = 整份 JSON），
 *   非空 ⇒ 「objects 就是全部内容」这句话不成立；
 * - `skipped` 是有对象形态却**不能**按对象恢复的条目数（脱敏 / 排除 / 基准未知 / 路径不安全）。
 *   脱敏与排除的字节已不是本机原件，恢复它们等于把占位写回本机，因此**不进** `objects`。
 */
export interface SyncV2SnapshotObjects {
  snapshotId: string
  /** 快照自己的 createdAt（ISO-8601）；读不出就是 null。 */
  createdAt: string | null
  objects: SyncV2SnapshotObject[]
  nonObjectSections: SectionId[]
  skipped: { redacted: number; excluded: number; other: number }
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
