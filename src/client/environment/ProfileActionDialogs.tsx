import type { ChangeEvent } from 'react'
import { redact } from '../../security/redaction.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Checkbox } from '../common/primitives/ui.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import { useOperationProgress } from '../common/feedback/use-operation-progress.ts'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import {
  bundleLines, dependencyLines, formatBytes, formatProfileTime,
  isIncompleteProfileCopy, issueLabelKey, shapeLabelKey,
} from '../../ui/dsh-profiles-view.ts'
import { copyText, type EnvironmentProfilesController } from './use-environment-profiles.ts'
import css from '../config-manager.module.css'

export interface ProfileActionDialogsProps {
  api: ConfigManagerApi
  ctrl: EnvironmentProfilesController
  t: TranslateNS<'config-manager'>
}

export function ProfileActionDialogs({ api, ctrl, t }: ProfileActionDialogsProps) {
  const {
    state, detail, detailLoading, detailError, patch, closeDetail,
    renameTarget, deleteTarget, stopTarget, copyTarget,
    doDuplicate, doRename, doStop, doDelete,
  } = ctrl
  const copyProgress = useOperationProgress(api, 'profile-copy', state.copying)

  return (
    <>
      <Modal open={state.selectedName !== null} onClose={closeDetail} title={t('profiles.detail')} size="lg" busy={detailLoading}>
        <Modal.Header
          title={state.selectedName !== null ? t('profiles.detailTitle', { name: state.selectedName }) : t('profiles.detail')}
          closeLabel={t('common.close')}
          onClose={closeDetail}
          closeDisabled={false}
        />
        <Modal.Body scroll>
          {detailLoading && <Skeleton count={3} label={t('profiles.loading')} />}
          {detailError !== null && <Banner kind="error">{detailError}</Banner>}
          {detail !== null && (
            <>
              <div className={css.groupLabel}>{t('profiles.detail.info')}</div>
              <div className={css.badgeRow}>
                <Badge kind="info">{t(shapeLabelKey(detail.shape))}</Badge>
                <Badge kind="info">{t('profiles.bundles.count', { count: detail.bundles.length })}</Badge>
                <Badge kind="info">{t('profiles.patchEntries', { count: detail.patchEntryCount })}{t('common.parens', { text: formatBytes(detail.patchBytes) })}</Badge>
                <Badge kind="info">{detail.patchReload === 'startup' ? t('profiles.patchReload.startup') : t('profiles.patchReload.live')}</Badge>
                <Badge kind={detail.hasNodeModules ? 'ok' : 'warn'}>
                  {detail.hasNodeModules ? t('profiles.nodeModules.yes') : t('profiles.nodeModules.no')}
                </Badge>
                {detail.updatedAtMs !== null && <Badge kind="info">{t('profiles.updatedAt', { time: formatProfileTime(detail.updatedAtMs) })}</Badge>}
              </div>
              <div className={css.kvRow}>
                <span className={css.kvKey}>{t('profiles.dir')}</span>
                <span className={css.kvValue}><span className={css.mono}>{detail.dir}</span></span>
                <Button size="sm" variant="ghost" onClick={() => { copyText(detail.dir, t) }}>{t('profiles.copy')}</Button>
              </div>
              {detail.issues.length > 0 && (
                <Banner kind="warn">
                  {detail.issues.map((issue) => <div key={issue}>{t(issueLabelKey(issue))}</div>)}
                </Banner>
              )}
              <div className={css.kvRow}>
                <span className={css.kvKey}>{t('profiles.bundles')}</span>
                <span className={css.kvValue}>
                  {bundleLines(detail).length === 0
                    ? t('profiles.bundles.none')
                    : (
                      <span className={css.detailLines}>
                        {bundleLines(detail).map((line, index) => (
                          <span key={line} className={css.mono}>{index + 1}. {line}</span>
                        ))}
                      </span>
                    )}
                </span>
              </div>
              {dependencyLines(detail).length > 0 && (
                <div className={css.kvRow}>
                  <span className={css.kvKey}>{t('profiles.deps')}</span>
                  <span className={css.kvValue}>
                    <span className={css.detailLines}>
                      {dependencyLines(detail).map((line) => (
                        <span key={line} className={css.mono}>{line}</span>
                      ))}
                    </span>
                  </span>
                </div>
              )}
              <div className={css.groupLabel}>{t('profiles.detail.manifest')}</div>
              <div className={css.reportScroll}>
                <pre className={css.reportText}>{redact(detail.manifest ?? '')}</pre>
              </div>
              <div className={css.groupLabel}>{t('profiles.detail.patch')}</div>
              <div className={css.reportScroll}>
                <pre className={css.reportText}>{detail.patch !== null ? redact(detail.patch) : (detail.patchBytes > 0 ? t('profiles.detail.patchTooLarge') : t('profiles.detail.patchMissing'))}</pre>
              </div>
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="ghost" onClick={closeDetail}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      <ConfirmDialog
        open={copyTarget !== null}
        title={t('profiles.duplicateTitle')}
        message={copyTarget !== null ? t('profiles.duplicateMessage', { name: copyTarget.name }) : undefined}
        confirmLabel={t('profiles.duplicate')}
        cancelLabel={t('common.cancel')}
        busy={state.copying}
        onConfirm={() => { if (copyTarget !== null) doDuplicate(copyTarget) }}
        onCancel={() => { patch({ copyTargetName: null, copyValue: '', error: null }) }}
      >
        <input
          type="text"
          className={css.input}
          value={state.copyValue}
          aria-label={t('profiles.duplicate.nameLabel')}
          disabled={state.copying}
          onChange={(e: ChangeEvent<HTMLInputElement>) => { patch({ copyValue: e.target.value }) }}
        />
        {copyTarget !== null && copyTarget.hasNodeModules && (
          <>
            <Checkbox
              checked={state.copyIncludeModules}
              disabled={state.copying}
              onChange={(checked: boolean) => { patch({ copyIncludeModules: checked, error: null }) }}
              label={t('profiles.duplicate.includeModules')}
            />
            <div className={css.cellMeta}>{t('profiles.duplicate.includeModulesHint')}</div>
          </>
        )}
        {copyTarget !== null && !copyTarget.hasNodeModules && (
          <div className={css.cellMeta}>{t('profiles.duplicate.onlyManifest')}</div>
        )}
        {state.copying && <ProgressBar event={copyProgress} active t={api.t} />}
        {state.error !== null && <span className={css.formError}>{redact(state.error)}</span>}
      </ConfirmDialog>

      {renameTarget !== null && (
        <ConfirmDialog
          open
          title={t('profiles.renameTitle')}
          message={t('profiles.renameMessage', { name: renameTarget.name })}
          confirmLabel={t('profiles.rename')}
          cancelLabel={t('common.cancel')}
          busy={state.renaming}
          onConfirm={() => { if (renameTarget !== null) doRename(renameTarget) }}
          onCancel={() => { patch({ renameTargetName: null, renameValue: '', error: null }) }}
        >
          <input
            type="text"
            className={css.input}
            value={state.renameValue}
            aria-label={t('profiles.renameTitle')}
            onChange={(e: ChangeEvent<HTMLInputElement>) => { patch({ renameValue: e.target.value }) }}
          />
          {state.renaming && <ProgressBar event={null} active t={api.t} />}
          {state.error !== null && <span className={css.formError}>{redact(state.error)}</span>}
        </ConfirmDialog>
      )}

      <ConfirmDialog
        open={stopTarget !== null}
        title={t('profiles.stopTitle')}
        message={stopTarget !== null
          ? t(stopTarget.owned ? 'profiles.stopMessage' : 'profiles.stopMessageExternal', { name: stopTarget.name, port: stopTarget.port ?? '—' })
          : undefined}
        confirmLabel={t('profiles.stop')}
        cancelLabel={t('common.cancel')}
        danger
        busy={state.stopping !== null}
        onConfirm={() => { if (stopTarget !== null) doStop(stopTarget) }}
        onCancel={() => { patch({ stopTargetName: null, error: null }) }}
      >
        {state.stopping !== null && <ProgressBar event={null} active t={api.t} />}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('profiles.deleteTitle')}
        message={deleteTarget !== null
          ? `${isIncompleteProfileCopy(deleteTarget) ? t('profiles.delete.incompleteMessage', { name: deleteTarget.name }) : t('profiles.deleteMessage', { name: deleteTarget.name })}${deleteTarget.isCurrent ? `\n\n${t('profiles.deleteCurrentWarning')}` : ''}`
          : undefined}
        confirmLabel={t('profiles.delete')}
        cancelLabel={t('common.cancel')}
        danger
        busy={state.deleting}
        onConfirm={() => { if (deleteTarget !== null) doDelete(deleteTarget) }}
        onCancel={() => { patch({ deleteTargetName: null, deleteCurrentConfirmed: false, error: null }) }}
      >
        {deleteTarget?.isCurrent === true && (
          <Checkbox
            checked={state.deleteCurrentConfirmed}
            onChange={(checked: boolean) => { patch({ deleteCurrentConfirmed: checked, error: null }) }}
            label={t('profiles.deleteCurrentConfirm')}
          />
        )}
        {state.deleting && <ProgressBar event={null} active t={api.t} />}
        {state.error !== null && <span className={css.formError}>{redact(state.error)}</span>}
      </ConfirmDialog>
    </>
  )
}
