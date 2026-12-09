/**
 * 可执行文件清单的**分组**纯函数（T2，计划 §19.6 / D3「按分区排序」）。
 *
 * 为什么单独抽出来：排序口径（`SECTION_IDS` 的 applyOrder，unknown 最后）在
 * `core/executable-entries.ts` 一处定死，那之后界面只该做「按分区归并」——
 * 既不重新排序（两套排序迟早漂移），也不该让这段逻辑跟着 React 壳无法单测。
 *
 * 输入前提：`executableEntriesOf()` / `executableEntriesFromAnalysis()` 的输出
 * 已按 applyOrder 排好。但这里**不假设同一分区一定相邻**（H4：乱序输入会切出两个同名组头，
 * 用户看到两组「会话」）；改为按分区 key 聚合，组序 = 分区**首次出现**顺序，组内 = 输入相对顺序。
 */

import type { ExecutableEntry, ExecutableSectionId } from '../../core/executable-entries.ts';

/** 一个分区下的一组条目（`items` 顺序 = 输入顺序 = 渲染顺序）。 */
export interface ExecutableGroup {
  section: ExecutableSectionId
  items: ExecutableEntry[]
}

/**
 * 把条目归并成「每个分区恰好一组」。
 *
 * 边界：空输入 → `[]`（界面据此整块不渲染）；组内**不重排**（排序口径仍唯一在上游，
 * 这里只保证同分区的条目落进同一组，且保持它们之间的相对顺序）。
 */
export function groupExecutableEntries(entries: readonly ExecutableEntry[]): ExecutableGroup[] {
  const bySection = new Map<ExecutableSectionId, ExecutableGroup>();
  const groups: ExecutableGroup[] = [];
  for (const entry of entries) {
    let group = bySection.get(entry.section);
    if (group === undefined) {
      group = { section: entry.section, items: [] };
      bySection.set(entry.section, group);
      groups.push(group);
    }
    group.items.push(entry);
  }
  return groups;
}
