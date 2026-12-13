/**
 * Sync 2.0 精确撤销（最近操作 → 预览 → 执行）纯逻辑层。
 *
 * 零 React / 零 Node 依赖，可被 node:test 直接覆盖。
 */
import type { SyncV2UndoView } from './read-models.ts'
import type { SyncV2Unavailable } from './availability.ts'

export type UndoSkipReason = SyncV2UndoView['skipped'][number]['reason']

/** 是否存在可执行的恢复或删除项：全 skipped 的计划不允许点「确认撤销」。 */
export function canApplyUndoPlan(plan: SyncV2UndoView | null): boolean {
  if (plan === null) return false
  return plan.counts.restore + plan.counts.delete > 0
}

/** 跳过原因 → 同步字典键（闭集，漏项编译期报错）。 */
export const UNDO_SKIP_REASON_KEYS: Readonly<Record<UndoSkipReason, string>> = {
  'moved-on': 'undo.skipMovedOn',
  missing: 'undo.skipMissing',
  conflict: 'undo.skipConflict',
  'not-recreatable': 'undo.skipNotRecreatable',
}

/** 是否是三段式执行被盘面变更拒绝（409 plan-changed）。 */
export function isUndoPlanChanged(answer: SyncV2Unavailable): boolean {
  return answer.reason === 'invalid-request' && answer.detail === 'plan-changed'
}

/** 格式化事务路径摘要：最多展示前 2 条路径，超出返回剩余数。 */
export function summarizeUndoTxPaths(
  paths: readonly string[],
  objectCount: number,
): { readonly preview: string; readonly moreCount: number } {
  const shown = paths.slice(0, 2)
  const moreCount = Math.max(0, objectCount - shown.length)
  return { preview: shown.join(' · '), moreCount }
}
