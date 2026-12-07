/**
 * 宿主运行时工厂（D3）：把 D1（executor + groups）与 D2（生产者/消费者）装成**一个对象**，
 * 让 `src/index.ts` 只需一行调用就能「入队 → 消费 → 任务状态变化」。
 *
 * 组装四样，全部复用既有实现，不新造第二套：
 * 1. **provider**：`host-diff.ts` 的 `resolveHostProviderSpec`（读 `sync-config.json` → spec，
 *    凭据按槽位现取）→ `createProvider`。未配置通道就抛，绝不猜默认通道。
 * 2. **baseline**：`baseline-store.ts` 的 `createBaselineStore`（`<syncDir>/v2/baseline/`，
 *    读不出就抛，不当成「没有基线」）。
 * 3. **remote 观测**：`providers/observe-*.ts` 的 observer（按通道 kind 选）。
 *    这是 R-01 的防线：**观测失败一律抛**，任务因此失败/重试；绝不把「没观测到」
 *    折成 `{status:'missing'}` —— 那等于告诉编排层「远端是空的」，下一步就是覆盖别人。
 * 4. **buildRequest**：用上面三样拼 `runSync` 的入参（`runKey = task.id`，一条任务一个分区）。
 *
 * 观测能力边界：`rest` / `github-rest` 两族没有 observer ⇒ `buildRequest` 抛
 * `remote-observer-unavailable`（非可重试），任务如实失败。不要用一个「空对象清单」冒充。
 * 加密通道同理：没有 `openSealed` 时 observer 返回 `corrupt/sealed-unreadable`，
 * 编排层按 R-02 拒绝，不会退化成明文比较。
 */
import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { ManifestV2, SyncProvider, SyncTask } from '../contracts.ts'
import type { RemoteObservation as OrchestratorObservation } from '../coordinator/safety-gate.ts'
import type { SyncRunInput, SyncGroup, SyncRunResult } from '../coordinator/sync-group.ts'
import type { TriggerSource } from '../coordinator/types.ts'
import { SyncTransportError } from '../../transport.ts'
import { createProvider } from '../providers/provider-factory.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { createGitObserver } from '../providers/observe-git.ts'
import { createS3Observer } from '../providers/observe-s3.ts'
import { createWebDavObserver } from '../providers/observe-webdav.ts'
import { createGistObserver } from '../providers/observe-gist.ts'
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import { resolveHostProviderSpec } from './host-diff.ts'
import { createBaselineStore, DEFAULT_BASELINE_GROUP } from './baseline-store.ts'
import type { BaselineStore } from './baseline-store.ts'
import { makeAdapterSectionSource } from './executor.ts'
import type { LocalSectionSource, SectionProgressEvent } from './executor.ts'
import { makeSyncV2Groups } from './groups.ts'
import { getSyncV2Queue } from './queue-registry.ts'
import { createSyncV2Engine } from './port.ts'
import type { SyncV2Engine } from './port.ts'
import { enqueueSyncTask, runPending, sectionOfTask, triggerOfTask } from './runner.ts'
import type { RunPendingReport } from './runner.ts'
import type { PersistentTaskQueue } from '../state/task-queue.ts'
import type { SyncV2HostDiffOptions } from './host-diff.ts'

export interface SyncV2RuntimeOptions {
  readonly syncDir: string
  readonly adapters: readonly ConfigAdapter<unknown>[]
  readonly host: HostContext
  readonly credentials: SyncV2HostDiffOptions['credentials']
  /** git 通道工作副本；缺省由 `host-diff` 报 `provider-unavailable`（不猜 `syncDir/work`）。 */
  readonly gitWorkdir?: string
  /** 同步组 id；缺省 `default`（与 baseline-store 的默认组同名）。 */
  readonly groupId?: string
  /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
  readonly objectsPrefix?: string
  readonly now?: () => number
  /** 测试注入：配置读取与 provider 构造（生产用缺省实现）。 */
  readonly readConfig?: SyncV2HostDiffOptions['readConfig']
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  /** 测试注入：观测器构造（缺省按 kind 选真实 observer）。 */
  readonly observerFactory?: (spec: ProviderSpec, objectsPrefix: string) => CapabilityAwareObserver | undefined
  /** 测试注入：本机分区面（缺省由 v1 适配器构造）。 */
  readonly local?: LocalSectionSource
}

/** 一次同步意图（通道由运行时决定，调用方只说「哪些分区」）。 */
export interface SyncV2RuntimeIntent {
  readonly sections: readonly SectionId[]
  readonly trigger?: TriggerSource
  readonly priority?: 0 | 1 | 2
}

export interface SyncV2Runtime {
  readonly engine: SyncV2Engine
  readonly queue: PersistentTaskQueue
  readonly providerId: string
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>
  runOnce(options?: { readonly maxTasks?: number; readonly signal?: AbortSignal }): Promise<RunPendingReport>
  /** 直接观测远端（诊断/预览可用）；失败即抛，不返回「空远端」。 */
  observe(): Promise<OrchestratorObservation>
  /** 把一条任务翻成 `runSync` 入参（诊断/测试可单看「这一条会带着什么观测去跑」）。 */
  buildRequestFor(task: SyncTask): Promise<SyncRunInput & { groupId: string; runKey: string }>
  /** 取该组的编排实例（与 `runSync` 用的是同一个；同样的 runKey 在飞去重才成立）。 */
  group(groupId: string): import('../coordinator/sync-group.ts').SyncGroup
  baseline(): Promise<ManifestV2 | null>
}

/** 按通道 kind 选 observer；没有 observer 的通道返回 `undefined`（如实缺失）。 */
function observerFor(
  spec: ProviderSpec,
  objectsPrefix: string | undefined,
): CapabilityAwareObserver | undefined {
  const prefix = objectsPrefix === undefined ? {} : { objectsPrefix }
  switch (spec.kind) {
    case 'git':
      return createGitObserver({ ...spec, ...prefix })
    case 'webdav':
      return createWebDavObserver({ ...spec, ...prefix })
    case 's3':
      return createS3Observer({ ...spec, ...prefix })
    case 'gist':
      return createGistObserver({ ...spec })
    default:
      return undefined
  }
}

/** provider 观测（三态）→ 编排层观测（三态）。缺 manifest 的 `ok` 视为观测不完整并抛。 */
function toOrchestratorObservation(
  observed: Awaited<ReturnType<CapabilityAwareObserver['observe']>>,
): OrchestratorObservation {
  if (observed.status === 'ok') {
    if (observed.manifest === undefined) {
      throw new SyncTransportError('remote observation is ok but carries no manifest', {
        kind: 'protocol',
        retryable: false,
        code: 'observation-incomplete',
      })
    }
    return { status: 'ok', manifest: observed.manifest }
  }
  if (observed.status === 'missing') return { status: 'missing' }
  return { status: 'corrupt', reason: observed.reason ?? 'unparsable' }
}

/**
 * 造运行时。**异步**是因为读 `sync-config.json` 与凭据解析都是异步的。
 *
 * 未配置通道 ⇒ 抛 `channel-unconfigured`：这是配置错误，不是「暂时没有可同步的东西」。
 * 用一个默认通道跑起来，等于往用户没配的地方写数据。
 */
export async function makeSyncV2Runtime(options: SyncV2RuntimeOptions): Promise<SyncV2Runtime> {
  const providerSpec = await resolveHostProviderSpec({
    syncDir: options.syncDir,
    credentials: options.credentials,
    ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
    ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
  })
  if (providerSpec === null) {
    throw new SyncTransportError(`no sync channel configured: ${options.syncDir}`, {
      kind: 'config',
      retryable: false,
      code: 'channel-unconfigured',
    })
  }

  // 收窄一次、之后一律用 `spec`：闭包里对 `providerSpec` 的收窄不可靠（会被判 possibly null）。
  const spec = providerSpec
  const provider = (options.providerFactory ?? createProvider)(spec)
  const observer =
    options.observerFactory === undefined
      ? observerFor(spec, options.objectsPrefix)
      : options.observerFactory(spec, options.objectsPrefix ?? '')
  const groupId = options.groupId ?? DEFAULT_BASELINE_GROUP
  const store: BaselineStore = createBaselineStore({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const local =
    options.local ??
    makeAdapterSectionSource({
      adapters: options.adapters,
      host: options.host,
      ...(options.now === undefined ? {} : { now: options.now }),
    })
  // 执行器只认识一个 onProgress 回调；「它现在在跑哪条任务」由 runOnce 在每次 claim 后绑定。
  let activeProgress: ((event: SectionProgressEvent) => void) | undefined
  const groups = makeSyncV2Groups({
    providers: [provider],
    local,
    ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
    onProgress: (event) => activeProgress?.(event),
  })
  const engine = createSyncV2Engine({ queue: getSyncV2Queue(options.syncDir), groups })
  const queue = getSyncV2Queue(options.syncDir)

  async function observe(): Promise<OrchestratorObservation> {
    if (observer === undefined) {
      throw new SyncTransportError(`remote observation is not available for channel kind ${spec.kind}`, {
        kind: 'config',
        retryable: false,
        code: 'remote-observer-unavailable',
      })
    }
    return toOrchestratorObservation(await observer.observe())
  }

  async function buildRequest(task: SyncTask): Promise<SyncRunInput & { groupId: string; runKey: string }> {
    const sectionId = sectionOfTask(task)
    if (sectionId === null) {
      throw new SyncTransportError(`task carries no sectionId: ${task.id}`, {
        kind: 'config',
        retryable: false,
        code: 'task-section-missing',
      })
    }
    // 观测先于基线：观测失败就别去读基线，避免「观测不可用」被后续步骤掩盖。
    const remote = await observe()
    const baseline = await store.read(task.groupId)
    // 触发档的解析**只有一处**（`runner.ts` 的 `triggerOfTask`）：队列 payload 的形状由那个文件
    // 定义（写入方 `enqueueSyncTask` 也在这里），在运行时再写一份就等于两份口径，缺省值迟早漂。
    // 缺省语义：payload 没有 trigger = `timer`（自动档，fail-closed）；没有任务上下文 = manual。
    const trigger = triggerOfTask(task)
    return {
      groupId: task.groupId,
      runKey: task.id,
      trigger,
      direction: 'push',
      baseline,
      remote,
      plan: [{ sectionId, providerId: task.providerId ?? provider.id }],
    }
  }

  return {
    engine,
    queue,
    providerId: provider.id,
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      return await enqueueSyncTask(queue, {
        groupId,
        providerId: provider.id,
        sections: intent.sections,
        ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }),
        ...(intent.priority === undefined ? {} : { priority: intent.priority }),
      })
    },
    async runOnce(runOptions = {}): Promise<RunPendingReport> {
      return await runPending(queue, engine, {
        buildRequest,
        // 绑定「当前任务」的进度通道：执行器回调只会打到当前这条任务上（串行消费）。
        attachProgress: (_task, report) => {
          activeProgress = report
          return () => {
            activeProgress = undefined
          }
        },
        ...(runOptions.maxTasks === undefined ? {} : { maxTasks: runOptions.maxTasks }),
        ...(runOptions.signal === undefined ? {} : { signal: runOptions.signal }),
      })
    },
    observe,
    buildRequestFor: buildRequest,
    group(groupId: string): SyncGroup {
      const group = groups(groupId)
      if (group === undefined) {
        throw new SyncTransportError(`no sync group for ${groupId}`, {
          kind: 'config',
          retryable: false,
          code: 'run-unknown-group',
        })
      }
      return group
    },
    async baseline(): Promise<ManifestV2 | null> {
      return await store.read(groupId)
    },
  }
}

/**
 * 给 `src/index.ts` 用的**同步** groups 工厂（index 那一行不能 await）。
 *
 * 构造期不读配置、不解析凭据：第一次 `run()` 才 `await makeSyncV2Runtime(options)`，
 * 之后把真正的 SyncGroup 换进缓存，后续 `runSync` 直接命中同一个实例（在飞去重才成立）。
 *
 * 代价（必须知道）：通道未配置时，错误发生在**第一轮同步**而不是装配期；表现为该轮任务失败
 * （`channel-unconfigured`，非可重试），不是「静默不干活」。要装配期就报错，用异步版
 * `makeSyncV2Runtime(...)`。
 */
export function makeLazySyncV2Groups(options: SyncV2RuntimeOptions): (groupId: string) => SyncGroup | undefined {
  const resolved = new Map<string, SyncGroup>()
  let initialised: Promise<SyncV2Runtime> | undefined

  return (groupId: string): SyncGroup | undefined => {
    const existing = resolved.get(groupId)
    if (existing !== undefined) return existing
    const lazy: SyncGroup = {
      groupId,
      mode: 'independent',
      async run(input: SyncRunInput & { readonly groupId: string; readonly runKey: string }): Promise<SyncRunResult> {
        initialised ??= makeSyncV2Runtime(options)
        const runtime = await initialised
        const group = runtime.group(input.groupId)
        const result = await group.run(input)
        resolved.set(input.groupId, group)
        return result
      },
    }
    return lazy
  }
}
