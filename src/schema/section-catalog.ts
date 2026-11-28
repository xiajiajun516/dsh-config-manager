/**
 * 同步分区目录（catalog）：从 adapter 列表派生「可进同步通道」的分区清单。
 *
 * 为什么独立成文件（计划 2026-11-28-sync-attachments RT-52）：原实现是 `src/index.ts:2174-2176`
 * 里一个**函数内 const、无导出**，测试只能用注入夹具证明「attachments 不在目录里」——
 * 那对真实 adapter 列表是否成立毫无约束。抽成纯函数后，`src/sync/companion-sections.test.ts`
 * 可以拿 `createAdapters()` 的真列表断言同一条不变量。
 *
 * 过滤口径（与抽取前逐字一致，**口径冻结**）：`portability === 'portable'` ∪ `OPT_IN_SYNC_SECTIONS`。
 * 后者是 deviceSpecific 但用户可显式勾选的分区（当前 mcp / workspaces / sessions）。
 * `attachments` 两条都不满足（deviceSpecific + `syncOptIn='off'`）⇒ **目录里永不出现**；
 * 它只作为 sessions 的伴随分区随行（见 `src/sync/companion-sections.ts` 的 `withCompanions`）。
 *
 * 分层说明：文件落在 schema 目录，但它是**宿主侧**的目录视图（读 sync 的选择面与风险分级），
 * 不属于 schema 的零依赖子集（`config.ts` / `section-registry.ts` / `types.ts` 才是那一层），
 * 不进浏览器半。本文件也**绝不** import `src/index.ts`（宿主入口只单向调用它）。
 */
import type { ConfigAdapter, Portability } from '../core/types.ts';
import { isAutoSyncEligible } from '../sync/auto-apply-sections.ts';
import { riskTierOf } from '../sync/risk.ts';
import { OPT_IN_SYNC_SECTIONS } from '../sync/sync-selection.ts';
import type { SectionRiskTier } from './section-registry.ts';
import type { SectionId } from './types.ts';

/**
 * 目录条目：形状 = status 路由回填 UI「同步分区」勾选列表的那一份。
 *
 * 字段顺序与抽取前 `src/index.ts:2176` 的对象字面量一致（序列化顺序也在守护范围内）。
 */
export interface SectionCatalogEntry {
  id: SectionId;
  displayName: string;
  portability: Portability;
  defaultIncluded: boolean;
  riskTier: SectionRiskTier;
  autoSyncEligible: boolean;
}

/**
 * 同步分区目录：`portable` 分区 ∪ 显式可选的同步分区（保序，顺序 = 入参 adapter 顺序）。
 *
 * 返回值新数组、新对象；不修改入参、不读盘、零 ctx —— 同一 adapter 列表恒得同一结果。
 */
export function buildSyncSectionCatalog(adapters: ConfigAdapter[]): SectionCatalogEntry[] {
  return adapters
    .filter((a) => a.portability === 'portable' || OPT_IN_SYNC_SECTIONS.includes(a.id))
    .map((a) => ({ id: a.id, displayName: a.displayName, portability: a.portability, defaultIncluded: a.defaultIncluded, riskTier: riskTierOf(a.id) ?? 'high', autoSyncEligible: isAutoSyncEligible(a.id) }));
}
