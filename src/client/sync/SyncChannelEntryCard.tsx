/**
 * t42 物理拆分（从 SyncSettingsView.tsx 拆出的渲染段，同领域目录平铺；v2 第 5 步主文件改名 SyncPanel.tsx）。
 *
 * 约定：只接收「渲染所需的数据 + 回调」；React 状态、副作用与网络调用仍由
 * SyncPanel 持有（单一状态源）；可测纯逻辑在 src/ui/sync-settings-view.ts。
 * 唯一例外是**纯展示的展开态**：它不跨渲染段共享、不触发副作用、不参与任何判定，
 * 由本组件自己持有才不必给壳层再添一对 state/props（棘轮 0 余量）。
 */
import { useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Button, Card } from '../common/primitives/ui.tsx'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { MoreMenu } from '../common/primitives/MoreMenu.tsx'
import type { MoreMenuItem } from '../common/primitives/MoreMenu.tsx'
import { Popover } from '../common/primitives/Popover.tsx'
import type { SectionId } from '../../schema/types.ts'
import type { SyncStatusResponse } from './sync-api.ts'
import type { SyncChannel } from './sync-view.ts'
import { channelAutosyncBadgeView, SYNC_CHANNEL_LABEL_KEY, unlandedReasonText } from './sync-view.ts'
import css from '../config-manager.module.css'

/** 通道卡 `⋯` 菜单的动作 id（命令语义，点一次执行一次）。 */
const MENU_CONFIG = 'config'
const MENU_CONTENT = 'content'
const MENU_SETTINGS = 'settings'
const MENU_RESTORE = 'restore'
const MENU_MERGE = 'merge'
const MENU_RETRY = 'retry'
const MENU_CLEAR = 'clear'

/** 同步通道入口卡头：通道名 + 待推/状态徽章 + `⋯` 菜单 + 折叠箭头（嵌在 SyncChannelCard 的单张 Card 内）。 */
export function SyncChannelEntryCard({ t, channel, statusInfo, remoteReady, onOpen, onClear, onRunSync, onRetryUnlanded, busy, onOpenContent, onOpenSettings, onOpenRestore, pendingCount, expanded, contentId, onToggleExpanded, unlanded }: {
  t: TranslateNS<'config-manager-sync'>
  channel: SyncChannel
  statusInfo: SyncStatusResponse | null
  remoteReady: boolean
  repoUrl?: string
  webdavUrl?: string
  s3Endpoint?: string
  gistId?: string
  onOpen: () => void
  /** 请求断开该通道（未配置时按钮不渲染）；确认与执行由壳层负责（本卡不发请求） */
  onClear: () => void
  /** H 项：有待裁决冲突时直达合并裁决视图（壳层 = `runSyncSmart`；本卡不发请求） */
  onRunSync?: () => void
  /**
   * 未落地分区重试（AC-4）：壳层 = `api.autosyncRun` —— 真跑一轮自动同步，按 `rollbackOnError`
   * 语义分区落地。**不能**复用手动合并确认（`applyItems` 恒整体回滚），否则关掉回滚时失败分区永远补不上。
   */
  onRetryUnlanded?: () => void
  /** 壳层唯一的忙态：重试请求在飞时按钮 disabled，本卡不自持第二套 busy */
  busy?: boolean
  /** 「同步内容」：打开同步内容弹窗（分区与会话选择）。 */
  onOpenContent?: () => void
  /** 「同步设置」：打开同步设置弹窗（自动同步、加密与插件策略）。 */
  onOpenSettings?: () => void
  /** 「回到某一版」：打开对象级历史快照恢复弹窗。 */
  onOpenRestore?: () => void
  /** 本通道的本地待推对象数（只有当前生效通道有 diff 事实；`undefined` ≠ 0）。 */
  pendingCount?: number
  /** 通道卡折叠态（由调用方控制）。 */
  expanded?: boolean
  /** 折叠体的 id（与 aria-controls 配对；由调用方给 Collapse 同一个 id） */
  contentId?: string
  onToggleExpanded?: () => void
  /** 未落地分区（只在当前激活通道显示）。 */
  unlanded?: { show: boolean; sectionName: (id: SectionId) => string; retrying?: boolean }
}) {
  const autosyncView = channelAutosyncBadgeView(channel, statusInfo)
  const unlandedSections = statusInfo?.autosyncByChannel?.[channel]?.unlandedSections ?? []
  const [unlandedOpen, setUnlandedOpen] = useState(false)
  /** AC-1：本轮失败原因（宿主 `lastRunMessage`，仅 failed/partial 有值；已在小函数里过 redact） */
  const unlandedReason = unlanded?.show === true ? unlandedReasonText(statusInfo, channel) : null
  const sectionLabel = (id: SectionId): string => (unlanded === undefined ? id : unlanded.sectionName(id))

  if (!remoteReady) {
    return (
      <Card>
        <div className={`${css.cardTitleRow} ${css.channelCompactRow ?? ''}`}>
          <span className={css.groupLabel}>{t(SYNC_CHANNEL_LABEL_KEY[channel])}</span>
          <Badge kind="warn">{t('channel.notConfigured')}</Badge>
          <span className={css.statusSpacer} />
          <Button variant="ghost" size="sm" onClick={onOpen}>
            {t('channel.open')}
          </Button>
        </div>
      </Card>
    )
  }

  /**
   * `⋯` 菜单项：修改连接配置 / 同步内容与加密 / 自动同步 / 回到某一版 + 条件项（裁决冲突、重试未落地）+ 断开。
   */
  const menuItems: MoreMenuItem[] = [{ id: MENU_CONFIG, label: t('channel.open') }]
  if (onOpenContent !== undefined) menuItems.push({ id: MENU_CONTENT, label: t('mode.tabContent') })
  if (onOpenSettings !== undefined) menuItems.push({ id: MENU_SETTINGS, label: t('mode.settingsTitle') })
  if (onOpenRestore !== undefined) menuItems.push({ id: MENU_RESTORE, label: t('syncflow.restoreEntry') })
  if (autosyncView.showMergeAction && onRunSync !== undefined) {
    menuItems.push({ id: MENU_MERGE, label: t('channel.resolveConflict') })
  }
  if (unlanded?.show === true && unlandedSections.length > 0 && onRetryUnlanded !== undefined) {
    menuItems.push(
      { kind: 'separator' },
      { id: MENU_RETRY, label: t('channel.retryUnlanded', { n: String(unlandedSections.length) }) },
    )
  }
  menuItems.push({ kind: 'separator' }, { id: MENU_CLEAR, label: t('channel.clear'), danger: true })

  /** 菜单命令分发：每支都只是把回调转一次，本卡不发请求、不改状态。 */
  const onMenuSelect = (id: string): void => {
    switch (id) {
      case MENU_CONFIG: onOpen(); return
      case MENU_CONTENT: if (onOpenContent !== undefined) onOpenContent(); return
      case MENU_SETTINGS: if (onOpenSettings !== undefined) onOpenSettings(); return
      case MENU_RESTORE: if (onOpenRestore !== undefined) onOpenRestore(); return
      case MENU_MERGE: if (onRunSync !== undefined) onRunSync(); return
      case MENU_RETRY: if (onRetryUnlanded !== undefined) onRetryUnlanded(); return
      case MENU_CLEAR: onClear(); return
      default: return
    }
  }

  return (
    <>
      <div className={css.v2CardHead}>
        <span className={css.groupLabel}>{t(SYNC_CHANNEL_LABEL_KEY[channel])}</span>
        {pendingCount !== undefined && pendingCount > 0 && (
          <Badge kind="warn">{t('syncflow.pendingCount', { n: String(pendingCount) })}</Badge>
        )}
        <span className={css.statusSpacer} />
        <Badge kind="ok">{t('channel.configured')}</Badge>
        <MoreMenu
          mode="command"
          label={t('channel.actions')}
          items={menuItems}
          onSelect={onMenuSelect}
          disabled={busy === true}
        />
        {onToggleExpanded !== undefined && (
          <button
            type="button"
            className={css.iconBtn}
            data-size="sm"
            aria-expanded={expanded === true}
            aria-controls={contentId}
            aria-label={expanded === true ? t('channel.collapse') : t('channel.expand')}
            title={expanded === true ? t('channel.collapse') : t('channel.expand')}
            onClick={onToggleExpanded}
          >
            <ExpandChevron open={expanded === true} size={14} />
          </button>
        )}
      </div>
      {/* 未落地分区：默认只给一行汇总，点击触发锚定富内容浮层（HTML popover="auto"）列出原因、分区名与重试动作。 */}
      {unlanded?.show === true && unlandedSections.length > 0 && (
        <div className={css.statRow}>
          <Popover
            label={t('channel.unlanded', {
              n: String(unlandedSections.length),
              action: unlandedOpen ? t('channel.unlandedClose') : t('channel.unlandedOpen'),
            })}
            open={unlandedOpen}
            onOpenChange={(next) => { setUnlandedOpen(next) }}
            trigger={(triggerProps) => (
              <button
                {...triggerProps}
                type="button"
                className={css.ghostButton}
                data-size="sm"
                onClick={(event) => { event.preventDefault(); setUnlandedOpen((v) => !v) }}
              >
                {t('channel.unlanded', {
                  n: String(unlandedSections.length),
                  action: unlandedOpen ? t('channel.unlandedClose') : t('channel.unlandedOpen'),
                })}
              </button>
            )}
          >
            {unlandedReason !== null && (
              <div className={`${css.hint} ${css.warnText}`}>{t('channel.unlandedReason', { reason: unlandedReason })}</div>
            )}
            <div className={`${css.hint} ${css.warnText}`}>
              {t('channel.unlandedDetail', {
                sections: unlandedSections.map((id) => sectionLabel(id)).join(t('common.listSeparator')),
              })}
            </div>
            {unlandedOpen && onRetryUnlanded !== undefined && (
              <div className={css.popoverActions}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy === true}
                  loading={unlanded.retrying === true}
                  onClick={onRetryUnlanded}
                >
                  {t('channel.unlandedRetry')}
                </Button>
              </div>
            )}
          </Popover>
        </div>
      )}
    </>
  )
}
