import { useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { PanelId } from '../run-store.ts'
import type { TranslateNS } from '../client-types.ts'
import { navLayout } from '../../ui/nav-model.ts'

export interface NavItem {
  id: PanelId
  label: string
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'nav.home' },
  { id: 'library', label: 'library.title' },
  { id: 'sync', label: 'nav.sync' },
  { id: 'environment', label: 'environment.title' },
]

const NAV_GAP = 2

export const NAV_TAB_ID = (id: PanelId): string => 'cm-nav-tab-' + id
export const PAGE_PANEL_ID = 'cm-page-panel'

export function onTablistKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  const container = event.currentTarget
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  if (buttons.length === 0) return
  const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (currentIndex < 0) return
  const delta = event.key === 'ArrowRight' ? 1 : -1
  const next = buttons[(currentIndex + delta + buttons.length) % buttons.length]
  if (next !== undefined) {
    event.preventDefault()
    next.focus()
  }
}

export function useNavOverflow(t: TranslateNS<'config-manager'>) {
  const navRef = useRef<HTMLDivElement | null>(null)
  const navMeasureRef = useRef<HTMLDivElement | null>(null)
  const [navWidths, setNavWidths] = useState<{ avail: number; items: number[]; more: number } | null>(null)

  useLayoutEffect(() => {
    const strip = navRef.current
    const box = navMeasureRef.current
    if (strip === null || box === null) return
    const measure = (): void => {
      const cs = getComputedStyle(strip)
      const avail = strip.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight)
      const kids = Array.from(box.children)
      const moreEl = kids[0]
      const more = moreEl instanceof HTMLElement ? moreEl.getBoundingClientRect().width : 0
      const items = kids.slice(1).map((el) => el.getBoundingClientRect().width)
      setNavWidths((prev) => (
        prev !== null && prev.avail === avail && prev.more === more
        && prev.items.length === items.length && prev.items.every((w, i) => w === items[i])
      ) ? prev : { avail, items, more })
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(strip)
    void document.fonts?.ready.then(measure, () => {})
    return () => { observer?.disconnect() }
  }, [t])

  const navLayoutResult = navWidths === null
    ? { visible: NAV_ITEMS.map((_, i) => i), overflow: [] as number[] }
    : navLayout(navWidths.items, navWidths.avail, navWidths.more, NAV_GAP)
  const visibleNav = navLayoutResult.visible.flatMap((i) => (NAV_ITEMS[i] === undefined ? [] : [NAV_ITEMS[i]!]))
  const overflowNav = navLayoutResult.overflow.flatMap((i) => (NAV_ITEMS[i] === undefined ? [] : [NAV_ITEMS[i]!]))

  return { navRef, navMeasureRef, visibleNav, overflowNav }
}
