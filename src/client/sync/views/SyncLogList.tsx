/**
 * 同步记录（UI v2 §8）—— **只留操作日志**。
 *
 * v1 的 `SyncHistoryView` 是两种行混在一张表里：快照类（apply / push / pull / rollback，
 * 主标识是 UUID）与自动同步类。v2 把**远端快照**搬进了产物库（那边有新鲜度更好的列表），
 * 所以这张表只剩「发生过什么」—— 一次同步、一次自动同步、一次回滚。
 *
 * 由此得到两处简化（不是为简化而简化，是行语义变了）：
 *  - 去掉「类型」列：原来它用来区分「快照 / 自动同步」，现在只剩操作日志，列宽让给明细；
 *  - 时间列从 116px 收到 104px：没有类型列之后整表变窄，时间不再被挤。
 *
 * 渲染模型仍在 `src/ui/sync-history-model.ts`（`projectSyncHistoryEntries` /
 * `summarizeSyncHistory`）—— 本组件只装配，判定一行不改。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { SyncApi, SyncHistoryEntry, AutosyncHistoryEntry } from '../api/sync-api.ts'
import {
  formatDateTime, formatDateTimeFull, midEllipsis, projectAutosyncEntry,
  projectSyncHistoryEntries, summarizeSyncHistory,
} from '../store/history-model.ts'
import type { TranslateNS } from '../../client-types.ts'
import { Badge, Button, Card, Empty, SectionTitle } from '../../common/primitives/ui.tsx'
import { RefreshIcon } from '../../common/primitives/Icon.tsx'
import { SkeletonTable } from '../../common/feedback/Skeleton.tsx'
import { ErrorBanner } from '../../common/feedback/ErrorBanner.tsx'
import { redact } from '../../../security/redaction.ts'
import css from '../../config-manager.module.css'

export interface SyncLogListProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /** 分区可读名映射（避免直接渲染裸 SectionId） */
  sectionName?: (id: string) => string
  /**
   * 受控滚动信号（2026-12-09）：页头失败条的「看详情」点一次 +1，本组件把**它所在的可滚动祖先**
   * 滚到自己的位置。
   *
   * 为什么不用 `scrollIntoView`：它会连带滚动**所有**可滚动祖先（`MoreMenu.tsx` 头注释记的
   * 2026-10-03 真机教训「选快照时整页跳走」）。这里只改一个容器的 `scrollTop`，
   * 且只改第一个真正能滚的祖先 —— 其它祖先一个都不动。
   */
  scrollSignal?: number
}

export function SyncLogList({ api, t, sectionName, scrollSignal }: SyncLogListProps): ReactNode {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [entries, setEntries] = useState<SyncHistoryEntry[]>([])
  /** 重载计数（错误态「重试」与卡头「刷新」都递增 → 重新拉一次 /sync/history） */
  const [reloadKey, setReloadKey] = useState(0)
  /** 表格外层（真正有行的那个分支才挂）：受控滚动的坐标锚点 */
  const rootRef = useRef<HTMLDivElement | null>(null)

  /**
   * 受控滚动：找第一个 `scrollHeight > clientHeight` 的祖先，按**两棵 rect 的差**算位移。
   * 用 rect 差而不是 `offsetTop`：`offsetTop` 相对 `offsetParent`，未必就是那个滚动容器
   * （页面里有一层 `position: relative` 就会算错）。
   *
   * `rootRef` 只在有行时挂上；加载中 / 出错 / 空列表时点「看详情」不动作 —— 那时也确实没有日志。
   */
  useEffect(() => {
    if (scrollSignal === undefined || scrollSignal <= 0) return
    const el = rootRef.current
    if (el === null) return
    let node: HTMLElement | null = el.parentElement
    while (node !== null) {
      if (node.scrollHeight > node.clientHeight + 1) {
        const delta = el.getBoundingClientRect().top - node.getBoundingClientRect().top
        node.scrollTop += delta - 8
        return
      }
      node = node.parentElement
    }
  }, [scrollSignal])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const data = await api.history()
        if (!cancelled) {
          setEntries(data.entries)
          setError(null)
          setLoading(false)
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        }
      }
    })()
    return () => { cancelled = true }
  }, [api, reloadKey])

  const rows = useMemo(() => projectSyncHistoryEntries(entries), [entries])
  const stats = useMemo(() => summarizeSyncHistory(rows), [rows])

  // 骨架只在「还没有任何行」时占位：手动刷新不该把整张卡换成骨架（用户会以为列表没了）
  if (loading && entries.length === 0) return <SkeletonTable label={t('common.loading')} />
  if (error !== null) {
    return (
      <ErrorBanner
        error={error}
        onRetry={() => { setReloadKey((k) => k + 1) }}
        retrying={loading}
        t={api.t}
      />
    )
  }
  if (rows.length === 0) {
    return (
      <Card className={css.fillCard}>
        <Empty>
          <strong>{t('history.empty')}</strong>
          <p>{t('history.emptyHint')}</p>
        </Empty>
      </Card>
    )
  }

  return (
    <Card className={css.fillCard}>
      {/* 条数只在下面那排统计徽章里给一次：标题里的 (12) 与「共 12 条」是同一个数，
          两处并列时用户要先比对才敢确定它们说的是同一件事 */}
      {/* 刷新走 SectionTitle 的 action 槽：它渲在标题同一行的右侧（内部自带推右的 spacer），
          垂直居中跟标题一致。 */}
      <SectionTitle
        title={t('history.title')}
        action={<Button size="sm" loading={loading} onClick={() => { setReloadKey((k) => k + 1) }}>
          <RefreshIcon size={12} />{' '}{t('history.refresh')}
        </Button>}
      />
      {/* 头部统计摘要（先扫结论）；失败/跳过仅在存在时出现，并给语义色 */}
      <div className={css.statRow} aria-label={t('history.stats.summary')}>
        <Badge kind="info">{t('history.stats.total', { count: String(stats.total) })}</Badge>
        <Badge kind="info">{t('history.stats.autosync', { count: String(stats.autosync) })}</Badge>
        {stats.failed > 0 && <Badge kind="error">{t('history.stats.failed', { count: String(stats.failed) })}</Badge>}
        {stats.skipped > 0 && <Badge kind="warn">{t('history.stats.skipped', { count: String(stats.skipped) })}</Badge>}
      </div>
      <div className={css.tableWrap} ref={rootRef}>
        <div className={css.tableScroll}>
          <table className={css.dataTable + ' ' + css.tableFixed + ' ' + css.tableCompact}>
            <thead>
              <tr>
                <th style={{ width: 104 }}>{t('history.colTime')}</th>
                <th>{t('history.colDetail')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                if (r.kind === 'autosync' && r.autosync !== undefined) {
                  return <AutosyncRow key={r.id} entry={r.autosync} t={t} sectionName={sectionName} />
                }
                return <OperationRow key={r.id} row={r} t={t} />
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  )
}

/** 一次人为操作（push / pull / apply / rollback）：时间 + 通道 + 分区数 + 操作 id。 */
function OperationRow({ row, t }: { row: SyncHistoryEntry; t: TranslateNS<'config-manager-sync'> }): ReactNode {
  return (
    <tr>
      {/* 等宽 11px + 固定列宽 → 单行不换行；title 给完整本地时间（含秒） */}
      <td className={css.dim} title={formatDateTimeFull(row.createdAt)}>
        <span className={css.mono + ' ' + css.syncLogTime}>{formatDateTime(row.createdAt)}</span>
      </td>
      <td>
        <div className={css.cellMain}>
          {/* UUID 中段省略（保留头尾，尾部才是区分信息），title 保留全文 */}
          <span className={css.cellTitle + ' ' + css.mono} title={row.id}>{midEllipsis(row.id)}</span>
          <span className={css.cellMeta}>
            <ChannelBadge transport={row.transport} t={t} />
            {row.sectionCount !== undefined && <>{row.sectionCount} {t('history.sectionCount')}</>}
          </span>
        </div>
      </td>
    </tr>
  )
}

/**
 * 自动同步行：引擎自己跑的同步（push / pull 成对），与人为操作区分开。
 * 全部取值来自 `projectAutosyncEntry` 的投影 —— 本组件不自己拼文案。
 */
function AutosyncRow({ entry, t, sectionName }: { entry: AutosyncHistoryEntry; t: TranslateNS<'config-manager-sync'>; sectionName?: (id: string) => string }): ReactNode {
  const row = projectAutosyncEntry(entry, t)
  return (
    <tr>
      {/* 与人为操作行一致的时间呈现（等宽 11px 单行 + title 完整本地时间） */}
      <td className={css.dim} title={formatDateTimeFull(row.createdAt)}>
        <span className={css.mono + ' ' + css.syncLogTime}>{formatDateTime(row.createdAt)}</span>
      </td>
      <td>
        <div className={css.cellMain}>
          <span className={css.cellTitle}>
            <ChannelBadge transport={entry.transport} t={t} />
            {' '}
            <Badge kind={row.badgeKind}>{t('history.kindAutosync')}</Badge>
            {' '}
            <Badge kind="info">{row.direction}</Badge>
            {' '}
            <Badge kind={row.badgeKind}>{row.status}</Badge>
            {row.forced === true && <>{' '}<Badge kind="warn">{t('history.autosyncForced')}</Badge></>}
            {entry.pushedSnapshotId !== undefined && <>{' · '}{t('history.autosyncPush')} <span className={css.mono} title={entry.pushedSnapshotId}>{midEllipsis(entry.pushedSnapshotId)}</span></>}
            {entry.pulledSnapshotId !== undefined && <>{' · '}{t('history.autosyncPull')} <span className={css.mono} title={entry.pulledSnapshotId}>{midEllipsis(entry.pulledSnapshotId)}</span></>}
          </span>
          {/* 第二行小字：跳过原因 / 错误 / 配置被拒说明（展示前统一脱敏，避免密钥碎片漏出） */}
          {row.skipReasonText !== undefined && <span className={css.hint}>{row.skipReasonText}</span>}
          {row.configIssue !== undefined && <span className={css.hint}>{t('history.autosyncConfigIssue', { issue: redact(row.configIssue) })}</span>}
          {/* 错误正文已经在这行显示，不再挂一份同样的 title（同一句话的第二种副本） */}
          {row.error !== undefined && <span className={css.hint}>{t('history.autosyncError', { error: '' })}{redact(row.error)}</span>}
        </div>
        {row.hasDetail && (
          <details>
            <summary>{t('history.detail')}</summary>
            <div className={css.reportList}>
              {row.conflictedSections !== undefined && row.conflictedSections.length > 0 && (
                <div>
                  <span className={css.fieldLabel}>{t('history.autosyncConflicted', { sections: '' })}</span>
                  <div className={css.statRow}>
                    {row.conflictedSections.map((sid) => <Badge key={sid} kind="warn">{sectionName !== undefined ? sectionName(sid) : sid}</Badge>)}
                  </div>
                </div>
              )}
              {row.heldSections !== undefined && row.heldSections.length > 0 && (
                <div>
                  <span className={css.fieldLabel}>{t('history.autosyncHeldSections', { sections: '' })}</span>
                  <div className={css.statRow}>
                    {row.heldSections.map((sid) => <Badge key={sid} kind="warn">{sectionName !== undefined ? sectionName(sid) : sid}</Badge>)}
                  </div>
                </div>
              )}
              {row.appliedSections !== undefined && row.appliedSections.length > 0 && (
                <div>
                  <span className={css.fieldLabel}>{t('history.autosyncApplied', { sections: '' })}</span>
                  <div className={css.statRow}>
                    {row.appliedSections.map((sid) => <Badge key={sid} kind="ok">{sectionName !== undefined ? sectionName(sid) : sid}</Badge>)}
                  </div>
                </div>
              )}
              {row.warnings !== undefined && row.warnings.length > 0 && (
                <div>
                  <span className={css.fieldLabel}>{t('history.autosyncWarnings')}</span>
                  {row.warnings.map((w, idx) => <div key={idx} className={css.hint}>{redact(w)}</div>)}
                </div>
              )}
              {row.configIssue !== undefined && (
                <div className={css.hint}>{t('history.autosyncConfigIssue', { issue: redact(row.configIssue) })}</div>
              )}
            </div>
          </details>
        )}
      </td>
    </tr>
  )
}

/** 通道徽章：git → GitHub，webdav → WebDAV，s3 → S3，gist → Gist；未知/缺失不渲染（不猜）。 */
function ChannelBadge({ transport, t }: { transport?: string; t: TranslateNS<'config-manager-sync'> }): ReactNode {
  if (transport === 'git') return <Badge kind="info">{t('history.channelGit')}</Badge>
  if (transport === 'webdav') return <Badge kind="info">{t('history.channelWebdav')}</Badge>
  if (transport === 's3') return <Badge kind="info">{t('history.channelS3')}</Badge>
  if (transport === 'gist') return <Badge kind="info">{t('history.channelGist')}</Badge>
  return null
}
