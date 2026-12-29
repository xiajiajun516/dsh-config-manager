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
import { AutoSyncScheduler } from '../sync/index.ts'
import type { SyncTransportType } from '../sync/index.ts'
import { appendAutosyncEntry } from '../sync/index.ts'
import { effectiveSections, type SyncSelection } from '../sync/index.ts'
import type { SyncScopeCredentialPort } from '../sync/index.ts'
import {
  createHostRemoteChangeProbe,
  createSyncV2RunHost,
  makeHostPluginPolicy,
  makeHostV2AutosyncRunner,
  makeScanScope,
} from '../sync/engine/index.ts'
import type { configureSyncV2QueueLocks } from '../sync/engine/index.ts'
import { createHostPinnedRemoteCommitTreeSource } from '../sync/engine/index.ts'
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
