/**
 * 「数据没进备份」的可动作提示块（P1-12 的渲染点）。
 *
 * 分工：句子由 `ui/shell/data-dir-hints.ts` 产出（纯函数、字典驱动），这里只负责排版。
 * **没有结构化事实就整块不渲染**（`lines` 为空即 return null）—— 见 `renderDataDirHints` 的判据：
 * 宁可不说，也不说一句「出错了」式的空话。
 */
import type { DataDirHint } from '../../../core/types.ts'
import type { UiT } from '../../../ui/i18n/i18n.ts'
import { renderDataDirHints } from '../../../ui/shell/data-dir-hints.ts'
import css from '../../config-manager.module.css'

export interface DataDirHintsProps {
  /** 结构化原因（`ExportSection.hints`；缺省 = 旧宿主 / 生产端未接 ⇒ 不渲染） */
  hints?: readonly DataDirHint[]
  /** 展示层翻译器（必传：英文界面不得回落中文） */
  t: UiT
}

export function DataDirHints({ hints, t }: DataDirHintsProps) {
  const lines = renderDataDirHints(hints, t)
  if (lines.length === 0) return null
  return (
    <div className={css.reportBlock}>
      <div className={css.groupLabel}>{t('hint.dataDir.group')}</div>
      <ul className={css.reportList}>
        {lines.map((line, index) => <li key={String(index)} className={css.reportWarningRow}>⚠ {line}</li>)}
      </ul>
    </div>
  )
}
