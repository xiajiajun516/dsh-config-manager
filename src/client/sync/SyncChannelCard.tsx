/**
 * 一个已配置通道卡（单张 Card）：卡头（`SyncChannelEntryCard`）+ 折叠体（状态文字行 / 合并动作行 /
 * 按需工作副本 / 不可读快照告知）。
 *
 * 本组件只做装配：判定全在 `ui/sync-settings-view.ts` 与 `sync-view.ts` 的纯函数里。
 * 回调由壳层绑定（每个回调都已经绑好了通道），所以这里一个网络调用、一个状态都不持有。
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SectionId } from '../../schema/types.ts'
import type { UiT } from '../../ui/i18n.ts'
import { Banner, Button, Card, Spinner } from '../common/primitives/ui.tsx'
import { Select } from '../common/primitives/Select.tsx'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import type { SyncApi, SyncPushPayload, SyncStatusResponse } from './sync-api.ts'
import type { ChannelSyncState, SyncChannel } from './sync-view.ts'
import { computeSyncButtons, gistSessionsRiskKey } from './sync-view.ts'
import {
  computeEncryptInvalid, hasSelectedSections, pickSyncPrimary,
} from '../../ui/sync-settings-view.ts'
import { SyncChannelEntryCard } from './SyncChannelEntryCard.tsx'
import { SyncActivityBar, type SyncActivityPhase } from './SyncActivityBar.tsx'
import { SyncProbeRow } from './SyncProbeRow.tsx'
import { WorkDirCard } from './WorkDirCard.tsx'
import { UnreadableSnapshotsBanner } from './UnreadableSnapshotsBanner.tsx'
import { deviceLabel } from '../common/infra/remote-device-view.ts'
import css from '../config-manager.module.css'

/** 壳层绑好通道的回调集合（每个都已绑定该卡的 channel，本组件不再判断）。 */
export interface SyncChannelCardHandlers {
  onOpenConfig: () => void
  onClear: () => void
  onRunSyncSmart: () => void
  onRetryUnlanded: () => void
  /** 打开同步设置弹窗（`settings` 页签 = 自动同步与加密） */
  onOpenSettings: (tab?: 'content' | 'settings') => void
  /** 「先看差异」：切到本通道并打开差异预览弹窗 */
  onOpenDiff: () => void
  /** 「回到某一版」：切到本通道并打开对象级历史恢复弹窗 */
  onOpenRestore: () => void
  onSwitchChannel: () => void
  onPushPreview: () => void
  /** 选某一份历史快照（`undefined` = 最新） */
  onRunSnapshot: (snapshotId?: string) => void
  onLoadSnapshots: () => void
  onRefreshSnapshots: () => void
  onSelectSnapshot: (snapshotId: string) => void
  onToggleExpanded: () => void
  onWorkDirChanged: () => void
  /** 分区可读名（不渲染裸 `SectionId`） */
  sectionName: (id: SectionId) => string
}

/**
 * issue #178：基线（祖先）过期时「跟随远端删除」静默失效的提示。
 *
 * 只收**已经算好的两个字符串**：文案键与占位参数由壳层（`SyncPanel` / 控制器）用同步字典解析，
 * 分区名也由壳层映射（不渲染裸 `SectionId`）。本组件不持任何文案，同一句话不会在两层各写一遍。
 */
export interface BaselineStaleNotice {
  /** 主行：基线过期 ⇒ **本轮不会执行跟随删除**（说的是能力缺失，不是「正在忙」） */
  readonly message: string
  /** 明细行：哪几个分区、各连续几轮未落地 */
  readonly detail: string
}

export interface SyncChannelCardProps {
  t: TranslateNS<'config-manager-sync'>
  /** ui 层翻译器（`computeSyncButtons` 的按钮文案） */
  uiT: UiT
  api: SyncApi
  channel: SyncChannel
  cs: ChannelSyncState
  statusInfo: SyncStatusResponse | null
  /** 表单里的远端标识（预览用；非密字段） */
  repoUrl: string
  webdavUrl: string
  s3Endpoint: string
  gistId: string
  /** 分区目录（状态行显示已选分区数） */
  catalogCount: number
  loadError: string | null
  busy: 'sync' | 'push' | 'pull' | 'rollback' | 'retry' | null
  syncPhase: SyncActivityPhase | null
  /** GitHub 流程进行中：无凭据操作一律禁用 */
  githubBusy: boolean
  /** 一键同步在飞时 v2 任务的真实 `done / total`（拿不到就是 `null`，界面只说「正在同步…」） */
  progress: { readonly done: number; readonly total: number } | null
  /** 取消在途任务；`undefined` = 没有可取消的（不出按钮） */
  onCancelSync: (() => void) | undefined
  /** 取消请求已发出、还没落定（活动条按钮转「正在取消…」并禁用） */
  cancelPending?: boolean
  /** 本通道的待推数（只有当前生效通道有 diff 事实；`undefined` ≠ 0） */
  pendingCount: number | undefined
  /** 未落地分区是否属于这条卡（同一份清单，只挂当前通道） */
  showUnlanded: boolean
  /**
   * issue #178：基线过期提示。`undefined` = 未过期 / 未知 —— **未知不出提示**，
   * 但也绝不因为它缺席而对外宣称「跟随删除可用」（那是判定层的 `stale !== true` 之外的事）。
   * 挂法与 `showUnlanded` 一致：同一条事实只挂承载它的那张卡，由壳层决定。
   */
  baselineStale?: BaselineStaleNotice
  expanded: boolean
  contentId: string
  /**
   * 工作副本被锁着（同档案另一窗口 / 跨档案 / 错误码降级）：写动作按钮进入等待态。
   *
   * 为什么需要（SYNC-UI-02 C）：横幅只在**另一个档案**占用时出现（噪声控制），但本档案自己
   * 的另一窗口也占着锁 —— 这时点「从远端合并」「推送」「先看差异」都会失败。静默等于让人以为没点上，
   * 所以按钮 disabled + `aria-busy` + 「同步中…（等占用结束）」。
   */
  workdirBusy?: boolean
  /** 只读自检的请求体（壳层已按该通道的表单构造） */
  probeBody: SyncPushPayload
  handlers: SyncChannelCardHandlers
}

/** 已配置通道卡（单卡形态：卡头 + 折叠体）。 */
export function SyncChannelCard({
  t,
  uiT,
  api,
  channel,
  cs,
  statusInfo,
  repoUrl,
  webdavUrl,
  s3Endpoint,
  gistId,
  catalogCount,
  loadError,
  busy,
  syncPhase,
  githubBusy,
  progress,
  onCancelSync,
  cancelPending = false,
  pendingCount,
  showUnlanded,
  baselineStale,
  expanded,
  contentId,
  workdirBusy = false,
  probeBody,
  handlers,
}: SyncChannelCardProps): ReactNode {
  const busyAny = busy !== null
  /** 写动作是否该等（与 `busyAny` 互补：一个说「本轮操作在跑」，一个说「别人的锁挡着」）。 */
  const waitForWorkdir = workdirBusy === true
  const canPush = computeSyncButtons(busy, true, uiT).canPush
  const primary = pickSyncPrimary(statusInfo, channel)
  const gistRiskKey = gistSessionsRiskKey(channel, cs.syncSections)
  const statusLine = loadError !== null
    ? t('load.failed')
    : pendingCount !== undefined && pendingCount > 0
      ? t('syncflow.pendingCount', { n: String(pendingCount) })
      : pendingCount === 0
        ? t('syncflow.upToDate')
        : catalogCount === 0
          ? t('common.loading')
          : t('mode.selectedCount', { n: String(cs.syncSections.length), total: String(catalogCount) })

  const snapshotOptions = [
    { value: '', label: t('syncflow.latestSnapshot') },
    ...cs.snapshots.map((s) => ({
      value: s.id,
      label: s.id
        + t('syncflow.snapshotOption', { date: s.createdAt.slice(0, 10), count: String(s.sectionCount) })
        + (deviceLabel(s, (device) => t('syncflow.snapshotDevice', { device })) ?? ''),
    })),
  ]
  const selectedSnapshotLabel = snapshotOptions.find((o) => o.value === cs.selectedSnapshotId)?.label

  return (
    <Card>
      <SyncChannelEntryCard
        t={t} channel={channel} statusInfo={statusInfo} remoteReady
        repoUrl={repoUrl} webdavUrl={webdavUrl} s3Endpoint={s3Endpoint} gistId={gistId}
        onOpen={handlers.onOpenConfig}
        onClear={handlers.onClear}
        onRunSync={handlers.onRunSyncSmart}
        onRetryUnlanded={handlers.onRetryUnlanded}
        busy={busyAny}
        onOpenContent={() => { handlers.onOpenSettings('content') }}
        onOpenSettings={() => { handlers.onOpenSettings('settings') }}
        onOpenRestore={handlers.onOpenRestore}
        pendingCount={pendingCount}
        unlanded={{ show: showUnlanded, sectionName: handlers.sectionName, retrying: busy === 'retry' }}
        expanded={expanded}
        contentId={contentId}
        onToggleExpanded={handlers.onToggleExpanded}
      />
      <Collapse open={expanded} id={contentId} className={css.syncChannelBody}>
        {/* 状态文字行（不列 2 条文件预览，只给简洁状态） */}
        <div className={css.categoryDesc}>{statusLine}</div>
        {/* issue #178：基线过期 ⇒ 本轮不会执行跟随删除。刻意**不进忙块**：忙是「正在跑」，
            这里说的是「这一轮的能力缺失」，两者同时为真也不能互相顶替。文案由壳层给。 */}
        {baselineStale !== undefined && (
          <div className={css.hint} data-sync-baseline-stale="true">
            <div className={css.warnText}>{baselineStale.message}</div>
            <div>{baselineStale.detail}</div>
          </div>
        )}
        {cs.syncSections.length === 0 && <Banner kind="warn">{t('mode.atLeastOne')}</Banner>}
        {gistRiskKey !== null && <Banner kind="warn">{t(gistRiskKey)}</Banner>}
        {/* 合并动作行：左侧拉取 / 推送 / 先看差异；右侧快照下拉 + 刷新 + 连接自检 */}
        <div className={css.actionRow} data-workdir-busy={waitForWorkdir ? 'true' : undefined}>
          <Button
            variant={primary === 'sync' ? 'primary' : 'ghost'}
            disabled={busyAny || waitForWorkdir}
            loading={busy === 'sync'}
            aria-busy={waitForWorkdir || undefined}
            onClick={handlers.onRunSyncSmart}
          >
            {waitForWorkdir && busy !== 'sync'
              ? t('sync.busy.buttonWaiting')
              : busy === 'sync'
                ? (syncPhase === 'preview' ? t('syncflow.checkingRemote') : t('syncflow.syncing'))
                : t('syncflow.button')}
          </Button>
          <Button
            variant={primary === 'push' ? 'primary' : 'ghost'}
            disabled={!canPush || githubBusy || !hasSelectedSections(cs) || computeEncryptInvalid(cs) || waitForWorkdir}
            aria-busy={waitForWorkdir || undefined}
            onClick={() => { handlers.onSwitchChannel(); handlers.onPushPreview() }}
          >
            {computeSyncButtons(busy, true, uiT).pushLabel}
          </Button>
          <Button
            variant="ghost"
            disabled={busyAny || waitForWorkdir}
            aria-busy={waitForWorkdir || undefined}
            onClick={handlers.onOpenDiff}
          >
            {t('syncflow.previewDiff')}
          </Button>
          <span className={css.statusSpacer} />
          <span className={css.pickerAction}>
            <Select
              className={css.snapshotSelectCompact}
              value={cs.selectedSnapshotId}
              disabled={busyAny}
              ariaLabel={t('syncflow.selectSnapshot')}
              title={selectedSnapshotLabel}
              onOpen={handlers.onLoadSnapshots}
              onChange={handlers.onSelectSnapshot}
              options={snapshotOptions}
            />
            <button type="button" className={css.iconBtn} onClick={handlers.onRefreshSnapshots}
              disabled={busyAny} aria-label={t('syncflow.refreshSnapshots')} title={t('syncflow.refreshSnapshots')}
              aria-busy={cs.loadingSnapshots === true || undefined}>
              {cs.loadingSnapshots === true ? <Spinner decorative /> : <RefreshIcon size={16} />}
            </button>
            <SyncProbeRow t={t} api={api} presentation="icon" remoteReady busy={busyAny} body={probeBody} />
          </span>
        </div>
        {/* 同步在途活动条（拿到 v2 真实 done/total 时显示计数与取消） */}
        {syncPhase !== null && (
          <SyncActivityBar phase={syncPhase} t={t} progress={progress} onCancel={onCancelSync} cancelling={cancelPending} />
        )}
        {/* Git 工作副本：正常态由组件自隐，仅异常/刚重建时在动作行下方以单行提示/告警条出现 */}
        {channel === 'git' && (
          <WorkDirCard t={t} api={api} workDir={statusInfo?.workDir} busy={busyAny} onChanged={handlers.onWorkDirChanged} />
        )}
        <UnreadableSnapshotsBanner items={cs.unreadableSnapshots} t={t} />
      </Collapse>
    </Card>
  )
}
