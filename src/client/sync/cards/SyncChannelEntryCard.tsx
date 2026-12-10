/**
 * t42 物理拆分（从 SyncSettingsView.tsx 拆出的渲染段，同领域目录平铺；v2 第 5 步主文件改名 SyncPanel.tsx）。
 *
 * 约定：只接收「渲染所需的数据 + 回调」；React 状态、副作用与网络调用仍由
 * SyncPanel 持有（单一状态源）；可测纯逻辑在 src/ui/sync/sync-settings-view.ts。
 * 唯一例外是**纯展示的展开态**：它不跨渲染段共享、不触发副作用、不参与任何判定，
 * 由本组件自己持有才不必给壳层再添一对 state/props（棘轮 0 余量）。
 */
import { useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import type { ReactNode } from 'react'
import { Button } from '../../common/primitives/ui.tsx'
import { ExpandChevron } from '../../common/primitives/Icon.tsx'
import { MoreMenu } from '../../common/primitives/MoreMenu.tsx'
import type { MoreMenuItem } from '../../common/primitives/MoreMenu.tsx'
import type { SectionId } from '../../../schema/types.ts'
import type { SyncStatusResponse } from '../api/sync-api.ts'
import type { SyncChannel } from '../store/sync-view.ts'
import { formatSyncStatusTimestamp, workdirStateKey, workdirStateBadgeKind } from '../../../ui/sync/sync-settings-view.ts'
import { channelAutosyncBadgeView, needsGitToken, SYNC_CHANNEL_LABEL_KEY, unlandedReasonText } from '../store/sync-view.ts'
import css from '../../config-manager.module.css'

/** 通道卡 `⋯` 菜单的动作 id（命令语义，点一次执行一次）。 */
const MENU_CONFIG = 'config'
const MENU_SETTINGS = 'settings'
const MENU_AUTOSYNC = 'autosync'
const MENU_MERGE = 'merge'
const MENU_RETRY = 'retry'
const MENU_CLEAR = 'clear'
/** 「回到某一版」（SY-12）：稿把它放在通道卡的 ⋯ 菜单里（主态页面上没有这一行）。 */
const MENU_RESTORE = 'restore'

/** 同步通道入口卡：通道名（标题）+ 配置状态 + 状态事实行 + 打开配置弹窗 + 断开该通道配置。 */
export function SyncChannelEntryCard({ t, channel, statusInfo, remoteReady, repoUrl, webdavUrl, s3Endpoint, gistId, onOpen, onClear, onRunSync, onRetryUnlanded, busy, onOpenAutosync, onOpenSettings, onOpenRestore, children, pendingCount, expanded, contentId, onToggleExpanded, unlanded }: {
  t: TranslateNS<'config-manager-sync'>
  channel: SyncChannel
  statusInfo: SyncStatusResponse | null
  remoteReady: boolean
  repoUrl: string
  webdavUrl: string
  /** s3 通道的端点（预览用；非密字段，可回显） */
  s3Endpoint: string
  /** gist 通道的 gist id（预览用；非密字段，可回显） */
  gistId: string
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
  /** H 项：自动同步失败时打开通道的设置弹窗并定位「设置」页签 */
  onOpenAutosync?: () => void
  /**
   * 「同步内容与加密」：打开同一个设置弹窗的**内容**页签。
   * 与 `onOpenAutosync` 是同一个弹窗的两个页签 —— 菜单里分成两条，因为用户找它们时
   * 想的是两件事（「我要改同步范围」/「我要看它为什么没跑」）。
   */
  onOpenSettings?: () => void
  /** 卡体（折叠区）由壳层传入，渲染在**同一张卡的 DOM 里** —— 稿是 `section.sy-card > head + body`，
      分成两个盒子就会出现「上下两段边框/两个圆角」的接缝。 */
  children?: ReactNode
  /** 打开「回到某一版」弹窗（SY-12）；`undefined` = 不出这条菜单项 */
  onOpenRestore?: () => void
  /**
   * 本通道的本地待推对象数（`v2/diff` 的 `local-only`）。
   *
   * 只有**当前生效通道**能给：diff 比的是 `sync-config.json` 的 `transport` 单一通道，
   * 其它通道传 `undefined`（不传 ≠ 0）。传 0 表示「引擎查过，确实没有待推」——
   * 这两种情况在界面上必须看得出区别，所以 0 不渲染徽章、`undefined` 同样不渲染，
   * 差别体现在页头那句「已是最新」只由当前通道决定。
   */
  pendingCount?: number
  /**
   * v3 §2.2-3：通道卡可折叠（4 个通道全展开远超 564×720 画布）。
   * 未配置的通道走矮态、没有可折叠内容 —— 调用方只在 remoteReady 时传这三个 prop。
   */
  expanded?: boolean
  /** 折叠体的 id（与 aria-controls 配对；由调用方给 Collapse 同一个 id） */
  contentId?: string
  onToggleExpanded?: () => void
  /**
   * 「未落地分区」那一行要的宿主数据：`sync-state.json` 是本机一份、与通道无关
   * （route-support.ts 把同一份清单塞进四个通道的响应），四张卡同时挂「同一件事」会读成
   * 「每条通道各自没落地」。所以壳层只对当前激活通道给 `show: true`。
   * `sectionName` 走「同步内容」页同一取词口径 —— 分区名要给人看，不渲染裸 `SectionId`。
   */
  unlanded?: { show: boolean; sectionName: (id: SectionId) => string; retrying?: boolean }
}) {
  // issue #79：工作副本状态（git 专属）。只在**需要人管**的状态（仍指旧地址 / 读不出）挂徽章 ——
  // 「尚未创建」是首次同步前的正常态，不值得占一个徽章位；完整事实在展开区的「工作副本」卡里。
  const workdirKey = channel === 'git' ? workdirStateKey(statusInfo?.workDir) : null
  const workdirKind = workdirStateBadgeKind(workdirKey)
  const showWorkdirBadge = workdirKind === 'warn'
  const autosyncView = channelAutosyncBadgeView(channel, statusInfo)
  /**
   * 未落地分区（2026-11-28）：部分落地失败时，失败分区整块没写进本机、也绝不上行（基线不推进、
   * 下次重试）。这是「本轮结果」而不是设置，所以只在这张卡的徽章行下留**一处**入口
   * （计划 §4.7：不另开首页/历史入口）。展开状态是本卡的纯展示状态。
   */
  const unlandedSections = statusInfo?.autosyncByChannel?.[channel]?.unlandedSections ?? []
  const [unlandedOpen, setUnlandedOpen] = useState(false)
  /** AC-1：本轮失败原因（宿主 `lastRunMessage`，仅 failed/partial 有值；已在小函数里过 redact） */
  const unlandedReason = unlanded?.show === true ? unlandedReasonText(statusInfo, channel) : null
  /** 分区名解析：拿不到取词器才退回 id（不让 undefined 把整行抹掉） */
  const sectionLabel = (id: SectionId): string => (unlanded === undefined ? id : unlanded.sectionName(id))
  /** 稿的卡头不显示远端地址（在「配置」弹窗里看），所以不再派生预览串。 */
  // 未配置 = 矮态单行（UI v2 §2.2-3）：通道名 + 未配置徽章 + 配置入口。
  // 三行（标题 / 徽章行 / 按钮行）在四张卡里叠出约 100px 的空骨架，而未配置卡没有任何
  // 可读事实可放 —— 收成一行 ≈56px，四张卡才读得出「哪条没配」。断开与折叠体只属于已配置态。
  if (!remoteReady) {
    return (
      <div className={css.syCard}>
        <div className={`${css.cardTitleRow} ${css.channelCompactRow ?? ''}`}>
          <span className={css.groupLabel}>{t(SYNC_CHANNEL_LABEL_KEY[channel])}</span>
          <span className={css.syncCardStatus} data-tone="warn">{t('channel.notConfigured')}</span>
          <span className={css.statusSpacer} />
          <Button variant="ghost" size="sm" onClick={onOpen}>
            {t('channel.open')}
          </Button>
        </div>
      </div>
    )
  }
  /**
   * `⋯` 菜单项（Mockup `sync-channel-menu.html` 的五条 + 产品独有的「裁决冲突」）。   *
   * 用 `push` 而不是一次数组字面量，为的是**两条分隔线不会同时只剩一条**：
   * 「重试未落地的 N 个」是条件项，它不在时那块分隔线也不该在。
   * 分隔线是数据（`kind: 'separator'`，`MoreMenu` 2026-12-09 已支持），不是 CSS 伪元素 ——
   * 伪元素会给**每个** danger 项都带线，而线只在分组前出现一次。
   *
   * - 「重试未落地的 N 个」只在真有待落地分区时出现：给一条恒在的菜单项会让用户点一次
   *   才发现「没什么可重试的」；
   * - 「裁决冲突」只在 `pendingMerge` 有值（`showMergeAction`）时出现，同一条纪律；
   * - 断开恒在且是 danger —— 危险动作不进折叠、不躲在二级页（`AGENTS.md` §8.11）。
   */
  /** 卡头告警：稿没有徽章行，全部压成一枚红点，文字进 `title`（悬停/读屏可读）。 */
  const headAlerts: string[] = []
  if (channel === 'git' && statusInfo?.credentialConfigured !== true && needsGitToken(statusInfo?.repoUrl ?? '')) {
    headAlerts.push(t('config.tokenMissing'))
  }
  for (const badge of autosyncView.badges) headAlerts.push(t(badge.key, badge.params) ?? '')
  if (showWorkdirBadge && workdirKey !== null) headAlerts.push(t(workdirKey) ?? '')
  const headAlert = headAlerts.filter((line) => line !== '').join(' · ')

  const menuItems: MoreMenuItem[] = [{ id: MENU_CONFIG, label: t('channel.open') }]
  if (onOpenSettings !== undefined) menuItems.push({ id: MENU_SETTINGS, label: t('mode.settingsOpen') })
  if (onOpenAutosync !== undefined) menuItems.push({ id: MENU_AUTOSYNC, label: t('channel.openAutosync') })
  if (autosyncView.showMergeAction && onRunSync !== undefined) {
    menuItems.push({ id: MENU_MERGE, label: t('channel.resolveConflict') })
  }
  if (unlanded?.show === true && unlandedSections.length > 0 && onRetryUnlanded !== undefined) {
    menuItems.push(
      { kind: 'separator' },
      { id: MENU_RETRY, label: t('channel.retryUnlanded', { n: String(unlandedSections.length) }) },
    )
  }
  if (onOpenRestore !== undefined) menuItems.push({ id: MENU_RESTORE, label: t('syncflow.restoreEntry') })
  menuItems.push({ kind: 'separator' }, { id: MENU_CLEAR, label: t('channel.clear'), danger: true })

  /** 菜单命令分发：每支都只是把回调转一次，本卡不发请求、不改状态。 */
  const onMenuSelect = (id: string): void => {
    switch (id) {
      case MENU_CONFIG: onOpen(); return
      case MENU_SETTINGS: if (onOpenSettings !== undefined) onOpenSettings(); return
      case MENU_AUTOSYNC: if (onOpenAutosync !== undefined) onOpenAutosync(); return
      case MENU_MERGE: if (onRunSync !== undefined) onRunSync(); return
      case MENU_RETRY: if (onRetryUnlanded !== undefined) onRetryUnlanded(); return
      case MENU_RESTORE: if (onOpenRestore !== undefined) onOpenRestore(); return
      case MENU_CLEAR: onClear(); return
      default: return
    }
  }
  return (
    <div className={css.syCard}>
      <div className={css.cardTitleRow}>
        <span className={css.groupLabel}>{t(SYNC_CHANNEL_LABEL_KEY[channel])}</span>
        {/* 「N 个待推」贴名称右端（Mockup 卡头）：它是这张卡上唯一会随时间变的数字，
            放在徽章行里会和「已连接 / 令牌已保存」这类**不变**的事实混成一排。
            稿在这一位是**纯文字**（`.sy-ch-badge`：12px muted、无底无框无圆角），不是徽章；
            用徽章还会带 warn 色，把「有 N 个待推」这种常态读成警告。 */}
        {pendingCount !== undefined && pendingCount > 0 && (
          <span className={css.syncCardStatus}>{t('syncflow.pendingCount', { n: String(pendingCount) })}</span>
        )}
        {/* 告警红点：稿的卡头没有徽章行，所有告警压成一枚点，文字在 `title` 里（用户裁定）。 */}
        {headAlert !== '' && (
          <span className={css.syDotDanger} title={headAlert} aria-label={headAlert} role="img" />
        )}
        {/* 上次同步是单条事实，贴标题行右端（见 .cardTitleRow 注释） */}
        <span className={css.statusSpacer} />
        <span className={css.factInline}>
          {t('syncStatus.lastSync')}{' '}
          {formatSyncStatusTimestamp(statusInfo?.lastSyncAt)}
        </span>
        {/* 低频动作收进 `⋯`（此前是 5 颗并排按钮：配置 / 断开 / 裁决冲突 / 自动同步 / chevron）：
            并排时每颗都像主行动，用户看不出先按哪颗；卡上真正的主行动是下方两枚方向按钮。 */}
        <MoreMenu
          mode="command"
          label={t('channel.actions')}
          items={menuItems}
          onSelect={onMenuSelect}
          disabled={busy === true}
        />
        {/* 展开/收起该通道的详情（内容区 / 加密 / 解密 / 自动同步）。
            形态与 ContentPicker 的展开控件一致：原生 button + aria-expanded + aria-controls，
            图标走 ExpandChevron 形变（折叠展开是它的合法用途）。 */}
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
      {/* 稿的卡头只有「12 个待推 ● 已连接」+ ⋯ + 展开箭头：原来的徽章行
          （已配置 / 凭据 / 密码 / 密钥 / 工作副本 / 自动同步 / 待裁决）按用户裁定压成上面那枚红点，
          详情在 tooltip 里。 */}
      {/* 未落地分区（2026-11-28）：默认只给一行汇总，点开才列名字 —— 正常态不占版面，
          但一旦出现就必须在用户看得到的地方（不是埋进设置弹窗的日志里）。重试由壳层发请求
          （`api.autosyncRun` 真跑一轮自动同步），本卡不发请求、也不自行清 unlanded。 */}
      {unlanded?.show === true && unlandedSections.length > 0 && (
        <div className={css.statRow} style={{ marginTop: 8 }}>
          <Button variant="ghost" size="sm" onClick={() => { setUnlandedOpen((v) => !v) }}>
            {t('channel.unlanded', {
              n: String(unlandedSections.length),
              action: unlandedOpen ? t('channel.unlandedClose') : t('channel.unlandedOpen'),
            })}
          </Button>
          {unlandedOpen && onRetryUnlanded !== undefined && (
            // AC2-4：重试有自己的进行态（壳层 `busy:'retry'`）—— 不能让「一键同步」按钮替它转圈，
            // 那颗按钮此刻只是 disabled（`computeSyncButtons` 的 idle 判据），文案也不再被改写成「同步中」。
            <Button
              variant="ghost"
              size="sm"
              disabled={busy === true}
              loading={unlanded.retrying === true}
              onClick={onRetryUnlanded}
            >
              {t('channel.unlandedRetry')}
            </Button>
          )}
        </div>
      )}
      {unlandedOpen && unlandedSections.length > 0 && (
        <>
          {/* AC-1：先说「本轮为什么没落地」，再列分区名 —— 只给一串名字，用户看不出这次为什么失败。
              语义是本轮**整体**原因（宿主 `lastRunMessage`），不是每个分区的专属原因；原因为空不渲染。 */}
          {unlandedReason !== null && (
            <div className={`${css.hint} ${css.warnText}`}>{t('channel.unlandedReason', { reason: unlandedReason })}</div>
          )}
          <div className={`${css.hint} ${css.warnText}`}>
            {t('channel.unlandedDetail', {
              sections: unlandedSections.map((id) => sectionLabel(id)).join(t('common.listSeparator')),
            })}
          </div>
        </>
      )}
      {/* 远端地址（Workbench：给硬事实）。
          配置状态只由上面那排徽章表达：同一张卡里用「徽章 + 事实行」两处说同一件事，
          用户得比对两遍才知道是不是同一状态。 */}
      {/* 稿（sync-main.html 卡头）没有「当前地址」一行：远端地址在「配置」弹窗里看，
          卡头只留通道名 + 待推数 + 连接状态（用户裁定：按稿还原通道面板）。 */}
      {children}
    </div>
  )
}
