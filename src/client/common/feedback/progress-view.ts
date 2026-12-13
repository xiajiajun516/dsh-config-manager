/**
 * m3: 进度展示的纯逻辑层（框架无关，node 可测）。
 *
 * 背景：m1 的 RunState 携带真实进度（section/sectionTotal = 当前分区 3/12、
 * item/itemTotal = 内部计数如插件 6/18、detail = 当前项名）；m2 的 store 把
 * RunState 映射为 ProgressEvent 并存入 progress 字段。本模块定义客户端的
 * RunProgress（ProgressEvent 超集，额外携带分区/内部计数，JSON 可序列化），
 * 并提供 computeProgressView() 把进度事件转成渲染模型 —— ProgressBar 只做
 * 纯渲染，所有判定逻辑集中在此、可单测。
 *
 * 兼容路径：无 section/item 的普通 ProgressEvent（控制器 onProgress 发出）
 * 走原逻辑 —— 阶段文案 + step/total 百分比，无徽章。
 */
import { stageText } from '../../../ui/progress.ts'
import type { UiT } from '../../../ui/i18n.ts'
import type { ProgressEvent } from '../../../ui/types.ts'

/** m3: 客户端进度事件 = ProgressEvent 超集（RunState 轮询映射产物；可 JSON 序列化）。 */
export interface RunProgress extends ProgressEvent {
  /** 当前分区（adapter id / 阶段名）与分区总数（如 settings · 3/12）；导入无此语义为 null */
  section?: string | null
  sectionTotal?: number | null
  /** 内部计数（如插件 6/18；导出 = 分区序号，导入 = 已处理计划项数） */
  item?: number | null
  itemTotal?: number | null
  /** 执行日志行（RunState.log 轮询映射；仅非敏感命令/操作文本；无日志通道时为 undefined） */
  log?: string[]
}

/** 徽章渲染数据（label · current/total）。 */
export interface ProgressBadge {
  label: string
  current: number
  total: number
}

/** ProgressBar 的渲染模型（纯数据，测试断言用）。 */
export interface ProgressView {
  /** 阶段文案（stageText） */
  label: string
  /** 百分比（step/total；无则 null = 不定态动画） */
  percent: number | null
  /** 当前分区徽章（settings · 3/12） */
  sectionBadge: ProgressBadge | null
  /** 内部计数徽章（plugins · 6/18；导出时与分区计数同源则去冗余） */
  countBadge: ProgressBadge | null
  /** 当前项名（detail；与分区名相同时去冗余） */
  detail: string | null
}

/**
 * 进度条的三种渲染模式。
 *
 * **为什么必须由 active 决定、而不是「有没有百分比」决定**（真机 bug）：
 * 定时备份 / 自动同步 / 快照恢复这类 run 从不上报中间计数（宿主一次 update 都不写），
 * 于是 percent 恒为 null。旧实现只要 percent 为 null 就渲染 `progressIndeterminate` ——
 * 那是**无限循环动画**，于是**已经「已完成」的任务仍然在无限滚动**，用户读到的结论就是
 * 「一直在加载」。判定收进本函数（纯函数、可单测），组件只按结果渲染。
 */
export type ProgressBarMode = 'determinate' | 'indeterminate' | 'settled'

/** 有百分比 → determinate；无百分比且仍在跑 → 不定态动画；无百分比且已结束 → 静止条（绝不动画）。 */
export function progressBarMode(view: ProgressView, active: boolean): ProgressBarMode {
  if (view.percent !== null) return 'determinate'
  return active ? 'indeterminate' : 'settled'
}

/** 把任意数值收敛为合法百分比整数（0–100）；非有限数回落 0。保证可见百分比与 aria-valuenow / <progress value> 同值。 */
export function clampProgressPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

/** 按 done / total 换算百分比（0–100）；分母 <= 0 或非有限数返回 null（未知进度，绝不编造 0%）。 */
export function progressPercentFromRatio(done: number, total: number): number | null {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return null
  return clampProgressPercent((done / total) * 100)
}

/**
 * 把进度事件换算成渲染模型。
 * - percent：优先 ProgressEvent.step/total（控制器阶段进度 / 轮询的内部计数）；
 * - sectionBadge（当前分区，如 settings · 3/12）：label=分区 id、current=item
 *   （1-based 分区序号，见 core exporter onSection）、total=sectionTotal；
 * - countBadge（内部计数，如 plugins · 6/18）：label=分区 id、current=item、
 *   total=itemTotal；导出时 itemTotal 与 sectionTotal 同值（分区序号即内部计数）
 *   → 置 null，避免「3/12 3/12」重复；
 * - detail（当前项名）：非空且不等于分区 id（导出时 detail 恒为分区 id，去冗余）。
 */
export function computeProgressView(event: RunProgress | null, t: UiT): ProgressView {
  if (event === null) {
    return { label: '', percent: null, sectionBadge: null, countBadge: null, detail: null }
  }
  const section = event.section ?? null
  const sectionTotal = event.sectionTotal ?? null
  const item = event.item ?? null
  const itemTotal = event.itemTotal ?? null

  const percent =
    event.step !== undefined && event.total !== undefined && event.total > 0
      ? progressPercentFromRatio(event.step, event.total)
      : item !== null && itemTotal !== null && itemTotal > 0
        ? progressPercentFromRatio(item, itemTotal)
        : null

  const sectionBadge: ProgressBadge | null =
    section !== null && item !== null && sectionTotal !== null && sectionTotal > 0
      ? { label: section, current: item, total: sectionTotal }
      : null

  let countBadge: ProgressBadge | null =
    section !== null && item !== null && itemTotal !== null && itemTotal > 0
      ? { label: section, current: item, total: itemTotal }
      : null
  if (countBadge !== null && sectionBadge !== null && itemTotal === sectionTotal) {
    // 导出：item/itemTotal 与 section/sectionTotal 同源（当前分区序号），去冗余
    countBadge = null
  }

  const detail =
    typeof event.detail === 'string' && event.detail !== '' && event.detail !== section
      ? event.detail
      : null

  return { label: stageText(event.stage, t), percent, sectionBadge, countBadge, detail }
}
