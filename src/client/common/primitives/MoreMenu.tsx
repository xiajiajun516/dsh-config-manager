/**
 * 动作菜单 / 导航溢出「更多 ▾」菜单（`role="menu"` 键盘可导航动作列表）。
 *
 * 与其它两种浮层的边界：
 *   - 键盘可导航的动作列表 → 本组件（`role="menu"` + `menuitem` / `menuitemradio`）；
 *   - 点击触发的富内容浮层 → `common/primitives/Popover.tsx`（HTML `popover="auto"`）；
 *   - 简短、非交互的悬停/聚焦提示 → `common/primitives/Tooltip.tsx`（`role="tooltip"` + `aria-describedby`）。
 *
 * 实现契约：
 *   ① 锚定到触发器（`useAnchoredOverlay` + `popover="manual"` 顶层渲染）：自动翻转上下、水平夹紧，
 *      打开期间跟随滚动/缩放重锚，不被 `.section` / 列表容器的 `overflow` 裁剪；
 *   ② **Esc 必须 stopPropagation** —— 它可能位于 Radix 弹窗 / 侧滑面板内，冒泡会把它们一起关掉；
 *      关闭后焦点回到触发器；
 *   ③ 点击外部关闭监听 mousedown（覆盖右键与拖拽结束）；
 *   ④ 失焦关闭（focus-dismissal）：焦点明确移出触发器与菜单之外时自动关闭；
 *   ⑤ 高亮移动复用 `ui/select-model.ts`（跳过 separator），**高亮项滚动只动菜单自身**（禁止 `scrollIntoView`）。
 */
import { useEffect, useId, useRef, useState } from 'react'
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  edgeActiveIndex, initialActiveIndex, stepActiveIndex,
  type SelectOption,
} from '../../../ui/select-model.ts'
import {
  MENU_GAP,
  MENU_MAX_HEIGHT,
  overlayDismissAction,
  shouldDismissOnFocusOut,
} from '../../../ui/menu-placement.ts'
import { ChevronDownIcon, Icon, type IconName } from './Icon.tsx'
import { Spinner } from './ui.tsx'
// 体积纪律同 Icon.tsx：从独立模块路径取，不走桶导出。
import MoreHorizontal from 'lucide-react/dist/esm/icons/more-horizontal.mjs'
import { useAnchoredOverlay } from './use-anchored-overlay.ts'
import css from '../../config-manager.module.css'

export type MoreMenuItem =
  | {
      /** 页面 id（`mode='nav'`）或动作 id（`mode='command' | 'split'`） */
      id: string
      /** 已本地化的文案 */
      label: string
      /** 可选前置图标（`Icon.tsx` 统一词表） */
      icon?: IconName
      /**
       * 仅 `mode='command' | 'split'` 生效：该项是破坏性动作（红字 + `data-danger`）。
       * 导航模式忽略本字段 —— 页签没有「危险」可言。
       */
      danger?: boolean
      /** 缺省即普通项；显式写 `'item'` 也行（只为与本联合的另一支对称） */
      kind?: 'item'
    }
  | {
      /**
       * 分隔线（2026-12-09，同步页需求单 ①）：危险动作分组前的视觉分隔。
       *
       * 语义：`role="separator"`，不可聚焦、不参与键盘导航、`commit` 永不命中（它不属于
       * `selectable`，索引也不落在 `options` 上）。
       */
      kind: 'separator'
    }

/**
 * 语义分流：
 *  - `nav`（默认）：导航溢出，项是单选 ⇒ `role="menuitemradio"` + `aria-checked`；
 *  - `command`：行内动作菜单，项是命令 ⇒ `role="menuitem"`，不带 `aria-checked`；
 *  - `split`：分割主操作 + 下拉菜单，左侧直达主操作，右侧箭头展开命令菜单（`role="menuitem"`）。
 */
export type MoreMenuMode = 'nav' | 'command' | 'split'

export interface MoreMenuPrimaryAction {
  /** 主操作文案（分割按钮左半显示） */
  label: string
  onClick: () => void
  /** 主操作进行中：内置 Spinner + 禁用 */
  loading?: boolean
  /** 仅禁用主操作 */
  disabled?: boolean
  /** 破坏性主操作着色 */
  danger?: boolean
  title?: string
}

export interface MoreMenuProps {
  /** 菜单项（至少一项；为空时调用方不该渲染本组件） */
  items: MoreMenuItem[]
  /** 当前页 id：命中时按钮高亮，菜单里对应项标选中（仅 nav 模式使用） */
  activeId?: string
  onSelect: (id: string) => void
  /** 按钮与菜单的无障碍名（如「更多页面」或「更多操作」） */
  label: string
  /** 禁用整个入口（split 模式下禁用下拉触发器；主操作禁用由 `primary.disabled` 或本字段共同决定） */
  disabled?: boolean
  /** 语义与触发器形态：`nav` = 页签「更多 ▾」；`command` = 图标 `⋯`；`split` = 分割触发按钮。默认 `nav`。 */
  mode?: MoreMenuMode
  /** 仅 `mode='split'` 使用：左半主操作按钮配置 */
  primary?: MoreMenuPrimaryAction
}

export function MoreMenu({ items, activeId, onSelect, label, disabled = false, mode = 'nav', primary }: MoreMenuProps) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  const split = mode === 'split' && primary !== undefined
  const command = mode === 'command' || split
  /**
   * 可选项 = items 去掉分隔线。**options 只从 selectable 生成** —— 于是键盘导航、
   * `initialActiveIndex`、`commit` 全部自动跳过 separator，不需要在每处再判一次类型。
   */
  const selectable = items.filter((item) => item.kind !== 'separator')
  const options: SelectOption[] = selectable.map((item) => ({ value: item.id, label: item.label }))
  /** 当前页在「更多」里：按钮必须高亮，否则导航条上找不到「我在哪」。命令模式无此概念。 */
  const activeInOverflow = !command && activeId !== undefined && selectable.some((item) => item.id === activeId)

  const { placement, anchorWidth } = useAnchoredOverlay(
    open,
    split ? rootRef : triggerRef,
    listRef,
    {
      preferredSide: 'bottom',
      align: command ? 'end' : 'start',
      gap: MENU_GAP,
      maxHeight: MENU_MAX_HEIGHT,
      minWidthFromAnchor: true,
    },
    items.length,
  )

  const close = (refocus: boolean): void => {
    setOpen(false)
    setActive(-1)
    if (refocus) triggerRef.current?.focus()
  }

  const openMenu = (): void => {
    if (disabled) return
    setActive(initialActiveIndex(options, activeId ?? ''))
    setOpen(true)
  }

  const commit = (index: number): void => {
    const option = options[index]
    if (option === undefined) return
    onSelect(option.value)
    close(true)
  }

  // 打开期间变为禁用（如同行另一个动作开始跑）：菜单必须收起，否则它悬空在禁用按钮上方
  useEffect(() => {
    if (disabled && open) close(false)
  }, [disabled, open])

  // 点击外部与捕获阶段 Escape 关闭：
  //   - mousedown 比 click 早，且能覆盖右键与拖拽结束；
  //   - capture 阶段监听 Escape，确保不会冒泡误关外层 Radix Modal / TaskShell。
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (!(event.target instanceof Node)) return
      if (rootRef.current?.contains(event.target) === true) return
      if (listRef.current?.contains(event.target) === true) return
      const action = overlayDismissAction('menu', { outsidePointer: true })
      if (action.dismiss) close(action.refocusTrigger)
    }
    const onDocKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const action = overlayDismissAction('menu', { key: 'Escape' })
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
  }, [open])

  // 键盘 / 悬停移动高亮后，把高亮项滚进**菜单自身**的可视区（页签多时菜单会超出一屏）。
  // 与 Select 逐字同源：**禁止 scrollIntoView**（它会连带滚走 .section 与窗口），只改菜单自己的 scrollTop。
  useEffect(() => {
    if (!open || active < 0) return
    const list = listRef.current
    const node = list?.querySelector<HTMLElement>('[data-active]')
    if (list === null || node === null || node === undefined) return
    const top = node.offsetTop
    const bottom = top + node.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  }, [open, active])

  const onBlur = (event: ReactFocusEvent<HTMLDivElement>): void => {
    if (!open) return
    const next = event.relatedTarget
    const hasNext = next instanceof Node
    const containsNext = hasNext && (
      rootRef.current?.contains(next) === true
      || listRef.current?.contains(next) === true
    )
    if (shouldDismissOnFocusOut('menu', containsNext, hasNext)) {
      const action = overlayDismissAction('menu', { focusLeft: true })
      if (action.dismiss) close(action.refocusTrigger)
    }
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    // 禁用态整块不响应键盘（按钮本身已 disabled，这是对「打开中突变为禁用」的兜底）
    if (disabled) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        const delta = event.key === 'ArrowDown' ? 1 : -1
        if (!open) {
          setActive(initialActiveIndex(options, activeId ?? ''))
          setOpen(true)
          return
        }
        setActive((current) => stepActiveIndex(options, current, delta))
        return
      }
      case 'Home':
      case 'End': {
        if (!open) return
        event.preventDefault()
        setActive(edgeActiveIndex(options, event.key === 'Home' ? 'first' : 'last'))
        return
      }
      case 'Enter':
      case ' ': {
        event.preventDefault()
        if (!open) openMenu()
        else commit(active)
        return
      }
      case 'Escape': {
        if (!open) return
        const action = overlayDismissAction('menu', { key: 'Escape' })
        // 必须吞掉：外层可能是 Radix 弹窗 / 侧滑面板，冒泡会把它们一起关掉
        if (action.stopPropagation) event.stopPropagation()
        event.preventDefault()
        if (action.dismiss) close(action.refocusTrigger)
        return
      }
      case 'Tab': {
        if (!open) return
        const action = overlayDismissAction('menu', { key: 'Tab' })
        if (action.dismiss) close(action.refocusTrigger)
        return
      }
      default:
        return
    }
  }

  const activeItemId = open && active >= 0 ? `${menuId}-item-${active}` : undefined

  const primaryDisabled = split && (disabled || primary.disabled === true || primary.loading === true)

  return (
    <div
      ref={rootRef}
      // navMoreRoot 只做一件事：在 .navStrip 里 flex: none（.selectRoot 是可收缩的）
      className={split ? `${css.selectRoot} ${css.splitMenuRoot}` : `${css.selectRoot} ${css.navMoreRoot}`}
      data-open={open ? '' : undefined}
      onBlur={onBlur}
    >
      {split ? (
        <div className={css.splitMenuGroup}>
          <button
            type="button"
            className={css.splitMenuPrimary}
            data-danger={primary.danger === true ? '' : undefined}
            aria-busy={primary.loading === true || undefined}
            title={primary.title}
            disabled={primaryDisabled}
            onClick={() => {
              if (primaryDisabled) return
              if (open) close(false)
              primary.onClick()
            }}
          >
            {primary.loading === true && <Spinner decorative />}
            {primary.label}
          </button>
          <button
            ref={triggerRef}
            type="button"
            className={css.splitMenuToggle}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            aria-activedescendant={activeItemId}
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={() => { if (disabled) return; if (open) close(false); else openMenu() }}
            onKeyDown={onKeyDown}
          >
            <ChevronDownIcon size={13} className={css.selectChevron} />
          </button>
        </div>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className={command ? css.iconBtn : css.navMore}
          // 当前页被藏进「更多」时按钮高亮：与 .navTab[data-active] 同一套视觉（命令模式无此概念）
          data-active={activeInOverflow ? '' : undefined}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-activedescendant={activeItemId}
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={() => { if (disabled) return; if (open) close(false); else openMenu() }}
          onKeyDown={onKeyDown}
        >
          {command
            // 命令模式：图标 `⋯`（不改用 .navMore 的页签外观——那是导航条的语义）
            ? <MoreHorizontal size={14} aria-hidden="true" />
            : (
              <>
                {label}
                <ChevronDownIcon size={12} className={css.selectChevron} />
              </>
            )}
        </button>
      )}
      <div
        ref={listRef}
        id={menuId}
        popover="manual"
        className={split
          ? `${css.selectMenu} ${css.selectMenuAnchored} ${css.splitMenuSurface}`
          : `${css.selectMenu} ${css.selectMenuAnchored}`}
        role="menu"
        aria-label={label}
        data-ready={open && placement !== null ? '' : undefined}
        data-side={placement?.side}
        onKeyDown={onKeyDown}
        style={open && placement !== null ? {
          left: placement.left + 'px',
          top: placement.top + 'px',
          ...(anchorWidth !== null && anchorWidth > 120 ? { minWidth: anchorWidth + 'px' } : {}),
          maxHeight: placement.maxHeight + 'px',
        } : undefined}
      >
        {open && items.map((item, itemIndex) => {
          // 分隔线：数据里的一个位置标记，不参与 options 索引（见 selectable 的注释）
          if (item.kind === 'separator') {
            return <div key={`sep-${String(itemIndex)}`} role="separator" className={css.selectMenuSeparator} />
          }
          const index = selectable.indexOf(item)
          return (
            <div
              key={item.id}
              id={`${menuId}-item-${index}`}
              className={css.selectOption}
              // 两组语义互斥：命令用 menuitem（无 aria-checked），导航用 menuitemradio（有）
              role={command ? 'menuitem' : 'menuitemradio'}
              aria-checked={command ? undefined : item.id === activeId}
              data-danger={command && item.danger === true ? '' : undefined}
              data-active={index === active ? '' : undefined}
              title={item.label}
              onMouseEnter={() => { setActive(index) }}
              // mousedown 先于 blur：阻止默认行为，避免触发器的焦点在提交前丢失
              onMouseDown={(event) => { event.preventDefault() }}
              onClick={() => { commit(index) }}
            >
              {item.icon !== undefined && <Icon name={item.icon} size={14} className={css.selectOptionIcon} />}
              <span className={css.selectOptionLabel}>{item.label}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
