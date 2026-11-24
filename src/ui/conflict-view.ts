/**
 * 冲突决策收集（规范 §11，m6-ui）。
 *
 * 输入：ImportPlan.items 中的 Conflict 项（目标存在且不同）。
 * 输出：逐项决策 Keep Current / Use Imported / Review，转为 core ImportDecisions.resolutions。
 *
 * 纯逻辑：只收集用户选择，不触碰 core；未决（review/未选）项在预览时如实展示。
 */
import type { ImportPlan, ItemResolution, PlanItem } from '../core/types.ts';
import type { ConflictViewItem } from './types.ts';

export class ConflictCollector {
  private readonly plan: ImportPlan;
  private readonly decisions = new Map<string, ItemResolution>();

  constructor(plan: ImportPlan) {
    this.plan = plan;
  }

  /** 需要用户决策的冲突项（kind === 'Conflict'） */
  get conflicts(): PlanItem[] {
    return this.plan.items.filter((i) => i.kind === 'Conflict');
  }

  /**
   * 批量按钮的作用面：**排除 `severity === 'error'` 的危险目标**（计划 §3p.1）。
   *
   * 为什么排除：`severity:'error'` 的 Conflict 指的是「写下去会改启动行为 / 会被执行」的目标
   * （`BOOT_CRITICAL_RELS`、`cordis.patch.yml`、`.env*`、可执行脚本、含 scripts 的插件清单）。
   * 它们缺省不写，必须逐项在 ConfirmDialog 里确认；一旦进了批量集合，一次「全部覆盖」就能整文件
   * 替换启动补丁 —— 这正是 R17-1 报的那条 P0。逐项 `resolve()` 不受影响。
   */
  get batchEligible(): PlanItem[] {
    return this.conflicts.filter((i) => i.severity !== 'error');
  }

  /** 设置某项决策；未出现在冲突列表中的 id 忽略并返回 false */
  resolve(itemId: string, resolution: ItemResolution): boolean {
    if (!this.conflicts.some((i) => i.id === itemId)) return false;
    this.decisions.set(itemId, resolution);
    return true;
  }

  /** 批量决策（keepCurrent / useImported）—— P0-③ 批量操作，作用面 = `batchEligible`。
   *  返回实际决策的项数。与逐项 resolve 语义一致：未出现在冲突列表中的 id 不会进入决策表；
   *  `severity:'error'` 的危险目标**不**被批量决策（必须逐项确认，见 batchEligible）。 */
  resolveAll(resolution: Extract<ItemResolution, 'keepCurrent' | 'useImported'>): number {
    let applied = 0;
    for (const item of this.batchEligible) {
      this.decisions.set(item.id, resolution);
      applied += 1;
    }
    return applied;
  }

  /** 单项当前决策（未决策返回 null） */
  decisionOf(itemId: string): ItemResolution | null {
    return this.decisions.get(itemId) ?? null;
  }

  /** 仍未解决（review 或未决策）的冲突项 */
  unresolved(): PlanItem[] {
    return this.conflicts.filter((i) => {
      const d = this.decisions.get(i.id);
      return d === undefined || d === 'review';
    });
  }

  get hasUnresolved(): boolean {
    return this.unresolved().length > 0;
  }

  /** 转 core 决策表（供 createImportPlan / executeImportPlan 使用） */
  toResolutions(): Record<string, ItemResolution> {
    const out: Record<string, ItemResolution> = {};
    for (const [id, res] of this.decisions) out[id] = res;
    return out;
  }

  /** 构造视图项列表（React 绑定用）：含当前/导入摘要占位 */
  viewItems(): ConflictViewItem[] {
    return this.conflicts.map((item) => ({
      item,
      currentSummary: item.detail?.split('\n')[0],
      importedSummary: undefined,
      resolution: this.decisionOf(item.id),
      // 危险目标：批量按钮不覆盖它，界面必须关掉该行的批量勾选/按钮并只留逐项确认
      requiresPerItem: item.severity === 'error',
    }));
  }
}
