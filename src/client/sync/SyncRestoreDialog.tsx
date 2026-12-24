/**
 * 「从某一版恢复对象」（D1-A 如实命名 / D4-B 后台化）的装配层。
 *
 * 三步 + 恢复副本列表：选快照 → 选对象 → 确认；点确认后**立即重置并关闭弹窗**，只发一次
 * `restoreBatch` 请求，进度与结果由运行中心（operation run）展示，完成时只弹汇总 toast。
 * 不再有「已关闭弹窗里写 progress/result」的不可达状态，也不保留结果页。
 *
 * 恢复副本（D3-A）：可在选快照步骤进入列表，按后端给的 planId 退回（写操作，服务端锁内重算）。
 */
import { useMemo, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { Banner, Button, Spinner } from '../common/primitives/ui.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { Modal } from '../common/primitives/Modal.tsx'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'
import type { SyncApi, SyncSnapshotLite } from './sync-api.ts'
import type { SyncV2SnapshotObjects } from '../../sync/v2/view-types.ts'
import { SYNC_CHANNEL_LABEL_KEY, type SyncChannel } from './sync-view.ts'
import type { SyncV2Result, SyncV2Unavailable } from '../../ui/sync-v2/availability.ts'
import {
  EMPTY_RESTORE_SELECTION,
  restoreCandidates,
  restorePlanSummary,
  selectAllRestore,
  selectedRestorePaths,
  toggleRestorePath,
  type RestoreCandidate,
  type RestoreSelection,
} from '../../ui/sync-restore.ts'
import { SyncV2UnavailableNote } from './v2/SyncV2UnavailableNote.tsx'
import { RestoreConfirmBody, RestoreCopiesBody, RestoreObjectPicker, RestoreSnapshotPicker } from './SyncRestoreViews.tsx'

export interface SyncRestoreDialogProps {
  open: boolean
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /** 该通道已加载的远端快照（与快照下拉同一份数据，不重复请求）。 */
  snapshots: readonly SyncSnapshotLite[]
  /** issue #223：目标通道（缺省走活动通道兼容旧调用） */
  channel?: SyncChannel
  onClose: () => void
}

type Step = 'pick' | 'objects' | 'confirm' | 'copies'

/** 对象清单的读取结果（与差异预览同口径：请求 / 信封 / 数据面 三段分开）。 */
type ObjectsLoad =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: SyncV2SnapshotObjects }
  | { readonly kind: 'failed'; readonly stage: 'request-failed'; readonly detail: string }
  | { readonly kind: 'failed'; readonly stage: 'shape-mismatch'; readonly status: number }
  | { readonly kind: 'unavailable'; readonly answer: SyncV2Unavailable }

type CopiesLoad =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly copies: readonly import('../../sync/v2/view-types.ts').SyncV2RestoreCopy[] }
  | { readonly kind: 'unavailable'; readonly answer: SyncV2Unavailable }

/** 对象级恢复弹窗。 */
export function SyncRestoreDialog({ open, api, t, snapshots, channel, onClose }: SyncRestoreDialogProps) {
  const [step, setStep] = useState<Step>('pick')
  const [snapshotId, setSnapshotId] = useState<string | null>(null)
  const [load, setLoad] = useState<ObjectsLoad>({ kind: 'idle' })
  const [selection, setSelection] = useState<RestoreSelection>(EMPTY_RESTORE_SELECTION)
  const [copiesLoad, setCopiesLoad] = useState<CopiesLoad>({ kind: 'idle' })
  const [copyError, setCopyError] = useState<string | null>(null)
  const [copyBusy, setCopyBusy] = useState(false)

  const candidates: RestoreCandidate[] = load.kind === 'ready' ? restoreCandidates(load.data) : []
  const hashOf = useMemo(() => new Map(candidates.map((candidate) => [candidate.path, candidate.hash])), [candidates])
  const summary = restorePlanSummary(candidates, selection)

  const reset = (): void => {
    setStep('pick')
    setSnapshotId(null)
    setLoad({ kind: 'idle' })
    setSelection(EMPTY_RESTORE_SELECTION)
    setCopiesLoad({ kind: 'idle' })
    setCopyError(null)
    setCopyBusy(false)
  }

  const close = (): void => {
    reset()
    onClose()
  }

  const pickSnapshot = async (id: string): Promise<void> => {
    if (load.kind === 'loading') return
    setSnapshotId(id)
    setSelection(EMPTY_RESTORE_SELECTION)
    setLoad({ kind: 'loading' })
    let raw: SyncV2Result<SyncV2SnapshotObjects>
    try {
      raw = await api.snapshotObjects(id, channel)
    } catch (error) {
      setLoad({ kind: 'failed', stage: 'request-failed', detail: error instanceof Error ? error.message : String(error) })
      return
    }
    if (!raw.available) {
      setLoad({ kind: 'unavailable', answer: raw })
      return
    }
    setLoad({ kind: 'ready', data: raw.data })
    setStep('objects')
  }

  const loadCopies = async (): Promise<void> => {
    setStep('copies')
    setCopiesLoad({ kind: 'loading' })
    setCopyError(null)
    let raw: SyncV2Result<{ copies: readonly import('../../sync/v2/view-types.ts').SyncV2RestoreCopy[] }>
    try {
      raw = await api.listRestoreCopies()
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : String(error))
      setCopiesLoad({ kind: 'idle' })
      return
    }
    if (!raw.available) {
      setCopiesLoad({ kind: 'unavailable', answer: raw })
      return
    }
    setCopiesLoad({ kind: 'ready', copies: raw.data.copies })
  }

  const revertCopy = async (token: string, planId: string): Promise<void> => {
    if (copyBusy) return
    setCopyBusy(true)
    setCopyError(null)
    try {
      const raw = await api.applyRestoreCopy(token, planId)
      if (!raw.available) {
        const text = `${t('syncflow.restoreCopyApplyFailed')} (${raw.reason})`
        setCopyError(raw.detail === undefined ? text : `${text}: ${redact(raw.detail)}`)
        if (raw.reason === 'invalid-request') await loadCopies()
        return
      }
      toast.ok(t('syncflow.restoreCopyReverted'))
      await loadCopies()
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : String(error))
    } finally {
      setCopyBusy(false)
    }
  }

  const run = async (): Promise<void> => {
    const paths = selectedRestorePaths(candidates, selection)
    if (paths.length === 0 || snapshotId === null) return
    const items = paths.map((path) => ({ path, hash: hashOf.get(path) ?? '' }))
    const selectedSnapshot = snapshotId
    // D4-B：点击即重置并关闭；不再在已关闭弹窗里写进度/结果。
    reset()
    onClose()
    toast.info(t('common.startedInBackground'))
    try {
      const raw = await api.restoreBatch(selectedSnapshot, items, channel)
      if (!raw.available) {
        toast.error(`${t('syncflow.restoreBatchFailed')} (${raw.reason})`)
        return
      }
      const { restored, noop, failed } = raw.data
      const summaryText = `${t('syncflow.restoreDoneRestored', { n: String(restored) })} · ${t('syncflow.restoreDoneNoop', { n: String(noop) })} · ${t('syncflow.restoreDoneFailed', { n: String(failed) })}`
      if (failed > 0) toast.warn(summaryText)
      else toast.ok(summaryText)
    } catch (error) {
      toast.error(`${t('syncflow.restoreBatchFailed')}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const busy = load.kind === 'loading' || copyBusy

  return (
    <Modal open={open} onClose={close} title={t('syncflow.restoreTitle')} size="lg" busy={busy}>
      <Modal.Header
        title={t('syncflow.restoreTitle')}
        closeLabel={t('common.close')}
        onClose={close}
        closeDisabled={busy}
      />
      <Modal.Body scroll>
        {channel !== undefined && (
          <div className={css.hint} data-restore-target-channel={channel}>
            {t('channel.title')}{t('common.labelSeparator')}{t(SYNC_CHANNEL_LABEL_KEY[channel])}
          </div>
        )}
        {step === 'pick' && (
          <>
            <RestoreSnapshotPicker snapshots={snapshots} t={t} onPick={(id) => { void pickSnapshot(id) }} />
            <div className={css.statRow}>
              <Button size="sm" onClick={() => { void loadCopies() }}>{t('syncflow.restoreCopiesEntry')}</Button>
            </div>
          </>
        )}
        {load.kind === 'loading' && <Spinner label={t('syncflow.restoreLoading')} />}
        {load.kind === 'failed' && load.stage === 'request-failed' && (
          <>
            <Banner kind="error">{t('syncflow.diffStageRequest')}</Banner>
            <div className={css.categoryDesc}>{redact(load.detail)}</div>
          </>
        )}
        {load.kind === 'failed' && load.stage === 'shape-mismatch' && (
          <Banner kind="error">{t('syncflow.diffStageShape', { status: String(load.status) })}</Banner>
        )}
        {load.kind === 'unavailable' && (
          <>
            <Banner kind="warn">{t('syncflow.restoreObjectsUnreadable', { id: snapshotId ?? '' })}</Banner>
            <SyncV2UnavailableNote answer={load.answer} t={t} />
          </>
        )}
        {step === 'objects' && load.kind === 'ready' && (
          <RestoreObjectPicker
            data={load.data}
            candidates={candidates}
            selection={selection}
            t={t}
            onToggle={(path, next) => { setSelection(toggleRestorePath(selection, path, next)) }}
            onSelectAll={(next) => { setSelection(selectAllRestore(candidates, next)) }}
          />
        )}
        {step === 'confirm' && <RestoreConfirmBody summary={summary} t={t} />}
        {step === 'copies' && (
          <RestoreCopiesBody
            load={copiesLoad}
            busy={copyBusy}
            error={copyError}
            t={t}
            onRevert={(token, planId) => { void revertCopy(token, planId) }}
          />
        )}
      </Modal.Body>
      <Modal.Footer>
        {step === 'pick' && <Button variant="primary" onClick={close}>{t('common.close')}</Button>}
        {step === 'objects' && (
          <>
            <Button variant="ghost" onClick={() => { setStep('pick') }}>{t('common.back')}</Button>
            <Button variant="primary" disabled={summary.selected === 0} onClick={() => { setStep('confirm') }}>
              {t('common.next')}
            </Button>
          </>
        )}
        {step === 'confirm' && (
          <>
            <Button variant="ghost" onClick={() => { setStep('objects') }}>{t('common.cancel')}</Button>
            {/* 不可逆：danger 只给这一颗（DESIGN.md §8.11） */}
            <Button variant="danger" onClick={() => { void run() }}>
              {t('syncflow.restoreRun', { n: String(summary.selected) })}
            </Button>
          </>
        )}
        {step === 'copies' && <Button onClick={close}>{t('common.close')}</Button>}
      </Modal.Footer>
    </Modal>
  )
}
