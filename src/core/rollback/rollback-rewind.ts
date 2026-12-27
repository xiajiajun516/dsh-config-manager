/**
 * 回滚点回退执行器（rewind / restoreWorkspace / restoreSession / 跨会话合并 / 中断恢复）。
 *
 * 从 `rollback-point.ts` 拆出，保持单向依赖（不 import `rollback-point.ts`）。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { sha256Hex } from '../../utils/hashing.ts'
import type { RollbackWriteAttributionPort } from '../rollback-attribution.ts'
import { mergeThreeWay } from '../rollback-merge.ts'
import { decodeTextBytes, encodeTextBytes } from '../text-fidelity.ts'
import { errorDetail, UndoStager } from './rollback-undo-stager.ts'
import type { RollbackLedgerManifestEntry } from '../rollback-ledger.ts'
import { loadIgnoreRules, type IgnoreRules } from '../rollback-ignore-rules.ts'
import type { RollbackActivityPort } from './rollback-auto-tracker.ts'
import { isInsidePath, type ChunkWalkSink, type RollbackFileStat } from './rollback-capture.ts'
import { pathKey, win32Fold } from './rollback-retention.ts'
import type {
  RollbackCode,
  RollbackGuidance,
  RollbackGuardPolicy,
  RollbackMode,
  RollbackOutcome,
  RollbackPathIndex,
  RollbackPointRecord,
  RollbackSessionPayload,
  RollbackStateKind,
  RollbackTrack,
  RollbackWorkspaceFile,
  RollbackWorkspacePayload,
} from '../rollback-types.ts'

export const ROLLBACK_MAX_CREATED_REMOVALS = 5000
export const ROLLBACK_DETAIL_LIMIT = 50
export const ROLLBACK_REWIND_ORDER = ['workspace', 'session'] as const
export const ROLLBACK_LEFTOVER_LIST_LIMIT = 20

export function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false
  return true
}

export function hasNulByte(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192)
  for (let i = 0; i < head.length; i += 1) if (head[i] === 0) return true
  return false
}

export function latin1Of(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1')
}

export function uniqueStates(states: readonly RollbackStateKind[]): RollbackStateKind[] {
  const out: RollbackStateKind[] = []
  for (const state of states) if (!out.includes(state)) out.push(state)
  return out
}

export function pushDetail(list: string[], line: string): void {
  if (list.length < ROLLBACK_DETAIL_LIMIT) list.push(line)
}

export type MergeBlockReason =
  | 'conflict' | 'no-base' | 'ambiguous' | 'binary' | 'non-utf8' | 'degraded'
  | 'theirs-missing' | 'theirs-unreadable' | 'ours-unreadable'
  | 'unclaimed'

export type WriteProvenance = 'target' | 'foreign' | 'unclaimed' | 'unknown'

export interface ForeignEvidence {
  provenance: WriteProvenance
  absentAtForeignPoint: boolean
}

export interface CreatedRemovalPlan {
  all: string[]
  paths: string[]
  skipped: string[]
  truncated: boolean
  refused: 'capture-incomplete' | null
  warnings: RollbackGuidance[]
}

export interface RewindDraft {
  outcome: RollbackOutcome
  code: RollbackCode
  detail?: string
  id: string
  segments?: RollbackSegmentResult[]
  skippedSegments?: RollbackStateKind[]
  guardPointId?: string
  childSessionId?: string
  storage: any
  guidance?: RollbackGuidance[]
  warnings?: RollbackGuidance[]
}

export type RollbackRewindResult = any
export type RollbackRewindInput = any
export type RollbackSegmentResult = any

export interface RollbackRewindDeps {
  root: string
  dataDir: string
  maxFileBytes: number
  sessionQuiescentMs: number
  guardPolicy: RollbackGuardPolicy
  rewindBudgetMs: number
  captureConcurrency: number
  attribution: RollbackWriteAttributionPort | undefined
  activity: RollbackActivityPort | undefined
  forkSeam: ((input: { sessionId: string; boundarySeq: number }) => Promise<any>) | undefined
  stamp: () => number
  warn: (line: string) => void
  writeFile: (target: string, bytes: Uint8Array) => Promise<void>
  openUndoStager: () => Promise<UndoStager | null>
  storageStatus: () => Promise<any>
  readManifest: () => Promise<{ entries: RollbackLedgerManifestEntry[]; error?: string }>
  readFullRecord: (id: string) => Promise<{ record?: RollbackPointRecord; error?: string }>
  capturePoint: (input: any) => Promise<any>
  readObject: (sha: string) => Promise<Uint8Array>
  readPathIndex: (index: RollbackPathIndex) => Promise<string[]>
  listChunkFiles: (
    chunk: string,
    sink: ChunkWalkSink,
    limit: number,
    collect?: string[],
    ignore?: IgnoreRules,
    shouldStop?: () => boolean,
  ) => Promise<{ files: string[]; truncated: boolean; walkAborted: boolean; unwalkedDirs: string[] } | null>
  fileStatOf: (target: string) => Promise<RollbackFileStat>
  unchangedByIdentity: (file: RollbackWorkspaceFile, identity: string | null) => Promise<boolean>
  readFileBytes: (target: string) => Promise<Uint8Array>
  emptyTrack: <TPayload = never>(kind: RollbackStateKind, capturedAt: number, code: RollbackCode, detail: string | null) => RollbackTrack<TPayload>
  statesForMode: (mode: RollbackMode | undefined) => RollbackStateKind[]
}

export class RollbackRewindService {
  private readonly deps: RollbackRewindDeps

  constructor(deps: RollbackRewindDeps) {
    this.deps = deps
  }

  createdRefusalWarnings(payload: RollbackWorkspacePayload): RollbackGuidance[] {
    const out: RollbackGuidance[] = []
    if (payload.ignoreIncomplete === true) {
      out.push({ code: 'rollback.warn.createdRefused', detail: 'ignore-dirs' })
      return out
    }
    if (payload.walkIncomplete === true) {
      out.push({ code: 'rollback.warn.createdRefused', detail: 'walk-incomplete' })
      return out
    }
    if (payload.skippedTruncated && (payload.pathIndex === null || payload.pathIndex === undefined)) {
      out.push({ code: 'rollback.warn.createdRefused', detail: 'path-index-missing' })
      return out
    }
    if (payload.unreadableDirs.length > 0) {
      out.push({ code: 'rollback.warn.createdRefused', detail: 'unreadable-dirs' })
      return out
    }
    return out
  }


  trackWarnings(record: RollbackPointRecord): RollbackGuidance[] {
    const out: RollbackGuidance[] = []
    for (const track of [record.workspace, record.session]) {
      if (!track.ok) {
        out.push({ code: 'rollback.warn.trackMissing', detail: track.kind + ' ' + String(track.reasonCode ?? '') })
        continue
      }
      if (track.degraded && track.reasonCode !== null) {
        out.push({ code: 'rollback.warn.trackDegraded', detail: track.kind + ' ' + track.reasonCode })
      }
    }
    if (record.protected) out.push({ code: 'rollback.warn.protected', detail: record.id })
    return out
  }

  /**
   * 「证明为留点之后新建」的完整规划 —— 预览（`preview`）与执行（`restoreWorkspace`）**共用这一份**。
   *
   * 为什么必须只有一份：旧实现两处各算一次删除口径 —— 预览用只按「未记录 + 在 chunks 内」
   * 过滤、且只取前 `ROLLBACK_LEFTOVER_LIST_LIMIT` 条、**不过滤拒删项**的清单；执行用
   * 「全量 + 过安全判据」的清单。于是预览里混进**永远不会删**的 `.git` 路径，又漏掉第 21 条
   * 之后**真的会删**的路径 —— 跳过的回合越多，两个集合差得越远（用户 2026-10-12 实测：
   * 预览列 20 条 = 3 条 .git（不会删）+ 17 条会删；实际删 25 条 ⇒ 8 条会删的没被列出）。
   *
   * 三条判据都在这里一次算清（预览与执行逐条同源）：
   *  ① **证明**（方向 A+B）：候选 = 当前存在、在分块内、且不在证明名单里的路径 —— 证明名单 =
   *     `files` ∪ `skipped` ∪ `unreadableFiles` ∪ `excludedDirs` ∪ **路径索引**（`payload.pathIndex`，
   *     捕获时走查过的全部路径）。证明名单**不完整时一条都不删**（只有两种情形：名单被记录上限截断
   *     而索引缺失/读不出、有读不出的目录 —— 目录内容在留点时刻未知，索引也补不上）。
   *     **「预算截断」本身不再拒删**：预算挡下的既有文件都在 `skipped` 或路径索引里 ⇒ 它们照样不是候选；
   *     旧口径拿它整体放弃删除，于是大工作区里中间回合新建的文件一条都删不掉（用户 2026-10-12 真机）。
   *  ② 路径判据 {@link createdRemovalRefusal}（分块外 / 数据区 / `.git` / `node_modules` / 非绝对路径）；
   *  ③ 单文件上限（先 `stat` 判大小；读不出大小且非 ENOENT 一律拒删 ——「不知道多大」≠「可以删」）。
   */
  async planCreatedRemovals(
    payload: RollbackWorkspacePayload,
    sink: ChunkWalkSink,
  ): Promise<CreatedRemovalPlan> {
    // 证明名单：捕获时**存在过**的路径（能证明的都在这里）
    const proof = new Set<string>()
    for (const file of payload.files) proof.add(pathKey(file.path))
    for (const entry of payload.skipped) proof.add(pathKey(entry.path))
    for (const entry of payload.unreadableFiles) proof.add(pathKey(entry.path))
    for (const entry of payload.excludedDirs) proof.add(pathKey(entry.path))
    for (const entry of payload.ignoredDirs ?? []) proof.add(pathKey(entry.path))
    let refused: CreatedRemovalPlan['refused'] = null
    // 路径索引**存在即并入**证明名单：写入条件已从「跳过名单被截断」推广为「覆盖自检不完整」
    // （读到一半被预算打断也会写索引）—— 这里只看 skippedTruncated 会漏读索引 ⇒ 把老文件当新建删掉。
    const index = payload.pathIndex ?? null
    if (index !== null) {
      try {
        for (const item of await this.deps.readPathIndex(index)) proof.add(pathKey(item))
      } catch (error) {
        this.deps.warn('rollback path index unreadable: ' + errorDetail(error))
        refused = 'capture-incomplete'
      }
    } else if (payload.skippedTruncated) {
      // 逐条跳过名单被记录上限截断、又没有索引 ⇒ 「未记录」≠「留点之后新建」，证明不了
      refused = 'capture-incomplete'
    }
    // —— 分子树拒删范围 ——
    // 忽略目录 / 读不出的目录 / 走查没进去的子树：这三类的共同点是「其下内容在留点时刻未知」，
    // 但它们**各自只影响自己那棵子树**。旧口径一律全局拒删，代价是「忽略一个 outputs/ 就让整个
    // 工作区的新建文件一条都不删」；现在只拒这几棵子树，范围之外由证明名单照常判。
    // 走查中断且拿不到精确子树列表（老台账 / 栈被截断）时才退回全局。
    // 范围**说得清**才敢分子树拒删：忽略目录的逐条列表可能被记录上限截断（ignoredDirCount 是恒增
    // 计数），走查中断也可能拿不到子树列表（老台账 / 栈太深）。任一「说不清」⇒ 退回全局拒删。
    const ignoredKnown = (payload.ignoredDirs ?? []).length >= (payload.ignoredDirCount ?? 0)
    const unwalkedKnown = (payload.unwalkedDirs ?? []).length > 0 || payload.walkIncomplete !== true
    const scopesKnown = ignoredKnown && unwalkedKnown
    const refusalScopes: string[] = scopesKnown
      ? [
        ...(payload.ignoredDirs ?? []).map((entry) => entry.path),
        ...payload.unreadableDirs,
        ...(payload.unwalkedDirs ?? []),
      ]
      : []
    if (refused === null && !scopesKnown) {
      // 证明名单不完整、且**说不出**不完整的确切范围 ⇒ 整个工作区一条都不删（安全方向）
      refused = 'capture-incomplete'
    }
    const chunks = payload.chunks
    // 走查上限 = 全树：候选的**准入**由证明名单负责，条数上限不再是安全阀
    //（旧上限 maxFiles*4 会在巨型工作区里静默漏掉真正的新建文件 —— 那是「删一半」，不是 fail-closed）
    const limit = Number.MAX_SAFE_INTEGER
    // **时间预算**：回退期的走查同样不能无限跑（分块 = 会话 cwd，家目录 / 大仓库会走很久，
    // 而捕获侧早就有 30 s 预算 —— 只修一侧等于把 OOM 形态从留点搬到了回退）。
    // 中断只会让候选**变少**（安全方向），但必须如实置 truncated（绝不静默漏删、也不谎报完整）。
    const deadline = this.deps.stamp() + this.deps.rewindBudgetMs
    const outOfBudget = (): boolean => this.deps.stamp() >= deadline
    const candidates: string[] = []
    let truncated = false
    for (const chunk of chunks) {
      if (!path.isAbsolute(chunk)) continue
      if (outOfBudget()) { truncated = true; break }
      const listed = await this.deps.listChunkFiles(path.resolve(chunk), sink, limit, undefined, await loadIgnoreRules(path.resolve(chunk)), outOfBudget)
      if (listed === null) continue
      if (listed.truncated) truncated = true
      for (const file of listed.files) {
        if (outOfBudget()) { truncated = true; break }
        if (proof.has(pathKey(file))) continue
        candidates.push(file)
      }
    }
    // 警告只在**全局拒绝**时给：分子树拒绝由 createdSkipped 逐条说明（那句「本次不删除任何
    // 『留点后新建』的路径」在分子树拒绝下是假话 —— 文案诚实要求按真实范围分派）。
    const refusalWarnings = refused === null ? [] : this.createdRefusalWarnings(payload)
    const all: string[] = []
    const paths: string[] = []
    const skipped: string[] = []
    for (const file of candidates) {
      all.push(file)
      // 拒删的也留在「未记录」清单里（如实报告），但绝不进删除集合
      // 分子树拒删（忽略目录 / 读不出的目录 / 没走查到的子树）：只拒这几棵子树里的候选
      if (refusalScopes.length > 0 && refusalScopes.some((dir) => isInsidePath(file, dir))) {
        skipped.push(file)
        continue
      }
      if (this.createdRemovalRefusal(file, chunks) !== null) { skipped.push(file); continue }
      let stat
      try {
        stat = await fs.stat(file)
      } catch (error) {
        // 遍历之后文件已经消失（ENOENT）：它既不是「未记录的内容」也不是「要删的」—— 两边都拿掉
        if ((error as { code?: unknown }).code === 'ENOENT') { all.pop(); continue }
        skipped.push(file)
        continue
      }
      if (!stat.isFile() || stat.size > this.deps.maxFileBytes) { skipped.push(file); continue }
      paths.push(file)
    }
    return {
      all,
      paths: refused === null ? paths : [],
      skipped: refused === null ? skipped : [...skipped, ...paths],
      truncated,
      refused,
      warnings: refusalWarnings,
    }
  }

  /**
   * E1：一个**执行过但无事可做**的段。T10 起按原因分成两个码（界面据此说两句不同的话，
   * **不靠 detail 分派**）：
   * - `'nothing-to-restore'`：记录了条目、但全部已与快照一致（工作区已与该点一致）；
   * - `'no-recorded-files'`：该态**没有记录任何文件**（例如捕获时分块不可用 / 空分块）。
   *
   * status 用 'restored' 而不是 'skipped' —— 它不是「没执行」，而是「执行了、0 变更」（restored=0）；
   * 于是 rewind 能靠它把「无事可做」与「真失败」分开（见 rewind 的 allNoop）。两者都不是错误。
   */

  noopSegment(
    state: RollbackStateKind,
    reasonCode: 'nothing-to-restore' | 'no-recorded-files',
    detail: string,
  ): RollbackSegmentResult {
    return {
      state, status: 'restored', reasonCode, detail: [detail],
      restored: 0, failed: 0, leftovers: [], leftoversTruncated: false,
    }
  }

  /**
   * E1：单个「会被改动的文件」的行级统计 —— 方向**只有一侧**，别读反：
   * **current → snapshot**（=「这次回退会给该文件新增/删除多少行」），与 `RollbackPreviewFile`
   * 的 `added` / `removed` 字段注释同一口径：
   *  · `added`   = 快照里有、当前**没有**的行 ⇒ 回退会**加进去**的行数；
   *  · `removed` = 当前有、快照里**没有**的行 ⇒ 回退会**删掉**的行数。
   * 对应到实现：`lineDiffCounts(before, after)` 的 **`after` 是快照（回退目标）**、`before` 是当前文件。
   *
   * 任何一条超限、读不出、非文本 ⇒ 返回 null 数字 + truncated（调用方照给 status，但**不给数字**）。
   * `budget` 是**单张预览**共享的累计预算（字节 + 步数），跨条目生效。
   */

  private result(partial: RewindDraft): RollbackRewindResult {
    const out: RollbackRewindResult = {
      ok: partial.outcome === 'restored',
      outcome: partial.outcome,
      code: partial.code,
      id: partial.id,
      segments: partial.segments ?? [],
      skippedSegments: partial.skippedSegments ?? [],
      storage: partial.storage,
      guidance: partial.guidance ?? [],
      warnings: partial.warnings ?? [],
    }
    if (partial.detail !== undefined) out.detail = partial.detail
    if (partial.guardPointId !== undefined) out.guardPointId = partial.guardPointId
    if (partial.childSessionId !== undefined) out.childSessionId = partial.childSessionId
    return out
  }

  private emptySegment(state: RollbackStateKind, code: RollbackCode, detail: string): RollbackSegmentResult {
    return { state, status: 'skipped', reasonCode: code, detail: [detail], restored: 0, failed: 0, leftovers: [], leftoversTruncated: false }
  }

  async rewind(input: RollbackRewindInput): Promise<RollbackRewindResult> {
    const warnings: RollbackGuidance[] = []
    const storage = await this.deps.storageStatus()
    if (!storage.available) {
      return this.result({ outcome: 'failed', code: 'storage-unavailable', detail: storage.detail, id: input.id, storage, guidance: storage.guidance })
    }
    const ledger = await this.deps.readManifest()
    if (ledger.error !== undefined) warnings.push({ code: 'rollback.warn.ledgerUnreadable', detail: ledger.error })
    const entry = ledger.entries.find((r) => r.id === input.id)
    if (entry === undefined) {
      return this.result({ outcome: 'failed', code: 'record-not-found', id: input.id, storage, warnings })
    }
    const resolved = await this.deps.readFullRecord(entry.id)
    if (resolved.record === undefined) {
      // 记录读不完整（载荷缺失 / 哈希不符 / 形状不符）：**零写入**失败，绝不拿半个记录去回退
      const detail = resolved.error ?? 'record-incomplete'
      warnings.push({ code: 'rollback.warn.ledgerUnreadable', detail })
      return this.result({ outcome: 'failed', code: 'record-incomplete', detail, id: input.id, storage, warnings })
    }
    const record = resolved.record
    // 门 1（fail-closed 确认门）：必须恰好 true
    if (input.userConfirmed !== true) {
      return this.result({ outcome: 'denied', code: 'confirmation-required', detail: 'userConfirmed!==true', id: input.id, storage, warnings })
    }
    // 门 2：保护点不可回退。**注意：guard 不在此列**（t22 口径）—— 救援点允许作为回退目标，
    // 它是「回到回退前」的唯一路径；这里与 preview().canRestore 是同一份判定（逐条一致）。
    if (record.protected) {
      return this.result({ outcome: 'denied', code: 'protected-point', detail: record.id, id: input.id, storage, warnings })
    }
    // 门 3：两态不全的记录缺省拒绝（allowPartial 才放行）
    if (record.incomplete && input.allowPartial !== true) {
      return this.result({ outcome: 'denied', code: 'record-incomplete', id: input.id, storage, warnings })
    }
    const requested = input.segments !== undefined
      ? uniqueStates(input.segments)
      : this.deps.statesForMode(input.mode)
    if (requested.length === 0) {
      return this.result({ outcome: 'denied', code: 'invalid-input', detail: 'segments empty', id: input.id, storage, warnings })
    }
    // S5：恢复前自动留救援点（guard）
    const guardPolicy = input.guardPolicy ?? this.deps.guardPolicy
    let guardPointId: string | undefined
    if (guardPolicy !== 'off') {
      const sessionPayload = record.session.payload
      const wsPayload = record.workspace.payload
      const guard = await this.deps.capturePoint({
        kind: 'guard',
        chunks: wsPayload?.chunks ?? [],
        note: 'pre-rewind guard for ' + record.id,
        sessionId: sessionPayload?.sessionId ?? record.sessionId,
        sessionLogPath: sessionPayload?.logPath ?? null,
        cursorSeq: sessionPayload?.cursorSeq ?? null,
        turnSeq: sessionPayload?.turnSeq ?? null,
        boundarySeq: sessionPayload?.boundarySeq ?? null,
        boundaryEndSeq: sessionPayload?.boundaryEndSeq ?? null,
        unitId: record.unitId,
      })
      // T10：成败判据 = **appendRecord 真的成功**（guard.ok），而不是「拿到了内存 record」。
      // 留不下救援点就是 S5 的硬门：require 档**整体中止、零写入、不返回 childSessionId**；
      // warn 档按既有策略只告警继续，但同样**不报** guardPointId（绝不报幽灵点）。
      if (guard.ok === true && guard.point !== undefined && (guardPolicy !== 'require' || !guard.point.incomplete)) {
        guardPointId = guard.point.id
      } else {
        const detail = guard.detail ?? guard.code
        if (guardPolicy === 'require') {
          return this.result({ outcome: 'failed', code: 'guard-failed', detail, id: input.id, storage, warnings })
        }
        warnings.push({ code: 'rollback.warn.guardFailed', detail })
      }
    }
    // 段：工作区失败即中止后面的段
    const segments: RollbackSegmentResult[] = []
    const skippedSegments: RollbackStateKind[] = []
    let aborted = false
    let childSessionId: string | undefined
    for (const state of ROLLBACK_REWIND_ORDER) {
      if (!requested.includes(state) || aborted) {
        skippedSegments.push(state)
        continue
      }
      const segment = state === 'workspace'
        // 路径级选择（2026-10-17 定案 A）只在显式给出时透传 —— 缺省口径一字不变
        ? await this.restoreWorkspace(record.workspace, input.onlyPaths === undefined
      // 救援点（guard）是「回到回退前那一刻」的**精确恢复**语义 ⇒ 关掉隔离与三方合并
      // （sessionId='' ⇒ isolationSessionId=null）。R-25 冻结了这条口径：回退救援点必须把工作区
      // **逐字**写回那一刻；让它走合并会变成「什么都不做」（内容与当前磁盘一致）。
          ? { removeCreated: input.removeCreated === true, sessionId: record.kind === 'guard' ? '' : (record.sessionId ?? '') }
          : { removeCreated: input.removeCreated === true, onlyPaths: input.onlyPaths, sessionId: record.kind === 'guard' ? '' : (record.sessionId ?? '') })
        : await this.restoreSession(record.session)
      segments.push(segment)
      if (segment.childSessionId !== undefined) childSessionId = segment.childSessionId
      if (state === 'workspace' && segment.status === 'failed') aborted = true
    }
    for (const guidance of this.trackWarnings(record)) warnings.push(guidance)
    const anyFailed = segments.some((s) => s.status === 'failed')
    const workspaceFailed = segments.some((s) => s.state === 'workspace' && s.status === 'failed')
    const anySkipped = segments.some((s) => s.status === 'skipped')
    /**
     * E1：「没有可恢复的内容」不是失败（也**不再是 500**）：
     * - `status='restored' && restored===0`：段**执行过**、0 变更（工作区已与快照一致，
     *   或该态压根没有记录任何文件）；
     * - `status='skipped'`：该态没有可用的捕获 ⇒ 同样无事可做（reasonCode 如实回传）。
     * 只有**所有**被请求的段都无事可做，整体才是「成功、0 变更」= outcome 'restored' +
     * code 'nothing-to-restore'；只要有一段真的动了东西或真的失败，就按原口径判（partial / failed）。
     */
    // 「0 变更」必须真的是 0 变更：**删了文件的段不算无事可做**（restored=0 只表示没写回记录在案的
    // 路径；truncated 的点回退时常常「一条都不用写、但删掉了几个新建文件」—— 那种情形说
    // 「没有可恢复的内容」就是假尾句。真机端到端实测：removed=2 而 code 曾为 nothing-to-restore）
    /**
     * **被安全判据主动跳过**的文件总数（冲突 / 无法安全撤销 / 落点无人认领）。
     *
     * 与「无事可做」是两件事：用户要求回退，这些文件**是故意没有回退的**。
     * 把它们算进「成功、0 变更 / 没有可恢复的内容」就是假尾句 —— 竞品口径可以直接引用：
     * Claude Code 的原文是 Restored the code, but skipped N files（官方文档 errors 一节）。
     * 判据只读段上已经如实回传的三个计数，不新增任何猜测。
     */
    const deliberatelySkipped = segments.reduce((sum, s) => sum
      + (s.conflictCount ?? 0) + (s.externalCount ?? 0), 0)
    const allNoop = segments.length > 0
      && segments.every((s) => s.status === 'skipped'
        || (s.status === 'restored' && s.restored === 0 && (s.removed ?? 0) === 0))
      && deliberatelySkipped === 0
    let outcome: RollbackOutcome
    let code: RollbackCode
    if (workspaceFailed) {
      outcome = 'failed'
      code = 'restore-failed'
    } else if (allNoop) {
      outcome = 'restored'
      code = 'nothing-to-restore'
    } else if (anyFailed || anySkipped || deliberatelySkipped > 0) {
      outcome = 'partial'
      code = anyFailed ? 'restore-failed' : 'ok'
    } else {
      outcome = 'restored'
      code = 'ok'
    }
    const guidance: RollbackGuidance[] = []
    for (const segment of segments) {
      for (const item of segment.guidance ?? []) guidance.push(item)
    }
    if (workspaceFailed) guidance.push({ code: 'rollback.guidance.workspaceRolledBack' })
    const draft: RewindDraft = { outcome, code, id: input.id, segments, skippedSegments, storage, guidance, warnings }
    if (guardPointId !== undefined) draft.guardPointId = guardPointId
    if (childSessionId !== undefined) draft.childSessionId = childSessionId
    return this.result(draft)
  }

  /**
   * S4/S5：写回**记录在案**的路径，并删除**该点未记录且可证**的路径（同一份 planCreatedRemovals）。
   * 阶段 1 只读校验（任何一条不合格 → 零写入整体失败）→ 阶段 2 记前像 + 写 →
   * 阶段 3 逐文件 hash 复核 → 阶段 4 删除；任一失败 → **整体回滚到恢复前状态**。
   */
  /**
   * 「这一条新建路径**不许删**」的判据（命中即拒删；每条都能被逐字解释，绝不靠启发式）。
   *
   * · 不在任何记录在案的分块内（chunk 之外不是我们的地盘）；
   * · 落在插件自己的数据区（`this.deps.root`）内 —— 那是回滚台账/对象仓本身；
   * · 路径里出现 `.git` 或 `node_modules` 段（仓库元数据与依赖树：它们在回退点之后**天天在变**，
   *   按「新建」判据删掉等于毁掉工作副本）；
   * · 不是绝对路径。
   */
  createdRemovalRefusal(file: string, chunks: readonly string[]): string | null {
    if (!path.isAbsolute(file)) return 'not-absolute'
    if (!chunks.some((chunk) => path.isAbsolute(chunk) && isInsidePath(file, chunk))) return 'outside-chunk'
    if (isInsidePath(file, this.deps.root)) return 'inside-data-dir'
    // Windows 文件系统**不分大小写**：`.GIT` / `.Git` / `NODE_MODULES` 是同一个目录，必须折大小写后
    // 再比 —— 不折会让它们的子树失去保护（本文件其它路径判据都走 win32Fold，这里此前漏了）。
    const segments = win32Fold(path.resolve(file)).split(/[\\/]+/)
    if (segments.includes('.git')) return 'excluded-dir'
    if (segments.includes('node_modules')) return 'excluded-dir'
    return null
  }

  /**
   * 把一条「留点之后被**别的会话**写过」的记录做成三方合并结果（2026-10-17 跨对话安全回退）。
   *
   * 三方：`ours` = 记录里的内容（回退目标）、`base` = 目标点之后**最早**那份中间版本、
   * `theirs` = 当前磁盘。结果是「撤销本会话那次改动 + 保留对方后来的改动」。
   *
   * 返回：`write`（合并干净且确实要写，带目标哈希 + 期望的当前哈希）、
   * `unchanged`（合并结果就是当前内容 —— 对方没动这一处，本来就不需要写）、
   * `blocked`（不能安全处理：冲突 / 没有中间版本 / 二进制 / 差异被降级 / 对方改成了不存在 / 读不出）。
   */
  async mergeForeignRecord(
    file: RollbackWorkspaceFile,
    base: { bytes: Uint8Array; fromGuard: boolean } | null | undefined,
    evidence: ForeignEvidence,
  ): Promise<
    | { kind: 'write'; bytes: Uint8Array; sha256: string; expectedCurrent: string }
    | { kind: 'unchanged' }
    | { kind: 'blocked'; reason: MergeBlockReason }
    /** 没有可用祖先、也没有任何旁证 ⇒ 退回旧口径（整文件覆盖回目标版本） */
    | { kind: 'fallback' }
  > {
    let oursBytes: Uint8Array
    try {
      oursBytes = await this.deps.readObject(file.object)
      if (sha256Hex(oursBytes) !== file.sha256) return { kind: 'blocked', reason: 'ours-unreadable' }
    } catch {
      return { kind: 'blocked', reason: 'ours-unreadable' }
    }
    let theirsBytes: Uint8Array
    try {
      theirsBytes = await fs.readFile(file.path)
    } catch (error) {
      // 读不出来（EACCES / EMFILE…）⇒ **存在性未知**，绝不按「不存在」处理
      if ((error as { code?: unknown }).code !== 'ENOENT') return { kind: 'blocked', reason: 'theirs-unreadable' }
      // 记录在案的路径**当前不存在**：旧口径是「按记录重建」—— 但那会连带把「别人删掉它」
      // 这件事一起撤销。判据只有两条，且都能逐字解释：
      //  ① 存在共同祖先（别的会话的回合点里还有它）⇒ 它是在那个点**之后**才消失的 ⇒ 别人删的，
      //     绝不复活（真机：B 删掉文件后回退 A）；
      //  ② 归属 / 时间窗表明那一刻是别人在写 ⇒ 同样不复活。
      // 注意**不能**用 absentAtForeignPoint 当判据：本会话自己把它改名 / 删除时，它在别人的回合点里
      // 本来就不存在（T6-3 真机形状）—— 拿它当「别人删的」会让正常的改名回退失效。
      if (base !== null) return { kind: 'blocked', reason: 'theirs-missing' }
      if (evidence.provenance === 'unclaimed') return { kind: 'blocked', reason: 'unclaimed' }
      if (evidence.provenance === 'foreign') return { kind: 'blocked', reason: 'theirs-missing' }
      return { kind: 'fallback' }
    }
    // 救援点当 base 只在「它之后确实又变过」时才成立：救援点是在**执行回退那一刻**拍的，若它与
    // 当前磁盘逐字相同，说明它提供不了任何「回退之后发生了什么」的知识 —— 拿它当共同祖先会把
    // 对方已经改进去的内容当成基线，合并结论变成 ours ⇒ 整文件覆盖、抹掉对方的改动。
    const usableBase = base !== null && base !== undefined && !(base.fromGuard && sameBytes(base.bytes, theirsBytes)) ? base.bytes : null
    // 二进制（任一侧 8 KiB 内出现 NUL）绝不按文本合并：三方合并算法对它没有定义
    if (hasNulByte(oursBytes) || hasNulByte(theirsBytes) || (usableBase !== null && hasNulByte(usableBase))) {
      return { kind: 'blocked', reason: 'binary' }
    }
    const oursDecoded = decodeTextBytes(oursBytes)
    const theirsDecoded = decodeTextBytes(theirsBytes)
    const baseDecoded = usableBase === null ? null : decodeTextBytes(usableBase)
    /**
     * **base 必须真的携带「本会话改动之后」的信息**：若它与 ours（回退目标）逐字相同，说明它
     * 提供不了任何「本会话改了什么」的知识 —— 拿它当共同祖先会让合并结论变成「保持当前」，
     * 于是「回退到该点」成了「什么都不做」。
     *
     * 但**没有可用祖先**不等于「可以整文件覆盖」：撤销本会话的唯一依据是「这条路径确实是本会话
     * 写的」，而这条依据只能来自旁证（归属台账 / 活跃时间窗）或「别人的回合点里有没有它」。
     * 拿不到依据就**一个字节都不写** —— 宁可少退一次，也绝不覆盖别人的（或用户的）内容。
     * 只有在**完全没有证据**（老数据 / 未接时间窗）时才退回旧口径，与加这套判据之前逐字一致：
     * 判据只允许「少做」，不允许凭空多拦。
     */
    if (usableBase === null || (baseDecoded !== null && baseDecoded.ok && oursDecoded.ok && baseDecoded.text === oursDecoded.text)) {
      if (evidence.provenance === 'foreign' || evidence.absentAtForeignPoint) return { kind: 'blocked', reason: 'no-base' }
      if (evidence.provenance === 'unclaimed') return { kind: 'blocked', reason: 'unclaimed' }
      if (usableBase === null) return { kind: 'fallback' }
      return evidence.provenance === 'target' ? { kind: 'fallback' } : { kind: 'blocked', reason: 'unclaimed' }
    }
    /**
     * 合并的文本视图：三方都能**无损 UTF-8 往返** ⇒ 按 UTF-8 文本合并，落盘按 result.shape
     *（行尾 / BOM 由 text-fidelity 描述，encodeTextBytes 负责还原）；
     * 否则退到 **latin1 视图** —— latin1 是字节的双射，「字符串相等」= 「字节相等」，
     * 行级 diff / 合并因此等价于**按字节**做：非法 UTF-8（GBK / Latin-1 / 半截序列）逐字保留，
     * 绝不会被替换成 U+FFFD（2026-10-18 修：真机把 0xE9 写成 EF BF BD）。
     */
    const baseBytes = usableBase as Uint8Array
    const useLatin1 = !oursDecoded.ok || !theirsDecoded.ok || baseDecoded === null || !baseDecoded.ok
    const oursText = useLatin1 ? latin1Of(oursBytes) : (oursDecoded as { ok: true; text: string }).text
    const theirsText = useLatin1 ? latin1Of(theirsBytes) : (theirsDecoded as { ok: true; text: string }).text
    const baseText = useLatin1 ? latin1Of(baseBytes) : (baseDecoded as { ok: true; text: string }).text
    const result = mergeThreeWay(oursText, baseText, theirsText)
    if (!result.ok) {
      return {
        kind: 'blocked',
        reason: result.reason === 'conflict' ? 'conflict'
          : result.reason === 'degraded' ? 'degraded'
            : result.reason === 'non-utf8' ? 'non-utf8' : 'binary',
      }
    }
    // 调用方只在「当前内容 ≠ 记录内容」时才会走到这里 ⇒ `ours === theirs` 只可能是内容恰好相同
    if (oursText === theirsText) return { kind: 'unchanged' }
    if (result.text === theirsText) {
      // **合并结论 = 保持现状**：这次回退对工作区什么也做不了 —— 但 ours 与 theirs 明明不同
      //（否则上面那条就返回了）。真机 2026-10-17 的形状：base 取到了目标点**之后**的另一份快照
      //（里面已经含有「要撤销的那部分改动」），于是「应用对方的改动到 ours」恰好又变回现状。
      // 绝不能把它当成「无需改动」静默跳过 —— 那会让「回退」整个失效、界面上还看不到任何痕迹
      //（预览报 0 个文件、执行返回 nothing-to-restore）。这里按**无法安全撤销**如实处理：
      // 一个字节都不写，让用户看到并自己决定。
      return { kind: 'blocked', reason: 'ambiguous' }
    }
    // 落盘字节：UTF-8 路径按 shape 还原 BOM（result.text 里不含 BOM）；latin1 路径逐字节回写。
    // 两条路径的行尾都已由 mergeThreeWay 按 shape.eol 收尾 ⇒ CRLF 文件不再被折成 LF。
    const bytes = useLatin1
      ? Buffer.from(result.text, 'latin1')
      : Buffer.from(encodeTextBytes(result.text, result.shape))
    return { kind: 'write', bytes, sha256: sha256Hex(bytes), expectedCurrent: sha256Hex(theirsBytes) }
  }

  /**
   * 三方合并的 **base**：目标点之后**最早**那份仍含该路径的中间版本（共同祖先）。
   *
   * 为什么这么取：回滚点的「工作区态」是回合开始前拍的 ⇒ 别的会话那个回合的点，
   * 正好是「本会话改动之后、对方改动之前」的版本 —— 标准三方合并的共同祖先。
   * 取**最早**而不是最近是刻意选安全方向：宁可少撤销，也绝不把对方更晚的改动算进 ours 侧。
   *
   * 排除四类：目标点自己（`createdAt > afterAt`）、**救援点 guard**（它在执行回退那一刻拍，
   * 内容 ≈ 当前磁盘，拿它当 base 会让合并结果直接等于 ours = 整文件覆盖，正是本机制要消灭的形态）、
   * **本会话的点**（见上）、以及内容读不出来的点（继续往后找 —— 找不到 ⇒ 调用方按「无法安全撤销」
   * 处理，绝不用近似值代替）。
   */
  /**
   * 这条路径**是谁写的** —— 只读旁证（归属台账 + 活跃时间窗），**绝不从内容猜**。
   *
   * 优先归属台账（tool/call 参数，精确到调用）；没有归属时看文件 mtime 落在谁的活跃窗口内 ——
   * 这一条与工具无关，因此 bash / 脚本 / 外部编辑器写的路径同样能被判出来。
   * `hasDataFor` 是「有没有覆盖」的自证：**没有覆盖就返回 unknown**（不拦），有覆盖却没有任何会话
   * 活跃在那一刻才返回 unclaimed（手改 / 外部工具 / 另一个 DSH 进程）。
   */
  async provenanceOf(target: string, capturedAt: number, sessionId: string | null): Promise<WriteProvenance> {
    if (sessionId === null) return 'unknown'
    const writer = this.deps.attribution?.writerOf(target)
    if (writer !== undefined && writer.at > capturedAt) {
      return writer.sessionId === sessionId ? 'target' : 'foreign'
    }
    const activity = this.deps.activity
    if (activity === undefined) return 'unknown'
    let mtimeMs: number
    try {
      mtimeMs = (await fs.stat(target)).mtimeMs
    } catch {
      return 'unknown'
    }
    if (!(mtimeMs > capturedAt)) return 'unknown'
    const active = activity.sessionsActiveAt(mtimeMs)
    if (active.length > 0) {
      // 只有「那一刻唯一活跃的就是本会话」才算自有证据；多会话同时活跃 ⇒ 保守当成别人的
      if (active.includes(sessionId) && active.every((id) => id === sessionId)) return 'target'
      return 'foreign'
    }
    return activity.hasDataFor(sessionId) ? 'unclaimed' : 'unknown'
  }

  /**
   * 目标点之后**别的会话的回合点**里，有没有哪个**不含**这条路径（= 那一刻它不存在）。
   *
   * 它证明的是：「当前磁盘上这份内容是该点之后才出现的」⇒ 拿目标点的内容整文件覆盖它，等于
   * 抹掉对方新建/重建的工作（2026-10-18：A 删文件、B 重建，回退 A 把 B 的内容覆盖回旧版本）。
   * 截断的点（`payload.truncated`）不能用来证明「不存在」，一律跳过；只扫最早的若干个点（有界）。
   */
  async absentAtForeignPointOf(target: string, afterAt: number, sessionId: string | null): Promise<boolean> {
    const ledger = await this.deps.readManifest()
    const key = pathKey(target)
    const candidates = ledger.entries
      .filter((entry) => entry.createdAt > afterAt
        && entry.kind !== 'guard'
        && (sessionId === null || entry.sessionId !== sessionId))
      .sort((left, right) => (left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0))
      .slice(0, 8)
    for (const entry of candidates) {
      const resolved = await this.deps.readFullRecord(entry.id)
      const payload = resolved.record?.workspace.payload
      if (payload === null || payload === undefined) continue
      if (payload.truncated === true) continue
      if (!payload.files.some((item) => pathKey(item.path) === key)) return true
    }
    return false
  }

  /** 两档 base：**别的会话的回合点**优先，其次**救援点**（见 baseVersionFor 的判据注释） */
  async baseFor(target: string, afterAt: number, excludeSessionId: string | null): Promise<{ bytes: Uint8Array; fromGuard: boolean } | null> {
    const turn = await this.baseVersionFor(target, afterAt, excludeSessionId, false)
    if (turn !== null) return turn
    return await this.baseVersionFor(target, afterAt, excludeSessionId, true)
  }

  async baseVersionFor(
    target: string,
    afterAt: number,
    excludeSessionId: string | null,
    fromGuard: boolean,
  ): Promise<{ bytes: Uint8Array; fromGuard: boolean } | null> {
    const ledger = await this.deps.readManifest()
    const key = pathKey(target)
    const candidates = ledger.entries
      .filter((entry) => entry.createdAt > afterAt
        // 第一档（fromGuard=false）= **别的会话的回合点**：共同祖先的正统来源。本会话后续回合的点
        // 不能当 base —— 它会把「本会话后续改动」也一并保留，与「回退到该点之前」的直觉冲突。
        // 第二档（fromGuard=true）= **救援点**：连续回退（先退 A 再退 B）时，B 的目标点之后往往只有
        // 第一次回退留下的救援点，而它的内容正是「A 已改、B 未改」那一刻的状态 —— 只有它能算出
        // 「把 A 的改动也一并撤销、同时保住 B 之后的内容」。旧口径在这时直接整文件覆盖 ⇒ A 的改动
        // 复活、B 的改动被抹掉（2026-10-18 真机可复现）。救援点与当前磁盘相同的情形由调用方挡掉。
        && (fromGuard
          ? entry.kind === 'guard'
          : entry.kind !== 'guard' && (excludeSessionId === null || entry.sessionId !== excludeSessionId)))
      .sort((left, right) => (left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0))
    for (const entry of candidates) {
      const resolved = await this.deps.readFullRecord(entry.id)
      const payload = resolved.record?.workspace.payload
      if (payload === null || payload === undefined) continue
      const hit = payload.files.find((item) => pathKey(item.path) === key)
      if (hit === undefined) continue
      try {
        const bytes = await this.deps.readObject(hit.object)
        if (sha256Hex(bytes) !== hit.sha256) continue
        return { bytes, fromGuard }
      } catch {
        continue
      }
    }
    return null
  }

  /**
   * **别的会话的回合点里记录过的路径集合** —— 删除集保护的第二种证据（不依赖归属台账）。
   *
   * 为什么需要第二证据：归属可能整条缺失（工具不在白名单 / 另一个 DSH 进程把 attribution.json
   * 整体覆盖写 / 采集时机错过），而「别人的点里出现过这个路径」是**点台账本身**记录的事实 ——
   * 它足以证明「这条路径在留点之后被别的会话所在的回合捕获过」，因此删它就是销毁别人的工作。
   *
   * 有界：只扫目标点之后**最早**的 `limit` 个别的会话的点（按时间升序），且只读路径不读内容。
   * 扫不完不影响安全方向（少保护也会被归属那条兜一部分），但绝不因此声称「已扫全」。
   */
  async foreignRecordedPaths(afterAt: number, excludeSessionId: string | null, limit = 10): Promise<Set<string>> {
    const out = new Set<string>()
    const ledger = await this.deps.readManifest()
    const candidates = ledger.entries
      .filter((entry) => entry.createdAt > afterAt
        && entry.kind !== 'guard'
        && (excludeSessionId === null || entry.sessionId !== excludeSessionId))
      .sort((left, right) => (left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0))
      .slice(0, Math.max(1, limit))
    for (const entry of candidates) {
      const resolved = await this.deps.readFullRecord(entry.id)
      const payload = resolved.record?.workspace.payload as
        | (RollbackWorkspacePayload & { delta?: { added?: unknown; removed?: unknown } })
        | null
        | undefined
      if (payload === null || payload === undefined) continue
      const files = (payload as { files?: unknown }).files
      if (Array.isArray(files)) {
        for (const item of files) {
          const target = (item as { path?: unknown }).path
          if (typeof target === 'string' && target !== '') out.add(pathKey(target))
        }
        continue
      }
      const delta = payload.delta
      if (delta === null || delta === undefined) continue
      for (const bucket of [delta.added, delta.removed]) {
        if (!Array.isArray(bucket)) continue
        for (const item of bucket) {
          const target = typeof item === 'string' ? item : (item as { path?: unknown } | null)?.path
          if (typeof target === 'string' && target !== '') out.add(pathKey(target))
        }
      }
    }
    return out
  }

  async restoreWorkspace(
    track: RollbackTrack<RollbackWorkspacePayload>,
    options: { removeCreated?: boolean; onlyPaths?: readonly string[]; sessionId?: string } = {},
  ): Promise<RollbackSegmentResult> {
    const payload = track.payload
    if (!track.ok || payload === null) {
      return this.emptySegment('workspace', track.reasonCode ?? 'capture-failed', 'track-not-ok')
    }
    // E1：记录在案的条目数为 0 = 成功、0 变更（不是失败，更不是 500）
    // T10：**没有记录任何文件** 与「记录了但全部已一致」是两件不同的事，给不同的码
    // （界面据此说「该点没记录文件」而不是「工作区已与该点一致」）。
    if (payload.files.length === 0) return this.noopSegment('workspace', 'no-recorded-files', 'files=0 nothingToDo=true')
    const detail: string[] = []
    // 路径级选择性恢复（2026-10-17 定案 A）：null = 全量（旧口径，行为一字不变）。
    const selection = options.onlyPaths === undefined ? null : new Set(options.onlyPaths.map((target) => pathKey(target)))
    /** 因用户没勾选而跳过的记录条目数（只作事实回传，不参与任何安全判据） */
    let selectionSkipped = 0
    /**
     * 归属隔离（2026-10-17 定案 B）：**没有显式点名**时，把「留点之后被别的会话写过」的记录条目
     * 自动跳过（上层据此如实报告）。只有 attribution 在、且这次回退知道自己属于哪个会话时才可能生效；
     * 缺任何一样 ⇒ 退化成旧口径（照常恢复）—— **未判定绝不当作别的会话写的**。
     */
    let foreignSkipped = 0
    const isolationSessionId = typeof options.sessionId === 'string' && options.sessionId !== '' ? options.sessionId : null
    /**
     * **合并保护**（2026-10-17 修）：触发条件**不看归属**，只看「有没有共同祖先可用」。
     *
     * 为什么必须这样：归属台账是**旁证**而不是判据 —— 对方的写入可能因为工具不在白名单、
     * 或另一个 DSH 进程把 attribution.json 整体覆盖写而**没被记到**。真机 2026-10-17：
     * 两个对话各给 README 加了一行描述，回退其中一个之后**两行都没了**，根因正是
     * 「归属里只有本会话那次编辑」⇒ 不认为有第三方 ⇒ 退回整文件覆盖。
     * 只要目标点之后**存在别的会话的回合点**，那它就是共同祖先 ⇒ 必须走三方合并。
     */
    const mergeGuardEnabled = selection === null && isolationSessionId !== null
    /** 同一路径的 base 只查一次（合并判定在「确认需要写」之后，命中数很少） */
    const baseCache = new Map<string, { bytes: Uint8Array; fromGuard: boolean } | null>()
    const sink: ChunkWalkSink = { skipped: [], excludedDirs: [], ignoredDirs: [], ignoredDirCount: 0, unreadableDirs: [], skippedCount: 0, skippedTruncated: false }
    // 删除集与**预览**共用同一份规划（planCreatedRemovals）⇒「预览说会删的」= 「实际删的」。
    // 为什么提到文件循环**之前**：选择模式要拿它当「合法路径」的第二来源（新建候选也允许被点名），
    // 而校验必须在**任何写入之前**完成。它是只读走查，提前算不会写任何东西。
    const plan = await this.planCreatedRemovals(payload, sink)
    if (selection !== null) {
      const legal = new Set<string>()
      for (const file of payload.files) legal.add(pathKey(file.path))
      for (const target of plan.all) legal.add(pathKey(target))
      const unknown = [...selection].filter((key) => !legal.has(key))
      if (unknown.length > 0) {
        // 点名了一个「既未记录、也不在删除候选」里的路径 ⇒ fail-closed：零写入失败，
        // 绝不把「用户打错一个路径」变成「静默少恢复几个文件」。
        pushDetail(detail, 'selection-unknown-path ' + unknown[0] + ' unknown=' + String(unknown.length) + ' zeroWrites=true')
        return {
          state: 'workspace', status: 'failed', reasonCode: 'invalid-input', detail,
          restored: 0, failed: unknown.length,
          leftovers: plan.all.slice(0, ROLLBACK_LEFTOVER_LIST_LIMIT), leftoversTruncated: plan.truncated,
        }
      }
    }
    /**
     * 待写条目。`sha256` / `expectedCurrent` **只被三方合并路径**使用：
     *  · `sha256` = 这次真正要写进去的内容哈希（普通路径恒等于记录里的 `file.sha256`）；
     *  · `expectedCurrent` = 合并时读到的「当前磁盘」哈希 —— 写入前必须仍是它，否则说明
     *    文件在预览/合并之后又被改过 ⇒ **放弃写入**（并发保护：绝不覆盖比我们更新的内容）。
     */
    const writable: { file: RollbackWorkspaceFile; bytes: Uint8Array; sha256?: string; expectedCurrent?: string }[] = []
    let failed = 0
    // 「已与记录一致」的条目数（身份快路径证明）—— 后面「0 变更」的文案与统计要用
    let unchanged = 0
    /** 三方合并成功、写回「撤销本会话 + 保留对方改动」结果的条目数 */
    let mergedCount = 0
    /** 冲突：两侧改到同一处 ⇒ 绝不自动选边，交给用户 */
    let conflictCount = 0
    /** 无法安全撤销：没有中间版本 / 二进制 / 差异被降级 / 对方把它改成了不存在 */
    let unavailableCount = 0
    /** 落点无人认领（时间窗表明那一刻没有会话活跃）⇒ 拒绝覆盖，交由用户决定 */
    let externalCount = 0
    /** 写入前发现文件又被改过（并发）⇒ 放弃写入 */
    let concurrentCount = 0
    const mergedPaths: string[] = []
    const conflictPaths: string[] = []
    const unavailablePaths: string[] = []
    const externalPaths: string[] = []
    const concurrentPaths: string[] = []
    for (const file of payload.files) {
      // 路径级选择：没被点名的记录条目**不写**（用户自己的选择，不是安全判据）
      if (selection !== null && !selection.has(pathKey(file.path))) {
        selectionSkipped += 1
        continue
      }
      // 门：记录里的路径必须落在记录里的分块内（记录不可成为写原语）
      const inChunk = payload.chunks.some((chunk) => path.isAbsolute(chunk) && isInsidePath(file.path, chunk))
      if (!path.isAbsolute(file.path) || !inChunk || isInsidePath(file.path, this.deps.root)) {
        failed += 1
        pushDetail(detail, 'invalid-path ' + file.path)
        continue
      }
      // **身份快路径**：身份（dev:ino:size:mtimeNs:ctimeNs:mode）命中身份缓存、且缓存的 sha/bytes 与记录
      // 一致 ⇒ 这个文件当前就是留点时刻的内容，**它根本不会被写** ⇒ 连对象都不必读。
      // 大仓库实测：旧口径下阶段 1 会把 34k 个对象（609 MiB）全读一遍 + 哈希一遍（回退 60 s+ 全在这）。
      // 语义变化（有意、且更准）：阶段 1 的对象校验只对**真要写**的条目做 —— 一个用不到的对象坏掉，
      // 不该中止整次回退；真要用它时（该文件确实变了）照样会 `object-missing` / `object-hash-mismatch` 硬失败。
      const info = await this.deps.fileStatOf(file.path)
      if (info.error === undefined && info.isFile && info.size === file.bytes
        && (await this.deps.unchangedByIdentity(file, info.identity))) {
        unchanged += 1
        continue
      }
      try {
        const bytes = await this.deps.readObject(file.object)
        if (sha256Hex(bytes) !== file.sha256) {
          failed += 1
          pushDetail(detail, 'object-hash-mismatch ' + file.path)
          continue
        }
        // **合并保护**（2026-10-17 修）：到这里才确认「这个文件确实需要写」，也才值得去查共同祖先。
        // 触发不吃归属：只要目标点之后存在**别的会话**的回合点（那它就是共同祖先），就走三方合并。
        if (mergeGuardEnabled) {
          let base = baseCache.get(pathKey(file.path))
          if (base === undefined) {
            base = await this.baseFor(file.path, track.capturedAt, isolationSessionId)
            baseCache.set(pathKey(file.path), base)
          }
          const evidence: ForeignEvidence = {
            provenance: await this.provenanceOf(file.path, track.capturedAt, isolationSessionId),
            // 「别人的回合点里没有它」只在**拿不到祖先**时才问（有祖先就不必再读一遍台账）
            absentAtForeignPoint: base === null
              && await this.absentAtForeignPointOf(file.path, track.capturedAt, isolationSessionId),
          }
          const outcome = await this.mergeForeignRecord(file, base, evidence)
          if (outcome.kind === 'fallback') {
            // 没有可用祖先、也没有任何旁证 ⇒ 落到下面的旧口径（整文件覆盖回目标版本）
          } else if (outcome.kind === 'write') {
            writable.push({ file, bytes: outcome.bytes, sha256: outcome.sha256, expectedCurrent: outcome.expectedCurrent })
            mergedCount += 1
            if (mergedPaths.length < ROLLBACK_LEFTOVER_LIST_LIMIT) mergedPaths.push(file.path)
            continue
          } else if (outcome.kind === 'unchanged') {
            unchanged += 1
            continue
          } else {
            foreignSkipped += 1
            if (outcome.reason === 'conflict') {
              conflictCount += 1
              if (conflictPaths.length < ROLLBACK_LEFTOVER_LIST_LIMIT) conflictPaths.push(file.path)
            } else if (outcome.reason === 'unclaimed') {
              externalCount += 1
              if (externalPaths.length < ROLLBACK_LEFTOVER_LIST_LIMIT) externalPaths.push(file.path)
            } else {
              unavailableCount += 1
              if (unavailablePaths.length < ROLLBACK_LEFTOVER_LIST_LIMIT) unavailablePaths.push(file.path)
            }
            pushDetail(detail, 'foreign-' + outcome.reason + ' ' + file.path + ' zeroWrites=true')
            continue
          }
        }
        writable.push({ file, bytes })
      } catch (error) {
        failed += 1
        pushDetail(detail, 'object-missing ' + file.path + ' ' + errorDetail(error))
      }
    }

    if (selectionSkipped > 0) {
      pushDetail(detail, 'selection-skipped=' + String(selectionSkipped) + ' selection=' + String(selection?.size ?? 0))
    }
    if (foreignSkipped > 0) {
      pushDetail(detail, 'foreign-skipped=' + String(foreignSkipped) + ' (records written by other sessions after this point; not overwritten)')
    }
    if (mergedCount > 0) pushDetail(detail, 'foreign-merged=' + String(mergedCount) + ' (reverted this session, kept the other side)')
    if (conflictCount > 0) pushDetail(detail, 'foreign-conflict=' + String(conflictCount) + ' (both sides changed the same place; needs a human)')
    if (unavailableCount > 0) pushDetail(detail, 'foreign-unavailable=' + String(unavailableCount) + ' (no safe way to revert; left untouched)')
    if (concurrentCount > 0) pushDetail(detail, 'concurrent-change=' + String(concurrentCount) + ' (changed again after the merge; left untouched)')
    const leftovers = {
      leftovers: plan.all.slice(0, ROLLBACK_LEFTOVER_LIST_LIMIT),
      truncated: plan.truncated,
      count: plan.all.length,
    }
    // 用户 2026-10-11 定案 A：把「回退点之后新建」的路径也退回去（删除）。
    // removeCreated !== true ⇒ 只报告（paths 清空）；判据仍是同一份 plan。
    // 归属保护同样作用于**删除集**（2026-10-17 跨对话安全回退）：某路径若在留点之后被**别的会话**
    // 写过，删它同样是在销毁别人的工作 ⇒ 拒删（进 createdSkipped；预览与执行共用同一份规划，
    // 所以界面看到的「不会删」与执行端的「真的没删」仍然一致）。
    const removalPlan = options.removeCreated === true
      ? { paths: plan.paths, skipped: plan.skipped, truncated: plan.truncated, refused: plan.refused }
      : { paths: [] as string[], skipped: [] as string[], truncated: false, refused: null as CreatedRemovalPlan['refused'] }
    const protectedRemovals: string[] = []
    if (mergeGuardEnabled && removalPlan.paths.length > 0) {
      // 两类证据（任一成立就保护）：① 归属表明别的会话写过它；② **别的会话的回合点里记录过该路径**。
      // 后者不依赖归属（归属可能因工具白名单 / 跨进程整体覆盖 / 采集时机而缺失，见 mergeGuardEnabled 的说明）。
      const foreignPaths = await this.foreignRecordedPaths(track.capturedAt, isolationSessionId)
      const keep: string[] = []
      for (const target of removalPlan.paths) {
        const writer = this.deps.attribution?.writerOf(target)
        const byWriter = writer !== undefined && writer.sessionId !== isolationSessionId && writer.at > track.capturedAt
        if (byWriter || foreignPaths.has(pathKey(target))) {
          protectedRemovals.push(target)
          removalPlan.skipped.push(target)
          continue
        }
        keep.push(target)
      }
      removalPlan.paths = keep
    }
    const removal = removalPlan
    if (protectedRemovals.length > 0) {
      pushDetail(detail, 'foreign-removal-protected=' + String(protectedRemovals.length) + ' (written by other sessions; not deleted)')
    }
    if (removal.paths.length > ROLLBACK_MAX_CREATED_REMOVALS) {
      detail.push('created-removals=' + String(removal.paths.length) + ' limit=' + String(ROLLBACK_MAX_CREATED_REMOVALS) + ' zeroWrites=true')
      return {
        state: 'workspace', status: 'failed', reasonCode: 'created-removals-limit', detail,
        restored: 0, failed: removal.paths.length,
        leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
        createdSkipped: removal.skipped,
        createdSkippedCount: removal.skipped.length,
        createdSkippedTruncated: removal.truncated || removal.skipped.length > ROLLBACK_LEFTOVER_LIST_LIMIT,
      }
    }
    if (failed > 0) {
      // 零写入：一条不合格就不写任何一条。
      // **reasonCode 必须分得清成因**（2026-10-18 X-12a 真机）：这里此前一律写 'invalid-path'，
      // 把「对象仓丢对象 / 哈希不符」也报成「路径非法」—— 界面与排障都会指向错误的方向。
      // 判据只读本段已累积的 detail（与回传的逐条说明同源，不另算一套口径）。
      const hasDetail = (prefix: string): boolean => detail.some((line) => line.startsWith(prefix))
      const reasonCode: RollbackCode = hasDetail('object-missing') ? 'object-missing'
        : hasDetail('object-hash-mismatch') ? 'object-hash-mismatch'
          : 'invalid-path'
      detail.push('restored=0 failed=' + String(failed) + ' leftovers=' + String(leftovers.count) + ' zeroWrites=true')
      return {
        state: 'workspace', status: 'failed', reasonCode, detail,
        restored: 0, failed,
        leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
      }
    }
    // E1：内容已与快照一致的条目**不再写** —— 「0 变更」就要是真的 0 次写入
    // （否则工作区已与该点一致时也会重写全部文件，白耗 I/O 并抖动 mtime）。
    const needed: { file: RollbackWorkspaceFile; bytes: Uint8Array; sha256?: string; expectedCurrent?: string }[] = []
    for (const item of writable) {
      const targetSha = item.sha256 ?? item.file.sha256
      // 合并路径的**并发闸门**：写入前必须确认磁盘上仍是合并时读到的那一份
      if (item.expectedCurrent !== undefined) {
        let current: string | null = null
        try {
          current = sha256Hex(await fs.readFile(item.file.path))
        } catch {
          current = null
        }
        if (current !== item.expectedCurrent) {
          concurrentCount += 1
          if (concurrentPaths.length < ROLLBACK_LEFTOVER_LIST_LIMIT) concurrentPaths.push(item.file.path)
          pushDetail(detail, 'concurrent-change ' + item.file.path + ' zeroWrites=true')
          continue
        }
      }
      let identical = false
      try {
        const stat = await fs.stat(item.file.path)
        // 长度比的是**这次要写进去的那份内容**（合并路径下它与记录里的原文长度不一定相同）
        if (stat.isFile() && stat.size === item.bytes.byteLength) {
          identical = sha256Hex(await fs.readFile(item.file.path)) === targetSha
        }
      } catch {
        identical = false
      }
      if (identical) {
        unchanged += 1
        continue
      }
      needed.push(item)
    }
    if (needed.length === 0 && removal.paths.length === 0) {
      // 记录在案的路径全都已与快照一致、且没有要删的新建路径 ⇒ 该段成功、0 变更（不是失败、也不中止整体）
      const noop = this.noopSegment('workspace', 'nothing-to-restore', 'unchanged=' + String(unchanged) + ' nothingToDo=true')
      noop.leftovers = leftovers.leftovers
      noop.leftoversTruncated = leftovers.truncated
      noop.createdSkipped = removal.skipped
      noop.createdSkippedCount = removal.skipped.length
      noop.createdSkippedTruncated = removal.truncated || removal.skipped.length > ROLLBACK_LEFTOVER_LIST_LIMIT
      if (removal.refused !== null) noop.createdRefusedReason = removal.refused
      if (selectionSkipped > 0) noop.selectionSkipped = selectionSkipped
      if (foreignSkipped > 0) noop.foreignSkipped = foreignSkipped
      if (mergedCount > 0) { noop.mergedCount = mergedCount; noop.mergedPaths = mergedPaths }
      if (conflictCount > 0) { noop.conflictCount = conflictCount; noop.conflictPaths = conflictPaths }
      if (unavailableCount > 0) { noop.unavailableCount = unavailableCount; noop.unavailablePaths = unavailablePaths }
      if (externalCount > 0) { noop.externalCount = externalCount; noop.externalPaths = externalPaths }
      // **noop 也要保住原因**：冲突 / 无法安全撤销 / 无人认领的逐条说明都累积在 detail 里。
      // 只留一行 nothingToDo=true 会让用户看到「没有可退的」却看不到「有 3 个文件因冲突没退」
      //（2026-10-18 X-3 真机形状：conflictCount=1 但 detail 里一个字都没有）。
      for (const line of detail) {
        if (line.startsWith('foreign-') || line.startsWith('concurrent-change')) noop.detail.push(line)
      }
      if (concurrentCount > 0) { noop.concurrentCount = concurrentCount; noop.concurrentPaths = concurrentPaths }
      return noop
    }
    // 前像（**字节落盘、索引随栈**）：失败时要能整体回到恢复前状态 —— 只覆盖**真会被写**的文件。
    // 字节之所以不留在内存：大工作区整体回退时前像峰值 = 待写总字节（可达数百 MB），
    // 与 issue #89 的 OOM 同族；落盘后内存只随**文件条数**增长。
    // 暂存目录建不出来 ⇒ **零写入失败**（fail-closed）：回退没有安全网就不该开始。
    const stager = await this.deps.openUndoStager()
    if (stager === null) {
      pushDetail(detail, 'undo-staging-unavailable root=' + this.deps.root + ' zeroWrites=true')
      return {
        state: 'workspace', status: 'failed', reasonCode: 'restore-failed', detail,
        restored: 0, failed: needed.length + removal.paths.length,
        leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
      }
    }
    // **最终并发校验**（紧邻写入之前）：合并/预览之后文件可能又被改过。前一刻的 needed 判定与
    // 真正写入之间还隔着前像暂存，所以这里再确认一次；不符的条目直接摘掉 ——
    // 绝不覆盖比我们更新的内容。
    if (needed.some((item) => item.expectedCurrent !== undefined)) {
      const keep: typeof needed = []
      for (const item of needed) {
        if (item.expectedCurrent === undefined) { keep.push(item); continue }
        let current: string | null = null
        try {
          current = sha256Hex(await fs.readFile(item.file.path))
        } catch {
          current = null
        }
        if (current !== item.expectedCurrent) {
          concurrentCount += 1
          if (concurrentPaths.length < ROLLBACK_LEFTOVER_LIST_LIMIT) concurrentPaths.push(item.file.path)
          pushDetail(detail, 'concurrent-change ' + item.file.path + ' zeroWrites=true')
          continue
        }
        keep.push(item)
      }
      needed.length = 0
      needed.push(...keep)
    }
    const preCount = needed.length
    for (const item of needed) {
      let bytes: Uint8Array | null = null
      let unreadable: string | null = null
      try {
        bytes = await this.deps.readFileBytes(item.file.path)
      } catch (error) {
        // **只认 ENOENT = 当时确实不存在**。其它 errno（EACCES / EMFILE / EBUSY…）是
        // 「读不出来」而不是「没有」—— 折成 null 会让回滚阶段把这个**存在**的文件删掉
        // （UndoStager.stage(null) 的语义正是「回滚时删掉它」）。
        if ((error as { code?: unknown }).code !== 'ENOENT') unreadable = errorDetail(error)
      }
      if (unreadable !== null) {
        await stager.dispose()
        pushDetail(detail, 'preimage-unreadable ' + item.file.path + ' ' + unreadable + ' zeroWrites=true')
        return {
          state: 'workspace', status: 'failed', reasonCode: 'restore-failed', detail,
          restored: 0, failed: needed.length + removal.paths.length,
          leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
        }
      }
      try {
        await stager.stage(item.file.path, bytes, { sha256: item.sha256 ?? item.file.sha256 })
      } catch (error) {
        // 暂存写不下去（ENOSPC / EACCES）：**零写入失败** —— 绝不带着不完整的前像开工，
        // 也绝不让异常穿出引擎（那会被路由兜成没有机器码的裸 500，且暂存目录无人清理）。
        await stager.dispose()
        pushDetail(detail, 'preimage-stage-failed ' + item.file.path + ' ' + errorDetail(error) + ' zeroWrites=true')
        return {
          state: 'workspace', status: 'failed', reasonCode: 'restore-failed', detail,
          restored: 0, failed: needed.length + removal.paths.length,
          leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
        }
      }
    }
    let restored = 0
    let writtenBytes = 0
    for (const item of needed) {
      try {
        await this.deps.writeFile(item.file.path, item.bytes)
        restored += 1
        writtenBytes += item.bytes.byteLength
      } catch (error) {
        failed += 1
        pushDetail(detail, 'restore-failed ' + item.file.path + ' ' + errorDetail(error))
      }
    }
    // 阶段 3：逐文件复核（重新读回并核对 SHA-256）
    const mismatched: string[] = []
    if (failed === 0) {
      for (const item of needed) {
        try {
          const current = await this.deps.readFileBytes(item.file.path)
          // 合并路径写入的不是记录里的原文，而是合并结果 ⇒ 复核必须比**这次真正写进去的那份**
          if (sha256Hex(current) !== (item.sha256 ?? item.file.sha256)) mismatched.push(item.file.path)
        } catch {
          mismatched.push(item.file.path)
        }
      }
    }
    if (failed > 0 || mismatched.length > 0) {
      const rollbackFailed = await stager.rollback((target, bytes) => this.deps.writeFile(target, bytes))
      await stager.dispose()
      for (const target of mismatched) pushDetail(detail, 'verify-mismatch ' + target)
      for (const line of rollbackFailed) pushDetail(detail, 'rolled-back-failed ' + line)
      detail.push('restored=0 failed=' + String(failed + mismatched.length) + ' rolledBack=' + String(preCount - rollbackFailed.length) + ' unchanged=' + String(unchanged))
      return {
        state: 'workspace', status: 'failed',
        reasonCode: mismatched.length > 0 ? 'verify-failed' : 'restore-failed',
        detail,
        restored: 0,
        failed: failed + mismatched.length,
        leftovers: leftovers.leftovers,
        leftoversTruncated: leftovers.truncated,
        guidance: [{ code: 'rollback.guidance.workspaceRolledBack', detail: rollbackFailed.length > 0 ? rollbackFailed.join(' ') : undefined }],
      }
    }
    // 阶段 4（用户 2026-10-11 定案 A）：删除「回退点之后新建」的路径。
    // 顺序刻死：记录在案的路径**先写并复核通过**，再删新建的 —— 先删后写一旦写失败就回不去了。
    // 删除同样可回滚：先读前像（内存）→ 删；任一失败就把已写的还原、把已删的写回。
    // 待删文件的前像同样落盘（stage(path, bytes) 的语义就是「回滚时把它写回」）
    let destroyedCount = 0
    const removalFailures: string[] = []
    // 逐条记录**真的删掉**的路径（全量，不再切 20 条）：它与预览的 workspace.removals 同源同序，
    // 界面把两份清单当作同一件事（「预览说会删的 = 实际删的」）。
    const removedPaths: string[] = []
    let removed = 0
    for (const target of removal.paths) {
      try {
        const bytes = await fs.readFile(target)
        if (bytes.byteLength > this.deps.maxFileBytes) {
          pushDetail(detail, 'created-too-large ' + target)
          removal.skipped.push(target)
          continue
        }
        await stager.stage(target, bytes, { deleted: true })
        destroyedCount += 1
        await fs.rm(target, { force: true })
        removed += 1
        removedPaths.push(target)
      } catch (error) {
        removalFailures.push(target + ' ' + errorDetail(error))
      }
    }
    if (removalFailures.length > 0) {
      const rollbackFailed = await stager.rollback((target, bytes) => this.deps.writeFile(target, bytes))
      await stager.dispose()
      for (const line of removalFailures) pushDetail(detail, 'created-remove-failed ' + line)
      for (const line of rollbackFailed) pushDetail(detail, 'rolled-back-failed ' + line)
      detail.push(
        'restored=0 removed=0 failed=' + String(removalFailures.length) +
        ' rolledBack=' + String(preCount + destroyedCount - rollbackFailed.length) +
        ' unchanged=' + String(unchanged),
      )
      return {
        state: 'workspace', status: 'failed', reasonCode: 'restore-failed', detail,
        restored: 0, failed: removalFailures.length,
        leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
        removed: 0, removedPaths: [], createdSkipped: removal.skipped,
        createdSkippedCount: removal.skipped.length,
        createdSkippedTruncated: removal.truncated || removal.skipped.length > ROLLBACK_LEFTOVER_LIST_LIMIT,
        guidance: [{ code: 'rollback.guidance.workspaceRolledBack', detail: rollbackFailed.length > 0 ? rollbackFailed.join(' ') : undefined }],
      }
    }
    detail.push(
      'restored=' + String(restored) + ' verified=' + String(needed.length) + ' unchanged=' + String(unchanged) +
      ' leftovers=' + String(leftovers.count) + ' removed=' + String(removed) + ' createdSkipped=' + String(removal.skipped.length),
    )
    const segment: RollbackSegmentResult = {
      state: 'workspace', status: 'restored', detail,
      restored, failed: 0,
      leftovers: leftovers.leftovers, leftoversTruncated: leftovers.truncated,
      removed, removedPaths, createdSkipped: removal.skipped,
      createdSkippedCount: removal.skipped.length,
      createdSkippedTruncated: removal.truncated || removal.skipped.length > ROLLBACK_LEFTOVER_LIST_LIMIT,
      writtenBytes,
    }
    if (selectionSkipped > 0) segment.selectionSkipped = selectionSkipped
    if (foreignSkipped > 0) segment.foreignSkipped = foreignSkipped
    if (mergedCount > 0) { segment.mergedCount = mergedCount; segment.mergedPaths = mergedPaths }
    if (conflictCount > 0) { segment.conflictCount = conflictCount; segment.conflictPaths = conflictPaths }
    if (unavailableCount > 0) { segment.unavailableCount = unavailableCount; segment.unavailablePaths = unavailablePaths }
    if (externalCount > 0) { segment.externalCount = externalCount; segment.externalPaths = externalPaths }
    if (concurrentCount > 0) { segment.concurrentCount = concurrentCount; segment.concurrentPaths = concurrentPaths }
    // 捕获不完整 ⇒ 一条都没删：如实回报原因（界面据此说「因为捕获不完整，一条都没动」）
    if (removal.refused !== null) segment.createdRefusedReason = removal.refused
    // 全部写入 / 删除都成功 ⇒ 先落 done 标记（这条前像不再是「中断的回退」），再清前像字节。
    await stager.finish()
    // 前像字节用完即清（成功路径）：留在磁盘上只会变成无人认领的残留
    await stager.dispose()
    return segment
  }

  /**
   * S3：会话回退 = 在目标回合前的稳定边界 **fork 子会话**。
   * 原会话日志**只读**：本方法不写任何字节（旧版的静止期门 / 分叉门 / 字节写回全部下线）。
   */
  async restoreSession(track: RollbackTrack<RollbackSessionPayload>): Promise<RollbackSegmentResult> {
    const payload = track.payload
    if (!track.ok || payload === null) {
      return this.emptySegment('session', track.reasonCode ?? 'capture-failed', 'track-not-ok')
    }
    if (payload.sessionId === null) {
      const segment = this.emptySegment('session', 'session-missing', 'sessionId=null')
      segment.status = 'failed'
      return segment
    }
    if (payload.boundarySeq === null) {
      const segment = this.emptySegment('session', 'no-boundary', 'turn=' + String(payload.turnSeq ?? 'unknown') + ' startSeq=0')
      segment.status = 'failed'
      return segment
    }
    if (this.deps.forkSeam === undefined) {
      const segment = this.emptySegment('session', 'session-fork-unavailable', 'no fork seam injected')
      segment.status = 'failed'
      segment.guidance = [{ code: 'rollback.guidance.forkUnavailable', detail: payload.sessionId }]
      return segment
    }
    try {
      const outcome = await this.deps.forkSeam({ sessionId: payload.sessionId, boundarySeq: payload.boundarySeq })
      if (!outcome.ok) {
        const segment = this.emptySegment('session', outcome.code, outcome.detail ?? outcome.code)
        segment.status = 'failed'
        return segment
      }
      // 归位失败（宿主三档都没命中）**不静默**：会话确实回退了，但它会在侧栏落到
      // 「未分组」——多一条指引如实说明，别让用户以为回退把对话"弄丢了"。
      const notAttached = typeof outcome.warning === 'string' && outcome.warning !== ''
      return {
        state: 'session',
        status: 'restored',
        detail: [
          'forked session=' + payload.sessionId,
          'boundary=' + String(payload.boundarySeq),
          'child=' + outcome.childSessionId,
          'logUnchanged=true',
          'workspaceAttached=' + (notAttached ? 'false' : 'true'),
        ],
        restored: 1,
        failed: 0,
        leftovers: [],
        leftoversTruncated: false,
        childSessionId: outcome.childSessionId,
        guidance: notAttached
          ? [
            { code: 'rollback.guidance.sessionForked', detail: outcome.childSessionId },
            { code: 'rollback.guidance.sessionNotAttached', detail: outcome.childSessionId },
          ]
          : [{ code: 'rollback.guidance.sessionForked', detail: outcome.childSessionId }],
      }
    } catch (error) {
      const segment = this.emptySegment('session', 'fork-failed', errorDetail(error))
      segment.status = 'failed'
      return segment
    }
  }

  /* -------------------------------------------------------------- 删除 */

  /**
   * 删除一个回滚点。保护点与 guard 点**一律拒绝**（「不删被保护点」，用户删不掉 guard；
   * guard 的增长靠两道自动淘汰收敛 —— 每会话 `maxGuardsPerSession`（20）与全局 `maxGuards`（50），
   * 见 ROLLBACK_MAX_GUARDS_PER_SESSION / ROLLBACK_MAX_GUARDS），
   * 没有 force 后门。成功后回收无人引用的对象（best-effort）。
   *
   * 整段「读 → 判 → 写 → 回收」都在 {@link withLedgerWriteLock} 队列里：否则并发的自动留点
   * 会在本方法的读与写之间插入一次 append，把刚删掉的点**复活**（评审 20 轮实测 12 轮复现）。
   */
}
