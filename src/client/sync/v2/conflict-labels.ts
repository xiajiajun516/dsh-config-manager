/**
 * 冲突工作台 / 摘要卡的枚举 → 字典键映射（客户端侧）。
 */
import type {
  SyncV2ConflictBatchFailed,
  SyncV2ConflictResolutionChoice,
} from '../../../sync/v2/view-types.ts'
import type { ConflictChoiceFacts, ConflictKindKey } from '../../../ui/sync-v2/conflict-view.ts'
import type { SyncKey } from '../sync-locales.ts'

export const CONFLICT_KIND_LABEL_KEYS: Readonly<Record<ConflictKindKey, SyncKey>> = {
  'local-deleted-remote-modified': 'v2Conflict.kind.localDeletedRemoteModified',
  'remote-deleted-local-modified': 'v2Conflict.kind.remoteDeletedLocalModified',
  'delete-vs-modify-other': 'v2Conflict.kind.deleteVsModifyOther',
  'both-modified-same-region': 'v2Conflict.kind.bothModifiedSameRegion',
  'both-renamed-differently': 'v2Conflict.kind.bothRenamedDifferently',
  'type-changed': 'v2Conflict.kind.typeChanged',
  unparseable: 'v2Conflict.kind.unparseable',
  'binary-conflict': 'v2Conflict.kind.binaryConflict',
  unknown: 'v2Conflict.kind.unknown',
}

export const CONFLICT_CHOICE_LABEL_KEYS: Readonly<Record<SyncV2ConflictResolutionChoice, SyncKey>> = {
  'keep-local': 'v2Conflict.keepLocal',
  'use-remote': 'v2Conflict.useRemote',
  delete: 'v2Conflict.delete',
}

/**
 * 单侧缺席时按钮后果的说明键（作为 title/提示）。
 * 双有内容的 keep-local / use-remote 无需额外解释；两边都删除始终提示会同时删两侧。
 */
export function conflictChoiceHintKey(
  choice: SyncV2ConflictResolutionChoice,
  fact: ConflictChoiceFacts,
): SyncKey | null {
  const local = fact.localHash ?? null
  const remote = fact.remoteHash ?? null
  if (choice === 'keep-local' && local === null) return 'v2Conflict.choiceHint.keepLocalAbsent'
  if (choice === 'use-remote' && remote === null) return 'v2Conflict.choiceHint.useRemoteAbsent'
  if (choice === 'delete') return 'v2Conflict.choiceHint.deleteBoth'
  return null
}

export const CONFLICT_BATCH_FAILURE_KEYS: Readonly<Record<SyncV2ConflictBatchFailed['reason'], SyncKey>> = {
  'not-found': 'v2Conflict.failure.notFound',
  'plan-changed': 'v2Conflict.failure.planChanged',
  'choice-invalid': 'v2Conflict.failure.choiceInvalid',
  unavailable: 'v2Conflict.failure.unavailable',
}
