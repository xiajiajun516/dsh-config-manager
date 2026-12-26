/**
 * Sync V2 修复工程 · T0 冻结接口契约（唯一接口源）。
 *
 * 权威来源：`docs/archive/sync-v2/SYNC-V2-REPAIR-PLAN-ROUND2.md` §3「最终接口契约（T0 冻结）」。
 * 本文件只含纯类型与常量数组（唯一运行时导出）；不改变任何运行时行为；后续任务只能实现
 * 这里的接口，不得另造同义类型，也不得单方面改动本文件（确需改契约先回设计评审）。
 *
 * 约束：
 * - 全部 import 走 `import type`，不引入任何运行时值；不 import engine/coordinator/state 的
 *   实现逻辑，因此不产生运行时依赖环。
 * - 运行时值只有三个常量数组（`INVALID_PATH_REASONS` / `MANIFEST_REASONS` /
 *   `OBSERVATION_ERROR_CLASSES`）；`DeriveRemoteMutationSet` 只是类型别名，不导出函数值。
 * - §3 引用了若干未在 §3 内定义、也不在 `contracts.ts` / `view-types.ts` / `env-lock.ts`
 *   导出的既有类型：`SectionId`（纯类型，定义在 `schema/types.ts`，`contracts.ts` 只内部
 *   import 未 re-export）、`PersistentTaskQueue`、`SyncV2RuntimeIntent`、`RunPendingReport`、
 *   `LandedObjectRecord`、`RemoteObservation`、`RemoteTombstoneFacts`。为逐字落地 §3 且不
 *   复制第二套同义类型，这里按定义处 type-only 引用它们。
 * - 仓库内 `RemoteObservation` 有两处同名定义（`providers/observe.ts` 与
 *   `coordinator/safety-gate.ts`）；按 §2.8 对本字段的注释「status + manifest +
 *   manifestHash」取 `coordinator/safety-gate.ts` 的定义。
 * - §3 示例 import 行中的 `MutationLockToken` 未被 §3 任何声明使用，故不导入。
 */
import type { SectionId } from '../../schema/types.ts';
import type { MutationLockContext, MutationLockPort } from '../../utils/env-lock.ts';
import type {
  ContentHash,
  DeviceId,
  ManifestV2,
  MergeConflictReason,
  ObjectPath,
  SyncTask,
} from './contracts.ts';
import type { RemoteObservation } from './coordinator/safety-gate.ts';
import type { LandedObjectRecord } from './coordinator/types.ts';
import type { RemoteTombstoneFacts } from './engine/executor.ts';
import type { RunPendingReport } from './engine/runner.ts';
import type { SyncV2RuntimeIntent } from './engine/runtime.ts';
import type { PersistentTaskQueue } from './state/task-queue.ts';
import type { SyncV2ConflictResolveResult, SyncV2ConflictSummary } from './view-types.ts';

// ─────────────────────────────────────────────────────────────
// 1. LocalObjectIndex / 路径解析 / VersionCatalog
// ─────────────────────────────────────────────────────────────

/**
 * 路径被 `LocalObjectIndex` 拒绝的稳定原因。
 *
 * 成员与 `INVALID_PATH_REASONS` 一一对应；拒绝原因只增不改，新增须回设计评审。
 */
export type InvalidPathReason =
  | 'empty'
  | 'absolute'
  | 'backslash'
  | 'drive'
  | 'dot-segment'
  | 'control-char'
  | 'reserved'
  | 'unknown-section'
  | 'not-canonical'
  | 'too-long';

/** `InvalidPathReason` 的全量成员（唯一运行时表；测试钉住无重复、全覆盖）。 */
export const INVALID_PATH_REASONS = [
  'empty',
  'absolute',
  'backslash',
  'drive',
  'dot-segment',
  'control-char',
  'reserved',
  'unknown-section',
  'not-canonical',
  'too-long',
] as const satisfies readonly InvalidPathReason[];

/**
 * 本机对象存在性/可读性的判别事实（禁止用 `string | null` 压平）。
 *
 * 五分支互斥：`found` / `not-found` / `inaccessible` / `invalid-path` / `scan-failed`。
 * `not-found` 只表示「查询口径确认不存在」；读不出、路径非法、分区扫描失败都不得折成
 * `not-found`。`query` 只读且与当前 sync selection 无关。
 */
export type LocalObjectObservation =
  | {
      readonly kind: 'found';
      readonly path: ObjectPath;
      readonly sectionId: SectionId;
      readonly storage: 'file' | 'json-section';
      readonly hash: ContentHash;
      readonly size: number;
    }
  | { readonly kind: 'not-found'; readonly path: ObjectPath; readonly sectionId: SectionId }
  | {
      readonly kind: 'inaccessible';
      readonly path: ObjectPath;
      readonly sectionId: SectionId;
      readonly reason: 'permission' | 'io' | 'symlink' | 'unknown';
      readonly code?: string;
    }
  | { readonly kind: 'invalid-path'; readonly path: string; readonly reason: InvalidPathReason }
  | { readonly kind: 'scan-failed'; readonly sectionId: SectionId; readonly reason: string };

/** 只读、selection 无关的本机对象事实源；实现方为 T2 `engine/local-object-index.ts`。 */
export interface LocalObjectIndex {
  query(path: string): Promise<LocalObjectObservation>;
}

/** `(path, hash)` 版本证据的来源类别。 */
export type VersionEvidenceKind =
  | 'local-snapshot'
  | 'committed-ledger'
  | 'baseline-manifest'
  | 'remote-commit-tree';

/** 一条可证明 `path ↔ hash` 关系的证据。 */
export interface VersionEvidence {
  readonly kind: VersionEvidenceKind;
  readonly sourceId: string;
  readonly sectionId: SectionId;
}

/**
 * `VersionCatalog.resolve` 的三分支结论。
 *
 * `absent` 只在所有可读证据源都完整且未找到时成立；任一证据源读不出是 `undetermined`，
 * 绝不得折成 `absent` / `false`。`undetermined` 时调用方应抛/映射 `version-undetermined`。
 *
 * 账本按保留策略清理后，`absent` 不再证明「历史上从未存在」：`retentionExpired` 为 true 表示
 * 已发生过保留期淘汰，这个版本可能只是超出了保留窗口；调用方应按 `version-not-retained`
 * 表述（不在保留范围内），不得说成从未存在过。
 */
export type VersionResolution =
  | {
      readonly kind: 'proven';
      readonly path: ObjectPath;
      readonly hash: ContentHash;
      readonly sectionId: SectionId;
      readonly evidence: readonly VersionEvidence[];
    }
  | { readonly kind: 'absent'; readonly retentionExpired?: boolean }
  | {
      readonly kind: 'undetermined';
      readonly reason: string;
      readonly undeterminedSources: readonly string[];
    };

/** 只读证据视图（不新建持久化索引）；实现方为 T2 `engine/version-catalog.ts`。 */
export interface VersionCatalog {
  resolve(path: ObjectPath, hash: ContentHash): Promise<VersionResolution>;
}

// ─────────────────────────────────────────────────────────────
// 2. Conflict resolution
// ─────────────────────────────────────────────────────────────

/** 冲突三段式裁决动作。 */
export type ConflictResolutionChoice = 'keep-local' | 'use-remote' | 'delete';

/** 冲突一侧在记录时的摘要与时间。 */
export interface ConflictSideRef {
  readonly hash: ContentHash | null;
  readonly modifiedAt: string | null;
}

/** 裁决时看到的三元组；`undefined` = 该侧不存在，与 `null` hash 区分。 */
export interface ConflictTripleRef {
  readonly reason: MergeConflictReason;
  readonly ancestor: ConflictSideRef | undefined;
  readonly local: ConflictSideRef | undefined;
  readonly remote: ConflictSideRef | undefined;
}

/** 持久化的裁决意图（resolve 只写它，不写用户文件/远端）。 */
export interface ConflictResolutionIntent {
  readonly choice: ConflictResolutionChoice;
  readonly planId: string;
  readonly conflictId: string;
  readonly recordedTriple: ConflictTripleRef;
  readonly requestedAt: string;
  readonly requestedBy?: DeviceId;
}

/** v2 冲突记录：`open` 或已持久化意图的 `resolved-pending`。 */
export interface StoredConflictRecordV2 {
  readonly schemaVersion: 2;
  /**
   * ADR-014：冲突记录的属主分区（跨共享根分区归属的唯一权威）。
   * 可选：旧记录/旧 v1 文件没有该字段，消费侧必须 fail-closed 或凭显式归属证据判定。
   */
  readonly sectionId?: SectionId;
  readonly conflictId: string;
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly detectedAt: string;
  readonly ancestor?: ConflictSideRef;
  readonly local?: ConflictSideRef;
  readonly remote?: ConflictSideRef;
  readonly state: 'open' | 'resolved-pending';
  readonly intent?: ConflictResolutionIntent;
  readonly superseded?: {
    readonly choice: ConflictResolutionChoice;
    readonly planId: string;
    readonly at: string;
    readonly cause: 'state-changed' | 'new-conflict';
  };
}

/** 冲突查询与 resolve 的引擎接口（resolve 返回既有结果 + pending/conflictId）。 */
export interface ConflictResolverV2 {
  list(): Promise<readonly SyncV2ConflictSummary[]>;
  resolve(input: {
    readonly path: ObjectPath;
    readonly choice: ConflictResolutionChoice;
    readonly planId: string;
  }): Promise<
    SyncV2ConflictResolveResult & { readonly state: 'pending' | 'converged'; readonly conflictId: string }
  >;
}

/** 执行器消费 pending 意图的动作。 */
export type PendingConflictAction =
  | { readonly kind: 'apply'; readonly record: StoredConflictRecordV2; readonly intent: ConflictResolutionIntent }
  | { readonly kind: 'reopen'; readonly record: StoredConflictRecordV2; readonly cause: 'state-changed' }
  | { readonly kind: 'noop' };

// ─────────────────────────────────────────────────────────────
// 3. Locks
// ─────────────────────────────────────────────────────────────

/**
 * 按异步调用链可重入的 GLOBAL 锁入口（实现方为 T4A `coordinator/lock-scope.ts`）。
 *
 * `runExclusive`：同一异步调用链已持同一 `port` 时复用；否则用 `runWithMutationLock` 真取
 * GLOBAL（忙/失败按其语义抛出）。`stateGuard`：仅同链复用，不在持锁链内则取 GLOBAL（用于
 * store 写兜底）。不得创建第二把 GLOBAL，也不得用 `port.isHolding` 判可重入。
 */
export interface SyncV2LockScope {
  runExclusive<T>(op: string, fn: (ctx: MutationLockContext) => Promise<T>): Promise<T>;
  stateGuard<T>(op: string, fn: () => Promise<T>): Promise<T>;
  readonly port: MutationLockPort;
}

/** 独立跨进程 queue lock 的守卫（与 GLOBAL 可分别持有；同调用链复用）。 */
export type QueueLockGuard = <T>(fn: () => Promise<T>) => Promise<T>;

/** 队列控制面端口：取消请求与暂停/恢复（只取 queue lock，不取 GLOBAL）。 */
export interface SyncV2QueueControlPort {
  requestCancel(taskId: string): Promise<CancelDecision>;
  setPaused(taskId: string, paused: boolean): Promise<TaskControlResult>;
}

// ─────────────────────────────────────────────────────────────
// 4. RunCoordinator
// ─────────────────────────────────────────────────────────────

/** `RunCoordinator.runOnce` 的结论。 */
export type RunOutcome =
  | { readonly kind: 'ran'; readonly report: RunPendingReport }
  | { readonly kind: 'busy' }
  | { readonly kind: 'locked'; readonly reason: string }
  | { readonly kind: 'skipped'; readonly reason: string };

/** `requestCancel` 的六分支结论；`not-found` 绝不触发任何 abort。 */
export type CancelDecision =
  | { readonly kind: 'not-found'; readonly taskId: string }
  | { readonly kind: 'cancel-recorded'; readonly taskId: string; readonly state: 'queued' | 'cancelled' }
  | { readonly kind: 'abort-signalled'; readonly taskId: string }
  | { readonly kind: 'cancel-requested'; readonly taskId: string }
  | { readonly kind: 'too-late'; readonly taskId: string; readonly phase: 'committing' }
  | { readonly kind: 'terminal'; readonly taskId: string; readonly state: SyncTask['state'] };

/** 唯一 queue/runtime/轮次入口（T4B `coordinator/run-coordinator.ts` 实现）。 */
export interface RunCoordinator {
  readonly queue: PersistentTaskQueue;
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>;
  runOnce(req: {
    readonly maxTasks?: number;
    readonly signal?: AbortSignal;
    readonly trigger?: 'manual' | 'auto';
  }): Promise<RunOutcome>;
  requestCancel(taskId: string): Promise<CancelDecision>;
  setPaused(taskId: string, paused: boolean): Promise<TaskControlResult>;
  invalidateRuntime(cause: 'credentials-changed' | 'config-changed'): void;
  reloadQueue(): Promise<void>;
}

// ─────────────────────────────────────────────────────────────
// 5. TaskQueue settle / cancel
// ─────────────────────────────────────────────────────────────

/** 执行器要对一条任务落地的终态结果。 */
export type TaskOutcome =
  | { readonly kind: 'succeeded' }
  | { readonly kind: 'failed'; readonly error: SyncTask['error'] };

/** `settle` 的幂等结论；`state:'missing'` 表示未知 taskId（不抛异常）。 */
export type TaskSettlement = {
  readonly taskId: string;
  readonly changed: boolean;
  readonly state: SyncTask['state'] | 'missing';
};

/** 队列在既有 `TaskQueue` 之外新增的 settle / cancel / pause 扩展面。 */
export interface SyncV2TaskQueueExt {
  settle(taskId: string, outcome: TaskOutcome | { readonly kind: 'cancelled' }): Promise<TaskSettlement>;
  requestCancel(taskId: string): Promise<CancelDecision>;
  pauseTask(taskId: string, paused: boolean): Promise<TaskControlResult>;
}

/** pause/resume 控制结果；仅 queued 任务可暂停/恢复。 */
export type TaskControlResult =
  | { readonly kind: 'ok'; readonly taskId: string; readonly state: 'queued'; readonly paused: boolean }
  | { readonly kind: 'not-found'; readonly taskId: string }
  | { readonly kind: 'invalid-state'; readonly taskId: string; readonly state: SyncTask['state'] };

// ─────────────────────────────────────────────────────────────
// 6. RemoteMutationSet
// ─────────────────────────────────────────────────────────────

/** 本轮 landed 记录派生出的远端对象级变更。 */
export type RemoteObjectMutation =
  | { readonly kind: 'put'; readonly path: ObjectPath; readonly hash: ContentHash }
  | { readonly kind: 'delete'; readonly path: ObjectPath; readonly priorHash: ContentHash | null };

/** 需要提交/推进远端清单的稳定原因。 */
export type ManifestReason =
  | 'remote-object-changed'
  | 'tombstone-advance'
  | 'section-metadata'
  | 'manifest-bootstrap';

/** `ManifestReason` 的全量成员（唯一运行时表；测试钉住无重复、全覆盖）。 */
export const MANIFEST_REASONS = [
  'remote-object-changed',
  'tombstone-advance',
  'section-metadata',
  'manifest-bootstrap',
] as const satisfies readonly ManifestReason[];

/**
 * 从本轮 landed 记录派生的远端变更集。
 *
 * `manifestRequired=false` 时跳过 commit/flush/store.write/archive 全部写路径；
 * `manifestRequired` 只由对象/墓碑/元数据/bootstrap 事实决定，不得由 `direction` 推导。
 */
export interface RemoteMutationSet {
  readonly groupId: string;
  readonly sectionId: SectionId;
  readonly objectMutations: readonly RemoteObjectMutation[];
  readonly tombstonesChanged: boolean;
  readonly metadataRequired: boolean;
  readonly manifestRequired: boolean;
  readonly reasons: readonly ManifestReason[];
  readonly landed: readonly LandedObjectRecord[];
}

/**
 * `deriveRemoteMutationSet` 的函数类型（仅类型别名，**无运行时值**）。
 *
 * §3 冻结的纯函数签名由本别名表达；运行时实现由 T5 在
 * `src/sync/v2/engine/remote-mutation.ts` 导出 `deriveRemoteMutationSet`，其签名必须满足
 * `DeriveRemoteMutationSet`。消费方不得从 `repair-contracts.ts` 以值导入该函数。
 */
export type DeriveRemoteMutationSet = (input: {
  readonly groupId: string;
  readonly sectionId: SectionId;
  readonly landed: readonly LandedObjectRecord[];
  readonly observed: ManifestV2 | null;
  readonly baseline: ManifestV2 | null;
}) => RemoteMutationSet;

// ─────────────────────────────────────────────────────────────
// 7. ObservationHandle / ProviderReadPin
// ─────────────────────────────────────────────────────────────

/** 一次读视图固定的远端版本（只允许这三种，禁止隐式全局 pin）。 */
export type ProviderReadPin =
  | { readonly kind: 'git-commit'; readonly oid: string }
  | { readonly kind: 'provider-version'; readonly version: string }
  | { readonly kind: 'version-set'; readonly versions: Readonly<Record<string, string>> };

/**
 * 一轮/一次请求的固定远端读句柄。
 *
 * 同 group 一轮只 mint 一次 `sync-round` 并在轮内复用；`diff-preview` 是 `singleUse`，
 * 按 `id` 查表一次性消费，未知/过期/复用/group 不匹配必须明确报错。
 */
export interface ObservationHandle {
  readonly id: string;
  readonly kind: 'sync-round' | 'diff-preview';
  readonly groupId: string | null;
  readonly providerId: string;
  readonly providerIdentity: string;
  readonly observedAt: string;
  readonly pin: ProviderReadPin;
  readonly remote: RemoteObservation;
  readonly tombstones?: RemoteTombstoneFacts;
  readonly singleUse: boolean;
}

// ─────────────────────────────────────────────────────────────
// 8. Runtime error channel
// ─────────────────────────────────────────────────────────────

/** 一次远端读取绑定的 pin 与清单摘要（CAS 期望值同源）。 */
export interface RemoteReadView {
  readonly pin: ProviderReadPin;
  readonly manifestHash: string | null;
}

/** 观测错误的稳定分类；不得把可重试/鉴权错误压成 corrupt。 */
export type ObservationErrorClass =
  | 'auth'
  | 'permission'
  | 'network'
  | 'timeout'
  | 'notfound'
  | 'corrupt'
  | 'protocol'
  | 'config'
  | 'unknown';

/** `ObservationErrorClass` 的全量成员（唯一运行时表；测试钉住无重复、全覆盖）。 */
export const OBSERVATION_ERROR_CLASSES = [
  'auth',
  'permission',
  'network',
  'timeout',
  'notfound',
  'corrupt',
  'protocol',
  'config',
  'unknown',
] as const satisfies readonly ObservationErrorClass[];

/**
 * 结构化观测错误；`detail` 只经错误分类出口生成，不含原始绝对路径或凭据。
 */
export interface ObservationError {
  readonly kind: ObservationErrorClass;
  readonly code: string;
  readonly retryable: boolean;
  readonly detail?: string;
}
