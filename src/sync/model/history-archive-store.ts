/**
 * S3 / WebDAV 历史归档的写入、复用与裁剪（D2-A）。
 *
 * 每次主清单提交成功后调用：把新版本包装成 `HistoryArchiveEnvelope`（清单 + 对象归档索引），
 * 对尚未归档过的明文 hash 读取当前对象字节并写到随机键 `history/objects/<uuid>`（经调用方
 * 传入的 provider 栈，因此继承加密/分块），已归档 hash 复用既有键；随后只保留最新
 * `maxManifests` 份清单，并删除未被保留清单引用的归档对象。
 *
 * 任何失败由调用方决定是否阻断（运行时只记 notice，不回滚已提交的主清单）。
 */
import { randomUUID } from 'node:crypto'
import type { ManifestV2, ObjectPath, SyncProvider } from '../contracts.ts'
import { SYNC_V2_HISTORY_MANIFESTS_PREFIX } from '../providers/observe.ts'
import {
  SYNC_V2_HISTORY_OBJECTS_PREFIX,
  decodeHistoryArchive,
  encodeHistoryArchive,
} from './history-archive.ts'

export const SYNC_V2_HISTORY_MANIFEST_MAX = 50

export interface WriteHistoryArchiveOptions {
  readonly provider: Pick<SyncProvider, 'read' | 'write' | 'list' | 'capabilities'> & Partial<Pick<SyncProvider, 'remove'>>
  readonly manifest: ManifestV2
  /** 逻辑对象路径 → 当前 provider 里的对象键。 */
  readonly objectKeyOf: (path: ObjectPath) => string
  readonly maxManifests?: number
}

function sortHistoryKeys(keys: readonly string[]): string[] {
  return keys
    .filter((key) => key.startsWith(SYNC_V2_HISTORY_MANIFESTS_PREFIX) && key.endsWith('.json'))
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
}

async function readDecoded(provider: WriteHistoryArchiveOptions['provider'], key: string) {
  const raw = await provider.read({ key })
  const decoded = decodeHistoryArchive(raw)
  return decoded.kind === 'ok' ? decoded.archive : null
}

/**
 * 归档一份历史版本并裁剪；返回新归档清单的远端键。
 * `provider` 必须是完成加密/分块包装后的逻辑栈（读回明文、写入自动加密/分块）。
 */
export async function writeHistoryArchiveVersion(options: WriteHistoryArchiveOptions): Promise<string> {
  const { provider, manifest } = options
  const maxManifests = options.maxManifests ?? SYNC_V2_HISTORY_MANIFEST_MAX
  const gen = String(Math.max(0, Math.floor(manifest.generation))).padStart(9, '0')
  const compactAt = manifest.createdAt.replace(/[^0-9TZ]/g, '').slice(0, 16) || '00000000T000000Z'
  const shortId = randomUUID().replace(/-/g, '').slice(0, 8)

  const existingRefs = await provider.list(SYNC_V2_HISTORY_MANIFESTS_PREFIX).catch(() => [])
  const existingKeys = sortHistoryKeys(existingRefs.map((ref) => ref.key))

  // 已归档过的明文 hash → 归档键（按最新一份包装清单复用，避免重复上传未变化对象）。
  const archivedByHash = new Map<string, string>()
  if (existingKeys.length > 0) {
    const latest = await readDecoded(provider, existingKeys[0]!).catch(() => null)
    if (latest !== null) {
      for (const [path, key] of latest.archiveKeys) {
        const entry = latest.manifest.objects[path]
        if (entry !== undefined) archivedByHash.set(entry.hash, key)
      }
    }
  }

  const archiveKeys = new Map<ObjectPath, string>()
  for (const objectPath of Object.keys(manifest.objects).sort()) {
    const entry = manifest.objects[objectPath]!
    let archiveKey = archivedByHash.get(entry.hash)
    if (archiveKey === undefined) {
      try {
        const bytes = await provider.read({ key: options.objectKeyOf(objectPath as ObjectPath) })
        archiveKey = `${SYNC_V2_HISTORY_OBJECTS_PREFIX}${randomUUID().replace(/-/g, '')}`
        await provider.write(archiveKey, bytes)
        archivedByHash.set(entry.hash, archiveKey)
      } catch {
        // 该对象当前读不出：版本仍归档清单，但此对象没有归档字节（恢复时会如实报读不出）。
        continue
      }
    }
    archiveKeys.set(objectPath as ObjectPath, archiveKey)
  }

  const archiveManifestKey = `${SYNC_V2_HISTORY_MANIFESTS_PREFIX}v2-${gen}-${compactAt}-${shortId}.json`
  await provider.write(archiveManifestKey, encodeHistoryArchive(manifest, archiveKeys))

  if (!provider.capabilities.has('delete') || !provider.capabilities.has('list') || typeof provider.remove !== 'function') {
    return archiveManifestKey
  }
  const refsAfter = await provider.list(SYNC_V2_HISTORY_MANIFESTS_PREFIX).catch(() => [])
  const allKeys = sortHistoryKeys(refsAfter.map((ref) => ref.key))
  const kept = allKeys.slice(0, maxManifests)
  const stale = allKeys.slice(maxManifests)
  for (const staleKey of stale) await provider.remove(staleKey).catch(() => undefined)
  // 只有发生裁剪时才可能产生「无主归档对象」；此时按保留清单重算引用并回收。
  if (stale.length === 0) return archiveManifestKey
  const referenced = new Set<string>()
  for (const key of kept) {
    try {
      const decoded = key === archiveManifestKey
        ? { archiveKeys, manifest }
        : await readDecoded(provider, key)
      if (decoded === null || decoded === undefined) continue
      for (const objectKey of decoded.archiveKeys.values()) referenced.add(objectKey)
    } catch {
      // 某份保留清单读不出：保守跳过回收（不拿「读不出」当「没引用」）。
      return archiveManifestKey
    }
  }
  const objectRefs = await provider.list(SYNC_V2_HISTORY_OBJECTS_PREFIX).catch(() => [])
  for (const ref of objectRefs) {
    if (!ref.key.startsWith(SYNC_V2_HISTORY_OBJECTS_PREFIX)) continue
    if (referenced.has(ref.key)) continue
    await provider.remove(ref.key).catch(() => undefined)
  }
  return archiveManifestKey
}
