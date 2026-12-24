/**
 * Sync V2 唯一运行协调器（T4B）：统一手动/自动入口、single-flight、精准取消、
 * commit boundary 与队列重载恢复。
 *
 * 锁协议（§2.6 / T4A）：
 * - `enqueue` / `runOnce` 在宿主注入的 GLOBAL `SyncV2LockScope` 内执行（同链已持则复用）；
 * - 自动轮经 `runAutoRound` 把「入队 + 跑一轮」收进**同一次** GLOBAL 作用域，消除两次取锁窗口；
 * - 控制动作 `requestCancel` / `setPaused` 只走队列自身的 queue lock，不取 GLOBAL。
 *
 * 取消（T4B）：
 * - 不存在 → not-found，绝不 abort/写队列；
 * - queued（含 paused）→ 只取消该任务；
 * - running 且当前进程 active → 仅触发该任务的 AbortSignal（commit 前）；
 * - running 且非本进程 active → 只写 `cancelRequestedAt` 返回 cancel-requested，由 owner 在对象/提交边界消费；
 * - commit boundary 之后 → too-late，不中止提交块。
 */
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import { readSyncConfig, runWithSyncChannel } from '../../sync-config.ts'
import type { SyncTransportType } from '../../sync-config.ts'
import type { LockBlockReason } from '../../../utils/env-lock.ts'
import type { SyncTask } from '../contracts.ts'
import type {
  CancelDecision,
  RunCoordinator,
  RunOutcome,
  SyncV2LockScope,
  TaskControlResult,
} from '../repair-contracts.ts'
import type { PersistentTaskQueue } from '../state/task-queue.ts'
import { isHostChannelEncrypted } from '../engine/host-diff.ts'
import { getSyncV2Queue } from '../engine/queue-registry.ts'
import { makeSyncV2Runtime } from '../engine/runtime.ts'
import type {
  SyncV2RuntimeControl,
  SyncV2RuntimeIntent,
  SyncV2RuntimeOptions,
  SyncV2RuntimeRunOptions,
} from '../engine/runtime.ts'
import type { RunPendingReport } from '../engine/runner.ts'

/** 协调器只需要运行时的入队与单轮执行（测试可注入假实现）。 */
export interface SyncV2CoordinatorRuntime {
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>
  runOnce(options?: SyncV2RuntimeRunOptions): Promise<RunPendingReport>
}

export type SyncV2CoordinatorRuntimeFactory = (
  options: SyncV2RuntimeOptions,
) => Promise<SyncV2CoordinatorRuntime>

export interface SyncV2RunCoordinatorOptions extends SyncV2RuntimeOptions {
  /** 宿主 GLOBAL 锁作用域；生产由 `configureSyncV2QueueLocks` 构造。 */
  readonly lockScope?: SyncV2LockScope
  /** 测试注入：替代 `makeSyncV2Runtime`。 */
  readonly runtimeFactory?: SyncV2CoordinatorRuntimeFactory
  /** BUG-13：v2 首轮激活时通知宿主停用 v1 调度器。 */
  readonly onV2Active?: () => void
  /** 跨进程取消请求的 owner 侧轮询间隔（毫秒，缺省 25ms；测试可调小/调大）。 */
  readonly taskCancelPollMs?: number
}

/** 实现接口 + 自动轮合并入口（`enqueue + runOnce` 单 GLOBAL 作用域）。 */
export interface SyncV2RunCoordinator extends Omit<RunCoordinator, 'runOnce'> {
  runOnce(req?: {
    readonly maxTasks?: number
    readonly signal?: AbortSignal
    readonly trigger?: 'manual' | 'auto'
    readonly channel?: SyncTransportType
  }): Promise<RunOutcome>
  runAutoRound(intent: SyncV2RuntimeIntent, options?: {
    readonly maxTasks?: number
    readonly signal?: AbortSignal
    readonly trigger?: 'manual' | 'auto'
    readonly channel?: SyncTransportType
  }): Promise<RunOutcome>
  /** 诊断：当前是否有轮在跑（single-flight 事实）。 */
  isRunning(): boolean
  /** 等待当前轮结束（没在跑立即返回）。 */
  waitForIdle(): Promise<void>
  /** 兼容旧宿主端口：中止整轮（仅遗留调用；/tasks 取消已改为精准 requestCancel）。 */
  abort(): void
}

type RuntimeFactory = (options: SyncV2RuntimeOptions) => Promise<SyncV2CoordinatorRuntime>

interface ActiveRound {
  readonly controller: AbortController
  readonly pollMs: number
  /** 本轮内存取消事实：active requestCancel 同步置位，watcher/非 active 取消也会补记。 */
  readonly cancelledTaskIds: Set<string>
  committing: boolean
  activeTaskId: string | null
  activeTaskController: AbortController | null
  watchTimer: ReturnType<typeof setInterval> | null
}

function isTerminal(state: SyncTask['state']): boolean {
  return state === 'succeeded' || state === 'cancelled' || state === 'failed' || state === 'dead'
}

function clearRoundWatch(round: ActiveRound): void {
  if (round.watchTimer !== null) {
    clearInterval(round.watchTimer)
    round.watchTimer = null
  }
}

export function createSyncV2RunCoordinator(options: SyncV2RunCoordinatorOptions): SyncV2RunCoordinator {
  const {
    lockScope,
    runtimeFactory,
    onV2Active,
    taskCancelPollMs,
    ...rest
  } = options
  const runtimeOptions = rest as SyncV2RuntimeOptions
  const pollMs = Math.max(1, taskCancelPollMs ?? 25)
  const factory: RuntimeFactory = runtimeFactory ?? ((opts) => makeSyncV2Runtime(opts))
  const queue: PersistentTaskQueue = getSyncV2Queue(runtimeOptions.syncDir, lockScope === undefined ? {} : { lockScope })

  interface RuntimeSlot {
    initialised?: Promise<SyncV2CoordinatorRuntime>
    cachedFingerprint?: string
  }
  const runtimeSlots = new Map<string, RuntimeSlot>()
  let running = false
  let activeRound: ActiveRound | null = null
  let idleWaiters: Array<() => void> = []
  const notifyIdle = (): void => {
    const waiters = idleWaiters
    idleWaiters = []
    for (const resolve of waiters) resolve()
  }

  const computeFingerprint = async (): Promise<string | undefined> => {
    if (runtimeFactory !== undefined) return undefined
    const readConfig = runtimeOptions.readConfig ?? ((dir: string) => readSyncConfig(dir))
    const cfg = await readConfig(runtimeOptions.syncDir).catch(() => null)
    const encrypted = await isHostChannelEncrypted({
      syncDir: runtimeOptions.syncDir,
      credentials: runtimeOptions.credentials,
      ...(runtimeOptions.readConfig === undefined ? {} : { readConfig: runtimeOptions.readConfig }),
    }).catch(() => false)
    return JSON.stringify({ cfg, encrypted })
  }

  const resolveRuntime = async (channel?: SyncTransportType): Promise<SyncV2CoordinatorRuntime> => {
    const key = channel ?? ''
    const slot = runtimeSlots.get(key) ?? {}
    runtimeSlots.set(key, slot)
    return await runWithSyncChannel(channel, async () => {
      const fingerprint = await computeFingerprint()
      if (slot.initialised !== undefined && (fingerprint === undefined || fingerprint === slot.cachedFingerprint)) {
        return await slot.initialised
      }
      slot.cachedFingerprint = fingerprint
      const pending = factory(runtimeOptions)
      slot.initialised = pending
      void pending.catch(() => {
        if (slot.initialised === pending) {
          slot.initialised = undefined
          slot.cachedFingerprint = undefined
        }
      })
      return await pending
    })
  }

  const runRound = async (
    req: { readonly maxTasks?: number; readonly signal?: AbortSignal; readonly trigger?: 'manual' | 'auto'; readonly channel?: SyncTransportType },
    prepare?: (runtime: SyncV2CoordinatorRuntime) => Promise<void>,
  ): Promise<RunOutcome> => {
    if (running) return { kind: 'busy' }
    running = true
    const controller = new AbortController()
    const round: ActiveRound = {
      controller,
      pollMs,
      cancelledTaskIds: new Set<string>(),
      committing: false,
      activeTaskId: null,
      activeTaskController: null,
      watchTimer: null,
    }
    activeRound = round
    const externalSignal = req.signal
    const onExternalAbort = (): void => {
      controller.abort()
    }
    if (externalSignal !== undefined) {
      if (externalSignal.aborted) controller.abort()
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }

    const control: SyncV2RuntimeControl = {
      onTaskActive(task: SyncTask): AbortSignal | undefined {
        const taskController = new AbortController()
        clearRoundWatch(round)
        round.activeTaskId = task.id
        round.activeTaskController = taskController
        let inFlight = false
        const poll = (): void => {
          if (inFlight) return
          inFlight = true
          void queue.isCancelRequested(task.id)
            .then((requested) => {
              if (requested) {
                round.cancelledTaskIds.add(task.id)
                if (round.activeTaskId === task.id) taskController.abort()
              }
            })
            .catch(() => undefined)
            .finally(() => {
              inFlight = false
            })
        }
        round.watchTimer = setInterval(poll, round.pollMs)
        round.watchTimer.unref?.()
        poll()
        return taskController.signal
      },
      onTaskInactive(taskId: string): void {
        if (round.activeTaskId !== taskId) return
        clearRoundWatch(round)
        round.activeTaskId = null
        round.activeTaskController = null
      },
      onEnterCommit(): void {
        round.committing = true
      },
      isTaskCancellationRequested(taskId: string): boolean {
        return round.cancelledTaskIds.has(taskId)
      },
    }

    try {
      if (lockScope === undefined) {
        throw new EnvironmentLockUnavailableError('sync-v2-run', 'unavailable', 'sync v2 lock scope not configured')
      }
      const report = await lockScope.runExclusive('sync-v2-run', async () => {
        return await runWithSyncChannel(req.channel, async () => {
          onV2Active?.()
          const resolved = await resolveRuntime(req.channel)
          if (prepare !== undefined) await prepare(resolved)
          return await resolved.runOnce({
            ...(req.maxTasks === undefined ? {} : { maxTasks: req.maxTasks }),
            signal: controller.signal,
            control,
          })
        })
      })
      return { kind: 'ran', report }
    } catch (error) {
      if (error instanceof EnvironmentLockUnavailableError) {
        return { kind: 'locked', reason: error.reason }
      }
      throw error
    } finally {
      clearRoundWatch(round)
      round.activeTaskId = null
      round.activeTaskController = null
      if (externalSignal !== undefined) externalSignal.removeEventListener('abort', onExternalAbort)
      if (activeRound === round) activeRound = null
      running = false
      notifyIdle()
    }
  }

  const coordinator: SyncV2RunCoordinator = {
    queue,
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      if (lockScope === undefined) {
        throw new EnvironmentLockUnavailableError('sync-v2-enqueue', 'unavailable', 'sync v2 lock scope not configured')
      }
      return await lockScope.runExclusive('sync-v2-enqueue', async () => {
        return await runWithSyncChannel(intent.channel, async () => {
          const resolved = await resolveRuntime(intent.channel)
          return await resolved.enqueue(intent)
        })
      })
    },
    async runOnce(req = {}): Promise<RunOutcome> {
      return await runRound(req)
    },
    async runAutoRound(intent, req = {}): Promise<RunOutcome> {
      const channel = req.channel ?? intent.channel
      return await runRound({ ...req, ...(channel === undefined ? {} : { channel }) }, async (resolved) => {
        await resolved.enqueue(intent)
      })
    },
    async requestCancel(taskId: string): Promise<CancelDecision> {
      const active = activeRound
      // 快路径：当前 active 任务无需先异步 peek，立即置位内存/AbortSignal 并持久化取消标记，
      // 保证「返回 abort-signalled」与「提交前检查一定看到」一致（窗口 A）。
      if (
        active !== null
        && !active.committing
        && active.activeTaskId === taskId
        && active.activeTaskController !== null
      ) {
        active.cancelledTaskIds.add(taskId)
        active.activeTaskController.abort()
        const persisted = await queue.requestCancel(taskId)
        if (persisted.kind === 'terminal') return persisted
        return { kind: 'abort-signalled', taskId }
      }
      const task = await queue.peek(taskId)
      if (task === null) return { kind: 'not-found', taskId }
      if (isTerminal(task.state)) return { kind: 'terminal', taskId, state: task.state }
      if (task.state === 'running') {
        const round = activeRound
        if (round !== null) {
          // commit boundary 同步置位后，任何对 running 的取消都是 too-late（不 abort、不改队列）。
          if (round.committing) return { kind: 'too-late', taskId, phase: 'committing' }
          if (round.activeTaskId === taskId && round.activeTaskController !== null) {
            round.cancelledTaskIds.add(taskId)
            round.activeTaskController.abort()
            const persisted = await queue.requestCancel(taskId)
            if (persisted.kind === 'terminal') return persisted
            return { kind: 'abort-signalled', taskId }
          }
        }
        // 非当前 active（另一进程 / 本进程但未到任务绑定）：只写持久取消标记。
        const persisted = await queue.requestCancel(taskId)
        if (persisted.kind === 'cancel-requested') round?.cancelledTaskIds.add(taskId)
        return persisted
      }
      // queued / paused：只取消指定任务。
      return await queue.requestCancel(taskId)
    },
    async setPaused(taskId: string, paused: boolean): Promise<TaskControlResult> {
      const task = await queue.peek(taskId)
      if (task === null) return { kind: 'not-found', taskId }
      if (task.state !== 'queued') return { kind: 'invalid-state', taskId, state: task.state }
      try {
        await queue.setPaused(taskId, paused)
        return { kind: 'ok', taskId, state: 'queued', paused }
      } catch (error) {
        const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
        if (code === 'task-not-found') return { kind: 'not-found', taskId }
        if (code === 'task-state') {
          const latest = await queue.peek(taskId)
          return latest === null
            ? { kind: 'not-found', taskId }
            : { kind: 'invalid-state', taskId, state: latest.state }
        }
        throw error
      }
    },
    invalidateRuntime(cause: 'credentials-changed' | 'config-changed'): void {
      void cause
      runtimeSlots.clear()
    },
    async reloadQueue(): Promise<void> {
      await queue.reload()
    },
    isRunning(): boolean {
      return running
    },
    async waitForIdle(): Promise<void> {
      while (running) {
        await new Promise<void>((resolve) => { idleWaiters.push(resolve) })
      }
    },
    abort(): void {
      activeRound?.controller.abort()
    },
  }
  return coordinator
}

export interface SyncV2AutoRoundHost {
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>
  runOnce(options?: {
    readonly maxTasks?: number
    readonly signal?: AbortSignal
    readonly trigger?: 'manual' | 'auto'
    readonly channel?: SyncTransportType
  }): Promise<{ readonly kind: 'ran'; readonly report: RunPendingReport } | { readonly kind: 'busy' }>
}

function toLegacyRunOutcome(outcome: RunOutcome): { readonly kind: 'ran'; readonly report: RunPendingReport } | { readonly kind: 'busy' } {
  if (outcome.kind === 'ran' || outcome.kind === 'busy') return outcome
  if (outcome.kind === 'locked') {
    throw new EnvironmentLockUnavailableError('sync-v2-run', outcome.reason as LockBlockReason)
  }
  throw new EnvironmentLockUnavailableError('sync-v2-run', 'unavailable', outcome.reason)
}

/**
 * 给 `makeHostV2AutosyncRunner` 的两调用协议做适配：`enqueue` 暂存、`runOnce` 在同一次 GLOBAL
 * 内入队并执行。仅用于自动轮（host-autosync 固定先 enqueue 后 runOnce）；手动入口仍走协调器
 * 的独立 enqueue/runOnce。
 */
export function createSyncV2AutoRoundHost(coordinator: SyncV2RunCoordinator): SyncV2AutoRoundHost {
  let staged: SyncV2RuntimeIntent | null = null
  return {
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      staged = intent
      return []
    },
    async runOnce(options = {}): Promise<{ readonly kind: 'ran'; readonly report: RunPendingReport } | { readonly kind: 'busy' }> {
      const intent = staged
      staged = null
      const outcome = intent === null
        ? await coordinator.runOnce(options)
        : await coordinator.runAutoRound(intent, options)
      return toLegacyRunOutcome(outcome)
    },
  }
}
