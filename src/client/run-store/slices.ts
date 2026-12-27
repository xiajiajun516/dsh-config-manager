/**
 * run-store 各切片默认值与归一化工具（零 `node:` 依赖）。
 */
import type { DshProfileMeta } from '../../profiles/dsh-profile-shared.ts'
import type { SectionId } from '../../schema/types.ts'
import { DEFAULT_CATEGORIES } from '../../ui/export-flow.ts'
import { DEFAULT_SESSION_FORMAT_DISPOSITION } from '../../ui/session-format-disposition.ts'
import { isQuickRecommended } from '../../ui/types.ts'
import { channelMapOf, defaultChannelSyncState } from '../sync/sync-view.ts'
import type {
  ExportLiveState,
  ImportLiveState,
  LibraryStoreSlice,
  MarketStoreSlice,
  ProfilesStoreSlice,
  RecoveryStoreSlice,
  SnapshotsStoreSlice,
  StoreState,
  SyncStoreSlice,
} from './types.ts'

export function defaultExportSelection(): SectionId[] {
  return DEFAULT_CATEGORIES
    .filter(isQuickRecommended)
    .map((c) => c.id)
}

export function defaultExportState(): ExportLiveState {
  return {
    selection: defaultExportSelection(),
    excludedUnits: [],
    includeSecrets: false,
    encrypt: false,
    password: '',
    passwordConfirm: '',
    fileName: '',
    note: '',
    running: false,
    progress: null,
    result: null,
    error: null,
    downloaded: false,
    runId: null,
  }
}

export function defaultImportState(): ImportLiveState {
  return {
    step: 'select',
    zipPath: null,
    selectedFileName: null,
    selectedSize: null,
    containerEncrypted: false,
    analysis: null,
    plan: null,
    result: null,
    rollbackOnError: true,
    errors: [],
    phase: 'preview',
    conflictStrategy: 'merge',
    conflictResolutions: {},
    pathMappings: [],
    workspaceRoot: '',
    importSelection: null,
    sessionFormatDisposition: DEFAULT_SESSION_FORMAT_DISPOSITION,
    secretInputs: {},
    decryptPassword: '',
    decryptRefs: [],
    archiveUnlocked: false,
    uploading: false,
    running: false,
    progress: null,
    error: null,
    runId: null,
    conflictCollector: null,
    skipRequested: false,
  }
}

export function defaultSyncState(): SyncStoreSlice {
  return {
    channel: 'git',
    repoUrl: '',
    gitSubdir: '',
    gitBranch: '',
    token: '',
    webdavUrl: '',
    webdavUsername: '',
    webdavPassword: '',
    byChannel: channelMapOf(() => defaultChannelSyncState()),
    busy: null,
    savingConfig: false,
    pushReport: null,
    pullReport: null,
    pushPreview: { preview: null, open: false },
    confirmSession: null,
    confirmDecisions: null,
    rollbackOnError: true,
    lastRestoreId: null,
    error: null,
    loadError: null,
  }
}

export function defaultMarketState(): MarketStoreSlice {
  return {
    subView: 'browse',
    search: '',
    category: '',
    sectionFilter: '',
    source: 'all',
    sortKey: 'default',
    items: [],
    detail: null,
    selectionState: null,
    conflictResolutions: {},
    importResult: null,
    error: null,
    loadError: null,
    myItems: null,
    myItemsError: null,
    myWizard: null,
    myInstall: null,
    myConfirmDeleteId: null,
  }
}

export function defaultSnapshotsState(): SnapshotsStoreSlice {
  return {
    selectedId: null,
    plan: null,
    changeSummary: null,
    running: false,
    report: null,
    actionError: null,
    error: null,
    backupDraft: null,
  }
}

export function defaultProfilesState(): ProfilesStoreSlice {
  return {
    profiles: null,
    running: [],
    current: null,
    templates: [],
    selectedName: null,
    error: null,
    loadError: null,
    createName: '',
    createTemplate: 'base',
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
    subView: 'maintenance',
  }
}

function isDshProfileMetaLite(value: unknown): value is DshProfileMeta {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v['name'] === 'string' && typeof v['dir'] === 'string' && Array.isArray(v['bundles'])
}

export function normalizeProfilesSlice(raw: unknown): ProfilesStoreSlice {
  const base = defaultProfilesState()
  if (typeof raw !== 'object' || raw === null) return base
  const r = raw as Record<string, unknown>
  const list = Array.isArray(r['profiles']) ? (r['profiles'] as unknown[]).filter(isDshProfileMetaLite) : null
  return {
    ...base,
    profiles: list,
    running: [],
    templates: [],
    current: typeof r['current'] === 'string' ? r['current'] : null,
    selectedName: typeof r['selectedName'] === 'string' ? r['selectedName'] : null,
    error: typeof r['error'] === 'string' ? r['error'] : null,
    loadError: typeof r['loadError'] === 'string' ? r['loadError'] : null,
    createName: typeof r['createName'] === 'string' ? r['createName'] : '',
    createTemplate: typeof r['createTemplate'] === 'string' && r['createTemplate'] !== ''
      ? r['createTemplate']
      : base.createTemplate,
    subView: r['subView'] === 'list' || r['subView'] === 'profiles'
      ? 'list'
      : r['subView'] === 'space'
        ? 'space'
        : 'maintenance',
  }
}

export function defaultRecoveryState(): RecoveryStoreSlice {
  return {
    status: null,
    selectedOperationId: null,
    preview: null,
    verifyResult: null,
    running: false,
    error: null,
    actionError: null,
    writes: [],
    write: null,
  }
}

export function defaultLibraryState(): LibraryStoreSlice {
  return { sourceFilter: null, query: '', sort: 'time', expandedKey: null, pendingZip: null }
}

export function defaultState(): StoreState {
  return {
    v: 1,
    task: null,
    panel: 'home',
    export: defaultExportState(),
    import: defaultImportState(),
    sync: defaultSyncState(),
    market: defaultMarketState(),
    snapshots: defaultSnapshotsState(),
    profiles: defaultProfilesState(),
    recovery: defaultRecoveryState(),
    library: defaultLibraryState(),
  }
}

export function toSyncStoreSlice(s: SyncStoreSlice): SyncStoreSlice {
  return {
    channel: s.channel,
    repoUrl: s.repoUrl,
    gitSubdir: s.gitSubdir,
    gitBranch: s.gitBranch,
    token: s.token,
    webdavUrl: s.webdavUrl,
    webdavUsername: s.webdavUsername,
    webdavPassword: s.webdavPassword,
    byChannel: channelMapOf((ch) => ({ ...s.byChannel[ch], snapshots: [...s.byChannel[ch].snapshots] })),
    busy: s.busy,
    savingConfig: s.savingConfig,
    pushReport: s.pushReport,
    pullReport: s.pullReport,
    pushPreview: s.pushPreview,
    confirmSession: s.confirmSession,
    confirmDecisions: s.confirmDecisions,
    rollbackOnError: s.rollbackOnError,
    lastRestoreId: s.lastRestoreId,
    error: s.error,
    loadError: s.loadError,
  }
}

export function toMarketStoreSlice(s: MarketStoreSlice): MarketStoreSlice {
  return {
    subView: s.subView,
    search: s.search,
    category: s.category,
    sectionFilter: s.sectionFilter,
    source: s.source,
    sortKey: s.sortKey,
    items: s.items,
    detail: s.detail,
    selectionState: s.selectionState,
    conflictResolutions: s.conflictResolutions,
    importResult: s.importResult,
    error: s.error,
    loadError: s.loadError,
    myItems: s.myItems,
    myItemsError: s.myItemsError,
    myWizard: s.myWizard,
    myInstall: s.myInstall,
    myConfirmDeleteId: s.myConfirmDeleteId,
  }
}

export function toSnapshotsStoreSlice(s: SnapshotsStoreSlice): SnapshotsStoreSlice {
  return {
    selectedId: s.selectedId,
    plan: s.plan,
    changeSummary: s.changeSummary,
    running: s.running,
    report: s.report,
    actionError: s.actionError,
    error: s.error,
    backupDraft: s.backupDraft,
  }
}

export function toProfilesStoreSlice(s: ProfilesStoreSlice): ProfilesStoreSlice {
  return {
    profiles: s.profiles,
    running: s.running,
    current: s.current,
    templates: s.templates,
    selectedName: s.selectedName,
    error: s.error,
    loadError: s.loadError,
    createName: s.createName,
    createTemplate: s.createTemplate,
    creating: s.creating,
    renameTargetName: s.renameTargetName,
    renameValue: s.renameValue,
    renaming: s.renaming,
    deleteTargetName: s.deleteTargetName,
    deleteCurrentConfirmed: s.deleteCurrentConfirmed,
    deleting: s.deleting,
    launching: s.launching,
    stopping: s.stopping,
    stopTargetName: s.stopTargetName,
    launchResult: s.launchResult,
    launchBlocked: s.launchBlocked,
    copyTargetName: s.copyTargetName,
    copyValue: s.copyValue,
    copyIncludeModules: s.copyIncludeModules,
    copying: s.copying,
    copyResult: s.copyResult,
    subView: s.subView,
  }
}

export function toRecoveryStoreSlice(s: RecoveryStoreSlice): RecoveryStoreSlice {
  return {
    status: s.status,
    selectedOperationId: s.selectedOperationId,
    preview: s.preview,
    verifyResult: s.verifyResult,
    running: s.running,
    error: s.error,
    actionError: s.actionError,
    writes: s.writes,
    write: s.write,
  }
}
