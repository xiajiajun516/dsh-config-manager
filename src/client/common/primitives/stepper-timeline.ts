/**
 * 步骤时间线（Stepper）的纯动效与导航推导（零 DOM 依赖，node --test 直测）。
 *
 * 职责：
 *  1. 由步骤状态数组推导当前激活索引与连续连线的 `scaleX` 比例（0..1）；
 *  2. 步骤推进/回退时计算连线时长（350ms + 每多跨一步 250ms）与沿途每个节点的
 *     依次点亮/反向熄灭延迟（按连线到达该节点的时刻对齐）；
 *  3. 可选交互模式下的键盘方向键目标索引计算。
 */

export type StepperNodeState = 'done' | 'current' | 'todo'

export interface StepperTransitionPlan {
  /** 连线 scaleX 过渡时长（ms）；未切换时为 0。 */
  readonly durationMs: number
  /** 前进 / 回退 / 无变化 */
  readonly direction: 'forward' | 'backward' | 'none'
  /** 沿途节点索引 → 延迟触发时间（ms），与连线到达该节点的时刻对齐。 */
  readonly nodeDelaysMs: ReadonlyMap<number, number>
}

/** 基准步进时长（ms）：单步切换 0.35s。 */
export const STEPPER_BASE_DURATION_MS = 350
/** 每额外跨越一步增加的时长（ms）：0.25s。 */
export const STEPPER_PER_STEP_DURATION_MS = 250

/**
 * 推导当前激活步骤索引：
 * - 优先取首个 `current`；
 * - 若无 `current` 且存在 `done`，取最后一个 `done`；
 * - 否则返回 0（空数组返回 -1）。
 */
export function stepperActiveIndex(steps: readonly { state: StepperNodeState }[]): number {
  if (steps.length === 0) return -1
  const current = steps.findIndex((s) => s.state === 'current')
  if (current !== -1) return current
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i]?.state === 'done') return i
  }
  return 0
}

/** 连续进度连线的 `scaleX` 比例（0..1）。 */
export function stepperProgressRatio(activeIndex: number, count: number): number {
  if (count <= 1 || activeIndex <= 0) return 0
  return Math.min(1, activeIndex / (count - 1))
}

/**
 * 计算从 `fromIndex` 到 `toIndex` 的时间线推进计划：
 * - 前进（`toIndex > fromIndex`）：沿途节点按连线到达顺序依次点亮；
 * - 回退（`toIndex < fromIndex`）：沿途节点按连线回缩顺序反向熄灭；
 * - 时长：`350 + (delta - 1) * 250` ms（单步 350ms，每多跨一步 +250ms）。
 */
export function stepperTransitionPlan(fromIndex: number, toIndex: number): StepperTransitionPlan {
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return { durationMs: 0, direction: 'none', nodeDelaysMs: new Map() }
  }
  const delta = Math.abs(toIndex - fromIndex)
  const durationMs = STEPPER_BASE_DURATION_MS + (delta - 1) * STEPPER_PER_STEP_DURATION_MS
  const delays = new Map<number, number>()
  if (toIndex > fromIndex) {
    for (let i = fromIndex + 1; i <= toIndex; i++) {
      delays.set(i, Math.round(((i - fromIndex) / delta) * durationMs))
    }
    return { durationMs, direction: 'forward', nodeDelaysMs: delays }
  }
  for (let i = fromIndex - 1; i >= toIndex; i--) {
    delays.set(i, Math.round(((fromIndex - i) / delta) * durationMs))
  }
  return { durationMs, direction: 'backward', nodeDelaysMs: delays }
}

/** 方向键切换目标索引（边界夹紧；不识别的按键返回 null）。 */
export function stepperKeyTarget(key: string, currentIndex: number, count: number): number | null {
  if (count <= 0) return null
  if (key === 'ArrowRight' || key === 'ArrowDown') return Math.min(count - 1, currentIndex + 1)
  if (key === 'ArrowLeft' || key === 'ArrowUp') return Math.max(0, currentIndex - 1)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}
