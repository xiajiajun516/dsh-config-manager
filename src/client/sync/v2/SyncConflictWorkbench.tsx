/**
 * 「未裁决冲突」工作台（同步 tab 内子视图）。
 *
 * 只列出 open 冲突；resolved-pending 单独用一条提示说明「已裁决、等待下一轮同步落地」。
 * 搜索/类型/分区在已加载列表上过滤；证据按需调现有三方接口并复用 `SyncConflictDetail`。
 * 批量裁决只允许所有选中项共有的 keep-local / use-remote，先确认、分块调用、逐项回报失败。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Badge, Banner, Button, Checkbox, Empty, Spinner } from '../../common/primitives/ui.tsx'
import { ErrorBanner } from '../../common/feedback/ErrorBanner.tsx'
import { RowList } from '../../common/layout/RowList.tsx'
import { PageHeader } from '../../common/layout/PageHeader.tsx'
import { Toolbar } from '../../common/layout/Toolbar.tsx'
import { SearchInput } from '../../common/controls/SearchInput.tsx'
import { Select } from '../../common/primitives/Select.tsx'
import { ExpandChevron } from '../../common/primitives/Icon.tsx'
import { Modal } from '../../common/primitives/Modal.tsx'
import { Collapse } from '../../common/primitives/Motion.tsx'
import { SECTION_LABEL_KEY, sectionLabeler } from '../../common/data/section-labels.ts'
import { redact } from '../../../security/redaction.ts'
import { SYNC_V2_CONFLICT_BATCH_MAX_ITEMS } from '../../../sync/v2/view-types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type {
  SyncV2ConflictBatchChoice,
  SyncV2ConflictBatchFailed,
  SyncV2ConflictSummary,
} from '../../../sync/v2/view-types.ts'
import {
  CONFLICT_KIND_KEYS,
  availableConflictChoices,
  commonBatchConflictChoices,
  conflictKindKeyOf,
  openConflicts,
} from '../../../ui/sync-v2/conflict-view.ts'
import type { ConflictKindKey } from '../../../ui/sync-v2/conflict-view.ts'
import { SyncConflictEvidence } from './SyncConflictEvidence.tsx'
import { conflictResolveFailureKey, conflictResolveFailureText, unavailableReasonText } from './v2-labels.ts'
import {
  CONFLICT_BATCH_FAILURE_KEYS,
  CONFLICT_CHOICE_LABEL_KEYS,
  CONFLICT_KIND_LABEL_KEYS,
  conflictChoiceHintKey,
} from './conflict-labels.ts'
import type { SyncApi, SyncV2ConflictResolutionChoice } from '../sync-api.ts'
import { SyncV2UnavailableError } from '../sync-api.ts'
import css from '../../config-manager.module.css'

export interface SyncConflictWorkbenchProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  onBack: () => void
  /** 裁决成功后通知壳层刷新同步页顶部/状态 */
  onAfterResolve: () => void
}

type KindFilter = 'all' | ConflictKindKey
type SectionFilter = 'all' | 'unknown' | SectionId

interface BatchResultView {
  readonly applied: number
  readonly failed: readonly SyncV2ConflictBatchFailed[]
  readonly errorText: string | null
}

const SECTION_IDS = Object.keys(SECTION_LABEL_KEY) as SectionId[]
const FAILED_PREVIEW_LIMIT = 5

export function SyncConflictWorkbench({
  api,
  t,
  cmT,
  onBack,
  onAfterResolve,
}: SyncConflictWorkbenchProps) {
  const [conflicts, setConflicts] = useState<readonly SyncV2ConflictSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>('all')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [expandedPath, setExpandedPath] = useState<string | null>(null)
  const [resolvingPath, setResolvingPath] = useState<string | null>(null)
  const [batchConfirm, setBatchConfirm] = useState<SyncV2ConflictBatchChoice | null>(null)
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null)
  const [batchResult, setBatchResult] = useState<BatchResultView | null>(null)

  const sectionName = useMemo(() => sectionLabeler(cmT), [cmT])

  const load = useCallback(async (): Promise<readonly SyncV2ConflictSummary[] | null> => {
    try {
      const answer = await api.listSyncV2Conflicts()
      if (answer.available) {
        setConflicts(answer.data.conflicts)
        setErrorText(null)
        return answer.data.conflicts
      }
      setErrorText(redact(unavailableReasonText(answer.reason, answer.detail, t)))
      return null
    } catch (err) {
      setErrorText(redact(err instanceof Error ? err.message : String(err)))
      return null
    }
  }, [api, t])

  useEffect(() => {
    let alive = true
    setLoading(true)
    void load().finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [load])

  useEffect(() => {
    setSelected(new Set())
  }, [query, kindFilter, sectionFilter])

  const open = useMemo(() => openConflicts(conflicts), [conflicts])
  const pendingCount = useMemo(() => conflicts.filter((c) => c.state === 'resolved-pending').length, [conflicts])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return open.filter((item) => {
      if (kindFilter !== 'all' && conflictKindKeyOf(item) !== kindFilter) return false
      if (sectionFilter === 'unknown') {
        if (item.sectionId !== undefined) return false
      } else if (sectionFilter !== 'all' && item.sectionId !== sectionFilter) {
        return false
      }
      if (needle !== '' && !item.path.toLowerCase().includes(needle)) return false
      return true
    })
  }, [kindFilter, open, query, sectionFilter])

  const groups = useMemo(() => CONFLICT_KIND_KEYS
    .map((kind) => ({ kind, items: filtered.filter((item) => conflictKindKeyOf(item) === kind) }))
    .filter((group) => group.items.length > 0), [filtered])

  const selectedOpen = useMemo(() => open.filter((item) => selected.has(item.path)), [open, selected])
  const batchChoices = useMemo(() => commonBatchConflictChoices(selectedOpen), [selectedOpen])
  const allSelected = filtered.length > 0 && filtered.every((item) => selected.has(item.path))
  const someSelected = filtered.some((item) => selected.has(item.path))

  const sectionDescription = useMemo(() => {
    const ids = [...new Set(open.map((item) => item.sectionId).filter((id): id is SectionId => id !== undefined))]
    return ids.length > 0 ? ids.map((id) => sectionName(id)).join(t('common.listSeparator')) : t('v2Conflict.unknownSection')
  }, [open, sectionName, t])

  const toggleSelectAll = (checked: boolean): void => {
    if (!checked) {
      setSelected(new Set())
      return
    }
    setSelected(new Set(filtered.map((item) => item.path)))
  }

  const toggleRow = (path: string, checked: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(path)
      else next.delete(path)
      return next
    })
  }

  const toggleEvidence = useCallback((path: string): void => {
    setExpandedPath((current) => (current === path ? null : path))
  }, [])

  const resolveOne = useCallback(async (item: SyncV2ConflictSummary, choice: SyncV2ConflictResolutionChoice): Promise<void> => {
    setResolvingPath(item.path)
    setErrorText(null)
    try {
      const answer = await api.resolveSyncV2Conflict(item.path, choice, item.planId)
      if (answer.available) {
        setSelected((prev) => {
          const next = new Set(prev)
          next.delete(item.path)
          return next
        })
        await load()
        onAfterResolve()
        return
      }
      const key = conflictResolveFailureKey(answer)
      if (key === 'v2Conflict.planChanged' || key === 'v2Conflict.reason.notFound') {
        setErrorText(redact(conflictResolveFailureText(answer, t)))
        await load()
        return
      }
      setErrorText(redact(conflictResolveFailureText(answer, t)))
    } catch (err) {
      const msg = err instanceof SyncV2UnavailableError
        ? unavailableReasonText(err.unavailableReason, err.detail, t)
        : err instanceof Error ? err.message : String(err)
      setErrorText(redact(msg))
    } finally {
      setResolvingPath(null)
    }
  }, [api, load, onAfterResolve, t])

  const runBatch = useCallback(async (): Promise<void> => {
    if (batchConfirm === null || batchRunning) return
    const choice = batchConfirm
    const targets = selectedOpen
    setBatchRunning(true)
    setBatchResult(null)
    setErrorText(null)
    setBatchProgress({ done: 0, total: targets.length })
    const appliedCount = { value: 0 }
    const failed: SyncV2ConflictBatchFailed[] = []
    let hardError: string | null = null
    try {
      for (let start = 0; start < targets.length; start += SYNC_V2_CONFLICT_BATCH_MAX_ITEMS) {
        const chunk = targets.slice(start, start + SYNC_V2_CONFLICT_BATCH_MAX_ITEMS)
        const answer = await api.resolveSyncV2ConflictBatch(
          chunk.map((item) => ({ path: item.path, planId: item.planId })),
          choice,
        )
        if (!answer.available) {
          hardError = redact(unavailableReasonText(answer.reason, answer.detail, t))
          break
        }
        appliedCount.value += answer.data.applied.length
        failed.push(...answer.data.failed)
        setBatchProgress({ done: Math.min(start + chunk.length, targets.length), total: targets.length })
      }
    } catch (err) {
      hardError = redact(err instanceof Error ? err.message : String(err))
    }
    setBatchRunning(false)
    setBatchConfirm(null)
    setBatchProgress(null)
    setBatchResult({ applied: appliedCount.value, failed, errorText: hardError })
    setSelected(new Set(failed.map((item) => item.path)))
    setExpandedPath(null)
    await load()
    if (appliedCount.value > 0 || failed.length > 0) onAfterResolve()
  }, [api, batchConfirm, batchRunning, load, onAfterResolve, selectedOpen, t])

  const batchChoiceLabel = batchConfirm === null ? '' : t(CONFLICT_CHOICE_LABEL_KEYS[batchConfirm])

  return (
    <>
      <PageHeader
        title={t('v2Conflict.title')}
        description={loading && conflicts.length === 0
          ? undefined
          : t('v2Conflict.workbenchSubtitle', {
              n: String(open.length),
              sections: sectionDescription,
            })}
        onBack={onBack}
        backLabel={t('v2Conflict.backToSync')}
      />

      <Toolbar
        searchFirst
        filters={(
          <>
            <Select
              className={css.undoFilterSelect}
              value={kindFilter}
              onChange={(next) => { setKindFilter(next as KindFilter) }}
              ariaLabel={t('v2Conflict.filter.kind')}
              options={[
                { value: 'all', label: t('v2Conflict.filter.allKinds') },
                ...CONFLICT_KIND_KEYS.map((kind) => ({ value: kind, label: t(CONFLICT_KIND_LABEL_KEYS[kind]) })),
              ]}
            />
            <Select
              className={css.undoFilterSelect}
              value={sectionFilter}
              onChange={(next) => { setSectionFilter(next as SectionFilter) }}
              ariaLabel={t('v2Conflict.filter.section')}
              options={[
                { value: 'all', label: t('v2Conflict.filter.allSections') },
                { value: 'unknown', label: t('v2Conflict.unknownSection') },
                ...SECTION_IDS.map((id) => ({ value: id, label: sectionName(id) })),
              ]}
            />
          </>
        )}
        search={(
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('v2Conflict.searchPlaceholder')}
            label={t('v2Conflict.searchPlaceholder')}
          />
        )}
      />

      {errorText !== null && (
        <ErrorBanner
          error={errorText}
          onRetry={() => { void load() }}
          t={api.t}
        />
      )}

      {batchResult !== null && (
        <Banner kind={batchResult.failed.length > 0 || batchResult.errorText !== null ? 'warn' : 'info'}>
          <div>
            {batchResult.errorText !== null && (
              <div>
                {t('v2Conflict.batchError')}{t('common.labelSeparator')}{redact(batchResult.errorText)}
              </div>
            )}
            {(batchResult.applied > 0 || batchResult.failed.length > 0) && (
              <div>
                {batchResult.failed.length === 0
                  ? t('v2Conflict.batchAllApplied', { applied: String(batchResult.applied) })
                  : t('v2Conflict.batchPartial', {
                      applied: String(batchResult.applied),
                      failed: String(batchResult.failed.length),
                    })}
              </div>
            )}
            {batchResult.failed.length > 0 && (
              <ul className={css.conflictWbFailedList}>
                {batchResult.failed.slice(0, FAILED_PREVIEW_LIMIT).map((item) => (
                  <li key={item.path}>
                    {t('v2Conflict.failedLine', {
                      path: item.path,
                      reason: t(CONFLICT_BATCH_FAILURE_KEYS[item.reason]),
                    })}
                  </li>
                ))}
                {batchResult.failed.length > FAILED_PREVIEW_LIMIT && (
                  <li>{t('v2Conflict.failedMore', { n: String(batchResult.failed.length - FAILED_PREVIEW_LIMIT) })}</li>
                )}
              </ul>
            )}
          </div>
        </Banner>
      )}

      {pendingCount > 0 && (
        <Banner kind="info">{t('v2Conflict.pendingBanner', { n: String(pendingCount) })}</Banner>
      )}

      {selectedOpen.length > 0 && (
        <div className={css.conflictWbBatch}>
          <span className={css.conflictWbBatchCount}>
            {t('v2Conflict.selectedCount', { n: String(selectedOpen.length) })}
          </span>
          <span className={css.hint}>{t('v2Conflict.batchHint')}</span>
          <span className={css.statusSpacer} />
          <Button
            size="sm"
            disabled={batchRunning || resolvingPath !== null}
            onClick={() => { setSelected(new Set()) }}
          >
            {t('v2Conflict.clearSelection')}
          </Button>
          {batchChoices.map((choice) => (
            <Button
              key={choice}
              size="sm"
              variant={choice === 'use-remote' ? 'primary' : 'ghost'}
              disabled={batchRunning || resolvingPath !== null}
              onClick={() => { setBatchConfirm(choice) }}
            >
              {t('v2Conflict.batchAction', { action: t(CONFLICT_CHOICE_LABEL_KEYS[choice]), n: String(selectedOpen.length) })}
            </Button>
          ))}
        </div>
      )}

      {loading && conflicts.length === 0 && <Spinner label={t('common.loading')} />}

      {!loading && open.length === 0 && pendingCount === 0 && errorText === null && (
        <Empty>{t('v2Conflict.empty')}</Empty>
      )}

      {conflicts.length > 0 && (
        <div className={css.conflictWbList}>
          {filtered.length > 0 && (
            <div className={css.conflictWbListHead}>
              <Checkbox
                checked={allSelected}
                indeterminate={someSelected && !allSelected}
                onChange={toggleSelectAll}
                label={t('v2Conflict.selectAll', { n: String(filtered.length) })}
              />
              <span className={css.statusSpacer} />
              <span>{t('v2Conflict.filteredCount', { n: String(filtered.length) })}</span>
            </div>
          )}
          {filtered.length === 0 && (
            <Empty>{t('v2Conflict.noMatch')}</Empty>
          )}
          {groups.map((group) => (
            <div key={group.kind}>
              <div className={css.conflictWbGroupHead}>
                <span>{t(CONFLICT_KIND_LABEL_KEYS[group.kind])}</span>
                <Badge kind="warn">{t('v2Conflict.groupCount', { n: String(group.items.length) })}</Badge>
              </div>
              <RowList
                items={group.items.map((item) => {
                  const expanded = expandedPath === item.path
                  const choices = availableConflictChoices(item)
                  const evidenceId = `conflict-evidence-${item.planId}`
                  return {
                    id: item.path,
                    content: (
                      <div className={css.conflictWbRowMain}>
                        <Checkbox
                          checked={selected.has(item.path)}
                          onChange={(checked) => { toggleRow(item.path, checked) }}
                          label=""
                          ariaLabel={t('v2Conflict.selectRow', { path: item.path })}
                        />
                        <div className={css.conflictWbRowText}>
                          <span className={`${css.mono} ${css.conflictWbPath}`} title={item.path}>{item.path}</span>
                        </div>
                      </div>
                    ),
                    below: (
                      <Collapse open={expanded} id={evidenceId} className={css.conflictWbEvidence}>
                        <div className={css.conflictWbEvidenceInner}>
                          <SyncConflictEvidence api={api} t={t} item={item} expanded={expanded} />
                        </div>
                      </Collapse>
                    ),
                    actions: (
                      <>
                        {choices.map((choice) => {
                          const hintKey = conflictChoiceHintKey(choice, item)
                          return (
                            <Button
                              key={choice}
                              size="sm"
                              variant={choice === 'delete' ? 'danger' : 'ghost'}
                              disabled={resolvingPath !== null || batchRunning}
                              title={hintKey === null ? undefined : t(hintKey)}
                              onClick={() => { void resolveOne(item, choice) }}
                            >
                              {t(CONFLICT_CHOICE_LABEL_KEYS[choice])}
                            </Button>
                          )
                        })}
                        <button
                          type="button"
                          className={css.iconBtn}
                          data-size="sm"
                          aria-expanded={expanded}
                          aria-controls={evidenceId}
                          aria-label={expanded ? t('v2Conflict.collapseEvidence') : t('v2Conflict.expandEvidence')}
                          title={expanded ? t('v2Conflict.collapseEvidence') : t('v2Conflict.expandEvidence')}
                          onClick={() => { toggleEvidence(item.path) }}
                        >
                          <ExpandChevron open={expanded} size={14} />
                        </button>
                      </>
                    ),
                  }
                })}
              />
            </div>
          ))}
        </div>
      )}

      <Modal
        open={batchConfirm !== null}
        onClose={() => { if (!batchRunning) setBatchConfirm(null) }}
        title={t('v2Conflict.batchConfirmTitle')}
        size="sm"
        busy={batchRunning}
      >
        <Modal.Header
          title={t('v2Conflict.batchConfirmTitle')}
          closeLabel={t('common.close')}
          onClose={() => { if (!batchRunning) setBatchConfirm(null) }}
          closeDisabled={batchRunning}
        />
        <Modal.Body>
          <Banner kind="info">
            {t('v2Conflict.batchConfirmBody', {
              n: String(selectedOpen.length),
              action: batchChoiceLabel,
            })}
          </Banner>
          {batchProgress !== null && (
            <div className={css.hint}>
              {t('v2Conflict.batchProgress', {
                done: String(batchProgress.done),
                total: String(batchProgress.total),
              })}
            </div>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={batchRunning} onClick={() => { setBatchConfirm(null) }}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={batchRunning} onClick={() => { void runBatch() }}>
            {t('v2Conflict.batchConfirm')}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  )
}
