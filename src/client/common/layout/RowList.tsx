/**
 * RowList —— 通用行列表（2026-12-09）。
 *
 * 与 `.activityRow` 的分工：`.activityRow` 是**首页活动表专用的四列 grid**
 * （72 时间 / 96 类型 / 描述 / 动作），列宽写死，不能当通用行用 —— 用它当通用行
 * 会让「只有两列」的列表左侧空出一大片。本原语是 flex 行：内容区吃剩余宽度，动作贴右。
 *
 * 行只有三种状态：静态（无 `onSelect`）/ 可点（有 `onSelect`）/ 选中（`selectedId` 命中）。
 * 可点行渲染成 `<button>` 而不是 `<div onClick>` —— 键盘 Tab 与空格/回车是原生的。
 *
 * 密度两档：`normal`（8px 纵内边距，≈36px 行）/ `compact`（4px，≈28px 行）。
 * 与 §5「列表密度按行高 + 内边距一起调」一致 —— 不改字号。
 */
import type { ReactNode } from 'react'
import css from '../../config-manager.module.css'

export interface RowListItem {
  /** 行唯一 id（同时是 React key 与选中判据） */
  id: string
  /** 行主体（标题 / 描述；调用方自己决定内部结构） */
  content: ReactNode
  /** 行尾动作（按钮 / 图标） */
  actions?: ReactNode
  /** 全宽次级内容（展开的证据/详情）；传入后行头在上、次级内容横跨整行 */
  below?: ReactNode
  /** 禁用（不可点，但仍渲染） */
  disabled?: boolean
}

export interface RowListProps {
  items: RowListItem[]
  /** 当前选中行 id（受控） */
  selectedId?: string
  /** 行点击（不传则整列只读，行渲染成 div） */
  onSelect?: (id: string) => void
  /** 密度（默认 normal） */
  density?: 'normal' | 'compact'
  /** 空列表占位（不传则不渲染任何东西 —— 与 `Empty` 原语配合使用） */
  empty?: ReactNode
  /** 列表可访问名（存在时容器带 role=list + aria-label） */
  ariaLabel?: string
}

/** 行列表（统一行高 / 密度 / 悬停 / 选中）。 */
export function RowList({ items, selectedId, onSelect, density = 'normal', empty, ariaLabel }: RowListProps) {
  if (items.length === 0 && empty !== undefined) return <>{empty}</>
  const rowCls = css.rowListItem
  return (
    <div className={css.rowList} role={ariaLabel !== undefined ? 'list' : undefined} aria-label={ariaLabel}>
      {items.map((item) => {
        const selected = item.id === selectedId
        const hasBelow = item.below !== undefined
        const shared = {
          className: hasBelow ? `${rowCls} ${css.rowListItemStacked}` : rowCls,
          'data-density': density === 'compact' ? 'compact' : undefined,
          'data-selected': selected ? '' : undefined,
        }
        const head = (
          <>
            <span className={css.rowListItemMain}>{item.content}</span>
            {item.actions !== undefined && <span className={css.rowListItemAction}>{item.actions}</span>}
          </>
        )
        const body = hasBelow ? (
          <>
            <div className={css.rowListItemHead}>{head}</div>
            <div className={css.rowListItemBelow}>{item.below}</div>
          </>
        ) : head
        if (onSelect === undefined) {
          return (
            <div key={item.id} {...shared} role="listitem" data-selected={selected ? '' : undefined}>
              {body}
            </div>
          )
        }
        return (
          <button
            key={item.id}
            type="button"
            {...shared}
            role="listitem"
            aria-current={selected ? 'true' : undefined}
            disabled={item.disabled === true}
            onClick={() => { onSelect(item.id) }}
          >
            {body}
          </button>
        )
      })}
    </div>
  )
}
