/**
 * 三方合并类型契约（由 merge.ts 与 merge-keyed/workspace-merge/plugin-removals/push-skip 共享，避免互相 import）。
 */
import type { SectionData, SectionId } from '../schema/types.ts';

/**
 * 分区级决胜结果（三方合并，2026-10 收口）：
 *  - 'skip'      ：双侧相对祖先都未改（或本就无变化）—— 不产生任何写入；
 *  - 'useRemote' ：仅远端相对祖先改了（本地未改）→ 远端整分区原值胜出；
 *  - 'keepLocal' ：仅本地相对祖先改了（远端未改）→ 本地整分区原值胜出；
 *  - 'merge'     ：双侧都改，但精细合并成功（无残留冲突）→ merged 为合并结果。
 *  - 'conflict'  ：双侧都改且无法安全自动合并 → merged 为 undefined，仅 conflicts 有值。
 */
export type MergeDecision = 'useRemote' | 'keepLocal' | 'merge' | 'skip';

/** 冲突成因（可选字段：旧调用方/旧数据没有它，UI 缺省按 'both-modified' 措辞）。 */
export type MergeConflictReason =
  | 'both-modified'
  | 'modify-delete'
  | 'delete-modify'
  | 'no-ancestor'
  | 'binary'
  | 'too-large'
  | 'overlap'
  | 'array'
  | 'format'
  | 'section';

/** 分区内精细合并产生的单条冲突（JSON 叶子 / FilesSection 单文件）。 */
export interface MergeConflict {
  /** 冲突位置：JSON 分区是点号路径（'a.b.c'，整分区为 '$'）；FilesSection 是 relativePath。 */
  path: string;
  kind: 'key' | 'file';
  /** 冲突成因（可选：旧数据没有该字段；UI 缺省按 'both-modified' 措辞） */
  reason?: MergeConflictReason;
  /** 是否已尝试自动合并（true + reason='binary'/'too-large'/'array' = 试过但不安全，故留冲突） */
  autoMergeAttempted?: boolean;
  local?: unknown;
  remote?: unknown;
  ancestor?: unknown;
}

export interface MergeSectionResult {
  id: SectionId;
  /** 分区级决策；'skip' 时无 merged/conflicts；'conflict' 时 merged 为 undefined（仅 conflicts）。 */
  decision: MergeDecision | 'conflict';
  /** decision 为 'useRemote' / 'keepLocal' / 'merge' 时为整分区数据（原值或合并结果）。 */
  merged?: SectionData;
  /** 仅 decision === 'conflict' 时非空：分区级冲突或精细合并后剩余冲突。 */
  conflicts: MergeConflict[];
  /** 自动合并并入的变更点数量（仅 decision === 'merge' 时有意义；缺省 undefined = 未统计）。 */
  autoMerged?: number;
}

export interface MergePlan {
  /** 每分区的合并结果；仅含 local/remote/ancestor 三者任一出现的分区。 */
  sections: MergeSectionResult[];
}

/** `SyncEngine.merge()` 的返回形态（ADV2-B-1）。 */
export type MergePlanReport = MergePlan & { ok?: boolean; errorCode?: string; message?: string; warnings?: string[] };
