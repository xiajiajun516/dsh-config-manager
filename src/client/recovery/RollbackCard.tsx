/**
 * 回滚卡（环境 → 维护与诊断 → 「工作区 + 会话回滚」）—— S1–S7 的界面接线。
 *
 * 状态与异步操作集中在 `use-rollback-ledger.ts`，台账弹窗、预览弹窗与二次确认弹窗
 * 分别拆至 `RollbackLedgerModal.tsx` / `RollbackPreviewModal.tsx` / `RollbackConfirmDialogs.tsx`。
 */
import { useId } from 'react'
import { liveUiT, type UiT } from '../../ui/i18n.ts'
import type { RecoveryPort } from '../../ui/types.ts'
import type { TranslateNS } from '../client-types.ts'
import type { RollbackPointPort } from '../../ui/rollback-view.ts'
import { formatSessionBytes } from '../../ui/session-inventory-view.ts'
import { Badge, Banner, Button, Card, SectionTitle, Switch } from '../common/primitives/ui.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { useRollbackLedger } from './use-rollback-ledger.ts'
import { RollbackLedgerModal } from './RollbackLedgerModal.tsx'
import { RollbackPreviewModal } from './RollbackPreviewModal.tsx'
import { RollbackConfirmDialogs } from './RollbackConfirmDialogs.tsx'
import css from '../config-manager.module.css'

export interface RollbackCardProps {
  /** recovery 端口（rollback-points 方法为 Partial：宿主旧版可能没有这一族）。 */
  recoveryApi: RecoveryPort & Partial<RollbackPointPort>
  t: TranslateNS<'config-manager-recovery'>
  uiT?: UiT
}

export function RollbackCard({ recoveryApi, t, uiT = liveUiT }: RollbackCardProps) {
  const autoSwitchId = useId()
  const ctrl = useRollbackLedger(recoveryApi, t)
  const {
    dyn, hasApi, hasPrefsApi, hasPurgeApi, status, error, busy,
    open, setOpen, prefsBusy, prefsEnabled, prefsDiverged, togglePrefs,
    storage, storageGuidance, ledger, groups, total, load,
    cleanupBusy, setCleanupOpen, setCleanupGuards, cleanupNote,
  } = ctrl

  return (
    <>
      <Card busy={status === 'loading'}>
        <SectionTitle title={t('rollback.title')} tooltip={t('rollback.desc')} />

        {!hasApi && <Banner kind="warn">{t('rollback.apiMissing')}</Banner>}

        {hasPrefsApi && (
          <div className={css.actionRowTop} title={t('rollback.switch.hint')}>
            <Switch
              id={autoSwitchId}
              checked={prefsEnabled === true}
              disabled={prefsBusy || busy || prefsEnabled === null}
              onChange={togglePrefs}
              label={t('rollback.switch.label')}
            />
            <label className={css.toggleLabel} htmlFor={autoSwitchId}>{t('rollback.switch.label')}</label>
            {hasPrefsApi && prefsEnabled === null && <Badge kind="info">{t('rollback.switch.reading')}</Badge>}
            {hasPrefsApi && prefsDiverged && (
              <>
                <Badge kind="warn">{t('rollback.switch.diverged')}</Badge>
                <Button size="sm" variant="ghost" disabled={prefsBusy || busy} loading={prefsBusy} onClick={() => { togglePrefs(true) }}>
                  {t('rollback.switch.apply')}
                </Button>
              </>
            )}
          </div>
        )}

        {storage !== null && !storage.available && (
          <>
            <Banner kind="warn">{t('rollback.code.storage-unavailable')}</Banner>
            {storageGuidance.map((row) => (
              <div key={row.key + (row.detail ?? '')} className={css.hint}>{t(dyn(row.key))}{row.detail !== null ? ' — ' + row.detail : ''}</div>
            ))}
          </>
        )}

        {status === 'loading' && (
          <div className={css.rollbackToolbar} role="status" aria-busy="true" aria-label={t('recovery.loading')}>
            <span className={css.skeletonBar + ' ' + css.rollbackSkeletonSummary} />
            <span className={css.statusSpacer} />
            <span className={css.skeletonBar + ' ' + css.rollbackSkeletonButton} />
            <span className={css.skeletonBar + ' ' + css.rollbackSkeletonButton} />
          </div>
        )}
        {status === 'error' && (
          <ErrorBanner error={error !== null ? error : t('rollback.apiMissing')} onRetry={() => { void load() }} t={uiT} />
        )}

        {status === 'ready' && (
          <>
            <div className={css.rollbackToolbar}>
              <span className={css.rollbackSummary}>
                {t('rollback.summary', { points: total, sessions: groups.length })}
                {ledger !== undefined && (
                  <>
                    <span className={css.rollbackMetaDot} aria-hidden="true"> · </span>
                    {t('rollback.ledger.summary', {
                      records: ledger.records,
                      size: formatSessionBytes(ledger.bytes),
                    })}
                  </>
                )}
              </span>
              <span className={css.statusSpacer} />
              {hasPurgeApi && (
                <Button size="sm" variant="ghost" disabled={busy || cleanupBusy} onClick={() => { setCleanupOpen(true); setCleanupGuards(false) }}>
                  {t('rollback.cleanup')}
                </Button>
              )}
              <Button size="sm" variant="primary" onClick={() => { setOpen(true) }}>
                {t('rollback.dialog.open')}
              </Button>
            </div>
            {ledger !== undefined && ledger.evicted > 0 && (
              <div className={css.statRow}>
                <Badge kind="info">
                  {t('rollback.ledger.budget', {
                    budget: formatSessionBytes(ledger.budgetBytes),
                    evicted: ledger.evicted,
                  })}
                </Badge>
              </div>
            )}
            {ledger !== undefined && ledger.overBudget === true && (
              <Banner kind="warn">
                {t('rollback.ledger.overBudget', {
                  size: formatSessionBytes(ledger.bytes),
                  budget: formatSessionBytes(ledger.budgetBytes),
                })}
              </Banner>
            )}
            {cleanupNote !== null && <div className={css.hint}>{cleanupNote}</div>}
          </>
        )}
      </Card>

      {open && <RollbackLedgerModal ctrl={ctrl} t={t} />}
      <RollbackPreviewModal ctrl={ctrl} t={t} uiT={uiT} />
      <RollbackConfirmDialogs ctrl={ctrl} t={t} />
    </>
  )
}
