/**
 * Recovery 面板（Phase 5 §10.2）：引导式恢复工作流与维护诊断页。
 *
 * 状态与异步动作集中在 `use-recovery-panel.ts`，事故列表与详情在
 * `RecoveryIncidentSection.tsx`，6 个二次确认弹窗在 `RecoveryDialogs.tsx`。
 */
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, FoldToggle, SectionTitle, StatusDot } from '../common/primitives/ui.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import { DiskUsageCard } from './DiskUsageCard.tsx'
import { RollbackCard } from './RollbackCard.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import type { IncidentApi } from './incident-api.ts'
import { CoverageAuditCard } from './CoverageAuditCard.tsx'
import { IncompleteCopiesSection } from './IncompleteCopiesSection.tsx'
import { SessionHealthCard } from './SessionHealthCard.tsx'
import type { LayoutRecoveryApi } from './recovery-api.ts'
import { crashAdviceKey, crashReasonKey, formatRecoveryTime, rescueHintKey } from './recovery-view.ts'
import { useRecoveryPanel } from './use-recovery-panel.ts'
import { RecoveryIncidentSection, incidentStateLabel } from './RecoveryIncidentSection.tsx'
import { RecoveryDialogs } from './RecoveryDialogs.tsx'
import css from '../config-manager.module.css'

const RESCUE_BODY_ID = 'dcm-rescue-mode-body'

export interface RecoveryPanelProps {
  incidentApi: IncidentApi
  recoveryApi: LayoutRecoveryApi
  t: TranslateNS<'config-manager-recovery'>
  copyT?: TranslateNS<'config-manager'>
  diskApi: import('../api.ts').ConfigManagerApi
}

export function RecoveryPanel(props: RecoveryPanelProps) {
  const { recoveryApi, incidentApi, t, diskApi } = props
  const ctrl = useRecoveryPanel(recoveryApi, incidentApi, t)
  const {
    state, view, crash, rescue, incidentError, needsAttention,
    anyWrite, lockBusy, safeModeBusy, rescueOn, rescueOff, rescueOpen, setRescueOpen,
    setRescueConfirmOpen, setSafeModeConfirmOpen, setLockConfirmOpen,
    load, loadIncident, exitRescue,
  } = ctrl

  return (
    <div className={css.viewBody}>
      <SectionTitle
        title={t('view.recovery')}
        subtitle={needsAttention ? t('recovery.requiredHint') : undefined}
        action={(
          <Button size="sm" loading={state.status === 'loading'} onClick={load}>
            <RefreshIcon size={12} />{' '}{t('recovery.refresh')}
          </Button>
        )}
      />

      {crash?.crashed === true && (
        <Banner kind="error">
          <div className={css.statRow}>
            <strong>{t('recovery.crash.title')}</strong>
            <Badge kind="error">{t(crashReasonKey(crash.crashReason))}</Badge>
          </div>
          {crashAdviceKey(crash.advice) !== 'recovery.crash.advice.none' && <div className={css.hint}>{t(crashAdviceKey(crash.advice))}</div>}
          {crash.lastGoodAt !== null && (
            <div className={css.hint}>{t('recovery.crash.lastGood', { time: formatRecoveryTime(crash.lastGoodAt) })}</div>
          )}
          {rescue?.active !== true && (
            <div className={css.actionRow}>
              <Button variant="danger" disabled={anyWrite} loading={rescueOn} onClick={() => { setRescueConfirmOpen(true) }}>{t('recovery.rescue.enter')}</Button>
            </div>
          )}
        </Banner>
      )}

      {incidentError !== null && (
        <ErrorBanner error={incidentError} onRetry={loadIncident} t={diskApi.t} />
      )}

      {view?.recoveryRequired === true && (
        <Banner kind="error">
          {view.safeModeBlocked ? t('recovery.currentState.safeMode') : t('recovery.currentState.itemsOnly')}
        </Banner>
      )}

      {state.status === 'loading' && <Skeleton shape="row" count={1} label={t('recovery.loading')} />}

      {state.status === 'error' && (
        <ErrorBanner error={state.error ?? t('common.unknownError')} onRetry={load} t={diskApi.t} />
      )}

      {state.status === 'ready' && view?.safeModeStuck === true && (
        <Card className={css.card}>
          <div className={css.groupLabel} title={t('recovery.safeMode.detail')}>{t('recovery.safeMode.title')}</div>
          <div className={css.actionRow}>
            <Button variant="danger" disabled={anyWrite} loading={safeModeBusy} onClick={() => { setSafeModeConfirmOpen(true) }}>
              {safeModeBusy ? t('recovery.safeMode.busy') : t('recovery.safeMode.action')}
            </Button>
          </div>
        </Card>
      )}

      {state.status === 'ready' && view?.recoveryRequired !== true && view?.incompleteCopiesNotice !== 'unreadable' && (
        <div className={css.statusLine + ' ' + css.recoveryEmptyBar} role="status"><StatusDot kind="ok" /><span>{t('recovery.empty')}</span></div>
      )}

      {state.status === 'ready' && view?.lock != null && (
        <Card className={css.card}>
          <div className={css.groupLabel}>{t('recovery.lock.title')}</div>
          <div className={css.hint}>
            {view.lock.state === 'STALE_LOCK_DETECTED' ? t('recovery.lock.detailStale') : t('recovery.lock.detailUnknown')}
          </div>
          <div className={css.actionRow}>
            <Button variant="danger" disabled={anyWrite} loading={lockBusy} onClick={() => { setLockConfirmOpen(true) }}>
              {lockBusy ? t('recovery.lock.busy') : t('recovery.lock.action')}
            </Button>
          </div>
        </Card>
      )}

      {state.status === 'ready' && (view?.activeOperations.length ?? 0) > 0 && (
        <Card className={css.card}>
          <div className={css.groupLabel}>{t('recovery.live.title')}</div>
          <div className={css.snapshotList}>
            {view!.activeOperations.map((op) => (
              <div key={op.operationId} className={css.snapshotRow}>
                <span className={css.snapshotRowMain} title={op.operationId}>
                  <span>{op.operationType}</span>
                  <span>{new Date(op.startedAt).toLocaleString()}</span>
                  <span><Badge kind="info">{incidentStateLabel(t, op.state)}</Badge></span>
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <RecoveryIncidentSection ctrl={ctrl} t={t} />

      {rescue !== null && (
        <Card>
          <div className={css.statRow}>
            <strong title={t('recovery.rescue.desc')}>{t('recovery.rescue.title')}</strong>
            <Badge kind={rescue.active ? 'warn' : 'ok'}>
              {rescue.active ? t('recovery.rescue.activeBadge') : t('recovery.rescue.inactive')}
            </Badge>
            {rescue.stale && <Badge kind="warn">{t('recovery.rescue.stale')}</Badge>}
            <span className={css.statusSpacer} />
            {rescue.active
              ? <Button variant="danger" disabled={anyWrite} loading={rescueOff} onClick={exitRescue}>{t('recovery.rescue.exit')}</Button>
              : <Button variant="danger" disabled={anyWrite} onClick={() => { setRescueConfirmOpen(true) }}>{t('recovery.rescue.enter')}</Button>}
            {rescue.active && (
              <FoldToggle
                open={rescueOpen}
                controls={RESCUE_BODY_ID}
                onToggle={() => { setRescueOpen((v) => !v) }}
                expandLabel={t('common.expand')}
                collapseLabel={t('common.collapse')}
              />
            )}
          </div>
          <div className={css.hint}>{t('recovery.rescue.short')}</div>
          <Collapse open={rescueOpen} id={RESCUE_BODY_ID}>
            {rescue.active && (
              <div className={css.hint}>
                {t(rescue.applied ? 'recovery.rescue.applied' : 'recovery.rescue.active', { time: formatRecoveryTime(rescue.enteredAt) })}
              </div>
            )}
            {rescue.active && rescue.applied && <div className={css.hint}>{t(rescueHintKey(rescue))}</div>}
          </Collapse>
        </Card>
      )}

      {view !== null && view.incompleteCopies.length > 0 && (
        <IncompleteCopiesSection
          rows={view.incompleteCopies}
          t={t}
          diskApi={props.diskApi}
          recoveryApi={props.recoveryApi}
          onChanged={load}
        />
      )}

      {view !== null && view.incompleteCopiesNotice === 'unreadable' && (
        <Card>
          <SectionTitle title={t('recovery.incomplete.unreadable.title')} />
          <Banner kind="warn">{t('recovery.incomplete.unreadable.hint')}</Banner>
          <div className={css.actionRow}>
            <Button onClick={load}>{t('common.retry')}</Button>
          </div>
        </Card>
      )}

      <DiskUsageCard api={props.diskApi} />
      <CoverageAuditCard api={props.diskApi} />
      <SessionHealthCard recoveryApi={recoveryApi} t={t} copyT={props.copyT} diskApi={props.diskApi} />
      <RollbackCard recoveryApi={recoveryApi} t={t} uiT={diskApi.t} />

      <RecoveryDialogs ctrl={ctrl} t={t} />
    </div>
  )
}
