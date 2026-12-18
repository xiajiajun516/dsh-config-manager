/**
 * 可撤销的同步操作 · 全量子视图（同步 tab 内）。
 *
 * 服务端 cursor 分页 + 路径搜索/来源/分区/时间筛选；不提供多选或批量撤销。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Button, Empty, Spinner } from '../../common/primitives/ui.tsx'
import { ErrorBanner } from '../../common/feedback/ErrorBanner.tsx'
import { PageHeader } from '../../common/layout/PageHeader.tsx'
import { Toolbar } from '../../common/layout/Toolbar.tsx'
import { SearchInput } from '../../common/controls/SearchInput.tsx'
import { Select } from '../../common/primitives/Select.tsx'
import { SECTION_LABEL_KEY, sectionLabeler } from '../../common/data/section-labels.ts'
import { redact } from '../../../security/redaction.ts'
import type { ChangeSource } from '../../../sync/v2/contracts.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { SyncV2UndoListRequest, SyncV2UndoTxSummary } from '../../../sync/v2/view-types.ts'
import type { SyncApi } from '../sync-api.ts'
import { SyncUndoDialog } from './SyncUndoDialog.tsx'
import { UndoList } from './SyncUndoRow.tsx'
import { unavailableReasonText } from './v2-labels.ts'
import css from '../../config-manager.module.css'

export interface SyncUndoListPageProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  refreshKey: string | number
  onBack: () => void
  onAfterUndo: () => void
}

type SourceFilter = 'all' | ChangeSource
type SectionFilter = 'all' | SectionId
type TimeFilter = 'all' | 'day' | 'week' | 'month'

const PAGE_SIZE = 20
const SECTION_IDS = Object.keys(SECTION_LABEL_KEY) as SectionId[]

function sinceOf(range: TimeFilter, now: number): string | undefined {
  if (range === 'all') return undefined
  if (range === 'day') {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    return start.toISOString()
  }
  const days = range === 'week' ? 7 : 30
  return new Date(now - days * 24 * 60 * 60 * 1000).toISOString()
}

export function SyncUndoListPage({
  api,
  t,
  cmT,
  refreshKey,
  onBack,
  onAfterUndo,
}: SyncUndoListPageProps) {
  const [txs, setTxs] = useState<readonly SyncV2UndoTxSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<SourceFilter>('all')
  const [section, setSection] = useState<SectionFilter>('all')
  const [timeRange, setTimeRange] = useState<TimeFilter>('all')
  const [reloadKey, setReloadKey] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)

  const sectionName = useMemo(() => sectionLabeler(cmT), [cmT])
  const hasFilters = query.trim() !== '' || source !== 'all' || section !== 'all' || timeRange !== 'all'

  const requestFor = useCallback((cursor?: string): SyncV2UndoListRequest => {
    const since = sinceOf(timeRange, Date.now())
    const trimmed = query.trim()
    return {
      limit: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
      ...(trimmed === '' ? {} : { query: trimmed }),
      ...(source === 'all' ? {} : { source }),
      ...(section === 'all' ? {} : { sectionId: section }),
      ...(since === undefined ? {} : { since }),
    }
  }, [query, section, source, timeRange])

  const loadFirst = useCallback(async (): Promise<void> => {
    setLoading(true)
    setErrorText(null)
    try {
      const answer = await api.listSyncV2UndoTxs(requestFor())
      if (answer.available) {
        setTxs(answer.data.txs)
        setNextCursor(answer.data.nextCursor)
        return
      }
      setTxs([])
      setNextCursor(null)
      setErrorText(redact(unavailableReasonText(answer.reason, answer.detail, t)))
    } catch (err) {
      setTxs([])
      setNextCursor(null)
      setErrorText(redact(err instanceof Error ? err.message : String(err)))
    } finally {
      setLoading(false)
    }
  }, [api, requestFor, t])

  useEffect(() => {
    void loadFirst()
  }, [loadFirst, refreshKey, reloadKey])

  const loadMore = useCallback(async (): Promise<void> => {
    if (nextCursor === null || loadingMore) return
    setLoadingMore(true)
    try {
      const answer = await api.listSyncV2UndoTxs(requestFor(nextCursor))
      if (answer.available) {
        setTxs((prev) => [...prev, ...answer.data.txs])
        setNextCursor(answer.data.nextCursor)
        setErrorText(null)
        return
      }
      setErrorText(redact(unavailableReasonText(answer.reason, answer.detail, t)))
    } catch (err) {
      setErrorText(redact(err instanceof Error ? err.message : String(err)))
    } finally {
      setLoadingMore(false)
    }
  }, [api, loadingMore, nextCursor, requestFor, t])

  const resetFilters = (): void => {
    setQuery('')
    setSource('all')
    setSection('all')
    setTimeRange('all')
  }

  return (
    <>
      <PageHeader
        title={t('undo.listTitle')}
        description={t('undo.listDescription')}
        onBack={onBack}
        backLabel={t('undo.backToSync')}
      />
      <Toolbar
        searchFirst
        filters={(
          <>
            <Select
              className={css.undoFilterSelect}
              value={source}
              onChange={(next) => { setSource(next as SourceFilter) }}
              ariaLabel={t('undo.filter.source')}
              options={[
                { value: 'all', label: t('undo.filter.allSources') },
                { value: 'remote', label: t('undo.source.remote') },
                { value: 'merge', label: t('undo.source.merge') },
                { value: 'delete', label: t('undo.source.delete') },
                { value: 'local', label: t('undo.source.local') },
              ]}
            />
            <Select
              className={css.undoFilterSelect}
              value={section}
              onChange={(next) => { setSection(next as SectionFilter) }}
              ariaLabel={t('undo.filter.section')}
              options={[
                { value: 'all', label: t('undo.filter.allSections') },
                ...SECTION_IDS.map((id) => ({ value: id, label: sectionName(id) })),
              ]}
            />
            <Select
              className={css.undoFilterSelect}
              value={timeRange}
              onChange={(next) => { setTimeRange(next as TimeFilter) }}
              ariaLabel={t('undo.filter.time')}
              options={[
                { value: 'all', label: t('undo.filter.allTime') },
                { value: 'day', label: t('undo.filter.today') },
                { value: 'week', label: t('undo.filter.week') },
                { value: 'month', label: t('undo.filter.month') },
              ]}
            />
          </>
        )}
        search={(
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('undo.searchPlaceholder')}
            label={t('undo.searchPlaceholder')}
          />
        )}
      />

      {errorText !== null && (
        <ErrorBanner
          error={errorText}
          onRetry={() => { setReloadKey((n) => n + 1) }}
          retrying={loading}
          t={api.t}
        />
      )}

      {loading && txs.length === 0 && errorText === null && <Spinner label={t('undo.listLoading')} />}

      {!loading && txs.length === 0 && errorText === null && (
        <>
          <Empty hint={hasFilters ? t('undo.emptyHint') : undefined}>
            {hasFilters ? t('undo.noMatch') : t('undo.empty')}
          </Empty>
          {hasFilters && (
            <div className={css.undoLoadMore}>
              <Button size="sm" onClick={resetFilters}>{t('undo.clearFilters')}</Button>
            </div>
          )}
        </>
      )}

      {txs.length > 0 && (
        <div className={css.undoScroll}>
          <UndoList
            api={api}
            t={t}
            cmT={cmT}
            txs={txs}
            expandedId={expandedId}
            onToggle={(txId) => { setExpandedId((current) => (current === txId ? null : txId)) }}
            onUndo={(txId) => { setSelectedTxId(txId) }}
            ariaLabel={t('undo.listTitle')}
          />
        </div>
      )}

      {nextCursor !== null && (
        <div className={css.undoLoadMore}>
          <Button size="sm" loading={loadingMore} onClick={() => { void loadMore() }}>
            {t('undo.loadMore')}
          </Button>
        </div>
      )}

      <SyncUndoDialog
        open={selectedTxId !== null}
        txId={selectedTxId}
        api={api}
        t={t}
        onClose={() => { setSelectedTxId(null) }}
        onApplied={() => {
          setSelectedTxId(null)
          setExpandedId(null)
          setReloadKey((n) => n + 1)
          onAfterUndo()
        }}
      />
    </>
  )
}
