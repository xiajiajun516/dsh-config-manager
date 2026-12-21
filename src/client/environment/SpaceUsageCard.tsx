/**
 * 环境 › 空间：统一「占用与删除」单卡页面（2026-12-21 批准 mockup）。
 *
 * 结构：一张 Card 占满 `.pageContent` —— 固定头部（标题/合计/快捷/刷新）→ 可滚动 15 行列表
 * （自带常显滚动条）→ 固定底栏（已选/预计释放/含不可恢复项 + 立即清理）。
 * 数据：GET /disk-usage + GET /sync/v2/ledger；写入：磁盘按区删除 preview/apply 与账本 wipe。
 * 所有业务判定在 `src/ui/environment/space-delete-view.ts`（node 单测），本组件只做状态与装配。
 */
import { useEffect, useRef, useState } from 'react'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import type { SyncApi } from '../sync/sync-api.ts'
import type { DiskUsageReport } from '../../core/disk-usage.ts'
import type { SyncV2LedgerSpaceStats } from '../../sync/v2/view-types.ts'
import { redact } from '../../security/redaction.ts'
import { formatBytes } from '../../ui/report.ts'
import {
  SPACE_LEDGER_ROW_ID,
  buildSpaceDeleteModel,
  planSpaceDelete,
  resolveSpaceDeleteOutcome,
  spaceDeleteConfirmModel,
  spaceDeleteDismissFailure,
  spaceDeleteDoneText,
  spaceDeleteQuickToggle,
  spaceDeleteRequestError,
  spaceDeleteResultNotice,
  spaceDeleteSelection,
  spaceDeleteSyncWipeReason,
  type DiskDeleteApplyResponse,
  type DiskDeletePreviewResponse,
  type SpaceDeleteConfirmModel,
  type SpaceDeleteNotice,
  type SpaceDeletePlan,
  type SpaceDeleteRow,
  type SpaceDeleteRowId,
  type SpaceDeleteSyncText,
  type SyncLedgerWipePreview,
} from '../../ui/environment/space-delete-view.ts'
import { Badge, Banner, Button, Card, Chip, IconButton } from '../common/primitives/ui.tsx'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { Skeleton, SkeletonRows } from '../common/feedback/Skeleton.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { SpaceDeleteDialog } from './SpaceDeleteDialog.tsx'
import css from '../config-manager.module.css'

export interface SpaceUsageCardProps {
  api: ConfigManagerApi
  /** 宿主未注入同步 API/文案时账本行按不可用降级，其余磁盘行照常工作。 */
  syncApi?: SyncApi
  syncT?: TranslateNS<'config-manager-sync'>
}

interface PendingConfirm {
  selectedIds: SpaceDeleteRowId[]
  previewTotalBytes: number
  plan: SpaceDeletePlan
  diskPlanId?: string
  ledgerPlanId?: string
}

type PreviewOutcome<T> = { ok: true; data: T } | { ok: false; message: string }

function rowTag(row: SpaceDeleteRow) {
  if (row.tagKind === 'neutral') return <Chip>{row.tagLabel}</Chip>
  const kind = row.tagKind === 'ok' ? 'ok' : row.tagKind === 'warn' ? 'warn' : 'error'
  return <Badge kind={kind}>{row.tagLabel}</Badge>
}

function errorDetail(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error))
}

export function SpaceUsageCard({ api, syncApi, syncT }: SpaceUsageCardProps) {
  const t = api.t
  const [diskStatus, setDiskStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [report, setReport] = useState<DiskUsageReport | null>(null)
  const [diskError, setDiskError] = useState<string | null>(null)
  const [ledgerStatus, setLedgerStatus] = useState<'loading' | 'ready' | 'error'>(syncApi === undefined ? 'error' : 'loading')
  const [ledgerStats, setLedgerStats] = useState<SyncV2LedgerSpaceStats | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [failedReasons, setFailedReasons] = useState<Readonly<Record<string, string>>>({})
  const [failureSummary, setFailureSummary] = useState<{ deletedCount: number; freedBytes: number } | null>(null)
  const [notice, setNotice] = useState<SpaceDeleteNotice | null>(null)
  const [pending, setPending] = useState<PendingConfirm | null>(null)
  const [ack, setAck] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const mountedRef = useRef(true)
  const listRef = useRef<HTMLDivElement | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const dialogReturnFocusRef = useRef<HTMLElement | null>(null)
  const dialogFallbackFocusRef = useRef<HTMLElement | null>(null)
  const diskSeq = useRef(0)
  const ledgerSeq = useRef(0)

  const syncText: SpaceDeleteSyncText | undefined = syncT === undefined
    ? undefined
    : (key, params) => syncT(key, params)
  const deps = { t, syncT: syncText, formatBytes, redact }
  const model = buildSpaceDeleteModel(
    { report, ledger: ledgerStats, ledgerStatus, selected, deletedIds, failedReasons },
    deps,
  )
  const selection = spaceDeleteSelection(model.rows)
  const quick = spaceDeleteQuickToggle(model.rows)
  const loading = diskStatus === 'loading'

  const loadDisk = (fresh: boolean, quiet: boolean): void => {
    const seq = ++diskSeq.current
    if (!quiet) {
      setDiskStatus('loading')
      setDiskError(null)
    }
    void api.getDiskUsage(fresh).then(
      (next) => {
        if (!mountedRef.current || seq !== diskSeq.current) return
        setReport(next)
        setDiskStatus('ready')
        setDiskError(null)
      },
      (err: unknown) => {
        if (!mountedRef.current || seq !== diskSeq.current) return
        if (quiet && report !== null) {
          setNotice({ kind: 'error', text: t('spaceDelete.loadFailed') })
          return
        }
        setDiskStatus('error')
        setDiskError(errorDetail(err))
      },
    )
  }

  const loadLedger = (quiet: boolean): void => {
    if (syncApi === undefined) {
      setLedgerStatus('error')
      setLedgerStats(null)
      return
    }
    const seq = ++ledgerSeq.current
    if (!quiet) {
      setLedgerStatus((current) => (current === 'ready' ? current : 'loading'))
    }
    void syncApi.getSyncV2LedgerSpace().then(
      (result) => {
        if (!mountedRef.current || seq !== ledgerSeq.current) return
        if (!result.available) {
          setLedgerStatus('error')
          setLedgerStats(null)
          return
        }
        setLedgerStats(result.data)
        setLedgerStatus('ready')
      },
      (err: unknown) => {
        if (!mountedRef.current || seq !== ledgerSeq.current) return
        setLedgerStatus('error')
        setLedgerStats(null)
      },
    )
  }

  const quietRefresh = (): void => {
    loadDisk(true, true)
    loadLedger(true)
  }

  useEffect(() => {
    mountedRef.current = true
    loadDisk(false, false)
    loadLedger(false)
    return () => {
      mountedRef.current = false
      diskSeq.current += 1
      ledgerSeq.current += 1
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, syncApi])

  // 数据刷新后剔除已变禁用/不可用的勾选（失败项字节仍在，不会被剔除）。
  const allowedKey = model.rows.filter((row) => !row.disabled).map((row) => row.id).join('|')
  useEffect(() => {
    if (deleting) return
    setSelected((prev) => {
      const allowed = new Set<string>(allowedKey === '' ? [] : allowedKey.split('|'))
      let changed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (allowed.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [allowedKey, deleting])

  const refreshAll = (): void => {
    if (loading || previewing || deleting) return
    setNotice(null)
    setFailedReasons({})
    setFailureSummary(null)
    setDeletedIds(new Set())
    setPending(null)
    setAck(false)
    loadDisk(true, false)
    loadLedger(false)
  }

  /** 取消勾选（单行或快捷）时同步清掉失败原因，并按剩余失败项重算/清空 warn 横幅。 */
  const dismissFailures = (ids: readonly string[]): void => {
    const present = ids.filter((id) => failedReasons[id] !== undefined)
    if (present.length === 0) return
    let next: { failureReasons: Record<string, string>; notice: SpaceDeleteNotice | null } = {
      failureReasons: { ...failedReasons },
      notice: null,
    }
    for (const id of present) {
      const step = spaceDeleteDismissFailure(next.failureReasons, id, failureSummary, deps)
      next = { failureReasons: step.failureReasons, notice: step.notice }
    }
    setFailedReasons(next.failureReasons)
    if (notice !== null && notice.kind === 'warn') {
      setNotice(next.notice)
      if (next.notice === null) setFailureSummary(null)
    }
  }

  const toggleRow = (row: SpaceDeleteRow, checked: boolean): void => {
    if (deleting || previewing || row.disabled || row.undeletable) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(row.id)
      else next.delete(row.id)
      return next
    })
    if (!checked) dismissFailures([row.id])
  }

  const toggleQuick = (): void => {
    if (loading || previewing || deleting || quick.disabled) return
    const selecting = !quick.allSelected
    setSelected((prev) => {
      const next = new Set(prev)
      if (!selecting) {
        for (const id of quick.selectableIds) next.delete(id)
      } else {
        for (const id of quick.selectableIds) next.add(id)
      }
      return next
    })
    if (!selecting) dismissFailures(quick.selectableIds)
    if (selecting) {
      const firstId = quick.selectableIds[0]
      if (firstId !== undefined) {
        requestAnimationFrame(() => {
          if (!mountedRef.current) return
          const list = listRef.current
          const target = list?.querySelector<HTMLElement>(`[data-row-id="${firstId}"]`)
          if (list === null || list === undefined || target === null || target === undefined) return
          const listRect = list.getBoundingClientRect()
          const rowRect = target.getBoundingClientRect()
          if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top
          else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom
        })
      }
    }
  }

  const failPreview = (message: string): void => {
    setPreviewing(false)
    setNotice({ kind: 'error', text: message })
    toast.error(message)
    quietRefresh()
  }

  const startPreview = (): void => {
    if (loading || previewing || deleting || selection.count === 0) return
    // 触发按钮在 preview 期间会被 disabled 并丢焦点；在禁用前记下它，弹窗关闭后还原。
    const active = document.activeElement
    dialogReturnFocusRef.current = active instanceof HTMLElement && active !== document.body
      ? active
      : footerRef.current?.querySelector<HTMLElement>('button') ?? null
    dialogFallbackFocusRef.current = footerRef.current?.parentElement ?? null
    const selectedIds = selection.selectedIds.slice()
    const plan = planSpaceDelete(selectedIds)
    setPreviewing(true)

    const diskTask: Promise<PreviewOutcome<DiskDeletePreviewResponse> | null> = plan.previewDisk
      ? api.previewDiskUsageDelete(plan.diskAreas).then(
          (data): PreviewOutcome<DiskDeletePreviewResponse> => ({ ok: true, data }),
          (err: unknown): PreviewOutcome<DiskDeletePreviewResponse> => ({
            ok: false,
            message: spaceDeleteRequestError(err, { t, redact }),
          }),
        )
      : Promise.resolve(null)

    const ledgerTask: Promise<PreviewOutcome<SyncLedgerWipePreview> | null> = plan.previewLedger
      ? (async (): Promise<PreviewOutcome<SyncLedgerWipePreview>> => {
          if (syncApi === undefined) {
            return { ok: false, message: t('spaceDelete.ledgerUnavailable') }
          }
          try {
            const answer = await syncApi.previewSyncV2LedgerWipe()
            if (!answer.available) {
              return { ok: false, message: spaceDeleteSyncWipeReason(answer, { t, redact }) }
            }
            return { ok: true, data: answer.data }
          } catch (err: unknown) {
            return { ok: false, message: spaceDeleteRequestError(err, { t, redact }) }
          }
        })()
      : Promise.resolve(null)

    void Promise.all([diskTask, ledgerTask]).then(([diskOutcome, ledgerOutcome]) => {
      if (!mountedRef.current) return
      if (diskOutcome !== null && !diskOutcome.ok) {
        failPreview(diskOutcome.message)
        return
      }
      if (ledgerOutcome !== null && !ledgerOutcome.ok) {
        failPreview(ledgerOutcome.message)
        return
      }
      const diskData = diskOutcome !== null && diskOutcome.ok ? diskOutcome.data : undefined
      const ledgerData = ledgerOutcome !== null && ledgerOutcome.ok ? ledgerOutcome.data : undefined
      if (plan.previewDisk && diskData === undefined) {
        failPreview(t('spaceDelete.blocked'))
        return
      }
      if (plan.previewLedger && ledgerData === undefined) {
        failPreview(t('spaceDelete.blocked'))
        return
      }
      const totalBytes = (diskData?.totalBytes ?? 0) + (ledgerData?.totalBytes ?? 0)
      if (totalBytes <= 0) {
        setPreviewing(false)
        toast.ok(t('spaceDelete.nothing'))
        quietRefresh()
        return
      }
      setPreviewing(false)
      setAck(false)
      setPending({
        selectedIds,
        previewTotalBytes: totalBytes,
        plan,
        ...(diskData !== undefined ? { diskPlanId: diskData.planId } : {}),
        ...(ledgerData !== undefined ? { ledgerPlanId: ledgerData.planId } : {}),
      })
    })
  }

  const confirmDelete = (): void => {
    if (pending === null || deleting) return
    const current = pending
    setPending(null)
    setAck(false)
    setDeleting(true)
    setNotice(null)
    setFailedReasons({})
    setFailureSummary(null)
    void (async () => {
      let diskResult: DiskDeleteApplyResponse | null = null
      if (current.plan.diskAreas.length > 0) {
        if (current.diskPlanId === undefined) {
          if (!mountedRef.current) return
          const message = t('spaceDelete.blocked')
          setDeleting(false)
          setNotice({ kind: 'error', text: message })
          toast.error(message)
          quietRefresh()
          return
        }
        try {
          diskResult = await api.applyDiskUsageDelete(current.diskPlanId)
        } catch (err: unknown) {
          if (!mountedRef.current) return
          const message = spaceDeleteRequestError(err, { t, redact })
          setDeleting(false)
          setNotice({ kind: 'error', text: message })
          toast.error(message)
          quietRefresh()
          return
        }
        if (!mountedRef.current) return
      }

      let ledgerWipe: { status: 'deleted' | 'failed'; freedBytes?: number; reason?: string } | null = null
      if (current.plan.runLedgerWipe) {
        if (syncApi === undefined || current.ledgerPlanId === undefined) {
          ledgerWipe = { status: 'failed', reason: t('spaceDelete.blocked') }
        } else {
          try {
            const result = await syncApi.applySyncV2LedgerWipe(current.ledgerPlanId)
            if (!mountedRef.current) return
            ledgerWipe = result.available
              ? { status: 'deleted', freedBytes: result.data.freedBytes }
              : { status: 'failed', reason: spaceDeleteSyncWipeReason(result, { t, redact }) }
          } catch (err: unknown) {
            if (!mountedRef.current) return
            ledgerWipe = { status: 'failed', reason: spaceDeleteRequestError(err, { t, redact }) }
          }
        }
      }

      const outcome = resolveSpaceDeleteOutcome({
        selectedIds: current.selectedIds,
        diskItems: diskResult?.items ?? null,
        diskFreedBytes: diskResult?.freedBytes ?? 0,
        ledgerWipe,
      }, { t, redact })
      if (!mountedRef.current) return
      if (diskResult !== null) setReport(diskResult.report)
      setDeletedIds((prev) => {
        const next = new Set(prev)
        for (const id of outcome.deletedIds) next.add(id)
        return next
      })
      setFailedReasons(outcome.failureReasons)
      setFailureSummary(outcome.failedCount > 0
        ? { deletedCount: outcome.deletedCount, freedBytes: outcome.freedBytes }
        : null)
      setSelected(new Set(outcome.failedIds))
      setDeleting(false)
      setNotice(spaceDeleteResultNotice(outcome, { t, formatBytes }))
      if (outcome.failedCount === 0 && outcome.deletedCount > 0) {
        toast.ok(spaceDeleteDoneText(outcome, { t, formatBytes }))
      }
      if (outcome.deletedIds.includes(SPACE_LEDGER_ROW_ID) || outcome.deletedIds.includes('sync')) {
        loadLedger(true)
      }
      if (ledgerWipe?.status === 'deleted') loadDisk(true, true)
    })()
  }

  const dialogModel: SpaceDeleteConfirmModel | null = pending === null
    ? null
    : spaceDeleteConfirmModel(model.rows, pending.previewTotalBytes, deps)

  const banners: SpaceDeleteNotice[] = []
  if (notice !== null) banners.push(notice)
  if (diskStatus === 'ready') {
    if (model.unreadableRows.length > 0) {
      banners.push({
        kind: 'info',
        text: t('spaceDelete.notice.unreadable', {
          count: String(model.unreadableRows.length),
          names: model.unreadableRows.map((row) => row.label).join(t('spaceDelete.listSeparator')),
        }),
      })
    }
    if (model.empty && ledgerStatus !== 'loading') {
      banners.push({ kind: 'info', text: t('spaceDelete.empty') })
    }
  }

  return (
    <Card className={css.spaceCard} role="region" ariaLabel={t('spaceDelete.title')} busy={loading || deleting} tabIndex={-1}>
      <div className={css.spaceHead}>
        <span className={css.spaceTitle}>{t('spaceDelete.title')}</span>
        {loading ? (
          <Skeleton shape="line" className={css.spaceHeadSk} label={t('spaceDelete.loading')} />
        ) : diskStatus === 'ready' ? (
          <span
            className={css.spaceTotal}
            aria-label={t('diskUsage.total', { size: model.summary.totalText, files: model.summary.filesText })}
          >
            <span className={css.spaceTotalSize}>{model.summary.totalText}</span>
            <span className={css.spaceTotalFiles}>{model.summary.filesText}</span>
          </span>
        ) : null}
        <span className={css.statusSpacer} />
        <Button
          variant="ghost"
          size="sm"
          disabled={loading || diskStatus === 'error' || previewing || deleting || quick.disabled}
          onClick={toggleQuick}
        >
          {quick.allSelected ? t('spaceDelete.quickUnselect') : t('spaceDelete.quickSelect')}
        </Button>
        <IconButton
          icon={<RefreshIcon size={14} />}
          label={t('spaceDelete.refresh')}
          disabled={loading || previewing || deleting}
          onClick={refreshAll}
        />
      </div>

      {banners.length > 0 && (
        <div className={css.spaceBanners}>
          {banners.map((banner, index) => (
            <div key={index} className={css.spaceBannerSlot}>
              <Banner kind={banner.kind}>{banner.text}</Banner>
            </div>
          ))}
        </div>
      )}

      {diskStatus === 'error' ? (
        <div className={css.spaceErrWrap} role="alert">
          <Banner kind="error">
            <span>{t('spaceDelete.loadFailed')}</span>
            {diskError !== null && <span className={css.cellMetaNoteText}>{redact(diskError)}</span>}
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setNotice(null)
                loadDisk(true, false)
              }}
            >
              {t('commonRetry')}
            </Button>
          </Banner>
        </div>
      ) : loading ? (
        <div className={css.spaceList} aria-busy="true">
          <SkeletonRows count={7} label={t('spaceDelete.loading')} />
        </div>
      ) : (
        <div ref={listRef} className={css.spaceList} role="list" aria-label={t('spaceDelete.title')}>
          {model.rows.map((row) => (
            <div
              key={row.id}
              className={css.spaceRow}
              role="listitem"
              data-row-id={row.id}
              data-selected={row.selected ? 'true' : 'false'}
              data-disabled={row.disabled ? 'true' : 'false'}
            >
              <input
                type="checkbox"
                className={css.spaceRowCheck}
                checked={row.selected}
                disabled={row.disabled || deleting || previewing}
                title={row.disabledReason ?? undefined}
                aria-label={t('spaceDelete.selectRow', { name: row.label })}
                onChange={(event) => { toggleRow(row, event.target.checked) }}
              />
              <div className={css.spaceRowMain}>
                <div className={css.spaceRowLine1}>
                  <span className={css.spaceRowName} title={row.label}>{row.label}</span>
                  {rowTag(row)}
                </div>
                <div className={css.spaceRowMeta} title={row.meta}>{row.meta}</div>
                {row.error !== null && <div className={css.spaceRowError} title={row.error}>{row.error}</div>}
              </div>
              <div className={css.spaceRowSize}>{row.sizeText}</div>
            </div>
          ))}
        </div>
      )}

      <div ref={footerRef} className={css.spaceFooter}>
        <span className={css.spaceSel}>
          {t('spaceDelete.footerSelected', {
            count: String(selection.count),
            size: formatBytes(selection.bytes),
          })}
        </span>
        {selection.dangerous && <span className={css.spaceDangerHint}>{t('spaceDelete.dangerHint')}</span>}
        <span className={css.statusSpacer} />
        <Button
          variant={selection.dangerous ? 'danger' : 'primary'}
          disabled={loading || diskStatus === 'error' || previewing || deleting || selection.count === 0}
          loading={previewing || deleting}
          onClick={startPreview}
        >
          {deleting
            ? t('spaceDelete.deleting')
            : previewing
              ? t('spaceDelete.preparing')
              : t('diskUsage.clean.now')}
        </Button>
      </div>

      <SpaceDeleteDialog
        model={dialogModel}
        ack={ack}
        onAckChange={setAck}
        busy={deleting}
        returnFocusTo={dialogReturnFocusRef.current}
        returnFocusFallback={dialogFallbackFocusRef.current}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (deleting) return
          setPending(null)
          setAck(false)
        }}
      />
    </Card>
  )
}
