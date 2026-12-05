/**
 * 同步推送/拉取报告与沿用字段契约（由 sync-engine.ts / preserve-remote.ts / push-skip.ts 共享，避免循环依赖）。
 */
import type { PlanItem, PlanItemKind } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';

/** 报告字段（定义只有这一份，引擎的两个返回类型 `extends` 它们）。 */
export interface PreservedRemoteSectionsField {
  /**
   * 本轮快照里沿用远端副本的分区：它们不在 `sections`（= 本轮真推）里，基线也没动。
   */
  preservedRemoteSections?: SectionId[];
}

export interface DroppedRemoteSectionsField {
  /**
   * 本轮快照主动丢掉的远端分区（唯一成因是 `opts.sections` 显式收窄）。
   */
  droppedRemoteSections?: SectionId[];
}

export interface PreservedFlagField {
  /** 该行不是本轮推上去的：快照里放的是远端最新快照的原样副本（`count`/`sizeBytes` 如实为 0） */
  preserved?: boolean;
}

export interface SyncPushReport extends PreservedRemoteSectionsField, DroppedRemoteSectionsField {
  ok: boolean;
  snapshotId: string;
  /** 实际进入同步的 portable 分区 */
  sections: SectionId[];
  /** 分区级告警（单项失败不拖垮整体，§34.17 语义） */
  warnings: string[];
  message?: string;
  /** 本次推送被前置检测拒绝（远端已被其它设备推进）。 */
  conflict?: boolean;
  /** 本次推送前收养了本机自己推上去的远端最新快照。 */
  adoptedBase?: string;
  /** 本次推送没有产生新快照的细分原因。 */
  skipped?: 'unchanged' | 'all-conflicted' | 'all-unlanded' | 'unlanded-dropped';
  /** `skipped='unchanged'` 时被收养的远端快照 id。 */
  adoptedSnapshotId?: string;
  /** 结构化错误码（ADV-5）：`state-read-failed` 等。 */
  errorCode?: string;
}

/** 差异报告中的单个变更项（PlanItem 摘要，不含敏感细节） */
export interface PullChange {
  id: string;
  adapter: SectionId;
  kind: PlanItemKind;
  description: string;
  severity: PlanItem['severity'];
}

export interface SyncPullReport {
  ok: boolean;
  snapshotId: string;
  changes: PullChange[];
  /** 是否存在需要人工决策的项（Conflict / MissingSecret / MissingDependency / 路径问题）。 */
  needsReview: boolean;
  message?: string;
  /** ADV2-B-1：`state-read-failed` = 读不到 sync-state.json。 */
  errorCode?: string;
}

/** P0-②：push 前只读预览 ——「将推送什么」的单分区摘要（不写远端、不落盘）。 */
export interface SyncPushPreviewSection extends PreservedFlagField {
  /** 分区 id（将进入快照的 portable 分区） */
  section: SectionId;
  /** 分区内条目计数（adapter.export 的 counts 聚合；无计数时为 0） */
  count: number;
  /** 相对上次基线（sync-state）是否变化 */
  changed: boolean;
  /** 该分区本趟载荷的体积（字节；可选）。 */
  sizeBytes?: number;
}

/** P0-②：push 前预览结果（零写入）。 */
export interface SyncPushPreview extends DroppedRemoteSectionsField {
  ok: boolean;
  /** 将推送的分区清单（含计数与变化标记） */
  sections: SyncPushPreviewSection[];
  /** 远端现有快照数（0 = 首次推送将创建首个基线） */
  remoteSnapshotCount: number;
  /** 加密快照：载荷将整体加密（分区计数与基线比较不可得） */
  encrypted: boolean;
  /** 本次推送是否真的会带上凭据载荷 */
  credentialsIncluded: boolean;
  /** issue #146 / #155 / #158 终态标记 */
  skipped?: 'all-conflicted' | 'all-unlanded' | 'unlanded-dropped';
  errorCode?: string;
  message?: string;
}
