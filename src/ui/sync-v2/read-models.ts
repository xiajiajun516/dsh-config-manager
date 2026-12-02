/**
 * Sync 2.0 数据面：只读投影（WS-G）。
 *
 * 一层薄投影：**输入**是引擎/契约类型（`src/sync/v2/contracts.ts` 的冻结形状），
 * **输出**是路由直接 JSON.stringify 的行/视图。三件必须在这里做完的事：
 *
 * 1. **白名单重建**：`SyncTask.payload` 与 `UndoPlan.restores[].bytes` 绝不出口 ——
 *    前者是 `unknown`（可能含大对象甚至二进制），后者是 `Uint8Array`
 *    （`JSON.stringify` 会把它变成 `{"0":…}` 的对象，既泄内容又胀响应）。
 * 2. **不许编数**：`total <= 0` 时没有百分比（分母为零的 percent 是编的）；
 *    `lastSeenAt` 读不到就是 null，不拿 epoch/空串冒充「刚见过」。
 * 3. **一等终态**：`partially_completed`（R-08）单独成字段，任何「完成 / 未完成」的判定都不得吞掉它。
 *
 * 本模块是纯函数（无 IO、无 env、无 i18n）：错误一律抛，由路由层决定状态码与原因码。
 */

import type {
  ContentHash,
  DeviceId,
  MergeConflictReason,
  ObjectPath,
  SyncPhase,
  SyncTask,
  UndoPlan,
} from '../../sync/v2/contracts.ts'

/* ------------------------------------------------------------------ 工具 */

/**
 * 计数字段校验：引擎回传必须是**非负整数**。
 *
 * 为什么抛而不是 `Math.max(0, …)`：把 -1 夹成 0 等于替引擎撒谎，界面会显示「没有待处理」
 * 而实际是引擎算错。抛出去 → 路由回 `state-unreadable` + detail，问题当场可见。
 */
function assertCount(field: string, value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`sync-v2-invalid-count: ${field}=${String(value)}`)
  }
  return value
}

/** 字符串稳定比较（与 locale 无关，同一份输入永远同一份顺序 —— 测试才可钉）。 */
function compareText(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/* ------------------------------------------------------------------ 任务 */

/** 任务 row：`SyncTask` 的白名单投影（去掉 `payload` / `idempotencyKey` 与内部字段）。 */
export interface SyncV2TaskRow {
  id: string
  kind: SyncTask['kind']
  groupId: string
  providerId: string | null
  priority: SyncTask['priority']
  /** 队列状态（引擎原值，不做「成功 / 失败」的二次解释）。 */
  state: SyncTask['state']
  /** FSM 阶段；任务尚未进入 FSM 时为 null —— 不补一个假的 'idle'。 */
  phase: SyncPhase | null
  /**
   * R-08：`partially_completed` 是**一等终态**。
   *
   * 单独成字段而不是并进 `state`：队列状态（queued/running/succeeded…）与 FSM 阶段
   * （completed/partially_completed/conflict…）是两个正交维度，任何「phase==='completed'
   * 就算完事」的简写都会把部分成功读成全部成功。
   */
  partial: boolean
  /** 终态判定：队列终态（succeeded/failed/cancelled/dead）或 FSM 四个终态（见 contracts）。 */
  terminal: boolean
  /** 进度；`ratio` 为 null 表示分母为零（分母为零时给百分比就是编数），`done/total` 原值照给。 */
  progress: { done: number; total: number; ratio: number | null } | null
  attempts: number
  /** R-10：退避计划必须可见（下次重试时刻），没有就是 null。 */
  nextAttemptAt: string | null
  createdAt: string
  updatedAt: string
  error: { kind: string; message: string; retryable: boolean } | null
  /** 可取消：只在排队/运行中成立（已终态请走新任务而非取消）。 */
  canCancel: boolean
  /** 可暂停：排队或运行中。 */
  canPause: boolean
  /** 可恢复：当前处于 paused 阶段且仍在队列里。 */
  canResume: boolean
}

/** contracts §6.3 的四个 FSM 终态。 */
const TERMINAL_PHASES: readonly SyncPhase[] = ['completed', 'partially_completed', 'conflict', 'cancelled']

/** 契约声明的任务状态全集（用于 query 参数与端口回传的运行时校验）。 */
export const SYNC_V2_TASK_STATES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'dead'] as const

/** 是否是契约里的任务状态（`?state=` 与端口回传都过这一道）。 */
export function isSyncTaskState(value: unknown): value is SyncTask['state'] {
  return typeof value === 'string' && (SYNC_V2_TASK_STATES as readonly string[]).includes(value)
}

/** 单条任务 → row。 */
export function projectTaskRow(task: SyncTask): SyncV2TaskRow {
  const phase: SyncPhase | null = task.phase ?? null
  const progress = task.progress === undefined
    ? null
    : {
        done: assertCount('progress.done', task.progress.done),
        total: assertCount('progress.total', task.progress.total),
        ratio: task.progress.total > 0 ? task.progress.done / task.progress.total : null,
      }
  return {
    id: task.id,
    kind: task.kind,
    groupId: task.groupId,
    providerId: task.providerId ?? null,
    priority: task.priority,
    state: task.state,
    phase,
    partial: phase === 'partially_completed',
    terminal:
      task.state === 'succeeded' || task.state === 'failed' || task.state === 'cancelled' || task.state === 'dead'
      || (phase !== null && TERMINAL_PHASES.includes(phase)),
    progress,
    attempts: assertCount('attempts', task.attempts),
    nextAttemptAt: task.nextAttemptAt ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    error: task.error === undefined ? null : { kind: task.error.kind, message: task.error.message, retryable: task.error.retryable },
    canCancel: task.state === 'queued' || task.state === 'running',
    canPause: task.state === 'queued' || task.state === 'running',
    canResume: task.state === 'queued' && phase === 'paused',
  }
}

/** 多任务 → rows（顺序：`createdAt` 倒序，同刻按 `id` 升序；确定性，与引擎给出的顺序无关）。 */
export function projectTaskRows(tasks: readonly SyncTask[]): SyncV2TaskRow[] {
  return tasks
    .map(projectTaskRow)
    .sort((left, right) => {
      if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? 1 : -1
      return compareText(left.id, right.id)
    })
}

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

/** 仪表盘视图：五项原值 + 两个**只做加法**的派生量（不含任何估算）。 */
export interface SyncV2DashboardView extends SyncV2DashboardCounts {
  /** 需要人来处理的多寡（冲突 + 失败）。 */
  attention: number
  /** 有没有待处理工作量（五项任一非零）。 */
  busy: boolean
}

/** 五计数 → 视图（逐项校验，非法即抛，绝不夹取）。 */
export function projectDashboard(counts: SyncV2DashboardCounts): SyncV2DashboardView {
  const localOnly = assertCount('localOnly', counts.localOnly)
  const remoteOnly = assertCount('remoteOnly', counts.remoteOnly)
  const conflicts = assertCount('conflicts', counts.conflicts)
  const failedTasks = assertCount('failedTasks', counts.failedTasks)
  const activeDevices = assertCount('activeDevices', counts.activeDevices)
  return {
    localOnly,
    remoteOnly,
    conflicts,
    failedTasks,
    activeDevices,
    attention: conflicts + failedTasks,
    busy: localOnly + remoteOnly + conflicts + failedTasks + activeDevices > 0,
  }
}

/* ------------------------------------------------------------------ 差异 */

/** 计划 §10 A7 的五类差异（分类由引擎做，路由只负责结构与计数）。 */
export const SYNC_V2_DIFF_CLASSES = ['local-only', 'remote-only', 'both', 'new', 'conflict'] as const

/** 差异类别。 */
export type SyncV2DiffClass = (typeof SYNC_V2_DIFF_CLASSES)[number]

/** 一条差异。 */
export interface SyncV2DiffEntry {
  path: ObjectPath
  class: SyncV2DiffClass
}

/** 差异视图：`byClass` **恒含五个键**（确实是 0 就写 0 —— 这是枚举过后的真实计数）。 */
export interface SyncV2DiffView {
  total: number
  byClass: Record<SyncV2DiffClass, number>
  entries: SyncV2DiffEntry[]
}

/** 是否是五类之一（端口回传的运行时校验：未知类别不得静默计 0）。 */
export function isSyncV2DiffClass(value: unknown): value is SyncV2DiffClass {
  return typeof value === 'string' && (SYNC_V2_DIFF_CLASSES as readonly string[]).includes(value)
}

/** 差异条目 → 视图（按 path 升序，同一 path 重复出现即抛：去重是引擎的责任）。 */
export function projectDiff(entries: readonly SyncV2DiffEntry[]): SyncV2DiffView {
  const byClass: Record<SyncV2DiffClass, number> = { 'local-only': 0, 'remote-only': 0, both: 0, new: 0, conflict: 0 }
  const seen = new Set<string>()
  const rows: SyncV2DiffEntry[] = []
  for (const entry of entries) {
    if (!isSyncV2DiffClass(entry.class)) throw new Error(`sync-v2-invalid-diff-class: ${String(entry.class)}`)
    if (seen.has(entry.path)) throw new Error(`sync-v2-duplicate-diff-path: ${entry.path}`)
    seen.add(entry.path)
    byClass[entry.class] = (byClass[entry.class] ?? 0) + 1
    rows.push({ path: entry.path, class: entry.class })
  }
  rows.sort((left, right) => compareText(left.path, right.path))
  return { total: rows.length, byClass, entries: rows }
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

/** 设备视图：排序后的列表 + 总数 + 当前设备 id（引擎没标就是 null）。 */
export interface SyncV2DevicesView {
  devices: SyncV2Device[]
  total: number
  current: DeviceId | null
}

/** 设备列表 → 视图（顺序：当前设备优先，其次 `lastSeenAt` 倒序且 null 垫底，再按 id 升序）。 */
export function projectDevices(devices: readonly SyncV2Device[]): SyncV2DevicesView {
  const rows = devices
    .map((device): SyncV2Device => ({
      deviceId: device.deviceId,
      deviceName: device.deviceName,
      lastSeenAt: device.lastSeenAt,
      isCurrent: device.isCurrent,
    }))
    .sort((left, right) => {
      if (left.isCurrent !== right.isCurrent) return left.isCurrent ? -1 : 1
      if (left.lastSeenAt !== right.lastSeenAt) {
        if (left.lastSeenAt === null) return 1
        if (right.lastSeenAt === null) return -1
        return left.lastSeenAt < right.lastSeenAt ? 1 : -1
      }
      return compareText(left.deviceId, right.deviceId)
    })
  const current = rows.find((device) => device.isCurrent)
  return { devices: rows, total: rows.length, current: current === undefined ? null : current.deviceId }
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

/** 三方冲突视图：三值 + 哪几侧有原文 + 能否渲染行级视图。 */
export interface SyncV2ConflictView extends SyncV2ConflictTriple {
  /** 有原文的侧（顺序固定 ancestor → local → remote）。 */
  sidesWithText: Array<'ancestor' | 'local' | 'remote'>
  /** `local` 与 `remote` 都有原文才算「可以渲染行级冲突」；缺一侧就是 false，绝不假装一致。 */
  lineDiffReady: boolean
}

/** 三方冲突 → 视图。 */
export function projectConflictTriple(triple: SyncV2ConflictTriple): SyncV2ConflictView {
  const side = (value: SyncV2ConflictSide): SyncV2ConflictSide => ({ hash: value.hash, text: value.text })
  const ancestor = side(triple.ancestor)
  const local = side(triple.local)
  const remote = side(triple.remote)
  const sidesWithText: Array<'ancestor' | 'local' | 'remote'> = []
  if (ancestor.text !== null) sidesWithText.push('ancestor')
  if (local.text !== null) sidesWithText.push('local')
  if (remote.text !== null) sidesWithText.push('remote')
  return {
    path: triple.path,
    reason: triple.reason,
    ancestor,
    local,
    remote,
    sidesWithText,
    lineDiffReady: local.text !== null && remote.text !== null,
  }
}

/* ------------------------------------------------------------------ 撤销 */

/** 一条恢复项：原文只以**字节数**出口（`Uint8Array` 进 JSON 会变成 `{"0":…}` 的假对象）。 */
export interface SyncV2UndoRestore {
  path: ObjectPath
  expectedCurrentHash: ContentHash
  bytes: number | null
}

/** 审计 §3.3 第 7 项：`planUndo(txId)` 的只读视图（`UndoPlan` 的 `bytes` 换成长度）。 */
export interface SyncV2UndoView {
  txId: string
  restores: SyncV2UndoRestore[]
  deletions: Array<{ path: ObjectPath; expectedCurrentHash: ContentHash }>
  skipped: Array<{ path: ObjectPath; reason: 'moved-on' | 'missing' | 'conflict' }>
  counts: { restore: number; delete: number; skipped: number }
}

/** 撤销计划 → 视图。 */
export function projectUndoPlan(plan: UndoPlan): SyncV2UndoView {
  const restores = plan.restores.map((entry): SyncV2UndoRestore => ({
    path: entry.path,
    expectedCurrentHash: entry.expectedCurrentHash,
    bytes: entry.bytes === undefined ? null : entry.bytes.byteLength,
  }))
  const deletions = plan.deletions.map((entry) => ({ path: entry.path, expectedCurrentHash: entry.expectedCurrentHash }))
  const skipped = plan.skipped.map((entry) => ({ path: entry.path, reason: entry.reason }))
  return {
    txId: plan.txId,
    restores,
    deletions,
    skipped,
    counts: { restore: restores.length, delete: deletions.length, skipped: skipped.length },
  }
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

/** 恢复结果 → 视图（白名单重建，端口多给的字段一律不出口）。 */
export function projectRestoreResult(result: SyncV2RestoreResult): SyncV2RestoreResult {
  const copy = result.safetyCopy
  return {
    path: result.path,
    hash: result.hash,
    action: result.action,
    safetyCopy: copy === null ? null : { token: copy.token, createdAt: copy.createdAt },
  }
}
