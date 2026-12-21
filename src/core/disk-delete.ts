/**
 * 磁盘占用「按区整块删除」核心（统一「占用与删除」页宿主侧逻辑）。
 *
 * 边界（与 `core/disk-usage.ts` 的体检口径同源）：
 *  - 白名单区 = `DISK_USAGE_AREAS` 13 区 + `LEGACY_DATA_DIRS` 的 id（当前 `legacy-checkpoints`），
 *    目录由 `diskUsageDirOf` / `LEGACY_DATA_DIRS` 推导，不接受任意路径；
 *  - preview 只读零写入，按当前盘面计算字节/文件数与确定性 planId；
 *  - apply 先在锁内按当前盘面重算比对 planId（不符零删除），再按固定顺序逐区删除内容，
 *    单区失败不中断其它区；区根保留为空目录（缺失根不创建），区内符号链接只删链接不跟目标；
 *  - 区根是符号链接/junction、非目录或 realpath 越出 dataDir → `unsafe-target` 零删除；
 *  - `locks` 由本次 apply 的写门自身持有（environment.lock + heartbeat），整区删除会破坏互斥与
 *    自身 release，因此恒返回 `operation-running` 零删除（不硬做、不静默跳过）；
 *  - `transactions` 有未决 active journal 或 durable SAFE MODE 标记时拒绝（`operation-running`）；
 *  - 其它活跃 run（调用方排除本次 run）/ sync v2 运行排队任务命中时逐项 `operation-running`。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Stats } from 'node:fs'
import { isENOENT } from '../utils/guards.ts'
import { sha256Hex } from '../utils/hashing.ts'
import { HEARTBEAT_PREFIX, OWNERSHIP_FILE } from '../utils/env-lock.ts'
import { ACTIVE_DIR, readSafeModeMarkerSync } from './journal.ts'
import type { SafeModeMarkerState } from './journal.ts'
import { DISK_USAGE_AREAS, LEGACY_DATA_DIRS, diskUsageDirOf, snapshotDiskUsageTree } from './disk-usage.ts'
import type { DiskUsageDirs, DiskUsageScanArea } from './disk-usage.ts'

/** 可整块删除的 14 个区：前 13 个与体检区逐字一致，末位是遗留目录 id（当前 legacy-checkpoints） */
export const DISK_DELETE_AREAS = [...DISK_USAGE_AREAS, 'legacy-checkpoints'] as const
export type DiskDeleteAreaId = typeof DISK_DELETE_AREAS[number]

export type DiskDeleteErrorCode = 'operation-running' | 'locked' | 'unsafe-target' | 'write-failed'

export interface DiskDeletePreviewItem {
  id: DiskDeleteAreaId
  bytes: number
  fileCount: number
}

export interface DiskDeletePreview {
  planId: string
  totalBytes: number
  items: DiskDeletePreviewItem[]
}

export interface DiskDeleteAppliedItem {
  id: DiskDeleteAreaId
  status: 'deleted' | 'failed'
  freedBytes: number
  errorCode?: DiskDeleteErrorCode
}

export interface DiskDeleteApplyResult {
  freedBytes: number
  items: DiskDeleteAppliedItem[]
}

export type DiskDeleteApplyOutcome =
  | { kind: 'plan-changed' }
  | ({ kind: 'done' } & DiskDeleteApplyResult)

/** 运行态只读探测（缺省均为「无其它任务」；route 注入真实实现） */
export interface DiskDeleteRuntime {
  /** 除本次操作自身 run 外是否还有活跃 run */
  otherRunActive?: boolean
  /** sync v2 是否有运行中/排队中任务或轮次（抛错按无法确认 → sync 项 write-failed） */
  syncBusy?: () => Promise<boolean>
  /** durable SAFE MODE 三态（缺省直接同步读 transactions/safe-mode） */
  safeModeState?: () => SafeModeMarkerState
}

export interface DiskDeletePreviewOptions {
  dirs: DiskUsageDirs
  areas: readonly DiskDeleteAreaId[]
}

export interface DiskDeleteApplyOptions {
  dirs: DiskUsageDirs
  planId: string
  /** 写门当前持有的环境锁 instanceId（用于把 locks 区里本次自己的锁文件排除出计划摘要） */
  ownLockInstanceId?: string | null
  runtime?: DiskDeleteRuntime
  /** 测试注入：替换真实递归删除（失败项可带 `freedBytes` 与 `code`） */
  removeContents?: (root: string) => Promise<{ freedBytes: number }>
}

const PLAN_PREFIX = 'sha256'
const PLAN_STATE_SCHEMA = 'dcm-disk-delete-state-v1'

export function isDiskDeleteArea(value: unknown): value is DiskDeleteAreaId {
  return typeof value === 'string' && (DISK_DELETE_AREAS as readonly string[]).includes(value)
}

/** 去重 + 按 14 区固定顺序规范化（planId 与 items 顺序都依赖它） */
export function normalizeDiskDeleteAreas(areas: readonly DiskDeleteAreaId[]): DiskDeleteAreaId[] {
  const wanted = new Set(areas)
  return DISK_DELETE_AREAS.filter((area) => wanted.has(area))
}

/** 区 → 物理根目录（与体检同源：13 区走 diskUsageDirOf，遗留区走 LEGACY_DATA_DIRS） */
export function diskDeleteRootOf(dirs: DiskUsageDirs, area: DiskDeleteAreaId): string {
  if (area === 'legacy-checkpoints') {
    const legacy = LEGACY_DATA_DIRS.find((item) => item.id === area)
    if (legacy === undefined) throw new Error(`unknown legacy disk area: ${area}`)
    return path.join(dirs.dataDir, legacy.relPath)
  }
  return diskUsageDirOf(dirs, area as DiskUsageScanArea)
}

interface DiskDeleteAreaState {
  id: DiskDeleteAreaId
  bytes: number
  fileCount: number
  unreadable: boolean
  rootKind: string
  digest: string
}

/** locks 区里由本次写门自己创建/持有的文件（不参与计划摘要；生产 apply 时必存在） */
export function isOwnLockArtifact(rel: string, ownLockInstanceId: string | null): boolean {
  if (ownLockInstanceId === null || rel.includes('/')) return false
  if (rel === OWNERSHIP_FILE) return true
  const heartbeat = `${HEARTBEAT_PREFIX}${ownLockInstanceId}`
  if (rel === heartbeat) return true
  // 心跳写入走 atomicWriteFile：`.dshcm.<basename>.<pid>.<rand>.tmp`
  return rel.startsWith(`.dshcm.${heartbeat}.`) && rel.endsWith('.tmp')
}

/**
 * 复扫报告/计划摘要共用的 locks 过滤谓词：排除当前持有者锁文件。
 * 只过滤普通文件（与 `isOwnLockArtifact` 的命名判据一致）；未持有实例时返回 undefined（不过滤）。
 */
export function ownLockArtifactFilter(
  ownLockInstanceId: string | null,
): ((relPath: string, kind: 'file' | 'dir' | 'symlink') => boolean) | undefined {
  if (ownLockInstanceId === null) return undefined
  return (relPath, kind) => !(kind === 'file' && isOwnLockArtifact(relPath, ownLockInstanceId))
}

async function readAreaState(
  dirs: DiskUsageDirs,
  area: DiskDeleteAreaId,
  ownLockInstanceId: string | null,
): Promise<DiskDeleteAreaState> {
  const root = diskDeleteRootOf(dirs, area)
  const filter = area === 'locks' ? ownLockArtifactFilter(ownLockInstanceId) : undefined
  const snapshot = await snapshotDiskUsageTree(root, filter === undefined ? {} : { filter })
  return {
    id: area,
    bytes: snapshot.sizeBytes,
    fileCount: snapshot.fileCount,
    // locks 取锁前后根是否存在会变化：计划状态统一按「残留内容」归一化，当前持有者文件已过滤
    unreadable: area === 'locks' ? false : snapshot.unreadable,
    rootKind: area === 'locks' ? 'locks-residue' : snapshot.rootKind,
    digest: snapshot.digest,
  }
}

interface BuiltPlan extends DiskDeletePreview {
  states: DiskDeleteAreaState[]
}

async function buildPlan(
  dirs: DiskUsageDirs,
  rawAreas: readonly DiskDeleteAreaId[],
  ownLockInstanceId: string | null,
): Promise<BuiltPlan> {
  const areas = normalizeDiskDeleteAreas(rawAreas)
  if (areas.length === 0) throw new Error('areas must be a non-empty array')
  const states: DiskDeleteAreaState[] = []
  for (const area of areas) states.push(await readAreaState(dirs, area, ownLockInstanceId))
  const hash = sha256Hex(JSON.stringify({
    schema: PLAN_STATE_SCHEMA,
    states: states.map(({ id, bytes, fileCount, unreadable, rootKind, digest }) => ({
      id, bytes, fileCount, unreadable, rootKind, digest,
    })),
  }))
  const planId = `${PLAN_PREFIX}:${areas.join(',')}:${hash}`
  const items = states.map((state): DiskDeletePreviewItem => ({
    id: state.id, bytes: state.bytes, fileCount: state.fileCount,
  }))
  return {
    planId,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    items,
    states,
  }
}

/** 解析自描述 planId；格式不符/未知区/重复区/非 canonical 选择 → null（调用方按 plan-changed 处理） */
export function parseDiskDeletePlanId(planId: string): { areas: DiskDeleteAreaId[] } | null {
  const parts = planId.split(':')
  if (parts.length !== 3) return null
  const [schema, csv, hash] = parts
  if (schema !== PLAN_PREFIX || csv === undefined || hash === undefined) return null
  if (!/^[0-9a-f]{64}$/.test(hash)) return null
  const rawAreas = csv.split(',')
  if (rawAreas.length === 0 || rawAreas.some((item) => !isDiskDeleteArea(item))) return null
  const areas = normalizeDiskDeleteAreas(rawAreas as DiskDeleteAreaId[])
  if (areas.length !== rawAreas.length) return null
  if (areas.join(',') !== csv) return null
  return { areas }
}

/** 预览（只读零写入）：按当前盘面返回所选区的字节/文件数、合计与确定性 planId */
export async function previewDiskDelete(options: DiskDeletePreviewOptions): Promise<DiskDeletePreview> {
  const plan = await buildPlan(options.dirs, options.areas, null)
  return { planId: plan.planId, totalBytes: plan.totalBytes, items: plan.items }
}

async function checkRootSafety(root: string, dataDir: string): Promise<'safe' | 'missing' | 'unsafe'> {
  let st: Stats
  try {
    st = await fs.lstat(root)
  } catch (error) {
    if (isENOENT(error)) return 'missing'
    throw error
  }
  if (st.isSymbolicLink()) return 'unsafe'
  if (!st.isDirectory()) return 'unsafe'
  const baseReal = await fs.realpath(dataDir)
  let rootReal: string
  try {
    rootReal = await fs.realpath(root)
  } catch (error) {
    if (isENOENT(error)) return 'missing'
    throw error
  }
  const rel = path.relative(baseReal, rootReal)
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return 'unsafe'
  return 'safe'
}

class DiskDeleteRemoveError extends Error {
  readonly code: string | undefined
  readonly freedBytes: number
  constructor(cause: unknown, freedBytes: number) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'DiskDeleteRemoveError'
    this.code = (cause as NodeJS.ErrnoException | null)?.code
    this.freedBytes = freedBytes
  }
}

async function removeTreeEntry(target: string, state: { freedBytes: number }): Promise<void> {
  let st: Stats
  try {
    st = await fs.lstat(target)
  } catch (error) {
    if (isENOENT(error)) return
    throw error
  }
  if (st.isSymbolicLink()) {
    // 只删链接本身，绝不跟随到目标
    await fs.unlink(target)
    return
  }
  if (st.isDirectory()) {
    const names = await fs.readdir(target)
    for (const name of names) await removeTreeEntry(path.join(target, name), state)
    await fs.rmdir(target)
    return
  }
  if (st.isFile()) {
    await fs.unlink(target)
    state.freedBytes += st.size
    return
  }
  await fs.unlink(target)
}

/**
 * 清空一个已确认为安全目录根的**全部内容**，保留根目录本身。
 * 逐条 lstat + unlink/rmdir（不用 rm -rf），不跟随符号链接；失败时抛带 `code` 与已释放字节的错误。
 */
export async function removeDiskTreeContents(root: string): Promise<{ freedBytes: number }> {
  const state = { freedBytes: 0 }
  try {
    const names = await fs.readdir(root)
    for (const name of names) await removeTreeEntry(path.join(root, name), state)
  } catch (error) {
    if (isENOENT(error)) return { freedBytes: state.freedBytes }
    throw new DiskDeleteRemoveError(error, state.freedBytes)
  }
  return { freedBytes: state.freedBytes }
}

function errorCodeOf(error: unknown): DiskDeleteErrorCode {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'ETXTBSY') return 'locked'
  return 'write-failed'
}

function freedBytesOf(error: unknown): number {
  const freed = (error as { freedBytes?: unknown } | null)?.freedBytes
  return typeof freed === 'number' && Number.isFinite(freed) && freed > 0 ? freed : 0
}

/** transactions/active 是否有未决 journal（临时原子写半成品忽略；其余条目一律保守视为未决） */
async function inspectActiveJournals(transactionsRoot: string): Promise<'clear' | 'blocked' | 'unreadable'> {
  let names: string[]
  try {
    names = await fs.readdir(path.join(transactionsRoot, ACTIVE_DIR))
  } catch (error) {
    if (isENOENT(error)) return 'clear'
    return 'unreadable'
  }
  for (const name of names) {
    if (name.startsWith('.dshcm.') && name.endsWith('.tmp')) continue
    return 'blocked'
  }
  return 'clear'
}

/**
 * 执行删除：锁内按当前盘面重算比对 planId → 不符 `{kind:'plan-changed'}` 零删除；
 * 相符则按固定顺序逐区删除，返回逐项结果与合计释放字节。
 */
export async function applyDiskDelete(options: DiskDeleteApplyOptions): Promise<DiskDeleteApplyOutcome> {
  const parsed = parseDiskDeletePlanId(options.planId)
  if (parsed === null) return { kind: 'plan-changed' }
  const ownLockInstanceId = options.ownLockInstanceId ?? null
  const current = await buildPlan(options.dirs, parsed.areas, ownLockInstanceId)
  if (current.planId !== options.planId) return { kind: 'plan-changed' }

  const runtime = options.runtime ?? {}
  const items: DiskDeleteAppliedItem[] = []
  for (const area of parsed.areas) {
    const root = diskDeleteRootOf(options.dirs, area)
    let safety: 'safe' | 'missing' | 'unsafe'
    try {
      safety = await checkRootSafety(root, options.dirs.dataDir)
    } catch (error) {
      items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: errorCodeOf(error) })
      continue
    }
    if (safety === 'unsafe') {
      items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'unsafe-target' })
      continue
    }
    if (area === 'locks') {
      // 写门当前正持有该目录下的 environment.lock + heartbeat；整区删除会破坏互斥与自身 release
      items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'operation-running' })
      continue
    }
    if (runtime.otherRunActive === true) {
      items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'operation-running' })
      continue
    }
    if (area === 'sync') {
      let busy = false
      try {
        busy = await (runtime.syncBusy?.() ?? false)
      } catch {
        items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'write-failed' })
        continue
      }
      if (busy) {
        items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'operation-running' })
        continue
      }
    }
    if (area === 'transactions') {
      let safeMode: SafeModeMarkerState
      try {
        safeMode = runtime.safeModeState === undefined
          ? readSafeModeMarkerSync(options.dirs.dataDir)
          : runtime.safeModeState()
      } catch {
        items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'write-failed' })
        continue
      }
      if (safeMode !== 'clear') {
        items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'operation-running' })
        continue
      }
      const active = await inspectActiveJournals(root)
      if (active === 'unreadable') {
        items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'write-failed' })
        continue
      }
      if (active === 'blocked') {
        items.push({ id: area, status: 'failed', freedBytes: 0, errorCode: 'operation-running' })
        continue
      }
    }
    if (safety === 'missing') {
      items.push({ id: area, status: 'deleted', freedBytes: 0 })
      continue
    }
    try {
      const removed = await (options.removeContents ?? removeDiskTreeContents)(root)
      items.push({ id: area, status: 'deleted', freedBytes: removed.freedBytes })
    } catch (error) {
      items.push({
        id: area,
        status: 'failed',
        freedBytes: freedBytesOf(error),
        errorCode: errorCodeOf(error),
      })
    }
  }
  return {
    kind: 'done',
    items,
    freedBytes: items.reduce((sum, item) => sum + item.freedBytes, 0),
  }
}
