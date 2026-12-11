import { importNextSteps } from '../../ui/next-steps.ts'
import { compatibilityBadgeKind, compatibilityLevel, compatibilityNotes } from '../../ui/import-wizard.ts'
import { compatibilityScoreKey } from '../common/infra/compat-label.ts'
import { ImportGapsPanel } from './import-gap-panels.tsx'
import type { ImportAnalysis, ImportPlan, ImportResult } from '../../core/types.ts'
import type { SectionId } from '../../schema/types.ts'
import type { UiT } from '../../ui/i18n.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, SectionTitle } from '../common/primitives/ui.tsx'
import { ErrorBanner, ErrorList } from '../common/feedback/ErrorBanner.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import type { RunProgress } from '../common/feedback/progress-view.ts'
import { ReportView } from '../common/data/ReportView.tsx'
import { sectionLabel, sectionLabeler } from '../common/data/section-labels.ts'
import { formatBytes } from '../../ui/report.ts'
import { redact } from '../../security/redaction.ts'
import { CompatibilitySectionsCard } from './import-wizard-steps.tsx'
import { ImportLogPanel } from './ImportLogPanel.tsx'
import { ExecutableEntriesBlock } from './ExecutableEntriesBlock.tsx'
import css from '../config-manager.module.css'

export function NextStepsCard({ plan, result, t }: {
  plan: ImportPlan | null
  result: ImportResult
  t: TranslateNS<'config-manager'>
}) {
  if (plan === null) {
    return result.needsRestart
      ? <Banner kind="warn">{t('report.needsRestart')}</Banner>
      : null
  }
  const steps = importNextSteps(plan, result)
  if (!steps.hasNextSteps) return steps.doneAllowed ? <Banner kind="ok">{t('nextSteps.done')}</Banner> : null
  return (
    <Card className={css.card}>
      <div className={css.groupLabel}>{t('nextSteps.title')}</div>
      {steps.restartItems.length > 0 && (
        <div className={css.nextStepsGroup}>
          <div className={css.hint}>{t('nextSteps.restart.hint', { count: String(steps.restartItems.length) })}</div>
          <ul className={`${css.reportList} ${css.nextStepsList}`}>
            {steps.restartItems.map((item) => (
              <li key={item.id}>{sectionLabel(item.adapter as SectionId, t)}: {redact(item.description)}</li>
            ))}
          </ul>
        </div>
      )}
      {steps.sessionsRestart !== null && (
        <div className={css.nextStepsGroup}>
          <div className={css.hint}>{t('nextSteps.sessionsRestart.hint', { count: String(steps.sessionsRestart.count) })}</div>
        </div>
      )}
      {steps.missingSecrets.length > 0 && (
        <div className={css.nextStepsGroup}>
          <div className={css.hint}>{t('nextSteps.secrets.hint', { count: String(steps.missingSecrets.length) })}</div>
          <ul className={`${css.reportList} ${css.nextStepsList}`}>
            {steps.missingSecrets.map((ref) => <li key={ref}>{ref}</li>)}
          </ul>
        </div>
      )}
      {steps.unresolved.length > 0 && (
        <div className={css.nextStepsGroup}>
          <div className={css.hint}>{t('nextSteps.unresolved.hint', { count: String(steps.unresolved.length) })}</div>
        </div>
      )}
    </Card>
  )
}

export function CompatibilityStep(props: {
  analysis: ImportAnalysis
  itemCount: number | null
  sizeBytes: number | null
  error: string | null
  busy: boolean
  onNext: () => void
  onReset: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const { analysis, itemCount, sizeBytes, error, busy, onNext, onReset, apiT, t } = props
  const level = compatibilityLevel(analysis.compatibility)
  const scoreKey = compatibilityScoreKey(level)
  const notes = compatibilityNotes(analysis.compatibilityReasons)
  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('import.compatibility.title')} tooltip={t('import.compatibility.hint')} />
      <div className={css.statRow}>
        <Badge kind={compatibilityBadgeKind(level)}>
          {t('import.compatibility.score', { score: t(scoreKey) })}
        </Badge>
        <Badge kind="info">{t('import.compatibility.sections', { count: String(analysis.sectionsInZip.length) })}</Badge>
        {itemCount !== null && <Badge kind="info">{t('import.compatibility.items', { count: String(itemCount) })}</Badge>}
        {sizeBytes !== null && <Badge kind="info">{t('import.compatibility.size', { size: formatBytes(sizeBytes) })}</Badge>}
        <Badge kind="info">{t('import.compatibility.plugins', { installed: String(analysis.pluginSummary.installed), toInstall: String(analysis.pluginSummary.toInstall) })}</Badge>
        {analysis.pathIssues.length > 0 && <Badge kind="warn">{t('import.compatibility.paths', { count: String(analysis.pathIssues.length) })}</Badge>}
        {analysis.secretCount > 0 && <Badge kind="warn">{t('import.compatibility.secrets', { count: String(analysis.secretCount) })}</Badge>}
        {analysis.encrypted && <Badge kind="error">🔒 {t('import.decrypt.badge')}</Badge>}
      </div>
      {analysis.warnings.length > 0 && (
        <Banner kind="warn">
          {analysis.warnings.map((w, i) => <div key={i}>{redact(w)}</div>)}
        </Banner>
      )}
      <ExecutableEntriesBlock analysis={analysis} t={t} />
      {(analysis.source !== undefined || notes.length > 0) && (
        <Card>
          <div className={css.groupHeader}>
            <span className={css.groupLabel}>{t('import.source.title')}</span>
            <span className={css.statusSpacer} />
          </div>
          <div className={css.statRow + ' ' + css.statRowWrap}>
            {analysis.source !== undefined && (
              <Badge kind="info">
                {t('import.source.dsh', {
                  source: analysis.source.dshVersion,
                  target: analysis.target?.dshVersion ?? '?',
                })}
              </Badge>
            )}
            {analysis.source !== undefined && analysis.target !== undefined && (
              <Badge kind={analysis.source.platform === analysis.target.platform ? 'info' : 'warn'}>
                {t('import.source.platform', { source: analysis.source.platform, target: analysis.target.platform })}
              </Badge>
            )}
            {analysis.source !== undefined && (
              <Badge kind="info">{t('import.source.schema', { version: String(analysis.source.schemaVersion) })}</Badge>
            )}
          </div>
          {notes.length > 0 && (
            <>
              <div className={css.groupLabel}>{t('import.source.reasons')}</div>
              <ul className={css.reportList}>
                {notes.map((note, i) => (
                  <li key={note.key + '-' + String(i)}>{redact(t(note.key, note.params))}</li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      <CompatibilitySectionsCard analysis={analysis} t={t} />
      {busy && <Banner kind="info">{t('import.compatibility.planning')}</Banner>}
      {error !== null && <ErrorBanner error={error} onRetry={onNext} t={apiT} />}
      <div className={css.actionRow}>
        <Button variant="ghost" onClick={onReset} disabled={busy}>{t('import.select.reselect')}</Button>
        <Button variant="primary" onClick={onNext} loading={busy}>{t('common.next')}</Button>
      </div>
    </div>
  )
}

export function ImportingStep(props: {
  progress: RunProgress | null
  isPluginInstall: boolean
  skipRequested: boolean
  running: boolean
  error: string | null
  errors: string[]
  onSkip: () => void
  onRetry: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const { progress, isPluginInstall, skipRequested, running, error, errors, onSkip, onRetry, apiT, t } = props
  const logLines = progress?.log ?? []
  return (
    <div className={css.viewBody}>
      <ProgressBar event={progress} active={running} failed={!running && error !== null} t={apiT} />
      <ImportLogPanel lines={logLines} t={t} />
      {isPluginInstall && (
        <div className={css.actionRow}>
          <Button variant="ghost" onClick={onSkip}>
            {t('import.skipCurrent')}
          </Button>
        </div>
      )}
      {skipRequested && <div className={css.hint}>{t('import.skipPending')}</div>}
      {error !== null && (
        <ErrorBanner
          error={error}
          onRetry={running ? undefined : onRetry}
          retrying={running}
          t={apiT}
        />
      )}
      <ErrorList errors={errors} />
    </div>
  )
}

export function ResultStep(props: {
  result: ImportResult
  plan: ImportPlan | null
  retryable: number
  running: boolean
  excludedCount: number
  error: string | null
  onReset: () => void
  onRetry: () => void
  apiT: UiT
  t: TranslateNS<'config-manager'>
}) {
  const { result, plan, retryable, running, excludedCount, error, onReset, onRetry, apiT, t } = props
  return (
    <div className={css.viewBody}>
      <SectionTitle title={t('report.import.title')} />
      <div className={css.resultScroll}>
        {excludedCount > 0 && (
          <Banner kind="info">{t('import.excludedByUser', { count: String(excludedCount) })}</Banner>
        )}
        <ReportView
          kind="import"
          importResult={result}
          t={apiT}
          sectionLabel={sectionLabeler(t)}
        />
        <NextStepsCard plan={plan} result={result} t={t} />
        <ImportGapsPanel plan={plan} t={apiT} />
        {error !== null && (
          <ErrorBanner
            error={error}
            onRetry={!running && retryable > 0 ? onRetry : undefined}
            retrying={running}
            t={apiT}
          />
        )}
      </div>
      <div className={`${css.actionRow} ${css.resultFooter}`}>
        {retryable > 0 && (
          <Button disabled={running} onClick={onRetry}>
            {t('import.retrySkipped', { count: String(retryable) })}
          </Button>
        )}
        <span className={css.statusSpacer} />
        <Button variant="primary" onClick={onReset}>{t('import.done')}</Button>
      </div>
    </div>
  )
}
