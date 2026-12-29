/**
 * SyncGroup 编排层（WS-E）。
 *
 * 职责边界（刻意收窄）：本文件**不做**扫描、不做内容合并、不直接读写通道字节。
 * 它只负责四件事：
 * 1. 按计划 §6.3 推进 `SyncPhase`（非法转移必抛，不允许"跳过校验直接提交"）；
 * 2. 提交前过安全门（R-01/R-02/R-03），不成立就转 `conflict`，一个字节都不写；
 * 3. 把「provider × section」逐项执行，产出**一等公民**的部分成功语义（R-08）：
 *    成功的进 `landed`，失败的显式标记，整体不可能是 `PASS`；
 * 4. 只为**落地**的项推进基线；未落地项一律不推进（R-08 硬约束），
 *    并按 §6.4 的退避规则生成可入队的重试任务。
 *
 * 为什么执行器是注入的：扫描/合并/上传的真实实现分属 WS-A/B/C，编排层一旦内联它们
 * 就会变成第二个引擎（v1 的教训正是「所有阶段挤在 sync-engine 一个文件里」）。
 * 注入让编排层可以被确定性测试：给了什么 outcome 就得到什么 verdict。
 */
import type { ManifestV2, ProviderCapability, SyncPhase, SyncProvider, SyncTask } from '../contracts.ts';
import { classifyError, planRetry } from './errors.ts';
import type { ClassifiedFailure } from './errors.ts';
import { canTransition, IllegalPhaseTransitionError, planTransition } from '../core/fsm.ts';
import { evaluateRemoteSafety } from './safety-gate.ts';
import type { RemoteObservation, SafetyRefusal } from './safety-gate.ts';
import { planItemKey } from './types.ts';
import type { GroupMode, LandedObjectRecord, SectionPlanItem, SyncDirection, TriggerSource } from './types.ts';

/**
 * 一次执行的结果。抛错 = 失败；返回 skipped = 合法跳过（例如能力不支持需上层裁决）。
 *
 * `landedObjects`（R1 冻结面，BUG-02 的接口）：执行单元必须按**对象**报落地结果，
 * 上层基线只按这些记录推进。今日的执行器尚未填充它（可选），填充前调用方不得
 * 用「分区 succeeded」推导出任何对象级基线。
 */
export type SectionExecution =
  | { status: 'succeeded'; landedObjects?: readonly LandedObjectRecord[] }
  | { status: 'skipped'; reason: string; landedObjects?: readonly LandedObjectRecord[] }
  | {
      /**
       * 执行单元失败，但**已处理完的对象照样报上来**（DD-03：按对象推进基线）。
       * `error` 是原始抛出物，编排层用 `classifyError` 归类后决定重试与终态 ——
       * 用返回值而不是 `throw` 表达失败，就是为了不让「同分区后面的对象冲突」
       * 把前面已经落地的记录整批吞掉（BUG-10 形态）。
       */
      status: 'failed';
      error: unknown;
      landedObjects?: readonly LandedObjectRecord[];
    };

/** 执行器拿到的上下文；`signal` 用于取消（取消后剩余项标记 skipped，不吞掉成功项）。 */
export interface SectionExecutionContext {
  groupId: string;
  mode: GroupMode;
  direction: SyncDirection;
  trigger: TriggerSource;
  signal?: AbortSignal;
}

/** 单执行单元的实现由上层注入（扫描 + 合并 + 上传的真实逻辑不在本层）。 */
export interface SectionExecutor {
  execute(item: SectionPlanItem, context: SectionExecutionContext): Promise<SectionExecution>;
}

/** 重试落库入口。未注入时只把计划还给调用方，不假装已经持久化。 */
export interface RetrySink {
  enqueue(task: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>): Promise<unknown>;
}

/** 单个执行单元的结局。 */
export interface SectionOutcome extends SectionPlanItem {
  status: 'succeeded' | 'failed' | 'skipped';
  failure?: ClassifiedFailure;
  skipReason?: string;
}

/** 一条重试计划：既给人看（UI 失败列表），也给队列直接入队。 */
export interface RetryPlan {
  item: SectionPlanItem;
  failure: ClassifiedFailure;
  retryable: boolean;
  dead: boolean;
  attemptsAfterFailure: number;
  nextAttemptAt?: string;
  task: Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>;
}

/** 整体判定。`PARTIAL` 是合法终态（计划 §6.3 `partially_completed`），不是失败的同义词。 */
export type SyncVerdict = 'PASS' | 'PARTIAL' | 'CONFLICT' | 'FAIL' | 'CANCELLED';

export interface SyncRunResult {
  groupId: string;
  mode: GroupMode;
  trigger: TriggerSource;
  direction: SyncDirection;
  phase: SyncPhase;
  verdict: SyncVerdict;
  outcomes: SectionOutcome[];
  /** 已落地的执行单元：下一轮可以跳过（"成功者不重传"）。 */
  landed: SectionPlanItem[];
  /**
   * 逐对象落地记录（R1 冻结面，BUG-02）：本轮执行器如实报上来的对象级结果合集。
   * 分区级 `landed` 只说明「没抛错」；**推进基线只认这一份**。
   *
   * **必填**：执行器不上报就是协议错误（调用方按 `landed-objects-missing` 抛），
   * 绝不把「没上报」当成「本轮零落地」——那会推进出一条没有依据的基线。
   */
  landedObjects: readonly LandedObjectRecord[];
  /** 未落地：失败 + 跳过 + 被取消。**一律不推进基线**。 */
  notLanded: SectionPlanItem[];
  /** 本轮可推进基线的项 —— 只含 `landed`。 */
  baselineAdvance: SectionPlanItem[];
  /** 全部分区都已落地才为 true；部分成功时为 false，调用方不得整体推进基线。 */
  baselineComplete: boolean;
  retries: RetryPlan[];
  /** 安全门拒绝时的原始结论（`verdict === 'CONFLICT'` 且未执行任何单元）。 */
  refusal?: SafetyRefusal;
  diagnostics: string[];
}

export interface SyncRunInput {
  trigger: TriggerSource;
  /** 缺省 bidirectional。 */
  direction?: SyncDirection;
  /** 上次双方一致的对象清单；首次同步为 null。 */
  baseline: ManifestV2 | null;
  /** 本轮远端观测（三态；`corrupt` 必须来自 Provider，不得由编排层猜）。 */
  remote: RemoteObservation;
  /** 是否为加密通道；true 时 R-02 的 sections 空集检查生效。 */
  encrypted?: boolean;
  plan: ReadonlyArray<SectionPlanItem>;
  /** 每个执行单元此前已失败的次数（从持久化队列恢复时给出）。 */
  attempts?: Readonly<Record<string, number>>;
  signal?: AbortSignal;
}

export interface SyncGroupOptions {
  groupId: string;
  mode: GroupMode;
  providers: ReadonlyArray<SyncProvider>;
  executor: SectionExecutor;
  retrySink?: RetrySink;
  /** 注入时钟/随机源，保证退避可复现。 */
  now?: () => number;
  random?: () => number;
  /** 远端骤降阈值，缺省 0.3（计划 §10 B7）。 */
  maxDropRatio?: number;
}

export interface SyncGroup {
  readonly groupId: string;
  readonly mode: GroupMode;
  run(input: SyncRunInput): Promise<SyncRunResult>;
}

/** 方向 → 必须具备的能力位。缺一个就不执行（R-06：能力不支持不得静默成功）。 */
const REQUIRED_CAPABILITIES: Readonly<Record<SyncDirection, readonly ProviderCapability[]>> = {
  push: ['write'],
  pull: ['read'],
  bidirectional: ['read', 'write'],
};

function taskDraft(
  groupId: string,
  item: SectionPlanItem,
  trigger: TriggerSource,
): Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'> {
  return {
    kind: 'sync',
    groupId,
    providerId: item.providerId,
    priority: 1,
    idempotencyKey: `sync:${groupId}:${item.providerId}:${item.sectionId}`,
    payload: { sectionId: item.sectionId, trigger },
  };
}

export function createSyncGroup(options: SyncGroupOptions): SyncGroup {
  const providers = new Map<string, SyncProvider>();
  for (const provider of options.providers) {
    providers.set(provider.id, provider);
  }
  const nowMs = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;

  function buildRetry(
    item: SectionPlanItem,
    failure: ClassifiedFailure,
    attempts: SyncRunInput['attempts'],
    trigger: TriggerSource,
  ): RetryPlan {
    const attemptsSoFar = attempts?.[planItemKey(item)] ?? 0;
    const decision = planRetry(attemptsSoFar, failure, nowMs(), random);
    const plan: RetryPlan = {
      item: { sectionId: item.sectionId, providerId: item.providerId },
      failure,
      retryable: decision.retryable,
      dead: decision.dead,
      attemptsAfterFailure: decision.attemptsAfterFailure,
      task: taskDraft(options.groupId, item, trigger),
    };
    if (decision.nextAttemptAt !== undefined) plan.nextAttemptAt = decision.nextAttemptAt;
    return plan;
  }

  function createPhaseController(initial: SyncPhase = 'idle') {
    let current = initial;
    return {
      get current(): SyncPhase {
        return current;
      },
      to(next: SyncPhase): SyncPhase {
        if (!canTransition(current, next)) throw new IllegalPhaseTransitionError(current, next);
        current = planTransition(current, next).phase;
        return current;
      },
    };
  }

  async function run(input: SyncRunInput): Promise<SyncRunResult> {
    const direction: SyncDirection = input.direction ?? 'bidirectional';
    const phase = createPhaseController('idle');
    const diagnostics: string[] = [];
    const outcomes: SectionOutcome[] = [];
    const landed: SectionPlanItem[] = [];
    const landedObjects: LandedObjectRecord[] = [];
    const retries: RetryPlan[] = [];

    phase.to('detecting');

    const safety = evaluateRemoteSafety({
      previous: input.baseline,
      remote: input.remote,
      encrypted: input.encrypted === true,
      maxDropRatio: options.maxDropRatio,
    });

    if (safety.decision === 'refuse') {
      phase.to('conflict');
      diagnostics.push(`[${safety.risk}] ${safety.code}: ${safety.message}`);
      const refusalResult: SyncRunResult = {
        groupId: options.groupId,
        mode: options.mode,
        trigger: input.trigger,
        direction,
        phase: phase.current,
        verdict: 'CONFLICT',
        outcomes: [],
        landed: [],
        landedObjects: [],
        notLanded: input.plan.map((item) => ({ sectionId: item.sectionId, providerId: item.providerId })),
        baselineAdvance: [],
        baselineComplete: false,
        retries: [],
        refusal: safety,
        diagnostics,
      };
      return refusalResult;
    }
    diagnostics.push(safety.reason);

    phase.to('scanning');
    phase.to('comparing');
    phase.to('planning');
    phase.to('validating');
    phase.to('snapshotting');
    phase.to('merging');
    phase.to(direction === 'pull' ? 'downloading' : 'uploading');

    // 去重：同一 provider × section 一轮只能执行一次（同一路径不出现两个写者）。
    const seen = new Set<string>();
    const queue: SectionPlanItem[] = [];
    for (const item of input.plan) {
      const key = planItemKey(item);
      if (seen.has(key)) {
        diagnostics.push(`duplicate execution unit ignored: ${key}`);
        continue;
      }
      seen.add(key);
      queue.push({ sectionId: item.sectionId, providerId: item.providerId });
    }

    let cancelled = false;
    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index];
      if (item === undefined) continue;

      if (input.signal?.aborted) {
        cancelled = true;
        for (let rest = index; rest < queue.length; rest += 1) {
          const pendingItem = queue[rest];
          if (pendingItem === undefined) continue;
          outcomes.push({
            sectionId: pendingItem.sectionId,
            providerId: pendingItem.providerId,
            status: 'skipped',
            skipReason: 'cancelled',
          });
        }
        diagnostics.push(`cancelled: ${queue.length - index} execution units not run`);
        break;
      }

      const provider = providers.get(item.providerId);
      if (provider === undefined) {
        const failure = classifyError({ kind: 'unsupported', message: `provider ${item.providerId} not configured` });
        outcomes.push({
          sectionId: item.sectionId,
          providerId: item.providerId,
          status: 'failed',
          failure,
        });
        retries.push(buildRetry(item, failure, input.attempts, input.trigger));
        continue;
      }

      const missing = REQUIRED_CAPABILITIES[direction].filter((cap) => !provider.capabilities.has(cap));
      if (missing.length > 0) {
        const failure = classifyError({
          kind: 'unsupported',
          message: `provider ${item.providerId} missing capability: ${missing.join(',')}`,
        });
        outcomes.push({
          sectionId: item.sectionId,
          providerId: item.providerId,
          status: 'failed',
          failure,
        });
        retries.push(buildRetry(item, failure, input.attempts, input.trigger));
        continue;
      }

      try {
        const execution = await options.executor.execute(item, {
          groupId: options.groupId,
          mode: options.mode,
          direction,
          trigger: input.trigger,
          signal: input.signal,
        });
        if (execution.status === 'succeeded') {
          outcomes.push({ sectionId: item.sectionId, providerId: item.providerId, status: 'succeeded' });
          landed.push({ sectionId: item.sectionId, providerId: item.providerId });
        } else if (execution.status === 'skipped') {
          outcomes.push({
            sectionId: item.sectionId,
            providerId: item.providerId,
            status: 'skipped',
            skipReason: execution.reason,
          });
        } else {
          // 执行器用返回值表达「失败但已落地一部分」，与抛错同一条记账路径。
          const failure = classifyError(execution.error);
          outcomes.push({
            sectionId: item.sectionId,
            providerId: item.providerId,
            status: 'failed',
            failure,
          });
          retries.push(buildRetry(item, failure, input.attempts, input.trigger));
        }
        // C5（DD-03）：落地记录与执行终态解耦 —— 执行器报了什么就收什么。
        // 执行器只在「真的处理完某个对象」时才记录；同分区后面的对象失败/报冲突，
        // 不得让前面已落地的对象失去基线推进资格。
        if (execution.landedObjects !== undefined) {
          landedObjects.push(...execution.landedObjects);
        }
      } catch (error) {
        const failure = classifyError(error);
        outcomes.push({
          sectionId: item.sectionId,
          providerId: item.providerId,
          status: 'failed',
          failure,
        });
        retries.push(buildRetry(item, failure, input.attempts, input.trigger));
      }
    }

    phase.to('verifying');
    phase.to('committing');

    const failed = outcomes.filter((outcome) => outcome.status === 'failed');
    const succeeded = outcomes.filter((outcome) => outcome.status === 'succeeded');
    const skipped = outcomes.filter((outcome) => outcome.status === 'skipped');
    const conflictFailure = failed.find((outcome) => outcome.failure?.class === 'conflict');

    let target: SyncPhase;
    let verdict: SyncVerdict;
    if (cancelled) {
      target = 'cancelled';
      verdict = succeeded.length > 0 ? 'PARTIAL' : 'CANCELLED';
    } else if (conflictFailure !== undefined) {
      target = 'conflict';
      verdict = 'CONFLICT';
    } else if (failed.length === 0) {
      target = 'completed';
      verdict = 'PASS';
    } else if (succeeded.length > 0) {
      target = 'partially_completed';
      verdict = 'PARTIAL';
    } else {
      target = 'failed';
      verdict = 'FAIL';
    }
    phase.to(target);

    const landedKeys = new Set(landed.map(planItemKey));
    const notLanded = queue.filter((item) => !landedKeys.has(planItemKey(item)));

    if (options.retrySink !== undefined) {
      for (const retry of retries) {
        if (!retry.retryable || retry.dead) continue;
        try {
          await options.retrySink.enqueue(retry.task);
        } catch (error) {
          diagnostics.push(`retry task enqueue failed: ${classifyError(error).message}`);
        }
      }
    }

    diagnostics.push(
      `outcomes: succeeded=${succeeded.length} failed=${failed.length} skipped=${skipped.length} cancelled=${cancelled}`,
    );

    return {
      groupId: options.groupId,
      mode: options.mode,
      trigger: input.trigger,
      direction,
      phase: phase.current,
      verdict,
      outcomes,
      landed,
      landedObjects,
      notLanded,
      baselineAdvance: landed.map((item) => ({ sectionId: item.sectionId, providerId: item.providerId })),
      baselineComplete: notLanded.length === 0,
      retries,
      diagnostics,
    };
  }

  return {
    groupId: options.groupId,
    mode: options.mode,
    run,
  };
}
