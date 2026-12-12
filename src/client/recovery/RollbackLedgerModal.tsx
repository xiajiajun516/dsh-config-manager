import type { TranslateNS } from '../client-types.ts'
import {
  rollbackRowFileCount,
  rollbackRowHasSessionCursor,
  type RollbackPointGroupView,
} from '../../ui/rollback-view.ts'
import { Badge, Banner, Button, Empty, IconButton } from '../common/primitives/ui.tsx'
import { Icon } from '../common/primitives/Icon.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { groupKeyOf, type RollbackLedgerController } from './use-rollback-ledger.ts'
import css from '../config-manager.module.css'

const NOTICE_SHORT_KEYS: Record<string, string> = {
  'rollback.row.notice.skipped': 'rollback.row.notice.skippedShort',
  'rollback.row.notice.truncated': 'rollback.row.notice.truncatedShort',
}

const sessionHoverText = (group: RollbackPointGroupView): string =>
  [group.title, group.sessionId, group.unitId]
    .filter((part): part is string => typeof part === 'string' && part !== '')
    .join(' · ')

export interface RollbackLedgerModalProps {
  ctrl: RollbackLedgerController
  t: TranslateNS<'config-manager-recovery'>
  /** 页内下钻模式：直接渲染台账内容，不包 Modal 外壳（2026-12 环境页健康重构）。 */
  inline?: boolean
}

export function RollbackLedgerModal({ ctrl, t, inline = false }: RollbackLedgerModalProps) {
  const {
    dyn, status, error, actionError, busy, refreshing, retention,
    groups, total, activeGroup, load, setOpen, setSelectedSession, openPreview, setDeleteTarget,
  } = ctrl

  const ledgerClass = inline ? css.rollbackLedger + ' ' + css.rollbackLedgerInline : css.rollbackLedger

  const bodyContent = (
    <>
        {status === 'loading' && (
          <div className={inline ? css.envDrillContent : undefined} role="status" aria-busy="true" aria-label={t('recovery.loading')}>
            <div className={css.rollbackToolbar}>
              <span className={css.skeletonBar + ' ' + css.rollbackSkeletonSummary} />
              <span className={css.statusSpacer} />
              <span className={css.skeletonBar + ' ' + css.rollbackSkeletonButton} />
            </div>
            <div className={ledgerClass} aria-hidden="true">
              <div className={css.rollbackSessions}>
                {[0, 1, 2].map((i) => (
                  <span key={i} className={css.skeletonBar + ' ' + css.rollbackSkeletonSession} />
                ))}
              </div>
              <div className={css.rollbackLedgerMain}>
                <div className={css.rollbackGroup}>
                  <div className={css.rollbackGroupHead}>
                    <span className={css.skeletonBar + ' ' + css.historySkeletonSections} />
                  </div>
                  <div className={css.rollbackPointsScroll}>
                    {[0, 1, 2].map((i) => (
                      <span key={i} className={css.skeletonBar + ' ' + css.rollbackSkeletonPoint} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        {status === 'error' && (
          <div className={css.actionRow}>
            <Banner kind="error">{error !== null ? error : t('rollback.apiMissing')}</Banner>
            <Button onClick={load}>{t('common.retry')}</Button>
          </div>
        )}

        {actionError !== null && <Banner kind="error">{actionError}</Banner>}

        {status === 'ready' && (
          <>
            {total === 0
              ? <Empty>{t('rollback.list.empty')}</Empty>
              : (
                <div className={ledgerClass}>
                  <div className={css.rollbackSessions} aria-label={t('rollback.sessions.title')}>
                    {groups.map((group) => {
                      const key = groupKeyOf(group)
                      const current = activeGroup !== null && groupKeyOf(activeGroup) === key
                      return (
                        <button
                          key={key}
                          type="button"
                          className={css.rollbackSessionItem}
                          data-active={current ? '' : undefined}
                          aria-current={current ? 'true' : undefined}
                          title={sessionHoverText(group) || t('rollback.group.unknownSession')}
                          onClick={() => { setSelectedSession(key) }}
                        >
                          <span className={group.title === null ? css.rollbackSessionId + ' ' + css.mono : css.rollbackSessionId}>
                            {group.title ?? group.sessionId ?? t('rollback.group.unknownSession')}
                          </span>
                          <span className={css.rollbackSessionMeta}>
                            {t('rollback.group.count', { n: group.rows.length })}
                            {group.latestAtMs !== null && (
                              <>
                                <span className={css.rollbackMetaDot} aria-hidden="true"> · </span>
                                <span className={css.mono}>{new Date(group.latestAtMs).toLocaleString()}</span>
                              </>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  <div className={css.rollbackLedgerMain}>
                    {activeGroup === null
                      ? <Empty>{t('rollback.list.empty')}</Empty>
                      : (
                        <div className={css.rollbackGroup}>
                          <div className={css.rollbackGroupHead}>
                            <span
                              className={activeGroup.title === null ? css.rollbackGroupTitle + ' ' + css.mono : css.rollbackGroupTitle}
                              title={activeGroup.sessionId ?? undefined}
                            >
                              {t('rollback.group.label', { session: activeGroup.title ?? activeGroup.sessionId ?? t('rollback.group.unknownSession') })}
                            </span>
                            <Badge kind="info">{t('rollback.group.count', { n: activeGroup.rows.length })}</Badge>
                            {activeGroup.unitId !== null && (
                              <span className={css.rollbackGroupUnit} title={activeGroup.unitId}>{activeGroup.unitId}</span>
                            )}
                          </div>
                          <div className={css.rollbackPointsScroll + ' ' + css.rollbackPoints}>
                            {activeGroup.rows.map((row) => {
                              const hasCursor = rollbackRowHasSessionCursor(row)
                              return (
                                <div key={row.id} className={css.rollbackPoint} data-kind={row.kind}>
                                  <div className={css.rollbackPointTop}>
                                    <span className={css.rollbackPointTurn}>
                                      {row.turn === null ? t('rollback.turnUnknown') : t('rollback.turn', { n: row.turn })}
                                    </span>
                                    <Badge kind={row.kind === 'guard' ? 'info' : 'ok'} title={t(dyn(row.kindKey))}>
                                      {row.kind === 'guard' ? t('rollback.kind.guardShort') : t(dyn(row.kindKey))}
                                    </Badge>
                                    {row.protected && <Badge kind="warn" title={t('rollback.badge.protected')}>{t('rollback.badge.protected')}</Badge>}
                                    {row.incomplete && <Badge kind="warn" title={t('rollback.badge.incomplete')}>{t('rollback.badge.incomplete')}</Badge>}
                                    {row.segments.flatMap((segment) => segment.noticeKeys.map((key) => {
                                      const full = t(dyn(key), { n: segment.skippedCount })
                                      const shortKey = NOTICE_SHORT_KEYS[key]
                                      const text = shortKey === undefined ? full : t(dyn(shortKey), { n: segment.skippedCount })
                                      return <Badge key={segment.state + key} kind="warn" title={full}>{text}</Badge>
                                    }))}
                                    <div className={css.rollbackPointActions}>
                                      <Button size="sm" disabled={busy} onClick={() => { openPreview(row) }}>{t('rollback.preview')}</Button>
                                      <IconButton
                                        icon={<Icon name="delete" />}
                                        label={t('rollback.delete')}
                                        title={row.removable ? t('rollback.delete') : (row.protected ? t('rollback.badge.protected') : t('rollback.kind.guard'))}
                                        disabled={busy || !row.removable}
                                        danger
                                        onClick={() => { setDeleteTarget(row) }}
                                      />
                                    </div>
                                  </div>
                                  <div className={css.rollbackPointMeta}>
                                    <span className={css.mono}>{new Date(row.createdAtMs).toLocaleString()}</span>
                                    <span className={css.rollbackMetaDot} aria-hidden="true">·</span>
                                    <span>{t('rollback.row.files', { n: rollbackRowFileCount(row) })}</span>
                                    <span className={css.rollbackMetaDot} aria-hidden="true">·</span>
                                    <span title={hasCursor ? t('rollback.row.sessionCursor') : t('rollback.row.noSessionCursor')}>
                                      {hasCursor ? t('rollback.row.sessionShort') : t('rollback.row.workspaceShort')}
                                    </span>
                                    {row.note !== null && (
                                      <span className={css.rollbackPointNote} title={row.note}>{row.note}</span>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              )}
          </>
        )}
    </>
  )

  if (inline) return bodyContent

  return (
    <Modal open onClose={() => { setOpen(false) }} title={t('rollback.dialog.title')} size="lg" busy={busy}>
      <Modal.Header
        title={t('rollback.dialog.title')}
        onClose={() => { setOpen(false) }}
        closeLabel={t('common.close')}
        trailing={(
          <span className={css.shHeaderTrailing}>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || refreshing}
              loading={refreshing}
              onClick={() => { load({ keep: true }) }}
              title={t('rollback.retention.hint', {
                perSession: retention.perSession,
                total: retention.total,
                guardsPerSession: retention.guardsPerSession,
                guards: retention.guards,
              })}
            >
              {t('rollback.refresh')}
            </Button>
          </span>
        )}
      />
      <Modal.Body scroll>{bodyContent}</Modal.Body>
    </Modal>
  )
}
