/**
 * 未裁决冲突的展示投影（纯函数，零 Node / 零 React）。
 *
 * 只负责把存储层给的 `reason + 三侧 hash` 翻成用户能选的东西：
 * - 人话类型键（文案由客户端字典按 key 映射）；
 * - 当前真正可用的动作（本机为准 / 远端为准 / 两边都删除，按目标状态是否可区分）；
 * - 未裁决过滤（resolved-pending 不是未裁决；缺 state 的旧响应视为 open）；
 * - 类型分组摘要；
 * - v2 三方视图 → 既有 `ConflictPreviewInput`（复用 `SyncConflictDetail`）。
 */
import type { MergeConflictReason } from '../../sync/v2/contracts.ts'
import type { SyncV2ConflictResolutionChoice, SyncV2ConflictSummary } from '../../sync/v2/view-types.ts'
import type { SyncV2ConflictView } from './read-models.ts'
import type { ConflictPreviewInput } from '../sync-conflict-preview.ts'

export type ConflictKindKey =
  | 'local-deleted-remote-modified'
  | 'remote-deleted-local-modified'
  | 'delete-vs-modify-other'
  | 'both-modified-same-region'
  | 'both-renamed-differently'
  | 'type-changed'
  | 'unparseable'
  | 'binary-conflict'
  | 'unknown'

export const CONFLICT_KIND_KEYS: readonly ConflictKindKey[] = [
  'local-deleted-remote-modified',
  'remote-deleted-local-modified',
  'delete-vs-modify-other',
  'both-modified-same-region',
  'both-renamed-differently',
  'type-changed',
  'unparseable',
  'binary-conflict',
  'unknown',
]

export interface ConflictKindFacts {
  readonly reason: MergeConflictReason | string
  readonly ancestorHash?: string | null
  readonly localHash?: string | null
  readonly remoteHash?: string | null
}

export interface ConflictChoiceFacts {
  readonly localHash?: string | null
  readonly remoteHash?: string | null
}

/** reason + 三侧 hash → 人话类型键。 */
export function conflictKindKeyOf(fact: ConflictKindFacts): ConflictKindKey {
  switch (fact.reason) {
    case 'delete-vs-modify': {
      const hasAncestor = fact.ancestorHash !== undefined && fact.ancestorHash !== null
      if (fact.localHash === null && fact.remoteHash !== null && hasAncestor) return 'local-deleted-remote-modified'
      if (fact.remoteHash === null && fact.localHash !== null && hasAncestor) return 'remote-deleted-local-modified'
      return 'delete-vs-modify-other'
    }
    case 'both-modified-same-region':
      return 'both-modified-same-region'
    case 'both-renamed-differently':
      return 'both-renamed-differently'
    case 'type-changed':
      return 'type-changed'
    case 'unparseable':
      return 'unparseable'
    case 'binary-conflict':
      return 'binary-conflict'
    default:
      return 'unknown'
  }
}

/**
 * 当前三侧事实下真正可选的**目标**（与 executor/resolver 的目标状态模型同口径）：
 * - 真实冲突（两侧状态不同）始终有 keep-local / use-remote；
 * - delete（两边都 absent）只在两侧都有内容、与两侧目标都不重复时出现；
 * - 两侧相同或都 absent 是过期记录，不给动作。
 */
export function availableConflictChoices(fact: ConflictChoiceFacts): SyncV2ConflictResolutionChoice[] {
  const local = fact.localHash ?? null
  const remote = fact.remoteHash ?? null
  if (local === remote) return []
  return local !== null && remote !== null
    ? ['keep-local', 'use-remote', 'delete']
    : ['keep-local', 'use-remote']
}

/** 未裁决 = open（旧响应没有 state 时按 open 兼容）。 */
export function isOpenConflict(summary: Pick<SyncV2ConflictSummary, 'state'>): boolean {
  return summary.state === undefined || summary.state === 'open'
}

export function openConflicts<T extends Pick<SyncV2ConflictSummary, 'state'>>(list: readonly T[]): T[] {
  return list.filter(isOpenConflict)
}

/** 按类型键给出计数（固定顺序；只列出有项的）。 */
export function summarizeConflictKinds(
  list: readonly ConflictKindFacts[],
): Array<{ kind: ConflictKindKey; count: number }> {
  const counts = new Map<ConflictKindKey, number>()
  for (const item of list) {
    const kind = conflictKindKeyOf(item)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return CONFLICT_KIND_KEYS
    .filter((kind) => (counts.get(kind) ?? 0) > 0)
    .map((kind) => ({ kind, count: counts.get(kind) as number }))
}

/** 批量动作里所有选中项都支持的动作交集（批量只允许非删除：keep-local / use-remote）。 */
export function commonBatchConflictChoices(
  list: readonly ConflictChoiceFacts[],
): Array<'keep-local' | 'use-remote'> {
  if (list.length === 0) return []
  const intersection = new Set<'keep-local' | 'use-remote'>(['keep-local', 'use-remote'])
  for (const item of list) {
    const choices = availableConflictChoices(item)
    for (const choice of [...intersection]) {
      if (!choices.includes(choice)) intersection.delete(choice)
    }
  }
  return (['keep-local', 'use-remote'] as const).filter((choice) => intersection.has(choice))
}

/** v2 三方视图 → 现有 `SyncConflictDetail` 的输入（原文为 null 时只给哈希走降级）。 */
export function conflictViewToPreviewInput(view: SyncV2ConflictView): ConflictPreviewInput {
  return {
    ...(view.local.text === null ? {} : { local: view.local.text }),
    ...(view.remote.text === null ? {} : { remote: view.remote.text }),
    ...(view.ancestor.text === null ? {} : { ancestor: view.ancestor.text }),
    hashes: {
      local: view.local.hash,
      remote: view.remote.hash,
      ancestor: view.ancestor.hash,
    },
  }
}
