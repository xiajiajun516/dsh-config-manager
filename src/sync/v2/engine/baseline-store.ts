/**
 * 基线清单持久化（Sync 2.0 · Wave 8）。
 *
 * 为什么需要它：差异分类要回答「这一侧改动过没有」，而这只有**上次一致的清单**能回答。
 * v1 的 `sync-state.json` 只有分区级 hash 集合（`lastRemoteSections`），判不了对象级；
 * 而把它扩成对象级等于改 v1 的落盘格式（计划 §11.4 明确 v1 只读）。所以 v2 自己存一份：
 * `<syncDir>/v2/baseline/<groupId>.json`。
 *
 * 三条交付口径（每条都能被测试钉住）：
 * 1. **与 `sync-state.json` 零耦合**：不读、不写、不清。v1 回滚或重建不影响基线，
 *    基线也不参与 v1 的任何判定。
 * 2. **读不出 ≠ 没有基线**：只有 `ENOENT` 返回 `null`（真的没建过）。解析失败、schema 不符、
 *    清单校验失败一律**抛**。把它当 `null` 等于把「基线坏了」退化成「首次同步」，
 *    代价是一次全量重推把远端覆盖掉（R-03 的成因而非表现）。
 * 3. **`groupId` 不得拼进文件名之前先过白名单**：`null` 用 `default`；其余必须匹配
 *    `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`。不匹配就直接报错 —— 路径分隔符、`..`、
 *    Windows 保留名都在这一道被挡住，绝不「先拼上去再想办法」。
 *
 * 落盘走 `src/utils/atomic-write.ts` 的 `atomicWriteFile`（同目录 tmp → fsync → rename），
 * 与队列同一套：半写的基线比没有基线更危险（下一次读会把它判成 corrupt 并卡住整轮）。
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWriteFile } from '../../../utils/atomic-write.ts'
import { isENOENT } from '../../../utils/guards.ts'
import type { ContentHash, ManifestV2 } from '../contracts.ts'
import { validateManifestV2 } from '../model/manifest.ts'
import type { StateWriteLockGuard } from '../state/state-lock.ts'
import { normalizeGitRepoUrl } from '../providers/git-remote-view.ts'

/** 文件里的 schema 标记：形状变了就换版本号，读侧按「不认识就是坏」处理。 */
export const BASELINE_SCHEMA = 'dcm-sync-baseline-v1' as const
export const BASELINE_SCHEMA_V2 = 'dcm-sync-baseline-v2' as const

/** 基线目录（相对 `<syncDir>/v2`）。 */
export const BASELINE_DIR = 'baseline' as const

/** `groupId === null` 时的文件名；与真实 groupId 不冲突（白名单要求首字符是字母或数字）。 */
export const DEFAULT_BASELINE_GROUP = 'default' as const

/** 允许拼进文件名的 groupId：首字符字母/数字，其后字母、数字、`.`、`_`、`-`，最长 64。 */
export const BASELINE_GROUP_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export const BASELINE_ARCHIVE_DIR = 'archive' as const

/** 稳定远端身份指纹：channel + 规范化远端位置；只存哈希，不落 URL/凭据。 */
export function baselineOriginOf(channel: string, location: string): string {
  return `${channel}:${createHash('sha256').update(location).digest('hex')}`
}

export interface BaselineOriginTarget {
  readonly channel: string
  readonly repoUrl?: string
  readonly branch?: string
  readonly objectsRoot?: string
  readonly baseUrl?: string
  readonly endpoint?: string
  readonly bucket?: string
  readonly prefix?: string
  readonly gistId?: string
}

/** 统一 origin 计算入口（runtime、diff source、namespace、reset 共用同一口径；不含凭据）。 */
export function baselineOriginFor(target: BaselineOriginTarget): string {
  if (target.channel === 'git') {
    const repo = normalizeGitRepoUrl(target.repoUrl ?? '').replace(/\/\/[^/@]+@/, '//')
    return baselineOriginOf('git', `git|${repo}|${target.branch ?? 'auto'}|${target.objectsRoot ?? 'objects'}`)
  }
  if (target.channel === 'webdav') {
    return baselineOriginOf('webdav', `webdav|${target.baseUrl ?? ''}`)
  }
  if (target.channel === 's3') {
    return baselineOriginOf('s3', `s3|${target.endpoint ?? ''}|${target.bucket ?? ''}|${target.prefix ?? ''}`)
  }
  return baselineOriginOf(target.channel, `${target.channel}|${target.gistId ?? ''}`)
}

export interface BaselineUnowned {
  readonly manifest: ManifestV2
  readonly fileHash: string
}

export type BaselineStoreErrorCode = 'invalid-group-id' | 'baseline-corrupt' | 'baseline-unwritable'

export class BaselineStoreError extends Error {
  readonly code: BaselineStoreErrorCode

  constructor(code: BaselineStoreErrorCode, detail: string, options?: { cause?: unknown }) {
    super(`sync-v2-baseline:${code}: ${detail}`, options)
    this.name = 'BaselineStoreError'
    this.code = code
  }
}

export interface StoredBaseline {
  readonly schema: typeof BASELINE_SCHEMA
  readonly groupId: string
  readonly savedAt: number
  readonly manifest: ManifestV2
}

interface StoredBaselineV2 {
  readonly schema: typeof BASELINE_SCHEMA_V2
  readonly groupId: string
  readonly origin: string
  readonly savedAt: number
  readonly manifest: ManifestV2
}

export interface BaselineStore {
  /** 上次一致的清单；没建过返回 `null`，**读不出就抛**（见文件头第 2 条）。 */
  read(groupId: string | null, origin?: string): Promise<ManifestV2 | null>
  write(groupId: string | null, manifest: ManifestV2, origin?: string): Promise<void>
  /** 旧 v1（无 origin）文件：不参与当前 origin 的 diff；不存在返回 null，损坏抛错。 */
  readUnowned(groupId: string | null): Promise<BaselineUnowned | null>
}

export interface BaselineStoreOptions {
  /** 同步根；文件落在 `<syncDir>/v2/baseline/`。 */
  readonly syncDir: string
  /** 写入时间戳来源（测试注入固定时钟；缺省 `Date.now`）。 */
  readonly now?: () => number
  /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
  readonly writeLock?: StateWriteLockGuard
  /** 绑定当前远端 origin：read/write 走 `<groupId>.<originHash>.json`。 */
  readonly origin?: string
}

/**
 * `groupId` → 文件名主干。非法即抛，绝不返回一个「清洗过」的名字 ——
 * 清洗会让两个不同 group 落到同一个文件（数据串台比报错难查得多）。
 */
export function baselineKeyOf(groupId: string | null): string {
  if (groupId === null) return DEFAULT_BASELINE_GROUP
  if (!BASELINE_GROUP_PATTERN.test(groupId)) {
    throw new BaselineStoreError(
      'invalid-group-id',
      `groupId ${JSON.stringify(groupId)} is not a safe file-name segment (expected ${BASELINE_GROUP_PATTERN.source})`,
    )
  }
  return groupId
}

function parseBaseline(raw: string, where: string): ManifestV2 {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new BaselineStoreError('baseline-corrupt', `${where} is not valid JSON`, { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new BaselineStoreError('baseline-corrupt', `${where} is not an object`)
  }
  const record = parsed as Record<string, unknown>
  if (record['schema'] !== BASELINE_SCHEMA) {
    throw new BaselineStoreError(
      'baseline-corrupt',
      `${where} has schema ${JSON.stringify(record['schema'])}, expected ${BASELINE_SCHEMA}`,
    )
  }
  const manifest = record['manifest']
  if (typeof manifest !== 'object' || manifest === null) {
    throw new BaselineStoreError('baseline-corrupt', `${where} has no manifest object`)
  }
  try {
    return validateManifestV2(manifest)
  } catch (error) {
    // 校验不过就不当基线：拿一份残缺清单算差异，会把「本机全都新增」推出去覆盖远端。
    throw new BaselineStoreError(
      'baseline-corrupt',
      `${where} failed validation: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

function parseAnyBaseline(raw: string, where: string): { manifest: ManifestV2; origin?: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new BaselineStoreError('baseline-corrupt', `${where} is not valid JSON`, { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new BaselineStoreError('baseline-corrupt', `${where} is not an object`)
  }
  const record = parsed as Record<string, unknown>
  const schema = record['schema']
  if (schema !== BASELINE_SCHEMA && schema !== BASELINE_SCHEMA_V2) {
    throw new BaselineStoreError('baseline-corrupt', `${where} has unsupported schema ${JSON.stringify(schema)}`)
  }
  if (schema === BASELINE_SCHEMA_V2 && (typeof record['origin'] !== 'string' || record['origin'] === '')) {
    throw new BaselineStoreError('baseline-corrupt', `${where} has no origin`)
  }
  const manifest = record['manifest']
  if (typeof manifest !== 'object' || manifest === null) {
    throw new BaselineStoreError('baseline-corrupt', `${where} has no manifest object`)
  }
  try {
    const valid = validateManifestV2(manifest)
    return { manifest: valid, ...(schema === BASELINE_SCHEMA_V2 ? { origin: record['origin'] as string } : {}) }
  } catch (error) {
    throw new BaselineStoreError(
      'baseline-corrupt',
      `${where} failed validation: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

/** 读取任意 baseline 文件（v1 旧文件或 v2 origin 文件）并返回校验后的清单。 */
export function parseBaselineManifest(raw: string, where: string): ManifestV2 {
  return parseAnyBaseline(raw, where).manifest
}

export function baselineOriginKey(origin: string): string {
  return createHash('sha256').update(origin).digest('hex').slice(0, 32)
}

export function legacyBaselinePath(syncDir: string, groupId: string | null): string {
  return join(syncDir, 'v2', BASELINE_DIR, `${baselineKeyOf(groupId)}.json`)
}

export function originBaselinePath(syncDir: string, groupId: string | null, origin: string): string {
  return join(syncDir, 'v2', BASELINE_DIR, `${baselineKeyOf(groupId)}.${baselineOriginKey(origin)}.json`)
}

/** 当前 origin 的 baseline 状态：origin 文件存在 → matched；否则旧 v1 文件存在 → unowned；否则 none。 */
export async function baselineStatusOf(
  syncDir: string,
  origin: string,
  groupId: string | null = null,
): Promise<'matched' | 'none' | 'unowned'> {
  const originExists = await readFile(originBaselinePath(syncDir, groupId, origin), 'utf8')
    .then(() => true)
    .catch(() => false)
  if (originExists) return 'matched'
  const legacy = await readFile(legacyBaselinePath(syncDir, groupId), 'utf8').catch(() => null)
  if (legacy !== null) return 'unowned'
  return 'none'
}

export function createBaselineStore(options: BaselineStoreOptions): BaselineStore {
  const dir = join(options.syncDir, 'v2', BASELINE_DIR)
  const now = options.now ?? Date.now

  const pathOf = (groupId: string | null): string => join(dir, `${baselineKeyOf(groupId)}.json`)

  const readPath = async (path: string): Promise<string | null> => {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if (isENOENT(error)) return null
      throw new BaselineStoreError('baseline-corrupt', `cannot read ${path}`, { cause: error })
    }
  }

  const writePath = async (path: string, payload: StoredBaseline | StoredBaselineV2, lockOrigin: string): Promise<void> => {
    const doWrite = async (): Promise<void> => {
      try {
        await mkdir(dir, { recursive: true })
        await atomicWriteFile(path, `${JSON.stringify(payload, null, 2)}\n`)
      } catch (error) {
        throw new BaselineStoreError('baseline-unwritable', `cannot write ${lockOrigin}`, { cause: error })
      }
    }
    if (options.writeLock !== undefined) await options.writeLock(doWrite)
    else await doWrite()
  }

  return {
    async read(groupId, originOverride) {
      const origin = originOverride ?? options.origin
      if (origin === undefined) {
        const raw = await readPath(pathOf(groupId))
        if (raw !== null) return parseBaseline(raw, pathOf(groupId))
        return null
      }
      const originPath = originBaselinePath(options.syncDir, groupId, origin)
      const originRaw = await readPath(originPath)
      if (originRaw !== null) return parseAnyBaseline(originRaw, originPath).manifest
      return null
    },

    async write(groupId, manifest, originOverride) {
      const origin = originOverride ?? options.origin
      if (origin === undefined) {
        const payload: StoredBaseline = {
          schema: BASELINE_SCHEMA,
          groupId: baselineKeyOf(groupId),
          savedAt: now(),
          manifest,
        }
        await writePath(pathOf(groupId), payload, pathOf(groupId))
        return
      }
      const payload: StoredBaselineV2 = {
        schema: BASELINE_SCHEMA_V2,
        groupId: baselineKeyOf(groupId),
        origin,
        savedAt: now(),
        manifest,
      }
      await writePath(originBaselinePath(options.syncDir, groupId, origin), payload, originBaselinePath(options.syncDir, groupId, origin))
    },

    async readUnowned(groupId) {
      const raw = await readPath(pathOf(groupId))
      if (raw === null) return null
      const parsed = parseAnyBaseline(raw, pathOf(groupId))
      if (parsed.origin !== undefined) return null
      return {
        manifest: parsed.manifest,
        fileHash: `sha256:${createHash('sha256').update(raw).digest('hex')}`,
      }
    },
  }
}

export interface BaselineKeepHashes {
  /** false = 至少有一个 baseline 读不出；调用方必须跳过依赖这个集合的删除。 */
  readonly ok: boolean
  readonly keepHashes: ReadonlySet<ContentHash>
  readonly baselineCount: number
  readonly unreadableGroups: readonly string[]
}

/**
 * base-blobs 的存活根：所有 `v2/baseline/*.json` 清单里 `objects[*].hash`。
 *
 * 任一 baseline 损坏/读不出即 `ok:false`（仍返回已读出的 hash，仅供诊断，调用方不得据此删）。
 * 目录不存在 = 没有基线 = 空根集合（没有三方合并需要任何祖先字节）。
 */
export async function collectBaselineKeepHashes(syncDir: string): Promise<BaselineKeepHashes> {
  const dir = join(syncDir, 'v2', BASELINE_DIR)
  const keepHashes = new Set<ContentHash>()
  const unreadableGroups: string[] = []
  let baselineCount = 0
  const scanDir = async (scan: string, count = true): Promise<void> => {
    let names: string[]
    try {
      names = await readdir(scan)
    } catch (error) {
      if (isENOENT(error)) return
      throw error
    }
    for (const name of [...names].sort()) {
      if (!name.endsWith('.json')) continue
      const label = name.slice(0, -'.json'.length)
      if (count) baselineCount += 1
      try {
        const raw = await readFile(join(scan, name), 'utf8')
        const parsed = parseAnyBaseline(raw, join(scan, name))
        for (const object of Object.values(parsed.manifest.objects)) keepHashes.add(object.hash)
      } catch {
        unreadableGroups.push(label)
      }
    }
  }
  await scanDir(dir)
  await scanDir(join(dir, BASELINE_ARCHIVE_DIR))
  return { ok: unreadableGroups.length === 0, keepHashes, baselineCount, unreadableGroups }
}
