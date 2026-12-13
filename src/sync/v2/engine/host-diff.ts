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
 * `encrypted` 由「该通道的加密密码槽位是否有值」判断（槽位名走 `syncPasswordRef`，按 syncDir
 * 推导 profile）；只做布尔判定，不取密码值本身。
 */
import { createHash } from 'node:crypto'
import { basename, dirname } from 'node:path'

import type { ConfigAdapter } from '../../../core/types.ts'
import type { SyncConfig } from '../../sync-config.ts'
import { GIST_PROVIDER, cloudSecretRef, readSyncConfig } from '../../sync-config.ts'
import { SYNC_SCOPES_DIR_NAME, SYNC_DEFAULT_PROFILE, syncPasswordRef, syncScopeOrDefault } from '../../sync-scope.ts'
import type { RemoteObservation } from '../providers/observe.ts'
import { observeRemote, observerCapabilitiesOf } from '../providers/observe.ts'
import { createProvider } from '../providers/provider-factory.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts'
import type { ContentHash, ObjectPath, SealedBlob, SnapshotCipher, SyncProvider } from '../contracts.ts'
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher } from '../security/encrypted-provider.ts'
import { composeProviderStack } from '../security/provider-stack.ts'
import type { ProviderStackEncryption } from '../security/provider-stack.ts'
import { SyncV2SourceError } from './sources.ts'
import { createLocalDiffDeps } from './local-diff-deps.ts'
import type { SyncV2DiffSource } from './port.ts'
import type { LocalScanResult } from './scan.ts'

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
  /** git 通道的工作副本（v1 GitTransport 管理）；缺省时 git 通道报 `provider-unavailable`。 */
  readonly gitWorkdir?: string
  /** 测试注入：配置读取 / provider 构造。 */
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
}

/** profile 推导：`<root>/sync-profiles/<profile>` → profile；否则默认档案。 */
function profileOfSyncDir(syncDir: string): string {
  return basename(dirname(syncDir)) === SYNC_SCOPES_DIR_NAME ? basename(syncDir) : SYNC_DEFAULT_PROFILE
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

/** S3 默认前缀（与 v1 `DEFAULT_S3_PREFIX` 同源）。 */
const DEFAULT_S3_PREFIX = 'dsh-config-manager'

/**
 * 为 WebDAV 派生 v2 隔离基地址：在原有路径下追加 `/v2`（幂等），
 * 避免与 v1 的 `<base>/dsh-config-manager/` 快照/索引混写同一目录。
 */
export function deriveWebDavV2BaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (trimmed === '') return trimmed
  try {
    const parsed = new URL(trimmed)
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    if (cleanPath === '/v2' || cleanPath.endsWith('/v2')) {
      parsed.pathname = cleanPath
      return parsed.toString().replace(/\/+$/, '')
    }
    parsed.pathname = `${cleanPath}/v2`
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    if (trimmed.endsWith('/v2')) return trimmed
    return `${trimmed}/v2`
  }
}

/**
 * 为 S3 派生 v2 隔离前缀：在原有 prefix 下追加 `/v2`（幂等），
 * 避免 v2 对象列表扫出 v1 快照 JSON 或干扰 v1 `index.json`。
 */
export function deriveS3V2Prefix(rawPrefix?: string): string {
  const cleaned = (rawPrefix ?? DEFAULT_S3_PREFIX).trim().replace(/^\/+/, '').replace(/\/+$/, '')
  const base = cleaned === '' ? DEFAULT_S3_PREFIX : cleaned
  if (base === 'v2' || base.endsWith('/v2')) return base
  return `${base}/v2`
}

/** 通道配置 → provider spec。凭据 getter 现取，值不落任何持久结构。 */
async function specOf(
  config: SyncConfig,
  credentials: HostCredentialPort,
  options: SyncV2HostDiffOptions,
): Promise<ProviderSpec> {
  const scope = syncScopeOrDefault(options.syncDir)
  switch (config.transport) {
    case 'webdav': {
      const webdav = config.webdav
      // 无用户名 = 匿名 WebDAV（v1 允许）；带用户名则密码必须存在。
      if (webdav.username !== undefined && !(await hasSecret(credentials, scope.webdavPasswordRef))) {
        throw new SyncV2SourceError('credential-missing', `channel=webdav ref=${scope.webdavPasswordRef}`)
      }
      return {
        kind: 'webdav',
        baseUrl: deriveWebDavV2BaseUrl(webdav.url),
        ...(webdav.username === undefined ? {} : { username: webdav.username }),
        credentials: {
          getPassword: async () => (await credentials.resolve(scope.webdavPasswordRef))?.value as string | undefined,
        },
      }
    }
    case 's3': {
      const s3 = config.s3
      const ref = scope.scopeRef(cloudSecretRef(s3.provider))
      if (!(await hasSecret(credentials, ref))) {
        throw new SyncV2SourceError('credential-missing', `channel=s3 ref=${ref}`)
      }
      return {
        kind: 's3',
        provider: s3.provider,
        endpoint: s3.endpoint,
        region: s3.region,
        bucket: s3.bucket,
        accessKeyId: s3.accessKeyId,
        prefix: deriveS3V2Prefix(s3.prefix),
        ...(s3.pathStyle === undefined ? {} : { pathStyle: s3.pathStyle }),
        ...(s3.dialectId === undefined ? {} : { dialectId: s3.dialectId }),
        credentials: {
          getSecretAccessKey: async () => await requiredSecret(credentials, ref, 's3'),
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
        kind: 'gist',
        gistId: gist.gistId,
        ...(gist.apiBaseUrl === undefined ? {} : { apiBaseUrl: gist.apiBaseUrl }),
        ...(filePrefix === undefined ? {} : { filePrefix }),
        credentials: {
          getToken: async () => await requiredSecret(credentials, ref, 'gist'),
        },
      }
    }
    case 'git': {
      if (options.gitWorkdir === undefined) {
        throw new SyncV2SourceError('provider-unavailable', 'channel=git reason=no-workdir')
      }
      const rawSubdir = config.git?.subdir?.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
      const objectsRoot = rawSubdir !== undefined && rawSubdir !== '' ? `${rawSubdir}/objects` : undefined
      return {
        kind: 'git',
        workdir: options.gitWorkdir,
        branch: GIT_V2_DEFAULT_BRANCH,
        isolatedBranch: true,
        ...(objectsRoot === undefined ? {} : { objectsRoot }),
      }
    }
  }
}

/** 通道是否加密：只看该通道加密密码槽位是否有值（同时供 runtime.ts 复用）。 */
export async function isHostChannelEncrypted(options: {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>
}): Promise<boolean> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return false
  return await channelEncrypted(config, options.credentials, {
    syncDir: options.syncDir,
    credentials: options.credentials,
  })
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
  const profile = profileOfSyncDir(options.syncDir)
  const encryptRef = syncPasswordRef('ENCRYPT', config.transport, profile)
  const decryptRef = syncPasswordRef('DECRYPT', config.transport, profile)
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
    `${config.transport}:${profile}`,
    CHANNEL_PASSWORD_KEY_ID,
  )
  return { cipher, keyId: CHANNEL_PASSWORD_KEY_ID }
}

/** 通道是否加密：只看该通道加密密码槽位是否有值。 */
async function channelEncrypted(
  config: SyncConfig,
  credentials: HostCredentialPort,
  options: SyncV2HostDiffOptions,
): Promise<boolean> {
  const profile = profileOfSyncDir(options.syncDir)
  const ref = syncPasswordRef('ENCRYPT', config.transport, profile)
  return await hasSecret(credentials, ref)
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
export function createHostRemoteReader(options: HostRemoteReaderOptions): HostRemoteObjectReader {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const factory = options.providerFactory ?? createProvider

  async function openProvider(): Promise<SyncProvider | null> {
    const config = await readConfig(options.syncDir)
    if (config === null) return null
    const encrypted = await channelEncrypted(config, options.credentials, options)
    const spec = await specOf(config, options.credentials, options)
    // BUG-14：与运行时同一套栈（`chunked → encrypted → inner`）。这里少叠分块层，
    // >16 MiB 的对象就永远读不回来；层序叠反则密文摘要与明文摘要互换，`hasObject` 恒判 false。
    let encryption: ProviderStackEncryption | undefined
    if (encrypted) {
      encryption = await channelEncryption(options)
      // 配了加密槽位却取不到密码 ⇒ 如实「读不了」，绝不用明文通道去猜。
      if (encryption === undefined) return null
    }
    const stack = composeProviderStack(factory(spec), {
      ...(encryption === undefined ? {} : { encryption }),
      chunking: true,
    })
    const provider = stack.provider
    if (typeof provider.connect === 'function') {
      await provider.connect()
    }
    return provider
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
  const encrypted = await channelEncrypted(config, options.credentials, options)

  const observeRemoteFacts = async (): Promise<RemoteObservation> => {
    const spec = await specOf(config, options.credentials, options)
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
    const provider = stack.provider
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
      // 绝不透传底层 message（可能夹带 URL/token）：只给 channel 与错误类别。
      const code = typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'observe-failed'
      throw new SyncV2SourceError('remote-observe-failed', `channel=${config.transport} code=${code}`)
    }
    return remote
  }

  return createLocalDiffDeps({
    syncDir: options.syncDir,
    scanLocal: options.scanLocal,
    encrypted: () => encrypted,
    observeRemote: async () => await observeRemoteFacts(),
  })
}

/**
 * 同步装配点用的包装：配置文件是异步读的，而 `makeSyncV2Engine` 是同步 API。
 *
 * P1-02：每次 `observe` 重新解析最新通道配置与加密状态（绝不永久缓存 `undefined` 或旧通道），
 * 确保首配通道、切换通道、修改地址或开关加密后立即生效；同一轮的 `observe → preview`
 * 复用本次解析出的差异源，保证两步口径一致。
 */
export function createLazyHostDiffSource(options: SyncV2HostDiffOptions): SyncV2DiffSource {
  const lastByGroup = new Map<string, SyncV2DiffSource>()
  const keyOf = (groupId: string | null): string => groupId ?? ''

  return {
    async observe(groupId) {
      const source = await makeHostDiffDeps(options)
      if (source === undefined) {
        lastByGroup.delete(keyOf(groupId))
        throw new SyncV2SourceError('diff-undetermined', 'sync channel not configured or scanLocal missing')
      }
      lastByGroup.set(keyOf(groupId), source)
      return source.observe(groupId)
    },
    async preview(groupId) {
      const source = lastByGroup.get(keyOf(groupId))
      if (source === undefined) {
        throw new SyncV2SourceError('diff-undetermined', 'sync channel not configured or observe not called')
      }
      return source.preview(groupId)
    },
  }
}
