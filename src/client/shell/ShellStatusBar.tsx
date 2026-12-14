import type { TranslateNS } from '../client-types.ts'
import { Spinner, StatusDot } from '../common/primitives/ui.tsx'
import css from '../config-manager.module.css'

export interface ShellStatusBarProps {
  statusKind: 'ok' | 'info' | 'error'
  statusText: string
  runningCount: number
  runningLabels: readonly string[]
  onOpenRuns: () => void
  t: TranslateNS<'config-manager'>
}

export function ShellStatusBar({
  statusKind,
  statusText,
  runningCount,
  runningLabels,
  onOpenRuns,
  t,
}: ShellStatusBarProps) {
  const runningSummary = runningLabels.length > 0 ? runningLabels.join(' · ') : null
  return (
    <footer className={css.statusBar}>
      <StatusDot kind={statusKind} pulse={runningCount > 0} />
      {runningCount > 0 ? (
        <button
          type="button"
          className={`${css.statusText} ${css.statusAction}`}
          title={t('shell.status.runningAction')}
          aria-label={t('shell.status.runningAction')}
          onClick={onOpenRuns}
        >
          {statusText}
          {runningSummary !== null && (
            <span className={css.statusTask} title={runningSummary}>{runningSummary}</span>
          )}
          <Spinner decorative />
        </button>
      ) : (
        <span className={css.statusText}>{statusText}</span>
      )}
      <span className={css.statusSpacer} />
    </footer>
  )
}
