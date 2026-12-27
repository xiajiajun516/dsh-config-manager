/**
 * 回滚点留存淘汰（S6）、字节预算淘汰、载荷增量化与路径折叠工具。
 *
 * 从 `rollback-point.ts` 拆出，保持单向依赖（不 import `rollback-point.ts`）。
 */
import path from 'node:path'

import type { RollbackLedger, RollbackLedgerManifestEntry, RollbackLedgerPrepared } from '../rollback-ledger.ts'
import type {
  RollbackPointRecord,
  RollbackWorkspaceFile,
  RollbackWorkspacePayload,
} from '../rollback-types.ts'

export function win32Fold(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

export function pathKey(value: string): string {
  return win32Fold(path.resolve(value))
}

export function sameChunks(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * 写盘前把 `file.object` 字段剥掉（值恒等于 `file.sha256`；读回时由 ledger 自动补齐）。
 */
export function compactPayloadForStorage(payload: RollbackWorkspacePayload): RollbackWorkspacePayload {
  const strip = (list: RollbackWorkspaceFile[] | null | undefined): RollbackWorkspaceFile[] | null | undefined => {
    if (!Array.isArray(list)) return list
    return list.map((file) => {
      const copy: Record<string, unknown> = { ...file }
      delete copy['object']
      return copy as unknown as RollbackWorkspaceFile
    })
  }
  const delta = payload.delta
  return {
    ...payload,
    files: strip(payload.files) as RollbackWorkspaceFile[],
    ...(delta === undefined
      ? {}
      : { delta: { ...delta, ...(delta.added === undefined ? {} : { added: strip(delta.added) as RollbackWorkspaceFile[] }) } }),
  }
}

const ROLLBACK_DELTA_CHAIN_LIMIT = 8
const ROLLBACK_DELTA_MAX_RATIO = 0.6

export interface RollbackDeltaBase {
  hash: string
  chain: string[]
  chunks: string[]
  entries: Map<string, string>
}

export function digestKeyOf(file: RollbackWorkspaceFile): string {
  return String(file.sha256) + ':' + String(file.bytes) + ':' + String(file.chunk)
}

function payloadDiffAgainstDigest(
  payload: RollbackWorkspacePayload,
  baseEntries: ReadonlyMap<string, string>,
): { added: RollbackWorkspaceFile[]; removed: string[] } {
  const added: RollbackWorkspaceFile[] = []
  const currentPaths = new Set<string>()
  for (const file of payload.files) {
    currentPaths.add(file.path)
    if (baseEntries.get(file.path) !== digestKeyOf(file)) added.push(file)
  }
  const removed: string[] = []
  for (const pathItem of baseEntries.keys()) {
    if (!currentPaths.has(pathItem)) removed.push(pathItem)
  }
  return { added, removed }
}

function buildPayloadDelta(
  payload: RollbackWorkspacePayload,
  baseHash: string,
  baseChain: readonly string[],
  diff: { added: RollbackWorkspaceFile[]; removed: string[] },
): RollbackWorkspacePayload | null {
  if (baseHash === '') return null
  const delta: RollbackWorkspacePayload = {
    ...payload,
    files: null as unknown as RollbackWorkspaceFile[],
    delta: { base: baseHash, baseChain: [...baseChain], removed: diff.removed, added: diff.added },
  }
  if (JSON.stringify(delta).length >= JSON.stringify(payload).length * ROLLBACK_DELTA_MAX_RATIO) return null
  return delta
}

export interface RollbackRetentionLimits {
  maxRecords: number
  maxRecordsPerSession: number
  maxGuards: number
  maxGuardsPerSession: number
}

/**
 * S6 条数淘汰：protected 永不删，guard 与 auto 各自按「每会话 → 全局」两级只删最旧。
 */
export function selectPruneEntries(
  entries: readonly RollbackLedgerManifestEntry[],
  limits: RollbackRetentionLimits,
): { kept: RollbackLedgerManifestEntry[]; removed: string[] } {
  const kept: RollbackLedgerManifestEntry[] = []
  const guards: RollbackLedgerManifestEntry[] = []
  const prunable: RollbackLedgerManifestEntry[] = []
  for (const entry of entries) {
    if (entry.protected) kept.push(entry)
    else if (entry.kind === 'guard') guards.push(entry)
    else prunable.push(entry)
  }
  const newestFirst = (a: RollbackLedgerManifestEntry, b: RollbackLedgerManifestEntry): number =>
    a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0
  guards.sort(newestFirst)
  const guardsPerSession = new Map<string, number>()
  const withinGuardSession: RollbackLedgerManifestEntry[] = []
  for (const entry of guards) {
    const key = entry.sessionId ?? ''
    const used = guardsPerSession.get(key) ?? 0
    if (used >= limits.maxGuardsPerSession) continue
    guardsPerSession.set(key, used + 1)
    withinGuardSession.push(entry)
  }
  kept.push(...withinGuardSession.slice(0, Math.max(0, limits.maxGuards)))

  prunable.sort(newestFirst)
  const perSession = new Map<string, number>()
  const withinSession: RollbackLedgerManifestEntry[] = []
  for (const entry of prunable) {
    const key = entry.sessionId ?? ''
    const used = perSession.get(key) ?? 0
    if (used >= limits.maxRecordsPerSession) continue
    perSession.set(key, used + 1)
    withinSession.push(entry)
  }
  kept.push(...withinSession.slice(0, Math.max(0, limits.maxRecords)))
  const keptIds = new Set(kept.map((r) => r.id))
  const removed = entries.filter((r) => !keptIds.has(r.id)).map((r) => r.id)
  return { kept, removed }
}

/**
 * 字节预算淘汰：只淘汰最旧的 auto 点（guard / protected 永不淘汰）。
 */
export async function applyByteBudget(
  all: readonly RollbackLedgerManifestEntry[],
  keptInput: readonly RollbackLedgerManifestEntry[],
  extraBytes: number,
  protectedNewId: string | null,
  deps: {
    ledger: RollbackLedger
    ledgerBytesBudget: number
    warn: (line: string) => void
  },
): Promise<RollbackLedgerManifestEntry[]> {
  const kept = [...keptInput]
  const keptIds = new Set(kept.map((entry) => entry.id))
  const keptPayloads = new Set<string>()
  for (const entry of kept) {
    if (entry.workspace.payload !== null) keptPayloads.add(entry.workspace.payload)
  }
  let freed = 0
  const freedPayloads = new Set<string>()
  for (const entry of all) {
    if (keptIds.has(entry.id)) continue
    freed += entry.recordBytes
    const hash = entry.workspace.payload
    if (hash !== null && !keptPayloads.has(hash) && !freedPayloads.has(hash)) {
      freedPayloads.add(hash)
      freed += entry.workspace.payloadBytes
    }
  }
  const stats = await deps.ledger.stats()
  let bytes = stats.bytes - freed + extraBytes
  if (bytes <= deps.ledgerBytesBudget) return kept
  const refs = new Map<string, number>()
  for (const entry of kept) {
    const hash = entry.workspace.payload
    if (hash !== null) refs.set(hash, (refs.get(hash) ?? 0) + 1)
  }
  const candidates = kept
    .filter((entry) => !entry.protected && entry.kind === 'auto' && entry.id !== protectedNewId)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
  const victims = new Set<string>()
  for (const entry of candidates) {
    if (bytes <= deps.ledgerBytesBudget) break
    victims.add(entry.id)
    const index = kept.findIndex((item) => item.id === entry.id)
    if (index >= 0) kept.splice(index, 1)
    bytes -= entry.recordBytes
    const hash = entry.workspace.payload
    if (hash !== null) {
      const left = (refs.get(hash) ?? 1) - 1
      refs.set(hash, left)
      if (left <= 0) bytes -= entry.workspace.payloadBytes
    }
  }
  if (victims.size === 0) {
    if (bytes > deps.ledgerBytesBudget) {
      deps.warn('rollback ledger over budget: nothing prunable bytes=' + String(bytes) + ' budget=' + String(deps.ledgerBytesBudget))
    }
    return kept
  }
  deps.ledger.markEvicted(victims.size)
  deps.warn('rollback ledger over budget: evicted=' + String(victims.size) + ' bytes=' + String(bytes) + ' budget=' + String(deps.ledgerBytesBudget))
  return kept
}

export async function planDeltaStorage(
  record: RollbackPointRecord,
  entries: readonly RollbackLedgerManifestEntry[],
  deltaBase: RollbackDeltaBase | null,
  ledger: RollbackLedger,
): Promise<{ record: RollbackPointRecord; reuse: { hash: string; bytes: number; chain: string[] } | null }> {
  const full = { record, reuse: null }
  const payload = record.workspace.payload
  if (payload === null || record.workspace.ok !== true || payload.files.length === 0) return full
  if (payload.delta !== undefined) return full
  if (deltaBase !== null && sameChunks(deltaBase.chunks, payload.chunks)) {
    const diff = payloadDiffAgainstDigest(payload, deltaBase.entries)
    if (diff.added.length === 0 && diff.removed.length === 0) {
      const entry = entries.find((candidate) => candidate.workspace.payload === deltaBase.hash)
      if (entry !== undefined && (await ledger.hasPayload(deltaBase.hash))) {
        return { record, reuse: { hash: deltaBase.hash, bytes: entry.workspace.payloadBytes, chain: [...deltaBase.chain] } }
      }
    } else if (deltaBase.chain.length < ROLLBACK_DELTA_CHAIN_LIMIT) {
      const delta = buildPayloadDelta(payload, deltaBase.hash, deltaBase.chain, diff)
      if (delta !== null) {
        return {
          record: { ...record, workspace: { ...record.workspace, payload: compactPayloadForStorage(delta) } },
          reuse: null,
        }
      }
    }
  }
  return {
    record: { ...record, workspace: { ...record.workspace, payload: compactPayloadForStorage(payload) } },
    reuse: null,
  }
}

export function nextDeltaBase(
  record: RollbackPointRecord,
  prepared: RollbackLedgerPrepared,
): RollbackDeltaBase | null {
  const payload = record.workspace.payload
  const hash = prepared.payloadHash
  if (payload === null || hash === null) return null
  const entries = new Map<string, string>()
  for (const file of payload.files) entries.set(file.path, digestKeyOf(file))
  return {
    hash,
    chain: prepared.entry.workspace.payloadChain ?? [hash],
    chunks: [...payload.chunks],
    entries,
  }
}
