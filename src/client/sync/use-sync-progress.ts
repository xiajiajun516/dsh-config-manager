/**
 * 一键同步**在飞期间**的 v2 任务进度（SY-01 `syncing` 态）。
 *
 * 为什么要轮询，而 `SyncV2Section` 明写「零轮询」：
 * 那条纪律针对的是**收起态的实验区块**（展开才取数、不主动刷）。这里是「用户刚按了同步、
 * 正盯着看」的窗口 —— 只有这一段时间取数，且 `active` 一落就停。
 * 两者场景不同，不是同一条规则的两套解释。
 *
 * 三条口径（与第一片定下的一致）：
 *  1. **拿不到进度就返回 `null`**，界面只写「正在同步…」。`total === 0` 也算拿不到 ——
 *     分母为零时给百分比就是编数（与 `progress-view.ts` 同一条）；
 *  2. **只认 `state === 'running'` 的那条**：`queued` 的 `done` 恒 0，把它当进度就是假的；
 *  3. **取数失败静默**：进度是锦上添花的反馈，取不到不能影响同步本身。
 *
 * 取消（2026-12-12 修）：
 *  - 点下去**立刻**进 `cancelling`（按钮转「正在取消…」并禁用）—— 修前那版点完毫无反馈，
 *    用户只能反复点，读到的是「按钮坏了」；
 *  - 请求失败**不静默**（`onCancelError` 交调用方 toast）：静默吞错正是那次「点取消没反应」
 *    的另一半原因 —— 宿主 423 把请求挡了，界面却一个字都不说；
 *  - `cancelling` 跟着 `active` 归零，不残留到下一轮（否则第二轮一进来就是「正在取消」）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyncV2TaskRow } from '../../ui/sync-v2/read-models.ts'
import type { SyncApi } from './sync-api.ts'

/** 轮询间隔：1 s。同步在飞期间才跑，用户正盯着这一段。 */
export const SYNC_PROGRESS_POLL_MS = 1000

/** 收尾子阶段：对象读写到 100% 后的校对（拉取/推前扫盘）与远端提交推送（Git add/commit/push）。 */
export type SyncLivePhase = 'verifying' | 'committing'

export interface SyncLiveProgress {
  /** 正在那条任务的 `done / total`；拿不到就是 `null`（界面不许拿 0 顶替）。 */
  readonly progress: { readonly done: number; readonly total: number } | null
  /** 那条任务的 id（取消要用）；拿不到 `null`。 */
  readonly taskId: string | null
  /** 收尾子阶段（非对象计数态时为 `'verifying' | 'committing'`，否则 `null`）。 */
  readonly phase: SyncLivePhase | null
  /** 取消请求已发出、还没落定：界面据此把按钮转成「正在取消…」并禁用。 */
  readonly cancelling: boolean
  /** 取消那条任务（只发请求，不 toast 成功；失败经 `onCancelError` 上报）。 */
  readonly cancel: () => void
}

export interface SyncLiveProgressOptions {
  /** 取消请求失败的回调（**不要静默**：用户点了按钮就必须有回音）。 */
  readonly onCancelError?: (error: unknown) => void
}

const EMPTY: SyncLiveProgress = {
  progress: null,
  taskId: null,
  phase: null,
  cancelling: false,
  cancel: () => { /* 无任务可取消 */ },
}

function latestUpdatedRow(rows: readonly SyncV2TaskRow[]): SyncV2TaskRow {
  let picked = rows[0]!
  for (let i = 1; i < rows.length; i += 1) {
    const cur = rows[i]!
    if (cur.updatedAt > picked.updatedAt) picked = cur
  }
  return picked
}

/**
 * 从 `/sync/v2/tasks` 行列表中挑出当前界面该展示的在途进度（纯函数，便于单测）。
 *
 * 为什么不能直接 `rows.find(r => r.state === 'running')`：
 * 一轮多分区同步会推迟完成（BUG-08 `deferCompletion`），已完成对象循环的分区仍留在
 * `running` 态（`done === total`、`phase === 'verifying'`），而后续分区还在推进对象进度；
 * 简单取第一条会死锁在已跑完分区的 100% 上。
 */
export function selectActiveSyncProgress(
  rows: readonly SyncV2TaskRow[],
): {
  readonly progress: SyncLiveProgress['progress']
  readonly taskId: string | null
  readonly phase: SyncLivePhase | null
} {
  // 只认 running：queued 的 done 恒 0，拿它当进度就是假的。
  const runningRows = rows.filter((row) => row.state === 'running')
  if (runningRows.length === 0) return { progress: null, taskId: null, phase: null }

  // 1. 优先展示仍在逐对象推进中的分区（排除已切到 verifying/committing 的收尾任务）
  const activeTransfer = runningRows.filter(
    (row) =>
      row.phase !== 'committing'
      && row.phase !== 'verifying'
      && row.progress !== null
      && row.progress.total > 0
      && row.progress.done < row.progress.total,
  )
  if (activeTransfer.length > 0) {
    const picked = latestUpdatedRow(activeTransfer)
    const p = picked.progress!
    return { progress: { done: p.done, total: p.total }, taskId: picked.id, phase: null }
  }

  // 2. 远端清单提交与批量推送（Git add / commit / push）
  const committingRows = runningRows.filter((row) => row.phase === 'committing')
  if (committingRows.length > 0) {
    return { progress: null, taskId: latestUpdatedRow(committingRows).id, phase: 'committing' }
  }

  // 3. 本地校对与基线计算（拉取/推送单分区到 100% 后的扫盘与基线落盘）
  const verifyingRows = runningRows.filter((row) => row.phase === 'verifying')
  if (verifyingRows.length > 0) {
    return { progress: null, taskId: latestUpdatedRow(verifyingRows).id, phase: 'verifying' }
  }

  // 4. 兜底：尚无子阶段标记的 running 任务；分母为零 = 拿不到进度（不是 0%）。
  const running = latestUpdatedRow(runningRows)
  const p = running.progress ?? null
  return p === null || p.total <= 0
    ? { progress: null, taskId: running.id, phase: null }
    : { progress: { done: p.done, total: p.total }, taskId: running.id, phase: null }
}

/**
 * `active`（= `state.busy === 'sync'`）为真时开始跟，变假立刻停并清空。
 *
 * 清空而不是保留：一轮跑完后把最后的 `7 / 12` 留在屏幕上，会被读成「卡在 7」。
 */
export function useSyncV2LiveProgress(
  api: SyncApi,
  active: boolean,
  options: SyncLiveProgressOptions = {},
): SyncLiveProgress {
  const [state, setState] = useState<{ progress: SyncLiveProgress['progress']; taskId: string | null }>({
    progress: null,
    taskId: null,
  })
  const [livePhase, setLivePhase] = useState<SyncLivePhase | null>(null)
  const [cancelling, setCancelling] = useState(false)
  /** 卸载 / 停止时置 false：await 回来不再落状态，也不再排下一次。 */
  const alive = useRef(true)
  const apiRef = useRef(api)
  apiRef.current = api
  /** 错误回调走 ref：它每次渲染都是新箭头函数，不该因此重建 `cancel`。 */
  const onCancelErrorRef = useRef(options.onCancelError)
  onCancelErrorRef.current = options.onCancelError

  useEffect(() => {
    alive.current = true
    if (!active) {
      setState({ progress: null, taskId: null })
      setLivePhase(null)
      setCancelling(false)
      return () => { alive.current = false }
    }
    let timer: ReturnType<typeof setTimeout> | null = null

    const tick = async (): Promise<void> => {
      try {
        const answer = await apiRef.current.getSyncV2Tasks()
        if (!alive.current) return
        if (answer.available) {
          const next = selectActiveSyncProgress(answer.data)
          setState({ progress: next.progress, taskId: next.taskId })
          setLivePhase(next.phase)
        } else {
          // 数据面说读不出：不保留上一轮的进度（那句话此刻已经不成立）
          setState({ progress: null, taskId: null })
          setLivePhase(null)
        }
      } catch {
        if (alive.current) {
          setState({ progress: null, taskId: null })
          setLivePhase(null)
        }
      }
      if (!alive.current) return
      timer = setTimeout(() => { void tick() }, SYNC_PROGRESS_POLL_MS)
    }

    void tick()
    return () => {
      alive.current = false
      if (timer !== null) clearTimeout(timer)
    }
  }, [active])

  const cancel = useCallback((): void => {
    const id = state.taskId
    if (id === null) return
    setCancelling(true)
    void apiRef.current.postSyncV2TaskAction('cancel', id).then(
      () => { /* 已受理：保持 cancelling，等这一轮落定（active 变假）后归零 */ },
      (error: unknown) => {
        if (alive.current) setCancelling(false)
        onCancelErrorRef.current?.(error)
      },
    )
  }, [state.taskId])

  if (!active) return EMPTY
  return { progress: state.progress, taskId: state.taskId, phase: livePhase, cancelling, cancel }
}
