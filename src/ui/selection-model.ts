/**
 * 导出内容选择模型（Phase 1 条目级导出选择；框架无关纯函数，node 可测）。
 *
 * 为什么需要这一层：导出页原本有两种状态 ——「快速」与「自定义分区勾选」—— 是两条各自
 * 渲染的代码路径。一旦加入条目级勾选，就会出现「同一套勾选框、两套行为」。本模块把选择
 * 收敛成**唯一**的稀疏表示，快速/自定义变成同一模型上的两个预设：
 *
 *   Selection { sections: SectionId[]; excluded: string[] }
 *
 * - `sections`：勾选的分区（稀疏 —— 初值即推荐分区，与改造前 Custom 的初值一致）；
 * - `excluded`：被**排除的单元 id**（稀疏 —— 默认全选、只记例外），
 *   因此 sessions 上千条也不会把 sessionStorage 里的持久化状态撑大。
 *
 * 分区不可细分（node.units 为空）时自然退化为整体开关 —— 不需要第二套分支。
 * 单元 id 由宿主侧 ConfigAdapter.listUnits() 产出，与导入侧 PlanItem.id 同一命名空间。
 */
import type { SectionId } from '../schema/types.ts'
import type { ImportPlan, PlanItem, PlanItemKind, PluginAreaRef, PluginSourceRef, Portability } from '../core/types.ts'
import { areaKey } from '../core/plugin-data-registry.ts'
import type { ExportGroup } from './types.ts'
// 运行时依赖：会话 id 归一化（零依赖纯函数，客户端 bundle 可安全内联）
import { projectKeyOf, sessionIdKey } from '../core/session-select.ts'

/** 一个可单独勾选的最小单元（来自 /export-preview 的 items）。 */
export interface SelectionUnit {
  id: string
  label: string
  /** 副标题（版本 / 绝对路径；宿主的原始数据，非 UI 文案） */
  detail?: string
  /** 成员文件数（文件类单元） */
  fileCount?: number
  sizeBytes: number
  /** 原子组：必须与之同进同出的其它单元 id（如 pnpm-workspace.yaml ↔ patch 文件） */
  lockedWith?: string[]
  /**
   * 二级分组名（宿主直出：sessions 按工作区聚合时为工作区标题）。缺省 = 平铺渲染，
   * 与既有分区（skills / pluginFiles / …）的表现完全一致。纯展示层，不参与勾选契约。
   */
  group?: string
  /**
   * 本单元拥有的会话 id（工作区单元专用；issue #45）。
   *
   * 用途：勾选联动 —— 勾了会话就自动勾上它所属的工作区，取消工作区就取消它的会话。
   * 取值 = 工作区记录 sessionIds **原样**（DSH 一律写 `session-<uuid>`）；与会话单元 id 的末段（目录名，
   * 可能是 `session-<uuid>` 也可能是裸 `<uuid>`）用 `sessionIdKey()` 归一化后配对 —— 两种形态直接做
   * 字符串比较会失配（真机实测 546/570 会话因此联不上工作区）。
   */
  sessionIds?: string[]
  /**
   * 本单元 **path 的 cwd 目录键**（工作区单元专用；issue #45 勾选联动的第二判据）。
   *
   * 为什么需要它：DSH 注册表 `sessionIds` 覆盖率很低（真机实测一次可选择的 570 条会话里只有 23 条在
   * 里面），而 DSH 自己按「会话 cwd 的目录键 == 工作区 path 的目录键」会话显示在工作区下。勾选联动若
   * 只认 sessionIds，就会出现「界面明明把对话挂在某工作区下、勾它却不联动」。
   */
  projectKey?: string
  /**
   * 父对话的会话裸键（**只有子代理会话才有值**；宿主在 /export-preview 里按 DSH 的会话存储关系下发）。
   *
   * 用途：「父 ↔ 子代理会话」勾选联动（勾父自动勾上它的子代理会话、勾子自动带上父）。没有这个字段
   * 时联动整段失效 —— 界面勾了什么与包里装了什么就会不一致（真机事故：勾 2 条、包里 41 条）。
   */
  parentSessionId?: string
  /**
   * 本单元挂在哪些父单元下面（跨分区展示嵌套；**目前只有附件单元会带**）。
   *
   * 取值 = 完整单元 id（`sessions:<projectKey>/<sessionId>`）。同一附件被多条会话引用时有多个父 id，
   * 于是它在每个父下面各出现一行（用户选择：一处取消勾选即不带 —— 勾选仍是同一个单元 id，不复制实体）。
   * 缺省 = 不知道归属（分区里平铺渲染），**不是**空数组。
   */
  parentUnitIds?: string[]
  /**
   * 空白会话（从未提问过；宿主下发的**事实**，只有 sessions 分区可能有值）。
   *
   * 用途：DSH 自己给这类会话的标题是本地化的「新会话」—— 界面据此显示同样的占位名，
   * 而不是把 `session-<uuid>` 当标题（用户要求「始终用对话标题」）。文案由界面按当前语言解析。
   */
  blank?: boolean
  /**
   * 该插件**声明的**第三方数据区域（宿主下发；只有 `plugin:<包名>` 单元可能有值）。
   *
   * 用途：「按插件看」视图的树骨架 —— 静态知识（内置来源表 + 插件自述 dsh.dataDirs），
   * **零数据目录 I/O**；体积与「磁盘上到底有没有」等该分区清单到货后再填。
   * 纯展示字段，不参与勾选/导出契约（契约只认 id）。缺省 = 该插件没有已知关联（不猜）。
   */
  relatedAreas?: readonly PluginAreaRef[]
  /**
   * 勾选这个单元 = 一次性授权一整棵树（宿主判定，只有 `extras` 的顶层目录单元会带）。
   *
   * 字段来自 `ExportUnit.needsConfirm`（`adapters/extras.ts` 的 `EXTRAS_UNIT_CONFIRM` 阈值），
   * **原样透传**：选择模型不重算阈值，也不决定弹不弹窗 —— 那是 `ui/extras-confirm-view.ts`
   * 的判定与 `ExportView` 的装配（计划 §3j / RT16-6）。缺省 = 勾它只是勾一个条目。
   */
  needsConfirm?: { fileCount: number; sizeBytes: number }
}

/** 一个分区及其可勾选单元；units 为空 = 本分区不可细分（UI 只给整体开关）。 */
export interface SelectionSection {
  section: SectionId
  /** 宿主报告的条目总数（不可细分分区用于展示） */
  count: number
  sizeBytes: number
  units: SelectionUnit[]
  /**
   * 清单**尚未读取**（调用方逐分区惰性拉取时的显式标记；缺省 = 已读过，或这条分区不可细分）。
   *
   * 为什么必须与「units 为空」分开：`units` 为空有两种完全相反的事实 ——
   *  ①「读过了，这条分区没有可拆单元」（整体开关，如 ui / credentialsStatus）；
   *  ②「还没去读」（导出页只预取已勾选分区）。
   * 混为一谈的实测后果（2026-10-12 用户反馈）：未勾选的分区既**没有展开控件**、又没有条目可选，
   * 用户必须先勾上整个分区才能展开与逐项挑选 —— 顺序被反过来了。
   * 纯展示标记：不参与勾选/导出契约（sectionPickState / buildExportRequest 一律不看它）。
   */
  unitsUnread?: boolean
  /**
   * 可移植性（来自分类目录 ExportCategory.portability）。UI-09：选择器据此给
   * 「设备相关」徽章，并在勾选到这类分区时就地警示 —— 「全选」不得静默把
   * sessions / pluginFiles / credentialsStatus 一起勾上而毫无提示。
   * 未知来源（如导入侧由计划项派生的分区）留空 = 不渲染徽章（不猜）。
   */
  portability?: Portability
  /** 涉及秘密状态（如 credentialsStatus）：安全提示用，绝不显示值。 */
  sensitive?: boolean
  /**
   * 分区所属的**导出分组**（`ui/types.ts` 的 EXPORT_GROUPS）。
   *
   * 用途：选择器在分组切换处插入标题行（General / 插件与扩展 / …）。渲染顺序**由调用方给的顺序
   * 决定**（宿主目录本来已按分组排好，UI 不重排）。缺省 = 不渲染分组标题 ——
   * 导入向导与市场通道的节点没有这个概念，行为逐像素不变。
   */
  group?: ExportGroup
}

/** 唯一的导出选择状态。 */
export interface Selection {
  sections: SectionId[]
  excluded: string[]
}

/** 分区级三态。 */
export type SectionPickState = 'all' | 'none' | 'partial'

/* ----------------------------------------------------------------------------------
   选择器列表的分级渲染与显示裁剪（纯展示模型，node 可测）
   ---------------------------------------------------------------------------------- */

/**
 * 单元列表的**默认渲染上限**（UI-15）。
 *
 * 取值理由（2026-09 用户反馈修正）：此前是 100，而真实会话库实测 660 个单元 —— 用户展开
 * 「历史会话」只看到前 100 条 + 一行「显示全部」，读成了「只有这些 / 只选了这些」，
 * 必须再点一次才敢确认，是纯粹的困惑来源。现在放宽到 1000：真实规模的库**展开即全量**，
 * 折叠只在异常大的分区（上万条）上兜底 —— 「显示全部」仍在，但不再挡在常见规模前面。
 * 660 行静态 DOM 的渲染代价可接受；**不引入第三方虚拟列表**（AGENTS.md 默认禁止），
 * 真到上万条再谈虚拟化。
 */
export const UNIT_RENDER_LIMIT = 1000

/** 单元列表渐进披露结果（UI-15）。 */
export interface VisibleUnits {
  /** 本帧要渲染的单元 */
  shown: SelectionUnit[]
  /** 被折叠的单元数（0 = 已全部渲染） */
  hidden: number
}

/** 单元列表渐进披露：默认只给前 limit 条；传页数按 pages * limit 分页，传 true 全量。 */
export function visibleUnits(
  units: readonly SelectionUnit[],
  showAll: boolean | number,
  limit: number = UNIT_RENDER_LIMIT,
): VisibleUnits {
  if (showAll === true) return { shown: [...units], hidden: 0 }
  const pages = typeof showAll === 'number' ? Math.max(1, Math.floor(showAll)) : 1
  const cap = pages * limit
  if (units.length <= cap) return { shown: [...units], hidden: 0 }
  return { shown: units.slice(0, cap), hidden: units.length - cap }
}

/**
 * 中段省略（UI-16）：用 `…` 收掉字符串**中段**，保留尾部 —— 会话名 / 路径 / 文件名
 * 的区分信息通常在尾部（时间戳、版本、扩展名），尾部截断会让两条记录看起来一模一样
 * （DESIGN.md §9 anti-pattern 5）。
 *
 * 纯函数（node 可测）：只改显示文本，不改数据；完整值由调用方放进 `title`。
 * 与 CSS `text-overflow: ellipsis` 叠加使用（CSS 兜底实际容器宽度）。
 */
export function tailWeightedEllipsis(text: string, max = 44): string {
  if (max <= 1 || text.length <= max) return text
  // 尾部预算 ≈ 40%（不少于 8 字符）：时间戳/版本/扩展名比头部更有区分度。
  // 但必须给「头部 + …」留位置，否则 max 很小时（如 4）截断结果会超过 max。
  const tail = Math.min(text.length - 1, Math.min(Math.max(8, Math.floor(max * 0.4)), max - 2))
  const head = Math.max(1, max - tail - 1)
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`
}

/** 缺省：全选（excluded 为空 = 没有任何例外）。 */
export function defaultSelection(sections: SectionId[]): Selection {
  return { sections: [...sections], excluded: [] }
}

/** 把 /export-preview 的分区响应映射为选择模型的分区（宿主类型 → UI 模型，显式转换一次）。 */
export function sectionsFromPreview(
  preview: readonly {
    section: SectionId
    count: number
    sizeBytes: number
    items?: readonly SelectionUnit[]
  }[],
): SelectionSection[] {
  return preview.map((s) => ({
    section: s.section,
    count: s.count,
    sizeBytes: s.sizeBytes,
    units: (s.items ?? []).map((u) => ({
      id: u.id,
      label: u.label,
      ...(u.detail !== undefined ? { detail: u.detail } : {}),
      ...(u.fileCount !== undefined ? { fileCount: u.fileCount } : {}),
      sizeBytes: u.sizeBytes,
      ...(u.lockedWith !== undefined ? { lockedWith: u.lockedWith } : {}),
      ...(u.group !== undefined ? { group: u.group } : {}),
      ...(u.sessionIds !== undefined ? { sessionIds: u.sessionIds } : {}),
      ...(u.projectKey !== undefined ? { projectKey: u.projectKey } : {}),
      ...(u.parentSessionId !== undefined ? { parentSessionId: u.parentSessionId } : {}),
      ...(u.parentUnitIds !== undefined && u.parentUnitIds.length > 0 ? { parentUnitIds: u.parentUnitIds } : {}),
      ...(u.blank === true ? { blank: true } : {}),
      // 「按插件看」的树骨架（宿主下发的静态区域清单；缺省 = 该插件没有已知关联）
      ...(u.relatedAreas !== undefined && u.relatedAreas.length > 0 ? { relatedAreas: u.relatedAreas } : {}),
      // 整树授权事实（`extras` 顶层目录；缺省 = 勾它只是勾一个条目）
      ...(u.needsConfirm !== undefined ? { needsConfirm: u.needsConfirm } : {}),
    })),
  }))
}

/* ----------------------------------------------------------------------------------
   二级分组（sessions 按工作区分类展示）
   ---------------------------------------------------------------------------------- */

/** 一个二级分组；label = null 表示「没有分组的单元」（非 sessions 分区就是这一种）。 */
export interface UnitGroup {
  label: string | null
  units: SelectionUnit[]
}

/**
 * 按声明的分组名把单元切成二级分组。
 *
 * 语义要点：
 *  - **没有任何单元带 group → 返回单个 label:null 分组**，渲染路径与改造前逐像素一致
 *    （skills / pluginFiles / self 等分区零变化）；
 *  - 组顺序 = 首次出现顺序（宿主已按「工作区 → 最近活跃」排好，UI 不再重排）；
 *  - 无分组的单元单独成一组，排在**最前**（它们通常是该分区的公共条目）。
 */
export function groupUnits(units: readonly SelectionUnit[]): UnitGroup[] {
  const groups = new Map<string, SelectionUnit[]>()
  const ungrouped: SelectionUnit[] = []
  for (const u of units) {
    if (u.group === undefined || u.group === '') {
      ungrouped.push(u)
      continue
    }
    const bucket = groups.get(u.group)
    if (bucket === undefined) groups.set(u.group, [u])
    else bucket.push(u)
  }
  const out: UnitGroup[] = []
  if (ungrouped.length > 0) out.push({ label: null, units: ungrouped })
  for (const [label, list] of groups) out.push({ label, units: list })
  return out
}

/**
 * 分组内已勾选单元数。
 *
 * **必须先看所属分区**（与 sectionPickState / selectedUnitCount 同一口径）：稀疏表示下
 * 「不在 excluded 里」只说明「没有显式排除」，分区整体没勾时同样成立 —— 只看 excluded 会渲染出
 * 「分区 已选 0/13、13 个子项却全部打勾」的自相矛盾（用户实测：点「全不选」后子项仍然勾着）。
 */
export function groupSelectedCount(sel: Selection, group: UnitGroup, section: SectionId): number {
  if (!sel.sections.includes(section)) return 0
  const excluded = new Set(sel.excluded)
  return group.units.reduce((n, u) => (excluded.has(u.id) ? n : n + 1), 0)
}

/** 二级分组三态（与分区三态同一套口径；分组只是分区内的视图）。 */
export function groupPickState(sel: Selection, group: UnitGroup, section: SectionId): SectionPickState {
  const selected = groupSelectedCount(sel, group, section)
  if (selected === 0) return 'none'
  return selected === group.units.length ? 'all' : 'partial'
}

/** 分组级勾选：整组一起选/取消（并保证其所属分区处于勾选状态）。 */
export function toggleUnitGroup(sel: Selection, node: SelectionSection, group: UnitGroup, checked: boolean): Selection {
  const wasOff = !sel.sections.includes(node.section)
  const excluded = new Set(sel.excluded)
  const inGroup = new Set(group.units.map((u) => u.id))
  for (const u of group.units) {
    if (checked) excluded.delete(u.id)
    else excluded.add(u.id)
  }
  /**
   * 分区此前完全未选时的关键语义：勾一个分组 = **只勾这一组**。
   *
   * 稀疏表示下「分区在 sections 里 + 没有任何排除」= 全选，所以这里的「加入分区」必须先
   * 把该分区**其余单元显式排除**，否则用户勾一个工作区会静默变成「660 个会话全带上」。
   */
  if (checked && wasOff) {
    for (const u of node.units) {
      if (!inGroup.has(u.id)) excluded.add(u.id)
    }
  }
  const sections = checked && wasOff ? [...sel.sections, node.section] : sel.sections
  return { sections, excluded: [...excluded] }
}

export function isUnitSelected(sel: Selection, unitId: string): boolean {
  return !sel.excluded.includes(unitId)
}

/**
 * 单元勾选态（**渲染层唯一口径**）。
 *
 * 与 `isUnitSelected` 的差别：后者是稀疏表示下的「未显式排除」，分区整体没勾时它依然为 true，
 * 直接拿它渲染勾选框会出现「分区计数 0/13 + 13 个子项全打勾」的自相矛盾（用户实测：
 * 点「全不选」后分区标题变成未勾选，子项却还是勾的）。渲染必须先看分区，再看排除集。
 */
export function unitChecked(sel: Selection, section: SectionId, unitId: string): boolean {
  return sel.sections.includes(section) && !sel.excluded.includes(unitId)
}

/** 分区三态：不可细分分区退回整体开关。 */
export function sectionPickState(sel: Selection, node: SelectionSection): SectionPickState {
  // **必须先看 sections**：`selectAll(nodes, false)` 产出的是 `{sections:[], excluded:[]}`（稀疏表示 ——
  // 不列 631 个单元 id）。此前本函数对「有清单的分区」只看 excluded，于是全不选之后凡是
  // **清单已加载**的分区都算成「全选」并显示为勾上，而未加载的分区显示未勾 —— 用户实测到
  // 的「点全不选后 UI 仍显示默认分区被选中，但导出按钮说没有选择任何分区」就是这个不一致。
  // 现在不再依赖「未勾选的分区必然把其单元全部列进 excluded」这条脆弱不变量。
  if (!sel.sections.includes(node.section)) return 'none'
  if (node.units.length === 0) return 'all'
  const excluded = new Set(sel.excluded)
  const selected = node.units.reduce((n, u) => (excluded.has(u.id) ? n : n + 1), 0)
  if (selected === 0) return 'none'
  return selected === node.units.length ? 'all' : 'partial'
}

/** 已勾选条目数（不可细分分区用宿主的 count 兜底）。 */
export function selectedUnitCount(sel: Selection, node: SelectionSection): number {
  // 同 sectionPickState：分区未勾选就是 0，不看 excluded（理由见上）
  if (!sel.sections.includes(node.section)) return 0
  if (node.units.length === 0) return node.count
  const excluded = new Set(sel.excluded)
  return node.units.reduce((n, u) => (excluded.has(u.id) ? n : n + 1), 0)
}

/**
 * 分区行是否渲染**展开控件**。
 *
 * - `units` 非空 = 清单已在手上，当然可展开；
 * - `unitsUnread === true` = 清单**尚未读取** —— 同样必须渲染展开控件：展开就是触发读取的入口。
 *
 * 此前只有「已勾选分区」会预取清单，于是未勾选分区连展开控件都没有（用户必须先勾整个分区才能
 * 逐项挑选）；现在懒加载的入口挪到展开动作上，顺序才符合直觉。
 */
export function sectionExpandable(node: Pick<SelectionSection, 'units' | 'unitsUnread'>): boolean {
  return node.units.length > 0 || node.unitsUnread === true
}

/** 分区行计数区的状态（组件只按它渲染）。 */
export type SectionCountState = 'pending' | 'failed' | 'unread' | 'count'

/**
 * 计数区状态：读取中 > 读取失败 > 未读 > 正常计数。
 *
 * 「未读」必须自成一态：它此前共用「已选 0/0」的渲染，用户读到的是「这条分区是空的」，
 * 而事实是「还没去读」（与 F-03 同一条口径：没读到清单的分区绝不显示 0 条目）。
 * 读取中 / 读取失败优先，因为它们比「未读」更具体 —— 有结论时不说「不知道」。
 */
export function sectionCountState(
  node: Pick<SelectionSection, 'unitsUnread'>,
  state: { pending: boolean; failed: boolean },
): SectionCountState {
  if (state.pending) return 'pending'
  if (state.failed) return 'failed'
  if (node.unitsUnread === true) return 'unread'
  return 'count'
}

/**
 * 勾选/取消一个单元。
 * - **lockedWith 原子组联动**：组内任一成员的状态变化同步到全组（issue #35：
 *   pnpm-workspace.yaml 与 patch 文件拆开会让目标机 pnpm 拒绝一切 add）；
 * - 勾选单元时自动勾选其所属分区（避免出现「勾了条目却没选分区」的空转状态）。
 */
export function toggleUnit(sel: Selection, nodes: SelectionSection[], unitId: string, checked: boolean): Selection {
  const node = nodes.find((n) => n.units.some((u) => u.id === unitId))
  const unit = node?.units.find((u) => u.id === unitId)
  const group = new Set<string>([unitId, ...(unit?.lockedWith ?? [])])
  const excluded = new Set(sel.excluded)
  for (const id of group) {
    if (checked) excluded.delete(id)
    else excluded.add(id)
  }
  const wasOff = node !== undefined && !sel.sections.includes(node.section)
  /**
   * 分区此前完全未选时的关键语义（与 toggleUnitGroup 完全同一套）：勾一个单元 = **只勾这一个单元**。
   *
   * 稀疏表示下「分区在 sections 里 + 没有任何排除」= 全选，所以必须先显式排除该分区的其余单元。
   * 此前这里只把分区塞进 sections 而不排除兄弟单元，实测后果：
   *   {sections:[],excluded:[]} + toggleUnit('plugin:alpha',true)
   *     → {sections:['plugins'],excluded:[]} → 子计划里连带出现 plugin:beta。
   * 本地导入页因「默认全选」很少走到本分支，市场通道（与导入页同一套语义）里则是常路。
   */
  if (checked && wasOff && node !== undefined) {
    for (const u of node.units) {
      if (!group.has(u.id)) excluded.add(u.id)
    }
  }
  let sections = checked && wasOff && node !== undefined ? [...sel.sections, node.section] : sel.sections
  /**
   * 反向收口：取消勾选后本分区已无任何选中单元 → 分区随之移出 sections。
   * 否则 sections 会残留一个「已选 0 个单元」的分区，与 buildExportRequest / buildSelectedPlan
   * 「一个都没勾的分区不导出/不导入」的口径互相矛盾（分区计数与单元计数各说各话）。
   */
  if (!checked && node !== undefined && sel.sections.includes(node.section) && node.units.every((u) => excluded.has(u.id))) {
    sections = sections.filter((s) => s !== node.section)
  }
  return { sections, excluded: [...excluded] }
}

/** 分区级勾选（整体开关；不可细分分区只切 sections，不碰 excluded）。 */
export function toggleSection(sel: Selection, node: SelectionSection, checked: boolean): Selection {
  const sections = checked
    ? (sel.sections.includes(node.section) ? sel.sections : [...sel.sections, node.section])
    : sel.sections.filter((s) => s !== node.section)
  if (node.units.length === 0) return { sections, excluded: sel.excluded }
  const excluded = new Set(sel.excluded)
  for (const u of node.units) {
    if (checked) excluded.delete(u.id)
    else excluded.add(u.id)
  }
  return { sections, excluded: [...excluded] }
}

/** 全选 / 全不选（工具栏批量动作）：作用于当前可见（可能是搜索过滤后的）分区集合。 */
export function selectAll(nodes: SelectionSection[], checked: boolean): Selection {
  if (checked) return { sections: nodes.map((n) => n.section), excluded: [] }
  return { sections: [], excluded: [] }
}

export interface PickerSummary {
  /** 已勾选分区数 */
  sections: number
  /** 已勾选单元数（可细分分区按单元计，不可细分分区按整体计 1） */
  units: number
  /** 可见单元/分区总数（用于「N/M」） */
  totalUnits: number
  /** 估算体积合计（按勾选比例摊到分区，避免为未勾选项额外请求宿主） */
  sizeBytes: number
}

export function pickerSummary(sel: Selection, nodes: SelectionSection[]): PickerSummary {
  let sections = 0
  let units = 0
  let totalUnits = 0
  let sizeBytes = 0
  for (const node of nodes) {
    const checked = sel.sections.includes(node.section)
    if (node.units.length === 0) {
      totalUnits += 1
      if (checked) {
        sections += 1
        units += 1
        sizeBytes += node.sizeBytes
      }
      continue
    }
    totalUnits += node.units.length
    if (!checked) continue
    sections += 1
    const picked = node.units.reduce((n, u) => (sel.excluded.includes(u.id) ? n : n + 1), 0)
    units += picked
    // 体积按勾选比例摊分（分区内还可能有未被拆成单元的条目，如已并入包体积的本地 tarball）——
    // 宁可少报，也不虚报出实际不会导出的体积。
    sizeBytes += Math.round(node.sizeBytes * (picked / Math.max(1, node.units.length)))
  }
  return { sections, units, totalUnits, sizeBytes }
}

export interface ExportRequestPlan {
  only: SectionId[]
  /** 只在「部分勾选」的分区上下发；整分区全选或缺省 = 不下发（少一次误解的机会） */
  includeItems?: Partial<Record<SectionId, string[]>>
}

/**
 * Selection → 导出请求参数。这是本模型与引擎契约的唯一出口。
 *
 * 关键语义：**分区勾选但单元全被排除 = 该分区不导出**（不产出空载荷分区，
 * manifest.sections 如实为 false），与「取消勾选整个分区」等价 —— 用户在 UI 上
 * 看到的「一个都没勾」与引擎行为必须一致。
 */
export function buildExportRequest(sel: Selection, nodes: SelectionSection[]): ExportRequestPlan {
  const only: SectionId[] = []
  const includeItems: Partial<Record<SectionId, string[]>> = {}
  let partial = false
  for (const node of nodes) {
    /**
     * 附件分区不参与这一轮：它没有自己的勾选框，只能由「哪些对话被勾选」推导出来（见下面那段）。
     * 让它照常走 `sel.sections` 的话，用户把会话整段取消之后附件仍留在 sections 里 —— 包里就会出现
     * 一堆没有对话引用的图片对象，正是 A6 要消灭的那种「附件分区的独立开关」。
     */
    if (node.section === 'attachments') continue
    if (!sel.sections.includes(node.section)) continue
    if (node.units.length === 0) {
      only.push(node.section)
      continue
    }
    const ids = node.units.filter((u) => !sel.excluded.includes(u.id)).map((u) => u.id)
    if (ids.length === 0) continue
    only.push(node.section)
    if (ids.length !== node.units.length) {
      includeItems[node.section] = ids
      partial = true
    }
  }
  /**
   * 附件没有自己的勾选框（A6：分区行已从选择器删除），它**随被勾选的对话自动带上**。
   *
   * 判据是「附件挂在哪条对话下」（宿主算出的 parentUnitIds）与那条对话此刻是否被勾选：
   * 导出请求因此不再依赖「用户看见过附件分区」这件事 —— 分区行藏起来之后，用户勾一个对话，
   * 包里仍有它的图片与文件对象，与用户对「备份这个对话」的预期一致。
   *
   * 只列**有对话要它**的附件：孤儿对象（没有任何勾选对话引用）一律不进来，避免把整库 596 个
   * 附件一次性塞进包里（A6 的另一半语义）。用户单独取消某张图（会话行下的子行）时，它就在
   * `excluded` 里，这里自然被剔掉 —— 白名单只给真正要的 id。
   */
  const attachmentsNode = nodes.find((n) => n.section === 'attachments')
  if (attachmentsNode !== undefined && only.includes('sessions')) {
    const sessionsNode = nodes.find((n) => n.section === 'sessions')
    const pickedSessions = new Set(
      (sessionsNode?.units ?? []).filter((u) => !sel.excluded.includes(u.id)).map((u) => u.id),
    )
    if (pickedSessions.size > 0) {
      const ids = attachmentsNode.units
        .filter((u) => !sel.excluded.includes(u.id))
        .filter((u) => (u.parentUnitIds ?? []).some((parent) => pickedSessions.has(parent)))
        .map((u) => u.id)
      if (ids.length > 0) {
        only.push('attachments')
        // 一律给白名单：即使本次要的正好是清单全集，也把「哪些对象」写死在请求里，
        // 免得将来清单里多出一个没人引用的孤儿时被整分区口径顺带带走。
        includeItems.attachments = ids
        partial = true
      }
    }
  }
  return partial ? { only, includeItems } : { only }
}

/** 搜索过滤：按分区名/单元名/副标题匹配；命中的分区保留其全部单元（便于继续勾选同分区其它项）。 */
/** 会话单元 id（sessions:<projectKey>/<sessionId>）→ sessionId；非会话单元 → undefined。 */
/**
 * 会话单元 id（`sessions:<项目键>/<目录名>`）→ **cwd 目录键**（项目键）；非会话单元 / 形状不符 → undefined。
 *
 * 用途：勾选联动的第二判据 —— 与工作区单元的 `projectKey` 比较，口径与 DSH「把会话显示在工作区下」一致。
 */
/**
 * 工作区单元的 cwd 目录键：宿主直出的 `projectKey` 优先，缺省时用 `detail`（= 工作区绝对路径）现算。
 *
 * 为什么要有兜底：`projectKey` 是后加的宿主字段，**旧宿主**（未重启的 DSH 进程）不会回传它，而工作区单元的
 * `detail` 一直就是绝对路径。只在 detail 形如绝对路径时才现算 —— 计划项的 detail 是描述文案
 * （如 `current={...} imported={...}`），绝不会被误当成路径。
 */
export function workspaceProjectKeyOf(unit: { projectKey?: string; detail?: string }): string | undefined {
  if (unit.projectKey !== undefined && unit.projectKey !== '') return unit.projectKey
  const detail = unit.detail
  if (detail === undefined) return undefined
  if (!/^[a-zA-Z]:[\\/]/.test(detail) && !detail.startsWith('/')) return undefined
  return projectKeyOf(detail)
}

export function sessionProjectKeyOfUnit(unitId: string): string | undefined {
  if (!unitId.startsWith('sessions:')) return undefined
  const rest = unitId.slice('sessions:'.length)
  const slash = rest.lastIndexOf('/')
  return slash <= 0 ? undefined : rest.slice(0, slash)
}

export function sessionIdOfUnit(unitId: string): string | undefined {
  if (!unitId.startsWith('sessions:')) return undefined
  const rest = unitId.slice('sessions:'.length)
  const slash = rest.lastIndexOf('/')
  return slash < 0 ? undefined : rest.slice(slash + 1)
}

/* ----------------------------------------------------------------------------------
   会话「父对话 ↔ 子代理会话」联动（用户明确要求：勾父自动勾上它的 subagent 会话）
   ---------------------------------------------------------------------------------- */

/** 本次勾选动作（哪个单元、点完后是勾还是取消）—— 父/子两条规则必须按动作方向定夺。 */
export interface SessionParentChange {
  unitId: string
  checked: boolean
}

/**
 * 父对话 ↔ 子代理会话联动。三件事，全部由**用户勾选的父对话**这一侧驱动：
 *  - **勾父** → 连带勾上它的子代理会话（传递：子会话自己还有子会话也一起带）；
 *  - **勾子** → 连带勾上它的父对话（父链向上传递）—— 与导出的「向上补父对话」同口径，
 *    否则界面勾了子、包里却多出父，勾选与包内容不一致；
 *  - **取消父** → 连带取消它的子代理会话；**取消子** → 只取消这一条（父对话留着）。
 *
 * 为什么必须按动作方向（而不是无脑闭包）：两条规则会互相抵消 —— 取消父之后若还跑
 * 「已勾选的子 ⇒ 勾上父」，父立刻被勾回来（与工作区联动完全同一个坑，见 focus 的注释）。
 *
 * @param change 本次点击的单元与状态；缺省（分区/分组/全选等批量动作、清单到货后补跑）
 *   只做**正向闭包**：已勾选的父把子补齐、已勾选的子把父补齐，绝不取消任何东西。
 */
export function applySessionParentCoupling(
  sel: Selection,
  nodes: SelectionSection[],
  change?: SessionParentChange,
): Selection {
  const sessions = nodes.filter((n) => n.section === 'sessions').flatMap((n) => n.units)
  if (sessions.length === 0) return sel
  const byBare = new Map<string, SelectionUnit>()
  for (const unit of sessions) {
    const bare = sessionIdOfUnit(unit.id)
    if (bare !== undefined) byBare.set(sessionIdKey(bare), unit)
  }
  const children = sessions.filter((u) => u.parentSessionId !== undefined)
  if (children.length === 0) return sel
  const parentOf = (unit: SelectionUnit): SelectionUnit | undefined => {
    const parent = unit.parentSessionId
    return parent === undefined ? undefined : byBare.get(sessionIdKey(parent))
  }
  const childrenOf = (unit: SelectionUnit): SelectionUnit[] => {
    const bare = sessionIdOfUnit(unit.id)
    if (bare === undefined) return []
    const key = sessionIdKey(bare)
    return children.filter((c) => sessionIdKey(c.parentSessionId ?? '') === key)
  }
  /** 单元 id → 分区（取消勾选一个单元时要知道它属于哪个分区）。 */
  const sectionOf = new Map<string, SectionId>()
  for (const node of nodes) for (const unit of node.units) sectionOf.set(unit.id, node.section)
  // 不能用 isUnitSelected（稀疏表示的「未排除即选中」对整个分区没勾会误判，见 sectionPickState）
  const isPicked = (state: Selection, unitId: string): boolean => {
    const section = sectionOf.get(unitId)
    return section !== undefined && state.sections.includes(section) && !state.excluded.includes(unitId)
  }

  /** 正向闭包：从 start 出发把父链与子（传递）都勾上。 */
  const selectClosure = (state: Selection, start: SelectionUnit): Selection => {
    let out = state
    const upSeen = new Set<string>()
    let cur: SelectionUnit | undefined = start
    while (cur !== undefined) {
      const bare = sessionIdOfUnit(cur.id)
      if (bare === undefined || upSeen.has(sessionIdKey(bare))) break
      upSeen.add(sessionIdKey(bare))
      const parent = parentOf(cur)
      if (parent === undefined) break
      if (!isPicked(out, parent.id)) out = toggleUnit(out, nodes, parent.id, true)
      cur = parent
    }
    const queue: SelectionUnit[] = [start]
    const downSeen = new Set<string>()
    while (queue.length > 0) {
      const unit = queue.shift()
      if (unit === undefined) break
      const bare = sessionIdOfUnit(unit.id)
      if (bare === undefined || downSeen.has(sessionIdKey(bare))) continue
      downSeen.add(sessionIdKey(bare))
      for (const child of childrenOf(unit)) {
        if (!isPicked(out, child.id)) out = toggleUnit(out, nodes, child.id, true)
        queue.push(child)
      }
    }
    return out
  }

  /** 反向：取消 start 的整棵子树（start 自己由调用方那次 toggleUnit 处理）。 */
  const unselectSubtree = (state: Selection, start: SelectionUnit): Selection => {
    let out = state
    const queue: SelectionUnit[] = [start]
    const seen = new Set<string>()
    while (queue.length > 0) {
      const unit = queue.shift()
      if (unit === undefined) break
      const bare = sessionIdOfUnit(unit.id)
      if (bare === undefined || seen.has(sessionIdKey(bare))) continue
      seen.add(sessionIdKey(bare))
      for (const child of childrenOf(unit)) {
        if (isPicked(out, child.id)) out = toggleUnit(out, nodes, child.id, false)
        queue.push(child)
      }
    }
    return out
  }

  if (change === undefined) {
    let out = sel
    for (const unit of sessions) {
      if (!isPicked(out, unit.id)) continue
      out = selectClosure(out, unit)
    }
    return out
  }
  const changed = sessions.find((u) => u.id === change.unitId)
  if (changed === undefined) return sel
  return change.checked ? selectClosure(sel, changed) : unselectSubtree(sel, changed)
}

/**
 * 会话 ↔ 工作区联动（issue #45）：① 勾了会话 → 自动勾上「拥有它的工作区」；② 取消工作区 → 它的会话也取消。
 *
 * 为什么写在选择模型层：导出页与导入向导共用同一个 ContentPicker，规则写一次两端行为一致
 * （「同样的勾选框不一样的行为」是本仓库明确要消灭的状态）。只按 sessionIds 匹配、不翻译路径：
 * 跨机时工作区路径与会话 cwd 都是源机形态，按路径匹配不可靠。无 sessionIds 的单元一律不参与联动（不猜）。
 */
/**
 * 本次勾选动作的方向：① 只勾会话 → 带上其工作区；② 只动工作区 → 撤销未勾工作区的会话；both = 两条都跑。
 *
 * 为什么必须有方向：两条规则在「会话勾着、它的工作区却被取消」这种状态下会互相抵消（谁后跑谁翻盘）。
 * 用动作方向定夺，行为才是确定的：取消工作区一定连带取消它的会话，勾上会话一定带上它的工作区。
 */
export type SessionWorkspaceCouplingFocus = 'sessions' | 'workspaces' | 'both'

/**
 * 会话↔工作区联动需要的**伙伴分区**（导出页的清单是逐分区惰性拉的）。
 *
 * 联动的唯一数据源是**工作区单元上的 `sessionIds`**：勾了会话但工作区清单还没读出来 → 没有 sessionIds 可读 →
 * 联动**静默失效**（用户真机复验：取消工作区后再勾一个对话，对应工作区不会回来）。所以只要勾了会话，就
 * 必须把工作区清单一起读出来；工作区记录是纯元数据（每条几十字节），这点代价可以忽略。
 *
 * 反向刻意不加（勾着工作区、会话清单没读）：那种状态下会话单元根本不在选择器里，没有需要联动的会话。
 */
export function couplingInventorySections(sections: readonly SectionId[]): SectionId[] {
  if (!sections.includes('sessions')) return [...sections]
  const out = [...sections]
  // 工作区：会话单元上的 sessionIds / projectKey 是「会话属于哪个工作区」的唯一数据源（见上）
  if (!out.includes('workspaces')) out.push('workspaces')
  /**
   * 附件：会话行下面的附件子树（G5）只能由**附件分区的单元清单**渲染出来 —— 那份清单里的
   * `parentUnitIds` 是宿主读会话日志算出的归属。不一起拉，界面上就只有光秃秃的会话行，
   * 用户会以为「这些会话没有附件」（比看不见更糟的失败形态：确信的错误）。
   */
  if (!out.includes('attachments')) out.push('attachments')
  return out
}

/** 两份选择是否等价（按集合；用于「清单到货后补一次联动」避免无谓写库 / 自激渲染）。 */
export function sameSelection(a: Selection, b: Selection): boolean {
  if (a.sections.length !== b.sections.length || a.excluded.length !== b.excluded.length) return false
  const sections = new Set(a.sections)
  const excluded = new Set(a.excluded)
  return b.sections.every((s) => sections.has(s)) && b.excluded.every((s) => excluded.has(s))
}

export function applySessionWorkspaceCoupling(
  sel: Selection,
  nodes: SelectionSection[],
  focus: SessionWorkspaceCouplingFocus = 'both',
): Selection {
  const sessionUnits = nodes.filter((n) => n.section === 'sessions').flatMap((n) => n.units)
  const workspaceUnits = nodes
    .filter((n) => n.section === 'workspaces')
    .flatMap((n) => n.units)
    // 参与联动的判据：有 sessionIds（注册表归属）或有 cwd 目录键（宿主给 / 由 detail 现算）。都没有 → 不参与。
    .filter((u) => (u.sessionIds?.length ?? 0) > 0 || workspaceProjectKeyOf(u) !== undefined)
  if (sessionUnits.length === 0 || workspaceUnits.length === 0) return sel
  /**
   * 本工作区单元是否拥有该会话。两套判据缺一不可：
   *  ① 注册表 `sessionIds`（精确归属，目录名两种形态归一化后比较）；
   *  ② **cwd 目录键相同**（`projectKey`）—— DSH 的 sessionIds 覆盖率很低（真机实测：可选择的 570 条会话里
   *     只有 23 条在里面），而 DSH 自己就是按「会话 cwd 的目录键 == 工作区 path 的目录键」把会话显示在
   *     工作区下的；只认 sessionIds 就会出现「界面把对话挂在某工作区下、勾它却不联动」。
   */
  const owns = (ws: SelectionUnit, unit: SelectionUnit): boolean => {
    const sessionId = sessionIdOfUnit(unit.id)
    if (sessionId !== undefined && (ws.sessionIds ?? []).some((id) => sessionIdKey(id) === sessionIdKey(sessionId))) return true
    const projectKey = sessionProjectKeyOfUnit(unit.id)
    if (projectKey === undefined) return false
    return workspaceProjectKeyOf(ws) === projectKey
  }
  // 不能用 isUnitSelected：它是稀疏表示下的「未排除即选中」，对「整个分区没勾」会误判为已选。
  const sectionOf = new Map<string, SectionId>()
  for (const node of nodes) for (const unit of node.units) sectionOf.set(unit.id, node.section)
  const isPicked = (state: Selection, unitId: string): boolean => {
    const section = sectionOf.get(unitId)
    return section !== undefined && state.sections.includes(section) && !state.excluded.includes(unitId)
  }
  let next = sel
  // ② 取消工作区后不能留下「有主、但主人全被取消」的会话（不变量；先跑，冲突时以「取消工作区」为准）。
  //    以**会话**为中心判定：同一 cwd 目录键下若还有别的已勾工作区，会话就名正言顺地留着（重复 path 不误伤）。
  if (focus !== 'sessions') {
    for (const unit of sessionUnits) {
      if (!isPicked(next, unit.id)) continue
      const owners = workspaceUnits.filter((ws) => owns(ws, unit))
      if (owners.length === 0) continue // 无主会话（注册表没登记、目录键也对不上）不参与联动：不猜、不动
      if (owners.some((ws) => isPicked(next, ws.id))) continue
      next = toggleUnit(next, nodes, unit.id, false)
    }
  }
  // ① 勾了会话 → 自动勾上拥有它的工作区
  if (focus !== 'workspaces') {
    for (const ws of workspaceUnits) {
      const ownsSelected = sessionUnits.some((unit) => isPicked(next, unit.id) && owns(ws, unit))
      if (ownsSelected && !isPicked(next, ws.id)) next = toggleUnit(next, nodes, ws.id, true)
    }
  }
  return next
}

/* ----------------------------------------------------------------------------------
   会话 → 附件子树（G5）：附件挂在「用过它的那条会话」下面
   ---------------------------------------------------------------------------------- */

/**
 * 父单元 id → 挂在它下面的子单元（渲染与勾选联动共用同一份索引）。
 *
 * 子单元可能属于**别的分区**（附件单元属于 attachments、父是 sessions 单元）：这是本仓库里
 * 唯一的跨分区逐行嵌套，所以索引必须由调用方现算，而不是塞进分区的 `group`（那个只做同分区二级分组，
 * 且不参与勾选契约）。
 */
export function childUnitsOf(nodes: SelectionSection[]): Map<string, SelectionUnit[]> {
  const out = new Map<string, SelectionUnit[]>()
  for (const node of nodes) {
    for (const unit of node.units) {
      for (const parent of unit.parentUnitIds ?? []) {
        const list = out.get(parent)
        if (list === undefined) out.set(parent, [unit])
        else list.push(unit)
      }
    }
  }
  return out
}

/**
 * 会话「父对话 → 子代理会话」的挂载索引（A5）：会话区里子代理不再平铺，而是缩进在父对话行下面。
 *
 * 只认**能在同一份清单里找到父行**的子会话：父对话被搜索过滤掉、或不在当前分区时，子会话留在顶层。
 * 宁可平铺也不让它凭空消失 —— 看不见的单元就是勾不上的单元（勾选与包内容必须一一对应）。
 */
export function sessionChildUnits(nodes: SelectionSection[]): Map<string, SelectionUnit[]> {
  const out = new Map<string, SelectionUnit[]>()
  const sessions = nodes.filter((n) => n.section === 'sessions').flatMap((n) => n.units)
  if (sessions.length === 0) return out
  const byBare = new Map<string, SelectionUnit>()
  for (const unit of sessions) {
    const bare = sessionIdOfUnit(unit.id)
    if (bare !== undefined) byBare.set(sessionIdKey(bare), unit)
  }
  for (const unit of sessions) {
    const parentBare = unit.parentSessionId
    if (parentBare === undefined) continue
    const parent = byBare.get(sessionIdKey(parentBare))
    // 自指（父 == 自己）不挂：坏元数据不能把一行缩进到自己下面
    if (parent === undefined || parent.id === unit.id) continue
    const list = out.get(parent.id)
    if (list === undefined) out.set(parent.id, [unit])
    else list.push(unit)
  }
  return out
}

/**
 * 已经挂在某父行下面的子单元 id（分区自己那一排不再重复列这些行，否则一个附件/一条子代理会话会出现两次）。
 *
 * 两类来源：跨分区的附件子行（parentUnitIds）与会话区内的子代理会话（parentSessionId）。
 * 只收**真能找到父行**的那些 —— 与 sessionChildUnits 同一判据，否则单元会既不在顶层、也不在子行。
 */
export function nestedChildUnitIds(nodes: SelectionSection[]): Set<string> {
  const out = new Set<string>()
  for (const node of nodes) {
    for (const unit of node.units) {
      if ((unit.parentUnitIds?.length ?? 0) > 0) out.add(unit.id)
    }
  }
  for (const children of sessionChildUnits(nodes).values()) {
    for (const child of children) out.add(child.id)
  }
  return out
}

/**
 * 会话 ↔ 附件联动（G5）：勾会话连带它用到的附件，取消会话连带取消，单个附件仍可单独取消。
 *
 * 三条设计要点：
 *  ① **按「实际发生变化的会话」逐条应用**，不只看用户点的那一个：父↔子会话联动会连带翻动别的会话
 *     （勾父自动勾上它的子代理会话）、勾子行又会连带勾上父对话（`applyChildUnitParentCoupling`），
 *     那些会话的附件也必须跟着走，否则界面上「会话勾着、附件没勾」；
 *  ② 附件侧的每次改动都走 `toggleUnit()`：分区成员、稀疏排除、取消后「本分区已无选中」的反向收口
 *     都由那一套语义决定，这里不另写一份（写两份必然分叉）；
 *  ③ **批量动作也跑**（2026-11-21 起）：组行有了自己的勾选框，勾「附件」组要连带父对话，
 *     而父对话一被勾上就必须带上它**全部**附件 —— 否则界面（只勾了组里那几条）与包内容
 *     （导出请求按被勾对话推导全量附件白名单）不一致。代价可控：只对**状态真的翻动**的会话
 *     逐条 `toggleUnit`，勾整个分区时 before === after ⇒ 循环里全部 `continue`，零额外写入。
 */
export function applySessionAttachmentCoupling(
  before: Selection,
  after: Selection,
  nodes: SelectionSection[],
): Selection {
  const children = childUnitsOf(nodes)
  if (children.size === 0) return after
  const sessionUnits = nodes.filter((n) => n.section === 'sessions').flatMap((n) => n.units)
  if (sessionUnits.length === 0) return after
  const sectionOf = new Map<string, SectionId>()
  for (const node of nodes) for (const unit of node.units) sectionOf.set(unit.id, node.section)
  /** 稀疏表示下「未排除」不等于「已选」（整个分区没勾时也是未排除），与其它联动函数同口径。
      用 Set 预建两份快照：万级排除集时逐条 `includes` 会让每次点击都慢几十毫秒。 */
  const snapshot = (state: Selection): { sections: Set<SectionId>; excluded: Set<string> } => ({
    sections: new Set(state.sections),
    excluded: new Set(state.excluded),
  })
  const wasOn = snapshot(before)
  const nowOn = snapshot(after)
  const isOn = (set: { sections: Set<SectionId>; excluded: Set<string> }, unitId: string): boolean => {
    const section = sectionOf.get(unitId)
    return section !== undefined && set.sections.has(section) && !set.excluded.has(unitId)
  }
  let out = after
  for (const unit of sessionUnits) {
    const was = isOn(wasOn, unit.id)
    const now = isOn(nowOn, unit.id)
    if (was === now) continue
    for (const child of children.get(unit.id) ?? []) out = toggleUnit(out, nodes, child.id, now)
  }
  return out
}

/**
 * 子行 → 父行联动（A3，2026-11-21 用户要求）：勾子代理会话或附件时，把它所属的父对话一起勾上。
 *
 * 为什么必须有这条：附件子行挂在会话行下面（`parentUnitIds`），而导出请求按「哪些对话被勾选」
 * 推导附件白名单（`buildExportRequest`）—— 只勾附件、不勾父对话，等于点了没反应（包里不会带它）。
 *
 * 方向口径与 `applySessionParentCoupling` 一致，**只做正向**：
 *  - 勾选子行 → 沿 `parentUnitIds` 向上勾齐父链，并把父链上每一条的**全部子单元**一起勾上
 *    （父对话被勾上就等于带它的全部附件，与「勾会话带附件」同一口径，界面与包内容因此一致）；
 *  - 取消子行 → 不动父（用户明确要求「取消子行不反向取消父对话」）；取消父的整棵子树由
 *    `applySessionParentCoupling` 负责。
 *
 * `change` 缺省（分区/分组/全选等批量动作）只做正向闭包，绝不取消任何东西。
 */
export function applyChildUnitParentCoupling(
  sel: Selection,
  nodes: SelectionSection[],
  change?: SessionParentChange,
): Selection {
  const children = childUnitsOf(nodes)
  if (children.size === 0) return sel
  const byId = new Map<string, SelectionUnit>()
  const sectionOf = new Map<string, SectionId>()
  for (const node of nodes) {
    for (const unit of node.units) {
      byId.set(unit.id, unit)
      sectionOf.set(unit.id, node.section)
    }
  }
  /** 子单元 id → 父单元 id。父不在清单里（跨分区清单没读全）就整条忽略 —— 不猜归属。 */
  const parentsOf = new Map<string, string[]>()
  for (const unit of byId.values()) {
    const parents = (unit.parentUnitIds ?? []).filter((id) => byId.has(id))
    if (parents.length > 0) parentsOf.set(unit.id, parents)
  }
  if (parentsOf.size === 0) return sel
  const picked = (state: Selection, unitId: string): boolean => {
    const section = sectionOf.get(unitId)
    return section !== undefined && state.sections.includes(section) && !state.excluded.includes(unitId)
  }
  /**
   * 从 startId 向上补父链，父被勾上时连带它的全部子单元。
   * `seen` 由调用方跨多次 lift 共享：批量模式下同一棵子树只走一遍
   * （本机 1411 个附件 × 84 个兄弟，不共享会退化成 O(n²)）。
   */
  const lift = (state: Selection, startId: string, seen: Set<string>): Selection => {
    let out = state
    const queue: string[] = [startId]
    while (queue.length > 0) {
      const id = queue.shift()
      if (id === undefined || seen.has(id)) continue
      seen.add(id)
      for (const parentId of parentsOf.get(id) ?? []) {
        if (!picked(out, parentId)) out = toggleUnit(out, nodes, parentId, true)
        for (const sibling of children.get(parentId) ?? []) {
          if (!picked(out, sibling.id)) out = toggleUnit(out, nodes, sibling.id, true)
        }
        queue.push(parentId)
      }
    }
    return out
  }
  if (change === undefined) {
    let out = sel
    const seen = new Set<string>()
    for (const id of parentsOf.keys()) {
      if (!picked(out, id)) continue
      out = lift(out, id, seen)
    }
    return out
  }
  return change.checked ? lift(sel, change.unitId, new Set<string>()) : sel
}

export function filterSections(nodes: SelectionSection[], query: string): SelectionSection[] {
  const q = query.trim().toLowerCase()
  if (q === '') return nodes
  const out: SelectionSection[] = []
  for (const node of nodes) {
    if (node.section.toLowerCase().includes(q)) {
      out.push(node)
      continue
    }
    const units = node.units.filter((u) =>
      u.label.toLowerCase().includes(q) || (u.detail ?? '').toLowerCase().includes(q),
    )
    if (units.length > 0) out.push({ ...node, units })
  }
  return out
}

/* ==================================================================================
   导入侧（Phase 2）：计划项 → 选择模型 → 子计划
   ----------------------------------------------------------------------------------
   与导出侧**共用同一套 Selection / 两级树 / 交互语义**，只是「分区 → 单元」的来源不同：
   导出侧的单元来自 adapter.listUnits()（真实文件/插件），导入侧的单元来自 PlanItem
   （已由引擎算出「要做什么」）。因此选择器组件、三态判定、原子组联动全部复用。

   为什么必须有 unitId：skills / sessions 的计划项是**逐文件**的（`skills:bar/SKILL.md`、
   `skills:bar/ref.md`），按计划项勾选等于让用户拆散一个技能 bundle。适配器用与导出侧
   listUnits 同一套 unitIdOf 规则声明 unitId，两端自动对齐，UI 不猜前缀。
   ================================================================================== */

/**
 * 高风险分区（严格分层信任的默认：须用户显式勾选）。
 * 市场通道（配置市场装回）与本地导入共用同一份定义 —— 不再各自维护一套。
 */
export const HIGH_RISK_ADAPTERS: ReadonlySet<SectionId> = new Set<SectionId>([
  'pluginFiles', 'agentInstructions', 'agentPresets', 'sessions', 'mcp', 'plugins',
])

export function isHighRiskAdapter(adapter: SectionId): boolean {
  return HIGH_RISK_ADAPTERS.has(adapter)
}

/** 该项是否需要重启 DSH 才生效（Install 及插件级变更）。 */
export function itemNeedsRestart(adapter: SectionId, kind: PlanItemKind): boolean {
  if (kind === 'Install') return true
  if (adapter === 'plugins' || adapter === 'mcp' || adapter === 'agentPresets' || adapter === 'agentInstructions') return true
  return false
}

/** 计划中出现过的分区（去重）。 */
export function planAdapters(plan: ImportPlan): SectionId[] {
  const set = new Set<SectionId>()
  for (const item of plan.items) set.add(item.adapter)
  return [...set]
}

/**
 * 该计划项是否参与「可勾选」列表。
 * Warning / MissingDependency / Error 是纯诊断项（不写盘），列出来只会让用户以为勾掉能改变什么。
 * Skip 保留 —— 它表达「这台机器上已经一致」，是有信息量的。
 */
function isSelectableItem(item: PlanItem): boolean {
  return item.kind !== 'Warning' && item.kind !== 'MissingDependency' && item.kind !== 'Error'
}

/**
 * 单元展示名：剥掉分区前缀（`skills:bar` → `bar`）与常见实体前缀（`plugin:x` → `x`）。
 * 导出给 `src/ui/market-import.ts`（市场逐项摘要用同一套命名口径，不另写一套剥前缀规则）。
 */
export function unitLabel(unitId: string, adapter: SectionId): string {
  const own = adapter + ':'
  if (unitId.startsWith(own)) return unitId.slice(own.length)
  const m = /^(plugin|workspace|patch|prompt|mcp|secret):(.+)$/.exec(unitId)
  return m !== null ? (m[2] as string) : unitId
}

/**
 * 计划 → 选择模型（分区 → 最小单元）。
 * 单元 id 优先取 PlanItem.unitId（适配器声明），缺省退回项 id；与导出侧同一命名空间。
 */
export function sectionsFromPlan(plan: ImportPlan): SelectionSection[] {
  const byAdapter = new Map<SectionId, Map<string, SelectionUnit>>()
  const order: SectionId[] = []
  for (const item of plan.items) {
    if (!isSelectableItem(item)) continue
    let units = byAdapter.get(item.adapter)
    if (units === undefined) {
      units = new Map<string, SelectionUnit>()
      byAdapter.set(item.adapter, units)
      order.push(item.adapter)
    }
    const unitId = item.unitId ?? item.id
    if (!units.has(unitId)) {
      units.set(unitId, {
        id: unitId,
        // 宿主给的展示名优先（sessions 的会话标题）；缺省退回单元 id 剥前缀（会话目录名）
        label: item.label ?? unitLabel(unitId, item.adapter),
        // 副标题（附件的短哈希）：宿主在计划项里给了就透传，缺省不进模型（不能写 undefined 键）
        ...(item.detail !== undefined ? { detail: item.detail } : {}),
        ...(item.group !== undefined ? { group: item.group } : {}),
        // 展示嵌套与勾选联动的两个归属字段：导入侧宿主（attachments.analyzeImport）与
        // sessions 的父会话关系都靠它们 —— 不透传就等于导入树里既没有子行、也没有联动。
        ...(item.parentUnitIds !== undefined ? { parentUnitIds: item.parentUnitIds } : {}),
        ...(item.parentSessionId !== undefined ? { parentSessionId: item.parentSessionId } : {}),
        ...(item.sessionIds !== undefined ? { sessionIds: item.sessionIds } : {}),
        ...(item.projectKey !== undefined ? { projectKey: item.projectKey } : {}),
        ...(item.blank === true ? { blank: true } : {}),
        ...(item.relatedAreas !== undefined && item.relatedAreas.length > 0 ? { relatedAreas: item.relatedAreas } : {}),
        sizeBytes: 0,
      })
    }
  }
  return order.map((adapter) => {
    const units = [...(byAdapter.get(adapter) ?? new Map()).values()].map((u) => {
      if (u.relatedAreas === undefined || u.relatedAreas.length === 0) return u
      // 导入侧没有惰性预览：只保留本次计划里真实存在的关联区域，避免不在包里的声明被渲染成「未读取 / 无内容」
      const present = u.relatedAreas.filter((ref: PluginAreaRef) => byAdapter.get(ref.section)?.has(areaRefUnitId(ref)) === true)
      if (present.length === u.relatedAreas.length) return u
      const { relatedAreas: _drop, ...rest } = u
      return present.length > 0 ? { ...rest, relatedAreas: present } : rest
    })
    return { section: adapter, count: units.length, sizeBytes: 0, units }
  })
}

/**
 * 计划的默认选择。
 * - `highRiskDefaultOff: false`（本地导入，D2）：全部勾选 —— 本地备份的信任级别高于市场，
 *   且保持改造前的行为（原本就是全量导入），不制造"看起来能导入却没勾"的困惑；
 * - `highRiskDefaultOff: true`（市场装回）：高风险分区默认不勾（严格分层信任）。
 * 差异只由这一个入参表达，**不是两套逻辑**。
 */
export function defaultSelectionFromPlan(plan: ImportPlan, opts: { highRiskDefaultOff?: boolean } = {}): Selection {
  const sections = planAdapters(plan).filter((a) => (opts.highRiskDefaultOff === true ? !isHighRiskAdapter(a) : true))
  return { sections, excluded: [] }
}

/** 该项是否被排除（未勾选其分区，或其自身/所属单元命中排除集）。 */
export function isPlanItemExcluded(item: PlanItem, selection: Selection): boolean {
  if (!selection.sections.includes(item.adapter)) return true
  if (selection.excluded.includes(item.id)) return true
  return item.unitId !== undefined && selection.excluded.includes(item.unitId)
}

/** 被用户排除的计划项（供报告如实展示「N 项未导入」）。 */
export function excludedPlanItems(plan: ImportPlan, selection: Selection): PlanItem[] {
  return plan.items.filter((item) => isSelectableItem(item) && isPlanItemExcluded(item, selection))
}

/**
 * 计划项里「本次会写盘」的种类（其余全是诊断/跳过：Skip=本机已一致、Warning/Error/MissingDependency
 * 只报告、MissingSecret 走凭据补录、PathMapping 是映射说明）。
 */
const WRITE_ITEM_KINDS: ReadonlySet<PlanItemKind> = new Set<PlanItemKind>(['Create', 'Update', 'Conflict', 'Install'])

/**
 * 本次导入**确实会写盘**的分区集合。
 *
 * 用途：路径映射阶段的过滤依据 —— PathIssue 只说明「这条路径来自哪个分区」，
 * 还需要「这个分区这次会不会写」才能判断该不该问用户（工作区全为 Skip 或整个分区被取消时，
 * 为它填映射是纯粹的无效劳动）。
 *
 * 入参必须是**已裁剪**的子计划（buildSelectedPlan 的产物）：本函数只按 kind 判定，
 * 不再重复做选择语义，避免出现第二套「哪些项会被导入」的判定。
 */
export function planWriteSections(plan: ImportPlan): Set<SectionId> {
  const out = new Set<SectionId>()
  for (const item of plan.items) {
    if (WRITE_ITEM_KINDS.has(item.kind)) out.add(item.adapter)
  }
  return out
}

/**
 * 选择是否**留下了**计划中的任何一项（UI-05「全不选」守卫）。
 *
 * 无 = 用户把所有分区/条目都取消了 → 执行这次导入不会写入任何东西
 * （只会建一个安全快照并报成功），所以向导必须在预览步就地提示并禁用「下一步」，
 * 与导出侧的 `nothingSelected`（`buildExportRequest(...).only.length === 0`）同一套语义。
 * 判据与执行侧完全同源（同一个 isPlanItemExcluded）—— 不写第二套「空」判定。
 */
export function selectionHasItems(plan: ImportPlan, selection: Selection): boolean {
  return plan.items.some((item) => !isPlanItemExcluded(item, selection))
}

/**
 * 按选择裁剪计划 → 子计划。这是本模型与导入引擎的唯一出口。
 *
 * 三处必须**同步重算**，否则会出鬼故事（实测过的坑）：
 *  - `items`：执行依据（引擎只跑 plan.items）；
 *  - `needsRestart`：不能沿用整份计划的值，否则取消安装插件后仍提示「需重启」；
 *  - `estimatedActions`：进度/预估口径（与 analyzer 一致地跳过 Skip/Warning）；
 *  - `missingSecrets`：**必须跟着过滤** —— 否则用户取消了某插件，向导仍会索要它的密钥。
 */
export function buildSelectedPlan(plan: ImportPlan, selection: Selection): ImportPlan {
  const items = plan.items.filter((item) => !isPlanItemExcluded(item, selection))
  let needsRestart = false
  const estimatedActions: Partial<Record<SectionId, number>> = {}
  for (const item of items) {
    if (itemNeedsRestart(item.adapter, item.kind)) needsRestart = true
    if (item.kind === 'Skip' || item.kind === 'Warning') continue
    estimatedActions[item.adapter] = (estimatedActions[item.adapter] ?? 0) + 1
  }
  return {
    items,
    globalStrategy: plan.globalStrategy,
    pathMappings: plan.pathMappings,
    // 与 analyzer 同源：由**存活下来**的 MissingSecret 计划项反推。
    // 只按 excluded 过滤原数组是不够的 —— 用户把 credentialsStatus 整个分区取消时，
    // 原数组里的 ref 没有任何一项被「点名排除」，却也不该再索要密钥。
    missingSecrets: items
      .filter((item) => item.kind === 'MissingSecret')
      .map((item) => ({ ref: item.id.replace(/^secret:/, ''), required: true })),
    needsRestart,
    estimatedActions: estimatedActions as ImportPlan['estimatedActions'],
    ...(plan.skippedTombstoned !== undefined ? { skippedTombstoned: plan.skippedTombstoned } : {}),
  }
}

/**
 * 导入选择 + 它所属的 ZIP 路径。
 *
 * 为什么要绑定 zipPath：换一份备份后，旧选择里的分区 id 可能在新计划里不存在，
 * 直接沿用会让「未勾选该分区」= 全部项被排除 —— 导入会**静默变成什么都没做**。
 * 绑上 zipPath 后，陈旧选择自动失效回落到默认全选，无需在向导的每个 reset 点手动清空
 * （那种散落的清空逻辑正是最容易漏一处的地方）。
 */
export interface ImportSelectionState {
  zipPath: string
  selection: Selection
}

/** 生效的导入选择：陈旧（不同 ZIP）或未设置 → 默认全选。 */
export function effectiveImportSelection(
  plan: ImportPlan | null,
  zipPath: string | null,
  state: ImportSelectionState | null,
): Selection | null {
  if (plan === null) return null
  if (state !== null && zipPath !== null && state.zipPath === zipPath) return state.selection
  return defaultSelectionFromPlan(plan)
}

/** 生效的导入计划（选择裁剪后的子计划）；plan 为空时返回 null。 */
export function effectiveImportPlan(
  plan: ImportPlan | null,
  zipPath: string | null,
  state: ImportSelectionState | null,
): ImportPlan | null {
  const selection = effectiveImportSelection(plan, zipPath, state)
  return plan === null || selection === null ? null : buildSelectedPlan(plan, selection)
}

/* ----------------------------------------------------------------------------------
   市场通道（Phase 3）：与本地导入**完全同一套** Selection 语义
   ----------------------------------------------------------------------------------
   市场装回（浏览条目详情 / 我的配置→装回本地）曾在 market-view.ts 里自带一套「分区级布尔批准表」
   （MarketApprovals / defaultApprovals / buildApprovedPlan / approvalRows），并让高风险分区默认不勾。
   该表已删除：市场通道现在与导入页共用本模块的 Selection（默认全选、「全选」含高风险分区），
   差异只剩「从 market/download 的 plan 派生节点」与「逐项摘要」两个纯展示关切 ——
   它们住在 src/ui/market-import.ts，不在这里再长第二套选择逻辑。
   ---------------------------------------------------------------------------------- */

/* ----------------------------------------------------------------------------------
   「按插件看」第二视图（纯展示模型，node 可测）
   ----------------------------------------------------------------------------------
   为什么要它：插件相关的东西在导出目录里是**四处分身** —— plugins 里是「装了哪些」，
   pluginFiles / pluginData / pluginAssets 里是它散落在别处的文件与数据。按分区平铺时，
   「勾这个插件到底会带走什么」只能靠用户自己在两三个分区之间对照，容易漏带、也容易多带。

   四条不变量：
   ① **只做视图**：叶子仍然是原来的单元 id，勾选仍走 toggleUnit / unitChecked —— 分区勾选语义一字不改；
   ② **不猜归属**：只有宿主下发了 `relatedAreas`（内置来源表 + 插件自述 dsh.dataDirs）且包名对得上
      才进插件节点；pluginFiles 的单元没有任何包名信息 → 一律进「未归属」桶（绝不按目录名/文件名猜）；
   ③ **「注册表说有」与「磁盘上真有」分开渲染**：区域清单是静态知识，该分区清单没读到时叶子是
      `unread`（不可勾，展开时才读）；读到但该 id 不在清单里是 `absent`（不可勾，明确标「无内容」）——
      否则会出现「勾了却没导出」的幽灵勾选（引擎只带走清单里真实存在的单元）；
   ④ **模型不出文案**：`label` 一律是宿主直出文本（包名 / home 相对路径），界面按 kind 取 i18n 文案。
   ---------------------------------------------------------------------------------- */

/** 树上一个叶子的种类：插件清单条目 / 配置类数据区域 / 大文件区域 */
export type PluginLeafKind = 'plugin' | 'config' | 'assets'

/** 数据区域按 role 归组的两种分类（插件清单条目不在其列，留在插件节点顶层） */
export type PluginAreaRole = 'config' | 'assets'

export interface PluginRoleGroup {
  role: PluginAreaRole
  leaves: PluginTreeLeaf[]
}

export interface PluginTreeLeaf {
  kind: PluginLeafKind
  section: SectionId
  /** 单元 id（present 时可勾；unread / absent 时只是占位，不可勾） */
  unitId: string
  /** 宿主直出文本：插件包名 / 区域 home 相对路径 */
  label: string
  /** 区域声明方给的显示名（只有带 label 的声明才有；界面优先用它，缺省回落到 label） */
  name?: string
  /** 这条区域由「哪个档案里装的插件」声明（内置来源没有）：换档案后同一份数据仍在原处 */
  source?: PluginSourceRef
  /** 单元副标题（版本等；只有已读到清单时才有） */
  detail?: string
  sizeBytes: number
  /** present=清单里确有该单元（可勾）；unread=该分区清单还没读；absent=已读但没有这个单元 */
  state: 'present' | 'unread' | 'absent'
}

export interface PluginTreeEntry {
  /** 插件包名（= plugins 单元 id 的 `plugin:` 后缀） */
  name: string
  /** 插件清单条目（该分区还没读到清单时为 undefined） */
  main?: PluginTreeLeaf
  /** 该插件声明的数据区域（宿主静态表；可能为空数组） */
  areas: PluginTreeLeaf[]
  /** main + areas（渲染顺序：清单条目在前，区域按宿主声明顺序） */
  leaves: PluginTreeLeaf[]
}

/** 「无法归属到具体插件」的桶：整块来自某个分区（不猜归属）。 */
export interface PluginTreeBucket {
  section: SectionId
  /** 该分区的清单是否已读到（false = 还没读 / 读取失败，界面给「读取该分区」入口） */
  loaded: boolean
  units: SelectionUnit[]
}

export interface PluginTree {
  /** 插件清单是否已读到；未读到时 entries 为空（界面提示先读取插件分区） */
  pluginsLoaded: boolean
  entries: PluginTreeEntry[]
  /** 桶：无归属的分区单元（插件的补丁行 / pnpm-workspace.yaml；pluginFiles 整块） */
  buckets: PluginTreeBucket[]
}

/**
 * 合并进「按插件看」那棵树的分区（导出选择器里「插件与扩展」组的成员）。
 *
 * 这四项的归属键只有 npm 包名（plugin:<包名> ↔ 来源注册表的 packages）；self（配置管理器设置）
 * **不在**这里 —— 它不是插件，仍按普通分区行渲染。清单顺序仍由调用方给的节点顺序决定
 * （宿主目录已按 EXPORT_GROUPS 排好，树只在第一个成员处渲染一次）。
 */
export const PLUGIN_TREE_SECTIONS: readonly SectionId[] = ['plugins', 'pluginFiles', 'pluginData', 'pluginAssets']

/** 该分区是否合并进「按插件看」的树（见 PLUGIN_TREE_SECTIONS）。 */
export function isPluginTreeSection(section: SectionId): boolean {
  return PLUGIN_TREE_SECTIONS.includes(section)
}

/** 插件单元 id 前缀（与 adapters/units.ts 的 `plugin:<包名>` 同一命名空间） */
const PLUGIN_UNIT_PREFIX = 'plugin:'

/** 由关联区域引用计算其在对应分区下的单元 id（与 PluginDataAdapter.unitIdOf 同源）。 */
function areaRefUnitId(ref: PluginAreaRef): string {
  // 单元 id 必须与适配器一致：有稳定 id 用它（目录改名不换身份），否则 dshHome 区域带 `@$` 前缀，
  // 少了它树里永远显示「不在本机」
  // 自述声明来源的 id 带包名（`id:<包名>/<areaId>`）：pluginData 是所有插件共享的 section，
  // 两个插件同写 id: "runtime" 时只写 areaId 会让勾选互相串到另一处数据上
  const pkg = ref.source !== undefined ? ref.source.packageName + '/' : ''
  return ref.section + ':' + (ref.areaId !== undefined
    ? 'id:' + pkg + ref.areaId
    : (areaKey(ref.root ?? 'osHome', ref.relPath) ?? ref.relPath))
}

/** 把一条区域引用投影成叶子（按该分区清单是否到货决定 present / unread / absent）。 */
function areaLeaf(node: SelectionSection | undefined, ref: PluginAreaRef): PluginTreeLeaf {
  const unitId = areaRefUnitId(ref)
  const kind: PluginLeafKind = ref.role === 'assets' ? 'assets' : 'config'
  const unit = node?.units.find((u) => u.id === unitId)
  if (unit === undefined) {
    // 分区清单没读到 → unread（展开时才去读）；读到了却没有这个单元 → absent（注册表说有、盘上没有）
    return {
      kind, section: ref.section, unitId, label: ref.relPath,
      ...(ref.label !== undefined ? { name: ref.label } : {}),
      ...(ref.source !== undefined ? { source: ref.source } : {}),
      sizeBytes: 0,
      state: node === undefined || node.unitsUnread === true ? 'unread' : 'absent',
    }
  }
  return {
    kind, section: ref.section, unitId, label: ref.relPath,
    ...(ref.label !== undefined ? { name: ref.label } : {}),
    ...(ref.source !== undefined ? { source: ref.source } : {}),
    ...(unit.detail !== undefined ? { detail: unit.detail } : {}),
    sizeBytes: unit.sizeBytes,
    state: 'present',
  }
}

/** 把选择器分区模型投影成「按插件看」的树（纯函数）。 */
export function pluginTree(nodes: readonly SelectionSection[]): PluginTree {
  const bySection = new Map<SectionId, SelectionSection>()
  for (const n of nodes) bySection.set(n.section, n)
  const pluginsNode = bySection.get('plugins')
  const entries: PluginTreeEntry[] = []
  const extras: SelectionUnit[] = []
  for (const unit of pluginsNode?.units ?? []) {
    if (!unit.id.startsWith(PLUGIN_UNIT_PREFIX)) {
      // 补丁行 / pnpm-workspace.yaml：与插件无归属关系，进桶（在插件视图里也必须可见可选）
      extras.push(unit)
      continue
    }
    const name = unit.id.slice(PLUGIN_UNIT_PREFIX.length)
    const main: PluginTreeLeaf = {
      kind: 'plugin', section: 'plugins', unitId: unit.id, label: unit.label,
      ...(unit.detail !== undefined ? { detail: unit.detail } : {}),
      sizeBytes: unit.sizeBytes,
      state: 'present',
    }
    const areas = (unit.relatedAreas ?? []).map((ref) => areaLeaf(bySection.get(ref.section), ref))
    entries.push({ name, main, areas, leaves: [main, ...areas] })
  }
  const buckets: PluginTreeBucket[] = []
  const pluginExtras = bySection.get('plugins')
  if (pluginExtras !== undefined) {
    buckets.push({ section: 'plugins', loaded: pluginExtras.unitsUnread !== true, units: extras })
  }
  /**
   * 只留一个桶：pluginFiles。
   *
   * 它没有任何包名信息（白名单文件 + `plugin-config/<任意目录名>/`），按目录名猜包名 = 猜错就在树里
   * 勾错东西 ⇒ 整块归「未归属」。**pluginData / pluginAssets 里没被插件声明认领的单元不再单列
   * 「遗留数据」桶**（用户 2026-10-17 明确要求：不需要看到这些）—— 它们仍会随该分区整体勾选导出，
   * 只是不在插件树里单开一行。
   */
  for (const id of ['pluginFiles'] as const) {
    const node = bySection.get(id)
    if (node === undefined) continue
    buckets.push({ section: id, loaded: node.unitsUnread !== true, units: node.units })
  }
  return { pluginsLoaded: pluginsNode !== undefined && pluginsNode.unitsUnread !== true, entries, buckets }
}

/** 树上的搜索过滤：插件名命中 → 保留它全部叶子；否则只保留标签命中的叶子；桶按单元标签过滤。 */
export function filterPluginTree(tree: PluginTree, query: string): PluginTree {
  const q = query.trim().toLowerCase()
  if (q === '') return tree
  const hit = (text: string): boolean => text.toLowerCase().includes(q)
  const entries = tree.entries
    .map((e) => (hit(e.name) ? e : {
      ...e,
      leaves: e.leaves.filter((l) => hit(l.label) || hit(l.name ?? '') || hit(l.detail ?? '')),
    }))
    .filter((e) => hit(e.name) || e.leaves.length > 0)
  const buckets = tree.buckets
    .map((b) => ({ ...b, units: b.units.filter((u) => hit(u.label) || hit(u.detail ?? '')) }))
    .filter((b) => b.units.length > 0)
  return { ...tree, entries, buckets }
}

/** 该插件节点下**真实可勾选**的叶子（unread / absent 不参与勾选）。 */
export function pluginEntryLeaves(entry: PluginTreeEntry): PluginTreeLeaf[] {
  return entry.leaves.filter((l) => l.state === 'present')
}

/**
 * 该插件名下**已知**的叶子（存在 + 还没读到清单的区域声明）。
 *
 * 计数与三态用它，**不用 pluginEntryLeaves（只含 present）**：否则「已选 n/m」会随清单到货跳动 ——
 * 折叠时显示 1/1、展开（触发了读取）后变成 1/3，用户看到的是「数字自己变了」（2026-10-17 实测反馈）。
 * absent（注册表说有、盘上确实没有）不计入：它永远不可勾，算进去只会让分母虚高。
 */
export function pluginEntryKnownLeaves(entry: PluginTreeEntry): PluginTreeLeaf[] {
  return entry.leaves.filter((l) => l.state !== 'absent')
}

export function pluginEntryTotalCount(entry: PluginTreeEntry): number {
  return pluginEntryKnownLeaves(entry).length
}

export function pluginEntrySelectedCount(sel: Selection, entry: PluginTreeEntry): number {
  return pluginEntryLeaves(entry).reduce((n, l) => n + (unitChecked(sel, l.section, l.unitId) ? 1 : 0), 0)
}

/**
 * 插件节点三态（与分区/分组同一套口径，但分母用**已知**叶子）。
 *
 * 还有区域没读到（unread）时最多只能是 `partial`：那些单元此刻勾不上，
 * 报「全选」会让用户以为已经全带上（真正补齐见 ContentPicker 的待补勾队列）。
 */
export function pluginEntryPickState(sel: Selection, entry: PluginTreeEntry): SectionPickState {
  const known = pluginEntryKnownLeaves(entry)
  if (known.length === 0) return 'none'
  const picked = pluginEntrySelectedCount(sel, entry)
  if (picked === 0) return 'none'
  return picked === known.length ? 'all' : 'partial'
}

/**
 * 插件节点级勾选：把它名下**存在的**单元一起勾 / 取消。
 *
 * 逐个走 toggleUnit：分区未勾时「勾一个单元 = 只勾这一个」的既有语义因此自动生效，
 * 不会因为一键操作就把整个 pluginData / pluginAssets 分区静默全选。
 */
export function togglePluginEntry(
  sel: Selection,
  nodes: SelectionSection[],
  entry: PluginTreeEntry,
  checked: boolean,
): Selection {
  let out = sel
  for (const leaf of pluginEntryLeaves(entry)) out = toggleUnit(out, nodes, leaf.unitId, checked)
  return out
}

/** 树上所有**真实可勾选**的叶子（各插件名下存在单元的合计；不含未归属 / 遗留数据桶）。 */
export function pluginTreeLeaves(tree: PluginTree): PluginTreeLeaf[] {
  return tree.entries.flatMap((e) => pluginEntryLeaves(e))
}

export function pluginTreeLeafCount(tree: PluginTree): number {
  return pluginTreeLeaves(tree).length
}

/** 树上**已知**的叶子（存在 + 未读取；不含 absent）—— 一级区块的计数与三态用它，口径同插件节点。 */
export function pluginTreeKnownLeaves(tree: PluginTree): PluginTreeLeaf[] {
  return tree.entries.flatMap((e) => pluginEntryKnownLeaves(e))
}

export function pluginTreeTotalCount(tree: PluginTree): number {
  return pluginTreeKnownLeaves(tree).length
}

export function pluginTreeSelectedCount(sel: Selection, tree: PluginTree): number {
  return pluginTreeLeaves(tree).reduce((n, l) => n + (unitChecked(sel, l.section, l.unitId) ? 1 : 0), 0)
}

/**
 * 「插件」一级区块（把全部插件收在一个可折叠区块里）的三态。
 *
 * 只算**插件名下真实存在的叶子**：未归属 / 遗留数据是「无法归属的东西」，不参与这个勾选框 ——
 * 否则「全选所有插件」会顺手把没人认领的散落配置一起带上。
 */
export function pluginTreePickState(sel: Selection, tree: PluginTree): SectionPickState {
  const known = pluginTreeKnownLeaves(tree)
  if (known.length === 0) return 'none'
  const picked = pluginTreeSelectedCount(sel, tree)
  if (picked === 0) return 'none'
  return picked === known.length ? 'all' : 'partial'
}

/** 一级区块勾选：把所有插件名下存在的单元一起勾 / 取消（逐个走 toggleUnit；含未归属桶吗？不含）。 */
export function togglePluginTree(
  sel: Selection,
  nodes: SelectionSection[],
  tree: PluginTree,
  checked: boolean,
): Selection {
  let out = sel
  for (const leaf of pluginTreeLeaves(tree)) out = toggleUnit(out, nodes, leaf.unitId, checked)
  return out
}

/**
 * 展开「插件」一级区块前还需要读取哪些分区的清单（惰性）。
 *
 * **插件清单自己没读到也要报**（否则一级区块展开后只有一句「先读取插件分区」却没有入口）。
 */
export function pluginTreeUnreadSections(tree: PluginTree): SectionId[] {
  const out: SectionId[] = tree.pluginsLoaded ? [] : ['plugins']
  for (const entry of tree.entries) {
    for (const s of pluginEntryUnreadSections(entry)) if (!out.includes(s)) out.push(s)
  }
  // pluginFiles（未归属桶）没读到也要报：它的读取入口挂在「展开这一行」上
  for (const bucket of tree.buckets) {
    if (!bucket.loaded && !out.includes(bucket.section)) out.push(bucket.section)
  }
  return out
}

/** 勾上该插件名下某 role 分组前还需要读取哪些分区的清单。 */
export function pluginRoleGroupUnreadSections(leaves: readonly PluginTreeLeaf[]): SectionId[] {
  const out: SectionId[] = []
  for (const leaf of leaves) {
    if (leaf.state === 'unread' && !out.includes(leaf.section)) out.push(leaf.section)
  }
  return out
}

/** 将单个插件的数据区域按 role（config / assets）分组，保留宿主声明顺序。 */
export function pluginEntryRoleGroups(entry: PluginTreeEntry): PluginRoleGroup[] {
  const config = entry.leaves.filter((l) => l.kind === 'config')
  const assets = entry.leaves.filter((l) => l.kind === 'assets')
  const groups: PluginRoleGroup[] = []
  if (config.length > 0) groups.push({ role: 'config', leaves: config })
  if (assets.length > 0) groups.push({ role: 'assets', leaves: assets })
  return groups
}

export function pluginRoleGroupPresentLeaves(leaves: readonly PluginTreeLeaf[]): PluginTreeLeaf[] {
  return leaves.filter((l) => l.state === 'present')
}

export function pluginRoleGroupKnownLeaves(leaves: readonly PluginTreeLeaf[]): PluginTreeLeaf[] {
  return leaves.filter((l) => l.state !== 'absent')
}

export function pluginRoleGroupTotalCount(leaves: readonly PluginTreeLeaf[]): number {
  return pluginRoleGroupKnownLeaves(leaves).length
}

export function pluginRoleGroupSelectedCount(sel: Selection, leaves: readonly PluginTreeLeaf[]): number {
  return pluginRoleGroupPresentLeaves(leaves).reduce((n, l) => n + (unitChecked(sel, l.section, l.unitId) ? 1 : 0), 0)
}

export function pluginRoleGroupPickState(sel: Selection, leaves: readonly PluginTreeLeaf[]): SectionPickState {
  const known = pluginRoleGroupKnownLeaves(leaves)
  if (known.length === 0) return 'none'
  const picked = pluginRoleGroupSelectedCount(sel, leaves)
  if (picked === 0) return 'none'
  return picked === known.length ? 'all' : 'partial'
}

export function togglePluginRoleGroup(
  sel: Selection,
  nodes: SelectionSection[],
  leaves: readonly PluginTreeLeaf[],
  checked: boolean,
): Selection {
  let out = sel
  for (const leaf of pluginRoleGroupPresentLeaves(leaves)) out = toggleUnit(out, nodes, leaf.unitId, checked)
  return out
}

/** 一条待补勾请求（键 = 「插件」一级区块、某个插件名，或插件下的某个 role 分组）。 */
export interface PluginPendingCheck {
  key: string
  kind: 'root' | 'entry' | 'role'
  role?: PluginAreaRole
}

/**
 * 待补勾的出队判定（纯函数，node 可测）。
 *
 * 背景：清单是**惰性**读取的 —— 用户勾「插件」一级区块或某个插件时，它名下可能还有区域没读到
 * （unread），那些单元此刻勾不上。若就此结束，用户会以为「全带上了」，实际包里少了数据目录/大文件。
 * 调用方在点击时先勾已知的、把没到齐的键入队；清单到货（nodes 变化）后再调本函数补齐。
 *
 * 判据 = 该节点名下**已无 unread 叶子**（`pluginEntryUnreadSections` / `pluginsLoaded`）：
 * 到齐 → 出队并补齐；没到齐 → 留在队列里继续等（绝不猜成「已勾」）。
 */
export function applyPluginPendingChecks(
  sel: Selection,
  nodes: SelectionSection[],
  tree: PluginTree,
  pending: readonly PluginPendingCheck[],
): { selection: Selection; remaining: PluginPendingCheck[] } {
  const remaining: PluginPendingCheck[] = []
  let out = sel
  for (const p of pending) {
    if (p.kind === 'root') {
      if (!tree.pluginsLoaded || tree.entries.some((e) => pluginEntryUnreadSections(e).length > 0)) {
        remaining.push(p)
        continue
      }
      out = togglePluginTree(out, nodes, tree, true)
      continue
    }
    if (p.kind === 'role') {
      const entryName = p.key.split('\u0000')[0]
      const entry = tree.entries.find((e) => e.name === entryName)
      const group = entry === undefined || p.role === undefined
        ? undefined
        : pluginEntryRoleGroups(entry).find((g) => g.role === p.role)
      if (group === undefined) continue
      if (pluginRoleGroupUnreadSections(group.leaves).length > 0) {
        remaining.push(p)
        continue
      }
      out = togglePluginRoleGroup(out, nodes, group.leaves, true)
      continue
    }
    const entry = tree.entries.find((e) => e.name === p.key)
    if (entry === undefined) continue
    if (pluginEntryUnreadSections(entry).length > 0) {
      remaining.push(p)
      continue
    }
    out = togglePluginEntry(out, nodes, entry, true)
  }
  return { selection: out, remaining }
}

/**
 * 两条待补勾队列是否等价（同序、同 key、同 kind）。
 *
 * 为什么必须有它：`applyPluginPendingChecks` 每轮都返回**新数组**（内容可完全不变）。
 * 调用方若无条件写回 state，effect 依赖 [pendingChecks, …] 就会自激成无界重渲染
 * （清单读不到时队列永不出队 → 页面卡死，审计 P9-1）。
 */
export function samePendingChecks(
  a: readonly PluginPendingCheck[],
  b: readonly PluginPendingCheck[],
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.key !== b[i]!.key || a[i]!.kind !== b[i]!.kind || a[i]!.role !== b[i]!.role) return false
  }
  return true
}

/** 勾上该插件前还需要读取哪些分区的清单（展开/点击时触发惰性读取）。 */
export function pluginEntryUnreadSections(entry: PluginTreeEntry): SectionId[] {
  const out: SectionId[] = []
  for (const leaf of entry.leaves) {
    if (leaf.state === 'unread' && !out.includes(leaf.section)) out.push(leaf.section)
  }
  return out
}

