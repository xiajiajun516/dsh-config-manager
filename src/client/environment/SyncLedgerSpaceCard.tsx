/**
 * 环境 › 空间：同步账本与祖先缓存（base-blobs）的占用与手动清理。
 *
 * 本卡只读 `GET /sync/v2/ledger` 的统计与清理计划摘要；点「清理」时重新取一次 planId 并二次确认，
 * 再带 planId 执行。判定（是否可清理、确认弹窗报多少事务/对象）在 `ui/sync-v2/ledger-space-view.ts`。
 */
import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SyncApi } from '../sync/sync-api.ts'
import type { SyncV2LedgerSpaceStats, SyncV2SpaceCleanupPreview } from '../../sync/v2/view-types.ts'
import { redact } from '../../security/redaction.ts'
import { formatBytes } from '../../ui/report.ts'
import {
  ledgerSpaceCleanupViewOf,
  ledgerSpaceViewOf,
  type SyncV2LedgerSpaceView,
} from '../../ui/sync-v2/ledger-space-view.ts'
import { Banner, Button, IconButton } from '../common/primitives/ui.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { SkeletonRows } from '../common/feedback/Skeleton.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import css from '../config-manager.module.css'

export interface SyncLedgerSpaceCardProps {
  syncApi: SyncApi
  syncT: TranslateNS<'config-manager-sync'>
  /** 清理成功后通知外层让磁盘占用卡重新扫描。 */
  onCleaned?: () => void
}

export function SyncLedgerSpaceCard({ syncApi, syncT, onCleaned }: SyncLedgerSpaceCardProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [stats, setStats] = useState<SyncV2LedgerSpaceStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<SyncV2SpaceCleanupPreview | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const mountedRef = useRef(true)
  const loadSeq = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const load = (): void => {
    const seq = ++loadSeq.current
    setStatus((current) => (current === 'ready' ? current : 'loading'))
    setError(null)
    void syncApi.getSyncV2LedgerSpace().then(
      (result) => {
        if (!mountedRef.current || seq !== loadSeq.current) return
        if (!result.available) {
          setStatus('error')
          setError(result.detail ?? result.reason)
          return
        }
        setStats(result.data)
        setStatus('ready')
      },
      (err: unknown) => {
        if (!mountedRef.current || seq !== loadSeq.current) return
        setStatus('error')
        setError(err instanceof Error ? err.message : String(err))
      },
    )
  }
  useEffect(load, [syncApi])

  const model: SyncV2LedgerSpaceView | null = stats === null ? null : ledgerSpaceViewOf(stats)

  const reasonText = (reason: string): string => {
    if (reason === 'ledger-unreadable') return syncT('ledgerSpace.blockedReason.ledgerUnreadable')
    if (reason === 'baseline-unreadable') return syncT('ledgerSpace.blockedReason.baselineUnreadable')
    return syncT('ledgerSpace.blocked')
  }
  const blockedText = model === null || !model.blocked
    ? ''
    : [syncT('ledgerSpace.blocked'), ...model.blockedReasons.map(reasonText)].join(' · ')

  const openConfirm = (): void => {
    if (busy || previewing) return
    setPreviewing(true)
    void syncApi.previewSyncV2LedgerCleanup().then(
      (result) => {
        if (!mountedRef.current) {
          setPreviewing(false)
          return
        }
        setPreviewing(false)
        if (!result.available) {
          toast.error(syncT('ledgerSpace.loadFailed') + ' · ' + redact(result.detail ?? result.reason))
          load()
          return
        }
        const cleanup = ledgerSpaceCleanupViewOf(result.data)
        if (cleanup.blocked || cleanup.freedBytes <= 0) {
          load()
          if (!cleanup.blocked) toast.ok(syncT('ledgerSpace.nothing'))
          return
        }
        setPreview(result.data)
        setConfirmOpen(true)
      },
      (err: unknown) => {
        if (!mountedRef.current) return
        setPreviewing(false)
        toast.error(redact(err instanceof Error ? err.message : String(err)))
      },
    )
  }

  const applyCleanup = (): void => {
    const current = preview
    if (current === null || busy) return
    setConfirmOpen(false)
    setBusy(true)
    void syncApi.applySyncV2LedgerCleanup(current.planId).then(
      (result) => {
        if (!mountedRef.current) return
        setBusy(false)
        setPreview(null)
        if (!result.available) {
          if (result.detail === 'plan-changed') toast.warn(syncT('ledgerSpace.planChanged'))
          else if (result.detail === 'cleanup-blocked') toast.warn(syncT('ledgerSpace.blocked'))
          else toast.error(syncT('ledgerSpace.loadFailed') + ' · ' + redact(result.detail ?? result.reason))
          load()
          return
        }
        toast.ok(syncT('ledgerSpace.done', { size: formatBytes(result.data.freedBytes) }))
        load()
        onCleaned?.()
      },
      (err: unknown) => {
        if (!mountedRef.current) return
        setBusy(false)
        setPreview(null)
        toast.error(redact(err instanceof Error ? err.message : String(err)))
        load()
      },
    )
  }

  const previewView = preview === null ? null : ledgerSpaceCleanupViewOf(preview)
  const confirmMessage = preview === null || previewView === null
    ? ''
    : syncT('ledgerSpace.confirmMessage', {
        tx: String(previewView.removeTxCount),
        blobs: String(previewView.removeObjectCount),
        size: formatBytes(preview.freedBytes),
      })

  return (
    <>
      <div
        className={css.envCleanupSection}
        aria-busy={status === 'loading' || busy ? 'true' : undefined}
      >
        <div className={css.duHeader}>
          <span className={css.groupLabel}>{syncT('ledgerSpace.title')}</span>
          <span className={css.statusSpacer} />
          <IconButton
            icon={<RefreshIcon size={14} />}
            label={syncT('ledgerSpace.refresh')}
            disabled={status === 'loading' || busy}
            onClick={load}
          />
        </div>

        {status === 'loading' && <SkeletonRows count={2} label={syncT('ledgerSpace.loading')} />}

        {status === 'error' && (
          <Banner kind="error">
            {syncT('ledgerSpace.loadFailed')}
            {error !== null && <span className={css.cellMetaNoteText}>{redact(error)}</span>}
            <Button variant="primary" onClick={load}>{syncT('ledgerSpace.retry')}</Button>
          </Banner>
        )}

        {status === 'ready' && model !== null && (
          <>
            {model.blocked && <Banner kind="warn">{blockedText}</Banner>}
            <div className={css.duList} role="list">
              <div className={css.duRow} role="listitem">
                <span className={css.duRowMain}>
                  <span className={css.duRowName}>{syncT('ledgerSpace.ledgerRow')}</span>
                  <span className={css.duRowNote}>
                    {syncT('ledgerSpace.ledgerMeta', {
                      tx: String(model.ledgerTxs),
                      blobs: String(model.ledgerObjects),
                    })}
                  </span>
                </span>
                <span className={css.duRowSize}>{formatBytes(model.ledgerBytes)}</span>
                <span className={css.duRowPolicyCell}>
                  <span className={css.duRowPolicy}>
                    {syncT('ledgerSpace.limit', {
                      tx: String(model.limits.maxTxCount),
                      size: formatBytes(model.limits.maxBytes),
                    })}
                  </span>
                </span>
              </div>
              <div className={css.duRow} role="listitem">
                <span className={css.duRowMain}>
                  <span className={css.duRowName}>{syncT('ledgerSpace.baseRow')}</span>
                  <span className={css.duRowNote}>
                    {syncT('ledgerSpace.baseMeta', {
                      count: String(model.baseObjects),
                    })}
                  </span>
                </span>
                <span className={css.duRowSize}>{formatBytes(model.baseBytes)}</span>
                <span className={css.duRowPolicyCell} />
              </div>
            </div>
            {model.overLimit && !model.blocked && <div className={css.hint}>{syncT('ledgerSpace.overLimit')}</div>}
            {model.overBudget && !model.blocked && <div className={css.hint}>{syncT('ledgerSpace.overBudget')}</div>}
            <div className={css.cleanupAction}>
              <span className={css.cellMeta}>
                {syncT('ledgerSpace.reclaimable', { size: formatBytes(model.freedBytes) })}
              </span>
              <span className={css.statusSpacer} />
              <Button
                variant={model.canClean ? 'danger' : 'primary'}
                disabled={busy || previewing || !model.canClean}
                loading={busy || previewing}
                title={model.blocked ? blockedText : !model.canClean ? syncT('ledgerSpace.nothing') : undefined}
                onClick={openConfirm}
              >
                {busy || previewing ? syncT('ledgerSpace.cleaning') : syncT('ledgerSpace.cleanup')}
              </Button>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={syncT('ledgerSpace.confirmTitle')}
        message={confirmMessage}
        confirmLabel={syncT('ledgerSpace.confirm')}
        cancelLabel={syncT('ledgerSpace.cancel')}
        danger
        onConfirm={applyCleanup}
        onCancel={() => {
          if (!busy) {
            setConfirmOpen(false)
            setPreview(null)
          }
        }}
      />
    </>
  )
}
