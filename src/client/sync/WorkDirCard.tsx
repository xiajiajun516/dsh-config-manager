/**
 * 工作副本卡（issue #79；t42 物理拆分：渲染段自成文件，主文件只装配）。
 *
 * 为什么需要它：改仓库地址后同步失败时，App 内此前**没有任何自救路径** —— 只能手工
 * `git remote set-url`，或删掉 `<dataDir>/sync/work` 重来。这里给出工作副本的只读事实
 * （路径 / origin / 与配置地址是否一致）与三条出口：
 *  - 「重指向仓库地址」= host 的 relink（非破坏性：只改 git 配置，不碰工作树与本地提交）；
 *  - 「采纳远端历史」= host 的 adopt（issue #104：把远端分支合并进本地工作副本 —— 换仓库 / 远端历史
 *    被重写后两条历史不相交，pull --ff-only 永远失败。不改写本地提交，可 revert，冲突自动 abort）；
 *  - 「重新克隆工作副本」= host 的 reclone（**丢弃未上行的本地提交**）→ danger 二次确认。
 *
 * 约定（与 ChannelClearConfirmDialog 同族）：确认弹窗、宿主调用与终局回执都在本文件内自持，
 * 调用方只传「渲染所需的数据 + 变更通知」；判定在 `src/ui/sync-settings-view.ts`（可测）。
 */
import { useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SyncApi, SyncStatusResponse } from './sync-api.ts'
import { Badge, Button, Card } from '../common/primitives/ui.tsx'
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
  /** 重新克隆的二次确认（破坏性：丢弃未上行的本地提交） */
  const [recloneOpen, setRecloneOpen] = useState(false)
  /**
   * 本次会话里最近一次重建成功的时刻（SY-06 `healed` 态，2026-12-09）。
   *
   * 为什么卡内要留一句而不只是 toast：`reclone` 会跑数十秒，toast 是**结束**时才响的一次性反馈；
   * 用户回来再看这一页时，「重建过没有、什么时候」在卡上看不到，就会怀疑到底成没成。
   * 为什么取本地时刻而不是宿主时间：重建是**本机动作**，宿主不回传完成时间；
   * 本地这一刻就是事实（显示到秒，不编「3 秒前」这种要自己算的措辞）。
   */
  const [healedAt, setHealedAt] = useState<string | null>(null)
  /** 本次发起的出口（relink / adopt / reclone）：请求在途时卡片按钮就地转加载态。
   *  为什么必须有：reclone 要删目录 + 重新 clone（真机可达数十秒），此前点了只有 toast 在**结束**时才响，
   *  用户无从判断是否正在执行，容易重复点击或以为没反应。 */
  const [pending, setPending] = useState<'relink' | 'adopt' | 'reclone' | null>(null)
  const stateKey = workdirStateKey(workDir)
  const badgeKind = workdirStateBadgeKind(stateKey)
  const facts = workDir !== undefined && 'facts' in workDir ? workDir.facts : null
  /** F-2（2026-12-11）：未推提交清单（`null` = 读不出，或本轮没查 detail）；`ahead` 同理 */
  const commitRows = facts?.commits ?? null
  const aheadCount = typeof facts?.ahead === 'number' ? facts.ahead : null
  /** issue #104 建议 3：本地攒了提交、远端却一个快照都没有 —— 这一条必须显式喊出来 */
  const backlog = workdirBacklog(workDir)
  const backlogBadge = backlog.kind === 'never-synced'
    ? { kind: 'warn' as const, key: 'workdir.backlogNeverSynced' as const }
    : backlog.kind === 'ahead'
      ? { kind: 'warn' as const, key: 'workdir.backlogAhead' as const }
      : null

  const reset = async (mode: 'relink' | 'adopt' | 'reclone'): Promise<void> => {
    setRecloneOpen(false)
    setPending(mode)
    try {
      await api.workdirReset(mode === 'reclone' ? { mode, confirm: true } : { mode })
      toast.ok(t(WORKDIR_TOAST[mode]))
      // 卡内回执（SY-06 healed）：toast 结束即消失，卡上这一句留到本次会话结束
      setHealedAt(new Date().toISOString())
      onChanged()
    } catch (err) {
      toast.error(t('toast.workdirResetFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      // 无论成功/失败都要收掉加载态，否则按钮会永远转圈（状态重拉由 onChanged 负责）
      setPending(null)
    }
  }

  return (
    <Card>
      <span className={css.groupLabel} title={t('workdir.hint')}>{t('workdir.title')}</span>
      {stateKey !== null && badgeKind !== null && (
        <div className={css.statRow}>
          <Badge kind={badgeKind}>{t(stateKey)}</Badge>
          {/* 积压的条数并进这条告警徽章：状态与数量说同一件事，分两处只是让用户对两个数对齐 */}
          {backlogBadge !== null && (
            <Badge kind={backlogBadge.kind}>
              {t(backlogBadge.key)}{backlog.kind === 'ahead' ? ' ' + String(backlog.ahead) : ''}
            </Badge>
          )}
        </div>
      )}
      {healedAt !== null && (
        <div className={css.hint}>{t('workdir.healedAt', { time: formatDateTime(healedAt) })}</div>
      )}
      {/* SY-06 `commits` 态：`reclone` 会**丢弃**这些提交，而确认框只警告「会被丢弃」不给内容 ——
          所以清单要在这里，且必须在 danger 按钮旁（F-2，2026-12-11；此前是「本版不显示」的占位）。
          清单只取 detail 自检（宿主侧 `git log`，最多 5 条）：读不出就说读不出，截断就说还有几个，
          不把「没查」画成「没有」。 */}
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
        <div className={css.factGrid} style={{ marginTop: 8 }}>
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
      <div className={css.actionRowTop}>
        {needsWorkdirRelink(workDir) && (
          <Button disabled={busy || pending !== null} loading={pending === 'relink'} onClick={() => { void reset('relink') }}>
            {t('workdir.relink')}
          </Button>
        )}
        {canAdoptWorkdir(workDir) && (
          <>
            <Button disabled={busy || pending !== null} loading={pending === 'adopt'} onClick={() => { void reset('adopt') }} title={t('workdir.adoptHint')}>
              {t('workdir.adopt')}
            </Button>
          </>
        )}
        {canRecloneWorkdir(workDir) && (
          <Button variant="danger" disabled={busy || pending !== null} loading={pending === 'reclone'} onClick={() => { setRecloneOpen(true) }}>
            {t('workdir.reclone')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={recloneOpen}
        danger
        title={t('workdir.recloneConfirmTitle')}
        message={t('workdir.recloneConfirmMessage')}
        confirmLabel={t('workdir.recloneConfirm')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => reset('reclone')}
        onCancel={() => { setRecloneOpen(false) }}
      />
    </Card>
  )
}
