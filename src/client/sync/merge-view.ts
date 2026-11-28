/**
 * 远程合并裁决（T-ui-merge）—— **纯渲染/裁决模型**。
 *
 * 为什么单独一个文件：仓库纪律要求「React 无组件框架 ⇒ 逻辑提炼到可 node 测的纯函数」，
 * 组件（MergePreviewView.tsx）只做装配。本文件只依赖三个**客户端安全**的纯模块
 * （`security/redaction.ts` 的 redact、`ui/report.ts` 的 formatBytes、`sync-locales.ts` 的键类型）：
 * 既能直接在 node:test 里跑，也不会把宿主 node 模块带进浏览器 bundle。
 *
 * 契约来源（两条新路由，见 src/routes/sync.ts）：
 *   POST /sync/merge-preview → MergePreviewResponse（只读三方合并预览）
 *   POST /sync/apply-merge   → MergeApplyResponse  （按逐项裁决执行）
 *
 * **裁决粒度 = 分区 id**（Lead 2026-10-18 冻结，不做 'id::path' 复合 id）：
 *   resolutions: Array<{ id: SectionId; action: 'keepLocal' | 'useRemote' | 'useMerged' }>
 *   - 'useMerged' 只对引擎回传 decision === 'merge' 的分区有效；conflict 分区**不渲染该按钮**（不是禁用态）；
 *   - 界面**不再发送 'skip'**（2026-10-21 用户裁决：跳过既不是解决、又与「什么都不点」等价，
 *     徒增一个会让人误以为已处理的按钮）。需要留到下次的分区**根本不出现在请求体里**：
 *     引擎对未点名的分区按自己的结论应用（skip → 不动；conflict → 进 pendingConflicts），
 *     所以「不在 resolutions 里」天然等于「本次不动、下次还出现」，语义比跳过的 skip 更诚实。
 *   冲突明细行只做展示（path + reason + 三列预览），动作按钮挂在分区行上。
 */
import { redact } from '../../security/redaction.ts'
import { formatBytes } from '../../ui/report.ts'
import type { SyncKey } from './sync-locales.ts'
import type { MergeApplyResponse, MergePreviewCompanionCounts, MergePreviewResponse, MergePreviewSection } from './sync-api.ts'

/** 分区级合并决策（与 src/sync/merge.ts 的 MergeDecision + 'conflict' 同口径）。 */
export type MergeDecision = 'useRemote' | 'keepLocal' | 'merge' | 'skip' | 'conflict'

/**
 * 单条裁决动作（**是 /sync/apply-merge 的 body.resolutions[].action 的子集**）。
 *
 * 宿主契约仍接受 'skip'，但界面已不产生它 —— 见文件头「界面不再发送 skip」。
 */
export type MergeResolutionAction = 'keepLocal' | 'useRemote' | 'useMerged'

/** 徽章色调（对齐 common/ui.tsx 的 BadgeKind，避免为纯函数引入 .tsx 类型）。 */
export type MergeTone = 'ok' | 'info' | 'warn' | 'error'

/** 三列预览的截断长度（界面是 564px 画布里的三列，超长内容只会挤爆单元格）。 */
export const MERGE_PREVIEW_MAX_CHARS = 160

/** 决策 → 字典键（**禁止渲染裸枚举**：界面一律走这三个映射函数）。 */
const DECISION_KEY: Record<MergeDecision, SyncKey> = {
  useRemote: 'merge.decision.useRemote',
  keepLocal: 'merge.decision.keepLocal',
  merge: 'merge.decision.merge',
  skip: 'merge.decision.skip',
  conflict: 'merge.decision.conflict',
}

const DECISION_TONE: Record<MergeDecision, MergeTone> = {
  useRemote: 'info',
  keepLocal: 'info',
  merge: 'ok',
  skip: 'info',
  conflict: 'warn',
}

/** 冲突成因 → 字典键（缺省/未知一律按 both-modified 措辞，不渲染原值）。 */
const REASON_KEY: Record<string, SyncKey> = {
  'both-modified': 'merge.reason.bothModified',
  'modify-delete': 'merge.reason.modifyDelete',
  'delete-modify': 'merge.reason.deleteModify',
  'no-ancestor': 'merge.reason.noAncestor',
  'binary': 'merge.reason.binary',
  'format': 'merge.reason.format',
  'array': 'merge.reason.array',
  'section': 'merge.reason.section',
}

/**
 * 归一化分区决策：宿主回传的字符串可能是未来版本的新值，未知值一律按
 * **需要用户裁决**（conflict）处理 —— fail-closed，绝不把未知状态静默当「无变化」。
 */
export function normalizeDecision(value: unknown): MergeDecision {
  if (value === 'useRemote' || value === 'keepLocal' || value === 'merge' || value === 'skip' || value === 'conflict') return value
  return 'conflict'
}

/** 决策字典键。 */
export function mergeDecisionKey(decision: unknown): SyncKey {
  return DECISION_KEY[normalizeDecision(decision)]
}

/** 决策色调。 */
export function mergeDecisionTone(decision: unknown): MergeTone {
  return DECISION_TONE[normalizeDecision(decision)]
}

/** 冲突成因字典键（未知值 → both-modified 措辞）。 */
export function mergeReasonKey(reason: unknown): SyncKey {
  const key = typeof reason === 'string' ? REASON_KEY[reason] : undefined
  return key ?? 'merge.reason.bothModified'
}

/** 冲突位置类型字典键（key / file）。 */
export function mergeKindKey(kind: unknown): SyncKey {
  return kind === 'file' ? 'merge.kind.file' : 'merge.kind.key'
}

/**
 * 预览文本：先过 redact（仓库铁律：展示文本渲染前必须再脱敏一次），再截断。
 * 引擎已做过一次 redact + 2 KiB 截断，这里是**渲染侧**的第二次保险。
 */
export function truncatePreview(value: unknown, max: number = MERGE_PREVIEW_MAX_CHARS): string {
  if (value === undefined || value === null) return ''
  const text = redact(typeof value === 'string' ? value : String(value))
  return text.length <= max ? text : text.slice(0, max) + '…'
}

/** 单条冲突的渲染行（**只读展示**：动作按钮在分区行上）。 */
export interface MergeConflictRow {
  path: string
  kindKey: SyncKey
  reasonKey: SyncKey
  localPreview: string
  remotePreview: string
  ancestorPreview: string
}

/** 单个分区的渲染行。 */
export interface MergeSectionRow {
  id: string
  decision: MergeDecision
  decisionKey: SyncKey
  tone: MergeTone
  /** 该分区是否需要用户裁决（decision === 'conflict'） */
  needsDecision: boolean
  conflictCount: number
  /** 自动合并并入的变更点数量（无统计 = null） */
  autoMerged: number | null
  /** 是否存在可用的自动合并结果（**只有 decision === 'merge' 才算**，Lead 冻结口径） */
  canUseMerged: boolean
  conflicts: MergeConflictRow[]
  /** 裁决单 id = 分区 id（分区级裁决，无复合 id） */
  resolutionId: string
  /**
   * 副行文本（挂在 sessions 行下面的一句话，用来承载**不单独出行的伴随分区**信息）。
   *
   * 为什么是一个字符串字段：计划 D7 冻结「伴随分区（内容寻址分区）非冲突时不出独立可勾行，
   * 信息挂 sessions 行副行」，而组件不许知道哪个分区是伴随分区 —— 语义全在本文件的纯函数里，
   * 组件只 `{row.subline}` 原样渲染。源码守卫 `merge-attachments-rowguard.test.ts` 钉住这点。
   */
  subline?: string
  /** 行徽章文本（待裁决的伴随分区在 sessions 行上的可见标记；'' / 缺省 = 无徽章） */
  mark?: string
}

/**
 * 分区是否存在可用的自动合并结果。
 *
 * **冻结判据**：只有引擎回传 decision === 'merge' 的分区有 merged 载荷；
 * conflict 分区一律 false —— 界面据此禁用「采用自动合并」并给出原因，
 * 而不是让用户点了才发现无效。
 */
function sectionCanUseMerged(decision: MergeDecision): boolean {
  return decision === 'merge'
}

/* ------------------------------------------------------------------ *
 * 伴随分区（内容寻址分区）的确认面
 * ------------------------------------------------------------------ */

/**
 * 伴随分区的分区 id —— 权威在 `src/sync/companion-sections.ts` 的 `CONTENT_ADDRESSED_SECTIONS`。
 *
 * 客户端**不** import 那份值：它经 `../adapters/session-units.ts` 间接拉宿主侧模块，进浏览器
 * bundle 就破了「`src/client/**` 只碰零依赖模块」。这里镜像一个字符串 id，镜像错了由
 * `merge-attachments-rowguard.test.ts` 的行守卫当场抓住（行数/副行断言会全红）。
 */
export const COMPANION_SECTION_ID = 'attachments'

/** 伴随分区的宿主分区（内容寻址分区只能随 sessions 入包 —— 见 companion-sections.ts 的 withCompanions）。 */
const COMPANION_PARENT_ID = 'sessions'

/**
 * 引擎（applyMerge 无裁决分支）的三分流，客户端侧镜像。
 *
 * 为什么客户端要自己算一遍：`/sync/merge-preview` 只回 `sections` + `summary`，不回
 * `autoApply / skipped / pendingConflicts` 这三个数组，而确认面必须知道「这个分区本轮会被写 /
 * 不会被写 / 还要人裁决」。三个集合**互斥且穷尽**：
 *   decision === 'skip'                     → skipped
 *   decision === 'conflict' 或没有 merged    → pendingConflicts
 *   其余（useRemote / keepLocal / merge）    → autoApply
 * 「有没有 merged 载荷」在 wire 上看不见（宿主只投影 decision），但 `src/sync/merge.ts` 的
 * 内容寻址分支保证：conflict / skip ⇔ 无 merged，useRemote / keepLocal / merge ⇔ 有 merged。
 * 所以按 decision 判定与引擎逐条等价；不认识的 decision 由 `normalizeDecision` fail-closed
 * 归到 conflict（进待裁决，不会被当成「会写入」）。
 */
export interface MergePlanSplit {
  /** 本轮合并计划里的分区 id（宿主顺序） */
  sections: string[]
  /** 无需裁决即写入的分区 id */
  autoApply: string[]
  /** 本轮不会写任何东西的分区 id（两侧同字节 / 合并结果与本地一致） */
  skipped: string[]
  /** 待裁决的分区 id */
  pendingConflicts: string[]
}

/** 预览 → 引擎同构三分流。 */
export function mergePlanSplit(preview: Pick<MergePreviewResponse, 'sections'> | null | undefined): MergePlanSplit {
  const split: MergePlanSplit = { sections: [], autoApply: [], skipped: [], pendingConflicts: [] }
  for (const section of preview?.sections ?? []) {
    const decision = normalizeDecision(section.decision)
    split.sections.push(section.id)
    if (decision === 'skip') split.skipped.push(section.id)
    else if (decision === 'conflict') split.pendingConflicts.push(section.id)
    else split.autoApply.push(section.id)
  }
  return split
}

/** 伴随分区的对象计数（宿主回传才有；缺省 = 未知 ⇒ 只说状态、不编数字）。 */
export type CompanionCounts = MergePreviewCompanionCounts

/**
 * 伴随分区的确认态。
 *
 * - `write`  ：本轮会写（在 autoApply 里）；
 * - `idle`   ：本轮无写入（在 skipped 里：两侧同字节 / 合并结果与本地一致）；
 * - `absent` ：本轮计划里根本没有它（两侧都没这个分区）；
 * - `pending`：待裁决（在 pendingConflicts 里）。
 */
export type CompanionConfirmState = 'write' | 'idle' | 'absent' | 'pending'

/** 确认面渲染模型：**全部文案与可见性只由 `companionConfirm` 判定**，组件不再写 if。 */
export interface CompanionConfirm {
  state: CompanionConfirmState
  /** sessions 行副行文本（'' = 不显示副行） */
  subline: string
  /** sessions 行徽章文本（'' = 无徽章） */
  mark: string
  /** 摘要区的可见标记（'' = 不显示；目前只有「待裁决」需要摘要级标记） */
  banner: string
  /** 是否要在分区列表里留一条**独立可裁决行**（只有 pending 为 true） */
  needsDecisionRow: boolean
}

/** 取文案的最小接口（本地声明，纯函数不依赖 .tsx 侧的 Translate 类型；参数型只能逆变收窄）。 */
export type MergeText = (key: SyncKey, params?: Record<string, string | number>) => string

/**
 * 从预览里取伴随分区的对象计数。宿主未回传 / 形状不合法 ⇒ `undefined`（界面只说状态）。
 *
 * 为什么允许 `undefined`：`mergePreviewSectionView` 目前只投影 id/decision/autoMerged/
 * conflictCount/conflicts，不投影对象计数（引擎侧算得出、wire 上还没有）。界面宁可少说一句
 * 「随所选会话写入 N 个」，也不拿 `autoMerged`（变更点数）冒充对象数 —— 两者口径不同。
 */
export function companionCountsOf(
  preview: Pick<MergePreviewResponse, 'sections'> | null | undefined,
): CompanionCounts | undefined {
  const section = (preview?.sections ?? []).find((s) => s.id === COMPANION_SECTION_ID)
  const counts = section?.companionCounts
  if (counts === undefined) return undefined
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  if (!ok(counts.selected) || !ok(counts.union)) return undefined
  return counts
}

/**
 * 伴随分区的 write 副行：**两句分开报数**（计划 D7）。
 *
 * 「随所选会话写入 N 个」+「并集带入对端 M 个（不被本机会话引用）」——
 * M 只在 >0 时出现（对端并集为空时说「带入 0 个」纯噪音），N + M 才是一次写的对象总数。
 * 计数缺失时只报状态（`merge.companion.write`），绝不编数字。
 */
function companionWriteSubline(counts: CompanionCounts | undefined, t: MergeText): string {
  if (counts === undefined) return t('merge.companion.write')
  const parts = [t('merge.companion.writeSelected', { n: String(counts.selected) })]
  if (counts.union > 0) parts.push(t('merge.companion.writeUnion', { m: String(counts.union) }))
  const dropped = counts.dropped
  if (typeof dropped === 'number' && dropped > 0) parts.push(t('merge.companion.writeDropped', { d: String(dropped) }))
  const size = counts.sizeBytes
  if (typeof size === 'number' && size > 0) parts.push(t('merge.companion.writeSize', { size: formatBytes(size) }))
  return parts.join(t('common.labelSeparator'))
}

/**
 * **三态判定的唯一实现**（计划 D7 / A16-③）：分流 + 计数 → 确认面文案与可见性。
 *
 * 所有「要不要单独出行 / 副行说什么 / 摘要要不要标记」都必须经过这里；组件里再写一遍 if
 * 就等于第二个事实源，两边迟早互相矛盾。四档里 `absent` 只在「本轮计划没有这个分区」时出现，
 * 它与 `idle`（在计划里、但本轮不写）必须分开说：一个是「没参与」，一个是「参与但无需写入」。
 */
export function companionConfirm(input: {
  split: Pick<MergePlanSplit, 'sections' | 'autoApply' | 'skipped' | 'pendingConflicts'>
  counts?: CompanionCounts | undefined
  t: MergeText
}): CompanionConfirm {
  const { split, counts, t } = input
  const id = COMPANION_SECTION_ID
  const silent = { subline: '', mark: '', banner: '', needsDecisionRow: false } as const
  if (!split.sections.includes(id)) return { ...silent, state: 'absent', subline: t('merge.companion.absent') }
  if (split.pendingConflicts.includes(id)) {
    // 待裁决：**不**把裁决藏进 sessions 副行（藏进去等于不让用户裁决）——独立出行，
    // 同时给 sessions 行一个徽章、给摘要区一条横幅，三处指向同一行。
    const mark = t('merge.companion.pending')
    return { state: 'pending', subline: '', mark, banner: mark, needsDecisionRow: true }
  }
  if (split.skipped.includes(id)) return { ...silent, state: 'idle', subline: t('merge.companion.idle') }
  if (split.autoApply.includes(id)) return { ...silent, state: 'write', subline: companionWriteSubline(counts, t) }
  // mergePlanSplit 是穷尽映射，走到这里只可能是空 sections（已被上面 absent 拦掉）
  return { ...silent, state: 'absent', subline: t('merge.companion.absent') }
}

/** 渲染行的可选输入（缺 t = 不产出文案，行内其它字段与以前完全一致）。 */
export interface MergeSectionRowOptions {
  /** 文案取用；不传则不出副行/徽章（纯几何镜像仍可用） */
  t?: MergeText
  /** 伴随分区对象计数；缺省回落到预览自带的 `companionCounts` */
  companionCounts?: CompanionCounts | undefined
}

/**
 * 全量行（**含**非冲突的伴随分区行）—— 计数 / 批量裁决 / 「能不能执行」判据用，**不用于渲染**。
 *
 * 为什么不共用渲染入口：把非冲突的伴随分区从可勾行里拿掉之后，若连同这三个函数也拿掉，
 * 批量「全部采用本机 / 远端」就不覆盖它了（名不副实），`applicable` 也会少算一个真会落盘的分区。
 */
function allSectionRows(preview: Pick<MergePreviewResponse, 'sections'> | null | undefined): MergeSectionRow[] {
  const sections = preview?.sections ?? []
  return sections.map((section: MergePreviewSection) => {
    const decision = normalizeDecision(section.decision)
    const conflicts = (section.conflicts ?? []).map((c) => ({
      path: c.path,
      kindKey: mergeKindKey(c.kind),
      reasonKey: mergeReasonKey(c.reason),
      localPreview: truncatePreview(c.localPreview),
      remotePreview: truncatePreview(c.remotePreview),
      ancestorPreview: truncatePreview(c.ancestorPreview),
    }))
    return {
      id: section.id,
      decision,
      decisionKey: DECISION_KEY[decision],
      tone: DECISION_TONE[decision],
      needsDecision: decision === 'conflict',
      conflictCount: typeof section.conflictCount === 'number' ? section.conflictCount : conflicts.length,
      autoMerged: typeof section.autoMerged === 'number' ? section.autoMerged : null,
      canUseMerged: sectionCanUseMerged(decision),
      conflicts,
      resolutionId: section.id,
    }
  })
}

/**
 * 分区列表 → **渲染行**（含冲突行）。sections 为 host 回传原样，顺序保持不变。
 *
 * 伴随分区（内容寻址分区）的可见性（计划 D7）：
 * - 非冲突 ⇒ **不出独立可勾行**，信息挂在 sessions 行的 `subline` / `mark` 上（组件只渲染字段）；
 * - 冲突   ⇒ 必须留一条独立可裁决行，否则用户没有地方裁决它。
 * 过滤只依据分流结果（不传 t 也生效），所以「行里没有它」是稳定的；只有文案取决于 t。
 *
 * 唯一例外（信息不可丢的兜底）：计划里**没有 sessions 行**可挂时（异本快照里只有伴随分区，
 * 或对照组被剔除）非冲突也留独立行 —— 挂不上又不出行，用户就既看不到「本轮写几个」也不知道
 * 有东西会写；而隐藏它还会让列表显示空态却仍可点「执行合并」，比多一行更难理解。
 */
export function mergeSectionRows(
  preview: Pick<MergePreviewResponse, 'sections'> | null | undefined,
  opts: MergeSectionRowOptions = {},
): MergeSectionRow[] {
  const split = mergePlanSplit(preview)
  const all = allSectionRows(preview)
  const hasParent = all.some((row) => row.id === COMPANION_PARENT_ID)
  const companionVisible = split.pendingConflicts.includes(COMPANION_SECTION_ID) || !hasParent
  const rows = all.filter((row) => row.id !== COMPANION_SECTION_ID || companionVisible)
  const { t } = opts
  if (t === undefined) return rows
  const confirm = companionConfirm({ split, counts: opts.companionCounts ?? companionCountsOf(preview), t })
  if (confirm.subline === '' && confirm.mark === '') return rows
  // 正常的挂点 = sessions 行；没有 sessions 行时挂到它自己那一行上（否则文案无处显示）
  const hostId = hasParent ? COMPANION_PARENT_ID : COMPANION_SECTION_ID
  return rows.map((row) => {
    if (row.id !== hostId) return row
    return {
      ...row,
      ...(confirm.subline === '' ? {} : { subline: confirm.subline }),
      ...(confirm.mark === '' ? {} : { mark: confirm.mark }),
    }
  })
}

/** 摘要项（可自动应用 / 待裁决 / 冲突 / 无变化）。 */
export interface MergeSummaryItem {
  labelKey: SyncKey
  value: number
  tone: MergeTone
}

/** 摘要 → 界面项（缺字段按 0，绝不显示 undefined）。 */
export function mergeSummaryItems(preview: MergePreviewResponse | null | undefined): MergeSummaryItem[] {
  const s = preview?.summary
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return [
    { labelKey: 'merge.summary.auto', value: num(s?.auto), tone: 'ok' },
    { labelKey: 'merge.summary.review', value: num(s?.review), tone: 'warn' },
    { labelKey: 'merge.summary.conflicts', value: num(s?.conflicts), tone: 'warn' },
    { labelKey: 'merge.summary.skipped', value: num(s?.skipped), tone: 'info' },
  ]
}

/** 裁决草稿：分区 id → 动作（缺省 = 未裁决）。 */
export type MergeResolutionDraft = Record<string, MergeResolutionAction>

/**
 * 初始草稿：**空**（用户什么都不点时请求体里没有任何分区）。
 *
 * 保守缺省依然成立，但不再靠「预置 skip」实现：引擎对未点名的分区按自己的结论处理 ——
 * 无变化的 skip 分区不会写、冲突分区进 pendingConflicts（下次同步还在）。所以空草稿
 * 与「全部预置 skip」在**写入结果**上完全一致，只是少了一个让人以为「已经处理过」的动作。
 */
export function initialResolutionDraft(_preview?: Pick<MergePreviewResponse, 'sections'> | null): MergeResolutionDraft {
  return {}
}

/** 设置**分区级**裁决（分区 id 就是裁决单 id）。 */
export function setSectionAction(draft: MergeResolutionDraft, sectionId: string, action: MergeResolutionAction): MergeResolutionDraft {
  return { ...draft, [sectionId]: action }
}

/**
 * 批量类型。
 *
 * - keepLocal / useRemote / useMerged：给分区写显式动作；
 * - leavePending（原「仅处理无冲突项」）：把**需要裁决的分区从草稿里删掉**，
 *   即「这些留到下次同步」，本次只应用其余分区。
 */
export type MergeBulkAction = MergeResolutionAction | 'leavePending'

export function applyBulkResolution(
  preview: Pick<MergePreviewResponse, 'sections'> | null | undefined,
  draft: MergeResolutionDraft,
  bulk: MergeBulkAction,
): MergeResolutionDraft {
  let next: MergeResolutionDraft = { ...draft }
  // 批量「全部…」覆盖**全量**分区（含不出行的伴随分区）：否则按钮写着「全部」却漏掉一个真会落盘的分区
  for (const row of allSectionRows(preview)) {
    if (bulk === 'leavePending') {
      // 需要裁决的分区**移出草稿**（不是写 skip）：不进请求体 = 本次不应用、下次仍出现
      if (row.needsDecision) {
        const rest = { ...next }
        delete rest[row.id]
        next = rest
      }
      continue
    }
    if (bulk === 'useMerged') {
      // 冻结口径：只有 decision === 'merge' 的分区有 merged 载荷，其余不因批量操作被改写
      if (!row.canUseMerged) continue
      next = setSectionAction(next, row.id, 'useMerged')
      continue
    }
    // keepLocal / useRemote：批量语义就是「所有分区都按这一侧」，覆盖含自动决策在内的全部分区
    next = setSectionAction(next, row.id, bulk)
  }
  return next
}

/** 裁决 → 请求体（排序保证同输入同请求，便于日志与测试比对）。 */
export function buildMergeResolutions(draft: MergeResolutionDraft): Array<{ id: string; action: MergeResolutionAction }> {
  return Object.entries(draft)
    .map(([id, action]) => ({ id, action }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** 裁决计数（执行前确认摘要用）。 */
export interface MergeDecisionCounts {
  /** 需要裁决的分区数（decision === 'conflict'） */
  needsDecision: number
  /** 已给出显式裁决的待裁决分区数 */
  decided: number
  /** 尚未裁决、本次会留给下次的分区数 */
  undecided: number
  /** 待裁决分区里的冲突条目总数 */
  conflictItems: number
  /** 本次**会被应用**的分区数（有变化且不需裁决，**或**已裁决且裁决会写盘 —— issue #106） */
  applicable: number
}

/** 统计草稿覆盖面：把「已裁决 / 待裁决 / 本次会应用几个」讲清楚。 */
export function mergeDecisionCounts(
  preview: Pick<MergePreviewResponse, 'sections'> | null | undefined,
  draft: MergeResolutionDraft,
): MergeDecisionCounts {
  let needsDecision = 0
  let decided = 0
  let conflictItems = 0
  let applicable = 0
  // 数字按**全量**分区算：不出行的伴随分区照样会落盘，少算一个就成了谎报
  for (const row of allSectionRows(preview)) {
    const action = draft[row.resolutionId]
    if (!row.needsDecision) {
      // 无变化的分区不会有任何写入；其余（自动应用 / 显式结论）都会落盘
      // 例外：批量「全部采用本机 / 远端」会给 skip 分区也写草稿，此时它同样会落盘
      if (row.decision !== 'skip' || decisionWillApply(row, action)) applicable++
      continue
    }
    needsDecision++
    conflictItems += row.conflicts.length > 0 ? row.conflicts.length : row.conflictCount
    if (action !== undefined) {
      decided++
      // 已裁决且裁决会写盘 → 本次真的会应用它（issue #106：否则「0 可自动应用 + 全冲突」时数字永远是 0）
      if (decisionWillApply(row, action)) applicable++
    }
  }
  return { needsDecision, decided, undecided: needsDecision - decided, conflictItems, applicable }
}

/**
 * 单条裁决是否**真的会写盘**（issue #106）。
 *
 * - useMerged：只有存在可用自动合并结果（decision === 'merge'）时才有内容可写；
 * - useRemote / keepLocal：都会写盘，选哪侧不影响「会写」这件事。
 * 注：wire 类型另含 'skip'（`sync-api.ts` 的 MergeResolutionActionWire），它由批量「留待下次」
 * 使用、引擎侧归 pendingConflicts 不写盘；本类型不含 skip，故这里无需分支。
 */
export function decisionWillApply(row: MergeSectionRow, action: MergeResolutionAction | undefined): boolean {
  if (action === undefined) return false
  if (action === 'useMerged') return row.canUseMerged
  return true
}

/**
 * 本次是否存在**可应用的分区**（决定「执行合并」主按钮是否可用）。
 *
 * 判据 = 预览自身会写的分区 **或** 已裁决且裁决会写盘的分区（issue #106）：
 * 引擎对未点名的分区按自己的结论应用（skip 不动、conflict 进 pendingConflicts），
 * 但只要用户已经逐条裁决了冲突，这次执行就真的会写东西 —— 只看预览会让
 * 「0 可自动应用 + 全是冲突」的合并**永久禁用**，裁决完也点不动。
 */
export function hasApplicableSections(
  preview: Pick<MergePreviewResponse, 'sections'> | null | undefined,
  draft: MergeResolutionDraft = {},
): boolean {
  return allSectionRows(preview).some((row) => (
    row.needsDecision
      ? decisionWillApply(row, draft[row.resolutionId])
      : row.decision !== 'skip' || decisionWillApply(row, draft[row.resolutionId])
  ))
}

/** 合并执行结果 → 渲染视图。 */
export interface MergeResultView {
  ok: boolean
  applied: string[]
  /**
   * 引擎跳过项（审计 AUD-D1-1）：与宿主 `ApplyReport.skipped` 同形（对象数组），
   * 保留 `.length` 语义供「跳过 N 项」使用；不再用只留字符串的归一（那会把对象滤空）。
   */
  skipped: { itemId: string; adapter: string; sectionId?: string }[]
  warnings: string[]
  restoreId: string | null
  rolledBack: boolean
  /** 整体回滚是否完整（null = 旧宿主未回传，不得当成「完整」） */
  rollbackFull: boolean | null
  pendingConflicts: string[]
  failedCount: number
  ineffectiveCount: number
  /** 执行后**仍有**待裁决冲突分区（下次同步仍会出现） */
  hasPendingConflicts: boolean
}

/** 结果归一化（字段缺失按 0 / 空数组处理，绝不显示 undefined）。 */
export function mergeResultView(result: MergeApplyResponse | null | undefined): MergeResultView | null {
  if (result === null || result === undefined) return null
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  // 审计 AUD-D1-1：跳过项是**对象**（宿主 `SkippedApplyItem`），不能走 list() 的字符串筛选
  // （那会把每条都滤掉 ⇒ 「跳过 N 项」恒 0）。只接受形状够用的对象，缺字段的丢弃、不抛错。
  const skippedItems = (v: unknown): { itemId: string; adapter: string; sectionId?: string }[] => {
    if (!Array.isArray(v)) return []
    const out: { itemId: string; adapter: string; sectionId?: string }[] = []
    for (const item of v) {
      if (typeof item !== 'object' || item === null) continue
      const { itemId, adapter, sectionId } = item as { itemId?: unknown; adapter?: unknown; sectionId?: unknown }
      if (typeof itemId !== 'string' || itemId === '' || typeof adapter !== 'string') continue
      out.push({ itemId, adapter, ...(typeof sectionId === 'string' ? { sectionId } : {}) })
    }
    return out
  }
  const pending = list(result.pendingConflicts)
  return {
    ok: result.ok === true,
    applied: list(result.applied),
    skipped: skippedItems(result.skipped),
    warnings: list(result.warnings),
    restoreId: typeof result.restoreId === 'string' && result.restoreId !== '' ? result.restoreId : null,
    rolledBack: result.rolledBack === true,
    rollbackFull: result.rollbackFull === undefined ? null : result.rollbackFull === true,
    pendingConflicts: pending,
    failedCount: Array.isArray(result.failed) ? result.failed.length : 0,
    ineffectiveCount: Array.isArray(result.ineffective) ? result.ineffective.length : 0,
    hasPendingConflicts: pending.length > 0,
  }
}

/**
 * 是否可按「有基线」走三方裁决：**只有 boolean true 算**（缺省 undefined / 旧宿主 / 非法值一律 false）。
 * 单一判据来源 —— decideSyncEntry 与 sync-entry 的编排共用它，避免两处判据漂移。
 */
export function hasMergeBaseline(value: unknown): boolean {
  return value === true
}

/**
 * 一键同步入口分派（方案 A）。**纯函数、无副作用**，判据冻结：
 *   - hasBaseline 非 true（未知 / 缺省 / 旧宿主）→ 'fallback'（走老导入确认路径）；
 *   - 预览缺失 / ok !== true → 'fallback'（新入口绝不挡住老路径）；
 *   - 无分区，或**全部分区 decision === 'skip'** → 'upToDate'（远端与本地一致，不必同步）；
 *   - 其余 → 'merge'（打开裁决视图；调用方复用已取到的 preview，绝不二次请求）。
 */
export function decideSyncEntry(
  hasBaseline: unknown,
  preview: Pick<MergePreviewResponse, 'ok' | 'sections'> | null | undefined,
): 'fallback' | 'merge' | 'upToDate' {
  if (!hasMergeBaseline(hasBaseline)) return 'fallback'
  if (preview === null || preview === undefined || preview.ok !== true) return 'fallback'
  const sections = preview.sections ?? []
  if (sections.length === 0) return 'upToDate'
  return sections.every((s) => normalizeDecision(s.decision) === 'skip') ? 'upToDate' : 'merge'
}

/** 无共同基准时的降级提示是否需要显示（只读判断，不猜）。 */
export function needsNoAncestorNotice(preview: MergePreviewResponse | null | undefined): boolean {
  return preview !== null && preview !== undefined && preview.hasAncestor === false
}
