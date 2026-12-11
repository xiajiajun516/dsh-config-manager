/**
 * Tooltip —— 简短、非交互的悬停/聚焦提示（`role="tooltip"` + `aria-describedby`）。
 *
 * 语义红线：
 *   - 仅用于简短、纯文本、非交互的悬停/聚焦提示（禁止放按钮、链接或表单，那些走 `Popover`）；
 *   - 触发器通过 `aria-describedby` 关联本浮层（打开时挂 id，关闭时移除，避免读屏读到空引用）；
 *   - 锚定到触发器（`useAnchoredOverlay` + `popover="manual"` 顶层，默认上方居中，自动翻转与夹紧）；
 *   - 完整关闭行为：
 *       · Escape：立即关闭且 `stopPropagation`（不误关外层弹窗），焦点留在触发器；
 *       · 点击外部：关闭提示；
 *       · 失焦（focus-dismissal）：触发器 blur 立即关闭；指针离开同样关闭。
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FocusEvent as ReactFocusEvent, ReactNode } from 'react'
import {
  overlayDismissAction,
  shouldDismissOnFocusOut,
  type OverlayAlign,
  type OverlaySide,
} from '../../../ui/menu-placement.ts'
import { useAnchoredOverlay } from './use-anchored-overlay.ts'
import css from '../../config-manager.module.css'

export interface TooltipTriggerProps {
  ref: (node: HTMLElement | null) => void
  'aria-describedby': string | undefined
  onMouseEnter: () => void
  onMouseLeave: () => void
  onFocus: () => void
  onBlur: (event: ReactFocusEvent<HTMLElement>) => void
}

export interface TooltipProps {
  /** 简短纯文本提示；为 undefined 或空串时不挂载提示浮层 */
  content?: string
  /** 触发器渲染函数：拿到 aria-describedby 与悬停/聚焦事件 */
  children: (props: TooltipTriggerProps) => ReactNode
  /** 首选方向，缺省 'top' */
  preferredSide?: OverlaySide
  /** 水平对齐，缺省 'center' */
  align?: OverlayAlign
}

export function Tooltip({
  content,
  children,
  preferredSide = 'top',
  align = 'center',
}: TooltipProps) {
  const hasContent = content !== undefined && content !== ''
  const [open, setOpen] = useState(false)
  const tooltipId = useId()
  const triggerRef = useRef<HTMLElement | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)

  const close = useCallback((): void => {
    setOpen(false)
  }, [])

  const { placement } = useAnchoredOverlay(open && hasContent, triggerRef, overlayRef, {
    preferredSide,
    align,
    maxHeight: 160,
    minHeight: 24,
  })

  // Escape 与点击外部关闭（WCAG 1.4.13：悬停/聚焦提示必须可按 Escape 关闭且不移走焦点）
  useEffect(() => {
    if (!open || !hasContent) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const action = overlayDismissAction('tooltip', { key: 'Escape' })
      if (!action.dismiss) return
      if (action.stopPropagation) event.stopPropagation()
      event.preventDefault()
      close()
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (!(event.target instanceof Node)) return
      if (triggerRef.current?.contains(event.target) === true) return
      const action = overlayDismissAction('tooltip', { outsidePointer: true })
      if (action.dismiss) close()
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open, hasContent, close])

  // 文案清空时收起
  useEffect(() => {
    if (!hasContent && open) close()
  }, [hasContent, open, close])

  const onBlur = useCallback((event: ReactFocusEvent<HTMLElement>): void => {
    const next = event.relatedTarget
    const hasNext = next instanceof Node
    const containsNext = hasNext && triggerRef.current?.contains(next) === true
    if (shouldDismissOnFocusOut('tooltip', containsNext, hasNext)) {
      const action = overlayDismissAction('tooltip', { focusLeft: true })
      if (action.dismiss) close()
    }
  }, [close])

  const triggerProps: TooltipTriggerProps = {
    ref: (node) => { triggerRef.current = node },
    'aria-describedby': open && hasContent ? tooltipId : undefined,
    onMouseEnter: () => { if (hasContent) setOpen(true) },
    onMouseLeave: close,
    onFocus: () => { if (hasContent) setOpen(true) },
    onBlur,
  }

  return (
    <>
      {children(triggerProps)}
      {hasContent && (
        <div
          ref={overlayRef}
          id={tooltipId}
          popover="manual"
          role="tooltip"
          className={css.tooltipSurface}
          data-ready={open && placement !== null ? '' : undefined}
          data-side={placement?.side}
          style={open && placement !== null ? {
            left: placement.left + 'px',
            top: placement.top + 'px',
          } : undefined}
        >
          {open ? content : null}
        </div>
      )}
    </>
  )
}
