/**
 * KeyValueList —— 键值对清单（2026-12-09）。
 *
 * 复用判据：`.factGrid` + `.factLabel` + `.factValue` 是仓库里已在用的键值形态
 * （备份位置 / 同步通道 / 同步总开关 / 工作目录 四张卡），本组件只是把它变成
 * 「传数组、不手写四个 span」的形状 —— **不新建任何视觉类**。
 *
 * 与 `ReportView` 的分工：`ReportView` 是**整份报告**（分节、表格、差异、警告块），
 * 键值行只是它内部的一种块。要在一张卡里列三五个属性时用它太重（会带进报告布局与分节头）。
 *
 * 与 `StatTile` 的分工：这里标签在前（索引），值可等宽、可省略；`StatTile` 是数值在前。
 */
import type { ReactNode } from 'react'
import css from '../../config-manager.module.css'

export interface KeyValueItem {
  /** 属性名 */
  label: string
  /** 值（字符串或已格式化的节点；长值走 ellipsis） */
  value: ReactNode
  /** 等宽显示（路径 / 哈希 / 版本号这类要逐字符核对的） */
  mono?: boolean
}

export interface KeyValueListProps {
  items: KeyValueItem[]
}

/** 键值清单（`auto-fit` 网格，每格「标签 + 值」）。 */
export function KeyValueList({ items }: KeyValueListProps) {
  return (
    <div className={css.factGrid}>
      {items.map((item) => (
        <div key={item.label} className={css.factCell}>
          <span className={css.factLabel}>{item.label}</span>
          <span className={item.mono === true ? `${css.factValue} ${css.mono}` : css.factValue}>{item.value}</span>
        </div>
      ))}
    </div>
  )
}
