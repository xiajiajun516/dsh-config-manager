/**
 * 回滚点只读预览与单文件差异（preview / fileDiff / 行级 diff 统计）。
 *
 * 从 `rollback-point.ts` 拆出，保持单向依赖（不 import `rollback-point.ts`）。
 */
import fs from 'node:fs/promises'

import { diffLines } from '../../utils/line-diff.ts'
import { sha256Hex } from '../../utils/hashing.ts'
import type { RollbackWriteAttributionPort, RollbackWriteFact } from '../rollback-attribution.ts'
import type { RollbackActivityPort } from './rollback-auto-tracker.ts'
import type { RollbackLedgerManifestEntry } from '../rollback-ledger.ts'
import type { ChunkWalkSink } from './rollback-capture.ts'
import { fileIdentityOf } from './rollback-undo-stager.ts'
import { pathKey } from './rollback-retention.ts'
import { ROLLBACK_LEFTOVER_LIST_LIMIT, ROLLBACK_MAX_CREATED_REMOVALS, type ForeignEvidence, type RollbackRewindService } from './rollback-rewind.ts'
import type {
  RollbackGuidance,
  RollbackPointRecord,
  RollbackWorkspaceFile,
} from '../rollback-types.ts'

export const ROLLBACK_PREVIEW_DIFF_MAX_FILE_BYTES = 1024 * 1024
export const ROLLBACK_PREVIEW_DIFF_MAX_TOTAL_BYTES = 32 * 1024 * 1024
export const ROLLBACK_PREVIEW_DIFF_MAX_WORK = 8_000_000
export const ROLLBACK_PREVIEW_DIFF_TOTAL_WORK = 32_000_000
export const ROLLBACK_FILE_DIFF_LIMITS = {
  maxFileBytes: ROLLBACK_PREVIEW_DIFF_MAX_FILE_BYTES,
  context: 3,
  maxD: 4000,
} as const

type PreviewScanResult =
  | { kind: 'ok'; size: number; regular: boolean; unchanged: boolean }
  | { kind: 'missing' }
  | { kind: 'unavailable' }

type RollbackPreviewFileStatus = any
type RollbackPreviewFile = any
type RollbackPreviewResult = any
type RollbackFileDiffSide = any
type RollbackFileDiffResult = any
type RollbackPreviewWorkspace = any
type RollbackPreviewSession = any

/* ------------------------------------------------ E1：行级统计（纯函数） */

const DIFF_TEXT_DECODER = new TextDecoder('utf-8', { fatal: false })

/** 二进制判据：前 8 KiB 出现 NUL 字节 → 不是文本，「行数」没有意义（**不猜、不谎报**）。 */
function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192)
  for (let i = 0; i < head.length; i += 1) {
    if (head[i] === 0) return true
  }
  return false
}

/**
 * 行切分口径（**空文件边界的唯一事实源**）：
 * - 0 字节 = 0 行；
 * - `'\n'` = 1 行（一个空行）；
 * - 末尾换行不产生多余的一行（`'a\nb\n'` 与 `'a\nb'` 都是 2 行）；
 * - CRLF / CR / LF 都算行分隔符 ⇒「只有换行风格不同」不会被谎报成行增减。
 */
function splitDiffLines(text: string): string[] {
  const parts = text.split(/\r\n|\r|\n/)
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
  return parts
}

/**
 * Myers 最短编辑脚本长度 D（O((N+M)·D) 步）。**只在需要长度时**如此实现：
 * 典型编辑（局部小改）D 很小 ⇒ 快；整篇改写时步数会爆炸 ⇒ 由 `limit` 截断并如实返回未完成。
 * `used` 是真实消耗的步数（中止时也要把预算扣掉，避免总预算被绕过）。
 */
function cappedEditDistance(
  a: readonly string[],
  b: readonly string[],
  limit: number,
): { ok: true; distance: number; used: number } | { ok: false; used: number } {
  const n = a.length
  const m = b.length
  if (n === 0 || m === 0) return { ok: true, distance: n + m, used: 0 }
  const max = n + m
  const offset = max
  const v = new Int32Array(2 * max + 1)
  let used = 0
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      used += 1
      if (used > limit) return { ok: false, used: used - 1 }
      const down = k === -d || (k !== d && (v[k - 1 + offset] ?? 0) < (v[k + 1 + offset] ?? 0))
      let x = down ? (v[k + 1 + offset] ?? 0) : (v[k - 1 + offset] ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        used += 1
        if (used > limit) return { ok: false, used: used - 1 }
        x += 1
        y += 1
      }
      v[k + offset] = x
      if (x >= n && y >= m) return { ok: true, distance: d, used }
    }
  }
  return { ok: true, distance: max, used }
}

/**
 * 行级 diff 计数：把「before → after 的最短编辑脚本」拆成 added / removed。
 * 由 `added - removed = m - n` 与 `added + removed = D` 解出：
 *   added = (D + m - n) / 2、removed = (D - m + n) / 2（与 LCS 口径等价：added = after 独有行数）。
 *
 * 先折掉公共前后缀（典型编辑只动一小段 ⇒ 内存与步数都随之变小），再对中间段跑 Myers；
 * 步数超过 `maxWork` 或单张预览的总预算（`budget.work`）时返回 null ——
 * 调用方如实置 added/removed = null + truncated，**绝不用近似值糊过去**。
 */
function lineDiffCounts(
  before: readonly string[],
  after: readonly string[],
  maxWork: number,
  totalWork: number,
  budget: { work: number },
): { added: number; removed: number } | null {
  let head = 0
  const maxHead = Math.min(before.length, after.length)
  while (head < maxHead && before[head] === after[head]) head += 1
  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > head && endAfter > head && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1
    endAfter -= 1
  }
  const n = endBefore - head
  const m = endAfter - head
  if (n === 0 || m === 0) return { added: m, removed: n }
  const limit = Math.min(maxWork, Math.max(0, totalWork - budget.work))
  const outcome = cappedEditDistance(before.slice(head, endBefore), after.slice(head, endAfter), limit)
  budget.work += outcome.used
  if (!outcome.ok) return null
  const d = outcome.distance
  return { added: (d + m - n) / 2, removed: (d - m + n) / 2 }
}

/**
 * T10：`preview` 里 `fs.stat` 失败的**唯一**分类口径。
 * **只有 ENOENT** 才表示「当前确实不存在」→ 回退会重新创建它（create + 快照行数）；
 * 其余一切（EACCES / EPERM / ELOOP / ENOTDIR / ERR_INVALID_ARG_VALUE / 拿不到 errno）
 * 都是「存在性与可读性**未知**」⇒ 绝不报成 create +N/-0，必须 status 照给 + added/removed=null + truncated=true。
 * 判据只看 errno **code**，不看 message（message 里出现 ENOENT 不算数）。
 */
export function classifyPreviewStatFailure(error: unknown): 'missing' | 'unavailable' {
  const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
  return code === 'ENOENT' ? 'missing' : 'unavailable'
}

/** 「本次没有可信行数」的统一返回值（超限 / 非文本 / 对象读不出 / stat 失败但不是 ENOENT）。 */
function previewCountsUnavailable(): { added: number | null; removed: number | null; truncated: boolean } {
  return { added: null, removed: null, truncated: true }
}


export interface RollbackPreviewDeps {
  maxFileBytes: number
  sessionQuiescentMs: number
  captureConcurrency: number
  previewDiffMaxFileBytes: number
  previewDiffMaxTotalBytes: number
  previewDiffMaxWork: number
  previewDiffTotalWork: number
  attribution: RollbackWriteAttributionPort | undefined
  activity: RollbackActivityPort | undefined
  nowFn: () => number
  rewind: RollbackRewindService
  storageStatus: () => Promise<any>
  readManifest: () => Promise<{ entries: RollbackLedgerManifestEntry[]; error?: string }>
  readFullRecord: (id: string) => Promise<{ record?: RollbackPointRecord; error?: string }>
  readObject: (sha: string) => Promise<Uint8Array>
  readFileBytes: (target: string) => Promise<Uint8Array>
  unchangedByIdentity: (file: RollbackWorkspaceFile, identity: string | null) => Promise<boolean>
  summarizeRollbackPoint: (record: RollbackPointRecord) => any
}

export class RollbackPreviewService {
  private readonly deps: RollbackPreviewDeps

  constructor(deps: RollbackPreviewDeps) {
    this.deps = deps
  }

  private async previewScan(file: RollbackWorkspaceFile): Promise<PreviewScanResult> {
    try {
      // **lstat，不是 stat**：写入侧用 `symlink:'reject'`（lstat 是链接即抛），预览若跟随链接就会
      // 说「会创建 / 会覆盖」，执行却整段失败 —— 两侧必须是同一个口径。链接一律按「不可写」报。
      const stat = await fs.lstat(file.path, { bigint: true })
      if (stat.isSymbolicLink()) return { kind: 'unavailable' }
      const size = Number(stat.size)
      const regular = stat.isFile()
      const unchanged = regular && size === file.bytes
        && (await this.deps.unchangedByIdentity(file, regular ? fileIdentityOf(stat) : null))
      return { kind: 'ok', size, regular, unchanged }
    } catch (error) {
      return classifyPreviewStatFailure(error) === 'missing' ? { kind: 'missing' } : { kind: 'unavailable' }
    }
  }


  private async previewFileCounts(
    file: RollbackWorkspaceFile,
    current: Uint8Array | null,
    status: RollbackPreviewFileStatus,
    budget: { bytes: number; work: number },
  ): Promise<{ added: number | null; removed: number | null; truncated: boolean }> {
    const currentBytes = current === null ? 0 : current.byteLength
    if (file.bytes > this.deps.previewDiffMaxFileBytes || currentBytes > this.deps.previewDiffMaxFileBytes) {
      return previewCountsUnavailable()
    }
    if (budget.bytes + file.bytes + currentBytes > this.deps.previewDiffMaxTotalBytes) {
      return previewCountsUnavailable()
    }
    budget.bytes += file.bytes + currentBytes
    let snapshot: Uint8Array
    try {
      snapshot = await this.deps.readObject(file.object)
    } catch {
      // 对象仓读不出（缺失 / 越界 / 权限）：status 照给，行数不给
      return previewCountsUnavailable()
    }
    if (looksBinary(snapshot) || (current !== null && looksBinary(current))) {
      return previewCountsUnavailable()
    }
    const target = splitDiffLines(DIFF_TEXT_DECODER.decode(snapshot))
    // 当前不存在 ⇒ 回退只会**新建**该文件：新增 = 快照行数、删除 = 0
    if (status === 'create') return { added: target.length, removed: 0, truncated: false }
    // 存在但读不出（目录 / 权限）⇒ 没有 before 可比，**不给数字**
    if (current === null) return previewCountsUnavailable()
    // 步数预算由 lineDiffCounts 直接记进共享 budget（中止时也扣满 limit，**总预算不可绕过**）
    const counts = lineDiffCounts(
      splitDiffLines(DIFF_TEXT_DECODER.decode(current)),
      target,
      this.deps.previewDiffMaxWork,
      this.deps.previewDiffTotalWork,
      budget,
    )
    if (counts === null) return previewCountsUnavailable()
    return { added: counts.added, removed: counts.removed, truncated: false }
  }

  /**
   * **合并结果**的逐文件行级统计（与 `previewFileCounts` 同一套预算与降级判据）。
   *
   * 为什么单独一份：合并后要写进去的内容既不是记录里的原文（ours），也不是磁盘现状（theirs）——
   * 预览若照旧拿 ours 算差异，就会把「其实会被保留的对方改动」显示成「会被删掉」。
   */
  private async previewMergeCounts(
    targetBytes: Uint8Array,
    current: Uint8Array,
    budget: { bytes: number; work: number },
  ): Promise<{ added: number | null; removed: number | null; truncated: boolean }> {
    if (targetBytes.byteLength > this.deps.previewDiffMaxFileBytes || current.byteLength > this.deps.previewDiffMaxFileBytes) {
      return previewCountsUnavailable()
    }
    if (budget.bytes + targetBytes.byteLength + current.byteLength > this.deps.previewDiffMaxTotalBytes) {
      return previewCountsUnavailable()
    }
    budget.bytes += targetBytes.byteLength + current.byteLength
    if (looksBinary(targetBytes) || looksBinary(current)) return previewCountsUnavailable()
    const counts = lineDiffCounts(
      splitDiffLines(DIFF_TEXT_DECODER.decode(current)),
      splitDiffLines(DIFF_TEXT_DECODER.decode(targetBytes)),
      this.deps.previewDiffMaxWork,
      this.deps.previewDiffTotalWork,
      budget,
    )
    if (counts === null) return previewCountsUnavailable()
    return { added: counts.added, removed: counts.removed, truncated: false }
  }

  /**
   * **中断的回退**（2026-10-18）：进程在「回退写到一半」时没了 ⇒ 工作区停在半回退状态。
   *
   * 判据 = 目录名形态（`<pid>-<ts36>-<8hex>`）+ 有 journal 索引 + **没有 done** + 持锁进程已死
   *（全部在 rollback-undo-journal.ts 里，可注入 isAlive 以便测试）。
   *
   * 只读：不改工作区、不删现场；是否重放由用户决定（见 recoverInterruptedRollback）。
   * 这也是 cleanupOrphanTempFiles 不再整目录删它的原因 —— 删了就等于把半回退现场变成
   * 「无人知晓的部分修改」，正是任务要求里禁止留下的东西。
   */

  async preview(id: string): Promise<RollbackPreviewResult> {
    const storage = await this.deps.storageStatus()
    const ledger = await this.deps.readManifest()
    const warnings: RollbackGuidance[] = []
    if (ledger.error !== undefined) warnings.push({ code: 'rollback.warn.ledgerUnreadable', detail: ledger.error })
    const workspace: RollbackPreviewWorkspace = {
      overwrite: 0, different: 0, missing: 0, createdAfter: 0, files: [],
      leftovers: [], leftoversTruncated: false,
      removals: [], removalsCount: 0, removalsTruncated: false,
      createdSkipped: [], createdSkippedCount: 0, createdSkippedTruncated: false,
      createdRefusedReason: null,
      conflictCount: 0, conflictPaths: [], unavailableCount: 0, externalCount: 0,
      chunks: [], available: false, reasonCode: null,
      skippedCount: 0, truncated: false,
    }
    const session: RollbackPreviewSession = {
      from: null, to: null, turns: null, cursorSeq: null, cursorNowBytes: null, cursorTargetBytes: null,
      restorable: false, active: false, reasonCode: null,
    }
    const base: RollbackPreviewResult = {
      ok: false, code: 'ok', id, workspace, session,
      canRestore: false, canRemove: false, storage, guidance: [], warnings,
    }
    if (!storage.available) {
      return { ...base, code: 'storage-unavailable', detail: storage.detail, guidance: storage.guidance }
    }
    const entry = ledger.entries.find((r) => r.id === id)
    if (entry === undefined) return { ...base, code: 'record-not-found' }
    const resolved = await this.deps.readFullRecord(entry.id)
    if (resolved.record === undefined) {
      // 引用解析失败（载荷文件缺失 / 哈希不符 / 形状不符）：**如实失败** —— 绝不拿半个记录去预览
      // （半个记录会让「可回退」看起来成立，然后回退真的写错文件）
      const detail = resolved.error ?? 'record-incomplete'
      warnings.push({ code: 'rollback.warn.ledgerUnreadable', detail })
      return { ...base, code: 'record-incomplete', detail }
    }
    const record = resolved.record
    for (const guidance of this.deps.rewind.trackWarnings(record)) warnings.push(guidance)

    // 工作区态
    const wsTrack = record.workspace
    const wsPayload = wsTrack.payload
    let workspaceRestorable = false
    if (!wsTrack.ok || wsPayload === null) {
      workspace.reasonCode = wsTrack.reasonCode ?? 'capture-failed'
    } else {
      workspace.chunks = [...wsPayload.chunks]
      workspace.available = true
      let different = 0
      let missing = 0
      // E1：逐文件行级统计 —— **只列会被改动的文件**（内容已一致的一个都不列）
      const changedFiles: RollbackPreviewFile[] = []
      // 写入归属（2026-10-17 定案 B）：只有**确知**最后写入者是别的会话、且写入发生在留点**之后**时，
      // 才敢标 foreign。缺归属 / 归属就是本会话 / 写入早于留点 ⇒ 一律不标
      // （未判定 ≠ 别的会话写的；宁可少标一次，也不误判一次）。
      const foreignWriterOf = (target: string): RollbackWriteFact | undefined => {
        const writer = this.deps.attribution?.writerOf(target)
        if (writer === undefined) return undefined
        if (writer.sessionId === record.sessionId) return undefined
        if (writer.at <= wsTrack.capturedAt) return undefined
        return writer
      }
      // 单张预览共享的比对预算（字节 + 步数）；只有真的会被改动的条目才消耗它
      const diffBudget = { bytes: 0, work: 0 }
      /** 合并判定的会话身份与 base 缓存（与执行端同一判据：拿目标点的会话当「本会话」） */
      // 救援点（guard）是「回到回退前那一刻」的**精确恢复**语义 ⇒ 关掉隔离与三方合并
      // （sessionId='' ⇒ isolationSessionId=null）。R-25 冻结了这条口径：回退救援点必须把工作区
      // **逐字**写回那一刻；让它走合并会变成「什么都不做」（内容与当前磁盘一致）。
      const previewIsolationSessionId = record.kind === 'guard'
        ? null
        : (typeof record.sessionId === 'string' && record.sessionId !== '' ? record.sessionId : null)
      const previewBaseCache = new Map<string, { bytes: Uint8Array; fromGuard: boolean } | null>()
      // T10：stat 的三种结局分开表达 —— 「不存在（ENOENT）」与「存在性未知（其它 errno）」绝不混为一谈
      const previewFiles = wsPayload.files
      // 阶段 A（**并发**）：逐条一次 bigint lstat + 身份快路径。大仓库这里是预览的大头：
      // 真机 34k 条实测 —— 串行 lstat ≈ 6 s、串行真读 ≈ 13 s；并发后降到亚秒级 + 只读真正变了的那几条。
      const scans = new Array<PreviewScanResult>(previewFiles.length)
      let scanCursor = 0
      const scanWorkers = Array.from(
        { length: Math.min(this.deps.captureConcurrency, Math.max(1, previewFiles.length)) },
        async () => {
          for (;;) {
            const index = scanCursor
            scanCursor += 1
            if (index >= previewFiles.length) return
            scans[index] = await this.previewScan(previewFiles[index] as RollbackWorkspaceFile)
          }
        },
      )
      await Promise.all(scanWorkers)
      // 阶段 B（**顺序**）：只对「变了 / 没了 / 不可写」的条目按记录顺序装配 —— 列表顺序与行级 diff 的
      // 共享预算因此仍**完全确定**（与并发前逐条一致，测试可逐字对账）。
      for (let index = 0; index < previewFiles.length; index += 1) {
        const file = previewFiles[index] as RollbackWorkspaceFile
        const outcome: PreviewScanResult = scans[index] ?? { kind: 'unavailable' }
        if (outcome.kind === 'missing') {
          // **只有 ENOENT** 才算「当前确实不存在」⇒ 回退会重新创建它
          missing += 1
          changedFiles.push({
            path: file.path, status: 'create',
            ...(await this.previewFileCounts(file, null, 'create', diffBudget)),
          })
          continue
        }
        if (outcome.kind === 'unavailable') {
          // 存在性未知（EACCES 等）：**不得**报成 create +N/-0，也不给行数 —— 只说「会被尝试写入」。
          // 计入 different 的理由：回退一定会尝试写它（restoreWorkspace 里「已一致」判定失败即视为需要写），
          // 这样 overwrite = 已一致 + different + missing 的算术仍然成立。
          different += 1
          const foreignMissing = foreignWriterOf(file.path)
          changedFiles.push({
            path: file.path, status: 'overwrite',
            ...(foreignMissing === undefined ? {} : { foreign: true, foreignSessionId: foreignMissing.sessionId, foreignAt: foreignMissing.at }),
            ...previewCountsUnavailable(),
          })
          continue
        }
        // 身份快路径已证明「与记录一致」⇒ 一个字段都不改（内容一致的文件不列进列表）
        if (outcome.unchanged) continue
        const { size, regular } = outcome
        const sizeMatches = regular && size === file.bytes
        const withinCaps = file.bytes <= this.deps.previewDiffMaxFileBytes && size <= this.deps.previewDiffMaxFileBytes
        let current: Uint8Array | null = null
        // 读当前内容的两个理由：① 大小一致时必须比 hash（判「内容真的变了吗」）；
        // ② 大小不一致时也得读一次才能给行级统计（超限的大文件不白读）。
        if (regular && (sizeMatches || withinCaps)) {
          try {
            current = await this.deps.readFileBytes(file.path)
          } catch {
            current = null
          }
        }
        if (sizeMatches && current !== null && sha256Hex(current) === file.sha256) continue
        // **合并判定与执行同口径**（2026-10-17 修）：预览必须说清「这次到底会写成什么」。
        // 之前预览只按「覆盖回记录版本」算差异，而执行端会先做三方合并 ⇒ 预览把对方后来的行
        // 也算成「会被删掉」，用户据此以为会丢别人的改动（真机：两行描述都显示要删，实际只删 A 那行）。
        const decision = await (async (): Promise<{ mode: 'overwrite' | 'merged' | 'skip' | 'unchanged'; bytes?: Uint8Array; reason?: string }> => {
          if (current === null || previewIsolationSessionId === null) return { mode: 'overwrite' }
          let base = previewBaseCache.get(pathKey(file.path))
          if (base === undefined) {
            base = await this.deps.rewind.baseFor(file.path, wsTrack.capturedAt, previewIsolationSessionId)
            previewBaseCache.set(pathKey(file.path), base)
          }
          const evidence: ForeignEvidence = {
            provenance: await this.deps.rewind.provenanceOf(file.path, wsTrack.capturedAt, previewIsolationSessionId),
            // 「别人的回合点里没有它」只在**拿不到祖先**时才问（有祖先就不必再读一遍台账）
            absentAtForeignPoint: base === null
              && await this.deps.rewind.absentAtForeignPointOf(file.path, wsTrack.capturedAt, previewIsolationSessionId),
          }
          const outcome = await this.deps.rewind.mergeForeignRecord(file, base, evidence)
          if (outcome.kind === 'write') return { mode: 'merged', bytes: outcome.bytes }
          if (outcome.kind === 'unchanged') return { mode: 'unchanged' }
          if (outcome.kind === 'blocked') return { mode: 'skip', reason: outcome.reason }
          return { mode: 'overwrite' }
        })()
        // 合并结论是「保持现状」⇒ 它不会被改动，不该出现在「会被改动」的清单里
        if (decision.mode === 'unchanged') continue
        different += 1
        const foreignWriter = foreignWriterOf(file.path)
        changedFiles.push({
          path: file.path, status: 'overwrite',
          ...(foreignWriter === undefined ? {} : { foreign: true, foreignSessionId: foreignWriter.sessionId, foreignAt: foreignWriter.at }),
          ...(decision.mode === 'skip'
            ? { skipped: true, mergeReason: decision.reason, ...previewCountsUnavailable() }
            : decision.mode === 'merged' && decision.bytes !== undefined && current !== null
              ? await this.previewMergeCounts(decision.bytes, current, diffBudget)
              : await this.previewFileCounts(file, current, 'overwrite', diffBudget)),
        })
      }
      const sink: ChunkWalkSink = { skipped: [], excludedDirs: [], ignoredDirs: [], ignoredDirCount: 0, unreadableDirs: [], skippedCount: 0, skippedTruncated: false }
      // 删除集与执行阶段**同一份**（planCreatedRemovals）：预览说会删的，就是真的会删的
      const plan = await this.deps.rewind.planCreatedRemovals(wsPayload, sink)
      workspace.overwrite = wsPayload.files.length
      workspace.different = different
      workspace.missing = missing
      workspace.createdAfter = plan.all.length
      workspace.files = changedFiles
      workspace.leftovers = plan.all.slice(0, ROLLBACK_LEFTOVER_LIST_LIMIT)
      workspace.leftoversTruncated = plan.truncated
      // **全量**清单（不再切 20 条）：预览列出的就是会删的 —— 逐条与执行阶段同一份规划。
      // 超 ROLLBACK_MAX_CREATED_REMOVALS 时执行端**整套拒绝**（一条都不删）⇒ 这里如实给空集，
      // 「预览说会删的 = 实际删的」这条不变式在任何输入下都成立（那时回退以 created-removals-limit 失败）。
      const overRemovalLimit = plan.paths.length > ROLLBACK_MAX_CREATED_REMOVALS
      workspace.removals = overRemovalLimit ? [] : plan.paths
      workspace.removalsCount = workspace.removals.length
      // 遍历被截断（该分块还有没列出的路径）时清单才可能不完整；实践中它蕴含捕获也被截断
      // （⇒ 删除已整体拒绝、paths 为空），故这里只作事实回传。
      workspace.removalsTruncated = !overRemovalLimit && plan.truncated
      workspace.createdSkipped = plan.skipped.slice(0, ROLLBACK_LEFTOVER_LIST_LIMIT)
      workspace.createdSkippedCount = plan.skipped.length
      workspace.createdSkippedTruncated = plan.truncated || plan.skipped.length > ROLLBACK_LEFTOVER_LIST_LIMIT
      workspace.createdRefusedReason = plan.refused
      for (const warning of plan.warnings) warnings.push(warning)
      // 捕获期的跳过计数与截断标记如实回传（列表被记录上限截断时 skippedCount 仍是真实总数）
      workspace.skippedCount = wsPayload.skippedCount
      workspace.truncated = wsPayload.truncated
      // 冲突 / 无法安全撤销 / 落点无人认领 —— **预览逐条列出**，不是静默略过（任务要求：
      // 「回退前显示预计撤销的修改、保留的后续修改及潜在冲突」）。三者与执行阶段**同源**：
      // 都来自同一份 mergeForeignRecord 的 blocked 原因，写进逐文件的 mergeReason。
      const blockedFiles = changedFiles.filter((item) => item.skipped === true)
      workspace.conflictCount = blockedFiles.filter((item) => item.mergeReason === 'conflict').length
      workspace.conflictPaths = blockedFiles
        .filter((item) => item.mergeReason === 'conflict')
        .map((item) => item.path)
        .slice(0, ROLLBACK_LEFTOVER_LIST_LIMIT)
      workspace.externalCount = blockedFiles.filter((item) => item.mergeReason === 'external-edits').length
      workspace.unavailableCount = blockedFiles.length - workspace.conflictCount - workspace.externalCount
      workspaceRestorable = wsPayload.files.length > 0
    }

    // 会话态
    const sessionTrack = record.session
    const sessionPayload = sessionTrack.payload
    let sessionRestorable = false
    if (!sessionTrack.ok || sessionPayload === null) {
      session.reasonCode = sessionTrack.reasonCode ?? 'capture-failed'
    } else {
      session.from = sessionPayload.boundarySeq
      session.to = sessionPayload.boundaryEndSeq
      session.turns = sessionPayload.turnSeq
      session.cursorSeq = sessionPayload.cursorSeq
      session.cursorTargetBytes = sessionPayload.cursorBytes
      if (sessionPayload.logPath !== null) {
        try {
          const stat = await fs.stat(sessionPayload.logPath)
          session.cursorNowBytes = stat.size
          session.active = this.deps.sessionQuiescentMs > 0 && this.deps.nowFn() - stat.mtimeMs < this.deps.sessionQuiescentMs
        } catch {
          session.cursorNowBytes = null
        }
      }
      if (sessionPayload.sessionId === null) session.reasonCode = 'session-missing'
      else if (sessionPayload.boundarySeq === null) session.reasonCode = 'no-boundary'
      else {
        sessionRestorable = true
        session.reasonCode = null
      }
    }

    session.restorable = sessionRestorable
    // 两个准入门**互相独立**（t22 口径，三处收敛为同一份说法）：
    //   canRemove  = 用户能不能删 —— 排除 guard（救援点是自动产物，删了就丢了「回到回退前」的路径）
    //   canRestore = 能不能作回退目标 —— **不**排除 guard，且与 rewind() 的准入逐条对应：
    //                rewind 只拒 protected / incomplete（+ 存储不可用 / 记录不存在 / 空 segments），
    //                所以这里就是「!protected && !incomplete && 至少一个段可恢复」。
    const canRemove = !record.protected && record.kind !== 'guard'
    const canRestore = !record.protected && !record.incomplete && (workspaceRestorable || sessionRestorable)
    return {
      ok: true, code: 'ok', id,
      point: this.deps.summarizeRollbackPoint(record),
      workspace, session,
      canRestore, canRemove,
      storage, guidance: [], warnings,
    }
  }

  /* ------------------------------------------------- 单文件前后对照（只读） */

  /**
   * 只读：单个回滚点里**一个记录在案的文件**的逐行前后对照（零写入、不拍 guard、不写字节）。
   *
   * 收窄（安全不变量）：路径必须**逐字命中**记录里的 workspace.files ——
   * 绝不把这条端点做成「任意路径读取器」；未命中 ⇒ file-not-recorded，**一个字节都不读**。
   * 二进制 / 单侧超限 / 对象仓读不出 / 当前读不出都返回结构化 reason（hunks 恒为空数组），
   * 既不抛错，也不把「不知道」谎报成「没有差异」。
   */
  async fileDiff(id: string, filePath: string): Promise<RollbackFileDiffResult> {
    const emptySide = (): RollbackFileDiffSide => ({
      exists: false, bytes: 0, lines: null, binary: false, oversized: false, unreadable: false,
    })
    const base: RollbackFileDiffResult = {
      ok: false, code: 'invalid-input', id, path: filePath, status: 'overwrite',
      before: emptySide(), after: emptySide(),
      hunks: [], added: 0, removed: 0, identical: false, degraded: false,
      limits: ROLLBACK_FILE_DIFF_LIMITS,
    }
    const storage = await this.deps.storageStatus()
    if (!storage.available) return { ...base, code: 'storage-unavailable', detail: storage.detail }
    if (filePath === '') return { ...base, detail: 'empty-path' }
    const ledger = await this.deps.readManifest()
    const entry = ledger.entries.find((r) => r.id === id)
    if (entry === undefined) return { ...base, code: 'record-not-found' }
    const resolved = await this.deps.readFullRecord(entry.id)
    if (resolved.record === undefined) {
      // 引用解析失败：**如实失败**（RollbackFileDiffResult 没有 warnings 槽位，用 detail 说清楚）
      return { ...base, code: 'record-incomplete', detail: resolved.error ?? 'record-incomplete' }
    }
    const record = resolved.record
    const payload = record.workspace.payload
    if (!record.workspace.ok || payload === null) {
      const detail = record.workspace.reasonDetail
      return detail === null ? { ...base, code: 'capture-failed' } : { ...base, code: 'capture-failed', detail }
    }
    const key = pathKey(filePath)
    const file = payload.files.find((entry) => pathKey(entry.path) === key)
    if (file === undefined) return { ...base, code: 'file-not-recorded', detail: filePath }

    // 快照一侧（回退后的样子）：超限**不读进内存**（与捕获期 / 预览行数统计同一口径）
    const snapshotOversized = file.bytes > this.deps.previewDiffMaxFileBytes
    let snapshot: Uint8Array | null = null
    if (!snapshotOversized) {
      try {
        snapshot = await this.deps.readObject(file.object)
      } catch {
        snapshot = null
      }
    }
    // 当前一侧（现在的样子）：**只有 ENOENT** 才算「不存在 ⇒ 回退会新建它」
    let current: Uint8Array | null = null
    let currentExists = false
    let currentBytes = 0
    let currentOversized = false
    let currentUnreadable = false
    try {
      const stat = await fs.stat(file.path)
      currentExists = true
      currentBytes = stat.size
      if (!stat.isFile()) currentUnreadable = true
      else if (stat.size > this.deps.previewDiffMaxFileBytes) currentOversized = true
      else current = await fs.readFile(file.path)
    } catch (error) {
      if (classifyPreviewStatFailure(error) === 'missing') currentExists = false
      else currentUnreadable = true
    }

    // **合并判定与执行同口径**（2026-10-17 修）：「回退后」一侧必须显示这次**真正会写进去**的内容。
    // 以前它恒定显示记录里的原文（= 整文件覆盖的样子），于是预览列表写着「+0 −2」，点开「查看差异」
    // 却还是「−1,4 +1,1」—— 同一件事两个说法（真机 2026-10-17 用户当场发现）。
    let mergedAfter: Uint8Array | null = null
    /** true 只表示「after 侧真的是合并算出来的」——「不会改动」时 after 也是现状，但不算合并 */
    let mergedFlag = false
    let mergeSkippedReason: string | null = null
    const isolationSessionId = typeof record.sessionId === 'string' && record.sessionId !== '' ? record.sessionId : null
    if (current !== null && snapshot !== null && isolationSessionId !== null) {
      const base = await this.deps.rewind.baseFor(file.path, record.workspace.capturedAt, isolationSessionId)
      const evidence: ForeignEvidence = {
        provenance: await this.deps.rewind.provenanceOf(file.path, record.workspace.capturedAt, isolationSessionId),
        absentAtForeignPoint: base === null
          && await this.deps.rewind.absentAtForeignPointOf(file.path, record.workspace.capturedAt, isolationSessionId),
      }
      if (base !== null || evidence.provenance !== 'unknown' || evidence.absentAtForeignPoint) {
        const outcome = await this.deps.rewind.mergeForeignRecord(file, base, evidence)
        if (outcome.kind === 'write') {
          mergedAfter = outcome.bytes
          mergedFlag = true
        }
        // 合并结论 = 保持现状 ⇒ 「回退后」就是当前内容（该文件根本不会被写）
        else if (outcome.kind === 'unchanged') mergedAfter = current
        else if (outcome.kind === 'blocked') {
          // 冲突 / 无法安全合并 ⇒ 这次**不会写**它：「回退后」就是现状（两侧相同），
          // 界面据此说「不会改动」，绝不显示成「会被覆盖成记录原文」。
          mergeSkippedReason = outcome.reason
          mergedAfter = current
        }
      }
    }
    /** 回退后一侧的字节：合并结果优先，其次才是记录里的原文 */
    const afterBytes: Uint8Array | null = mergedAfter ?? snapshot
    const before: RollbackFileDiffSide = {
      exists: currentExists, bytes: currentBytes, lines: null,
      binary: false, oversized: currentOversized, unreadable: currentUnreadable,
    }
    if (current !== null) {
      before.binary = looksBinary(current)
      before.lines = before.binary ? null : splitDiffLines(DIFF_TEXT_DECODER.decode(current)).length
    }
    const after: RollbackFileDiffSide = {
      exists: afterBytes !== null, bytes: afterBytes?.byteLength ?? file.bytes, lines: null,
      binary: false, oversized: snapshotOversized,
      unreadable: afterBytes === null && !snapshotOversized,
    }
    if (afterBytes !== null) {
      after.binary = looksBinary(afterBytes)
      after.lines = after.binary ? null : splitDiffLines(DIFF_TEXT_DECODER.decode(afterBytes)).length
    }
    const view: RollbackFileDiffResult = {
      ...base, ok: true, code: 'ok', path: file.path,
      status: currentExists ? 'overwrite' : 'create', before, after,
      ...(mergedFlag ? { merged: true } : {}),
      ...(mergeSkippedReason === null ? {} : { mergeSkipped: true, mergeReason: mergeSkippedReason }),
    }
    // 结构性不可比对：逐条给出原因（有原因 ⇒ hunks 恒为空，绝不给半截差异）
    if (snapshotOversized) return { ...view, reason: 'too-large' }
    if (snapshot === null) return { ...view, reason: 'missing-blob' }
    if (currentUnreadable) return { ...view, reason: 'unreadable' }
    if (currentOversized) return { ...view, reason: 'too-large' }
    if (before.binary || after.binary) return { ...view, reason: 'binary' }
    const result = diffLines(
      current === null ? '' : DIFF_TEXT_DECODER.decode(current),
      afterBytes === null ? '' : DIFF_TEXT_DECODER.decode(afterBytes),
      { context: ROLLBACK_FILE_DIFF_LIMITS.context, maxD: ROLLBACK_FILE_DIFF_LIMITS.maxD },
    )
    return {
      ...view,
      hunks: result.hunks, added: result.added, removed: result.removed,
      identical: result.identical, degraded: result.degraded,
    }
  }

  /* -------------------------------------------------------------- 回退 */

}
