/**
 * 队列的**生产者 + 消费者**（D2）。
 *
 * 上轮 D1 只做了 `SectionExecutor`：`runSync` 能跑，但没有任何一处往队列里放任务，
 * `GET /sync/v2/tasks` 永远是空的。本文件补的就是这个调度环，两件事：
 *
 * 1. `enqueueSyncTask` —— 把一次「通道 + 分区集合」的同步意图拆成**每分区一条**任务入队。
 *    为什么按分区拆：队列的 payload 白名单明确不收 `sections` 这类聚合键，且「一条任务一个分区」
 *    让退避、暂停、恢复的粒度与账本粒度一致（`TASK_PAYLOAD_ALLOWED_KEYS` 的注释已把这条写死）。
 * 2. `runPending` —— 循环 `claim → engine.runSync → 记账`，复用队列既有的退避、pause、dead 语义：
 *    - `claim()` 本身跳过 `pausedAt` 的任务，所以暂停不需要在这里再判一次；
 *    - 可重试失败交回 `queue.fail`，由队列排 `nextAttemptAt`（本文件不自己算退避）；
 *    - 不可重试失败直接落终态，不占用重试预算。
 *
 * 循环是**有界**的：单轮任务上限 + 空闲即退出 + `AbortSignal` 中止，绝不写成死循环。
 */
import type { SectionId } from '../../../schema/types.ts';
import type { SyncTask, TaskQueue } from '../contracts.ts';
import type { SyncRunInput, SyncRunResult } from '../coordinator/sync-group.ts';
import type { SyncDirection, TriggerSource } from '../coordinator/types.ts';
import { classifyError, toTaskError } from '../coordinator/errors.ts';

import type { SectionProgressEvent } from './executor.ts'
import { scanTriggerOf, withScanTriggerAsync } from './run-trigger.ts';
import type {
  PluginRemovalConflictItem,
  PluginRemovalReportItem,
  PluginRemovalSkippedItem,
} from '../../plugin-removal-apply.ts';

/** 只依赖 `runSync` 的结构面：`port.ts` 的 `SyncV2Engine` 天然满足，测试也不必造整个端口。 */
export interface SyncRunnerEngine {
  runSync(request: SyncRunInput & { readonly groupId: string; readonly runKey: string }): Promise<SyncRunResult>;
}

/** 一次同步意图：一个通道 + 一组分区。 */
export interface SyncIntent {
  readonly groupId: string;
  readonly providerId: string;
  readonly sections: readonly SectionId[];
  /** issue #223：本意图的目标通道（写入 payload.channel，供队列按通道领取）。 */
  readonly channel?: string;
  /** 缺省 `manual`；必须是小写字母数字连字符（队列对 payload.trigger 收形）。 */
  readonly trigger?: TriggerSource;
  /** 同步方向（pull / push / bidirectional）；缺省由运行时按既有默认（push）处理。 */
  readonly direction?: SyncDirection;
  /** 缺省 1（0 最高）；队列按 priority → createdAt → id 取任务。 */
  readonly priority?: 0 | 1 | 2;
}

/** 触发档（T5）：manual 是用户显式点击；timer/startup/realtime/retry 一律归 auto。 */
function triggerClassOf(trigger: TriggerSource): 'manual' | 'auto' {
  return trigger === 'manual' ? 'manual' : 'auto';
}

/**
 * 意图级幂等键（T5 / §2.6）：`sync:group:provider:section:triggerClass:direction`。
 *
 * 不同意图（手动 vs 自动、方向不同）永不合并；旧队列里 `sync:group:provider:section`
 * 形态的任务加载时保留并照常消费，新任务一律新格式。
 */
function idempotencyKeyOf(
  groupId: string,
  providerId: string,
  sectionId: SectionId,
  triggerClass: 'manual' | 'auto',
  direction: SyncDirection,
): string {
  return `sync:${groupId}:${providerId}:${sectionId}:${triggerClass}:${direction}`;
}

/**
 * 把同步意图拆成任务入队（每个分区一条）。
 *
 * 幂等由队列的 `idempotencyKey` 决定：同 key 且仍 `queued`/`running` 时队列会合并，不会重复入队。
 */
export async function enqueueSyncTask(queue: TaskQueue, intent: SyncIntent): Promise<SyncTask[]> {
  if (intent.sections.length === 0) return [];
  const trigger = intent.trigger ?? 'manual';
  const priority = intent.priority ?? 1;
  const created: SyncTask[] = [];
  for (const sectionId of intent.sections) {
    const direction: SyncDirection = intent.direction ?? 'push';
    created.push(
      await queue.enqueue({
        kind: 'sync',
        groupId: intent.groupId,
        providerId: intent.providerId,
        priority,
        idempotencyKey: idempotencyKeyOf(
          intent.groupId,
          intent.providerId,
          sectionId,
          triggerClassOf(trigger),
          direction,
        ),
        payload: {
          sectionId,
          trigger,
          ...(intent.direction === undefined ? {} : { direction: intent.direction }),
          ...(intent.channel === undefined ? {} : { channel: intent.channel }),
        },
      }),
    );
  }
  return created;
}

/** 从任务恢复出「这一条要同步哪个分区」。 */
export function sectionOfTask(task: SyncTask): SectionId | null {
  const payload = task.payload as { sectionId?: unknown } | null;
  const sectionId = payload?.sectionId;
  return typeof sectionId === 'string' ? (sectionId as SectionId) : null;
}

/**
 * 从任务恢复出「这一条是谁触发的」。
 *
 * 缺省 `timer`（= 自动档）：队列里没有 trigger 字段的历史任务不可能是用户刚点的那一下，
 * 按自动档处理才是 fail-closed —— 少带插件数据可以补一次手动同步，多带一次则是隐私事故。
 */
export function triggerOfTask(task: SyncTask): TriggerSource {
  const payload = task.payload as { trigger?: unknown } | null;
  return typeof payload?.trigger === 'string' ? (payload.trigger as TriggerSource) : 'timer';
}

/** 从任务恢复出同步方向；历史/未显式声明方向的任务缺省按 `push` 处理（保持向后兼容）。 */
export function directionOfTask(task: SyncTask): SyncDirection {
  const payload = task.payload as { direction?: unknown } | null;
  const raw = payload?.direction;
  if (raw === 'pull' || raw === 'push' || raw === 'bidirectional') return raw;
  return 'push';
}

export interface RunPendingOptions {
  /**
   * 把队列里的一条任务翻译成 `runSync` 的入参（远端观测、基线、执行计划都在这里成形）。
   *
   * 为什么必须由调用方给：`remote` 是**观测结果**，要 provider 与凭据；runner 拿不到，
   * 也不该猜一个 `missing` 冒充「远端没有内容」（那是 R-01 的入口）。
   * 允许返回 Promise：观测本身是异步的（`runtime.ts` 就是这么用的）。
   */
  readonly buildRequest: (
    task: SyncTask,
  ) => (SyncRunInput & { readonly groupId: string; readonly runKey: string }) | Promise<SyncRunInput & { readonly groupId: string; readonly runKey: string }>;
  /** 单轮最多消费多少条；缺省 10。不是「无限跑」，避免一次请求把队列抽干。 */
  readonly maxTasks?: number;
  /** issue #223：只领取满足条件的任务（按目标通道隔离队列任务的归属）。 */
  readonly claimFilter?: (task: SyncTask) => boolean;
  /** 中止信号：已 claim 的那一条会跑完并记账，队列里剩下的不动。 */
  readonly signal?: AbortSignal;
  readonly onTaskResult?: (task: SyncTask, result: SyncRunResult) => void;
  /** 单条 PASS 任务落地后的异步收尾钩子（写基线/墓碑等）；抛错则该任务按失败记账，绝不假装完成。 */
  readonly onTaskSuccess?: (task: SyncTask, result: SyncRunResult) => Promise<void>;
  /** 单条任务落入失败/重试（含 verdict 非 PASS 与 buildRequest/onTaskSuccess 抛错；不含取消）时通知调用方。 */
  readonly onTaskFailure?: (task: SyncTask, failure: NonNullable<SyncTask['error']>) => void;
  /**
   * 把「PASS 任务的完成」推迟给调用方（BUG-08）：给了这个回调就**不**立刻 `queue.complete`，
   * 由调用方在远端清单 CAS 提交成功之后再完成。清单没提交却把任务记成 done，
   * 会让「任务成功、远端没接受」这种半写状态再也无法被发现。
   */
  readonly deferCompletion?: (taskId: string) => void;
  /**
   * 把「本任务的进度通道」接到执行器上，返回清理函数（runPending 在该任务结束后调用）。
   *
   * 为什么是这个形状：执行器只认一个 `onProgress` 回调（D4），但它不知道自己在跑哪条任务；
   * 由运行时在这层做「当前任务」的绑定，runner 只管把事件记进任务并写回队列。
   */
  readonly attachProgress?: (
    task: SyncTask,
    report: (event: SectionProgressEvent) => void,
  ) => (() => void) | undefined;
  /** 时间节流刷盘间隔（毫秒），缺省 `PROGRESS_FLUSH_INTERVAL_MS`（400 ms）。 */
  readonly progressFlushIntervalMs?: number;
  /** 可注入时钟（测试控制节流窗口，缺省 `Date.now`）。 */
  readonly now?: () => number;
  /**
   * T4B：任务刚被 claim、执行前通知协调器绑定 active task，并返回本任务专属取消信号。
   * 该信号只中止当前任务（不是整轮）；runner 会与轮级 signal 合并后交给执行器。
   */
  readonly onTaskStart?: (task: SyncTask) => AbortSignal | undefined;
  /** T4B：任务结束（成功/失败/取消）时清理 active task 绑定；在 finally 中调用。 */
  readonly onTaskEnd?: (task: SyncTask) => void;
  /** T4B：提交/执行前检查持久取消请求（跨进程 `cancelRequestedAt`）。 */
  readonly isTaskCancelled?: (taskId: string) => Promise<boolean>;
}

export interface RunPendingReport {
  readonly claimed: number;
  readonly succeeded: number;
  /** 落终态（不可重试）的条数。 */
  readonly failed: number;
  /** 交回队列等退避的条数（可重试）。 */
  readonly retried: number;
  readonly stopped: 'idle' | 'limit' | 'aborted';
  /** 本轮有失败/重试的任务所属分区（去重；仅非空时出现）。供活动页展示真实失败范围。 */
  readonly failedSections?: readonly SectionId[];
  /**
   * 本轮是否产生真实收敛变化（远端对象/清单提交、或本地收敛/基线推进）。
   * 无变化轮为 false（T5 §2.7：`manifestRequired=false` 且本地基线也未推进）；任务 PASS
   * 不等于有变化 —— 自动轮据此把空轮映射成 v1 等价的 success/upToDate。
   */
  readonly changed?: boolean;
  /** 仅当本轮为 pull 且远端尚未初始化 v2 清单（`remote.status === 'missing'`）时置 true，供前端平滑回退到 v1 合并向导。 */
  readonly remoteMissing?: boolean;
  /**
   * 远端清单 CAS 的实际尝试次数（BUG-08）；仅 >1（发生过冲突重试）时出现。
   * 留给 R4 崩溃注入与诊断：重试是收敛行为，不是错误，但必须可观测。
   */
  readonly manifestCasAttempts?: number;
  /** BUG-21：本轮触发的降级或非致命告警提示（去重后透出，绝不静默吞掉）。 */
  readonly notices?: readonly string[];
  /** #176 / #178：本轮插件跟随远端删除的执行结果、保留项与版本冲突。 */
  readonly pluginRemovals?: readonly PluginRemovalReportItem[];
  readonly pluginRemovalSkipped?: readonly PluginRemovalSkippedItem[];
  readonly pluginRemovalConflicts?: readonly PluginRemovalConflictItem[];
}

/** 默认单轮上限。做成常量而不是散落魔数：调用方可用 `maxTasks` 覆盖。 */
export const DEFAULT_RUN_PENDING_LIMIT = 10;

/**
 * 队列的「状态已变」拒绝（`TaskQueueError('task-state', …)`）。
 *
 * 只按 `code` 判定，不 import 队列类：runner 只依赖 `TaskQueue` 的结构面，
 * 引入具体实现会把「队列可替换」这条边界破掉。
 */
function isTaskStateRace(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && (error as { code?: unknown }).code === 'task-state';
}

type RunnerTaskOutcome =
  | { readonly kind: 'succeeded' }
  | { readonly kind: 'failed'; readonly error: SyncTask['error'] }
  | { readonly kind: 'cancelled' };

interface RunnerTaskSettlement {
  readonly taskId: string;
  readonly changed: boolean;
  readonly state: SyncTask['state'] | 'missing';
}

/**
 * 落定一条任务（T5）：优先走队列的幂等 `settle`；旧实现/结构替身没有 `settle` 时退回
 * 旧的 complete/fail/cancel，并把 `task-state` 竞态视为「已被别处落定」不抛。
 */
async function settleTask(
  queue: TaskQueue,
  taskId: string,
  outcome: RunnerTaskOutcome,
): Promise<RunnerTaskSettlement> {
  const candidate = queue as TaskQueue & {
    settle?: (id: string, result: RunnerTaskOutcome) => Promise<RunnerTaskSettlement>;
  };
  if (typeof candidate.settle === 'function') {
    return await candidate.settle(taskId, outcome);
  }
  try {
    if (outcome.kind === 'succeeded') {
      await queue.complete(taskId);
      return { taskId, changed: true, state: 'succeeded' };
    }
    if (outcome.kind === 'cancelled') {
      await queue.cancel(taskId);
      return { taskId, changed: true, state: 'cancelled' };
    }
    await queue.fail(taskId, outcome.error);
    return { taskId, changed: true, state: outcome.error?.retryable === true ? 'queued' : 'failed' };
  } catch (error) {
    if (isTaskStateRace(error)) {
      const latest = typeof queue.list === 'function' ? await queue.list() : [];
      const state = latest.find((task) => task.id === taskId)?.state ?? 'missing';
      return { taskId, changed: false, state };
    }
    throw error;
  }
}

/**
 * 本轮是否已被中止。
 *
 * 之所以是个函数而不是内联比较：循环顶部那次 `=== true` 已经早退过，TS 的控制流分析
 * 会把它在**同一个块**里钉成 false —— 而信号恰恰是在 `await engine.runSync(...)` 期间
 * 被翻真的。函数调用才能拿到此刻的真实值。
 */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted === true;
}

/** 轮级信号 × 任务级信号合并：任一触发即中止，dispose 时移除监听避免长轮泄漏。 */
function linkAbortSignals(
  roundSignal: AbortSignal | undefined,
  taskSignal: AbortSignal | undefined,
): { readonly signal?: AbortSignal; readonly dispose: () => void } {
  if (roundSignal === undefined && taskSignal === undefined) {
    return { dispose: () => undefined };
  }
  if (roundSignal === undefined) return { signal: taskSignal, dispose: () => undefined };
  if (taskSignal === undefined || taskSignal === roundSignal) return { signal: roundSignal, dispose: () => undefined };

  const controller = new AbortController();
  const onAbort = (): void => {
    controller.abort();
  };
  if (roundSignal.aborted || taskSignal.aborted) {
    controller.abort();
  } else {
    roundSignal.addEventListener('abort', onAbort, { once: true });
    taskSignal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    dispose: () => {
      roundSignal.removeEventListener('abort', onAbort);
      taskSignal.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * 把 `runSync` 的结果翻成「该记成功还是失败」。
 *
 * 单条任务只带一个分区，所以 `PARTIAL` 实际不会出现；仍按结果里的 `retryable` 判定，
 * 避免把「有一部分没落地」当成成功记进账本（漏记＝下一轮跳过，正是 R-08 要防的）。
 */
function verdictFailure(result: SyncRunResult): { kind: string; message: string; retryable: boolean } | null {
  if (result.verdict === 'PASS') return null;
  const failures = result.outcomes.filter((outcome) => outcome.status === 'failed');
  const retryable = failures.some((outcome) => outcome.failure?.retryable === true);
  const kind = failures[0]?.failure?.kind ?? `verdict-${result.verdict.toLowerCase()}`;
  const message = failures[0]?.failure?.message ?? `sync run finished with ${result.verdict}`;
  return { kind, message, retryable };
}

/** 队列侧的进度写入口（`PersistentTaskQueue.reportProgress`；契约接口里没有它，故用结构判定）。 */
interface ProgressReporter {
  reportProgress(
    id: string,
    patch: { readonly progress?: SyncTask['progress']; readonly log?: readonly string[] },
  ): Promise<void>;
}

/** 每次 flush 最多带多少行（与队列的 `TASK_LOG_MAX_LINES` 同量级，避免一次写太大）。 */
export const PROGRESS_FLUSH_LINES = 25;

/** 时间节流刷盘间隔：小分区（<25 对象）在首条之后按此间隔把最新 `done/total` 刷进队列，前端才能看到真实进度推进。 */
export const PROGRESS_FLUSH_INTERVAL_MS = 400;

function progressReporterOf(queue: TaskQueue): ProgressReporter | undefined {
  const candidate = queue as Partial<ProgressReporter>;
  if (typeof candidate.reportProgress !== 'function') return undefined;
  return candidate as ProgressReporter;
}

/**
 * 消费队列：一轮最多 `maxTasks` 条，空闲即退出。
 *
 * 记账口径：`queue.complete` 只在 `PASS` 时调用；其余结果与抛错都走 `queue.fail`，
 * 由队列决定「排下一次」还是「落终态」—— runner 不自己算退避、不自己写 dead。
 *
 * 进度/日志：执行器的对象级事件先进本任务的缓冲，按 `PROGRESS_FLUSH_LINES` 与任务收尾各 flush 一次
 * 到 `queue.reportProgress`（增量行 + 最近一次 `done/total`）。队列按 `TASK_LOG_MAX_LINES` 截断。
 */
export async function runPending(
  queue: TaskQueue,
  engine: SyncRunnerEngine,
  options: RunPendingOptions,
): Promise<RunPendingReport> {
  const limit = options.maxTasks ?? DEFAULT_RUN_PENDING_LIMIT;
  const reporter = progressReporterOf(queue);
  let claimed = 0;
  let succeeded = 0;
  let failed = 0;
  let retried = 0;

  /**
   * 落定一条任务；**任务在飞期间被取消**时队列已把它落成 `cancelled`，
   * `complete` / `fail` 会按契约抛 `task-state`。
   *
   * 那不是故障，是「用户按了取消」的正常收尾 —— 认它（返回 false），既不记成功也不记失败。
   * 修前那一版让这个异常穿出去：`runOnce` 整轮 reject → 宿主 500、「取消」看起来像
   * 同步失败，而且剩余分区再也不会被跑。
   */
  const record = async (task: SyncTask, failure: NonNullable<SyncTask['error']>): Promise<boolean> => {
    const settled = await settleTask(queue, task.id, { kind: 'failed', error: failure });
    if (!settled.changed) return false;
    if (settled.state === 'queued') retried += 1;
    else if (settled.state === 'failed' || settled.state === 'dead') failed += 1;
    else if (failure.retryable) retried += 1;
    else failed += 1;
    options.onTaskFailure?.(task, failure);
    return true;
  };

  for (;;) {
    if (options.signal?.aborted === true) {
      return { claimed, succeeded, failed, retried, stopped: 'aborted' };
    }
    if (claimed >= limit) {
      return { claimed, succeeded, failed, retried, stopped: 'limit' };
    }
    const task = await queue.claim(options.claimFilter);
    if (task === null) {
      return { claimed, succeeded, failed, retried, stopped: 'idle' };
    }
    claimed += 1;

    // 本任务的进度缓冲：只留「最近一次 done/total」+「尚未 flush 的新行」。
    // 单飞合并（in-flight coalescing）：同一时刻至多 1 个在飞落盘 + 1 次尾随标记，
    // 防止大分区并发事件把上千次重复刷盘串进队列。
    let progress: SyncTask['progress'];
    let progressDirty = false;
    const pendingLines: string[] = [];
    const clock = options.now ?? Date.now;
    const flushIntervalMs = options.progressFlushIntervalMs ?? PROGRESS_FLUSH_INTERVAL_MS;
    let lastFlushAt = -Infinity;
    let flushing: Promise<void> | null = null;
    let flushRequested = false;
    const hasPending = (): boolean => progressDirty || pendingLines.length > 0;
    const runFlushLoop = async (): Promise<void> => {
      try {
        while (flushRequested) {
          flushRequested = false;
          if (reporter === undefined || !hasPending()) continue;
          const lines = pendingLines.splice(0, pendingLines.length);
          const snapshot = progressDirty ? progress : undefined;
          progressDirty = false;
          await reporter.reportProgress(task.id, {
            ...(snapshot === undefined ? {} : { progress: snapshot }),
            ...(lines.length === 0 ? {} : { log: lines }),
          });
        }
      } finally {
        flushing = null;
      }
    };
    const scheduleFlush = (): Promise<void> => {
      if (reporter === undefined || !hasPending()) return flushing ?? Promise.resolve();
      flushRequested = true;
      if (flushing === null) {
        flushing = runFlushLoop();
      }
      return flushing;
    };
    const drainFlush = async (): Promise<void> => {
      if (flushing !== null) {
        await flushing.catch(() => undefined);
      }
      if (hasPending()) {
        await scheduleFlush().catch(() => undefined);
      }
    };

    const detach = options.attachProgress?.(task, (event) => {
      // `sectionId` 必须一起写回：分区粒度的 `done/total` 各自从 0 起算，丢了分区身份，
      // 界面只能把多个分区的计数当成一条进度条（会回跳），也画不出分区 badge。
      progress = { done: event.done, total: event.total, sectionId: event.sectionId };
      progressDirty = true;
      if (event.line !== undefined) pendingLines.push(event.line);
      // 首条立即刷盘、到量或到时间节流点再刷一次（不在这里 await，靠单飞合并在后台排空）。
      const nowMs = clock();
      if (pendingLines.length >= PROGRESS_FLUSH_LINES || nowMs - lastFlushAt >= flushIntervalMs) {
        lastFlushAt = nowMs;
        // 进度上报是**尽力而为**：它要写队列（跨进程状态写锁），他进程持锁时会如实拒绝。
        // 这里必须自己吞掉 —— fire-and-forget 的拒绝没人接，会被宿主当成未处理异常
        // （真机形态：另开一个 DSH 实例时，本进程启动后 1–3 分钟被这一条打死）。
        void scheduleFlush().catch(() => undefined);
      }
    });

    const taskSignal = options.onTaskStart?.(task);
    const linked = linkAbortSignals(options.signal, taskSignal);
    const taskAborted = (): boolean => isAborted(linked.signal);
    const cancelTask = async (): Promise<void> => {
      await settleTask(queue, task.id, { kind: 'cancelled' });
    };
    try {
      // 取消请求可能在任务刚 claim、执行前就到达（本地 active 信号或跨进程持久标记）。
      const preCancelled = taskAborted() || (await options.isTaskCancelled?.(task.id)) === true;
      if (preCancelled) {
        await cancelTask();
        return { claimed, succeeded, failed, retried, stopped: 'aborted' };
      }
      // 触发档跟着**这一条任务**走：自动档下扫描作用域必须按 'auto' 求值（可选分区只放行 auto 档），
      // 手动任务按 'manual'。用 ALS 而不是改签名，是因为扫描在 diff 下面好几层（见 run-trigger.ts）。
      const triggerMode = scanTriggerOf(triggerOfTask(task));
      const baseRequest = await options.buildRequest(task);
      const request = linked.signal === undefined ? baseRequest : { ...baseRequest, signal: linked.signal };
      const result = await withScanTriggerAsync(triggerMode, async () => await engine.runSync(request));
      options.onTaskResult?.(task, result);
      await drainFlush();
      // 结果回来后才到达的取消同样属于「提交前」：不把这一条记成功/推迟提交。
      const postRunCancelled = taskAborted() || (await options.isTaskCancelled?.(task.id)) === true;
      if (postRunCancelled) {
        await cancelTask();
        return { claimed, succeeded, failed, retried, stopped: 'aborted' };
      }
      const failure = verdictFailure(result);
      if (failure === null) {
        await options.onTaskSuccess?.(task, result);
        // 窗口 A：onTaskSuccess 内含 reportProgress(verifying)/baseline 计算等异步收尾，
        // 期间 active 取消必须在这里收口，不能把已收到取消的任务继续 deferred 记成功。
        const cancelledAfterSuccess = taskAborted() || (await options.isTaskCancelled?.(task.id)) === true;
        if (cancelledAfterSuccess) {
          await cancelTask();
          return { claimed, succeeded, failed, retried, stopped: 'aborted' };
        }
        // 被取消的任务不记成功：队列已是 `cancelled`，这里只是不把异常抛出去。
        if (options.deferCompletion !== undefined) {
          options.deferCompletion(task.id);
          succeeded += 1;
        } else {
          const completed = await settleTask(queue, task.id, { kind: 'succeeded' });
          if (completed.changed) succeeded += 1;
        }
      } else if (taskAborted() || (await options.isTaskCancelled?.(task.id)) === true) {
        // 中止被报成 verdict 失败（执行器把剩下的对象记成 failed 而不是抛）：同样是取消，
        // 不能记进 failed —— 否则界面先弹「同步失败」再弹「已取消」。
        await cancelTask();
        return { claimed, succeeded, failed, retried, stopped: 'aborted' };
      } else {
        await record(task, failure);
      }
    } catch (error) {
      await drainFlush();
      // **中止不是失败**：用户按了取消（或宿主正在收摊），这一条剩下的对象不再跑。
      // 队列里把它落成 `cancelled`（客户端若已先落，`settle` 认它的 `task-state`），
      // 绝不记成 failed —— 那会先弹「同步失败」再弹「已取消」，两句话互相打脸。
      if (taskAborted() || (await options.isTaskCancelled?.(task.id)) === true) {
        await cancelTask();
        return { claimed, succeeded, failed, retried, stopped: 'aborted' };
      } else {
        await record(task, toTaskError(classifyError(error)));
      }
    } finally {
      detach?.();
      linked.dispose();
      options.onTaskEnd?.(task);
    }
  }
}
