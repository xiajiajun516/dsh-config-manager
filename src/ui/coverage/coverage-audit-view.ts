/**
 * 覆盖面体检视图模型（S7；框架无关纯函数层，node 可测、零 DOM、零 fetch）。
 *
 * 输入 = 宿主 `POST /coverage-audit` 的 `AuditReport`（`src/schema/coverage-map.ts` 冻结类型），
 * 输出 = 界面要渲染的**字典键 + 判定**：组件只负责 `t(key)` 与摆放，判定全在这里。
 *
 * 为什么返回键而不是译文：同一份模型要服务 zh/en 两种界面，而语言必须在「取文案那一刻」解析
 * （AGENTS.md：不得装配期快照）。返回键让 S8 卡片直接 `t()`，语言切换时不必重建模型。
 *
 * 三条判定规则（都有单测钉住；界面每一句文案都必须能被它们逐句证明）：
 *  ① **没数据说「未知」，绝不说 0** —— 报告没给出某个数时 `known:false` / `count:null`；
 *     `0` 只表示「报告确实说这里是 0」。这是「两侧诚实」的最低要求：把 EACCES 或
 *     未扫描渲染成 0，用户会以为本机真的什么都没有。
 *  ② **三桶之外还有第四个 `dynamic`** —— 运行时才算得出归属的文件单列一格，
 *     绝不并进 `unknown`：「归属不明」和「运行时才决定」是两件事，混起来用户无法行动。
 *  ③ **报告级部分覆盖 ≠ 条目级部分覆盖** —— `partial:true`（整份报告没跑完）与
 *     `entries[].coverage:'partial'`（个别条目只做了一半）分开计数；
 *     `bucket==='covered'` 也不代表「已完整迁移」（§3d.9）。
 */
import type { CoverageBucket, CoverageEntry, SkipCode } from '../../schema/coverage-map.ts'
import type { UiT } from '../i18n/i18n.ts'

/** 字典键（`UiTextKey` 的窄别名：本文件不 import i18n 实现，只认「键」这个形状） */
type UiKey = Parameters<UiT>[0]

/** 单页缺省条目数（§3b：摘要行 ≤200，首页只回一段） */
export const DEFAULT_PAGE_LIMIT = 200
/** 单页硬上限（与宿主夹取口径一致；超出只影响「这一页多大」，不影响总数） */
export const MAX_PAGE_LIMIT = 200

/** 桶 → 字典键（穷尽 Record：`CoverageBucket` 新增一个值就编译不过） */
export const BUCKET_LABEL_KEYS: Record<CoverageBucket, UiKey> = {
  covered: 'coverageAudit.covered',
  skipped: 'coverageAudit.skipped',
  unknown: 'coverageAudit.unknown',
  dynamic: 'coverageAudit.dynamic',
}

/**
 * `SkipCode` → 字典键（13 个全枚举，穷尽 Record）。
 *
 * 界面**不得**渲染裸枚举（`too-large`、`nodeModules` 这类机器码对用户没有意义，
 * 且英文界面会透出中文场景里从未翻译过的缩写）。新增一个 SkipCode 时这里编译不过 ——
 * 那正是提醒：字典也要同步加键。
 */
export const SKIP_CODE_LABEL_KEYS: Record<SkipCode, UiKey> = {
  sensitive: 'coverageAudit.skip.sensitive',
  'too-large': 'coverageAudit.skip.tooLarge',
  budget: 'coverageAudit.skip.budget',
  unreadable: 'coverageAudit.skip.unreadable',
  symlink: 'coverageAudit.skip.symlink',
  nodeModules: 'coverageAudit.skip.nodeModules',
  otherProfile: 'coverageAudit.skip.otherProfile',
  cache: 'coverageAudit.skip.cache',
  log: 'coverageAudit.skip.log',
  tmp: 'coverageAudit.skip.tmp',
  dotGit: 'coverageAudit.skip.dotGit',
  envOverride: 'coverageAudit.skip.envOverride',
  sameContent: 'coverageAudit.skip.sameContent',
}

/** `SkipCode` 的稳定展示顺序（明细行按此序，不按对象键序 —— 键序会随插入位置漂） */
export const SKIP_CODE_ORDER: readonly SkipCode[] = [
  'sensitive',
  'too-large',
  'budget',
  'unreadable',
  'symlink',
  'nodeModules',
  'otherProfile',
  'cache',
  'log',
  'tmp',
  'dotGit',
  'envOverride',
  'sameContent',
]

/** 对比四桶（界面命名：新增 / 移除 / 变更 / 未变）→ 标题键 */
export type CompareBucket = 'added' | 'removed' | 'changed' | 'unchanged'

/** 四桶的稳定展示顺序（与 `CompareBucket` 联合顺序一致，但显式列出以免依赖拼写顺序） */
export const COMPARE_BUCKET_ORDER: readonly CompareBucket[] = ['added', 'removed', 'changed', 'unchanged']

/** 四桶 → 标题键（穷尽 Record） */
export const COMPARE_TITLE_KEYS: Record<CompareBucket, UiKey> = {
  added: 'coverageAudit.compare.added',
  removed: 'coverageAudit.compare.removed',
  changed: 'coverageAudit.compare.changed',
  unchanged: 'coverageAudit.compare.unchanged',
}

/* ---------------- 计数：区分「真 0」与「没扫到」 ---------------- */

/**
 * 一个计数 + 它是否可信。
 *
 * `known:false` 时 `count` 恒为 `null` —— 调用方拿不到数就**不能**写 0；
 * 界面按 `known` 选 `coverageAudit.unknown` 还是数字，这个选择不该由渲染层再猜一次。
 */
export interface CoverageCount {
  count: number | null
  known: boolean
}

const UNKNOWN_COUNT: CoverageCount = { count: null, known: false }

/** 把「可能缺失 / 可能非法」的原始数归一成 `CoverageCount` */
function countFrom(value: number | undefined | null): CoverageCount {
  if (value === undefined || value === null || !Number.isFinite(value)) return { ...UNKNOWN_COUNT }
  return { count: Math.max(0, Math.floor(value)), known: true }
}

/** 累加一组已知数；任一未知则整体未知（不拿 0 顶替缺失项） */
function sumCounts(values: readonly CoverageCount[]): CoverageCount {
  let total = 0
  for (const item of values) {
    if (!item.known || item.count === null) return { ...UNKNOWN_COUNT }
    total += item.count
  }
  return { count: total, known: true }
}

/* ---------------- 报告输入（比冻结类型宽松一档） ---------------- */

/**
 * 视图模型接受的报告形状。
 *
 * 刻意比 `AuditReport` 宽：S8 卡片可能先拿到**摘要**（`totals` + `buckets`，`entries` 尚未随页回来），
 * 也可能拿到空态（还没跑过）。宽一档让「缺字段」自然落进 `known:false`，而不是靠断言硬塞。
 * 完整的 `AuditReport` 结构化兼容本类型，无需转换。
 */
export interface AuditReportInput {
  partial?: boolean
  partialReason?: string
  totals?: {
    entries?: number
    bytes?: number
    unscanned?: readonly string[]
  }
  buckets?: Partial<Record<CoverageBucket, number>>
  entries?: readonly CoverageEntry[]
  /**
   * `entries` 是**全量**还是宿主按 `limit` 切出来的**一页**。
   *
   * 缺省 `'page'`：`POST /coverage-audit` 的 body 天生带 `offset`/`limit`，回来的 `entries` 就是切片。
   * 把缺省设成 `'full'` 会让「本页 3 个敏感文件」被界面说成「全机 3 个」—— 那正是「两侧诚实」
   * 要禁止的过度宣称。只有调用方确实拿到全量明细时才显式传 `'full'`。
   */
  entriesScope?: 'page' | 'full'
}

/* ---------------- 汇总：三桶 + dynamic + partial ---------------- */

export interface CoverageBucketRow {
  bucket: CoverageBucket
  labelKey: UiKey
  count: CoverageCount
}

export interface CoverageSummary {
  /** 报告是否可用：`not-run` = 还没跑过体检（与「跑过但零条目」是两件事） */
  state: 'not-run' | 'ready'
  titleKey: UiKey
  /** 三桶固定顺序：covered / skipped / unknown（卡头主计数） */
  buckets: CoverageBucketRow[]
  /** 第四个桶：运行时才算得出归属，单列，绝不并进 unknown */
  dynamic: CoverageBucketRow
  /** 条目总数（报告没给就是未知） */
  entries: CoverageCount
  /** 字节总数（报告没给就是未知） */
  bytes: CoverageCount
  /** 整份报告是否只跑了一部分（`partial:true`） */
  partial: boolean
  /** `partial` 的原因键：仅 `partial:true` 时非 null（`budget` → 专用文案，其余 → 通用文案） */
  partialReasonKey: UiKey | null
  /** 未扫描的目录（`totals.unscanned`）：空数组 = 确实扫全了 */
  unscanned: string[]
  /** 条目级部分覆盖（`entries[].coverage==='partial'`）的条数；明细没回来时未知 */
  partialEntries: CoverageCount
  /** 内容未校验（无哈希）的条数；明细没回来时未知 */
  contentUnverifiedEntries: CoverageCount
  /** 未归属任何分区的条目数（`sectionId` 缺省）；明细没回来时未知 */
  unownedEntries: CoverageCount
  /** 明细是否随报告一起回来（`entries` 字段存在 = true） */
  detailed: boolean
  /** 条目级计数的统计范围（决定界面是否必须加「仅当前页」限定语） */
  entriesScope: 'page' | 'full'
  /** 需要提示「上面这些条目级计数只覆盖当前页」时的键；`full` 或没有明细时为 null */
  scopeNoteKey: UiKey | null
  /**
   * 这份报告是否**不是完整事实**（任一条成立）：
   * 报告级 partial、有未扫描目录、有条目级部分覆盖、有内容未校验条目。
   * 界面据此决定是否常驻「本次体检不完整」的提示；`state==='not-run'` 时固定 false（空态的文案另走）。
   */
  incomplete: boolean
  /** 报告级不完整的原因键列表（按需渲染；空数组 = 没有要解释的） */
  notices: UiKey[]
}

/** 汇总整份报告（`null` / `undefined` = 还没跑过体检） */
export function buildCoverageSummary(report: AuditReportInput | null | undefined): CoverageSummary {
  const buckets: CoverageBucketRow[] = [
    { bucket: 'covered', labelKey: BUCKET_LABEL_KEYS.covered, count: countFrom(report?.buckets?.covered) },
    { bucket: 'skipped', labelKey: BUCKET_LABEL_KEYS.skipped, count: countFrom(report?.buckets?.skipped) },
    { bucket: 'unknown', labelKey: BUCKET_LABEL_KEYS.unknown, count: countFrom(report?.buckets?.unknown) },
  ]
  const dynamic: CoverageBucketRow = {
    bucket: 'dynamic',
    labelKey: BUCKET_LABEL_KEYS.dynamic,
    count: countFrom(report?.buckets?.dynamic),
  }

  const detailed = report?.entries !== undefined
  const entriesList = report?.entries
  const entriesScope: 'page' | 'full' = report?.entriesScope === 'full' ? 'full' : 'page'

  const partialEntries = detailed
    ? countFrom((entriesList ?? []).filter((entry) => entry.coverage === 'partial').length)
    : { ...UNKNOWN_COUNT }
  const contentUnverifiedEntries = detailed
    ? countFrom((entriesList ?? []).filter((entry) => entry.contentUnverified === true).length)
    : { ...UNKNOWN_COUNT }
  const unownedEntries = detailed
    ? countFrom((entriesList ?? []).filter((entry) => entry.sectionId === undefined).length)
    : { ...UNKNOWN_COUNT }

  const partial = report?.partial === true
  const unscanned = (report?.totals?.unscanned ?? []).slice()

  const notices: UiKey[] = []
  if (partial) notices.push('coverageAudit.partial')
  if (unscanned.length > 0) notices.push('coverageAudit.unscanned')
  if (partialEntries.known && (partialEntries.count ?? 0) > 0) notices.push('coverageAudit.partialEntries')
  if (contentUnverifiedEntries.known && (contentUnverifiedEntries.count ?? 0) > 0) {
    notices.push('coverageAudit.contentUnverified')
  }

  return {
    state: report === null || report === undefined ? 'not-run' : 'ready',
    titleKey: 'coverageAudit.title',
    buckets,
    dynamic,
    entries: countFrom(report?.totals?.entries),
    bytes: countFrom(report?.totals?.bytes),
    partial,
    partialReasonKey: !partial
      ? null
      : report?.partialReason === 'budget'
        ? 'coverageAudit.budget'
        : 'coverageAudit.partial',
    unscanned,
    partialEntries,
    contentUnverifiedEntries,
    unownedEntries,
    detailed,
    entriesScope,
    scopeNoteKey: detailed && entriesScope === 'page' ? 'coverageAudit.page.scopeNote' : null,
    incomplete: report !== null && report !== undefined && notices.length > 0,
    notices,
  }
}

/** 三桶合计（卡头「共 N 条」用；任一桶未知则整体未知） */
export function totalOfThreeBuckets(summary: CoverageSummary): CoverageCount {
  return sumCounts(summary.buckets.map((row) => row.count))
}

/**
 * 卡头**主计数**：只数 `covered`。
 *
 * 为什么不是 `totalOfThreeBuckets()`：那个和是「体检扫过多少」（covered+skipped+unknown
 * = 1284+96+0 = 1380），而稿 `.p-metric-v` 写的是 **1,284 = 已覆盖**，「已跳过 96 /
 * 运行时归属 42」放在说明行里。两个数在稿里是分开的，求和会把 96 顶到主数字上。
 */
export function coverageHeadlineCount(summary: CoverageSummary): CoverageCount {
  const covered = summary.buckets.find((row) => row.bucket === 'covered')
  return covered === undefined ? { ...UNKNOWN_COUNT } : covered.count
}

/* ---------------- 分页：只描述「该请求哪一段」，不发请求 ---------------- */

export interface CoveragePageInput {
  /** 续取偏移（缺省 0） */
  offset?: number
  /** 单页上限（缺省 `DEFAULT_PAGE_LIMIT`，夹到 `[1, MAX_PAGE_LIMIT]`） */
  limit?: number
  /** 总条数（来自 `totals.entries`；未知时传 0 并让调用方显示空态） */
  total: number
}

export interface CoveragePageSlice {
  /** 夹取后的偏移（= 本页第一条的 0-based 下标） */
  offset: number
  /** 夹取后的单页上限 */
  limit: number
  total: number
  /** 本页实际条数（`min(limit, total-offset)`，下限 0） */
  size: number
  /** 本页第一条的 1-based 序号（空页 = 0） */
  firstIndex: number
  /** 本页最后一条的 1-based 序号（空页 = 0） */
  lastIndex: number
  /** 当前页码（1-based；空表固定 1） */
  page: number
  /** 总页数（空表 = 0） */
  pageCount: number
  hasPrev: boolean
  hasNext: boolean
  /** 调用方给的 limit 被夹过（非正 / 超上限 / 非有限） */
  limitClamped: boolean
  /** 调用方给的 offset 被夹过（负数 / 超过 total） */
  offsetClamped: boolean
  /** 范围文案键：有行 → `coverageAudit.page.range`；空页 → `coverageAudit.page.empty` */
  rangeKey: UiKey
  /** `rangeKey` 的插值参数（空页时 `from`/`to` 均为 0） */
  rangeParams: { from: number; to: number; total: number }
}

/** 把任意输入夹成非负整数（非有限 / 缺省一律回落 fallback） */
function toInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.floor(value)
}

/**
 * 计算分页切片。
 *
 * 边界一律**夹取而不是抛错**：分页参数来自用户操作（点「下一页」到底、手改 URL），
 * 让它抛异常只会把界面卡在错误横幅上；夹取后 `limitClamped`/`offsetClamped` 如实回传，
 * 调用方想提示「已到末尾」也有据可依。
 */
export function computePageSlice(input: CoveragePageInput): CoveragePageSlice {
  const total = Math.max(0, toInt(input.total, 0))
  const rawLimit = toInt(input.limit, DEFAULT_PAGE_LIMIT)
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, rawLimit))
  const limitClamped = limit !== rawLimit
  const rawOffset = toInt(input.offset, 0)
  const offset = Math.min(total, Math.max(0, rawOffset))
  const offsetClamped = offset !== rawOffset

  const size = Math.max(0, Math.min(limit, total - offset))
  const pageCount = total === 0 ? 0 : Math.ceil(total / limit)
  // offset === total 时（续页到底）落在「末尾之后」：报最后一页而不是 pageCount+1，避免出现不存在的页码。
  const page = total === 0 ? 1 : size === 0 ? pageCount : Math.floor(offset / limit) + 1
  const firstIndex = size > 0 ? offset + 1 : 0
  const lastIndex = size > 0 ? offset + size : 0

  return {
    offset,
    limit,
    total,
    size,
    firstIndex,
    lastIndex,
    page,
    pageCount,
    hasPrev: offset > 0 && total > 0,
    hasNext: offset + size < total,
    limitClamped,
    offsetClamped,
    rangeKey: size > 0 ? 'coverageAudit.page.range' : 'coverageAudit.page.empty',
    rangeParams: { from: firstIndex, to: lastIndex, total },
  }
}

/* ---------------- 跳过原因：SkipCode 聚合（不渲染裸枚举） ---------------- */

export interface CoverageSkipRow {
  code: SkipCode
  labelKey: UiKey
  count: CoverageCount
}

export interface CoverageSkipSummary {
  /** 出现的跳过原因（按条数降序，同数按 `SKIP_CODE_ORDER`；明细缺失时是 13 行全未知） */
  rows: CoverageSkipRow[]
  /** `bucket==='skipped'` 却没有 `skipCode` 的条数（宿主不该产，但按数据如实呈现） */
  unattributed: CoverageCount
  /** 明细是否可用（`entries` 字段存在 = true）；false 时 `rows` 全为未知计数 */
  detailed: boolean
  /**
   * 统计范围：`page` = 只统计了回传的这一页（`POST /coverage-audit` 的默认情形），
   * `full` = 调用方确实拿到了全量明细。界面按它决定标题是否带「仅当前页」。
   */
  scope: 'page' | 'full'
  titleKey: UiKey
}

/** 按稳定顺序构造「全未知」的 13 行（报告没带明细时用） */
function unknownSkipRows(): CoverageSkipRow[] {
  return SKIP_CODE_ORDER.map((code) => ({ code, labelKey: SKIP_CODE_LABEL_KEYS[code], count: { ...UNKNOWN_COUNT } }))
}

/**
 * 聚合跳过原因。
 *
 * `entries === undefined`（明细没回来）→ 13 行全 `known:false`：界面显示「未知」而不是「0 个敏感文件」。
 * `entries === []`（确实没有条目）→ 空数组：那才是真的「没有跳过项」。
 *
 * `opts.scope` 缺省 `'page'`：宿主回的 `entries` 是按 `offset`/`limit` 切的，把一页的计数
 * 说成全量就是过度宣称。只有调用方真拿到全量时才传 `'full'`。
 */
export function summarizeSkips(
  entries: readonly CoverageEntry[] | undefined,
  opts: { scope?: 'page' | 'full' } = {},
): CoverageSkipSummary {
  const scope: 'page' | 'full' = opts.scope === 'full' ? 'full' : 'page'
  if (entries === undefined) {
    return {
      rows: unknownSkipRows(),
      unattributed: { ...UNKNOWN_COUNT },
      detailed: false,
      scope,
      // 明细缺失时计数全是未知，标题带「仅当前页」只会多一层噪音。
      titleKey: 'coverageAudit.group.skips',
    }
  }

  const counts = new Map<SkipCode, number>()
  let unattributed = 0
  for (const entry of entries) {
    if (entry.bucket !== 'skipped') continue
    if (entry.skipCode === undefined) {
      unattributed += 1
      continue
    }
    counts.set(entry.skipCode, (counts.get(entry.skipCode) ?? 0) + 1)
  }

  const rows: CoverageSkipRow[] = []
  for (const code of SKIP_CODE_ORDER) {
    const count = counts.get(code)
    if (count === undefined) continue
    rows.push({ code, labelKey: SKIP_CODE_LABEL_KEYS[code], count: countFrom(count) })
  }
  rows.sort((a, b) => (b.count.count ?? 0) - (a.count.count ?? 0))

  return {
    rows,
    unattributed: countFrom(unattributed),
    detailed: true,
    scope,
    titleKey: scope === 'full' ? 'coverageAudit.group.skips' : 'coverageAudit.group.skipsPage',
  }
}

/* ---------------- 条目明细行（按页切片） ---------------- */

export interface CoverageEntryRow {
  relPath: string
  bucket: CoverageBucket
  /** 桶 → 字典键（不渲染裸枚举） */
  bucketKey: UiKey
  /** 跳过原因键（仅 `bucket==='skipped'` 且有 `skipCode`）；其余为 null */
  skipKey: UiKey | null
  /** 归属分区 id（`null` = 未归属；**只作 React key / 去重**，绝不当文案渲染） */
  sectionId: string | null
  /** 条目级部分覆盖 */
  partial: boolean
  /** 内容未校验（无哈希） */
  unverified: boolean
  /** 字节数（缺省 = null，界面显示为空而不是 0） */
  sizeBytes: number | null
}

/**
 * 取当前页的条目行。
 *
 * **必须分清 `entries` 是哪一种**：
 * - `entriesScope: 'page'`（缺省）：宿主已经按 `offset`/`limit` 切好了，`entries[0]` 就是本页第一条
 *   ⇒ 从 0 切。`POST /coverage-audit` 就是这个形状（`AUDIT_PAGE_LIMIT_DEFAULT` 直接进 SQL/循环）。
 * - `entriesScope: 'full'`：`entries` 是全量明细 ⇒ 按 `slice.offset` 绝对切。
 *
 * 把「已经是本页」当全量再按绝对 offset 切一次，会在第 2 页起返回空数组 —— 那是最容易被误读成
 * 「这一页没有条目」的假空态，所以缺省按宿主真实形状（`'page'`）来。
 *
 * `undefined` → 空数组：「明细没回来」由 `summarizeSkips(...).detailed === false` 表达。
 */
export function buildEntryRows(
  entries: readonly CoverageEntry[] | undefined,
  slice: CoveragePageSlice,
  opts: { entriesScope?: 'page' | 'full' } = {},
): CoverageEntryRow[] {
  if (entries === undefined) return []
  const full = opts.entriesScope === 'full'
  const start = full ? Math.min(slice.offset, entries.length) : 0
  const end = full ? Math.min(start + slice.size, entries.length) : Math.min(slice.size, entries.length)
  const rows: CoverageEntryRow[] = []
  for (let index = start; index < end; index += 1) {
    const entry = entries[index]
    if (entry === undefined) continue
    rows.push({
      relPath: entry.relPath,
      bucket: entry.bucket,
      bucketKey: BUCKET_LABEL_KEYS[entry.bucket],
      skipKey:
        entry.bucket === 'skipped' && entry.skipCode !== undefined
          ? SKIP_CODE_LABEL_KEYS[entry.skipCode]
          : null,
      sectionId: entry.sectionId ?? null,
      partial: entry.coverage === 'partial',
      unverified: entry.contentUnverified === true,
      sizeBytes: entry.sizeBytes ?? null,
    })
  }
  return rows
}

/* ---------------- 对比：四桶 + 无哈希单列 ---------------- */

/** 对比输入里的一条（只保留判定需要的最小事实） */
export interface CompareEntryInput {
  relPath: string
  sizeBytes?: number
  mtimeMs?: number
  /** 内容哈希；缺失 = 无法判定内容是否相同 ⇒ 必须进 `unknowns` 组 */
  hash?: string
  /** 上游已标记「内容未校验」 */
  contentUnverified?: boolean
}

/**
 * 对比结果的**宽松**输入。
 *
 * 为什么同时接受两套命名：计划 §3c/§3d 的四桶叫 `added/missing/resized/changed`，
 * 而界面口径（本任务）叫 `added/removed/changed/unchanged`。两套在语义上可对齐
 * （`missing → removed`、`resized → changed` 且带体积变化标记），因此这里两种都收，
 * 归一后只暴露一套 —— S6 产 `missing/resized` 还是 S5 产 `removed/changed` 都不用改视图模型。
 */
export interface CompareDraft {
  added?: readonly CompareEntryInput[]
  /** 计划命名（= `removed` 的别名） */
  missing?: readonly CompareEntryInput[]
  removed?: readonly CompareEntryInput[]
  changed?: readonly CompareEntryInput[]
  /** 计划命名（= `changed` 的别名，带 `sizeChanged` 标记） */
  resized?: readonly CompareEntryInput[]
  unchanged?: readonly CompareEntryInput[]
  /** 无哈希：单列一组，绝不混进四桶（混进去就等于宣称「内容相同/不同」） */
  unknowns?: readonly CompareEntryInput[]
}

export interface CompareRow {
  relPath: string
  /** 体积变化（仅 `changed` 桶内可能为 true：来自 `resized` 别名） */
  sizeChanged: boolean
  /** 内容未校验（无哈希或上游标记） */
  unverified: boolean
}

export interface CompareGroup {
  bucket: CompareBucket
  titleKey: UiKey
  rows: CompareRow[]
  count: CoverageCount
  /** 该桶为空（界面据此折叠或显示空行；与「没对比数据」不同，后者 `count.known===false`） */
  empty: boolean
}

export interface CompareUnknownGroup {
  titleKey: UiKey
  rows: CompareRow[]
  count: CoverageCount
}

export interface CoverageCompareView {
  titleKey: UiKey
  /** 四桶固定顺序：added / removed / changed / unchanged */
  groups: CompareGroup[]
  /** 无哈希组（绝不并进四桶） */
  unknowns: CompareUnknownGroup
  /** 差异条数（added + removed + changed）；`null` = 没有对比数据（既不是「没差异」也不是 0） */
  differences: number | null
  /** 有对比数据且差异为 0（可以放心说「没有差异」） */
  clean: boolean
  /** 存在无法判定项（unknowns 或任一行 unverified） */
  unverifiable: boolean
  /** 无差异时的空态键；有差异或没数据时为 null */
  emptyKey: UiKey | null
}

/** 把一条输入归一成行（哈希缺失 = 未校验） */
function toCompareRow(input: CompareEntryInput, sizeChanged: boolean): CompareRow {
  return {
    relPath: input.relPath,
    sizeChanged,
    unverified: input.contentUnverified === true || input.hash === undefined || input.hash === '',
  }
}

/** 合并同桶内的重复 relPath（先出现的保留，`sizeChanged`/`unverified` 取或） */
function dedupeRows(rows: readonly CompareRow[]): CompareRow[] {
  const seen = new Map<string, CompareRow>()
  for (const row of rows) {
    const existing = seen.get(row.relPath)
    if (existing === undefined) {
      seen.set(row.relPath, { ...row })
      continue
    }
    existing.sizeChanged = existing.sizeChanged || row.sizeChanged
    existing.unverified = existing.unverified || row.unverified
  }
  return [...seen.values()]
}

function groupOf(bucket: CompareBucket, rows: readonly CompareRow[], known: boolean): CompareGroup {
  const merged = dedupeRows(rows)
  return {
    bucket,
    titleKey: COMPARE_TITLE_KEYS[bucket],
    rows: merged,
    count: known ? countFrom(merged.length) : { ...UNKNOWN_COUNT },
    empty: known && merged.length === 0,
  }
}

/**
 * 构造对比视图。
 *
 * `null` / `undefined` = 还没做过对比：四桶与 `unknowns` 的计数全部 `known:false`，
 * `differences` 为 `null`，`clean` 为 false —— 界面说「未知」，绝不说「没有差异」。
 */
export function buildCompareView(draft: CompareDraft | null | undefined): CoverageCompareView {
  if (draft === null || draft === undefined) {
    return {
      titleKey: 'coverageAudit.compare.title',
      groups: COMPARE_BUCKET_ORDER.map((bucket) => groupOf(bucket, [], false)),
      unknowns: { titleKey: 'coverageAudit.compare.unknowns', rows: [], count: { ...UNKNOWN_COUNT } },
      differences: null,
      clean: false,
      unverifiable: false,
      emptyKey: null,
    }
  }

  const added = (draft.added ?? []).map((entry) => toCompareRow(entry, false))
  const removed = [...(draft.removed ?? []), ...(draft.missing ?? [])].map((entry) => toCompareRow(entry, false))
  // 行序 = 输入序（changed 在前、resized 别名在后）：不额外排序，避免静默改写上游的相关性顺序。
  const changed = [
    ...(draft.changed ?? []).map((entry) => toCompareRow(entry, false)),
    ...(draft.resized ?? []).map((entry) => toCompareRow(entry, true)),
  ]
  const unchanged = (draft.unchanged ?? []).map((entry) => toCompareRow(entry, false))
  const unknownRows = dedupeRows((draft.unknowns ?? []).map((entry) => toCompareRow(entry, false)))

  const groups = [
    groupOf('added', added, true),
    groupOf('removed', removed, true),
    groupOf('changed', changed, true),
    groupOf('unchanged', unchanged, true),
  ]

  const differences = (groups[0]?.count.count ?? 0) + (groups[1]?.count.count ?? 0) + (groups[2]?.count.count ?? 0)
  const anyUnverified = groups.some((group) => group.rows.some((row) => row.unverified))
  const unverifiable = unknownRows.length > 0 || anyUnverified

  return {
    titleKey: 'coverageAudit.compare.title',
    groups,
    unknowns: {
      titleKey: 'coverageAudit.compare.unknowns',
      rows: unknownRows,
      count: countFrom(unknownRows.length),
    },
    differences,
    // 「零差异」只有在**每一条都比过内容**时才能说：有未校验项时差异数可能被低估。
    clean: differences === 0 && !unverifiable,
    unverifiable,
    emptyKey: differences === 0 && !unverifiable ? 'coverageAudit.compare.empty' : null,
  }
}
