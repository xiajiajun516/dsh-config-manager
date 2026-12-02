/**
 * v2 引擎五源里**本机能取到真数据**的那一部分读入器（只被 `assemble.ts` 使用）。
 *
 * 为什么需要这一层：端口（`port.ts`）与五源装配（`sources.ts`）都只认「读入器」，不认磁盘。
 * 而「哪些数据现在真能读到」是本次接线必须当场回答的问题（R-04：未知不得装成「没有」）。
 * 结论写在下面每个函数的注释里，一句话：**磁盘上确实存在的才接，取不到的留给 `capability-missing`**。
 *
 * 只读：本文件只 `readdir`/`readFile`/`loadSyncState`，不写任何文件、不碰 HOME、不发起网络请求。
 * 写路径（`versions.restore`）需要 home 根与 mutation gate，装配点拿不到 ⇒ 按 F9 由
 * `sources.ts` 如实报 `version-restore-unavailable`，而不是在这里造一个假恢复器。
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ContentHash, ObjectPath } from '../contracts.ts'
import { SNAPSHOT_MANIFEST_FILE } from '../../layout.ts'
import { loadSyncState } from '../../sync-state.ts'
import { resolveHomeBase } from '../migrate/home-base.ts'
import { asContentHash, joinObjectPath } from '../migrate/manifest-build.ts'
import { readSnapshotFacts } from '../migrate/v1-snapshots.ts'
import type { SyncV2DeviceRecord } from './sources.ts'

/**
 * 「活跃设备」的时间窗口：**v1 没有这个口径，v2 首定**（计划 §6.4 只要求给出活跃数，
 * 没说多久算活跃）。取 7 天 = 一周内上线过就算活跃；改这一处即可整体调整，口径变更
 * 由功能队长 ratify 后写进计划，别在调用点各写一个。
 */
export const SYNC_V2_DEVICE_ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** 本机快照目录名（与 `src/index.ts` 传给 v1 的 `localSnapshotsDir` 同源）。 */
export const SYNC_V2_LOCAL_SNAPSHOTS_DIR = 'snapshots'

export interface SyncV2LocalReaders {
  /** 设备记录：历史快照 manifest 里出现过的设备 + 本机身份。 */
  readonly readDeviceRecords: () => Promise<SyncV2DeviceRecord[]>
  /** 活跃设备数：窗口内上线过的设备（本机恒算活跃 —— 它此刻就在跑）。 */
  readonly countActiveDevices: () => Promise<number>
  /** 本机 deviceId（`isCurrent` 的唯一依据）；身份还没生成时返回 `undefined`。 */
  readonly currentDeviceId: () => string | undefined
  /** `(path, hash)` 是否在本机某份可读快照里存在（只读判定，不写任何东西）。 */
  readonly resolveVersion: (path: ObjectPath, hash: ContentHash) => Promise<boolean>
}

export interface SyncV2LocalReadersOptions {
  /** v1/v2 共用的同步根（`syncDir`）。 */
  readonly syncDir: string
  /** 时钟（测试注入；缺省 `Date.now`）。 */
  readonly now?: () => number
  /** 快照根覆盖（测试用；缺省 `<syncDir>/snapshots`）。 */
  readonly snapshotsDir?: string
}

/** 一份快照 manifest 里与设备/版本有关的那几个字段。 */
interface SnapshotSummary {
  readonly dir: string
  readonly id: string
  readonly createdAt: string | null
  readonly deviceId: string | null
  readonly deviceName: string | null
}

const SHA256_PREFIXED = /^sha256:[0-9a-f]{64}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isENOENT(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/** 只接受能解析成 ISO 时间点的字符串；解析不了就是「不知道」（`null`），不是 epoch 0。 */
function asIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function asNonEmptyString(raw: unknown): string | null {
  return typeof raw === 'string' && raw !== '' ? raw : null
}

/**
 * 列出本机快照目录并只解析 manifest 的头部字段。
 *
 * 只读 `manifest.json`（明文摘要），**不读分区内容**：设备视图不该为了「谁推过」去解包整份快照。
 *
 * 读不出 manifest 的目录怎么处理：`readSnapshotFacts` 会把 `missing/corrupt/foreign` 如实标出来，
 * 但设备视图没有「未知设备」这一栏，把一份读不出的快照静默跳过就等于伪造了「这台从没推过」。
 * 所以这里只跳过**根本没有 manifest 的目录**（`.gitkeep` 之类不是快照），有 manifest 却解析失败
 * 就抛错，由端点如实报 `device-source-failed`。
 */
async function readSnapshotSummaries(root: string): Promise<SnapshotSummary[]> {
  let names: string[]
  try {
    const entries = await readdir(root, { withFileTypes: true })
    names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  } catch (error) {
    if (isENOENT(error)) return []
    throw error
  }

  const out: SnapshotSummary[] = []
  for (const name of names) {
    const dir = join(root, name)
    let bytes: string
    try {
      bytes = await readFile(join(dir, SNAPSHOT_MANIFEST_FILE), 'utf8')
    } catch (error) {
      if (isENOENT(error)) continue
      throw new Error(`sync-v2-sources:device-record-invalid: snapshot ${name} manifest unreadable: ${String((error as NodeJS.ErrnoException).code ?? error)}`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(bytes)
    } catch {
      throw new Error(`sync-v2-sources:device-record-invalid: snapshot ${name} manifest is not valid JSON`)
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`sync-v2-sources:device-record-invalid: snapshot ${name} manifest is not an object`)
    }
    const manifest = isPlainObject(parsed['manifest']) ? parsed['manifest'] : {}
    out.push({
      dir,
      id: asNonEmptyString(parsed['id']) ?? name,
      createdAt: asIsoTimestamp(parsed['createdAt']),
      // 旧快照没有设备字段是**记录缺失**（manifest 注释明写「缺省 undefined = 旧快照 / 未记录」），
      // 不是「读不到」：这类快照只是贡献不了设备行，不构成未知。
      deviceId: asNonEmptyString(manifest['deviceId']),
      deviceName: asNonEmptyString(manifest['deviceName']),
    })
  }
  return out
}

/** 同 id 多条时取更晚的 lastSeenAt（ISO 字符串可直接比较；无法比较则保留已有值）。 */
function laterOf(a: string | null, b: string | null): string | null {
  if (a === null) return b
  if (b === null) return a
  return Date.parse(b) > Date.parse(a) ? b : a
}

/**
 * 本机读入器。
 *
 * 设备：`snapshots/*\/manifest.json` 的 `deviceId/deviceName/createdAt` + `sync-state.json` 的本机身份。
 * ——这是「这台机器见过的设备」，**不是全场设备名单**：远端其他机器的快照只有被这台拉下来过才会出现。
 * 这一点在报告里如实写明；等远端对象观测（WS-D/E）落地后换成远端记录。
 *
 * 版本：`readSnapshotFacts` 派生的逐文件 `contentHash` 与 `defaultHomeBaseOf` 拼出的对象路径比对。
 * 只回答「本机有没有这一版」；能不能写回去不在这里判断（写门在 sources.ts）。
 */
export function createSyncV2LocalReaders(options: SyncV2LocalReadersOptions): SyncV2LocalReaders {
  const { syncDir } = options
  const now = options.now ?? ((): number => Date.now())
  const snapshotsRoot = options.snapshotsDir ?? join(syncDir, SYNC_V2_LOCAL_SNAPSHOTS_DIR)

  /** 身份只读一次：同一进程内 `sync-state.json` 不会中途换 deviceId（换设备是换档案）。 */
  let identityOnce: Promise<{ deviceId: string | undefined; deviceName: string | undefined }> | null = null
  const identity = (): Promise<{ deviceId: string | undefined; deviceName: string | undefined }> => {
    identityOnce ??= loadSyncState(syncDir).then((state) => ({
      deviceId: asNonEmptyString(state.deviceId) ?? undefined,
      deviceName: asNonEmptyString(state.deviceName) ?? undefined,
    }))
    return identityOnce
  }

  let cachedDeviceId: string | undefined
  let deviceIdResolved = false

  const readDeviceRecords = async (): Promise<SyncV2DeviceRecord[]> => {
    const [summaries, self] = await Promise.all([readSnapshotSummaries(snapshotsRoot), identity()])
    cachedDeviceId = self.deviceId
    deviceIdResolved = true

    const merged = new Map<string, { deviceId: string; deviceName: string | null; lastSeenAt: string | null }>()
    const upsert = (deviceId: string, deviceName: string | null, lastSeenAt: string | null): void => {
      const existing = merged.get(deviceId)
      if (existing === undefined) {
        merged.set(deviceId, { deviceId, deviceName, lastSeenAt })
        return
      }
      // 名字取最近一次有名字的记录（晚记录没带名字不得把已知名字抹掉）。
      const nextName = deviceName ?? existing.deviceName
      merged.set(deviceId, { deviceId, deviceName: nextName, lastSeenAt: laterOf(existing.lastSeenAt, lastSeenAt) })
    }

    for (const summary of summaries) {
      if (summary.deviceId === null) continue
      upsert(summary.deviceId, summary.deviceName, summary.createdAt)
    }

    if (self.deviceId !== undefined) {
      // 本机此刻就在运行：lastSeenAt 用「现在」，不是「上一次推送时间」。
      upsert(self.deviceId, self.deviceName ?? null, new Date(now()).toISOString())
    }

    return [...merged.values()].map((row) => ({
      deviceId: row.deviceId,
      deviceName: row.deviceName,
      lastSeenAt: row.lastSeenAt,
    }))
  }

  const countActiveDevices = async (): Promise<number> => {
    const records = await readDeviceRecords()
    const cutoff = now() - SYNC_V2_DEVICE_ACTIVE_WINDOW_MS
    const seen = new Set<string>()
    for (const record of records) {
      if (record.deviceId === cachedDeviceId) {
        seen.add(record.deviceId)
        continue
      }
      if (typeof record.lastSeenAt !== 'string') continue
      const ms = Date.parse(record.lastSeenAt)
      if (Number.isFinite(ms) && ms >= cutoff) seen.add(record.deviceId)
    }
    return seen.size
  }

  const currentDeviceId = (): string | undefined => {
    // 装配期是同步的，身份只能异步读：优先用已读到的值；还没读过就返回 undefined
    // （`sources.ts` 支持惰性取值，list() 时才问一次，那时 readDeviceRecords 已经跑过）。
    if (deviceIdResolved) return cachedDeviceId
    void identity().then((self) => {
      cachedDeviceId = self.deviceId
      deviceIdResolved = true
    })
    return undefined
  }

  const resolveVersion = async (path: ObjectPath, hash: ContentHash): Promise<boolean> => {
    if (!SHA256_PREFIXED.test(hash)) {
      throw new Error(`sync-v2-sources:version-record-invalid: ${hash} is not a content hash`)
    }
    const summaries = await readSnapshotSummaries(snapshotsRoot)
    // 新的先看：常见情形是「刚才那一版」，命中即停。
    summaries.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id))

    let undetermined = 0
    let firstUndetermined: string | null = null
    for (const summary of summaries) {
      const facts = await readSnapshotFacts(summary.dir)
      if (facts.status !== 'ok') {
        // `missing` = 刚扫到时目录已经没了（没信息）；其余（locked/corrupt/unreadable/foreign）
        // 都是「内容未知」——最后若没找到匹配，必须报未知，绝不能报「这版不存在」（R-04）。
        if (facts.status !== 'missing') {
          undetermined += 1
          firstUndetermined ??= `${summary.id}: ${facts.status}`
        }
        continue
      }
      for (const file of facts.files) {
        const base = resolveHomeBase(file.section)
        if (typeof base !== 'string') continue
        const normalized = asContentHash(file.contentHash)
        if (normalized === null) continue
        if (normalized !== hash) continue
        let objectPath: string
        try {
          objectPath = joinObjectPath(base, file.relativePath)
        } catch {
          // 非安全相对路径 → 不可能是一个对象路径，跳过（不是「这版不存在」的结论依据）。
          continue
        }
        if (objectPath === path) return true
      }
    }

    if (undetermined > 0) {
      throw new Error(
        `sync-v2-sources:version-undetermined: ${undetermined} local snapshot(s) unreadable (${firstUndetermined ?? 'unknown'})`,
      )
    }
    return false
  }

  return { readDeviceRecords, countActiveDevices, currentDeviceId, resolveVersion }
}
