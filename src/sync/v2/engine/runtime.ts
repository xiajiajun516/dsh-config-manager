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
import { evaluateIntegrityGate } from '../coordinator/safety-gate.ts'
import type {
  ObjectIntegrityCheck,
  RemoteObservation as OrchestratorObservation,
  SafetyRefusal,
} from '../coordinator/safety-gate.ts'
import type { SyncRunInput, SyncGroup, SyncRunResult } from '../coordinator/sync-group.ts'
import type { SyncDirection, TriggerSource } from '../coordinator/types.ts'
import { SyncTransportError } from '../../transport.ts'
import { classifyError, toTaskError } from '../coordinator/errors.ts'
import { readManifestV2, writeManifestV2 } from '../model/manifest.ts'
import { createProvider } from '../providers/provider-factory.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { createGistObserver } from '../providers/observe-gist.ts'
import { SYNC_V2_MANIFEST_KEY, observeRemote, observerCapabilitiesOf } from '../providers/observe.ts'
import { writeHistoryArchiveVersion } from '../model/history-archive-store.ts'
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
  DECRYPT_ONLY_WRITE_FORBIDDEN,
  ENCRYPTION_MODE_UNDETERMINED,
  createRemoteCiphertextProbe,
  decideChannelEncryption,
  resolveHostChannelCipher,
  resolveHostChannelEncryption,
  resolveHostProviderSpec,
  withDecryptOnlyPlaintextReadFallback,
} from './host-diff.ts'
import { composeProviderStack } from '../security/provider-stack.ts'
import type { ProviderStackEncryption } from '../security/provider-stack.ts'
import { baselineOriginFor, collectBaselineKeepHashes, createBaselineStore, DEFAULT_BASELINE_GROUP } from './baseline-store.ts'
import type { BaselineStore } from './baseline-store.ts'
import { currentSyncChannel, readFullSyncConfig, readSyncConfig } from '../../sync-config.ts'
import type { SyncTransportType } from '../../sync-config.ts'
import { SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS } from '../state/ledger-retention.ts'
import type { SyncV2LedgerRetentionPolicy } from '../state/ledger-retention.ts'
import { makeAdapterSectionSource } from './executor.ts'
import type {
  ConflictStatePort,
  LocalObjectChangeEvent,
  LocalSectionSnapshot,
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
import { deriveRemoteMutationSet } from './remote-mutation.ts'
import { hasLocalBaselineChange, projectSectionDigest } from './landed-baseline.ts'

type RoundMutationSet = ReturnType<typeof deriveRemoteMutationSet>

/**
 * T11 / S-32：加密通道提交前完整性门拒绝。
 *
 * `kind: 'integrity'` 让 `classifyError` 归入 integrity（不可重试，不重放同一份输入）；
 * `code` 是 `evaluateIntegrityGate` 的稳定机器码（integrity-mismatch / integrity-missing /
 * integrity-unverified）。message 只带风险号与机器码，绝不含密码/明文/期望摘要/对象路径。
 */
export class SyncV2IntegrityGateError extends Error {
  readonly kind = 'integrity'
  readonly code: string
  readonly risk: string
  readonly retryable = false

  constructor(refusal: SafetyRefusal) {
    super(`integrity gate refused (${refusal.risk} ${refusal.code})`)
    this.name = 'SyncV2IntegrityGateError'
    this.code = refusal.code
    this.risk = refusal.risk
  }
}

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
  /** 测试/定制注入：账本保留策略（缺省 100 条事务 / 256 MiB / 10 分钟保护窗）。 */
  readonly ledgerRetention?: SyncV2LedgerRetentionPolicy
  /** 测试/定制注入：base-blobs 清理保护窗（毫秒；缺省沿用 ledgerRetention.minBlobAgeMs 或 10 分钟）。 */
  readonly baseBlobMinAgeMs?: number
}

/** 一次同步意图（通道由运行时决定，调用方只说「哪些分区」）。 */
export interface SyncV2RuntimeIntent {
  readonly sections: readonly SectionId[]
  /** issue #223：目标通道；缺省走当前通道上下文 / 活动 transport。 */
  readonly channel?: SyncTransportType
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
  ensureConnected?: () => Promise<void>,
): CapabilityAwareObserver | undefined {
  switch (spec.kind) {
    case 'git':
    case 'webdav':
    case 's3':
      return observerOverProvider(provider, objectsPrefix, openSealed, ensureConnected)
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
  ensureConnected?: () => Promise<void>,
): CapabilityAwareObserver {
  const capabilities = observerCapabilitiesOf(provider)
  let connected = false
  const connectOnce = async (): Promise<void> => {
    if (ensureConnected !== undefined) {
      await ensureConnected()
      return
    }
    if (connected) return
    await provider.connect()
    connected = true
  }
  return {
    capabilities: () => [...capabilities],
    async observe() {
      await connectOnce()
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

/** T5：本轮一个分区的 landed 记录 + 写前扫描快照（摘要投影的输入）。 */
interface RoundSectionState {
  readonly sectionId: SectionId;
  readonly landed: LandedObjectRecord[];
  readonly taskIds: string[];
  digest?: SectionDigest;
  scanSnapshot?: LocalSectionSnapshot;
}

/** T5：本轮一个 group 的累积事实（只内存；提交成功前不写盘）。 */
interface RoundGroupState {
  readonly groupId: string;
  readonly baseline: ManifestV2 | null;
  readonly observed: OrchestratorObservation | undefined;
  readonly landed: LandedObjectRecord[];
  readonly sections: Map<SectionId, RoundSectionState>;
  readonly taskIds: string[];
  localManifest?: ManifestV2;
  localManifestChanged: boolean;
  mutation?: RoundMutationSet;
  manifestRequired: boolean;
  sectionDigests: Partial<Record<SectionId, SectionDigest>>;
  deviceId: string;
  deviceName?: string;
  casAttempts: number;
  pendingRemoteMutation: boolean;
  /** T11：本轮该 group 的请求判定为加密通道（与 `evaluateRemoteSafety` 的 encrypted 同源）。 */
  encrypted: boolean;
}

export async function makeSyncV2Runtime(options: SyncV2RuntimeOptions): Promise<SyncV2Runtime> {
  const providerSpec = await resolveHostProviderSpec({
    syncDir: options.syncDir,
    credentials: options.credentials,
    ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
    ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
    ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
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
  // T6：判定输入是 `{ENCRYPT, DECRYPT}` 两个槽位；装配期还没有远端观测，只取本地能力。
  const assemblyDecision = await resolveHostChannelEncryption({
    syncDir: options.syncDir,
    credentials: options.credentials,
    ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
  })
  const canEncrypt = assemblyDecision.canEncrypt
  const canDecrypt = assemblyDecision.canDecrypt
  const decryptOnly = assemblyDecision.decryptOnly
  // 栈是否叠加密层：只要可解密（ENCRYPT 或 DECRYPT 槽有值）就必须叠，否则密文清单读不开。
  const encrypted = canDecrypt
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
  // T5：轮次读视图使用显式 ProviderReadPin，不依赖可变 defaultPin。
  // 对支持 pin 的 provider（GitProvider：openRemotePin/defaultReadPin + 读面第二/三参 pin），
  // 用代理把当前轮次 handle 的 pin 注入 listDetailed/read/getVersion/checkIntegrity；
  // 其它通道无 pin 参数，多余实参按其正常 JS 语义忽略。
  const pinHolder: { pin?: unknown } = {}
  let roundEpoch = 0
  const rawProvider = (options.providerFactory ?? createProvider)(spec)
  const pinCapable = rawProvider as SyncProvider & {
    openRemotePin?: () => Promise<unknown>
    readonly defaultReadPin?: unknown
  }
  let connectMemo: { epoch: number; promise: Promise<void> } | undefined
  const pinArgIndex: Readonly<Record<string, number>> = {
    listDetailed: 1,
    list: 1,
    read: 1,
    getVersion: 1,
    checkIntegrity: 2,
  }
  const pinnedInner = new Proxy(rawProvider, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target)
      if (prop === 'connect' && typeof value === 'function') {
        return async (...args: unknown[]): Promise<void> => {
          if (connectMemo !== undefined && connectMemo.epoch === roundEpoch) {
            await connectMemo.promise
            return
          }
          const epoch = roundEpoch
          const promise = Promise.resolve(
            (value as (...a: unknown[]) => Promise<void>).apply(target, args),
          )
          connectMemo = { epoch, promise }
          try {
            await promise
          } catch (error) {
            if (connectMemo?.promise === promise) connectMemo = undefined
            throw error
          }
        }
      }
      if (typeof value === 'function') {
        const index = pinArgIndex[String(prop)]
        if (index !== undefined) {
          return (...args: unknown[]): unknown => {
            const next = [...args]
            while (next.length <= index) next.push(undefined)
            if (next[index] === undefined && pinHolder.pin !== undefined) next[index] = pinHolder.pin
            return (value as (...a: unknown[]) => unknown).apply(target, next)
          }
        }
        return (...args: unknown[]): unknown => (value as (...a: unknown[]) => unknown).apply(target, args)
      }
      return value
    },
  }) as SyncProvider
  const stack = composeProviderStack(pinnedInner, {
    ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
    ...(encryption === undefined ? {} : { encryption }),
    chunking: true,
  })
  // 仅 DECRYPT 槽位（decrypt-only）时，密文走加密栈；远端若是明文对象则回退同参数明文栈只读。
  // 写方向已在 buildRequest 拒绝，因此回退不会造成明文写回明文/密文堆。
  const plaintextStack = decryptOnly && !canEncrypt
    ? composeProviderStack(pinnedInner, {
        ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
        chunking: true,
      })
    : undefined
  const provider = plaintextStack === undefined
    ? stack.provider
    : withDecryptOnlyPlaintextReadFallback(stack.provider, plaintextStack.provider)
  /** 本轮/本运行时共享的 provider 连接闸：同一轮内只 connect 一次（pin 也只建立一次）。 */
  let providerConnectedEpoch = -1
  const ensureProviderConnected = async (): Promise<void> => {
    if (providerConnectedEpoch === roundEpoch) return
    await provider.connect()
    providerConnectedEpoch = roundEpoch
  }
  const observer =
    options.observerFactory === undefined
      ? observerFor(spec, provider, options.objectsPrefix, openSealed, ensureProviderConnected)
      : options.observerFactory(spec, options.objectsPrefix ?? '')
  const groupId = options.groupId ?? DEFAULT_BASELINE_GROUP
  const providerIdentity = (() => {
    const record = spec as unknown as Record<string, unknown>
    const endpoint =
      typeof record['repoUrl'] === 'string'
        ? record['repoUrl']
        : typeof record['url'] === 'string'
          ? record['url']
          : typeof record['bucket'] === 'string'
            ? record['bucket']
            : ''
    return `${spec.kind}:${endpoint}:${options.objectsPrefix ?? ''}:${encrypted ? 'encrypted' : 'plain'}`
  })()
  // BUG-20：四域状态写路径统一走 src/utils/env-lock.ts（仅在宿主已挂载 mutationLock 时接入，
  // 避免未构造宿主锁的纯内存单测误触发 EnvironmentLockUnavailableError）。
  const lockSource = options.host.mutationLock === undefined ? undefined : () => options.host.mutationLock
  const baselineWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-baseline-write')
  const ledgerWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-ledger-write')
  const conflictWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-conflict-write')
  const unlandedWriteLock = createStateWriteLockGuard(lockSource, 'sync-v2-unlanded-write')
  const specRecord = spec as unknown as Record<string, unknown>
  let baselineBranch = ''
  if (spec.kind === 'git') {
    const readCfg = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
    const cfg = await readCfg(options.syncDir).catch(() => null)
    const configured = cfg?.transport === 'git' ? (cfg.git?.branch?.trim() ?? '') : ''
    // 与 identity 是否已建立无关：显式配置优先，否则统一 auto，保证跨会话 origin 稳定。
    baselineBranch = configured === '' ? 'auto' : configured
  }
  const baselineOrigin = baselineOriginFor({
    channel: spec.kind,
    ...(typeof specRecord['repoUrl'] === 'string' ? { repoUrl: specRecord['repoUrl'] } : {}),
    ...(baselineBranch === '' ? {} : { branch: baselineBranch }),
    objectsRoot: String(specRecord['objectsRoot'] ?? options.objectsPrefix ?? 'objects'),
    ...(typeof specRecord['baseUrl'] === 'string' ? { baseUrl: specRecord['baseUrl'] } : {}),
    ...(typeof specRecord['endpoint'] === 'string' ? { endpoint: specRecord['endpoint'] } : {}),
    ...(typeof specRecord['bucket'] === 'string' ? { bucket: specRecord['bucket'] } : {}),
    prefix: String(specRecord['prefix'] ?? options.objectsPrefix ?? ''),
  })
  const store: BaselineStore = createBaselineStore({
    syncDir: options.syncDir,
    origin: baselineOrigin,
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
  /** T5：捕获本轮写前扫描快照（摘要投影的唯一输入）；收尾重扫时不再覆盖。 */
  const scanSnapshots = new Map<SectionId, Awaited<ReturnType<LocalSectionSource['scan']>>>()
  let captureScans = false
  const local: LocalSectionSource = {
    scan: async (section) => {
      const snapshot = await localBase.scan(section)
      if (captureScans) scanSnapshots.set(section, snapshot)
      return snapshot
    },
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
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const baseBlobs = createSyncV2BaseBlobStore({
    syncDir: options.syncDir,
    ...(encryption === undefined ? {} : { encryption }),
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  /**
   * 轮首/轮末的存储维护：账本保留 + 可达性回收，随后按当前基线根集合清理 base-blobs。
   * 调用方（/run、自动轮 autoRoundHost、手动清理路由）都已持有 GLOBAL；维护失败只留痕，
   * 绝不把已经成功的数据面拖成失败。
   */
  const runRetentionMaintenance = async (): Promise<void> => {
    try {
      const ledgerReport = await ledger.collectGarbage(options.ledgerRetention)
      if (ledgerReport.blocked) {
        console.warn(`sync-v2-ledger-gc-blocked:${ledgerReport.unreadableTxIds.join(',')}`)
      }
    } catch (error) {
      console.warn(`sync-v2-ledger-gc-failed:${error instanceof Error ? error.message : String(error)}`)
    }
    try {
      const baselines = await collectBaselineKeepHashes(options.syncDir)
      if (!baselines.ok) {
        console.warn(`sync-v2-base-blob-gc-skipped:${baselines.unreadableGroups.join(',')}`)
        return
      }
      const minAgeMs = options.baseBlobMinAgeMs
        ?? options.ledgerRetention?.minBlobAgeMs
        ?? SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS
      await baseBlobs.prune(baselines.keepHashes, { minAgeMs })
    } catch (error) {
      console.warn(`sync-v2-base-blob-gc-failed:${error instanceof Error ? error.message : String(error)}`)
    }
  }
/** 执行前捕获的远端墓碑事实：`buildRequest` 里绑一次，整个任务期间由执行器按需读取。 */
let activeRemoteTombstones: RemoteTombstoneFacts | undefined
/** 同轮远端清单的明文域对象哈希：执行器补全 listing refs，避免 in-sync 逐对象回读。 */
let activeRemoteManifest: ManifestV2 | undefined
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
    remoteManifest: () => activeRemoteManifest,
  })
  // BUG-09 + BUG-20：队列首开回收 + 写操作统一走 env-lock
  const queue = getSyncV2Queue(options.syncDir, lockSource === undefined ? {} : { mutationLock: lockSource })
  const engine = createSyncV2Engine({ queue, groups })
  const nowIso = (): string => new Date((options.now ?? Date.now)()).toISOString()

  // ── T5：轮次级 ObservationHandle / 基线缓存 ──────────────────────────────
  // 每轮每 group 只 mint 一次 `sync-round` 句柄；同轮多个任务复用同一份 pin/manifest。
  const roundHandles = new Map<string, Awaited<ReturnType<typeof mintRoundHandle>>>()
  const roundBaselines = new Map<string, ManifestV2 | null>()
  /**
   * T11：本轮每个 group 的加密判定（与 buildRequest 传给 `SyncRunInput.encrypted` 的值同源）。
   * 只用于「加密通道提交前完整性门」是否生效；明文通道保持零调用。
   */
  const roundGroupEncrypted = new Map<string, boolean>()

  async function readRoundBaseline(targetGroupId: string): Promise<ManifestV2 | null> {
    if (!roundBaselines.has(targetGroupId)) {
      roundBaselines.set(targetGroupId, await store.read(targetGroupId))
    }
    return roundBaselines.get(targetGroupId) ?? null
  }

  async function ensureRoundPin(): Promise<void> {
    // 没有 pin 能力的替身 provider（多数单测）且注入了 observer 时不打扰它；
    // 真实 git provider（或显式提供 openRemotePin/defaultReadPin 的替身）必须显式绑 pin。
    if (
      options.observerFactory !== undefined
      && pinCapable.openRemotePin === undefined
      && pinCapable.defaultReadPin === undefined
    ) return
    await ensureProviderConnected()
    if (pinCapable.defaultReadPin !== undefined) {
      pinHolder.pin = pinCapable.defaultReadPin
      return
    }
    if (pinCapable.openRemotePin !== undefined) {
      pinHolder.pin = await pinCapable.openRemotePin()
    }
  }

  async function mintRoundHandle(targetGroupId: string) {
    await ensureRoundPin()
    const remote = await observe()
    const pin =
      pinHolder.pin ??
      {
        kind: 'provider-version',
        version: remote.status === 'ok' ? (remote.manifestHash ?? 'manifest-hash-missing') : remote.status,
      }
    const tombstones: RemoteTombstoneFacts | undefined =
      remote.status === 'ok'
        ? {
            tombstones: remote.manifest.tombstones,
            minTombstoneGeneration: tombstoneFloorOf(remote.manifest),
          }
        : undefined
    return {
      id: randomUUID(),
      kind: 'sync-round',
      groupId: targetGroupId,
      providerId: provider.id,
      providerIdentity,
      observedAt: nowIso(),
      pin,
      remote,
      ...(tombstones === undefined ? {} : { tombstones }),
      singleUse: false,
    }
  }

  async function getRoundHandle(targetGroupId: string) {
    const existing = roundHandles.get(targetGroupId)
    if (existing !== undefined) return existing
    const handle = await mintRoundHandle(targetGroupId)
    roundHandles.set(targetGroupId, handle)
    return handle
  }

  /**
   * CAS 冲突重试：只重新观测拿新期望（新 pin + 新 manifest），不换 committed/baseline。
   *
   * M3：Git batch 进行中绝不能调用 `openRemotePin()` —— 它的 reconcile 会对 managed v2
   * workdir 做 `reset --hard` + `clean -fd objects`，清掉同轮 batch 已暂存对象，flush 后
   * 清单会引用不存在的对象。这里优先用 provider 的 `openWritePreVerify()` 固定 pin 只读
   * 视图（显式 fetch 到远端跟踪引用但不改工作树/不移动 defaultPin）读当前清单，按与
   * observe() 同源的 `hashBytes(writeManifestV2(manifest))` 计算 manifestHash；
   * 仅无该钩子（非 Git/旧替身）时才退回旧路径。
   */
  async function observeFreshForRetry(): Promise<OrchestratorObservation> {
    if (options.observerFactory === undefined) {
      const preWriteVerifier = provider as SyncProvider & {
        openWritePreVerify?: () => Promise<
          | { readonly kind: 'pinned'; read(ref: { readonly key: string }): Promise<Uint8Array> }
          | { readonly kind: 'deferred'; readonly detail?: string }
        >
      }
      if (typeof preWriteVerifier.openWritePreVerify === 'function') {
        const view = await preWriteVerifier.openWritePreVerify()
        if (view.kind === 'pinned') {
          const prefix = (options.objectsPrefix ?? '').replace(/^\/+/, '').replace(/\/+$/, '')
          const key = prefix === '' ? SYNC_V2_MANIFEST_KEY : `${prefix}/${SYNC_V2_MANIFEST_KEY}`
          let bytes: Uint8Array
          try {
            bytes = await view.read({ key })
          } catch (error) {
            if (error instanceof SyncTransportError && error.kind === 'notfound') {
              return { status: 'missing' }
            }
            throw error
          }
          const parsed = readManifestV2(bytes)
          if (parsed.kind === 'ok') {
            return {
              status: 'ok',
              manifest: parsed.manifest,
              manifestHash: hashBytes(writeManifestV2(parsed.manifest)),
            }
          }
          if (parsed.kind === 'missing') return { status: 'missing' }
          return { status: 'corrupt', reason: 'unparsable' }
        }
      }
      if (pinCapable.openRemotePin !== undefined) {
        pinHolder.pin = await pinCapable.openRemotePin()
      }
    }
    return await observe()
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
    // T5：本轮每 group 只观测一次，后续任务复用同一 handle 的 pin/manifest（CAS 期望同源）。
    // 观测先于基线：观测失败就别去读基线，避免「观测不可用」被后续步骤掩盖。
    const handle = await getRoundHandle(task.groupId)
    const remote = handle.remote
    // T6 / ISSUE #186：加密判定的输入 = `{ENCRYPT, DECRYPT}` 槽位 ∪ **本次观测**的远端事实。
    // - 无密码 + 远端密文 ⇒ refused（任何方向都拒绝，绝不往密文堆里掺明文）；
    // - 仅 DECRYPT（decrypt-only）⇒ 只允许 pull，push/bidirectional 进入执行前拒绝；
    // - undetermined（无法确认远端是明文、或只有解密能力却要写）⇒ 写方向 fail-closed；
    // 抛在 `buildRequest` 里 = 该任务失败、零远端写入、零本机写入（执行器还没拿到这一条请求）。
    const encryptionDecision = decideChannelEncryption({
      encryptSlotHasPassword: canEncrypt,
      decryptSlotHasPassword: decryptOnly,
      remote: encryptionProbe.factOf(remote),
    })
    // 触发档的解析**只有一处**（`runner.ts` 的 `triggerOfTask`）：队列 payload 的形状由那个文件
    // 定义（写入方 `enqueueSyncTask` 也在这里），在运行时再写一份就等于两份口径，缺省值迟早漂。
    // 缺省语义：payload 没有 trigger = `timer`（自动档，fail-closed）；没有任务上下文 = manual。
    const trigger = triggerOfTask(task)
    const direction = directionOfTask(task)
    if (!encryptionDecision.allowedDirections.includes(direction)) {
      const code = decryptOnly && direction !== 'pull'
        ? DECRYPT_ONLY_WRITE_FORBIDDEN
        : (encryptionDecision.code ?? ENCRYPTION_MODE_UNDETERMINED)
      // 只带固定 token：不含密码、不含路径，也不夹带底层 message。
      throw new SyncTransportError(
        `sync-v2:${code}: channel=${spec.kind} evidence=${encryptionDecision.evidence}`,
        { kind: 'config', retryable: false, code },
      )
    }
    // F1：传给安全门的加密态必须与本次加密判定一致 —— 只有判定为 encrypted
    // （ENCRYPT 槽有值，或仅 DECRYPT 且远端确需加密读取）才为 true；仅 DECRYPT + 确认明文远端
    // 走只读明文回退栈（encrypted=false，不被 R-02 误拒）。写方向已在上面按 allowedDirections 拒绝，
    // 因此这里放宽 encrypted 不会放开任何写入口。
    const requestEncrypted = encryptionDecision.state === 'encrypted'
    roundGroupEncrypted.set(task.groupId, requestEncrypted)
    // BUG-04：把**执行前**这份已提交远端清单的墓碑事实绑给执行器（DD-05）。
    // 观测不是 ok（missing / corrupt）就不给事实 —— 执行器按「无法证明删除」保守拒绝。
    activeRemoteTombstones = handle.tombstones
    activeRemoteManifest = remote.status === 'ok' ? remote.manifest : undefined
    const baseline = await readRoundBaseline(task.groupId)
    // B2：当前 origin 没有基线、远端也没有 v2 清单，但本机存在旧 v1 无主基线时，
    // 所有执行入口（/sync/v2/run、自动同步、runtime 直接调用）统一拒绝，等用户显式 reset；
    // 零远端写入、不写 origin 基线、不动旧文件。
    if (baseline === null && remote.status === 'missing') {
      const unowned = await store.readUnowned(task.groupId).catch(() => null)
      if (unowned !== null) {
        throw new SyncTransportError('sync-v2:baseline-unowned: origin-unknown', {
          kind: 'config',
          retryable: false,
          code: 'baseline-unowned',
        })
      }
    }
    return {
      groupId: task.groupId,
      runKey: task.id,
      trigger,
      direction,
      baseline,
      remote,
      // BUG-12：加密判定为 encrypted 时必须透传给编排层（`evaluateRemoteSafety` 的 R-02
      // sections 空集检查靠它生效），绝不缺省成 false 让密文通道按明文规则放行。
      encrypted: requestEncrypted,
      plan: [{ sectionId, providerId: task.providerId ?? provider.id }],
    }
  }

  return {
    engine,
    queue,
    providerId: provider.id,
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      const channel = intent.channel ?? currentSyncChannel()
      return await enqueueSyncTask(queue, {
        groupId,
        providerId: provider.id,
        sections: intent.sections,
        ...(channel === undefined ? {} : { channel }),
        ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }),
        ...(intent.direction === undefined ? {} : { direction: intent.direction }),
        ...(intent.priority === undefined ? {} : { priority: intent.priority }),
      })
    },
    async runOnce(runOptions: SyncV2RuntimeRunOptions = {}): Promise<RunPendingReport> {
      const channel = currentSyncChannel()
      let claimFilter: ((task: SyncTask) => boolean) | undefined
      if (channel !== undefined) {
        const active = (await readFullSyncConfig(options.syncDir).catch(() => null))?.transport
        claimFilter = (task) => {
          const taskChannel = (task.payload as { channel?: unknown } | null)?.channel
          if (taskChannel === channel) return true
          // 升级前遗留的无 channel 任务只允许活动通道消费，避免被别的通道误领
          return taskChannel === undefined && active === channel
        }
      }
      // T5：每轮重置轮次状态（handle / 基线缓存 / 扫描快照 / pin epoch）。
      roundEpoch += 1
      roundHandles.clear()
      roundBaselines.clear()
      roundGroupEncrypted.clear()
      scanSnapshots.clear()
      captureScans = true
      const pendingByGroup = new Map<string, RoundGroupState>()
      const lastHandleByTask = new Map<string, Awaited<ReturnType<typeof mintRoundHandle>>>()
      const runNotices = new Set<string>()
      const pluginRemovals: PluginRemovalReportItem[] = []
      const pluginRemovalSkipped: PluginRemovalSkippedItem[] = []
      const pluginRemovalConflicts: PluginRemovalConflictItem[] = []
      const recordedTaskOutcome = new Set<string>()
      const deferredLandedSections: SectionId[] = []
      const deferredUnlandedSections: SectionId[] = []
      const roundUnlandedOutcomes: V2SectionLandingOutcome[] = []
      /** 本轮失败/重试的任务分区（去重）；只进报告的 failedSections，不冒充成功。 */
      const roundFailedSections = new Set<SectionId>()
      /** 本轮 claim 过的全部任务（finally 兜底：绝不允许残留永久 running）。 */
      const roundTaskIds = new Set<string>()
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
        if (remoteObs === undefined) {
          throw new SyncTransportError('cannot commit manifest without a round observation handle', {
            kind: 'protocol',
            retryable: false,
            code: 'observation-missing',
          })
        }
        if (remoteObs.status === 'missing') return { kind: 'absent' }
        if (remoteObs.status === 'corrupt') {
          throw new SyncTransportError('cannot commit manifest on a corrupt remote observation', {
            kind: 'protocol',
            retryable: false,
            code: 'observation-corrupt',
          })
        }
        // BUG-07 + T5：只用**执行前 handle** 捕获的 hash。缺失时 fail-closed —— 绝不拿
        // 「同一份已捕获对象」重算冒充 CAS 期望，更不重读远端制造 TOCTOU。
        const hash = remoteObs.manifestHash
        if (typeof hash !== 'string' || hash === '') {
          throw new SyncTransportError('observation handle has no manifestHash; refusing manifest commit', {
            kind: 'protocol',
            retryable: false,
            code: 'manifest-hash-missing',
          })
        }
        return { kind: 'hash', hash }
      }

      /**
       * 远端历史归档（仅 S3 / WebDAV）：写包装清单 + 归档对象副本（D2-A），只保留 50 版，
       * 裁剪时回收未被保留清单引用的归档对象；绝不触碰主对象路径与 chunks。
       * 失败只记 notice（调用方 catch），不回滚已成功提交的主清单。
       */
      const archiveAndTrimHistoryManifest = async (manifest: ManifestV2): Promise<void> => {
        if (provider.kind !== 's3' && provider.kind !== 'webdav') return
        await writeHistoryArchiveVersion({
          provider,
          manifest,
          objectKeyOf: (objectPath) => (prefix === '' ? objectPath : `${prefix}/${objectPath}`),
        })
      }

      /**
       * 按组提交远端清单（BUG-08）。返回实际尝试次数（供 R4 崩溃注入观测）。
       *
       * 收敛点**只有这一处**：`kind === 'conflict'` 且未到上限 ⇒ 重新观测取新期望值，
       * 用**同一批 committed + 同一份 baseline** 重算清单再试。`baseline` 在重试期间不许变
       * （它是本机真相，不因远端推进而改）。三次仍冲突就原样抛，绝不降级成无条件写。
       */
      /**
       * T11 / S-32：本次 CAS 尝试将提交的新清单中，提交前在当前离线 pin/远端上可读的对象。
       *
       * - 目标源是**实际要写出的 `next.objects` 全量**（跨本轮分区沿用对象也包含），
       *   不再按本轮任务分区截断；期望摘要取 `next` 里将要写出的最终摘要；
       * - 非 batch 通道：本轮新写/改写对象已直写远端，按最终状态校验；沿用的存量对象同样校验；
       * - batch 通道（Git）：新写/改写对象只暂存在工作副本，不在固定 pin 树里（pin 读必为
       *   notfound），这些路径不进门、由 write-guard 的 push 后 committed-tree 复核覆盖；
       *   batch 只校验与**轮初 pin 观测**摘要一致、可在当前 pin 上读取的沿用对象。
       *
       * 重试（新一轮 CAS 尝试）时 `next` 由新鲜观测重建，本函数会被再次调用重新取证。
       */
      const collectIntegrityTargets = (
        entry: RoundGroupState,
        next: ManifestV2,
      ): Array<{ path: ObjectPath; expected: ContentHash }> => {
        const targets: Array<{ path: ObjectPath; expected: ContentHash }> = []
        const pinned = entry.observed?.status === 'ok' ? entry.observed.manifest : null
        const batchChannel = stack.batch !== undefined
        for (const [path, objectEntry] of Object.entries(next.objects)) {
          if (batchChannel) {
            const pinnedEntry = pinned?.objects[path]
            if (pinnedEntry === undefined || pinnedEntry.hash !== objectEntry.hash) continue
          }
          targets.push({ path, expected: objectEntry.hash })
        }
        return targets
      }
      const commitRemoteManifest = async (
        entry: RoundGroupState,
      ): Promise<number> => {
        const targetGroupId = entry.groupId
        let observed = entry.observed
        for (let attempt = 1; attempt <= MANIFEST_CAS_MAX_ATTEMPTS; attempt += 1) {
          const expected = await resolveInitialManifestExpected(observed)
          const next = buildRemoteManifest({
            groupId: targetGroupId,
            observed: observed?.status === 'ok' ? observed.manifest : null,
            baseline: entry.baseline,
          committed: entry.landed,
          deviceId: entry.deviceId,
          ...(entry.deviceName === undefined ? {} : { deviceName: entry.deviceName }),
            providerId: provider.id,
            capabilitiesUsed: [...provider.capabilities],
            at: nowIso(),
            sections: entry.sectionDigests,
          })
          // T11 / S-32：完整性门在**每次 CAS 尝试**的 next 构建之后、writeGuarded 之前。
          // 明文通道不触发；加密通道对上述可读对象逐个 provider.checkIntegrity，由
          // evaluateIntegrityGate 判定（unsupported 不是通过）。重试后的新鲜观测会重建 next
          // 并重新取证；拒绝抛不可重试的 integrity 错误，零 manifest 写入、零 baseline 推进。
          if (entry.encrypted) {
            const integrityTargets = collectIntegrityTargets(entry, next)
            const checks: ObjectIntegrityCheck[] = integrityTargets.length === 0
              ? []
              : await stack.checkObjectIntegrity(integrityTargets)
            const verdict = evaluateIntegrityGate(checks)
            if (verdict.decision === 'refuse') throw new SyncV2IntegrityGateError(verdict)
          }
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
            const fresh = await observeFreshForRetry()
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
          ...(event.sectionId === undefined ? {} : { sectionId: event.sectionId }),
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
            await queue.settle(
              taskId,
              options.cancelAll === true || cancelledIds.has(taskId)
                ? { kind: 'cancelled' }
                : {
                    kind: 'failed',
                    error: {
                      kind: 'protocol',
                      message: 'sync round cancelled before commit',
                      retryable: true,
                    },
                  },
            )
          } catch {
            failedTaskIds.push(taskId)
          }
        }
        return failedTaskIds
      }
      // 轮首回收：在持 GLOBAL 的前提下，上一轮/崩溃留下的未提交事务与超出保留上限的旧事务
      // 在这里清掉（第一轮即等价于启动恢复）。
      await runRetentionMaintenance()
      await stack.batch?.beginBatch()
      // SYNC-FAST：摘要缓存按轮重置 —— 收尾只允许用**本轮**扫描的产物，绝不拿上一轮的摘要。
      local.resetSectionDigests?.()
      try {
        const report = await runPending(queue, engine, {
          ...(claimFilter === undefined ? {} : { claimFilter }),
          deferCompletion: (taskId) => deferredTaskIds.push(taskId),
          ...(control === undefined
            ? {}
            : {
                onTaskStart: (task: SyncTask) => {
                  roundTaskIds.add(task.id)
                  const taskSignal = control.onTaskActive(task)
                  if (taskSignal !== undefined) taskSignals.set(task.id, taskSignal)
                  return taskSignal
                },
                onTaskEnd: (task: SyncTask) => control.onTaskInactive(task.id),
              }),
          isTaskCancelled: isPersistentlyCancelled,
          onTaskResult: (task, result) => {
            // 诊断：安全门 CONFLICT 的 refusal code/risk 进报告 notices（不含路径/凭据/底层 message），
            // 避免只看到 `sync run finished with CONFLICT` 无从排查。任务错误口径仍由 runner 决定。
            if (result.verdict === 'CONFLICT' && result.refusal !== undefined) {
              runNotices.add(`safety-refusal:${result.refusal.risk}:${result.refusal.code}`)
            }
            if (result.verdict === 'PASS' && result.baselineComplete) return
            if (result.verdict === 'CANCELLED' || runOptions.signal?.aborted === true) return
            const sid = sectionOfTask(task)
            if (sid === null || recordedTaskOutcome.has(task.id)) return
            recordedTaskOutcome.add(task.id)
            roundFailedSections.add(sid)
            roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
          },
          onTaskFailure: (task) => {
            if (runOptions.signal?.aborted === true) return
            const sid = sectionOfTask(task)
            if (sid === null || recordedTaskOutcome.has(task.id)) return
            recordedTaskOutcome.add(task.id)
            roundFailedSections.add(sid)
            roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
          },
          buildRequest: async (task) => {
            await commitTaskLedger()
            taskPendingRemoteMutation = false
            roundTaskIds.add(task.id)
            const req = await buildRequest(task)
            const handle = roundHandles.get(task.groupId)
            if (handle !== undefined) lastHandleByTask.set(task.id, handle)
            // 把本轮的中止信号带进 `runSync`：执行器在**对象循环**里检查 `context.signal`
            // （`executor.ts`），而 runner 只在任务之间检查。不带这一处，取消得等当前分区跑完
            // —— 大分区（会话 / 插件数据）几十秒都不停，用户看到的就是「点了取消没反应」。
            return runOptions.signal === undefined ? req : { ...req, signal: runOptions.signal }
          },
          onTaskSuccess: async (task, result) => {
            await commitTaskLedger()
            const pendingRemoteMutation = taskPendingRemoteMutation
            taskPendingRemoteMutation = false
            const handle = lastHandleByTask.get(task.id)
            lastHandleByTask.delete(task.id)
            const remoteObs = handle?.remote ?? roundHandles.get(task.groupId)?.remote
            if (result.verdict !== 'PASS' || !result.baselineComplete) return
            // pull 且远端没有 v2 清单 ⇒ 双方未达成一致（远端为空且本轮只读），不得写本机基线
            if (result.direction === 'pull' && remoteObs?.status !== 'ok') {
              if (remoteObs?.status === 'missing') sawPullRemoteMissing = true
              return
            }
            sawAnyNonPullOrRemoteOk = true
            const sectionId = sectionOfTask(task)
            if (sectionId === null) return
            // C3：执行器没上报落地记录 = 协议错误，绝不当成「本轮零落地」。
            const landed = requireLandedObjects(result, task.id)
            const sectionConverged = landed.every((rec) => rec.action === 'skipped' || rec.localHash === rec.remoteHash)
            if (sectionConverged) deferredLandedSections.push(sectionId)
            else deferredUnlandedSections.push(sectionId)
            // 对象循环已到 100%，接下来要重扫本分区算摘要与基线；先切 verifying，避免界面卡在 100%。
            await queue.reportProgress(task.id, { phase: 'verifying' }).catch(() => undefined)
            let groupState = pendingByGroup.get(task.groupId)
            if (groupState === undefined) {
              const baseline = await readRoundBaseline(task.groupId)
              const currentDeviceName = await localReaders.resolveCurrentDeviceName?.()
              const observed = handle?.remote ?? remoteObs
              groupState = {
                groupId: task.groupId,
                baseline,
                observed,
                landed: [],
                sections: new Map(),
                taskIds: [],
                localManifestChanged: false,
                manifestRequired: false,
                sectionDigests: {},
                deviceId: (await localReaders.currentDeviceId()) ?? baseline?.deviceId ?? 'local-device',
                ...(currentDeviceName === undefined ? {} : { deviceName: currentDeviceName }),
                casAttempts: 1,
                pendingRemoteMutation: false,
                encrypted: roundGroupEncrypted.get(task.groupId) === true,
              }
              pendingByGroup.set(task.groupId, groupState)
            }
            if (pendingRemoteMutation) groupState.pendingRemoteMutation = true
            // 每 group 的 pending 结果只在内存累积；提交顺序/摘要/变更集在 runPending 之后统一计算。
            groupState.landed.push(...landed)
            groupState.taskIds.push(task.id)
            let sectionState = groupState.sections.get(sectionId)
            if (sectionState === undefined) {
              sectionState = { sectionId, landed: [], taskIds: [] }
              groupState.sections.set(sectionId, sectionState)
            }
            sectionState.landed.push(...landed)
            sectionState.taskIds.push(task.id)
            const snapshot = scanSnapshots.get(sectionId)
            if (snapshot !== undefined) sectionState.scanSnapshot = snapshot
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
          readonly failedSections?: readonly SectionId[]
          readonly pluginRemovals?: readonly PluginRemovalReportItem[]
          readonly pluginRemovalSkipped?: readonly PluginRemovalSkippedItem[]
          readonly pluginRemovalConflicts?: readonly PluginRemovalConflictItem[]
        } => ({
          ...(runNotices.size > 0 ? { notices: [...runNotices] } : {}),
          ...(roundFailedSections.size > 0 ? { failedSections: [...roundFailedSections] } : {}),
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
        // T5 收尾计算（只内存）—— 摘要投影 → 基线推进需求 → RemoteMutationSet。
        captureScans = false
        for (const groupState of pendingByGroup.values()) {
          const sectionDigests: Partial<Record<SectionId, SectionDigest>> = {}
          for (const sectionState of groupState.sections.values()) {
            const sectionId = sectionState.sectionId
            const snapshot = sectionState.scanSnapshot ?? (await localBase.scan(sectionId))
            // 只有扫描本身就给出了分区摘要元数据时才投影（最小替身 local 源可能不带 sections；
            // 生产 `makeAdapterSectionSource` 的 scan 恒带该条目）。无元数据时不凭空造 digest。
            if (snapshot.manifest.sections[sectionId] !== undefined) {
              const encryptedSection = snapshot.manifest.sections[sectionId]?.encrypted === true
              // S-18：不得直接使用写前缓存摘要；必须由扫描条目 + landed 投影得到最终摘要。
              let digest = projectSectionDigest(snapshot.manifest.objects, sectionState.landed, encryptedSection)
              // 只有本机源能逐路径给出当前 hash 时做一次廉价核对；不一致（外部改动）才重扫。
              let mismatch = false
              if (localBase.readCurrentHash !== undefined) {
                for (const record of sectionState.landed) {
                  if (record.action === 'skipped') continue
                  try {
                    const actual = await localBase.readCurrentHash(sectionId, record.path)
                    if (actual !== null && actual !== record.localHash) {
                      mismatch = true
                      break
                    }
                  } catch {
                    mismatch = true
                    break
                  }
                }
              }
              if (mismatch) {
                const rescanned = await localBase.scan(sectionId)
                const rescannedDigest = rescanned.manifest.sections[sectionId]
                if (rescannedDigest !== undefined) digest = rescannedDigest
                runNotices.add(`section-digest-rescanned:${sectionId}`)
              }
              sectionState.digest = digest
              sectionDigests[sectionId] = digest
            }
          }
          groupState.sectionDigests = sectionDigests

          const sectionMutations = [...groupState.sections.values()].map((sectionState) =>
            deriveRemoteMutationSet({
              groupId: groupState.groupId,
              sectionId: sectionState.sectionId,
              landed: sectionState.landed,
              observed: groupState.observed?.status === 'ok' ? groupState.observed.manifest : null,
              baseline: groupState.baseline,
            }),
          )
          const firstSection = [...groupState.sections.values()][0]?.sectionId
          if (firstSection !== undefined) {
            const mutations = new Map<ObjectPath, RoundMutationSet['objectMutations'][number]>()
            for (const set of sectionMutations) {
              for (const mutation of set.objectMutations) mutations.set(mutation.path, mutation)
            }
            const reasons: Array<RoundMutationSet['reasons'][number]> = []
            const pushReason = (reason: RoundMutationSet['reasons'][number]): void => {
              if (!reasons.includes(reason)) reasons.push(reason)
            }
            for (const reason of [
              'remote-object-changed',
              'tombstone-advance',
              'section-metadata',
              'manifest-bootstrap',
            ] as const) {
              if (sectionMutations.some((set) => set.reasons.includes(reason))) pushReason(reason)
            }
            groupState.mutation = {
              groupId: groupState.groupId,
              sectionId: firstSection,
              objectMutations: [...mutations.values()],
              tombstonesChanged: sectionMutations.some((set) => set.tombstonesChanged),
              metadataRequired: sectionMutations.some((set) => set.metadataRequired),
              manifestRequired: sectionMutations.some((set) => set.manifestRequired),
              reasons,
              landed: [...groupState.landed],
            }
            groupState.manifestRequired = groupState.mutation.manifestRequired
          }

          // 本地基线推进独立判定：只在有收敛变化或摘要变化时写盘。
          const baselineChanged = [...groupState.sections.values()].some((sectionState) =>
            hasLocalBaselineChange({
              previous: groupState.baseline,
              sectionId: sectionState.sectionId,
              ...(sectionState.digest === undefined ? {} : { digest: sectionState.digest }),
              landed: sectionState.landed,
            }),
          )
          if (baselineChanged) {
            // BUG-05：首次配对不抄远端 objects，只借代次链接上远端 generation。
            const chainBase =
              groupState.baseline ??
              (groupState.observed?.status === 'ok'
                ? {
                    ...groupState.observed.manifest,
                    objects: {},
                    tombstones: {},
                    sections: {} as ManifestV2['sections'],
                  }
                : null)
            groupState.localManifest = advanceLocalBaseline({
              groupId: groupState.groupId,
              previous: chainBase,
              landed: groupState.landed,
              deviceId: groupState.deviceId,
              providerId: provider.id,
              capabilitiesUsed: [...provider.capabilities],
              at: nowIso(),
              sections: sectionDigests,
            })
            groupState.localManifestChanged = true
          }
        }

        // 无变化轮（manifestRequired=false）：零远端写、零 manifest 写、零 flush、零 baseline 写。
        const willCommitRemote = [...pendingByGroup.values()].some(
          (entry) => entry.manifestRequired && provider.capabilities.has('write'),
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
        for (const entry of pendingByGroup.values()) {
          if (entry.manifestRequired && provider.capabilities.has('write')) {
            casAttempts = Math.max(casAttempts, await commitRemoteManifest(entry))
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
        // manifestRequired=false 时绝不触发 flushBatch（Git 无 dirty 也不 commit）。
        if (willCommitRemote) await stack.batch?.flushBatch()
        for (const [targetGroupId, entry] of pendingByGroup.entries()) {
          if (entry.localManifest !== undefined) await store.write(targetGroupId, entry.localManifest)
        }
        for (const sid of deferredLandedSections) {
          roundUnlandedOutcomes.push({ sectionId: sid, landed: true })
        }
        for (const sid of deferredUnlandedSections) {
          roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
        }
        const withAttempts = casAttempts > 1 ? { manifestCasAttempts: casAttempts } : {}
        const extras = reportExtras()
        // M1：明确暴露本轮是否有真实收敛变化（不能只看任务 PASS）。远端清单提交/本地
        // 收敛或基线推进任一发生才算有变化；无变化轮任务仍成功，但 changed=false。
        const roundChanged = [...pendingByGroup.values()].some(
          (entry) => entry.manifestRequired || entry.localManifestChanged,
        )
        // 清单处理完成（含无变化轮）才把本轮 PASS 的任务落 done（BUG-08 的提交闭环）。
        // T5：逐个幂等 settle + 隔离异常，一个落定失败不阻断其它任务。
        const settleErrors: Array<{ readonly taskId: string; readonly error: unknown }> = []
        for (const taskId of deferredTaskIds) {
          try {
            await queue.settle(taskId, { kind: 'succeeded' })
          } catch (error) {
            settleErrors.push({ taskId, error })
          }
        }
        if (settleErrors.length > 0) {
          runNotices.add(`settle-failed:${settleErrors.length}`)
          throw settleErrors[0]!.error
        }
        if (sawPullRemoteMissing && !sawAnyNonPullOrRemoteOk && report.failed === 0 && report.retried === 0) {
          return { ...report, remoteMissing: true, changed: roundChanged, ...withAttempts, ...extras }
        }
        return { ...report, changed: roundChanged, ...withAttempts, ...extras }
      } catch (error) {
        if (runOptions.signal?.aborted !== true && !roundAbortedBeforeCommit) {
          for (const sid of [...deferredLandedSections, ...deferredUnlandedSections]) {
            roundUnlandedOutcomes.push({ sectionId: sid, landed: false })
          }
        }
        await stack.batch?.abortBatch().catch(() => undefined)
        // 收尾失败（含 CAS 三次仍冲突）：这些任务绝不能留在 claimed 态，也不能记成成功。
        // T5：逐个幂等 settle + 异常隔离；原始错误永远是抛出的主错误，清理错误只作辅助信息。
        const taskError = toTaskError(classifyError(error))
        const cleanupErrors: Array<{ readonly taskId: string; readonly error: unknown }> = []
        for (const taskId of deferredTaskIds) {
          try {
            await queue.settle(taskId, { kind: 'failed', error: taskError })
          } catch (cleanupError) {
            cleanupErrors.push({ taskId, error: cleanupError })
            // 继续清理下一条；原始错误仍是本轮抛出的主错误。
          }
        }
        if (cleanupErrors.length > 0) {
          runNotices.add(`settle-cleanup-failed:${cleanupErrors.length}`)
          console.warn(`settle-cleanup-failed:${cleanupErrors.length}`)
          if (typeof error === 'object' && error !== null) {
            try {
              Object.defineProperty(error, 'settleCleanupErrors', {
                value: cleanupErrors,
                enumerable: false,
                configurable: true,
              })
            } catch {
              // 原始错误对象不可扩展：仍以原始错误为主错误，辅助信息只进 notice/日志。
            }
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
        // 轮末回收：本任务刚落 .done 的账本事务已可见，可参与本轮保留/可达性回收。
        await runRetentionMaintenance()
        // T5 finally 兜底：把仍为 running 的本轮任务落终态（逐任务隔离），绝不允许永久 running。
        for (const taskId of roundTaskIds) {
          try {
            const latest = await queue.peek(taskId)
            if (latest?.state !== 'running') continue
            const cancelled = runOptions.signal?.aborted === true || (await isPersistentlyCancelled(taskId))
            await queue.settle(
              taskId,
              cancelled
                ? { kind: 'cancelled' }
                : {
                    kind: 'failed',
                    error: {
                      kind: 'protocol',
                      message: 'sync round finalization incomplete',
                      retryable: true,
                    },
                  },
            )
          } catch {
            console.warn(`settle-fallback-failed:${taskId}`)
          }
        }
        if (roundUnlandedOutcomes.length > 0 && runOptions.signal?.aborted !== true && !roundAbortedBeforeCommit) {
          await unlandedStore.recordRound(roundUnlandedOutcomes).catch(() => undefined)
        }
        // 墓碑事实只在「本轮执行前那份观测」有效：留着会被下一轮误当成当前远端。
        activeRemoteTombstones = undefined
        activeRemoteManifest = undefined
        captureScans = false
        scanSnapshots.clear()
        roundHandles.clear()
        roundBaselines.clear()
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
 * **仅供测试显式注入**的同步 groups 工厂（T6 已从生产接线 `index.ts` / `assemble.ts` 移除）。
 *
 * 构造期不读配置、不解析凭据：第一次 `run()` 才 `await makeSyncV2Runtime(options)`，
 * 之后把真正的 SyncGroup 换进缓存，后续 `runSync` 直接命中同一个实例（在飞去重才成立）。
 *
 * 为什么不再用于生产：它是一套没有凭据指纹/失效策略的 runtime 缓存（第二套缓存）；生产
 * 运行接入唯一入口是协调器（`createSyncV2RunHost` → `RunCoordinator` → `makeSyncV2Runtime`）。
 * 保留导出只为既有显式注入测试；不得再把它接回 `src/index.ts` 或 `assemble.ts`。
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
