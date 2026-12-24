/**
 * 「重新开始（仅重置本机旧 v2 基线）」弹窗：独立于迁移弹窗（不复用迁移 planId/状态/文案）。
 * 复用共享 `Modal` 原语与既有确认弹窗样式类；blocked 只留「关闭」且绝不调用 apply。
 */
import { useEffect, useId, useRef } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import {
  resetCanConfirm,
  resetBlockedTextKey,
  resetIsBusy,
  type SyncBaselineResetDialog as ResetDialogState,
} from '../../../ui/sync-namespace/reset-flow.ts'
import { Banner, Button } from '../../common/primitives/ui.tsx'
import { Modal } from '../../common/primitives/Modal.tsx'
import css from '../../config-manager.module.css'

export interface SyncBaselineResetDialogProps {
  dialog: ResetDialogState | null
  t: TranslateNS<'config-manager-sync'>
  focusTo: HTMLElement | null
  focusFallback: HTMLElement | null
  onConfirm: () => void
  onClose: () => void
}

export function SyncBaselineResetDialog({ dialog, t, focusTo, focusFallback, onConfirm, onClose }: SyncBaselineResetDialogProps) {
  const open = dialog !== null
  const applying = dialog?.phase === 'applying'
  const rechecking = dialog?.phase === 'rechecking'
  const blocked = dialog?.phase === 'blocked'
  const pending = resetIsBusy(dialog)
  const canConfirm = resetCanConfirm(dialog)
  const introId = useId()
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const fallbackFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)

  if (open && !wasOpenRef.current) {
    returnFocusRef.current = focusTo
    fallbackFocusRef.current = focusFallback
    wasOpenRef.current = true
  } else if (!open && wasOpenRef.current) {
    wasOpenRef.current = false
  }

  useEffect(() => {
    if (open) return
    const target = returnFocusRef.current
    const fallback = fallbackFocusRef.current
    returnFocusRef.current = null
    fallbackFocusRef.current = null
    if (target === null && fallback === null) return
    const raf = requestAnimationFrame(() => {
      if (target !== null && target.isConnected) target.focus({ preventScroll: true })
      else if (fallback !== null && fallback.isConnected) fallback.focus({ preventScroll: true })
    })
    return () => { cancelAnimationFrame(raf) }
  }, [open])

  const onOpenAutoFocus = (event: Event): void => {
    event.preventDefault()
    cancelRef.current?.focus()
  }

  const title = blocked
    ? t('syncV2.namespace.resetTitleBlocked')
    : t('syncV2.namespace.resetTitle')
  const busyText = applying
    ? t('syncV2.namespace.resetApplying')
    : rechecking
      ? t('syncV2.namespace.resetRechecking')
      : null
  const blockedText = blocked && dialog?.preview === null && (dialog?.blockedReason !== null || dialog?.notice === null)
    ? t(resetBlockedTextKey(dialog?.blockedReason ?? null))
    : null

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      busy={applying}
      onOpenAutoFocus={onOpenAutoFocus}
      describedById={open ? introId : undefined}
    >
      <Modal.Header
        title={title}
        onClose={onClose}
        closeLabel={t('common.close')}
        closeDisabled={applying}
      />
      <Modal.Body scroll>
        {dialog !== null && (
          <div className={css.confirmStack}>
            <div id={introId} className={css.confirmMessage}>{t('syncV2.namespace.resetIntro')}</div>
            {blockedText !== null && (
              <div className={css.nsDlgNotice}>
                <Banner kind="error">{blockedText}</Banner>
              </div>
            )}
            {dialog.notice !== null && (
              <div className={css.nsDlgNotice}>
                <Banner kind={dialog.notice.kind}>{dialog.notice.text}</Banner>
              </div>
            )}
            {busyText !== null && (
              <div className={css.nsDlgStatus} role="status">{busyText}</div>
            )}
            <ul className={css.nsDlgNotes}>
              <li>{t('syncV2.namespace.resetIntro')}</li>
            </ul>
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        {blocked ? (
          <button ref={cancelRef} type="button" className={css.primaryButton} onClick={onClose}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button
              ref={cancelRef}
              type="button"
              className={css.ghostButton}
              disabled={applying}
              aria-busy={applying || undefined}
              onClick={onClose}
            >
              {t('common.cancel')}
            </button>
            <Button
              variant="primary"
              disabled={!canConfirm}
              loading={pending}
              onClick={() => { if (canConfirm) onConfirm() }}
            >
              {t('syncV2.namespace.resetConfirm')}
            </Button>
          </>
        )}
      </Modal.Footer>
    </Modal>
  )
}
