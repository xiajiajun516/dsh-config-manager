/**
 * PageFooter —— 页面/向导固定底栏（页面骨架件之一）。
 *
 * 为什么抽出来：产物库底栏（.libraryFooter）、导入结果底栏（.resultFooter）与各向导步骤的
 * 收尾操作行各自手写 flex/border-top/spacer，导致间距、分隔线与贴底行为不一致。
 * 统一为一个纯布局原语：左侧放状态/计数，右侧放动作按钮组（主按钮至多一个）。
 */
import type { ReactNode } from 'react'
import css from '../../config-manager.module.css'

export interface PageFooterProps {
  /** 左侧状态/计数/次要入口（可选） */
  leading?: ReactNode
  /** 右侧动作按钮组 */
  children: ReactNode
  /** 屏私有修饰类（可选） */
  className?: string
}

/** 固定底栏（左状态/次要动作 + 右主次按钮组）。 */
export function PageFooter({ leading, children, className }: PageFooterProps) {
  const cls = [css.pageFooter, className].filter((c) => c !== undefined).join(' ')
  return (
    <div className={cls}>
      {leading}
      <span className={css.statusSpacer} />
      {children}
    </div>
  )
}
