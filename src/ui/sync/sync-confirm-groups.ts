/**
 * 差异确认列表的分区分组（2026-11-30，与导入决策页同一套口径）。
 *
 * 为什么分组：同步的逐项确认此前是「计划项顺序」的平铺流 —— 十几项里要自己分辨哪条属于哪个
 * 分区、哪几条能一起批量。导入决策页（`ConflictList` + `conflict-groups.ts`）早就按分区聚合了，
 * 两处同一件事却两套读法。这里把**同一套排序判据**（`SECTION_IDS` = applyOrder → unknown → danger）
 * 复用到同步侧，界面因此与导入决策页同构。
 *
 * 与 `conflict-groups.ts` 的差别只有「输入形状」与「danger 的判据来源」：
 * - 输入只要 `{ adapter, severity }`（宿主 `planToConfirmItems` 投影的形状），故用泛型约束，
 *   不 import client 层的 `SyncConfirmItem` —— ui 是纯函数层，不该反向依赖 client；
 * - `danger` = `severity === 'error'`：这类项**不可批量采纳**（`sync-view.isBulkDecidable` 排除
 *   Error），语义与导入侧的 `requiresPerItem` 同 role（必须逐项看），所以固定排最后。
 * 排序与分桶算法刻意与 `groupConflictViews` 保持一致 —— 两处各写一套，组序就会漂移。
 *
 * 对不上 `SECTION_IDS` 的分区归 `unknown`（老宿主 / 跨版本包可能下发本版本没有的分区 id：
 * 归 unknown 而不是丢弃或塞进别的分区，界面才不会撒谎）。
 *
 * 零依赖：只 import 一个注册表常量与一个类型，client 侧可直接用。
 */
import { SECTION_IDS } from '../../schema/section-registry.ts'
import type { SectionId } from '../../schema/types.ts'

/** 分组只需要这两个字段（`SyncConfirmItem` 天然满足）。 */
export interface SyncGroupableItem {
  adapter: string
  severity: 'info' | 'warning' | 'error'
}

export type SyncConfirmGroupKey = SectionId | 'danger' | 'unknown'

export interface SyncConfirmGroup<T extends SyncGroupableItem = SyncGroupableItem> {
  key: SyncConfirmGroupKey
  /** 组内项：保持输入顺序（稳定，不重排计划项） */
  items: T[]
  /** `key === 'danger'`（需逐项确认组）—— 界面据此禁用组内批量 */
  danger: boolean
}

const SECTION_RANK = new Map<string, number>(SECTION_IDS.map((id, i) => [id, i]))
/** 成员判定与 rank 同源：两者都用 `SECTION_IDS`，否则会出现「有 rank 却归 unknown」的裂缝 */
const SECTION_SET = new Set<string>(SECTION_IDS)
const UNKNOWN_RANK = SECTION_IDS.length
const DANGER_RANK = SECTION_IDS.length + 1

function rankOf(key: SyncConfirmGroupKey): number {
  if (key === 'danger') return DANGER_RANK
  if (key === 'unknown') return UNKNOWN_RANK
  return SECTION_RANK.get(key) ?? UNKNOWN_RANK
}

/** 组归属：不可批量（severity='error'）→ danger，其余按 `adapter` 归分区。 */
function keyOf(item: SyncGroupableItem): SyncConfirmGroupKey {
  if (item.severity === 'error') return 'danger'
  // `SECTION_SET` 已判定成员 ⇒ 这里的窄化是安全的（不猜：判据与 rank 表同源）
  return SECTION_SET.has(item.adapter) ? (item.adapter as SectionId) : 'unknown'
}

/** 按分区聚合差异项；顺序 = SECTION_IDS（applyOrder）→ unknown → danger，空组不产出。 */
export function groupSyncConfirmItems<T extends SyncGroupableItem>(
  items: readonly T[],
): SyncConfirmGroup<T>[] {
  const buckets = new Map<SyncConfirmGroupKey, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const bucket = buckets.get(key)
    if (bucket === undefined) buckets.set(key, [item])
    else bucket.push(item)
  }
  return [...buckets.entries()]
    .map(([key, list]) => ({ key, items: list, danger: key === 'danger' }))
    .sort((a, b) => rankOf(a.key) - rankOf(b.key))
}

/**
 * 组内可批量决策的条数（组头两枚「本组全部…」按钮的禁用判据）。
 *
 * 判据由调用方传入（`isBulkDecidable`）—— 不在 ui 层复制一份「什么算可批量」：
 * 那份规则的唯一事实源在 `src/client/sync/store/sync-view.ts`。危险组恒 0（那类项只能逐项看）。
 */
export function countBulkDecidable<T extends SyncGroupableItem>(
  group: SyncConfirmGroup<T>,
  isDecidable: (item: T) => boolean,
): number {
  if (group.danger) return 0
  let n = 0
  for (const item of group.items) if (isDecidable(item)) n += 1
  return n
}
