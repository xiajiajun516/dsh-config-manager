/**
 * 定时全量备份设置 —— 框架无关纯函数层（node 可测）。
 *
 * 职责：设置草稿校验 / 运行状态映射 / 类型定义（BackupScheduleStatus 等）。
 * 不产出任何用户可见文案（文案由 React 壳走 locale 字典 t()），不 import node 模块。
 *
 * P0-⑤：新增「自定义（每周固定时刻）」档（interval='custom' + customSchedule），
 * 校验层与草稿类型同步扩展；host 保存路由、BackupScheduleCard 共用本层校验。
 *
 * 安全：定时备份恒不含 secret、不加密（加密密码仅内存且不能持久化）——
 * 本层无任何敏感字段，随 runStore 切片持久化亦安全。
 */
import type {
  BackupIncludeItemsSection,
  BackupInterval,
  BackupRunStatus,
  BackupScheduleIncludeItems,
  BackupWeeklySchedule,
} from '../sync/backup-schedule-config.ts'
import type { BackupRunResult } from '../sync/backup-scheduler.ts'
import type { ExportUnit } from '../core/types.ts'
import type { SectionId } from '../schema/types.ts'
import { DEFAULT_INCLUDED_SECTION_IDS, SECTION_IDS, isSectionId } from '../schema/section-registry.ts'
import { DEFAULT_CATEGORIES } from './export-flow.ts'
import { pluginTree, type SelectionSection } from './selection-model.ts'
import { EXPORT_GROUPS, type ExportCategory, type ExportGroup } from './types.ts'
import { DEFAULT_RETENTION_POLICY, RETENTION_LIMITS, hasRetentionTiers, validateRetentionPolicy } from '../sync/retention-policy.ts'
import type { RetentionPolicy } from '../sync/retention-policy.ts'

export type {
  BackupIncludeItemsSection,
  BackupInterval,
  BackupRunStatus,
  BackupRunResult,
  BackupScheduleIncludeItems,
  BackupWeeklySchedule,
  RetentionPolicy,
  ExportCategory,
  ExportGroup,
}
// 零依赖跨端共享常量/函数（retention-policy.ts 不 import 任何模块 → client 运行时引用安全）：
// client 侧统一从本层取，不直接 import sync/ 运行时代码。
export { DEFAULT_RETENTION_POLICY, hasRetentionTiers }

/** 支持树形按区域细选的分区列表 */
export const BACKUP_TREE_ITEM_SECTIONS: readonly BackupIncludeItemsSection[] = ['pluginData', 'pluginAssets', 'customData']

export function isBackupTreeItemSection(id: SectionId): id is BackupIncludeItemsSection {
  return id === 'pluginData' || id === 'pluginAssets' || id === 'customData'
}

/** 定时备份 sessions 数量上限值域（与 sync/backup-schedule-config.ts 同值）。 */
export const BACKUP_SESSIONS_LIMIT_MIN = 1
export const BACKUP_SESSIONS_LIMIT_MAX = 10000

/** 设置草稿（表单编辑态：总开关 + 间隔档位 + 自定义周档 + 保留策略 + 自定义备份分区）。 */
export interface BackupScheduleDraft {
  enabled: boolean
  interval: BackupInterval
  /** custom 档的每周固定时刻（仅 interval='custom' 时校验；其他档位忽略） */
  customSchedule?: BackupWeeklySchedule
  /** m-retention：备份产物 + 快照的保留策略（GFS 分层）；缺省 = 「最近 10 个」 */
  retention?: RetentionPolicy
  /** 自定义定时备份分区；undefined = 默认推荐（按各 adapter.defaultIncluded 全量导出） */
  sections?: SectionId[]
  /** 勾选 sessions 时的最近会话数量上限（1..10000）；undefined = 全部会话 */
  sessionsLimit?: number
  /** 插件数据分区（pluginData / pluginAssets）的区域级白名单；缺省 = 全部区域 */
  includeItems?: BackupScheduleIncludeItems
}

/** 可选的间隔档位（UI 展示顺序 = 由短到长）。 */
export const BACKUP_INTERVAL_OPTIONS: readonly BackupInterval[] = ['6h', '12h', '24h', '7d', 'custom']

/** 每周星期选项（0-6 → 展示文案由 locale 提供；本层只给值域） */
export const WEEKDAY_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: 'sunday' },
  { value: 1, label: 'monday' },
  { value: 2, label: 'tuesday' },
  { value: 3, label: 'wednesday' },
  { value: 4, label: 'thursday' },
  { value: 5, label: 'friday' },
  { value: 6, label: 'saturday' },
]

/** 定时备份配置的浏览器侧视图（与 sync/backup-schedule-config.ts 的持久化面一致；无敏感字段）。 */
export interface BackupScheduleStatus {
  enabled: boolean
  interval: BackupInterval
  customSchedule?: BackupWeeklySchedule
  /** m-retention：保留策略（GFS 分层）；宿主未返回时由组件回退 DEFAULT_RETENTION_POLICY */
  retention?: RetentionPolicy
  /** 自定义定时备份分区；undefined = 默认推荐 */
  sections?: SectionId[]
  /** 勾选 sessions 时的最近会话数量上限；undefined = 全部会话 */
  sessionsLimit?: number
  /** 插件数据分区（pluginData / pluginAssets）的区域级白名单；缺省 = 全部区域 */
  includeItems?: BackupScheduleIncludeItems
  startupMinIntervalMs: number
  consecutiveFailures: number
  lastRunAt?: string
  lastRunStatus?: BackupRunStatus
  lastRunMessage?: string
}

/** 定时备份分区是否可选：已注册 SectionId 且绝不含 secrets。 */
export function isSelectableBackupSection(v: unknown): v is SectionId {
  return isSectionId(v) && v !== 'secrets'
}

/** 归一化自定义分区列表：去重并按 SECTION_IDS 顺序排列（脏检查与持久化共用）。 */
export function normalizeBackupSections(sections: readonly SectionId[] | undefined): SectionId[] | undefined {
  if (sections === undefined) return undefined
  const set = new Set<SectionId>(sections)
  if (!set.has('sessions')) set.delete('attachments')
  return SECTION_IDS.filter((id) => set.has(id))
}

/** 默认推荐分区集合（用于打开自定义弹窗时的初始基线）。 */
export function defaultBackupSelectableSections(): SectionId[] {
  return [...DEFAULT_INCLUDED_SECTION_IDS]
}

/** 全部可选主分区列表（不含 secrets，且 attachments 挂在 sessions 下不作为独立主行）。 */
export function allBackupPrimarySectionIds(): SectionId[] {
  return DEFAULT_CATEGORIES
    .filter((c) => c.id !== 'attachments')
    .map((c) => c.id)
}

/**
 * 定时备份分区选择弹窗的分组目录（复用 EXPORT_GROUPS + DEFAULT_CATEGORIES，排除 attachments 主行）。
 * `attachments` 遵循规范挂在 `sessions` 行下作为子开关，不单独渲染成一行。
 */
export function backupScheduleSectionsCatalog(): {
  group: ExportGroup
  label: string
  categories: ExportCategory[]
}[] {
  return EXPORT_GROUPS
    .map((g) => ({
      group: g.id,
      label: g.label,
      categories: DEFAULT_CATEGORIES.filter((c) => c.group === g.id && c.id !== 'attachments'),
    }))
    .filter((g) => g.categories.length > 0)
}

/**
 * 切换定时备份分区勾选态（纯函数）：
 * - 取消 `sessions` 时自动移除 `attachments`（附件不得脱离会话单独存在）；
 * - 勾选 `attachments` 时要求 `sessions` 已在集合中（否则忽略）；
 * - 输出按 `SECTION_IDS` 顺序归一化。
 */
export function toggleBackupSection(
  current: readonly SectionId[],
  id: SectionId,
  checked: boolean,
): SectionId[] {
  if (!isSelectableBackupSection(id)) return normalizeBackupSections(current) ?? []
  const next = new Set<SectionId>(current)
  if (checked) {
    if (id === 'attachments' && !next.has('sessions')) return SECTION_IDS.filter((s) => next.has(s))
    next.add(id)
  } else {
    next.delete(id)
    if (id === 'sessions') next.delete('attachments')
  }
  return SECTION_IDS.filter((s) => next.has(s))
}

/** 两个分区配置是否等价（undefined 与具体数组不等；两个数组按归一化集合比较）。 */
export function backupSectionsEquals(
  a: readonly SectionId[] | undefined,
  b: readonly SectionId[] | undefined,
): boolean {
  if (a === undefined && b === undefined) return true
  if (a === undefined || b === undefined) return false
  const na = normalizeBackupSections(a) ?? []
  const nb = normalizeBackupSections(b) ?? []
  if (na.length !== nb.length) return false
  return na.every((id, i) => id === nb[i])
}

/** 归一化 includeItems：只保留在 sections 内的 pluginData/pluginAssets 非空去重排序集合。 */
export function normalizeBackupIncludeItems(
  items: BackupScheduleIncludeItems | undefined,
  sections: readonly SectionId[] | undefined,
): BackupScheduleIncludeItems | undefined {
  if (items === undefined || sections === undefined) return undefined
  const out: BackupScheduleIncludeItems = {}
  for (const key of BACKUP_TREE_ITEM_SECTIONS) {
    if (!sections.includes(key)) continue
    const arr = items[key]
    if (arr === undefined) continue
    const ids = [...new Set(arr.filter((x) => x.trim() !== ''))].sort()
    if (ids.length > 0) out[key] = ids
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** 两个 includeItems 是否等价（忽略数组顺序与空键）。 */
export function backupIncludeItemsEquals(
  a: BackupScheduleIncludeItems | undefined,
  b: BackupScheduleIncludeItems | undefined,
  sectionsA: readonly SectionId[] | undefined,
  sectionsB: readonly SectionId[] | undefined,
): boolean {
  const na = normalizeBackupIncludeItems(a, sectionsA)
  const nb = normalizeBackupIncludeItems(b, sectionsB)
  if (na === undefined && nb === undefined) return true
  if (na === undefined || nb === undefined) return false
  for (const key of BACKUP_TREE_ITEM_SECTIONS) {
    const xa = na[key]
    const xb = nb[key]
    if (xa === undefined && xb === undefined) continue
    if (xa === undefined || xb === undefined || xa.length !== xb.length) return false
    if (!xa.every((id, i) => id === xb[i])) return false
  }
  return true
}

/** 插件数据树形叶子节点（复用 selection-model.pluginTree 投影，保留声明 label / relPath / profile）。 */
export interface BackupAreaTreeLeaf {
  unitId: string
  /** 优先展示声明的 label；缺省回落 relPath / 原始 label */
  displayName: string
  /** 悬停路径/说明（home 相对路径或原始标签） */
  relPath: string
  /** 声明来源档案名（仅第三方 dsh.dataDirs 有） */
  profile?: string
  detail?: string
  sizeBytes: number
  state: 'present' | 'absent'
}

/** 插件数据树形分组节点（按插件包名或 unit.group 聚合）。 */
export interface BackupAreaTreeGroup {
  key: string
  label: string
  leaves: BackupAreaTreeLeaf[]
  /** 本组里磁盘上真实存在、可勾选的 unitId 列表 */
  presentIds: string[]
}

/**
 * 将 pluginData / pluginAssets 的 ExportUnit[] 结合 plugins 预览（relatedAreas）
 * 组织为「插件包名 → 区域叶子」树结构（直接复用导出页 `selection-model.pluginTree()`）。
 *
 * - 已安装插件的区域（内置来源如 ds-bot，或第三方 dsh.dataDirs 自述声明）：按插件归组并优先显示声明 `label`；
 * - 未归属任何已安装插件的磁盘单元（如内置 dsh-storages、已卸载插件残留）：保留在 ungrouped / group 中，绝不静默丢弃。
 */
export function buildBackupAreaTree(
  sec: BackupIncludeItemsSection,
  units: readonly ExportUnit[],
  pluginUnits: readonly ExportUnit[] = [],
): {
  groups: BackupAreaTreeGroup[]
  ungrouped: BackupAreaTreeLeaf[]
} {
  const secNode: SelectionSection = {
    section: sec,
    count: units.length,
    sizeBytes: units.reduce((acc, u) => acc + u.sizeBytes, 0),
    units: [...units],
    unitsUnread: false,
  }
  const nodes: SelectionSection[] = [secNode]
  if (pluginUnits.length > 0) {
    nodes.unshift({
      section: 'plugins',
      count: pluginUnits.length,
      sizeBytes: pluginUnits.reduce((acc, u) => acc + u.sizeBytes, 0),
      units: [...pluginUnits],
      unitsUnread: false,
    })
  }

  const tree = pluginTree(nodes)
  const groups: BackupAreaTreeGroup[] = []
  const claimedIds = new Set<string>()

  for (const entry of tree.entries) {
    const matched = entry.areas.filter((a) => a.section === sec)
    if (matched.length === 0) continue
    const leaves: BackupAreaTreeLeaf[] = matched.map((a) => {
      claimedIds.add(a.unitId)
      return {
        unitId: a.unitId,
        displayName: a.name ?? a.label,
        relPath: a.label,
        ...(a.source !== undefined ? { profile: a.source.profile } : {}),
        ...(a.detail !== undefined ? { detail: a.detail } : {}),
        sizeBytes: a.sizeBytes,
        state: a.state === 'present' ? 'present' : 'absent',
      }
    })
    const presentIds = leaves.filter((l) => l.state === 'present').map((l) => l.unitId)
    groups.push({ key: entry.name, label: entry.name, leaves, presentIds })
  }

  // 未被已安装插件认领的单元（例如 dsh-storages 或已卸载插件残留）：按 unit.group 归组或放 ungrouped
  const extraByGroup = new Map<string, BackupAreaTreeLeaf[]>()
  const ungrouped: BackupAreaTreeLeaf[] = []
  for (const u of units) {
    if (claimedIds.has(u.id)) continue
    const leaf: BackupAreaTreeLeaf = {
      unitId: u.id,
      displayName: u.label,
      relPath: u.label,
      ...(u.detail !== undefined ? { detail: u.detail } : {}),
      sizeBytes: u.sizeBytes,
      state: 'present',
    }
    const g = u.group?.trim()
    if (g === undefined || g === '') {
      ungrouped.push(leaf)
    } else {
      const bucket = extraByGroup.get(g)
      if (bucket === undefined) extraByGroup.set(g, [leaf])
      else bucket.push(leaf)
    }
  }
  for (const [label, leaves] of extraByGroup.entries()) {
    groups.push({
      key: `group:${label}`,
      label,
      leaves,
      presentIds: leaves.map((l) => l.unitId),
    })
  }
  return { groups, ungrouped }
}

/** 三态判定：某组/分区在当前勾选集合下的状态（checked / indeterminate / unchecked）。 */
export type BackupTreeCheckState = 'checked' | 'indeterminate' | 'unchecked'

/** 归入「插件」父树下的分区集合（其余同组分区如 self / extras 留在外层同级）。 */
export const PLUGIN_TREE_CHILD_SECTIONS: ReadonlySet<SectionId> = new Set([
  'plugins',
  'pluginFiles',
  'pluginData',
  'pluginAssets',
])

/** 汇总多个子节点三态为父节点三态：全选 → checked、全未选 → unchecked、其余 → indeterminate。 */
export function combineTreeCheckStates(states: readonly BackupTreeCheckState[]): BackupTreeCheckState {
  if (states.length === 0) return 'unchecked'
  if (states.every((s) => s === 'checked')) return 'checked'
  if (states.every((s) => s === 'unchecked')) return 'unchecked'
  return 'indeterminate'
}

/** 计算 pluginData / pluginAssets 分区行在树中的三态。 */
export function backupTreeSectionState(
  sec: BackupIncludeItemsSection,
  sections: readonly SectionId[],
  includeItems: BackupScheduleIncludeItems | undefined,
  loadedUnits: readonly ExportUnit[] | undefined,
): BackupTreeCheckState {
  if (!sections.includes(sec)) return 'unchecked'
  const picked = includeItems?.[sec]
  if (picked === undefined) return 'checked'
  if (picked.length === 0) return 'unchecked'
  if (loadedUnits !== undefined && loadedUnits.length > 0) {
    const pickedSet = new Set(picked)
    const hitCount = loadedUnits.filter((u) => pickedSet.has(u.id)).length
    if (hitCount === 0) return 'unchecked'
    if (hitCount === loadedUnits.length) return 'checked'
  }
  return 'indeterminate'
}

/** 计算单个区域叶子是否处于勾选态。 */
export function isBackupTreeUnitChecked(
  sec: BackupIncludeItemsSection,
  unitId: string,
  sections: readonly SectionId[],
  includeItems: BackupScheduleIncludeItems | undefined,
): boolean {
  if (!sections.includes(sec)) return false
  const picked = includeItems?.[sec]
  return picked === undefined ? true : picked.includes(unitId)
}

/** 计算来源分组节点的三态（基于其下全部磁盘存在的可选区域叶子）。 */
export function backupTreeGroupState(
  sec: BackupIncludeItemsSection,
  presentIds: readonly string[],
  sections: readonly SectionId[],
  includeItems: BackupScheduleIncludeItems | undefined,
): BackupTreeCheckState {
  if (presentIds.length === 0 || !sections.includes(sec)) return 'unchecked'
  const picked = includeItems?.[sec]
  if (picked === undefined) return 'checked'
  const pickedSet = new Set(picked)
  const hit = presentIds.filter((id) => pickedSet.has(id)).length
  if (hit === 0) return 'unchecked'
  if (hit === presentIds.length) return 'checked'
  return 'indeterminate'
}

/**
 * 在树中切换一个或多个区域叶子的勾选态（纯函数，处理未勾分区直接勾叶子、全选收敛为 undefined、全取消移出分区）。
 */
export function toggleBackupTreeUnits(
  sec: BackupIncludeItemsSection,
  targetIds: readonly string[],
  checked: boolean,
  allLoadedIds: readonly string[],
  sections: readonly SectionId[],
  includeItems: BackupScheduleIncludeItems | undefined,
): { sections: SectionId[]; includeItems: BackupScheduleIncludeItems | undefined } {
  const secSelected = sections.includes(sec)
  const currentPicked = includeItems?.[sec]
  const activeSet = new Set<string>(
    !secSelected
      ? []
      : currentPicked === undefined
        ? allLoadedIds
        : currentPicked,
  )
  for (const id of targetIds) {
    if (checked) activeSet.add(id)
    else activeSet.delete(id)
  }

  const nextItems: BackupScheduleIncludeItems = { ...(includeItems ?? {}) }
  let nextSections = [...sections]
  if (activeSet.size === 0) {
    nextSections = nextSections.filter((s) => s !== sec)
    delete nextItems[sec]
  } else {
    if (!nextSections.includes(sec)) nextSections = toggleBackupSection(nextSections, sec, true)
    const allCovered = allLoadedIds.length > 0 && allLoadedIds.every((id) => activeSet.has(id))
    if (allCovered) delete nextItems[sec]
    else nextItems[sec] = [...activeSet]
  }
  return {
    sections: SECTION_IDS.filter((s) => nextSections.includes(s)),
    includeItems: Object.keys(nextItems).length > 0 ? nextItems : undefined,
  }
}

/** 校验设置输入（host 侧保存路由与组件提交共用；接受 unknown 防御畸形/空 body）。 */
export function validateBackupScheduleDraft(
  draft: unknown,
): { ok: true; value: BackupScheduleDraft } | { ok: false; error: string } {
  if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, error: 'body must be an object with enabled (boolean) and interval' }
  }
  const d = draft as Record<string, unknown>
  if (typeof d['enabled'] !== 'boolean') {
    return { ok: false, error: 'enabled must be a boolean' }
  }
  if (!BACKUP_INTERVAL_OPTIONS.includes(d['interval'] as BackupInterval)) {
    return { ok: false, error: 'interval must be one of 6h/12h/24h/7d/custom' }
  }
  const interval = d['interval'] as BackupInterval
  const value: BackupScheduleDraft = { enabled: d['enabled'], interval }
  if (interval === 'custom') {
    const weekly = typeof d['customSchedule'] === 'object' && d['customSchedule'] !== null && !Array.isArray(d['customSchedule'])
      ? d['customSchedule'] as Record<string, unknown>
      : undefined
    const dayOfWeek = weekly?.['dayOfWeek']
    const hour = weekly?.['hour']
    const minute = weekly?.['minute']
    if (
      !Number.isInteger(dayOfWeek) || (dayOfWeek as number) < 0 || (dayOfWeek as number) > 6
      || !Number.isInteger(hour) || (hour as number) < 0 || (hour as number) > 23
      || !Number.isInteger(minute) || (minute as number) < 0 || (minute as number) > 59
    ) {
      return { ok: false, error: 'customSchedule must include dayOfWeek (0-6), hour (0-23), minute (0-59)' }
    }
    value.customSchedule = { dayOfWeek: dayOfWeek as number, hour: hour as number, minute: minute as number }
  }
  // m-retention：保留策略（可选；给了就必须合法——非法一律拒绝并给可读原因，不静默回退）
  if (d['retention'] !== undefined) {
    const parsedRetention = validateRetentionPolicy(d['retention'])
    if (!parsedRetention.ok) {
      return { ok: false, error: `retention invalid: ${parsedRetention.error}` }
    }
    value.retention = parsedRetention.value
  }
  // 自定义备份分区（可选；省略 = 默认推荐；给了就必须是非空合法数组，且禁 secrets / 孤立 attachments）
  if (d['sections'] !== undefined) {
    if (!Array.isArray(d['sections']) || d['sections'].length === 0) {
      return { ok: false, error: 'sections must be a non-empty array of valid section ids' }
    }
    const picked = new Set<SectionId>()
    for (const item of d['sections']) {
      if (item === 'secrets') {
        return { ok: false, error: 'secrets cannot be included in scheduled backups' }
      }
      if (!isSelectableBackupSection(item)) {
        return { ok: false, error: `unknown or unsupported backup section: ${String(item)}` }
      }
      picked.add(item)
    }
    if (picked.has('attachments') && !picked.has('sessions')) {
      return { ok: false, error: 'attachments requires sessions to be selected' }
    }
    value.sections = SECTION_IDS.filter((id) => picked.has(id))
  }
  // 勾选 sessions 时的会话数量上限（可选；仅 1..10000 整数合法）
  if (d['sessionsLimit'] !== undefined) {
    const limit = d['sessionsLimit']
    if (
      typeof limit !== 'number'
      || !Number.isInteger(limit)
      || limit < BACKUP_SESSIONS_LIMIT_MIN
      || limit > BACKUP_SESSIONS_LIMIT_MAX
    ) {
      return { ok: false, error: `sessionsLimit must be an integer between ${BACKUP_SESSIONS_LIMIT_MIN} and ${BACKUP_SESSIONS_LIMIT_MAX}` }
    }
    if (value.sections?.includes('sessions')) {
      value.sessionsLimit = limit
    }
  }
  // 插件数据分区的区域级白名单（可选；仅允许 pluginData / pluginAssets，每项必须为非空字符串数组）
  if (d['includeItems'] !== undefined) {
    const rawItems = d['includeItems']
    if (rawItems === null || typeof rawItems !== 'object' || Array.isArray(rawItems)) {
      return { ok: false, error: 'includeItems must be an object keyed by pluginData/pluginAssets' }
    }
    const itemsObj = rawItems as Record<string, unknown>
    const validated: BackupScheduleIncludeItems = {}
    for (const [k, v] of Object.entries(itemsObj)) {
      if (k !== 'pluginData' && k !== 'pluginAssets') {
        return { ok: false, error: `includeItems only supports pluginData/pluginAssets, got: ${k}` }
      }
      if (v === undefined) continue
      if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string' && x.trim() !== '')) {
        return { ok: false, error: `includeItems.${k} must be a non-empty array of unit ids` }
      }
      if (value.sections?.includes(k)) {
        validated[k] = [...new Set(v as string[])]
      }
    }
    if (Object.keys(validated).length > 0) value.includeItems = validated
  }
  return { ok: true, value }
}

/** m-retention：保留策略值域（UI 输入 min/max 直接用；与 validateRetentionPolicy 同源）。 */
export const RETENTION_FIELD_LIMITS = RETENTION_LIMITS

/** m-retention：策略字段顺序（UI 渲染顺序 = 由近及远：年龄档在最近一份之前）。 */
export const RETENTION_FIELDS: readonly (keyof RetentionPolicy)[] = ['keepDays', 'keepLast', 'keepMonthly', 'keepYearly']

/** m-retention：确保拿到完整策略（宿主未返回/字段缺失 → 缺省补齐；绝不产出 undefined 字段）。 */
export function normalizeRetentionPolicy(raw: Partial<RetentionPolicy> | undefined): RetentionPolicy {
  return {
    keepLast: raw?.keepLast ?? DEFAULT_RETENTION_POLICY.keepLast,
    keepMonthly: raw?.keepMonthly ?? DEFAULT_RETENTION_POLICY.keepMonthly,
    keepYearly: raw?.keepYearly ?? DEFAULT_RETENTION_POLICY.keepYearly,
    keepDays: raw?.keepDays ?? DEFAULT_RETENTION_POLICY.keepDays ?? 0,
  }
}

/** 保留策略相等判定（脏检查用；缺省补齐后再比，避免 undefined 与缺省值的伪差异）。 */
export function retentionPolicyEquals(a: RetentionPolicy | undefined, b: RetentionPolicy | undefined): boolean {
  const x = normalizeRetentionPolicy(a)
  const y = normalizeRetentionPolicy(b)
  return x.keepLast === y.keepLast && x.keepMonthly === y.keepMonthly && x.keepYearly === y.keepYearly
    && x.keepDays === y.keepDays
}

/** 上次运行状态 → Badge kind（success→ok / skipped→info / failed→error / 未知→info）。 */
export function backupRunBadgeKind(status: BackupRunStatus | undefined): 'info' | 'ok' | 'warn' | 'error' {
  switch (status) {
    case 'success': return 'ok'
    case 'failed': return 'error'
    case 'skipped': return 'info'
    default: return 'info'
  }
}

/** 判断草稿相对已保存配置是否有未保存修改（决定「保存设置」按钮可用性）。 */
export function backupDraftDirty(draft: BackupScheduleDraft, saved: BackupScheduleStatus | null): boolean {
  if (saved === null) return true
  if (draft.enabled !== saved.enabled || draft.interval !== saved.interval) return true
  // m-retention：保留策略参与脏判定（未保存的策略修改也要让「保存设置」可点）
  if (!retentionPolicyEquals(draft.retention, saved.retention)) return true
  // 自定义分区、区域白名单与会话数量上限参与脏判定
  if (!backupSectionsEquals(draft.sections, saved.sections)) return true
  if (!backupIncludeItemsEquals(draft.includeItems, saved.includeItems, draft.sections, saved.sections)) return true
  const draftLimit = draft.sections?.includes('sessions') ? draft.sessionsLimit : undefined
  const savedLimit = saved.sections?.includes('sessions') ? saved.sessionsLimit : undefined
  if (draftLimit !== savedLimit) return true
  if (draft.interval === 'custom') {
    const a = draft.customSchedule
    const b = saved.customSchedule
    if (a === undefined || b === undefined) return a !== b
    return a.dayOfWeek !== b.dayOfWeek || a.hour !== b.hour || a.minute !== b.minute
  }
  return false
}

/** 立即备份结果摘要（供 UI 展示；不含 secret）。 */
export function backupRunSummary(run: BackupRunResult): {
  status: BackupRunStatus
  zip: string | null
  sizeBytes: number | null
  skipReason: string | null
  error: string | null
} {
  return {
    status: run.status,
    zip: run.zip ?? null,
    sizeBytes: run.sizeBytes ?? null,
    skipReason: run.skipReason ?? null,
    error: run.error ?? null,
  }
}

/* ---------------- issue #43：立即备份结果的提示语义（不得假报成功） ---------------- */

/**
 * 宿主 BackupRunResult.skipReason 的结构化投影；未知 token 落 'other'（不静默当成功）。
 *
 * 锁相关四种分开：宿主按 lockSkipToken() 分档发 token（issue：locks 目录为空也说「锁被占用」）。
 * 'locked' 只表示「真被另一项活任务持有」，残留锁与 SAFE MODE 各有自己的处置方向。
 */
export type BackupSkipReason =
  | 'disabled'
  | 'running'
  | 'conflict'
  | 'locked'
  /** 残留锁（含心跳降级）：重试/重启都不会自愈，必须去事故恢复回收 */
  | 'lock-stale'
  /** 锁不可用（目录 IO/权限/未知状态）：稍后重试 */
  | 'lock-unavailable'
  /** SAFE MODE 阻断写入：锁目录通常是空的，处置入口是事故恢复 */
  | 'safe-mode'
  | 'other'

/** 立即备份结果 → 客户端提示通道（壳据 kind 选 toast，据 reason 选文案键）。 */
export type BackupRunOutcome =
  | { kind: 'ok' }
  | { kind: 'skipped'; reason: BackupSkipReason }
  | { kind: 'error'; message: string | null }

/**
 * issue #43：宿主 `/backup-schedule/run` 对 `skipped` / `failed` 也回 HTTP 200 + `ok:true`
 * （见 src/index.ts 的 backup-schedule/run 路由），所以**不能**用「有没有抛异常」判成败 ——
 * 那会把「定时备份未启用 → 一个备份文件都没产出」读成「备份完成」。
 *
 * 本函数只做语义投影（零文案）：success → ok；skipped → 结构化 reason（**未知 token 归一为 other**，
 * 绝不把机器 token 原样摆到用户面前——仓库既有纪律：用户可见文本里不留裸 token）；
 * 其余（含 failed 与未来新增 status）→ error，fail-safe 地绝不宣称成功。
 * `failed` 但宿主没给出可用错误文本（undefined / 空串 / 全空白）→ message 为 null，由壳层回退通用文案
 * （否则会渲染出「备份失败：」这种半截提示）。
 */
export function backupRunOutcome(run: BackupRunResult): BackupRunOutcome {
  switch (run.status) {
    case 'success':
      return { kind: 'ok' }
    case 'skipped': {
      switch (run.skipReason) {
        case 'disabled': return { kind: 'skipped', reason: 'disabled' }
        case 'running': return { kind: 'skipped', reason: 'running' }
        case 'conflict': return { kind: 'skipped', reason: 'conflict' }
        case 'mutation-locked': return { kind: 'skipped', reason: 'locked' }
        case 'mutation-lock-stale': return { kind: 'skipped', reason: 'lock-stale' }
        case 'mutation-lock-unavailable': return { kind: 'skipped', reason: 'lock-unavailable' }
        case 'mutation-safe-mode': return { kind: 'skipped', reason: 'safe-mode' }
        default: return { kind: 'skipped', reason: 'other' }
      }
    }
    default:
      return {
        kind: 'error',
        message: run.error !== undefined && run.error.trim() !== '' ? run.error : null,
      }
  }
}
