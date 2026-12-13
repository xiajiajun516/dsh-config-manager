import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, Spinner, Stepper } from '../common/primitives/ui.tsx'
import { recoveryFlowSteps } from './recovery-flow.ts'
import { isSnapshotTrusted, isVerdictAttention, isVerdictSuccess } from './recovery-view.ts'
import type { RecoveryPanelController } from './use-recovery-panel.ts'
import css from '../config-manager.module.css'

export function decisionBadgeKind(decision: string): 'info' | 'ok' | 'warn' | 'error' {
  switch (decision) {
    case 'rollback-recommended': return 'warn'
    case 'rollback-continue': return 'warn'
    case 'needs-attention': return 'error'
    default: return 'info'
  }
}

export function decisionLabel(t: TranslateNS<'config-manager-recovery'>, decision: string): string {
  switch (decision) {
    case 'rollback-recommended': return t('recovery.rollbackRecommended')
    case 'rollback-continue': return t('recovery.rollbackContinue')
    case 'needs-attention': return t('recovery.needsAttention')
    default: return t('recovery.decision.unknown')
  }
}

function verdictLabel(t: TranslateNS<'config-manager-recovery'>, verdict: string): string {
  switch (verdict) {
    case 'MATCH': return t('recovery.verified')
    case 'PARTIAL_MATCH': return t('recovery.partialMatch')
    case 'MISMATCH': return t('recovery.mismatch')
    case 'VERIFICATION_ERROR': return t('recovery.verificationError')
    default: return t('recovery.verify.verdict.unknown')
  }
}

function verdictBadgeKind(verdict: string): 'info' | 'ok' | 'warn' | 'error' {
  switch (verdict) {
    case 'MATCH': return 'ok'
    case 'PARTIAL_MATCH': return 'warn'
    case 'MISMATCH': return 'error'
    case 'VERIFICATION_ERROR': return 'error'
    default: return 'info'
  }
}

function snapshotVerdictLabel(t: TranslateNS<'config-manager-recovery'>, verdict: string | null): string {
  switch (verdict) {
    case 'TRUSTED_OPERATION_SNAPSHOT': return t('recovery.snapshot.verdict.trusted')
    case 'TRUSTED_MANUAL_LOCAL': return t('recovery.snapshot.verdict.manual')
    case 'LEGACY_REQUIRES_CONFIRMATION': return t('recovery.snapshot.verdict.legacy')
    case 'WRONG_ENVIRONMENT': return t('recovery.snapshot.verdict.wrongEnv')
    case 'CORRUPT': return t('recovery.snapshot.verdict.corrupt')
    case 'INVALID': return t('recovery.snapshot.verdict.invalid')
    case 'UNSAFE_PATH': return t('recovery.snapshot.verdict.unsafe')
    default: return t('recovery.snapshot.verdict.unknown')
  }
}

export function incidentStateLabel(t: TranslateNS<'config-manager-recovery'>, state: string): string {
  switch (state) {
    case 'RECOVERING': return t('recovery.incident.state.recovering')
    case 'NEEDS_ATTENTION': return t('recovery.incident.state.needsAttention')
    case 'ROLLED_BACK': return t('recovery.incident.state.rolledBack')
    case 'RECOVERED': return t('recovery.incident.state.recovered')
    case 'COMMITTED': return t('recovery.incident.state.committed')
    default: return t('recovery.incident.state.unknown')
  }
}

export interface RecoveryIncidentSectionProps {
  ctrl: RecoveryPanelController
  t: TranslateNS<'config-manager-recovery'>
}

export function RecoveryIncidentSection({ ctrl, t }: RecoveryIncidentSectionProps) {
  const {
    state, view, selected, previewView, selectedLive, selectedBlockReason,
    confirmOpen, setConfirmOpen, setDismissOpen, setRetryOpen, select,
  } = ctrl

  if (state.status !== 'ready' || (view?.incidents.length ?? 0) === 0) return null

  return (
    <>
      {(view?.running.length ?? 0) > 0 && (
        <Banner kind="info">{t('recovery.runningHint')}</Banner>
      )}

      <Card className={css.card}>
        <div className={css.groupLabel}>{t('recovery.incident.title')}</div>
        <div className={css.snapshotList} role="listbox" aria-label={t('recovery.incident.title')}>
          <div className={css.snapshotRowHeader}>
            <span>{t('recovery.incident.operationType')}</span>
            <span>{t('recovery.incident.createdAt')}</span>
            <span>{t('recovery.incident.decision')}</span>
            <span>{t('recovery.incident.state')}</span>
          </div>
          {view!.incidents.map((incident) => {
            const selectedRow = incident.operationId === state.selectedOperationId
            return (
              <div key={incident.operationId} className={css.snapshotRow} role="option" aria-selected={selectedRow} data-active={selectedRow ? '' : undefined}>
                <button
                  type="button"
                  className={css.snapshotRowMain}
                  disabled={state.running}
                  onClick={() => { select(incident.operationId) }}
                >
                  <span title={incident.operationId}>{incident.operationType}</span>
                  <span>{new Date(incident.createdAt).toLocaleString()}</span>
                  <span><Badge kind={decisionBadgeKind(incident.decision)}>{decisionLabel(t, incident.decision)}</Badge></span>
                  <span>{incidentStateLabel(t, incident.state)}</span>
                </button>
              </div>
            )
          })}
        </div>
      </Card>

      <Stepper
        ariaLabel={t('recovery.flow.label')}
        steps={recoveryFlowSteps(
          {
            selected: state.selectedOperationId !== null,
            confirming: confirmOpen,
            running: state.running,
            verified: state.verifyResult !== null,
          },
          {
            list: t('recovery.flow.list'),
            preview: t('recovery.flow.preview'),
            confirm: t('recovery.flow.confirm'),
            execute: t('recovery.flow.execute'),
            verify: t('recovery.flow.verify'),
          },
        )}
      />

      {selected !== undefined && (
        <Card className={css.card}>
          <div className={css.kvRow}>
            <span className={css.kvKey}>{t('recovery.incident.operationId')}</span>
            <span className={`${css.kvValue} ${css.mono}`} title={selected.operationId}>{selected.operationId}</span>
          </div>
          {selected.reason !== '' && (
            <div className={css.kvRow}>
              <span className={css.kvKey}>{t('recovery.incident.reason')}</span>
              <span className={css.kvValue}>{selected.reason}</span>
            </div>
          )}

          <div className={css.groupLabel}>{t('recovery.snapshot.title')}</div>
          {selected.snapshotId !== null && selected.snapshotId !== '' ? (
            <div className={css.statRow}>
              <Badge kind="info">{t('recovery.currentState.hasSnapshot')}</Badge>
              <span className={css.hint} title={selected.snapshotId}>{selected.snapshotId}</span>
            </div>
          ) : (
            <div className={css.statRow}>
              <Badge kind="error">{t('recovery.currentState.noSnapshot')}</Badge>
            </div>
          )}

          {previewView !== null && (
            <div className={css.kvRow}>
              <span className={css.kvKey}>{t('recovery.environment.title')}</span>
              <Badge kind={previewView.environmentCompatible ? 'ok' : 'error'}>
                {previewView.environmentCompatible ? t('recovery.environment.compatible') : t('recovery.environment.incompatible')}
              </Badge>
            </div>
          )}

          {state.previewLoading && <Spinner label={t('recovery.preview.loading')} />}

          {previewView !== null && (
            <>
              <div className={css.statRow}>
                <span className={css.groupLabel}>{t('recovery.preview.title')}</span>
                <span className={css.hint}>{t('recovery.preview.hint')}</span>
              </div>
              {previewView.snapshotVerdict !== null && (
                <div className={css.kvRow}>
                  <span className={css.kvKey}>{t('recovery.snapshot.verdict')}</span>
                  <Badge kind={isSnapshotTrusted(previewView.snapshotVerdict) ? 'ok' : 'warn'}>
                    {snapshotVerdictLabel(t, previewView.snapshotVerdict)}
                  </Badge>
                </div>
              )}
              {previewView.snapshotMeta !== null && (
                <div className={css.kvRow}>
                  <span className={css.kvKey}>{t('recovery.snapshot.createdAt')}</span>
                  <span className={css.kvValue}>{new Date(previewView.snapshotMeta.createdAt).toLocaleString()}</span>
                </div>
              )}
            </>
          )}

          {state.verifyResult !== null && (
            <>
              <div className={css.groupLabel}>{t('recovery.verify.title')}</div>
              <div className={css.statRow}>
                <Badge kind={verdictBadgeKind(state.verifyResult.verdict)}>
                  {verdictLabel(t, state.verifyResult.verdict)}
                </Badge>
                <span className={css.hint}>{t(`recovery.verify.terminal.${state.verifyResult.terminal === 'ROLLED_BACK' ? 'rolledBack' : state.verifyResult.terminal === 'RECOVERED' ? 'recovered' : 'needsAttention'}`)}</span>
              </div>
              {state.verifyResult.details.length > 0 && (
                <div className={css.reportScroll}>
                  <ul className={css.reportList}>
                    {state.verifyResult.details.map((d, i) => <li key={`detail-${i}`}>{d}</li>)}
                  </ul>
                </div>
              )}
              {state.verifyResult.manualHints.length > 0 && (
                <Banner kind="warn">
                  <strong>{t('recovery.verify.manualHints')}</strong>
                  <ul className={css.reportList}>
                    {state.verifyResult.manualHints.map((h, i) => <li key={`hint-${i}`}>{h}</li>)}
                  </ul>
                </Banner>
              )}
            </>
          )}

          {state.actionError !== null && <Banner kind="error">{state.actionError}</Banner>}

          {selectedLive ? (
            <Banner kind="info">{t('recovery.incident.liveBlocked')}</Banner>
          ) : state.verifyResult === null && selectedBlockReason !== null ? (
            <div className={css.hint}>
              {selectedBlockReason === 'noSnapshot'
                ? t('recovery.incident.blockReason.noSnapshot')
                : t('recovery.incident.blockReason.needsAttention')}
            </div>
          ) : null}

          <div className={css.actionRow}>
            {state.verifyResult === null && (
              <>
                <Button
                  variant="danger"
                  disabled={state.running || selectedLive || !(previewView?.actionable ?? false)}
                  loading={state.running}
                  onClick={() => { setConfirmOpen(true) }}
                >
                  {state.running ? t('recovery.executing') : t('recovery.execute')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={state.running || selectedLive}
                  onClick={() => { setDismissOpen(true) }}
                >
                  {t('recovery.dismiss')}
                </Button>
              </>
            )}
            {state.verifyResult !== null && isVerdictAttention(state.verifyResult.verdict) && (
              <>
                <Button
                  variant="danger"
                  disabled={state.running}
                  onClick={() => { setRetryOpen(true) }}
                >
                  {t('recovery.retry')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={state.running}
                  onClick={() => { setDismissOpen(true) }}
                >
                  {t('recovery.dismiss')}
                </Button>
              </>
            )}
            {state.verifyResult !== null && isVerdictSuccess(state.verifyResult.verdict) && (
              <Banner kind="ok">{t('recovery.completed')}</Banner>
            )}
          </div>
        </Card>
      )}
    </>
  )
}
