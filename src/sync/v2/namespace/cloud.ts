/**
 * WebDAV / S3 Sync v2 云端命名空间：统一位置、旧 `/v2` 兼容位置与只读探测。
 *
 * 统一布局：WebDAV `<webdav.url>/dsh-config-manager/objects`，S3 `<v1 prefix>/objects`。
 * 旧布局：逐字保留阶段 2 之前的 `/v2` 推导（含 WebDAV `/v2` 幂等与 S3 base='v2' 特例）。
 */
import type { SyncConfig } from '../../sync-config.ts'
import { isSyncTransportError } from '../../transport.ts'
import type { SyncProvider } from '../contracts.ts'
import type { SyncV2NamespaceLocation } from './types.ts'

export const CLOUD_DEFAULT_S3_PREFIX = 'dsh-config-manager'
const WEBDAV_UNIFIED_SUFFIX = 'dsh-config-manager/objects'

/** 旧位置推导（逐字保留阶段 2 之前 `deriveWebDavV2BaseUrl` 的逻辑）。 */
export function deriveWebDavLegacyV2BaseUrl(rawUrl: string): string {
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

/** 统一位置：`<trimmed webdav.url>/dsh-config-manager/objects`。 */
export function deriveWebDavUnifiedV2BaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (trimmed === '') return trimmed
  try {
    const parsed = new URL(trimmed)
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    parsed.pathname = `${cleanPath}/${WEBDAV_UNIFIED_SUFFIX}`
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return `${trimmed}/${WEBDAV_UNIFIED_SUFFIX}`
  }
}

/** 旧 S3 v2 前缀推导（逐字保留阶段 2 之前 `deriveS3V2Prefix` 的逻辑）。 */
export function deriveS3LegacyV2Prefix(rawPrefix?: string): string {
  const cleaned = (rawPrefix ?? CLOUD_DEFAULT_S3_PREFIX).trim().replace(/^\/+/, '').replace(/\/+$/, '')
  const base = cleaned === '' ? CLOUD_DEFAULT_S3_PREFIX : cleaned
  if (base === 'v2' || base.endsWith('/v2')) return base
  return `${base}/v2`
}

/** 统一 S3 v2 前缀：`<normalized v1 prefix>/objects`（缺省 `dsh-config-manager/objects`）。 */
export function deriveS3UnifiedV2Prefix(rawPrefix?: string): string {
  const cleaned = (rawPrefix ?? CLOUD_DEFAULT_S3_PREFIX).trim().replace(/^\/+|\/+$/g, '')
  const base = cleaned === '' ? CLOUD_DEFAULT_S3_PREFIX : cleaned
  return `${base}/objects`
}

export type CloudNamespaceChannel = 'webdav' | 's3'

export interface CloudV2Location {
  readonly location: SyncV2NamespaceLocation
  readonly baseUrl?: string
  readonly prefix?: string
}

export interface CloudV2Locations {
  readonly channel: CloudNamespaceChannel
  readonly unified: CloudV2Location
  readonly legacy: CloudV2Location
}

export function cloudV2Locations(config: SyncConfig): CloudV2Locations | null {
  if (config.transport === 'webdav') {
    const unifiedPath = WEBDAV_UNIFIED_SUFFIX
    const legacyPath = 'v2'
    return {
      channel: 'webdav',
      unified: {
        baseUrl: deriveWebDavUnifiedV2BaseUrl(config.webdav.url),
        location: { kind: 'webdav-collection', label: unifiedPath, path: unifiedPath },
      },
      legacy: {
        baseUrl: deriveWebDavLegacyV2BaseUrl(config.webdav.url),
        location: { kind: 'webdav-collection', label: legacyPath, path: legacyPath },
      },
    }
  }
  if (config.transport === 's3') {
    const unifiedPrefix = deriveS3UnifiedV2Prefix(config.s3.prefix)
    const legacyPrefix = deriveS3LegacyV2Prefix(config.s3.prefix)
    return {
      channel: 's3',
      unified: {
        prefix: unifiedPrefix,
        location: { kind: 's3-prefix', label: unifiedPrefix, path: unifiedPrefix },
      },
      legacy: {
        prefix: legacyPrefix,
        location: { kind: 's3-prefix', label: legacyPrefix, path: legacyPrefix },
      },
    }
  }
  return null
}

export interface CloudNamespaceProbe {
  readonly unifiedExists: boolean
  readonly legacyExists: boolean
}

async function manifestExists(provider: SyncProvider): Promise<boolean> {
  try {
    await provider.read({ key: 'manifest.json' })
    return true
  } catch (error) {
    if (isSyncTransportError(error) && error.kind === 'notfound') return false
    throw error
  }
}

/** 只读探测两个位置的 `manifest.json` 是否存在；非 notfound 错误原样抛出（fail-closed）。 */
export async function probeCloudNamespace(providers: {
  readonly unified: SyncProvider
  readonly legacy: SyncProvider
}): Promise<CloudNamespaceProbe> {
  const unifiedExists = await manifestExists(providers.unified)
  const legacyExists = await manifestExists(providers.legacy)
  return { unifiedExists, legacyExists }
}

/** 自动判定：统一存在优先；仅旧存在走旧；都不存在走统一。 */
export function detectCloudNamespace(probe: CloudNamespaceProbe): 'unified' | 'legacy' {
  if (probe.unifiedExists) return 'unified'
  if (probe.legacyExists) return 'legacy'
  return 'unified'
}
