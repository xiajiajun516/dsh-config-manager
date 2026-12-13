import type { TranslateNS } from '../client-types.ts'
import { Checkbox } from '../common/primitives/ui.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import type { RollbackLedgerController } from './use-rollback-ledger.ts'

export interface RollbackConfirmDialogsProps {
  ctrl: RollbackLedgerController
  t: TranslateNS<'config-manager-recovery'>
}

export function RollbackConfirmDialogs({ ctrl, t }: RollbackConfirmDialogsProps) {
  const {
    busy, confirmOpen, setConfirmOpen, rewind,
    cleanupOpen, setCleanupOpen, cleanupBusy, cleanupGuards, setCleanupGuards, purge,
    deleteTarget, setDeleteTarget, remove,
  } = ctrl

  return (
    <>
      <ConfirmDialog
        open={confirmOpen}
        title={t('rollback.rewind')}
        message={t('rollback.rewind.confirm')}
        confirmLabel={t('rollback.rewind')}
        cancelLabel={t('common.cancel')}
        danger
        busy={busy}
        onConfirm={rewind}
        onCancel={() => { setConfirmOpen(false) }}
      />

      <ConfirmDialog
        open={cleanupOpen}
        title={t('rollback.cleanup.confirmTitle')}
        message={t('rollback.cleanup.confirmMessage')}
        confirmLabel={t('rollback.cleanup')}
        cancelLabel={t('common.cancel')}
        danger
        busy={cleanupBusy}
        onConfirm={purge}
        onCancel={() => { setCleanupOpen(false) }}
      >
        <Checkbox
          checked={cleanupGuards}
          disabled={cleanupBusy}
          onChange={setCleanupGuards}
          label={t('rollback.cleanup.includeGuards')}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('rollback.delete.confirmTitle')}
        message={t('rollback.delete.confirmMessage')}
        confirmLabel={t('rollback.delete')}
        cancelLabel={t('common.cancel')}
        danger
        busy={busy}
        onConfirm={remove}
        onCancel={() => { setDeleteTarget(null) }}
      />
    </>
  )
}
