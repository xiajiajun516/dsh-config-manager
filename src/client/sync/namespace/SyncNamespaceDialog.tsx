/**
 * 迁移确认弹窗：preview → 确认 → apply；已统一 / blocked / 409 plan-changed / 其他失败共用同一底座。
 *
 * 复用共享 `Modal` 原语与既有确认弹窗样式类（`confirmStack` / `confirmMessage` / `ghostButton` 等），
 * 不新造壳。共享 `Modal` 没有通用焦点还原：这里在打开前记住触发按钮，关闭后（取消/Esc/遮罩/✕/完成后）
 * 还原；成功迁移后触发按钮随行刷新消失，退回到仍在 DOM 的数据位置卡（`returnFocusFallback`）。
 */
import { useEffect, useId, useRef } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { formatBytes } from '../../../ui/report.ts'
import {
  namespaceChannelNameKey,
  namespaceCountsText,
  namespaceLocationText,
} from '../../../ui/sync-namespace/model.ts'
import { flowBusyTextKey, flowCanConfirm } from '../../../ui/sync-namespace/flow.ts'
import { Banner, Button } from '../../common/primitives/ui.tsx'
import { Modal } from '../../common/primitives/Modal.tsx'
import css from '../../config-manager.module.css'
import type { SyncNamespaceDialogState } from './use-sync-namespace.ts'

export interface SyncNamespaceDialogProps {
  dialog: SyncNamespaceDialogState | null
  t: TranslateNS<'config-manager-sync'>
  /** 打开前的触发元素（禁用/消失时用 fallback 兜底） */
  focusTo: HTMLElement | null
  focusFallback: HTMLElement | null
  onConfirm: () => void
  onClose: () => void
}

export function SyncNamespaceDialog({ dialog, t, focusTo, focusFallback, onConfirm, onClose }: SyncNamespaceDialogProps) {
  const open = dialog !== null
  const applying = dialog?.phase === 'applying'
  const blocked = dialog?.phase === 'blocked'
  /** applying / rechecking / refreshing：确认按钮禁用并显示进行中文案 */
  const pending = dialog !== null && flowBusyTextKey(dialog) !== null
  const busyKey = flowBusyTextKey(dialog)
  const canConfirm = flowCanConfirm(dialog)
  const introId = useId()
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const fallbackFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const busyRef = useRef(applying)
  busyRef.current = applying

  // 打开边沿记录触发元素与兜底目标（只在 open 边沿，重渲染不覆盖）。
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
    let cancelled = false
    let retryTimer: number | undefined
    const tryRestore = (attempt: number): void => {
      if (cancelled) return
      if (target !== null && target.isConnected) {
        const disabled = 'disabled' in target && (target as HTMLButtonElement).disabled
        if (!disabled) {
          target.focus({ preventScroll: true })
          return
        }
        if (busyRef.current && attempt < 100) {
          retryTimer = window.setTimeout(() => { tryRestore(attempt + 1) }, 100)
          return
        }
      }
      if (fallback !== null && fallback.isConnected) fallback.focus({ preventScroll: true })
    }
    const raf = requestAnimationFrame(() => { if (!cancelled) tryRestore(0) })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
    }
  }, [open])

  const onOpenAutoFocus = (event: Event): void => {
    event.preventDefault()
    cancelRef.current?.focus()
  }

  const title = dialog === null
    ? ''
    : blocked
      ? t('syncV2.namespace.migrationFailedTitle')
      : dialog.channel === 'git'
        ? t('syncV2.namespace.migrateTitle')
        : t('syncV2.namespace.migrateTitleCloud')
  const preview = dialog?.preview ?? null
  const fromText = dialog === null || preview === null
    ? ''
    : namespaceLocationText(preview.from, dialog.channel, t).text
  const toText = dialog === null || preview === null
    ? ''
    : namespaceLocationText(preview.to, dialog.channel, t).text
  const contents = preview === null
    ? ''
    : namespaceCountsText(preview.objects, preview.bytes, t, formatBytes)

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
            <div id={introId} className={css.confirmMessage}>{t('syncV2.namespace.migrateIntro')}</div>
            {preview !== null && (
              <dl className={css.nsDlgList}>
                <div className={css.nsDlgRow}>
                  <dt className={css.nsDlgLabel}>{t('syncV2.namespace.channelRow')}</dt>
                  <dd className={css.nsDlgValue}>{t(namespaceChannelNameKey(dialog.channel))}</dd>
                </div>
                <div className={css.nsDlgRow}>
                  <dt className={css.nsDlgLabel}>{t('syncV2.namespace.from')}</dt>
                  <dd className={css.nsDlgValue}>{fromText}</dd>
                </div>
                <div className={css.nsDlgRow}>
                  <dt className={css.nsDlgLabel}>{t('syncV2.namespace.to')}</dt>
                  <dd className={css.nsDlgValue}>{toText}</dd>
                </div>
                <div className={css.nsDlgRow}>
                  <dt className={css.nsDlgLabel}>{t('syncV2.namespace.contents')}</dt>
                  <dd className={css.nsDlgValue}>{contents}</dd>
                </div>
              </dl>
            )}
            {dialog.notice !== null && (
              <div className={css.nsDlgNotice}>
                <Banner kind={dialog.notice.kind}>{dialog.notice.text}</Banner>
              </div>
            )}
            {busyKey !== null && (
              <div className={css.nsDlgStatus} role="status">{t(busyKey)}</div>
            )}
            <ul className={css.nsDlgNotes}>
              <li>{t('syncV2.namespace.noteKeepOld')}</li>
              <li>{t('syncV2.namespace.noteFailureSafe')}</li>
              <li>{t('syncV2.namespace.noteNoOtherDevices')}</li>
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
              {t('syncV2.namespace.start')}
            </Button>
          </>
        )}
      </Modal.Footer>
    </Modal>
  )
}
