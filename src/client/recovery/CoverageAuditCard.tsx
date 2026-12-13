/**
 * 覆盖面体检卡（环境页 → 维护与诊断；计划 S8）。
 *
 * 为什么要有它：迁移/导入时用户最常问的就是「我的东西都带上了吗」。宿主跑一份覆盖体检，
 * 把每个落点归进**三桶**（已覆盖 / 已跳过 / 未知），并列出一页逐条明细 —— 这张卡是这份报告的
 * 唯一界面。判定全在 `src/ui/coverage-audit-view.ts`（纯函数、node 可测）：本组件只做装配。
 *
 * ## 形态：整卡不可折叠（计划 §3j / DESIGN.md:418-425）
 *  - 卡头常驻「三桶计数 + partial 标记 + 重新体检」：计数是结论，收起来用户就得多点一次；
 *  - 卡体直接展开，明细表自己限高内滚（`.tableScroll`），整卡**不给** `FoldToggle`；
 *  - 折叠容器是 flex 项、自动最小尺寸=内容高度，卡里再嵌内滚视口会被从高度链里摘出去
 *    （DESIGN.md:424-425 明确不适用），所以这里连「只折说明」都不做。
 *  源码守卫：`coverage-audit-card.test.ts` 断言卡头没有 FoldToggle / Collapse / aria-expanded。
 *
 * ## 分页口径（计划 §3s）
 * 宿主**重跑体检后只回一页 `entries`**，`totals`/`buckets` 始终是全量的。由此：
 *  - 翻页只改 offset 重新请求，绝不在前端按绝对偏移二次切页 —— `buildEntryRows` 缺省
 *    `entriesScope:'page'` 的语义正是「宿主已切好，从 0 切」；
 *  - 跳过原因统计只能覆盖当前页，标题走 `summarizeSkips(..., {scope:'page'})` 的
 *    「跳过原因（仅当前页）」，不许说成全机口径。
 *
 * ## 并发与卸载
 * 同一时刻只允许一个请求（`inFlightRef`）；卸载时把序号推进一位，迟到的响应直接丢弃 ——
 * 面板切页/关闭时不会写回已卸载组件的 state。
 */
import { useEffect, useRef, useState } from 'react'
import {
  DEFAULT_PAGE_LIMIT,
  buildCoverageSummary,
  buildEntryRows,
  computePageSlice,
  summarizeSkips,
} from '../../ui/coverage-audit-view.ts'
import type { AuditReportInput, CoverageCount } from '../../ui/coverage-audit-view.ts'
import type { UiTextKey } from '../../ui/i18n.ts'
import { formatBytes } from '../../ui/report.ts'
import type { ConfigManagerApi } from '../api.ts'
import { Badge, Banner, Button, Card, Empty, IconButton } from '../common/primitives/ui.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { SkeletonRows } from '../common/feedback/Skeleton.tsx'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import css from '../config-manager.module.css'

/** 一页条目数：钉在视图模型的缺省值上（宿主也按它夹取），翻页只改 offset */
const PAGE_LIMIT = DEFAULT_PAGE_LIMIT

/** 业务失败（HTTP 200 + `ok:false`）与传输失败的区分：前者有码，后者只有异常 */
type Failure =
  | { kind: 'refused'; code: 'audit-budget' | 'audit-unreadable' }
  | { kind: 'thrown'; error: unknown }

export interface CoverageAuditCardProps {
  /** 直接收 `ConfigManagerApi`（不是收窄 port）：本卡同时要 `runCoverageAudit` 与 `t` */
  api: ConfigManagerApi
  /** 页内下钻模式：去掉外层重复卡片与卡头，改用顶部指标摘要块 + 自适应填高表格 */
  inline?: boolean
  /** 外部顶栏刷新信号（递增时触发 fresh 重扫） */
  refreshSignal?: number
  /** 向外同步加载态（供下钻顶栏刷新按钮展示 loading） */
  onLoadingChange?: (loading: boolean) => void
}

export function CoverageAuditCard({ api, inline = false, refreshSignal = 0, onLoadingChange }: CoverageAuditCardProps) {
  const t = api.t
  const [offset, setOffset] = useState(0)
  const [report, setReport] = useState<AuditReportInput | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [loading, setLoading] = useState(true)
  const aliveRef = useRef(true)
  const seqRef = useRef(0)
  const inFlightRef = useRef(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  /** 请求前的清单滚动位置：翻页后沿用它，别把用户视线踢回顶部（计划 §3j :299） */
  const scrollTopRef = useRef<number | null>(null)
  const lastRefreshSignalRef = useRef(refreshSignal)
  const offsetRef = useRef(offset)
  offsetRef.current = offset

  const settle = (): void => {
    inFlightRef.current = false
    setLoading(false)
  }

  /**
   * 跑一次体检并落到一页。**同一时刻只允许一个**（inFlightRef）：体检本身不便宜，
   * 连点两下「下一页」不该让宿主同时跑两份。
   *
   * `fresh`：是否强制宿主重扫。只有卡头「重新体检」与失败后的「重试」传 true ——
   * 翻页、切页签回来、首次挂载都走宿主缓存（过期也是「先给旧值 + 后台续扫」），
   * 否则每翻一页都要等一整轮整树遍历（本机 ≈3.9 s）。
   */
  const load = (nextOffset: number, fresh = false): void => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    const seq = ++seqRef.current
    const keepTop = listRef.current === null ? null : listRef.current.scrollTop
    setLoading(true)
    setFailure(null)
    api.runCoverageAudit({
      offset: nextOffset,
      limit: PAGE_LIMIT,
      ...(fresh ? { fresh: true } : {}),
    }).then(
      (res) => {
        if (!aliveRef.current || seq !== seqRef.current) return
        if (!res.ok) {
          // 「没跑完/读不到」不是「零条目」：清掉旧报告，绝不让上一次的数据挂在失败横幅下面
          setReport(null)
          setFailure({ kind: 'refused', code: res.code })
          settle()
          return
        }
        const total = res.report.totals.entries
        if (total > 0 && res.report.entries.length === 0 && nextOffset > 0) {
          // 重跑后条目变少 ⇒ 旧 offset 落在数据之外。按新总数夹回一页（夹一次就收敛）
          const last = Math.min(nextOffset, total - 1)
          const aligned = last - (last % PAGE_LIMIT)
          if (aligned !== nextOffset) {
            settle()
            setOffset(aligned)
            load(aligned)
            return
          }
        }
        scrollTopRef.current = keepTop
        setReport(res.report)
        setOffset(nextOffset)
        settle()
      },
      (err) => {
        if (!aliveRef.current || seq !== seqRef.current) return
        setReport(null)
        setFailure({ kind: 'thrown', error: err })
        settle()
      },
    )
  }

  useEffect(() => {
    // 重新挂载（React 18 StrictMode 的 effect → cleanup → effect）必须把存活标记写回 true，
    // 否则第二次挂载后的响应会被整段吞掉（DiskUsageCard 踩过同一个坑）。
    aliveRef.current = true
    load(0)
    return () => {
      aliveRef.current = false
      seqRef.current += 1
      inFlightRef.current = false
    }
  }, [api])

  useEffect(() => {
    onLoadingChange?.(loading)
  }, [loading, onLoadingChange])

  useEffect(() => () => {
    onLoadingChange?.(false)
  }, [onLoadingChange])

  useEffect(() => {
    if (refreshSignal === lastRefreshSignalRef.current) return
    lastRefreshSignalRef.current = refreshSignal
    load(offsetRef.current, true)
  }, [refreshSignal])

  useEffect(() => {
    if (report === null) return
    const el = listRef.current
    const top = scrollTopRef.current
    scrollTopRef.current = null
    if (el !== null && top !== null && top > 0) el.scrollTop = top
  }, [report])

  const summary = buildCoverageSummary(report)
  const slice = computePageSlice({
    offset,
    limit: PAGE_LIMIT,
    total: report === null ? 0 : report.totals?.entries ?? 0,
  })
  // entriesScope 缺省 'page'：宿主已经切好一页，这里从 0 切（计划 §3s）
  const rows = buildEntryRows(report?.entries, slice)
  const skips = summarizeSkips(report?.entries, { scope: 'page' })

  /** 计数文案：`known:false` 一律显示「未知」，绝不写 0（视图模型的口径） */
  const countText = (count: CoverageCount): string =>
    count.known && count.count !== null ? String(count.count) : t('coverageAudit.unknown')
  const bytesText = (count: CoverageCount): string =>
    count.known && count.count !== null ? formatBytes(count.count) : t('coverageAudit.unknown')

  /**
   * partial 徽章已说明「部分覆盖」，卡头那句只补用户看不出来的**原因**（预算撞顶）——
   * 同一句话不重复第二遍。
   */
  const partialSentence = summary.partial
    && summary.partialReasonKey !== null
    && summary.partialReasonKey !== 'coverageAudit.partial'
    ? summary.partialReasonKey
    : null

  const noticeParams = (key: UiTextKey): Record<string, string | number> | undefined => {
    if (key === 'coverageAudit.unscanned') return { count: summary.unscanned.length }
    if (key === 'coverageAudit.partialEntries') return { count: summary.partialEntries.count ?? 0 }
    if (key === 'coverageAudit.contentUnverified') return { count: summary.contentUnverifiedEntries.count ?? 0 }
    return undefined
  }
  const bodyNotices = summary.notices.filter((key) => key !== 'coverageAudit.partial')
  const unattributed = skips.unattributed.known && (skips.unattributed.count ?? 0) > 0
  const hasSkipBlock = skips.rows.length > 0 || unattributed

  const failureBlock = failure !== null && (
    <>
      {failure.kind === 'refused' && (
        <Banner kind={failure.code === 'audit-budget' ? 'warn' : 'error'}>
          {t(failure.code === 'audit-budget' ? 'coverageAudit.budget' : 'coverageAudit.error.unreadable')}
        </Banner>
      )}
      {failure.kind === 'thrown' && <ErrorBanner error={failure.error} t={t} />}
      <div className={css.actionRow}>
        <Button size={inline ? 'sm' : 'md'} onClick={() => { load(offset, true) }} disabled={loading} loading={loading}>
          {t('coverageAudit.refresh')}
        </Button>
      </div>
    </>
  )

  const entriesTable = !summary.entries.known ? (
    <Empty>{t('coverageAudit.unknown')}</Empty>
  ) : slice.total === 0 ? (
    <Empty>{t('coverageAudit.empty.noEntries')}</Empty>
  ) : rows.length === 0 ? (
    <Empty>{t('coverageAudit.page.empty')}</Empty>
  ) : (
    <div className={inline ? css.tableScroll + ' ' + css.coverageTableScroll : css.tableScroll} ref={listRef}>
      <table className={css.dataTable + ' ' + css.tableCompact + ' ' + css.coverageTable}>
        <thead>
          <tr>
            <th scope="col">{t('coverageAudit.col.path')}</th>
            <th scope="col">{t('coverageAudit.col.bucket')}</th>
            <th scope="col">{t('coverageAudit.group.skips')}</th>
            <th scope="col" className={css.num}>{t('coverageAudit.bytes')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.relPath + '|' + row.bucket}>
              <td className={css.mono + ' ' + css.coveragePath} title={row.relPath}>{row.relPath}</td>
              <td>{t(row.bucketKey)}</td>
              <td>
                <span className={css.coverageCellRow}>
                  {row.skipKey !== null && <span>{t(row.skipKey)}</span>}
                  {row.partial && <Badge kind="info">{t('coverageAudit.partial')}</Badge>}
                  {row.unverified && <Badge kind="warn">{t('coverageAudit.compare.unverified')}</Badge>}
                </span>
              </td>
              <td className={css.num}>
                {row.sizeBytes === null ? t('coverageAudit.unknown') : formatBytes(row.sizeBytes)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  if (inline) {
    return (
      <div className={css.envDrillContent} aria-busy={report === null && loading ? 'true' : undefined}>
        {/* ① 顶部指标摘要块：与会话体检 .shSummary 同款视觉语言 */}
        <div className={css.coverageSummary}>
          <div className={css.coverageMetricsRow}>
            <div className={css.coverageMetrics}>
              {summary.buckets.map((row) => (
                <div key={row.bucket} className={css.coverageMetric}>
                  <span className={css.coverageMetricValue} data-unknown={row.count.known ? undefined : ''}>
                    {countText(row.count)}
                  </span>
                  <span className={css.coverageMetricLabel}>{t(row.labelKey)}</span>
                </div>
              ))}
            </div>
            {summary.partial && (
              <span className={css.coverageSummaryBadge}>
                <Badge kind="warn">{t('coverageAudit.partial')}</Badge>
              </span>
            )}
          </div>
          {(report !== null || partialSentence !== null) && (
            <div className={css.coverageMetaBar}>
              {report !== null && (
                <div className={css.cellMeta + ' ' + css.coverageTotalsInline}>
                  <span>{t('coverageAudit.bytes')} <strong>{bytesText(summary.bytes)}</strong></span>
                  <span className={css.coverageDot} aria-hidden="true">·</span>
                  <span>{t('coverageAudit.dynamic')} <strong>{countText(summary.dynamic.count)}</strong></span>
                </div>
              )}
              {(partialSentence !== null || bodyNotices.length > 0 || (report !== null && summary.scopeNoteKey !== null)) && (
                <div className={css.coverageNoticesInline}>
                  {partialSentence !== null && <div className={css.hint}>{t(partialSentence)}</div>}
                  {bodyNotices.map((key) => (
                    <div key={key} className={css.hint}>{t(key, noticeParams(key))}</div>
                  ))}
                  {report !== null && summary.scopeNoteKey !== null && (
                    <div className={css.hint}>{t(summary.scopeNoteKey)}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {report === null && loading && <SkeletonRows count={4} label={t('coverageAudit.loading')} />}

        {failureBlock}

        {report !== null && (
          <>
            {/* ② 跳过原因统计（仅当前页口径） */}
            {hasSkipBlock && (
              <div className={css.coverageSkipCard}>
                <div className={css.groupLabel}>{t(skips.titleKey)}</div>
                <ul className={css.coverageSkipList}>
                  {skips.rows.map((row) => (
                    <li key={row.code} className={css.coverageSkipRow}>
                      <span className={css.coverageSkipName} title={t(row.labelKey)}>{t(row.labelKey)}</span>
                      <strong className={css.coverageSkipCount}>{countText(row.count)}</strong>
                    </li>
                  ))}
                  {unattributed && (
                    <li className={css.coverageSkipRow}>
                      <span className={css.coverageSkipName}>{t('coverageAudit.skip.unattributed')}</span>
                      <strong className={css.coverageSkipCount}>{countText(skips.unattributed)}</strong>
                    </li>
                  )}
                </ul>
              </div>
            )}

            {/* ③ 条目明细：标题 + 范围 + 翻页合并为单行工具条，表格自适应填高并内滚 */}
            <div className={css.coverageEntriesSection}>
              <div className={css.coveragePageRowInline}>
                <span className={css.shSectionTitle}>{t('coverageAudit.group.entries')}</span>
                <span className={css.cellMeta} role="status" aria-live="polite">
                  {t(slice.rangeKey, slice.rangeParams)}
                </span>
                <span className={css.statusSpacer} />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!slice.hasPrev || loading}
                  onClick={() => { if (slice.hasPrev) load(slice.offset - slice.limit) }}
                >
                  {t('coverageAudit.page.prev')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!slice.hasNext || loading}
                  onClick={() => { if (slice.hasNext) load(slice.offset + slice.limit) }}
                >
                  {t('coverageAudit.page.next')}
                </Button>
              </div>
              {entriesTable}
              {(slice.total === 0 || rows.length === 0) && (
                <div className={css.actionRow}>
                  <Button size="sm" onClick={() => { load(offset, true) }} disabled={loading} loading={loading}>
                    {t('coverageAudit.refresh')}
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <Card className={css.card + ' ' + css.coverageCard} busy={report === null && loading}>
      {/* 卡头常驻：标题 · 三桶计数 · partial 标记 · 主操作（整卡不折叠，见文件头注释） */}
      <div className={css.groupHeader + ' ' + css.coverageHead}>
        <span className={css.groupLabel}>{t(summary.titleKey)}</span>
        <span className={css.statusSpacer} />
        <span className={css.coverageCounts}>
          {summary.buckets.map((row) => (
            <span key={row.bucket} className={css.coverageCount}>
              <span className={css.coverageCountLabel}>{t(row.labelKey)}</span>
              <strong className={css.coverageCountValue} data-unknown={row.count.known ? undefined : ''}>
                {countText(row.count)}
              </strong>
            </span>
          ))}
          {summary.partial && <Badge kind="warn">{t('coverageAudit.partial')}</Badge>}
        </span>
        <IconButton
          icon={<RefreshIcon />}
          label={t('coverageAudit.refresh')}
          onClick={() => { load(offset, true) }}
          disabled={loading}
        />
      </div>
      {partialSentence !== null && <div className={css.hint}>{t(partialSentence)}</div>}

      {report === null && loading && <SkeletonRows count={4} label={t('coverageAudit.loading')} />}

      {failureBlock}

      {report !== null && (
        <>
          <div className={css.cellMeta + ' ' + css.coverageTotals}>
            <span>{t('coverageAudit.bytes')} <strong>{bytesText(summary.bytes)}</strong></span>
            <span className={css.coverageDot} aria-hidden="true">·</span>
            <span>{t('coverageAudit.dynamic')} <strong>{countText(summary.dynamic.count)}</strong></span>
          </div>

          {bodyNotices.length > 0 && (
            <div className={css.coverageNotices}>
              {bodyNotices.map((key) => (
                <div key={key} className={css.hint}>{t(key, noticeParams(key))}</div>
              ))}
            </div>
          )}

          {/* 块的存在条件是「有明细或有未标注条数」：整页都无 skip code 时 unattributed 仍为真，
              只判 rows.length 会把「跳过了但没记原因」整块吞掉（诚实性缺口）。 */}
          {hasSkipBlock && (
            <div className={css.coverageSkipBlock}>
              <div className={css.groupLabel}>{t(skips.titleKey)}</div>
              <ul className={css.coverageSkipList}>
                {skips.rows.map((row) => (
                  <li key={row.code} className={css.coverageSkipRow}>
                    <span className={css.coverageSkipName} title={t(row.labelKey)}>{t(row.labelKey)}</span>
                    <strong className={css.coverageSkipCount}>{countText(row.count)}</strong>
                  </li>
                ))}
                {unattributed && (
                  <li className={css.coverageSkipRow}>
                    <span className={css.coverageSkipName}>{t('coverageAudit.skip.unattributed')}</span>
                    <strong className={css.coverageSkipCount}>{countText(skips.unattributed)}</strong>
                  </li>
                )}
              </ul>
            </div>
          )}

          {/* 条目级统计派生自宿主切过的一页 ⇒ 范围必须写在界面上（§3s：不许说成全机） */}
          {summary.scopeNoteKey !== null && <div className={css.hint}>{t(summary.scopeNoteKey)}</div>}
          <div className={css.groupLabel}>{t('coverageAudit.group.entries')}</div>
          <div className={css.coveragePageRow}>
            <span className={css.cellMeta} role="status" aria-live="polite">
              {t(slice.rangeKey, slice.rangeParams)}
            </span>
            <span className={css.statusSpacer} />
            {/* 翻页后焦点留在同一个按钮上（按钮节点稳定，不重挂），故不做 focus() 搬迁 */}
            <Button
              variant="ghost"
              disabled={!slice.hasPrev || loading}
              onClick={() => { if (slice.hasPrev) load(slice.offset - slice.limit) }}
            >
              {t('coverageAudit.page.prev')}
            </Button>
            <Button
              variant="ghost"
              disabled={!slice.hasNext || loading}
              onClick={() => { if (slice.hasNext) load(slice.offset + slice.limit) }}
            >
              {t('coverageAudit.page.next')}
            </Button>
          </div>

          {/* 三空态必须分开：未知（没拿到总数）、确知为空（真的没有）、本页为空（页码落在数据外）——
              「0=真没有」与「没扫到」不许合流（AGENTS「两侧诚实」）。 */}
          {entriesTable}

          {(slice.total === 0 || rows.length === 0) && (
            <div className={css.actionRow}>
              <Button onClick={() => { load(offset, true) }} disabled={loading} loading={loading}>
                {t('coverageAudit.refresh')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
