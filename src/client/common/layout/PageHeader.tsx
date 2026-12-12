/**
 * PageHeader —— 页面标题区（页面骨架三件套之一，2026-12-09）。
 *
 * 为什么抽出来：`.headRow` + `SectionTitle` + `.statusSpacer` + 动作 这三件套在每个页面
 * 都被手写一遍（`MarketPanel` 的详情页、其余页面的顶部区），差别只在标题文案与右侧按钮。
 * 手写的代价是**间距节奏漂移**：spacer 忘了加 → 动作贴左；顺序写反 → 按钮跑到标题前面。
 *
 * 槽位语义：
 *   - `title` 必填（同时是 h3 文本）。
 *   - `description` = **常驻副标题**，只放动态/元数据文案（当前项名、计数、必须看到的下一步）。
 *     纯机制说明走 `tooltip`（§7：说明文字只有 title 与常驻正文两个承载体）。
 *   - `actions` = 右侧动作。内部自带推右 spacer，调用方**不要**再塞 `<span className={css.statusSpacer} />`。
 *
 * 类名全部复用既有 `.headRow` / `.sectionTitleBlock` / `.statusSpacer` —— 零新 CSS。
 */
import type { ReactNode } from 'react'
import { Button, SectionTitle } from '../primitives/ui.tsx'
import { Icon } from '../primitives/Icon.tsx'
import css from '../../config-manager.module.css'

export interface PageHeaderProps {
  /** 页面标题（必填） */
  title: string
  /** 常驻副标题：动态/元数据文案（当前项、计数、下一步指引） */
  description?: string
  /** 说明性文案的悬停承载（挂标题的 title，界面零图标 —— §7） */
  tooltip?: string
  /** 页内下钻返回回调（与 backLabel 成对使用） */
  onBack?: () => void
  /** 返回按钮文案（与 onBack 成对使用） */
  backLabel?: string
  /** 右侧动作（按钮组 / 图标按钮）；多处时调用方自己包一层 flex */
  actions?: ReactNode
}

/** 页面标题区（可选返回按钮 + 标题 + 可选副标题 + 右侧动作）。 */
export function PageHeader({ title, description, tooltip, onBack, backLabel, actions }: PageHeaderProps) {
  const hasActions = actions !== undefined
  return (
    <div className={css.headRow}>
      {onBack !== undefined && backLabel !== undefined && (
        <Button size="sm" variant="ghost" onClick={onBack}>
          <Icon name="chevronLeft" size={14} />
          {backLabel}
        </Button>
      )}
      <SectionTitle title={title} subtitle={description} tooltip={tooltip} />
      {hasActions && <span className={css.statusSpacer} />}
      {actions}
    </div>
  )
}
