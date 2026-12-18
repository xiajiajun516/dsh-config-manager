/**
 * 同步页（UI v2 §8）。
 *
 * 状态机与异步编排集中在 `use-sync-panel-controller.ts`，弹窗宿主在 `SyncDialogsHost.tsx`，
 * 本组件只负责页面骨架装配（概览带 + 已配置通道卡 + 添加通道 + 弹窗宿主）。
 */
import { useState, type ReactNode } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { Banner, Button, Card } from '../common/primitives/ui.tsx'
import { redact } from '../../security/redaction.ts'
import type { SyncApi } from './sync-api.ts'
import { syncStatusNotices, workdirWaitActive } from './sync-api.ts'
import { SYNC_CHANNEL_ORDER, type SyncChannel } from './sync-view.ts'
import { buildSyncChannelBody } from '../../ui/sync-settings-view.ts'
import { SyncChannelCard } from './SyncChannelCard.tsx'
import { SyncChannelSection } from './SyncChannelSection.tsx'
import { AddChannelCard } from './AddChannelCard.tsx'
import { SyncPageTop } from './SyncPageTop.tsx'
import { SyncConflictResolveCard } from './v2/SyncConflictResolveCard.tsx'
import { SyncRecentUndoCard } from './v2/SyncRecentUndoCard.tsx'
import { SyncSubviews, type SyncSubview } from './v2/SyncSubviews.tsx'
import { SyncDialogsHost } from './SyncDialogsHost.tsx'
import { PluginKeptSection } from './SyncRestoreViews.tsx'
import { formOfSyncUiState, useSyncPanelController, type PushPreviewSlice } from './use-sync-panel-controller.ts'
import css from '../config-manager.module.css'

export type { PushPreviewSlice }

export interface SyncPanelProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
}

export function SyncPanel({ api, t, cmT }: SyncPanelProps) {
  const ctrl = useSyncPanelController(api, t, cmT)
  const [subview, setSubview] = useState<'main' | SyncSubview>('main')
  const {
    state, uiT, sectionName, channelStateOf, patchChannelOf,
    setClearTarget, syncPhase, githubBusy,
    loadStatus, loadSnapshots, loadRestoreVersions, migrationBlocked, resetMigrationBlocked, openChannelDialogFor, openSyncSettingsFor,
    runPushPreview, runSync, runSyncSmart, retryUnlanded, switchChannel,
    remoteReadyOf, setDiffOpen, setRestoreOpen,
    isChannelExpanded, toggleChannelExpanded, channelContentId,
    pageTop, liveProgress, channelSkeleton, baselineStaleOf,
    v2PluginKept, dismissV2PluginKept,
  } = ctrl

  const renderChannelCard = (channel: SyncChannel): ReactNode => {
    if (!remoteReadyOf(channel)) return null
    return (
      <SyncChannelCard
        t={t}
        uiT={uiT}
        api={api}
        channel={channel}
        cs={channelStateOf(channel)}
        statusInfo={state.statusInfo}
        repoUrl={state.repoUrl}
        webdavUrl={state.webdavUrl}
        s3Endpoint={state.s3Endpoint}
        gistId={state.gistId}
        catalogCount={state.catalog.length}
        loadError={state.loadError}
        busy={state.busy}
        workdirBusy={workdirWaiting}
        syncPhase={channel === state.channel && syncPhase !== null ? (liveProgress.phase ?? syncPhase) : null}
        githubBusy={githubBusy}
        progress={liveProgress.progress}
        onCancelSync={liveProgress.taskId === null ? undefined : liveProgress.cancel}
        cancelPending={liveProgress.cancelling}
        pendingCount={pageTop.pendingOf(channel)}
        showUnlanded={channel === state.channel}
        baselineStale={baselineStaleOf(channel)}
        expanded={isChannelExpanded(channel)}
        contentId={channelContentId(channel)}
        probeBody={buildSyncChannelBody({ ...formOfSyncUiState(state), channel })}
        handlers={{
          onOpenConfig: () => { openChannelDialogFor(channel) },
          onClear: () => { setClearTarget(channel) },
          onRunSyncSmart: () => { void runSyncSmart(channel) },
          onRetryUnlanded: () => { void retryUnlanded(channel) },
          onOpenSettings: (tab?: 'content' | 'settings') => { openSyncSettingsFor(channel, tab) },
          onOpenDiff: () => { switchChannel(channel); setDiffOpen(true) },
          onOpenRestore: () => { switchChannel(channel); setRestoreOpen(true); void loadRestoreVersions(channel) },
          onSwitchChannel: () => { switchChannel(channel) },
          onPushPreview: () => { void runPushPreview(channel) },
          onRunSnapshot: (id) => { void runSync(id) },
          onLoadSnapshots: () => { void loadSnapshots(undefined, channel) },
          onRefreshSnapshots: () => { void loadSnapshots(undefined, channel, true) },
          onSelectSnapshot: (next) => {
            patchChannelOf(channel, { selectedSnapshotId: next })
            switchChannel(channel)
          },
          onToggleExpanded: () => { toggleChannelExpanded(channel) },
          onWorkDirChanged: () => { void loadStatus() },
          sectionName,
        }}
      />
    )
  }

  /**
   * 顶部状态行（SYNC-UI-01/02）：只在**另一个档案**占用工作副本时给一条 warn 横幅；
   * 「当前同步作用域」那行是常驻噪音，已整行删除（用户真机反馈）。
   * `source === 'default'` 仍给一条可操作提示（不是噪音）。
   * 判定全在 `syncStatusNotices`（纯函数，可单测），这里只画。
   */
  const statusNotices = syncStatusNotices(state.statusInfo, { workdirBusy: state.workdirBusy })
  const busyNotice = statusNotices.find((notice) => notice.id === 'busy')
  const scopeFallbackNotice = statusNotices.find((notice) => notice.id === 'scopeFallback')
  /** 同档案 / 跨档案都算「现在写会失败」：按钮进入等待态（横幅只在跨档案时出现）。 */
  const workdirWaiting = workdirWaitActive(state.statusInfo, { workdirBusy: state.workdirBusy })

  if (subview !== 'main') {
    return <SyncSubviews api={api} t={t} cmT={cmT} subview={subview} refreshKey={state.statusInfo?.lastSyncAt ?? ''} onBack={() => { setSubview('main') }} onAfterChange={() => { void loadStatus(); pageTop.reload() }} />
  }

  return (
    <div className={css.viewBody}>
      <SyncPageTop
        t={t}
        headline={pageTop.headline}
        overview={pageTop.overview}
        alerts={pageTop.alerts}
        onResolveConflict={() => { void runSync() }}
        onRefresh={() => { void loadStatus(); pageTop.reload() }}
        refreshing={state.loading || pageTop.refreshing}
        configured={state.statusInfo?.configured === true}
      />

      {migrationBlocked !== null && migrationBlocked.length > 0 && (
        <Banner kind="warn">
          <span data-sync-notice="migration">
            {t('migration.blockedTitle')} {t(migrationBlocked.includes('target-conflict')
              ? 'migration.blockedTargetConflict'
              : 'migration.blockedOther')}
          </span>
          {' '}
          {migrationBlocked.includes('target-conflict') && (
            <Button size="sm" variant="ghost" onClick={() => { void resetMigrationBlocked() }}>
              {t('migration.reset')}
            </Button>
          )}
        </Banner>
      )}

      {/* 忙是**状态**不是失败：warn 级 + 一句「会自己恢复」，不给重试按钮、不设失败态 */}
      {busyNotice !== undefined && (
        <Banner kind="warn">
          <span data-sync-notice="busy">{t(busyNotice.key, busyNotice.params)}</span>
          <span data-sync-notice="busyHint">{t('sync.busy.hint')}</span>
        </Banner>
      )}

      {scopeFallbackNotice !== undefined && (
        <Banner kind="warn">
          <span data-sync-notice="scopeFallback">{t('sync.scope.fallbackHint')}</span>
        </Banner>
      )}

      {state.loadError !== null && (
        <ErrorBanner
          error={t('load.failed') + t('common.labelSeparator') + redact(state.loadError)}
          onRetry={() => { void loadStatus() }}
          retrying={state.loading}
          t={api.t}
        />
      )}

      <SyncChannelSection skeleton={channelSkeleton} label={t('common.loading')}>
        {renderChannelCard('git')}
        {renderChannelCard('webdav')}
        {renderChannelCard('s3')}
        {renderChannelCard('gist')}
        <AddChannelCard t={t} channels={SYNC_CHANNEL_ORDER.filter((c) => !remoteReadyOf(c))} onPick={openChannelDialogFor} />
      </SyncChannelSection>

      {/* issue 176：Sync v2 同步/推送结果里的「保留的插件（N）+ 原因」（空清单整节不渲染） */}
      {v2PluginKept !== null && (
        <Card>
          <PluginKeptSection
            view={v2PluginKept}
            copyT={cmT}
            onDismiss={dismissV2PluginKept}
            dismissLabel={t('common.close')}
          />
        </Card>
      )}

      <SyncConflictResolveCard
        api={api}
        t={t}
        cmT={cmT}
        refreshKey={`${state.statusInfo?.lastSyncAt ?? ''}|${syncPhase ?? ''}`}
        busy={state.busy !== null || workdirWaiting}
        onAfterResolve={() => { void loadStatus(); pageTop.reload() }}
        onOpenWorkbench={() => { setSubview('conflicts') }}
      />

      <SyncRecentUndoCard
        api={api}
        t={t}
        cmT={cmT}
        refreshKey={state.statusInfo?.lastSyncAt ?? ''}
        busy={state.busy !== null || workdirWaiting}
        onAfterUndo={() => { void loadStatus(); pageTop.reload() }}
        onOpenAll={() => { setSubview('undo-all') }}
      />

      <SyncDialogsHost api={api} t={t} cmT={cmT} ctrl={ctrl} />
    </div>
  )
}
