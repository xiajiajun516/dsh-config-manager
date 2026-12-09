/**
 * 同步页**顶部**：页头（标题 + 状态副标题 + 刷新）+ 两个入口 + 概览带。
 *
 * 为什么单独成文件：`SyncPanel.tsx` 有行数棘轮（≤1590），而这一块是纯展示
 * （输入全是 `ui/sync/sync-overview.ts` 算好的结论 + 三个回调），放主文件只会把装配逻辑挤掉。
 *
 * 三条与 Mockup 的对应（`sync-main.html` 主态）：
 *  - 标题下一行**随状态变**：正在同步 / 上次失败 / N 个待推 / 已是最新 / 差异读不出 / 上次同步时间。
 *    这一行取代 Mockup 的 `.sy-meta`，文案与优先级全在纯模型里（`syncHeadline`），本文件只取词。
 *  - 概览四格 = 数据面的四类（本机 / 远端 / 冲突 / 判不了）。**不使用 Mockup 的五格**：
 *    第五格是「设备数」，它属于 v2 区块（底部已有一份），在这里再取一次就是两个真相源。
 *  - 零新增 CSS 类：页头 `headRow`、入口行 `actionRow`、四格 `factGrid` 全部复用既有规则
 *    （`PageHeader` / `Toolbar` / `StatTiles` 三件布局原语的内部类名）。
 */
import type { TranslateNS } from '../../client-types.ts'
import { Banner, Button, Spinner } from '../../common/primitives/ui.tsx'
import { PageHeader, Toolbar } from '../../common/layout/index.ts'
import { StatTile, StatTiles } from '../../common/controls/index.ts'
import { RefreshIcon } from '../../common/primitives/Icon.tsx'
import { redact } from '../../../security/redaction.ts'
import { formatSyncStatusTimestamp } from '../../../ui/sync/sync-settings-view.ts'
import type { SyncHeadline, SyncOverview, SyncOverviewTileId, SyncPageAlert } from '../../../ui/sync/sync-overview.ts'
import { unavailableReasonKey } from '../v2/v2-labels.ts'
import type { SyncKey } from '../i18n/sync-locales.ts'
import css from '../../config-manager.module.css'

/** 四格的标签（复用差异筛选的同一批键：同一件事不许两个词） */
const TILE_LABEL_KEY: Readonly<Record<SyncOverviewTileId, SyncKey>> = {
  'local-only': 'syncflow.diffClass.localOnly',
  'remote-only': 'syncflow.diffClass.remoteOnly',
  conflict: 'syncflow.diffClass.conflict',
  unknown: 'syncflow.diffClass.unknown',
}

/** 页头副标题的取词（`idle` 不出副标题：没有任何事实可说时不留一句空话）。 */
function headlineText(headline: SyncHeadline, t: TranslateNS<'config-manager-sync'>): string | undefined {
  switch (headline.kind) {
    case 'busy':
      return t('syncflow.syncing')
    case 'failed':
      return t('syncflow.syncFailed')
    case 'pending':
      return t('syncflow.pendingCount', { n: String(headline.n) })
    case 'upToDate':
      return t('syncflow.upToDate')
    case 'unavailable':
      return t('syncflow.overviewUnreadable')
    case 'lastSync':
      return t('syncStatus.lastSync') + ' ' + formatSyncStatusTimestamp(headline.at)
    case 'idle':
      return undefined
  }
}

export interface SyncPageTopProps {
  t: TranslateNS<'config-manager-sync'>
  /** 页头副标题（`syncHeadline` 的结论） */
  headline: SyncHeadline
  /** 概览带（`syncOverviewOf` 的结论） */
  overview: SyncOverview
  /** 页面级提示条（SY-08）：待裁决冲突 + 上次失败，0–2 条，顺序由模型定 */
  alerts: readonly SyncPageAlert[]
  /** 冲突条的「去处理」：壳层 = 打开合并裁决视图 */
  onResolveConflict: () => void
  /** 失败条的「看详情」：壳层 = 滚到操作日志（受控 scrollTop，不是 scrollIntoView） */
  onShowLog: () => void
  /** 页头刷新：状态 + 概览一起重取 */
  onRefresh: () => void
  /** 刷新在飞（图标按钮的 `disabled` 与 `aria-busy`） */
  refreshing: boolean
  /** 「先看差异」（SY-10） */
  onOpenDiff: () => void
  /** 「回到某一版」（SY-12） */
  onOpenRestore: () => void
  /** 没有配置任何通道时两个入口都禁用：没有可比对象点开只会是空弹窗 */
  configured: boolean
}

/** 同步页顶部（页头 + 入口 + 概览带）。 */
export function SyncPageTop({
  t,
  headline,
  overview,
  alerts,
  onResolveConflict,
  onShowLog,
  onRefresh,
  refreshing,
  onOpenDiff,
  onOpenRestore,
  configured,
}: SyncPageTopProps) {
  return (
    <>
      <PageHeader
        title={t('section.label')}
        dot={configured ? 'ok' : 'info'}
        {...(headlineText(headline, t) === undefined ? {} : { description: headlineText(headline, t) })}
        tooltip={t('section.description')}
        actions={(
          <button
            type="button"
            className={css.iconBtn}
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={t('v2.common.refresh')}
            title={t('v2.common.refresh')}
            aria-busy={refreshing || undefined}
          >
            {refreshing ? <Spinner /> : <RefreshIcon size={16} />}
          </button>
        )}
      />
      {/* 页面级提示条（SY-08）：两条都常驻到事实变化，不走 toast ——
          失败与待裁决都不是「一闪而过」的事，用户可能几分钟后才回来看这一页。 */}
      {alerts.map((alert) => alert.kind === 'conflict' ? (
        <Banner key="conflict" kind="warn">
          <span>{t('autosync.pendingMerge', { n: String(alert.n), time: formatSyncStatusTimestamp(alert.since) })}</span>
          <Button size="sm" onClick={onResolveConflict}>{t('syncflow.alertResolve')}</Button>
        </Banner>
      ) : (
        // 失败条只说两句：这一轮没成 + 原因原文（已过 redact）。
        // 「没有文件被改动」这类边界声明**没有**数据源（宿主不回传「改了没改」），所以不写。
        // 「看详情」滚到操作日志（受控 scrollTop）—— 不调 scrollIntoView（会连带滚所有祖先）。
        <Banner key="failure" kind="error">
          <span>{t('syncflow.syncFailed') + t('common.labelSeparator') + alert.reason}</span>
          <Button size="sm" onClick={onShowLog}>{t('syncflow.alertShowLog')}</Button>
        </Banner>
      ))}
      <Toolbar>
        <Button variant="ghost" disabled={!configured} onClick={onOpenDiff}>
          {t('syncflow.previewDiff')}
        </Button>
        <Button variant="ghost" disabled={!configured} onClick={onOpenRestore}>
          {t('syncflow.restoreEntry')}
        </Button>
      </Toolbar>
      {/* 概览带：`disabled` 连空态都不出（没有可比对象时四个 0 会被读成「一切正常」）；
          `loading` 只在首次进入时出现一瞬；四格全 0（total 为 0）时页头已说「已是最新」，不重复出格。 */}
      {overview.kind === 'loading' && <Spinner label={t('common.loading')} />}
      {overview.kind === 'ready' && overview.total > 0 && (
        <StatTiles emph>
          {overview.tiles.map((tile) => (
            <StatTile key={tile.id} value={tile.count} label={t(TILE_LABEL_KEY[tile.id])} />
          ))}
        </StatTiles>
      )}
      {/* 三档「说得出哪里没说成话」：请求 / 形状 / 数据面，与差异预览弹窗同一套口径，
          因为下一步处置不同（重试 / 查宿主版本与代理 / 看原因码）。 */}
      {overview.kind === 'unavailable' && (
        <>
          <Banner kind="warn">{t('syncflow.overviewUnreadable')}</Banner>
          <div className={css.categoryDesc}>
            {t(unavailableReasonKey(overview.reason))}
            {overview.detail === undefined ? '' : ' (' + redact(overview.detail) + ')'}
          </div>
        </>
      )}
      {overview.kind === 'request-failed' && (
        <>
          <Banner kind="error">{t('syncflow.diffStageRequest')}</Banner>
          <div className={css.categoryDesc}>{redact(overview.detail)}</div>
        </>
      )}
      {overview.kind === 'shape-mismatch' && (
        <Banner kind="error">{t('syncflow.diffStageShape', { status: String(overview.status) })}</Banner>
      )}
    </>
  )
}
