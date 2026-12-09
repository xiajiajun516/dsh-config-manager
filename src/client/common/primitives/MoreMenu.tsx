/**
 * 导航条溢出的「更多 ▾」菜单（UI v2 §5.6）。
 *
 * 由 `src/ui/shell/nav-model.ts` 的 `navLayout` 判定「哪几个页签放不下」，壳层把那些项交给本组件。
 * **调用方负责判断**：`items.length === 0` 时不要渲染本组件（放得下就没有「更多」按钮）。
 *
 * 五条实现契约照抄 `common/Select.tsx`（同一种自绘弹层，不能有两套行为）：
 *   ① 弹层 absolute 留在原地、**不 portal** —— 本插件的 Radix 弹窗已经挂在
 *      #dsh-config-manager-root 内，再 portal 一次会引入第二套层叠上下文。
 *      代价：**祖先链一级都不能 overflow 裁剪** —— .navStrip 曾写 overflow: hidden，弹层被切成
 *      分隔条下沿的一条（2026-11-14 真机反馈「小视口下点开『更多』什么都不显示」）。
 *      这条不变量由 nav-menu-clip-guard.test.ts 钉住；
 *   ② **Esc 必须 stopPropagation** —— 它可能位于 Radix 弹窗 / 侧滑面板内，冒泡会把它们一起关掉；
 *   ③ 点击外部关闭监听 mousedown（比 click 早，且覆盖右键与拖拽结束）；
 *   ④ 高亮移动复用 `ui/selection/select-model.ts`（已有 node 单测），本文件只装配；
 *   ⑤ **高亮项滚动只动菜单自身**（禁止 `scrollIntoView`）—— 与 Select 同一条教训（2026-10-03 真机
 *      「选快照时整页跳走」）：它会连带滚动所有可滚动祖先（`overflow: hidden` 的 .section 与窗口）。
 *
 * 与 Select 的两点差异：
 *   - 语义是菜单不是下拉：`aria-haspopup="menu"` + `role="menu"` + `role="menuitemradio"` + `aria-checked`；
 *   - 按钮外观与 `.navTab` 完全一致（见 CSS 的规则分组），并且**当前页在被隐藏的项里时按钮高亮**
 *     —— 否则用户看不出「我现在在哪一页」。
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  edgeActiveIndex, initialActiveIndex, stepActiveIndex,
  type SelectOption,
} from '../../../ui/selection/select-model.ts'
import { ChevronDownIcon } from './Icon.tsx'
// 体积纪律同 Icon.tsx：从独立模块路径取，不走桶导出。
// 为什么不进 Icon.tsx 的图标表：本轮授权只到本文件；`⋯` 目前只有本组件一个消费方，
// 为一个图标扩共享表会让「图标只经 Icon.tsx」这条约束多一处例外。要收编随时可移。
import MoreHorizontal from 'lucide-react/dist/esm/icons/more-horizontal.mjs'
import { menuAlign } from './menu-align.ts'
import css from '../../config-manager.module.css'

export type MoreMenuItem =
  | {
      /** 页面 id（`mode='nav'`）或动作 id（`mode='command'`） */
      id: string
      /** 已本地化的文案 */
      label: string
      /**
       * 仅 `mode='command'` 生效：该项是破坏性动作（红字 + `data-danger`）。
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
       * **为什么是数据而不是 CSS 伪元素**（`[data-danger]::before`）：伪元素会让**每一个**
       * danger 项都带线，而线只在「危险分组」之前出现一次。分隔是数据形状，不是样式附属 ——
       * 由调用方在 items 里放一条决定位置，CSS 不该猜。
       *
       * 语义：`role="separator"`，不可聚焦、不参与键盘导航、`commit` 永不命中（它不属于
       * `selectable`，索引也不落在 `options` 上）。
       */
      kind: 'separator'
    }

/**
 * 语义分流（2026-12-08 新增）：
 *  - `nav`（默认，行为一字未改）：导航溢出，项是**单选** ⇒ `role="menuitemradio"` + `aria-checked`；
 *  - `command`：行内动作菜单，项是**命令**（点一次执行一次）⇒ `role="menuitem"`，**不带**
 *    `aria-checked`。用 menuitemradio 装命令会让读屏把「改名」念成「未选中的单选项」，那是无障碍缺陷。
 *
 * 两组语义并存但互斥，靠本字段分流；新增消费者不传该字段时保持 `nav` 的既有行为。
 */
export type MoreMenuMode = 'nav' | 'command'

export interface MoreMenuProps {
  /** 被移出导航条的项（**至少一项**；为空时本组件不该被渲染） */
  items: MoreMenuItem[]
  /** 当前页 id：命中时按钮高亮，菜单里对应项标选中（**仅 nav 模式使用**） */
  activeId?: string
  onSelect: (id: string) => void
  /** 按钮与菜单的无障碍名（如「更多页面」） */
  label: string
  /**
   * 禁用整个入口（产物库行内动作进行中时，其余动作一律不可点 —— DESIGN §8.11）。
   * 禁用只拦行为、不换外观：行内的「在忙」提示由调用方另行渲染（那里换的是转圈 + 动作名），
   * 这里只负责「点不开、键盘也打不开」。
   */
  disabled?: boolean
  /** 语义与触发器形态：`nav` = 页签「更多 ▾」；`command` = 图标 `⋯`。默认 `nav`。 */
  mode?: MoreMenuMode
  /**
   * 追加到根节点的类名（与 `Chip` 同口径：`css.x` + 调用方给的那一个）。
   * 存在的理由：调用方的空间层要按「本空间的选择器」微调触发器（如产物库行内 26×26），
   * 而 `.navMoreRoot` 定义在公共层 —— 空间层直接写 `.space .navMoreRoot` 会被 CSS Modules
   * 加上空间层前缀而失配，只能让调用方把自己的类透传进来当钩子。
   */
  className?: string
}

export function MoreMenu({ items, activeId, onSelect, label, disabled = false, mode = 'nav', className }: MoreMenuProps) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [align, setAlign] = useState<'start' | 'end'>('start')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  const command = mode === 'command'
  /**
   * 可选项 = items 去掉分隔线。**options 只从 selectable 生成** —— 于是键盘导航、
   * `initialActiveIndex`、`commit` 全部自动跳过 separator，不需要在每处再判一次类型。
   */
  const selectable = items.filter((item) => item.kind !== 'separator')
  const options: SelectOption[] = selectable.map((item) => ({ value: item.id, label: item.label }))
  /** 当前页在「更多」里：按钮必须高亮，否则导航条上找不到「我在哪」。命令模式无此概念。 */
  const activeInOverflow = !command && activeId !== undefined && selectable.some((item) => item.id === activeId)

  const close = (refocus: boolean): void => {
    setOpen(false)
    setActive(-1)
    if (refocus) rootRef.current?.querySelector('button')?.focus()
  }

  const openMenu = (): void => {
    if (disabled) return
    setActive(initialActiveIndex(options, activeId ?? ''))
    setAlign(menuAlign(rootRef.current))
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

  // 点击外部关闭：mousedown 比 click 早，且能覆盖右键与拖拽结束
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      const root = rootRef.current
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => { document.removeEventListener('mousedown', onPointerDown) }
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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    // 禁用态整块不响应键盘（按钮本身已 disabled，这是对「打开中突变为禁用」的兜底）
    if (disabled) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        const delta = event.key === 'ArrowDown' ? 1 : -1
        if (!open) {
          setActive(initialActiveIndex(options, activeId ?? ''))
          setAlign(menuAlign(rootRef.current))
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
        // 必须吞掉：外层可能是 Radix 弹窗 / 侧滑面板，冒泡会把它们一起关掉
        event.stopPropagation()
        event.preventDefault()
        close(true)
        return
      }
      case 'Tab': {
        if (open) close(false)
        return
      }
      default:
        return
    }
  }

  return (
    <div
      ref={rootRef}
      // navMoreRoot 只做一件事：在 .navStrip 里 flex: none（.selectRoot 是可收缩的）
      className={`${css.selectRoot} ${css.navMoreRoot}${className === undefined ? '' : ' ' + className}`}
      data-open={open ? '' : undefined}
      data-align={align}
    >
      <button
        type="button"
        className={command ? css.iconBtn : css.navMore}
        // 当前页被藏进「更多」时按钮高亮：与 .navTab[data-active] 同一套视觉（命令模式无此概念）
        data-active={activeInOverflow ? '' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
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
      {open && (
        <div ref={listRef} id={menuId} className={css.selectMenu} role="menu" aria-label={label}>
          {items.map((item, itemIndex) => {
            // 分隔线：数据里的一个位置标记，不参与 options 索引（见 selectable 的注释）
            if (item.kind === 'separator') {
              return <div key={`sep-${String(itemIndex)}`} role="separator" className={css.selectMenuSeparator} />
            }
            const index = selectable.indexOf(item)
            return (
            <div
              key={item.id}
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
              <span className={css.selectOptionLabel}>{item.label}</span>
            </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
