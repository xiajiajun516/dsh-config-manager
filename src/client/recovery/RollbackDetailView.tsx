/**
 * 「工作区 + 会话回滚」页内下钻视图（2026-12 环境页健康重构）。
 *
 * 组合自动留点开关、存储异常提示、超预算提示、台账分栏（RollbackLedgerModal inline 模式）
 * 以及预览/确认弹窗。全部状态由外层传入的 `RollbackLedgerController` 持有。
 */
import { useId } from 'react'
import { formatSessionBytes } from '../../ui/session-inventory-view.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, Switch } from '../common/primitives/ui.tsx'
import { RollbackLedgerModal } from './RollbackLedgerModal.tsx'
import type { RollbackLedgerController } from './use-rollback-ledger.ts'
import css from '../config-manager.module.css'

export interface RollbackDetailViewProps {
  ctrl: RollbackLedgerController
  t: TranslateNS<'config-manager-recovery'>
}

export function RollbackDetailView({ ctrl, t }: RollbackDetailViewProps) {
  const autoSwitchId = useId()
  const {
    dyn, hasApi, hasPrefsApi, busy,
    prefsBusy, prefsEnabled, prefsDiverged, togglePrefs,
    storage, storageGuidance, ledger, retention, cleanupNote,
  } = ctrl

  return (
    <div className={css.envDrillContent}>
      {!hasApi && <Banner kind="warn">{t('rollback.apiMissing')}</Banner>}

      {hasPrefsApi && (
        <Card className={css.envInlineBarCard}>
          <div className={css.envInlineBar} title={t('rollback.switch.hint')}>
            <Switch
              id={autoSwitchId}
              checked={prefsEnabled === true}
              disabled={prefsBusy || busy || prefsEnabled === null}
              onChange={togglePrefs}
              label={t('rollback.switch.label')}
            />
            <label className={css.toggleLabel} htmlFor={autoSwitchId}>{t('rollback.switch.label')}</label>
            {prefsEnabled === null && <Badge kind="info">{t('rollback.switch.reading')}</Badge>}
            {prefsDiverged && (
              <>
                <Badge kind="warn">{t('rollback.switch.diverged')}</Badge>
                <Button size="sm" variant="ghost" disabled={prefsBusy || busy} loading={prefsBusy} onClick={() => { togglePrefs(true) }}>
                  {t('rollback.switch.apply')}
                </Button>
              </>
            )}
            <span className={css.statusSpacer} />
            <span className={css.cellMeta}>
              {t('env.health.card.rollback.limits', {
                perSession: String(retention.perSession),
                global: String(retention.total),
              })}
            </span>
          </div>
        </Card>
      )}

      {storage !== null && !storage.available && (
        <Banner kind="warn">
          <div>{t('rollback.code.storage-unavailable')}</div>
          {storageGuidance.map((row) => (
            <div key={row.key + (row.detail ?? '')} className={css.hint}>
              {t(dyn(row.key))}{row.detail !== null ? ' — ' + row.detail : ''}
            </div>
          ))}
        </Banner>
      )}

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

      <RollbackLedgerModal ctrl={ctrl} t={t} inline />
    </div>
  )
}
