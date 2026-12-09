/**
 * 任务执行日志的**展示模型**（纯函数，node 可测）。
 *
 * 为什么不另写解析器：契约明写「格式与导入页逐字相同（`ui/import/import-log.ts` 直接吃，不需要第二套解析器）」
 * —— `▶/✓/⚠/✗/–/⏭` 六种行首与 `$ ` 命令行是同一份词汇。本文件只做**一次薄投影**：
 * 把「一批原始行」变成「计数 + 是否值得展开」，行文本原样交给渲染层。
 *
 * 两条口径：
 *  1. **没有日志 = 没有控件**（`null`）。空数组意味着引擎这轮没写执行日志，
 *     不是「读不出」，更不是「零失败」—— 所以不出折叠头，也不出「0 行」。
 *  2. **不截断、不脱敏**。截断由契约（≤100 行）保证；脱敏属渲染职责
 *     （日志里可能有内嵌凭据的命令行，渲染前过 `redact()`）。
 */
import { buildImportLogModel, importLogLevelIcon } from '../import/import-log.ts'
import type { SyncV2TaskRow } from './read-models.ts'

/** 三类需要人看的计数（`warn`/`running` 不单列：前者并入失败提示，后者由进度条表达）。 */
export interface SyncTaskLogCounts {
  readonly ok: number
  readonly fail: number
  readonly skip: number
}

/** 一个任务的日志视图：原始行 + 三类计数 + 三枚展示字形。 */
export interface SyncTaskLogView {
  readonly lines: readonly string[]
  readonly counts: SyncTaskLogCounts
  /** 行首字形（与导入页同一套，便于对照原始日志）：`✓ / ✗ / –`。 */
  readonly glyphs: { readonly ok: string; readonly fail: string; readonly skip: string }
}

/**
 * 任务行 → 日志视图；没有日志时 `null`（不渲染折叠头）。
 *
 * `warn`（⚠）**并入 `fail`** 的展示位置：两者都是「这一项有问题，去看」。
 * 分开列会让表头出现「⚠ 2 · ✗ 0」，而用户要判断的是「有没有要处理的」，不是分类学。
 */
export function taskLogView(row: Pick<SyncV2TaskRow, 'log'>): SyncTaskLogView | null {
  if (row.log.length === 0) return null
  const model = buildImportLogModel(row.log)
  return {
    lines: row.log,
    counts: {
      ok: model.counts.ok,
      fail: model.counts.fail + model.counts.warn,
      skip: model.counts.skip,
    },
    glyphs: {
      ok: importLogLevelIcon('ok'),
      fail: importLogLevelIcon('fail'),
      skip: importLogLevelIcon('skip'),
    },
  }
}
