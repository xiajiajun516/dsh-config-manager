/**
 * 账本 UI 的枚举 → 字典键映射（客户端侧）。
 * 映射表的键类型钉住每一个枚举成员，缺文案会编译失败。
 */
import type { ChangeSource } from '../../../sync/v2/contracts.ts'
import type {
  SyncV2UndoChangeAction,
  SyncV2UndoDecision,
  SyncV2UndoDiffUnavailableReason,
} from '../../../sync/v2/view-types.ts'
import type { SyncKey } from '../sync-locales.ts'

export const UNDO_SOURCE_ORDER: readonly ChangeSource[] = ['remote', 'merge', 'delete', 'local']

export const UNDO_SOURCE_LABEL_KEYS: Readonly<Record<ChangeSource, SyncKey>> = {
  local: 'undo.source.local',
  remote: 'undo.source.remote',
  merge: 'undo.source.merge',
  delete: 'undo.source.delete',
}

export const UNDO_SOURCE_BADGE_KIND: Readonly<Record<ChangeSource, 'info' | 'ok' | 'warn' | 'error'>> = {
  local: 'info',
  remote: 'info',
  merge: 'ok',
  delete: 'error',
}

export const UNDO_ACTION_LABEL_KEYS: Readonly<Record<SyncV2UndoChangeAction, SyncKey>> = {
  create: 'undo.change.create',
  overwrite: 'undo.change.overwrite',
  merge: 'undo.change.merge',
  delete: 'undo.change.delete',
}

export function undoDecisionLabelKey(decision: SyncV2UndoDecision): SyncKey {
  switch (decision.kind) {
    case 'restore':
      return 'undo.decision.restore'
    case 'delete':
      return 'undo.decision.delete'
    case 'recreate':
      return 'undo.decision.recreate'
    default:
      switch (decision.reason) {
        case 'moved-on':
          return 'undo.decision.skip.movedOn'
        case 'missing':
          return 'undo.decision.skip.missing'
        case 'not-recreatable':
          return 'undo.decision.skip.notRecreatable'
        default:
          return 'undo.decision.skip.conflict'
      }
  }
}

export function undoDecisionIsWarning(decision: SyncV2UndoDecision): boolean {
  return decision.kind === 'skip'
}

export function undoDiffReasonKey(reason: SyncV2UndoDiffUnavailableReason): SyncKey {
  switch (reason) {
    case 'binary':
      return 'undo.diff.reason.binary'
    case 'missing-before':
      return 'undo.diff.reason.missingBefore'
    case 'missing-after':
      return 'undo.diff.reason.missingAfter'
    case 'too-large':
      return 'undo.diff.reason.tooLarge'
    default:
      return 'undo.diff.reason.unreadable'
  }
}
