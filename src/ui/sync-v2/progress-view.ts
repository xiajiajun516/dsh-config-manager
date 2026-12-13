/**
 * 同步进度投影（WS-F 项 3「真实进度」）—— 纯函数：无 IO、无 i18n、无 React。
 *
 * 计划 §11 R2 是硬约束：**界面不得自算百分比**。本模块只做三件事，每一件都不允许界面替引擎做算术：
 *
 * 1. 把引擎给的 `progress` 折成可渲染的**条形状态**（determinate / indeterminate / settled）——
 *    「已终态但引擎没给比例」与「进行中但比例未知」在界面上必须说两句不同的话，不能都画成 0%。
 * 2. `percent` **只由 `ratio` 折出**（`Math.round(ratio * 100)`）。`ratio === null` 时恒为 null，
 *    哪怕 `done=3 / total=10` 就在手边也**不除**：`read-models.ts` 已经把 `ratio` 算好出口，
 *    这里再除一次等于给界面开第二条算路口子，第三次就会有人按「已完成任务数」加权自算总进度。
 * 3. 越界（`ratio < 0` 或 `ratio > 1`）**不悄悄夹好**：`percent` 按边界显示，但 `outOfRange`
 *    置真，界面必须把「引擎给了非法比例」这句说出来。夹起来修好 = 把引擎的 bug 藏进视觉。
 *
 * 这一层给出的是**已经定稿的数字**，组件那边只剩「宽度 = percent%」可做（结构性测试钉死）。
 */

import type { SyncPhase } from '../../sync/v2/contracts.ts'
import type { SyncV2TaskRow } from './read-models.ts'

/* -------------------------------------------------------------- 百分比 */

/** 比例 → 百分比的结果。 */
export interface SyncV2Percent {
  /** 0..100 整数；null = 没有百分比（绝不拿 0 冒充「没有进度」）。 */
  percent: number | null
  /** 引擎给的 ratio 越界（<0 / >1 / 非有限数）。percent 已按边界显示，但事实必须被说出来。 */
  outOfRange: boolean
}

/**
 * 比例 → 百分比。**入参只有 ratio**：
 * 这个签名本身就是约束 —— 想自算就得先改签名，改签名会撞上 `progress-view.test.ts` 的钉子。
 */
export function ratioToPercent(ratio: number | null): SyncV2Percent {
  if (ratio === null) return { percent: null, outOfRange: false }
  if (!Number.isFinite(ratio)) return { percent: null, outOfRange: true }
  const clamped = Math.min(1, Math.max(0, ratio))
  return { percent: Math.round(clamped * 100), outOfRange: ratio < 0 || ratio > 1 }
}

/* -------------------------------------------------------------- 条形状态 */

/** 进度条的三种状态（渲染层只认这三种，不再自己判）。 */
export interface SyncV2BarState {
  /**
   * determinate = 引擎给了比例；
   * indeterminate = 未终态且比例未知（只能表达「在动」）；
   * settled = 已终态且比例未知（不能再画成「在动」）。
   */
  state: 'determinate' | 'indeterminate' | 'settled'
  percent: number | null
  outOfRange: boolean
}

/** 任务进度 + 终态标记 → 条形状态。 */
export function projectBarState(
  progress: SyncV2TaskRow['progress'],
  terminal: boolean,
): SyncV2BarState {
  const fallback = terminal ? 'settled' : 'indeterminate'
  if (progress === null) return { state: fallback, percent: null, outOfRange: false }
  const { percent, outOfRange } = ratioToPercent(progress.ratio)
  if (percent === null) return { state: fallback, percent: null, outOfRange }
  return { state: 'determinate', percent, outOfRange }
}

/* -------------------------------------------------------------- 重试倒计时 */

/**
 * `nextAttemptAt` 的倒计时（R-10：退避计划必须可见）。
 *
 * 为什么返回结构而不是字符串：文案在字典里（zh/en 两本），本模块只回答「差多久」这个事实。
 * `due` 与 `invalid` 必须与「没有计划」区分开 —— 三者混成一句「稍后重试」就是骗人。
 */
export type SyncV2Countdown =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'due' }
  | { kind: 'seconds' }
  | { kind: 'minutes'; value: number }

/** 计划时刻 + 现在 → 倒计时。 */
export function describeCountdown(iso: string | null, nowIso: string): SyncV2Countdown {
  if (iso === null) return { kind: 'none' }
  const target = Date.parse(iso)
  const now = Date.parse(nowIso)
  if (!Number.isFinite(target) || !Number.isFinite(now)) return { kind: 'invalid' }
  const delta = target - now
  if (delta <= 0) return { kind: 'due' }
  if (delta < 60_000) return { kind: 'seconds' }
  return { kind: 'minutes', value: Math.ceil(delta / 60_000) }
}

/* -------------------------------------------------------------- 单条任务 */

/**
 * 一条任务的**渲染视图**：把数据面 row 拆成「可读字段 + 已定稿的条形状态」。
 *
 * `hasProgress` 单独成字段：`progress` 为 null 时不渲染 `0 / 0` 这类文本 ——
 * 「引擎没报进度」与「进度是零」在界面上是两件事。
 */
export interface SyncV2TaskProgressRow {
  taskId: string
  /** FSM 阶段；null = 任务还没进状态机（界面退回队列状态文案）。 */
  phase: SyncPhase | null
  state: SyncV2TaskRow['state']
  /** R-08：部分完成是一等终态，任何「完成 / 未完成」的二分都不得吞掉它。 */
  partial: boolean
  terminal: boolean
  attempts: number
  bar: SyncV2BarState
  done: number
  total: number
  hasProgress: boolean
  retry: SyncV2Countdown
  error: SyncV2TaskRow['error']
  /** 队列 `pausedAt` 锚点（`state` 仍是 queued）—— 动作矩阵靠它区分「暂停」与「继续」。 */
  paused: boolean
  canCancel: boolean
  canPause: boolean
  canResume: boolean
  /**
   * 执行日志（原样行，未脱敏）。SY-13 的 `log` 态靠它；
   * 空数组 = 这轮没写日志，界面因此**不渲染折叠头**（不是「0 行」）。
   */
  log: readonly string[]
}

/** row → 渲染视图。`nowIso` 由装配层给（测试可钉死）。 */
export function projectTaskProgress(row: SyncV2TaskRow, nowIso: string): SyncV2TaskProgressRow {
  return {
    taskId: row.id,
    phase: row.phase,
    state: row.state,
    partial: row.partial,
    terminal: row.terminal,
    attempts: row.attempts,
    bar: projectBarState(row.progress, row.terminal),
    done: row.progress === null ? 0 : row.progress.done,
    total: row.progress === null ? 0 : row.progress.total,
    hasProgress: row.progress !== null,
    retry: describeCountdown(row.nextAttemptAt, nowIso),
    error: row.error,
    paused: row.paused,
    canCancel: row.canCancel,
    canPause: row.canPause,
    canResume: row.canResume,
    log: row.log,
  }
}

/** 多行 → 渲染视图（顺序沿用数据面的确定性排序，不再重排）。 */
export function projectTaskProgressRows(
  rows: readonly SyncV2TaskRow[],
  nowIso: string,
): SyncV2TaskProgressRow[] {
  return rows.map((row) => projectTaskProgress(row, nowIso))
}

/* -------------------------------------------------------------- 汇总 */

/**
 * 顶部摘要：**只数条数**。
 *
 * 刻意没有 `percent` / `ratio` 字段：跨任务求平均进度是最常见的假进度来源
 * （三个任务各 50% 不等于整体 50%，权重只有引擎知道）。这里的每个数字都是一次
 * `filter().length`，界面可以直接渲染，也可以整块不渲染。
 */
export interface SyncV2ProgressSummary {
  total: number
  running: number
  partial: number
  failed: number
  settled: number
}

/** 行集 → 条数摘要。 */
export function summarizeProgress(rows: readonly SyncV2TaskProgressRow[]): SyncV2ProgressSummary {
  let running = 0
  let partial = 0
  let failed = 0
  let settled = 0
  for (const row of rows) {
    if (row.partial) partial += 1
    if (row.terminal) settled += 1
    else running += 1
    if (row.phase === 'failed' || row.state === 'failed' || row.state === 'dead') failed += 1
  }
  return { total: rows.length, running, partial, failed, settled }
}
