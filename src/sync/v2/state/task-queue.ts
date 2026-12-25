/**
 * 同步 2.0 · 持久化任务队列（计划 §6.4；审计条目 R-10 / R-12 / R-14）。
 *
 * 为什么要有这个文件（v1 的病根）：R-10「重启即失忆」——队列与退避只活在内存里，
 * 桌面重开或 CLI 各跑一次就丢；R-12「跨进程状态互覆盖」——同一份队列被两个写者整份覆盖；
 * R-14「历史损坏拖垮整轮同步」——一份读不出/读半截的持久化文件把整轮同步打成失败。
 *
 * 落盘形态（与 §6.4 一致）：
 * - `<dir>/tasks.json`：压缩快照（`atomicWriteFile` 临时文件 + fsync + rename 原子替换）；
 * - `<dir>/tasks.journal.jsonl`：追加式事件账本，每行一条 `{seq, at, op, task}`；
 * - 加载顺序 = 先读快照、再回放 `seq > 快照 seq` 的账本行（last-wins），故「快照写失败但账本已落」
 *   仍然可重建；压缩阈值见 `TASK_JOURNAL_COMPACT_LINES`。
 *
 * 三道纪律：
 * 1. **单一写入者（本进程内）**：所有变更排进一条 promise 链，两笔写不交叠；跨进程互斥由
 *    注入的独立 queue lock（`state/queue-lock.ts`，T4A）承担，生产由 `queue-registry` 创建即接线。
 * 2. **损坏 ≠ 空**（R-03 同族）：`tasks.json` 结构不对、账本中间行解析不了 → 抛
 *    `TaskQueueError('queue-corrupt')`，绝不静默当空队列继续跑（那会把待办任务全部当成不存在）。
 *    账本**末尾**的半截行是崩溃残留，允许跳过（追加写只会截断最后一行）。
 * 3. **payload 白名单（计划 §11.3 裁决 2）**：明文可接受，因为队列只放**引用**不放内容——
 *    `tasks.json` / journal 里只允许出现 `TASK_PAYLOAD_ALLOWED_KEYS` 的元数据键（id / kind /
 *    objectPath / hash / attempts / 时间戳这类），值只能是标量。出现白名单外的键、二进制、
 *    嵌套结构、超长字符串一律 `TaskQueueError('payload-not-allowed')`，且错误里只写**违禁键名**、
 *    绝不回显值（与日志脱敏同口径）。**内容保护不在这一层**：分区内容字节只经
 *    `src/sync/v2/security/sealed-blob.ts` 加封后外置，队列任何情况下都不承接明文内容。
 *    元数据（除 payload）超过 1 KB 同样拒绝入队（§6.4）。
 * 4. **读侧只告警、不 fail-closed（W21 附件 a）**：历史记录若带白名单外的 payload 键，`open()`
 *    照常加载并在 journal 里追加一条 `warn` 事件（只写键名 / 违规类型，不写值），**不抛错**。
 *    理由：队列是明文历史，一条旧记录不该让整条队列打不开（R-14 同族口径：历史读失败不得
 *    拖垮整轮）；真正的拒绝发生在写入侧（第 3 条），新数据进不来。同一条告警按「任务 id +
 *    告警内容」去重，重启不会无限追加。
 * 5. **打开即自愈（BUG-09）**：`recover()` 原来只在单测里被调用，生产里崩溃残留的 `running`
 *    任务永远不会被重排队 —— `enqueue()` 见同 `idempotencyKey` 处于 `running` 就合并（保持
 *    `running`），`claim()` 只认 `queued` 恒回 `null`，该分区静默空转（`claimed: 0, idle`）。
 *    首次读盘（GLOBAL 空闲且无 active task）时自动回收一次。注入 `withRecoveryLock`
 *    （生产为 GLOBAL `SyncV2LockScope`）时回收在 GLOBAL → queue lock 内执行；未注入时
 *    按「调用方已持锁」口径直接回收（测试自足）。锁被别处持有时记 deferred、只读列表照常
 *    返回且零写盘，下一次 `claim()`/列表再试。
 *
 * 退避（§6.4）：`base 1s × 2^(attempts-1)`，封顶 1h，抖动 ±20%，`attempts >= 8 → dead`。
 * `attempts` 在 `claim()` 时自增（一次 claim 就是一次尝试），故首次失败等 1s，第二次 2s……
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWriteFile, syncFileHandle } from '../../../utils/atomic-write.ts';
import type { AtomicIo } from '../../../utils/atomic-write.ts';
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts';
import { isENOENT } from '../../../utils/guards.ts';
import type { SyncPhase, SyncTask, TaskQueue } from '../contracts.ts';

/** 快照文件 schema 标识（与 v1 的 `dsh-sync-state` 区分，避免误读）。 */
export const TASK_SNAPSHOT_SCHEMA = 'dsh-sync-tasks';

/** 快照文件格式版本。 */
export const TASK_SNAPSHOT_VERSION = 1;

/** 退避基数（§6.4：base 1s）。 */
export const TASK_BACKOFF_BASE_MS = 1_000;

/** 退避上限（§6.4：max 1h）。 */
export const TASK_BACKOFF_MAX_MS = 60 * 60 * 1_000;

/** 抖动比例（§6.4：±20%）。 */
export const TASK_BACKOFF_JITTER_RATIO = 0.2;

/** 达到该尝试次数后失败即 `dead`（§6.4：attempts >= 8 → dead，保留给 UI 重试）。 */
export const TASK_MAX_ATTEMPTS = 8;

/** 单条任务元数据上限（§6.4：≤ 1 KB，不含 payload）。 */
export const TASK_METADATA_MAX_BYTES = 1_024;

/**
 * payload 允许出现的键（计划 §11.3 裁决 2 的白名单）。
 *
 * 存在的理由：队列是**明文**（`tasks.json` + journal），所以进队列的只能是「指向内容的引用」，
 * 不能是内容本身。白名单 = 「这条任务要动哪个对象、叫什么、多大、第几次尝试、何时」——
 * 这些字段让任务在崩溃后可重建，同时不含任何分区字节。
 *
 * 逐键含义（多一个键就要能说出它为什么不是内容是元数据）：
 * - `id` / `groupId` / `providerId` / `snapshotId` / `sectionId`：标识符，只说明身份；
 * - `kind`：任务种类（与 `SyncTask.kind` 同义，便于账本行自解释）；
 * - `objectPath` / `hash` / `size` / `seq`：远端对象引用（路径、内容哈希、体积、序号）；
 * - `attempts`：重试次数（与任务字段冗余，便于跨重启对照）；
 * - `createdAt` / `updatedAt` / `at`：时间戳；
 * - `trigger`：触发源（`manual` / `timer` / `startup` / …）。它出现在这里是因为
 *   `coordinator/sync-group.ts` 的 `taskDraft()` 把它写进 payload；**值必须过
 *   `TASK_TRIGGER_PATTERN` 收形**（小写字母数字连字符、3–24 字符），不是任意字符串放行——
 *   白名单的判据是「元数据」，一个 8 KB 的自由文本塞进 `trigger` 同样是内容。权威枚举在
 *   `src/sync/v2/coordinator/types.ts` 的 `TriggerSource`；这里**不 import 它**（`state/`
 *   不得反向依赖 `coordinator/`，否则队列又会拖上编排层），形状校验是这一侧的独立底线。
 *
 * 明确**不在**白名单里的（来了就 `payload-not-allowed`）：`sections` / `content` / `base64` /
 * `bytes` / `data` 这类会带内容或聚合结构的键。需要动多个分区时**一个任务只带一个 `sectionId`**，
 * 由调用方拆成多条任务——这既符合白名单，也让账本粒度与恢复粒度一致。
 */
export const TASK_PAYLOAD_ALLOWED_KEYS: readonly string[] = [
  'id',
  'kind',
  'groupId',
  'providerId',
  'snapshotId',
  'sectionId',
  'trigger',
  'direction',
  'channel',
  'objectPath',
  'hash',
  'size',
  'seq',
  'attempts',
  'createdAt',
  'updatedAt',
  'at',
];

/**
 * payload 里单个字符串值的长度上限。
 *
 * 定 512 的理由：白名单键的取值最长是 `objectPath`（深目录 + 长文件名也很少破千），而 512 已经
 * 远小于任何有意义的**内容**分片；超限说明调用方把内容塞进了元数据字段（典型是把文件正文塞进
 * `id`）。这里按字符数计（`String.length`），不按字节——元数据字段的语义是「标识」而非「数据」，
 * 字符口径已足够拦下内容。
 */
export const TASK_PAYLOAD_MAX_STRING_LENGTH = 512;

/**
 * `trigger` 值的形状（D-1：`sync-group.ts` 的 `taskDraft()` 把触发源写进 payload，白名单原来没有它，
 * 于是**每一次**真实入队都会被自己的白名单拒掉）。
 *
 * 收形而不是放行任意字符串的理由：`trigger` 是**枚举身份**，不是自由文本。权威枚举在
 * `coordinator/types.ts` 的 `TriggerSource`（manual / timer / startup / remote-change /
 * local-change / network-recovery / resume，最长 16 字符）；这里按「小写字母开头、小写字母数字
 * 连字符、总长 3–24」判，既覆盖全部枚举值，也给未来加触发源留余量，同时把「把 8 KB 文本塞进
 * trigger」这类内容搬运在最外一层拦下。`state/` 不 import `coordinator/`，所以形状是独立判据，
 * 不跟枚举同源漂移——枚举新增一个不合形状的值时，这一侧会当场拒而不是静默放进明文队列。
 */
export const TASK_TRIGGER_PATTERN = /^[a-z][a-z0-9-]{2,23}$/;

/** `trigger` 形状违规的提示（ASCII，不含值）。 */
const TRIGGER_SHAPE_VIOLATION =
  "'trigger' must match /^[a-z][a-z0-9-]{2,23}$/ (see TriggerSource in coordinator/types.ts)";

/** `direction` 枚举白名单（与 `SyncDirection` 同源，只放三档，不回显违禁值）。 */
const TASK_DIRECTION_VALUES = new Set(['pull', 'push', 'bidirectional']);
const DIRECTION_SHAPE_VIOLATION =
  "'direction' must be one of pull | push | bidirectional (see SyncDirection in coordinator/types.ts)";

const TASK_PAYLOAD_KEY_SET: ReadonlySet<string> = new Set(TASK_PAYLOAD_ALLOWED_KEYS);

/** 账本压缩阈值：超过该行数就把账本清空（快照已是权威，清空即压缩）。 */
export const TASK_JOURNAL_COMPACT_LINES = 1_000;

/**
 * 任务日志窗口（`SyncTask.log`）：只留最后 N 行，超出丢最旧。
 *
 * 为什么是滚动窗口而不是全量：日志是**观测**，不是权威状态；任务可能写上万对象，
 * 全量存会把 tasks.json 撑成内容库（§6.4 明说队列只存 ≤1 KB 元数据）。
 */
export const TASK_LOG_MAX_LINES = 100;

/** 进度观测每写多少条账本才落一次快照（进度是高频事件，逐条重写整份快照代价过高）。 */
export const TASK_PROGRESS_SNAPSHOT_EVERY = 25;

/** 快照文件名。 */
export const TASK_SNAPSHOT_FILE = 'tasks.json';

/** 追加式账本文件名。 */
export const TASK_JOURNAL_FILE = 'tasks.journal.jsonl';

/** 队列错误码（`TaskQueueError.code`）。 */
export type TaskQueueErrorCode =
  | 'queue-corrupt'
  | 'task-not-found'
  | 'task-state'
  | 'metadata-too-large'
  | 'payload-not-allowed'
  | 'idempotency-conflict';

/** 队列的显式失败：带机器可读 code，调用方不必解析 message。 */
export class TaskQueueError extends Error {
  readonly code: TaskQueueErrorCode;

  constructor(code: TaskQueueErrorCode, message: string) {
    super(message);
    this.name = 'TaskQueueError';
    this.code = code;
  }
}

/**
 * 队列层取消请求结论。形状与 §3.4 `CancelDecision` 逐项一致；不在 state/ 反向 import
 * repair-contracts（它 type-only import 了本文件，反向会形成架构循环）。
 */
export type TaskQueueCancelDecision =
  | { readonly kind: 'not-found'; readonly taskId: string }
  | { readonly kind: 'cancel-recorded'; readonly taskId: string; readonly state: 'queued' | 'cancelled' }
  | { readonly kind: 'abort-signalled'; readonly taskId: string }
  | { readonly kind: 'cancel-requested'; readonly taskId: string }
  | { readonly kind: 'too-late'; readonly taskId: string; readonly phase: 'committing' }
  | { readonly kind: 'terminal'; readonly taskId: string; readonly state: SyncTask['state'] };

/** `settle` 的落定结果（形状与 repair-contracts 的 TaskOutcome/TaskSettlement 结构一致）。 */
export type TaskQueueOutcome =
  | { readonly kind: 'succeeded' }
  | { readonly kind: 'failed'; readonly error: SyncTask['error'] }
  | { readonly kind: 'cancelled' };

export interface TaskQueueSettlement {
  readonly taskId: string;
  readonly changed: boolean;
  readonly state: SyncTask['state'] | 'missing';
}

/**
 * 持久化任务记录：`SyncTask` 的冻结字段 + 运行锚点。
 *
 * 为什么锚点不写进 `contracts.ts`：`contracts.ts` 已冻结（提交 fd0e5768），`SyncTask` 的字段集
 * 是跨 WS 接口，不得为 WS-A 的实现细节加字段。锚点是**持久化实现**的一部分，由本文件持有；
 * fsm 的 `RunAnchors` 刻意用最小结构类型，两者靠结构兼容对接。
 */
export interface PersistedSyncTask extends SyncTask {
  /** 进入失败的时刻（ISO-8601）；`retrying` 续跑与 `recovering` 取消闸门的依据 */
  failedAt?: string;
  /** 失败发生时所处阶段（供 `canCancelFromRecovering` 判定是否进过提交阶段） */
  failedPhase?: SyncPhase;
  /** 暂停时刻（ISO-8601）；由编排层在进入 `paused` 时写入 */
  pausedAt?: string;
  /** 失败/暂停前所处的主链阶段（`retrying`/`paused` 的续跑目标） */
  resumePhase?: SyncPhase;
  /** 最近一次 claim 的时刻（诊断用，不参与调度） */
  claimedAt?: string;
  /**
   * 跨进程/非当前 active 任务的取消请求标记（T4B）。
   * 只对 `running` 有意义：owner 在对象边界/提交边界前消费并落 `cancelled`；
   * 终态记录保留该字段仅作历史证据，不再影响状态。
   */
  cancelRequestedAt?: string;
}

/** 退避策略（可注入，便于测边界；缺省即 §6.4 的取值）。 */
export interface TaskBackoffPolicy {
  readonly baseMs: number;
  readonly maxMs: number;
  readonly jitterRatio: number;
  readonly maxAttempts: number;
}

/**
 * 首开崩溃回收的守卫（BUG-09）：包住一次 `recoverLocked()`。
 *
 * 生产注入的是 `runWithMutationLock` 端口（`engine/queue-registry.ts` 组装）；测试可直接给直通。
 * **未注入 = 无锁环境（测试）**：仍会回收（机制自足），锁由调用方持有；生产注入 GLOBAL
 * `SyncV2LockScope`，覆盖 `GET /tasks` 这类不在门内的首开。
 */
export type RecoveryLockGuard = <T>(run: () => Promise<T>) => Promise<T>;

/** 队列构造参数。 */
export interface TaskQueueOptions {
  /** 落盘目录（生产为 `<DSH_HOME>/sync/v2`，测试为临时目录） */
  readonly dir: string;
  /** 时钟（毫秒）；测试注入以验证退避边界 */
  readonly now?: () => number;
  /** 抖动源，返回 [0,1)；缺省 `Math.random`。测试注入 0.5 得到零抖动 */
  readonly random?: () => number;
  /** 退避策略覆盖 */
  readonly backoff?: Partial<TaskBackoffPolicy>;
  /** 首开回收守卫（GLOBAL，见 `RecoveryLockGuard`）；缺省按「调用方已持锁」直接回收 */
  readonly withRecoveryLock?: RecoveryLockGuard;
  /** 独立跨进程 queue lock 守卫（T4A）；缺省按「调用方已持锁」直接写盘 */
  readonly withWriteLock?: RecoveryLockGuard;
  /**
   * 可选原子写 io 覆盖（测试故障注入用；缺省真实 fs）。
   *
   * 只作用于队列的两处原子写：快照 `tasks.json` 与 journal 压缩。它对应
   * `atomicWriteFile` 既有的可注入 `io` 设计，生产不传即走真实文件系统。
   */
  readonly atomicIo?: AtomicIo;
}

type JournalOp =
  | 'enqueue'
  | 'merge'
  | 'claim'
  | 'complete'
  | 'fail'
  | 'cancel'
  | 'cancel-request'
  | 'recover'
  | 'pause'
  // 进度/日志：running 任务的观测增量（不是状态变更，回放时按 task 内容直接覆盖）。
  | 'progress'
  // 读侧告警：账本里的一条观测，不是状态变更（回放时跳过 task 应用，见 `ensureLoaded`）。
  | 'warn';

interface JournalEntry {
  readonly seq: number;
  readonly at: string;
  readonly op: JournalOp;
  readonly task: PersistedSyncTask;
  /** 只有 `op === 'warn'` 使用：ASCII 告警摘要（键名 / 违规类型），绝不带取值。 */
  readonly note?: string;
}

interface SnapshotFile {
  readonly schema: typeof TASK_SNAPSHOT_SCHEMA;
  readonly schemaVersion: typeof TASK_SNAPSHOT_VERSION;
  readonly seq: number;
  readonly updatedAt: string;
  readonly tasks: readonly PersistedSyncTask[];
}

const TASK_STATES: readonly SyncTask['state'][] = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'dead',
];

const TASK_KINDS: readonly SyncTask['kind'][] = ['sync', 'push', 'pull', 'verify', 'undo', 'migrate'];

const DEFAULT_POLICY: TaskBackoffPolicy = {
  baseMs: TASK_BACKOFF_BASE_MS,
  maxMs: TASK_BACKOFF_MAX_MS,
  jitterRatio: TASK_BACKOFF_JITTER_RATIO,
  maxAttempts: TASK_MAX_ATTEMPTS,
};

/** 两份持久化文件的轻量指纹（见 `readDiskStamp`）。 */
interface DiskStamp {
  readonly snapshot: string;
  readonly journal: string;
}

/** 一次提交/进度写的回滚锚点（T10：失败时内存与盘面一起回到提交前）。 */
interface TransactionRollback {
  readonly previousTasks: Map<string, PersistedSyncTask | undefined>;
  readonly seqBefore: number;
  readonly journalLinesBefore: number;
  readonly journalSizeBefore: number;
}

/** 持久化任务队列（§6.4 `TaskQueue` 的实现）。 */
export class PersistentTaskQueue implements TaskQueue {
  private readonly dir: string;
  private readonly snapshotPath: string;
  private readonly journalPath: string;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly policy: TaskBackoffPolicy;
  private readonly atomicIo: AtomicIo | undefined;

  private readonly tasks = new Map<string, PersistedSyncTask>();
  private seq = 0;
  private journalLines = 0;
  /** 已载入/已落盘那一刻两份文件的大小与时间戳；写锁路径据此跳过「盘面没变」的全量回放。 */
  private loadedStamp: DiskStamp | undefined;
  /** 进度观测自上次快照以来的条数（见 `TASK_PROGRESS_SNAPSHOT_EVERY`）。 */
  private progressWritesSinceSnapshot = 0;
  private loaded = false;
  private chain: Promise<unknown> = Promise.resolve();
  /** 首开回收守卫（可后置注入，见 `attachRecoveryLock`）；undefined = 无锁环境。 */
  private withRecoveryLock: RecoveryLockGuard | undefined;
  /** BUG-20：队列写操作跨进程锁守卫（可后置注入，见 `attachWriteLock`）。 */
  private withWriteLock: RecoveryLockGuard | undefined;
  /** 本实例已 claim、尚未落终态的活动任务（recovery 仅在无 active task 时执行）。 */
  private readonly activeTaskIds = new Set<string>();
  /** 首开回收是否已了结（成功或确认无残留）；false 时每次 `claim()` 都会重试。 */
  private recoverySettled = false;
  /** 最近一次回收被推迟的原因（`null` = 没推迟）；诊断面，测试也按它断言。 */
  private recoveryDeferred: string | null = null;
  /** 读到的历史告警键（任务 id + 告警内容），避免同一条告警重启后反复追加。 */
  private warnedNotes: Set<string> = new Set();

  constructor(opts: TaskQueueOptions) {
    this.dir = opts.dir;
    this.snapshotPath = path.join(this.dir, TASK_SNAPSHOT_FILE);
    this.journalPath = path.join(this.dir, TASK_JOURNAL_FILE);
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.policy = { ...DEFAULT_POLICY, ...(opts.backoff ?? {}) };
    this.withRecoveryLock = opts.withRecoveryLock;
    this.withWriteLock = opts.withWriteLock;
    this.atomicIo = opts.atomicIo;
  }

  /**
   * 注入/更新首开回收守卫（BUG-09）。
   *
   * 为什么允许后置：`assemble` 在 boot 期就 `getSyncV2Queue(syncDir)` 建了实例，
   * 那时 `host.mutationLock` 还没赋值（`index.ts` 锁在更后面才创建）；真正的端口是
   * `runtime` 首轮跑之前才拿得到的。后置注入让同一个实例在拿到锁之后补上守卫，
   * 不必为了一个端口把队列拆成两代实例（那会让「一条任务只被跑一次」失效）。
   */
  attachRecoveryLock(guard: RecoveryLockGuard): void {
    this.withRecoveryLock = guard;
  }

  /** 注入/更新队列写操作跨进程锁守卫（BUG-20）。 */
  attachWriteLock(guard: RecoveryLockGuard): void {
    this.withWriteLock = guard;
  }

  /** 诊断：上一次首开回收被推迟的原因（`null` = 未推迟过）。 */
  get lastRecoveryDeferral(): string | null {
    return this.recoveryDeferred;
  }

  async enqueue(task: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>): Promise<SyncTask> {
    return this.serialWrite(() => this.enqueueLocked(task));
  }

  async claim(filter?: (task: SyncTask) => boolean): Promise<SyncTask | null> {
    return this.serialWrite(() => this.claimLocked(filter), { recover: true });
  }

  async complete(id: string, result?: unknown): Promise<void> {
    // `result` 不入队列记录：任务结果由编排层落自己的账本（§6.4 明确队列只存 ≤1 KB 元数据）
    void result;
    await this.serialWrite(() => this.completeLocked(id));
  }

  async fail(id: string, error: SyncTask['error']): Promise<void> {
    await this.serialWrite(() => this.failLocked(id, error));
  }

  async cancel(id: string): Promise<void> {
    await this.serialWrite(() => this.cancelLocked(id));
  }

  /**
   * 幂等落定（T5 / §2.6）：
   * - 未知 id → `{changed:false, state:'missing'}`，绝不抛异常（延迟结算逐个清理不能互相打断）；
   * - 已是同一种终态 → `{changed:false}`（不写第二条 journal）；
   * - 已是另一种终态 → 先到者胜：不改终态、不写 journal，只记一条告警（settle-race）；
   * - running / queued → 按 outcome 落终态或失败退避，写一条 journal。
   */
  async settle(taskId: string, outcome: TaskQueueOutcome): Promise<TaskQueueSettlement> {
    // 薄包装在既有可观测写入口（cancel/complete/fail）之上做幂等判定：
    // - 未知任务不抛（cleaning 隔离不能因一条已消失任务中断）；
    // - 同终态重复 settle 不再写第二条 journal；异终态先到者胜，只告警不回写；
    // - 通过公开入口委托，保持测试可注入的清理失败（queue.cancel 抛错）可见。
    if (outcome.kind === 'cancelled') {
      const snapshot = await this.peek(taskId);
      if (snapshot === null) return { taskId, changed: false, state: 'missing' };
      if (isTerminalState(snapshot.state)) {
        if (snapshot.state !== 'cancelled') {
          console.warn(`settle-race: task ${taskId} already terminal ${snapshot.state}, ignored ${outcome.kind}`);
        }
        return { taskId, changed: false, state: snapshot.state };
      }
      await this.cancel(taskId);
      return { taskId, changed: true, state: 'cancelled' };
    }
    // 成功/失败直接走公开终态入口：终态重复、queued 不可终态或未知任务由入口的
    // task-state / task-not-found 表达，再在 catch 中映射为幂等结果 —— 不在成功路径上
    // 先做一次 peek，避免额外的整队重载/盘面校验（进度等最新内存态必须保留）。
    try {
      if (outcome.kind === 'succeeded') {
        await this.complete(taskId);
      } else {
        await this.fail(taskId, outcome.error);
      }
    } catch (error) {
      if (error instanceof TaskQueueError && error.code === 'task-not-found') {
        return { taskId, changed: false, state: 'missing' };
      }
      if (error instanceof TaskQueueError && error.code === 'task-state') {
        const latest = await this.peek(taskId);
        if (latest === null) return { taskId, changed: false, state: 'missing' };
        if (isTerminalState(latest.state)) {
          const sameTerminal = outcome.kind === 'succeeded'
            ? latest.state === 'succeeded'
            : latest.state === 'failed' || latest.state === 'dead';
          if (!sameTerminal) {
            console.warn(`settle-race: task ${taskId} already terminal ${latest.state}, ignored ${outcome.kind}`);
          }
        }
        return { taskId, changed: false, state: latest.state };
      }
      throw error;
    }
    const latest = await this.peek(taskId);
    return { taskId, changed: true, state: latest?.state ?? 'missing' };
  }

  /**
   * 队列层取消请求（T4B `requestCancel` 的持久化语义，不含进程内 AbortSignal）：
   * - 不存在 → `not-found`，不写盘；
   * - 终态 → `terminal`，幂等无写入；
   * - queued（含 paused）→ 直接落 `cancelled`；
   * - running → 只写 `cancelRequestedAt`（幂等；已有不刷新），由持 GLOBAL 的 owner 在
   *   下一对象边界/提交边界前消费，绝不在这里把别的进程的 running 改终态。
   */
  async requestCancel(taskId: string): Promise<TaskQueueCancelDecision> {
    return await this.serialWrite(() => this.requestCancelLocked(taskId));
  }

  /** 跨进程取消检查点：从盘面刷新后返回该 running 任务是否已有取消请求。 */
  async isCancelRequested(taskId: string): Promise<boolean> {
    return await this.serial(async () => {
      await this.ensureLoadedWithRecovery({ recover: false });
      await this.reloadIfDiskChanged();
      const task = this.tasks.get(taskId);
      return task?.state === 'running' && task.cancelRequestedAt !== undefined;
    });
  }

  /**
   * 显式重载队列（S-09）：丢弃内存态并从盘面重读，再按 recovery 口径尝试回收残留 running。
   * 生产注入 GLOBAL 守卫时回收在 GLOBAL 内；拿不到锁只记 deferred、只读数据照常可用。
   */
  async reload(): Promise<void> {
    await this.serial(async () => {
      await this.withQueueLock(async () => {
        this.invalidateLoaded();
        await this.ensureLoaded();
      });
      await this.ensureLoadedWithRecovery({ recover: true, force: true });
    });
  }

  /**
   * 报告运行中任务的进度与日志**增量**。
   *
   * 语义要点：
   * - `log` 只收**新增行**（队列侧追加并按 `TASK_LOG_MAX_LINES` 截断）。累计数组会在
   *   重启回放后翻倍，增量才是幂等形状；
   * - 只有 `running` 任务接受进度：终态任务再报就是竞态（complete/fail 已落账），静默忽略；
   * - 账本先行，快照按 `TASK_PROGRESS_SNAPSHOT_EVERY` 节流：每个对象都重写整份快照不可接受。
   */
  async reportProgress(
    id: string,
    patch: {
      readonly progress?: SyncTask['progress'];
      readonly log?: readonly string[];
      readonly phase?: SyncTask['phase'];
    },
  ): Promise<void> {
    await this.serialWrite(() => this.reportProgressLocked(id, patch));
  }

  /**
   * 暂停 / 恢复一个**排队中**的任务（端口 `setPaused` 落到这里）。
   *
   * 为什么不用 `state: 'paused'`：`SyncTask.state` 是 `contracts.ts` 冻结的六值联合（无 `paused`），
   * 暂停是「排队中但不许被 claim」的标记，落 `pausedAt` 锚点最省语义 —— 状态仍是 `queued`，
   * 恢复时清锚点即回到可调度。非 `queued` 态（`running` / 终态）暂停无意义且会与在飞执行打架，
   * 故显式报 `task-state`，绝不静默成功。
   */
  async setPaused(id: string, paused: boolean): Promise<void> {
    await this.serialWrite(() => this.setPausedLocked(id, paused));
  }

  async list(filter?: { state?: SyncTask['state'] }): Promise<SyncTask[]> {
    return this.serial(async () => {
      await this.ensureLoadedWithRecovery({ recover: true });
      const state = filter?.state;
      const rows = [...this.tasks.values()].filter((task) => state === undefined || task.state === state);
      return rows.sort(compareTasks).map(cloneTask);
    });
  }

  async recover(): Promise<void> {
    await this.serial(async () => {
      await this.ensureLoadedWithRecovery({ recover: true, force: true });
    });
  }

  /** `list()` 的带锚点版本（`SyncTask` 冻结字段里没有 `failedAt`，编排层需要它做续跑判定）。 */
  async get(id: string): Promise<PersistedSyncTask | null> {
    return this.serial(async () => {
      await this.ensureLoadedWithRecovery({ recover: true });
      const task = this.tasks.get(id);
      return task === undefined ? null : cloneTask(task);
    });
  }

  /** 只读查看（不触发 recovery 写路径；控制动作判定「不存在/终态」用）。 */
  async peek(id: string): Promise<PersistedSyncTask | null> {
    return await this.serial(async () => {
      await this.ensureLoadedWithRecovery({ recover: false });
      await this.reloadIfDiskChanged();
      const task = this.tasks.get(id);
      return task === undefined ? null : cloneTask(task);
    });
  }

  // ── 串行链 ────────────────────────────────────────────────

  private serial<T>(op: () => Promise<T>): Promise<T> {
    const run = this.chain.then(op, op);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.withWriteLock === undefined) return await fn();
    return await this.withWriteLock(fn);
  }

  private serialWrite<T>(op: () => Promise<T>, options: { readonly recover?: boolean } = {}): Promise<T> {
    return this.serial(async () => {
      await this.ensureLoadedWithRecovery({ recover: options.recover === true });
      return await this.withQueueLock(async () => {
        // BUG-27：跨进程持锁写前必须从盘面刷新快照与账本，防止多进程各自缓存旧内存态互相覆盖（lost update）。
        // PERF：只有盘面真的变了才重读；旧实现每次写（含每 400ms 的进度）都重放整份账本，
        // 47 MB 账本一次回放 ~0.7 s，2074 对象的 skills 分区因此从秒级涨到分钟级。
        if (this.withWriteLock !== undefined && this.loaded && await this.diskChangedSinceLoad()) {
          this.invalidateLoaded();
        }
        const result = await op();
        await this.refreshStamp();
        return result;
      });
    });
  }

  /** 丢弃内存态，下一次 `ensureLoaded()` 从盘面重建。 */
  private invalidateLoaded(): void {
    this.loaded = false;
    this.tasks.clear();
    this.seq = 0;
    this.journalLines = 0;
    this.warnedNotes.clear();
    this.loadedStamp = undefined;
    // S-09：重载后必须重新评估崩溃残留，否则新出现的 running 永不回收。
    this.recoverySettled = false;
    this.recoveryDeferred = null;
  }

  /** 两份文件的轻量指纹（size + mtime + ctime）：跨进程写入必然改变至少一项。 */
  private async readDiskStamp(): Promise<DiskStamp> {
    const one = async (file: string): Promise<string> => {
      try {
        const info = await fs.stat(file);
        return `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
      } catch (error) {
        if (isENOENT(error)) return 'missing';
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : 'unknown';
        return `error:${code}`;
      }
    };
    const [snapshot, journal] = await Promise.all([one(this.snapshotPath), one(this.journalPath)]);
    return { snapshot, journal };
  }

  private async diskChangedSinceLoad(): Promise<boolean> {
    if (this.loadedStamp === undefined) return true;
    const current = await this.readDiskStamp();
    return current.snapshot !== this.loadedStamp.snapshot || current.journal !== this.loadedStamp.journal;
  }

  private async refreshStamp(): Promise<void> {
    this.loadedStamp = await this.readDiskStamp();
  }

  // ── 入队 / 去重合并 ────────────────────────────────────────

  private async enqueueLocked(
    input: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>,
  ): Promise<PersistedSyncTask> {
    await this.ensureLoaded();
    assertMetadataSize(input);
    assertPayloadWhitelisted(input.payload);

    const nowMs = this.now();
    const nowIso = toIso(nowMs);

    const existing = [...this.tasks.values()].find(
      (task) => task.idempotencyKey === input.idempotencyKey && (task.state === 'queued' || task.state === 'running'),
    );

    if (existing !== undefined) {
      // 去重合并只认「同 key 同 kind 同 group」：三者任一不同即调用方把不同的活塞进了同一个 key，
      // 静默合并会把两个任务的目标搅在一起，故显式拒绝（宁可炸也不猜）。
      if (existing.kind !== input.kind || existing.groupId !== input.groupId) {
        throw new TaskQueueError(
          'idempotency-conflict',
          `idempotencyKey ${input.idempotencyKey} already used by kind=${existing.kind} groupId=${existing.groupId}`,
        );
      }
      // 四态合并规则（T5 / §2.6）：
      // 1. running：绝不改 payload/state/attempts，原样返回（幂等）；
      // 2. queued 可调度：合并 priority=min / payload 取新，其余保留；
      // 3. queued 被暂停或未到退避：auto 不合并、不改标记（返回原任务）；
      //    manual 清 pausedAt/nextAttemptAt 后合并（显式点击不被暂停/退避吞掉，REPRO-3）；
      // 4. 终态/不存在：走下面的新建。
      if (existing.state === 'running') {
        return cloneTask(existing);
      }
      const paused = existing.pausedAt !== undefined;
      const notDue = existing.nextAttemptAt !== undefined && !isDue(existing, nowMs);
      const schedulable = !paused && !notDue;
      const manualIntent = triggerClassOfPayload(input.payload) === 'manual';
      if (!schedulable && !manualIntent) {
        return cloneTask(existing);
      }
      const cleared = schedulable
        ? existing
        : (() => {
            const { pausedAt: _pausedAt, nextAttemptAt: _nextAttemptAt, ...rest } = existing;
            return rest as PersistedSyncTask;
          })();
      const merged: PersistedSyncTask = {
        ...cleared,
        priority: minPriority(existing.priority, input.priority),
        providerId: input.providerId ?? existing.providerId,
        payload: input.payload,
        phase: input.phase ?? existing.phase,
        updatedAt: nowIso,
      };
      await this.commit('merge', merged);
      return cloneTask(merged);
    }

    const created: PersistedSyncTask = {
      ...input,
      id: crypto.randomUUID(),
      state: 'queued',
      attempts: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.commit('enqueue', created);
    return cloneTask(created);
  }

  // ── claim / complete / fail / cancel / recover ────────────

  private async claimLocked(filter?: (task: SyncTask) => boolean): Promise<PersistedSyncTask | null> {
    await this.ensureLoaded();
    const nowMs = this.now();
    const candidates = [...this.tasks.values()].filter(
      (task) => task.state === 'queued' && task.pausedAt === undefined && isDue(task, nowMs)
        && (filter === undefined || filter(task)),
    );
    candidates.sort(compareTasks);
    const picked = candidates[0];
    if (picked === undefined) return null;

    const claimed: PersistedSyncTask = {
      ...picked,
      state: 'running',
      attempts: picked.attempts + 1,
      claimedAt: toIso(nowMs),
      updatedAt: toIso(nowMs),
    };
    delete claimed.nextAttemptAt;
    await this.commit('claim', claimed);
    this.activeTaskIds.add(claimed.id);
    return cloneTask(claimed);
  }

  private async completeLocked(id: string): Promise<void> {
    await this.ensureLoaded();
    const task = this.mustGet(id);
    if (task.state !== 'running') {
      throw new TaskQueueError('task-state', `cannot complete task ${id} in state ${task.state}`);
    }
    const done: PersistedSyncTask = { ...task, state: 'succeeded', updatedAt: toIso(this.now()) };
    delete done.nextAttemptAt;
    await this.commit('complete', done);
    this.activeTaskIds.delete(id);
  }

  private async failLocked(id: string, error: SyncTask['error']): Promise<void> {
    await this.ensureLoaded();
    const task = this.mustGet(id);
    if (task.state !== 'running') {
      throw new TaskQueueError('task-state', `cannot fail task ${id} in state ${task.state}`);
    }
    const failed = this.failedTaskOf(task, error);
    await this.commit('fail', failed);
    this.activeTaskIds.delete(id);
  }

  private failedTaskOf(task: PersistedSyncTask, error: SyncTask['error']): PersistedSyncTask {
    const nowMs = this.now();
    const nowIso = toIso(nowMs);
    const failed: PersistedSyncTask = {
      ...task,
      error,
      // 运行锚点：失败时刻 + 失败时所处阶段。recovering 期能否取消（canCancelFromRecovering）
      // 与 retrying 能否直达续跑目标（planResume）都靠这两项，故在这里落，不留给调用方补。
      failedAt: nowIso,
      updatedAt: nowIso,
    };
    if (task.phase !== undefined) failed.failedPhase = task.phase;
    delete failed.claimedAt;

    if (error === undefined || error.retryable === false) {
      failed.state = 'failed';
      delete failed.nextAttemptAt;
    } else if (task.attempts >= this.policy.maxAttempts) {
      failed.state = 'dead';
      delete failed.nextAttemptAt;
    } else {
      failed.state = 'queued';
      failed.nextAttemptAt = toIso(nowMs + this.computeBackoffMs(task.attempts));
    }
    return failed;
  }

  private async reportProgressLocked(
    id: string,
    patch: {
      readonly progress?: SyncTask['progress'];
      readonly log?: readonly string[];
      readonly phase?: SyncTask['phase'];
    },
  ): Promise<void> {
    await this.ensureLoaded();
    const task = this.tasks.get(id);
    // 只有 running 接受观测：终态再报就是竞态（complete/fail 已落账），静默忽略而不是抛。
    if (task === undefined || task.state !== 'running') return;

    const next: PersistedSyncTask = { ...task, updatedAt: toIso(this.now()) };
    if (patch.progress !== undefined) next.progress = { ...patch.progress };
    if (patch.phase !== undefined) next.phase = patch.phase;
    const incoming = patch.log ?? [];
    if (incoming.length > 0) {
      const merged = [...(task.log ?? []), ...incoming];
      next.log = merged.length <= TASK_LOG_MAX_LINES ? merged : merged.slice(merged.length - TASK_LOG_MAX_LINES);
    }
    // T10：进度写同样先落可回放账本、再写快照；任一步失败都回滚内存与该条账本行，
    // 不让「调用方收到异常但内存已变」发生。
    const rollback = await this.captureRollback([next]);
    const progressBefore = this.progressWritesSinceSnapshot;
    const shouldSnapshot = progressBefore + 1 >= TASK_PROGRESS_SNAPSHOT_EVERY;
    try {
      await this.appendJournal('progress', next);
      this.tasks.set(id, next);
      if (shouldSnapshot) {
        this.progressWritesSinceSnapshot = 0;
        await this.writeSnapshotFile();
      } else {
        this.progressWritesSinceSnapshot = progressBefore + 1;
      }
    } catch (error) {
      this.progressWritesSinceSnapshot = progressBefore;
      await this.rollbackTransaction(rollback);
      throw error;
    }
    if (shouldSnapshot) await this.maybeCompactJournal();
  }

  private async cancelLocked(id: string): Promise<void> {
    await this.ensureLoaded();
    const task = this.mustGet(id);
    // 已落定的任务不回退：succeeded/cancelled/dead 再取消是空操作（也不写账本，免造无变更事件）。
    if (task.state === 'succeeded' || task.state === 'cancelled' || task.state === 'dead') return;
    const cancelled: PersistedSyncTask = { ...task, state: 'cancelled', updatedAt: toIso(this.now()) };
    delete cancelled.nextAttemptAt;
    delete cancelled.claimedAt;
    await this.commit('cancel', cancelled);
    this.activeTaskIds.delete(id);
  }

  private async requestCancelLocked(id: string): Promise<TaskQueueCancelDecision> {
    await this.ensureLoaded();
    const task = this.tasks.get(id);
    if (task === undefined) return { kind: 'not-found', taskId: id };
    if (task.state === 'succeeded' || task.state === 'cancelled' || task.state === 'failed' || task.state === 'dead') {
      return { kind: 'terminal', taskId: id, state: task.state };
    }
    if (task.state === 'queued') {
      const cancelled: PersistedSyncTask = { ...task, state: 'cancelled', updatedAt: toIso(this.now()) };
      delete cancelled.nextAttemptAt;
      delete cancelled.claimedAt;
      await this.commit('cancel', cancelled);
      this.activeTaskIds.delete(id);
      return { kind: 'cancel-recorded', taskId: id, state: 'cancelled' };
    }
    // running：只记请求，不越权替 owner 落终态（幂等：同一次请求不重复写账本）。
    if (task.cancelRequestedAt === undefined) {
      const requested: PersistedSyncTask = {
        ...task,
        cancelRequestedAt: toIso(this.now()),
        updatedAt: toIso(this.now()),
      };
      await this.commit('cancel-request', requested);
    }
    return { kind: 'cancel-requested', taskId: id };
  }

  private async setPausedLocked(id: string, paused: boolean): Promise<void> {
    await this.ensureLoaded();
    const task = this.mustGet(id);
    if (task.state !== 'queued') {
      throw new TaskQueueError('task-state', `cannot pause task ${id} in state ${task.state}`);
    }
    // 幂等：同值重复调用不写第二条账本（否则「点两次暂停」会造出两条无变更事件）。
    const currentlyPaused = task.pausedAt !== undefined;
    if (currentlyPaused === paused) return;

    const nowIso = toIso(this.now());
    const next: PersistedSyncTask = { ...task, updatedAt: nowIso };
    if (paused) {
      next.pausedAt = nowIso;
      // 暂停前的阶段是恢复目标；没有 phase 的旧记录不凭空编一个（缺省即不写）。
      if (task.phase !== undefined) next.resumePhase = task.phase;
    } else {
      delete next.pausedAt;
      // `resumePhase` 是锚点不是标记：保留，记录「从哪一阶段续跑」，供后续失败判定追溯。
    }
    await this.commit('pause', next);
  }

  private async recoverLocked(): Promise<void> {
    await this.ensureLoaded();
    const running = [...this.tasks.values()].filter((task) => task.state === 'running');
    if (running.length === 0) return;
    const nowIso = toIso(this.now());
    const revived: PersistedSyncTask[] = [];
    for (const task of running) {
      // 崩溃前已收到取消请求的 running 直接按 cancelled 收口，不再恢复执行。
      const next: PersistedSyncTask = {
        ...task,
        state: task.cancelRequestedAt === undefined ? 'queued' : 'cancelled',
        updatedAt: nowIso,
      };
      delete next.claimedAt;
      // 立即重新排队：崩溃的不是「失败」，不该继承失败退避；attempts 保留，重复崩溃仍会触顶。
      delete next.nextAttemptAt;
      revived.push(next);
    }
    await this.commitAll('recover', revived);
  }

  // ── 持久化 ────────────────────────────────────────────────

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(this.dir, { recursive: true });

    const snapshot = await readSnapshot(this.snapshotPath);
    if (snapshot !== null) {
      this.seq = snapshot.seq;
      for (const task of snapshot.tasks) this.tasks.set(task.id, task);
    }

    const { entries: journal, repair } = await readJournal(this.journalPath);
    // 压缩阈值按盘上实际行数起算：旧实现每次写锁重读都把计数清零，账本永远到不了阈值。
    this.journalLines = journal.length;
    // 已发过的告警（task id + 内容）用来去重：重启不该把同一条历史告警反复追加进账本。
    const warned = new Set<string>();
    for (const entry of journal) {
      if (entry.op === 'warn') {
        if (entry.note !== undefined) warned.add(warnKey(entry.task.id, entry.note));
        if (entry.seq > this.seq) this.seq = entry.seq;
        // 告警行不是状态变更：回放时**不**应用它的 task，避免用它覆盖快照里的真实状态。
        continue;
      }
      // 快照已包含的事件不重放；账本比快照新的才是「快照写失败/崩溃」留下的增量。
      if (entry.seq <= this.seq) continue;
      this.seq = entry.seq;
      this.tasks.set(entry.task.id, entry.task);
    }
    this.loaded = true;
    this.warnedNotes = warned;
    // 残行修复必须早于任何 append：`appendLine` 是 `'a'` 直写，残行还在时下一次追加会把
    // 残行和新行粘成一行 —— 那一行既非首行也非尾行，下次加载按「中间行坏」直接
    // `queue-corrupt` 把整队 fail-closed。崩溃两次就永久坏，故在这里当场修掉。
    await applyJournalRepair(this.journalPath, repair);
    await this.warnPayloadAnomalies(warned);
    // 载入期间可能追加过 warn / 自愈行，最后再取指纹，下一次写才能准确判断「盘面没变」。
    await this.refreshStamp();
  }

  /**
   * 装载 + 崩溃残留回收（BUG-09 / T4A）：
   * - 队列文件操作在独立 queue lock 内执行（读侧修复/告警/回收写都受它保护）；
   * - 回收还必须在 GLOBAL mutation lock 内执行（锁序 GLOBAL → queue lock），且当前队列
   *   实例没有 active task；拿不到 GLOBAL 只记 deferred、不写盘，只读列表照常返回；
   * - 未注入回收守卫（纯单测/调用方已持锁路径）仍按原口径直接回收 —— 机制自足；
   *   生产由 `queue-registry` 注入 `SyncV2LockScope`（见 `index.ts` 装配）。
   *
   * M1 新鲜度：等待 GLOBAL 期间其它进程可能已完成/取消原 running 任务，也可能产生新的
   * running 残留。因此 (a) 判断是否可短路前先按盘面指纹重载陈旧快照；(b) 真正持有
   * GLOBAL + queue lock 后、改写任何 running 前再次校验盘面，变化则重载后再判定。
   */
  private async ensureLoadedWithRecovery(options: { readonly recover: boolean; readonly force?: boolean }): Promise<void> {
    if (!this.loaded) {
      await this.withQueueLock(async () => await this.ensureLoaded());
    } else if (options.recover) {
      await this.reloadIfDiskChanged();
    }
    if (!options.recover) return;
    if (this.activeTaskIds.size > 0) {
      this.recoveryDeferred = 'active-task';
      return;
    }
    if (options.force !== true && this.recoverySettled) return;
    if (![...this.tasks.values()].some((task) => task.state === 'running')) {
      this.recoverySettled = true;
      this.recoveryDeferred = null;
      return;
    }
    const runRecovery = async (): Promise<void> => {
      // 已实际持有 GLOBAL + queue lock：判定/改写 running 前必须确认内存快照仍与盘面一致。
      // 保留 deferred 原因供成功后写 notice（invalidateLoaded 会复位与 S-09 相关状态）。
      const deferredBeforeReload = this.recoveryDeferred;
      if (this.loaded && await this.diskChangedSinceLoad()) {
        this.invalidateLoaded();
        this.recoveryDeferred = deferredBeforeReload;
      }
      await this.ensureLoaded();
      if (this.activeTaskIds.size > 0) {
        this.recoveryDeferred = 'active-task';
        return;
      }
      const running = [...this.tasks.values()].filter((task) => task.state === 'running');
      if (running.length === 0) {
        this.recoverySettled = true;
        this.recoveryDeferred = null;
        return;
      }
      const carrier = running[0];
      const deferred = this.recoveryDeferred;
      await this.recoverLocked();
      if (deferred !== null && carrier !== undefined) await this.appendRecoveryNotice(carrier, deferred);
      await this.refreshStamp();
      this.recoverySettled = true;
      this.recoveryDeferred = null;
    };
    if (this.withRecoveryLock === undefined) {
      await this.withQueueLock(async () => await runRecovery());
      return;
    }
    try {
      await this.withRecoveryLock(async () => {
        await this.withQueueLock(async () => await runRecovery());
      });
    } catch (error) {
      if (error instanceof EnvironmentLockUnavailableError) {
        this.recoveryDeferred = error.reason;
        return;
      }
      throw error;
    }
  }

  /**
   * 盘面指纹变化时在 queue lock 内重载内存快照（M1）。
   * 保留 `recoveryDeferred` 原因供之后的持锁回收写 notice；`recoverySettled` 由
   * `invalidateLoaded` 复位，避免陈旧快照在盘面新出现残留 running 后被永久跳过。
   */
  private async reloadIfDiskChanged(): Promise<void> {
    if (!this.loaded || !(await this.diskChangedSinceLoad())) return;
    await this.withQueueLock(async () => {
      if (!this.loaded || !(await this.diskChangedSinceLoad())) return;
      const deferred = this.recoveryDeferred;
      this.invalidateLoaded();
      this.recoveryDeferred = deferred;
      await this.ensureLoaded();
    });
  }

  /** 把「回收被推迟」记成一条账本告警（只在持锁调用路径里用；同一条按任务 id + 内容去重）。 */
  private async appendRecoveryNotice(task: PersistedSyncTask, reason: string): Promise<void> {
    const note = `${TASK_RECOVERY_DEFERRED_PREFIX}${reason}`;
    const key = warnKey(task.id, note);
    if (this.warnedNotes.has(key)) return;
    this.warnedNotes.add(key);
    await this.appendWarning(task, note);
  }

  /**
   * 读侧非阻塞告警（W21 附件 a）：历史 payload 带白名单外的键时，往 journal 记一条 `warn`，
   * 但不拒载、不抛错、不回显值。
   *
   * 为什么写进 journal 而不是只 `console.warn`：队列自己的账本才是「发生过什么」的唯一
   * 载体（诊断接口按账本读），进程日志会随重启消失；而 `warn` 行带 `note`，回放时可跳过，
   * 不参与状态重建。
   */
  private async warnPayloadAnomalies(alreadyWarned: ReadonlySet<string>): Promise<void> {
    const pending: Array<{ task: PersistedSyncTask; note: string }> = [];
    for (const task of [...this.tasks.values()].sort(compareTasks)) {
      const anomalies = describePayloadAnomalies(task.payload);
      if (anomalies.length === 0) continue;
      const note = `${TASK_PAYLOAD_WARNING_PREFIX}${anomalies.join('; ')}`;
      if (alreadyWarned.has(warnKey(task.id, note))) continue;
      pending.push({ task, note });
    }
    for (const item of pending) await this.appendWarning(item.task, item.note);
  }

  /**
   * 一次原子提交（T10 / S-25）。
   *
   * 顺序与失败语义固定为：
   * 1. 捕获回滚锚点（受影响任务的原值、seq/journalLines、账本字节长度）；
   * 2. 账本先行：逐条追加可回放事件并 fsync；
   * 3. 快照落盘（完整状态镜像，提交点）；
   * 4. 快照成功后按阈值压缩账本；压缩失败**降级重试**，不改变已成功的提交结论。
   *
   * 第 2/3 步任一失败：内存任务表、seq/journalLines 与账本文件一起回滚到提交前，
   * 再把原错误抛给调用方 —— 「调用方收到失败」与「盘面/重开没有这次变更」一致；
   * 不存在「报错但状态已生效」或「只活在内存里的状态」。
   */
  private async commit(op: JournalOp, task: PersistedSyncTask): Promise<void> {
    await this.commitAll(op, [task]);
  }

  private async commitAll(op: JournalOp, tasks: readonly PersistedSyncTask[]): Promise<void> {
    if (tasks.length === 0) return;
    const rollback = await this.captureRollback(tasks);
    try {
      for (const task of tasks) await this.appendJournal(op, task);
      for (const task of tasks) this.tasks.set(task.id, task);
      await this.writeSnapshotFile();
    } catch (error) {
      await this.rollbackTransaction(rollback);
      throw error;
    }
    await this.maybeCompactJournal();
  }

  /** 记录提交前可回滚的事实；读账本大小失败（非 ENOENT）时不写入任何东西直接抛。 */
  private async captureRollback(tasks: readonly PersistedSyncTask[]): Promise<TransactionRollback> {
    const previousTasks = new Map<string, PersistedSyncTask | undefined>();
    for (const task of tasks) {
      if (!previousTasks.has(task.id)) previousTasks.set(task.id, this.tasks.get(task.id));
    }
    let journalSizeBefore = 0;
    try {
      journalSizeBefore = (await fs.stat(this.journalPath)).size;
    } catch (error) {
      if (!isENOENT(error)) throw error;
    }
    return {
      previousTasks,
      seqBefore: this.seq,
      journalLinesBefore: this.journalLines,
      journalSizeBefore,
    };
  }

  /** 提交失败补偿：内存回滚 + 账本截断回原长度 + 计数复位。补偿自身失败只留日志。 */
  private async rollbackTransaction(rollback: TransactionRollback): Promise<void> {
    for (const [id, previous] of rollback.previousTasks) {
      if (previous === undefined) this.tasks.delete(id);
      else this.tasks.set(id, previous);
    }
    this.seq = rollback.seqBefore;
    this.journalLines = rollback.journalLinesBefore;
    try {
      await fs.truncate(this.journalPath, rollback.journalSizeBefore);
    } catch (error) {
      if (!isENOENT(error)) {
        // 补偿失败无法再撤回：原错误照常上抛，但绝不静默（残留事件可经重开回放，见报告残余风险）。
        console.warn('task-queue rollback truncate failed:', error);
      }
    }
    try {
      await this.refreshStamp();
    } catch {
      // 指纹刷新失败不影响本次回滚；下一次写会按盘面变化重读。
    }
  }

  /** 账本先行：先落可回放的事件，再写压缩快照（顺序反了会让「快照写了、账本没写」的崩溃丢事件）。 */
  private async appendJournal(op: JournalOp, task: PersistedSyncTask): Promise<void> {
    const seq = this.seq + 1;
    await this.appendLine({ seq, at: toIso(this.now()), op, task: cloneTask(task) });
    this.seq = seq;
  }

  /** 只追加一条 `warn` 行（不动快照：告警不是状态，写快照等于把读侧变成写路径）。 */
  private async appendWarning(task: PersistedSyncTask, note: string): Promise<void> {
    const seq = this.seq + 1;
    // 嵌入的任务记录必须**剥掉 payload**：告警行若带着旧 payload，就等于把违规内容
    // （可能正是分区字节）又抄进账本一遍 —— 告警只该说明「哪条任务、什么键」，不该复制数据。
    // 回放时 warn 行本就跳过（不应用 task），所以剥掉不影响状态重建。
    const stripped: PersistedSyncTask = { ...cloneTask(task), payload: undefined };
    await this.appendLine({ seq, at: toIso(this.now()), op: 'warn', task: stripped, note });
    this.seq = seq;
  }

  private async appendLine(entry: JournalEntry): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    const handle = await fs.open(this.journalPath, 'a');
    try {
      await handle.writeFile(`${JSON.stringify(entry)}\n`, 'utf8');
      await syncFileHandle(handle);
    } finally {
      await handle.close();
    }
    this.journalLines += 1;
  }

  private async writeSnapshotFile(): Promise<void> {
    const snapshot: SnapshotFile = {
      schema: TASK_SNAPSHOT_SCHEMA,
      schemaVersion: TASK_SNAPSHOT_VERSION,
      seq: this.seq,
      updatedAt: toIso(this.now()),
      tasks: [...this.tasks.values()].sort(compareTasks).map(cloneTask),
    };
    await this.writeAtomic(this.snapshotPath, `${JSON.stringify(snapshot)}\n`);
  }

  /**
   * 账本压缩（T10 / S-25）：只在快照成功落盘之后调用，且失败**不**改变提交结论。
   *
   * 快照是完整状态镜像；账本里 `seq <= 快照 seq` 的行在下次加载时本就会被跳过，所以清账本
   * 失败只是「暂时没回收空间」：保留 `journalLines`，下一次快照写后重试。调用方已收到成功且
   * 盘面上快照确实是新状态 —— 不再出现「报错但状态已生效」。
   */
  private async maybeCompactJournal(): Promise<void> {
    if (this.journalLines <= TASK_JOURNAL_COMPACT_LINES) return;
    try {
      await this.writeAtomic(this.journalPath, '');
      this.journalLines = 0;
    } catch (error) {
      console.warn('task-queue journal compaction failed (will retry on next snapshot):', error);
    }
  }

  private async writeAtomic(target: string, data: string): Promise<void> {
    await atomicWriteFile(target, data, {
      mode: 0o600,
      ...(this.atomicIo === undefined ? {} : { io: this.atomicIo }),
    });
  }

  // ── 内部工具 ──────────────────────────────────────────────

  private mustGet(id: string): PersistedSyncTask {
    const task = this.tasks.get(id);
    if (task === undefined) throw new TaskQueueError('task-not-found', `task not found: ${id}`);
    return task;
  }

  /** §6.4 退避：base × 2^(attempts-1)，封顶 max，±jitter。 */
  computeBackoffMs(attempts: number): number {
    const exponent = Math.max(0, Math.min(attempts - 1, 30));
    const raw = Math.min(this.policy.baseMs * 2 ** exponent, this.policy.maxMs);
    const jitter = (this.random() * 2 - 1) * this.policy.jitterRatio;
    return Math.max(0, Math.round(raw * (1 + jitter)));
  }
}

// ── 纯工具 ──────────────────────────────────────────────────

function cloneTask(task: PersistedSyncTask): PersistedSyncTask {
  return structuredClone(task);
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function isTerminalState(state: SyncTask['state']): boolean {
  return state === 'succeeded' || state === 'cancelled' || state === 'failed' || state === 'dead';
}

/** 意图档：`manual` 是用户显式点击；其余（timer/startup/realtime/缺省）一律归 auto。 */
function triggerClassOfPayload(payload: unknown): 'manual' | 'auto' {
  if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
    if ((payload as { trigger?: unknown }).trigger === 'manual') return 'manual';
  }
  return 'auto';
}

function minPriority(a: SyncTask['priority'], b: SyncTask['priority']): SyncTask['priority'] {
  return a <= b ? a : b;
}

/** 优先级升序（0 最高）→ createdAt → id，保证同优先级 FIFO 且顺序可复现。 */
function compareTasks(a: PersistedSyncTask, b: PersistedSyncTask): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const byCreated = a.createdAt.localeCompare(b.createdAt);
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

/** 到期判定：缺 `nextAttemptAt` 即可取；解析不了视为到期（宁可立刻重试，也不让队列永久卡死）。 */
function isDue(task: PersistedSyncTask, nowMs: number): boolean {
  if (task.nextAttemptAt === undefined) return true;
  const due = Date.parse(task.nextAttemptAt);
  return Number.isNaN(due) || due <= nowMs;
}

function assertMetadataSize(task: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>): void {
  const meta = JSON.stringify({ ...task, payload: undefined }) ?? '';
  const bytes = Buffer.byteLength(meta, 'utf8');
  if (bytes > TASK_METADATA_MAX_BYTES) {
    throw new TaskQueueError(
      'metadata-too-large',
      `task metadata ${bytes} bytes exceeds ${TASK_METADATA_MAX_BYTES} bytes (payload excluded)`,
    );
  }
}

/**
 * payload 白名单校验（计划 §11.3 裁决 2）。
 *
 * 拒收三类：白名单外的键；值不是标量（对象 / 数组 = 嵌套结构）；值像内容载荷（二进制、超长字符串）。
 * `undefined` / `null` 视为「这条任务没带元数据」，放行（JSON 序列化也不产生字节）。
 *
 * 错误信息只写**键名与违规类型**，绝不回显值：校验跑在明文队列上，若把值抄进 message，
 * 日志与报告就成了第二条泄漏通道（与 `redactValue` 同一条纪律）。
 */
function assertPayloadWhitelisted(payload: unknown): void {
  if (payload === undefined || payload === null) return;
  if (isBinaryLike(payload)) {
    throw new TaskQueueError('payload-not-allowed', 'task payload must be a metadata object, not binary');
  }
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TaskQueueError(
      'payload-not-allowed',
      `task payload must be a plain metadata object, got ${describeType(payload)}`,
    );
  }

  const offenders: string[] = [];
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (!TASK_PAYLOAD_KEY_SET.has(key)) {
      offenders.push(`'${key}' is not an allowed payload key`);
      continue;
    }
    const violation = describeValueViolation(key, value);
    if (violation !== null) offenders.push(violation);
  }

  if (offenders.length > 0) {
    throw new TaskQueueError(
      'payload-not-allowed',
      `task payload rejected: ${offenders.join('; ')} (allowed keys: ${TASK_PAYLOAD_ALLOWED_KEYS.join(', ')})`,
    );
  }
}

/** 读侧告警前缀（journal `warn` 行 `note` 的可检索标记；测试与诊断按它定位）。 */
export const TASK_PAYLOAD_WARNING_PREFIX = 'payload-not-whitelisted: ';

/**
 * 「崩溃残留回收被推迟」的告警前缀（BUG-09 的可观测面）。
 *
 * 只在**持锁**时写：没有锁就写账本等于把 INV-11 反过来踩。它回答的是生产上最要紧的那个
 * 问题——「明明有僵尸任务，为什么这一轮没自愈」。
 */
export const TASK_RECOVERY_DEFERRED_PREFIX = 'recovery-deferred: ';

/** 告警去重键：任务 id + 告警内容（同一任务的不同告警互不吞并）。 */
function warnKey(taskId: string, note: string): string {
  return `${taskId}\u0000${note}`;
}

/**
 * 读侧非抛出版本的白名单检查：回违规片段列表（ASCII、只含键名与类型 / 长度）。
 *
 * 与 `assertPayloadWhitelisted` 的分工：那个在**写入侧**拒绝新数据（抛错），这个在**读取侧**
 * 只描述存量异常（不抛），供 `open()` 记告警。两者共用 `TASK_PAYLOAD_KEY_SET` 与
 * `describeValueViolation`，口径不会漂。
 */
function describePayloadAnomalies(payload: unknown): string[] {
  if (payload === undefined || payload === null) return [];
  if (isBinaryLike(payload)) return ['payload is binary'];
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return [`payload is ${describeType(payload)}, not a metadata object`];
  }
  const anomalies: string[] = [];
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const label = describeKeyForNote(key);
    if (!TASK_PAYLOAD_KEY_SET.has(key)) {
      anomalies.push(`${label} is not an allowed key`);
      continue;
    }
    const violation = describeValueViolation(key, value);
    if (violation !== null) anomalies.push(violation);
  }
  return anomalies;
}

/**
 * 键名进 `note` 前的净化：截断 + 非可打印 ASCII 转 `\uXXXX`。
 *
 * 历史文件里的键名可能带任意字节；原样写进账本会让「ASCII 诊断日志」这条纪律失效，
 * 也会给终端渲染带控制序列。键名不是秘密（它本来就写在 payload 里），值才是。
 */
function describeKeyForNote(key: string): string {
  const escaped = key.replace(/[^\x20-\x7e]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return escaped.length > 80 ? `${escaped.slice(0, 80)}...` : escaped;
}


function describeValueViolation(key: string, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const type = typeof value;

  if (type === 'string') {
    const length = (value as string).length;
    if (length > TASK_PAYLOAD_MAX_STRING_LENGTH) {
      return `'${key}' is a ${length}-char string (limit ${TASK_PAYLOAD_MAX_STRING_LENGTH})`;
    }
    // `trigger` 是枚举身份：形状不对就是内容搬运，长度合规也不放行（提示语只写形状，不回显值）。
    if (key === 'trigger' && !TASK_TRIGGER_PATTERN.test(value as string)) return TRIGGER_SHAPE_VIOLATION;
    if (key === 'direction' && !TASK_DIRECTION_VALUES.has(value as string)) return DIRECTION_SHAPE_VIOLATION;
    return null;
  }
  if (type === 'number') {
    return Number.isFinite(value as number) ? null : `'${key}' is a non-finite number`;
  }
  if (type === 'boolean') return null;
  if (isBinaryLike(value)) return `'${key}' is binary`;
  if (type === 'object') return `'${key}' is a nested ${Array.isArray(value) ? 'array' : 'object'}`;
  return `'${key}' is a ${type}`;
}

/** 二进制判定：`Buffer` / 各类 `TypedArray` 都是 `Uint8Array` 子类，`ArrayBuffer` 单独判。 */
function isBinaryLike(value: unknown): boolean {
  return value instanceof Uint8Array || value instanceof ArrayBuffer;
}

/** 类型名（只用于错误信息，不含值）。 */
function describeType(value: unknown): string {
  if (Array.isArray(value)) return 'array';
  if (isBinaryLike(value)) return 'binary';
  return typeof value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function readSnapshot(file: string): Promise<SnapshotFile | null> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (isENOENT(err)) return null;
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TaskQueueError('queue-corrupt', `tasks snapshot is not valid JSON: ${file}`);
  }
  return parseSnapshot(raw, file);
}

function parseSnapshot(raw: unknown, file: string): SnapshotFile {
  if (!isRecord(raw)) throw new TaskQueueError('queue-corrupt', `tasks snapshot is not an object: ${file}`);
  if (raw['schema'] !== TASK_SNAPSHOT_SCHEMA || raw['schemaVersion'] !== TASK_SNAPSHOT_VERSION) {
    throw new TaskQueueError('queue-corrupt', `unexpected tasks snapshot schema in ${file}`);
  }
  const seq = raw['seq'];
  if (typeof seq !== 'number' || !Number.isFinite(seq)) {
    throw new TaskQueueError('queue-corrupt', `tasks snapshot seq is invalid: ${file}`);
  }
  const tasks = raw['tasks'];
  if (!Array.isArray(tasks)) {
    throw new TaskQueueError('queue-corrupt', `tasks snapshot tasks is not an array: ${file}`);
  }
  return {
    schema: TASK_SNAPSHOT_SCHEMA,
    schemaVersion: TASK_SNAPSHOT_VERSION,
    seq,
    updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : '',
    tasks: tasks.map((task, index) => parsePersistedTask(task, `${file}#tasks[${index}]`)),
  };
}

/**
 * 账本尾行需要做的修复（`null` = 文件末尾已是一条完整行，不用动）。
 *
 * 为什么必须有这一步：`appendLine` 用 `'a'` 直写 `JSON + '\n'`。崩溃留下的半行若不被修掉，
 * 下一次追加会把它和新行**粘成一行**；这一行既不是首行也不是尾行，回放时按「中间行坏」
 * 抛 `queue-corrupt`，整条队列 fail-closed —— 崩两次就永久坏（BUG-09 现场的一部分）。
 * 读侧原来只是 `break` 跳过，等于把损坏留给下一次 append。
 */
type JournalRepair = null | { readonly kind: 'append-newline' } | { readonly kind: 'truncate'; readonly bytes: number };

interface JournalRead {
  readonly entries: JournalEntry[];
  readonly repair: JournalRepair;
}

async function readJournal(file: string): Promise<JournalRead> {
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(file);
  } catch (err) {
    if (isENOENT(err)) return { entries: [], repair: null };
    throw err;
  }
  if (buffer.length === 0) return { entries: [], repair: null };

  const text = buffer.toString('utf8');
  const endsWithNewline = buffer[buffer.length - 1] === 0x0a;
  const lines = text.split('\n');
  const entries: JournalEntry[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line === undefined || line === '') continue;
    const isTailFragment = index === lines.length - 1 && !endsWithNewline;
    try {
      entries.push(parseJournalEntry(JSON.parse(line), `${file}:${index + 1}`));
    } catch (err) {
      // 追加写的唯一可预期残缺是文件末尾半行：**修掉**（截断回最后一个换行），不是跳过。
      if (isTailFragment) {
        const lastNewline = buffer.lastIndexOf(0x0a);
        return { entries, repair: { kind: 'truncate', bytes: lastNewline < 0 ? 0 : lastNewline + 1 } };
      }
      if (err instanceof TaskQueueError) throw err;
      throw new TaskQueueError('queue-corrupt', `malformed journal line ${index + 1} in ${file}`);
    }
    // 尾行能解析但缺换行（写了一半后崩溃：JSON 完整、`\n` 没落盘）：补一个换行即可，
    // 不要截断 —— 截断会丢掉一条合法事件。
    if (isTailFragment) return { entries, repair: { kind: 'append-newline' } };
  }
  return { entries, repair: null };
}

/** 按 `readJournal` 的结论就地修复尾行（幂等：修完再读就是 `repair = null`）。 */
async function applyJournalRepair(file: string, repair: JournalRepair): Promise<void> {
  if (repair === null) return;
  if (repair.kind === 'append-newline') {
    await fs.appendFile(file, '\n');
    return;
  }
  await fs.truncate(file, repair.bytes);
}

function parseJournalEntry(raw: unknown, where: string): JournalEntry {
  if (!isRecord(raw)) throw new TaskQueueError('queue-corrupt', `journal entry is not an object: ${where}`);
  const seq = raw['seq'];
  if (typeof seq !== 'number' || !Number.isFinite(seq)) {
    throw new TaskQueueError('queue-corrupt', `journal seq is invalid: ${where}`);
  }
  const op = raw['op'];
  if (typeof op !== 'string') throw new TaskQueueError('queue-corrupt', `journal op is invalid: ${where}`);
  const at = raw['at'];
  const task = parsePersistedTask(raw['task'], `${where}.task`);
  const note = raw['note'];
  return {
    seq,
    at: typeof at === 'string' ? at : '',
    op: op as JournalOp,
    task,
    ...(typeof note === 'string' ? { note } : {}),
  };
}

function parsePersistedTask(raw: unknown, where: string): PersistedSyncTask {
  if (!isRecord(raw)) throw new TaskQueueError('queue-corrupt', `task record is not an object: ${where}`);
  const id = raw['id'];
  const kind = raw['kind'];
  const groupId = raw['groupId'];
  const priority = raw['priority'];
  const idempotencyKey = raw['idempotencyKey'];
  const state = raw['state'];
  const attempts = raw['attempts'];
  const createdAt = raw['createdAt'];
  const updatedAt = raw['updatedAt'];
  const valid =
    typeof id === 'string' &&
    id !== '' &&
    typeof kind === 'string' &&
    (TASK_KINDS as readonly string[]).includes(kind) &&
    typeof groupId === 'string' &&
    (priority === 0 || priority === 1 || priority === 2) &&
    typeof idempotencyKey === 'string' &&
    typeof state === 'string' &&
    (TASK_STATES as readonly string[]).includes(state) &&
    typeof attempts === 'number' &&
    Number.isFinite(attempts) &&
    typeof createdAt === 'string' &&
    typeof updatedAt === 'string';
  if (!valid) throw new TaskQueueError('queue-corrupt', `task record is invalid: ${where}`);
  return raw as unknown as PersistedSyncTask;
}
