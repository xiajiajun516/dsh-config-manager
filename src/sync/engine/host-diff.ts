/**
 * 差异源的真源接线（WS-H）：通道配置 → provider → 远端观测，本机侧交给注入的扫描器。
 *
 * 三条纪律：
 * 1. **只读配置**：复用 `readSyncConfig`（v1 唯一解析器），不另写解析、不读 `$DSH_HOME` 下的凭据文件；
 * 2. **凭据只经 `credentials.resolve(ref)` 现取**：值只进 provider 的请求头，绝不进日志、错误
 *    `detail` 或返回值。本文件抛错只带 `channel=` / 槽位名，绝不带 underlying message（它可能
 *    夹带 token）；
 * 3. **未配置 ≠ 错误**：没有 `sync-config.json`（或解析不出通道）时 `makeHostDiffDeps` 返回
 *    `undefined`，端口继续 `capability-missing`。只有「配置了但凭据缺失」才抛
 *    `credential-missing`。
 *
 * `scanLocal` 必须由宿主注入：`ConfigAdapter.export()` 需要 `HostContext`，`listRelPaths` 是
 * protected；拿不到 host 就不构造差异源（宁可 503，也不用第二套 walker 伪造本机清单）。
 * `encrypted` 由「该通道的加密密码槽位是否有值」判断（槽位名走 `syncScopeFromDir(syncDir)`
 * 的 `passwordRef`）；只做布尔判定，不取密码值本身。
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'

import type { ConfigAdapter } from '../../core/types.ts'
import type { SyncConfig, SyncTransportType } from '../sync-config.ts'
import { GIST_PROVIDER, cloudSecretRef, readSyncConfig } from '../sync-config.ts'
import { syncScopeFromDir } from '../sync-scope.ts'
import type { RemoteObservation } from '../providers/observe.ts'
import { detectSealedBlob, observeRemote, observerCapabilitiesOf } from '../providers/observe.ts'
import type { SyncDirection } from '../coordinator/types.ts'
import type { RemoteChangeProbe } from '../coordinator/types.ts'
import { createProvider } from '../providers/provider-factory.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { defaultGitExec } from '../git/git-exec.ts'
import { readWorkIdentity } from '../providers/git-remote-view.ts'
import {
  cloudV2Locations,
  detectCloudNamespace,
  deriveS3LegacyV2Prefix,
  deriveWebDavLegacyV2BaseUrl,
  probeCloudNamespace,
} from '../namespace/cloud.ts'
import type { SyncV2NamespaceLocation } from '../namespace/types.ts'
import type {
  ContentHash,
  ManifestV2,
  ObjectPath,
  RemoteObjectRef,
  SealedBlob,
  SnapshotCipher,
  SyncProvider,
} from '../contracts.ts'
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher } from '../security/encrypted-provider.ts'
import { isSealedBlobError } from '../security/errors.ts'
import { composeProviderStack } from '../security/provider-stack.ts'
import type { ProviderStackEncryption } from '../security/provider-stack.ts'
import type { ConflictRemoteObservation, ConflictRemoteSnapshot } from '../state/conflict-resolution.ts'
import { SyncV2SourceError } from './sources.ts'
import { baselineOriginFor, createBaselineStore } from './baseline-store.ts'
import { createSyncV2DiffSource } from './diff-source.ts'
import {
  BoundedObservationHandleTable,
  SyncV2ObservationError,
  assertDiffPreviewHandle,
} from './port.ts'
import type { ObservationHandleBounds, SyncV2DiffSource } from './port.ts'
import type { LocalScanResult } from './scan.ts'
import { SyncObservationError, isSyncTransportError, toObservationError } from '../transport.ts'

/** 凭据端口的最小面（宿主 `CredentialProvider` 的结构子集）。 */
export interface HostCredentialPort {
  resolve(ref: string): Promise<{ value?: unknown } | undefined>
}

export interface SyncV2HostDiffOptions {
  readonly syncDir: string
  /** 兼容旧调用：本工厂不再直接用 adapters（扫描器由调用方构造后传 scanLocal）。 */
  readonly adapters?: readonly ConfigAdapter<unknown>[]
  readonly credentials: HostCredentialPort
  /** 本机扫描器（必须由宿主用 v1 适配器面构造，见文件头）。缺省 ⇒ 返回 undefined。 */
  readonly scanLocal?: (groupId: string | null) => Promise<LocalScanResult>
  /** git 通道的工作副本（由 V2GitWorkDir / withWorkdirLock 管理）；缺省时 git 通道报 `provider-unavailable`。 */
  readonly gitWorkdir?: string
  /** 测试注入：配置读取 / provider 构造。 */
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  /** 句柄表上界与时钟（测试注入）；缺省 64 条 / 60 s / `Date.now`。 */
  readonly observationBounds?: ObservationHandleBounds
}

/** 槽位是否有值（只判布尔，不返回值）。 */
async function hasSecret(credentials: HostCredentialPort, ref: string): Promise<boolean> {
  try {
    const resolved = await credentials.resolve(ref)
    return typeof resolved?.value === 'string' && resolved.value !== ''
  } catch {
    return false
  }
}

async function requiredSecret(credentials: HostCredentialPort, ref: string, channel: string): Promise<string> {
  const resolved = await credentials.resolve(ref)
  const value = resolved?.value
  if (typeof value !== 'string' || value === '') {
    // 只报 channel 与槽位名：槽位名不含密钥值。
    throw new SyncV2SourceError('credential-missing', `channel=${channel} ref=${ref}`)
  }
  return value
}

/** 兼容旧导出名：WebDAV/S3 的 legacy `/v2` 推导（逐字保留原逻辑）。 */
export const deriveWebDavV2BaseUrl = deriveWebDavLegacyV2BaseUrl
export const deriveS3V2Prefix = deriveS3LegacyV2Prefix

interface ResolvedHostSpec {
  readonly spec: ProviderSpec
  readonly cloud?: {
    readonly mode: 'unified' | 'legacy'
    readonly location: SyncV2NamespaceLocation
  }
}

/** 通道配置 → provider spec + 云端命名空间解析结果。凭据 getter 现取，值不落任何持久结构。 */
async function resolveSpecDetailed(
  config: SyncConfig,
  credentials: HostCredentialPort,
  options: SyncV2HostDiffOptions,
): Promise<ResolvedHostSpec> {
  const scope = syncScopeFromDir(options.syncDir)
  switch (config.transport) {
    case 'webdav': {
      const webdav = config.webdav
      // 无用户名 = 匿名 WebDAV（v1 允许）；带用户名则密码必须存在。
      if (webdav.username !== undefined && !(await hasSecret(credentials, scope.webdavPasswordRef))) {
        throw new SyncV2SourceError('credential-missing', `channel=webdav ref=${scope.webdavPasswordRef}`)
      }
      const locations = cloudV2Locations(config)
      if (locations === null || locations.channel !== 'webdav') {
        throw new SyncV2SourceError('provider-unavailable', 'channel=webdav reason=no-namespace')
      }
      const common = {
        kind: 'webdav' as const,
        rootUrl: webdav.url,
        ...(webdav.username === undefined ? {} : { username: webdav.username }),
        credentials: {
          getPassword: async () => (await credentials.resolve(scope.webdavPasswordRef))?.value as string | undefined,
        },
      }
      const unifiedSpec: ProviderSpec = { ...common, baseUrl: locations.unified.baseUrl ?? '' }
      const legacySpec: ProviderSpec = { ...common, baseUrl: locations.legacy.baseUrl ?? '' }
      const factory = options.providerFactory ?? createProvider
      const unifiedProvider = factory(unifiedSpec)
      const legacyProvider = factory(legacySpec)
      // WebDAV 的 Basic 认证头来自 connect() 预取的密码；探测前必须先 connect()（幂等、不触网）。
      if (typeof unifiedProvider.connect === 'function') await unifiedProvider.connect()
      if (typeof legacyProvider.connect === 'function') await legacyProvider.connect()
      const probe = await probeCloudNamespace({
        unified: unifiedProvider,
        legacy: legacyProvider,
      })
      const mode = detectCloudNamespace(probe)
      return {
        spec: mode === 'unified' ? unifiedSpec : legacySpec,
        cloud: {
          mode,
          location: mode === 'unified' ? locations.unified.location : locations.legacy.location,
        },
      }
    }
    case 's3': {
      const s3 = config.s3
      const ref = scope.scopeRef(cloudSecretRef(s3.provider))
      if (!(await hasSecret(credentials, ref))) {
        throw new SyncV2SourceError('credential-missing', `channel=s3 ref=${ref}`)
      }
      const locations = cloudV2Locations(config)
      if (locations === null || locations.channel !== 's3') {
        throw new SyncV2SourceError('provider-unavailable', 'channel=s3 reason=no-namespace')
      }
      const common = {
        kind: 's3' as const,
        provider: s3.provider,
        endpoint: s3.endpoint,
        region: s3.region,
        bucket: s3.bucket,
        accessKeyId: s3.accessKeyId,
        ...(s3.pathStyle === undefined ? {} : { pathStyle: s3.pathStyle }),
        ...(s3.dialectId === undefined ? {} : { dialectId: s3.dialectId }),
        credentials: {
          getSecretAccessKey: async () => await requiredSecret(credentials, ref, 's3'),
        },
      }
      const unifiedSpec: ProviderSpec = { ...common, prefix: locations.unified.prefix ?? '' }
      const legacySpec: ProviderSpec = { ...common, prefix: locations.legacy.prefix ?? '' }
      const factory = options.providerFactory ?? createProvider
      const unifiedProvider = factory(unifiedSpec)
      const legacyProvider = factory(legacySpec)
      if (typeof unifiedProvider.connect === 'function') await unifiedProvider.connect()
      if (typeof legacyProvider.connect === 'function') await legacyProvider.connect()
      const probe = await probeCloudNamespace({
        unified: unifiedProvider,
        legacy: legacyProvider,
      })
      const mode = detectCloudNamespace(probe)
      return {
        spec: mode === 'unified' ? unifiedSpec : legacySpec,
        cloud: {
          mode,
          location: mode === 'unified' ? locations.unified.location : locations.legacy.location,
        },
      }
    }
    case 'gist': {
      const gist = config.gist
      const ref = scope.scopeRef(cloudSecretRef(GIST_PROVIDER))
      if (!(await hasSecret(credentials, ref))) {
        throw new SyncV2SourceError('credential-missing', `channel=gist ref=${ref}`)
      }
      // P1-04：与 v1 的 `dsh-sync` 前缀隔离，防止 listDetailed 把 v1 快照 JSON 当 v2 对象扫出。
      const rawPrefix = gist.filePrefix?.trim()
      const filePrefix =
        rawPrefix === undefined || rawPrefix === ''
          ? undefined
          : rawPrefix.endsWith('-v2')
            ? rawPrefix
            : `${rawPrefix}-v2`
      return {
        spec: {
          kind: 'gist',
          gistId: gist.gistId,
          ...(gist.apiBaseUrl === undefined ? {} : { apiBaseUrl: gist.apiBaseUrl }),
          ...(filePrefix === undefined ? {} : { filePrefix }),
          credentials: {
            getToken: async () => await requiredSecret(credentials, ref, 'gist'),
          },
        },
      }
    }
    case 'git': {
      if (options.gitWorkdir === undefined) {
        throw new SyncV2SourceError('provider-unavailable', 'channel=git reason=no-workdir')
      }
      const rawSubdir = config.git?.subdir?.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
      const objectsRoot = rawSubdir !== undefined && rawSubdir !== '' ? `${rawSubdir}/objects` : undefined
      const repoUrl = config.git?.repoUrl?.trim()
      return {
        spec: {
          kind: 'git',
          workdir: options.gitWorkdir,
          ...(repoUrl !== undefined && repoUrl !== '' ? { repoUrl } : {}),
          credentials: {
            getToken: async () => {
              const resolved = await credentials.resolve(scope.tokenRef)
              return typeof resolved?.value === 'string' && resolved.value !== '' ? resolved.value : undefined
            },
          },
          ...(config.git?.branch === undefined || config.git.branch.trim() === ''
            ? {}
            : { branch: config.git.branch.trim() }),
          isolatedBranch: true,
          ...(objectsRoot === undefined ? {} : { objectsRoot }),
        },
      }
    }
  }
}

/** 通道配置 → provider spec（已按自动探测结果选中统一/旧位置）。 */
async function specOf(
  config: SyncConfig,
  credentials: HostCredentialPort,
  options: SyncV2HostDiffOptions,
): Promise<ProviderSpec> {
  return (await resolveSpecDetailed(config, credentials, options)).spec
}

/**
 * 通道是否具有解密能力（ENCRYPT 或 DECRYPT 任槽有值）。
 *
 * run-coordinator 只把它作为配置指纹的一部分；用 `canDecrypt` 而非单看 ENCRYPT，
 * 使只配 DECRYPT 的运行时与纯明文运行时在配置指纹上也能区分。
 */
export async function isHostChannelEncrypted(options: {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
}): Promise<boolean> {
  const decision = await resolveHostChannelEncryption(options)
  return decision.canDecrypt
}

/* ════════════════════════════════════════════════════════════════
 * ISSUE #186：`encrypted` 判定的输入 = 「本地凭据槽位」∪「远端已有密文的事实」
 *
 * 旧口径只看本地槽位：曾经用加密通道推过密文、之后密码被清空（或换机没迁凭据）时，
 * 本轮会判「未配置加密」并直接走明文同步 —— 远端已有密文却往里传明文。这与
 * 「配置过加密就绝不明文同步」冲突，而且属于**不可逆**的语义破坏（明文一旦上行就收不回来）。
 *
 * 新口径三态，判据只有这一处（不是散在每个调用点的 if）：
 * - 本地槽位有密码 ⇒ `encrypted`（远端有没有密文都一样：本地说了算）
 * - 槽位空 + 远端已有密文 ⇒ `refused`，码 `remote-ciphertext-without-password`（fail-closed）
 * - 槽位空 + 远端无密文 ⇒ `plaintext`（正常明文通道，不许误拦）
 *
 * 「远端有密文」的事实**只从已捕获的观测里读**：没有观测时（装配期）拿不到，就按 `unknown`
 * 处理 —— 绝不为了判定再打一次远端（那是每轮多一次往返，而且判据会与本次执行看到的远端不一致）。
 * ════════════════════════════════════════════════════════════════ */

/** 远端「已有密文」的证据来源。 */
export type RemoteCiphertextEvidence = 'sealed-manifest' | 'encrypted-sections' | 'none' | 'unknown'

/** 远端密文事实：`present` 才是「能证明有密文」；`unknown` 既不是有、也不是无。 */
export interface RemoteCiphertextFact {
  readonly present: boolean
  readonly evidence: RemoteCiphertextEvidence
}

/** 判定所需的最小观测面（`RemoteObservation` 与编排层观测都满足这个结构子集）。 */
export interface RemoteCiphertextSource {
  readonly status: 'ok' | 'corrupt' | 'missing'
  readonly reason?: string
  readonly manifest?: ManifestV2
}

/**
 * 从一份**已捕获**的观测里读出远端密文事实。纯函数、零 I/O。
 *
 * 三条来源按「能证明的程度」排：
 * 1. `corrupt` + `sealed-unreadable`：没有解密能力时混入的清单是 SealedBlob（ADV-15 那一档），
 *    observer 已把它收口成这个原因码 —— **这就是「密码没了但远端是密文」的指纹**；
 * 2. `ok` + 任一 `sections[*].encrypted === true`：对端自报的分区摘要说它用过加密；
 * 3. `missing`：确知远端没有清单 ⇒ 没有密文。
 *
 * `corrupt` 的其它原因（`unparsable` 等）只说明「读不出」，不构成密文证据：那种情形由
 * `evaluateRemoteSafety` 的 R-03 拒绝，不该在这里被冒充成「加密导致的」。
 */
export function remoteCiphertextOf(remote: RemoteCiphertextSource | null | undefined): RemoteCiphertextFact {
  if (remote === null || remote === undefined) return { present: false, evidence: 'unknown' }
  if (remote.status === 'corrupt') {
    return remote.reason === 'sealed-unreadable'
      ? { present: true, evidence: 'sealed-manifest' }
      : { present: false, evidence: 'unknown' }
  }
  if (remote.status === 'missing') return { present: false, evidence: 'none' }
  const sections: ManifestV2['sections'] = remote.manifest === undefined ? {} as ManifestV2['sections'] : remote.manifest.sections
  const encryptedSection = Object.values(sections).some((section) => section.encrypted === true)
  return encryptedSection ? { present: true, evidence: 'encrypted-sections' } : { present: false, evidence: 'none' }
}

/**
 * 「无密码 + 远端已有密文」的可判别错误码。
 *
 * 与 `credential-missing` 的区别：后者是「通道配了加密、但密钥取不到」；这个是
 * 「本地根本没配加密，而远端已经是密文」—— 处置方向不同（前者修密钥，后者要么补回密码、
 * 要么明确放弃远端密文），所以必须能被调用方分开判别，不能压成同一个 false。
 */
export const REMOTE_CIPHERTEXT_WITHOUT_PASSWORD = 'remote-ciphertext-without-password' as const

/** 无密码 + 远端观测事实不足以证明「远端没有密文」时，写方向 fail-closed 的稳定码。 */
export const ENCRYPTION_MODE_UNDETERMINED = 'encryption-mode-undetermined' as const
/** 仅 DECRYPT 槽有值时，需要重加密的写方向（push / bidirectional）被拒绝的稳定码。 */
export const DECRYPT_ONLY_WRITE_FORBIDDEN = 'decrypt-only-write-forbidden' as const

export type ChannelEncryptionState = 'encrypted' | 'plaintext' | 'refused' | 'undetermined'

const ALL_DIRECTIONS: readonly SyncDirection[] = ['pull', 'push', 'bidirectional']
const PULL_ONLY: readonly SyncDirection[] = ['pull']
const NO_DIRECTIONS: readonly SyncDirection[] = []

/**
 * 一次通道加密判定。
 *
 * 判定输入 = `{ENCRYPT, DECRYPT}` 两个槽位是否有值 + 已捕获观测得到的远端密文事实：
 * - ENCRYPT 有值（可加密，可解密）⇒ `encrypted`，三个方向都允许（既有行为不变）；双槽位也走这一档；
 * - 仅 DECRYPT 有值（decrypt-only，只能解密不能重加密）：
 *     - 远端已有密文 ⇒ `encrypted`，但仅允许 `pull`；
 *     - 远端无密文 / 无法判定 ⇒ `undetermined`，写方向 fail-closed，仅允许 `pull`；
 * - 两槽皆空：
 *     - 远端有密文 ⇒ `refused`（`remote-ciphertext-without-password`），任何方向都拒绝；
 *     - 远端确证无密文（missing 或 ok 且无加密分区）⇒ `plaintext`，三个方向允许；
 *     - 远端事实未知（corrupt 其它原因 / 没有观测）⇒ `undetermined`，写方向 fail-closed，仅 `pull`。
 */
export interface ChannelEncryptionDecision {
  readonly state: ChannelEncryptionState
  readonly evidence: RemoteCiphertextEvidence
  readonly canEncrypt: boolean
  readonly canDecrypt: boolean
  readonly decryptOnly: boolean
  readonly allowedDirections: readonly SyncDirection[]
  readonly code?: string
}

export function decideChannelEncryption(input: {
  /** 新口径：ENCRYPT 槽是否有值。 */
  readonly encryptSlotHasPassword?: boolean
  /** 新口径：DECRYPT 槽是否有值。 */
  readonly decryptSlotHasPassword?: boolean
  /** 旧调用兼容：等价于 ENCRYPT 槽。 */
  readonly localSlotHasPassword?: boolean
  readonly remote: RemoteCiphertextFact
}): ChannelEncryptionDecision {
  const encryptPresent = input.encryptSlotHasPassword ?? input.localSlotHasPassword ?? false
  const decryptPresent = input.decryptSlotHasPassword ?? false
  const canEncrypt = encryptPresent
  const canDecrypt = encryptPresent || decryptPresent
  const evidence = input.remote.evidence
  if (canEncrypt) {
    return {
      state: 'encrypted',
      evidence,
      canEncrypt: true,
      canDecrypt: true,
      decryptOnly: false,
      allowedDirections: ALL_DIRECTIONS,
    }
  }
  if (input.remote.present) {
    if (canDecrypt) {
      return {
        state: 'encrypted',
        evidence,
        canEncrypt: false,
        canDecrypt: true,
        decryptOnly: true,
        allowedDirections: PULL_ONLY,
      }
    }
    return {
      state: 'refused',
      code: REMOTE_CIPHERTEXT_WITHOUT_PASSWORD,
      evidence: evidence === 'sealed-manifest' ? 'sealed-manifest' : 'encrypted-sections',
      canEncrypt: false,
      canDecrypt: false,
      decryptOnly: false,
      allowedDirections: NO_DIRECTIONS,
    }
  }
  if (canDecrypt) {
    // decrypt-only 且远端此刻不是密文（或无法确认）：不能写明文覆盖，也不能重加密 —— 只允许拉取。
    return {
      state: 'undetermined',
      code: ENCRYPTION_MODE_UNDETERMINED,
      evidence,
      canEncrypt: false,
      canDecrypt: true,
      decryptOnly: true,
      allowedDirections: PULL_ONLY,
    }
  }
  if (evidence !== 'unknown') {
    return {
      state: 'plaintext',
      evidence: 'none',
      canEncrypt: false,
      canDecrypt: false,
      decryptOnly: false,
      allowedDirections: ALL_DIRECTIONS,
    }
  }
  return {
    state: 'undetermined',
    code: ENCRYPTION_MODE_UNDETERMINED,
    evidence,
    canEncrypt: false,
    canDecrypt: false,
    decryptOnly: false,
    allowedDirections: PULL_ONLY,
  }
}

/** 同一份观测只判定一次（探针）；**没有任何 I/O**，所以「多问一次」不会多打一次远端。 */
export interface RemoteCiphertextProbe {
  factOf(remote: RemoteCiphertextSource | null | undefined): RemoteCiphertextFact
}

/**
 * 造一个按观测对象记忆的探针。
 *
 * 记忆的键是观测对象本身：一轮同步里同一份观测会被问多次（`buildRequest` 与收尾都可能看），
 * 只算一次；换一份观测（新的一轮 / CAS 重观测）自动重算，因此不可能出现跨轮陈旧。
 */
export function createRemoteCiphertextProbe(): RemoteCiphertextProbe {
  const memo = new WeakMap<object, RemoteCiphertextFact>()
  return {
    factOf(remote) {
      if (typeof remote !== 'object' || remote === null) return remoteCiphertextOf(remote)
      const cached = memo.get(remote)
      if (cached !== undefined) return cached
      const fact = remoteCiphertextOf(remote)
      memo.set(remote, fact)
      return fact
    },
  }
}

/**
 * 通道加密判定（异步外壳）：读配置 + 查槽位 + 并入**已捕获**的远端事实。
 *
 * `remote` 缺省 = 还没有观测（装配期 / 仅问本地槽位）：此时拿不到密文证据，判定只会是
 * `encrypted` 或 `plaintext`，绝不会给出 `refused`。
 */
export async function resolveHostChannelEncryption(options: {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
  readonly remote?: RemoteCiphertextSource | null
}): Promise<ChannelEncryptionDecision> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const fact = remoteCiphertextOf(options.remote)
  const config = await readConfig(options.syncDir)
  if (config === null) {
    return decideChannelEncryption({
      encryptSlotHasPassword: false,
      decryptSlotHasPassword: false,
      remote: fact,
    })
  }
  const slots = await localEncryptionSlots(config, options.credentials, options.syncDir)
  return decideChannelEncryption({
    encryptSlotHasPassword: slots.encryptPresent,
    decryptSlotHasPassword: slots.decryptPresent,
    remote: fact,
  })
}

/**
 * 凭据指纹：域分隔 SHA-256，包含槽位名与值，只返回不可逆摘要（仅内存比较）。
 *
 * 任何密码值/指纹都不得进入日志、配置、错误、响应或落盘文件；本函数只返回 hex 摘要，
 * 调用方也只把它保存在内存变量里。`ENCRYPT`/`DECRYPT` 的存在性与值变化都会改变指纹。
 */
export const SYNC_CREDENTIAL_FINGERPRINT_DOMAIN = 'dcm-sync-v2-credential-fingerprint-v1' as const

export interface SyncChannelCredentialFingerprintOptions {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
}

export async function computeSyncChannelCredentialFingerprint(
  options: SyncChannelCredentialFingerprintOptions,
): Promise<string> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir).catch(() => null)
  const scope = syncScopeFromDir(options.syncDir)
  const profile = scope.profile
  const transport = config === null ? '<unconfigured>' : config.transport
  const encryptValue = config === null
    ? ''
    : await readSecretValue(options.credentials, scope.passwordRef('ENCRYPT', config.transport))
  const decryptValue = config === null
    ? ''
    : await readSecretValue(options.credentials, scope.passwordRef('DECRYPT', config.transport))
  const hash = createHash('sha256')
  const put = (field: string, value: string): void => {
    const bytes = Buffer.from(value, 'utf8')
    hash.update(`${field}:${bytes.byteLength}:`, 'utf8')
    hash.update(bytes)
    hash.update('\n')
  }
  put('domain', SYNC_CREDENTIAL_FINGERPRINT_DOMAIN)
  put('channel', transport)
  put('profile', profile)
  put('slot', 'ENCRYPT')
  put('state', encryptValue === '' ? 'absent' : 'present')
  put('value', encryptValue)
  put('slot', 'DECRYPT')
  put('state', decryptValue === '' ? 'absent' : 'present')
  put('value', decryptValue)
  return hash.digest('hex')
}

/**
 * decrypt-only 的只读回退：密文对象走正常解密栈；遇到非 SealedBlob 的明文对象（`malformed`）
 * 时改由同参数的明文栈读取。
 *
 * 为什么需要：仅配 DECRYPT 槽位的用户仍应能对「远端本来是明文」的现场做读取/差异观测
 * （写方向在 runtime 一律被拒，不会把明文写回去）。密封层校验失败（`auth-failed` 等）绝不走回退，
 * 仍然是 `corrupt/sealed-unreadable`。
 */
export function withDecryptOnlyPlaintextReadFallback<T extends SyncProvider>(
  primary: T,
  plaintextFallback: SyncProvider,
): T {
  return new Proxy(primary, {
    get(target, prop) {
      if (prop === 'read') {
        return async (ref: RemoteObjectRef): Promise<Uint8Array> => {
          try {
            return await target.read(ref)
          } catch (error) {
            if (!(isSealedBlobError(error) && (error.code === 'malformed' || error.code === 'unsupported-format'))) {
              throw error
            }
            return await plaintextFallback.read(ref)
          }
        }
      }
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  }) as T
}

async function readSecretValue(credentials: HostCredentialPort, ref: string): Promise<string> {
  try {
    const resolved = await credentials.resolve(ref)
    return typeof resolved?.value === 'string' ? resolved.value : ''
  } catch {
    return ''
  }
}

async function localEncryptionSlots(
  config: SyncConfig,
  credentials: HostCredentialPort,
  syncDir: string,
): Promise<{ readonly encryptPresent: boolean; readonly decryptPresent: boolean }> {
  const scope = syncScopeFromDir(syncDir)
  const encryptRef = scope.passwordRef('ENCRYPT', config.transport)
  const decryptRef = scope.passwordRef('DECRYPT', config.transport)
  const [encryptPresent, decryptPresent] = await Promise.all([
    hasSecret(credentials, encryptRef),
    hasSecret(credentials, decryptRef),
  ])
  return { encryptPresent, decryptPresent }
}

/**
 * 解析当前通道的加密密码并构造内存态 `SnapshotCipher`（Phase 2）。
 * 密码仅在内存派生 AES-256 密钥，绝不落盘或进错误 detail。
 */
export async function resolveHostChannelCipher(options: {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
}): Promise<{ readonly cipher: SnapshotCipher; readonly keyId: string } | null> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return null
  const scope = syncScopeFromDir(options.syncDir)
  const encryptRef = scope.passwordRef('ENCRYPT', config.transport)
  const decryptRef = scope.passwordRef('DECRYPT', config.transport)
  const encVal = (await options.credentials.resolve(encryptRef).catch(() => undefined))?.value
  const decVal = (await options.credentials.resolve(decryptRef).catch(() => undefined))?.value
  const password =
    typeof encVal === 'string' && encVal !== ''
      ? encVal
      : typeof decVal === 'string' && decVal !== ''
        ? decVal
        : undefined
  if (password === undefined) return null
  const cipher = createPasswordSnapshotCipher(
    password,
    `${config.transport}:${scope.profile}`,
    CHANNEL_PASSWORD_KEY_ID,
  )
  return { cipher, keyId: CHANNEL_PASSWORD_KEY_ID }
}

/**
 * 通道配置 → provider spec（供运行时工厂 `runtime.ts` 复用同一套构造口径）。
 *
 * 未配置通道 ⇒ `null`（缺省即缺失，不猜默认通道）。凭据只在这里解析、只以 getter 形式
 * 交给 provider —— 值不落任何持久结构。
 */
export async function resolveHostProviderSpec(options: SyncV2HostDiffOptions): Promise<ProviderSpec | null> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return null
  return await specOf(config, options.credentials, options)
}

export interface HostRemoteChangeProbeOptions {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly gitWorkdir?: string
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  /** 当前通道的分区选择（参与作用域指纹；选择变了必须重新观察）。 */
  readonly selectedSections?: (channel: SyncTransportType) => readonly string[] | undefined
}

/**
 * 自动同步的廉价远端变化探测（2026-12-18-autosync-cheap-poll）：
 *  - Git：一次 `ls-remote` 比较远端分支 tip；
 *  - WebDAV/S3：一次清单对象版本/ETag 读取（`getVersion('manifest.json')`）；
 *  - 无法廉价判定（未配置、无版本、异常）一律返回 `unknown`，由调度器回退完整轮。
 * 返回值 token 已包含通道配置/凭据指纹/分区选择的 scope 摘要与远端版本摘要，调度器只做不透明比较。
 */
export function createHostRemoteChangeProbe(options: HostRemoteChangeProbeOptions): RemoteChangeProbe {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const factory = options.providerFactory ?? createProvider
  return async (channel) => {
    try {
      const config = await readConfig(options.syncDir)
      if (config === null || config.transport !== channel) {
        return { kind: 'unknown', reason: 'channel-unconfigured' }
      }
      const transport = config.transport as SyncTransportType
      const sections = options.selectedSections?.(transport)
      const credentialFp = await computeSyncChannelCredentialFingerprint({
        syncDir: options.syncDir,
        credentials: options.credentials,
        readConfig,
      })
      const scope = createHash('sha256')
        .update('dcm-sync-remote-change-scope-v1\u0000')
        .update(JSON.stringify({ channel: transport, config, sections: sections ?? null }))
        .update('\u0000')
        .update(credentialFp)
        .digest('hex')
      let remoteVersion: string
      if (transport === 'git') {
        const spec = await specOf(config, options.credentials, options)
        const provider = factory(spec) as SyncProvider & {
          probeRemoteTip?: () => Promise<{ readonly kind: 'ok'; readonly token: string }>
        }
        if (typeof provider.probeRemoteTip !== 'function') {
          return { kind: 'unknown', reason: 'probe-unsupported' }
        }
        const tip = await provider.probeRemoteTip()
        remoteVersion = tip.token
      } else if (transport === 'webdav' || transport === 's3') {
        const spec = await specOf(config, options.credentials, options)
        const provider = factory(spec)
        if (typeof provider.connect === 'function') await provider.connect()
        if (!provider.capabilities.has('object-version')) {
          return { kind: 'unknown', reason: 'probe-unsupported' }
        }
        const version = await provider.getVersion('manifest.json')
        if (version === undefined) return { kind: 'unknown', reason: 'probe-version-missing' }
        remoteVersion = `version:${version}`
      } else {
        return { kind: 'unknown', reason: 'probe-unsupported' }
      }
      const versionDigest = createHash('sha256').update(remoteVersion).digest('hex')
      return { kind: 'ok', token: `${scope}:${versionDigest}` }
    } catch (error) {
      const rawCode = (error as { code?: unknown } | null)?.code
      const reason = typeof rawCode === 'string' && rawCode !== '' ? rawCode : 'probe-failed'
      return { kind: 'unknown', reason }
    }
  }
}

/** 远端对象读源（供单对象恢复作为本机快照之后的第二字节来源）。 */
export interface HostRemoteObjectReader {
  hasObject(path: ObjectPath, hash: ContentHash): Promise<boolean>
  readObjectBytes(path: ObjectPath, hash: ContentHash): Promise<Uint8Array | null>
}

export interface HostRemoteReaderOptions {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly gitWorkdir?: string
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
}

/**
 * 通道加密参数（缺省 = 明文通道）。
 *
 * 密码只经 `resolveHostChannelCipher` 在内存派生，绝不落盘/回显；返回 `undefined` 既表示
 * 「通道没加密」，也表示「配了加密槽位但取不到密码」—— 调用点按自己的语义区分（远端读取
 * 用前者当明文、后者返回 `null` 不猜）。
 */
async function channelEncryption(
  options: SyncV2HostDiffOptions,
): Promise<ProviderStackEncryption | undefined> {
  const resolved = await resolveHostChannelCipher({
    syncDir: options.syncDir,
    credentials: options.credentials,
    ...(options.readConfig === undefined ? {} : { readConfig: options.readConfig }),
  })
  return resolved === null ? undefined : { cipher: resolved.cipher, keyId: resolved.keyId }
}

function sha256Prefixed(bytes: Uint8Array): ContentHash {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

/**
 * 构造远端对象读源：按配置构造 SyncProvider，经 `provider.list` + `provider.read` 拉取对象字节并强校验 sha256。
 *
 * 未配置通道或加密通道（远端密文不可直接当作明文对象字节）返回 `false`/`null`，绝不把错版本或密文写回本机。
 */
type OpenedHostProviderStack =
  | { readonly kind: 'ok'; readonly provider: SyncProvider; readonly encrypted: boolean }
  | { readonly kind: 'unconfigured' }
  | { readonly kind: 'credential-missing' }

async function openHostProviderStackDetailed(
  options: HostRemoteReaderOptions,
): Promise<OpenedHostProviderStack> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const factory = options.providerFactory ?? createProvider
  const config = await readConfig(options.syncDir)
  if (config === null) return { kind: 'unconfigured' }
  const slots = await localEncryptionSlots(config, options.credentials, options.syncDir)
  const encrypted = slots.encryptPresent || slots.decryptPresent
  const decryptOnly = !slots.encryptPresent && slots.decryptPresent
  const spec = await specOf(config, options.credentials, options)
  // BUG-14：与运行时同一套栈（`chunked → encrypted → inner`）。这里少叠分块层，
  // >16 MiB 的对象就永远读不回来；层序叠反则密文摘要与明文摘要互换，`hasObject` 恒判 false。
  let encryption: ProviderStackEncryption | undefined
  if (encrypted) {
    encryption = await channelEncryption(options)
    // 配了加密槽位却取不到密码 ⇒ 如实「读不了」，绝不用明文通道去猜。
    if (encryption === undefined) return { kind: 'credential-missing' }
  }
  const inner = factory(spec)
  const stack = composeProviderStack(inner, {
    ...(encryption === undefined ? {} : { encryption }),
    chunking: true,
  })
  const provider = encryption !== undefined && decryptOnly
    ? withDecryptOnlyPlaintextReadFallback(
        stack.provider,
        composeProviderStack(inner, { chunking: true }).provider,
      )
    : stack.provider
  if (typeof provider.connect === 'function') {
    await provider.connect()
  }
  return { kind: 'ok', provider, encrypted }
}

/**
 * 打开通道的**逻辑栈 provider**（分块 → 加密 → inner；与运行时同一层序），供远端读取复用。
 * 未配置通道 / 加密槽位配了却取不到密码时返回 null（不降级明文）。
 */
export async function openHostProviderStack(options: HostRemoteReaderOptions): Promise<SyncProvider | null> {
  const opened = await openHostProviderStackDetailed(options)
  return opened.kind === 'ok' ? opened.provider : null
}

const CONFLICT_REMOTE_CONCURRENCY = 8

function safeObserveReason(error: unknown): string {
  if (isSealedBlobError(error)) return 'sealed-unreadable'
  if (error instanceof SyncV2SourceError) return error.code
  if (isSyncTransportError(error)) {
    if (typeof error.code === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(error.code)) {
      return error.code
    }
    return error.kind
  }
  return 'remote-observe-failed'
}

async function readRemoteObjectObservation(
  provider: SyncProvider,
  encrypted: boolean,
  path: ObjectPath,
): Promise<ConflictRemoteObservation> {
  if (!provider.capabilities.has('read')) {
    return { kind: 'undetermined', reason: 'provider-unsupported' }
  }
  try {
    const bytes = await provider.read({ key: path })
    // 未配加密密码但远端返回密文信封时按 fail-closed 拒判，绝不把密文字节当明文 hash。
    if (!encrypted && detectSealedBlob(bytes) !== undefined) {
      return { kind: 'undetermined', reason: 'sealed-unreadable' }
    }
    return { kind: 'found', hash: sha256Prefixed(bytes) }
  } catch (error) {
    if (isSyncTransportError(error) && error.kind === 'notfound') {
      return { kind: 'absent' }
    }
    return { kind: 'undetermined', reason: safeObserveReason(error) }
  }
}

/**
 * Issue #281：冲突裁决前置校验直读包装栈真实对象字节并算明文域 sha256，
 * 与 executor.resolveRemoteInfo / applyPendingConflict / write-guard 保持同一事实源，
 * 避免依赖 manifest.json 声明值或触发全量 scanLocal + 全树 listDetailed。
 */
export function createHostConflictRemoteObserver(options: HostRemoteReaderOptions): {
  observeRemote(path: ObjectPath): Promise<ConflictRemoteObservation>
  observeRemoteSnapshot(paths: readonly ObjectPath[]): Promise<ConflictRemoteSnapshot>
} {
  const openStack = async (): Promise<
    | { readonly kind: 'ok'; readonly provider: SyncProvider; readonly encrypted: boolean }
    | { readonly kind: 'undetermined'; readonly reason: string }
  > => {
    try {
      const opened = await openHostProviderStackDetailed(options)
      if (opened.kind === 'unconfigured') return { kind: 'undetermined', reason: 'channel-unconfigured' }
      if (opened.kind === 'credential-missing') return { kind: 'undetermined', reason: 'credential-missing' }
      return opened
    } catch (error) {
      return { kind: 'undetermined', reason: safeObserveReason(error) }
    }
  }

  return {
    async observeRemote(path: ObjectPath): Promise<ConflictRemoteObservation> {
      const opened = await openStack()
      if (opened.kind !== 'ok') return opened
      return await readRemoteObjectObservation(opened.provider, opened.encrypted, path)
    },
    async observeRemoteSnapshot(paths: readonly ObjectPath[]): Promise<ConflictRemoteSnapshot> {
      const uniquePaths = [...new Set(paths)]
      if (uniquePaths.length === 0) return { kind: 'ok', hashes: new Map() }
      const opened = await openStack()
      if (opened.kind !== 'ok') return opened
      const hashes = new Map<ObjectPath, string | null>()
      let cursor = 0
      let undeterminedReason: string | undefined
      const workerCount = Math.min(CONFLICT_REMOTE_CONCURRENCY, uniquePaths.length)
      const worker = async (): Promise<void> => {
        for (;;) {
          if (undeterminedReason !== undefined || cursor >= uniquePaths.length) return
          const path = uniquePaths[cursor]!
          cursor += 1
          const obs = await readRemoteObjectObservation(opened.provider, opened.encrypted, path)
          if (obs.kind === 'undetermined') {
            if (undeterminedReason === undefined) undeterminedReason = obs.reason ?? 'remote-observe-failed'
            return
          }
          hashes.set(path, obs.kind === 'found' ? obs.hash : null)
        }
      }
      await Promise.all(Array.from({ length: workerCount }, () => worker()))
      if (undeterminedReason !== undefined) {
        return { kind: 'undetermined', reason: undeterminedReason }
      }
      return { kind: 'ok', hashes }
    },
  }
}

export function createHostRemoteReader(options: HostRemoteReaderOptions): HostRemoteObjectReader {
  async function openProvider(): Promise<SyncProvider | null> {
    return await openHostProviderStack(options)
  }

  async function findMatchingBytes(path: ObjectPath, hash: ContentHash): Promise<Uint8Array | null> {
    const provider = await openProvider()
    if (provider === null) return null
    const refs = await provider.list('')
    const ref = refs.find((entry) => entry.key === path || entry.key.endsWith(`/${path}`))
    if (ref === undefined) return null
    if (ref.hash !== undefined && ref.hash !== hash) return null
    const bytes = await provider.read(ref)
    if (sha256Prefixed(bytes) !== hash) return null
    return bytes
  }

  return {
    async hasObject(path: ObjectPath, hash: ContentHash): Promise<boolean> {
      const provider = await openProvider()
      if (provider === null) return false
      const refs = await provider.list('')
      const ref = refs.find((entry) => entry.key === path || entry.key.endsWith(`/${path}`))
      if (ref === undefined) return false
      if (ref.hash !== undefined) return ref.hash === hash
      const bytes = await provider.read(ref)
      return sha256Prefixed(bytes) === hash
    },
    async readObjectBytes(path: ObjectPath, hash: ContentHash): Promise<Uint8Array | null> {
      return await findMatchingBytes(path, hash)
    },
  }
}

/**
 * 组装差异源。未配置通道 / 缺扫描器 ⇒ `undefined`（缺省即缺失，不抛）。
 */
export async function makeHostDiffDeps(
  options: SyncV2HostDiffOptions,
): Promise<SyncV2DiffSource | undefined> {
  if (options.scanLocal === undefined) return undefined
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return undefined

  const factory = options.providerFactory ?? createProvider
  const slots = await localEncryptionSlots(config, options.credentials, options.syncDir)
  // 只配 DECRYPT 的通道也能解密观测（pull/diff 只读）；写方向由 runtime 在进入执行前拒绝。
  const encrypted = slots.encryptPresent || slots.decryptPresent
  const decryptOnly = !slots.encryptPresent && slots.decryptPresent
  let resolvedSpecPromise: Promise<ResolvedHostSpec> | undefined
  const getResolvedSpec = (): Promise<ResolvedHostSpec> =>
    (resolvedSpecPromise ??= resolveSpecDetailed(config, options.credentials, options))

  const observeRemoteFacts = async (): Promise<RemoteObservation> => {
    const spec = (await getResolvedSpec()).spec
    const inner = factory(spec)
    if (typeof (inner as { listDetailed?: unknown }).listDetailed !== 'function') {
      throw new SyncV2SourceError('provider-unavailable', `channel=${config.transport} reason=no-list-detailed`)
    }
    // BUG-14：差异预览与运行时必须看**同一份**清单 —— 观测吃同一个栈，`chunks/*` 才不进清单。
    const encryption = encrypted ? await channelEncryption(options) : undefined
    const stack = composeProviderStack(inner, {
      ...(encryption === undefined ? {} : { encryption }),
      chunking: true,
    })
    const provider = encryption !== undefined && decryptOnly
      ? withDecryptOnlyPlaintextReadFallback(
          stack.provider,
          composeProviderStack(inner, { chunking: true }).provider,
        )
      : stack.provider
    const openSealed: ((blob: SealedBlob) => Promise<Uint8Array>) | undefined =
      encryption === undefined ? undefined : (blob) => encryption.cipher.open(blob)
    let remote: RemoteObservation
    try {
      // P1-03：WebDAV / Gist 凭据在 connect() 中预取，调用前未 connect 会丢失 Authorization 头。
      await provider.connect()
      remote = await observeRemote({
        source: provider,
        capabilities: observerCapabilitiesOf(provider),
        ...(openSealed === undefined ? {} : { openSealed }),
      })
    } catch (error) {
      // S-11：结构化观测错误（auth/permission/protocol 等）原样保留分类，绝不折成笼统失败。
      // 只对非 SyncTransportError 的底层异常走既有 `remote-observe-failed` 包装。
      if (error instanceof SyncObservationError) throw error
      if (isSyncTransportError(error)) {
        throw new SyncObservationError(
          toObservationError(error),
          error.status === undefined ? {} : { status: error.status },
        )
      }
      // 绝不透传底层 message（可能夹带 URL/token）：只给 channel 与错误类别。
      const code = typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'observe-failed'
      throw new SyncV2SourceError('remote-observe-failed', `channel=${config.transport} code=${code}`)
    }
    return remote
  }

  const encryptionMode = encrypted ? (decryptOnly ? 'decrypt-only' : 'encrypted') : 'plaintext'
  let resolvedForIdentity: ResolvedHostSpec | undefined
  try {
    resolvedForIdentity = await getResolvedSpec()
  } catch {
    // 凭据缺失/探测失败时身份回退到统一默认位置；真正的观测错误在 observe 时如实抛出。
  }
  return createSyncV2DiffSource({
    scanLocal: options.scanLocal,
    encrypted: () => encrypted,
    observeRemote: async () => await observeRemoteFacts(),
    // 基线自建在 `<syncDir>/v2/baseline/`（与 `createLocalDiffDeps` 同源）；这里直接构造差异源
    // 是为了把通道身份（kind + 规范化 endpoint/prefix + 加密模式）与 pin 写进一次性句柄。
    baseline: createBaselineStore({
      syncDir: options.syncDir,
      origin: await hostBaselineOrigin(config, options, resolvedForIdentity),
    }),
    providerId: config.transport,
    providerIdentity: await hostProviderIdentity(config, encryptionMode, options, resolvedForIdentity),
    pin: { kind: 'provider-version', version: `diff-preview:${config.transport}` },
    ...(options.observationBounds === undefined ? {} : { observationBounds: options.observationBounds }),
  })
}

/**
 * 通道身份里的 endpoint 规范化：去掉 URL 里的 userinfo（用户名/密码绝不进任何句柄字段）。
 * 非 URL 形状（如 S3 自定义 endpoint 裸串）只做保守剥离 `//user:pass@` 前缀。
 */
function identityEndpoint(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.username !== '' || parsed.password !== '') {
      parsed.username = ''
      parsed.password = ''
    }
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return trimmed.replace(/\/\/[^/@]+@/, '//').replace(/\/+$/, '')
  }
}

/**
 * `ObservationHandle.providerIdentity`：kind + 规范化 endpoint/repoUrl/prefix + 加密模式。
 * 只落在内存句柄里，不回传 HTTP；不含任何凭据值（userinfo 已剥离、密码从不参与）。
 */
async function hostProviderIdentity(
  config: SyncConfig,
  encryptionMode: 'plaintext' | 'decrypt-only' | 'encrypted',
  options: Pick<SyncV2HostDiffOptions, 'syncDir' | 'gitWorkdir' | 'credentials'>,
  resolved?: ResolvedHostSpec,
): Promise<string> {
  switch (config.transport) {
    case 'webdav': {
      const spec = resolved?.spec
      const baseUrl = spec !== undefined && spec.kind === 'webdav'
        ? spec.baseUrl
        : (cloudV2Locations(config)?.unified.baseUrl ?? deriveWebDavLegacyV2BaseUrl(config.webdav.url))
      const mode = resolved?.cloud?.mode ?? 'unified'
      return `webdav:${identityEndpoint(baseUrl)}:${mode}:${encryptionMode}`
    }
    case 's3': {
      const spec = resolved?.spec
      const prefix = spec !== undefined && spec.kind === 's3'
        ? spec.prefix
        : (cloudV2Locations(config)?.unified.prefix ?? deriveS3LegacyV2Prefix(config.s3.prefix))
      const mode = resolved?.cloud?.mode ?? 'unified'
      return `s3:${identityEndpoint(config.s3.endpoint)}:${config.s3.bucket}:${prefix}:${mode}:${encryptionMode}`
    }
    case 'gist':
      return `gist:${config.gist.gistId}:${config.gist.filePrefix ?? ''}:${encryptionMode}`
    case 'git': {
      const repoUrl = config.git?.repoUrl?.trim() ?? ''
      const subdir = (config.git?.subdir ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      const branch = await localEffectiveGitBranch(config, options)
      return `git:${identityEndpoint(repoUrl)}:${subdir}:${branch}:${encryptionMode}`
    }
  }
}

/**
 * 身份里的有效分支：显式配置优先；否则读取本机 work-identity 或 workdir 当前 HEAD。
 * 不发起网络探测（身份计算发生在观测前），迁移成功后 runtime 失效/重新 connect 会更新
 * work-identity，使旧观察句柄按新分支失效。
 */
async function localEffectiveGitBranch(
  config: SyncConfig,
  options: Pick<SyncV2HostDiffOptions, 'syncDir' | 'gitWorkdir'>,
): Promise<string> {
  if (config.transport !== 'git') return 'auto'
  const configured = config.git?.branch?.trim()
  if (configured !== undefined && configured !== '') return configured
  const workdir = options.gitWorkdir ?? join(options.syncDir, 'v2', 'work')
  const identityRead = await readWorkIdentity(workdir).catch(() => ({ kind: 'absent' as const }))
  if (identityRead.kind === 'ok' && identityRead.identity.branch !== '') return identityRead.identity.branch
  try {
    const res = await defaultGitExec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: workdir,
      timeoutMs: 5_000,
      env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
    })
    const name = res.code === 0 ? res.stdout.trim() : ''
    if (name !== '' && name !== 'HEAD') return name
  } catch {
    // 无 workdir / 无 HEAD：按 auto 处理；观测本身会建立 pin 或报错。
  }
  return 'auto'
}

/** 当前远端目标的稳定 origin 指纹（与 runtime/namespace 同一算法；不含凭据）。 */
async function hostBaselineOrigin(
  config: SyncConfig,
  options: Pick<SyncV2HostDiffOptions, 'syncDir' | 'gitWorkdir'>,
  resolved: ResolvedHostSpec | undefined,
): Promise<string> {
  if (config.transport === 'git') {
    const rawSubdir = config.git?.subdir?.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') ?? ''
    const objectsRoot = rawSubdir === '' ? 'objects' : `${rawSubdir}/objects`
    const branch = config.git?.branch?.trim() !== undefined && config.git.branch.trim() !== ''
      ? config.git.branch.trim()
      : 'auto'
    return baselineOriginFor({ channel: 'git', repoUrl: config.git?.repoUrl, branch, objectsRoot })
  }
  if (config.transport === 'webdav') {
    const rec = resolved as unknown as Record<string, unknown> | undefined
    return baselineOriginFor({ channel: 'webdav', baseUrl: String(rec?.['baseUrl'] ?? '') })
  }
  if (config.transport === 's3') {
    const rec = resolved as unknown as Record<string, unknown> | undefined
    return baselineOriginFor({
      channel: 's3',
      endpoint: config.s3.endpoint,
      bucket: config.s3.bucket,
      prefix: String(rec?.['prefix'] ?? ''),
    })
  }
  return baselineOriginFor({ channel: 'gist', gistId: config.gist.gistId })
}

/**
 * 同步装配点用的包装：配置文件是异步读的，而 `makeSyncV2Engine` 是同步 API。
 *
 * P1-02：每次 `observe` 重新解析最新通道配置与加密状态（绝不永久缓存 `undefined` 或旧通道），
 * 确保首配通道、切换通道、修改地址或开关加密后立即生效；同一轮的 `observe → preview`
 * 复用本次解析出的差异源，保证两步口径一致。
 */
export function createLazyHostDiffSource(options: SyncV2HostDiffOptions): SyncV2DiffSource {
  // T7/S-29：`lastByGroup` 无上界 Map 已删除。这里按 handleId 保存「拥有该句柄的差异源」，
  // 句柄表与内层差异源同用一套有界 TTL/LRU 参数；不按 groupId 查找、不长期保留旧源。
  const handles = new BoundedObservationHandleTable<{
    readonly source: SyncV2DiffSource
    readonly groupId: string | null
  }>(options.observationBounds ?? {})

  return {
    async observe(groupId) {
      const source = await makeHostDiffDeps(options)
      if (source === undefined) {
        throw new SyncV2SourceError('diff-undetermined', 'sync channel not configured or scanLocal missing')
      }
      const observation = await source.observe(groupId)
      handles.put(observation.id, { source, groupId: observation.groupId })
      return observation
    },
    async preview(handle) {
      assertDiffPreviewHandle(handle)
      const entry = handles.get(handle.id)
      if (entry === undefined) {
        throw new SyncV2ObservationError('observation-expired', 'diff observation handle is unknown, expired, or already used')
      }
      if (entry.groupId !== handle.groupId) {
        throw new SyncV2ObservationError('observation-invalid', 'diff observation handle does not match the stored observation')
      }
      // 先在包装层消费（无论内层成功与否都只允许一次 preview），再交给拥有该句柄的源。
      handles.delete(handle.id)
      return await entry.source.preview(handle)
    },
  }
}
