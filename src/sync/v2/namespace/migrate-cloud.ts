/**
 * WebDAV / S3 旧 `/v2` → 统一 `objects/` 原始字节复制迁移（阶段 2）。
 *
 * 只使用裸 provider（不叠加密/分块栈）：密文/分块/历史归档原样复制，旧位置零删除；
 * 非 manifest 键先复制，manifest.json 最后以 ifNoneMatch:'*' 写入并读回校验。
 */
import { createHash } from 'node:crypto'
import type { SyncConfig } from '../../sync-config.ts'
import { cloudSecretRef } from '../../sync-config.ts'
import { syncScopeFromDir } from '../../sync-scope.ts'
import { isSyncTransportError } from '../../transport.ts'
import type { RemoteObjectRef, SyncProvider } from '../contracts.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { createProvider } from '../providers/provider-factory.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { baselineOriginFor, baselineStatusOf } from '../engine/baseline-store.ts'
import { cloudV2Locations, detectCloudNamespace } from './cloud.ts'
import type { CloudV2Locations } from './cloud.ts'
import { SyncV2NamespaceError } from './types.ts'
import type {
  SyncV2NamespaceMigrationPreview,
  SyncV2NamespaceMigrationResult,
  SyncV2NamespaceView,
} from './types.ts'

export interface CloudCredentialPort {
  resolve(ref: string): Promise<{ value?: unknown } | undefined>
}

export interface CloudNamespaceApiOptions {
  readonly syncDir: string
  readonly config: SyncConfig
  readonly credentials?: CloudCredentialPort
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
}

interface CloudProviders {
  readonly unified: SyncProvider
  readonly legacy: SyncProvider
  readonly locations: CloudV2Locations
}

async function buildProviders(options: CloudNamespaceApiOptions): Promise<CloudProviders> {
  const { config } = options
  const locations = cloudV2Locations(config)
  if (locations === null) throw new SyncV2NamespaceError('unsupported', 'channel-unsupported')
  const scope = syncScopeFromDir(options.syncDir)
  const factory = options.providerFactory ?? createProvider
  if (config.transport === 'webdav') {
    const common = {
      kind: 'webdav' as const,
      rootUrl: config.webdav.url,
      ...(config.webdav.username === undefined ? {} : { username: config.webdav.username }),
      credentials: {
        getPassword: async () => (await options.credentials?.resolve(scope.webdavPasswordRef))?.value as string | undefined,
      },
    }
    const unifiedSpec: ProviderSpec = { ...common, baseUrl: locations.unified.baseUrl ?? '' }
    const legacySpec: ProviderSpec = { ...common, baseUrl: locations.legacy.baseUrl ?? '' }
    const unified = factory(unifiedSpec)
    const legacy = factory(legacySpec)
    // WebDAV Basic 认证：connect() 只预取密码、不触网；必须在任何 read/list/write 前调用。
    if (typeof unified.connect === 'function') await unified.connect()
    if (typeof legacy.connect === 'function') await legacy.connect()
    return { unified, legacy, locations }
  }
  if (config.transport === 's3') {
    const ref = scope.scopeRef(cloudSecretRef(config.s3.provider))
    const common = {
      kind: 's3' as const,
      provider: config.s3.provider,
      endpoint: config.s3.endpoint,
      region: config.s3.region,
      bucket: config.s3.bucket,
      accessKeyId: config.s3.accessKeyId,
      ...(config.s3.pathStyle === undefined ? {} : { pathStyle: config.s3.pathStyle }),
      ...(config.s3.dialectId === undefined ? {} : { dialectId: config.s3.dialectId }),
      credentials: {
        getSecretAccessKey: async () => ((await options.credentials?.resolve(ref))?.value as string | undefined) ?? '',
      },
    }
    const unifiedSpec: ProviderSpec = { ...common, prefix: locations.unified.prefix ?? '' }
    const legacySpec: ProviderSpec = { ...common, prefix: locations.legacy.prefix ?? '' }
    const unified = factory(unifiedSpec)
    const legacy = factory(legacySpec)
    if (typeof unified.connect === 'function') await unified.connect()
    if (typeof legacy.connect === 'function') await legacy.connect()
    return { unified, legacy, locations }
  }
  throw new SyncV2NamespaceError('unsupported', 'channel-unsupported')
}

async function readManifest(provider: SyncProvider): Promise<Uint8Array | null> {
  try {
    return await provider.read({ key: 'manifest.json' })
  } catch (error) {
    if (isSyncTransportError(error) && error.kind === 'notfound') return null
    throw error
  }
}

async function listAll(provider: SyncProvider): Promise<RemoteObjectRef[]> {
  const detailed = provider as SyncProvider & {
    listDetailed?: (prefix: string) => Promise<ObjectListOutcome>
  }
  if (typeof detailed.listDetailed !== 'function') return await provider.list('')
  const outcome = await detailed.listDetailed('')
  if (outcome.kind === 'ok') return outcome.objects
  if (outcome.kind === 'missing') return []
  throw new Error(`cloud namespace list failed: ${outcome.reason}`)
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false
  return true
}

function hashPrefixed(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function sortedKeyEntries(refs: readonly RemoteObjectRef[]): Array<{ key: string; size: number }> {
  return refs
    .map((ref) => ({ key: ref.key, size: ref.size ?? 0 }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** GET：WebDAV/S3 命名空间视图（只读探测两个位置的 manifest）。 */
export async function readCloudNamespaceView(options: CloudNamespaceApiOptions): Promise<SyncV2NamespaceView> {
  const { unified, legacy, locations } = await buildProviders(options)
  const [unifiedManifest, legacyManifest] = await Promise.all([readManifest(unified), readManifest(legacy)])
  const mode = detectCloudNamespace({
    unifiedExists: unifiedManifest !== null,
    legacyExists: legacyManifest !== null,
  })
  let legacyInfo: SyncV2NamespaceView['legacy'] = null
  if (legacyManifest !== null) {
    if (unifiedManifest !== null) {
      const same = sameBytes(unifiedManifest, legacyManifest)
      legacyInfo = {
        present: true,
        location: locations.legacy.location,
        canMigrate: false,
        reason: same ? 'already-unified' : 'target-has-different-v2',
      }
    } else {
      legacyInfo = {
        present: true,
        location: locations.legacy.location,
        canMigrate: true,
      }
    }
  }
  return {
    channel: locations.channel,
    mode,
    active: mode === 'legacy' ? locations.legacy.location : locations.unified.location,
    target: locations.unified.location,
    configuredBranch: null,
    legacy: legacyInfo,
    initialized: mode === 'legacy' ? legacyManifest !== null : unifiedManifest !== null,
    baseline: await baselineStatusOf(
      options.syncDir,
      baselineOriginFor(
        locations.channel === 'webdav'
          ? { channel: 'webdav', baseUrl: (mode === 'legacy' ? locations.legacy.baseUrl : locations.unified.baseUrl) ?? '' }
          : {
              channel: 's3',
              endpoint: options.config.transport === 's3' ? options.config.s3.endpoint : '',
              bucket: options.config.transport === 's3' ? options.config.s3.bucket : '',
              prefix: (mode === 'legacy' ? locations.legacy.prefix : locations.unified.prefix) ?? '',
            },
      ),
    ),
  }
}

interface CloudMigrationComputation {
  readonly preview: SyncV2NamespaceMigrationPreview
  readonly providers: CloudProviders
  readonly legacyManifest: Uint8Array | null
  readonly unifiedManifest: Uint8Array | null
  readonly legacyKeys: readonly RemoteObjectRef[]
  readonly targetKeys: readonly RemoteObjectRef[]
}

async function computeCloudMigration(options: CloudNamespaceApiOptions): Promise<CloudMigrationComputation> {
  const providers = await buildProviders(options)
  const { unified, legacy, locations } = providers
  const [unifiedManifest, legacyManifest] = await Promise.all([readManifest(unified), readManifest(legacy)])
  const [legacyKeys, targetKeys] = await Promise.all([
    legacyManifest === null ? Promise.resolve([]) : listAll(legacy),
    listAll(unified),
  ])
  const legacyEntries = sortedKeyEntries(legacyKeys)
  const targetEntries = sortedKeyEntries(targetKeys)
  const legacyManifestHash = legacyManifest === null ? '' : hashPrefixed(legacyManifest)
  const planId = `sha256:${createHash('sha256').update(JSON.stringify({
    schema: 'dcm-sync-namespace-cloud-v1',
    channel: locations.channel,
    from: locations.legacy.location.path ?? '',
    to: locations.unified.location.path ?? '',
    legacyManifestHash,
    legacyKeys: legacyEntries,
    targetKeys: targetEntries,
  })).digest('hex')}`

  let status: SyncV2NamespaceMigrationPreview['status']
  let blockedReason: string | undefined
  if (legacyManifest === null) {
    status = 'blocked'
    blockedReason = 'legacy-missing'
  } else if (unifiedManifest !== null) {
    if (sameBytes(unifiedManifest, legacyManifest)) {
      status = 'already-unified'
    } else {
      status = 'blocked'
      blockedReason = 'target-has-different-v2'
    }
  } else {
    const legacyByKey = new Map(legacyEntries.map((entry) => [entry.key, entry.size]))
    const conflict = targetEntries.some((entry) => {
      const expected = legacyByKey.get(entry.key)
      return expected === undefined || expected !== entry.size
    })
    if (conflict) {
      status = 'blocked'
      blockedReason = 'target-has-other-data'
    } else {
      status = 'ready'
    }
  }
  const objects = legacyEntries.length
  const bytes = legacyEntries.reduce((sum, entry) => sum + entry.size, 0)
  const preview: SyncV2NamespaceMigrationPreview = {
    planId,
    channel: locations.channel,
    from: locations.legacy.location,
    to: locations.unified.location,
    status,
    ...(blockedReason === undefined ? {} : { blockedReason }),
    objects,
    bytes,
  }
  return { preview, providers, legacyManifest, unifiedManifest, legacyKeys, targetKeys }
}

/** POST migrate-preview：只读列出旧/新键并产出 planId/blocked 状态。 */
export async function previewCloudNamespaceMigration(
  options: CloudNamespaceApiOptions,
): Promise<SyncV2NamespaceMigrationPreview> {
  return (await computeCloudMigration(options)).preview
}

/** POST migrate-apply：写门内重算 planId 后复制原始键，manifest 最后写并读回校验。 */
export async function applyCloudNamespaceMigration(
  options: CloudNamespaceApiOptions & { readonly planId: string },
): Promise<SyncV2NamespaceMigrationResult> {
  const computed = await computeCloudMigration(options)
  if (computed.preview.planId !== options.planId) {
    throw new SyncV2NamespaceError('plan-changed')
  }
  if (computed.preview.status === 'blocked') {
    throw new SyncV2NamespaceError('migration-blocked', computed.preview.blockedReason)
  }
  if (computed.preview.status === 'already-unified') {
    return {
      channel: computed.preview.channel,
      from: computed.preview.from,
      to: computed.preview.to,
      migrated: false,
      status: 'already-unified',
      objects: computed.preview.objects,
      bytes: computed.preview.bytes,
      legacyKept: true,
    }
  }
  const { unified, legacy } = computed.providers
  const legacyManifest = computed.legacyManifest
  if (legacyManifest === null) {
    throw new SyncV2NamespaceError('migration-blocked', 'legacy-missing')
  }
  const targetByKey = new Map(computed.targetKeys.map((ref) => [ref.key, ref]))
  for (const ref of computed.legacyKeys) {
    if (ref.key === 'manifest.json') continue
    const existing = targetByKey.get(ref.key)
    if (existing !== undefined) {
      let targetBytes: Uint8Array | null = null
      try {
        targetBytes = await unified.read({ key: ref.key })
      } catch (error) {
        if (!isSyncTransportError(error) || error.kind !== 'notfound') throw error
      }
      if (targetBytes !== null) {
        const legacyBytes = await legacy.read({ key: ref.key })
        if (!sameBytes(targetBytes, legacyBytes)) {
          throw new SyncV2NamespaceError('migration-blocked', 'target-has-other-data')
        }
        continue
      }
    }
    const legacyBytes = await legacy.read({ key: ref.key })
    try {
      await unified.write(ref.key, legacyBytes, { ifNoneMatch: '*' })
    } catch (error) {
      if (isSyncTransportError(error) && error.kind === 'conflict') {
        throw new SyncV2NamespaceError('plan-changed')
      }
      throw error
    }
  }
  // 写目标清单前重读旧清单：旧位置在此期间被别的设备改过则本次失败、不写目标 manifest。
  const freshLegacyManifest = await readManifest(legacy)
  if (freshLegacyManifest === null || !sameBytes(freshLegacyManifest, legacyManifest)) {
    throw new SyncV2NamespaceError('plan-changed')
  }
  try {
    await unified.write('manifest.json', legacyManifest, { ifNoneMatch: '*' })
  } catch (error) {
    if (isSyncTransportError(error) && error.kind === 'conflict') {
      throw new SyncV2NamespaceError('plan-changed')
    }
    throw error
  }
  const written = await readManifest(unified)
  if (written === null || !sameBytes(written, legacyManifest)) {
    throw new SyncV2NamespaceError('migration-blocked', 'manifest-verification-failed')
  }
  return {
    channel: computed.preview.channel,
    from: computed.preview.from,
    to: computed.preview.to,
    migrated: true,
    status: 'migrated',
    objects: computed.preview.objects,
    bytes: computed.preview.bytes,
    legacyKept: true,
  }
}
