import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import type { PanelId, TaskState } from '../run-store.ts'
import type { TranslateNS } from '../client-types.ts'
import { computeNavIndicator, type NavIndicatorGeometry } from '../../ui/nav-model.ts'
import { MoreMenu } from '../common/primitives/MoreMenu.tsx'
import { IconButton } from '../common/primitives/ui.tsx'
import { AboutIcon, ActivityIcon, ChevronDownIcon, CloseIcon, HistoryIcon, Icon, MenuIcon } from '../common/primitives/Icon.tsx'
import { NAV_ITEMS, NAV_TAB_ID, PAGE_PANEL_ID, onTablistKeyDown, type NavItem } from './use-nav-overflow.ts'
import css from '../config-manager.module.css'

const NAV_QUICK_MENU_ID = 'cm-nav-quick-menu'

interface QuickMenuItem {
  kind: 'runs' | 'history' | 'about'
  labelKey: 'overview.nav.activity' | 'task.title.history' | 'overview.nav.about'
}

const QUICK_MENU_ITEMS: readonly QuickMenuItem[] = [
  { kind: 'runs', labelKey: 'overview.nav.activity' },
  { kind: 'history', labelKey: 'task.title.history' },
  { kind: 'about', labelKey: 'overview.nav.about' },
]

export interface ShellNavBarProps {
  panel: PanelId
  activeTaskKind: TaskState['kind'] | null
  recoveryRequired: boolean
  visibleNav: NavItem[]
  overflowNav: NavItem[]
  navRef: RefObject<HTMLDivElement>
  onGoto: (id: PanelId) => void
  onOpenPalette: () => void
  onOpenTask: (kind: TaskState['kind']) => void
  t: TranslateNS<'config-manager'>
}

export function ShellNavBar({
  panel,
  activeTaskKind,
  recoveryRequired,
  visibleNav,
  overflowNav,
  navRef,
  onGoto,
  onOpenPalette,
  onOpenTask,
  t,
}: ShellNavBarProps) {
  const [indicator, setIndicator] = useState<NavIndicatorGeometry | null>(null)
  const [indicatorAnimated, setIndicatorAnimated] = useState(false)
  const hasMeasuredRef = useRef(false)

  const [menuOpen, setMenuOpen] = useState(false)
  const menuWrapRef = useRef<HTMLDivElement | null>(null)
  const menuBtnRef = useRef<HTMLButtonElement | null>(null)
  const menuPanelRef = useRef<HTMLDivElement | null>(null)

  const quickTaskActive = activeTaskKind === 'runs' || activeTaskKind === 'history' || activeTaskKind === 'about'

  // 量测当前激活页签（或溢出时的「更多」按钮）位置，驱动下方主色短条弹簧滑块
  useLayoutEffect(() => {
    const strip = navRef.current
    if (strip === null) return

    const update = (): void => {
      const activeEl = strip.querySelector<HTMLElement>('[data-active]')
      if (activeEl === null) {
        setIndicator(null)
        return
      }
      const stripRect = strip.getBoundingClientRect()
      const activeRect = activeEl.getBoundingClientRect()
      const next = computeNavIndicator(activeRect.left - stripRect.left, activeRect.width)
      setIndicator((prev) => (
        prev !== null && next !== null && prev.left === next.left && prev.width === next.width ? prev : next
      ))
      if (next !== null && !hasMeasuredRef.current) {
        hasMeasuredRef.current = true
      } else if (next !== null && hasMeasuredRef.current) {
        setIndicatorAnimated(true)
      }
    }

    update()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    observer?.observe(strip)
    void document.fonts?.ready.then(update, () => {})
    return () => { observer?.disconnect() }
  }, [navRef, panel, visibleNav, overflowNav, recoveryRequired, t])

  // 切页时自动收起快捷下拉面板
  useEffect(() => {
    setMenuOpen(false)
  }, [panel])

  // 快捷下拉面板：外部点击 / Escape 关闭
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (target !== null && menuWrapRef.current?.contains(target)) return
      if (target !== null && menuPanelRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setMenuOpen(false)
      menuBtnRef.current?.focus()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [menuOpen])

  const onQuickMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    if (items.length === 0) return
    event.preventDefault()
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    let nextIdx = 0
    if (event.key === 'ArrowDown') nextIdx = idx < 0 ? 0 : (idx + 1) % items.length
    else if (event.key === 'ArrowUp') nextIdx = idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length
    else if (event.key === 'Home') nextIdx = 0
    else if (event.key === 'End') nextIdx = items.length - 1
    items[nextIdx]?.focus()
  }

  return (
    <nav className={css.shellNav} aria-label={t('section.label')}>
      <div className={css.navStrip} role="tablist" ref={navRef} onKeyDown={onTablistKeyDown}>
        {visibleNav.map((item) => (
          <button
            key={item.id}
            id={NAV_TAB_ID(item.id)}
            type="button"
            role="tab"
            aria-selected={panel === item.id}
            aria-controls={PAGE_PANEL_ID}
            data-active={panel === item.id ? '' : undefined}
            className={css.navTab}
            onClick={() => { onGoto(item.id) }}
          >
            {item.id === 'environment' && recoveryRequired && <span className={css.navDot} aria-hidden="true" />}
            {t(item.label as Parameters<TranslateNS<'config-manager'>>[0])}
          </button>
        ))}
        {overflowNav.length > 0 && (
          <MoreMenu
            items={overflowNav.map((item) => ({
              id: item.id,
              label: t(item.label as Parameters<TranslateNS<'config-manager'>>[0]),
            }))}
            activeId={panel}
            onSelect={(id) => { onGoto(id as PanelId) }}
            label={t('nav.more')}
          />
        )}
        {indicator !== null && (
          <span
            className={css.navIndicator}
            data-animated={indicatorAnimated ? '' : undefined}
            style={{
              transform: `translateX(${indicator.left}px)`,
              width: `${indicator.width}px`,
            }}
            aria-hidden="true"
          />
        )}
      </div>
      <div className={css.navActions} ref={menuWrapRef}>
        <IconButton
          icon={<Icon name="inspect" size={14} />}
          label={t('palette.label')}
          title={t('palette.shortcut')}
          onClick={onOpenPalette}
        />
        <button
          ref={menuBtnRef}
          type="button"
          className={css.iconBtn}
          aria-label={t('nav.quickMenu')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={NAV_QUICK_MENU_ID}
          title={t('nav.quickMenu')}
          data-active={menuOpen || quickTaskActive ? '' : undefined}
          onClick={() => { setMenuOpen((prev) => !prev) }}
        >
          {menuOpen ? <CloseIcon size={14} /> : <MenuIcon size={14} />}
        </button>
      </div>
      {menuOpen && (
        <div
          ref={menuPanelRef}
          id={NAV_QUICK_MENU_ID}
          role="menu"
          aria-label={t('nav.quickMenu')}
          className={css.navQuickMenu}
          onKeyDown={onQuickMenuKeyDown}
        >
          {QUICK_MENU_ITEMS.map((item) => {
            const active = activeTaskKind === item.kind
            const icon = item.kind === 'runs'
              ? <ActivityIcon size={14} />
              : item.kind === 'history'
                ? <HistoryIcon size={14} />
                : <AboutIcon size={14} />
            return (
              <button
                key={item.kind}
                type="button"
                role="menuitem"
                className={css.navQuickItem}
                data-active={active ? '' : undefined}
                onClick={() => {
                  setMenuOpen(false)
                  onOpenTask(item.kind)
                }}
              >
                {icon}
                <span>{t(item.labelKey)}</span>
              </button>
            )
          })}
        </div>
      )}
    </nav>
  )
}

export interface ShellNavMeasureProps {
  navMeasureRef: RefObject<HTMLDivElement>
  recoveryRequired: boolean
  t: TranslateNS<'config-manager'>
}

export function ShellNavMeasure({ navMeasureRef, recoveryRequired, t }: ShellNavMeasureProps) {
  return (
    <div ref={navMeasureRef} className={css.navMeasure} aria-hidden="true">
      <button type="button" className={css.navMore} tabIndex={-1}>
        {t('nav.more')}
        <ChevronDownIcon size={12} className={css.selectChevron} />
      </button>
      {NAV_ITEMS.map((item) => (
        <button key={item.id} type="button" className={css.navTab} tabIndex={-1}>
          {item.id === 'environment' && recoveryRequired && <span className={css.navDot} aria-hidden="true" />}
          {t(item.label as Parameters<TranslateNS<'config-manager'>>[0])}
        </button>
      ))}
    </div>
  )
}
