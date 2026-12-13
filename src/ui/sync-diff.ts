/**
 * 同步差异预览的**纯模型**（框架无关、node 可测）。
 *
 * 为什么单独一个模块而不是写在组件里：
 *  - 「哪几类有东西 / 每类几条 / 选中某一类后剩几条」是**可以被钉住的事实**，
 *    写在 JSX 里就只能靠人眼看；
 *  - 六类里的 `unknown`（无法判定）是本屏唯一会骗人的那一类：一旦它被折进
 *    「无差异 / 仅本地」里的任何一边，用户就会把「读不出」读成「没变化」，然后推错东西上去。
 *    所以「`unknown` 永远自成一组、永不参与其它类」这条要有断言。
 *
 * 口径（与数据面 `projectDiff` 一致，不自作聪明）：
 *  - `byClass` **恒含六个键**（确实是 0 就写 0），因此本模块不需要「缺键补 0」的兜底；
 *  - `total` 由宿主给出，本模块**不重算**总数（重算就等于在界面层立第二个真相源）；
 *  - 空态分两句：`no-diff`（引擎查过、确实没有差异）与 `filter-empty`（这一类没条目，
 *    但别的类有）——两者混成一句会让用户以为差异消失了。
 */
import { SYNC_V2_DIFF_CLASSES } from './sync-v2/read-models.ts'
import type { SyncV2DiffClass, SyncV2DiffEntry, SyncV2DiffView } from './sync-v2/read-models.ts'

/** 筛选项：`all` + 数据面的六类（顺序即展示顺序）。 */
export const SYNC_DIFF_FILTERS = ['all', ...SYNC_V2_DIFF_CLASSES] as const

/** 筛选值。 */
export type SyncDiffFilter = (typeof SYNC_DIFF_FILTERS)[number]

/** 是否是合法筛选值（用于拒绝外部传入的脏值，不静默退回 `all`）。 */
export function isSyncDiffFilter(value: unknown): value is SyncDiffFilter {
  return typeof value === 'string' && (SYNC_DIFF_FILTERS as readonly string[]).includes(value)
}

/** 一枚筛选项：类别 id + 该类的真实条目数。 */
export interface SyncDiffFilterItem {
  readonly id: SyncDiffFilter
  readonly count: number
}

/**
 * 筛选项与计数（`all` 的计数取宿主给的 `total`，不把六类相加）。
 *
 * 为什么不相加：宿主如果哪天少报一类，相加会得到「比 total 小」的第二个数字，界面上就是两个
 * 互相打架的总数。`total` 只有一个来源。
 */
export function diffFilterItems(view: SyncV2DiffView): SyncDiffFilterItem[] {
  return SYNC_DIFF_FILTERS.map((id) => ({
    id,
    count: id === 'all' ? view.total : view.byClass[id],
  }))
}

/**
 * 界面上真正要渲染的筛选项：`all` 恒在；**某一类计数为 0 时不出那一枚 chip**。
 *
 * 依据 `AGENTS.md` §2「界面只留能改变用户决定的信息」：一枚计数恒为 0 的筛选按钮点下去
 * 只会得到「这一类没有条目」，它不改变任何决定，只是占位。
 * 文案键与分组能力都保留 —— 引擎哪天开始产这一类，它自己就出现了。
 *
 * `diffFilterItems` 仍给全量（含 0），那是「有哪些类」的完整事实，供断言与排查用。
 */
export function visibleDiffFilterItems(view: SyncV2DiffView): SyncDiffFilterItem[] {
  return diffFilterItems(view).filter((item) => item.id === 'all' || item.count > 0)
}

/** 一个类别分组（`unknown` 与其它类同权：它自己就是一组）。 */
export interface SyncDiffGroup {
  readonly cls: SyncV2DiffClass
  readonly entries: readonly SyncV2DiffEntry[]
}

/**
 * 按当前筛选切分组。
 *
 * - `filter === 'all'`：按 `SYNC_V2_DIFF_CLASSES` 的**固定顺序**给出**非空**组（空类不占版面）；
 * - `filter` 为某一类：只返回那一组（可能为空 —— 那就交给 `diffEmpty` 说 `filter-empty`）。
 *
 * `unknown` 永远不会被并进 `both` / `local-only` / `remote-only`：它不是「差不多」，是「判不了」。
 */
export function diffGroups(view: SyncV2DiffView, filter: SyncDiffFilter): SyncDiffGroup[] {
  const classes: readonly SyncV2DiffClass[] = filter === 'all' ? SYNC_V2_DIFF_CLASSES : [filter]
  const groups: SyncDiffGroup[] = []
  for (const cls of classes) {
    const entries = view.entries.filter((entry) => entry.class === cls)
    if (filter === 'all' && entries.length === 0) continue
    groups.push({ cls, entries })
  }
  return groups
}

/**
 * 空态的两种语义；`null` = 有内容可看。
 *
 * `no-diff` 只在 `total === 0` 时成立 —— 那是「引擎查过，确实没有差异」（`available:true` 的空数组），
 * 与「读不出」（`available:false`）是两件事，后者由信封分支负责说，不走这里。
 */
export type SyncDiffEmpty = 'no-diff' | 'filter-empty'

/** 判断当前筛选下该显示哪种空态。 */
export function diffEmpty(view: SyncV2DiffView, filter: SyncDiffFilter): SyncDiffEmpty | null {
  if (view.total === 0) return 'no-diff'
  if (filter !== 'all' && view.byClass[filter] === 0) return 'filter-empty'
  return null
}

/** 「无法判定」的条目数（决定要不要出那条诚实提示；0 就不出）。 */
export function diffUnknownCount(view: SyncV2DiffView): number {
  return view.byClass.unknown
}

/** 将对象路径拆成「目录前缀（含末尾分隔符）」与「文件名」，便于列表弱化目录、突出文件名。 */
export function splitDiffPath(path: string): { readonly dir: string; readonly name: string } {
  const idx = path.lastIndexOf('/')
  if (idx < 0 || idx === path.length - 1) return { dir: '', name: path }
  return { dir: path.slice(0, idx + 1), name: path.slice(idx + 1) }
}
