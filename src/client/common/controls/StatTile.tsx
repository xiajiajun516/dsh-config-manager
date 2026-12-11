/**
 * StatTile —— 指标磁贴（2026-12-09）。
 *
 * 复用判据（AGENTS.md ①Reuse ②Extend ③Refactor ④Create）：本仓库**已有**这套形态 ——
 * `.factValue`（12px / 600 / label-primary）+ `.factLabel`（11px / label-tertiary），
 * 四张卡（备份位置 / 同步通道 / 同步总开关 / 工作目录）都在用同一对类。
 * 所以这里只建 `TILES` 容器语义，**不新建值/标签的视觉类** —— 那会让同一屏出现两套字号字重。
 *
 * 与 `KeyValueList` 的分工：
 *   - `StatTile` = **指标**（一个数 + 它是什么）。数值是主角，读法「值 → 标签」。
 *   - `KeyValueList` = **键值对**（属性名 + 值）。标签是索引，读法「标签 → 值」，值可等宽、可省略。
 *   两者视觉上同源（同一对类），差别在组件的语义与排布容器。
 */
import type { ReactNode } from 'react'
import css from '../../config-manager.module.css'

export interface StatTileProps {
  /** 数值/主值（数字或短文本） */
  value: ReactNode
  /** 指标名（值下方） */
  label: string
}

/** 单个指标（值在上、标签在下）。 */
export function StatTile({ value, label }: StatTileProps) {
  return (
    <div className={css.factCell}>
      <span className={css.factValue}>{value}</span>
      <span className={css.factLabel}>{label}</span>
    </div>
  )
}

export interface StatTilesProps {
  /** 磁贴组（2–4 个为宜；超过 4 个改用 RowList 或表格） */
  children: ReactNode
  /**
   * 数值提一档（`.factGrid[data-emph] .factValue`，2026-12-09 DS 官 W117）。
   *
   * 只在该组数字是**这一屏的主结论**时打开（同步页概览四格）；普通事实行不用它 ——
   * 到处提档等于没有档。它只换字号，不改字重与行高。
   */
  emph?: boolean
  /** 固定列数（例如 4 格概览在 564px 画布下强制单行等分，不被 `minmax(150px, 1fr)` 折成两行） */
  columns?: 4
}

/** 磁贴组容器（`auto-fit` 网格，与 `.factGrid` 同一条列规则；指定 `columns` 时按固定列等分）。 */
export function StatTiles({ children, emph, columns }: StatTilesProps) {
  return (
    <div
      className={css.factGrid}
      {...(emph === true ? { 'data-emph': '' } : {})}
      {...(columns !== undefined ? { 'data-cols': String(columns) } : {})}
    >
      {children}
    </div>
  )
}
