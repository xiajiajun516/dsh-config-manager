import type { TranslateNS } from '../client-types.ts'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import type { RecoveryPanelController } from './use-recovery-panel.ts'

export interface RecoveryDialogsProps {
  ctrl: RecoveryPanelController
  t: TranslateNS<'config-manager-recovery'>
}

export function RecoveryDialogs({ ctrl, t }: RecoveryDialogsProps) {
  const {
    state, selected,
    confirmOpen, setConfirmOpen, execute,
    retryOpen, setRetryOpen, retry,
    dismissOpen, setDismissOpen, dismiss,
    rescueConfirmOpen, setRescueConfirmOpen, rescueBusy, enterRescue,
    safeModeConfirmOpen, setSafeModeConfirmOpen, safeModeBusy, clearSafeMode,
    lockConfirmOpen, setLockConfirmOpen, lockBusy, recoverLock,
  } = ctrl

  return (
    <>
      <ConfirmDialog
        open={confirmOpen}
        title={t('recovery.confirm.title')}
        message={selected?.decision === 'rollback-continue'
          ? t('recovery.confirm.rollbackContinue')
          : t('recovery.confirm.message')}
        confirmLabel={t('recovery.execute')}
        cancelLabel={t('common.cancel')}
        danger
        busy={state.running}
        onConfirm={execute}
        onCancel={() => { setConfirmOpen(false) }}
      />

      <ConfirmDialog
        open={retryOpen}
        title={t('recovery.confirm.title')}
        message={t('recovery.confirm.retry')}
        confirmLabel={t('recovery.retry')}
        cancelLabel={t('common.cancel')}
        danger
        busy={state.running}
        onConfirm={retry}
        onCancel={() => { setRetryOpen(false) }}
      />

      <ConfirmDialog
        open={dismissOpen}
        title={t('recovery.confirm.dismissTitle')}
        message={t('recovery.confirm.dismiss')}
        confirmLabel={t('recovery.dismiss')}
        cancelLabel={t('common.cancel')}
        danger
        busy={state.running}
        onConfirm={dismiss}
        onCancel={() => { setDismissOpen(false) }}
      />

      <ConfirmDialog
        open={rescueConfirmOpen}
        title={t('recovery.rescue.confirmTitle')}
        message={t('recovery.rescue.confirm')}
        confirmLabel={t('recovery.rescue.enter')}
        cancelLabel={t('common.cancel')}
        danger
        busy={rescueBusy}
        onConfirm={enterRescue}
        onCancel={() => { setRescueConfirmOpen(false) }}
      />

      <ConfirmDialog
        open={safeModeConfirmOpen}
        title={t('recovery.safeMode.confirmTitle')}
        message={t('recovery.safeMode.confirmMessage')}
        confirmLabel={t('recovery.safeMode.action')}
        cancelLabel={t('common.cancel')}
        danger
        busy={safeModeBusy}
        onConfirm={clearSafeMode}
        onCancel={() => { setSafeModeConfirmOpen(false) }}
      />

      <ConfirmDialog
        open={lockConfirmOpen}
        title={t('recovery.lock.confirmTitle')}
        message={t('recovery.lock.confirmMessage')}
        confirmLabel={t('recovery.lock.action')}
        cancelLabel={t('common.cancel')}
        danger
        busy={lockBusy}
        onConfirm={recoverLock}
        onCancel={() => { setLockConfirmOpen(false) }}
      />
    </>
  )
}
