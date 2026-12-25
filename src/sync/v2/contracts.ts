/**
 * 同步 2.0 · 跨工作流冻结接口（WS-A 拥有，唯一共享文件）。
 *
 * **本文件只由「同步核心」写。** 其余工作流一律只 `import type`，不得改动；
 * 确需变更（增删字段、改联合成员、改方法签名）必须先上报 captain 裁决，
 * 由 captain 评估影响面并通知全部 importers 同步调整。
 *
 * 权威来源：`docs/plans/2026-12-02-sync-2-rearchitecture/implementation_plan.md` §6（§6.1–§6.6）。
 * 计划里写了的一律照写（字段名、联合成员、注释语义、方法签名），计划没写的不加；
 * 本文件与计划冲突时以计划为准。
 *
 * 约束：
 * - 纯类型 + 常量，零运行时依赖、零副作用；只 import `src/schema/types.ts` 的纯类型，
 *   不得 import 任何 v1 模块（`src/sync/*.ts`）。
 * - 状态机的判定函数（`canTransition` / `assertTransition`）**不在本文件**，
 *   在 `src/sync/v2/core/fsm.ts`；本文件只固定状态集合与穷举转移表。
 */
import type { SectionId } from '../../schema/types.ts';

// ─────────────────────────────────────────────────────────────
// §6.1 清单与对象
// ─────────────────────────────────────────────────────────────

/** 相对 DSH_HOME 的 POSIX 路径，已规范化（无 `..`、无绝对前缀）。 */
export type ObjectPath = string;

/** 内容摘要，形状固定为 `sha256:<64 hex>`。 */
export type ContentHash = string;

/** 设备标识：UUIDv4，落 `sync-state`。 */
export type DeviceId = string;

/** manifest 中的一个对象条目。 */
export interface ObjectEntry {
  path: ObjectPath;
  hash: ContentHash;
  size: number;
  kind: 'file' | 'symlink';
  mode?: number;
  /** 辅助线索，不参与一致性判定（D-3） */
  mtimeMs?: number;
  /**
   * 对象所属分区（BUG-06）：四个同根分区（`pluginData` / `pluginFiles` / `pluginAssets` /
   * `extras`）的对象路径前缀完全相同，只有这个字段能区分归属。
   *
   * 缺省 = **未知**（BUG-06 之前写下的旧清单）：消费侧不得填默认值、不得按路径猜、也不强制
   * 升级；读侧没有该字段时按老规矩回退路径前缀判定。
   */
  sectionId?: SectionId;
}

/** manifest v2 的 schema 标识（与文件名、文档标题同源）。 */
export const MANIFEST_V2_SCHEMA = 'dsh-sync-manifest' as const;

/** manifest v2 的格式版本。 */
export const MANIFEST_V2_VERSION = 2 as const;

/**
 * v2 单个对象的字节上限（临时，v2.1 若做流式再撤）。
 *
 * 为什么是「必须拒绝」而不是「尽量处理」：v2 目前没有流式入口——`SnapshotCipher.seal`
 * 与 provider 的 `read`/`write` 都以完整 `Uint8Array` 为界（`contracts.ts` 的
 * `RemoteObjectRef` 读写签名），整块进内存是结构性的。
 *
 * 实测（64 MiB 明文，`src/sync/v2/security/object-size-cap.test.ts`）：seal 后
 * 留存约 85.45 MiB（1.34×），但 **seal 期间的分配上界约 405 MiB**（cipher 输出、
 * 两次 `Buffer.concat` 副本与 base64 字符串同时在世）。8 MiB 档留存 10.67 MiB
 * 同样是 1.33×。也就是说：留存是线性的 1.34×，瞬时分配约 6×。64 MiB 对应的
 * 405 MiB 瞬时峰值仍在可接受区间；再往上（例如 512 MiB 对象 ≈3 GiB 瞬时）就有把
 * 宿主进程拖进 OOM 的风险，而被 OOM 杀掉的是整个 DSH 宿主。
 *
 * 取值与代价：64 MiB 是「配置文件同步」这一用途的合理上界，超限一律 fail-closed
 * 报 `object-too-large`，**绝不先加密再判**——一次可诊断的拒绝远优于宿主 OOM。
 * 真流式需要改 `read`/`write` 的全量字节签名（MAJOR 契约变更），留到 v2.1。
 */
export const SYNC_V2_MAX_OBJECT_BYTES = 64 * 1024 * 1024;

/** manifest v2：一次成功提交的完整清单。 */
export interface ManifestV2 {
  schema: typeof MANIFEST_V2_SCHEMA;
  schemaVersion: typeof MANIFEST_V2_VERSION;
  groupId: string;
  /** 单调递增；每次成功提交 +1；parentGeneration 构成链 */
  generation: number;
  parentGeneration: number | null;
  createdAt: string; // ISO-8601
  deviceId: DeviceId;
  /** 可选的人类可读设备名（缺省 = 旧清单只有 deviceId；不得当身份用）。 */
  deviceName?: string;
  providerId: string;
  objects: Record<ObjectPath, ObjectEntry>;
  tombstones: Record<ObjectPath, { at: string; deviceId: DeviceId; generation: number }>;
  sections: Record<SectionId, { hash: ContentHash; objectCount: number; encrypted: boolean }>;
  capabilitiesUsed: ProviderCapability[];
  /**
   * 墓碑保留水位（BUG-04）：本清单保证「`generation ≤ 该值` 且**不在** `tombstones` 里的墓碑，
   * 都是本端按上限主动淘汰的」，对端据此不得把「缺失」读成「复活尝试」。
   *
   * 三态口径（唯一出处；`model/manifest.ts` 只做读写，别处不许再编一套）：
   * - **缺省 = 水位未知**（BUG-04 之前写下的清单）：远端守卫侧按保守处理
   *   （`landed-baseline.ts` 的 `tombstoneFloorOf` → `null`），宁可报冲突也不静默删除；
   * - **0 = 从未淘汰过任何墓碑**：可证明安全 —— `validateTombstone` 强制墓碑 `generation ≥ 1`，
   *   所以 `generation ≤ 0` 的集合为空，任何缺失都不被赦免；
   * - **> 0 = 已淘汰到该代次**：只增不减，由 `enforceTombstoneLimit` 抬到「已淘汰项的最大 generation」。
   *
   * 序列化只在 > 0 时写出（`serializeManifestV2`）：省略 0 让「没淘汰过」的清单与老版本逐字节一致，
   * 否则升级后第一轮同步会凭空多出一次「清单变化」。
   */
  minTombstoneGeneration?: number;
}

// ─────────────────────────────────────────────────────────────
// §6.2 Provider 能力面
// ─────────────────────────────────────────────────────────────

/** 通道实现族。 */
export type ProviderKind = 'git' | 'webdav' | 's3' | 'gist' | 'github-rest' | 'rest';

/** 对象级能力位；能力集里没有的项，对应方法必须返回 `'unsupported'` / 抛 unsupported 错误。 */
export type ProviderCapability =
  | 'list'
  | 'read'
  | 'write'
  | 'delete'
  | 'conditional-write'
  | 'object-version'
  | 'atomic-batch'
  | 'range-read'
  | 'resumable'
  | 'encryption';

/** 连通性与能力探测结果。 */
export interface ProviderProbeResult {
  ok: boolean;
  message: string; // 已本地化，可直出
  hint?: string;
  capabilities: ReadonlySet<ProviderCapability>;
}

/** 远端对象引用：key + 通道自带版本/摘要线索。 */
export interface RemoteObjectRef {
  key: string;
  version?: string; // ETag / blob sha / versionId
  size?: number;
  hash?: ContentHash; // 通道自带摘要时给出（git blob sha 需换算，不给就 undefined）
}

/** 完整性判定。`unsupported` 表示通道没有校验能力，不等于校验通过。 */
export type IntegrityVerdict = 'ok' | 'mismatch' | 'missing' | 'unsupported';

/**
 * 对象级 Provider 能力面（与快照级的 `SyncTransport` 并存，见 D-2）。
 *
 * **硬规则**：能力集里没有的项，方法必须返回 `'unsupported'` / 抛 `SyncTransportError(kind:'unsupported')`，
 * **不得静默成功**。镜像模式在主存不支持 `conditional-write` 时必须降级为「单写者 + 版本复核」，
 * 并在 UI 如实提示。
 */
export interface SyncProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  connect(): Promise<void>;
  /** 探测；不具备探测能力时也必须给出明确 `ok:false` 与原因，不得假装通过。 */
  test(): Promise<ProviderProbeResult>;
  list(prefix: string): Promise<RemoteObjectRef[]>;
  read(ref: RemoteObjectRef): Promise<Uint8Array>;
  /** 不支持 conditional-write 时，opts 必须被忽略而不是被假装执行 */
  write(key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }): Promise<RemoteObjectRef>;
  remove(key: string, opts?: { ifMatch?: string }): Promise<void>;
  getVersion(key: string): Promise<string | undefined>;
  checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
}

// ─────────────────────────────────────────────────────────────
// §6.3 状态机（任务书 20 态，穷举转移）
// ─────────────────────────────────────────────────────────────

/** 20 态，顺序即计划给定顺序，不得重排。 */
export const SYNC_PHASES = [
  'idle',
  'detecting',
  'scanning',
  'comparing',
  'planning',
  'validating',
  'snapshotting',
  'merging',
  'uploading',
  'downloading',
  'verifying',
  'committing',
  'completed',
  'partially_completed',
  'conflict',
  'retrying',
  'paused',
  'cancelled',
  'failed',
  'recovering',
] as const;

/** 同步阶段（`SYNC_PHASES` 的成员联合）。 */
export type SyncPhase = (typeof SYNC_PHASES)[number];

/**
 * 穷举转移表：每个状态列出**全部**合法出边。
 *
 * 分组（本表口径）：
 * - 主链进行中态 11 个：detecting → scanning → comparing → planning → validating →
 *   snapshotting → merging → uploading/downloading → verifying → committing；
 * - 控制态 3 个：retrying / paused / recovering；
 * - 终态 4 个：completed / partially_completed / conflict / cancelled；
 * - idle（任务未开始）、failed（可经 recovering 复活）。
 *
 * 落表依据（计划 §6.3 原文，逐句对位）：
 * 1. 主链：`idle → detecting → … → committing → completed`。
 * 2. 「任意进行中态可 → failed | cancelled | paused | retrying | conflict」——
 *    本表把 retrying / paused / recovering 也算进「进行中态」（它们既非 idle、非 failed、
 *    非终态），否则暂停/重试/恢复中的任务没有任何取消出口，只能靠伪造一次「恢复」再取消。
 * 3. 「retrying → 回到失败前那一态」——失败前那一态可能是主链 11 个进行中态中的任意一个，
 *    故 retrying 的出边枚举这 11 个；具体回到哪个由运行时按持久化的失败点决定，
 *    不在表里表达「哪一个」（表是判定白名单，不是决策器）。
 * 4. 「failed → recovering → 回到 idle 或续跑态」——recovering 出边 = idle + 主链 11 态。
 * 5. 「终态（completed/partially_completed/conflict/cancelled）不得跳回进行中态，
 *    只能经新任务（recovering/detecting）」——四个终态的出边只有 detecting 与 recovering。
 * 6. 「paused」的恢复目标与 retrying 同理：回到暂停前那一态，故枚举主链 11 态。
 *
 * 表里**不含自环**：同态赋值不是转移；`canTransition(x, x)` 由 core/fsm.ts 的判定函数按本表得 `false`。
 */
export const LEGAL_TRANSITIONS: Readonly<Record<SyncPhase, readonly SyncPhase[]>> = {
  idle: ['detecting'],
  detecting: ['scanning', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  scanning: ['comparing', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  comparing: ['planning', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  planning: ['validating', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  validating: ['snapshotting', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  snapshotting: ['merging', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  merging: ['uploading', 'downloading', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  uploading: ['verifying', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  downloading: ['verifying', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  verifying: ['committing', 'failed', 'cancelled', 'paused', 'retrying', 'conflict'],
  committing: [
    'completed',
    'partially_completed',
    'failed',
    'cancelled',
    'paused',
    'retrying',
    'conflict',
  ],
  // 终态：只能经新任务回到 detecting / recovering（计划 §6.3 末句）。
  completed: ['detecting', 'recovering'],
  partially_completed: ['detecting', 'recovering'],
  conflict: ['detecting', 'recovering'],
  cancelled: ['detecting', 'recovering'],
  // 失败态不是终态：唯一出边是 recovering（计划 §6.3 倒数第二句）。
  failed: ['recovering'],
  // 重试：回到失败前那一态（枚举全部主链进行中态）+ 进行中态共有的五个转移。
  retrying: [
    'detecting',
    'scanning',
    'comparing',
    'planning',
    'validating',
    'snapshotting',
    'merging',
    'uploading',
    'downloading',
    'verifying',
    'committing',
    'failed',
    'cancelled',
    'paused',
    'conflict',
  ],
  // 暂停：恢复到暂停前那一态（同 retrying 口径）+ 进行中态共有的五个转移。
  paused: [
    'detecting',
    'scanning',
    'comparing',
    'planning',
    'validating',
    'snapshotting',
    'merging',
    'uploading',
    'downloading',
    'verifying',
    'committing',
    'failed',
    'cancelled',
    'retrying',
    'conflict',
  ],
  // 恢复：回到 idle 或续跑态（主链 11 态）+ 进行中态共有的五个转移。
  recovering: [
    'idle',
    'detecting',
    'scanning',
    'comparing',
    'planning',
    'validating',
    'snapshotting',
    'merging',
    'uploading',
    'downloading',
    'verifying',
    'committing',
    'failed',
    'cancelled',
    'paused',
    'retrying',
    'conflict',
  ],
};

// ─────────────────────────────────────────────────────────────
// §6.4 持久化任务队列
// ─────────────────────────────────────────────────────────────

/**
 * 队列中的一条任务（元数据 ≤ 1 KB，不存 payload 二进制）。
 *
 * 落盘：`<DSH_HOME>/sync/v2/tasks.json` + `tasks.journal.jsonl` 追加写；
 * 写盘走「临时文件 + fsync + rename」原子替换。
 * 退避：`base 1s × 2^n`，`max 1h`，抖动 ±20%，`attempts >= 8 → dead`。
 */
export interface SyncTask {
  id: string;
  kind: 'sync' | 'push' | 'pull' | 'verify' | 'undo' | 'migrate';
  groupId: string;
  providerId?: string;
  priority: 0 | 1 | 2; // 0 最高
  idempotencyKey: string; // 去重锚：同 key 不重复入队
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'dead';
  attempts: number;
  nextAttemptAt?: string;
  createdAt: string;
  updatedAt: string;
  phase?: SyncPhase;
  /**
   * 逐对象进度。
   *
   * `done` 含**跳过的 in-sync 对象**（否则进度永远到不了 `total`）；`sectionId` 是这次事件属于
   * 哪个分区 —— 一条任务通常只跑一个分区，但队列允许将来把多个分区并进一条任务，
   * 而分区粒度的 `done/total` 各自从 0 起算，界面靠它区分「哪个分区的 3/10」，
   * 不靠它就会把两个分区的计数混成一条回跳的进度条。
   *
   * 可选：老记录（v2 首次落盘时无此字段）回放后仍是「整任务」语义，不得当成未知分区。
   */
  progress?: { done: number; total: number; sectionId?: SectionId };
  /**
   * 执行日志（滚动窗口，≤ 100 行）。
   *
   * 格式与导入页**逐字相同**（`ui/import-log.ts` 直接吃，不需要第二套解析器）：
   * `▶ <id>` 项开始 / `✓|⚠|✗ <id>` 收尾 / `–|⏭ <id>` 跳过 / `$ <cmd>` 命令 / 其它为说明文本。
   *
   * 只放非敏感文本（命令与操作名），**绝不放路径里的用户名、凭据或文件内容**；
   * 渲染前仍要过客户端的 `redact()`。终态保留，供事后查看。
   */
  log?: string[];
  error?: { kind: string; message: string; retryable: boolean };
  payload: unknown;
}

/** 持久化任务队列（实现进 `src/sync/v2/core/`）。 */
export interface TaskQueue {
  enqueue(task: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>): Promise<SyncTask>;
  /** 原子取最高优先级可用任务；可选过滤（如只领取本通道任务）。 */
  claim(filter?: (task: SyncTask) => boolean): Promise<SyncTask | null>;
  complete(id: string, result?: unknown): Promise<void>;
  fail(id: string, error: SyncTask['error']): Promise<void>; // 决定退避或 dead
  cancel(id: string): Promise<void>;
  list(filter?: { state?: SyncTask['state'] }): Promise<SyncTask[]>;
  recover(): Promise<void>; // 重启：running → queued
}

// ─────────────────────────────────────────────────────────────
// §6.5 合并
// ─────────────────────────────────────────────────────────────

/** 冲突原因（进 UI 与日志，不得自造新成员）。 */
export type MergeConflictReason =
  | 'both-modified-same-region'
  | 'delete-vs-modify'
  | 'both-renamed-differently'
  | 'type-changed'
  | 'unparseable'
  | 'binary-conflict';

/**
 * 合并结果。
 *
 * **硬规则**：`delete-vs-modify` 一律 `conflict`，不得自动选边；
 * 解析失败一律 `unmergeable`，绝不退化成「覆盖」；合并结果必须可解释（`strategy` 进 UI 与日志）。
 */
export type MergeOutcome =
  | { kind: 'merged'; bytes: Uint8Array; strategy: string }
  | { kind: 'conflict'; reason: MergeConflictReason; detail?: unknown }
  | { kind: 'deleted' }
  | { kind: 'unmergeable'; reason: MergeConflictReason };

/** 一条合并处理器（实现进 `src/sync/v2/core/handlers/`）。 */
export interface MergeHandler {
  readonly id: string; // 'json-deep' | 'yaml-structured' | 'text-3way' | 'binary' | 'unknown-safe'（.toml 走 text-3way）
  readonly priority: number; // 匹配顺序，高者先
  canHandle(path: ObjectPath, hint?: { mime?: string }): boolean;
  merge(input: {
    path: ObjectPath;
    base?: Uint8Array;
    local?: Uint8Array;
    remote?: Uint8Array;
  }): Promise<MergeOutcome>;
  /** 结构合并必须能回写为「保留原注释/顺序」的文本；做不到就返回 unmergeable 而不是改格式 */
}

// ─────────────────────────────────────────────────────────────
// §6.6 加密与撤销
// ─────────────────────────────────────────────────────────────

/** 加密对象的封装形态（每一对象一个 nonce）。 */
export interface SealedBlob {
  format: 'dcm-sync-sealed';
  formatVersion: 1;
  keyId: string;
  keyVersion: number;
  nonce: string; // base64，每对象唯一，绝不复用
  ciphertext: string;
  aad?: string;
}

/** 快照级信封加密（实现进 `src/sync/v2/security/`）。 */
export interface SnapshotCipher {
  seal(keyId: string, plaintext: Uint8Array, aad?: string): Promise<SealedBlob>;
  open(blob: SealedBlob): Promise<Uint8Array>; // 校验失败必须抛，不返回半截
}

/** 变更来源（同步对本机写入的动作）。 */
export type ChangeSource = 'local' | 'remote' | 'merge' | 'delete';

/** 变更账本的一条记录（seq 单调递增）。 */
export interface ChangeRecord {
  seq: number; // 单调
  txId: string;
  at: string;
  path: ObjectPath;
  beforeHash?: ContentHash;
  afterHash?: ContentHash;
  source: ChangeSource;
  /** 所属分区（新记录写入；旧记录缺省 = 未归属）。 */
  sectionId?: SectionId;
}

/**
 * 精确撤销：只回滚该 tx 触及的路径，且当前 hash 必须仍等于当时 afterHash。
 *
 * `expectedCurrentHash: null` = **if-none-exists**：要求该路径当前不存在。
 * 撤销一次「删除」需要它（重建被删对象），撤销一次「新建」也可用它表达幂等删除。
 */
export interface UndoPlan {
  txId: string;
  restores: { path: ObjectPath; expectedCurrentHash: ContentHash | null; bytes?: Uint8Array }[];
  deletions: { path: ObjectPath; expectedCurrentHash: ContentHash | null }[];
  /**
   * 不撤销的路径，交给用户裁决。
   * `not-recreatable` = 该事务删除了此文件，但撤销计划表达不了「重建」——
   * **撤不了，不是文件丢了**；`missing` 只用于「目标内容确实不在本地」。
   */
  skipped: {
    path: ObjectPath;
    reason: 'moved-on' | 'missing' | 'conflict' | 'not-recreatable';
  }[];
}
