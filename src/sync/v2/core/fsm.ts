/**
 * 同步 2.0 · 状态机判定（计划 §6.3；转移表本体在 `../contracts.ts` 冻结）。
 *
 * 本文件只做**判定与派生**，不改表、不存状态：
 * - `canTransition` / `assertTransition`：表驱动的合法性判定（plan §6.3 的两个函数）；
 * - `planTransition` / `applyPhasePlan`：把「终态 → detecting 是新任务首态」落成可执行补丁
 *   （进入时必须清掉上一轮 run 级字段 `progress` / `error`，不得带着旧进度开新任务）；
 * - `canCancelFromRecovering`：`recovering → cancelled` 的运行时（务必不变）量——只在尚未进入
 *   任何提交阶段时允许，判定依据是持久化的 `failedAt` / `failedPhase`；
 * - `planResume`：`retrying` / `paused` 的续跑目标必须由持久化锚点决定；锚点缺失时**不得直跳**
 *   任意进行中态，只能沿合法边经 `recovering` 落地。
 *
 * 三条与表的边界（captain 裁决，见 Wave 1 brief）：
 * 1. 表内无自环：`canTransition(x, x)` 恒为 `false`（表管「转移」，同态不是转移）；
 *    `assertTransition(x, x)` 视为同态赋值，幂等放行、不抛——运行时重复上报同一阶段不该炸。
 * 2. 终态（completed / partially_completed / conflict / cancelled）→ `detecting` **允许**，
 *    语义是「新任务首态」而不是回跳进行中态；`planTransition` 用 `startsNewRun` 标出这一点。
 * 3. 「进行中态」按 14 个算（11 主链 + retrying / paused / recovering），所以暂停/重试/恢复中的
 *    任务同样有 `failed | cancelled | paused | retrying | conflict` 五个出口；不这样算的话，
 *    暂停态没有任何取消出口（只能伪造一次恢复再取消）。
 */
import { LEGAL_TRANSITIONS } from '../contracts.ts';
import type { SyncPhase, SyncTask } from '../contracts.ts';

/** 终态：不得跳回进行中态，只能经新任务回到 `detecting` / `recovering`（§6.3 末句）。 */
export const TERMINAL_PHASES: readonly SyncPhase[] = ['completed', 'partially_completed', 'conflict', 'cancelled'];

/** 主链进行中态（11 个），顺序即主链顺序。 */
export const IN_PROGRESS_PHASES: readonly SyncPhase[] = [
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
];

/** 控制态：非 idle、非 failed、非终态；与主链一起构成 14 个「进行中态」。 */
export const CONTROL_PHASES: readonly SyncPhase[] = ['retrying', 'paused', 'recovering'];

/**
 * 提交阶段：会产生需要补偿的落地副作用（快照/远端写入/校验落定）。
 * 从这些阶段失败过的任务在 `recovering` 期不允许取消——取消只能把半落地状态留给下一个人。
 * `merging` 不在其中：它在内存里算合并结果，不落盘。
 */
export const COMMIT_PHASES: readonly SyncPhase[] = [
  'snapshotting',
  'uploading',
  'downloading',
  'verifying',
  'committing',
];

/** `run` 级字段：跨任务不应继承的进度信息。 */
export type RunResetField = 'progress' | 'error';

/** 非法转移（assertTransition / planTransition / planResume 的守卫）。 */
export class IllegalPhaseTransitionError extends Error {
  readonly code = 'illegal-phase-transition';
  readonly from: SyncPhase;
  readonly to: SyncPhase;

  constructor(from: SyncPhase, to: SyncPhase) {
    super(`illegal sync phase transition: ${from} -> ${to}`);
    this.name = 'IllegalPhaseTransitionError';
    this.from = from;
    this.to = to;
  }
}

/** `planResume` 收到不可续跑的阶段（不是 retrying / paused / failed / recovering）。 */
export class ResumeNotApplicableError extends Error {
  readonly code = 'resume-not-applicable';
  readonly phase: SyncPhase;

  constructor(phase: SyncPhase) {
    super(`resume is not applicable in phase: ${phase}`);
    this.name = 'ResumeNotApplicableError';
    this.phase = phase;
  }
}

/** 一次转移的执行计划。 */
export interface PhasePlan {
  /** 目标阶段 */
  readonly phase: SyncPhase;
  /** true = 新任务首态（终态 → detecting），调用方必须清掉上一轮 run 级字段 */
  readonly startsNewRun: boolean;
  /** 需要一并清空的字段；非新任务时为空 */
  readonly resetFields: readonly RunResetField[];
}

/**
 * 续跑锚点：由持久化的任务记录提供（`SyncTask` 冻结字段里没有这几个，
 * 故用最小结构类型，不新增/不改 `contracts.ts`；落盘扩展字段见 `state/task-queue.ts`）。
 */
export interface RunAnchors {
  readonly phase: SyncPhase;
  /** 上一轮失败时刻（ISO-8601）；缺省 = 没有可证明的失败锚点 */
  readonly failedAt?: string;
  /** 失败发生时所处阶段；缺省 = 未知（保守处理） */
  readonly failedPhase?: SyncPhase;
  /** 暂停时刻（ISO-8601）；缺省 = 没有可证明的暂停锚点 */
  readonly pausedAt?: string;
  /** 失败/暂停前所处的主链阶段（续跑目标） */
  readonly resumePhase?: SyncPhase;
}

/** 续跑计划：`route` 每一跳都必须合法，最后一跳即续跑目标。 */
export interface ResumePlan {
  readonly route: readonly SyncPhase[];
  readonly target: SyncPhase;
  /** 锚点缺失原因；正常续跑为 undefined */
  readonly anchorMissing?: 'failedAt' | 'pausedAt' | 'resumePhase';
}

/** 是否终态。 */
export function isTerminalPhase(phase: SyncPhase): boolean {
  return TERMINAL_PHASES.includes(phase);
}

/**
 * 表驱动的合法性判定。
 *
 * - 同态恒 `false`（表无自环；同态赋值请走 `assertTransition` 的幂等放行）；
 * - 未知阶段（外部 JSON 读进来的脏值）一律 `false`，不抛。
 */
export function canTransition(from: SyncPhase, to: SyncPhase): boolean {
  const outs: readonly SyncPhase[] | undefined = LEGAL_TRANSITIONS[from];
  return outs !== undefined && outs.includes(to);
}

/**
 * 非法即抛。
 *
 * 例外：`from === to` 视为同态赋值（重复上报同一阶段），幂等放行、不抛。
 */
export function assertTransition(from: SyncPhase, to: SyncPhase): void {
  if (from === to) return;
  if (!canTransition(from, to)) throw new IllegalPhaseTransitionError(from, to);
}

/** 是否「新任务首态」：终态 → detecting。 */
export function startsNewRun(from: SyncPhase, to: SyncPhase): boolean {
  return to === 'detecting' && isTerminalPhase(from);
}

/**
 * 生成一次转移的执行计划（非法即抛）。
 *
 * `startsNewRun=true` 时，`resetFields` 给出必须清空的字段：上一轮的 `progress`（假百分比）
 * 与 `error`（旧失败原因）不得带进新任务——UI 只渲染持久化进度，带旧值就是假状态（R2）。
 */
export function planTransition(from: SyncPhase, to: SyncPhase): PhasePlan {
  assertTransition(from, to);
  const newRun = startsNewRun(from, to);
  return {
    phase: to,
    startsNewRun: newRun,
    resetFields: newRun ? ['progress', 'error'] : [],
  };
}

/** 把转移计划落到一条任务上（返回新对象，不改入参）。 */
export function applyPhasePlan(task: SyncTask, plan: PhasePlan): SyncTask {
  const next: SyncTask = { ...task, phase: plan.phase };
  for (const field of plan.resetFields) {
    if (field === 'progress') delete next.progress;
    else delete next.error;
  }
  return next;
}

/**
 * `recovering → cancelled` 的运行时（务必不变）量。
 *
 * 计划 §6.3 把 recovering 计入进行中态、因此表上允许它转 cancelled；但恢复可能在补偿半落地的
 * 提交副作用，取消会把「半落地」原样留给下一次运行。故加这条闸：
 *
 * - 只有 `phase === 'recovering'` 才讨论本规则；
 * - 没有 `failedAt`（不是由失败进入的恢复）→ 不放行：无法证明上一轮在哪失败；
 * - 没有 `failedPhase`（失败阶段未知）→ 不放行（fail-closed）；
 * - `failedPhase` 落在 `COMMIT_PHASES` 里 → 不放行，必须继续恢复。
 */
export function canCancelFromRecovering(anchors: RunAnchors): boolean {
  if (anchors.phase !== 'recovering') return false;
  if (anchors.failedAt === undefined || anchors.failedAt === '') return false;
  if (anchors.failedPhase === undefined) return false;
  return !COMMIT_PHASES.includes(anchors.failedPhase);
}

/**
 * 续跑计划。
 *
 * 规则（captain 裁决 ③）：`retrying` / `paused` 必须由持久化锚点决定回到哪一态；
 * 有 `failedAt`/`pausedAt` + 合法的 `resumePhase` → 一跳直达；
 * 缺任何一个 → **不得直跳**，沿 `failed → recovering → (resumePhase|idle)` 落地
 * （这两跳在冻结表里都是合法边；`failed` 记录的原因由调用方写成 `resume-anchor-missing`，
 * 不冒充血统失败原因）。
 *
 * `failed` → `recovering`（§6.3 明文）；`recovering` → `idle` 或任一主链态（§6.3 明文）。
 */
export function planResume(anchors: RunAnchors): ResumePlan {
  const resume = resumePhaseOf(anchors);

  switch (anchors.phase) {
    case 'retrying': {
      const hasFailedAt = anchors.failedAt !== undefined && anchors.failedAt !== '';
      if (hasFailedAt && resume !== undefined) return makePlan(anchors.phase, [resume]);
      return makePlan(anchors.phase, ['failed', 'recovering', resume ?? 'idle'], {
        anchorMissing: hasFailedAt ? 'resumePhase' : 'failedAt',
      });
    }
    case 'paused': {
      const hasPausedAt = anchors.pausedAt !== undefined && anchors.pausedAt !== '';
      if (hasPausedAt && resume !== undefined) return makePlan(anchors.phase, [resume]);
      return makePlan(anchors.phase, ['failed', 'recovering', resume ?? 'idle'], {
        anchorMissing: hasPausedAt ? 'resumePhase' : 'pausedAt',
      });
    }
    case 'failed':
      return makePlan(anchors.phase, ['recovering']);
    case 'recovering':
      return makePlan(anchors.phase, [resume ?? 'idle']);
    default:
      throw new ResumeNotApplicableError(anchors.phase);
  }
}

/** `resumePhase` 只有在是主链进行中态时才可用；脏值/缺省一律视为无锚点。 */
function resumePhaseOf(anchors: RunAnchors): SyncPhase | undefined {
  const phase = anchors.resumePhase;
  return phase !== undefined && IN_PROGRESS_PHASES.includes(phase) ? phase : undefined;
}

/** 续跑目标（`planResume` 的最后一跳）。 */
export function resolveResumeTarget(anchors: RunAnchors): SyncPhase {
  return planResume(anchors).target;
}

/** 逐跳校验后生成计划；任何一跳非法即抛（防表被改而本文件不同步）。 */
function makePlan(
  from: SyncPhase,
  route: readonly SyncPhase[],
  extra?: Pick<ResumePlan, 'anchorMissing'>,
): ResumePlan {
  let cursor = from;
  for (const hop of route) {
    assertTransition(cursor, hop);
    cursor = hop;
  }
  const target = route[route.length - 1];
  if (target === undefined) throw new ResumeNotApplicableError(from);
  return { route: [...route], target, ...(extra ?? {}) };
}
