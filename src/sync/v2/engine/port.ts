/**
 * SyncV2EnginePort 的宿主侧实现（WS-H）。
 *
 * 职责边界（刻意收窄，与 coordinator 同一条纪律）：
 * - 本文件**不扫描、不合并、不算差异、不算进度、不直接读写通道字节**；
 *   所有事实都来自注入的数据源，所有编排都委托 `coordinator` 的 `SyncGroup`。
 *   端口一旦自己算，就会出现第二份口径，UI 的「进度只由引擎给」守卫随即失效。
 * - 端口只做三件事：把注入源的结果搬给路由；把远端安全门（R-01/R-02/R-03）放在
 *   任何 \"给人看的差异\" 之前，拒绝时**零副作用**；把每一类失败翻成机器原因码，
 *   绝不吞成空数组、绝不返回 `available:true` 配空数据。
 *
 * 为什么数据源是注入而不是在本文件实现：扫描/合并/冲突登记/版本保留分属 WS-A/B/C/D，
 * 端口内联它们会变成第二个 v1 引擎。缺哪个源就报 `capability-missing`，让端点如实
 * 变成 `state-unreadable`，而不是 501 之后又假装成功。
 *
 * i18n：新增字面量全部为 ASCII 机器码；面向用户的文案由路由/UI 侧按码映射。
 */
import type { ContentHash, ManifestV2, ObjectPath, SyncTask, UndoPlan } from '../contracts.ts';
import type { SyncGroup, SyncRunInput, SyncRunResult } from '../coordinator/sync-group.ts';
import { evaluateRemoteSafety } from '../coordinator/safety-gate.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import { isSyncObservationError } from '../../transport.ts';
import type { ObservationError } from '../../transport.ts';
import { SyncV2NotFoundError, computeUndoPlanId } from '../view-types.ts';
import { redact } from '../../../security/redaction.ts';
import type {
  SyncV2ConflictBatchChoice,
  SyncV2ConflictBatchItem,
  SyncV2ConflictBatchResult,
  SyncV2ConflictResolutionChoice,
  SyncV2ConflictResolveResult,
  SyncV2ConflictSummary,
  SyncV2ConflictTriple,
  SyncV2DashboardCounts,
  SyncV2DiffEntry,
  SyncV2Device,
  SyncV2RestoreResult,
  SyncV2RestoreBatchItem,
  SyncV2RestoreBatchRequest,
  SyncV2RestoreBatchResult,
  SyncV2RestoreCopy,
  SyncV2RestoreSafetyCopy,
  SyncV2UndoApplyResult,
  SyncV2UndoDetail,
  SyncV2UndoDiff,
  SyncV2UndoListPage,
  SyncV2UndoListRequest,
} from '../view-types.ts';
import { hashBytes } from '../core/handlers/conflict.ts';

/* -------------------------------------------------- 引擎端口（唯一接线点） */

/**
 * Sync 2.0 数据面端口：由 v2 引擎的产物实现（队列 / 设备表 / 差异引擎 / 撤销器）。
 *
 * 凡是**会产出数据**的语义都写在这里，路由自己不算任何东西 —— 路由只会做三件事：
 * 校验参数、把端口给的原始结构交给 `src/ui/sync-v2/read-models.ts` 投影、把答案写出去。
 *
 * 端口约定：
 * - 「没有这条记录」抛 `SyncV2NotFoundError`（→ 404 `not-found`）；
 * - 其它异常一律视为「读不出」（→ 503 `state-unreadable` + detail），**不得**返回空数组顶替；
 * - 写方法（`cancelTask` / `setPaused` / `restoreVersion`）由 `withMutationGate` 包住后调用。
 *
 * 为什么定义在 engine 侧而不是 `routes/sync-v2.ts`：本文件实现它（`SyncV2Engine` 就 extends 它），
 * 若接口留在路由文件，本文件必须反向 import 路由，立刻成环
 * （`routes/sync-v2.ts → engine/snapshot-objects.ts → … → engine/port.ts → routes/sync-v2.ts`，
 * arch:check no-circular）。依赖方向固定为 route → engine，路由侧改为 import 本文件并 re-export。
 */
export interface SyncV2EnginePort {
  /** 计划 §6.4 `TaskQueue.list`。 */
  listTasks(filter?: { state: SyncTask['state'] }): Promise<SyncTask[]>
  /** 单任务详情（审计 §3.3 第 1 项的「单任务详情」）；不存在抛 `SyncV2NotFoundError`。 */
  getTask(id: string): Promise<SyncTask>
  /** 计划 §6.4 `TaskQueue.cancel`。 */
  cancelTask(id: string): Promise<void>
  /** 计划 §6.4 的 paused 阶段落库（`setPaused(id, true)` = 暂停，`false` = 恢复）。 */
  setPaused(id: string, paused: boolean): Promise<void>
  /** 审计 §3.3 第 2 项：五个计数一次给全（给不全就是 unavailable，不允许给一半）。 */
  dashboardCounts(): Promise<SyncV2DashboardCounts>
  /** 计划 §10 A7 的五类差异；`groupId` 为 null 表示「当前活动组」。 */
  previewDiff(groupId: string | null): Promise<SyncV2DiffEntry[]>
  /** 审计 §3.3 第 4 项（`lastSeenAt` 未知给 null）。 */
  listDevices(): Promise<SyncV2Device[]>
  /** 审计 §3.3 第 6 项；该 path 没有冲突抛 `SyncV2NotFoundError`。 */
  conflictTriple(path: ObjectPath): Promise<SyncV2ConflictTriple>
  /** BUG-11：列出所有未裁决的对象级冲突（含三段式 `planId`）。 */
  listConflicts?(): Promise<readonly SyncV2ConflictSummary[]>
  /** BUG-11：三段式冲突裁决（锁内校验 `planId` 与前置条件，不符拒写）。 */
  resolveConflict?(input: {
    readonly path: ObjectPath
    readonly choice: SyncV2ConflictResolutionChoice
    readonly planId: string
  }): Promise<SyncV2ConflictResolveResult>
  /** 批量冲突裁决（单次锁/远端快照/库写；逐项 applied/failed）。 */
  resolveConflicts?(input: {
    readonly items: readonly SyncV2ConflictBatchItem[]
    readonly choice: SyncV2ConflictBatchChoice
  }): Promise<SyncV2ConflictBatchResult>
  /** 审计 §3.3 第 5 项：按 `(path, hash)` 恢复一版内容，并交出恢复前安全副本的凭证（可选带写前条件）。 */
  restoreVersion(
    path: ObjectPath,
    hash: ContentHash,
    expected?: { readonly current: ContentHash | null },
    snapshotId?: string,
  ): Promise<SyncV2RestoreResult>
  /** D6-B：单写门内批量恢复（整批先校验所选版本，逐项结果，失败不中断）。 */
  restoreVersions?(
    request: SyncV2RestoreBatchRequest,
    onItem?: (item: SyncV2RestoreBatchItem, done: number, total: number) => void,
  ): Promise<SyncV2RestoreBatchResult>
  /** D3-A：列出保留中的安全副本（含退回 planId）。 */
  listRestoreCopies?(): Promise<readonly SyncV2RestoreCopy[]>
  /** D3-A：按 planId 退回安全副本。 */
  applyRestoreCopy?(token: string, planId: string): Promise<{
    readonly token: string
    readonly path: ObjectPath
    readonly action: 'reverted' | 'removed' | 'noop'
    readonly safetyCopy: SyncV2RestoreSafetyCopy | null
  }>
  /** 计划 §10 A10 `planUndo`；tx 不存在抛 `SyncV2NotFoundError`。 */
  planUndo(txId: string): Promise<UndoPlan>
  /** 精确撤销执行（三段式：锁内按当前盘面重算 planId 比对，不符即拒）。 */
  applyUndo?(txId: string, planId: string): Promise<SyncV2UndoApplyResult>
  /** 账本只读详情：逐路径当时动作 + 当前撤销判定（不返回内容字节）。 */
  undoDetail?(txId: string): Promise<SyncV2UndoDetail>
  /** 账本只读差异：仅接受该事务记录过的路径，返回 before→after 的有界行级差异。 */
  undoDiff?(txId: string, path: ObjectPath): Promise<SyncV2UndoDiff>
  /** 列出已提交（含 `.done`）的可撤销事务摘要（cursor 分页 + 筛选；供账本卡与全量页使用）。 */
  listUndoTxs?(request?: SyncV2UndoListRequest): Promise<SyncV2UndoListPage>
}

/** 端口自身的失败码。安全门拒绝时直接用 `SafetyRefusal.code`（远程清空/骤降/加密等）。 */
export type SyncV2EngineErrorCode =
  | 'capability-missing'
  | 'queue-failed'
  | 'queue-corrupt'
  | 'diff-source-failed'
  | 'device-source-failed'
  | 'conflict-source-failed'
  | 'conflict-plan-changed'
  | 'conflict-choice-invalid'
  | 'conflict-precondition-failed'
  | 'undo-source-failed'
  | 'undo-plan-changed'
  | 'undo-apply-unavailable'
  | 'restore-aborted'
  | 'restore-precondition-failed'
  | 'restore-source-failed'
  | 'task-pause-unsupported'
  | 'run-unknown-group'
  | 'run-key-missing';

/**
 * 引擎侧结构化错误。
 *
 * `code` 是机器码（ASCII），消息前缀也是它 —— 路由把错误翻成
 * `state-unreadable` 时只回传 `message`，因此码必须能从这里被读出来。
 */
export class SyncV2EngineError extends Error {
  readonly code: string;
  readonly detail: string | null;
  /** T6/S-11：观测错误保留 §3.8 结构化分类（auth/permission/protocol 等），不再只剩笼统文本。 */
  readonly observationError?: ObservationError;

  constructor(
    code: string,
    detail: string | null = null,
    options?: { cause?: unknown; observationError?: ObservationError },
  ) {
    super(`sync-v2-engine:${code}${detail === null ? '' : `: ${detail}`}`);
    this.name = 'SyncV2EngineError';
    this.code = code;
    this.detail = detail;
    if (options?.cause !== undefined) this.cause = options.cause;
    if (options?.observationError !== undefined) this.observationError = options.observationError;
  }
}

export function isSyncV2EngineError(error: unknown): error is SyncV2EngineError {
  return error instanceof SyncV2EngineError;
}

// ─────────────────────────────────────────────────────────────
// 注入面：每个源只暴露端点真正需要的那几个方法
// ─────────────────────────────────────────────────────────────

/**
 * 任务队列的最小结构面（`PersistentTaskQueue` 天然满足）。
 * `get` / `setPaused` 缺省时可退化成 `list()` 查找 / 明确不支持，不退化成猜。
 */
export interface SyncV2TaskQueueSource {
  list(filter?: { state: SyncTask['state'] }): Promise<SyncTask[]>;
  get?(id: string): Promise<SyncTask | null>;
  cancel(id: string): Promise<void>;
  setPaused?(id: string, paused: boolean): Promise<void>;
}

/**
 * 差异源：`observe` 给「上次基线 + 本轮远端观测 + 是否加密」，`preview` 才算差异。
 *
 * 拆成两步是为了把安全门放在算差异**之前**：远端被清空时不能先算出一份
 * 「本地全删」的差异再让 UI 去展示。
 */
export interface SyncV2RemoteView {
  readonly baseline: ManifestV2 | null;
  readonly remote: RemoteObservation;
  readonly encrypted: boolean;
  /** 骤降阈值；缺省用 safety-gate 的 0.3（计划 §10 B7），端口不另立一套。 */
  readonly maxDropRatio?: number;
}

/**
 * 一次 diff 观测的请求级句柄（T7/S-29/H2）。
 *
 * 与冻结契约 `repair-contracts.ts` 的 `ObservationHandle` / `ProviderReadPin` **逐字段结构兼容**
 * （`kind:'diff-preview'`、`singleUse:true`、`pin` 三变体、`remote`/`singleUse` 等全在；缺的只是
 * 本任务用不到的 `tombstones?`）。为什么不直接 `import type`：`repair-contracts.ts` 类型导入了
 * `engine/runtime.ts`，而 `runtime → port`，依赖巡览把 type-only 边也算入模块图，直接导入会形成
 * `port → repair-contracts → runtime → port` 环。这里按冻结字段镜像一份，并在测试里用
 * `const frozen: FrozenObservationHandle = handle` 做编译器可赋值断言防止漂移。
 *
 * 另带看板所需的视图字段（`baseline` / `encrypted` / `maxDropRatio`）。安全门与 `preview` 都用
 * **同一个对象**：端口不再按 groupId 二次查缓存，也不存在「安全门看的是 A、preview 读到 B」的窗口。
 */
export type ObservationProviderPin =
  | { readonly kind: 'git-commit'; readonly oid: string }
  | { readonly kind: 'provider-version'; readonly version: string }
  | { readonly kind: 'version-set'; readonly versions: Readonly<Record<string, string>> };

export interface SyncV2ObservationHandle {
  readonly id: string;
  readonly kind: 'sync-round' | 'diff-preview';
  readonly groupId: string | null;
  readonly providerId: string;
  readonly providerIdentity: string;
  readonly observedAt: string;
  readonly pin: ObservationProviderPin;
  readonly remote: RemoteObservation;
  readonly singleUse: boolean;
}

export interface SyncV2DiffObservation extends SyncV2ObservationHandle, SyncV2RemoteView {}

/**
 * 差异源：`observe` mint 一个一次性句柄，`preview(handle)` 只接受该句柄并一次性消费。
 *
 * 拆成两步是为了把安全门放在算差异**之前**：远端被清空时不能先算出一份
 * 「本地全删」的差异再让 UI 去展示。句柄按 `id` 查找（不是按 groupId），未知/过期/重放/
 * 伪造/groupId 不匹配一律给出明确错误（`observation-expired` / `observation-invalid`）。
 */
export interface SyncV2DiffSource {
  observe(groupId: string | null): Promise<SyncV2DiffObservation>;
  preview(handle: SyncV2ObservationHandle): Promise<readonly SyncV2DiffEntry[]>;
}

/** 句柄表上界：默认最多 64 条、TTL 60 s（计划 §2.8）。 */
export const DEFAULT_OBSERVATION_HANDLE_MAX_ENTRIES = 64;
export const DEFAULT_OBSERVATION_HANDLE_TTL_MS = 60_000;

export interface ObservationHandleBounds {
  /** 表内最多保留多少条句柄；缺省 64。 */
  readonly maxEntries?: number;
  /** 句柄存活时长（毫秒）；缺省 60_000。 */
  readonly ttlMs?: number;
  /** 时钟（测试注入）；缺省 `Date.now`。 */
  readonly now?: () => number;
}

/** 句柄类明确错误码（不是 `diff-undetermined` 一锅端）。 */
export type SyncV2ObservationErrorCode = 'observation-invalid' | 'observation-expired';

export class SyncV2ObservationError extends Error {
  readonly code: SyncV2ObservationErrorCode;

  constructor(code: SyncV2ObservationErrorCode, detail: string) {
    super(`sync-v2-observation:${code}: ${detail}`);
    this.name = 'SyncV2ObservationError';
    this.code = code;
  }
}

export function isSyncV2ObservationError(error: unknown): error is SyncV2ObservationError {
  return error instanceof SyncV2ObservationError;
}

/**
 * 有界 TTL + LRU 观测句柄表。
 *
 * 条数上界与 TTL 同时生效：写入前先清掉过期条目，再按 LRU（`get` 命中即刷新到队尾）淘汰最旧
 * 条目，因此「大量不同 groupId 请求」不会让内存随请求数线性增长。表只保存本轮请求的观测快照
 * （对象内容只存在 TTL 之内），`take`/`delete` 在消费后立刻释放。
 */
export class BoundedObservationHandleTable<T> {
  private readonly entries = new Map<string, { readonly value: T; readonly expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(bounds: ObservationHandleBounds = {}) {
    const maxEntries = bounds.maxEntries ?? DEFAULT_OBSERVATION_HANDLE_MAX_ENTRIES;
    const ttlMs = bounds.ttlMs ?? DEFAULT_OBSERVATION_HANDLE_TTL_MS;
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries >= 1
      ? Math.floor(maxEntries)
      : DEFAULT_OBSERVATION_HANDLE_MAX_ENTRIES;
    this.ttlMs = Number.isFinite(ttlMs) && ttlMs >= 0 ? Math.floor(ttlMs) : DEFAULT_OBSERVATION_HANDLE_TTL_MS;
    this.now = bounds.now ?? Date.now;
  }

  private purgeExpired(): void {
    const current = this.now();
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= current) this.entries.delete(id);
    }
  }

  size(): number {
    this.purgeExpired();
    return this.entries.size;
  }

  put(id: string, value: T): void {
    this.purgeExpired();
    this.entries.delete(id);
    this.entries.set(id, { value, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get(id: string): T | undefined {
    const entry = this.entries.get(id);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(id);
      return undefined;
    }
    // LRU：命中的条目移到队尾（过期时间不变）。
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry.value;
  }

  take(id: string): T | undefined {
    const entry = this.entries.get(id);
    if (entry === undefined) return undefined;
    this.entries.delete(id);
    if (entry.expiresAt <= this.now()) return undefined;
    return entry.value;
  }

  delete(id: string): void {
    this.entries.delete(id);
  }
}

const HANDLE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const HANDLE_GROUP_MAX_CHARS = 200;

/**
 * 校验一次性 diff-preview 句柄的形状（不查表）。
 *
 * 只做结构判据：非对象/缺 id/形状可疑/kind 不是 `diff-preview`/不是一次性/groupId 不是
 * `string | null`/远端观测形状不符 → `observation-invalid`。错误文案只给机器码与固定短语，
 * 绝不回显调用方传进来的原始内容（可能带路径或超长垃圾）。
 */
export function assertDiffPreviewHandle(value: unknown): asserts value is SyncV2ObservationHandle {
  const invalid = (detail: string): never => {
    throw new SyncV2ObservationError('observation-invalid', detail);
  };
  if (typeof value !== 'object' || value === null) invalid('observation handle must be an object');
  const handle = value as Record<string, unknown>;
  if (typeof handle['id'] !== 'string' || !HANDLE_ID_PATTERN.test(handle['id'])) {
    invalid('observation handle id is invalid');
  }
  if (handle['kind'] !== 'diff-preview') invalid('observation handle kind must be diff-preview');
  if (handle['singleUse'] !== true) invalid('diff observation handle must be single use');
  const groupId = handle['groupId'];
  if (
    groupId !== null
    && (typeof groupId !== 'string' || groupId.length === 0 || groupId.length > HANDLE_GROUP_MAX_CHARS)
  ) {
    invalid('observation handle groupId is invalid');
  }
  const remote = handle['remote'];
  if (typeof remote !== 'object' || remote === null) invalid('observation handle remote view is invalid');
  const status = (remote as { status?: unknown }).status;
  if (status !== 'ok' && status !== 'corrupt' && status !== 'missing') {
    invalid('observation handle remote view is invalid');
  }
}

/** 设备源：活跃数由设备源给（活跃窗口/心跳协议属于它），端口不猜阈值。 */
export interface SyncV2DeviceSource {
  list(): Promise<readonly SyncV2Device[]>;
  activeCount(): Promise<number>;
}

export interface SyncV2ConflictSource {
  get(path: ObjectPath): Promise<SyncV2ConflictTriple | null>;
}

/**
 * 版本源。
 *
 * `restore` 抛错一律按「可能半写」处理：端口不重试、不返回成功结果。
 */
export interface SyncV2VersionSource {
  resolve(path: ObjectPath, hash: ContentHash): Promise<boolean>;
  restore(
    path: ObjectPath,
    hash: ContentHash,
    expected?: { readonly current: ContentHash | null },
    snapshotId?: string,
    preverified?: boolean,
  ): Promise<SyncV2RestoreResult>;
}

export interface SyncV2UndoSource {
  plan(txId: string): Promise<UndoPlan | null>;
  detail?(txId: string): Promise<SyncV2UndoDetail | null>;
  diff?(txId: string, path: ObjectPath): Promise<SyncV2UndoDiff | null>;
}

export interface SyncV2EngineOptions {
  readonly queue: SyncV2TaskQueueSource;
  readonly diff?: SyncV2DiffSource;
  readonly devices?: SyncV2DeviceSource;
  readonly conflicts?: SyncV2ConflictSource;
  /** BUG-11：列出所有未裁决冲突；缺省时 `listConflicts` 报 `capability-missing`。 */
  readonly listConflicts?: () => Promise<readonly SyncV2ConflictSummary[]>;
  /** BUG-11：三段式冲突裁决执行；缺省时 `resolveConflict` 报 `capability-missing`。 */
  readonly resolveConflict?: (input: {
    readonly path: ObjectPath;
    readonly choice: SyncV2ConflictResolutionChoice;
    readonly planId: string;
  }) => Promise<SyncV2ConflictResolveResult>;
  /** 批量冲突裁决；缺省时 `resolve-conflicts` 报 `capability-missing`。 */
  readonly resolveConflicts?: (input: {
    readonly items: readonly SyncV2ConflictBatchItem[];
    readonly choice: SyncV2ConflictBatchChoice;
  }) => Promise<SyncV2ConflictBatchResult>;
  readonly versions?: SyncV2VersionSource;
  /** D6-B：批量恢复执行器（宿主注入；缺省时 `restoreVersions` 报 `capability-missing`）。 */
  readonly restoreVersions?: (
    request: SyncV2RestoreBatchRequest,
    onItem?: (item: SyncV2RestoreBatchItem, done: number, total: number) => void,
  ) => Promise<SyncV2RestoreBatchResult>;
  /** D3-A：安全副本查询与退回（宿主注入；缺省时报 `capability-missing`）。 */
  readonly listRestoreCopies?: () => Promise<readonly SyncV2RestoreCopy[]>;
  readonly applyRestoreCopy?: (token: string, planId: string) => Promise<{
    readonly token: string;
    readonly path: ObjectPath;
    readonly action: 'reverted' | 'removed' | 'noop';
    readonly safetyCopy: SyncV2RestoreSafetyCopy | null;
  }>;
  readonly undo?: SyncV2UndoSource;
  /** 列出已提交可撤销事务摘要；缺省时 `listUndoTxs` 报 `capability-missing`。 */
  readonly listUndoTxs?: (request?: SyncV2UndoListRequest) => Promise<SyncV2UndoListPage>;
  /** 撤销删除写路径（校验 expectedCurrentHash 后删除）；缺省时仅允许不含 deletions 的撤销。 */
  readonly removeLocalObject?: (path: ObjectPath, expectedHash: ContentHash) => Promise<void>;
  /** groupId → SyncGroup（`createSyncGroup` 的产物）；只给 runSync 用。 */
  readonly groups?: (groupId: string) => SyncGroup | undefined;
}

/**
 * 一次同步请求。
 *
 * `runKey` 是 R-12 的幂等锚：**并发**同键只执行一次（返回同一个 Promise）；
 * 完成后键即释放，允许用户稍后主动重跑同一组。
 */
export interface SyncV2RunRequest extends SyncRunInput {
  readonly groupId: string;
  readonly runKey: string;
}

/** 路由端口 + 一个不属于路由接口的编排入口（供 worker/autosync 复用）。 */
export interface SyncV2Engine extends SyncV2EnginePort {
  runSync(request: SyncV2RunRequest): Promise<SyncRunResult>;
}

// ─────────────────────────────────────────────────────────────
// 实现
// ─────────────────────────────────────────────────────────────

/**
 * 差异类别白名单（唯一判据：缺一条合法 class 就会让差异源的结果变成 `diff-source-failed`）。
 * `unknown` 只表示无法判定，不代表冲突：它在差异视图里单独成桶（`byClass.unknown`），绝不并进 `conflicts`。
 */
const DIFF_CLASSES = new Set<SyncV2DiffEntry['class']>(['local-only', 'remote-only', 'both', 'new', 'conflict', 'unknown']);
const FAILED_TASK_STATES = new Set<SyncTask['state']>(['failed', 'dead']);

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 失败摘要最大长度（字符）；超过即不是「一句原因」。 */
const FAILURE_SUMMARY_MAX_CHARS = 120;

/**
 * 失败摘要的严格形状门（T7/S-30 · #W160 M1）：**任意位置**的路径样式一律拒绝。
 *
 * 旧门只按空白分词、逐 token 看「是否以 `/` 开头/盘符开头/含反斜杠」，于是
 * `failed open(/tmp/x)`、`path:/tmp/x`、`(C:/secret)`、`file:///tmp/x` 这类把路径嵌在
 * token 中间的文本全部绕过。现在的判据：
 *  - 拒绝控制字符（`\0`–`\x1f`、`\x7f`–`\x9f`，含换行/Tab）、超长（>120）、空串；
 *  - 拒绝 `\`、`..`、`=`、引号（`"` `'` `` ` ``）、`://` 与任意 `//`；
 *  - 拒绝任意位置的盘符 `[A-Za-z]:[\\/]` 与 `:/`；
 *  - 斜杠只允许**词内字母-斜杠-字母**形态（如 `I/O`）；`open(/x)`、`(/x)`、`/tmp` 等一律拒；
 *  - token 不得以 `/` 或 `~` 开头。
 *
 * 合法兼容样例：`sqlite: disk I/O error`、`I/O`、`channel-unconfigured`、
 * `resolve: restore-write-failed`、`EACCES`。不合格一律回落固定 `error`。
 * 与路由 `safeSnapshotDetail` 共用本 helper（避免两处形状门口径漂移）。
 */
export function isSafeFailureSummary(text: string): boolean {
  if (typeof text !== 'string') return false;
  const value = text.trim();
  if (value === '' || value.length > FAILURE_SUMMARY_MAX_CHARS) return false;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return false;
  if (value.includes('\\') || value.includes('..') || value.includes('=')) return false;
  if (value.includes('"') || value.includes("'") || value.includes('`')) return false;
  if (value.includes('://') || value.includes('//')) return false;
  if (/[A-Za-z]:[\\/]/.test(value) || value.includes(':/')) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== '/') continue;
    const previous = value[index - 1];
    const next = value[index + 1];
    if (previous === undefined || next === undefined) return false;
    if (!/[A-Za-z]/.test(previous) || !/[A-Za-z]/.test(next)) return false;
  }
  for (const token of value.split(/\s+/)) {
    if (token.startsWith('/') || token.startsWith('~')) return false;
  }
  return true;
}

/** 原始失败文本 → 脱敏后严格过形状门；不合格固定 `error`（绝不回显内部原文/路径/凭据）。 */
export function sanitizeFailureSummary(raw: unknown): string {
  if (typeof raw !== 'string') return 'error';
  let text: string;
  try {
    text = redact(raw).trim();
  } catch {
    return 'error';
  }
  return isSafeFailureSummary(text) ? text : 'error';
}

/**
 * 失败摘要（T7/S-30 错误出口）：只回脱敏且结构上不可能带路径/参数的短句；不合格给 `error`。
 * 仅读取异常自身的 message（不拼接 cause/stack），底层 message 若含路径直接丢弃。
 */
function safeErrorSummary(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return sanitizeFailureSummary(raw);
}

/** 底层错误码（形状安全）优先，否则退回脱敏摘要；用于写结果里的 failed.reason 等出口。 */
function safeFailureReason(error: unknown): string {
  const code = errorCodeOf(error);
  return code !== null && SAFE_CAUSE_CODE.test(code) ? code : safeErrorSummary(error);
}

function errorCodeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** 队列错误码 → 端口语义；未知一律 `queue-failed`，绝不吞成空列表。 */
function mapQueueError(error: unknown, operation: string): never {
  const code = errorCodeOf(error);
  if (code === 'task-not-found') {
    throw new SyncV2NotFoundError(`sync-v2-engine:task-not-found: ${operation}`);
  }
  if (code === 'queue-corrupt') {
    throw new SyncV2EngineError('queue-corrupt', `${operation}: ${describeError(error)}`);
  }
  throw new SyncV2EngineError('queue-failed', `${operation}: ${describeError(error)}`, { cause: error });
}

/** 可安全回传的失败码形状（errno / kebab）；不合格才退回 message，交给路由的形状门再筛。 */
const SAFE_CAUSE_CODE = /^(?:[A-Z][A-Z0-9_]{2,31}|[a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/;

function wrapSourceError(error: unknown, code: SyncV2EngineErrorCode, source: string): never {
  if (error instanceof SyncV2EngineError || error instanceof SyncV2NotFoundError) throw error;
  const causeCode = errorCodeOf(error);
  // 底层码比自由文本（常带路径/整句）更能说清是哪一步失败，也天然满足回传形状门。
  const detail = causeCode !== null && SAFE_CAUSE_CODE.test(causeCode)
    ? `${source}: ${causeCode}`
    : `${source}: ${safeErrorSummary(error)}`;
  throw new SyncV2EngineError(code, detail, {
    cause: error,
    ...(isSyncObservationError(error) ? { observationError: error.observation } : {}),
  });
}

function requireSource<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new SyncV2EngineError('capability-missing', name);
  }
  return value;
}

function assertCount(value: number, code: SyncV2EngineErrorCode, source: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new SyncV2EngineError(code, `${source} returned ${String(value)}`);
  }
  return value;
}

export function createSyncV2Engine(options: SyncV2EngineOptions): SyncV2Engine {
  const inflight = new Map<string, Promise<SyncRunResult>>();

  /**
   * 先过安全门再算差异。
   *
   * 拒绝时端口抛错（→ 端点 `state-unreadable`），`preview` 一次都不调：
   * 「远端已被清空」的观测不能变成一份可执行的差异计划。
   */
  async function gatedPreview(groupId: string | null): Promise<SyncV2DiffEntry[]> {
    const diff = requireSource(options.diff, 'diff');
    let observation: SyncV2DiffObservation;
    try {
      observation = await diff.observe(groupId);
    } catch (error) {
      wrapSourceError(error, 'diff-source-failed', 'observe');
    }
    const safety = evaluateRemoteSafety({
      previous: observation.baseline,
      remote: observation.remote,
      encrypted: observation.encrypted,
      ...(observation.maxDropRatio === undefined ? {} : { maxDropRatio: observation.maxDropRatio }),
    });
    if (safety.decision === 'refuse') {
      throw new SyncV2EngineError(safety.code, `${safety.risk}: ${safety.message}`);
    }
    try {
      // 与安全门看的是**同一个句柄对象**（同一份观测快照）；preview 会一次性消费它。
      return [...(await diff.preview(observation))];
    } catch (error) {
      wrapSourceError(error, 'diff-source-failed', 'preview');
    }
  }

  function countDiff(entries: readonly SyncV2DiffEntry[]): {
    localOnly: number;
    remoteOnly: number;
    conflicts: number;
  } {
    let localOnly = 0;
    let remoteOnly = 0;
    let conflicts = 0;
    for (const entry of entries) {
      if (!DIFF_CLASSES.has(entry.class)) {
        throw new SyncV2EngineError('diff-source-failed', `unknown class ${String(entry.class)}`);
      }
      // `unknown` 与 `both` / `new` 一样走同一条 fall-through：合法、但不进本函数任何计数桶。
      // 差异视图的 `byClass.unknown` 才是它的桶；并进 `conflicts` 会把「不知道」记成「有冲突」。
      if (entry.class === 'local-only') localOnly += 1;
      else if (entry.class === 'remote-only') remoteOnly += 1;
      else if (entry.class === 'conflict') conflicts += 1;
    }
    return { localOnly, remoteOnly, conflicts };
  }

  async function countFailedTasks(queue: SyncV2TaskQueueSource): Promise<number> {
    let tasks: SyncTask[];
    try {
      tasks = await queue.list();
    } catch (error) {
      mapQueueError(error, 'list');
    }
    return tasks.filter((task) => FAILED_TASK_STATES.has(task.state)).length;
  }

  async function requireTask(id: string): Promise<SyncTask> {
    const queue = options.queue;
    if (typeof queue.get === 'function') {
      let task: SyncTask | null;
      try {
        task = await queue.get(id);
      } catch (error) {
        mapQueueError(error, 'get');
      }
      if (task === null) throw new SyncV2NotFoundError(`sync-v2-engine:task-not-found: ${id}`);
      return task;
    }
    let tasks: SyncTask[];
    try {
      tasks = await queue.list();
    } catch (error) {
      mapQueueError(error, 'list');
    }
    const found = tasks.find((task) => task.id === id);
    if (found === undefined) throw new SyncV2NotFoundError(`sync-v2-engine:task-not-found: ${id}`);
    return found;
  }

  async function setPaused(id: string, paused: boolean): Promise<void> {
    const target: { setPaused?: (taskId: string, value: boolean) => Promise<void> } =
      options.queue;
    if (typeof target.setPaused !== 'function') {
      throw new SyncV2EngineError('task-pause-unsupported', 'queue.setPaused');
    }
    try {
      await target.setPaused(id, paused);
    } catch (error) {
      mapQueueError(error, paused ? 'pause' : 'resume');
    }
  }

  return {
    async listTasks(filter) {
      try {
        return await options.queue.list(filter);
      } catch (error) {
        mapQueueError(error, 'list');
      }
    },

    getTask: requireTask,

    async cancelTask(id) {
      try {
        await options.queue.cancel(id);
      } catch (error) {
        mapQueueError(error, 'cancel');
      }
    },

    setPaused,

    async dashboardCounts(): Promise<SyncV2DashboardCounts> {
      const entries = await gatedPreview(null);
      const diffCounts = countDiff(entries);
      const failedTasks = await countFailedTasks(options.queue);
      const devices = requireSource(options.devices, 'devices');
      let activeDevices: number;
      try {
        activeDevices = await devices.activeCount();
      } catch (error) {
        wrapSourceError(error, 'device-source-failed', 'activeCount');
      }
      const counts: SyncV2DashboardCounts = {
        localOnly: assertCount(diffCounts.localOnly, 'diff-source-failed', 'localOnly'),
        remoteOnly: assertCount(diffCounts.remoteOnly, 'diff-source-failed', 'remoteOnly'),
        conflicts: assertCount(diffCounts.conflicts, 'diff-source-failed', 'conflicts'),
        failedTasks: assertCount(failedTasks, 'queue-failed', 'failedTasks'),
        activeDevices: assertCount(activeDevices, 'device-source-failed', 'activeDevices'),
      };
      return counts;
    },

    previewDiff: gatedPreview,

    async listDevices() {
      const devices = requireSource(options.devices, 'devices');
      try {
        return [...(await devices.list())];
      } catch (error) {
        wrapSourceError(error, 'device-source-failed', 'list');
      }
    },

    async conflictTriple(path) {
      const conflicts = requireSource(options.conflicts, 'conflicts');
      let triple: SyncV2ConflictTriple | null;
      try {
        triple = await conflicts.get(path);
      } catch (error) {
        wrapSourceError(error, 'conflict-source-failed', 'get');
      }
      if (triple === null) {
        throw new SyncV2NotFoundError(`sync-v2-engine:conflict-not-found: ${path}`);
      }
      return triple;
    },

    async listConflicts() {
      const lister = requireSource(options.listConflicts, 'conflicts');
      try {
        return [...(await lister())];
      } catch (error) {
        wrapSourceError(error, 'conflict-source-failed', 'list');
      }
    },

    async resolveConflict(input) {
      const resolver = requireSource(options.resolveConflict, 'conflicts');
      try {
        return await resolver(input);
      } catch (error) {
        if (error instanceof SyncV2NotFoundError || error instanceof SyncV2EngineError) throw error;
        const code = errorCodeOf(error);
        if (code === 'conflict-plan-changed') {
          throw new SyncV2EngineError('conflict-plan-changed', `${input.path}: ${describeError(error)}`, { cause: error });
        }
        if (code === 'conflict-choice-invalid') {
          throw new SyncV2EngineError('conflict-choice-invalid', `${input.path}: ${describeError(error)}`, { cause: error });
        }
        if (code === 'version-precondition-failed' || code === 'restore-precondition-failed') {
          throw new SyncV2EngineError('conflict-precondition-failed', `${input.path}: ${describeError(error)}`, { cause: error });
        }
        wrapSourceError(error, 'conflict-source-failed', 'resolve');
      }
    },

    async resolveConflicts(input) {
      const resolver = options.resolveConflicts;
      if (typeof resolver !== 'function') {
        throw new SyncV2EngineError('capability-missing', 'conflict-resolve-batch-not-wired');
      }
      try {
        return await resolver(input);
      } catch (error) {
        if (error instanceof SyncV2NotFoundError || error instanceof SyncV2EngineError) throw error;
        const code = errorCodeOf(error);
        if (code === 'conflict-plan-changed') {
          throw new SyncV2EngineError('conflict-plan-changed', describeError(error), { cause: error });
        }
        if (code === 'conflict-choice-invalid') {
          throw new SyncV2EngineError('conflict-choice-invalid', describeError(error), { cause: error });
        }
        if (code === 'conflict-resolve-unavailable') {
          throw new SyncV2EngineError('conflict-resolve-unavailable', describeError(error), { cause: error });
        }
        if (code === 'version-precondition-failed' || code === 'restore-precondition-failed') {
          throw new SyncV2EngineError('conflict-precondition-failed', describeError(error), { cause: error });
        }
        wrapSourceError(error, 'conflict-source-failed', 'resolveMany');
      }
    },

    async restoreVersion(path, hash, expected, snapshotId) {
      const versions = requireSource(options.versions, 'versions');
      if (snapshotId === undefined) {
        let known: boolean;
        try {
          known = await versions.resolve(path, hash);
        } catch (error) {
          wrapSourceError(error, 'restore-source-failed', 'resolve');
        }
        if (!known) throw new SyncV2NotFoundError(`sync-v2-engine:version-not-found: ${path}`);
      }
      try {
        if (expected === undefined && snapshotId === undefined) return await versions.restore(path, hash, undefined, undefined, true);
        if (snapshotId === undefined) return await versions.restore(path, hash, expected, undefined, true);
        if (expected === undefined) return await versions.restore(path, hash, undefined, snapshotId);
        return await versions.restore(path, hash, expected, snapshotId);
      } catch (error) {
        if (error instanceof SyncV2NotFoundError) throw error;
        if (errorCodeOf(error) === 'version-precondition-failed') {
          throw new SyncV2EngineError('restore-precondition-failed', `${path}@${hash}: ${safeFailureReason(error)}`, {
            cause: error,
          });
        }
        // 半写风险：不重试、不返回成功结果；是否已还原由版本源自己保证/报告。
        throw new SyncV2EngineError('restore-aborted', `${path}@${hash}: ${safeFailureReason(error)}`, {
          cause: error,
        });
      }
    },

    async restoreVersions(request, onItem) {
      const run = options.restoreVersions;
      if (run === undefined) throw new SyncV2EngineError('capability-missing', 'restore-batch-not-wired');
      try {
        return await run(request, onItem);
      } catch (error) {
        if (error instanceof SyncV2NotFoundError) throw error;
        const code = errorCodeOf(error);
        if (code === 'restore-copy-plan-changed') {
          throw new SyncV2EngineError('restore-copy-plan-changed', safeFailureReason(error), { cause: error });
        }
        throw new SyncV2EngineError('restore-aborted', `${request.snapshotId}: ${safeFailureReason(error)}`, {
          cause: error,
        });
      }
    },

    async listRestoreCopies() {
      const run = options.listRestoreCopies;
      if (run === undefined) throw new SyncV2EngineError('capability-missing', 'restore-copies-not-wired');
      try {
        return await run();
      } catch (error) {
        throw new SyncV2EngineError('restore-copies-unreadable', safeFailureReason(error), { cause: error });
      }
    },

    async applyRestoreCopy(token, planId) {
      const run = options.applyRestoreCopy;
      if (run === undefined) throw new SyncV2EngineError('capability-missing', 'restore-copies-not-wired');
      try {
        return await run(token, planId);
      } catch (error) {
        const code = errorCodeOf(error);
        if (code === 'restore-copy-plan-changed') {
          throw new SyncV2EngineError('restore-copy-plan-changed', safeFailureReason(error), { cause: error });
        }
        if (code === 'restore-copy-token-invalid' || code === 'restore-copy-not-found') {
          throw new SyncV2NotFoundError(`sync-v2-engine:restore-copy-not-found: ${token}`);
        }
        throw new SyncV2EngineError('restore-copy-apply-failed', safeFailureReason(error), { cause: error });
      }
    },

    async planUndo(txId) {
      const undo = requireSource(options.undo, 'undo');
      let plan: UndoPlan | null;
      try {
        plan = await undo.plan(txId);
      } catch (error) {
        wrapSourceError(error, 'undo-source-failed', 'plan');
      }
      if (plan === null) throw new SyncV2NotFoundError(`sync-v2-engine:undo-not-found: ${txId}`);
      return plan;
    },

    async undoDetail(txId) {
      const undo = requireSource(options.undo, 'undo');
      if (typeof undo.detail !== 'function') {
        throw new SyncV2EngineError('capability-missing', 'undo-detail-not-wired');
      }
      let detail: SyncV2UndoDetail | null;
      try {
        detail = await undo.detail(txId);
      } catch (error) {
        wrapSourceError(error, 'undo-source-failed', 'detail');
      }
      if (detail === null) throw new SyncV2NotFoundError(`sync-v2-engine:undo-not-found: ${txId}`);
      return detail;
    },

    async undoDiff(txId, path) {
      const undo = requireSource(options.undo, 'undo');
      if (typeof undo.diff !== 'function') {
        throw new SyncV2EngineError('capability-missing', 'undo-diff-not-wired');
      }
      let diff: SyncV2UndoDiff | null;
      try {
        diff = await undo.diff(txId, path);
      } catch (error) {
        wrapSourceError(error, 'undo-source-failed', 'diff');
      }
      if (diff === null) throw new SyncV2NotFoundError(`sync-v2-engine:undo-diff-not-found: ${txId}:${path}`);
      return diff;
    },

    async applyUndo(txId, planId) {
      const undo = requireSource(options.undo, 'undo');
      const versions = requireSource(options.versions, 'versions');
      let plan: UndoPlan | null;
      try {
        plan = await undo.plan(txId);
      } catch (error) {
        wrapSourceError(error, 'undo-source-failed', 'plan');
      }
      if (plan === null) throw new SyncV2NotFoundError(`sync-v2-engine:undo-not-found: ${txId}`);

      const currentPlanId = computeUndoPlanId(plan);
      if (currentPlanId !== planId) {
        throw new SyncV2EngineError('undo-plan-changed', `${txId}: expected ${planId}, actual ${currentPlanId}`);
      }

      const restored: SyncV2RestoreResult[] = [];
      const deleted: ObjectPath[] = [];
      const failed: Array<{ path: ObjectPath; reason: string }> = [];

      for (const item of plan.restores) {
        if (item.bytes === undefined) {
          failed.push({ path: item.path, reason: 'missing-bytes' });
          continue;
        }
        const targetHash = hashBytes(item.bytes);
        try {
          // BUG-23：恢复每条撤销项时必带 expectedCurrentHash 前置条件，绝不覆盖中途人工改动。
          const res = await versions.restore(item.path, targetHash, { current: item.expectedCurrentHash });
          restored.push(res);
        } catch (error) {
          failed.push({ path: item.path, reason: safeFailureReason(error) });
        }
      }

      for (const item of plan.deletions) {
        if (item.expectedCurrentHash === null) {
          failed.push({ path: item.path, reason: 'missing-expected-hash' });
          continue;
        }
        if (options.removeLocalObject === undefined) {
          failed.push({ path: item.path, reason: 'delete-unavailable' });
          continue;
        }
        try {
          await options.removeLocalObject(item.path, item.expectedCurrentHash);
          deleted.push(item.path);
        } catch (error) {
          failed.push({ path: item.path, reason: safeFailureReason(error) });
        }
      }

      return {
        txId,
        planId: currentPlanId,
        restored,
        deleted,
        skipped: plan.skipped.map((entry) => ({ path: entry.path, reason: entry.reason })),
        failed,
      };
    },

    async listUndoTxs(request?: SyncV2UndoListRequest) {
      const reader = requireSource(options.listUndoTxs, 'undo');
      try {
        return await reader(request);
      } catch (error) {
        wrapSourceError(error, 'undo-source-failed', 'listUndoTxs');
      }
    },

    async runSync(request) {
      if (request.runKey.length === 0) {
        throw new SyncV2EngineError('run-key-missing', request.groupId);
      }
      const existing = inflight.get(request.runKey);
      if (existing !== undefined) return existing;
      const group = options.groups?.(request.groupId);
      if (group === undefined) {
        throw new SyncV2EngineError('run-unknown-group', request.groupId);
      }
      const promise = Promise.resolve()
        .then(() => group.run(request))
        .finally(() => {
          inflight.delete(request.runKey);
        });
      inflight.set(request.runKey, promise);
      return promise;
    },
  };
}
