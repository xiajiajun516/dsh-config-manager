/**
 * 回滚点 fork 继承链（t9）：日志头读取、祖先上溯与继承视图生成。
 *
 * 从 `rollback-point.ts` 拆出，保持单向依赖（不 import `rollback-point.ts`）。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { isSessionLogName } from '../../utils/session-log.ts'
import { decodeZstdFrame, scanZstdFrames, zstdAvailable, ZSTD_MAGIC } from '../../utils/zstd-frame.ts'
import { entrySummaryOf, type RollbackLedgerManifestEntry } from '../rollback-ledger.ts'
import type { RollbackSessionBinding } from './rollback-auto-tracker.ts'
import type { RollbackPointSummary } from '../rollback-types.ts'

export const ROLLBACK_FORK_LINKS_MAX_READS = 500
export const ROLLBACK_FORK_LINKS_TTL_MS = 15_000
export const ROLLBACK_ANCESTOR_MAX_DEPTH = 8
export const ROLLBACK_INHERITED_VIEW_MAX = 100
export const ROLLBACK_INHERITED_LEDGER_TTL_MS = 2_000

/** 会话日志头的 fork 视图（只读；读不到 = 不建链） */
export interface SessionForkHeader {
  id: string
  parentSessionId: string | null
  /** true = 历史是从父会话**播种**来的（isSeeded / seedLength）—— 只有这种才允许按回合上溯 */
  forked: boolean
}

const FORK_HEADER_SCAN_BYTES = 64 * 1024

/**
 * 读一个会话日志头的 fork 视图（只读、有界、失败一律 null）。
 */
export async function readSessionForkHeader(logPath: string): Promise<SessionForkHeader | null> {
  if (!zstdAvailable()) return null
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null
  try {
    handle = await fs.open(logPath, 'r')
    const buffer = Buffer.allocUnsafe(FORK_HEADER_SCAN_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, FORK_HEADER_SCAN_BYTES, 0)
    const bytes = buffer.subarray(0, bytesRead)
    if (bytes.length < 4 || bytes.readUInt32LE(0) !== ZSTD_MAGIC) return null
    const first = scanZstdFrames(bytes, 1).frames[0]
    if (first === undefined) return null
    const line = decodeZstdFrame(bytes.subarray(first.start, first.end)).toString('utf8').split('\n')[0] ?? ''
    if (line === '') return null
    const parsed: unknown = JSON.parse(line)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const rec = parsed as Record<string, unknown>
    const id = rec['id']
    if (typeof id !== 'string' || id === '') return null
    let parent: string | null = null
    for (const key of ['parentSession', 'parentSessionId'] as const) {
      const value = rec[key]
      if (typeof value === 'string' && value !== '') { parent = value; break }
    }
    const forked = rec['isSeeded'] === true
      || (typeof rec['seedLength'] === 'number' && Number.isFinite(rec['seedLength']))
    return { id, parentSessionId: parent, forked }
  } catch {
    return null
  } finally {
    try { await handle?.close() } catch { /* 关不掉不影响结论 */ }
  }
}

/**
 * `unitId`（`<projectKey>/<sessionId>`）→ 项目键段；形状不符 / 可疑段一律 null（绝不拼可疑路径）。
 */
export function unitProjectKeyOf(unitId: string | null | undefined): string | null {
  if (typeof unitId !== 'string' || unitId === '') return null
  const parts = unitId.split('/').filter((part) => part !== '')
  const first = parts[0]
  if (parts.length < 2 || first === undefined || first === '') return null
  if (first === '.' || first === '..' || first.includes('\\') || first.includes(':') || first.includes('/')) return null
  return first
}

/** 同项目键下的子会话 unitId（`<projectKey>/<childId>`）；项目键拿不到就 null。 */
export function childUnitIdOf(ancestorUnitId: string | null, childSessionId: string): string | null {
  const projectKey = unitProjectKeyOf(ancestorUnitId)
  return projectKey === null ? null : projectKey + '/' + childSessionId
}

/**
 * 管理 fork 继承链缓存、台账快照缓存与只读继承视图生成。
 */
export class RollbackLineageIndex {
  private readonly forkLinks = new Map<string, string>()
  private readonly forkHeaderCache = new Map<string, { mtimeMs: number; size: number; header: SessionForkHeader | null }>()
  private forkLinksAt = 0
  private forkLinksComplete = true
  private ledgerSnapshotCache: { at: number; entries: RollbackLedgerManifestEntry[] } | null = null

  get links(): ReadonlyMap<string, string> {
    return this.forkLinks
  }

  get complete(): boolean {
    return this.forkLinksComplete
  }

  noteSessionBinding(binding: RollbackSessionBinding): void {
    const parent = binding.parentSessionId
    if (binding.forked !== true || typeof parent !== 'string' || parent === '') return
    if (parent === binding.sessionId) return
    this.forkLinks.set(binding.sessionId, parent)
  }

  ancestorIdsOf(sessionId: string): string[] {
    const out: string[] = []
    const seen = new Set<string>([sessionId])
    let current = sessionId
    for (let depth = 0; depth < ROLLBACK_ANCESTOR_MAX_DEPTH; depth += 1) {
      const parent = this.forkLinks.get(current)
      if (parent === undefined || seen.has(parent)) break
      seen.add(parent)
      out.push(parent)
      current = parent
    }
    return out
  }

  async ledgerSnapshot(
    now: number,
    readManifest: () => Promise<{ entries: RollbackLedgerManifestEntry[]; error?: string }>,
  ): Promise<RollbackLedgerManifestEntry[]> {
    if (this.ledgerSnapshotCache !== null && now - this.ledgerSnapshotCache.at < ROLLBACK_INHERITED_LEDGER_TTL_MS) {
      return this.ledgerSnapshotCache.entries
    }
    const ledger = await readManifest()
    this.ledgerSnapshotCache = { at: now, entries: ledger.entries }
    return ledger.entries
  }

  async ancestorPointForTurn(
    sessionId: string,
    turn: number,
    now: number,
    readManifest: () => Promise<{ entries: RollbackLedgerManifestEntry[]; error?: string }>,
  ): Promise<RollbackPointSummary | null> {
    if (!Number.isFinite(turn)) return null
    const ancestors = this.ancestorIdsOf(sessionId)
    if (ancestors.length === 0) return null
    const records = await this.ledgerSnapshot(now, readManifest)
    for (const ancestor of ancestors) {
      const hit = records.find((r) => r.sessionId === ancestor && r.turnSeq === turn)
      if (hit !== undefined) return entrySummaryOf(hit)
    }
    return null
  }

  private async readForkHeaderCached(logPath: string): Promise<SessionForkHeader | null> {
    let info: Awaited<ReturnType<typeof fs.stat>> | null = null
    try { info = await fs.stat(logPath) } catch { info = null }
    if (info === null) return null
    const cached = this.forkHeaderCache.get(logPath)
    if (cached !== undefined && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.header
    const header = await readSessionForkHeader(logPath)
    this.forkHeaderCache.set(logPath, { mtimeMs: info.mtimeMs, size: info.size, header })
    return header
  }

  async refreshForkLinks(
    entries: readonly RollbackLedgerManifestEntry[],
    sessionsRoot: string,
    now: number,
  ): Promise<void> {
    if (this.forkLinksAt !== 0 && now - this.forkLinksAt < ROLLBACK_FORK_LINKS_TTL_MS) return
    this.forkLinksAt = now
    const projectKeys = new Set<string>()
    for (const entry of entries) {
      const key = unitProjectKeyOf(entry.unitId)
      if (key !== null) projectKeys.add(key)
    }
    if (projectKeys.size === 0) {
      this.forkLinksComplete = true
      return
    }
    let reads = 0
    let complete = true
    for (const projectKey of projectKeys) {
      if (!complete) break
      const dir = path.join(sessionsRoot, projectKey)
      let dirEntries: Array<{ name: string; isDirectory(): boolean }>
      try {
        dirEntries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of dirEntries) {
        if (!entry.isDirectory()) continue
        if (reads >= ROLLBACK_FORK_LINKS_MAX_READS) { complete = false; break }
        const sessionDir = path.join(dir, entry.name)
        let names: string[]
        try { names = await fs.readdir(sessionDir) } catch { continue }
        const logs = names.filter((name) => isSessionLogName(name)).sort()
        const picked = logs[logs.length - 1]
        if (picked === undefined) continue
        reads += 1
        const header = await this.readForkHeaderCached(path.join(sessionDir, picked))
        if (header === null || header.parentSessionId === null || !header.forked) continue
        if (header.parentSessionId === header.id) continue
        this.forkLinks.set(header.id, header.parentSessionId)
      }
    }
    this.forkLinksComplete = complete
  }

  inheritedViews(manifest: readonly RollbackLedgerManifestEntry[]): { entries: RollbackPointSummary[]; truncated: boolean } {
    const entries: RollbackPointSummary[] = []
    let truncated = false
    const ownTurnsOf = (sessionId: string): Set<number> => {
      const out = new Set<number>()
      for (const entry of manifest) {
        if (entry.sessionId === sessionId && entry.turnSeq !== null) out.add(entry.turnSeq)
      }
      return out
    }
    for (const child of this.forkLinks.keys()) {
      const chain = this.ancestorIdsOf(child)
      if (chain.length === 0) continue
      const own = ownTurnsOf(child)
      const pickedTurns = new Set<number>()
      for (const ancestor of chain) {
        for (const entry of manifest) {
          if (entry.sessionId !== ancestor || entry.turnSeq === null) continue
          if (own.has(entry.turnSeq)) continue
          if (pickedTurns.has(entry.turnSeq)) continue
          if (entries.length >= ROLLBACK_INHERITED_VIEW_MAX) { truncated = true; break }
          pickedTurns.add(entry.turnSeq)
          entries.push({
            ...entrySummaryOf(entry),
            sessionId: child,
            unitId: childUnitIdOf(entry.unitId, child),
            inheritedFrom: entry.id,
            inheritedSessionId: entry.sessionId,
          })
        }
        if (truncated) break
      }
      if (truncated) break
    }
    return { entries, truncated }
  }
}
