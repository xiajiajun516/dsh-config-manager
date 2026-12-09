/**
 * 导入预览/结果页的两块「只读事实」面板（计划 §3p.1 / §3b / §3j）。
 *
 * 为什么单独成文件而不是塞进 `ImportWizardView.tsx`：那个文件有 t45 拆分棘轮
 * （`src/client/import/import-wizard-split.test.ts` 钉 ≤800 行，拆分后 ≈750），
 * 加两个纯展示组件会把它顶回拆分前量级。判定仍在 `src/ui/import/import-gaps-view.ts` /
 * `src/ui/import/import-extras-view.ts`（纯函数 + node 测试），这里只装配。
 */
import type { ImportPlan } from '../../core/types.ts'
import type { ImportGapKind } from '../../core/import-gaps.ts'
import {
  gapCodeTextKey,
  gapKindTextKey,
  isEmptyGapsView,
  outstandingGapsView,
} from '../../ui/import/import-gaps-view.ts'
import type { ImportGapViewItem } from '../../ui/import/import-gaps-view.ts'
import { readOnlyItemText, readOnlyPlanItems } from '../../ui/import/import-extras-view.ts'
import type { UiT } from '../../ui/i18n/i18n.ts'
import type { TranslateNS } from '../client-types.ts'
import { redact } from '../../security/redaction.ts'
import { Badge, Card, Chip } from '../common/primitives/ui.tsx'
import css from '../config-manager.module.css'

/**
 * 只读面（计划 §3p.1 第一类）：`kind:'Error'` 的计划项 —— **只展示、永不可写**。
 *
 * 为什么必须有这一块：这些项在预算「将变更 N 项」里不出现、在选择器里也不出现
 * （`sectionsFromPlan` 只给可写项），如果界面也不列，用户会以为备份里根本没有这些文件。
 * 它们是真实存在的、只是结构上不可写（撞键名 / 越界 / 非法名 / 超长）或整文件即秘密 ——
 * 说清楚比消失诚实。本卡不提供任何可写控件（`Checkbox` / 开关一律不出现）。
 */
export function ReadOnlyPlanCard({ plan, t }: {
  plan: ImportPlan | null
  t: TranslateNS<'config-manager'>
}) {
  const items = readOnlyPlanItems(plan)
  if (items.length === 0) return null
  return (
    <Card className={css.card}>
      <div className={css.groupLabel}>{t('import.extras.readOnly.title')}</div>
      <div className={css.hint}>{t('import.extras.readOnly.hint')}</div>
      <ul className={`${css.reportList} ${css.reportScroll}`}>
        {items.map((item) => (
          <li key={item.itemId} className={css.reportProblemRow}>
            <div className={css.reportProblemHead}>
              <Chip>
                {item.reason === 'sensitive'
                  ? t('import.extras.readOnly.sensitive')
                  : t('import.extras.readOnly.unwritable')}
              </Chip>
              <span className={css.mono}>{redact(readOnlyItemText(item))}</span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** 严重度 → Badge 视觉（只为渲染，不参与判定）。 */
function gapBadgeKind(severity: ImportGapViewItem['severity']): 'error' | 'warn' | 'info' {
  return severity === 'error' ? 'error' : severity === 'warning' ? 'warn' : 'info'
}

/**
 * 导入结果页尾部的缺口清单（计划 §3b / §3j）：需要重启、需要人来做、本次没写入。
 *
 * 判定在 `src/ui/import/import-gaps-view.ts`（纯函数，与 core 引擎有 parity 测试），这里只装配：
 * 组标题、逐条码 + 路径。**空则整块不渲染**；有缺口时收尾清单也不会说「全部完成」
 * （`importNextSteps().doneAllowed` 与 `outstandingGapsView()` 是同一判据）。
 */
export function ImportGapsPanel({ plan, t }: { plan: ImportPlan | null; t: UiT }) {
  const gaps = outstandingGapsView(plan)
  if (isEmptyGapsView(gaps)) return null
  const groups: { kind: ImportGapKind; items: ImportGapViewItem[] }[] = [
    { kind: 'needsRestart', items: gaps.needsRestart },
    { kind: 'needsManual', items: gaps.needsManual },
    { kind: 'skipped', items: gaps.skipped },
  ]
  return (
    <Card className={css.card}>
      <div className={css.groupLabel}>{t('importGaps.title')}</div>
      <div className={css.hint}>{t('importGaps.hint')}</div>
      {groups.filter((g) => g.items.length > 0).map((group) => (
        <div key={group.kind} className={css.nextStepsGroup}>
          <div className={css.hint}>{t(gapKindTextKey(group.kind))}</div>
          <ul className={`${css.reportList} ${css.reportScroll}`}>
            {group.items.map((item) => (
              <li
                key={`${item.kind}:${item.code}:${item.itemId ?? item.path ?? ''}`}
                className={css.reportProblemRow}
              >
                <div className={css.reportProblemHead}>
                  <Badge kind={gapBadgeKind(item.severity)}>{t(gapCodeTextKey(item.code))}</Badge>
                  {item.count !== undefined && (
                    <span className={css.hint}>{t('importGaps.counted', { count: String(item.count) })}</span>
                  )}
                </div>
                {item.path !== undefined && (
                  <div className={`${css.mono} ${css.reportItemPath}`}>{redact(item.path)}</div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Card>
  )
}
