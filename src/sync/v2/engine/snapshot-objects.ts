/**
 * 按 `snapshotId` 列出**一份历史快照里的对象**（`path` → `hash`）—— 「挑对象逐个恢复」的数据源。
 *
 * 为什么需要它：`POST /sync/v2/restore` 的入参是 `(path, hash)`，但界面此前**拿不到**任何
 * 可恢复对象的清单 —— 没有这份清单，「挑对象恢复」那层设计就是空的（引擎能恢复，没人知道能恢复什么）。
 *
 * 数据源为什么是**本机快照目录**而不是 v2 `ManifestV2.objects`：
 * v2 目前没有「按 snapshotId 落盘的 ManifestV2」（`baseline-store` 按 groupId 存基线，没有快照维度）。
 * 磁盘上真实存在、且 `readObjectBytes` 实际去读的，是 v1 同步快照目录
 * （`<snapshotsDir>/<snapshotId>/`）。这里刻意复用同一套事实派生（`readSnapshotFacts` +
 * `resolveHomeBase` + `joinObjectPath`），因此**列出来的 `(path, hash)` 与 `readObjectBytes`
 * 认的是同一份字节** —— 清单里能看到的，就是恢复得回的；不另造第二条推导路径。
 *
 * `snapshotId` 的口径与 v1 `POST /restore` 一致：就是 `<snapshotsDir>` 下的**目录名**
 * （那边写的是 `join(snapshotsDir, snapshotId)`）。所以它必须过一道目录名形状校验，
 * 否则 `../` 会把「列一份快照」变成「读任意目录」。
 *
 * 只读：只 `stat` / `readFile` / `readdir`，不写任何文件、不碰 HOME、不发起网络请求。
 * 失败一律返回**机器码**（不抛空列表）：`sync-root-missing` / `snapshot-not-found` /
 * `snapshot-manifest-corrupt` / `snapshot-manifest-foreign` / `snapshot-encrypted-locked` /
 * `snapshot-unreadable` / `snapshot-hashes-incomplete` / `snapshot-id-invalid`。
 * 加密快照**绝不**退化成「里面没有对象」—— 那是把「读不出」说成「确知为空」。
 *
 * S-30（T7）错误出口纪律：`detail` 只放**固定机器摘要或相对对象路径**，绝不放绝对路径、
 * 底层异常原文/堆栈（`readSnapshotFacts` 的 detail 可能含 errno 文本与盘面路径，这里只摘出
 * 安全片段）。路由层还会再按同一形状门兜一层。
 */

import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { SectionId } from '../../../schema/types.ts'
import { SECTION_FILE_PREFIXES, SECTION_JSON_PATHS } from '../../../schema/section-registry.ts'
import { resolveHomeBase } from '../v1-compat/home-base.ts'
import { asContentHash, joinObjectPath } from '../v1-compat/manifest-build.ts'
import { readSnapshotFacts } from '../v1-compat/v1-snapshots.ts'
import type { SyncV2SnapshotObject, SyncV2SnapshotObjects } from '../view-types.ts'
import { SYNC_V2_LOCAL_SNAPSHOTS_DIR } from './local-readers.ts'

/** 本读取器可能给出的全部失败机器码（每个都是「说不出」的一种，绝不与「没有」混同）。 */
export const SNAPSHOT_OBJECTS_FAILURE_CODES = [
  /** 同步根本身不存在（同步还没配置 / 目录不在）—— 与「根在、快照不在」是两句不同的话。 */
  'sync-root-missing',
  /** 快照目录不存在（id 打错，或那份快照已被清理）。 */
  'snapshot-not-found',
  /** 快照 manifest 存在但解析不出（坏 JSON / 形状不符）—— 真损坏，不放过。 */
  'snapshot-manifest-corrupt',
  /** 该目录不是 v1/v2 同步快照的形状（例如备份快照代际）：不是损坏，但这里用不了。 */
  'snapshot-manifest-foreign',
  /** 加密快照且没给密码：内容读不出。**绝不**当成「里面没有对象」。 */
  'snapshot-encrypted-locked',
  /** 有快照但读不出（权限 / IO / 某分区展开失败）。 */
  'snapshot-unreadable',
  /** 快照里有文件却给不出内容摘要：无法表达 `path → hash`，不编一个假的。 */
  'snapshot-hashes-incomplete',
  /** `snapshotId` 不是合法目录名（含分隔符 / `..` / 首尾空白）—— 安全边界，直接拒。 */
  'snapshot-id-invalid',
] as const

/** 失败机器码。 */
export type SnapshotObjectsFailureCode = (typeof SNAPSHOT_OBJECTS_FAILURE_CODES)[number]

/** 一次读取的结论：有清单，或一个机器码（二选一，绝不「有清单但是空的」）。 */
export type SnapshotObjectsRead =
  | { readonly kind: 'ok'; readonly data: SyncV2SnapshotObjects }
  | { readonly kind: 'error'; readonly code: SnapshotObjectsFailureCode; readonly detail?: string }

export interface SnapshotObjectsOptions {
  /** 同步根（`syncDir`）；同时是「挂载在不在了」的判据。 */
  readonly syncDir: string
  /** 快照根覆盖；缺省 `<syncDir>/snapshots`（与 v1 `localSnapshotsDir` 同源）。 */
  readonly snapshotsDir?: string
  /** 快照目录名（与 v1 `POST /restore` 的 `snapshotId` 同一口径）。 */
  readonly snapshotId: string
}

function fail(code: SnapshotObjectsFailureCode, detail?: string): SnapshotObjectsRead {
  return detail === undefined ? { kind: 'error', code } : { kind: 'error', code, detail }
}

/** 底层不可读原因 → 安全摘要：只保留 errno 机器码（`EACCES` 等），其余一律固定 `unreadable`。 */
function unreadableSummary(detail: string | null | undefined): string {
  if (typeof detail === 'string') {
    const matched = /^([A-Z][A-Z0-9_]{2,31})(?::|\s|$)/.exec(detail)
    if (matched !== null && matched[1] !== undefined) return matched[1]
  }
  return 'unreadable'
}

function isENOENT(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/**
 * 是不是一个可以安全拼进路径的快照目录名。
 *
 * 只拒「会让 `join` 逃出快照根」与「拼不出唯一目录」的形状：分隔符、`.`/`..`、NUL、首尾空白。
 * 目录名的其余形状（`sync-<uuid>`、裸 uuid）**不做**白名单 —— 老快照 / 手工恢复的目录名不该被这条挡住。
 */
export function isSnapshotDirName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.trim() !== value) return false
  if (value === '.' || value === '..') return false
  if (value.includes('/') || value.includes('\\') || value.includes('\u0000')) return false
  return true
}

/** 路径是否存在（只有 ENOENT 算「不在」；其余 errno 上抛，由调用方判「读不出」）。 */
async function pathExists(absolutePath: string): Promise<boolean> {
  try {
    await stat(absolutePath)
    return true
  } catch (error) {
    if (isENOENT(error)) return false
    throw error
  }
}

/** manifest 里记过「脱敏 / 排除」的条目 → 分区内相对路径集合（两类分开记，界面说法不同）。 */
function redactionSets(facts: Awaited<ReturnType<typeof readSnapshotFacts>>): {
  redacted: Set<string>
  excluded: Set<string>
} {
  const redacted = new Set<string>()
  const excluded = new Set<string>()
  for (const fact of facts.sectionFacts) {
    for (const relativePath of fact.redactedPaths) redacted.add(`${fact.section}\u0000${relativePath}`)
    for (const relativePath of fact.excludedPaths) excluded.add(`${fact.section}\u0000${relativePath}`)
  }
  return { redacted, excluded }
}

/**
 * 读一份快照的对象清单。
 *
 * 步骤固定：校验 id 形状 → 同步根在不在 → 快照目录在不在 → 读快照事实 → 投影。
 * 每一步都能独立成句地失败，因此**没有任何一条失败路径**会退化成空清单。
 */
export async function listSnapshotObjects(options: SnapshotObjectsOptions): Promise<SnapshotObjectsRead> {
  const { syncDir, snapshotId } = options
  if (!isSnapshotDirName(snapshotId)) {
    return fail('snapshot-id-invalid', 'snapshotId must be a single directory name')
  }
  const snapshotsDir = options.snapshotsDir ?? join(syncDir, SYNC_V2_LOCAL_SNAPSHOTS_DIR)
  const snapshotDir = join(snapshotsDir, snapshotId)

  // 绝不把 syncDir（绝对路径）放进 detail：调用方/界面只该知道「同步根不在」这一机器事实。
  if (!(await pathExists(syncDir))) return fail('sync-root-missing')
  if (!(await pathExists(snapshotDir))) return fail('snapshot-not-found', snapshotId)

  const facts = await readSnapshotFacts(snapshotDir)
  switch (facts.status) {
    case 'ok':
      break
    case 'missing':
      // stat 通过后目录又消失：这是竞态，不是「没有这份快照」的稳定结论，但结论仍是「现在没有」。
      return fail('snapshot-not-found', snapshotId)
    case 'locked':
      return fail('snapshot-encrypted-locked', snapshotId)
    case 'foreign':
      return fail('snapshot-manifest-foreign', 'manifest-foreign')
    case 'corrupt':
      return fail('snapshot-manifest-corrupt', 'manifest-invalid')
    case 'unreadable':
      return fail('snapshot-unreadable', unreadableSummary(facts.detail))
  }

  const { redacted, excluded } = redactionSets(facts)
  const nonObjectSections: SectionId[] = []
  const objects: SyncV2SnapshotObject[] = []
  const skipped = { redacted: 0, excluded: 0, other: 0 }

  for (const fact of facts.sectionFacts) {
    if (SECTION_FILE_PREFIXES[fact.section] !== undefined) continue
    // 明文 JSON 分区（如 settings → config/settings.json）：若快照目录内存在该文件，
    // 直接按对象形态列出（path + sha256 + size），供「回到某一版」逐项勾选并通过适配器恢复；
    // 磁盘缺失该文件或无 JSON 路径声明的分区仍归入 nonObjectSections，绝不编造假对象。
    const jsonRelPath = SECTION_JSON_PATHS[fact.section]
    if (jsonRelPath === undefined) {
      nonObjectSections.push(fact.section)
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await readFile(join(snapshotDir, ...jsonRelPath.split('/'))))
    } catch (error) {
      if (isENOENT(error)) {
        nonObjectSections.push(fact.section)
        continue
      }
      return fail('snapshot-unreadable', `${fact.section}/${jsonRelPath}`)
    }
    const hash = asContentHash(createHash('sha256').update(bytes).digest('hex'))
    if (hash === null) {
      return fail('snapshot-hashes-incomplete', `${fact.section}/${jsonRelPath}`)
    }
    objects.push({ path: jsonRelPath, hash, size: bytes.byteLength })
  }

  for (const file of facts.files) {
    const key = `${file.section}\u0000${file.relativePath}`
    if (redacted.has(key)) {
      skipped.redacted += 1
      continue
    }
    if (excluded.has(key)) {
      skipped.excluded += 1
      continue
    }
    const base = resolveHomeBase(file.section)
    if (typeof base !== 'string') {
      // 文件类分区但基准未知（`null`）/ 不是文件类分区（`undefined`）：拼不出对象路径。
      skipped.other += 1
      continue
    }
    let objectPath: string
    try {
      objectPath = joinObjectPath(base, file.relativePath)
    } catch {
      // 非安全相对路径：它本来就不可能是一个对象路径。
      skipped.other += 1
      continue
    }
    const hash = asContentHash(file.contentHash)
    if (hash === null) {
      // 有文件却给不出摘要 ⇒ 表达不了 `path → hash`。不编一个假 hash，也不静默少一行。
      return fail('snapshot-hashes-incomplete', `${file.section}/${file.relativePath}`)
    }
    objects.push({ path: objectPath, hash, size: file.sizeBytes })
  }

  objects.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  nonObjectSections.sort()
  return {
    kind: 'ok',
    data: {
      snapshotId,
      createdAt: facts.createdAt,
      objects,
      nonObjectSections,
      skipped,
    },
  }
}
