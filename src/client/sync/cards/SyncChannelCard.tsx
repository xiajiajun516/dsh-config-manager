/**
 * 一个已配置通道卡：入口卡（`SyncChannelEntryCard`）+ 折叠体（摘要行 / 两枚方向按钮 / 快照行 /
 * 工作副本 / 不可读快照告知）。
 *
 * 为什么从 `SyncPanel` 搬出来（2026-12-09，主文件余量 0）：
 *  - `SyncPanel.tsx` 已顶到体量棘轮上限（1590），下一屏必须先删再写，那会逼出坏取舍；
 *  - 主文件里那段是 `renderChannelCard` **渲染函数**，注释自证「必须是渲染函数而不是内联组件，
 *    否则每次渲染都是新标识、React 整棵子树重挂」。搬到**模块级组件**后这条隐患从根上消失
 *    （标识稳定），注释与理由一起搬走了。
 *
 * 本组件仍只做装配：判定全在 `ui/sync/sync-settings-view.ts` 与 `sync-view.ts` 的纯函数里。
 * 回调由壳层绑定（每个回调都已经绑好了通道），所以这里一个网络调用、一个状态都不持有。
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { UiT } from '../../../ui/i18n/i18n.ts'
import { Badge, Banner, Card, Spinner } from '../../common/primitives/ui.tsx'
import { Select } from '../../common/primitives/Select.tsx'
import { RefreshIcon } from '../../common/primitives/Icon.tsx'
import { Collapse } from '../../common/primitives/Motion.tsx'
import type { SyncApi, SyncPushPayload, SyncStatusResponse } from '../api/sync-api.ts'
import type { ChannelSyncState, SyncChannel } from '../store/sync-view.ts'
import { computeSyncButtons, gistSessionsRiskKey } from '../store/sync-view.ts'
import {
  computeEncryptInvalid, hasSelectedSections, pickSyncPrimary,
} from '../../../ui/sync/sync-settings-view.ts'
import { SyncChannelEntryCard } from './SyncChannelEntryCard.tsx'
import { SyncActivityBar } from '../views/SyncActivityBar.tsx'
import { SyncProbeRow } from '../views/SyncProbeRow.tsx'
import { WorkDirCard } from './WorkDirCard.tsx'
import { UnreadableSnapshotsBanner } from '../views/UnreadableSnapshotsBanner.tsx'
import { deviceLabel } from '../store/remote-device-view.ts'
import css from '../../config-manager.module.css'

/** 壳层绑好通道的回调集合（每个都已绑定该卡的 channel，本组件不再判断）。 */
export interface SyncChannelCardHandlers {
  onOpenConfig: () => void
  onClear: () => void
  onRunSyncSmart: () => void
  onRetryUnlanded: () => void
  /** 打开同步设置弹窗（`settings` 页签 = 自动同步与加密） */
  onOpenSettings: (tab?: 'content' | 'settings') => void
  /** 打开「回到某一版」（SY-12）：稿把入口收在通道卡的 ⋯ 菜单里 */
  onOpenRestore: () => void
  /** 「先看差异」（SY-10）：稿把它放在通道卡的动作行里 */
  onOpenDiff: () => void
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
  /** 分区目录（摘要行的「已选 N / M」要用总数） */
  catalogCount: number
  loadError: string | null
  busy: 'sync' | 'push' | 'pull' | 'rollback' | 'retry' | null
  syncPhase: 'preview' | 'sync' | null
  /** GitHub 流程进行中：无凭据操作一律禁用 */
  githubBusy: boolean
  /** 一键同步在飞时 v2 任务的真实 `done / total`（拿不到就是 `null`，界面只说「正在同步…」） */
  progress: { readonly done: number; readonly total: number } | null
  /** 取消在途任务；`undefined` = 没有可取消的（不出按钮） */
  onCancelSync: (() => void) | undefined
  /** 本通道的待推数（只有当前生效通道有 diff 事实；`undefined` ≠ 0） */
  pendingCount: number | undefined
  /** 未落地分区是否属于这条卡（同一份清单，只挂当前通道） */
  showUnlanded: boolean
  expanded: boolean
  contentId: string
  /** 只读自检的请求体（壳层已按该通道的表单构造） */
  probeBody: SyncPushPayload
  handlers: SyncChannelCardHandlers
}

/** 已配置通道卡。 */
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
  busy,
  syncPhase,
  githubBusy,
  progress,
  onCancelSync,
  pendingCount,
  showUnlanded,
  expanded,
  contentId,
  probeBody,
  handlers,
}: SyncChannelCardProps): ReactNode {
  const busyAny = busy !== null
  const canPush = computeSyncButtons(busy, true, uiT).canPush
  const primary = pickSyncPrimary(statusInfo, channel)
  const gistRiskKey = gistSessionsRiskKey(channel, cs.syncSections)
  return (
    <>
      <SyncChannelEntryCard
        t={t} channel={channel} statusInfo={statusInfo} remoteReady
        repoUrl={repoUrl} webdavUrl={webdavUrl} s3Endpoint={s3Endpoint} gistId={gistId}
        onOpen={handlers.onOpenConfig}
        onClear={handlers.onClear}
        onRunSync={handlers.onRunSyncSmart}
        onRetryUnlanded={handlers.onRetryUnlanded}
        busy={busyAny}
        onOpenAutosync={() => { handlers.onOpenSettings('settings') }}
        onOpenSettings={() => { handlers.onOpenSettings() }}
        onOpenRestore={handlers.onOpenRestore}
        pendingCount={pendingCount}
        unlanded={{ show: showUnlanded, sectionName: handlers.sectionName, retrying: busy === 'retry' }}
        expanded={expanded}
        contentId={contentId}
        onToggleExpanded={handlers.onToggleExpanded}
      />
      <Collapse open={expanded} id={contentId} className={css.syncChannelBody}>
        <Card className={css.syCard}>
          {/* 稿（sync-main.html）的通道卡里**没有**「同步分区」摘要行：分区 / 加密 / 设置入口
              全在「同步设置」弹窗内，卡内只留一行动作。这一行删掉即与稿对齐，
              同一条事实不再在卡上占 40px（信息仍在弹窗里，功能没少）。 */}
          {cs.syncSections.length === 0 && <Banner kind="warn">{t('mode.atLeastOne')}</Banner>}
          {gistRiskKey !== null && <Banner kind="warn">{t(gistRiskKey)}</Banner>}
          {/* 卡体：稿是「标题 + 两行清单 + 一行动作」。清单按**分区**说 ——
              数据面只有分区级（`pushPreview.sections`），没有逐文件清单，不编文件名。 */}
          <div className={css.syCardHead}>
            <h2 className={css.syCardTitle}>
              {t('syncflow.pendingSections', { n: String(cs.syncSections.length) })}
            </h2>
          </div>
          <div>
            {cs.syncSections.slice(0, 2).map((id) => (
              <div key={id} className={css.syFileRow}>
                <span className={css.syFile}>{handlers.sectionName(id as SectionId)}</span>
              </div>
            ))}
          </div>
          {/* 动作行：稿是一行三枚（从远端拉取 / 推送到远端 / 先看差异），这里先落两枚方向按钮
              + 快照选择同排。旧实现是 `actionRow`（两枚等分整行），与稿的 32px 小按钮不同高。 */}
          <div className={css.syActs}>
            <button
              type="button"
              className={`${css.syBtn} ${css.syBtnDir} ${primary === 'sync' ? css.syBtnPrimary : ''}`}
              disabled={busyAny}
              onClick={handlers.onRunSyncSmart}
            >
              {busy === 'sync'
                ? (syncPhase === 'preview' ? t('syncflow.checkingRemote') : t('syncflow.syncing'))
                : t('syncflow.button')}
            </button>
            <button
              type="button"
              className={`${css.syBtn} ${css.syBtnDir} ${primary === 'push' ? css.syBtnPrimary : ''}`}
              disabled={!canPush || githubBusy || !hasSelectedSections(cs) || computeEncryptInvalid(cs)}
              onClick={() => { handlers.onSwitchChannel(); handlers.onPushPreview() }}
            >
              {computeSyncButtons(busy, true, uiT).pushLabel}
            </button>
            <button type="button" className={css.syBtn} onClick={handlers.onOpenDiff}>
              {t('syncflow.previewDiff')}
            </button>
          </div>
          {/* 同步在途的活动条：按钮 Spinner 只在按钮上，这条横条让「正在拉远端快照」在整张卡上可见。
              拿到 v2 任务的真实 done/total 时标签换成那两个数，并给「取消」。 */}
          {syncPhase !== null && (
            <SyncActivityBar phase={syncPhase} t={t} progress={progress} onCancel={onCancelSync} />
          )}
          {/* 选择历史快照（该通道的远端快照；缺省 = 最新）。点开即刷新 + 主动刷新按钮，两个入口都留。 */}
          <div className={css.snapshotPickerRow}>
            <label className={css.field} style={{ flex: '1 1 auto', minWidth: 0 }}>
              <span className={css.fieldLabel}>{t('syncflow.selectSnapshot')}</span>
              <Select
                value={cs.selectedSnapshotId}
                disabled={busyAny}
                ariaLabel={t('syncflow.selectSnapshot')}
                onOpen={handlers.onLoadSnapshots}
                onChange={handlers.onSelectSnapshot}
                options={[
                  { value: '', label: t('syncflow.latestSnapshot') },
                  ...cs.snapshots.map((s) => ({
                    value: s.id,
                    label: s.id
                      + t('syncflow.snapshotOption', { date: s.createdAt.slice(0, 10), count: String(s.sectionCount) })
                      // 设备身份：只有快照确实带 deviceName 时才追加（旧快照不显示占位空串）
                      + (deviceLabel(s, (device) => t('syncflow.snapshotDevice', { device })) ?? ''),
                  })),
                ]}
              />
            </label>
            {/* 工具组：刷新与只读自检都是低频诊断动作、都只服务这一行，收成两枚图标按钮
                （与下拉同高、同组右对齐；此前刷新是宽文字按钮，把下拉压到约 380px）。 */}
            <span className={css.pickerAction}>
              <button type="button" className={css.iconBtn} onClick={handlers.onRefreshSnapshots}
                disabled={busyAny} aria-label={t('syncflow.refreshSnapshots')} title={t('syncflow.refreshSnapshots')}
                aria-busy={cs.loadingSnapshots === true || undefined}>
                {cs.loadingSnapshots === true ? <Spinner /> : <RefreshIcon size={16} />}
              </button>
              <SyncProbeRow t={t} api={api} presentation="icon" remoteReady busy={busyAny} body={probeBody} />
            </span>
            {/* 空态 = 选快照这一行的状态，跟控件同排（徽章），不另占一行 */}
            {cs.snapshots.length === 0 && cs.loadingSnapshots !== true && (
              <span className={css.pickerAction}>
                <Badge kind="info">{t('syncflow.noSnapshots')}</Badge>
              </span>
            )}
          </div>
        </Card>
        {/* issue #79：工作副本（git 专属；确认弹窗 / 宿主调用 / 回执全在 WorkDirCard） */}
        {channel === 'git' && (
          <WorkDirCard t={t} api={api} workDir={statusInfo?.workDir} busy={busyAny} onChanged={handlers.onWorkDirChanged} />
        )}
        {/* issue #59：远端快照列表不完整时的常驻告知（push 报成功但列表为空时，这里是唯一线索） */}
        <UnreadableSnapshotsBanner items={cs.unreadableSnapshots} t={t} />
      </Collapse>
    </>
  )
}
