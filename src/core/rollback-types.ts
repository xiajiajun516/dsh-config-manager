/**
 * 回滚点数据结构与状态枚举契约（由 rollback-point.ts 与 rollback-ledger.ts 共享，避免互相 import）。
 */

export type RollbackStateKind = 'workspace' | 'session'
/**
 * auto = 回合自动留点；guard = 恢复前自动救援点（用户不可删、不占自动点的 20/50 预算，
 * 但受 `maxGuardsPerSession` 自身上限约束、可作为回退目标 —— 见 ROLLBACK_MAX_GUARDS_PER_SESSION）。
 */
export type RollbackPointKind = 'auto' | 'guard'
export type RollbackOutcome = 'restored' | 'partial' | 'failed' | 'denied'
export type RollbackSegmentStatus = 'restored' | 'skipped' | 'failed'
export type RollbackGuardPolicy = 'require' | 'warn' | 'off'
/** mode 三选一（S5/S7）；显式 segments 优先于 mode */
export type RollbackMode = 'files+session' | 'files' | 'session'

/**
 * 机器可读结果码。**冻结集**（wire contract，必须严格保用）：
 * ok / deleted / confirmation-required / protected-point / record-not-found /
 * record-incomplete / invalid-input / no-boundary / storage-unavailable /
 * mutation-locked / method-not-allowed。
 * 其余为**内部分级码**：只出现在 segments[].reasonCode / warnings / detail，
 * 顶层 code 只用冻结集（例外：`restore-failed`、`guard-failed`、`ledger-write-failed`，
 * 前端按「未知码回落 unknown」处理）。
 */
export type RollbackCode =
  | 'ok'
  | 'deleted'
  | 'storage-unavailable'
  | 'ledger-unreadable'
  | 'ledger-write-failed'
  | 'confirmation-required'
  | 'record-not-found'
  | 'protected-point'
  | 'record-incomplete'
  | 'invalid-input'
  | 'no-boundary'
  | 'guard-failed'
  | 'invalid-path'
  | 'object-missing'
  | 'object-hash-mismatch'
  | 'restore-failed'
  | 'verify-failed'
  | 'nothing-to-restore'
  | 'created-removals-limit'
  | 'no-recorded-files'
  | 'mutation-locked'
  | 'method-not-allowed'
  | 'session-missing'
  | 'session-out-of-root'
  | 'session-too-large'
  | 'session-active'
  | 'subagent-session'
  | 'session-fork-unavailable'
  | 'fork-failed'
  | 'capture-failed'
  | 'capture-truncated'
  | 'capture-degraded'
  | 'no-chunks'
  | 'chunk-not-absolute'
  | 'chunk-not-found'
  | 'file-not-recorded'

/** 结构化指引 / 告警：code 供界面映射字典键，detail 是技术标识（路径 / errno / 计数）。 */
export interface RollbackGuidance {
  code: string
  detail?: string
}

export interface RollbackWorkspaceFile {
  /** 捕获时的绝对路径（恢复目标） */
  path: string
  /** 该文件所属的显式分块（chunks 里的一项） */
  chunk: string
  bytes: number
  sha256: string
  mtimeMs: number
  /** 对象仓键（= 内容 SHA-256） */
  object: string
}

export interface RollbackSkippedEntry {
  path: string
  reason: string
}

export interface RollbackPathIndex {
  /** 对象仓键（内容寻址到 gzip 后的字节） */
  object: string
  /** 名单条数（= 走查过的文件数） */
  count: number
  /** gzip 后的字节数（诊断 / 日志用） */
  bytes: number
}

export interface RollbackWorkspacePayload {
  /** 显式路径分块：恢复只在这些分块内覆盖 */
  chunks: string[]
  fileCount?: number
  files: RollbackWorkspaceFile[]
  delta?: {
    base: string
    baseChain: string[]
    removed: string[]
    added?: RollbackWorkspaceFile[]
  }
  skipped: RollbackSkippedEntry[]
  excludedDirs: RollbackSkippedEntry[]
  unreadableDirs: string[]
  unreadableFiles: RollbackSkippedEntry[]
  skippedCount: number
  skippedTruncated: boolean
  ignoredDirs: RollbackSkippedEntry[]
  ignoredDirCount: number
  ignoreIncomplete?: boolean
  walkIncomplete?: boolean
  unwalkedDirs?: string[]
  truncated: boolean
  bytes: number
  pathIndex?: RollbackPathIndex | null
}

export interface RollbackSessionPayload {
  sessionId: string | null
  logPath: string | null
  cursorSeq: number | null
  cursorBytes: number | null
  mtimeMs: number | null
  fingerprintKind: 'content' | 'size' | 'cursor'
  fingerprint: string
  object: string | null
  bytes: number
  turnSeq: number | null
  boundarySeq: number | null
  boundaryEndSeq: number | null
}

export interface RollbackTrack<TPayload> {
  kind: RollbackStateKind
  capturedAt: number
  ok: boolean
  degraded: boolean
  fingerprint: string | null
  reasonCode: RollbackCode | null
  reasonDetail: string | null
  payload: TPayload | null
}

export interface RollbackPointRecord {
  schemaVersion: number
  id: string
  kind: RollbackPointKind
  createdAt: number
  spreadMs: number
  protected: boolean
  incomplete: boolean
  note: string | null
  sessionId: string | null
  unitId: string | null
  turnSeq: number | null
  boundarySeq: number | null
  workspace: RollbackTrack<RollbackWorkspacePayload>
  session: RollbackTrack<RollbackSessionPayload>
}

export interface RollbackSegmentSummary {
  state: RollbackStateKind
  ok: boolean
  degraded: boolean
  capturedAt: number
  fingerprint: string | null
  reasonCode: RollbackCode | null
  entries: number
  bytes: number
  cursorBytes: number | null
  restorable: boolean
  skippedCount: number
  truncated: boolean
}

export interface RollbackPointSummary {
  id: string
  createdAt: number
  sessionId: string | null
  unitId: string | null
  turn: number | null
  boundarySeq: number | null
  kind: RollbackPointKind
  protected: boolean
  incomplete: boolean
  note: string | null
  spreadMs: number
  segments: RollbackSegmentSummary[]
  inheritedFrom?: string
  inheritedSessionId?: string | null
}
