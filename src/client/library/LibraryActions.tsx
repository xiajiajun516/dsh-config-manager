/**
 * 产物库的动作层（UI v2 §6.4 / §6.5）—— 产物库面板的兄弟节点，承载动作弹窗。
 *
 * 状态与异步动作分派集中在 `use-library-actions.ts`，本组件只做弹窗装配。
 */
import type { ArtifactCapability, ArtifactRow } from '../../ui/artifact-view.ts'
import { planHasExecutableActions } from '../../ui/snapshots-view.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { SyncApi } from '../sync/sync-api.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Empty, Spinner } from '../common/primitives/ui.tsx'
import { Icon } from '../common/primitives/Icon.tsx'
import { Skeleton, SkeletonList, SkeletonTable } from '../common/feedback/Skeleton.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { ConsultCard } from '../common/data/ConsultCard.tsx'
import type { ArtifactPendingAction } from './ArtifactRow.tsx'
import { RestorePlanView } from './RestorePlanView.tsx'
import { BackupInspectView } from './BackupInspectView.tsx'
import { redact } from '../../security/redaction.ts'
import {
  fileNameOf,
  pullProgressLabel,
  pullTitle,
  resolveRemoteChannelPayload,
  timeText,
  useLibraryActions,
  type LibraryActionTarget,
} from './use-library-actions.ts'
import css from '../config-manager.module.css'

export { resolveRemoteChannelPayload }
export type { LibraryActionTarget }

export interface LibraryActionsProps {
  api: ConfigManagerApi
  syncApi: SyncApi
  t: TranslateNS<'config-manager'>
  target: { capability: ArtifactCapability; row: ArtifactRow } | null
  onDone: () => void
  onChanged: () => void
  onOpenTask: (kind: 'import' | 'market', marketId?: string) => void
  onPendingChange: (pending: ArtifactPendingAction | null) => void
}

export function LibraryActions({ api, syncApi, t, target, onDone, onChanged, onOpenTask, onPendingChange }: LibraryActionsProps) {
  const {
    plan, setPlan, consult, setConsult, pull, setPull, running,
    report, setReport, confirmRestore, setConfirmRestore,
    confirmDelete, setConfirmDelete, inspect, setInspect, execute, doDelete,
  } = useLibraryActions({ api, syncApi, t, target, onDone, onChanged, onOpenTask, onPendingChange })

  return (
    <>
      <Modal
        open={consult !== null}
        onClose={() => { if (consult?.loading !== true) setConsult(null) }}
        title={api.t('consult.title')}
        size="lg"
        busy={consult?.loading === true}
      >
        <Modal.Header
          title={api.t('consult.title')}
          closeLabel={t('common.close')}
          onClose={() => { setConsult(null) }}
          closeDisabled={consult?.loading === true}
        />
        <Modal.Body scroll>
          {consult !== null && (
            <>
              <div className={css.hint}>{fileNameOf(consult.row)}</div>
              {consult.loading && <Skeleton shape="line" count={5} label={api.t('consult.loading')} />}
              {consult.error !== null && <Banner kind="error">{consult.error}</Banner>}
              {consult.report !== null && <ConsultCard report={consult.report} t={api.t} />}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={consult?.loading === true} onClick={() => { setConsult(null) }}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      <Modal
        open={pull !== null}
        onClose={() => { if (pull?.phase !== 'running') setPull(null) }}
        title={pullTitle(pull, t)}
        busy={pull?.phase === 'running'}
      >
        <Modal.Header
          title={pullTitle(pull, t)}
          closeLabel={t('common.close')}
          onClose={() => { setPull(null) }}
          closeDisabled={pull?.phase === 'running'}
          trailing={pull?.phase === 'running'
            ? <Badge kind="info" className={css.pullBadge}>{t('library.pullBadge')}</Badge>
            : undefined}
        />
        <Modal.Body scroll>
          {pull !== null && (
            <>
              <div className={css.pullMeta}>
                <span className={css.pullStatus}>
                  {pull.phase === 'running' && (
                    <Spinner label={pullProgressLabel(pull.mode, t)} />
                  )}
                </span>
                <span className={css.pullName} title={fileNameOf(pull.row)}>{fileNameOf(pull.row)}</span>
              </div>
              {pull.phase === 'running' && (
                <progress
                  className={`${css.progressNative} ${css.pullTrack}`}
                  max={100}
                  aria-label={pullProgressLabel(pull.mode, t)}
                  aria-valuetext={pullProgressLabel(pull.mode, t)}
                />
              )}
              {pull.phase === 'failed' && pull.error !== null && (
                <>
                  <Banner kind="error">{pull.error}</Banner>
                  <div className={css.hint}>{t('library.pullFailedNoWrite')}</div>
                </>
              )}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={pull?.phase === 'running'} onClick={() => { setPull(null) }}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      <Modal
        open={plan !== null}
        onClose={() => { if (!running) setPlan(null) }}
        title={t('snapshots.planTitle')}
        size="lg"
        busy={running}
      >
        <Modal.Header
          title={t('snapshots.planTitle')}
          closeLabel={t('common.close')}
          onClose={() => { setPlan(null) }}
          closeDisabled={running}
        />
        <Modal.Body scroll>
          {plan?.loading === true && <SkeletonTable rows={6} label={t('common.loading')} />}
          {plan?.error !== null && plan?.error !== undefined && <Banner kind="error">{plan.error}</Banner>}
          {plan?.plan != null && plan.plan.actions.length === 0 && <Empty>{t('snapshots.noActions')}</Empty>}
          {plan?.plan != null && plan.plan.actions.length > 0 && (
            <RestorePlanView
              key={plan.snapshotId}
              api={api}
              t={t}
              snapshotId={plan.snapshotId}
              plan={plan.plan}
              changeSummary={plan.changeSummary}
            />
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={running} onClick={() => { setPlan(null) }}>{t('common.cancel')}</Button>
          <Button
            variant="danger"
            disabled={running || !planHasExecutableActions(plan?.plan ?? null)}
            loading={running}
            onClick={() => { setConfirmRestore(true) }}
          >
            {running ? t('snapshots.executing') : t('snapshots.execute')}
          </Button>
        </Modal.Footer>
      </Modal>

      <ConfirmDialog
        open={confirmRestore}
        title={t('snapshots.confirmTitle')}
        message={t('snapshots.confirmRestore')}
        confirmLabel={t('snapshots.execute')}
        cancelLabel={t('common.cancel')}
        danger
        busy={running}
        onConfirm={execute}
        onCancel={() => { setConfirmRestore(false) }}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        title={confirmDelete === null ? t('snapshots.deleteConfirmTitle')
          : confirmDelete.kind === 'backup-file' ? t('backupFiles.deleteConfirmTitle')
            : confirmDelete.kind === 'remote-snapshot' ? t('library.remoteDeleteTitle')
              : t('snapshots.deleteConfirmTitle')}
        message={confirmDelete === null ? undefined
          : confirmDelete.kind === 'backup-file'
            ? t('backupFiles.deleteConfirm', { name: fileNameOf(confirmDelete) })
            : confirmDelete.kind === 'remote-snapshot'
              ? t('library.remoteDeleteConfirm', { time: timeText(confirmDelete) })
              : t('snapshots.deleteConfirm', { time: timeText(confirmDelete) })}
        confirmLabel={confirmDelete === null ? t('snapshots.delete')
          : confirmDelete.kind === 'backup-file' ? t('backupFiles.delete')
            : confirmDelete.kind === 'remote-snapshot' ? t('library.delete')
              : t('snapshots.delete')}
        cancelLabel={t('common.cancel')}
        danger
        onConfirm={doDelete}
        onCancel={() => { setConfirmDelete(null) }}
      >
        {confirmDelete !== null && confirmDelete.kind === 'remote-snapshot' && confirmDelete.badges.includes('current') && (
          <div className={css.confirmNote}>
            <span className={css.confirmNoteIcon} aria-hidden="true"><Icon name="warn" size={14} /></span>
            <span>{t('library.remoteDeleteBaseline')}</span>
          </div>
        )}
      </ConfirmDialog>

      <Modal open={inspect !== null} onClose={() => { setInspect(null) }} title={t('backupFiles.inspect')} size="lg">
        <Modal.Header title={t('backupFiles.inspect')} closeLabel={t('common.close')} onClose={() => { setInspect(null) }} />
        <Modal.Body scroll>
          {inspect !== null && <div className={css.hint} data-testid="inspect-backup-name">{inspect.name}</div>}
          {inspect?.loading === true && <SkeletonList count={3} label={t('backupFiles.inspectLoading')} />}
          {inspect?.error != null && <Banner kind="error">{inspect.error}</Banner>}
          {inspect !== null && !inspect.loading && inspect.result === null && inspect.error === null && <Empty>{t('backupFiles.inspectEmpty')}</Empty>}
          {inspect?.result != null && <BackupInspectView result={inspect.result} t={t} />}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="ghost" onClick={() => { setInspect(null) }}>{t('common.close')}</Button>
        </Modal.Footer>
      </Modal>

      <Modal open={report !== null} onClose={() => { setReport(null) }} title={t('snapshots.reportTitle')} size="lg">
        <Modal.Header title={t('snapshots.reportTitle')} closeLabel={t('common.close')} onClose={() => { setReport(null) }} />
        <Modal.Body scroll>
          {report !== null && (
            <>
              {report.preRestoreDir !== undefined && report.preRestoreDir !== '' && (
                <div className={css.hint}>{t('snapshots.preRestoreDir', { dir: redact(report.preRestoreDir) })}</div>
              )}
              {reportLine(t('snapshots.restored'), report.restored, t)}
              {reportLine(t('snapshots.removedPlugins'), report.removedPlugins, t)}
              {reportLine(t('snapshots.manualHints'), report.manualHints, t, true)}
              {reportLine(t('snapshots.failed'), report.failed.map((f) => ({ path: f.item, text: f.reason })), t, true)}
              {reportLine(t('snapshots.skipped'), report.skipped, t)}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="primary" onClick={() => { setReport(null) }}>{t('snapshots.reportDone')}</Button>
        </Modal.Footer>
      </Modal>
    </>
  )
}

type ReportLineItem = string | { path: string; text: string }

function reportLine(title: string, items: ReportLineItem[], t: TranslateNS<'config-manager'>, warn = false) {
  if (items.length === 0) return null
  return (
    <div className={css.inspectGroup} key={title}>
      <div className={css.groupHeader}>
        <strong className={warn ? `${css.reportGroupTitle} ${css.warnText}` : css.reportGroupTitle}>{title}{t('common.parens', { text: String(items.length) })}</strong>
      </div>
      <div className={css.reportScroll}>
        <ul className={css.reportList}>
          {items.map((item, i) => (
            <li key={`${title}-${i}`} className={css.reportItem}>
              {typeof item === 'string' ? item : (
                <>
                  <span className={css.reportItemPath}>{item.path}:</span>
                  <span>{item.text}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
