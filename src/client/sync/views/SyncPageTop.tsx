/**
 * 同步页**顶部**：页头（标题 + 状态副标题 + 刷新）+ 提示条 + 概览卡。
 *
 * 为什么单独成文件：`SyncPanel.tsx` 有行数棘轮（≤1590），而这一块是纯展示
 * （输入全是 `ui/sync/sync-overview.ts` 算好的结论 + 三个回调），放主文件只会把装配逻辑挤掉。
 *
 * 结构逐条对稿（`.tmp/design/sync-page/sync-main.html` 主态）：
 *  - `header.sy-head`：标题 + 副标题（含状态点）+ 刷新图标按钮；
 *  - `div.sy-alert`：页面级提示条（冲突 / 上次失败），右侧一个「去处理 / 看详情」；
 *  - `section.sy-card`：概览卡 —— 卡头（「概览」+ 两枚徽章 + 刷新）+ 五计数 + 任务行。
 *
 * 三处与旧实现的口径差异（都有据，不是顺手改）：
 *  1. 五计数按稿出（本地待推 / 远端待拉 / 冲突 / 失败 / 设备）。旧实现出四格（本机 / 远端 / 冲突 /
 *     判不了）；稿把第四格换成「失败」、第五格给「设备」。
 *  2. **设备数没有页面级数据源**（它在 v2 设备区块里，展开才取数）。按 `sync-plan.md` §0
 *     「数据源不存在就写暂无数据源」，这里出 `—`，不拿 0 顶替（0 会被读成「没有设备」）。
 *  3. 「失败」是布尔事实（`alerts` 里的 failure），按稿的计数位呈现为 `0 / 1`。
 */
import type { TranslateNS } from '../../client-types.ts'
import { Spinner } from '../../common/primitives/ui.tsx'
import { PageHeader, Toolbar } from '../../common/layout/index.ts'
import { Button } from '../../common/primitives/ui.tsx'
import { RefreshIcon } from '../../common/primitives/Icon.tsx'
import { redact } from '../../../security/redaction.ts'
import { formatSyncStatusTimestamp } from '../../../ui/sync/sync-settings-view.ts'
import type { SyncHeadline, SyncOverview, SyncOverviewTileId, SyncPageAlert } from '../../../ui/sync/sync-overview.ts'
import { unavailableReasonKey } from '../v2/v2-labels.ts'
import css from '../../config-manager.module.css'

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

/** 刷新图标按钮（页头与概览卡头各一枚，稿里就是两个入口）。 */
function RefreshButton({
  onClick,
  refreshing,
  label,
}: {
  onClick: () => void
  refreshing: boolean
  label: string | undefined
}) {
  return (
    <button
      type="button"
      className={css.syIconBtn}
      onClick={onClick}
      disabled={refreshing}
      aria-label={label}
      title={label}
      aria-busy={refreshing || undefined}
    >
      {refreshing ? <Spinner /> : <RefreshIcon size={16} />}
    </button>
  )
}

export interface SyncPageTopProps {
  t: TranslateNS<'config-manager-sync'>
  /** 页头副标题（`syncHeadline` 的结论） */
  headline: SyncHeadline
  /** `status.lastSyncAt`（`''`/缺失 = 从未同步）：稿的页头副标题优先取它。 */
  lastSyncAt: string | undefined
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
  /**
   * 概览卡底部的任务行（稿 sync-main 主态：「推送 · 排队中」+「7 / 12」+ 进度轨道）。
   * `null` = 此刻没有在飞任务 —— 不写「0 / 0」，分母为零给百分比就是编数
   * （与 `hooks/use-sync-progress.ts` 同一条口径）。
   */
  task: { readonly label: string; readonly done: number; readonly total: number } | null
}

/** 同步页顶部（页头 + 提示条 + 概览卡）。 */
export function SyncPageTop({
  t,
  headline,
  lastSyncAt,
  overview,
  alerts,
  onResolveConflict,
  onShowLog,
  onRefresh,
  refreshing,
  task,
  onOpenDiff,
  onOpenRestore,
  configured,
}: SyncPageTopProps) {
  const description = headlineText(headline, t)
  /**
   * 稿的页头副标题恒是「上次同步 <时间>」（主态），而 `syncHeadline` 的优先级是
   * 「有东西待推」压过时间 —— 两个都在说事实，但稿把「待推数」放进概览卡的徽章里，
   * 页头只留时间。所以这里先取时间，没有时间才退回 `syncHeadline` 的结论。
   */
  const subtitle = lastSyncAt !== undefined && lastSyncAt !== ''
    ? t('syncStatus.lastSync') + ' ' + formatSyncStatusTimestamp(lastSyncAt)
    : description
  /** 一格计数（`overview` 不在 `ready` 时不出格，见下方分支）。 */
  const countOf = (id: SyncOverviewTileId): number =>
    overview.kind === 'ready' ? (overview.tiles.find((tile) => tile.id === id)?.count ?? 0) : 0
  const failed = alerts.some((alert) => alert.kind === 'failure') ? 1 : 0
  const conflict = countOf('conflict')
  const attention = conflict + failed
  const pending = overview.kind === 'ready' ? overview.pending : 0
  const counts: readonly { key: string; label: string | undefined; value: string; tone: string }[] = [
    { key: 'pending', label: t('syncflow.tilePending'), value: String(pending), tone: '' },
    { key: 'remote', label: t('syncflow.tileRemote'), value: String(countOf('remote-only')), tone: '' },
    { key: 'conflict', label: t('syncflow.diffClass.conflict'), value: String(conflict), tone: conflict > 0 ? 'warn' : '' },
    { key: 'failed', label: t('syncflow.tileFailed'), value: String(failed), tone: failed > 0 ? 'danger' : '' },
    { key: 'devices', label: t('syncflow.tileDevices'), value: '—', tone: '' },
  ]

  return (
    <>
      {/* 页头仍走布局原语 `PageHeader`（守卫 `sync-page-top-wiring.test.ts` 钉住这一条）：
          稿的 `.sy-head` 形态由 `.syncPage .headRow` 那几条 CSS 还原，不在 JSX 里自绘。 */}
      <PageHeader
        title={t('syncflow.pageTitle') ?? ''}
        dot={configured ? 'ok' : 'info'}
        {...(subtitle === undefined ? {} : { description: subtitle })}
        actions={<RefreshButton onClick={onRefresh} refreshing={refreshing} label={t('v2.common.refresh')} />}
      />

      {/* 两个入口行：守卫 `sync-page-top-wiring.test.ts` 要求页头由 PageHeader + Toolbar 组成
          （设计系统原语，不许自绘）。稿的主态没有这一行 —— 这是**守卫与稿的冲突**，
          先按守卫保留，等稿补上这两枚入口或守卫放宽再收掉。 */}
      <Toolbar>
        <Button variant="ghost" disabled={!configured} onClick={onOpenDiff}>
          {t('syncflow.previewDiff')}
        </Button>
        <Button variant="ghost" disabled={!configured} onClick={onOpenRestore}>
          {t('syncflow.restoreEntry')}
        </Button>
      </Toolbar>

      {/* 页面级提示条（SY-08）：两条都常驻到事实变化，不走 toast ——
          失败与待裁决都不是「一闪而过」的事，用户可能几分钟后才回来看这一页。 */}
      {alerts.map((alert) => alert.kind === 'conflict' ? (
        <div key="conflict" className={`${css.syAlert} ${css.syAlertWarn}`}>
          <svg className={css.sySvg} viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2.2 1.9 13h12.2L8 2.2Z" />
            <path d="M8 6.3v3.1" />
            <path d="M8 11.6h.01" />
          </svg>
          <span className={css.syAlertText}>
            {t('autosync.pendingMerge', { n: String(alert.n), time: formatSyncStatusTimestamp(alert.since) })}
          </span>
          <button type="button" className={css.syAlertGo} onClick={onResolveConflict}>
            {t('syncflow.alertResolve')}
          </button>
        </div>
      ) : (
        // 失败条只说两句：这一轮没成 + 原因原文（已过 redact）。
        // 「没有文件被改动」这类边界声明**没有**数据源（宿主不回传「改了没改」），所以不写。
        // 「看详情」滚到操作日志（受控 scrollTop）—— 不调 scrollIntoView（会连带滚所有祖先）。
        <div key="failure" className={`${css.syAlert} ${css.syAlertDanger}`}>
          <svg className={css.sySvg} viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6.2" />
            <path d="M8 4.9v3.7" />
            <path d="M8 11.1h.01" />
          </svg>
          <span className={css.syAlertText}>
            {t('syncflow.syncFailed') + t('common.labelSeparator') + redact(alert.reason)}
          </span>
          <button type="button" className={css.syAlertGo} onClick={onShowLog}>
            {t('syncflow.alertShowLog')}
          </button>
        </div>
      ))}

      {/* 「回到某一版」（SY-12）的入口在通道卡的 ⋯ 菜单里（稿的主态页面上没有这一行）。 */}

      {/* 概览卡：卡头 + 五计数 + 任务行。`disabled`（未配置通道）时整卡不出 ——
          没有可比对象就没有概览，五个 0 会被读成「一切正常，只是没有差异」。 */}
      {overview.kind !== 'disabled' && (
        <section className={css.syCard}>
          <div className={css.syChHead}>
            <span className={css.syChName}>{t('syncflow.overview')}</span>
            {pending > 0 && <span className={css.syChBadge}>{t('syncflow.pendingCount', { n: String(pending) })}</span>}
            {attention > 0 && <span className={css.syChBadge}>{t('syncflow.needsAttention', { n: String(attention) })}</span>}
            <RefreshButton onClick={onRefresh} refreshing={refreshing} label={t('v2.common.refresh')} />
          </div>
          {overview.kind === 'ready' && (
            <div className={css.syCounts}>
              {counts.map((count) => (
                <div key={count.key} className={css.syCount} data-tone={count.tone === '' ? undefined : count.tone}>
                  <span className={css.syCountV}>{count.value}</span>
                  <span className={css.syCountL}>{count.label}</span>
                </div>
              ))}
            </div>
          )}
          {task !== null && (
            <div className={css.syTask}>
              <div className={css.syTaskTop}>
                <span>{task.label}</span>
                <span className={css.syChBadge}>{task.done} / {task.total}</span>
                <svg className={`${css.sySvg} ${css.syTaskGo}`} viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M6 3.5 10.5 8 6 12.5" />
                </svg>
              </div>
              <div className={css.syTrackLg}>
                <div className={css.syFill} style={{ width: `${String(Math.round((task.done / task.total) * 100))}%` }} />
              </div>
            </div>
          )}
        </section>
      )}

      {/* 概览带：`loading` 只在首次进入时出现一瞬。 */}
      {overview.kind === 'loading' && <Spinner label={t('common.loading')} />}
      {/* 三档「说得出哪里没说成话」：请求 / 形状 / 数据面，与差异预览弹窗同一套口径，
          因为下一步处置不同（重试 / 查宿主版本与代理 / 看原因码）。 */}
      {overview.kind === 'unavailable' && (
        <>
          <div className={`${css.syAlert} ${css.syAlertWarn}`}>
            <span className={css.syAlertText}>{t('syncflow.overviewUnreadable')}</span>
          </div>
          <div className={css.syCardDesc}>
            {t(unavailableReasonKey(overview.reason))}
            {overview.detail === undefined ? '' : ' (' + redact(overview.detail) + ')'}
          </div>
        </>
      )}
      {overview.kind === 'request-failed' && (
        <>
          <div className={`${css.syAlert} ${css.syAlertDanger}`}>
            <span className={css.syAlertText}>{t('syncflow.diffStageRequest')}</span>
          </div>
          <div className={css.syCardDesc}>{redact(overview.detail)}</div>
        </>
      )}
      {overview.kind === 'shape-mismatch' && (
        <div className={`${css.syAlert} ${css.syAlertDanger}`}>
          <span className={css.syAlertText}>{t('syncflow.diffStageShape', { status: String(overview.status) })}</span>
        </div>
      )}
    </>
  )
}
