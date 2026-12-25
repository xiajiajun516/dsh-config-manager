/**
 * v2 的**宿主运行入口**（D3 / T4B）：统一委托唯一 `RunCoordinator`。
 *
 * 本文件保留既有宿主端口形状（手动路由 / 自动调度均从这里进入）：
 * 1. **唯一入口**：`enqueue` / `runOnce` / `requestCancel` / `setPaused` 全部落到
 *    `coordinator/run-coordinator.ts`；single-flight、GLOBAL、精准取消、commit boundary 都在协调器；
 * 2. **自动轮单锁**：`autoRoundHost` 适配 `host-autosync` 的「先 enqueue 后 runOnce」两调用协议，
 *    把入队与执行收进同一次 GLOBAL（外层锁忙时零队列写入、映射 skipped/mutation-locked）；
 * 3. **兼容旧宿主端口**：`SyncV2RunOutcome` 仍只暴露 ran/busy；锁忙以既有
 *    `EnvironmentLockUnavailableError` 抛出（`host-autosync` 既有映射与 `/run` 错误出口不变）。
 *
 * 本文件不碰 v1（`src/sync/*.ts`）、不改同步主按钮走向。
 */
import type { SyncTask } from '../contracts.ts'
import { SyncTransportError } from '../../transport.ts'
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { LockBlockReason } from '../../../utils/env-lock.ts'
import { runWithSyncChannel } from '../../sync-config.ts'
import type { SyncTransportType } from '../../sync-config.ts'
import type { CancelDecision, RunOutcome, SyncV2LockScope, TaskControlResult } from '../repair-contracts.ts'
import type { SyncV2RuntimeIntent, SyncV2RuntimeOptions } from './runtime.ts'
import type { RunPendingReport } from './runner.ts'
import { createSyncV2AutoRoundHost, createSyncV2RunCoordinator } from '../coordinator/run-coordinator.ts'
import { computeSyncChannelCredentialFingerprint } from './host-diff.ts'
import type {
  SyncV2AutoRoundHost,
  SyncV2CoordinatorRuntime,
  SyncV2CoordinatorRuntimeFactory,
} from '../coordinator/run-coordinator.ts'

/** 宿主层只需要运行时提供入队与单轮执行（测试可注入假实现）。 */
export type SyncV2RunRuntime = SyncV2CoordinatorRuntime
/** 运行时工厂；生产缺省 `makeSyncV2Runtime`，测试可注入假实现。 */
export type SyncV2RuntimeFactory = SyncV2CoordinatorRuntimeFactory

export interface SyncV2RunHostOptions extends SyncV2RuntimeOptions {
  /** T4A/T4B：GLOBAL mutation lock 作用域；入队与整轮 runOnce 在它之内执行（同链已持则复用）。 */
  readonly lockScope?: SyncV2LockScope
  /** 测试注入：替代 `makeSyncV2Runtime`（用于断言惰性次数与并发行为）。 */
  readonly runtimeFactory?: SyncV2RuntimeFactory
  /** BUG-13：v2 首轮激活时通知宿主停用 v1 `AutoSyncScheduler`，避免双调度器抢同一仓库/分支。 */
  readonly onV2Active?: () => void
  /** 跨进程取消请求轮询间隔（毫秒；缺省 25ms）。 */
  readonly taskCancelPollMs?: number
}

/** 一轮的结果（历史形状）：busy 是返回值不是异常；锁忙仍按既有错误抛出。 */
export type SyncV2RunOutcome =
  | { readonly kind: 'ran'; readonly report: RunPendingReport }
  | { readonly kind: 'busy' }

export interface SyncV2RunHost {
  /** 排任务（只入队，不消费）。通道未配置时抛 `channel-unconfigured`。 */
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>
  /** 消费一轮；已有轮在跑时回 `busy`。 */
  runOnce(options?: { readonly maxTasks?: number; readonly signal?: AbortSignal; readonly channel?: SyncTransportType }): Promise<SyncV2RunOutcome>
  /** 精准取消指定任务；不存在等语义见 `CancelDecision`（绝不无差别 abort 整轮）。 */
  requestCancel(taskId: string): Promise<CancelDecision>
  /** 暂停/恢复指定 queued 任务（非 queued 回 invalid-state，不 abort）。 */
  setPaused(taskId: string, paused: boolean): Promise<TaskControlResult>
  /** 兼容旧宿主端口：整轮中止（仅遗留调用；/tasks 已改为 requestCancel）。 */
  abort(): void
  /** 诊断用：当前是否有轮在跑。 */
  readonly isRunning: () => boolean
  /** 等待当前在跑的轮次结束（没在跑立即返回）；供手动入口先让后台自动轮次跑完再启动。 */
  waitForIdle(): Promise<void>
  /** 自动轮两调用协议的适配对象：enqueue 暂存 + runOnce 单次 GLOBAL 内入队并执行。 */
  readonly autoRoundHost: SyncV2AutoRoundHost
  /** 命名空间迁移等外部变化后让协调器丢弃缓存 runtime，下次按最新配置重建。 */
  invalidateRuntime(reason: string): void
}

/** 入队至少要一个分区：缺省猜「全部」就是替用户决定动哪些分区。 */
function assertSections(intent: SyncV2RuntimeIntent): void {
  if (intent.sections.length === 0) {
    throw new SyncTransportError('sync intent requires at least one section', {
      kind: 'config',
      retryable: false,
      code: 'sections-required',
    })
  }
}

function toLegacyOutcome(outcome: RunOutcome): SyncV2RunOutcome {
  if (outcome.kind === 'ran' || outcome.kind === 'busy') return outcome
  if (outcome.kind === 'locked') {
    throw new EnvironmentLockUnavailableError('sync-v2-run', outcome.reason as LockBlockReason)
  }
  throw new EnvironmentLockUnavailableError('sync-v2-run', 'unavailable', outcome.reason)
}

export function createSyncV2RunHost(options: SyncV2RunHostOptions): SyncV2RunHost {
  // 保留旧函数签名：拆开只属于宿主层的注入项后交给协调器（运行时选项仍由协调器原样下传）。
  const { runtimeFactory, onV2Active, lockScope, taskCancelPollMs, ...runtimeOptions } = options
  const fingerprintOptions = {
    syncDir: runtimeOptions.syncDir,
    credentials: runtimeOptions.credentials,
    ...(runtimeOptions.readConfig === undefined ? {} : { readConfig: runtimeOptions.readConfig }),
  }
  // 旧测试直接注入 runtimeFactory 时，惰性/指纹沿用「成功即复用」语义（见协调器 computeFingerprint）。
  const coordinator = createSyncV2RunCoordinator({
    ...runtimeOptions,
    ...(lockScope === undefined ? {} : { lockScope }),
    ...(runtimeFactory === undefined ? {} : { runtimeFactory }),
    ...(onV2Active === undefined ? {} : { onV2Active }),
    ...(taskCancelPollMs === undefined ? {} : { taskCancelPollMs }),
  })
  /**
   * H3：凭据值指纹（域分隔 SHA-256，只存内存）检查点。
   *
   * 协调器的 computeFingerprint 只含通道配置 + 加密布尔，同槽位密码 A→B 看不出来；这里在
   * 每次进入协调器前比较凭据指纹（含 ENCRYPT/DECRYPT 槽位名与值），变化即调用
   * `invalidateRuntime('credentials-changed')` 让协调器走同一工厂重建 runtime。指纹本身
   * 绝不写日志/盘；顺序化检查避免并发调用互相覆盖「上一次指纹」。
   */
  const lastCredentialFingerprints = new Map<string, string>()
  let fingerprintChain: Promise<void> = Promise.resolve()
  const ensureFreshRuntime = (channel?: SyncTransportType): Promise<void> => {
    const run = async (): Promise<void> => {
      const fingerprint = await runWithSyncChannel(channel, () => computeSyncChannelCredentialFingerprint(fingerprintOptions))
      const key = channel ?? ''
      const previous = lastCredentialFingerprints.get(key)
      if (previous === undefined) {
        lastCredentialFingerprints.set(key, fingerprint)
        return
      }
      if (fingerprint === previous) return
      lastCredentialFingerprints.set(key, fingerprint)
      coordinator.invalidateRuntime('credentials-changed')
    }
    const next = fingerprintChain.then(run, run)
    // 指纹计算失败不能把后续调用永久卡在 rejected 链上；本次按「没有变化」处理。
    fingerprintChain = next.catch(() => undefined)
    return next
  }
  const baseAutoRoundHost = createSyncV2AutoRoundHost(coordinator)
  const autoRoundHost: SyncV2AutoRoundHost = {
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      await ensureFreshRuntime(intent.channel)
      return await baseAutoRoundHost.enqueue(intent)
    },
    async runOnce(runOptions = {}): Promise<Awaited<ReturnType<SyncV2AutoRoundHost['runOnce']>>> {
      await ensureFreshRuntime(runOptions.channel)
      return await baseAutoRoundHost.runOnce(runOptions)
    },
  }
  return {
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      assertSections(intent)
      await ensureFreshRuntime(intent.channel)
      return await coordinator.enqueue(intent)
    },
    async runOnce(runOptions = {}): Promise<SyncV2RunOutcome> {
      await ensureFreshRuntime(runOptions.channel)
      const outcome = await coordinator.runOnce({
        ...(runOptions.maxTasks === undefined ? {} : { maxTasks: runOptions.maxTasks }),
        ...(runOptions.signal === undefined ? {} : { signal: runOptions.signal }),
        ...(runOptions.channel === undefined ? {} : { channel: runOptions.channel }),
        trigger: 'manual',
      })
      return toLegacyOutcome(outcome)
    },
    requestCancel: (taskId: string) => coordinator.requestCancel(taskId),
    setPaused: (taskId: string, paused: boolean) => coordinator.setPaused(taskId, paused),
    abort: () => coordinator.abort(),
    isRunning: () => coordinator.isRunning(),
    waitForIdle: () => coordinator.waitForIdle(),
    autoRoundHost,
    invalidateRuntime: (reason: string) => {
      void reason
      coordinator.invalidateRuntime('config-changed')
    },
  }
}
