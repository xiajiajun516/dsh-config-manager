/**
 * 「回到某一版」（对象级恢复）的**装配层**：持状态、发请求、串行编排。
 *
 * 四步：选快照 → 选对象 → 确认 → 结果。状态的归属按 `view-01` 的口径放在这里，
 * 展示交给无状态的 `SyncRestoreViews`。
 *
 * 三条与「不可逆」直接相关的实现决定：
 * 1. **执行串行**（`runRestoreSerially`）：一次一个对象，失败只记一条、继续下一项；
 * 2. **不回滚**：每项独立写盘、各自有安全副本，已成功的项不因后面的失败而撤销 → 结果页逐条列；
 * 3. **默认一个都不选**：恢复是写操作，不做「默认全选」。
 */
import { useMemo, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { Banner, Button, ProgressRing, Spinner } from '../common/primitives/ui.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { progressPercentFromRatio } from '../common/feedback/progress-view.ts'
import { Modal } from '../common/primitives/Modal.tsx'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'
import type { SyncApi, SyncSnapshotLite } from './sync-api.ts'
import type { SyncV2SnapshotObjects } from '../../sync/v2/view-types.ts'
import type { SyncV2Result, SyncV2Unavailable } from '../../ui/sync-v2/availability.ts'
import type { SyncV2RestoreResult } from '../../ui/sync-v2/read-models.ts'
import {
  EMPTY_RESTORE_SELECTION,
  restoreCandidates,
  restorePlanSummary,
  runRestoreSerially,
  selectAllRestore,
  selectedRestorePaths,
  toggleRestorePath,
  type RestoreCandidate,
  type RestoreItemOutcome,
  type RestoreRunResult,
  type RestoreSelection,
} from '../../ui/sync-restore.ts'
import { SyncV2UnavailableNote } from './v2/SyncV2UnavailableNote.tsx'
import { RestoreConfirmBody, RestoreObjectPicker, RestoreResultBody, RestoreSnapshotPicker } from './SyncRestoreViews.tsx'

export interface SyncRestoreDialogProps {
  open: boolean
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /** 该通道已加载的远端快照（与快照下拉同一份数据，不重复请求）。 */
  snapshots: readonly SyncSnapshotLite[]
  onClose: () => void
}

type Step = 'pick' | 'objects' | 'confirm' | 'running' | 'result'

/** 对象清单的读取结果（与差异预览同口径：请求 / 信封 / 数据面 三段分开）。 */
type ObjectsLoad =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: SyncV2SnapshotObjects }
  | { readonly kind: 'failed'; readonly stage: 'request-failed'; readonly detail: string }
  | { readonly kind: 'failed'; readonly stage: 'shape-mismatch'; readonly status: number }
  | { readonly kind: 'unavailable'; readonly answer: SyncV2Unavailable }

/** 一个对象的执行结果：把信封翻成 `ui/sync-restore.ts` 的三态。 */
function outcomeOf(path: string, answer: SyncV2Result<SyncV2RestoreResult>): RestoreItemOutcome {
  if (!answer.available) {
    return { kind: 'failed', path, reason: answer.reason, detail: answer.detail ?? null }
  }
  if (answer.data.action === 'noop') return { kind: 'noop', path }
  return { kind: 'restored', path, safetyCopy: answer.data.safetyCopy }
}

/** 对象级恢复弹窗。 */
export function SyncRestoreDialog({ open, api, t, snapshots, onClose }: SyncRestoreDialogProps) {
  const [step, setStep] = useState<Step>('pick')
  const [snapshotId, setSnapshotId] = useState<string | null>(null)
  const [load, setLoad] = useState<ObjectsLoad>({ kind: 'idle' })
  const [selection, setSelection] = useState<RestoreSelection>(EMPTY_RESTORE_SELECTION)
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 })
  const [result, setResult] = useState<RestoreRunResult | null>(null)

  const candidates: RestoreCandidate[] = load.kind === 'ready' ? restoreCandidates(load.data) : []
  const hashOf = useMemo(() => new Map(candidates.map((candidate) => [candidate.path, candidate.hash])), [candidates])
  const summary = restorePlanSummary(candidates, selection)

  const reset = (): void => {
    setStep('pick')
    setSnapshotId(null)
    setLoad({ kind: 'idle' })
    setSelection(EMPTY_RESTORE_SELECTION)
    setProgress({ done: 0, total: 0 })
    setResult(null)
  }

  const close = (): void => {
    reset()
    onClose()
  }

  const pickSnapshot = async (id: string): Promise<void> => {
    // P1-10：加载期间防重复点击并发竞态
    if (load.kind === 'loading') return
    setSnapshotId(id)
    setSelection(EMPTY_RESTORE_SELECTION)
    setLoad({ kind: 'loading' })
    let raw: SyncV2Result<SyncV2SnapshotObjects>
    try {
      raw = await api.snapshotObjects(id)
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

  const run = async (): Promise<void> => {
    const paths = selectedRestorePaths(candidates, selection)
    if (paths.length === 0) return
    const pathHashes = new Map(paths.map((path) => [path, hashOf.get(path) ?? '']))
    setStep('running')
    setProgress({ done: 0, total: paths.length })
    onClose()
    toast.info(t('common.startedInBackground'))
    const runResult = await runRestoreSerially(
      paths,
      async (path) => outcomeOf(path, await api.restoreObject(path, pathHashes.get(path) ?? '')),
      (item, done, total) => { setProgress({ done, total }) },
    )
    setResult(runResult)
    setStep('result')
    if (runResult.failed > 0) {
      toast.warn(`${t('syncflow.restoreDoneRestored', { n: String(runResult.restored) })} · ${t('syncflow.restoreDoneFailed', { n: String(runResult.failed) })}`)
    } else {
      toast.ok(t('syncflow.restoreDoneRestored', { n: String(runResult.restored) }))
    }
  }

  return (
    <Modal open={open} onClose={step === 'running' ? () => { /* 执行中不可中断（串行写盘已开始） */ } : close} title={t('syncflow.restoreTitle')} size="lg" busy={step === 'running'}>
      <Modal.Header
        title={t('syncflow.restoreTitle')}
        closeLabel={t('common.close')}
        onClose={step === 'running' ? () => { /* 执行中不可关闭 */ } : close}
        closeDisabled={step === 'running'}
      />
      <Modal.Body scroll>
        {step === 'pick' && (
          <RestoreSnapshotPicker snapshots={snapshots} t={t} onPick={(id) => { void pickSnapshot(id) }} />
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
        {step === 'running' && (() => {
          const runningLabel = t('syncflow.restoreRunning', { done: String(progress.done), total: String(progress.total) })
          const percent = progressPercentFromRatio(progress.done, progress.total)
          return percent !== null
            ? <ProgressRing value={percent} label={runningLabel} showPercent />
            : <Spinner label={runningLabel} />
        })()}
        {step === 'result' && result !== null && <RestoreResultBody result={result} t={t} />}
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
        {step === 'result' && <Button variant="primary" onClick={close}>{t('common.close')}</Button>}
      </Modal.Footer>
    </Modal>
  )
}
