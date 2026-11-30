/**
 * 一键同步差异确认弹窗的步骤条纯渲染模型（2026-11-30，与导入向导对齐）：框架无关，node 可测。
 *
 * 把弹窗内部状态（用户停在 decide / consult / confirm 哪一屏 + 执行 phase）映射为用户视角的
 * 5 个阶段（逐项确认 → 迁移前检查 → 确认 → 执行 → 完成），供 `Stepper` 渲染「我在第几步 /
 * 还剩几步」。口径与 `import-stepper.ts` 一致：state 只依据当前索引 —— 之前恒 done、之后恒 todo，
 * 不做反向推断（退回上一屏时索引跟着退，步骤条因此也不会谎报「已看过检查」）。
 */

/** 用户可停留的屏（弹窗内前进方向：decide → consult → confirm）。 */
export type SyncConfirmStage = 'decide' | 'consult' | 'confirm'

/** 用户视角阶段 key（UI 用 `syncflow.stage.<key>` 渲染标签）。 */
export type SyncConfirmStepKey = SyncConfirmStage | 'execute' | 'result'

/** 阶段有序表（顺序即弹窗前进方向）。 */
export const SYNC_CONFIRM_STEPS: readonly SyncConfirmStepKey[] = [
  'decide', 'consult', 'confirm', 'execute', 'result',
] as const

/** 单个阶段渲染模型。 */
export interface SyncConfirmStepperStep {
  key: SyncConfirmStepKey
  /** UI 渲染 key（`syncflow.stage.<key>`）。 */
  labelKey: string
  state: 'done' | 'current' | 'todo'
}

export interface SyncConfirmStepperModel {
  /** 当前阶段索引（0-4）。 */
  index: number
  steps: SyncConfirmStepperStep[]
}

/** 执行阶段（与 SyncConfirmView 的 phase 同集合；`cancelling` = 取消请求在飞）。 */
export type SyncConfirmPhase = 'idle' | 'applying' | 'done' | 'failed' | 'cancelling'

/**
 * 当前阶段索引。
 *
 * 执行态与终态由 phase 接管 —— 与 `importStepperSource` 同一条理由：用户点下「确认导入」之后，
 * 他停在确认屏这件事已不是当前阶段的真相（真机 bug：执行中与完成后步骤条仍卡在「确认」）。
 *
 * - `applying` → 执行步；`done` / `failed` → 完成步；
 * - `idle` / `cancelling` → 用户所在的屏（取消是对话框级动作，不推进步骤条）。
 */
export function syncConfirmStepIndex(stage: SyncConfirmStage, phase: SyncConfirmPhase): number {
  switch (phase) {
    case 'applying':
      return 3
    case 'done':
    case 'failed':
      return 4
    default:
      return SYNC_CONFIRM_STEPS.indexOf(stage)
  }
}

/** 构建步骤条模型（线性前进：index 之前 done，当前 current，之后 todo）。 */
export function syncConfirmStepperModel(input: {
  stage: SyncConfirmStage
  phase: SyncConfirmPhase
}): SyncConfirmStepperModel {
  const index = syncConfirmStepIndex(input.stage, input.phase)
  return {
    index,
    steps: SYNC_CONFIRM_STEPS.map((key, i) => ({
      key,
      labelKey: `syncflow.stage.${key}`,
      state: i < index ? 'done' : i === index ? 'current' : 'todo',
    })),
  }
}
