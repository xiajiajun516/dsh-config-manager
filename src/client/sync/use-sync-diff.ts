/**
 * 概览带的**取数**（装配层，持有状态与请求）。
 *
 * 分工与 `SyncDiffDialog` / `SyncV2Section` 同款：这里管「什么时候取、失败在哪一步」，
 * 展示交给无状态的 `SyncPageTop`。本文件不出现 `fetch`，只经 `SyncApi.previewDiff`。
 *
 * 两条纪律：
 *  - **不轮询。** 进页面取一次 + 用户点刷新再取一次。`v2/diff` 会扫本机并拉远端清单，
 *    轮询等于每隔几秒替用户跑一次远端读 —— 且结果一旦过期，界面上的「N 个待推」
 *    就会开始说一句没人验证过的话。
 *  - **缓存只负责先画出来。** 首屏先请求 `previewDiffCached()`：服务端有上次成功快照时
 *    立即返回（`data.cacheAgeMs` 存在），界面按 stale 渲染四格（页头不说「已是最新」、
 *    卡片不出待推徽章），紧接着发一次 fresh `previewDiff()` 重验；fresh 结果到了原位替换。
 *    这是一次有界的「先展示、再重验」，不是定时轮询。
 *  - **未配置不请求**（`enabled === false`）：没有可比对象时概览是 `disabled`，
 *    四个 0 会被读成「一切正常」。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyncApi, SyncStatusResponse } from './sync-api.ts'
import { unlandedReasonText } from './sync-view.ts'
import type { SyncChannel } from './sync-view.ts'
import { syncHeadline, syncOverviewOf, syncPageAlerts } from '../../ui/sync-overview.ts'
import type { SyncHeadline, SyncOverview, SyncOverviewInput, SyncPageAlert } from '../../ui/sync-overview.ts'

export interface SyncDiffSummary {
  /** 差异请求的四段结论（原样交给纯模型，本层不做任何判定）。 */
  readonly input: SyncOverviewInput
  /** 重取一次（概览刷新按钮 / 失败后的重试）——强制 fresh，不走缓存。 */
  readonly reload: () => void
  /** 有取数在飞（首屏缓存后的 fresh 重验 / 刷新 / 通道切换都算）。 */
  readonly refreshing: boolean
}

/**
 * 概览用的差异取数。
 *
 * `enabled` 是「有没有可比对象」的唯一判据（来自 `status.configured`）。
 * 它从 false 变 true（用户刚配好第一个通道）时会补取一次 —— 那正是概览该出现数字的时刻。
 */
export function useSyncDiff(api: SyncApi, enabled: boolean): SyncDiffSummary {
  const [input, setInput] = useState<SyncOverviewInput>({ stage: 'idle' })
  const [refreshing, setRefreshing] = useState(false)
  /** 已经取完过一次（成功或失败都算）：重渲染不重复发请求。 */
  const fetched = useRef(false)
  /** 当前是否已经有一份可画的四格数据：有的话重新取数不再退回骨架。 */
  const hasReady = useRef(false)
  /** 卸载标记：await 回来后若已卸载就不再落状态。 */
  const alive = useRef(true)
  /** api 走 ref：它只在重新挂载时换，但引用变化不该触发重新取数。 */
  const apiRef = useRef(api)
  apiRef.current = api
  /**
   * 在飞去重：这个端点一次要扫本机 + 拉远端清单（数百毫秒到数秒）。
   * 同一瞬间的两条触发（挂载 + 保存勾选、切通道 + 刷新）会各发一份，后到的那份
   * 把先到的结果盖掉 —— 同一屏出现两次远端读，且用户看到的是两次的中间值。
   * 这里把并发请求收成一条：在飞期间到来的重取**记下来**，落定后再跑一次
   * （丢包会让「刚同步完」的计数停在旧值上，所以是合并而不是丢弃）。
   */
  const inFlight = useRef(false)
  const queued = useRef(false)

  useEffect(() => () => { alive.current = false }, [])

  const load = useCallback(async (preferCache: boolean): Promise<void> => {
    if (inFlight.current) {
      queued.current = true
      return
    }
    inFlight.current = true
    setRefreshing(true)
    if (!hasReady.current) setInput({ stage: 'loading' })
    try {
      let useCache = preferCache
      for (;;) {
        const result = useCache
          ? await apiRef.current.previewDiffCached()
          : await apiRef.current.previewDiff()
        if (!alive.current) return
        if (result.stage === 'answer') {
          setInput({ stage: 'ready', answer: result.answer })
          hasReady.current = true
          const cached = result.answer.available && result.answer.data.cacheAgeMs !== undefined
          // 缓存命中：先让四格画出来（stale），接着必须 fresh 重验一次，绝不把缓存当最终结论。
          if (useCache && cached) {
            useCache = false
            continue
          }
          return
        }
        hasReady.current = false
        if (result.stage === 'request-failed') {
          setInput({ stage: 'request-failed', detail: result.detail })
          return
        }
        setInput({ stage: 'shape-mismatch', status: result.status })
        return
      }
    } finally {
      inFlight.current = false
      if (queued.current && alive.current) {
        queued.current = false
        // 在飞期间到来的显式重取（切通道 / 保存勾选 / 刷新）一律按 fresh 跑。
        void load(false)
      } else if (alive.current) {
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      // 通道被断开 / 配置被清空：概览必须立刻退回 disabled，
      // 不能留着上一次的「已是最新」继续显示。
      fetched.current = false
      hasReady.current = false
      setRefreshing(false)
      setInput({ stage: 'idle' })
      return
    }
    if (fetched.current) return
    fetched.current = true
    void load(true)
  }, [enabled, load])

  const reload = useCallback((): void => {
    if (!enabled) return
    void load(false)
  }, [enabled, load])

  return { input, reload, refreshing }
}

/** 页头 + 概览带要的全部输入（`SyncPanel` 只把它摊给 `SyncPageTop`）。 */
export interface SyncPageTopState {
  readonly overview: SyncOverview
  readonly headline: SyncHeadline
  /** 页面级提示条（SY-08）：待裁决冲突 + 上次失败，0–2 条。 */
  readonly alerts: readonly SyncPageAlert[]
  /** 某通道卡上的待推数；只有当前通道有 diff 事实（别的通道拿 `undefined`，不是 0）。 */
  readonly pendingOf: (channel: SyncChannel) => number | undefined
  /** 概览刷新：重取一次差异。 */
  readonly reload: () => void
  /** 概览自己在读（页头那颗刷新图标据此转圈）。 */
  readonly refreshing: boolean
}

/**
 * 「看详情」的滚动信号（SY-08 → SY-13 日志区）。
 *
 * 放在本文件而不是 `SyncPanel`：主文件只剩 1 行余量（1589 / 上限 1590）。
 * 与概览那两个 hook 同属「同步页装配层的交互状态」，所以同文件不算错放。
 */
export function useSyncLogScroll(): { readonly signal: number; readonly request: () => void } {
  const [signal, setSignal] = useState(0)
  const request = useCallback((): void => { setSignal((n) => n + 1) }, [])
  return { signal, request }
}

/**
 * 页头与概览带的**派生量**集中在一处。
 *
 * 为什么从 `SyncPanel` 搬到这里：主文件有体量棘轮（≤1590 行），而这几行是纯派生
 * （没有一个 `setState`），放在装配文件里只会把真正的装配逻辑挤出去。
 * 口径全在 `ui/sync-overview.ts` 的纯函数里，本函数只做「取值 → 调用 → 打包」。
 *
 * `statusInfo` 为 `null`（首屏还没拿到状态）时概览是 `disabled`：此时**没有**可比对象，
 * 不是「没有差异」。
 */
export function useSyncPageTopState(
  api: SyncApi,
  statusInfo: SyncStatusResponse | null,
  channel: SyncChannel,
  busy: boolean,
  saveTick = 0,
): SyncPageTopState {
  const enabled = statusInfo?.configured === true
  const diff = useSyncDiff(api, enabled)
  const reloadKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!enabled) {
      reloadKeyRef.current = null
      return
    }
    const nextKey = `${channel}:${saveTick}`
    if (reloadKeyRef.current === null) {
      reloadKeyRef.current = nextKey
      return
    }
    if (reloadKeyRef.current !== nextKey) {
      reloadKeyRef.current = nextKey
      diff.reload()
    }
  }, [enabled, channel, saveTick, diff.reload])
  const overview = syncOverviewOf(diff.input, enabled)
  const lastRunStatus = statusInfo?.autosyncByChannel?.[channel]?.lastRunStatus
  const headline = syncHeadline({
    busy,
    ...(lastRunStatus === undefined ? {} : { lastRunStatus }),
    overview,
    ...(statusInfo?.lastSyncAt === undefined ? {} : { lastSyncAt: statusInfo.lastSyncAt }),
  })
  const pendingOf = (target: SyncChannel): number | undefined =>
    target === channel && overview.kind === 'ready' && overview.stale !== true ? overview.pending : undefined
  /**
   * 两条页面级提示（SY-08）：
   *  - 冲突 = `status.pendingMerge`（持久状态，不是某一轮的结论）；
   *  - 失败 = 当前通道自动同步的 `lastRunMessage`（`unlandedReasonText` 已过 redact，
   *    且只在 failed/partial 时给值 —— 与通道卡里那一行**同一份事实**，不另取）。
   */
  const alerts = syncPageAlerts({
    pendingMerge: statusInfo?.pendingMerge === undefined
      ? null
      : { sections: statusInfo.pendingMerge.sections.length, since: statusInfo.pendingMerge.since },
    lastFailure: unlandedReasonText(statusInfo, channel),
    overview,
  })
  return { overview, headline, alerts, pendingOf, reload: diff.reload, refreshing: diff.refreshing }
}
