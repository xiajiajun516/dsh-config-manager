/**
 * RunState → RunProgress 的唯一映射（m3 轮询进度回填）。
 *
 * **为什么单独成模块**：这份映射有两个消费者 —— 导入向导/导出页的进度条，
 * 以及运行中心（`common/RunsCenter.tsx`）。两处各自手写一份，迟早出现
 * 「同一个 run 在两个页面显示不同百分比」；而它又只是**类型到类型的纯映射**，
 * 不碰 store 状态，留在 `run-store.ts` 里只是让那个文件继续长（它有自己的体量棘轮）。
 * 2026-12-08 按「超了下沉」从 `run-store.ts` 整块搬出，行为逐字不变。
 */
import type { RunKind, RunState } from '../../../core/run-registry.ts'
import type { RunProgress } from './progress-view.ts'

/**
 * RunState → RunProgress。
 * - step/total = 内部计数（百分比条按 item/itemTotal 推进）；
 * - section/sectionTotal 与 item/itemTotal 单独保留给分区徽章/内部计数徽章；
 * - detail = 当前项名（导出时恒为分区名，ProgressBar 侧会去冗余）。
 *
 * 运行中心也用它：进度条/分区徽章/内部计数徽章的口径与导入向导页必须**完全一致**。
 */
export function runStateProgress(state: RunState): RunProgress {
  return mapRunProgress(state.kind, state)
}

/**
 * run 类型 → 运行中的阶段文案 id（阶段表见 `src/ui/progress.ts` 的 STAGE_KEYS）。
 *
 * 为什么必须按类型分开：原先「非导出」一律映射成 `executing`，于是**定时备份 / 自动同步 /
 * 快照恢复**在运行中心里全都显示「正在应用配置（插件安装可能需要较长时间）…」—— 那是导入的文案，
 * 与用户正在做的事无关，观感上就是「一直卡在同一句话」（用户报告）。
 */
const RUN_STAGE: Record<RunKind, string> = {
  export: 'exporting',
  import: 'executing',
  autosync: 'syncing',
  'sync-apply': 'syncing',
  'backup-schedule': 'backing-up',
  restore: 'restoring',
  'profile-switch': 'switching-profile',
  recovery: 'recovering',
  operation: 'executing',
}

export function mapRunProgress(kind: RunKind, state: RunState): RunProgress {
  return {
    // 已结束的 run 不再显示「正在进行」的文案：结论由状态徽章承担，进度行只描述结果
    stage: state.status === 'running'
      ? (RUN_STAGE[kind] ?? 'executing')
      : state.status === 'done' ? 'done' : 'failed',
    detail: state.detail ?? undefined,
    step: state.item ?? undefined,
    total: state.itemTotal ?? undefined,
    section: state.section,
    sectionTotal: state.sectionTotal,
    item: state.item,
    itemTotal: state.itemTotal,
    log: state.log ?? [],
  }
}
