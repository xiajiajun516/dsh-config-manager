/**
 * 恢复前安全副本的存储与生命周期（D3-A）。
 *
 * 统一布局（token 即目录名，随机 32 hex，不可猜、不含路径）：
 *   <syncDir>/v2/restore-tx/<token>/meta.json
 *   <syncDir>/v2/restore-tx/<token>/before.bin   （仅 existed:true 时存在）
 *
 * - `meta.json` 只记机器事实（path / createdAt / existed / beforeHash / targetHash），绝不记字节；
 * - `before.bin` 是写前原始逻辑字节（JSON 分区是规范 JSON 字节），读回时核对 beforeHash；
 * - 保留上限：最多 50 份且最长 14 天（常量可注入测试）；
 * - 没有任何定时器：清理在每次恢复写路径收尾显式调用（best-effort）。
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ContentHash, ObjectPath } from '../contracts.ts'
import type { SyncV2RestoreSafetyCopy } from '../view-types.ts'

export const RESTORE_COPY_ROOT = join('v2', 'restore-tx')
export const RESTORE_COPY_MAX_COUNT = 50
export const RESTORE_COPY_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000
const TOKEN_SHAPE = /^[0-9a-f]{32}$/
const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/

export interface RestoreCopyMeta {
  readonly token: string
  readonly createdAt: string
  readonly path: ObjectPath
  readonly existed: boolean
  readonly beforeHash: ContentHash | null
  readonly targetHash: ContentHash
}

export interface RestoreCopyRecord extends RestoreCopyMeta {
  readonly beforeBytes: Uint8Array | null
}

 function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function isRestoreCopyToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_SHAPE.test(token)
}

function rootDir(syncDir: string): string {
  return join(syncDir, RESTORE_COPY_ROOT)
}

function copyDir(syncDir: string, token: string): string {
  return join(rootDir(syncDir), token)
}

function parseMeta(raw: unknown): RestoreCopyMeta | null {
  if (typeof raw !== 'object' || raw === null) return null
  const rec = raw as Record<string, unknown>
  const token = rec['token']
  const createdAt = rec['createdAt']
  const path = rec['path']
  const existed = rec['existed']
  const beforeHash = rec['beforeHash']
  const targetHash = rec['targetHash']
  if (!isRestoreCopyToken(token) || typeof createdAt !== 'string' || createdAt === '') return null
  if (typeof path !== 'string' || path === '' || typeof existed !== 'boolean') return null
  if (targetHash !== null && typeof targetHash !== 'string') return null
  if (typeof targetHash !== 'string' || !HASH_SHAPE.test(targetHash)) return null
  if (beforeHash !== null && (typeof beforeHash !== 'string' || !HASH_SHAPE.test(beforeHash))) return null
  if (existed !== (beforeHash !== null)) return null
  return {
    token,
    createdAt,
    path: path as ObjectPath,
    existed,
    beforeHash: beforeHash as ContentHash | null,
    targetHash: targetHash as ContentHash,
  }
}

/** 写出一份安全副本；返回交给调用方的可见凭证（token / 时间 / 原本是否存在）。 */
export async function createRestoreCopy(options: {
  readonly syncDir: string
  readonly path: ObjectPath
  readonly existed: boolean
  readonly beforeBytes: Uint8Array | null
  readonly targetHash: ContentHash
  readonly nowMs?: number
}): Promise<SyncV2RestoreSafetyCopy> {
  const token = randomUUID().replace(/-/g, '')
  const createdAt = new Date(options.nowMs ?? Date.now()).toISOString()
  const beforeBytes = options.existed ? options.beforeBytes : null
  if (options.existed && beforeBytes === null) {
    throw new Error('restore-copy: existed copy requires bytes')
  }
  const beforeHash = beforeBytes === null ? null : (`sha256:${sha256Hex(beforeBytes)}` as ContentHash)
  if (beforeHash !== null && !HASH_SHAPE.test(beforeHash)) throw new Error('restore-copy: invalid before hash')
  const meta: RestoreCopyMeta = {
    token,
    createdAt,
    path: options.path,
    existed: options.existed,
    beforeHash,
    targetHash: options.targetHash,
  }
  const dir = copyDir(options.syncDir, token)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'meta.json'), JSON.stringify(meta), 'utf8')
  if (beforeBytes !== null) await writeFile(join(dir, 'before.bin'), beforeBytes)
  return { token, createdAt, existed: options.existed }
}

/** 读一份安全副本（含字节并核对 beforeHash）；token 非法/不存在/损坏均抛带 code 的错误。 */
export async function readRestoreCopy(syncDir: string, token: unknown): Promise<RestoreCopyRecord> {
  if (!isRestoreCopyToken(token)) {
    throw Object.assign(new Error('restore-copy-token-invalid'), { code: 'restore-copy-token-invalid' })
  }
  const dir = copyDir(syncDir, token)
  let metaRaw: string
  try {
    metaRaw = await readFile(join(dir, 'meta.json'), 'utf8')
  } catch {
    throw Object.assign(new Error('restore-copy-not-found'), { code: 'restore-copy-not-found' })
  }
  let meta: RestoreCopyMeta | null
  try {
    meta = parseMeta(JSON.parse(metaRaw))
  } catch {
    meta = null
  }
  if (meta === null || meta.token !== token) {
    throw Object.assign(new Error('restore-copy-corrupt'), { code: 'restore-copy-corrupt' })
  }
  if (!meta.existed) return { ...meta, beforeBytes: null }
  let beforeBytes: Uint8Array
  try {
    beforeBytes = new Uint8Array(await readFile(join(dir, 'before.bin')))
  } catch {
    throw Object.assign(new Error('restore-copy-corrupt'), { code: 'restore-copy-corrupt' })
  }
  if (`sha256:${sha256Hex(beforeBytes)}` !== meta.beforeHash) {
    throw Object.assign(new Error('restore-copy-corrupt'), { code: 'restore-copy-corrupt' })
  }
  return { ...meta, beforeBytes }
}

/** 列出全部可读副本元数据（新的在前）；损坏目录跳过，不让单份坏副本拖垮列表。 */
export async function listRestoreCopyMetas(syncDir: string): Promise<RestoreCopyMeta[]> {
  let entries: string[]
  try {
    entries = await readdir(rootDir(syncDir))
  } catch {
    return []
  }
  const metas: RestoreCopyMeta[] = []
  for (const token of entries) {
    if (!isRestoreCopyToken(token)) continue
    try {
      const metaRaw = await readFile(join(copyDir(syncDir, token), 'meta.json'), 'utf8')
      const meta = parseMeta(JSON.parse(metaRaw))
      if (meta !== null && meta.token === token) metas.push(meta)
    } catch {
      // 损坏 / 不完整副本不列出；清理时按目录删除
    }
  }
  metas.sort((a, b) => (a.createdAt === b.createdAt ? (a.token < b.token ? 1 : -1) : (a.createdAt < b.createdAt ? 1 : -1)))
  return metas
}

/** 按「最多保留 maxCount 份 + 最长 maxAgeMs」清理旧副本目录；返回删除的 token 列表。 */
export async function pruneRestoreCopies(options: {
  readonly syncDir: string
  readonly maxCount?: number
  readonly maxAgeMs?: number
  readonly nowMs?: number
}): Promise<string[]> {
  const maxCount = options.maxCount ?? RESTORE_COPY_MAX_COUNT
  const maxAgeMs = options.maxAgeMs ?? RESTORE_COPY_MAX_AGE_MS
  const nowMs = options.nowMs ?? Date.now()
  let entries: string[]
  try {
    entries = await readdir(rootDir(options.syncDir))
  } catch {
    return []
  }
  const metas = await listRestoreCopyMetas(options.syncDir)
  const known = new Set(metas.map((meta) => meta.token))
  const removed: string[] = []
  for (const token of entries) {
    if (!isRestoreCopyToken(token)) continue
    // 目录存在但 meta 不可读 = 损坏/半成品副本：同样清理（无法作为凭证使用）。
    if (!known.has(token)) {
      await rm(copyDir(options.syncDir, token), { recursive: true, force: true }).catch(() => undefined)
      removed.push(token)
    }
  }
  for (let index = 0; index < metas.length; index += 1) {
    const meta = metas[index]!
    const atMs = Date.parse(meta.createdAt)
    const expired = !Number.isFinite(atMs) || nowMs - atMs > maxAgeMs
    if (index < maxCount && !expired) continue
    await rm(copyDir(options.syncDir, meta.token), { recursive: true, force: true }).catch(() => undefined)
    removed.push(meta.token)
  }
  return removed
}

/**
 * 副本「退回」计划的指纹：覆盖副本身份 + 写前状态 + 当前盘面状态。
 * 任一变化（副本被替换/删除、目标被人工改动）都会让旧 planId 失效 → 409 plan-changed。
 */
export function computeRestoreCopyPlanId(
  meta: RestoreCopyMeta,
  currentState: string,
): string {
  return createHash('sha256')
    .update(`${meta.token}\u0000${meta.path}\u0000${meta.existed ? '1' : '0'}\u0000${meta.beforeHash ?? ''}\u0000${meta.targetHash}\u0000${currentState}`)
    .digest('hex')
}
