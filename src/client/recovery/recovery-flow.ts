/**
 * 事故处置的 5 步流程模型（纯函数，无 React）。
 *
 * 为什么单独成模块：`Stepper`（`common/ui.tsx`）是**只读指示器，不做任何状态推断**
 * （见该原语注释「state 由调用方的纯函数模型给出」）。所以「现在第几步」必须在纯函数里
 * 回答，才能被 node:test 直接钉住 —— 本仓库 React 侧没有组件测试框架。
 *
 * 步骤来自设计台 `env-incident-drawer.html` 的 ① 事故列表 ② 预览 ③ 确认 ④ 执行 ⑤ 校验；
 * 每一步对应的产品状态字段（`RecoveryPanel` 的 `PanelState` + 四个弹窗开关）：
 *
 *   list    → 未选事故（`state.selectedOperationId === null`）
 *   preview → 已选事故（选中即拉预览；预览本身没有「完成」信号，不单独设步）
 *   confirm → 二次确认弹窗打开（`confirmOpen`）
 *   execute → 正在执行（`state.running`）
 *   verify  → 有校验结果（`state.verifyResult !== null`）
 *
 * 判定口径：**后发生的信号优先**（verify > execute > confirm > preview > list）。
 * 这样「执行完、仍在 running」时显示第 4 步而不是退回第 3 步；「有校验结果」恒为终态。
 */
import type { StepperStep } from '../common/primitives/ui.tsx'

export type RecoveryFlowStepKey = 'list' | 'preview' | 'confirm' | 'execute' | 'verify'

/** 步骤顺序（渲染顺序与判定顺序同源，避免两处各自写一份）。 */
export const RECOVERY_FLOW_STEPS: readonly RecoveryFlowStepKey[] = ['list', 'preview', 'confirm', 'execute', 'verify']

export interface RecoveryFlowInput {
  /** 是否已选中一条事故 */
  selected: boolean
  /** 二次确认弹窗是否打开 */
  confirming: boolean
  /** 是否正在执行恢复 */
  running: boolean
  /** 是否已有校验结果 */
  verified: boolean
}

/** 当前处于哪一步。纯函数：同样的输入永远同样的输出，不做时间/随机推断。 */
export function recoveryFlowCurrent(input: RecoveryFlowInput): RecoveryFlowStepKey {
  if (input.verified) return 'verify'
  if (input.running) return 'execute'
  if (input.confirming) return 'confirm'
  if (input.selected) return 'preview'
  return 'list'
}

/** 当前步的下标（0 起）。用于 aria-label 里的「第 N 步」。 */
export function recoveryFlowIndex(input: RecoveryFlowInput): number {
  return RECOVERY_FLOW_STEPS.indexOf(recoveryFlowCurrent(input))
}

/**
 * 组装 `Stepper` 的 `steps`：当前步之前 = done，当前步 = current，之后 = todo。
 *
 * `labels` 由调用方注入（已本地化），本模块不碰 i18n —— 与 `common/ui.tsx` 的分工一致：
 * 原语只画，文案与状态都在调用方。
 */
export function recoveryFlowSteps(
  input: RecoveryFlowInput,
  labels: Record<RecoveryFlowStepKey, string>,
): StepperStep[] {
  const current = recoveryFlowCurrent(input)
  const currentIndex = RECOVERY_FLOW_STEPS.indexOf(current)
  return RECOVERY_FLOW_STEPS.map((key, index) => ({
    key,
    label: labels[key],
    state: index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo',
  }))
}
