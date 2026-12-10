/**
 * DiffView —— 差异视图（2026-12-09）。
 *
 * 分工：**画**交给 `DiffTable`（双栏对照、行号着色、块头），本组件只补「外面那层」——
 * 文件头与统计。两件事分开的理由：`DiffTable` 已经被恢复计划与回滚点两处复用，
 * 它不该知道「这次是好几个文件」还是「只有一个」。
 *
 * 为什么需要这层：`library/RestorePlanView` 与回滚点的差异查看各自在 `DiffTable`
 * 外面手写文件头（路径 + `+A / −R`），两份实现已经开始在截断与等宽字体上漂移。
 *
 * 结构：可选文件头 → `DiffTable`。文件头**只在调用方没在别处写过路径时**传 `title` ——
 * 同一路径不画两遍（与 `DiffTableProps.title` 同一判据）。
 *
 * 类名复用既有 `.diffFileHead` / `.diffFilePath` / `.diffFileStat` / `.diffScroll` —— 零新 CSS。
 */
import type { DiffHunk } from '../../../utils/line-diff.ts'
import { DiffTable } from '../data/DiffTable.tsx'

export interface DiffViewProps {
  /** 差异块（宿主给的全部内容，不做截断） */
  hunks: readonly DiffHunk[]
  /** 左侧列头（before = 当前） */
  beforeLabel: string
  /** 右侧列头（after = 目标 / 快照） */
  afterLabel: string
  /** 文件路径（可选）：调用方已在别处写过路径时不传 */
  title?: string
  /** 单元格文本安全化（缺省 `redact`） */
  sanitize?: (text: string) => string
}

/** 差异视图（文件头 + 双栏对照）。 */
export function DiffView({ hunks, beforeLabel, afterLabel, title, sanitize }: DiffViewProps) {
  return (
    <DiffTable
      hunks={hunks}
      beforeLabel={beforeLabel}
      afterLabel={afterLabel}
      title={title}
      sanitize={sanitize}
    />
  )
}
