/**
 * 工作副本区（git 专属，对应 mockup `sync-workdir.html`）。
 *
 * 结构：
 *  - 正常态：不渲染（零占位）；
 *  - 刚重建完成（`healedAt !== null`）：通道卡动作行下方一行轻量说明；
 *  - 异常 / 待处理（地址不匹配 / 未推积压 / 状态读不出）：动作行下方一条紧凑告警条 + 「查看详情」打开弹窗；
 *  - 弹窗内承载只读事实（路径 / origin / 未推提交清单）与三条修复出口（relink / adopt / reclone）及「完成」。
 */
import { useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SyncApi, SyncStatusResponse } from './sync-api.ts'
import { Badge, Banner, Button } from '../common/primitives/ui.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { ConfirmDialog } from '../common/primitives/ConfirmDialog.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import {
  canAdoptWorkdir, canRecloneWorkdir, formatSyncUrlPreview, needsWorkdirRelink, workdirBacklog, workdirStateBadgeKind,
  workdirStateKey,
} from '../../ui/sync-settings-view.ts'
import { formatDateTime } from './history-model.ts'
import css from '../config-manager.module.css'

/** 三种出口各自的终局回执（zh/en 都在 sync-locales，禁止在这里拼用户可见文案）。 */
const WORKDIR_TOAST = {
  relink: 'toast.workdirRelinked',
  adopt: 'toast.workdirAdopted',
  reclone: 'toast.workdirRecloned',
} as const

export function WorkDirCard({ t, api, workDir, busy, onChanged }: {
  t: TranslateNS<'config-manager-sync'>
  api: SyncApi
  /** GET /sync/status 的 workDir 字段（非 git 通道 / 未配置时 undefined） */
  workDir: SyncStatusResponse['workDir']
  busy: boolean
  /** 重建成功后重拉状态（调用方负责它的状态源） */
  onChanged: () => void
}) {
  /** 详情与修复弹窗开关 */
  const [detailOpen, setDetailOpen] = useState(false)
  /** 重新克隆的二次确认（破坏性：丢弃未上行的本地提交） */
  const [recloneOpen, setRecloneOpen] = useState(false)
  /** 本次会话里最近一次重建成功的时刻（SY-06 `healed` 态）。 */
  const [healedAt, setHealedAt] = useState<string | null>(null)
  /** 本次发起的出口（relink / adopt / reclone）：请求在途时按钮就地转加载态。 */
  const [pending, setPending] = useState<'relink' | 'adopt' | 'reclone' | null>(null)
  const stateKey = workdirStateKey(workDir)
  const badgeKind = workdirStateBadgeKind(stateKey)
  const facts = workDir !== undefined && 'facts' in workDir ? workDir.facts : null
  const commitRows = facts?.commits ?? null
  const aheadCount = typeof facts?.ahead === 'number' ? facts.ahead : null
  const backlog = workdirBacklog(workDir)
  const backlogBadge = backlog.kind === 'never-synced'
    ? { kind: 'warn' as const, key: 'workdir.backlogNeverSynced' as const }
    : backlog.kind === 'ahead'
      ? { kind: 'warn' as const, key: 'workdir.backlogAhead' as const }
      : null

  const needsAttention = workDir !== undefined && (
    needsWorkdirRelink(workDir)
    || badgeKind === 'warn'
    || backlog.kind === 'ahead'
    || backlog.kind === 'never-synced'
  )

  const reset = async (mode: 'relink' | 'adopt' | 'reclone'): Promise<void> => {
    setRecloneOpen(false)
    setPending(mode)
    try {
      await api.workdirReset(mode === 'reclone' ? { mode, confirm: true } : { mode })
      toast.ok(t(WORKDIR_TOAST[mode]))
      setHealedAt(new Date().toISOString())
      setDetailOpen(false)
      onChanged()
    } catch (err) {
      toast.error(t('toast.workdirResetFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      setPending(null)
    }
  }

  // 正常态且未刚重建过：完全不占通道卡版面（按需出现）
  if (!needsAttention && healedAt === null && !detailOpen && !recloneOpen) return null

  const alertSummary = backlogBadge !== null
    ? t(backlogBadge.key) + (backlog.kind === 'ahead' ? ' ' + String(backlog.ahead) : '')
    : stateKey !== null
      ? t(stateKey)
      : t('workdir.unknown')

  return (
    <>
      {healedAt !== null && (
        <div className={css.hint}>{t('workdir.healedAt', { time: formatDateTime(healedAt) })}</div>
      )}
      {needsAttention && (
        <Banner kind="warn">
          <span>{alertSummary}</span>
          <Button size="sm" onClick={() => { setDetailOpen(true) }}>{t('history.detail')}</Button>
        </Banner>
      )}
      <Modal
        open={detailOpen}
        onClose={() => { setDetailOpen(false) }}
        title={t('workdir.title')}
        busy={pending !== null}
      >
        <Modal.Header
          title={t('workdir.title')}
          onClose={() => { setDetailOpen(false) }}
          closeLabel={t('common.close')}
          closeDisabled={pending !== null}
        />
        <Modal.Body scroll>
          {stateKey !== null && badgeKind !== null && (
            <div className={css.statRow}>
              <Badge kind={badgeKind}>{t(stateKey)}</Badge>
              {backlogBadge !== null && (
                <Badge kind={backlogBadge.kind}>
                  {t(backlogBadge.key)}{backlog.kind === 'ahead' ? ' ' + String(backlog.ahead) : ''}
                </Badge>
              )}
            </div>
          )}
          {aheadCount !== null && aheadCount > 0 && (
            <div className={css.hint}>
              <div>{t('workdir.commitsTitle')}</div>
              {commitRows === null
                ? <div>{t('workdir.commitsUnreadable')}</div>
                : commitRows.map((row) => (
                  <div key={row.sha}>
                    <span className={css.mono}>{row.sha}</span>
                    {row.subject === '' ? null : ' ' + row.subject}
                  </div>
                ))}
              {commitRows !== null && aheadCount > commitRows.length && (
                <div>{t('workdir.commitsMore', { count: String(aheadCount - commitRows.length) })}</div>
              )}
            </div>
          )}
          {workDir === undefined ? (
            <span className={css.categoryDesc}>{t('workdir.unknown')}</span>
          ) : (
            <div className={css.factGrid}>
              <div className={css.factCell} style={{ gridColumn: '1 / -1' }}>
                <span className={css.factLabel}>{t('workdir.path')}</span>
                <span className={css.factValue}>
                  <span className={css.mono}>{formatSyncUrlPreview(facts?.path ?? t('workdir.unknown'))}</span>
                </span>
              </div>
              <div className={css.factCell} style={{ gridColumn: '1 / -1' }}>
                <span className={css.factLabel}>{t('workdir.origin')}</span>
                <span className={css.factValue}>
                  <span className={css.mono}>
                    {facts === null || facts.origin === null ? t('workdir.unknown') : formatSyncUrlPreview(facts.origin)}
                  </span>
                </span>
              </div>
              {(backlog.kind === 'clean' || backlog.kind === 'ahead') && (
                <div className={css.factCell}>
                  <span className={css.factLabel}>{t('workdir.remoteSnapshots')}</span>
                  <span className={css.factValue}>{backlog.remoteSnapshots}</span>
                </div>
              )}
            </div>
          )}
        </Modal.Body>
        <Modal.Footer>
          {needsWorkdirRelink(workDir) && (
            <Button disabled={busy || pending !== null} loading={pending === 'relink'} onClick={() => { void reset('relink') }}>
              {t('workdir.relink')}
            </Button>
          )}
          {canAdoptWorkdir(workDir) && (
            <Button disabled={busy || pending !== null} loading={pending === 'adopt'} onClick={() => { void reset('adopt') }} title={t('workdir.adoptHint')}>
              {t('workdir.adopt')}
            </Button>
          )}
          {canRecloneWorkdir(workDir) && (
            <Button
              variant="danger"
              disabled={busy || pending !== null}
              loading={pending === 'reclone'}
              onClick={() => { setDetailOpen(false); setRecloneOpen(true) }}
            >
              {t('workdir.reclone')}
            </Button>
          )}
          <Button variant="primary" disabled={pending !== null} onClick={() => { setDetailOpen(false) }}>
            {t('mode.pickerDone')}
          </Button>
        </Modal.Footer>
      </Modal>
      <ConfirmDialog
        open={recloneOpen}
        danger
        title={t('workdir.recloneConfirmTitle')}
        message={t('workdir.recloneConfirmMessage')}
        confirmLabel={t('workdir.recloneConfirm')}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        onConfirm={() => reset('reclone')}
        onCancel={() => { setRecloneOpen(false) }}
      />
    </>
  )
}
