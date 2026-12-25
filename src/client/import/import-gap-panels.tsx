/**
 * 导入预览/结果页的两块「只读事实」面板（计划 §3p.1 / §3b / §3j）。
 *
 * 为什么单独成文件而不是塞进 `ImportWizardView.tsx`：那个文件有 t45 拆分棘轮
 * （`src/client/import/import-wizard-split.test.ts` 钉 ≤800 行，拆分后 ≈750），
 * 判定仍在 `src/ui/import-gaps-view.ts`（纯函数 + node 测试），这里只装配。
 */
import type { ImportPlan } from '../../core/types.ts'
import type { ImportGapKind } from '../../core/import-gaps.ts'
import {
  gapCodeTextKey,
  gapKindTextKey,
  isEmptyGapsView,
  outstandingGapsView,
} from '../../ui/import-gaps-view.ts'
import type { ImportGapViewItem } from '../../ui/import-gaps-view.ts'
import type { UiT } from '../../ui/i18n.ts'
import { redact } from '../../security/redaction.ts'
import { Badge, Card } from '../common/primitives/ui.tsx'
import css from '../config-manager.module.css'

/** 严重度 → Badge 视觉（只为渲染，不参与判定）。 */
function gapBadgeKind(severity: ImportGapViewItem['severity']): 'error' | 'warn' | 'info' {
  return severity === 'error' ? 'error' : severity === 'warning' ? 'warn' : 'info'
}

/**
 * 导入结果页尾部的缺口清单（计划 §3b / §3j）：需要重启、需要人来做、本次没写入。
 *
 * 判定在 `src/ui/import-gaps-view.ts`（纯函数，与 core 引擎有 parity 测试），这里只装配：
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
