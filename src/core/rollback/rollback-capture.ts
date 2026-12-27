/**
 * 回滚点捕获引擎（对象仓读写、路径身份缓存、目录走查、会话与工作区捕获）。
 *
 * 从 `rollback-point.ts` 拆出，保持单向依赖（不 import `rollback-point.ts`）。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

import { atomicWriteFile } from '../../utils/atomic-write.ts'
import { sha256Hex } from '../../utils/hashing.ts'
import { isRecord } from '../../utils/guards.ts'
import { EXCLUDED_DEP_DIR_NAMES } from '../../utils/recursive-walk.ts'
import {
  builtinSensitiveReason,
  ignoreRelativePath,
  ignoreRuleMatches,
  loadIgnoreRules,
  type IgnoreRules,
} from '../rollback-ignore-rules.ts'
import { ByteGate, errorDetail, fileIdentityOf } from './rollback-undo-stager.ts'
import { pathKey, win32Fold } from './rollback-retention.ts'
import type {
  RollbackCode,
  RollbackPathIndex,
  RollbackSessionPayload,
  RollbackSkippedEntry,
  RollbackStateKind,
  RollbackTrack,
  RollbackWorkspaceFile,
  RollbackWorkspacePayload,
} from '../rollback-types.ts'

export const ROLLBACK_CAPTURE_STAT_BATCH = 128
export const ROLLBACK_CAPTURE_LIST_LIMIT = 200_000
export const ROLLBACK_UNWALKED_DIRS_LIMIT = 200
export const ROLLBACK_PATH_CACHE_VERSION = 1
export const ROLLBACK_PATH_CACHE_NAME = 'path-cache.json'

const OBJECT_WRITE_RETRY_CODES = ['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']
const MAX_WALK_DEPTH = 64
const OBJECT_KEY_RE = /^[0-9a-f]{64}$/

export interface RollbackFileStat {
  isFile: boolean
  size: number
  mtimeMs: number
  identity: string | null
  error?: string
}

interface RollbackPathCacheEntry {
  path: string
  sha256: string
  bytes: number
}

export interface ChunkWalkSink {
  skipped: RollbackSkippedEntry[]
  excludedDirs: RollbackSkippedEntry[]
  ignoredDirs: RollbackSkippedEntry[]
  ignoredDirCount: number
  unreadableDirs: string[]
  skippedCount: number
  skippedTruncated: boolean
}

export function hasAsarSegment(target: string): boolean {
  for (const segment of target.split(/[\\/]+/)) {
    if (segment.length > '.asar'.length && win32Fold(segment).endsWith('.asar')) return true
  }
  return false
}

export function isInsidePath(child: string, parent: string): boolean {
  const c = win32Fold(path.resolve(child))
  const p = win32Fold(path.resolve(parent))
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep)
}

export interface RollbackCaptureConfig {
  root: string
  objectsDir: string
  sessionsRoot: string
  maxFiles: number
  maxBytes: number
  maxFileBytes: number
  captureInFlightBytes: number
  maxSkippedEntries: number
  sessionMaxBytes: number
  captureConcurrency: number
  captureBudgetMs: number
  captureBudgetMinMs: number
  captureBudgetMaxMs: number
  readSeam?: (target: string) => Promise<Uint8Array>
  listChunkFilesHook?: RollbackCaptureStore['listChunkFiles']
  stamp: () => number
  warn: (line: string) => void
}

export class RollbackCaptureStore {
  private readonly cfg: RollbackCaptureConfig
  private captureBudgetMs: number
  private objectsDirReady = false
  private captureObjectNames: Set<string> | null = null
  private pathCache: Map<string, RollbackPathCacheEntry> | null = null

  constructor(cfg: RollbackCaptureConfig) {
    this.cfg = cfg
    this.captureBudgetMs = cfg.captureBudgetMs
  }

  get currentCaptureBudgetMs(): number {
    return this.captureBudgetMs
  }

  recordSkip(sink: ChunkWalkSink, bucket: 'skipped' | 'excluded' | 'ignored', entry: RollbackSkippedEntry): void {
    if (bucket === 'excluded') {
      if (sink.excludedDirs.length < this.cfg.maxSkippedEntries) sink.excludedDirs.push(entry)
      return
    }
    if (bucket === 'ignored') {
      sink.ignoredDirCount += 1
      if (sink.ignoredDirs.length < this.cfg.maxSkippedEntries) sink.ignoredDirs.push(entry)
      return
    }
    sink.skippedCount += 1
    if (sink.skipped.length < this.cfg.maxSkippedEntries) sink.skipped.push(entry)
    else sink.skippedTruncated = true
  }

  emptyTrack<TPayload = never>(
    kind: RollbackStateKind,
    capturedAt: number,
    code: RollbackCode,
    detail: string | null,
  ): RollbackTrack<TPayload> {
    return { kind, capturedAt, ok: false, degraded: false, fingerprint: null, reasonCode: code, reasonDetail: detail, payload: null }
  }

  private async ensureObjectsDir(): Promise<void> {
    if (this.objectsDirReady) return
    await fs.mkdir(this.cfg.objectsDir, { recursive: true })
    this.objectsDirReady = true
  }

  async writeObjectWithHash(bytes: Uint8Array, sha: string): Promise<string> {
    if (!OBJECT_KEY_RE.test(sha)) throw new Error('rollback object key invalid')
    const target = path.join(this.cfg.objectsDir, sha)
    if (!isInsidePath(target, this.cfg.objectsDir)) throw new Error('rollback object path escapes store')
    await this.ensureObjectsDir()
    let delay = 10
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fs.writeFile(target, bytes, { flag: 'wx' })
        this.captureObjectNames?.add(sha)
        return sha
      } catch (error) {
        const code = (error as { code?: unknown }).code
        if (code === 'EEXIST') return sha
        if (OBJECT_WRITE_RETRY_CODES.includes(code as string) && attempt < 3) {
          await new Promise<void>((resolve) => setTimeout(resolve, delay))
          delay *= 2
          continue
        }
        throw error
      }
    }
  }

  async objectExists(sha: string): Promise<boolean> {
    if (!OBJECT_KEY_RE.test(sha)) return false
    const target = path.join(this.cfg.objectsDir, sha)
    if (!isInsidePath(target, this.cfg.objectsDir)) return false
    try {
      await fs.access(target)
      return true
    } catch {
      return false
    }
  }

  async readObject(sha: string): Promise<Uint8Array> {
    if (!OBJECT_KEY_RE.test(sha)) throw new Error('rollback object key invalid')
    const target = path.join(this.cfg.objectsDir, sha)
    if (!isInsidePath(target, this.cfg.objectsDir)) throw new Error('rollback object path escapes store')
    return await fs.readFile(target)
  }

  async readPathIndex(index: RollbackPathIndex): Promise<string[]> {
    const raw = await this.readObject(index.object)
    if (sha256Hex(raw) !== index.object) throw new Error('rollback path index hash mismatch')
    const text = gunzipSync(raw).toString('utf8')
    if (text === '') return []
    const paths = text.split('\n')
    if (paths.length !== index.count) throw new Error('rollback path index count mismatch: ' + String(paths.length) + ' != ' + String(index.count))
    return paths
  }

  async captureSession(input: {
    sessionId: string | null
    logPath: string | null
    cursorSeq: number | null
    turnSeq: number | null
    boundarySeq: number | null
    boundaryEndSeq: number | null
  }): Promise<RollbackTrack<RollbackSessionPayload>> {
    const capturedAt = this.cfg.stamp()
    if (input.sessionId === null || input.sessionId === '') {
      return this.emptyTrack('session', capturedAt, 'session-missing', 'sessionId missing')
    }
    const payload: RollbackSessionPayload = {
      sessionId: input.sessionId,
      logPath: input.logPath,
      cursorSeq: input.cursorSeq,
      cursorBytes: null,
      mtimeMs: null,
      fingerprintKind: 'cursor',
      fingerprint: 'cursor:' + String(input.cursorSeq ?? 'unknown'),
      object: null,
      bytes: 0,
      turnSeq: input.turnSeq,
      boundarySeq: input.boundarySeq,
      boundaryEndSeq: input.boundaryEndSeq,
    }
    if (input.logPath === null || input.logPath === '') {
      return { kind: 'session', capturedAt, ok: true, degraded: false, fingerprint: payload.fingerprint, reasonCode: null, reasonDetail: null, payload }
    }
    try {
      const realRoot = await fs.realpath(this.cfg.sessionsRoot).catch(() => undefined)
      const realLog = await fs.realpath(input.logPath).catch(() => undefined)
      if (realLog === undefined) {
        return { kind: 'session', capturedAt, ok: true, degraded: true, fingerprint: payload.fingerprint, reasonCode: 'capture-degraded', reasonDetail: 'session-log-missing ' + input.logPath, payload }
      }
      if (realRoot === undefined || !isInsidePath(realLog, realRoot)) {
        return this.emptyTrack('session', capturedAt, 'session-out-of-root', realLog)
      }
      const stat = await fs.stat(realLog)
      if (!stat.isFile()) {
        return { kind: 'session', capturedAt, ok: true, degraded: true, fingerprint: payload.fingerprint, reasonCode: 'capture-degraded', reasonDetail: 'session-log-not-file ' + realLog, payload }
      }
      payload.logPath = realLog
      payload.cursorBytes = stat.size
      payload.mtimeMs = stat.mtimeMs
      payload.bytes = stat.size
      if (stat.size > this.cfg.sessionMaxBytes) {
        payload.fingerprintKind = 'size'
        payload.fingerprint = 'size:' + String(stat.size)
        return { kind: 'session', capturedAt, ok: true, degraded: true, fingerprint: payload.fingerprint, reasonCode: 'session-too-large', reasonDetail: realLog, payload }
      }
      const bytes = await fs.readFile(realLog)
      const sha = sha256Hex(bytes)
      await this.writeObjectWithHash(bytes, sha)
      payload.fingerprintKind = 'content'
      payload.fingerprint = sha
      payload.object = sha
      return { kind: 'session', capturedAt, ok: true, degraded: false, fingerprint: sha, reasonCode: null, reasonDetail: null, payload }
    } catch (error) {
      return { kind: 'session', capturedAt, ok: true, degraded: true, fingerprint: payload.fingerprint, reasonCode: 'capture-degraded', reasonDetail: errorDetail(error), payload }
    }
  }

  async listChunkFiles(
    chunk: string,
    sink: ChunkWalkSink,
    limit: number,
    collect?: string[],
    ignore?: IgnoreRules,
    shouldStop?: () => boolean,
  ): Promise<{ files: string[]; truncated: boolean; walkAborted: boolean; unwalkedDirs: string[] } | null> {
    if (hasAsarSegment(chunk)) {
      this.recordSkip(sink, 'skipped', { path: chunk, reason: 'asar-container' })
      return null
    }
    let stat
    try {
      stat = await fs.lstat(chunk)
    } catch {
      this.recordSkip(sink, 'skipped', { path: chunk, reason: 'missing' })
      return null
    }
    if (stat.isSymbolicLink()) {
      this.recordSkip(sink, 'skipped', { path: chunk, reason: 'link' })
      return null
    }
    if (stat.isFile()) return { files: [chunk], truncated: false, walkAborted: false, unwalkedDirs: [] }
    if (!stat.isDirectory()) {
      this.recordSkip(sink, 'skipped', { path: chunk, reason: 'not-a-file' })
      return null
    }
    const out: string[] = []
    let truncated = false
    let walkAborted = false
    let unwalkedDirs: string[] = []
    const stack: { dir: string; depth: number }[] = [{ dir: chunk, depth: 0 }]
    while (stack.length > 0) {
      if (shouldStop?.() === true) {
        truncated = true
        walkAborted = true
        unwalkedDirs = stack.length > ROLLBACK_UNWALKED_DIRS_LIMIT ? [] : stack.map((item) => item.dir)
        break
      }
      const item = stack.pop()
      if (item === undefined) break
      if (item.depth >= MAX_WALK_DEPTH) {
        sink.unreadableDirs.push(item.dir)
        continue
      }
      let entries
      try {
        entries = await fs.readdir(item.dir, { withFileTypes: true })
      } catch {
        sink.unreadableDirs.push(item.dir)
        continue
      }
      for (const entry of entries) {
        const full = path.join(item.dir, entry.name)
        if (hasAsarSegment(full)) {
          this.recordSkip(sink, 'skipped', { path: full, reason: 'asar-container' })
          continue
        }
        if (entry.isSymbolicLink()) {
          this.recordSkip(sink, 'skipped', { path: full, reason: 'link' })
          continue
        }
        if (entry.isDirectory()) {
          const dirName = win32Fold(entry.name)
          if (EXCLUDED_DEP_DIR_NAMES.includes(entry.name) || dirName === '.git') {
            this.recordSkip(sink, 'excluded', { path: full, reason: dirName === '.git' ? 'git-dir' : 'dep-dir' })
            continue
          }
          if (ignore !== undefined && this.ignoredByRules(ignore, full, true)) {
            this.recordSkip(sink, 'ignored', { path: full, reason: 'ignored' })
            continue
          }
          stack.push({ dir: full, depth: item.depth + 1 })
          continue
        }
        if (!entry.isFile()) {
          this.recordSkip(sink, 'skipped', { path: full, reason: 'not-a-file' })
          continue
        }
        collect?.push(full)
        const relPath = ignoreRelativePath(chunk, full)
        const sensitive = relPath === null ? null : builtinSensitiveReason(relPath)
        if (sensitive !== null) {
          this.recordSkip(sink, 'skipped', { path: full, reason: sensitive })
          continue
        }
        if (ignore !== undefined && this.ignoredByRules(ignore, full, false)) {
          this.recordSkip(sink, 'skipped', { path: full, reason: 'ignored' })
          continue
        }
        if (out.length >= limit) {
          truncated = true
          this.recordSkip(sink, 'skipped', { path: full, reason: 'budget-files' })
          continue
        }
        out.push(full)
      }
    }
    out.sort()
    return { files: out, truncated, walkAborted, unwalkedDirs }
  }

  async captureWorkspace(
    chunks: readonly string[],
    signal?: AbortSignal,
  ): Promise<RollbackTrack<RollbackWorkspacePayload>> {
    const capturedAt = this.cfg.stamp()
    if (chunks.length === 0) return this.emptyTrack('workspace', capturedAt, 'no-chunks', 'chunks empty')
    const deadline = capturedAt + this.captureBudgetMs
    const outOfBudget = (): boolean => signal?.aborted === true || this.cfg.stamp() >= deadline
    this.captureObjectNames = null
    const payload: RollbackWorkspacePayload = {
      chunks: [...chunks],
      files: [],
      skipped: [],
      excludedDirs: [],
      unreadableDirs: [],
      unreadableFiles: [],
      skippedCount: 0,
      skippedTruncated: false,
      ignoredDirCount: 0,
      ignoredDirs: [],
      ignoreIncomplete: false,
      truncated: false,
      bytes: 0,
    }
    let read = 0
    let sawChunk = false
    const walked: string[] = []
    const unwalked: string[] = []
    for (const chunk of chunks) {
      if (outOfBudget()) {
        payload.walkIncomplete = true
        payload.truncated = true
        unwalked.push(chunk)
        this.recordSkip(payload, 'skipped', { path: chunk, reason: 'budget-time' })
        break
      }
      if (!path.isAbsolute(chunk)) return this.emptyTrack('workspace', capturedAt, 'chunk-not-absolute', chunk)
      const resolved = path.resolve(chunk)
      const listFn = this.cfg.listChunkFilesHook ?? this.listChunkFiles.bind(this)
      const listed = await listFn(resolved, payload, ROLLBACK_CAPTURE_LIST_LIMIT, walked, await loadIgnoreRules(resolved), outOfBudget)
      if (listed === null) continue
      sawChunk = true
      if (listed.truncated) payload.truncated = true
      if (listed.walkAborted) {
        payload.walkIncomplete = true
        for (const dir of listed.unwalkedDirs) unwalked.push(dir)
      }
      read += await this.captureChunkCandidates(resolved, listed.files, Math.max(0, this.cfg.maxFiles - read), payload, outOfBudget)
    }
    if (unwalked.length > 0) payload.unwalkedDirs = [...new Set(unwalked)].sort()

    if (!sawChunk && payload.files.length === 0 && !payload.truncated) {
      return this.emptyTrack('workspace', capturedAt, 'chunk-not-found', chunks.join(' '))
    }
    const proven = new Set<string>()
    for (const file of payload.files) proven.add(pathKey(file.path))
    for (const entry of payload.skipped) proven.add(pathKey(entry.path))
    for (const entry of payload.unreadableFiles) proven.add(pathKey(entry.path))
    const uncovered = walked.some((item) => !proven.has(pathKey(item)))
    if (uncovered) {
      try {
        const paths = [...new Set(walked)].sort()
        const gz = gzipSync(Buffer.from(paths.join('\n'), 'utf8'))
        const object = sha256Hex(gz)
        await this.writeObjectWithHash(gz, object)
        payload.pathIndex = { object, count: paths.length, bytes: gz.byteLength }
      } catch (error) {
        this.cfg.warn('rollback path index failed: ' + errorDetail(error))
        payload.walkIncomplete = true
      }
    }
    payload.ignoreIncomplete = payload.ignoredDirCount > 0
    await this.persistPathCache()
    payload.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    payload.skipped.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    payload.excludedDirs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    payload.ignoredDirs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    const canonical = [...payload.files]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((f) => [f.path, f.bytes, f.sha256])
    payload.fileCount = payload.files.length
    const fingerprint = sha256Hex(JSON.stringify({ chunks: [...payload.chunks].sort(), files: canonical }))
    if (payload.truncated || payload.walkIncomplete === true) {
      this.captureBudgetMs = Math.min(this.cfg.captureBudgetMaxMs, this.captureBudgetMs * 2)
    } else if (this.cfg.stamp() - capturedAt < this.captureBudgetMs / 4) {
      this.captureBudgetMs = Math.max(this.cfg.captureBudgetMinMs, Math.floor(this.captureBudgetMs / 2))
    }
    const degraded = payload.truncated
      || payload.unreadableDirs.length > 0
      || payload.unreadableFiles.length > 0
    return {
      kind: 'workspace', capturedAt, ok: true, degraded, fingerprint,
      reasonCode: payload.truncated ? 'capture-truncated' : degraded ? 'capture-degraded' : null,
      reasonDetail: degraded
        ? 'files=' + String(payload.files.length) + ' skipped=' + String(payload.skippedCount)
          + (payload.skippedTruncated ? '(list-capped)' : '')
          + ' unreadableDirs=' + String(payload.unreadableDirs.length) + ' unreadableFiles=' + String(payload.unreadableFiles.length)
        : null,
      payload,
    }
  }

  private async captureChunkCandidates(
    chunk: string,
    candidates: readonly string[],
    slots: number,
    payload: RollbackWorkspacePayload,
    outOfBudget: () => boolean,
  ): Promise<number> {
    const ordered = await this.orderByCoverage(candidates)
    const decided = new Array<boolean>(ordered.length).fill(false)
    interface ReadPlan { path: string; size: number; mtimeMs: number; identity: string | null }
    const plans: ReadPlan[] = []
    let newReads = 0
    let accounted = payload.bytes
    const names = await this.objectNamesSnapshot()

    let cursor = 0
    while (cursor < ordered.length) {
      if (outOfBudget()) break
      const window = ordered.slice(cursor, cursor + ROLLBACK_CAPTURE_STAT_BATCH)
      const stats = await Promise.all(window.map((file) => this.fileStatOf(file)))
      let broke = false
      for (let offset = 0; offset < window.length; offset += 1) {
        const file = window[offset] ?? ''
        const info: RollbackFileStat = stats[offset] ?? { isFile: false, size: 0, mtimeMs: 0, identity: null, error: 'stat-missing' }
        const index = cursor + offset
        if (outOfBudget()) { broke = true; break }
        decided[index] = true
        if (isInsidePath(file, this.cfg.root)) {
          this.recordSkip(payload, 'skipped', { path: file, reason: 'self-store' })
          continue
        }
        if (info.error !== undefined) {
          payload.unreadableFiles.push({ path: file, reason: info.error })
          continue
        }
        if (!info.isFile) {
          this.recordSkip(payload, 'skipped', { path: file, reason: 'not-a-file' })
          continue
        }
        if (info.size > this.cfg.maxFileBytes) {
          payload.truncated = true
          this.recordSkip(payload, 'skipped', { path: file, reason: 'too-large' })
          continue
        }
        const candidate = info.identity === null ? null : await this.lookupCachedFile(info.identity, file)
        const objectPresent = candidate === null
          ? false
          : names !== null ? names.has(candidate.sha256) : await this.objectExists(candidate.sha256)
        if (candidate !== null && objectPresent) {
          payload.files.push({
            path: file, chunk, bytes: candidate.bytes, sha256: candidate.sha256, mtimeMs: info.mtimeMs, object: candidate.sha256,
          })
          payload.bytes += candidate.bytes
          continue
        }
        if (newReads >= slots) {
          payload.truncated = true
          this.recordSkip(payload, 'skipped', { path: file, reason: 'budget-files' })
          continue
        }
        if (accounted + info.size > this.cfg.maxBytes) {
          payload.truncated = true
          this.recordSkip(payload, 'skipped', { path: file, reason: 'budget-bytes' })
          continue
        }
        accounted += info.size
        newReads += 1
        plans.push({ path: file, size: info.size, mtimeMs: info.mtimeMs, identity: info.identity })
      }
      cursor += window.length
      if (broke) break
    }

    if (plans.length > 0) {
      const gate = new ByteGate(this.cfg.captureInFlightBytes)
      const done: boolean[] = new Array<boolean>(plans.length).fill(false)
      let planCursor = 0
      let stopped = false
      const workers = Array.from({ length: Math.min(this.cfg.captureConcurrency, plans.length) }, async () => {
        for (;;) {
          if (stopped) return
          const index = planCursor
          planCursor += 1
          if (index >= plans.length) return
          const item = plans[index] as ReadPlan
          if (outOfBudget()) { stopped = true; return }
          await gate.acquire(item.size)
          try {
            if (outOfBudget()) { stopped = true; return }
            const data = await this.readFileBytes(item.path)
            if (data.byteLength !== item.size) {
              payload.truncated = true
              this.recordSkip(payload, 'skipped', { path: item.path, reason: 'budget-bytes' })
              done[index] = true
              continue
            }
            const after = item.identity === null ? null : await this.pathIdentityOf(item.path)
            if (item.identity !== null && after !== item.identity) {
              payload.unreadableFiles.push({ path: item.path, reason: 'changed-during-read' })
              done[index] = true
              continue
            }
            const sha = sha256Hex(data)
            await this.writeObjectWithHash(data, sha)
            if (item.identity !== null) this.rememberCachedFile(item.identity, item.path, sha, data.byteLength)
            payload.files.push({
              path: item.path, chunk, bytes: data.byteLength, sha256: sha, mtimeMs: item.mtimeMs, object: sha,
            })
            payload.bytes += data.byteLength
            done[index] = true
          } catch (error) {
            payload.unreadableFiles.push({ path: item.path, reason: errorDetail(error) })
            done[index] = true
          } finally {
            gate.release(item.size)
          }
        }
      })
      await Promise.all(workers)
      for (let index = 0; index < plans.length; index += 1) {
        if (done[index] === true) continue
        payload.truncated = true
        this.recordSkip(payload, 'skipped', { path: (plans[index] as ReadPlan).path, reason: 'budget-time' })
      }
    }

    for (let index = 0; index < ordered.length; index += 1) {
      if (decided[index] === true) continue
      payload.truncated = true
      this.recordSkip(payload, 'skipped', { path: ordered[index] ?? '', reason: 'budget-time' })
    }
    return newReads
  }

  private async orderByCoverage(candidates: readonly string[]): Promise<string[]> {
    if (candidates.length <= 1) return [...candidates]
    const cache = await this.loadPathCache()
    if (cache.size === 0) return [...candidates]
    const covered = new Set<string>()
    for (const entry of cache.values()) covered.add(pathKey(entry.path))
    if (covered.size === 0) return [...candidates]
    const cold: string[] = []
    const hot: string[] = []
    for (const file of candidates) (covered.has(pathKey(file)) ? hot : cold).push(file)
    return cold.length === 0 ? hot : [...cold, ...hot]
  }

  private ignoredByRules(rules: IgnoreRules, target: string, isDir: boolean): boolean {
    const rel = ignoreRelativePath(rules.root, target)
    return rel === null ? false : ignoreRuleMatches(rules, rel, isDir)
  }

  async readFileBytes(target: string): Promise<Uint8Array> {
    return this.cfg.readSeam === undefined ? await fs.readFile(target) : await this.cfg.readSeam(target)
  }

  async fileStatOf(target: string): Promise<RollbackFileStat> {
    try {
      const stat = await fs.stat(target, { bigint: true })
      const isFile = stat.isFile()
      return {
        isFile,
        size: Number(stat.size),
        mtimeMs: Number(stat.mtimeMs),
        identity: isFile ? fileIdentityOf(stat) : null,
      }
    } catch (error) {
      return { isFile: false, size: 0, mtimeMs: 0, identity: null, error: errorDetail(error) }
    }
  }

  private async objectNamesSnapshot(): Promise<Set<string> | null> {
    if (this.captureObjectNames !== null) return this.captureObjectNames
    try {
      this.captureObjectNames = new Set(await fs.readdir(this.cfg.objectsDir))
    } catch {
      this.captureObjectNames = null
    }
    return this.captureObjectNames
  }

  private async pathIdentityOf(target: string): Promise<string | null> {
    try {
      const stat = await fs.stat(target, { bigint: true })
      if (!stat.isFile()) return null
      return fileIdentityOf(stat)
    } catch {
      return null
    }
  }

  private pathCachePath(): string {
    return path.join(this.cfg.root, ROLLBACK_PATH_CACHE_NAME)
  }

  private async loadPathCache(): Promise<Map<string, RollbackPathCacheEntry>> {
    if (this.pathCache !== null) return this.pathCache
    const map = new Map<string, RollbackPathCacheEntry>()
    this.pathCache = map
    try {
      const raw = await fs.readFile(this.pathCachePath(), 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed)) return map
      if (parsed['version'] !== ROLLBACK_PATH_CACHE_VERSION) return map
      const entries = parsed['entries']
      if (!isRecord(entries)) return map
      for (const [identity, value] of Object.entries(entries)) {
        if (!isRecord(value)) continue
        const p = value['path']
        const sha = value['sha256']
        const bytes = value['bytes']
        if (typeof p !== 'string' || typeof sha !== 'string' || !OBJECT_KEY_RE.test(sha)) continue
        if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) continue
        map.set(identity, { path: p, sha256: sha, bytes })
      }
    } catch { /* 空缓存 / 坏缓存都只意味着全量真读 */ }
    return map
  }

  async unchangedByIdentity(file: RollbackWorkspaceFile, identity: string | null): Promise<boolean> {
    if (identity === null) return false
    const cached = await this.lookupCachedFile(identity, file.path)
    return cached !== null && cached.sha256 === file.sha256 && cached.bytes === file.bytes
  }

  private async lookupCachedFile(identity: string, target: string): Promise<{ sha256: string; bytes: number } | null> {
    const cache = await this.loadPathCache()
    const hit = cache.get(identity)
    if (hit === undefined || hit.path !== target) return null
    return { sha256: hit.sha256, bytes: hit.bytes }
  }

  private async rememberCachedFile(identity: string, target: string, sha256: string, bytes: number): Promise<void> {
    const cache = await this.loadPathCache()
    cache.set(identity, { path: target, sha256, bytes })
  }

  private async persistPathCache(): Promise<void> {
    if (this.pathCache === null) return
    try {
      await fs.mkdir(this.cfg.root, { recursive: true })
      const entries: Record<string, RollbackPathCacheEntry> = {}
      for (const [identity, entry] of this.pathCache) entries[identity] = entry
      await atomicWriteFile(this.pathCachePath(), JSON.stringify({ version: ROLLBACK_PATH_CACHE_VERSION, entries }, null, 2))
    } catch (error) {
      this.cfg.warn('rollback path cache persist failed: ' + errorDetail(error))
    }
  }

  async gcPathCache(referencedPaths: ReadonlySet<string>): Promise<void> {
    const cache = this.pathCache
    if (cache === null) return
    let dropped = false
    for (const [identity, entry] of [...cache]) {
      if (referencedPaths.has(pathKey(entry.path))) continue
      cache.delete(identity)
      dropped = true
    }
    if (dropped) await this.persistPathCache()
  }
}
