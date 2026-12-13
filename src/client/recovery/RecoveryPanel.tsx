/**
 * 环境页 · 健康（2026-12 重构）：顶部状态条 + 异常处置区 + 2×2 诊断概览卡 + 页内下钻详情。
 *
 * - 健康态：绿色状态条（左：状态文案；右：上次体检时刻 / 刷新 + 低调救援模式入口）+ 2×2 四张概览卡
 *   （布局归位 / 覆盖面体检 / 会话体检 / 工作区 + 会话回滚）。
 * - 异常态：崩溃归因 / SAFE MODE / 未解决事故 / 残留锁 / 已开启的救援模式 / 复制残留自动置顶在 2×2 上方，
 *   保证救援可达性不变量。
 * - 页内下钻：点击任意概览卡进入对应全画布详情视图，顶栏提供「← 返回健康」与上下文动作；
 *   磁盘占用与清理已独立为环境页「空间」子视图。
 */
import { useEffect, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { UiTextKey } from '../../ui/i18n.ts'
import { formatSessionBytes } from '../../ui/session-inventory-view.ts'
import {
  buildCoverageCardSummary,
  buildLayoutCardSummary,
  buildRollbackCardSummary,
  buildSessionHealthCardSummary,
  formatCountNumber,
  formatLastCheckTime,
  type EnvironmentHealthDetail,
} from '../../ui/environment/health-view.ts'
import { Badge, Banner, Button, Card, FoldToggle, IconButton, StatusDot } from '../common/primitives/ui.tsx'
import { PageHeader, SectionCard } from '../common/layout/index.ts'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { Icon, RefreshIcon } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import type { IncidentApi } from './incident-api.ts'
import { CoverageAuditCard } from './CoverageAuditCard.tsx'
import { IncompleteCopiesSection } from './IncompleteCopiesSection.tsx'
import { SessionHealthDialog } from './SessionHealthDialog.tsx'
import { SessionLayoutSection } from './SessionLayoutSection.tsx'
import { RollbackDetailView } from './RollbackDetailView.tsx'
import { RollbackPreviewModal } from './RollbackPreviewModal.tsx'
import { RollbackConfirmDialogs } from './RollbackConfirmDialogs.tsx'
import type { LayoutRecoveryApi } from './recovery-api.ts'
import { crashAdviceKey, crashReasonKey, formatRecoveryTime, rescueHintKey } from './recovery-view.ts'
import { useRecoveryPanel } from './use-recovery-panel.ts'
import { useRollbackLedger } from './use-rollback-ledger.ts'
import { useEnvironmentHealthData } from './use-environment-health.ts'
import { RecoveryIncidentSection, incidentStateLabel } from './RecoveryIncidentSection.tsx'
import { RecoveryDialogs } from './RecoveryDialogs.tsx'
import css from '../config-manager.module.css'

const RESCUE_BODY_ID = 'dcm-rescue-mode-body'
const EMPTY_COPY_T: TranslateNS<'config-manager'> = ((key: string) => key) as TranslateNS<'config-manager'>

export interface RecoveryPanelProps {
  incidentApi: IncidentApi
  recoveryApi: LayoutRecoveryApi
  t: TranslateNS<'config-manager-recovery'>
  copyT?: TranslateNS<'config-manager'>
  diskApi: import('../api.ts').ConfigManagerApi
}

export function RecoveryPanel(props: RecoveryPanelProps) {
  const { recoveryApi, incidentApi, t, diskApi } = props
  const clipboardT = props.copyT ?? EMPTY_COPY_T
  const uiT = diskApi.t

  const ctrl = useRecoveryPanel(recoveryApi, incidentApi, t)
  const {
    state, view, crash, rescue, incidentError,
    anyWrite, lockBusy, safeModeBusy, rescueOn, rescueOff, rescueOpen, setRescueOpen,
    setRescueConfirmOpen, setSafeModeConfirmOpen, setLockConfirmOpen,
    load, loadIncident, exitRescue,
  } = ctrl

  const health = useEnvironmentHealthData(recoveryApi, diskApi)
  const rollbackCtrl = useRollbackLedger(recoveryApi, t)

  const [detailView, setDetailView] = useState<EnvironmentHealthDetail | null>(null)
  const [coverageRefreshSignal, setCoverageRefreshSignal] = useState(0)
  const [coverageDrillLoading, setCoverageDrillLoading] = useState(false)

  // 从聊天入口或命令面板直达回滚台账时，自动切入回滚下钻视图
  useEffect(() => {
    if (rollbackCtrl.open) {
      setDetailView('rollback')
      rollbackCtrl.setOpen(false)
    }
  }, [rollbackCtrl.open, rollbackCtrl.setOpen])

  // 进入会话体检详情时懒探一次 ZIP 导出可用性
  useEffect(() => {
    if (detailView === 'sessions') health.ensureZipProbe()
  }, [detailView, health.ensureZipProbe])

  // 主状态加载完成时同步更新时间
  useEffect(() => {
    if (state.status === 'ready') health.setLastCheckedAt((prev) => prev ?? Date.now())
  }, [state.status, health.setLastCheckedAt])

  const refreshAll = (): void => {
    load()
    health.loadCoverage(true)
    health.loadSessions(true)
    rollbackCtrl.load({ keep: true })
    health.setLastCheckedAt(Date.now())
  }

  const layoutVm = buildLayoutCardSummary(health.sessionResponse, health.layoutPlan)
  const coverageVm = buildCoverageCardSummary(health.coverageReport)
  const sessionsVm = buildSessionHealthCardSummary(health.sessionResponse)
  const rollbackVm = buildRollbackCardSummary({
    ready: rollbackCtrl.status === 'ready',
    points: rollbackCtrl.total,
    sessions: rollbackCtrl.groups.length,
    ledgerBytes: rollbackCtrl.ledger?.bytes ?? null,
    autoEnabled: rollbackCtrl.hasPrefsApi ? rollbackCtrl.prefsEnabled : null,
    limits: rollbackCtrl.retention,
  })

  const lastCheckText = formatLastCheckTime(health.lastCheckedAt)
  const isHealthyBar = state.status === 'ready'
    && view?.recoveryRequired !== true
    && view?.incompleteCopiesNotice !== 'unreadable'
    && crash?.crashed !== true
    && rescue?.active !== true

  const coverageUnknown = uiT('coverageAudit.unknown')
  const fmtCoverageCount = (known: boolean, count: number | null): string =>
    known && count !== null ? (formatCountNumber(count) ?? String(count)) : coverageUnknown

  // —— 页内下钻视图 ——
  if (detailView !== null) {
    const drillTitle =
      detailView === 'layout' ? t('env.health.card.layout.title')
        : detailView === 'coverage' ? t('env.health.card.coverage.title')
          : detailView === 'sessions' ? t('env.health.card.sessions.title')
            : t('env.health.card.rollback.title')

    const drillActions = detailView === 'layout' ? (
      <Button size="sm" variant="ghost" loading={health.sessionLoading} onClick={() => { health.loadSessions(true) }}>
        <RefreshIcon size={12} />{' '}{t('recovery.refresh')}
      </Button>
    ) : detailView === 'coverage' ? (
      <Button
        size="sm"
        variant="ghost"
        loading={coverageDrillLoading}
        disabled={coverageDrillLoading}
        onClick={() => { setCoverageRefreshSignal((n) => n + 1) }}
      >
        <RefreshIcon size={12} />{' '}{uiT('coverageAudit.refresh')}
      </Button>
    ) : detailView === 'sessions' ? (
      <Button
        size="sm"
        variant={health.sessionResponse === null ? 'primary' : 'ghost'}
        loading={health.sessionLoading}
        disabled={health.sessionLoading}
        onClick={() => { health.loadSessions(true) }}
        title={t('sessions.desc')}
      >
        <RefreshIcon size={12} />{' '}
        {health.sessionLoading
          ? t('sessions.scanning')
          : health.sessionResponse === null ? t('sessions.scan') : t('sessions.rescan')}
      </Button>
    ) : (
      <span className={css.envDrillActions}>
        {rollbackCtrl.hasPurgeApi && (
          <Button
            size="sm"
            variant="ghost"
            disabled={rollbackCtrl.busy || rollbackCtrl.cleanupBusy}
            onClick={() => { rollbackCtrl.setCleanupOpen(true); rollbackCtrl.setCleanupGuards(false) }}
          >
            {t('rollback.cleanup')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={rollbackCtrl.busy || rollbackCtrl.refreshing}
          loading={rollbackCtrl.refreshing}
          onClick={() => { rollbackCtrl.load({ keep: true }) }}
        >
          <RefreshIcon size={12} />{' '}{t('rollback.refresh')}
        </Button>
      </span>
    )

    return (
      <div className={css.envDrillShell}>
        <PageHeader
          onBack={() => { setDetailView(null) }}
          backLabel={t('env.health.back')}
          title={drillTitle}
          actions={drillActions}
        />

        <div className={css.envDrillBody}>
          {detailView === 'layout' && (
            <SessionLayoutSection
              recoveryApi={recoveryApi}
              t={t}
              response={health.sessionResponse}
              loading={health.sessionLoading}
              inline
              onScan={() => { health.loadSessions(true) }}
            />
          )}
          {detailView === 'coverage' && (
            <CoverageAuditCard
              api={diskApi}
              inline
              refreshSignal={coverageRefreshSignal}
              onLoadingChange={setCoverageDrillLoading}
            />
          )}
          {detailView === 'sessions' && (
            <SessionHealthDialog
              open
              inline
              hideLayoutSection
              onClose={() => { setDetailView(null) }}
              recoveryApi={recoveryApi}
              t={t}
              clipboardT={clipboardT}
              response={health.sessionResponse}
              loading={health.sessionLoading}
              error={health.sessionError}
              onScan={() => { health.loadSessions(true) }}
              zipProbe={health.zipProbe}
              api={diskApi}
            />
          )}
          {detailView === 'rollback' && (
            <RollbackDetailView ctrl={rollbackCtrl} t={t} />
          )}
        </div>

        <RollbackPreviewModal ctrl={rollbackCtrl} t={t} uiT={uiT} />
        <RollbackConfirmDialogs ctrl={rollbackCtrl} t={t} />
        <RecoveryDialogs ctrl={ctrl} t={t} />
      </div>
    )
  }

  // —— 2×2 健康概览视图 ——
  return (
    <div className={css.pageContent}>
      {/* 顶部状态条：健康态绿色细条 + 上次体检时刻 + 刷新 + 低调救援入口 */}
      {state.status === 'loading' && <Skeleton shape="row" count={1} label={t('recovery.loading')} />}

      {state.status === 'error' && (
        <ErrorBanner error={state.error ?? t('common.unknownError')} onRetry={load} t={uiT} />
      )}

      {isHealthyBar && (
        <div className={css.envHealthStatusBar} role="status">
          <StatusDot kind="ok" />
          <span className={css.envHealthStatusText}>{t('recovery.empty')}</span>
          <span className={css.statusSpacer} />
          {lastCheckText !== null && (
            <span className={css.envHealthLastCheck}>{t('env.health.lastCheck', { time: lastCheckText })}</span>
          )}
          <IconButton
            icon={<RefreshIcon size={13} />}
            label={t('recovery.refresh')}
            disabled={health.coverageLoading || health.sessionLoading}
            onClick={refreshAll}
          />
          {rescue !== null && !rescue.active && (
            <Button
              size="sm"
              variant="ghost"
              disabled={anyWrite}
              title={t('recovery.rescue.desc')}
              onClick={() => { setRescueConfirmOpen(true) }}
            >
              {t('recovery.rescue.title')}
            </Button>
          )}
        </div>
      )}

      {/* —— 异常与事故处置区（仅异常/已开启救援时置顶展示） —— */}
      {crash?.crashed === true && (
        <Banner kind="error">
          <div className={css.statRow}>
            <strong>{t('recovery.crash.title')}</strong>
            <Badge kind="error">{t(crashReasonKey(crash.crashReason))}</Badge>
          </div>
          {crashAdviceKey(crash.advice) !== 'recovery.crash.advice.none' && (
            <div className={css.hint}>{t(crashAdviceKey(crash.advice))}</div>
          )}
          {crash.lastGoodAt !== null && (
            <div className={css.hint}>{t('recovery.crash.lastGood', { time: formatRecoveryTime(crash.lastGoodAt) })}</div>
          )}
          {rescue?.active !== true && (
            <div className={css.actionRow}>
              <Button variant="danger" disabled={anyWrite} loading={rescueOn} onClick={() => { setRescueConfirmOpen(true) }}>
                {t('recovery.rescue.enter')}
              </Button>
            </div>
          )}
        </Banner>
      )}

      {incidentError !== null && (
        <ErrorBanner error={incidentError} onRetry={loadIncident} t={uiT} />
      )}

      {view?.recoveryRequired === true && (
        <Banner kind="error">
          <div className={css.statRow}>
            <span>{view.safeModeBlocked ? t('recovery.currentState.safeMode') : t('recovery.currentState.itemsOnly')}</span>
            <span className={css.statusSpacer} />
            <Button size="sm" variant="ghost" onClick={refreshAll}>
              <RefreshIcon size={12} />{' '}{t('recovery.refresh')}
            </Button>
          </div>
        </Banner>
      )}

      {state.status === 'ready' && view?.safeModeStuck === true && (
        <SectionCard title={t('recovery.safeMode.title')} tooltip={t('recovery.safeMode.detail')}>
          <div className={css.actionRow}>
            <Button variant="danger" disabled={anyWrite} loading={safeModeBusy} onClick={() => { setSafeModeConfirmOpen(true) }}>
              {safeModeBusy ? t('recovery.safeMode.busy') : t('recovery.safeMode.action')}
            </Button>
          </div>
        </SectionCard>
      )}

      {state.status === 'ready' && view?.lock != null && (
        <SectionCard title={t('recovery.lock.title')}>
          <div className={css.hint}>
            {view.lock.state === 'STALE_LOCK_DETECTED' ? t('recovery.lock.detailStale') : t('recovery.lock.detailUnknown')}
          </div>
          <div className={css.actionRow}>
            <Button variant="danger" disabled={anyWrite} loading={lockBusy} onClick={() => { setLockConfirmOpen(true) }}>
              {lockBusy ? t('recovery.lock.busy') : t('recovery.lock.action')}
            </Button>
          </div>
        </SectionCard>
      )}

      {state.status === 'ready' && (view?.activeOperations.length ?? 0) > 0 && (
        <SectionCard title={t('recovery.live.title')}>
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
        </SectionCard>
      )}

      <RecoveryIncidentSection ctrl={ctrl} t={t} />

      {rescue !== null && rescue.active && (
        <Card>
          <div className={css.statRow}>
            <strong title={t('recovery.rescue.desc')}>{t('recovery.rescue.title')}</strong>
            <Badge kind="warn">{t('recovery.rescue.activeBadge')}</Badge>
            {rescue.stale && <Badge kind="warn">{t('recovery.rescue.stale')}</Badge>}
            <span className={css.statusSpacer} />
            <Button variant="danger" disabled={anyWrite} loading={rescueOff} onClick={exitRescue}>
              {t('recovery.rescue.exit')}
            </Button>
            <FoldToggle
              open={rescueOpen}
              controls={RESCUE_BODY_ID}
              onToggle={() => { setRescueOpen((v) => !v) }}
              expandLabel={t('common.expand')}
              collapseLabel={t('common.collapse')}
            />
          </div>
          <div className={css.hint}>{t('recovery.rescue.short')}</div>
          <Collapse open={rescueOpen} id={RESCUE_BODY_ID}>
            <div className={css.hint}>
              {t(rescue.applied ? 'recovery.rescue.applied' : 'recovery.rescue.active', { time: formatRecoveryTime(rescue.enteredAt) })}
            </div>
            {rescue.applied && <div className={css.hint}>{t(rescueHintKey(rescue))}</div>}
          </Collapse>
        </Card>
      )}

      {view !== null && view.incompleteCopies.length > 0 && (
        <IncompleteCopiesSection
          rows={view.incompleteCopies}
          t={t}
          diskApi={diskApi}
          recoveryApi={recoveryApi}
          onChanged={load}
        />
      )}

      {view !== null && view.incompleteCopiesNotice === 'unreadable' && (
        <SectionCard title={t('recovery.incomplete.unreadable.title')}>
          <Banner kind="warn">{t('recovery.incomplete.unreadable.hint')}</Banner>
          <div className={css.actionRow}>
            <Button onClick={load}>{t('common.retry')}</Button>
          </div>
        </SectionCard>
      )}

      {/* —— 2×2 诊断概览卡网格 —— */}
      <div className={css.envHealthGrid}>
        {/* Card 1: 布局归位 */}
        <button
          type="button"
          className={css.envHealthCard}
          onClick={() => { setDetailView('layout') }}
        >
          <span className={css.envCardTitle}>{t('env.health.card.layout.title')}</span>
          {!layoutVm.ready && health.sessionLoading ? (
            <span className={css.skeletonBar + ' ' + css.envCardSkeletonMetric} />
          ) : (
            <span className={css.envCardMetric}>
              {layoutVm.pendingCount > 0
                ? t('env.health.card.layout.pending', { count: String(layoutVm.pendingCount) })
                : t('env.health.card.layout.clean')}
            </span>
          )}
          <div className={css.envCardMeta}>
            {layoutVm.ready && (layoutVm.quarantineCount > 0 || layoutVm.needsKeepCount > 0) && (
              <span className={css.envCardLine}>
                {t('env.health.card.layout.sub', {
                  quarantine: String(layoutVm.quarantineCount),
                  keep: String(layoutVm.needsKeepCount),
                })}
              </span>
            )}
            {layoutVm.ready && layoutVm.onlyReportCount > 0 && (
              <span className={css.envCardLine}>
                {t('env.health.card.layout.reportOnly', { count: String(layoutVm.onlyReportCount) })}
                {layoutVm.hasMissingCwd && ` · ${t('env.health.card.layout.noCwd')}`}
              </span>
            )}
            {layoutVm.ready && layoutVm.pendingCount === 0 && layoutVm.onlyReportCount === 0 && (
              <span className={css.envCardLine}>{t('sessions.layout.noCandidates')}</span>
            )}
          </div>
          <span className={css.envCardEnter}>
            {t('env.health.enter')}
            <Icon name="chevronRight" size={12} />
          </span>
        </button>

        {/* Card 2: 覆盖面体检 */}
        <button
          type="button"
          className={css.envHealthCard}
          onClick={() => { setDetailView('coverage') }}
        >
          <span className={css.envCardTitle}>{t('env.health.card.coverage.title')}</span>
          {!coverageVm.ready && health.coverageLoading ? (
            <span className={css.skeletonBar + ' ' + css.envCardSkeletonMetric} />
          ) : (
            <span className={css.envCardMetric}>
              {fmtCoverageCount(coverageVm.covered.known, coverageVm.covered.count)}
            </span>
          )}
          <div className={css.envCardMeta}>
            {coverageVm.ready && (
              <span className={css.envCardLine}>
                {t('env.health.card.coverage.sub', {
                  skipped: fmtCoverageCount(coverageVm.skipped.known, coverageVm.skipped.count),
                  dynamic: fmtCoverageCount(coverageVm.dynamic.known, coverageVm.dynamic.count),
                })}
              </span>
            )}
            {coverageVm.partial && (
              <span className={css.envCardBadgeRow}>
                <Badge kind="warn">{uiT('coverageAudit.partial')}</Badge>
              </span>
            )}
            {coverageVm.partialReasonKey !== null && (
              <span className={css.envCardLine}>
                {uiT(coverageVm.partialReasonKey as UiTextKey)}
              </span>
            )}
          </div>
          <span className={css.envCardEnter}>
            {t('env.health.enter')}
            <Icon name="chevronRight" size={12} />
          </span>
        </button>

        {/* Card 3: 会话体检 */}
        <button
          type="button"
          className={css.envHealthCard}
          onClick={() => { setDetailView('sessions') }}
        >
          <span className={css.envCardTitle}>{t('env.health.card.sessions.title')}</span>
          {!sessionsVm.ready && health.sessionLoading ? (
            <span className={css.skeletonBar + ' ' + css.envCardSkeletonMetric} />
          ) : (
            <span className={css.envCardMetric}>
              {sessionsVm.ready
                ? t('env.health.card.sessions.total', { count: formatCountNumber(sessionsVm.total) ?? String(sessionsVm.total) })
                : '—'}
            </span>
          )}
          <div className={css.envCardMeta}>
            {sessionsVm.ready && (
              <>
                <span className={css.envCardBadgeRow}>
                  <Badge kind={sessionsVm.needsAttention > 0 ? 'warn' : 'ok'}>
                    {t('env.health.card.sessions.issues', { count: String(sessionsVm.needsAttention) })}
                  </Badge>
                  <span className={css.envCardLine}>
                    {t('env.health.card.sessions.struct', { count: String(sessionsVm.structurallyChecked) })}
                  </span>
                </span>
                <span className={css.envCardLine}>
                  {t('env.health.card.sessions.deep', {
                    verified: String(sessionsVm.deepVerified),
                    unverified: String(sessionsVm.deepUnverified),
                  })}
                </span>
              </>
            )}
          </div>
          <span className={css.envCardEnter}>
            {t('env.health.enter')}
            <Icon name="chevronRight" size={12} />
          </span>
        </button>

        {/* Card 4: 工作区 + 会话回滚 */}
        <button
          type="button"
          className={css.envHealthCard}
          onClick={() => { setDetailView('rollback') }}
        >
          <span className={css.envCardTitle}>{t('env.health.card.rollback.title')}</span>
          {!rollbackVm.ready && rollbackCtrl.status === 'loading' ? (
            <span className={css.skeletonBar + ' ' + css.envCardSkeletonMetric} />
          ) : (
            <span className={css.envCardMetric}>
              {rollbackVm.ready
                ? t('env.health.card.rollback.points', { count: String(rollbackVm.points) })
                : '—'}
            </span>
          )}
          <div className={css.envCardMeta}>
            {rollbackVm.ready && (
              <span className={css.envCardLine}>
                {t('env.health.card.rollback.sessions', { count: String(rollbackVm.sessions) })}
                {rollbackVm.ledgerBytes !== null && ` · ${t('env.health.card.rollback.ledger', { size: formatSessionBytes(rollbackVm.ledgerBytes) })}`}
              </span>
            )}
            {rollbackVm.ready && rollbackVm.limits !== null && (
              <span className={css.envCardLine}>
                {rollbackVm.autoEnabled !== null && (
                  <>
                    {t(rollbackVm.autoEnabled ? 'env.health.card.rollback.autoOn' : 'env.health.card.rollback.autoOff')}
                    {' · '}
                  </>
                )}
                {t('env.health.card.rollback.limits', {
                  perSession: String(rollbackVm.limits.perSession),
                  global: String(rollbackVm.limits.total),
                })}
              </span>
            )}
          </div>
          <span className={css.envCardEnter}>
            {t('env.health.enter')}
            <Icon name="chevronRight" size={12} />
          </span>
        </button>
      </div>

      <RollbackPreviewModal ctrl={rollbackCtrl} t={t} uiT={uiT} />
      <RollbackConfirmDialogs ctrl={rollbackCtrl} t={t} />
      <RecoveryDialogs ctrl={ctrl} t={t} />
    </div>
  )
}
