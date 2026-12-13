/**
 * SectionCard —— 内容区卡片（标题 + 动作 + 内容，2026-12-09）。
 *
 * 为什么抽出来：`<Card><SectionTitle …/>{children}</Card>` 是这个仓库里出现频率最高的组合
 * （备份设置卡、磁盘占用卡、会话体检卡、同步通道卡…），但每个调用点各写一遍就有三个自由量
 * 每次都要重新决定：标题行要不要 action 槽、内容与标题之间要不要额外间距、卡片要不要 className。
 * 抽出来之后这三件事只在**一处**成立。
 *
 * 与 `Card` 的分工：`Card` 是纯容器（要自己摆标题时用）；`SectionCard` 自带标题行。
 * 内容区**不加**额外 margin —— 纵向节奏由卡片自己的 `gap` 承担（§5：间距由容器统一给）。
 *
 * 类名复用既有 `.card` / `.sectionTitleBlock` / `.statusSpacer` —— 零新 CSS。
 */
import type { ReactNode } from 'react'
import { Card, SectionTitle } from '../primitives/ui.tsx'
import css from '../../config-manager.module.css'

export interface SectionCardProps {
  /** 卡片标题（必填） */
  title: string
  /** 常驻副标题：动态/元数据文案（当前值、计数、状态） */
  subtitle?: string
  /** 说明性文案的悬停承载（挂标题 title —— §7） */
  tooltip?: string
  /** 标题旁的内联状态徽章或计数（可选） */
  badge?: ReactNode
  /** 标题行右端动作（刷新 / 体检这类只作用于本区块的控件） */
  actions?: ReactNode
  /** 卡片内容 */
  children: ReactNode
  /** 吃满页面剩余高度并建立纵向 flex 内滚链（消灭底部空洞） */
  fill?: boolean
  /** 屏私有修饰类（可选）：只叠加形态，不改内部节奏 */
  className?: string
  /** 加载中：透传给外层 `Card`，标注 `aria-busy="true"` */
  busy?: boolean
  /** 卡片区域的无障碍名（可选） */
  ariaLabel?: string
}

/** 区块卡片（标题行 + 内容）。 */
export function SectionCard({ title, subtitle, tooltip, badge, actions, children, fill, className, busy, ariaLabel }: SectionCardProps) {
  const cls = [fill === true ? css.sectionCardFill : undefined, className]
    .filter((c): c is string => c !== undefined && c !== '')
    .join(' ')
  return (
    <Card className={cls === '' ? undefined : cls} busy={busy} ariaLabel={ariaLabel}>
      <SectionTitle title={title} subtitle={subtitle} tooltip={tooltip} badge={badge} action={actions} />
      {children}
    </Card>
  )
}
