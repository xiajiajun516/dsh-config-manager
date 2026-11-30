/**
 * issue #155「部分应用不得回推」：**没完整落地**的分区与它凭什么是这个集合。
 *
 * 事故形态（真机）：A 机恢复 `plugins` 分区，21 个插件只装上 18 个 —— 未生效的 3 个是
 * `status:'warning'`（刻意非致命），于是分区被整块记成 applied、基线按「本机重导出」推进，
 * 下一轮推送把「只有 18 个」的本机状态当成本机版本推上去，远端被压成 18；再拉再推来回横跳。
 * 根因不是合并算法，而是**没有任何地方记住「这个分区这次没真的落地」**。
 *
 * 三件事分三层，唯一事实源都在这里：
 *  1. 判据：未生效项只认 `ImportIneffectiveItem.sectionId`（真分区 id）。**绝不用 `adapter`**
 *     ——插件项的 `adapter` 是展示串 `'plugin'`，不是 `SectionId`；用它派生会得到一个永远匹配不到
 *     适配器的 id，等于静默失效。`skipped`（用户主动跳过）**不算**未生效：用户的决定不是缺陷。
 *  2. 状态：`SyncState.unlandedSections`（可选字段，见 sync-state.ts）。写入规则是「并集 + 只清干净的」：
 *     本轮有未生效项 → 记进来；本轮**干净落地**（应用了且没有任何未生效项）→ 才清除。
 *     只按「本轮应用了」清除是不够的：重新合并常会带上旧值，未生效项还在，此时清除就等于下一轮
 *     立刻把不完整状态推上去。
 *  3. 减集：`push-skip.ts` 的 `resolveHeldSections` 把它并进 held（**独立来源**，与 `pendingMerge`
 *     各算各的）。这里只导出纯函数，不碰引擎、不碰隔离快照分支（那些分支的前置必须只有
 *     `pendingMerge`，见 D-4③）。
 *
 * 为什么单独成模块：`sync-engine.ts` 已顶在体量棘轮上限，且这些判定与 IO 无关（参照
 * `pending-merge.ts` 的分层理由）。引擎只留下「算一次、挡一次、基线少一行」的三处调用。
 */
import { registerMessageCatalog } from '../core/engine-locale.ts';
import { updateSyncStateKeys } from './state-writes.ts';
import type { SyncState } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { SectionId } from '../schema/types.ts';
import type { ImportIneffectiveItem } from '../core/types.ts';

/** 落盘依赖（与 SyncEngine 的 stateDir / fsx / msg 同源，与 `PendingMergeDeps` 同形状）。 */
export interface UnlandedDeps {
  stateDir: string
  fsx: SnapshotFs
  msg: MsgFunc
}

/**
 * 归一化 unlanded 清单：只留非空字符串、去重、排序。
 *
 * 排序不是为了好看：state 文件是人工可读的（真机排障直接看 sync-state.json），
 * 且测试与台账要靠稳定顺序比对。形状不符（损坏/被篡改）一律当空集 —— 诊断字段绝不抛错。
 */
export function normalizeUnlandedSections(raw: unknown): SectionId[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string' || item === '') continue
    out.add(item)
  }
  return [...out].sort() as SectionId[]
}

/** 从状态对象取 unlanded 集合（缺字段 = 空集：老 `sync-state.json` 读回 `undefined`，视同没有任何扣留）。 */
export function unlandedSetOf(state: Pick<SyncState, 'unlandedSections'> | undefined): ReadonlySet<SectionId> {
  return new Set<SectionId>(state?.unlandedSections ?? [])
}

/**
 * 本轮「没落地」的分区 = 未生效项自己带的分区 id（去重排序）。
 *
 * 只读 `sectionId`；缺 `sectionId` 的项**不猜**（不按 `adapter` / `itemId` 前缀派生），
 * 但也不丢——它们由 `hasUnattributedIneffective` 单独报出来，让调用方走「宁可多扣」的那一侧。
 */
export function ineffectiveSectionsOf(items: readonly ImportIneffectiveItem[] | undefined): SectionId[] {
  const out = new Set<string>()
  for (const item of items ?? []) {
    if (item.sectionId !== undefined) out.add(item.sectionId)
  }
  return [...out].sort() as SectionId[]
}

/**
 * 是否存在**无法归属**的未生效项（缺 `sectionId`）。
 *
 * 真机数据里 `sectionId` 恒有（analyzer 按执行中的适配器 id 填），但类型上是可选字段，
 * 老包/老代码可能没有。这时「哪一块没落地」不可证 —— 按 D-4 的「宁可多 hold」处理，
 * 由 `nextUnlandedSections` 把本轮**应用过的全部分区**记进 unlanded（一轮保守扣留，
 * 下一轮干净落地即自动解除），而不是猜一个分区或干脆放行。
 */
export function hasUnattributedIneffective(items: readonly ImportIneffectiveItem[] | undefined): boolean {
  for (const item of items ?? []) {
    if (item.sectionId === undefined) return true
  }
  return false
}

/**
 * 下一轮的 unlanded 清单 = （上一轮 ∪ 本轮未生效）− 本轮**干净落地**的分区。
 *
 * - 「干净落地」= 本轮应用了 ∧ 本轮没有它的未生效项。只按「应用了」清除会把未生效项一起清掉
 *   （重新合并通常仍带上旧值 → 下一轮立刻推不完整状态，等于本票没修）；
 * - 本轮没应用到的分区（不在 `applied` 里）一律保留：没碰过就证不了它现在是完整的；
 * - 无法归属的未生效项 ⇒ 本轮应用过的全部分区都算没落地（保守侧，见上）。
 */
export function nextUnlandedSections(
  prev: readonly SectionId[] | undefined,
  applied: readonly SectionId[],
  ineffective: readonly ImportIneffectiveItem[] | undefined,
): SectionId[] {
  const dirty = new Set<string>(ineffectiveSectionsOf(ineffective))
  if (hasUnattributedIneffective(ineffective)) for (const id of applied) dirty.add(id)
  const appliedSet = new Set<string>(applied)
  const next = new Set<string>()
  for (const id of prev ?? []) {
    // 干净落地才清除：应用了 ∧ 本轮没有未生效项
    if (appliedSet.has(id) && !dirty.has(id)) continue
    next.add(id)
  }
  for (const id of dirty) next.add(id)
  return [...next].sort() as SectionId[]
}

/**
 * 本轮真正可以推进基线的分区 = 应用过的 − unlanded。
 *
 * 基线若把没落地的分区也「推进」到本机现状，下一轮合并就再也看不到「远端与我不同」这个事实
 * （基线成了错误起点）—— 于是不完整状态永久化。宁可多 hold：这些分区保持上一轮的基线，
 * 下一轮重新合并收敛（D-4⑥）。
 */
export function landedAfterUnlanded(applied: readonly SectionId[], unlanded: readonly SectionId[]): SectionId[] {
  const held = new Set<string>(unlanded)
  return applied.filter((id) => !held.has(id))
}

/**
 * 把本轮的应用结论落成 `unlandedSections`，返回**落盘后的** unlanded 清单。
 *
 * 只在内容变化时写盘（每轮同步都写一次 state 会让 `lastSyncAt` 之外的字段反复落盘，并放大
 * 并发两轮互相覆盖的窗口）。空集 = 删除该字段：state 文件里不留 `"unlandedSections": []`，
 * 老读侧（不认识该字段）看到的形状与从未写过时一致。
 *
 * **写盘只有一条路径**（R-1 / A-3 同族）：走 `state-writes.ts` 的 `updateSyncStateKeys` ——
 * 进程内串行链 + **写前重读** + 只覆盖 `applyingSections` / `unlandedSections` 这两个键。
 * 旧实现是「load 一份 → 改 → 整份 save」，结算期间别的写者刚落盘的 `pendingMerge` /
 * `sections` / `lastSyncAt` 会被整份覆盖掉（对抗实测 PROBE-B-3-REMEDY 的同一类伤）。
 * 纯计算仍留在 `nextUnlandedSections`，这里只负责读改写。
 */
export async function recordUnlandedAfterApply(
  deps: UnlandedDeps,
  opts: { applied: readonly SectionId[]; ineffective?: readonly ImportIneffectiveItem[] | undefined },
): Promise<SectionId[]> {
  let written: SectionId[] = [];
  await updateSyncStateKeys(deps, (latest) => {
    const prev = latest.unlandedSections ?? [];
    const next = nextUnlandedSections(prev, opts.applied, opts.ineffective);
    written = next;
    if (next.length === prev.length && next.every((id, i) => id === prev[i])) return {}; // 没变 ⇒ 不写盘
    return { unlandedSections: next.length === 0 ? undefined : next };
  });
  return written;
}

const zh = {
  // 整轮只因为「没落地」被扣下：必须与「仍在等裁决」分开说，否则用户找不到任何待裁决分区
  'sync.pushSkipUnlanded': '已跳过本轮推送：{sections} 上一轮未完整落地（本机状态已知不完整，未上传、未改动基线）',
  'sync.pushAllUnlanded': '没有可推送的分区：{sections} 上一轮未完整落地，本机状态已知不完整（强制推送不解除，需重新合并至干净落地）',
  // 自动同步台账专用：其它分区照推了，但被扣下的这一批不是「待裁决冲突」，别让用户去找不存在的裁决项
  'sync.autosyncUnlandedHeld': '本轮未上行：{sections} 上一轮未完整落地（本机状态已知不完整，基线未推进，下次干净落地后自动解除）',
  // 审计 AUD-S3-1④：远端带着未落地分区的新版本 ⇒ 这次上传会抹掉远端那份，整轮拒绝（不借用冲突/远端已推进文案）
  'sync.pushSkipUnlandedDropped': '本轮推送未执行：{sections} 上一轮未完整落地，而远端已有这些分区的新版本（上传会抹掉远端那份；未上传、未改动基线。请重新合并至干净落地后再推）',
  // issue #158：`force:true` 是唯一「明知会覆盖也照推」的口径 —— 损失必须显式说出来，并指出可回退的路径
  'sync.pushForceDroppedUnlanded': '强制覆盖：{sections} 上一轮未完整落地，本轮仍不上行，最新远端快照将不再包含它们（旧快照仍在远端历史里，需要时可从历史拉回）',
};

const en: Record<keyof typeof zh, string> = {
  'sync.pushSkipUnlanded': 'Push skipped: {sections} did not fully land last round (local state is known incomplete; nothing uploaded, baseline untouched)',
  'sync.pushAllUnlanded': 'Nothing to push: {sections} did not fully land last round, so the local state is known incomplete (force push does not clear it; re-merge until they land)',
  'sync.autosyncUnlandedHeld': 'Not uploaded this round: {sections} did not fully land last round (local state is known incomplete, baseline not advanced; clears automatically once they land cleanly)',
  'sync.pushSkipUnlandedDropped': 'Push did not run: {sections} did not fully land last round and the remote already holds a newer version of them (uploading would erase the remote copy; nothing uploaded, baseline untouched. Re-merge until they land cleanly, then push)',
  'sync.pushForceDroppedUnlanded': 'Forced overwrite: {sections} did not fully land last round and are still not uploaded, so the latest remote snapshot will no longer include them (the older snapshots stay in the remote history and can still be pulled)',
};

registerMessageCatalog({ id: 'sync-unlanded', zh, en });
