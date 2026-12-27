/**
 * run-store 切片、持久化与运行时状态类型定义（零 `node:` 依赖）。
 */
import type {
  GlobalConflictStrategy,
  ImportAnalysis,
  ImportPlan,
  ImportResult,
  ItemResolution,
  PathMapping,
} from '../../core/types.ts'
import type { RestorePlan, RestoreReport } from '../../core/restore.ts'
import type { RestoreChangeSummary } from '../../core/snapshot-diff.ts'
import type { MarketDownloadResult, MarketListItem } from '../../market/types.ts'
import type {
  DshProfileCopyResult,
  DshProfileLaunchResult,
  DshProfileMeta,
  DshProfileRunningView,
  DshProfileTemplate,
} from '../../profiles/dsh-profile-shared.ts'
import type { SectionId } from '../../schema/types.ts'
import type { ArtifactKind } from '../../ui/artifact-view.ts'
import type { BackupScheduleDraft } from '../../ui/backup-schedule.ts'
import type { ConflictCollector } from '../../ui/conflict-view.ts'
import type { ExportRunResult } from '../../ui/export-flow.ts'
import type { FlowPhase } from '../../ui/flow.ts'
import type { ImportSelectionState } from '../../ui/selection-model.ts'
import type { SessionFormatDisposition } from '../../ui/session-format-disposition.ts'
import type { ImportStep, RecoveryPreview, RecoveryStatus, RecoveryVerifyResult } from '../../ui/types.ts'
import type { RunProgress } from '../common/feedback/progress-view.ts'
import type { MyItemEntry } from '../market/my-configs-api.ts'
import type { MyInstallSlice, MyWizardSlice } from '../market/my-configs-view.ts'
import type { RecoveryWriteSlot } from '../recovery/write-slots.ts'
import type { SyncPullReport, SyncPushPreviewView, SyncPushReport, SyncStartResponse } from '../sync/sync-api.ts'
import type { ChannelSyncState, SyncChannel, SyncConflictResolution } from '../sync/sync-view.ts'

export type StorePanelId = 'home' | 'library' | 'sync' | 'environment'

export type TaskKind = 'export' | 'import' | 'market' | 'runs' | 'history' | 'about' | 'sync-merge' | 'custom-data'

export interface TaskState {
  kind: TaskKind
  origin: StorePanelId
  payload?: unknown
}

export interface StoreStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface SyncStoreSlice {
  channel: SyncChannel
  repoUrl: string
  gitSubdir: string
  gitBranch: string
  token: string
  webdavUrl: string
  webdavUsername: string
  webdavPassword: string
  byChannel: Record<SyncChannel, ChannelSyncState>
  busy: SyncBusyState
  savingConfig: boolean
  pushReport: SyncPushReport | null
  pullReport: SyncPullReport | null
  pushPreview: { preview: SyncPushPreviewView | null; open: boolean }
  confirmSession: SyncStartResponse | null
  confirmDecisions: SyncConfirmDecisions | null
  rollbackOnError: boolean
  lastRestoreId: string | null
  error: string | null
  loadError: string | null
}

export type SyncBusyState = 'sync' | 'push' | 'pull' | 'rollback' | 'retry' | null
export type SyncConfirmDecision = { adopted: boolean; resolution?: SyncConflictResolution }
export type SyncConfirmDecisions = Record<string, SyncConfirmDecision>

export type PersistedChannelSyncState = Omit<
  ChannelSyncState,
  | 'encryptPassword' | 'encryptPasswordConfirm' | 'decryptPassword' | 'encryptPasswordSaved' | 'decryptPasswordSaved'
  | 'unreadableSnapshots'
  | 'v2Snapshots'
>

export type PersistedSyncState = Omit<SyncStoreSlice, 'token' | 'webdavPassword' | 'busy' | 'savingConfig' | 'byChannel'> & {
  byChannel: Record<SyncChannel, PersistedChannelSyncState>
}

export interface MarketStoreSlice {
  subView: 'browse' | 'myconfigs'
  search: string
  category: string
  sectionFilter: string
  source: 'all' | 'official' | 'personal'
  sortKey: 'default' | 'updatedAt' | 'stars' | 'name'
  items: MarketListItem[]
  detail: MarketDownloadResult | null
  selectionState: ImportSelectionState | null
  conflictResolutions: Record<string, ItemResolution>
  importResult: ImportResult | null
  error: string | null
  loadError: string | null
  myItems: MyItemEntry[] | null
  myItemsError: string | null
  myWizard: MyWizardSlice | null
  myInstall: MyInstallSlice | null
  myConfirmDeleteId: string | null
}

export interface ProfilesStoreSlice {
  profiles: DshProfileMeta[] | null
  running: DshProfileRunningView[]
  current: string | null
  templates: DshProfileTemplate[]
  selectedName: string | null
  error: string | null
  loadError: string | null
  createName: string
  createTemplate: string
  creating: boolean
  renameTargetName: string | null
  renameValue: string
  renaming: boolean
  deleteTargetName: string | null
  deleteCurrentConfirmed: boolean
  deleting: boolean
  launching: string | null
  stopping: string | null
  stopTargetName: string | null
  launchResult: DshProfileLaunchResult | null
  launchBlocked: string | null
  copyTargetName: string | null
  copyValue: string
  copyIncludeModules: boolean
  copying: boolean
  copyResult: DshProfileCopyResult | null
  subView: 'maintenance' | 'list' | 'space'
}

export interface SnapshotsStoreSlice {
  selectedId: string | null
  plan: RestorePlan | null
  changeSummary: RestoreChangeSummary | null
  running: boolean
  report: RestoreReport | null
  actionError: string | null
  error: string | null
  backupDraft: BackupScheduleDraft | null
}

export interface LibraryStoreSlice {
  sourceFilter: ArtifactKind | null
  query: string
  sort: 'time' | 'name'
  expandedKey: string | null
  pendingZip: { zipPath: string; name: string; containerType?: 'zip' | 'encrypted' } | null
}

export interface RecoveryStoreSlice {
  status: RecoveryStatus | null
  selectedOperationId: string | null
  preview: RecoveryPreview | null
  verifyResult: RecoveryVerifyResult | null
  running: boolean
  error: string | null
  actionError: string | null
  writes: RecoveryWriteSlot[]
  write: { key: string; startedAt: number } | null
}

export type PersistedRecoveryState = Omit<RecoveryStoreSlice, 'write' | 'writes'>

export interface PersistedExportState {
  selection: SectionId[]
  excludedUnits: string[]
  includeSecrets: boolean
  encrypt: boolean
  fileName: string
  note: string
  error: string | null
}

export interface PersistedImportState {
  step: ImportStep
  zipPath: string | null
  selectedFileName: string | null
  selectedSize: number | null
  containerEncrypted: boolean
  analysis: ImportAnalysis | null
  plan: ImportPlan | null
  result: ImportResult | null
  rollbackOnError: boolean
  errors: string[]
  phase: FlowPhase
  conflictStrategy: GlobalConflictStrategy
  conflictResolutions: Record<string, ItemResolution>
  pathMappings: PathMapping[]
  importSelection: ImportSelectionState | null
  sessionFormatDisposition: SessionFormatDisposition
  uploading: boolean
  running: boolean
  progress: RunProgress | null
  error: string | null
  runId: string | null
}

export interface PersistedState {
  v: 1
  panel: StorePanelId | null
  export: PersistedExportState
  import: PersistedImportState
  sync: PersistedSyncState
  market: MarketStoreSlice
  snapshots: SnapshotsStoreSlice
  profiles: ProfilesStoreSlice
  recovery: PersistedRecoveryState
  library: LibraryStoreSlice
}

export interface ExportLiveState extends PersistedExportState {
  password: string
  passwordConfirm: string
  running: boolean
  progress: RunProgress | null
  result: ExportRunResult | null
  downloaded: boolean
  runId: string | null
}

export interface ImportLiveState extends PersistedImportState {
  workspaceRoot: string
  secretInputs: Record<string, string>
  decryptPassword: string
  decryptRefs: string[]
  archiveUnlocked: boolean
  conflictCollector: ConflictCollector | null
  skipRequested: boolean
}

export interface StoreState {
  v: 1
  panel: StorePanelId
  export: ExportLiveState
  import: ImportLiveState
  sync: SyncStoreSlice
  market: MarketStoreSlice
  snapshots: SnapshotsStoreSlice
  profiles: ProfilesStoreSlice
  recovery: RecoveryStoreSlice
  library: LibraryStoreSlice
  task: TaskState | null
}

export interface StorePatch {
  panel?: StorePanelId
  export?: Partial<ExportLiveState>
  import?: Partial<ImportLiveState>
  sync?: Partial<SyncStoreSlice>
  market?: Partial<MarketStoreSlice>
  snapshots?: Partial<SnapshotsStoreSlice>
  profiles?: Partial<ProfilesStoreSlice>
  recovery?: Partial<RecoveryStoreSlice>
  library?: Partial<LibraryStoreSlice>
  task?: TaskState | null
}

export type ImportWizardStep = ImportStep

export interface RunStoreOptions {
  storage?: StoreStorage | null
  pollIntervalMs?: number
}
