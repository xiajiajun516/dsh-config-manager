/**
 * 决策页分组（纯逻辑；计划 2026-11-28-import-executables-and-loading-persistence §4-A4 / §1-D3）。
 *
 * 为什么分组：冲突列表此前是「计划项顺序」的平铺流 —— 几十项里要自己找「这条属于哪个分区」，
 * 而需逐项确认的可执行面（脚本 / 启动配置 / 带 scripts 的插件清单）混在中间，既不显眼也没有
 * 自己的操作位。现在按分区聚合、可折叠（默认展开），可执行面单独成组并固定最后。
 *
 * 顺序契约：`SECTION_IDS`（= applyOrder）里出现的分区 → `unknown` → `danger`；组内保持输入顺序
 * （稳定，不重排计划项）。空组不产出。
 *
 * 判据：`requiresPerItem === true` ⇒ `danger` —— 这是危险组的**唯一**信号，由
 * `ConflictCollector.viewItems()` 从 `severity:'error'` 派生。`requiresPerItem` 目前只有
 * `extras` 危险目标会置位；敏感文件名（精确 `.env` / 私钥）是 `kind:'Error'`，不进
 * `conflicts`，根本到不了决策页。
 * 其余按计划项 `adapter` 归分区；**对不上 `SECTION_IDS` 的归 `unknown`**（老宿主 / 跨版本包可能
 * 下发本版本没有的分区 id —— 归 unknown 而不是丢弃或塞进别的分区，界面才不会撒谎）。
 *
 * 零依赖：只 import 一个注册表常量与一个类型，client 侧可直接用。
 */
import { SECTION_IDS } from '../../schema/section-registry.ts';
import type { SectionId } from '../../schema/types.ts';
import type { ConflictViewItem } from '../shell/types.ts';

export type ConflictGroupKey = SectionId | 'danger' | 'unknown';

export interface ConflictGroupView {
  key: ConflictGroupKey;
  /** 组内项：保持输入顺序（稳定） */
  items: ConflictViewItem[];
  /** `key === 'danger'`（可执行面组）—— 界面据此渲染组内批量与逐项徽章 */
  danger: boolean;
}

const SECTION_RANK = new Map<string, number>(SECTION_IDS.map((id, i) => [id, i]));
const UNKNOWN_RANK = SECTION_IDS.length;
const DANGER_RANK = SECTION_IDS.length + 1;

function rankOf(key: ConflictGroupKey): number {
  if (key === 'danger') return DANGER_RANK;
  if (key === 'unknown') return UNKNOWN_RANK;
  return SECTION_RANK.get(key) ?? UNKNOWN_RANK;
}

function keyOf(view: ConflictViewItem): ConflictGroupKey {
  if (view.requiresPerItem === true) return 'danger';
  const adapter: string = view.item.adapter;
  return SECTION_RANK.has(adapter) ? (adapter as SectionId) : 'unknown';
}

/** 按分区聚合冲突视图项；顺序 = SECTION_IDS（applyOrder）→ unknown → danger，空组不产出。 */
export function groupConflictViews(items: readonly ConflictViewItem[]): ConflictGroupView[] {
  const buckets = new Map<ConflictGroupKey, ConflictViewItem[]>();
  for (const view of items) {
    const key = keyOf(view);
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [view]);
    else bucket.push(view);
  }
  return [...buckets.entries()]
    .map(([key, list]) => ({ key, items: list, danger: key === 'danger' }))
    .sort((a, b) => rankOf(a.key) - rankOf(b.key));
}

/**
 * 组内未决条数（组头的「N 项未决」用它）。
 *
 * 口径与 `ConflictCollector.unresolved()` 逐字一致：`resolution` 为 `null`（= 决策表里没有）
 * 或 `'review'`（留在稍后再定）都算未决 —— 两处若分开算，组头与「下一步」闸门就会各说一套。
 */
export function pendingConflictCount(items: readonly ConflictViewItem[]): number {
  let pending = 0;
  for (const view of items) {
    if (view.resolution === null || view.resolution === 'review') pending += 1;
  }
  return pending;
}
