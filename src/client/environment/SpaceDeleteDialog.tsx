/**
 * 统一「占用与删除」页的确认弹窗：普通（仅可重建）/ 危险（含不可恢复或运行态）。
 *
 * 为什么不用 ConfirmDialog：危险确认需要「可滚动后果列表 + 固定知晓行 + 固定底栏」，
 * 而 ConfirmDialog 的 children 会随 Modal.Body 一起滚动。这里直接复用同一套 Modal 原语
 * 与约定：取消按钮初始焦点、Esc/遮罩关闭、busy 时禁闭、按钮在右（危险确认仍最右）。
 */
import { useEffect, useId, useRef } from 'react'
import type { SpaceDeleteConfirmModel } from '../../ui/environment/space-delete-view.ts'
import { Button, Checkbox } from '../common/primitives/ui.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import css from '../config-manager.module.css'

export interface SpaceDeleteDialogProps {
  model: SpaceDeleteConfirmModel | null
  ack: boolean
  onAckChange: (checked: boolean) => void
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
  /** 打开前的触发元素（父组件在触发按钮被禁用前记录）；缺省时在打开边沿取 document.activeElement。 */
  returnFocusTo?: HTMLElement | null
  /** 触发元素不可用（如成功删除后按钮因无勾选而禁用）时的兜底焦点目标。 */
  returnFocusFallback?: HTMLElement | null
}

export function SpaceDeleteDialog({ model, ack, onAckChange, busy, onConfirm, onCancel, returnFocusTo, returnFocusFallback }: SpaceDeleteDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const fallbackFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const introId = useId()
  const open = model !== null
  const danger = model?.kind === 'danger'
  const ackRequired = model?.ackRequired === true
  /**
   * 打开边沿在渲染期捕获触发元素：Radix 的 onOpenAutoFocus 会在提交后立刻把焦点移进弹窗，
   * 若放到 effect 里再捕获，只能抓到弹窗内的取消按钮。共享 Modal 没有接 Dialog.Trigger，
   * Radix 关闭时还原不到触发按钮（焦点落 body），因此由本组件在关闭后补一次可靠还原。
   */
  if (open && !wasOpenRef.current) {
    const active = typeof document === 'undefined' ? null : document.activeElement
    returnFocusRef.current = returnFocusTo
      ?? (active instanceof HTMLElement && active !== document.body ? active : null)
    fallbackFocusRef.current = returnFocusFallback ?? null
    wasOpenRef.current = true
  } else if (!open && wasOpenRef.current) {
    wasOpenRef.current = false
  }
  useEffect(() => {
    if (open) return
    const target = returnFocusRef.current
    if (target === null) return
    returnFocusRef.current = null
    let cancelled = false
    let retryTimer: number | undefined
    const tryRestore = (attempt: number): void => {
      if (cancelled || !target.isConnected) return
      const active = document.activeElement
      // 用户已主动把焦点移到别处（弹窗内元素除外：等退场完成）→ 不与用户抢焦点。
      if (active !== null && active !== document.body && active !== target
        && !(active instanceof HTMLElement && active.closest('[role="dialog"]') !== null)) return
      const disabled = 'disabled' in target && (target as HTMLButtonElement).disabled
      if (!disabled) {
        target.focus({ preventScroll: true })
        return
      }
      // 触发按钮在 apply 执行中暂时禁用：等执行结束再判断；若执行后仍禁用（成功删除后已无勾选），
      // 改用兜底目标（卡片区域）接住焦点，避免焦点落回 body。
      if (busyRef.current && attempt < 100) {
        retryTimer = window.setTimeout(() => { tryRestore(attempt + 1) }, 100)
        return
      }
      const fallback = fallbackFocusRef.current
      if (fallback !== null && fallback.isConnected) fallback.focus({ preventScroll: true })
    }
    const raf = requestAnimationFrame(() => { if (!cancelled) tryRestore(0) })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      if (retryTimer !== undefined) window.clearTimeout(retryTimer)
    }
  }, [open])
  const close = (): void => {
    if (!busy) onCancel()
  }
  const onOpenAutoFocus = (event: Event): void => {
    event.preventDefault()
    cancelRef.current?.focus()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title={model?.title ?? ''}
      size="sm"
      busy={busy}
      onOpenAutoFocus={onOpenAutoFocus}
      describedById={open ? introId : undefined}
    >
      <Modal.Header
        title={model?.title ?? ''}
        onClose={close}
        closeLabel={model?.cancelLabel ?? ''}
        closeDisabled={busy}
      />
      <Modal.Body scroll>
        {model !== null && (
          <>
            <div id={introId} className={css.spaceDlgIntro}>{model.intro}</div>
            <ul className={css.spaceDlgList}>
              {model.items.map((item) => (
                <li key={item.id} className={css.spaceDlgItem}>
                  <div className={css.spaceDlgItemTop}>
                    <span className={css.spaceDlgItemName}>{item.name}</span>
                    <span className={css.spaceDlgItemSize}>{item.sizeText}</span>
                  </div>
                  <div
                    className={css.spaceDlgItemNote}
                    data-rebuild={item.noteKind === 'ok' ? 'true' : undefined}
                  >
                    {item.note}
                  </div>
                </li>
              ))}
            </ul>
            {model.summary !== null && <div className={css.spaceDlgSummary}>{model.summary}</div>}
          </>
        )}
      </Modal.Body>
      {ackRequired && model !== null && (
        <div className={css.spaceDlgAck}>
          <Checkbox
            checked={ack}
            onChange={onAckChange}
            disabled={busy}
            label={model.ackLabel ?? ''}
          />
        </div>
      )}
      <Modal.Footer>
        <button
          ref={cancelRef}
          type="button"
          className={css.ghostButton}
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={onCancel}
        >
          {model?.cancelLabel ?? ''}
        </button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          disabled={busy || (ackRequired && !ack)}
          loading={busy}
          onClick={() => {
            if (busy || (ackRequired && !ack)) return
            onConfirm()
          }}
        >
          {model?.confirmLabel ?? ''}
        </Button>
      </Modal.Footer>
    </Modal>
  )
}
