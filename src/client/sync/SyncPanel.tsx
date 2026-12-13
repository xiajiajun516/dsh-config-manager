/**
 * 同步页（UI v2 §8）。
 *
 * 状态机与异步编排集中在 `use-sync-panel-controller.ts`，弹窗宿主在 `SyncDialogsHost.tsx`，
 * 本组件只负责页面骨架装配（概览带 + 已配置通道卡 + 添加通道 + 弹窗宿主）。
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { Banner } from '../common/primitives/ui.tsx'
import { redact } from '../../security/redaction.ts'
import type { SyncApi } from './sync-api.ts'
import { syncStatusNotices } from './sync-api.ts'
import { SYNC_CHANNEL_ORDER, type SyncChannel } from './sync-view.ts'
import { buildSyncChannelBody } from '../../ui/sync-settings-view.ts'
import { SyncChannelCard } from './SyncChannelCard.tsx'
import { SyncChannelSection } from './SyncChannelSection.tsx'
import { AddChannelCard } from './AddChannelCard.tsx'
import { SyncPageTop } from './SyncPageTop.tsx'
import { SyncDialogsHost } from './SyncDialogsHost.tsx'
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
  const {
    state, uiT, sectionName, channelStateOf, patchChannelOf,
    setClearTarget, syncPhase, githubBusy,
    loadStatus, loadSnapshots, openChannelDialogFor, openSyncSettingsFor,
    runPushPreview, runSync, runSyncSmart, retryUnlanded, switchChannel,
    remoteReadyOf, setDiffOpen, setRestoreOpen,
    isChannelExpanded, toggleChannelExpanded, channelContentId,
    pageTop, liveProgress, channelSkeleton,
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
        syncPhase={syncPhase}
        githubBusy={githubBusy}
        progress={liveProgress.progress}
        onCancelSync={liveProgress.taskId === null ? undefined : liveProgress.cancel}
        cancelPending={liveProgress.cancelling}
        pendingCount={pageTop.pendingOf(channel)}
        showUnlanded={channel === state.channel}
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
          onOpenRestore: () => { switchChannel(channel); setRestoreOpen(true); void loadSnapshots(undefined, channel) },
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
   * 顶部状态行（SYNC-UI-01）：工作副本忙 → 一行「正在同步 / 已排队 Ns」+ 一句「会自己恢复」；
   * 作用域 → 一行小字（`unknown` 档也显示，说明宿主没返回）；`source === 'default'` 再多一条兜底提示。
   * 判定全在 `syncStatusNotices`（纯函数，可单测），这里只画。
   */
  const statusNotices = syncStatusNotices(state.statusInfo, { workdirBusy: state.workdirBusy })
  const busyNotice = statusNotices.find((notice) => notice.id === 'busy')
  const scopeNotice = statusNotices.find((notice) => notice.id === 'scope')
  const scopeFallbackNotice = statusNotices.find((notice) => notice.id === 'scopeFallback')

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

      {/* 忙是**状态**不是失败：warn 级 + 一句「会自己恢复」，不给重试按钮、不设失败态 */}
      {busyNotice !== undefined && (
        <Banner kind="warn">
          <span data-sync-notice="busy">{t(busyNotice.key, busyNotice.params)}</span>
          <span data-sync-notice="busyHint">{t('sync.busy.hint')}</span>
        </Banner>
      )}

      {scopeNotice !== undefined && (
        <div className={css.hint} data-sync-notice="scope">{t(scopeNotice.key, scopeNotice.params)}</div>
      )}

      {/* 只在宿主明确回 source='default' 时出现（来源判定，不猜路径） */}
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

      <SyncDialogsHost api={api} t={t} cmT={cmT} ctrl={ctrl} />
    </div>
  )
}
