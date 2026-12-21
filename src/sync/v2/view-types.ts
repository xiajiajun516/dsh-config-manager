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
import type { ChangeRecord, ChangeSource, ContentHash, DeviceId, MergeConflictReason, ObjectPath, UndoPlan } from './contracts.ts'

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

/**
 * 冲突裁决的三种选择（BUG-11）。
 *
 * 它表达的是**最终状态**而非一次性命令：
 * - `keep-local`：本机记录状态胜出（本机有内容→同步到远端；本机 absent→远端也删）；
 * - `use-remote`：远端记录状态胜出（远端有内容→写回本机；远端 absent→本机也删）；
 * - `delete`：两边都 absent。
 */
export type SyncV2ConflictResolutionChoice = 'keep-local' | 'use-remote' | 'delete'

/**
 * 某选择对应的目标状态（以内容 hash 表示，`null` = absent）。
 * 唯一口径：UI 可用性、resolver、conflict-store 收敛判定与 executor 都从这里取值。
 */
export function conflictTargetHashOf(
  choice: SyncV2ConflictResolutionChoice,
  localHash: ContentHash | null,
  remoteHash: ContentHash | null,
): ContentHash | null {
  switch (choice) {
    case 'keep-local':
      return localHash
    case 'use-remote':
      return remoteHash
    case 'delete':
      return null
  }
}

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
  /** 所属分区（新记录写入；旧记录缺省 = 未归属）。 */
  sectionId?: SectionId
}

/** 批量裁决（`resolve-batch`）的选项：批量不提供删除。 */
export type SyncV2ConflictBatchChoice = 'keep-local' | 'use-remote'

export const SYNC_V2_CONFLICT_BATCH_MAX_ITEMS = 2000

export interface SyncV2ConflictBatchItem {
  path: ObjectPath
  planId: string
}

export interface SyncV2ConflictBatchFailed {
  path: ObjectPath
  /** 形状安全的机器码，不是底层错误文案。 */
  reason: 'not-found' | 'plan-changed' | 'choice-invalid' | 'unavailable'
}

export interface SyncV2ConflictBatchResult {
  choice: SyncV2ConflictBatchChoice
  requestedAt: string
  applied: { path: ObjectPath; planId: string }[]
  failed: SyncV2ConflictBatchFailed[]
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
  safetyCopy: SyncV2RestoreSafetyCopy | null
}

/** 恢复前安全副本的可见凭证；`existed` 表达「退回时是写回字节还是删除新建对象」。 */
export interface SyncV2RestoreSafetyCopy {
  token: string
  createdAt: string
  existed: boolean
}

/** 批量恢复的单项结果：失败项带机器原因码，不以异常中断整批。 */
export interface SyncV2RestoreBatchItem {
  path: ObjectPath
  hash: ContentHash
  action: 'restored' | 'noop' | 'failed'
  safetyCopy: SyncV2RestoreSafetyCopy | null
  /** 仅 `failed` 时的安全原因码（ASCII）。 */
  reason?: string
  /** 仅 `failed` 时的安全诊断摘要（无路径/凭据原文）。 */
  detail?: string | null
}

export interface SyncV2RestoreBatchRequest {
  snapshotId: string
  items: readonly {
    path: ObjectPath
    hash: ContentHash
    /** 写前条件：目标当前 hash 必须等于它（或为 null 表示要求不存在）；缺省 = 不做写前条件。 */
    expectedCurrentHash?: ContentHash | null
  }[]
}

export interface SyncV2RestoreBatchResult {
  snapshotId: string
  items: SyncV2RestoreBatchItem[]
  restored: number
  noop: number
  failed: number
}

/** 保留中的安全副本（只元数据与退回计划指纹，不含字节）。 */
export interface SyncV2RestoreCopy {
  token: string
  createdAt: string
  path: ObjectPath
  existed: boolean
  beforeHash: ContentHash | null
  targetHash: ContentHash
  planId: string
}

/** 退回一份安全副本的结果（`POST /sync/v2/restore-copies { action:'apply' }`）。 */
export interface SyncV2RestoreCopyApplyResult {
  token: string
  path: ObjectPath
  action: 'reverted' | 'removed' | 'noop'
  safetyCopy: SyncV2RestoreSafetyCopy | null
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

export const SYNC_V2_UNDO_LIST_DEFAULT_LIMIT = 20
export const SYNC_V2_UNDO_LIST_MAX_LIMIT = 50

/** 账本列表查询（`POST /sync/v2/undo { action: 'list' }`）。 */
export interface SyncV2UndoListRequest {
  limit?: number
  /** 上一页返回的 nextCursor；非法形状由路由拒绝。 */
  cursor?: string
  /** 全路径子串搜索（大小写不敏感）。 */
  query?: string
  /** 按事务内某条路径的最终 source 过滤。 */
  source?: ChangeSource
  sectionId?: SectionId
  /** ISO 时间：at >= since。 */
  since?: string
}

/** 一条已提交可撤销同步事务的只读摘要（`POST /sync/v2/undo { action: 'list' }`）。 */
export interface SyncV2UndoTxSummary {
  txId: string
  /** 事务记录里的最新时间戳（ISO-8601）；读不到时为 null。 */
  at: string | null
  /** 事务所属分区；旧记录无分区时为 null（未归属）。 */
  sectionId: SectionId | null
  /** 事务触及的去重对象路径总数。 */
  objectCount: number
  /** 按路径最终写入 source 聚合的计数；四键齐全，合计等于 objectCount。 */
  sourceCounts: Record<ChangeSource, number>
  /** 代表路径：排序后按父目录去重、最多 2 条，不足由剩余路径补足。 */
  paths: ObjectPath[]
}

export interface SyncV2UndoListPage {
  txs: SyncV2UndoTxSummary[]
  /** 还有下一页时给出 opaque cursor；否则 null。 */
  nextCursor: string | null
}

/* ── 撤销详情 / 差异（只读；不改变 preview/apply 语义） ── */

export type SyncV2UndoChangeAction = 'create' | 'overwrite' | 'merge' | 'delete'

export interface SyncV2UndoDecision {
  kind: 'restore' | 'delete' | 'recreate' | 'skip'
  reason?: 'moved-on' | 'missing' | 'not-recreatable' | 'conflict'
}

export interface SyncV2UndoDetailEntry {
  path: ObjectPath
  /** 该路径在事务里的最终写入来源。 */
  source: ChangeSource
  action: SyncV2UndoChangeAction
  beforeHash: ContentHash | null
  afterHash: ContentHash | null
  undo: SyncV2UndoDecision
}

export interface SyncV2UndoDetail {
  txId: string
  at: string | null
  sectionId: SectionId | null
  objectCount: number
  entries: SyncV2UndoDetailEntry[]
}

export interface SyncV2UndoDiffLine {
  kind: 'hunk' | 'context' | 'add' | 'del'
  text: string
}

export type SyncV2UndoDiffUnavailableReason =
  | 'binary'
  | 'missing-before'
  | 'missing-after'
  | 'too-large'
  | 'unreadable'

export type SyncV2UndoDiff =
  | {
      path: ObjectPath
      available: true
      before: 'present' | 'absent'
      after: 'present' | 'absent'
      lines: SyncV2UndoDiffLine[]
      truncated: boolean
    }
  | {
      path: ObjectPath
      available: false
      reason: SyncV2UndoDiffUnavailableReason
    }

/** 事务最终写入状态的纯聚合（账本摘要与详情共用）。 */
export interface SyncV2UndoCollapsedPath {
  path: ObjectPath
  beforeHash: ContentHash | null
  afterHash: ContentHash | null
  source: ChangeSource
  /** 事务内该路径有既无 beforeHash 也无 afterHash 的坏记录。 */
  conflicted: boolean
}

export interface SyncV2UndoRecordSummary {
  at: string | null
  sectionId: SectionId | null
  paths: SyncV2UndoCollapsedPath[]
}

export function emptyUndoSourceCounts(): Record<ChangeSource, number> {
  return { local: 0, remote: 0, merge: 0, delete: 0 }
}

/**
 * 代表路径：排序 → 每个不同父目录取第一条（最多 max 条）→ 不足时用剩余路径补足。
 * 纯函数；服务端摘要与测试共用。
 */
export function selectRepresentativePaths(paths: readonly ObjectPath[], max = 2): ObjectPath[] {
  const sorted = [...new Set(paths)].sort()
  if (sorted.length <= max) return sorted
  const picked: ObjectPath[] = []
  const dirs = new Set<string>()
  for (const path of sorted) {
    if (picked.length >= max) break
    const slash = path.lastIndexOf('/')
    const dir = slash < 0 ? '' : path.slice(0, slash)
    if (dirs.has(dir)) continue
    dirs.add(dir)
    picked.push(path)
  }
  for (const path of sorted) {
    if (picked.length >= max) break
    if (!picked.includes(path)) picked.push(path)
  }
  return picked
}

/**
 * 账本记录 → 每路径最终事实（最早 before + 最晚 after/source），以及事务 at 与分区。
 * 同一路径多次写入时的语义与 `sources.ts` 的 `collapseByPath` 一致。
 */
export function summarizeUndoRecords(records: readonly ChangeRecord[]): SyncV2UndoRecordSummary {
  const ordered = [...records].sort((a, b) => a.seq - b.seq)
  const facts = new Map<ObjectPath, SyncV2UndoCollapsedPath>()
  let at: string | null = null
  const sections = new Set<SectionId>()
  for (const rec of ordered) {
    if (at === null || rec.at > at) at = rec.at
    if (rec.sectionId !== undefined) sections.add(rec.sectionId)
    const existing = facts.get(rec.path)
    const conflicted = existing?.conflicted === true || (rec.beforeHash === undefined && rec.afterHash === undefined)
    if (existing === undefined) {
      facts.set(rec.path, {
        path: rec.path,
        beforeHash: rec.beforeHash ?? null,
        afterHash: rec.afterHash ?? null,
        source: rec.source,
        conflicted,
      })
    } else {
      // 事务有序：后到的记录代表更晚的写入（after/source 取最后一条；before 保留最早一条）。
      existing.afterHash = rec.afterHash ?? null
      existing.source = rec.source
      existing.conflicted = conflicted
    }
  }
  return {
    at,
    sectionId: sections.size === 1 ? [...sections][0]! : null,
    paths: [...facts.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  }
}

export function undoSourceCounts(paths: readonly { source: ChangeSource }[]): Record<ChangeSource, number> {
  const counts = emptyUndoSourceCounts()
  for (const path of paths) counts[path.source] += 1
  return counts
}

export function undoActionOf(fact: Pick<SyncV2UndoCollapsedPath, 'source' | 'beforeHash' | 'afterHash'>): SyncV2UndoChangeAction {
  if (fact.afterHash === null) return 'delete'
  if (fact.source === 'merge') return 'merge'
  return fact.beforeHash === null ? 'create' : 'overwrite'
}

/* ------------------------------------------------ 账本与祖先缓存的有界保留（环境 › 空间） */

/**
 * 保留策略的展示值。`maxAgeMs === null` 表示未启用年龄上限（默认）。
 * 数值由宿主给出，界面不自己重算。
 */
export interface SyncV2LedgerRetentionLimits {
  maxTxCount: number
  maxBytes: number
  maxAgeMs: number | null
  minBlobAgeMs: number
}

/**
 * 一次手动清理的计划摘要（`GET/POST /sync/v2/ledger`）。
 * `blocked` 时零删除：`freedBytes` / 各动作计数均为 0，`blockedReasons` 给出原因。
 */
export interface SyncV2SpaceCleanupPreview {
  planId: string
  blocked: boolean
  blockedReasons: readonly string[]
  baseBlobBlocked: boolean
  evictTxCount: number
  removeEmptyTxCount: number
  removeUncommittedCount: number
  removeOrphanDoneCount: number
  removeBlobCount: number
  removeTmpCount: number
  removeBaseBlobCount: number
  freedBytes: number
  retainedBytes: number
  overBudget: boolean
}

/** `GET /sync/v2/ledger`：账本 + base-blobs 的当前占用与只读清理计划。 */
export interface SyncV2LedgerSpaceStats {
  limits: SyncV2LedgerRetentionLimits
  ledger: {
    committedTxCount: number
    uncommittedTxCount: number
    orphanDoneCount: number
    emptyCommittedTxCount: number
    blobCount: number
    recordBytes: number
    blobBytes: number
    tempBytes: number
    uncommittedBytes: number
    totalBytes: number
    liveBlobBytes: number
    oldestCommittedAtMs: number | null
    overLimit: boolean
    evictedAny: boolean
    evictedTxCount: number
    evictedBlobCount: number
    lastEvictedAt: string | null
  }
  baseBlobs: {
    count: number
    bytes: number
    sealedCount: number
    baselineOk: boolean
    unreadableGroups: readonly string[]
  }
  totalBytes: number
  cleanup: SyncV2SpaceCleanupPreview
}

/** `POST /sync/v2/ledger { action:'apply', planId }` 的成功回执。 */
export interface SyncV2SpaceCleanupApplyResult {
  planId: string
  evictedTxCount: number
  removeEmptyTxCount: number
  removeUncommittedCount: number
  removeOrphanDoneCount: number
  removeBlobCount: number
  removeTmpCount: number
  removeBaseBlobCount: number
  freedBytes: number
  retainedBytes: number
  retention: {
    evictedAny: boolean
    evictedTxCount: number
    evictedBlobCount: number
    lastEvictedAt: string | null
  }
}

/**
 * `POST /sync/v2/ledger { action:'wipe-preview' }` 的只读预览：
 * 整块待删 `<syncDir>/v2/ledger` 与 `<syncDir>/v2/base-blobs` 内容，
 * `planId` 绑定用途标签与当前待删清单（与保留策略 cleanup 的 planId 互不互认）。
 */
export interface SyncV2LedgerWipePreview {
  planId: string
  totalBytes: number
}

/** `POST /sync/v2/ledger { action:'wipe-apply', planId }` 的成功回执。 */
export interface SyncV2LedgerWipeApplyResult {
  freedBytes: number
}

/** cursor = `<doneMtimeMs>:<txId>`；只给账本列表分页用。 */
export function encodeUndoTxCursor(entry: { txId: string; doneMtimeMs: number }): string {
  return `${entry.doneMtimeMs}:${entry.txId}`
}

export function decodeUndoTxCursor(cursor: string): { txId: string; doneMtimeMs: number } | null {
  const match = /^(\d+(?:\.\d+)?):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/.exec(cursor)
  if (match === null) return null
  const doneMtimeMs = Number(match[1])
  if (!Number.isFinite(doneMtimeMs)) return null
  return { txId: match[2]!, doneMtimeMs }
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
