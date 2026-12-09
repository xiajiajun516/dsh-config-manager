/**
 * 「勾选迁移」预览块（P1-1b 的渲染点）。
 *
 * 句子由 `ui/profiles/identity-migration.ts` 产出（纯函数、字典驱动），这里只排版。
 * **没有迁移事实就整块不渲染**（`lines` 为空即 return null）—— 开关关着时界面必须与改造前
 * 逐字一致：不许出现空盒子，也不许出现「0 个勾选会迁移」这种废话。
 */
import type { IdentityMigrationPreview } from '../../core/selection-model.ts'
import type { UiT } from '../../ui/i18n/i18n.ts'
import { renderIdentityMigration } from '../../ui/profiles/identity-migration.ts'
import css from '../config-manager.module.css'

export interface IdentityMigrationHintProps {
  /** `previewIdentityMigration` 的结果；缺省 = 开关关 / 宿主未提供 ⇒ 不渲染 */
  preview?: IdentityMigrationPreview
  /** 展示层翻译器（必传：英文界面不得回落中文） */
  t: UiT
}

export function IdentityMigrationHint({ preview, t }: IdentityMigrationHintProps) {
  const lines = renderIdentityMigration(preview, t)
  if (lines.length === 0) return null
  return (
    <div className={css.reportBlock}>
      <div className={css.groupLabel}>{t('hint.identityMigration.group')}</div>
      <ul className={css.reportList}>
        {lines.map((line, index) => <li key={String(index)} className={css.reportWarningRow}>{line}</li>)}
      </ul>
    </div>
  )
}
