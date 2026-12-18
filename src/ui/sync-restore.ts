/**
 * 「从某一版恢复对象」（对象级恢复）的**纯模型**：候选、选择、计划摘要、覆盖口径。
 *
 * D4-B 起执行改为单次批量请求 + 运行中心进度，客户端不再有逐项串行编排与结果状态。
 * 三条口径仍钉在纯函数里：默认不选；说清覆盖（objectsAreEverything）；字节合计不可读时只说下限。
 */
import type { SyncV2SnapshotObjects } from '../sync/v2/view-types.ts'

/** 一个可恢复对象（`size` 为 null = 快照没记字节数，**不拿 0 冒充空文件**）。 */
export interface RestoreCandidate {
  readonly path: string
  readonly hash: string
  readonly size: number | null
}

/** 快照对象清单 → 候选数组（按 path 升序，界面顺序稳定）。 */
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
