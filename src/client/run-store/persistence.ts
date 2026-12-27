/**
 * run-store 持久化投影（默认拒绝、显式放行 + 值级脱敏）与载荷解析（零 `node:` 依赖）。
 */
import { isRecord } from '../../utils/guards.ts'
import { redactPersistedValue } from '../run-store-redact.ts'
import { channelMapOf, type ChannelSyncState } from '../sync/sync-view.ts'
import {
  defaultLibraryState,
  defaultMarketState,
  defaultProfilesState,
  defaultRecoveryState,
  defaultSnapshotsState,
  defaultSyncState,
} from './slices.ts'
import type {
  LibraryStoreSlice,
  MarketStoreSlice,
  PersistedChannelSyncState,
  PersistedExportState,
  PersistedImportState,
  PersistedRecoveryState,
  PersistedState,
  PersistedSyncState,
  ProfilesStoreSlice,
  RecoveryStoreSlice,
  SnapshotsStoreSlice,
  StorePanelId,
  StoreState,
  StoreStorage,
} from './types.ts'

export const STATE_KEY = 'dsh.cfgMgr.state.v1'

export function defaultStorage(): StoreStorage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage ?? null
  } catch {
    return null
  }
}

export function toPersistedState(state: StoreState): PersistedState {
  const exp = state.export
  const imp = state.import
  const sync = state.sync
  const pickChannel = (c: ChannelSyncState): PersistedChannelSyncState => ({
    syncMode: c.syncMode,
    syncSections: [...c.syncSections],
    sessionsLimit: c.sessionsLimit,
    sessionsInclude: [...c.sessionsInclude],
    ...(c.pluginDataInclude === undefined ? {} : { pluginDataInclude: [...c.pluginDataInclude] }),
    ...(c.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: [...c.pluginAssetsInclude] }),
    ...(c.customDataInclude === undefined ? {} : { customDataInclude: [...c.customDataInclude] }),
    encrypt: c.encrypt,
    includeSecrets: c.includeSecrets,
    deletePlugins: c.deletePlugins,
    installPlugins: c.installPlugins,
    selectedSnapshotId: c.selectedSnapshotId,
    snapshots: [...c.snapshots],
    loadingSnapshots: c.loadingSnapshots === true,
    autosync: c.autosync,
    autosyncEnabled: c.autosyncEnabled,
    autosyncInterval: c.autosyncInterval,
    autosyncRealtime: c.autosyncRealtime,
  })
  return {
    v: 1,
    panel: state.panel,
    export: {
      selection: [...exp.selection],
      excludedUnits: [...exp.excludedUnits],
      includeSecrets: exp.includeSecrets,
      encrypt: exp.encrypt,
      fileName: exp.fileName,
      note: exp.note,
      error: exp.error,
    },
    import: {
      step: imp.step,
      zipPath: imp.zipPath,
      selectedFileName: imp.selectedFileName,
      selectedSize: imp.selectedSize,
      containerEncrypted: imp.containerEncrypted,
      analysis: redactPersistedValue(imp.analysis),
      plan: redactPersistedValue(imp.plan),
      result: redactPersistedValue(imp.result),
      rollbackOnError: imp.rollbackOnError,
      errors: redactPersistedValue(imp.errors),
      phase: imp.phase,
      conflictStrategy: imp.conflictStrategy,
      conflictResolutions: { ...imp.conflictResolutions },
      pathMappings: imp.pathMappings.map((m) => ({ ...m, appliesTo: [...m.appliesTo] })),
      importSelection: imp.importSelection,
      sessionFormatDisposition: imp.sessionFormatDisposition,
      uploading: imp.uploading,
      running: imp.running,
      progress: imp.progress,
      error: imp.error,
      runId: imp.runId,
    },
    sync: {
      channel: sync.channel,
      repoUrl: redactPersistedValue(sync.repoUrl),
      gitSubdir: sync.gitSubdir,
      gitBranch: sync.gitBranch,
      webdavUrl: redactPersistedValue(sync.webdavUrl),
      webdavUsername: sync.webdavUsername,
      byChannel: channelMapOf((ch) => pickChannel(sync.byChannel[ch])),
      pushReport: redactPersistedValue(sync.pushReport),
      pullReport: redactPersistedValue(sync.pullReport),
      pushPreview: redactPersistedValue(sync.pushPreview),
      confirmSession: redactPersistedValue(sync.confirmSession),
      confirmDecisions: sync.confirmDecisions,
      rollbackOnError: sync.rollbackOnError,
      lastRestoreId: sync.lastRestoreId,
      error: sync.error,
      loadError: sync.loadError,
    },
    market: {
      subView: state.market.subView,
      search: state.market.search,
      category: state.market.category,
      sectionFilter: state.market.sectionFilter,
      source: state.market.source,
      sortKey: state.market.sortKey,
      items: state.market.items,
      detail: redactPersistedValue(state.market.detail),
      selectionState: state.market.selectionState,
      conflictResolutions: state.market.conflictResolutions,
      importResult: redactPersistedValue(state.market.importResult),
      error: state.market.error,
      loadError: state.market.loadError,
      myItems: state.market.myItems,
      myItemsError: state.market.myItemsError,
      myWizard: state.market.myWizard,
      myInstall: state.market.myInstall,
      myConfirmDeleteId: state.market.myConfirmDeleteId,
    },
    snapshots: {
      selectedId: state.snapshots.selectedId,
      plan: redactPersistedValue(state.snapshots.plan),
      changeSummary: state.snapshots.changeSummary,
      running: false,
      report: redactPersistedValue(state.snapshots.report),
      actionError: state.snapshots.actionError,
      error: state.snapshots.error,
      backupDraft: state.snapshots.backupDraft,
    },
    profiles: {
      profiles: state.profiles.profiles,
      running: [],
      current: state.profiles.current,
      templates: [],
      selectedName: state.profiles.selectedName,
      error: state.profiles.error,
      loadError: state.profiles.loadError,
      createName: state.profiles.createName,
      createTemplate: state.profiles.createTemplate,
      creating: false,
      renameTargetName: null,
      renameValue: '',
      renaming: false,
      deleteTargetName: null,
      deleteCurrentConfirmed: false,
      deleting: false,
      launching: null,
      stopping: null,
      stopTargetName: null,
      launchResult: null,
      launchBlocked: null,
      copyTargetName: null,
      copyValue: '',
      copyIncludeModules: true,
      copying: false,
      copyResult: null,
      subView: state.profiles.subView,
    },
    recovery: {
      status: state.recovery.status,
      selectedOperationId: state.recovery.selectedOperationId,
      preview: state.recovery.preview,
      verifyResult: state.recovery.verifyResult,
      running: false,
      error: state.recovery.error,
      actionError: state.recovery.actionError,
    },
    library: {
      sourceFilter: state.library.sourceFilter,
      query: state.library.query,
      sort: state.library.sort,
      expandedKey: state.library.expandedKey,
      pendingZip: null,
    },
  }
}

export function parsePersistedState(raw: string): PersistedState | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const p = parsed as Record<string, unknown>
  if (p['v'] !== 1) return null
  const exp = p['export']
  const imp = p['import']
  if (typeof exp !== 'object' || exp === null || typeof imp !== 'object' || imp === null) return null
  const rawPanel = p['panel']
  const rawSnapshots = isRecord(p['snapshots']) ? p['snapshots'] : null
  const rawSub = rawSnapshots !== null && typeof rawSnapshots['subTab'] === 'string' ? rawSnapshots['subTab'] : ''
  let panel: StorePanelId
  let needMaintenance = false
  switch (rawPanel) {
    case 'home':
    case 'library':
    case 'sync':
    case 'environment':
      panel = rawPanel as StorePanelId
      break
    case 'overview':
      panel = 'home'
      break
    case 'profiles':
      panel = 'environment'
      break
    case 'market':
      panel = 'library'
      break
    case 'import':
    case 'export':
      panel = 'library'
      break
    case 'snapshots':
      if (rawSub === 'recovery' || rawSub === 'maintenance') { panel = 'environment'; needMaintenance = true }
      else if (rawSub === 'schedule') panel = 'home'
      else panel = 'library'
      break
    case 'recovery':
    case 'lifecycle':
      panel = 'environment'
      needMaintenance = true
      break
    case 'about':
    case 'history':
    case 'more':
      panel = 'home'
      break
    default:
      panel = 'home'
      break
  }
  const sync = isRecord(p['sync']) ? p['sync'] as unknown as PersistedSyncState : defaultSyncState()
  const market = isRecord(p['market']) ? p['market'] as unknown as MarketStoreSlice : defaultMarketState()
  const snapshots: SnapshotsStoreSlice = rawSnapshots !== null
    ? (() => {
        const s = { ...rawSnapshots }
        delete s['subTab']
        delete s['importBackup']
        return s as unknown as SnapshotsStoreSlice
      })()
    : defaultSnapshotsState()
  const profilesRaw = isRecord(p['profiles']) ? p['profiles'] as unknown as ProfilesStoreSlice : defaultProfilesState()
  const profiles: ProfilesStoreSlice = {
    ...profilesRaw,
    subView: needMaintenance
      ? 'maintenance'
      : profilesRaw.subView === 'list' || (profilesRaw.subView as string) === 'profiles'
        ? 'list'
        : profilesRaw.subView === 'space'
          ? 'space'
          : 'maintenance',
  }
  const recovery: RecoveryStoreSlice = {
    ...defaultRecoveryState(),
    ...(isRecord(p['recovery']) ? p['recovery'] as Partial<PersistedRecoveryState> : {}),
    writes: [],
    write: null,
  }
  const libraryRaw = isRecord(p['library']) ? p['library'] as unknown as LibraryStoreSlice : defaultLibraryState()
  const legacyZip = rawSnapshots !== null && isRecord(rawSnapshots['importBackup']) ? rawSnapshots['importBackup'] : null
  const library: LibraryStoreSlice = {
    ...libraryRaw,
    pendingZip: legacyZip !== null ? legacyZip as LibraryStoreSlice['pendingZip'] : null,
    ...(rawPanel === 'market' ? { sourceFilter: 'market' as const } : {}),
  }
  return {
    v: 1,
    panel,
    export: exp as PersistedExportState,
    import: imp as PersistedImportState,
    sync,
    market,
    snapshots,
    profiles,
    recovery,
    library,
  }
}
