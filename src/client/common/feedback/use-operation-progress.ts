/**
 * 通用 `operation` 任务的在途进度轮询 hook（复用于档案复制、外部导入、磁盘清理、回滚等）。
 *
 * 口径：
 *  1. 仅在 `active === true` 时以 `pollMs`（默认 500 ms）轮询 `api.runs()`；
 *  2. 只认 `status === 'running'`、`kind === 'operation'` 且 `op === targetOp` 的那条记录；
 *  3. 拿不到记录或取数失败返回 `null`（交由 `<ProgressBar event={null} active />` 渲染不定态，绝不编造百分比）；
 *  4. `active` 变假或卸载时立即停表并清空进度，不把上一轮数字留在屏幕上。
 */
import { useEffect, useRef, useState } from 'react'
import type { RunState } from '../../../core/run-registry.ts'
import type { ConfigManagerApi } from '../../api.ts'
import type { RunProgress } from './progress-view.ts'
import { runStateProgress } from './run-progress.ts'

export const DEFAULT_OPERATION_PROGRESS_POLL_MS = 500

/** 从 `/runs` 列表挑选正在运行的目标 `operation` 进度；未命中返回 `null`。 */
export function selectOperationProgress(runs: readonly RunState[], op: string): RunProgress | null {
  const activeRun = runs.find(
    (run) => run.status === 'running' && run.kind === 'operation' && run.op === op,
  )
  if (activeRun === undefined) return null
  return runStateProgress(activeRun)
}

export function useOperationProgress(
  api: Pick<ConfigManagerApi, 'runs'>,
  op: string,
  active: boolean,
  pollMs: number = DEFAULT_OPERATION_PROGRESS_POLL_MS,
): RunProgress | null {
  const [progress, setProgress] = useState<RunProgress | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api

  useEffect(() => {
    if (!active) {
      setProgress(null)
      return
    }
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null

    const tick = async (): Promise<void> => {
      try {
        const list = await apiRef.current.runs()
        if (!alive) return
        setProgress(selectOperationProgress(list, op))
      } catch {
        if (alive) setProgress(null)
      }
      if (!alive) return
      timer = setTimeout(() => { void tick() }, pollMs)
    }

    void tick()
    return () => {
      alive = false
      if (timer !== null) clearTimeout(timer)
    }
  }, [active, op, pollMs])

  return active ? progress : null
}
