/**
 * 同步页**顶部**：页头（标题 + 状态副标题 + 刷新）+ 提示条 + 概览卡。
 *
 * 为什么单独成文件：`SyncPanel.tsx` 有行数棘轮（≤1590），而这一块是纯展示
 * （输入全是 `ui/sync-overview.ts` 算好的结论 + 回调），放主文件只会把装配逻辑挤掉。
 *
 * 与 Mockup（`sync-main.html` 主态）的对应：
 *  - 标题下一行**随状态变**：正在同步 / 上次失败 / N 个待推 / 已是最新 / 差异读不出 / 上次同步时间。
 *    这一行对应 Mockup 的 `.sy-meta`，文案与优先级全在纯模型里（`syncHeadline`），本文件只取词。
 *  - 概览四格 = 数据面的四类（本机 / 远端 / 冲突 / 判不了），包进单张 `Card`（「概览」）。
 *  - 「先看差异」与「回到某一版」已迁入通道卡（动作行与 `⋯` 菜单），页头不再铺独立工具栏。
 *  - 零新增 CSS 类：页头 `PageHeader`、卡片 `Card`、四格 `StatTiles` 全部复用既有原语。
 */
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, Spinner } from '../common/primitives/ui.tsx'
import { SectionCard, Toolbar } from '../common/layout/index.ts'
import { StatTile, StatTiles } from '../common/controls/index.ts'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { redact } from '../../security/redaction.ts'
import { formatSyncStatusTimestamp } from '../../ui/sync-settings-view.ts'
import type { SyncHeadline, SyncOverview, SyncOverviewTileId, SyncPageAlert } from '../../ui/sync-overview.ts'
import { unavailableReasonText } from './v2/v2-labels.ts'
import type { SyncKey } from './sync-locales.ts'
import css from '../config-manager.module.css'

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
  /** 页头刷新：状态 + 概览一起重取 */
  onRefresh: () => void
  /** 刷新在飞（图标按钮的 `disabled` 与 `aria-busy`） */
  refreshing: boolean
  /** 未配置任何通道时隐藏页头刷新图标（空态没有可刷新的远端通道） */
  configured: boolean
}

/** 同步页顶部（页头 + 提示条 + 概览卡）。 */
export function SyncPageTop({
  t,
  headline,
  overview,
  alerts,
  onResolveConflict,
  onRefresh,
  refreshing,
  configured,
}: SyncPageTopProps) {
  const headlineStr = headlineText(headline, t)
  const showTopBar = headlineStr !== undefined || configured
  return (
    <>
      {showTopBar && (
        <Toolbar
          trailing={configured ? (
            <button
              type="button"
              className={css.iconBtn}
              onClick={onRefresh}
              disabled={refreshing}
              aria-label={t('v2.common.refresh')}
              title={t('v2.common.refresh')}
              aria-busy={refreshing || undefined}
            >
              {refreshing ? <Spinner decorative /> : <RefreshIcon size={16} />}
            </button>
          ) : undefined}
        >
          {headlineStr !== undefined && (
            <span className={css.hint} title={t('section.description')}>{headlineStr}</span>
          )}
        </Toolbar>
      )}
      {/* 页面级提示条（SY-08）：常驻到事实变化，不走 toast ——
          失败与待裁决都不是「一闪而过」的事，用户可能几分钟后才回来看这一页。 */}
      {alerts.map((alert) => alert.kind === 'conflict' ? (
        <Banner key="conflict" kind="warn">
          <span>{t('autosync.pendingMerge', { n: String(alert.n), time: formatSyncStatusTimestamp(alert.since) })}</span>
          <Button size="sm" onClick={onResolveConflict}>{t('syncflow.alertResolve')}</Button>
        </Banner>
      ) : (
        <Banner key="failure" kind="error">
          <span>{t('syncflow.syncFailed') + t('common.labelSeparator') + alert.reason}</span>
        </Banner>
      ))}
      {/* 概览卡：四格包进单张 Card（本机 / 远端 / 冲突 / 判不了）；`disabled` 不出卡。
          加载态复用同一张 Card + 四格 StatTiles 几何并标注 aria-busy="true"，数据到货原位替换不跳动。 */}
      {overview.kind === 'loading' && (
        <Card busy ariaLabel={t('common.loading')}>
          <div className={css.cardTitleRow} aria-hidden="true">
            <span className={css.skeletonBar + ' ' + css.skcGroupLabel} />
            <span className={css.skeletonBar + ' ' + css.skcBadge} />
          </div>
          <div aria-hidden="true">
            <StatTiles emph columns={4}>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className={css.factCell}>
                  <span className={css.skeletonBar + ' ' + css.skcFactValue} />
                  <span className={css.skeletonBar + ' ' + css.skcFactLabel} />
                </div>
              ))}
            </StatTiles>
          </div>
        </Card>
      )}
      {overview.kind === 'ready' && (
        <SectionCard
          title={t('v2.dashboard.title')}
          badge={overview.stale === true
            ? undefined
            : overview.pending > 0
              ? <Badge kind="warn">{t('syncflow.pendingCount', { n: String(overview.pending) })}</Badge>
              : overview.total === 0
                ? <Badge kind="ok">{t('syncflow.upToDate')}</Badge>
                : undefined}
        >
          <StatTiles emph columns={4}>
            {overview.tiles.map((tile) => (
              <StatTile key={tile.id} value={tile.count} label={t(TILE_LABEL_KEY[tile.id])} />
            ))}
          </StatTiles>
        </SectionCard>
      )}
      {/* 三档「说得出哪里没说成话」：请求 / 形状 / 数据面，与差异预览弹窗同一套口径，
          因为下一步处置不同（重试 / 查宿主版本与代理 / 看原因码）。 */}
      {overview.kind === 'unavailable' && (
        <>
          <Banner kind="warn">{t('syncflow.overviewUnreadable')}</Banner>
          <div className={css.categoryDesc}>
            {(() => {
              const text = unavailableReasonText(overview.reason, overview.detail, t)
              const extra = overview.detail === undefined || text.includes(overview.detail)
                ? ''
                : ' (' + redact(overview.detail) + ')'
              return text + extra
            })()}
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
