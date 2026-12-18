/**
 * Sync 2.0 三段式精确撤销确认弹窗（预览 → 确认执行 → 回执）。
 *
 * 零新 CSS：复用 `Modal` / `Banner` / `Button` / `Spinner` 与既有 `diffScroll` / `mono` / `hint`。
 */
import { useEffect, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Banner, Button, Spinner } from '../../common/primitives/ui.tsx'
import { toast } from '../../common/feedback/toast-store.ts'
import { Modal } from '../../common/primitives/Modal.tsx'
import { redact } from '../../../security/redaction.ts'
import type { SyncV2UndoApplyResult } from '../../../sync/v2/view-types.ts'
import type { SyncV2Unavailable } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2UndoView } from '../../../ui/sync-v2/read-models.ts'
import { UNDO_SKIP_REASON_KEYS, canApplyUndoPlan, isUndoPlanChanged } from '../../../ui/sync-v2/undo-view.ts'
import type { SyncApi } from '../sync-api.ts'
import type { SyncKey } from '../sync-locales.ts'
import { SyncV2UnavailableNote } from './SyncV2UnavailableNote.tsx'
import css from '../../config-manager.module.css'

export interface SyncUndoDialogProps {
  open: boolean
  txId: string | null
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  onClose: () => void
  onApplied: () => void
}

type UndoStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'preview'; readonly plan: SyncV2UndoView }
  | { readonly kind: 'applying'; readonly plan: SyncV2UndoView }
  | { readonly kind: 'result'; readonly report: SyncV2UndoApplyResult }
  | { readonly kind: 'plan-changed' }
  | { readonly kind: 'unavailable'; readonly answer: SyncV2Unavailable }
  | { readonly kind: 'error'; readonly detail: string }

export function SyncUndoDialog({ open, txId, api, t, onClose, onApplied }: SyncUndoDialogProps) {
  const [step, setStep] = useState<UndoStep>({ kind: 'idle' })

  const loadPreview = async (targetTxId: string): Promise<void> => {
    setStep({ kind: 'loading' })
    try {
      const answer = await api.planSyncV2Undo(targetTxId)
      if (!answer.available) {
        setStep({ kind: 'unavailable', answer })
        return
      }
      setStep({ kind: 'preview', plan: answer.data })
    } catch (error) {
      setStep({ kind: 'error', detail: error instanceof Error ? error.message : String(error) })
    }
  }

  useEffect(() => {
    if (!open || txId === null) {
      setStep({ kind: 'idle' })
      return
    }
    void loadPreview(txId)
  }, [open, txId])

  const apply = async (): Promise<void> => {
    if (step.kind !== 'preview' || txId === null) return
    const targetTxId = txId
    const currentPlan = step.plan
    setStep({ kind: 'applying', plan: currentPlan })
    onClose()
    toast.info(t('common.startedInBackground'))
    try {
      const answer = await api.applySyncV2Undo(targetTxId, currentPlan.planId)
      if (!answer.available) {
        if (isUndoPlanChanged(answer)) {
          setStep({ kind: 'plan-changed' })
          toast.warn(t('undo.planChanged'))
        } else {
          setStep({ kind: 'unavailable', answer })
          toast.error(t('undo.dialogTitle'))
        }
        return
      }
      setStep({ kind: 'result', report: answer.data })
      toast.ok(t('undo.dialogTitle'))
      onApplied()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setStep({ kind: 'error', detail })
      toast.error(redact(detail))
    }
  }

  const busy = step.kind === 'loading' || step.kind === 'applying'

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={t('undo.dialogTitle')}
      size="lg"
      busy={busy}
    >
      <Modal.Header
        title={t('undo.dialogTitle')}
        closeLabel={t('common.close')}
        onClose={busy ? () => undefined : onClose}
        closeDisabled={busy}
      />
      <Modal.Body scroll>
        {step.kind === 'loading' && <Spinner label={t('undo.loading')} />}
        {step.kind === 'applying' && <Spinner label={t('undo.applying')} />}
        {step.kind === 'error' && (
          <Banner kind="error">{redact(step.detail)}</Banner>
        )}
        {step.kind === 'unavailable' && (
          <SyncV2UnavailableNote answer={step.answer} t={t} />
        )}
        {step.kind === 'plan-changed' && (
          <Banner kind="warn">{t('undo.planChanged')}</Banner>
        )}
        {step.kind === 'preview' && (
          <>
            <Banner kind={canApplyUndoPlan(step.plan) ? 'info' : 'warn'}>
              {canApplyUndoPlan(step.plan)
                ? t('undo.planSummary', {
                    restore: String(step.plan.counts.restore),
                    delete: String(step.plan.counts.delete),
                    skipped: String(step.plan.counts.skipped),
                  })
                : t('undo.nothingToUndo')}
            </Banner>
            <div className={`${css.diffScroll} ${css.planScrollPadded}`}>
              {step.plan.restores.length > 0 && (
                <div>
                  <div className={css.hint}>{t('undo.sectionRestores')}</div>
                  {step.plan.restores.map((item) => (
                    <div key={`r:${item.path}`} className={css.mono}>{item.path}</div>
                  ))}
                </div>
              )}
              {step.plan.deletions.length > 0 && (
                <div>
                  <div className={css.hint}>{t('undo.sectionDeletions')}</div>
                  {step.plan.deletions.map((item) => (
                    <div key={`d:${item.path}`} className={css.mono}>{item.path}</div>
                  ))}
                </div>
              )}
              {step.plan.skipped.length > 0 && (
                <div>
                  <div className={css.hint}>{t('undo.sectionSkipped')}</div>
                  {step.plan.skipped.map((item) => (
                    <div key={`s:${item.path}`}>
                      <span className={css.mono}>{item.path}</span>
                      {' — '}
                      <span className={css.hint}>{t(UNDO_SKIP_REASON_KEYS[item.reason] as SyncKey)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        {step.kind === 'result' && (
          <>
            <Banner kind={step.report.failed.length > 0 ? 'warn' : 'info'}>
              {t('undo.resultSummary', {
                restored: String(step.report.restored.length),
                deleted: String(step.report.deleted.length),
                skipped: String(step.report.skipped.length),
                failed: String(step.report.failed.length),
              })}
            </Banner>
            <div className={css.diffScroll}>
              {step.report.restored.map((item) => (
                <div key={`ok:${item.path}`}>
                  <span className={css.mono}>{item.path}</span>
                  {item.safetyCopy !== null && (
                    <span className={css.hint}>{' · '}{t('undo.safetyCopy', { token: item.safetyCopy.token })}</span>
                  )}
                </div>
              ))}
              {step.report.failed.map((item) => (
                <div key={`err:${item.path}`}>
                  <span className={css.mono}>{item.path}</span>
                  {' — '}
                  <span>{redact(item.reason)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        {step.kind === 'preview' && canApplyUndoPlan(step.plan) && (
          <Button variant="danger" onClick={() => { void apply() }}>{t('undo.confirm')}</Button>
        )}
        {step.kind === 'plan-changed' && txId !== null && (
          <Button variant="primary" onClick={() => { void loadPreview(txId) }}>{t('undo.repreview')}</Button>
        )}
        <Button onClick={onClose} disabled={busy}>{t('common.close')}</Button>
      </Modal.Footer>
    </Modal>
  )
}
