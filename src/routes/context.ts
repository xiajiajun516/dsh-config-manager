/**
 * 路由组的显式依赖契约（W6：零反向 import `../index.ts`，彻底打破 17 条 routes ↔ index 环）。
 *
 * 唯一构造点：src/index.ts 的 makeRouteEnv()（返回 `RouteEnvInferred`）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { BootSafetyReport } from '../core/boot-safety.ts'
import type { Importer } from '../core/importer.ts'
import type { MsgFunc } from '../core/messages.ts'
import type { MigrationKind, MigrationResult, MigrationStore } from '../core/migration-history.ts'
import type { JournalRunContext } from '../core/phase3-host.ts'
import type { RecoveryExecutorFns, RecoveryOrchestrator } from '../core/recovery-orchestrator.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import type { SelfUpdateOutcome } from '../core/self-update.ts'
import type { SessionMetaIndex } from '../core/session-meta.ts'
import type { ConfigAdapter, HostContext, Portability } from '../core/types.ts'
import type { GitHubAuthRest } from '../market/github-repos.ts'
import type { MyRepoService } from '../market/my-repo.ts'
import type { GitMarketReader } from '../market/reader.ts'
import type { StarCache } from '../market/star-cache.ts'
import type { MarketIndex, MarketSummary } from '../market/types.ts'
import type { DshProfileLauncher, DshProfileManager, DshProfileRuntimeRegistry } from '../profiles/index.ts'
import type { SectionId } from '../schema/types.ts'
import type { SectionRiskTier } from '../sync/auto-apply-sections.ts'
import type { AutoSyncScheduler } from '../sync/autosync-scheduler.ts'
import type { BackupScheduler } from '../sync/backup-scheduler.ts'
import type { GitWorkDirFacts } from '../sync/git/git-transport.ts'
import type { DeviceFlowStore, GitHubAuthClient } from '../sync/github-auth.ts'
import type { SyncConfig, SyncTransportType } from '../sync/sync-config.ts'
import type { SyncEngine } from '../sync/sync-engine.ts'
import type { SyncScope } from '../sync/sync-scope.ts'
import type { SyncSelection, SyncSelectionMode } from '../sync/sync-selection.ts'
import type { SyncSessionStore } from '../sync/sync-session.ts'
import type { MutationLockContext } from '../utils/env-lock.ts'
import type { ZipSafetyLimits } from '../utils/zip.ts'
import type { SyncV2EnginePort } from './sync-v2.ts'

export type SelectionView = {
  mode: SyncSelectionMode
  sections: SectionId[]
  sessionsLimit: number
  sessionsInclude: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  customDataInclude?: string[]
  encrypt: boolean
  includeSecrets: boolean
  deletePlugins: boolean
  installPlugins: boolean
}

/** 宿主上下文面向路由组的最小契约（`ConfigManagerHostContext` 结构兼容，零 `../index.ts` 依赖）。 */
export interface RoutesHostContext extends HostContext {
  readonly language: 'zh' | 'en'
  readonly profile: string
  readonly profileDir: string
  webPort?: number
}

export type RouteEnvInferred = {
  sessionExportFetch: ((input: string, init: RequestInit) => Promise<Response>) | undefined
  sessionExportPort: number | undefined
  adapters: ConfigAdapter<unknown>[]
  sessionHealth: {
    homeDir: string
    targetFormatVersion: () => number | undefined
    workspaceKeys: () => Promise<ReadonlySet<string>>
    knownSessionIds: () => Promise<ReadonlySet<string>>
    sessionMeta: (ids: readonly string[]) => Promise<SessionMetaIndex>
  }
  backupScheduler: BackupScheduler
  bootSafetyAudit: () => Promise<BootSafetyReport>
  cancelDecisionTimeoutMs: number
  buildMarketSummary: (e: { url: string; addedAt: string }) => Promise<MarketSummary>
  credentials: CredentialProvider
  dataDir: string
  exportsDir: string
  syncRootDir: string
  syncScope: SyncScope
  githubAuth: GitHubAuthClient
  githubClientId: string | undefined
  githubClientSecret: string | undefined
  githubFlows: DeviceFlowStore
  history: MigrationStore
  host: RoutesHostContext
  itemCached: (url: string, itemId: string) => Promise<boolean>
  knownSyncSectionIds: Set<SectionId>
  makeImporter: (limits?: ZipSafetyLimits) => Importer
  makeMarketReader: () => GitMarketReader
  makeRecoveryExecutors: (runId: string) => RecoveryExecutorFns
  makeSyncEngine: (cfg: SyncConfig, engineOpts?: { optInSections?: readonly SectionId[] }) => SyncEngine
  marketBootAutoRefreshed: { value: boolean }
  marketCacheIndex: (url: string) => string
  marketDir: string
  marketCacheItemDir: (url: string) => string
  marketStarCache: StarCache
  marketWorkDir: (url: string) => string
  meGitHubRest: GitHubAuthRest
  meService: MyRepoService
  meTokenProvider: () => Promise<string>
  msg: MsgFunc
  prepareSync: (body: Record<string, unknown>) => Promise<SyncConfig>
  pluginVersion: string
  profileLauncher: DshProfileLauncher
  profileRuntime: DshProfileRuntimeRegistry
  profiles: DshProfileManager
  pruneStagedMarketZips: () => Promise<void>
  readCachedIndexObj: (url: string) => Promise<MarketIndex | null>
  recoveryOrchestrator: RecoveryOrchestrator
  resolveSyncPassword: (ref: string) => Promise<string | undefined>
  roots: string[]
  runAbortControllers: Map<string, AbortController>
  runCancels: Map<string, { signal: AbortController; settle: (d: 'rollback' | 'keep') => void; decided: boolean }>
  runs: RunRegistry
  scheduler: AutoSyncScheduler
  selectionCache: Partial<Record<SyncTransportType, SyncSelection>>
  selectionOptInSections: (channel: SyncTransportType, onlyAuto?: boolean) => SectionId[]
  selectionView: (channel: SyncTransportType) => Promise<SelectionView>
  selectionViewByChannel: () => Promise<Record<SyncTransportType, SelectionView>>
  snapshotEntrySections: (snapshotDir: string) => Promise<string[]>
  snapshotsDir: string
  starPromptRepoUrl: string
  syncCredentialsByChannelView: () => Promise<Record<SyncTransportType, { encryptPasswordConfigured: boolean; decryptPasswordConfigured: boolean }>>
  syncDir: string
  syncPasswordConfigured: (ref: string) => Promise<boolean>
  syncWorkDir: {
    inspect: (repoUrl: string, opts?: { detail?: boolean; subdir?: string }) => Promise<{ facts: GitWorkDirFacts } | { error: string }>
    rebuild: (repoUrl: string, mode: 'relink' | 'adopt' | 'reclone', subdir?: string) => Promise<GitWorkDirFacts>
  }
  syncSectionCatalog: {
    id: SectionId
    displayName: string
    portability: Portability
    defaultIncluded: boolean
    riskTier: SectionRiskTier
    autoSyncEligible: boolean
  }[]
  syncSessions: SyncSessionStore
  tmpDir: string
  tryAppendHistory: (raw: {
    kind: MigrationKind
    result: MigrationResult
    sections: string[]
    operationId?: string
    snapshotId?: string
    runId?: string
    source: 'api' | 'autosync' | 'backup-scheduler' | 'recovery' | 'cli' | 'internal'
    summary: string
    error?: string
  }) => Promise<string | undefined>
  withMutationGate: (
    op: string,
    handler: (req: IncomingMessage, res: ServerResponse, lockCtx?: MutationLockContext, journalCtx?: JournalRunContext) => Promise<void>,
    opts?: { journaled?: boolean; deferredSnapshot?: boolean; tracked?: boolean },
  ) => ((req: IncomingMessage, res: ServerResponse) => Promise<void>)
  selfUpdate: (targetVersion: string) => Promise<SelfUpdateOutcome>
  writeItemCache: (url: string, itemId: string, manifestRaw: string, zipBytes: Uint8Array) => Promise<void>
}

export type RoutesEnv = RouteEnvInferred & { syncV2Engine?: SyncV2EnginePort }
