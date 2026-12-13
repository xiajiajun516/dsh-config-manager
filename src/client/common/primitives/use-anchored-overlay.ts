/**
 * 浮层锚定定位与原生 HTML Popover API 同步工具（Popover / MoreMenu / Tooltip 共用）。
 *
 * 为什么用原生 `popover` 顶层（top layer）+ 视口坐标：
 *   - 顶层元素天然不受祖先 `overflow: hidden`（`.section` / `.dialogBody`）与 `transform` 裁剪/偏移影响；
 *   - 留在原 DOM 子树内（不 portal 到 body），因此位于 Radix Modal 内时仍继承 `pointer-events: auto`、
 *     不被 Radix 判为外部点击，也不会触发 RemoveScroll 滚动锁冲突；
 *   - 打开后在同一帧 `useLayoutEffect` 中按 `placeAnchoredOverlay` 量测并落位，打开期间随 scroll（捕获阶段）
 *     与 resize 实时重锚，确保浮层始终紧贴触发器且不越界。
 */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import { canvasBounds } from './floating-bounds.ts'
import {
  placeAnchoredOverlay,
  type MenuPlacement,
  type OverlayPlacementOptions,
} from '../../../ui/menu-placement.ts'

// React 18 类型增补：为原生 HTML Popover API 补齐 popover / popoverTarget 属性。
declare module 'react' {
  interface HTMLAttributes<T> {
    popover?: 'auto' | 'manual' | ''
  }
  interface ButtonHTMLAttributes<T> {
    popovertarget?: string
    popovertargetaction?: 'hide' | 'show' | 'toggle'
  }
}

function viewportBounds(): { left: number; top: number; right: number; bottom: number } {
  const el = document.documentElement
  return { left: 0, top: 0, right: el.clientWidth, bottom: el.clientHeight }
}

/** 同步原生 HTML popover 顶层开关状态（特性探测 + 幂等守卫，不支持时安全降级）。 */
export function syncNativePopover(el: HTMLElement | null, open: boolean): void {
  if (el === null) return
  if (open) {
    if (typeof el.showPopover === 'function') {
      try {
        if (!el.matches(':popover-open')) el.showPopover()
      } catch {
        /* 节点未连入文档或已打开时忽略 */
      }
    }
  } else if (typeof el.hidePopover === 'function') {
    try {
      if (el.matches(':popover-open')) el.hidePopover()
    } catch {
      /* 节点已卸载或未打开时忽略 */
    }
  }
}

export interface AnchoredOverlayResult {
  placement: MenuPlacement | null
  anchorWidth: number | null
  reposition: () => void
}

export interface AnchoredOverlayOptions extends OverlayPlacementOptions {
  /** 浮层设置了 `minWidth: anchorWidth` 时开启，确保首帧量测即按实际最小宽度做水平夹紧。 */
  minWidthFromAnchor?: boolean
}

/**
 * 统一浮层锚定钩子：在绘制前量测触发器与浮层尺寸，计算视口坐标并在滚动/缩放期间持续重锚。
 */
export function useAnchoredOverlay(
  open: boolean,
  triggerRef: RefObject<HTMLElement | null>,
  overlayRef: RefObject<HTMLElement | null>,
  options: AnchoredOverlayOptions = {},
  repositionKey?: number | string,
): AnchoredOverlayResult {
  const { preferredSide, align, gap, edge, maxHeight, minHeight, minWidthFromAnchor = false } = options
  const [placement, setPlacement] = useState<MenuPlacement | null>(null)
  const [anchorWidth, setAnchorWidth] = useState<number | null>(null)

  const reposition = useCallback((): void => {
    const trigger = triggerRef.current
    const overlay = overlayRef.current
    if (trigger === null || overlay === null) return
    const tRect = trigger.getBoundingClientRect()
    const oRect = overlay.getBoundingClientRect()
    setAnchorWidth((prev) => (prev === tRect.width ? prev : tRect.width))
    const inDialog = trigger.closest('[data-cm-dialog]') !== null
    const bounds = inDialog ? viewportBounds() : canvasBounds()
    const measuredWidth = minWidthFromAnchor ? Math.max(oRect.width, tRect.width) : oRect.width
    const placed = placeAnchoredOverlay(
      { left: tRect.left, top: tRect.top, right: tRect.right, bottom: tRect.bottom },
      bounds,
      { width: measuredWidth, height: oRect.height },
      { preferredSide, align, gap, edge, maxHeight, minHeight },
    )
    setPlacement((prev) => (
      prev !== null
      && prev.top === placed.top
      && prev.left === placed.left
      && prev.side === placed.side
      && prev.maxHeight === placed.maxHeight
        ? prev
        : placed
    ))
  }, [triggerRef, overlayRef, preferredSide, align, gap, edge, maxHeight, minHeight, minWidthFromAnchor])

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null)
      setAnchorWidth(null)
      return
    }
    syncNativePopover(overlayRef.current, true)
    reposition()
    return () => {
      syncNativePopover(overlayRef.current, false)
    }
  }, [open, overlayRef, reposition, repositionKey])

  useEffect(() => {
    if (!open) return
    const onMove = (): void => { reposition() }
    window.addEventListener('resize', onMove)
    document.addEventListener('scroll', onMove, true)
    return () => {
      window.removeEventListener('resize', onMove)
      document.removeEventListener('scroll', onMove, true)
    }
  }, [open, reposition])

  return { placement, anchorWidth, reposition }
}
