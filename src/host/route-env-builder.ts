/**
 * 宿主路由环境（`RoutesEnv`）装配器（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'

import { SkillsAdapter } from '../adapters/skills.ts'
import type { BootSafetyReport } from '../core/boot-safety.ts'
import type { Importer } from '../core/index.ts'
import type { MsgFunc } from '../core/messages.ts'
import type { MigrationKind, MigrationResult, MigrationStore } from '../core/migration-history.ts'
import type { Phase3Recovery } from '../core/phase3-host.ts'
import { readProfileManifest, runDshPlugin } from '../core/plugin-cli.ts'
import type { RecoveryExecutorFns, RecoveryOrchestrator } from '../core/recovery-orchestrator.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import { planSelfUpdate, runSelfUpdate, type SelfUpdateOutcome } from '../core/self-update.ts'
import { readSessionMetaWithTitles } from '../core/session-meta.ts'
import type { ConfigAdapter, HostContext, SecretScanner } from '../core/types.ts'
import { PLUGIN_NPM_PACKAGE } from '../core/update-check.ts'
import type { GitHubAuthRest } from '../market/github-repos.ts'
import type { MyRepoService } from '../market/my-repo.ts'
import type { GitMarketReader } from '../market/reader.ts'
import type { StarCache } from '../market/star-cache.ts'
import type { MarketIndex, MarketSummary } from '../market/types.ts'
import type { DshProfileLauncher, DshProfileManager, DshProfileRuntimeRegistry } from '../profiles/index.ts'
import type { SelectionView } from '../routes/context.ts'
import type { SectionCatalogEntry } from '../schema/section-catalog.ts'
import type { SectionId } from '../schema/types.ts'
import type { AutoSyncScheduler } from '../sync/autosync-scheduler.ts'
import type { BackupScheduler } from '../sync/backup-scheduler.ts'
import type { createPrepareSync } from '../sync/config-issue-reporting.ts'
import type { GitWorkDirFacts } from '../sync/git/git-transport.ts'
import type { RetentionPolicy } from '../sync/retention-policy.ts'
import type { SyncConfig, SyncTransportType } from '../sync/sync-config.ts'
import type { SyncEngine } from '../sync/sync-engine.ts'
import type { SyncPasswordViews, SyncScopeCredentialPort } from '../sync/sync-scope-boot.ts'
import type { SyncScope } from '../sync/sync-scope.ts'
import type { SyncSelection } from '../sync/sync-selection.ts'
import type { SyncSessionStore } from '../sync/sync-session.ts'
import type { createSyncV2RunHost } from '../sync/v2/engine/assemble.ts'
import { makeHostRestoreVersion, makeLocalObjectIndex, makeScanScope, makeSectionScanLocal, makeSyncV2Engine } from '../sync/v2/engine/assemble.ts'
import type { configureSyncV2QueueLocks } from '../sync/v2/engine/queue-registry.ts'
import type { createHostPinnedRemoteCommitTreeSource } from '../sync/v2/engine/remote-commit-tree-source.ts'
import type { DeviceFlowStore, GitHubAuthClient } from '../sync/github-auth.ts'
import type { MutationLockContext, MutationLockPort } from '../utils/env-lock.ts'
import type { JournalRunContext } from '../core/phase3-host.ts'
import type { ZipSafetyLimits } from '../utils/zip.ts'
import { sessionHealthKnownIds, sessionHealthWorkspaceKeys } from './diagnostics.ts'

export interface RoutesDeps<
  THost extends HostContext = HostContext & {
    language: 'zh' | 'en'
    profile: string
    profileDir: string
    osHomeDir: string
    mutationLock?: MutationLockPort
    safeModeIsBlocked?: () => boolean
    phase3Recovery?: Phase3Recovery
    fetch?: (input: string, init: RequestInit) => Promise<Response>
    webPort?: number
  },
  TCredentials extends SyncScopeCredentialPort = SyncScopeCredentialPort,
> {
  host: THost
  adapters: ConfigAdapter[]
  exportsDir: string
  tmpDir: string
  snapshotsDir: string
  runs: RunRegistry
  syncDir: string
  syncRootDir: string
  syncScope: SyncScope
  marketDir: string
  dataDir: string
  runtimePort?: () => number | null
  scanner?: SecretScanner
  credentials: TCredentials
  githubClientId?: string
  githubClientSecret?: string
  backupScheduler: BackupScheduler
  retentionPolicy?: () => RetentionPolicy | Promise<RetentionPolicy>
  history: MigrationStore
}

export interface RouteEnvBuilderDeps<TCredentials extends SyncScopeCredentialPort = SyncScopeCredentialPort> {
  adapters: ConfigAdapter[]
  backupScheduler: BackupScheduler
  buildMarketSummary: (e: { url: string; addedAt: string }) => Promise<MarketSummary>
  credentials: TCredentials
  dataDir: string
  exportsDir: string
  githubAuth: GitHubAuthClient
  githubClientId: string | undefined
  githubClientSecret: string | undefined
  githubFlows: DeviceFlowStore
  history: MigrationStore
  host: HostContext & {
    language: 'zh' | 'en'
    profile: string
    profileDir: string
    fetch?: (input: string, init: RequestInit) => Promise<Response>
    webPort?: number
  }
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
  prepareSync: ReturnType<typeof createPrepareSync>
  pluginVersion: string
  profileLauncher: DshProfileLauncher
  profileRuntime: DshProfileRuntimeRegistry
  profiles: DshProfileManager
  pruneStagedMarketZips: () => Promise<void>
  readCachedIndexObj: (url: string) => Promise<MarketIndex | null>
  recoveryOrchestrator: RecoveryOrchestrator
  resolveSyncPassword: (ref: string) => Promise<string | undefined>
  bootSafetyAudit: () => Promise<BootSafetyReport>
  cancelDecisionTimeoutMs: number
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
  syncCredentialsByChannelView: SyncPasswordViews['syncCredentialsByChannelView']
  syncDir: string
  syncRootDir: string
  syncScope: SyncScope
  syncV2LockScope: ReturnType<typeof configureSyncV2QueueLocks>
  v2RemoteCommitTree: ReturnType<typeof createHostPinnedRemoteCommitTreeSource>
  syncV2Run: ReturnType<typeof createSyncV2RunHost>
  syncWorkDir: {
    inspect: (repoUrl: string, opts?: { detail?: boolean; subdir?: string }) => Promise<{ facts: GitWorkDirFacts } | { error: string }>
    rebuild: (repoUrl: string, mode: 'relink' | 'adopt' | 'reclone', subdir?: string) => Promise<GitWorkDirFacts>
  }
  syncPasswordConfigured: SyncPasswordViews['syncPasswordConfigured']
  syncSectionCatalog: SectionCatalogEntry[]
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
  ) => (req: IncomingMessage, res: ServerResponse) => Promise<void>
  writeItemCache: (url: string, itemId: string, manifestRaw: string, zipBytes: Uint8Array) => Promise<void>
}

export function buildRouteEnv<TCredentials extends SyncScopeCredentialPort>(deps: RouteEnvBuilderDeps<TCredentials>) {
  const {
    adapters, backupScheduler, buildMarketSummary, credentials, dataDir, exportsDir,
    githubAuth, githubClientId, githubClientSecret, githubFlows, history, host, itemCached,
    knownSyncSectionIds, makeImporter, makeMarketReader, makeRecoveryExecutors, makeSyncEngine,
    marketBootAutoRefreshed, marketCacheIndex, marketDir, marketCacheItemDir, marketStarCache,
    marketWorkDir, meGitHubRest, meService, meTokenProvider, msg, prepareSync, pluginVersion,
    profileLauncher, profileRuntime, profiles, pruneStagedMarketZips, readCachedIndexObj,
    recoveryOrchestrator, resolveSyncPassword, bootSafetyAudit, cancelDecisionTimeoutMs, roots,
    runAbortControllers, runCancels, runs, scheduler, selectionCache, selectionOptInSections,
    selectionView, selectionViewByChannel, snapshotEntrySections, snapshotsDir, starPromptRepoUrl,
    syncCredentialsByChannelView, syncDir, syncRootDir, syncScope, syncV2LockScope,
    v2RemoteCommitTree, syncV2Run, syncWorkDir, syncPasswordConfigured, syncSectionCatalog,
    syncSessions, tmpDir, tryAppendHistory, withMutationGate, writeItemCache,
  } = deps

  const localObjectIndex = makeLocalObjectIndex({ host, adapters })

  return {
    adapters,
    backupScheduler,
    buildMarketSummary,
    credentials,
    dataDir,
    exportsDir,
    githubAuth,
    githubClientId,
    githubClientSecret,
    githubFlows,
    history,
    host,
    itemCached,
    knownSyncSectionIds,
    makeImporter,
    makeMarketReader,
    makeRecoveryExecutors,
    makeSyncEngine,
    marketBootAutoRefreshed,
    marketCacheIndex,
    marketDir,
    marketCacheItemDir,
    marketStarCache,
    marketWorkDir,
    meGitHubRest,
    meService,
    meTokenProvider,
    msg,
    prepareSync,
    pluginVersion,
    profileLauncher,
    profileRuntime,
    profiles,
    get sessionExportFetch() { return host.fetch },
    get sessionExportPort(): number | undefined { return host.webPort },
    sessionHealth: {
      homeDir: host.homeDir,
      targetFormatVersion: () => host.sessionFormatVersion,
      workspaceKeys: async () => await sessionHealthWorkspaceKeys(host),
      knownSessionIds: async () => await sessionHealthKnownIds(host),
      sessionMeta: async (ids: readonly string[]) => await readSessionMetaWithTitles(host, ids),
    },
    pruneStagedMarketZips,
    readCachedIndexObj,
    recoveryOrchestrator,
    resolveSyncPassword,
    bootSafetyAudit,
    cancelDecisionTimeoutMs,
    roots,
    runAbortControllers,
    runCancels,
    runs,
    scheduler,
    selectionCache,
    selectionOptInSections,
    selectionView,
    selectionViewByChannel,
    snapshotEntrySections,
    snapshotsDir,
    starPromptRepoUrl,
    syncCredentialsByChannelView,
    syncDir,
    syncRootDir,
    syncScope,
    syncV2Engine: makeSyncV2Engine(syncDir, {
      credentials,
      lockScope: syncV2LockScope,
      localObjectIndex,
      listIgnoredVirtualSkillPaths: async () => await new SkillsAdapter({ physicalOnly: true }).listIgnoredVirtualPaths(host),
      remoteCommitTree: v2RemoteCommitTree,
      scanLocal: makeSectionScanLocal({ adapters, host, scope: makeScanScope({ syncDir, syncRootDir, selection: (ch) => selectionCache[ch] }) }),
      ...makeHostRestoreVersion({
        fs: host.fs,
        homeDir: host.homeDir,
        profile: host.profile ?? 'web',
        syncDir,
        adapters,
        host,
        credentials,
        gitWorkdir: join(syncDir, 'v2', 'work'),
        localObjectIndex,
        remoteCommitTree: v2RemoteCommitTree,
        lockScope: syncV2LockScope,
      }),
    }),
    syncV2Run,
    syncWorkDir,
    syncPasswordConfigured,
    syncSectionCatalog,
    selfUpdate: async (targetVersion: string): Promise<SelfUpdateOutcome> => {
      const profile = host.profile ?? 'web'
      const installedSpec = readProfileManifest(host.profileDir)?.dependencies?.[PLUGIN_NPM_PACKAGE]
      const plan = planSelfUpdate({
        current: pluginVersion,
        target: targetVersion,
        profile,
        installedSpec,
      })
      if (!plan.ok) return plan
      return await runSelfUpdate(plan, { runner: runDshPlugin, profileDir: host.profileDir, profile })
    },
    syncSessions,
    tmpDir,
    tryAppendHistory,
    withMutationGate,
    writeItemCache,
  }
}
