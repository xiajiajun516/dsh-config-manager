import type { UiT } from '../../ui/i18n.ts'
import type { TranslateNS } from '../client-types.ts'
import {
  ROLLBACK_MODES,
  rollbackGuidanceRows,
  rollbackModeAvailable,
  rollbackModeKey,
  type RollbackMode,
} from '../../ui/rollback-view.ts'
import { Badge, Button, Checkbox, Spinner } from '../common/primitives/ui.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { Select } from '../common/primitives/Select.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { RollbackDiffPane } from '../rollback/RollbackDiffPane.tsx'
import { RollbackFileChanges } from '../rollback/RollbackFileChanges.tsx'
import type { RollbackLedgerController } from './use-rollback-ledger.ts'
import css from '../config-manager.module.css'

export interface RollbackPreviewModalProps {
  ctrl: RollbackLedgerController
  t: TranslateNS<'config-manager-recovery'>
  uiT: UiT
}

export function RollbackPreviewModal({ ctrl, t, uiT }: RollbackPreviewModalProps) {
  const {
    dyn, target, preview, previewLoading, result, busy, actionError,
    mode, setMode, allowPartial, setAllowPartial, selectedPaths, toggleSelectedPath,
    inlineDiff, verdict, previewWarnings, previewGuidance, previewFiles, previewRemovals,
    previewScope, selectionForeign, selectionBlocked, fileView, rewindRows, rewindCounts,
    outcome, childSession, skipped, canRewind, closePreview, setConfirmOpen,
  } = ctrl

  return (
    <Modal open={target !== null} onClose={closePreview} title={t('rollback.preview')} size="lg" busy={busy}>
      <Modal.Header
        title={t('rollback.preview.title')}
        onClose={closePreview}
        closeLabel={t('common.close')}
        trailing={<span className={css.hint}>{t('rollback.preview.hint')}</span>}
      />
      <Modal.Body scroll>
        {previewLoading && <Spinner label={t('rollback.preview.loading')} />}

        {result === null && preview !== null && (
          <>
            {(previewWarnings.length > 0 || previewGuidance.length > 0) && (
              <div className={css.rollbackWarnings}>
                {previewWarnings.map((warning) => (
                  <div key={warning.key + (warning.detail ?? '')} className={css.hint}>
                    {t(dyn(warning.key))}{warning.detail !== null ? ' — ' + warning.detail : ''}
                  </div>
                ))}
                {previewGuidance.map((guide) => (
                  <div key={guide.key + (guide.detail ?? '')} className={css.hint}>
                    {t(dyn(guide.key))}{guide.detail !== null ? ' — ' + guide.detail : ''}
                  </div>
                ))}
              </div>
            )}

            {previewFiles.length + previewRemovals.length > 0 && (
              <>
                <div className={css.previewChoiceRow}>
                  <span className={css.groupLabel}>{t('rollback.preview.files.title')}</span>
                  <span className={css.previewScope}>
                    <span>{t('rollback.row.files', { n: previewScope.files })}</span>
                    <span className={css.previewScopeStats}>
                      <span className={css.rollbackAdded}>{t('rollback.preview.file.added', { n: String(previewScope.added) })}</span>
                      <span className={css.rollbackRemoved}>{t('rollback.preview.file.removed', { n: String(previewScope.removed) })}</span>
                      {previewScope.removals > 0 && (
                        <span className={css.rollbackDeleted}>{t('rollback.preview.file.deleted')} {String(previewScope.removals)}</span>
                      )}
                    </span>
                  </span>
                </div>
                <div className={`${css.planScroll} ${css.planScrollPadded}`}>
                  <RollbackFileChanges
                    files={previewFiles}
                    removals={previewRemovals}
                    rt={t}
                    view={fileView}
                    selection={{
                      selected: selectedPaths,
                      foreign: selectionForeign,
                      foreignLabel: t('rollback.preview.select.foreign'),
                      toggleLabel: (path: string) => t('rollback.preview.select.toggle', { path }),
                      disabled: busy,
                      onToggle: toggleSelectedPath,
                    }}
                  />
                </div>
                {inlineDiff !== null && (
                  <div className={css.inlineDiffBox}>
                    <RollbackDiffPane state={inlineDiff.state} rt={t} title={inlineDiff.path} />
                  </div>
                )}
              </>
            )}

            <div className={css.field}>
              <span className={css.fieldLabel}>{t('rollback.mode.label')}</span>
              <Select
                value={mode}
                disabled={busy}
                ariaLabel={t('rollback.mode.label')}
                onChange={(next) => { setMode(next as RollbackMode) }}
                options={ROLLBACK_MODES.map((option) => ({
                  value: option,
                  label: t(dyn(rollbackModeKey(option))),
                  disabled: !rollbackModeAvailable(option, verdict.segments),
                }))}
              />
            </div>

            {verdict.incomplete && (
              <Checkbox checked={allowPartial} disabled={busy} onChange={setAllowPartial} label={t('rollback.rewind.allowPartial')} />
            )}
            {!verdict.canRestore && verdict.reasonKey !== null && (
              <div className={css.warnText}>{t(dyn(verdict.reasonKey))}</div>
            )}
          </>
        )}

        {result !== null && (
          <>
            <div className={css.statRow}>
              {outcome !== null && <Badge kind={outcome.badgeKind}>{t(dyn(outcome.key))}</Badge>}
              <span className={css.hint}>
                {t('rollback.rewind.result.counts', { restored: rewindCounts.restored, removed: rewindCounts.removed, failed: rewindCounts.failed, leftovers: rewindCounts.leftovers })}
              </span>
            </div>
            {childSession !== null && <div className={css.hint}>{t(dyn(childSession.key), { id: childSession.id })}</div>}
            {result.guardPointId !== undefined && <div className={css.hint}>{t('rollback.rewind.result.guard', { id: result.guardPointId })}</div>}
            <div className={css.reportScroll + ' ' + css.rollbackScroll}>
              <div className={css.rollbackPoints}>
                {rewindRows.map((segment) => (
                  <div key={segment.state} className={css.rollbackPoint} data-kind="unknown">
                    <div className={css.rollbackPointTop}>
                      <Badge kind={segment.badgeKind}>{t(dyn(segment.labelKey))}</Badge>
                      <span className={css.hint}>{t(dyn(segment.statusKey))}</span>
                    </div>
                    <div className={css.rollbackPointMeta}>
                      <span>{t('rollback.rewind.result.counts', { restored: segment.restored, removed: segment.removedCount, failed: segment.failed, leftovers: segment.leftoversCount })}</span>
                      {segment.childSessionId !== null && <span>{t('rollback.rewind.result.child', { id: segment.childSessionId })}</span>}
                      {segment.foreignSkipped > 0 && (
                        <span>{t('rollback.result.foreignSkipped', { n: segment.foreignSkipped })}</span>
                      )}
                      {segment.selectionSkipped > 0 && (
                        <span>{t('rollback.result.selectionSkipped', { n: segment.selectionSkipped })}</span>
                      )}
                      {segment.mergedCount > 0 && (
                        <span>{t('rollback.result.merged', { n: segment.mergedCount })}</span>
                      )}
                      {segment.conflictCount > 0 && (
                        <span>{t('rollback.result.conflict', { n: segment.conflictCount })}</span>
                      )}
                      {segment.unavailableCount > 0 && (
                        <span>{t('rollback.result.unavailable', { n: segment.unavailableCount })}</span>
                      )}
                      {segment.unclaimedCount > 0 && (
                        <span>{t('rollback.result.unclaimed', { n: segment.unclaimedCount })}</span>
                      )}
                      {segment.unclaimedPaths.map((line) => <span key={'unclaimed:' + line}>{line}</span>)}
                      {segment.concurrentCount > 0 && (
                        <span>{t('rollback.result.concurrent', { n: segment.concurrentCount })}</span>
                      )}
                      {segment.conflictPaths.map((line) => <span key={'conflict:' + line}>{line}</span>)}
                      {segment.detail.map((line) => <span key={line}>{line}</span>)}
                      {segment.guidance.map((row) => (
                        <span key={row.key + (row.detail ?? '')}>{t(dyn(row.key))}{row.detail !== null ? ' — ' + row.detail : ''}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {skipped.length > 0 && (
              <div className={css.hint}>
                {t('rollback.rewind.result.skipped', { list: skipped.map((row) => t(dyn(row.key))).join(' / ') })}
              </div>
            )}
            {rollbackGuidanceRows(result.warnings).map((row) => (
              <div key={row.key + (row.detail ?? '')} className={css.hint}>{t(dyn(row.key))}{row.detail !== null ? ' — ' + row.detail : ''}</div>
            ))}
            {rollbackGuidanceRows(result.guidance).map((row) => (
              <div key={row.key + (row.detail ?? '')} className={css.hint}>{t(dyn(row.key))}{row.detail !== null ? ' — ' + row.detail : ''}</div>
            ))}
            {actionError !== null && <ErrorBanner error={actionError} t={uiT} />}
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        {result === null && (
          <>
            <Button disabled={busy} onClick={closePreview}>{t('common.cancel')}</Button>
            {preview !== null && (
              <>
                <span className={css.statusSpacer} />
                <Button variant="danger" disabled={busy || !canRewind || selectionBlocked} loading={busy} onClick={() => { setConfirmOpen(true) }}>
                  {t('rollback.rewind')}
                </Button>
              </>
            )}
          </>
        )}
        {result !== null && (
          <Button onClick={closePreview}>{t('common.close')}</Button>
        )}
      </Modal.Footer>
    </Modal>
  )
}
