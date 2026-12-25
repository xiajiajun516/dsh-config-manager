/**
 * Config Manager 设置页（settings.section 入口）—— Workbench Shell。
 *
 * 导航测量在 `shell/use-nav-overflow.ts`，弹窗提示在 `shell/use-shell-prompts.ts`，
 * 顶部导航与底部状态栏在 `shell/ShellNavBar.tsx` / `shell/ShellStatusBar.tsx`。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConfigManagerSectionInjected, TranslateNS } from './client-types.ts'
import { runStore, type LibraryStoreSlice, type PanelId, type TaskState } from './run-store.ts'
import { toast } from './common/feedback/toast-store.ts'
import { COMMANDS, type CommandContext } from '../ui/commands.ts'
import { CommandPalette } from './common/primitives/CommandPalette.tsx'
import { TaskShell } from './shell/TaskShell.tsx'
import { CustomDataPage } from './custom-data/CustomDataPage.tsx'
import { LibraryPanel } from './library/LibraryPanel.tsx'
import { LibraryActions } from './library/LibraryActions.tsx'
import type { ArtifactPendingAction } from './library/ArtifactRow.tsx'
import type { ArtifactCapability, ArtifactRow } from '../ui/artifact-view.ts'
import { HomePanel } from './home/HomePanel.tsx'
import { ExportView } from './export/ExportView.tsx'
import { ImportWizardView } from './import/ImportWizardView.tsx'
import { ForeignImportView } from './import/ForeignImportView.tsx'
import { SyncPanel } from './sync/SyncPanel.tsx'
import { SyncMergeTask } from './sync/SyncMergeTask.tsx'
import { MarketPanel } from './market/MarketPanel.tsx'
import { AboutPanel } from './about/AboutPanel.tsx'
import { EnvironmentPanel } from './environment/EnvironmentPanel.tsx'
import { HistoryPanel } from './history/HistoryPanel.tsx'
import { RunsCenter } from './shell/RunsCenter.tsx'
import { isStaleResponse, runsPollIntervalMs } from './shell/runs-center-view.ts'
import type { RunState } from '../core/run-registry.ts'
import { statusBarRunningModel, type RunCardTarget } from '../ui/runs-view.ts'
import { recoveryBannerSpec, toRecoveryView } from './recovery/recovery-view.ts'
import { requestRollbackLedgerOpen } from './rollback/rollback-enabled.ts'
import { ConfirmDialog } from './common/primitives/ConfirmDialog.tsx'
import { MODAL_ROOT_ID } from './common/primitives/Modal.tsx'
import { Banner } from './common/primitives/ui.tsx'
import { useNavDirection } from './common/primitives/Motion.tsx'
import { ReleaseNotesDialog } from './about/ReleaseNotesDialog.tsx'
import { ToastViewport } from './common/feedback/ToastViewport.tsx'
import { NAV_ITEMS, NAV_TAB_ID, PAGE_PANEL_ID, useNavOverflow } from './shell/use-nav-overflow.ts'
import { useShellPrompts } from './shell/use-shell-prompts.ts'
import { ShellNavBar, ShellNavMeasure } from './shell/ShellNavBar.tsx'
import { ShellStatusBar } from './shell/ShellStatusBar.tsx'
import { checkHostClientVersionMismatch, type HostClientVersionMismatch } from '../ui/sync-v2/version-mismatch.ts'
import css from './config-manager.module.css'

/** 构建期由 tsdown define 注入；单测/未构建环境回落 undefined。 */
declare const __DCM_CLIENT_VERSION__: string | undefined

export type ConfigManagerSectionProps =
  & PropsRuntime<'settings.section'>
  & ConfigManagerSectionInjected
  & { t: TranslateNS<'config-manager'> }

const NAV_PANEL_ORDER: readonly PanelId[] = NAV_ITEMS.map((item) => item.id)
type CmKey = Parameters<TranslateNS<'config-manager'>>[0]

export function ConfigManagerSection({ api, syncApi, syncT, marketApi, myConfigsApi, marketT, recoveryApi, recoveryT, historyApi, historyT, incidentApi, uiT, t }: ConfigManagerSectionProps) {
  const state = useSyncExternalStore(runStore.subscribe, runStore.getSnapshot)
  const panel: PanelId = state.panel
  const task = state.task
  const mainRef = useRef<HTMLElement | null>(null)
  const panelDir = useNavDirection(panel, NAV_PANEL_ORDER)

  const { navRef, navMeasureRef, visibleNav, overflowNav } = useNavOverflow(t)
  const prompts = useShellPrompts(api)

  const [paletteOpen, setPaletteOpen] = useState(false)
  const [libraryAction, setLibraryAction] = useState<{ capability: ArtifactCapability; row: ArtifactRow } | null>(null)
  const [libraryTick, setLibraryTick] = useState(0)
  const [libraryPending, setLibraryPending] = useState<ArtifactPendingAction | null>(null)
  const [exitingTask, setExitingTask] = useState<TaskState | null>(null)
  const [versionMismatch, setVersionMismatch] = useState<HostClientVersionMismatch | null>(null)
  const [hostRuns, setHostRuns] = useState<RunState[]>([])
  /** 自定义数据页把「未保存 / 保存」放进 TaskShell 头部槽（页面自己持有草稿状态）。 */
  const [customDataActions, setCustomDataActions] = useState<ReactNode>(null)

  useEffect(() => {
    const clientVer = typeof __DCM_CLIENT_VERSION__ === 'string' ? __DCM_CLIENT_VERSION__ : undefined
    if (clientVer === undefined || clientVer === '') return
    let cancelled = false
    api.status().then(
      (s) => {
        if (!cancelled) setVersionMismatch(checkHostClientVersionMismatch(s.pluginVersion, clientVer))
      },
      () => { /* 拉取失败静默 */ },
    )
    return () => { cancelled = true }
  }, [api])

  // 换页时把主滚动区归零，避免前一页的滚动位置残留到新页面
  useEffect(() => {
    if (mainRef.current !== null) mainRef.current.scrollTop = 0
  }, [panel])

  useEffect(() => {
    void runStore.resume(api)
    return () => { runStore.stopResume() }
  }, [api])

  /** 底部状态栏宿主 `/runs` 轮询间隔：与运行中心共用活动/空闲档位（有运行中任务时 500ms）。 */
  const hostRunsPollMs = runsPollIntervalMs(hostRuns)
  useEffect(() => {
    let cancelled = false
    let seq = 0
    let appliedSeq = 0
    const poll = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      seq += 1
      const currentSeq = seq
      api.runs().then(
        (list) => {
          if (cancelled || isStaleResponse(appliedSeq, currentSeq)) return
          appliedSeq = currentSeq
          setHostRuns(list)
        },
        () => { /* 轮询失败静默保留上次状态，等下一轮自愈 */ },
      )
    }
    const onVisibilityChange = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') poll()
    }
    poll()
    const timer = setInterval(poll, hostRunsPollMs)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }
    return () => {
      cancelled = true
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }
  }, [api, hostRunsPollMs])

  useEffect(() => {
    runStore.setSaveErrorNotifier(() => { toast.warn(t('common.saveFailed')) })
    return () => { runStore.setSaveErrorNotifier(null) }
  }, [t])

  const recoveryStatus = state.recovery.status
  useEffect(() => {
    if (recoveryStatus !== null) return
    let cancelled = false
    recoveryApi.status().then(
      (s) => { if (!cancelled) runStore.patch({ recovery: { status: s } }) },
      () => { /* 拉取失败静默 */ },
    )
    return () => { cancelled = true }
  }, [recoveryStatus, recoveryApi])
  const recoveryView = recoveryStatus !== null ? toRecoveryView(recoveryStatus) : null
  const recoveryRequired = recoveryView !== null && recoveryView.recoveryRequired
  const recoveryBanner = recoveryView !== null ? recoveryBannerSpec(recoveryView) : null

  const goto = (id: PanelId): void => { runStore.patch({ panel: id }) }

  const openTask = (kind: TaskState['kind'], payload?: unknown): void => {
    const origin: PanelId = panel
    runStore.patch({ panel: origin, task: { kind, origin, ...(payload === undefined ? {} : { payload }) } })
  }

  const closeTask = (): void => { runStore.patch({ task: null }) }

  const openLibrarySource = (sourceFilter: LibraryStoreSlice['sourceFilter']): void => {
    runStore.patch({ panel: 'library', library: { sourceFilter } })
  }

  const openMaintenance = (): void => {
    runStore.patch({ panel: 'environment', profiles: { subView: 'maintenance' } })
  }

  const navigateRunCard = (target: RunCardTarget): void => {
    if (target.type === 'task') {
      openTask(target.kind, target.payload)
      return
    }
    runStore.patch({
      panel: target.panel,
      task: null,
      ...(target.envSubView === undefined ? {} : { profiles: { subView: target.envSubView } }),
    })
  }

  const runningModel = statusBarRunningModel(hostRuns, {
    export: state.export.running,
    import: state.import.running,
    sync: state.sync.busy !== null,
    restore: state.snapshots.running,
    recovery: state.recovery.running || state.recovery.write !== null,
  })
  const runningCount = runningModel.count
  const runningLabels = runningModel.labelKeys.map((key) => t(key as CmKey))
  const statusKind: 'ok' | 'info' | 'error' = recoveryRequired
    ? 'error'
    : runningCount > 0 ? 'info' : 'ok'
  const statusText = recoveryRequired
    ? t('shell.status.recovery')
    : runningCount > 0 ? t('shell.status.running', { count: String(runningCount) }) : t('shell.status.idle')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      const target = event.target
      if (target instanceof HTMLElement
        && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      event.preventDefault()
      setPaletteOpen((prev) => !prev)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [])

  const commandCtx: CommandContext = { recoveryRequired, runningCount }

  const runCommand = (id: string): void => {
    switch (id) {
      case 'go.home': goto('home'); return
      case 'go.library': goto('library'); return
      case 'go.sync': goto('sync'); return
      case 'go.environment': goto('environment'); return
      case 'library.source.all': openLibrarySource(null); return
      case 'library.source.snapshot': openLibrarySource('snapshot'); return
      case 'library.source.backupFile': openLibrarySource('backup-file'); return
      case 'library.source.remote': openLibrarySource('remote-snapshot'); return
      case 'library.source.market': openLibrarySource('market'); return
      case 'export.open': openTask('export'); return
      case 'import.open': openTask('import'); return
      case 'market.open': openTask('market'); return
      case 'market.publish.open': openTask('market', { subView: 'myconfigs' }); return
      case 'import.foreign': openTask('import', { foreign: true }); return
      case 'maintenance.open': openMaintenance(); return
      case 'activity.open': openTask('runs'); return
      case 'history.open': openTask('history'); return
      case 'about.open': openTask('about'); return
      case 'customData.open': openTask('custom-data'); return
      case 'recovery.open': openMaintenance(); return
      case 'rescue.open': openMaintenance(); return
      case 'rollback.open':
        requestRollbackLedgerOpen()
        openMaintenance()
        return
      default: return
    }
  }

  let page: ReactNode
  switch (panel) {
    case 'home':
      page = (
        <HomePanel
          api={api}
          syncApi={syncApi}
          historyApi={historyApi}
          t={t}
          syncT={syncT}
          openForeignImport={() => { openTask('import', { foreign: true }) }}
        />
      )
      break
    case 'library':
      page = (
        <LibraryPanel
          api={api}
          syncApi={syncApi}
          marketApi={marketApi}
          t={t}
          uiT={uiT}
          onAction={(capability, row) => { setLibraryAction({ capability, row }) }}
          onOpenTask={(kind, marketId) => { openTask(kind, marketId === undefined ? undefined : { marketId }) }}
          onOpenExport={() => { openTask('export') }}
          onOpenPublish={() => { openTask('market', { subView: 'myconfigs' }) }}
          refreshTick={libraryTick}
          pending={libraryPending}
        />
      )
      break
    case 'sync':
      page = <SyncPanel api={syncApi} t={syncT} cmT={t} />
      break
    case 'environment':
      page = (
        <EnvironmentPanel
          api={api}
          t={t}
          recoveryApi={recoveryApi}
          recoveryT={recoveryT}
          incidentApi={incidentApi}
          syncApi={syncApi}
          syncT={syncT}
        />
      )
      break
  }

  const activeTask = task !== null && task.origin === panel ? task : null
  const prevActiveTaskRef = useRef<TaskState | null>(activeTask)
  if (prevActiveTaskRef.current !== activeTask) {
    const prev = prevActiveTaskRef.current
    prevActiveTaskRef.current = activeTask
    if (activeTask !== null && exitingTask !== null) {
      setExitingTask(null)
    } else if (activeTask === null && prev !== null) {
      setExitingTask(prev)
    }
  }
  const renderedTask = activeTask ?? exitingTask
  const taskClosing = activeTask === null && exitingTask !== null
  const handleTaskCloseEnd = useCallback(() => {
    setExitingTask(null)
  }, [])

  const taskOriginNav = renderedTask === null ? undefined : NAV_ITEMS.find((item) => item.id === renderedTask.origin)
  const taskOriginLabel = taskOriginNav === undefined
    ? t('section.label')
    : t(taskOriginNav.label as Parameters<TranslateNS<'config-manager'>>[0])

  return (
    <div className={css.section} id={MODAL_ROOT_ID}>
      <ShellNavBar
        panel={panel}
        activeTaskKind={activeTask?.kind ?? null}
        recoveryRequired={recoveryRequired}
        visibleNav={visibleNav}
        overflowNav={overflowNav}
        navRef={navRef}
        onGoto={goto}
        onOpenPalette={() => { setPaletteOpen(true) }}
        onOpenTask={(kind) => { openTask(kind) }}
        t={t}
      />

      {versionMismatch !== null && (
        <div className={css.bannerSlot}>
          <Banner kind="warn">
            {t('shell.versionMismatch', {
              host: versionMismatch.hostVersion,
              client: versionMismatch.clientVersion,
            })}
          </Banner>
        </div>
      )}

      {recoveryBanner !== null && (
        <div className={css.bannerSlot}>
          <Banner kind={recoveryBanner.kind}>
            {recoveryT(recoveryBanner.textKey)}
            <button
              type="button"
              className={css.ghostButton}
              data-size="sm"
              onClick={openMaintenance}
            >
              {recoveryT('recovery.bannerAction')}
            </button>
          </Banner>
        </div>
      )}

      <div className={css.shellContent}>
        <main
          ref={mainRef}
          className={css.shellMain}
          id={PAGE_PANEL_ID}
          role="tabpanel"
          aria-labelledby={NAV_TAB_ID(panel)}
          tabIndex={-1}
        >
          <div
            className={css.pagePad}
            key={panel}
            data-dir={panelDir === 'none' ? undefined : panelDir}
          >
            {page}
          </div>
        </main>
        <LibraryActions
          api={api}
          syncApi={syncApi}
          t={t}
          target={libraryAction}
          onDone={() => { setLibraryAction(null) }}
          onChanged={() => { setLibraryTick((n) => n + 1) }}
          onPendingChange={setLibraryPending}
          onOpenTask={(kind, marketId) => { openTask(kind, marketId === undefined ? undefined : { marketId }) }}
        />
        {renderedTask !== null && (
          <TaskShell
            title={t(`task.title.${renderedTask.kind}`)}
            backLabel={t('task.back', { page: taskOriginLabel })}
            onBack={closeTask}
            escToClose={renderedTask.kind === 'runs' || renderedTask.kind === 'history' || renderedTask.kind === 'about'}
            resetKey={renderedTask.kind}
            closing={taskClosing}
            onCloseEnd={handleTaskCloseEnd}
            trailing={renderedTask.kind === 'custom-data' ? customDataActions : undefined}
          >
            {renderedTask.kind === 'export' && <ExportView api={api} t={t} uiT={uiT} />}
            {renderedTask.kind === 'sync-merge' && (
              <SyncMergeTask api={syncApi} t={syncT} cmT={t} onClose={closeTask} />
            )}
            {renderedTask.kind === 'import' && (importTaskForeign(renderedTask.payload) ? (
              <ForeignImportView
                api={api}
                t={t}
                uiT={uiT}
                onReady={(result) => {
                  runStore.patch({
                    task: { ...renderedTask, payload: { foreign: false } },
                    library: {
                      pendingZip: { zipPath: result.zipPath, name: result.name },
                    },
                  })
                }}
              />
            ) : (
              <ImportWizardView api={api} t={t} />
            ))}
            {renderedTask.kind === 'market' && (
              <MarketPanel
                api={marketApi}
                myConfigsApi={myConfigsApi}
                syncApi={syncApi}
                importApi={api}
                t={marketT}
                cmT={t}
                openItemId={marketTaskItemId(renderedTask.payload)}
                initialSubView={marketTaskSubView(renderedTask.payload)}
              />
            )}
            {renderedTask.kind === 'runs' && (
              <RunsCenter
                api={api}
                recoveryApi={recoveryApi}
                t={t}
                defaultRollbackOnError={state.import.rollbackOnError}
                onNavigate={navigateRunCard}
              />
            )}
            {renderedTask.kind === 'history' && <HistoryPanel historyApi={historyApi} t={historyT} />}
            {renderedTask.kind === 'about' && (
              <AboutPanel api={api} t={t} onOpenMaintenance={openMaintenance} />
            )}
            {renderedTask.kind === 'custom-data' && <CustomDataPage api={api} t={t} onActionsChange={setCustomDataActions} />}
          </TaskShell>
        )}
      </div>

      <ShellStatusBar
        statusKind={statusKind}
        statusText={statusText}
        runningCount={runningCount}
        runningLabels={runningLabels}
        onOpenRuns={() => { openTask('runs') }}
        t={t}
      />

      <ShellNavMeasure navMeasureRef={navMeasureRef} recoveryRequired={recoveryRequired} t={t} />

      <CommandPalette
        open={paletteOpen}
        onClose={() => { setPaletteOpen(false) }}
        commands={COMMANDS}
        ctx={commandCtx}
        onRun={runCommand}
        t={t}
      />

      <ToastViewport t={t} />

      <ConfirmDialog
        open={prompts.starPromptOpen}
        title={t('starPrompt.title')}
        message={t('starPrompt.body')}
        confirmLabel={t('starPrompt.star')}
        cancelLabel={t('starPrompt.dismiss')}
        onConfirm={prompts.handleStar}
        onCancel={prompts.handleDismissStar}
        backdropClose={prompts.handleStarBackdropClose}
      />
      <ReleaseNotesDialog
        open={prompts.releaseNotesOpen}
        onClose={prompts.handleReleaseNotesClose}
        onConfirm={prompts.handleReleaseNotesConfirm}
        onNeverShow={prompts.handleReleaseNotesNeverShow}
        t={t}
      />
    </div>
  )
}

function marketTaskSubView(payload: unknown): 'browse' | 'myconfigs' | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const v: unknown = (payload as { subView?: unknown }).subView
  return v === 'myconfigs' || v === 'browse' ? v : undefined
}

function importTaskForeign(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false
  return (payload as { foreign?: unknown }).foreign === true
}

function marketTaskItemId(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const id: unknown = (payload as { marketId?: unknown }).marketId
  return typeof id === 'string' && id !== '' ? id : undefined
}
