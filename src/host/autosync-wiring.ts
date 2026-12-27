/**
 * 宿主档案运行时与自动同步调度器装配（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { join } from 'node:path'

import { engineMsg } from '../core/engine-locale.ts'
import type { MsgFunc } from '../core/messages.ts'
import { autosyncUnifiedHistoryInput, type MigrationStore } from '../core/migration-history.ts'
import type { Phase3Recovery } from '../core/phase3-host.ts'
import type { RunRegistry } from '../core/run-registry.ts'
import { appendCurrentOperationLog, updateCurrentOperation } from '../core/run-registry.ts'
import type { ConfigAdapter, HostContext } from '../core/types.ts'
import { PLUGIN_NPM_PACKAGE } from '../core/update-check.ts'
import { DshProfileLauncher, DshProfileManager, DshProfileRuntimeRegistry } from '../profiles/index.ts'
import type { SectionId } from '../schema/types.ts'
import { AutoSyncScheduler } from '../sync/autosync-scheduler.ts'
import { GistTransport } from '../sync/gist/gist-transport.ts'
import { GitTransport } from '../sync/git/git-transport.ts'
import { S3Transport } from '../sync/s3/s3-transport.ts'
import {
  channelOf,
  cloudSecretRef,
  GIST_PROVIDER,
  isGistConfig,
  isS3Config,
  isWebDavConfig,
  type SyncConfig,
  type SyncTransportType,
} from '../sync/sync-config.ts'
import type { SyncEngine } from '../sync/sync-engine.ts'
import { appendAutosyncEntry } from '../sync/sync-history.ts'
import { effectiveSections, type SyncSelection } from '../sync/sync-selection.ts'
import type { SyncScope } from '../sync/sync-scope.ts'
import type { SyncScopeCredentialPort } from '../sync/sync-scope-boot.ts'
import type { SyncTransport } from '../sync/transport.ts'
import { WebDavTransport } from '../sync/webdav/webdav-transport.ts'
import { credentialRef, webdavBaseUrl } from '../routes/route-support.ts'
import {
  createHostRemoteChangeProbe,
  createSyncV2RunHost,
  makeHostPluginPolicy,
  makeHostV2AutosyncRunner,
  makeScanScope,
} from '../sync/v2/engine/assemble.ts'
import type { configureSyncV2QueueLocks } from '../sync/v2/engine/queue-registry.ts'
import { createHostPinnedRemoteCommitTreeSource } from '../sync/v2/engine/remote-commit-tree-source.ts'
import type { MutationLockPort } from '../utils/env-lock.ts'

export interface HostAutosyncWiringDeps {
  dataDir: string
  syncDir: string
  syncRootDir: string
  host: HostContext & {
    osHomeDir?: string
    mutationLock?: MutationLockPort
    safeModeIsBlocked?: () => boolean
    phase3Recovery?: Phase3Recovery
  }
  adapters: ConfigAdapter[]
  credentials: SyncScopeCredentialPort
  runs: RunRegistry
  history: MigrationStore
  msg: MsgFunc
  runtimePort?: () => number | null
  syncV2LockScope: ReturnType<typeof configureSyncV2QueueLocks>
  selectionCache: Partial<Record<SyncTransportType, SyncSelection>>
  selectionOptInSections: (channel: SyncTransportType, onlyAuto?: boolean) => SectionId[]
  makeSyncEngine: (cfg: SyncConfig, engineOpts?: { optInSections?: readonly SectionId[] }) => SyncEngine
}

export function createHostAutosyncWiring(deps: HostAutosyncWiringDeps) {
  const {
    dataDir,
    syncDir,
    syncRootDir,
    host,
    adapters,
    credentials,
    runs,
    history,
    msg,
    runtimePort,
    syncV2LockScope,
    selectionCache,
    selectionOptInSections,
    makeSyncEngine,
  } = deps

  const profiles = new DshProfileManager({
    homeDir: host.homeDir,
    currentProfile: () => host.profile ?? 'web',
  })

  const profileRuntime = new DshProfileRuntimeRegistry({
    dataDir,
    name: host.profile ?? 'web',
    port: runtimePort ?? (() => null),
    onWriteFailure: (error) => {
      host.log.warn(`profile 心跳写入失败（下次心跳重试）：${error instanceof Error ? error.message : String(error)}`)
    },
  })

  const profileLauncher = new DshProfileLauncher({
    homeDir: host.homeDir,
    dataDir,
    deps: { isProfileRunning: (name) => profileRuntime.listActive().some((r) => r.name === name) },
  })
  profileRuntime.announce()

  const v2PluginPolicy = makeHostPluginPolicy({
    syncDir,
    selection: (ch) => selectionCache[ch],
    selfPluginName: PLUGIN_NPM_PACKAGE,
  })
  const v2RemoteCommitTree = createHostPinnedRemoteCommitTreeSource({
    syncDir,
    credentials,
    gitWorkdir: join(syncDir, 'v2', 'work'),
  })
  const syncV2Run = createSyncV2RunHost({
    syncDir,
    adapters,
    host,
    credentials,
    gitWorkdir: join(syncDir, 'v2', 'work'),
    scope: makeScanScope({ syncDir, syncRootDir, selection: (ch) => selectionCache[ch] }),
    pluginPolicy: v2PluginPolicy,
    lockScope: syncV2LockScope,
    onProgress: (event) => {
      updateCurrentOperation(runs, {
        section: event.sectionId,
        item: event.done,
        itemTotal: event.total,
        detail: event.line ?? event.sectionId,
      })
      if (event.line !== undefined) appendCurrentOperationLog(runs, event.line)
    },
  })

  const scheduler = new AutoSyncScheduler({
    syncDir,
    host,
    makeSyncEngine: (cfg: SyncConfig) => makeSyncEngine(cfg, { optInSections: selectionOptInSections(channelOf(cfg), true) }),
    runV2Round: makeHostV2AutosyncRunner({
      syncDir,
      runHost: syncV2Run.autoRoundHost,
      selectedSections: (ch) => (selectionCache[ch] === undefined ? undefined : effectiveSections(selectionCache[ch])),
    }),
    probeRemoteChange: createHostRemoteChangeProbe({
      syncDir,
      credentials,
      gitWorkdir: join(syncDir, 'v2', 'work'),
      selectedSections: (ch) => (selectionCache[ch] === undefined ? undefined : effectiveSections(selectionCache[ch])),
    }),
    msg,
    runs,
    mutationLock: host.mutationLock,
    isBlocked: () => host.safeModeIsBlocked?.() ?? false,
    phase3Recovery: host.phase3Recovery,
    homeDir: host.homeDir,
    ...(host.osHomeDir === undefined ? {} : { osHomeDir: host.osHomeDir }),
    ...(host.profile === undefined ? {} : { profile: host.profile }),
    appendHistoryFn: async (entry) => {
      await appendAutosyncEntry(syncDir, entry).catch(() => undefined)
      const input = autosyncUnifiedHistoryInput(entry, engineMsg)
      if (input === null) return
      await history.append({ kind: 'autosync', ...input }).catch(() => undefined)
    },
  })

  return {
    profiles,
    profileRuntime,
    profileLauncher,
    v2RemoteCommitTree,
    syncV2Run,
    scheduler,
  }
}

export function createHostSyncTransport(deps: {
  cfg: SyncConfig
  syncDir: string
  credentials: SyncScopeCredentialPort
  syncScope: SyncScope
  webdavTimeoutMs: number
  msg: MsgFunc
}): SyncTransport {
  const { cfg, syncDir, credentials, syncScope, webdavTimeoutMs, msg } = deps
  const gitWorkDir = join(syncDir, 'work')
  const getGitToken = async (): Promise<string> => {
    const resolved = await credentials.resolve(credentialRef(syncScope.tokenRef))
    return typeof resolved?.value === 'string' ? resolved.value : ''
  }
  if (isWebDavConfig(cfg)) {
    return new WebDavTransport({
      baseUrl: webdavBaseUrl(cfg),
      username: cfg.webdav.username ?? '',
      credentials: {
        getPassword: async () => {
          const resolved = await credentials.resolve(credentialRef(syncScope.webdavPasswordRef))
          return typeof resolved?.value === 'string' ? resolved.value : ''
        },
      },
      timeoutMs: webdavTimeoutMs,
      msg,
    })
  }
  if (isS3Config(cfg)) {
    const provider = cfg.s3.provider
    return new S3Transport({
      provider,
      bucket: cfg.s3.bucket,
      accessKeyId: cfg.s3.accessKeyId,
      credentials: {
        getSecretAccessKey: async () => {
          const resolved = await credentials.resolve(credentialRef(syncScope.scopeRef(cloudSecretRef(provider))))
          return typeof resolved?.value === 'string' ? resolved.value : ''
        },
      },
      ...(cfg.s3.endpoint === '' ? {} : { endpoint: cfg.s3.endpoint }),
      ...(cfg.s3.region === '' ? {} : { region: cfg.s3.region }),
      ...(cfg.s3.prefix === undefined ? {} : { prefix: cfg.s3.prefix }),
      ...(cfg.s3.pathStyle === undefined ? {} : { pathStyle: cfg.s3.pathStyle }),
      ...(cfg.s3.dialectId === undefined ? {} : { dialectId: cfg.s3.dialectId }),
      msg,
    })
  }
  if (isGistConfig(cfg)) {
    return new GistTransport({
      gistId: cfg.gist.gistId,
      credentials: {
        getToken: async () => {
          const resolved = await credentials.resolve(credentialRef(syncScope.scopeRef(cloudSecretRef(GIST_PROVIDER))))
          return typeof resolved?.value === 'string' ? resolved.value : ''
        },
      },
      ...(cfg.gist.apiBaseUrl === undefined ? {} : { apiBaseUrl: cfg.gist.apiBaseUrl }),
      ...(cfg.gist.filePrefix === undefined ? {} : { filePrefix: cfg.gist.filePrefix }),
      msg,
    })
  }
  return new GitTransport({
    repoUrl: cfg.git.repoUrl,
    ...(cfg.git.subdir === undefined ? {} : { subdir: cfg.git.subdir }),
    workDir: gitWorkDir,
    credentials: { getToken: getGitToken },
    msg,
  })
}
