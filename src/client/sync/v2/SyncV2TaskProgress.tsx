/**
 * Sync 2.0 真实进度卡（WS-F 项 3）。
 *
 * 这块取代的是同步页上那个「本地 `useState` 推着走」的进度条 —— 审计点名的那条反模式。
 * 三条不可退让的规则：
 *
 * 1. **不接受任何百分比入参**：props 里只有 `result`（引擎行）与文案器。所有数字都要经过
 *    `ui/sync-v2/progress-view.ts` 定稿，组件这边只把 `bar.percent` 塞进宽度。
 * 2. **比例未知就不画百分比**：`bar.percent === null` 时进度条是 `data-state="indeterminate"`
 *    的静态条纹，且**不渲染填充块**。画成 0% 或画成满格都是在说一件没人知道的事。
 * 3. **部分完成是一等终态**：`row.partial` 单独出徽章、色调是 warn（见 `v2-labels.ts` 的
 *    `phaseTone`），任何「完成 / 未完成」的二分都会把 R-08 抹平。
 *
 * 组件不 fetch、不持有状态、不自己算「现在」以外的任何东西 —— `now` 由装配层给
 * （缺省取一次 `Date.now()`，只用于重试倒计时这类「距今多久」的说明）。
 */

import type { TranslateNS } from '../../client-types.ts'
import { Badge, Button, Card, Empty } from '../../common/primitives/ui.tsx'
import { ExpandChevron } from '../../common/primitives/Icon.tsx'
import { redact } from '../../../security/redaction.ts'
import css from '../../config-manager.module.css'
import { ProgressFill } from '../../common/feedback/ProgressBar.tsx'
import { SyncV2UnavailableNote } from './SyncV2UnavailableNote.tsx'
import { ACTION_LABEL_KEYS, COUNTDOWN_LABEL_KEYS, STATE_LABEL_KEYS, phaseLabelKey, phaseTone } from './v2-labels.ts'
import { taskLogView } from '../../../ui/sync-v2/task-log.ts'
import type { SyncV2Result } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2TaskRow } from '../../../ui/sync-v2/read-models.ts'
import type { SyncV2Countdown, SyncV2TaskProgressRow } from '../../../ui/sync-v2/progress-view.ts'
import { projectTaskProgressRows, summarizeProgress } from '../../../ui/sync-v2/progress-view.ts'
import { projectActionVisibility, visibleActions } from '../../../ui/sync-v2/task-actions.ts'
import type { SyncV2TaskAction } from '../../../ui/sync-v2/task-actions.ts'

export interface SyncV2TaskProgressProps {
  /** 数据面答案（任务行）。行内已由 `read-models.ts` 做了白名单投影与确定性排序。 */
  result: SyncV2Result<SyncV2TaskRow[]>
  t: TranslateNS<'config-manager-sync'>
  /** 「现在」的 ISO 时刻，只用于重试倒计时；缺省取当前时间。 */
  now?: string
  /**
   * 写动作（取消 / 暂停 / 恢复）：由装配层绑定到 `POST /sync/v2/tasks`。
   * 不给就**一个按钮都不渲染** —— 不是禁用态（灰按钮排一排等于承诺了做不到的事）。
   */
  onAction?: (action: SyncV2TaskAction, taskId: string) => void
  /**
   * 该任务的执行日志是否展开（SY-13 `log` 态）。**展开态归装配层**：
   * `view-01` 钉死「视图不自持状态」，而这是纯查看状态、不需要进数据面。
   * 不给 `logOpen` + `onToggleLog` 就一个日志控件都不渲染。
   */
  logOpen?: (taskId: string) => boolean
  /** 切换执行日志的展开态（装配层写状态）。 */
  onToggleLog?: (taskId: string) => void
}

/** 阶段文字：阶段未知（老引擎 / 未来引擎）时退回队列状态，绝不打裸枚举。 */
function phaseText(row: SyncV2TaskProgressRow, t: TranslateNS<'config-manager-sync'>): string {
  const key = phaseLabelKey(row.phase)
  if (key !== null) return t(key)
  return t(STATE_LABEL_KEYS[row.state])
}

/** 重试倒计时文字；没有计划中的重试就不出字（不是「马上重试」，也不是「不会重试」）。 */
function retryText(retry: SyncV2Countdown, t: TranslateNS<'config-manager-sync'>): string | null {
  switch (retry.kind) {
    case 'none':
      return null
    case 'minutes':
      return t(COUNTDOWN_LABEL_KEYS.minutes, { n: retry.value })
    default:
      return t(COUNTDOWN_LABEL_KEYS[retry.kind])
  }
}

/** 单条任务的进度条（`percent` 为 null 时是静态条纹，不是 0%）。 */
function TaskBar({ row, t }: { row: SyncV2TaskProgressRow; t: TranslateNS<'config-manager-sync'> }) {
  return (
    <div
      className={css.v2Bar}
      data-state={row.bar.state}
      role="progressbar"
      aria-label={phaseText(row, t)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={row.bar.percent === null ? undefined : row.bar.percent}
    >
      {row.bar.percent === null ? null : <ProgressFill percent={row.bar.percent} className={css.v2BarFill} />}
    </div>
  )
}

/** 真实进度卡。 */
export function SyncV2TaskProgress({
  result,
  t,
  now,
  onAction,
  logOpen,
  onToggleLog,
}: SyncV2TaskProgressProps) {
  const nowIso = now ?? new Date().toISOString()
  const rows = result.available ? projectTaskProgressRows(result.data, nowIso) : []
  const summary = summarizeProgress(rows)
  return (
    <Card className={css.v2Card}>
      <div className={css.v2CardHead}>
        <span className={css.v2CardTitle}>{t('v2.progress.title')}</span>
        {summary.failed === 0 ? null : (
          <Badge kind="error">{t('v2.progress.failedCount', { n: summary.failed })}</Badge>
        )}
      </div>
      {result.available ? (
        rows.length === 0 ? (
          <Empty>{t('v2.progress.empty')}</Empty>
        ) : (
          <ul className={css.v2TaskList}>
            {rows.map((row) => {
              const retry = retryText(row.retry, t)
              const log = taskLogView(row)
              const logVisible = log !== null && onToggleLog !== undefined
              const logShown = logVisible && (logOpen?.(row.taskId) ?? false)
              return (
                <li key={row.taskId} className={css.v2TaskRow}>
                  <div className={css.v2TaskHead}>
                    <Badge kind={phaseTone(row.phase)}>{phaseText(row, t)}</Badge>
                    {row.partial ? <Badge kind="warn">{t('v2.progress.partial')}</Badge> : null}
                    {row.hasProgress ? (
                      <span className={css.v2TaskMeta}>{t('v2.progress.doneTotal', { done: row.done, total: row.total })}</span>
                    ) : null}
                    {row.attempts > 1 ? (
                      <span className={css.v2TaskMeta}>{t('v2.task.attempts', { n: row.attempts })}</span>
                    ) : null}
                  </div>
                  <TaskBar row={row} t={t} />
                  {row.bar.outOfRange ? <span className={css.v2WarnText}>{t('v2.progress.outOfRange')}</span> : null}
                  {retry === null ? null : <span className={css.v2TaskMeta}>{retry}</span>}
                  {row.error === null ? null : (
                    <span className={css.v2ErrorText} title={row.error.kind}>{row.error.message}</span>
                  )}
                  {/* 执行日志（SY-13 `log` 态）。没有日志就没有这一块 —— 空数组是「这轮没写」，
                      不是「0 行」，给它一个折叠头只会让人点开看见空白。 */}
                  {logVisible && log !== null && (
                    <>
                      <div className={css.v2TaskMeta}>
                        <button
                          type="button"
                          className={css.iconBtn}
                          data-size="sm"
                          aria-expanded={logShown}
                          aria-label={logShown ? t('v2.progress.logCollapse') : t('v2.progress.logExpand')}
                          title={logShown ? t('v2.progress.logCollapse') : t('v2.progress.logExpand')}
                          onClick={() => { onToggleLog?.(row.taskId) }}
                        >
                          <ExpandChevron open={logShown} size={14} />
                        </button>
                        <span>{t('v2.progress.logTitle')} · {t('v2.progress.logLines', { n: String(log.lines.length) })}</span>
                        {/* 三枚计数与导入页同一套字形（`importLogLevelIcon`），便于对照原始日志。
                            `⚠` 已并进失败位：用户要判的是「有没有要处理的」，不是分类学。 */}
                        <span>
                          {log.glyphs.ok} {log.counts.ok} · {log.glyphs.skip} {log.counts.skip} · {log.glyphs.fail} {log.counts.fail}
                        </span>
                      </div>
                      {logShown && (
                        // 两个类叠加，各管一件事（都已在样式表里，本轮零新增 CSS）：
                        //  - `v2LogBlock`（DS 官 W117）：只是 `max-height: 240px; overflow: auto`；
                        //  - `conflictPreviewText`：等宽 + `pre-wrap` + `word-break`，日志行才不挤成一行。
                        // 行文本渲染前过 redact —— 命令行可能内嵌远端地址与用户名（契约要求渲染层脱敏）。
                        <pre className={css.v2LogBlock + ' ' + css.conflictPreviewText}>
                          {log.lines.map((line) => redact(line)).join('\n')}
                        </pre>
                      )}
                    </>
                  )}
                  <div className={css.v2TaskActions}>
                    {onAction === undefined
                      ? null
                      : visibleActions(
                          // 「暂停中」由数据面投影给出：`row.paused` 就是队列 `pausedAt` 锚点，
                          // 暂停过的任务因此只出「继续」、不出「暂停」。
                          projectActionVisibility({ state: row.state, paused: row.paused }),
                        ).map((action) => (
                          <Button
                            key={action}
                            // 取消不可逆（已写快照不回滚）⇒ danger；暂停/继续可撤销 ⇒ ghost。
                            variant={action === 'cancel' ? 'danger' : 'ghost'}
                            size="sm"
                            onClick={() => { onAction(action, row.taskId) }}
                          >
                            {t(ACTION_LABEL_KEYS[action])}
                          </Button>
                        ))}
                  </div>
                </li>
              )
            })}
          </ul>
        )
      ) : (
        <SyncV2UnavailableNote answer={result} t={t} />
      )}
    </Card>
  )
}
