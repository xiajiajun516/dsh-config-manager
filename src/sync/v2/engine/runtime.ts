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
import { randomUUID } from 'node:crypto'
import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { ContentHash, ManifestV2, ObjectPath, SealedBlob, SyncProvider, SyncTask } from '../contracts.ts'
import type { LandedObjectRecord } from '../coordinator/types.ts'
import { advanceLocalBaseline, buildRemoteManifest, tombstoneFloorOf } from './landed-baseline.ts'
import type { SectionDigest } from './landed-baseline.ts'
import type { RemoteObservation as OrchestratorObservation } from '../coordinator/safety-gate.ts'
import type { SyncRunInput, SyncGroup, SyncRunResult } from '../coordinator/sync-group.ts'
import type { SyncDirection, TriggerSource } from '../coordinator/types.ts'
import { SyncTransportError } from '../../transport.ts'
import { classifyError, toTaskError } from '../coordinator/errors.ts'
import { writeManifestV2 } from '../model/manifest.ts'
import { createProvider } from '../providers/provider-factory.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { createGistObserver } from '../providers/observe-gist.ts'
import { SYNC_V2_HISTORY_MANIFESTS_PREFIX, SYNC_V2_MANIFEST_KEY, observeRemote, observerCapabilitiesOf } from '../providers/observe.ts'
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import type { DetailedListing } from '../providers/listing.ts'
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import type {
  ConflictConvergenceEvidence,
  ConflictOwnershipProof,
  ConflictSupersedeCause,
  StoredConflictRecord,
} from '../state/conflict-store.ts'
import { createSyncV2BaseBlobStore } from '../state/base-blob-store.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import { createStateWriteLockGuard } from '../state/state-lock.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { writeGuarded } from '../providers/write-guard.ts'
import type { ExpectedCurrent } from '../providers/write-guard.ts'
import { invalidateV2WorkdirInspectCache } from '../../workdir/v2-workdir.ts'
import {
  createRemoteCiphertextProbe,
  decideChannelEncryption,
  resolveHostChannelCipher,
  resolveHostChannelEncryption,
  resolveHostProviderSpec,
} from './host-diff.ts'
import { composeProviderStack } from '../security/provider-stack.ts'
import type { ProviderStackEncryption } from '../security/provider-stack.ts'
import { createBaselineStore, DEFAULT_BASELINE_GROUP } from './baseline-store.ts'
import type { BaselineStore } from './baseline-store.ts'
import { makeAdapterSectionSource } from './executor.ts'
import type {
  ConflictStatePort,
  LocalObjectChangeEvent,
  LocalSectionSource,
  SectionProgressEvent,
  RemoteTombstoneFacts,
} from './executor.ts'
import type { ScanScopeProvider } from './section-scan.ts'
import { makeSyncV2Groups } from './groups.ts'
import { createSyncV2LocalReaders } from './local-readers.ts'
import { getSyncV2Queue } from './queue-registry.ts'
import { createSyncV2Engine } from './port.ts'
import type { SyncV2Engine } from './port.ts'
import { directionOfTask, enqueueSyncTask, runPending, sectionOfTask, triggerOfTask } from './runner.ts'
import type { RunPendingReport } from './runner.ts'
import type { PersistentTaskQueue } from '../state/task-queue.ts'
import { createV2UnlandedStore } from '../state/unlanded-store.ts'
import type { V2SectionLandingOutcome } from '../state/unlanded-store.ts'
import type {
  PluginRemovalConflictItem,
  PluginRemovalReportItem,
  PluginRemovalSkippedItem,
} from '../../plugin-removal-apply.ts'
import type { SyncV2PluginPolicyProvider, SyncV2PluginSyncSummary } from './apply/plugin-policy.ts'
import type { SyncV2HostDiffOptions } from './host-diff.ts'
import type { LocalBaselineAdvanceInput, RemoteManifestBuildInput } from './landed-baseline.ts'

/** 远端清单 CAS 的最大尝试次数（BUG-08）：首写 + 至多两次「重观测后重算」。 */
const MANIFEST_CAS_MAX_ATTEMPTS = 3

export interface SyncV2RuntimeOptions {
  readonly syncDir: string
  readonly adapters: readonly ConfigAdapter<unknown>[]
  readonly host: HostContext
  readonly credentials: SyncV2HostDiffOptions['credentials']
  /** git 通道工作副本；缺省由 `host-diff` 报 `provider-unavailable`（不猜 `syncDir/work`）。 */
  readonly gitWorkdir?: string
  /** 活取扫描作用域（提供 `includeItems` 白名单，使 run 与 dashboard/diff 扫描范围一致）。 */
  readonly scope?: ScanScopeProvider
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
  /** 可选实时进度回调（供宿主 `RunRegistry` 同步刷新「运行中」页面进度条与日志）。 */
  readonly onProgress?: (event: SectionProgressEvent) => void
  /** #178 / #176：插件删除/安装策略提供器（缺省不执行跟随卸载与安装门控）。 */
  readonly pluginPolicy?: SyncV2PluginPolicyProvider
}

/** 一次同步意图（通道由运行时决定，调用方只说「哪些分区」）。 */
export interface SyncV2RuntimeIntent {
  readonly sections: readonly SectionId[]
  readonly trigger?: TriggerSource
  readonly direction?: SyncDirection
  readonly priority?: 0 | 1 | 2
}

/**
 * 本轮一次提交的**两段调用形状**（R1 冻结面；BUG-02 / BUG-05 / BUG-07 的接口）。
 *
 * 分家的判据就一句话：本机基线只按「本轮逐对象落地记录」推进（`baselineAdvance`），
 * 远端新清单只按「执行前捕获的远端 + 本轮已提交对象」构造（`manifestBuild`）。
 * 两段共用同一批对象记录，但**输入的历史来源互不相交** —— 混用正是三条 P0 的来源。
 * 本体在 `landed-baseline.ts`；在 BUG-02/05/07 把 `computeNextBaseline` 拆掉之前，
 * 本接口只声明形状，不接线。
 */
export interface SyncV2CommitShape {
  readonly baselineAdvance: LocalBaselineAdvanceInput
  readonly manifestBuild: RemoteManifestBuildInput
}

export interface SyncV2Runtime {
  readonly engine: SyncV2Engine
  readonly queue: PersistentTaskQueue
  readonly providerId: string
  enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]>
  runOnce(options?: SyncV2RuntimeRunOptions): Promise<RunPendingReport>
  /** 直接观测远端（诊断/预览可用）；失败即抛，不返回「空远端」。 */
  observe(): Promise<OrchestratorObservation>
  /** 把一条任务翻成 `runSync` 入参（诊断/测试可单看「这一条会带着什么观测去跑」）。 */
  buildRequestFor(task: SyncTask): Promise<SyncRunInput & { groupId: string; runKey: string }>
  /** 取该组的编排实例（与 `runSync` 用的是同一个；同样的 runKey 在飞去重才成立）。 */
  group(groupId: string): import('../coordinator/sync-group.ts').SyncGroup
  baseline(): Promise<ManifestV2 | null>
}

/**
 * T4B：协调器对单轮运行的控制面（只含 active task 绑定/取消检查点/提交边界）。
 * 直接调用 runtime 的单测/诊断可不传（行为退化为无协调器，仍受 round signal 约束）。
 */
export interface SyncV2RuntimeControl {
  /** 任务成为当前 active task；返回任务专属 AbortSignal（可缺省）。 */
  onTaskActive(task: SyncTask): AbortSignal | undefined
  /** 当前任务结束，清除 active 绑定。 */
  onTaskInactive(taskId: string): void
  /** 同步提交边界置位；之后到达的取消一律 too-late。 */
  onEnterCommit(): void
  /**
   * 同步查询本轮内存中的任务取消事实（active requestCancel 即刻置位；跨进程持久标记
   * 仍以提交前的持久化复查为准）。用于提交边界处与 enterCommit 之间的同步判定。
   */
  isTaskCancellationRequested?(taskId: string): boolean
}

export interface SyncV2RuntimeRunOptions {
  readonly maxTasks?: number
  readonly signal?: AbortSignal
  /** T4B 协调器注入的运行控制面（正式入口必经；直接 runtime 调用可省略）。 */
  readonly control?: SyncV2RuntimeControl
}

/**
 * 按通道 kind 选 observer；没有 observer 的通道返回 `undefined`（如实缺失）。
 *
 * BUG-14：观测必须吃**同一个** provider 栈（`stack.provider`）。原先 git/webdav/s3 三个
 * `createXxxObserver` 各自 `new` 一个裸 provider —— 那套没有分块层，`chunks/*` 会被当成
 * 逻辑对象列进清单；加密通道下也没有解密层，只能靠 `openSealed` 旁路。层序与块命名空间
 * 只允许 `composeProviderStack` 决定一次，所以这里改成在已建好的栈上装观测。
 */
function observerFor(
  spec: ProviderSpec,
  provider: SyncProvider & DetailedListing,
  objectsPrefix: string | undefined,
  openSealed?: (blob: SealedBlob) => Promise<Uint8Array>,
): CapabilityAwareObserver | undefined {
  switch (spec.kind) {
    case 'git':
    case 'webdav':
    case 's3':
      return observerOverProvider(provider, objectsPrefix, openSealed)
    case 'gist':
      // gist 没有对象级清单，观测恒 `unsupported`；但仍要构造 provider，让「gistId 非法 /
      // 令牌缺失」这类配置错误在装配期就暴露，而不是等用户点了同步才报。
      return createGistObserver({ ...spec, ...(openSealed === undefined ? {} : { openSealed }) })
    default:
      return undefined
  }
}

/**
 * 在已建好的 provider 栈上装观测器。
 *
 * `connect` 惰性一次（与通道 observer 原来的时序一致：真正可达性由三态观测自己证明）；
 * 能力位由**实例**派生而不是手写，避免「provider 声明了什么」与「观测报了什么」不一致。
 */
function observerOverProvider(
  provider: SyncProvider & DetailedListing,
  objectsPrefix: string | undefined,
  openSealed?: (blob: SealedBlob) => Promise<Uint8Array>,
): CapabilityAwareObserver {
  const capabilities = observerCapabilitiesOf(provider)
  let connected = false
  return {
    capabilities: () => [...capabilities],
    async observe() {
      if (!connected) {
        await provider.connect()
        connected = true
      }
      return await observeRemote({
        source: provider,
        capabilities,
        manifestKey: SYNC_V2_MANIFEST_KEY,
        objectsPrefix: objectsPrefix ?? '',
        ...(openSealed === undefined ? {} : { openSealed }),
      })
    },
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
/**
 * C3：`landedObjects` 是协议必填项。
 *
 * 为什么不能默认成 `[]`：「执行器没上报」与「本轮确实一个对象都没落地」是两件完全不同的事。
 * 前者意味着协议被破坏（旧执行器 / 桩实现漏填），把它当零落地会让基线在毫无依据的情况下
 * 升一个代次，并让后续的清单提交基于一份空增量。宁可在这里显式失败。
 */
function requireLandedObjects(result: SyncRunResult, taskId: string): readonly LandedObjectRecord[] {
  const landed = result.landedObjects
  if (!Array.isArray(landed)) {
    throw new SyncTransportError(`sync run reported no landedObjects: ${taskId}`, {
      kind: 'protocol',
      retryable: false,
      code: 'landed-objects-missing',
    })
  }
  return landed
}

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
  // P0-04 红线：v2 尚未接入端到端对象加密，检测到通道已配置加密密码时必须 fail-closed 拒绝，
  // 绝不允许把用户期望加密的配置明文推送到远端或落盘明文账本。
  //
  // ISSUE #186：这里**只问本地槽位**（装配期还没有远端观测）。完整判定 =
  // `decideChannelEncryption(本地槽位 ∪ 远端事实)`，在每轮的 `buildRequest` 里做 ——
  // 因为远端事实只有观测到手之后才存在。
  const assemblyDecision = await resolveHostChannelEncryption({
    syncDir: options.syncDir,
    credentials: options.credentials,
    ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
  })
  const encrypted = assemblyDecision.state === 'encrypted'
  /**
   * 远端密文事实探针（ISSUE #186）：同一份观测只判定一次，且**没有任何 I/O**。
   * 逐轮复用同一份观测即可，不必（也不许）为判定额外读一趟远端。
   */
  const encryptionProbe = createRemoteCiphertextProbe()
  // 收窄一次、之后一律用 `spec`：闭包里对 `providerSpec` 的收窄不可靠（会被判 possibly null）。
  const spec = providerSpec
  let openSealed: ((blob: SealedBlob) => Promise<Uint8Array>) | undefined
  // BUG-14：provider 栈只允许**一处**装配（`chunked → encrypted → inner`）。
  // 今天 executor / observer / remoteReader 各自拼一遍，导致 chunks/* 进清单、密文哈希域错配。
  let encryption: ProviderStackEncryption | undefined
  if (encrypted) {
    const resolvedCipher = await resolveHostChannelCipher({
      syncDir: options.syncDir,
      credentials: options.credentials,
      ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
    })
    if (resolvedCipher === null) {
      throw new SyncTransportError('encrypted sync channel requires password in credentials slot', {
        kind: 'auth',
        retryable: false,
        code: 'credential-missing',
      })
    }
    openSealed = (blob) => resolvedCipher.cipher.open(blob)
    encryption = { cipher: resolvedCipher.cipher, keyId: resolvedCipher.keyId }
  }
  const stack = composeProviderStack((options.providerFactory ?? createProvider)(spec), {
    ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
    ...(encryption === undefined ? {} : { encryption }),
    chunking: true,
  })
  const provider = stack.provider
  const observer =
    options.observerFactory === undefined
      ? observerFor(spec, provider, options.objectsPrefix, openSealed)
      : options.observerFactory(spec, options.objectsPrefix ?? '')
  const groupId = options.groupId ?? DEFAULT_BASELINE_GROUP
  // BUG-20：四域状态写路径统一走 src/utils/env-lock.ts（仅在宿主已挂载 mutationLock 时接入，
  // 避免未构造宿主锁的纯内存单测误触发 EnvironmentLockUnavailableError）。
  const lockSource = options.host.mutationLock === undefined ? undefined : () => options.host.mutationLock
  const baselineWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-baseline-write')
  const ledgerWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-ledger-write')
  const conflictWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-conflict-write')
  const unlandedWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-unlanded-write')
  const store: BaselineStore = createBaselineStore({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(baselineWriteLock === undefined ? {} : { writeLock: baselineWriteLock }),
  })
  const unlandedStore = createV2UnlandedStore({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(unlandedWriteLock === undefined ? {} : { writeLock: unlandedWriteLock }),
  })
  const conflictStore = createSyncV2ConflictStore({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(conflictWriteLock === undefined ? {} : { writeLock: conflictWriteLock }),
  })
  const localBase =
    options.local ??
    makeAdapterSectionSource({
      adapters: options.adapters,
      host: options.host,
      ...(options.scope === undefined ? {} : { scope: options.scope }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.pluginPolicy === undefined ? {} : { pluginPolicy: options.pluginPolicy }),
      // BUG-12：通道加密态必须进分区扫描，否则 `manifest.sections[id].encrypted` 说假话
      // （撤销账本 `activeLocalChange` 的 `event.encrypted` 正是从分区摘要取的）。
      encrypted,
    })
  // T3：把冲突状态机只读桥接到本机源上（executor 经 LocalSectionSource.conflictState 消费
  // durable intent；写入仍只走 onConflict / onPathConverged）。不修改调用方传入的 local 对象。
  const conflictState: ConflictStatePort = {
    list: () => conflictStore.list(),
  }
  const local: LocalSectionSource = {
    scan: (section) => localBase.scan(section),
    ...(localBase.cachedSectionDigest === undefined
      ? {}
      : { cachedSectionDigest: (section: SectionId) => localBase.cachedSectionDigest!(section) }),
    ...(localBase.resetSectionDigests === undefined
      ? {}
      : { resetSectionDigests: () => localBase.resetSectionDigests!() }),
    ...(localBase.writeObject === undefined
      ? {}
      : {
          writeObject: (section: SectionId, path: ObjectPath, body: Uint8Array, expectedHash: ContentHash | null) =>
            localBase.writeObject!(section, path, body, expectedHash),
        }),
    ...(localBase.readCurrentHash === undefined
      ? {}
      : { readCurrentHash: (section: SectionId, path: ObjectPath) => localBase.readCurrentHash!(section, path) }),
    ...(localBase.removeObject === undefined
      ? {}
      : {
          removeObject: (section: SectionId, path: ObjectPath, expectedHash: ContentHash) =>
            localBase.removeObject!(section, path, expectedHash),
        }),
    conflictState,
  }
  // 执行器只认识一个 onProgress 回调；「它现在在跑哪条任务」由 runOnce 在每次 claim 后绑定。
  let activeProgress: ((event: SectionProgressEvent) => void) | undefined
  let activeLocalChange: ((event: LocalObjectChangeEvent) => Promise<void>) | undefined
  let activeNotices: Set<string> | undefined
  let activePluginSummary: ((summary: SyncV2PluginSyncSummary) => void) | undefined
  /** T3：当前任务是否消费了会改动远端的 pending 裁决（决定是否补远端 manifest 收尾）。 */
  let taskPendingRemoteMutation = false
  const localReaders = createSyncV2LocalReaders({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const ledger = createSyncV2Ledger({
    syncDir: options.syncDir,
    ...(ledgerWriteLock === undefined ? {} : { writeLock: ledgerWriteLock }),
  })
  const baseBlobs = createSyncV2BaseBlobStore({
    syncDir: options.syncDir,
    ...(encryption === undefined ? {} : { encryption }),
    ...(options.now === undefined ? {} : { now: options.now }),
  })
/** 执行前捕获的远端墓碑事实：`buildRequest` 里绑一次，整个任务期间由执行器按需读取。 */
let activeRemoteTombstones: RemoteTombstoneFacts | undefined
const groups = makeSyncV2Groups({
    providers: [provider],
    local,
    ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
    getBaseline: (gid) => store.read(gid),
    readBaseBytes: async (path, hash) => {
      const fromBase = await baseBlobs.get(hash)
      if (fromBase !== null) return fromBase
      const fromLedger = await ledger.readBlob(hash)
      if (fromLedger !== null) return fromLedger
      return localReaders.readObjectBytes(path, hash)
    },
    onBaseBlob: async (hash, bytes) => {
      await baseBlobs.put(bytes, hash)
    },
    onLocalChange: async (event) => {
      if (activeLocalChange !== undefined) await activeLocalChange(event)
    },
    onConflict: async (
      record: StoredConflictRecord,
      meta?: {
        readonly supersedeCause?: ConflictSupersedeCause
        readonly ownership?: ConflictOwnershipProof
      },
    ) => {
      const recordOptions = meta === undefined
        ? undefined
        : {
            ...(meta.supersedeCause === undefined ? {} : { supersedeCause: meta.supersedeCause }),
            ...(meta.ownership === undefined ? {} : { ownership: meta.ownership }),
          }
      await conflictStore.record(
        record,
        recordOptions,
      )
    },
    onPathConverged: async (path, evidence?: ConflictConvergenceEvidence) => {
      if (evidence?.pending === true && evidence.remoteMayChange === true) {
        taskPendingRemoteMutation = true
      }
      await conflictStore.convergePath(path, evidence)
    },
    onProgress: (event) => {
      activeProgress?.(event)
      options.onProgress?.(event)
    },
    onNotice: (notice) => activeNotices?.add(notice),
    host: options.host,
    ...(options.pluginPolicy === undefined ? {} : { pluginPolicy: options.pluginPolicy }),
    onPluginSyncSummary: (summary) => activePluginSummary?.(summary),
    // BUG-04：删除判定的事实来源只能是「执行前捕获的已提交远端清单」（DD-05）。
    // 用 getter 而不是值：组/执行器在装配期就建好，而事实是**每轮**才有的。
    remoteTombstones: () => activeRemoteTombstones,
  })
  // BUG-09 + BUG-20：队列首开回收 + 写操作统一走 env-lock
  const queue = getSyncV2Queue(options.syncDir, lockSource === undefined ? {} : { mutationLock: lockSource })
  const engine = createSyncV2Engine({ queue, groups })
  const nowIso = (): string => new Date((options.now ?? Date.now)()).toISOString()

  async function computeNextBaseline(
    prev: ManifestV2 | null,
    targetGroupId: string,
    sectionId: SectionId,
    landed: readonly LandedObjectRecord[],
    remoteObservation: OrchestratorObservation | undefined,
  ): Promise<{ manifest: ManifestV2; digest?: SectionDigest; deviceId: string }> {
    // BUG-02：对象真相**只**来自本轮逐对象落地记录。
    // SYNC-FAST：分区摘要优先取「本轮扫描刚算出来的那份」，不再为算摘要把整个分区重读一遍 ——
    // 那一步是「进度 100% 却卡住」的真身：2074 个文件的 skills 分区，对象搬运 6 秒跑完，
    // 随后重扫要 8 分钟（慢盘/杀软更久），而界面上的数字早就停在 2074/2074。
    // 缓存由执行器本轮 `scan()` 写入、每轮开始清空，所以拿不到旧值；没有缓存才退回重扫。
    const cachedDigest = local.cachedSectionDigest?.(sectionId);
    const after = cachedDigest === undefined ? await local.scan(sectionId) : undefined;
    const deviceId = (await localReaders.currentDeviceId()) ?? after?.manifest.deviceId ?? prev?.deviceId ?? 'local-device';
    const sectionDigest = cachedDigest ?? after?.manifest.sections[sectionId];
    // BUG-05：首次配对（`prev === null`）绝不拿远端清单的 objects 当历史——那会把本机本轮
    // 没参与的分区写进基线，下一轮就按「本机全删、远端未改」把远端清空。
    // 但**代次链**仍然要接上：远端已提交清单就是本轮基线的祖先，只借它的 generation，不借条目。
    const chainBase =
      prev ??
      (remoteObservation?.status === 'ok'
        ? {
            ...remoteObservation.manifest,
            objects: {},
            tombstones: {},
            sections: {} as ManifestV2['sections'],
          }
        : null)
    const manifest = advanceLocalBaseline({
      groupId: targetGroupId,
      previous: chainBase,
      landed,
      deviceId,
      providerId: provider.id,
      capabilitiesUsed: [...provider.capabilities],
      at: nowIso(),
      ...(sectionDigest === undefined ? {} : { sections: { [sectionId]: sectionDigest } }),
    })
    // 分区摘要一并交出：`buildRemoteManifest` 要用它，避免收尾再扫一次本机（BUG-08）。
    return { manifest, ...(sectionDigest === undefined ? {} : { digest: sectionDigest }), deviceId }
  }

  async function observe(): Promise<OrchestratorObservation> {
    if (observer === undefined) {
      throw new SyncTransportError(`remote observation is not available for channel kind ${spec.kind}`, {
        kind: 'config',
        retryable: false,
        code: 'remote-observer-unavailable',
      })
    }
    const observed = toOrchestratorObservation(await observer.observe())
    // BUG-07：CAS 期望值在**执行前**这次观测上捕获。收尾再读一次远端算 hash 就是 TOCTOU ——
    // 执行期间别人推进了远端，那次重读会把「别人的新值」当成「我该覆盖的旧值」。
    if (observed.status !== 'ok') return observed
    return { ...observed, manifestHash: hashBytes(writeManifestV2(observed.manifest)) }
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
    // ISSUE #186：加密判定的输入 = 本地槽位 ∪ **本次观测**的远端事实。
    // 「远端早就是密文、本地密码被清空（或换机没迁凭据）」这一档，任何写入都是往密文堆里掺
    // 明文，且不可逆 —— 必须在执行前拒绝，绝不许压成「未配置加密」后照常明文同步。
    // 抛在 `buildRequest` 里 = 该任务失败、零远端写入（执行器还没拿到这一条请求）。
    const encryptionDecision = decideChannelEncryption({
      localSlotHasPassword: encrypted,
      remote: encryptionProbe.factOf(remote),
    })
    if (encryptionDecision.state === 'refused') {
      // 只带固定 token：不含密码、不含路径，也不夹带底层 message。
      throw new SyncTransportError(
        `sync-v2:${encryptionDecision.code}: channel=${spec.kind} evidence=${encryptionDecision.evidence}`,
        { kind: 'config', retryable: false, code: encryptionDecision.code },
      )
    }
    // BUG-04：把**执行前**这份已提交远端清单的墓碑事实绑给执行器（DD-05）。
    // 观测不是 ok（missing / corrupt）就不给事实 —— 执行器按「无法证明删除」保守拒绝。
    activeRemoteTombstones =
      remote.status === 'ok'
        ? {
            tombstones: remote.manifest.tombstones,
            // 读侧口径：字段缺失 ⇒ null = 水位未知（保守）；0 ⇒ 0 = 从未淘汰。
            minTombstoneGeneration: tombstoneFloorOf(remote.manifest),
          }
        : undefined
    const baseline = await store.read(task.groupId)
    // 触发档的解析**只有一处**（`runner.ts` 的 `triggerOfTask`）：队列 payload 的形状由那个文件
    // 定义（写入方 `enqueueSyncTask` 也在这里），在运行时再写一份就等于两份口径，缺省值迟早漂。
    // 缺省语义：payload 没有 trigger = `timer`（自动档，fail-closed）；没有任务上下文 = manual。
    const trigger = triggerOfTask(task)
    const direction = directionOfTask(task)
    return {
      groupId: task.groupId,
      runKey: task.id,
      trigger,
      direction,
      baseline,
      remote,
      // BUG-12：加密通道必须原样透传给编排层（`evaluateRemoteSafety` 的 R-02 sections
      // 空集检查靠它生效），绝不缺省成 false 让密文通道按明文规则放行。
      encrypted,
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
        ...(intent.direction === undefined ? {} : { direction: intent.direction }),
        ...(intent.priority === undefined ? {} : { priority: intent.priority }),
      })
    },
    async runOnce(runOptions: SyncV2RuntimeRunOptions = {}): Promise<RunPendingReport> {
      interface PendingGroup {
        /** 本机基线（收尾 `store.write` 的那份）。 */
        localManifest: ManifestV2
        /** 本轮真正写成功的对象记录；412 重算时**原样复用**，不重建。 */
        committed: LandedObjectRecord[]
        /** 执行前的本机基线；只用于墓碑/分区比较，重试期间**不许变**。 */
        baseline: ManifestV2 | null
        /** 执行前捕获的远端观测（含 `manifestHash`）；冲突重试时换新，committed 不换。 */
        observed: OrchestratorObservation | undefined
        /** 本轮已提交对象的分区摘要。 */
        sections: ManifestV2['sections']
        deviceId: string
        wroteRemote: boolean
      }
      const pendingByGroup = new Map<string, PendingGroup>()
      const lastRemoteByTask = new Map<string, OrchestratorObservation>()
      const runNotices = new Set<string>()
      const pluginRemovals: PluginRemovalReportItem[] = []
      const pluginRemovalSkipped: PluginRemovalSkippedItem[] = []
      const pluginRemovalConflicts: PluginRemovalConflictItem[] = []
      const recordedTaskOutcome = new Set<string>()
      const deferredLandedSections: SectionId[] = []
      const deferredUnlandedSections: SectionId[] = []
      const roundUnlandedOutcomes: V2SectionLandingOutcome[] = []
      activeNotices = runNotices
      activePluginSummary = (summary) => {
        pluginRemovals.push(...summary.removals)
        pluginRemovalSkipped.push(...summary.skipped)
        pluginRemovalConflicts.push(...summary.conflicts)
      }
      let sawPullRemoteMissing = false
      let sawAnyNonPullOrRemoteOk = false
      // P2-01 / BUG-10：按单条任务（单分区）隔离撤销账本 txId。
      // 不论任务成功、失败还是被取消，只要已改写本机（records > 0），都必须在任务收尾
      // （onTaskSuccess / 下一条任务 buildRequest / runOnce finally）落 `.done`，
      // 否则已落地对象留在未提交态，无法被撤销。
      let currentTaskLedger: { txId: string; seq: number; records: number } | undefined
      const commitTaskLedger = async (): Promise<void> => {
        const finished = currentTaskLedger
        currentTaskLedger = undefined
        if (finished !== undefined && finished.records > 0) {
          await ledger.commitTx(finished.txId)
        }
      }
      const prefix = (options.objectsPrefix ?? '').replace(/^\/+/, '').replace(/\/+$/, '')
      const manifestKey = prefix === '' ? SYNC_V2_MANIFEST_KEY : `${prefix}/${SYNC_V2_MANIFEST_KEY}`

      const resolveInitialManifestExpected = async (
        remoteObs: OrchestratorObservation | undefined,
      ): Promise<ExpectedCurrent> => {
        if (remoteObs?.status !== 'ok') return { kind: 'absent' }
        // BUG-07：只用**执行前**捕获的 hash。这里绝不再 `provider.read` —— 那次重读会把
        // 「执行期间别人推进的远端」读成新的期望值，CAS 于是永远成立，等于无条件覆盖。
        // 观测没带 hash 时（外部构造的观测）退回对**同一份已捕获对象**重算，仍不是重读。
        const hash = remoteObs.manifestHash ?? hashBytes(writeManifestV2(remoteObs.manifest))
        return { kind: 'hash', hash }
      }

      /** 远端历史清单归档保留上限（仅 S3 / WebDAV；只裁剪 `history/manifests/` 下的过期清单，绝不触碰对象/chunks）。 */
      const MAX_HISTORY_MANIFESTS = 50
      const archiveAndTrimHistoryManifest = async (manifest: ManifestV2): Promise<void> => {
        if (provider.kind !== 's3' && provider.kind !== 'webdav') return
        const gen = String(Math.max(0, Math.floor(manifest.generation))).padStart(9, '0')
        const compactAt = manifest.createdAt.replace(/[^0-9TZ]/g, '').slice(0, 16) || '00000000T000000Z'
        const shortId = randomUUID().replace(/-/g, '').slice(0, 8)
        const archiveKey = `${SYNC_V2_HISTORY_MANIFESTS_PREFIX}v2-${gen}-${compactAt}-${shortId}.json`
        await provider.write(archiveKey, writeManifestV2(manifest))
        if (!provider.capabilities.has('delete') || !provider.capabilities.has('list')) return
        const refs = await provider.list(SYNC_V2_HISTORY_MANIFESTS_PREFIX).catch(() => [])
        const archiveKeys = refs
          .map((ref) => ref.key)
          .filter((k) => k.startsWith(SYNC_V2_HISTORY_MANIFESTS_PREFIX) && k.endsWith('.json'))
          .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
        for (const staleKey of archiveKeys.slice(MAX_HISTORY_MANIFESTS)) {
          await provider.remove(staleKey).catch(() => undefined)
        }
      }

      /**
       * 按组提交远端清单（BUG-08）。返回实际尝试次数（供 R4 崩溃注入观测）。
       *
       * 收敛点**只有这一处**：`kind === 'conflict'` 且未到上限 ⇒ 重新观测取新期望值，
       * 用**同一批 committed + 同一份 baseline** 重算清单再试。`baseline` 在重试期间不许变
       * （它是本机真相，不因远端推进而改）。三次仍冲突就原样抛，绝不降级成无条件写。
       */
      const commitRemoteManifest = async (
        targetGroupId: string,
        entry: {
          committed: readonly LandedObjectRecord[]
          baseline: ManifestV2 | null
          observed: OrchestratorObservation | undefined
          sections: ManifestV2['sections']
          deviceId: string
        },
      ): Promise<number> => {
        let observed = entry.observed
        for (let attempt = 1; attempt <= MANIFEST_CAS_MAX_ATTEMPTS; attempt += 1) {
          const expected = await resolveInitialManifestExpected(observed)
          const next = buildRemoteManifest({
            groupId: targetGroupId,
            observed: observed?.status === 'ok' ? observed.manifest : null,
            baseline: entry.baseline,
            committed: entry.committed,
            deviceId: entry.deviceId,
            providerId: provider.id,
            capabilitiesUsed: [...provider.capabilities],
            at: nowIso(),
            sections: entry.sections,
          })
          try {
            const writeRes = await writeGuarded(provider, manifestKey, writeManifestV2(next), expected)
            if (writeRes.degraded && writeRes.notice !== undefined) {
              runNotices.add(writeRes.notice)
            }
            // Phase 5B：S3 / WebDAV 主清单提交成功后追加不可变历史清单归档（失败不阻断已成功的提交）。
            await archiveAndTrimHistoryManifest(next).catch(() => {
              runNotices.add('history-manifest-archive-failed')
            })
            return attempt
          } catch (error) {
            const conflict = error instanceof SyncTransportError && error.kind === 'conflict'
            if (!conflict || attempt === MANIFEST_CAS_MAX_ATTEMPTS) throw error
            // 重观测：拿新 hash 与新清单，但 committed / baseline 一律不动。
            const fresh = await observe()
            if (fresh.status === 'corrupt') throw error
            observed = fresh
          }
        }
        throw new SyncTransportError(`manifest CAS retries exhausted for group ${targetGroupId}`, {
          kind: 'conflict',
          retryable: false,
          code: 'conflict',
        })
      }

      activeLocalChange = async (event) => {
        // 计划 §16.4 硬口径：加密分区不支持撤销
        if (event.encrypted) return
        if (currentTaskLedger === undefined) {
          currentTaskLedger = {
            txId: `tx-${(options.now ?? Date.now)()}-${randomUUID().slice(0, 8)}`,
            seq: 0,
            records: 0,
          }
        }
        // 硬顺序：先写对象字节，后 append 记录，最后写 .done
        let beforeHash = event.beforeHash
        if (event.beforeBytes !== undefined) {
          beforeHash = await ledger.putBlob(event.beforeBytes)
        }
        currentTaskLedger.seq += 1
        await ledger.appendRecord(currentTaskLedger.txId, {
          seq: currentTaskLedger.seq,
          txId: currentTaskLedger.txId,
          at: nowIso(),
          path: event.path,
          ...(beforeHash === undefined ? {} : { beforeHash }),
          ...(event.afterHash === undefined ? {} : { afterHash: event.afterHash }),
          source: event.source,
        })
        currentTaskLedger.records += 1
      }
      // BUG-08：PASS 任务先不 complete，等远端清单 CAS 提交成功后再落 done。
      const deferredTaskIds: string[] = []
      const control = runOptions.control
      /** 本轮各任务收到的专属 AbortSignal（提交前同步复查 active 取消事实）。 */
      const taskSignals = new Map<string, AbortSignal>()
      let commitEntered = false
      let roundAbortedBeforeCommit = false
      const enterCommit = (): void => {
        if (commitEntered) return
        commitEntered = true
        control?.onEnterCommit()
      }
      const isPersistentlyCancelled = async (taskId: string): Promise<boolean> => {
        if (typeof queue.isCancelRequested !== 'function') return false
        return await queue.isCancelRequested(taskId).catch(() => false)
      }
      const cancelledDeferredIds = async (): Promise<Set<string>> => {
        const ids = new Set<string>()
        for (const taskId of deferredTaskIds) {
          if (await isPersistentlyCancelled(taskId)) ids.add(taskId)
        }
        return ids
      }
      const settleDeferredWithoutCommit = async (
        cancelledIds: ReadonlySet<string>,
        options: { readonly cancelAll?: boolean } = {},
      ): Promise<string[]> => {
        const failedTaskIds: string[] = []
        for (const taskId of deferredTaskIds) {
          try {
            if (options.cancelAll === true || cancelledIds.has(taskId)) {
              await queue.cancel(taskId)
            } else {
              // 未提交的 deferred 任务不能记成功，也不能伪装成「用户取消的不相关任务」：
              // 交回队列等下一轮重跑（T5 的 settle 幂等收尾会替换这条临时路径）。
              await queue.fail(taskId, {
                kind: 'protocol',
                message: 'sync round cancelled before commit',
                retryable: true,
              })
            }
          } catch {
            failedTaskIds.push(taskId)
          }
        }
        return failedTaskIds
      }
      await stack.batch?.beginBatch()
      // SYNC-FAST：摘要缓存按轮重置 —— 收尾只允许用**本轮**扫描的产物，绝不拿上一轮的摘要。
      local.resetSectionDigests?.()
      try {
        const report = await runPending(queue, engine, {
          deferCompletion: (taskId) => deferredTaskIds.push(taskId),
          ...(control === undefined
            ? {}
            : {
                onTaskStart: (task: SyncTask) => {
                  const taskSignal = control.onTaskActive(task)
                  if (taskSignal !== undefined) taskSignals.set(task.id, taskSignal)
                  return taskSignal
                },
                onTaskEnd: (task: SyncTask) => control.onTaskInactive(task.id),
              }),
          isTaskCancelled: isPersistentlyCancelled,
          onTaskResult: (task, result) => {
            if (result.verdict === 'PASS' && result.baselineComplete) return
            if (result.verdict === 'CANCELLED' || runOptions.signal?.aborted === true) return
            const sid = sectionOfTask(task)
            if (sid === null || recordedTaskOutcome.has(task.id)) return
            recordedTaskOutcome.add(task.id)
            roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
          },
          onTaskFailure: (task) => {
            if (runOptions.signal?.aborted === true) return
            const sid = sectionOfTask(task)
            if (sid === null || recordedTaskOutcome.has(task.id)) return
            recordedTaskOutcome.add(task.id)
            roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
          },
          buildRequest: async (task) => {
            await commitTaskLedger()
            taskPendingRemoteMutation = false
            const req = await buildRequest(task)
            lastRemoteByTask.set(task.id, req.remote)
            // 把本轮的中止信号带进 `runSync`：执行器在**对象循环**里检查 `context.signal`
            // （`executor.ts`），而 runner 只在任务之间检查。不带这一处，取消得等当前分区跑完
            // —— 大分区（会话 / 插件数据）几十秒都不停，用户看到的就是「点了取消没反应」。
            return runOptions.signal === undefined ? req : { ...req, signal: runOptions.signal }
          },
          onTaskSuccess: async (task, result) => {
            await commitTaskLedger()
            const pendingRemoteMutation = taskPendingRemoteMutation
            taskPendingRemoteMutation = false
            const remoteObs = lastRemoteByTask.get(task.id)
            lastRemoteByTask.delete(task.id)
            if (result.verdict !== 'PASS' || !result.baselineComplete) return
            // pull 且远端没有 v2 清单 ⇒ 双方未达成一致（远端为空且本轮只读），不得写本机基线
            if (result.direction === 'pull' && remoteObs?.status !== 'ok') {
              if (remoteObs?.status === 'missing') sawPullRemoteMissing = true
              return
            }
            sawAnyNonPullOrRemoteOk = true
            const sectionId = sectionOfTask(task)
            if (sectionId === null) return
            const existingGroup = pendingByGroup.get(task.groupId)
            const current = existingGroup?.localManifest ?? (await store.read(task.groupId))
            // C3：执行器没上报落地记录 = 协议错误，绝不当成「本轮零落地」。
            const landed = requireLandedObjects(result, task.id)
            const sectionConverged = landed.every((rec) => rec.action === 'skipped' || rec.localHash === rec.remoteHash)
            if (sectionConverged) deferredLandedSections.push(sectionId)
            else deferredUnlandedSections.push(sectionId)
            // 对象循环已到 100%，接下来要重扫本分区算摘要与基线；先切 verifying，避免界面卡在 100%。
            await queue.reportProgress(task.id, { phase: 'verifying' }).catch(() => undefined)
            const computed = await computeNextBaseline(
              current,
              task.groupId,
              sectionId,
              landed,
              remoteObs,
            )
            const sections = { ...(existingGroup?.sections ?? {}) } as ManifestV2['sections']
            if (computed.digest !== undefined) sections[sectionId] = computed.digest
            pendingByGroup.set(task.groupId, {
              localManifest: computed.manifest,
              // BUG-08：同一批落地记录必须原样留到收尾（412 重算要用它，不能拿清单反推）。
              committed: [...(existingGroup?.committed ?? []), ...landed],
              baseline: existingGroup?.baseline ?? (await store.read(task.groupId)),
              observed: existingGroup?.observed ?? remoteObs,
              sections,
              deviceId: computed.deviceId,
              wroteRemote:
                (existingGroup?.wroteRemote === true)
                || result.direction !== 'pull'
                || pendingRemoteMutation,
            })
          },
          // 绑定「当前任务」的进度通道：执行器回调只会打到当前这条任务上（串行消费）。
          attachProgress: (_task, progressReport) => {
            activeProgress = progressReport
            return () => {
              activeProgress = undefined
            }
          },
          ...(runOptions.maxTasks === undefined ? {} : { maxTasks: runOptions.maxTasks }),
          ...(runOptions.signal === undefined ? {} : { signal: runOptions.signal }),
        })
        const reportExtras = (): {
          readonly notices?: readonly string[]
          readonly pluginRemovals?: readonly PluginRemovalReportItem[]
          readonly pluginRemovalSkipped?: readonly PluginRemovalSkippedItem[]
          readonly pluginRemovalConflicts?: readonly PluginRemovalConflictItem[]
        } => ({
          ...(runNotices.size > 0 ? { notices: [...runNotices] } : {}),
          ...(pluginRemovals.length > 0 ? { pluginRemovals } : {}),
          ...(pluginRemovalSkipped.length > 0 ? { pluginRemovalSkipped } : {}),
          ...(pluginRemovalConflicts.length > 0 ? { pluginRemovalConflicts } : {}),
        })
        const abortBeforeCommit = async (
          cancelledIds: ReadonlySet<string>,
          currentReport: RunPendingReport,
        ): Promise<RunPendingReport> => {
          roundAbortedBeforeCommit = true
          const cancelAll = runOptions.signal?.aborted === true
          const failedTaskIds = await settleDeferredWithoutCommit(cancelledIds, { cancelAll })
          if (failedTaskIds.length > 0) {
            runNotices.add(`cancel-settle-failed:${failedTaskIds.length}`)
          }
          return {
            ...currentReport,
            // 所有被 settleDeferredWithoutCommit 处理的 deferred 任务都不能再算成功。
            succeeded: Math.max(0, currentReport.succeeded - deferredTaskIds.length),
            stopped: 'aborted' as const,
            ...reportExtras(),
          }
        }
        /**
         * 最终取消判定（同步执行）：把轮级 AbortSignal、本轮 active 任务取消事实、
         * 持久化 cancelRequestedAt/deferred 取消集合统一收在一处。调用点必须紧邻
         * enterCommit/flushBatch，中间不得再有 await（窗口 B）。
         */
        const isFinalCancelled = (
          persistedCancelled: ReadonlySet<string>,
          currentReport: RunPendingReport,
        ): boolean => {
          if (currentReport.stopped === 'aborted') return true
          if (runOptions.signal?.aborted === true) return true
          if (persistedCancelled.size > 0) return true
          const roundTaskIds = new Set<string>([...deferredTaskIds, ...taskSignals.keys()])
          for (const taskId of roundTaskIds) {
            if (
              control?.isTaskCancellationRequested?.(taskId) === true
              || taskSignals.get(taskId)?.aborted === true
            ) return true
          }
          return false
        }
        // 收尾顺序（BUG-08）：按组算远端新清单 → 条件写（CAS）→ 批量提交推送 → 成功才落本机基线。
        // 写失败或 push 失败就不许 `store.write`：否则基线推进了、远端却没接受，下一轮按「远端未改」误判。
        const willCommitRemote = [...pendingByGroup.values()].some(
          (entry) => entry.wroteRemote && provider.capabilities.has('write'),
        )
        if (willCommitRemote && report.stopped !== 'aborted') {
          // 进入远端清单 CAS 与批量提交推送（Git 的 add / commit / push）：把在途任务切到 committing，
          // 让前端从「2074/2074 100%」切到远端提交态，不再误导用户以为推送已完成却卡死。
          for (const taskId of deferredTaskIds) {
            await queue.reportProgress(taskId, { phase: 'committing' }).catch(() => undefined)
          }
        }
        // 提交边界（§2.6）：非 batch provider = 首次 manifest CAS 前；
        // Git batch = flushBatch 前（manifest 先写进 batch，push 成功才远端可见）。
        const hasBatch = stack.batch !== undefined
        const hasPendingWork = deferredTaskIds.length > 0 || pendingByGroup.size > 0
        // 所有异步收尾（含 reportProgress(committing)）完成后统一做提交前最终取消检查。
        // 之后到 enterCommit()/flushBatch() 之间不再有 await；batch 另有 CAS 后的 flush 前复检。
        const persistedBeforeCommit = await cancelledDeferredIds()
        if (isFinalCancelled(persistedBeforeCommit, report)) {
          return await abortBeforeCommit(persistedBeforeCommit, report)
        }
        if (!hasBatch && hasPendingWork) {
          enterCommit()
        }
        let casAttempts = 1
        for (const [targetGroupId, entry] of pendingByGroup.entries()) {
          if (entry.wroteRemote && provider.capabilities.has('write')) {
            casAttempts = Math.max(casAttempts, await commitRemoteManifest(targetGroupId, entry))
          }
        }
        if (hasBatch) {
          // batch 的 manifest 仍只写进本地 batch，真正远端可见在 flushBatch：CAS 后统一复检。
          const cancelledBeforeFlush = await cancelledDeferredIds()
          if (isFinalCancelled(cancelledBeforeFlush, report)) {
            return await abortBeforeCommit(cancelledBeforeFlush, report)
          }
          if (hasPendingWork) enterCommit()
        }
        await stack.batch?.flushBatch()
        for (const [targetGroupId, entry] of pendingByGroup.entries()) {
          await store.write(targetGroupId, entry.localManifest)
        }
        for (const sid of deferredLandedSections) {
          roundUnlandedOutcomes.push({ sectionId: sid, landed: true })
        }
        for (const sid of deferredUnlandedSections) {
          roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
        }
        const withAttempts = casAttempts > 1 ? { manifestCasAttempts: casAttempts } : {}
        const extras = reportExtras()
        // 清单已提交成功，才把本轮 PASS 的任务落 done（BUG-08 的提交闭环）。
        for (const taskId of deferredTaskIds) {
          await queue.complete(taskId)
        }
        if (sawPullRemoteMissing && !sawAnyNonPullOrRemoteOk && report.failed === 0 && report.retried === 0) {
          return { ...report, remoteMissing: true, ...withAttempts, ...extras }
        }
        return { ...report, ...withAttempts, ...extras }
      } catch (error) {
        if (runOptions.signal?.aborted !== true && !roundAbortedBeforeCommit) {
          for (const sid of [...deferredLandedSections, ...deferredUnlandedSections]) {
            roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
          }
        }
        await stack.batch?.abortBatch().catch(() => undefined)
        // 收尾失败（含 CAS 三次仍冲突）：这些任务绝不能留在 claimed 态，也不能记成成功。
        // T4B：逐任务隔离清理，避免一条清理异常中断其它任务导致永久 running（T5 将换 settle）。
        const taskError = toTaskError(classifyError(error))
        for (const taskId of deferredTaskIds) {
          try {
            await queue.fail(taskId, taskError)
          } catch {
            // 继续清理下一条；原始错误仍是本轮抛出的主错误。
          }
        }
        throw error
      } finally {
        await stack.batch?.abortBatch().catch(() => undefined)
        activeLocalChange = undefined
        activeNotices = undefined
        activePluginSummary = undefined
        taskPendingRemoteMutation = false
        // BUG-10：最后一条任务若失败或被取消且已改写本机，必须在 finally 落 `.done`。
        await commitTaskLedger()
        if (roundUnlandedOutcomes.length > 0 && runOptions.signal?.aborted !== true && !roundAbortedBeforeCommit) {
          await unlandedStore.recordRound(roundUnlandedOutcomes).catch(() => undefined)
        }
        // 墓碑事实只在「本轮执行前那份观测」有效：留着会被下一轮误当成当前远端。
        activeRemoteTombstones = undefined
        if (options.gitWorkdir !== undefined) invalidateV2WorkdirInspectCache(options.gitWorkdir)
      }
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
        initialised ??= makeSyncV2Runtime(options).catch((error) => {
          initialised = undefined
          throw error
        })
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
