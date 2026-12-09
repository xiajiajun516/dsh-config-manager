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
      return { kind: 'ready', tiles, total: view.total, pending: view.byClass['local-only'] }
    }
  }
}

/** 页头副标题的状态（五支，优先级见 `syncHeadline`）。 */
export type SyncHeadline =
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
  if (input.lastRunStatus === 'failed') return { kind: 'failed' }
  const { overview } = input
  if (overview.kind === 'ready') {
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
