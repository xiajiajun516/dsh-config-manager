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
import type { TriggerSource } from '../coordinator/types.ts';
import { classifyError, toTaskError } from '../coordinator/errors.ts';

/** 只依赖 `runSync` 的结构面：`port.ts` 的 `SyncV2Engine` 天然满足，测试也不必造整个端口。 */
export interface SyncRunnerEngine {
  runSync(request: SyncRunInput & { readonly groupId: string; readonly runKey: string }): Promise<SyncRunResult>;
}

/** 一次同步意图：一个通道 + 一组分区。 */
export interface SyncIntent {
  readonly groupId: string;
  readonly providerId: string;
  readonly sections: readonly SectionId[];
  /** 缺省 `manual`；必须是小写字母数字连字符（队列对 payload.trigger 收形）。 */
  readonly trigger?: TriggerSource;
  /** 缺省 1（0 最高）；队列按 priority → createdAt → id 取任务。 */
  readonly priority?: 0 | 1 | 2;
}

/** 队列判据里「这次同步」的幂等键：同通道同分区一轮只排一条。 */
function idempotencyKeyOf(groupId: string, providerId: string, sectionId: SectionId): string {
  return `sync:${groupId}:${providerId}:${sectionId}`;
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
    created.push(
      await queue.enqueue({
        kind: 'sync',
        groupId: intent.groupId,
        providerId: intent.providerId,
        priority,
        idempotencyKey: idempotencyKeyOf(intent.groupId, intent.providerId, sectionId),
        payload: { sectionId, trigger },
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
  /** 中止信号：已 claim 的那一条会跑完并记账，队列里剩下的不动。 */
  readonly signal?: AbortSignal;
  readonly onTaskResult?: (task: SyncTask, result: SyncRunResult) => void;
}

export interface RunPendingReport {
  readonly claimed: number;
  readonly succeeded: number;
  /** 落终态（不可重试）的条数。 */
  readonly failed: number;
  /** 交回队列等退避的条数（可重试）。 */
  readonly retried: number;
  readonly stopped: 'idle' | 'limit' | 'aborted';
}

/** 默认单轮上限。做成常量而不是散落魔数：调用方可用 `maxTasks` 覆盖。 */
export const DEFAULT_RUN_PENDING_LIMIT = 10;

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

/**
 * 消费队列：一轮最多 `maxTasks` 条，空闲即退出。
 *
 * 记账口径：`queue.complete` 只在 `PASS` 时调用；其余结果与抛错都走 `queue.fail`，
 * 由队列决定「排下一次」还是「落终态」—— runner 不自己算退避、不自己写 dead。
 */
export async function runPending(
  queue: TaskQueue,
  engine: SyncRunnerEngine,
  options: RunPendingOptions,
): Promise<RunPendingReport> {
  const limit = options.maxTasks ?? DEFAULT_RUN_PENDING_LIMIT;
  let claimed = 0;
  let succeeded = 0;
  let failed = 0;
  let retried = 0;

  const record = async (task: SyncTask, failure: NonNullable<SyncTask['error']>): Promise<void> => {
    await queue.fail(task.id, failure);
    if (failure.retryable) retried += 1;
    else failed += 1;
  };

  for (;;) {
    if (options.signal?.aborted === true) {
      return { claimed, succeeded, failed, retried, stopped: 'aborted' };
    }
    if (claimed >= limit) {
      return { claimed, succeeded, failed, retried, stopped: 'limit' };
    }
    const task = await queue.claim();
    if (task === null) {
      return { claimed, succeeded, failed, retried, stopped: 'idle' };
    }
    claimed += 1;

    try {
      const result = await engine.runSync(await options.buildRequest(task));
      options.onTaskResult?.(task, result);
      const failure = verdictFailure(result);
      if (failure === null) {
        await queue.complete(task.id);
        succeeded += 1;
      } else {
        await record(task, failure);
      }
    } catch (error) {
      await record(task, toTaskError(classifyError(error)));
    }
  }
}
