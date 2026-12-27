/**
 * 回合自动留点器（RollbackAutoTracker）与宿主事件/会话窄化。
 *
 * 从 `rollback-point.ts` 拆出，通过结构端口 `RollbackAutoTrackerEnginePort` 与引擎解耦，
 * 避免反向 import `rollback-point.ts`。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

import { projectKeyOf } from '../session-select.ts'
import type { RollbackWriteRecorder } from '../rollback-attribution.ts'
import { errorDetail } from './rollback-undo-stager.ts'
import type {
  RollbackCode,
  RollbackGuidance,
  RollbackPointKind,
  RollbackPointRecord,
  RollbackPointSummary,
} from '../rollback-types.ts'

export const ROLLBACK_DEFAULT_POLL_INTERVAL_MS = 5_000

export interface RollbackActivityPort {
  hasDataFor(sessionId: string): boolean
  sessionsActiveAt(at: number, toleranceMs?: number): string[]
}

export interface RollbackActivityRecorder {
  noteActivity(sessionId: string, at?: number): void
}

export interface RollbackSessionBinding {
  sessionId: string
  /** 会话单元键 <projectKey>/<sessionId>（界面展示 / 归属） */
  unitId?: string | null
  /** 会话日志绝对路径（能拿到就给；只作审计，回退走 fork） */
  logPath?: string | null
  /** 工作区快照分块（通常 = 会话 cwd）；缺省 = 只留会话态（该点 incomplete） */
  chunks?: readonly string[]
  /**
   * 父会话 id（t9）：活会话头里有 `parentSession` / `parentSessionId` 就带出来。
   * 它**不改变任何留点行为**（点仍只属于本会话），只服务于「这条 replay 出来的回合是不是继承的」判据。
   */
  parentSessionId?: string | null
  /**
   * 该会话的历史是不是**从父会话播种**来的（`isSeeded` / `seedLength`，t9）。
   * 只有 true 的父子关系才进继承链 —— 子代理会话的回合号是它自己的，按同回合上溯会误命中。
   */
  forked?: boolean
}

export interface RollbackTrackedEvent {
  sessionId: string
  seq: number
  type: string
  data?: unknown
  surfaceOp?: string
}

function isPendingInputEvent(event: RollbackTrackedEvent): boolean {
  if (event.type === 'agent/inbox/spliced') return true
  return event.type === 'user/message' && event.surfaceOp === 'append'
}

export function turnOfData(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null
  const turn = (data as { turn?: unknown }).turn
  return typeof turn === 'number' && Number.isFinite(turn) ? turn : null
}

/** `RollbackAutoTracker` 所需的最小引擎端口（结构类型，避免耦合到引擎实现类）。 */
export interface RollbackAutoTrackerEnginePort {
  capturePoint(input: {
    kind?: RollbackPointKind
    sessionId?: string | null
    unitId?: string | null
    sessionLogPath?: string | null
    turnSeq?: number | null
    boundarySeq?: number | null
    boundaryEndSeq?: number | null
    chunks?: readonly string[]
    note?: string | null
    signal?: AbortSignal
  }): Promise<{
    ok: boolean
    code: RollbackCode
    detail?: string
    point?: RollbackPointRecord
    guidance: RollbackGuidance[]
  }>
  noteSessionBinding(binding: RollbackSessionBinding): void
  ancestorIdsOf(sessionId: string): string[]
  ancestorPointForTurn(sessionId: string, turn: number): Promise<RollbackPointSummary | null>
}

export interface RollbackTrackerOptions {
  engine: RollbackAutoTrackerEnginePort
  now?: () => number
  /** 轮询回退间隔（≤5 s） */
  pollIntervalMs?: number
  log?: (line: string) => void
  /** 会话日志 stat 探针（轮询回退用） */
  statSessionLog?: (logPath: string) => Promise<{ size: number; mtimeMs: number } | undefined>
  /** 写入归属采集器（2026-10-17 定案 B） */
  attribution?: RollbackWriteRecorder
  /** 会话活跃时间窗采集器（2026-10-18） */
  activity?: RollbackActivityRecorder
}

export interface RollbackTrackerResult {
  captured: boolean
  pointId?: string
  code?: RollbackCode
  detail?: string
}

export type RollbackEventNarrowResult =
  | { ok: true; event: RollbackTrackedEvent }
  | { ok: false; code: RollbackCode; detail: string }

/**
 * 把 DSH 的 session/event 载荷窄化成留点器认识的最小形状（seq / type / 透传 data）。
 */
export function rollbackTrackedEventOf(sessionId: string, event: unknown): RollbackEventNarrowResult {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, code: 'invalid-input', detail: 'session-id-missing' }
  }
  if (event === null || typeof event !== 'object') {
    return { ok: false, code: 'invalid-input', detail: 'event-not-object' }
  }
  const seq = (event as { seq?: unknown }).seq
  if (typeof seq !== 'number' || !Number.isFinite(seq)) {
    return { ok: false, code: 'invalid-input', detail: 'event-seq-missing' }
  }
  const type = (event as { type?: unknown }).type
  if (typeof type !== 'string' || type === '') {
    return { ok: false, code: 'invalid-input', detail: 'event-type-missing' }
  }
  const out: RollbackTrackedEvent = { sessionId, seq, type }
  const data = (event as { data?: unknown }).data
  if (data !== undefined) out.data = data
  const surfaceOp = (event as { surfaceOp?: unknown }).surfaceOp
  if (typeof surfaceOp === 'string' && surfaceOp !== '') out.surfaceOp = surfaceOp
  return { ok: true, event: out }
}

export type RollbackBindingNarrowResult =
  | { ok: true; binding: RollbackSessionBinding; chunkless: 'cwd-missing' | 'cwd-not-absolute' | null }
  | { ok: false; code: RollbackCode; detail: string }

export function rollbackSessionBindingOf(session: unknown): RollbackBindingNarrowResult {
  if (session === null || typeof session !== 'object') {
    return { ok: false, code: 'invalid-input', detail: 'session-not-object' }
  }
  const id = (session as { id?: unknown }).id
  if (typeof id !== 'string' || id === '') {
    return { ok: false, code: 'invalid-input', detail: 'session-id-missing' }
  }
  const header = (session as { header?: unknown }).header
  const headerRecord = header !== null && typeof header === 'object' ? header as Record<string, unknown> : null
  if (headerRecord?.['origin'] === 'subagent') {
    return { ok: false, code: 'subagent-session', detail: 'origin=subagent session=' + id }
  }
  const cwd = headerRecord?.['cwd']
  const fork: { parentSessionId?: string; forked?: boolean } = {}
  if (headerRecord !== null) {
    for (const key of ['parentSession', 'parentSessionId'] as const) {
      const value = headerRecord[key]
      if (typeof value === 'string' && value !== '') { fork.parentSessionId = value; break }
    }
    if (headerRecord['isSeeded'] === true || typeof headerRecord['seedLength'] === 'number') fork.forked = true
  }
  if (typeof cwd !== 'string' || cwd === '') return { ok: true, binding: { sessionId: id, ...fork }, chunkless: 'cwd-missing' }
  if (!path.isAbsolute(cwd)) return { ok: true, binding: { sessionId: id, ...fork }, chunkless: 'cwd-not-absolute' }
  const binding: RollbackSessionBinding = { sessionId: id, chunks: [cwd], unitId: projectKeyOf(cwd) + '/' + id, ...fork }
  return { ok: true, binding, chunkless: null }
}

/**
 * 回合自动留点器（S1）。
 */
export class RollbackAutoTracker {
  private readonly engine: RollbackAutoTrackerEnginePort
  private readonly nowFn: () => number
  private readonly pollIntervalMs: number
  private readonly log: ((line: string) => void) | undefined
  private readonly statSessionLog: ((logPath: string) => Promise<{ size: number; mtimeMs: number } | undefined>) | undefined
  private readonly attribution: RollbackWriteRecorder | undefined
  private readonly activity: RollbackActivityRecorder | undefined
  private readonly bindings = new Map<string, RollbackSessionBinding>()
  private readonly open = new Map<string, { turn: number | null; startSeq: number; boundarySeq: number | null }>()
  private readonly pendingInput = new Map<string, number>()
  private readonly lastBoundary = new Map<string, number>()
  private readonly seenTurns = new Map<string, Set<string>>()
  private readonly lastStat = new Map<string, { size: number; mtimeMs: number }>()
  private timer: ReturnType<typeof setInterval> | null = null
  private mechanism: 'event' | 'poll' = 'event'
  private captureAbort = new AbortController()

  constructor(options: RollbackTrackerOptions) {
    this.engine = options.engine
    this.nowFn = options.now ?? (() => Date.now())
    this.pollIntervalMs = Math.min(
      options.pollIntervalMs ?? ROLLBACK_DEFAULT_POLL_INTERVAL_MS,
      ROLLBACK_DEFAULT_POLL_INTERVAL_MS,
    )
    this.log = options.log
    this.statSessionLog = options.statSessionLog
    this.attribution = options.attribution
    this.activity = options.activity
  }

  get mechanismKind(): 'event' | 'poll' {
    return this.mechanism
  }

  registerSession(binding: RollbackSessionBinding): void {
    this.bindings.set(binding.sessionId, binding)
    this.engine.noteSessionBinding(binding)
  }

  unregisterSession(sessionId: string): void {
    this.bindings.delete(sessionId)
    this.open.delete(sessionId)
    this.pendingInput.delete(sessionId)
    this.lastStat.delete(sessionId)
  }

  private warn(line: string): void {
    try { this.log?.(line) } catch { /* 日志失败绝不影响主流程 */ }
  }

  private async captureFor(binding: RollbackSessionBinding, info: {
    turn: number | null
    boundarySeq: number | null
    endSeq: number | null
  }): Promise<RollbackTrackerResult> {
    const result = await this.engine.capturePoint({
      kind: 'auto',
      sessionId: binding.sessionId,
      unitId: binding.unitId ?? null,
      sessionLogPath: binding.logPath ?? null,
      turnSeq: info.turn,
      boundarySeq: info.boundarySeq,
      boundaryEndSeq: info.endSeq,
      chunks: binding.chunks ?? [],
      note: this.mechanism === 'poll' ? 'auto:poll' : 'auto:turn',
      signal: this.captureAbort.signal,
    })
    if (result.ok !== true || result.point === undefined) {
      return { captured: false, code: result.code, detail: result.detail }
    }
    if (info.turn !== null) {
      const seen = this.seenTurns.get(binding.sessionId) ?? new Set<string>()
      seen.add(String(info.turn))
      this.seenTurns.set(binding.sessionId, seen)
    }
    if (info.endSeq !== null) this.lastBoundary.set(binding.sessionId, info.endSeq)
    return { captured: true, pointId: result.point.id, code: result.code }
  }

  async noteEvent(event: RollbackTrackedEvent): Promise<RollbackTrackerResult> {
    try {
      this.mechanism = 'event'
      this.activity?.noteActivity(event.sessionId, this.nowFn())
      const binding = this.bindings.get(event.sessionId)
      if (binding === undefined) return { captured: false, code: 'invalid-input', detail: 'unknown-session ' + event.sessionId }
      if (!this.open.has(event.sessionId) && !this.pendingInput.has(event.sessionId) && isPendingInputEvent(event)) {
        this.pendingInput.set(event.sessionId, event.seq)
      }
      if (event.type === 'turn/start') {
        const inputSeq = this.pendingInput.get(event.sessionId)
        const from = inputSeq ?? event.seq
        const turn = turnOfData(event.data)
        this.open.set(event.sessionId, {
          turn,
          startSeq: event.seq,
          boundarySeq: from > 0 ? from - 1 : null,
        })
        this.pendingInput.delete(event.sessionId)
        if (turn !== null) {
          const seen = this.seenTurns.get(event.sessionId)
          if (seen !== undefined && seen.has(String(turn))) return { captured: false, detail: 'already-captured turn=' + String(turn) }
          const inheritedFrom = await this.inheritedTurnOf(binding, turn)
          if (inheritedFrom !== null) {
            return { captured: false, detail: 'inherited-turn from=' + inheritedFrom + ' turn=' + String(turn) }
          }
        }
        return await this.captureFor(binding, {
          turn,
          boundarySeq: from > 0 ? from - 1 : null,
          endSeq: null,
        })
      }
      if (event.type === 'tool/call') {
        this.attribution?.noteToolCall(event.sessionId, event.data)
        return { captured: false }
      }
      if (event.type !== 'turn/end') return { captured: false }
      this.open.delete(event.sessionId)
      this.lastBoundary.set(event.sessionId, event.seq)
      return { captured: false }
    } catch (error) {
      this.warn('rollback tracker noteEvent failed: ' + errorDetail(error))
      return { captured: false, code: 'capture-failed', detail: errorDetail(error) }
    }
  }

  private async inheritedTurnOf(binding: RollbackSessionBinding, turn: number): Promise<string | null> {
    const parent = binding.parentSessionId
    if (binding.forked !== true || typeof parent !== 'string' || parent === '') return null
    for (const ancestor of [parent, ...this.engine.ancestorIdsOf(binding.sessionId)]) {
      if (this.seenTurns.get(ancestor)?.has(String(turn)) === true) return ancestor
    }
    const hit = await this.engine.ancestorPointForTurn(binding.sessionId, turn)
    return hit === null ? null : (hit.sessionId ?? parent)
  }

  private async defaultStat(logPath: string): Promise<{ size: number; mtimeMs: number } | undefined> {
    try {
      const stat = await fs.stat(logPath)
      return { size: stat.size, mtimeMs: stat.mtimeMs }
    } catch {
      return undefined
    }
  }

  async pollOnce(): Promise<RollbackTrackerResult[]> {
    const out: RollbackTrackerResult[] = []
    for (const binding of this.bindings.values()) {
      const logPath = binding.logPath
      if (logPath === undefined || logPath === null || logPath === '') continue
      let stat: { size: number; mtimeMs: number } | undefined
      try {
        stat = this.statSessionLog !== undefined ? await this.statSessionLog(logPath) : await this.defaultStat(logPath)
      } catch (error) {
        this.warn('rollback tracker stat failed: ' + errorDetail(error))
        continue
      }
      if (stat === undefined) continue
      const prev = this.lastStat.get(binding.sessionId)
      this.lastStat.set(binding.sessionId, stat)
      if (prev === undefined) continue
      if (prev.size === stat.size && prev.mtimeMs === stat.mtimeMs) continue
      out.push(await this.captureFor(binding, { turn: null, boundarySeq: null, endSeq: null }))
    }
    return out
  }

  start(): void {
    if (this.timer !== null) return
    if (this.captureAbort.signal.aborted) this.captureAbort = new AbortController()
    this.mechanism = 'poll'
    this.timer = setInterval(() => {
      void this.pollOnce().catch((error) => { this.warn('rollback tracker poll failed: ' + errorDetail(error)) })
    }, this.pollIntervalMs)
    const handle = this.timer as unknown as { unref?: () => void }
    if (typeof handle.unref === 'function') handle.unref()
  }

  stop(): void {
    this.captureAbort.abort()
    if (this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }

  now(): number {
    return this.nowFn()
  }
}
