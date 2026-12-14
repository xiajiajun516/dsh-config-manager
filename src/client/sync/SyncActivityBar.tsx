/**
 * 一键同步的在途活动条（阶段文案 + 不定态进度）。
 *
 * 单独成文件的理由：主文件有行数棘轮（t42），而这 8 行是**纯展示**——没有状态、没有调用，
 * 抽出去既守住棘轮，也让「在途反馈」这件事只有一个实现。
 *
 * 为什么按钮上的 Spinner 不够：一键同步最慢的一步是拉远端快照做只读合并预览，
 * Spinner 只在按钮内部、且按钮在卡片右侧；整卡可见的活动条才能让用户确认「点了、在动」。
 * 不定态进度是**状态**而非装饰：prefers-reduced-motion 下仍保留（DESIGN §5）。
 *
 * 2026-12-09（SY-01 `syncing` 态）：能拿到 v2 任务的真实 `done / total` 时，标签换成那两个数、
 * 并且给出「取消」。**进度条本身仍是不定态** —— 确定态要写内联宽度，而整块视图只许一处
 * `style=`（`view-04`），那一处已经给了任务卡的进度条。
 */
import type { TranslateNS } from '../client-types.ts'
import { Button } from '../common/primitives/ui.tsx'
import { progressPercentFromRatio } from '../common/feedback/progress-view.ts'
import css from '../config-manager.module.css'

export type SyncActivityPhase = 'preview' | 'sync' | 'push' | 'retry' | 'verifying' | 'committing'

export interface SyncActivityBarProps {
  /** 'preview' = 正在拉远端快照做预览；'sync' = 正在同步；'push' = 正在推送；'retry' = 正在重试未落地分区；'verifying' = 正在校对本地状态；'committing' = 正在提交并推送到远端。 */
  phase: SyncActivityPhase
  t: TranslateNS<'config-manager-sync'>
  /** 真实进度（拿不到就是 `null`/缺省）：有它才显示数字，没有就只说对应阶段文案。 */
  progress?: { readonly done: number; readonly total: number } | null
  /** 取消在途任务（`null`/缺省 = 没有可取消的东西，不出按钮）。 */
  onCancel?: (() => void) | undefined
  /** 取消请求已发出、还没落定：按钮转「正在取消…」并禁用（防连点成串请求）。 */
  cancelling?: boolean
}

export function SyncActivityBar({ phase, t, progress, onCancel, cancelling = false }: SyncActivityBarProps) {
  const hasProgress = progress !== undefined && progress !== null && progress.total > 0
  const supportsDeterminate = phase === 'sync' || phase === 'push'
  const percent = supportsDeterminate && hasProgress
    ? progressPercentFromRatio(progress.done, progress.total)
    : null
  const label = phase === 'preview'
    ? t('syncflow.checkingRemote')
    : phase === 'retry'
      ? t('syncflow.retrying')
      : phase === 'committing'
        ? t('syncflow.committingRemote')
        : phase === 'verifying'
          ? t('syncflow.verifyingLocal')
          : hasProgress
            ? t('v2.progress.doneTotal', { done: String(progress.done), total: String(progress.total) })
            : phase === 'push'
              ? t('syncflow.pushing')
              : t('syncflow.syncing')

  return (
    <div className={css.syncActivity} role="status" aria-live="polite">
      <progress
        className={`${css.progressNative} ${css.syncActivityTrack}`}
        value={percent ?? undefined}
        max={100}
        aria-label={label}
        aria-valuetext={percent !== null ? `${String(percent)}%` : label}
      />
      <div className={css.syncActivityMeta}>
        <span className={css.syncActivityLabel}>{label}</span>
        {percent !== null && <span className={css.progressPercent}>{percent}%</span>}
      </div>
      {onCancel !== undefined && (
        <Button size="sm" onClick={onCancel} disabled={cancelling} aria-busy={cancelling || undefined}>
          {cancelling ? t('syncflow.cancelling') : t('syncflow.cancel')}
        </Button>
      )}
    </div>
  )
}
