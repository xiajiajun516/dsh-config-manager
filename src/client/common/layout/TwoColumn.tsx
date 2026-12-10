/**
 * TwoColumn —— 侧栏 + 正文两栏（2026-12-09）。
 *
 * 为什么抽出来：环境页与同步页都是「左边一列窄的（分区 / 通道），右边是当前项的详情」。
 * 两处各写一遍 grid 就会漂移：侧栏宽度、列间距、侧栏内 vs 正文内的纵向 gap 谁负责。
 * 本原语钉住这三件事，调用方只填两个槽位。
 *
 * 宽度只给三档（`sm`/`md`/`lg` = 180/200/240），**不接受像素值**：
 * 一旦允许传数字，每个调用点都会挑一个「看着合适」的宽度，两栏节奏立刻散掉
 * （同字号 4 档、字重 4 档的纪律）。真需要第四档就先合并掉两档。
 *
 * 纵向节奏：侧栏内部 gap 8（卡片之间），正文内部 gap 10（区块之间）—— 与页面主体一致，
 * 因为正文那栏本身就是「一个页面」。两者不共用一个 gap 值。
 */
import type { ReactNode } from 'react'
import css from '../../config-manager.module.css'

export interface TwoColumnProps {
  /** 侧栏内容（分区列表 / 通道列表） */
  sidebar: ReactNode
  /** 正文内容（当前项详情） */
  children: ReactNode
  /** 侧栏在哪边（默认 left） */
  side?: 'left' | 'right'
  /** 侧栏宽度档：sm 180 / md 200（默认）/ lg 240 */
  width?: 'sm' | 'md' | 'lg'
  /** 屏私有修饰类（可选） */
  className?: string
}

/** 两栏布局（侧栏 + 正文）。 */
export function TwoColumn({ sidebar, children, side = 'left', width = 'md', className }: TwoColumnProps) {
  const cls = [css.twoCol, className].filter((c) => c !== undefined).join(' ')
  return (
    <div className={cls} data-side={side} data-width={width}>
      <div className={css.twoColSide}>{sidebar}</div>
      <div className={css.twoColMain}>{children}</div>
    </div>
  )
}
