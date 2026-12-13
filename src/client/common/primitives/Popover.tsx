/**
 * Popover —— 点击触发的富内容浮层（基于原生 HTML `popover="auto"` 属性）。
 *
 * 与其它两种浮层的边界：
 *   - 点击触发、内部包含交互控件或富内容（按钮 / 链接 / 说明块）→ 本组件（HTML `popover`）；
 *   - 键盘可导航的动作菜单 → `MoreMenu`（`role="menu"`）；
 *   - 简短、非交互的悬停/聚焦提示 → `Tooltip`（`role="tooltip"` + `aria-describedby`）。
 *
 * 行为契约：
 *   - 原生 HTML `popover="auto"` 顶层渲染 + `popoverTarget` 关联，并监听 `toggle` 事件同步状态；
 *   - 锚定到触发器（`useAnchoredOverlay`），自动翻转与夹紧并跟随滚动/缩放；
 *   - Escape：吞掉冒泡（不误关外层 Modal / TaskShell），关闭并还焦给触发器；
 *   - 点击外部：原生 light-dismiss + mousedown 兜底，关闭不抢焦；
 *   - 焦点离开（focus-dismissal）：焦点移出触发器与浮层之外时自动关闭。
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from 'react'
import {
  overlayDismissAction,
  shouldDismissOnFocusOut,
  type OverlayAlign,
  type OverlaySide,
} from '../../../ui/menu-placement.ts'
import { syncNativePopover, useAnchoredOverlay } from './use-anchored-overlay.ts'
import css from '../../config-manager.module.css'

export interface PopoverTriggerProps {
  ref: (node: HTMLButtonElement | null) => void
  /** React 18 需用全小写 HTML 属性名，避免 camelCase 警告及原生 invoker 识别失效导致点击触发器二次切换 */
  popovertarget: string
  'aria-expanded': boolean
  'aria-controls': string
  'aria-haspopup': 'dialog'
  onClick: (event: ReactMouseEvent<HTMLElement>) => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void
}

export interface PopoverProps {
  /** 浮层无障碍名（aria-label） */
  label: string
  /** 受控展开态（可选；不传则由组件内部管理） */
  open?: boolean
  /** 展开态变化回调 */
  onOpenChange?: (open: boolean) => void
  /** 触发器渲染函数（拿到 popoverTarget / aria-expanded / aria-controls / onClick 等属性） */
  trigger: (props: PopoverTriggerProps) => ReactNode
  /** 浮层富内容 */
  children: ReactNode
  /** 首选展开方向，缺省 'bottom' */
  preferredSide?: OverlaySide
  /** 水平对齐，缺省 'start' */
  align?: OverlayAlign
  /** 禁用触发器打开 */
  disabled?: boolean
}

export function Popover({
  label,
  open: controlledOpen,
  onOpenChange,
  trigger,
  children,
  preferredSide = 'bottom',
  align = 'start',
  disabled = false,
}: PopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen
  const popoverId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)

  const setOpen = useCallback((next: boolean): void => {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }, [controlledOpen, onOpenChange])

  const close = useCallback((refocus: boolean): void => {
    syncNativePopover(overlayRef.current, false)
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }, [setOpen])

  const onTriggerClick = useCallback((event: ReactMouseEvent<HTMLElement>): void => {
    // 阻止原生 popoverTarget 的默认二次切换，由 React 状态 + syncNativePopover 单源驱动
    event.preventDefault()
    if (disabled) return
    if (open) close(false)
    else setOpen(true)
  }, [disabled, open, close, setOpen])

  const { placement } = useAnchoredOverlay(open, triggerRef, overlayRef, {
    preferredSide,
    align,
    maxHeight: 320,
  })

  // 禁用时自动收起
  useEffect(() => {
    if (disabled && open) close(false)
  }, [disabled, open, close])

  // 监听原生 HTML popover 的 toggle 事件（light-dismiss / Esc 触发时同步 React 状态）
  useEffect(() => {
    const el = overlayRef.current
    if (el === null) return
    const onToggle = (event: Event): void => {
      const state = (event as Event & { newState?: string }).newState
      if (state === 'closed' && open) setOpen(false)
      else if (state === 'open' && !open && !disabled) setOpen(true)
    }
    el.addEventListener('toggle', onToggle)
    return () => { el.removeEventListener('toggle', onToggle) }
  }, [open, disabled, setOpen])

  // 点击外部与捕获阶段 Escape 关闭：
  //   - mousedown 兜底非 light-dismiss 环境；
  //   - capture 阶段监听 Escape，确保即使焦点在非聚焦内容上也不会冒泡关掉外层 Radix Modal / TaskShell。
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (!(event.target instanceof Node)) return
      if (triggerRef.current?.contains(event.target) === true) return
      if (overlayRef.current?.contains(event.target) === true) return
      const action = overlayDismissAction('popover', { outsidePointer: true })
      if (action.dismiss) close(action.refocusTrigger)
    }
    const onDocKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const action = overlayDismissAction('popover', { key: 'Escape' })
      if (!action.dismiss) return
      if (action.stopPropagation) event.stopPropagation()
      event.preventDefault()
      close(action.refocusTrigger)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onDocKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onDocKeyDown, true)
    }
  }, [open, close])

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>): void => {
    if (!open || event.key !== 'Escape') return
    const action = overlayDismissAction('popover', { key: 'Escape' })
    if (!action.dismiss) return
    if (action.stopPropagation) event.stopPropagation()
    event.preventDefault()
    close(action.refocusTrigger)
  }, [open, close])

  // focus-dismissal：焦点明确移出触发器与浮层之外时自动关闭
  const onBlur = useCallback((event: ReactFocusEvent<HTMLElement>): void => {
    if (!open) return
    const next = event.relatedTarget
    const hasNext = next instanceof Node
    const containsNext = hasNext && (
      triggerRef.current?.contains(next) === true
      || overlayRef.current?.contains(next) === true
    )
    if (shouldDismissOnFocusOut('popover', containsNext, hasNext)) {
      const action = overlayDismissAction('popover', { focusLeft: true })
      if (action.dismiss) close(action.refocusTrigger)
    }
  }, [open, close])

  return (
    <span className={css.popoverAnchor} onBlur={onBlur}>
      {trigger({
        ref: (node) => { triggerRef.current = node },
        popovertarget: popoverId,
        'aria-expanded': open,
        'aria-controls': popoverId,
        'aria-haspopup': 'dialog',
        onClick: onTriggerClick,
        onKeyDown,
      })}
      <div
        ref={overlayRef}
        id={popoverId}
        popover="auto"
        role="dialog"
        aria-label={label}
        className={css.popoverSurface}
        data-ready={open && placement !== null ? '' : undefined}
        data-side={placement?.side}
        onKeyDown={onKeyDown}
        style={open && placement !== null ? {
          left: placement.left + 'px',
          top: placement.top + 'px',
          maxHeight: placement.maxHeight + 'px',
        } : undefined}
      >
        {open && children}
      </div>
    </span>
  )
}
