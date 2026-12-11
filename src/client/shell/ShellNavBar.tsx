import type { RefObject } from 'react'
import type { PanelId, TaskState } from '../run-store.ts'
import type { TranslateNS } from '../client-types.ts'
import { MoreMenu } from '../common/primitives/MoreMenu.tsx'
import { IconButton } from '../common/primitives/ui.tsx'
import { AboutIcon, ActivityIcon, ChevronDownIcon, HistoryIcon, Icon } from '../common/primitives/Icon.tsx'
import { NAV_ITEMS, NAV_TAB_ID, PAGE_PANEL_ID, onTablistKeyDown, type NavItem } from './use-nav-overflow.ts'
import css from '../config-manager.module.css'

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
      </div>
      <div className={css.navActions}>
        <IconButton
          icon={<Icon name="inspect" size={14} />}
          label={t('palette.label')}
          title={t('palette.shortcut')}
          onClick={onOpenPalette}
        />
        <IconButton
          icon={<ActivityIcon size={14} />}
          label={t('overview.nav.activity')}
          active={activeTaskKind === 'runs'}
          onClick={() => { onOpenTask('runs') }}
        />
        <IconButton
          icon={<HistoryIcon size={14} />}
          label={t('task.title.history')}
          active={activeTaskKind === 'history'}
          onClick={() => { onOpenTask('history') }}
        />
        <IconButton
          icon={<AboutIcon size={14} />}
          label={t('overview.nav.about')}
          active={activeTaskKind === 'about'}
          onClick={() => { onOpenTask('about') }}
        />
      </div>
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
