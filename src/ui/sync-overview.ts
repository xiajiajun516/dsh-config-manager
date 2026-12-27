/**
 * 同步页**概览带与页头状态**的纯模型（框架无关、node 可测）。
 *
 * 为什么单独一个模块：这一屏最危险的错误不是「样式难看」，而是**把读不出说成没差异**。
 * 页头那句副标题（「已是最新」/「N 个待推」/「读不出」）与概览四格数字，
 * 一旦被写进 JSX，就没有任何断言能钉住「读不出时不许说已是最新」——
 * 而那正是用户据以决定「要不要按推送」的那句话。
 *
 * 三条口径（与数据面一致，不自作聪明）：
 *  1. **四格只出四类**：`local-only` / `remote-only` / `conflict` / `unknown`。
 *     `both`（两侧一模一样）不出格 —— 它恒是「不用管」的那一堆，占一格的唯一效果是把注意力从需要动的东西上移开。
 *     `new` 不出格：数据面今天没有生产者（`diff-source.ts` 注释自证），出一格恒 0 的数字是在编造一类事实。
 *  2. **`pending` 只等于 `local-only`**：冲突与无法判定都**不并进**待推数。
 *     冲突要先裁决才能上行，无法判定是「判不了」——把三者相加会得到一个「12 个待推」，
 *     而其中 1 个点了推送只会报错、1 个根本不该推。
 *  3. **`upToDate` 只在引擎真的查过且 total 为 0 时成立**。读不出（`available:false`）/
 *     请求失败 / 形状不符，一律**不许**落到「已是最新」—— 那是最贵的一句假话。
 */
import type { SectionId } from '../schema/types.ts'
import { jsonPathOf, SECTION_IDS } from '../schema/section-registry.ts'
import type { SyncV2Result, SyncV2UnavailableReason } from './sync-v2/availability.ts'
import type { SyncV2DiffView } from './sync-v2/read-models.ts'

/** 概览格的四个维度（顺序即展示顺序：本机 → 远端 → 冲突 → 判不了）。 */
export const SYNC_OVERVIEW_TILES = ['local-only', 'remote-only', 'conflict', 'unknown'] as const

/** 概览格 id（是数据面的类名，不另立一套词汇）。 */
export type SyncOverviewTileId = (typeof SYNC_OVERVIEW_TILES)[number]

/** 一格：维度 + 真实计数。 */
export interface SyncOverviewTile {
  readonly id: SyncOverviewTileId
  readonly count: number
}

/**
 * 输入：差异请求的**四段结论**（与 `SyncDiffFetch` 同构，但本模块不依赖 `src/client`）。
 *
 * 为什么把「请求失败」与「形状不符」也建模进来：这两段的下一步处置不同
 * （重试 / 查宿主版本与代理），合成一句「读不出」等于替宿主背错锅。
 */
export type SyncOverviewInput =
  | { readonly stage: 'idle' }
  | { readonly stage: 'loading' }
  | { readonly stage: 'ready'; readonly answer: SyncV2Result<SyncV2DiffView> }
  | { readonly stage: 'request-failed'; readonly detail: string }
  | { readonly stage: 'shape-mismatch'; readonly status: number }

/** 概览带要渲染的东西：五支互斥（`disabled` 不是「没有差异」，是「没有可比对象」）。 */
export type SyncOverview =
  | { readonly kind: 'disabled' }
  | { readonly kind: 'loading' }
  | {
    readonly kind: 'ready'
    readonly tiles: readonly SyncOverviewTile[]
    /** 宿主给的差异对象总数（不重算，见 `ui/sync-diff.ts` 同一条口径）。 */
    readonly total: number
    /** 待推数 = `local-only`（冲突 / 无法判定都不并入，见文件头口径 2）。 */
    readonly pending: number
    /**
     * 这份数字来自缓存、fresh 重验还在路上（`SyncV2DiffView.cacheAgeMs` 存在）。
     * 它允许先画出四格，但**不许**据此说「已是最新 / N 个待推」——那两句话必须等重验回来。
     */
    readonly stale?: boolean
  }
  | { readonly kind: 'unavailable'; readonly reason: SyncV2UnavailableReason; readonly detail?: string }
  | { readonly kind: 'request-failed'; readonly detail: string }
  | { readonly kind: 'shape-mismatch'; readonly status: number }

/**
 * 输入 → 概览。`enabled === false`（未配置任何通道）时恒 `disabled`：
 * 没有可比对象就没有概览，不出四格 0 —— 四个 0 会被读成「一切正常，只是没有差异」。
 */
export function syncOverviewOf(input: SyncOverviewInput, enabled: boolean): SyncOverview {
  if (!enabled) return { kind: 'disabled' }
  switch (input.stage) {
    case 'idle':
    case 'loading':
      return { kind: 'loading' }
    case 'request-failed':
      return { kind: 'request-failed', detail: input.detail }
    case 'shape-mismatch':
      return { kind: 'shape-mismatch', status: input.status }
    case 'ready': {
      const { answer } = input
      if (!answer.available) {
        return answer.detail === undefined
          ? { kind: 'unavailable', reason: answer.reason }
          : { kind: 'unavailable', reason: answer.reason, detail: answer.detail }
      }
      const view = answer.data
      const tiles = SYNC_OVERVIEW_TILES.map((id: SyncOverviewTileId) => ({ id, count: view.byClass[id] }))
      return {
        kind: 'ready',
        tiles,
        total: view.total,
        pending: view.byClass['local-only'],
        ...(view.cacheAgeMs === undefined ? {} : { stale: true }),
      }
    }
  }
}

/** 页头副标题的状态（五支，优先级见 `syncHeadline`）。 */export type SyncHeadline =
  | { readonly kind: 'busy' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'pending'; readonly n: number }
  | { readonly kind: 'upToDate' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'lastSync'; readonly at: string }
  | { readonly kind: 'idle' }

/** 页头副标题的输入（全部来自已有事实，不新取请求）。 */
export interface SyncHeadlineInput {
  /** 一轮同步在飞（`state.busy === 'sync'`）。 */
  readonly busy: boolean
  /** 当前通道自动同步的上次运行结论（`autosyncByChannel[ch].lastRunStatus`）。 */
  readonly lastRunStatus?: string
  /** 概览（决定 pending / upToDate / unavailable 三支）。 */
  readonly overview: SyncOverview
  /** `status.lastSyncAt`；`''` 或缺失 = 从未同步。 */
  readonly lastSyncAt?: string
}

/**
 * 页头副标题。优先级固定为：
 * **在飞 → 上次失败 → 有东西待推 → 引擎查过且全一致 → 读不出 → 上次同步时间 → 空**。
 *
 * 为什么「读不出」排在「上次同步时间」之前：时间是一句**与此刻无关**的事实，
 * 它不回答「现在能不能推」。而概览读不出时，用户最需要知道的就是这一点。
 * 同理「读不出」不许落进 `upToDate` —— 见文件头口径 3。
 */
export function syncHeadline(input: SyncHeadlineInput): SyncHeadline {
  if (input.busy) return { kind: 'busy' }
  const { overview } = input
  // 当前差异 fresh 且干净（total=0、pending=0）：概览已经确认「已是最新、无待处理」，
  // 上一轮自动同步的失败（手动推送成功不会更新 lastRun）不能再把页面标题压成 failed。
  if (isFreshCleanOverview(overview)) return { kind: 'upToDate' }
  if (input.lastRunStatus === 'failed') return { kind: 'failed' }
  // 缓存里的旧数字只是「先画出来」：fresh 重验之前不许把 stale 的 0 说成「已是最新」，
  // 也不许把 stale 的 N 说成「N 个待推」（那两句话是用户按推送/不推的依据）。
  if (overview.kind === 'ready' && overview.stale !== true) {
    if (overview.pending > 0) return { kind: 'pending', n: overview.pending }
    if (overview.total === 0) return { kind: 'upToDate' }
  }
  if (
    overview.kind === 'unavailable'
    || overview.kind === 'request-failed'
    || overview.kind === 'shape-mismatch'
  ) {
    return { kind: 'unavailable' }
  }
  const at = input.lastSyncAt
  if (at !== undefined && at !== '') return { kind: 'lastSync', at }
  return { kind: 'idle' }
}

/**
 * 当前概览是否为「fresh 且干净」：`kind==='ready'`、非缓存（`stale !== true`）、
 * `total === 0` 且 `pending === 0`。页面级失败横幅/失败标题仅在此状态下被抑制；
 * unavailable / request-failed / shape-mismatch / stale / 有 pending / disabled / idle 一律不抑制。
 */
export function isFreshCleanOverview(overview: SyncOverview): boolean {
  return overview.kind === 'ready'
    && overview.stale !== true
    && overview.total === 0
    && overview.pending === 0
}

/* ------------------------------------------------------------ 页面级提示条 */

/**
 * 一条页面级提示（SY-08）。
 *
 * 只有两类：**等人裁决的冲突**与**上次失败**。前者是「同步没坏，但需要你选」，
 * 后者是「这一轮没成」。两者可以同时存在，顺序固定为冲突在前（先给"可以处理"的，
 * 再给"发生了什么"的）。
 */
export type SyncPageAlert =
  | { readonly kind: 'conflict'; readonly n: number; readonly since: string }
  | { readonly kind: 'failure'; readonly reason: string }

/** 提示条的输入（两个都是 `status` 上的只读事实，不是估算）。 */
export interface SyncPageAlertInput {
  /** `status.pendingMerge`；`sections` 是分区数（≤ 分区总数，不可能为负）。 */
  readonly pendingMerge: { readonly sections: number; readonly since: string } | null
  /** 上次失败原因（已过 `redact`）；`null` = 没有失败，或失败但没有可读原因。 */
  readonly lastFailure: string | null
  /**
   * 当前概览事实。可选（旧调用不传时保持既有语义）；仅当它是 fresh clean 时抑制失败条，
   * 其它概览（unavailable/stale/pending/disabled/idle…）都保留失败展示。
   */
  readonly overview?: SyncOverview
}

/**
 * 输入 → 要渲染的提示条（0–2 条）。
 *
 * 三条判据：
 *  - `sections <= 0` 不出冲突条：0 个分区待裁决是「没事」，不是「0 项待处理」；
 *  - 原因为 `null` 或空串不出失败条：一条没有原因的「同步失败」只会让人去猜；
 *  - `sections` 取整（宿主偶有把数组长度写成浮点的情况）：只影响展示，不改事实。
 */
export function syncPageAlerts(input: SyncPageAlertInput): SyncPageAlert[] {
  const alerts: SyncPageAlert[] = []
  const pending = input.pendingMerge
  if (pending !== null && pending.sections > 0) {
    alerts.push({ kind: 'conflict', n: Math.floor(pending.sections), since: pending.since })
  }
  const reason = input.lastFailure
  const suppressed = input.overview !== undefined && isFreshCleanOverview(input.overview)
  if (!suppressed && reason !== null && reason.trim() !== '') alerts.push({ kind: 'failure', reason })
  return alerts
}

/* ------------------------------------------------------ Sync v2 推送预览投影 */

const AGENT_INSTRUCTION_PATHS = new Set<string>(['AGENTS.md', 'CLAUDE.md'])
const HOME_ROOT_SECTIONS = new Set<SectionId>(['pluginData', 'pluginFiles', 'pluginAssets', 'customData'])
/** 文件类分区的 home 相对目录前缀（与 `src/core/backup.ts` 的 `FILE_BASES` 一致，零 Node 依赖）。 */
const V2_FILE_SECTION_BASES: ReadonlyArray<readonly [SectionId, string]> = [
  ['skills', 'skills'],
  ['agentPresets', '.agent-presets'],
  ['sessions', 'sessions'],
  ['attachments', 'attachments'],
  ['self', 'dsh-config-manager'],
]

/** 纯前端版对象路径 → 分区映射（与后端 `pathBelongsToSection` 同口径，零 Node 依赖）。 */
function inferSectionOfDiffPath(path: string, selected: readonly SectionId[]): SectionId | null {
  if (path === '' || path === 'manifest.json') return null
  for (const id of SECTION_IDS) {
    const jp = jsonPathOf(id)
    if (jp !== null && path === jp) return id
  }
  for (const [id, base] of V2_FILE_SECTION_BASES) {
    if (path === base || path.startsWith(`${base}/`)) return id
  }
  if (AGENT_INSTRUCTION_PATHS.has(path)) return 'agentInstructions'
  for (const id of selected) {
    if (HOME_ROOT_SECTIONS.has(id)) return id
  }
  return null
}

/** Sync v2 推送预览行（与 `SyncPushPreviewView.sections` 结构兼容）。 */
export interface V2PushPreviewSection {
  readonly section: SectionId
  readonly count: number
  readonly changed: boolean
  readonly conflicts?: number
}

/** Sync v2 推送预览结果（与 `SyncPushPreviewView` 兼容，供 `PushPreviewCard` 直接渲染）。 */
export interface V2PushPreview {
  readonly ok: true
  readonly sections: V2PushPreviewSection[]
  readonly encrypted: boolean
  readonly credentialsIncluded: boolean
  readonly conflictCount?: number
}

/**
 * 把 Sync v2 差异视图投影为「确认推送」弹窗的预览结构。
 *
 * 与顶部「同步概览」严格同源：
 *  - `local-only` 对象归入对应分区并标 `changed: true`（`count` = 本分区待推数）；
 *  - `conflict` 对象计入 `conflicts` 与总 `conflictCount`，避免全冲突时弹窗只显示「0 个有变化」；
 *  - 无待推对象的分区标 `changed: false`（`count` = 本分区两侧一致数 `both`）；
 *  - 不填 `remoteSnapshotCount`（v2 不以 v1 快照份数为口径，避免弹窗继续显示「远端现有快照：N 份」）。
 */
export function v2PushPreviewFromDiff(
  diff: SyncV2DiffView,
  selectedSections: readonly SectionId[],
  options: { readonly encrypted: boolean },
): V2PushPreview {
  const localOnlyBySection = new Map<SectionId, number>()
  const bothBySection = new Map<SectionId, number>()
  const conflictBySection = new Map<SectionId, number>()
  let totalConflicts = 0
  for (const entry of diff.entries) {
    if (entry.class === 'conflict') totalConflicts += 1
    const sec = inferSectionOfDiffPath(entry.path, selectedSections)
    if (sec === null) continue
    if (entry.class === 'local-only' || entry.class === 'new') {
      localOnlyBySection.set(sec, (localOnlyBySection.get(sec) ?? 0) + 1)
    } else if (entry.class === 'both') {
      bothBySection.set(sec, (bothBySection.get(sec) ?? 0) + 1)
    } else if (entry.class === 'conflict') {
      conflictBySection.set(sec, (conflictBySection.get(sec) ?? 0) + 1)
    }
  }
  const sections: V2PushPreviewSection[] = selectedSections.map((section) => {
    const pending = localOnlyBySection.get(section) ?? 0
    const synced = bothBySection.get(section) ?? 0
    const conflicts = conflictBySection.get(section) ?? 0
    return {
      section,
      count: pending > 0 ? pending : synced,
      changed: pending > 0,
      ...(conflicts > 0 ? { conflicts } : {}),
    }
  })
  return {
    ok: true,
    sections,
    encrypted: options.encrypted,
    // Sync v2 不搬运凭据（issue #226）：预览按引擎实际能力恒定 false，不再跟随通道开关。
    credentialsIncluded: false,
    ...(totalConflicts > 0 ? { conflictCount: totalConflicts } : {}),
  }
}
