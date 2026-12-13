/**
 * 「回到某一版」（对象级恢复）的**纯模型**：选对象、算覆盖、串行执行、逐项汇总。
 *
 * 这一屏是**不可逆操作**，所以本模块把三条口径钉在类型与函数里，而不是留给组件自觉：
 *
 * 1. **串行、逐项、失败继续**：`restore` 端口一次只吃一个 `(path, hash)`，没有批量端点。
 *    某一项失败**不影响**其余项，更**不会回滚已经成功的项** —— 每项都是独立的一次写，
 *    各自留了安全副本（`safetyCopy`）。
 * 2. **每一项都要有结果**：执行结束后 `items.length` 必须等于尝试过的路径数，一项都不许吞。
 *    界面上「已写入 / 已是最新 / 失败」三个数相加必须等于尝试数，否则用户没法判断还剩什么。
 * 3. **覆盖口径要说清**：`objects` 只含有对象形态、且可恢复的条目；`nonObjectSections`
 *    非空 = 「objects 就是全部内容」这句话**不成立**；`skipped` 是有对象形态却恢复不了的条数。
 *    三者都由数据面给，本模块只做判定，不猜。
 *
 * 纯函数（除了 `runRestoreSerially` 这个「调用方注入 IO」的编排器），node 可测。
 */
import type { SyncV2SnapshotObjects } from '../sync/v2/view-types.ts'

/* ------------------------------------------------------------ 候选与选择 */

/** 一个可恢复对象（`size` 为 null = 快照没记字节数，**不拿 0 冒充空文件**）。 */
export interface RestoreCandidate {
  readonly path: string
  readonly hash: string
  readonly size: number | null
}

/**
 * 快照对象清单 → 候选数组（按 path 升序，界面顺序稳定）。
 *
 * 排序不改变可恢复集合：`objects` 已经是「有对象形态且可恢复」的那一批（脱敏 / 排除 / 路径不安全
 * 的条目在数据面就被剔除了，计数进 `skipped`）。
 */
export function restoreCandidates(data: SyncV2SnapshotObjects): RestoreCandidate[] {
  return data.objects
    .map((object): RestoreCandidate => ({ path: object.path, hash: object.hash, size: object.size }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
}

/** 选中态：path → 是否勾选。缺键 = 未选中（默认不选，恢复是写操作）。 */
export type RestoreSelection = Readonly<Record<string, boolean>>

/** 空选择（默认全部不选：不可逆操作不做「默认全选」）。 */
export const EMPTY_RESTORE_SELECTION: RestoreSelection = {}

/** 勾/取消一个路径。 */
export function toggleRestorePath(selection: RestoreSelection, path: string, next: boolean): RestoreSelection {
  return { ...selection, [path]: next }
}

/** 全选 / 清空。 */
export function selectAllRestore(candidates: readonly RestoreCandidate[], next: boolean): RestoreSelection {
  const selection: Record<string, boolean> = {}
  if (next) for (const candidate of candidates) selection[candidate.path] = true
  return selection
}

/** 已选路径（按候选顺序，不按点击顺序 —— 执行顺序稳定，结果可复现）。 */
export function selectedRestorePaths(
  candidates: readonly RestoreCandidate[],
  selection: RestoreSelection,
): string[] {
  return candidates.filter((candidate) => selection[candidate.path] === true).map((candidate) => candidate.path)
}

/** 计划摘要（确认页要显示「恢复 N 个对象 · 约 X」）。 */
export interface RestorePlanSummary {
  readonly total: number
  readonly selected: number
  /** 已选对象的字节合计；有任一条 `size === null` 时这个数**只是下限**。 */
  readonly selectedBytes: number
  /** true = 有对象的字节数读不出，合计不能说成「约 X」 */
  readonly bytesIncomplete: boolean
}

/** 算计划摘要。`bytesIncomplete` 为真时界面必须说「至少 X」，不许说「共 X」。 */
export function restorePlanSummary(
  candidates: readonly RestoreCandidate[],
  selection: RestoreSelection,
): RestorePlanSummary {
  const picked = candidates.filter((candidate) => selection[candidate.path] === true)
  let bytes = 0
  let incomplete = false
  for (const candidate of picked) {
    if (candidate.size === null) incomplete = true
    else bytes += candidate.size
  }
  return { total: candidates.length, selected: picked.length, selectedBytes: bytes, bytesIncomplete: incomplete }
}

/* ------------------------------------------------------------ 覆盖口径 */

/** 这份清单「是不是全部内容」的三项事实（全部来自数据面）。 */
export interface RestoreCoverage {
  readonly objectCount: number
  /** 快照里有、但没有对象形态的分区（JSON 分区整份存，不能按对象恢复）。 */
  readonly nonObjectSections: number
  /** 有对象形态却恢复不了的条目数（脱敏 / 排除 / 基准未知 / 路径不安全）。 */
  readonly skippedTotal: number
  /** 只有三项都为 0 时才成立：「这份清单就是快照的全部内容」。 */
  readonly objectsAreEverything: boolean
}

/** 覆盖口径判定。 */
export function restoreCoverage(data: SyncV2SnapshotObjects): RestoreCoverage {
  const skippedTotal = data.skipped.redacted + data.skipped.excluded + data.skipped.other
  return {
    objectCount: data.objects.length,
    nonObjectSections: data.nonObjectSections.length,
    skippedTotal,
    objectsAreEverything: data.nonObjectSections.length === 0 && skippedTotal === 0,
  }
}

/* -------------------------------------------------------- 串行执行与汇总 */

/** 单个对象的执行结果（三态互斥）。 */
export type RestoreItemOutcome =
  | { readonly kind: 'restored'; readonly path: string; readonly safetyCopy: { readonly token: string; readonly createdAt: string } | null }
  | { readonly kind: 'noop'; readonly path: string }
  | { readonly kind: 'failed'; readonly path: string; readonly reason: string; readonly detail: string | null; readonly code?: string | null }

/** 一批执行的总账。三个数相加恒等于 `items.length`。 */
export interface RestoreRunResult {
  readonly items: readonly RestoreItemOutcome[]
  readonly restored: number
  readonly noop: number
  readonly failed: number
}

/** 汇总（纯函数：只数，不改条目）。 */
export function summarizeRestore(items: readonly RestoreItemOutcome[]): RestoreRunResult {
  let restored = 0
  let noop = 0
  let failed = 0
  for (const item of items) {
    if (item.kind === 'restored') restored += 1
    else if (item.kind === 'noop') noop += 1
    else failed += 1
  }
  return { items, restored, noop, failed }
}

/** 真正写了盘的项（有安全副本的只可能是它们）。 */
export function restoredItems(result: RestoreRunResult): Extract<RestoreItemOutcome, { kind: 'restored' }>[] {
  return result.items.filter((item): item is Extract<RestoreItemOutcome, { kind: 'restored' }> => item.kind === 'restored')
}

/** 失败项（确认页/结果页逐条列出，不做「N 项失败」一句话了事）。 */
export function failedItems(result: RestoreRunResult): Extract<RestoreItemOutcome, { kind: 'failed' }>[] {
  return result.items.filter((item): item is Extract<RestoreItemOutcome, { kind: 'failed' }> => item.kind === 'failed')
}

/**
 * **串行**执行一批恢复，逐项记结果。
 *
 * 三条硬语义：
 * 1. **顺序执行**：一次一个，绝不并发（同一个写门 + 同一批文件，并发会让失败原因互相污染）；
 * 2. **失败不中断**：某一项失败/抛错只记一条 `failed`，继续下一项 —— 用户点的是「恢复这 9 个」，
 *    不是「全有或全无」；
 * 3. **不回滚已成功的项**：每项独立写盘、各自有安全副本。所以结果页必须逐条说清
 *    「哪几个成功、哪几个失败、失败原因」，不能只给一句总结。
 *
 * `restore` 抛错（网络/超时）也算该项失败，原因记为 `request-failed` —— 它不能把整批带走。
 */
export async function runRestoreSerially(
  paths: readonly string[],
  restore: (path: string) => Promise<RestoreItemOutcome>,
  onItem?: (item: RestoreItemOutcome, done: number, total: number) => void,
): Promise<RestoreRunResult> {
  const items: RestoreItemOutcome[] = []
  for (const path of paths) {
    let item: RestoreItemOutcome
    try {
      item = await restore(path)
    } catch (error) {
      const rawCode = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
      const code = typeof rawCode === 'string' && rawCode !== '' ? rawCode : null
      item = {
        kind: 'failed',
        path,
        reason: 'request-failed',
        detail: error instanceof Error ? error.message : String(error),
        ...(code !== null ? { code } : {}),
      }
    }
    items.push(item)
    if (onItem !== undefined) onItem(item, items.length, paths.length)
  }
  return summarizeRestore(items)
}
