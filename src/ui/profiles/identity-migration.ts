/**
 * 「勾选会跟着数据走」的迁移预览（P1-1b 的渲染层）。
 *
 * 背景（P1-1 / `V3-A-01`）：`stableIdentity` 打开后，没有 `id` 的区域换成派生身份，单元 id 随之变化；
 * 用户机器上保存的**旧勾选**拿的是旧串。`core/selection-model.ts` 的 `previewIdentityMigration`
 * 回答「会映射多少、有多少映射不上」，本模块只把它讲成用户能决定要不要继续的一句话。
 *
 * 三条判据：
 *  1. **不猜也不吞**：`unmappedSelections` 必须可见（那可能是被卸载的插件，也可能是别的分区的 id）；
 *  2. **不能让人以为勾选丢了**：有映射时正面说清「跟着数据走」；
 *  3. **没有事实就不说话**：预览缺省（开关关 / 宿主还没给）或三项全零 ⇒ **零输出**，不占位。
 *
 * 只读 `core/selection-model.ts` 的**类型**：判定与映射在 core，文案在这层（core 不碰 UI 文案）。
 */
import type { IdentityMigrationPreview } from '../../core/selection-model.ts';
import type { UiT } from '../i18n/i18n.ts';

/**
 * 把迁移预览渲染成用户可读的句子。
 *
 * @param preview `previewIdentityMigration` 的结果（可能缺省 —— 开关关 / 宿主未提供）
 * @returns 摘要行 + （仅当有无法映射的勾选时）一条提示；无事实时返回**空数组**
 */
export function renderIdentityMigration(
  preview: IdentityMigrationPreview | undefined,
  t: UiT,
): string[] {
  if (preview === undefined) return [];
  const lines: string[] = [];
  if (preview.mappedSelections > 0) {
    // 有映射 ⇒ 正面说清「勾选没丢」：这是用户真正关心的一句
    lines.push(t('hint.identityMigration.mapped', { count: String(preview.mappedSelections) }));
  }
  if (preview.unmappedSelections > 0) {
    // 映射不上的一律如实报数：不猜成「没勾过」，也不静默丢弃
    lines.push(t('hint.identityMigration.unmapped', { count: String(preview.unmappedSelections) }));
  }
  return lines;
}
