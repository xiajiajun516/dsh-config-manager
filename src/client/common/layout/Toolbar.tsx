/**
 * Toolbar —— 工具条（页面骨架三件套之一，2026-12-09）。
 *
 * 为什么抽出来：工具条的间距节奏必须与 `PageHeader` 一致（同样是 8px gap、同样允许换行、
 * 同样的下外边距），否则「标题区 → 工具条 → 内容」的前两段会读出不同的节奏。
 * 手写 `.actionRow` 的调用点分散在 60 多处，每处都在重复决定这几件事。
 *
 * 三个槽位的分工：
 *   - `children` = 动作按钮组（主操作在前，危险操作在后）。
 *   - `filters`  = 页内筛选（通常是一个 `<Segmented>`），**左对齐**、跟在按钮组后面。
 *   - `search`   = 搜索框，**推到最右**（内部用 `.statusSpacer` 推右，调用方不用管）。
 *
 * 类名复用既有 `.actionRow` / `.statusSpacer` —— 零新 CSS。
 */
import type { ReactNode } from 'react'
import css from '../../config-manager.module.css'

export interface ToolbarProps {
  /** 动作按钮组 */
  children?: ReactNode
  /** 页内筛选控件（Segmented / Select 等） */
  filters?: ReactNode
  /** 搜索框（推到最右） */
  search?: ReactNode
  /** 右侧尾随控件（排序 / 刷新等，与 search 一同推到最右） */
  trailing?: ReactNode
  /** `inline`：去掉下外边距（用于已经处在 `.actionRow[dra]` 容器内的场景） */
  inline?: boolean
  /** 屏私有修饰类（可选） */
  className?: string
}

/** 工具条（动作 + 筛选 + 右侧搜索/尾随控件）。 */
export function Toolbar({ children, filters, search, trailing, inline, className }: ToolbarProps) {
  const cls = [css.actionRow, className].filter((c) => c !== undefined).join(' ')
  const hasRight = search !== undefined || trailing !== undefined
  return (
    <div className={cls} {...(inline === true ? { 'data-inline': '' } : {})}>
      {children}
      {filters}
      {hasRight && (
        <>
          <span className={css.statusSpacer} />
          {search}
          {trailing}
        </>
      )}
    </div>
  )
}
