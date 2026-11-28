/**
 * 自动应用候选面：哪些同步分区可以被「自动应用分区白名单」（`autoApplySections`）放行。
 *
 * 为什么单开一个模块（而不是散在 risk.ts / 客户端）：
 *   「哪些分区能自动落盘」此前拆成两半 —— 风险等级在 `sync/risk.ts`，
 *   manual-only 判定在客户端 `isManualOnlySyncSection`。白名单是**按分区逐条放行**的，
 *   必须先有一个 host 侧单点判据，否则「勾了能自动」与「真的会自动」会各算一套。
 *   客户端不复刻这里任何一条规则，只消费 `status.syncSections[].autoSyncEligible`。
 *
 * 零 IO、零 node 依赖：纯函数 + 注册表查询，浏览器侧 import 也不会把 node 带进 bundle。
 */
import { sectionMetaOf, type SectionRiskTier } from '../schema/section-registry.ts';
import type { SectionId } from '../schema/types.ts';
import { riskTierOf } from './risk.ts';

// 供宿主路由目录投影（index.ts 的 RouteEnvInferred）取类型名：那边体量棘轮只剩 1 行余量，
// 只能并入既有 import 语句，故从本模块转出，而不是让它再开一条 import。
export type { SectionRiskTier };

/** 候选面条目：分区 id + 风险等级（等级只用于界面展示徽章，不参与「能不能放行」的判定）。 */
export interface AutoApplyCandidate {
  id: SectionId;
  riskTier: SectionRiskTier;
}

/**
 * 该分区是否可以出现在「自动应用分区」候选面里（= 可以被白名单放行）。
 *
 * 三条排除，缺一不可：
 *   1. 未注册 id —— 远端快照/手写配置可以携带任意字符串，查不到就不猜（`sectionMetaOf` 返回 null）；
 *   2. manual-only（`syncOptIn === 'manual'`：workspaces / sessions）—— 连同步本身都要用户逐次确认，
 *      自然不能「改完就自动落盘」；
 *   3. high 风险 —— 这是安全边界而不是配置项，类型层面就排除（`riskTier !== 'high'`）。
 */
export function isAutoSyncEligible(id: SectionId): boolean {
  const meta = sectionMetaOf(id);
  if (meta === null) return false;
  if (meta.syncOptIn === 'manual') return false;
  return meta.riskTier !== 'high';
}

/**
 * 候选面：可同步分区集合 → 可被白名单放行的分区（保序去重，保留输入顺序给界面用）。
 *
 * `riskTier` 取 `riskTierOf(id) ?? 'high'`：查不到等级一律按最严处理，绝不因为「没查到」而放行。
 */
export function autoApplyCandidates(syncSectionIds: readonly SectionId[]): AutoApplyCandidate[] {
  const seen = new Set<SectionId>();
  const out: AutoApplyCandidate[] = [];
  for (const id of syncSectionIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (!isAutoSyncEligible(id)) continue;
    out.push({ id, riskTier: riskTierOf(id) ?? 'high' });
  }
  return out;
}

/**
 * 规范化 `autoApplySections`（配置读取、POST 写入两处共用同一份规则）。
 *
 * - `undefined` / 非数组 ⇒ `undefined`：**沿用 `autoApplyTier` 的旧分流，逐字不变**（回归红线）
 * - 数组 ⇒ 只留 eligible 的分区 id（未注册 / manual-only / high 一律剔除）、去重、字典序排序
 * - `[]` ⇒ `[]`：一个都不自动应用 —— 与 `undefined` 是两种语义，绝不合并
 *   （「用户显式选了空集」≠「用户还没表态」）
 *
 * `candidates`（来自 {@link autoApplyCandidates}）给了就再按候选面收窄：手写配置或旧客户端
 * 塞进来的非可同步分区（如只在便携列表里、但不在当前同步通道里的 id）也会被剔掉。
 *
 * 注意：即使调用方不给 `candidates`，非 eligible 的 id 也会被剔除 —— 这是写入口的第二道闸，
 * 手改 `sync-autosync.json` 白名单塞进 `secrets` 也不会被放行。
 */
export function normalizeAutoApplySections(
  raw: unknown,
  candidates?: readonly SectionId[],
): SectionId[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const allowed = candidates === undefined ? null : new Set<SectionId>(candidates);
  const picked = new Set<SectionId>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item as SectionId;
    if (!isAutoSyncEligible(id)) continue;
    if (allowed !== null && !allowed.has(id)) continue;
    picked.add(id);
  }
  return [...picked].sort();
}
