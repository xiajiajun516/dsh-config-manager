/**
 * 导入结果的**纯投影**：`needsRestart` 判据（计划与执行两侧共用）+「未生效项」结构化
 * （issue #56 第二条线，含 issue #154 的真分区）。
 *
 * 从 `analyzer.ts` 原样搬出（行为零变化），只为让那个巨型文件降回体量棘轮之内：
 * 本模块零运行期依赖、只 import 类型，`analyzer.ts` 与同步侧共享同一份实现。
 */
import type { ExecutedItem, ImportIneffectiveItem, PlanItem } from './types.ts';
import type { SectionId } from '../schema/types.ts';

/**
 * 计划与执行两侧共用的 `needsRestart` 判据：插件安装项（任何 `Install`）或 MCP 写入项（非 Skip/Warning）。
 *
 * `createImportPlan` 用它生成计划种子；同步侧 `gatePluginInstalls` 在把 npm 安装项摘成
 * `Skip` 后用同一份判断重算 —— 「开关关 + 零安装 ≠ 需要重启」由此与计划口径一致。
 */
export function planItemsNeedRestart(items: readonly PlanItem[]): boolean {
  return items.some((i) => i.kind === 'Install' || (i.adapter === 'mcp' && i.kind !== 'Skip' && i.kind !== 'Warning'));
}

/**
 * 把「未生效项」（`status='warning'`）从 warnings 里**结构化**出来（issue #56 第二条线）。
 *
 * warning 是刻意的非致命语义（不触发回滚、不让 ok 变 false），但上层必须能说清
 * 「这次哪些步骤没生效」——真机：插件安装失败（warning）排在凭据写入之前且中断了它，
 * 用户看到的却是「同步完成」。
 *
 * `sectionOfItem` 由导入执行侧在「产生该项的那一层」登记真分区（issue #154：插件项 id
 * 前缀是 `plugin`、真分区是 `plugins`）；查不到分区时**省略该字段**，不按 id 前缀猜。
 */
export function toIneffectiveItems(
  executed: readonly ExecutedItem[],
  sectionOfItem: ReadonlyMap<string, SectionId>,
): ImportIneffectiveItem[] {
  return executed
    .filter((e) => e.status === 'warning')
    .map((e) => {
      const sectionId = sectionOfItem.get(e.itemId);
      return {
        itemId: e.itemId, adapter: e.itemId.split(':')[0] ?? e.itemId,
        ...(e.message === undefined ? {} : { message: e.message }),
        ...(e.category === undefined ? {} : { category: e.category }), ...(sectionId === undefined ? {} : { sectionId }),
      };
    });
}
