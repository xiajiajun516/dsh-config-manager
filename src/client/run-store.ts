/**
 * m2: 模块级 run/UI store —— dsh-config-manager 浏览器半的状态中枢。
 *
 * 子模块已拆入 `./run-store/`（`types` / `slices` / `persistence` / `wizard-sync` / `run-polling`），
 * 本文件保留 `PanelId` 声明、`RunStore` 类、`runStore` 单例与全量兼容再导出。
 */
import { effectiveImportPlan } from '../ui/selection-model.ts'
import { ExportFlow } from '../ui/export-flow.ts'
import { ImportWizard } from '../ui/import-wizard.ts'
import {
  DEFAULT_SESSION_FORMAT_DISPOSITION,
  parseSessionFormatDisposition,
} from '../ui/session-format-disposition.ts'
import { liveUiT } from '../ui/i18n.ts'
import { mapRunProgress } from './common/feedback/run-progress.ts'
import { beginWriteSlot, endWriteSlot, oldestWrite } from './recovery/write-slots.ts'
import type { RunKind, RunState } from '../core/run-registry.ts'
import type { SectionId } from '../schema/types.ts'
import type { ConfigManagerApi } from './api.ts'
import type { ChannelSyncState } from './sync/sync-view.ts'
import { channelMapOf, DEFAULT_SYNC_SESSIONS_LIMIT, defaultChannelSyncState } from './sync/sync-view.ts'
import {
  buildGonePatch,
  buildSettledPatch,
  defaultExportState,
  defaultImportState,
  defaultMarketState,
  defaultRecoveryState,
  defaultSnapshotsState,
  defaultState,
  defaultStorage,
  defaultSyncState,
  normalizeProfilesSlice,
  parsePersistedState,
  rebuildConflictCollector,
  STATE_KEY,
  toPersistedState,
  writeWizardSnapshot,
  type PersistedChannelSyncState,
  type PersistedState,
  type RunStoreOptions,
  type StorePatch,
  type StoreState,
  type StoreStorage,
} from './run-store/index.ts'

export type PanelId = 'home' | 'library' | 'sync' | 'environment'

export { redactPersistedValue } from './run-store-redact.ts'
export {
  defaultExportSelection,
  normalizeProfilesSlice,
  parsePersistedState,
  rebuildConflictCollector,
  STATE_KEY,
  toMarketStoreSlice,
  toPersistedState,
  toProfilesStoreSlice,
  toRecoveryStoreSlice,
  toSnapshotsStoreSlice,
  toSyncStoreSlice,
  type ExportLiveState,
  type ImportLiveState,
  type LibraryStoreSlice,
  type MarketStoreSlice,
  type PersistedChannelSyncState,
  type PersistedExportState,
  type PersistedImportState,
  type PersistedRecoveryState,
  type PersistedState,
  type PersistedSyncState,
  type ProfilesStoreSlice,
  type RecoveryStoreSlice,
  type RunStoreOptions,
  type SnapshotsStoreSlice,
  type StorePatch,
  type StoreState,
  type StoreStorage,
  type SyncBusyState,
  type SyncConfirmDecision,
  type SyncConfirmDecisions,
  type SyncStoreSlice,
  type TaskKind,
  type TaskState,
} from './run-store/index.ts'

const SAVE_DEBOUNCE_MS = 1000

export class RunStore {
  private readonly storage: StoreStorage | null
  private readonly pollIntervalMs: number
  private readonly listeners = new Set<() => void>()
  private state: StoreState
  private exportFlowInst: ExportFlow | null = null
  private importWizardInst: ImportWizard | null = null
  private apiRef: ConfigManagerApi | null = null
  private readonly polling = new Set<string>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly watchActive = new Set<RunKind>()

  constructor(opts: RunStoreOptions = {}) {
    this.storage = opts.storage !== undefined ? opts.storage : defaultStorage()
    this.pollIntervalMs = opts.pollIntervalMs ?? 1000
    this.state = defaultState()
    this.load()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): StoreState => this.state

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  patchSyncPasswords(passwords: { token?: string; webdavPassword?: string }): void {
    const sync = { ...this.state.sync }
    if (passwords.token !== undefined) sync.token = passwords.token
    if (passwords.webdavPassword !== undefined) sync.webdavPassword = passwords.webdavPassword
    this.state = { ...this.state, sync }
    this.notify()
  }

  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saveFailureNotified = false
  private saveErrorNotifier: (() => void) | null = null
  private flushBound = false

  setSaveErrorNotifier(fn: (() => void) | null): void {
    this.saveErrorNotifier = fn
  }

  private saveSoon(): void {
    this.bindFlushOnHide()
    if (this.saveTimer !== null) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.save()
    }, SAVE_DEBOUNCE_MS)
  }

  flushSave(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.save()
  }

  private bindFlushOnHide(): void {
    if (this.flushBound || typeof window === 'undefined') return
    this.flushBound = true
    window.addEventListener('pagehide', () => { this.flushSave() })
  }

  patch(patchObj: StorePatch): void {
    this.state = {
      ...this.state,
      panel: patchObj.panel !== undefined ? patchObj.panel : this.state.panel,
      export: { ...this.state.export, ...patchObj.export },
      import: { ...this.state.import, ...patchObj.import },
      sync: { ...this.state.sync, ...patchObj.sync },
      market: { ...this.state.market, ...patchObj.market },
      snapshots: { ...this.state.snapshots, ...patchObj.snapshots },
      profiles: { ...this.state.profiles, ...patchObj.profiles },
      recovery: { ...this.state.recovery, ...patchObj.recovery },
      library: { ...this.state.library, ...patchObj.library },
      task: patchObj.task !== undefined ? patchObj.task : this.state.task,
    }
    this.notify()
    if (patchObj.import?.progress !== undefined) this.saveSoon()
    else this.save()
  }

  syncWizard(): void {
    const wizard = this.importWizardInst
    if (wizard === null) return
    const snap = wizard.snapshot()
    this.patch({
      import: {
        step: snap.step,
        zipPath: snap.zipPath,
        analysis: snap.analysis,
        plan: snap.plan,
        result: snap.result,
        rollbackOnError: snap.rollbackOnError,
        errors: snap.errors,
      },
    })
  }

  load(): void {
    if (this.storage === null) return
    let raw: string | null = null
    try {
      raw = this.storage.getItem(STATE_KEY)
    } catch {
      return
    }
    if (raw === null || raw === '') {
      this.state = defaultState()
      return
    }
    const parsed = parsePersistedState(raw)
    if (parsed === null) {
      try {
        this.storage.removeItem(STATE_KEY)
      } catch {
        // 忽略存储错误
      }
      this.state = defaultState()
      return
    }
    this.applyPersisted(parsed)
  }

  private applyPersisted(parsed: PersistedState): void {
    this.state = {
      v: 1,
      task: null,
      panel: parsed.panel ?? 'home',
      export: {
        ...defaultExportState(),
        ...parsed.export,
        password: '',
        passwordConfirm: '',
        result: null,
        downloaded: false,
        running: false,
        progress: null,
        runId: null,
      },
      import: {
        ...defaultImportState(),
        ...parsed.import,
        selectedFileName: parsed.import.selectedFileName ?? null,
        selectedSize:
          typeof parsed.import.selectedSize === 'number'
            && Number.isFinite(parsed.import.selectedSize)
            && parsed.import.selectedSize >= 0
            ? parsed.import.selectedSize
            : null,
        containerEncrypted: parsed.import.containerEncrypted === true,
        sessionFormatDisposition:
          parseSessionFormatDisposition(parsed.import.sessionFormatDisposition) ?? DEFAULT_SESSION_FORMAT_DISPOSITION,
        workspaceRoot: '',
        secretInputs: {},
        decryptPassword: '',
        decryptRefs: [],
        archiveUnlocked: false,
        conflictCollector: null,
        skipRequested: false,
        uploading: false,
        running: false,
        progress: null,
        error: null,
        runId: null,
      },
      sync: (() => {
        const legacySync = parsed.sync as unknown as Record<string, unknown>
        const legacyHasChannelState =
          typeof legacySync['syncMode'] === 'string' || Array.isArray(legacySync['syncSections'])
        const legacyGit: PersistedChannelSyncState | undefined = legacyHasChannelState
          ? {
              syncMode: legacySync['syncMode'] === 'advanced' ? 'advanced' : 'default',
              syncSections: Array.isArray(legacySync['syncSections'])
                ? legacySync['syncSections'] as SectionId[]
                : [],
              sessionsLimit: DEFAULT_SYNC_SESSIONS_LIMIT,
              sessionsInclude: [],
              encrypt: legacySync['encrypt'] === true,
              includeSecrets: legacySync['includeSecrets'] === true,
              deletePlugins: legacySync['deletePlugins'] === true,
              installPlugins: legacySync['installPlugins'] !== false,
              selectedSnapshotId: typeof legacySync['selectedSnapshotId'] === 'string'
                ? legacySync['selectedSnapshotId']
                : '',
              snapshots: [],
              autosync: null,
              autosyncEnabled: false,
              autosyncInterval: '30m',
              autosyncRealtime: true,
            }
          : undefined
        return {
          ...defaultSyncState(),
          ...parsed.sync,
          token: '',
          webdavPassword: '',
          busy: null,
          savingConfig: false,
          rollbackOnError: parsed.sync.rollbackOnError !== false,
          byChannel: channelMapOf((ch): ChannelSyncState => {
            const persisted = ch === 'git'
              ? (legacyGit ?? parsed.sync.byChannel?.[ch])
              : parsed.sync.byChannel?.[ch]
            return {
              ...defaultChannelSyncState(),
              ...persisted,
              encryptPassword: '',
              encryptPasswordConfirm: '',
              decryptPassword: '',
              encryptPasswordSaved: false,
              decryptPasswordSaved: false,
            }
          }),
        }
      })(),
      market: { ...defaultMarketState(), ...parsed.market },
      snapshots: {
        ...defaultSnapshotsState(),
        ...parsed.snapshots,
        running: false,
      },
      profiles: normalizeProfilesSlice(parsed.profiles),
      recovery: {
        ...defaultRecoveryState(),
        ...parsed.recovery,
        running: false,
      },
      library: {
        sourceFilter: parsed.library.sourceFilter === 'snapshot' || parsed.library.sourceFilter === 'backup-file'
          || parsed.library.sourceFilter === 'market'
          ? parsed.library.sourceFilter
          : null,
        query: typeof parsed.library.query === 'string' ? parsed.library.query : '',
        sort: parsed.library.sort === 'name' ? 'name' : 'time',
        expandedKey: typeof parsed.library.expandedKey === 'string' ? parsed.library.expandedKey : null,
        pendingZip: null,
      },
    }
    if (
      this.state.import.containerEncrypted &&
      this.state.import.phase !== 'preview' &&
      this.state.import.phase !== 'decrypt-archive'
    ) {
      this.state.import.phase = 'decrypt-archive'
    }
    const missing = effectiveImportPlan(
      this.state.import.plan, this.state.import.zipPath, this.state.import.importSelection,
    )?.missingSecrets ?? []
    if (this.state.import.phase === 'confirm' && missing.length > 0) {
      this.state.import.phase = 'secrets'
    }
    const imp = this.state.import
    if (imp.phase === 'conflicts' && imp.plan !== null) {
      imp.conflictCollector = rebuildConflictCollector(
        effectiveImportPlan(imp.plan, imp.zipPath, imp.importSelection) ?? imp.plan,
        imp.conflictResolutions,
      )
    }
  }

  save(): void {
    if (this.storage === null) return
    try {
      this.storage.setItem(STATE_KEY, JSON.stringify(toPersistedState(this.state)))
    } catch {
      if (!this.saveFailureNotified) {
        this.saveFailureNotified = true
        try { this.saveErrorNotifier?.() } catch { /* 提示失败不影响主流程 */ }
      }
    }
  }

  exportFlow(api: ConfigManagerApi): ExportFlow {
    if (this.exportFlowInst === null) {
      if (this.apiRef === null) this.apiRef = api
      this.exportFlowInst = new ExportFlow({
        port: api,
        onProgress: (event) => { this.patch({ export: { progress: event } }) },
      })
    }
    return this.exportFlowInst
  }

  importWizard(api: ConfigManagerApi): ImportWizard {
    if (this.importWizardInst === null) {
      if (this.apiRef === null) this.apiRef = api
      const wizard = new ImportWizard({
        port: api,
        onProgress: (event) => { this.patch({ import: { progress: event } }) },
        defaultRollbackOnError: true,
      })
      writeWizardSnapshot(wizard, this.state.import)
      this.importWizardInst = wizard
    }
    return this.importWizardInst
  }

  async resume(api: ConfigManagerApi): Promise<boolean> {
    if (this.apiRef === null) this.apiRef = api
    let active: RunState[]
    try {
      active = await api.runs()
    } catch {
      return false
    }
    let resumed = false
    const exportRun = active.find((r) => r.kind === 'export')
    if (exportRun !== undefined) {
      resumed = true
      this.patch({
        export: {
          running: true,
          runId: exportRun.runId,
          progress: mapRunProgress('export', exportRun),
        },
      })
      this.pollRun(exportRun.runId, 'export')
    } else if (this.state.export.running) {
      this.patch({
        export: {
          running: false,
          progress: null,
          runId: null,
          error: liveUiT('run.exportResultLost'),
        },
      })
    }

    const importRun = active.find((r) => r.kind === 'import')
    if (importRun !== undefined) {
      resumed = true
      this.patch({
        import: {
          running: true,
          runId: importRun.runId,
          step: 'importing',
          progress: mapRunProgress('import', importRun),
        },
      })
      this.pollRun(importRun.runId, 'import')
    } else if (this.state.import.step === 'importing') {
      this.importWizardInst?.reset()
      this.patch({
        import: {
          step: 'select',
          phase: 'preview',
          runId: null,
          running: false,
          progress: null,
          conflictCollector: null,
          selectedFileName: null,
          selectedSize: null,
          errors: [],
          error: liveUiT('run.importResultLost'),
        },
      })
    }

    const restoreRun = active.find((r) => r.kind === 'restore')
    if (restoreRun !== undefined) {
      resumed = true
      this.patch({ snapshots: { running: true, actionError: null } })
      this.pollRun(restoreRun.runId, 'restore')
    } else if (this.state.snapshots.running) {
      this.patch({
        snapshots: {
          running: false,
          actionError: liveUiT('run.restoreResultLost'),
        },
      })
    }

    const recoveryRun = active.find((r) => r.kind === 'recovery')
    if (recoveryRun !== undefined) {
      resumed = true
      this.patch({ recovery: { running: true, actionError: null } })
      this.pollRun(recoveryRun.runId, 'recovery')
    } else if (this.state.recovery.running) {
      this.patch({
        recovery: {
          running: false,
          actionError: liveUiT('run.restoreResultLost'),
        },
      })
    }
    return resumed
  }

  stopResume(): void {
    this.polling.clear()
    this.watchActive.clear()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  watchRunning(kind: RunKind, intervalMs?: number): void {
    if (this.watchActive.has(kind)) return
    this.watchActive.add(kind)
    const api = this.apiRef
    if (api === null) {
      this.watchActive.delete(kind)
      return
    }
    const interval = intervalMs ?? this.pollIntervalMs
    const tick = (): void => {
      if (!this.watchActive.has(kind)) return
      void api.runs().then(
        (active) => {
          if (!this.watchActive.has(kind)) return
          const run = active.find((r) => r.kind === kind && r.status === 'running')
          if (run === undefined) {
            this.scheduleWatch(kind, tick, interval)
            return
          }
          this.watchActive.delete(kind)
          this.patchProgress(kind, run)
          this.pollRun(run.runId, kind, interval)
        },
        () => {
          if (this.watchActive.has(kind)) this.scheduleWatch(kind, tick, interval)
        },
      )
    }
    this.scheduleWatch(kind, tick, interval)
  }

  beginRecoveryWrite(key: string, family: string): boolean {
    const { ok, next } = beginWriteSlot(this.state.recovery.writes ?? [], key, family, Date.now())
    if (!ok) return false
    this.patch({ recovery: { writes: next, write: oldestWrite(next) } })
    return true
  }

  endRecoveryWrite(key: string): void {
    const next = endWriteSlot(this.state.recovery.writes ?? [], key)
    if (next === null) return
    this.patch({ recovery: { writes: next, write: oldestWrite(next) } })
  }

  stopRunWatch(kind: RunKind): void {
    this.watchActive.delete(kind)
    this.clearWatchTimer(kind)
  }

  private scheduleWatch(kind: RunKind, tick: () => void, intervalMs: number): void {
    this.clearWatchTimer(kind)
    const timer = setTimeout(tick, intervalMs)
    this.timers.set(`watch:${kind}`, timer)
  }

  private clearWatchTimer(kind: RunKind): void {
    const key = `watch:${kind}`
    const pending = this.timers.get(key)
    if (pending === undefined) return
    clearTimeout(pending)
    this.timers.delete(key)
  }

  private pollRun(runId: string, kind: RunKind, intervalMs?: number): void {
    if (this.polling.has(runId)) return
    this.polling.add(runId)
    const api = this.apiRef
    if (api === null) return
    const interval = intervalMs ?? this.pollIntervalMs
    const tick = (): void => {
      if (!this.polling.has(runId)) return
      void api.progress(runId).then(
        (state) => {
          if (!this.polling.has(runId)) return
          if (state.status === 'running') {
            this.patchProgress(kind, state)
            this.scheduleTick(runId, tick, interval)
          } else {
            this.polling.delete(runId)
            this.applySettled(kind, state)
          }
        },
        () => {
          this.polling.delete(runId)
          this.applyGone(kind)
        },
      )
    }
    this.scheduleTick(runId, tick, interval)
  }

  private scheduleTick(runId: string, tick: () => void, intervalMs: number): void {
    const timer = setTimeout(tick, intervalMs)
    this.timers.set(runId, timer)
  }

  private patchProgress(kind: RunKind, state: RunState): void {
    const event = mapRunProgress(kind, state)
    if (kind === 'export') this.patch({ export: { progress: event } })
    else if (kind === 'restore') this.patch({ snapshots: { running: true } })
    else if (kind === 'recovery') this.patch({ recovery: { running: true } })
    else this.patch({ import: { progress: event, runId: state.runId } })
  }

  private applySettled(kind: RunKind, state: RunState): void {
    this.patch(buildSettledPatch(kind, state, this.state.import, this.importWizardInst))
  }

  private applyGone(kind: RunKind): void {
    this.patch(buildGonePatch(kind, this.importWizardInst))
  }
}

export const runStore = new RunStore()
