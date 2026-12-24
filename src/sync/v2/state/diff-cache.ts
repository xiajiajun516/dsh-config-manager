/**
 * 同步概览的差异快照缓存（`POST /sync/v2/diff` 的 cache-first 路径）。
 *
 * 为什么需要：概览首屏每次进入都重新「扫本机全部选中分区 + 拉远端清单」。
 * 实测（2026-12-14 真机，git 通道 11 个分区 / 约 2,100 对象）一次 `/sync/v2/diff`
 * 要约 3 s；这层只负责把上一次成功的结果留给下一次首屏**先画出来**，随后由前端
 * 发 fresh 请求重验（见 `src/client/sync/use-sync-diff.ts`）。
 *
 * 诚实性边界：
 * - 缓存命中时响应带 `cacheAgeMs`，界面按 `stale` 渲染：不显示「已是最新 / 待推」徽章，
 *   刷新图标继续转；fresh 请求回来后原位替换。
 * - 缓存不是事实源：读不出 / 形状不符 / 指纹不符一律当**未命中**，回退到正常差异计算。
 *   缓存永不产生 `available:true` 的假数据。
 * - 指纹覆盖通道配置与分区选择：用户改地址 / 切通道 / 改勾选后旧快照立即失效。
 * - 内容只有 `{path, class}`（差异条目的投影），不含文件正文、hash 或任何凭据。
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { atomicWriteFile } from '../../../utils/atomic-write.ts'
import { SYNC_V2_DIFF_CLASSES } from '../view-types.ts'
import type { SyncV2DiffClass, SyncV2DiffEntry } from '../view-types.ts'

/** 缓存文件名（落在 `<syncDir>/v2/` 下，与任务队列 / 基线同树）。 */
export const SYNC_V2_DIFF_CACHE_FILE = 'diff-overview-cache.json'

const CACHE_SCHEMA_VERSION = 1
const DIFF_CLASS_SET = new Set<string>(SYNC_V2_DIFF_CLASSES)
const CACHE_SOURCE_FILES = ['sync-config.json', 'sync-selection.json'] as const

export interface SyncV2DiffCacheHit {
  readonly entries: readonly SyncV2DiffEntry[]
  readonly ageMs: number
}

export interface SyncV2DiffCacheOptions {
  /** 时钟（测试注入；缺省 `Date.now`）。 */
  readonly now?: () => number
  /** issue #223：按通道隔离指纹（不同通道的差异缓存互不复用）。 */
  readonly channel?: string
}

function cachePathOf(syncDir: string): string {
  return join(syncDir, 'v2', SYNC_V2_DIFF_CACHE_FILE)
}

function isNormalizedRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || value.includes('\\') || /^[A-Za-z]:/.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

function isDiffEntry(value: unknown): value is SyncV2DiffEntry {
  if (typeof value !== 'object' || value === null) return false
  const record = value as { path?: unknown; class?: unknown }
  return isNormalizedRelativePath(record.path)
    && typeof record.class === 'string'
    && DIFF_CLASS_SET.has(record.class)
}

/**
 * 当前配置作用域的指纹：通道配置 + 分区选择的原始字节。
 *
 * 不碰凭据值（只读 `sync-config.json` / `sync-selection.json` 两个非密文件）；
 * 文件缺失 / 读不出用标记参与哈希，读不出不会被当成「空配置」而意外命中旧缓存。
 */
export async function diffCacheFingerprint(syncDir: string, options: SyncV2DiffCacheOptions = {}): Promise<string> {
  const hash = createHash('sha256')
  if (options.channel !== undefined) {
    hash.update('channel\0')
    hash.update(options.channel)
    hash.update('\0')
  }
  for (const file of CACHE_SOURCE_FILES) {
    hash.update(file)
    hash.update('\0')
    try {
      hash.update(await readFile(join(syncDir, file)))
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : 'error'
      hash.update(code === 'ENOENT' ? 'missing' : `unreadable:${code}`)
    }
    hash.update('\0')
  }
  return hash.digest('hex')
}

/** 读缓存；任何读不出 / 形状不符 / 指纹不符都返回 `null`（未命中，绝不抛给路由）。 */
export async function readDiffCache(
  syncDir: string,
  options: SyncV2DiffCacheOptions = {},
): Promise<SyncV2DiffCacheHit | null> {
  let raw: string
  try {
    raw = await readFile(cachePathOf(syncDir), 'utf8')
  } catch {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as {
    schemaVersion?: unknown
    fingerprint?: unknown
    at?: unknown
    entries?: unknown
  }
  if (record.schemaVersion !== CACHE_SCHEMA_VERSION) return null
  if (typeof record.fingerprint !== 'string' || typeof record.at !== 'string') return null
  const atMs = Date.parse(record.at)
  if (!Number.isFinite(atMs)) return null
  if (!Array.isArray(record.entries) || !record.entries.every(isDiffEntry)) return null
  const fingerprint = await diffCacheFingerprint(syncDir, options)
  if (fingerprint !== record.fingerprint) return null
  const now = (options.now ?? Date.now)()
  return {
    entries: record.entries.map((entry) => ({ path: entry.path, class: entry.class as SyncV2DiffClass })),
    ageMs: Math.max(0, Math.round(now - atMs)),
  }
}

/** 写缓存（成功的一次 fresh 差异结果）；指纹由调用方在计算前捕获，避免算到一半换配置时写错域。 */
export async function writeDiffCache(
  syncDir: string,
  fingerprint: string,
  entries: readonly SyncV2DiffEntry[],
  options: SyncV2DiffCacheOptions = {},
): Promise<void> {
  const target = cachePathOf(syncDir)
  await mkdir(dirname(target), { recursive: true })
  const body = {
    schemaVersion: CACHE_SCHEMA_VERSION,
    fingerprint,
    at: new Date((options.now ?? Date.now)()).toISOString(),
    entries: entries.map((entry) => ({ path: entry.path, class: entry.class })),
  }
  await atomicWriteFile(target, `${JSON.stringify(body)}\n`, { mode: 0o600 })
}
