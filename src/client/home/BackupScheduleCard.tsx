/**
 * 定时全量备份设置卡（m-backup / m-retention）—— t43 从 SnapshotsPanel.tsx 物理拆出。
 *
 * 边界：本文件只做装配与副作用编排（加载/保存/立即备份/草稿镜像 runStore）；
 * 校验与派生逻辑在 `../../ui/backup-schedule.ts`（草稿校验/脏判定/运行状态）与
 * `../../ui/snapshots-view.ts`（间隔事实行形状与字典键）；**不新增任何用户可见文案**。
 *
 * 状态自持；草稿镜像 runStore.snapshots.backupDraft（未保存修改切页/刷新保留），
 * 保存成功清草稿（宿主配置为权威）。
 *
 * 本文件是**从构建产物（lib/client.js，2026-10-02T23:33Z）还原**的：一次误用的通配删除
 * 把它删掉了，而 git 里那份是**更早的修订**（早于那批说明文案迁移），没有可直接恢复的源。
 * 逻辑、文案键、CSS 类与调用顺序按编译产物逐段翻译，**排版与注释措辞是重建的**。
 * 教训见 AGENTS.md「常见坑」。
 */
import { useEffect, useId, useRef, useState } from 'react'
import {
  BACKUP_INTERVAL_OPTIONS, DEFAULT_RETENTION_POLICY, RETENTION_FIELDS, RETENTION_FIELD_LIMITS,
  backupDraftDirty, backupRunBadgeKind, hasRetentionTiers, normalizeRetentionPolicy,
  validateBackupScheduleDraft,
  type BackupScheduleDraft, type BackupScheduleStatus, type RetentionPolicy,
} from '../../ui/backup-schedule.ts'
// 展示层映射（字典键 / 时间格式化 / 间隔事实行）住在 snapshots-view.ts —— 与 v1 同源
import {
  backupIntervalLabelKey, backupRunStatusLabelKey, formatRunTime,
  scheduleIntervalFact, weekdayLabelKey,
} from '../../ui/snapshots-view.ts'
/**
 * 跳过原因 → 可读文本。实现住在 `client/sync/history-model.ts`（仓里唯一一份），
 * 语义是通用的「原因 token → 人话」（running / conflict / locked / network…）——
 * 备份与同步的跳过原因同域，所以这里直接复用，**不另建第二份**。
 */
import { describeSkipReason } from '../sync/history-model.ts'
import { runStore } from '../run-store.ts'
import { beginFlight, isInFlight, useFlight } from '../in-flight.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, StatusDot, Switch } from '../common/primitives/ui.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { Select } from '../common/primitives/Select.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import { BackupSectionsPicker } from './BackupSectionsPicker.tsx'
import css from '../config-manager.module.css'

/**
 * 宿主/错误文本渲染前统一过 redact（AGENTS.md §UI 硬性规则 7；client-F4）。
 * 单列成一行：plan-text-redaction.test.ts 的「按渲染点」登记表需要一个唯一锚点。
 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

/** 自定义档的星期选项（1=周一 … 7=周日，与 DSH 的 dayOfWeek 值域一致） */
const WEEKDAY_OPTIONS = [1, 2, 3, 4, 5, 6, 7]
/** 自定义档的分钟选项（15 分钟粒度足够；再细对「定时备份」没有意义） */
const MINUTE_OPTIONS = [0, 15, 30, 45]

export interface BackupScheduleCardProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
  /** 同步命名空间翻译器（跳过原因文案走 sync 字典；client-F1） */
  syncT: TranslateNS<'config-manager-sync'>
  /** 关闭弹窗（渲染在 Modal.Footer 底部） */
  onClose?: () => void
  /** 「立即备份」完成后通知外层（首页刷新状态行、产物库重拉备份文件列表） */
  onBackupDone?: () => void
}

export function BackupScheduleCard({ api, t, syncT, onClose, onBackupDone }: BackupScheduleCardProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<BackupScheduleDraft>({ enabled: false, interval: '24h' })
  /** 开关的 id：让标题文字也能拨动（label htmlFor），与原来勾选框的点击面一致 */
  const enabledSwitchId = useId()
  const [saved, setSaved] = useState<BackupScheduleStatus | null>(null)
  const [saving, setSaving] = useState(false)
  /**
   * 「立即备份」的在途态：跨挂载保留（`in-flight`），刷新即清。
   * 备份是宿主写操作、跑几秒到几十秒，切页会重建整棵页面 —— 本地 state 一消失，
   * 用户切回来就能对这同一份任务再点一次。
   */
  const running = useFlight('schedule.backup')
  const [lastRun, setLastRun] = useState<BackupScheduleStatus['lastRunStatus'] | undefined>(undefined)
  const [lastRunDetail, setLastRunDetail] = useState<string | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  /** m-retention：保留策略草稿（三层；与 interval/customSchedule 同属草稿，随保存一起提交） */
  const [retentionDraft, setRetentionDraft] = useState<RetentionPolicy>(DEFAULT_RETENTION_POLICY)
  /** 是否处于「选择备份分区」同层子视图（复用外层 Modal，不叠第二层遮罩） */
  const [pickingSections, setPickingSections] = useState(false)
  /** 挂载守卫：切页卸载后异步回调只更新 store（草稿），不再 setState */
  const mountedRef = useRef(true)

  useEffect(() => () => { mountedRef.current = false }, [])

  const load = (): void => {
    setStatus('loading')
    setError(null)
    api.backupSchedule().then(
      (schedule) => {
        if (!mountedRef.current) return
        setSaved(schedule)
        // 草稿优先取 runStore 里的未保存修改（切页回来接着编辑）
        setDraft(runStore.getSnapshot().snapshots.backupDraft ?? {
          enabled: schedule.enabled,
          interval: schedule.interval,
          ...(schedule.customSchedule !== undefined ? { customSchedule: schedule.customSchedule } : {}),
          ...(schedule.sections !== undefined ? { sections: schedule.sections } : {}),
          ...(schedule.sessionsLimit !== undefined ? { sessionsLimit: schedule.sessionsLimit } : {}),
          ...(schedule.includeItems !== undefined ? { includeItems: schedule.includeItems } : {}),
          retention: normalizeRetentionPolicy(schedule.retention),
        })
        setRetentionDraft(normalizeRetentionPolicy(runStore.getSnapshot().snapshots.backupDraft?.retention ?? schedule.retention))
        setLastRun(schedule.lastRunStatus)
        setLastRunDetail(formatRunTime(schedule.lastRunAt))
        setStatus('ready')
      },
      (err) => {
        if (!mountedRef.current) return
        setStatus('error')
        setError(redactErrorText(err))
      },
    )
  }
  useEffect(load, [api])

  const updateDraft = (next: BackupScheduleDraft): void => {
    setDraft(next)
    // 镜像进 runStore：未保存的修改切页签/刷新后仍在（保存成功会清空）
    runStore.patch({ snapshots: { backupDraft: next } })
  }

  /** m-retention：更新保留策略草稿（随 enabled/interval 一起提交；同时镜像 runStore 防切页丢失） */
  const updateRetention = (next: RetentionPolicy): void => {
    setRetentionDraft(next)
    updateDraft({ ...draft, retention: next })
  }

  const save = (): void => {
    if (saving || running) return
    const parsed = validateBackupScheduleDraft({ ...draft, retention: retentionDraft })
    if (!parsed.ok) {
      setDraftError(parsed.error)
      return
    }
    setSaving(true)
    setDraftError(null)
    api.saveBackupSchedule(parsed.value).then(
      (schedule) => {
        runStore.patch({ snapshots: { backupDraft: null } })
        if (!mountedRef.current) return
        setSaved(schedule)
        setDraft({
          enabled: schedule.enabled,
          interval: schedule.interval,
          ...(schedule.customSchedule !== undefined ? { customSchedule: schedule.customSchedule } : {}),
          ...(schedule.sections !== undefined ? { sections: schedule.sections } : {}),
          ...(schedule.sessionsLimit !== undefined ? { sessionsLimit: schedule.sessionsLimit } : {}),
          ...(schedule.includeItems !== undefined ? { includeItems: schedule.includeItems } : {}),
          retention: normalizeRetentionPolicy(schedule.retention),
        })
        setRetentionDraft(normalizeRetentionPolicy(schedule.retention))
        setLastRun(schedule.lastRunStatus)
        setLastRunDetail(formatRunTime(schedule.lastRunAt))
        setSaving(false)
        toast.ok(t('backupSchedule.saved'))
      },
      (err) => {
        if (!mountedRef.current) return
        setSaving(false)
        toast.error(redactErrorText(err))
      },
    )
  }

  const runNow = (): void => {
    if (isInFlight('schedule.backup') || saving) return
    const endBackup = beginFlight('schedule.backup')
    setDraftError(null)
    api.runBackupNow().then(
      (res) => {
        if (mountedRef.current) {
          setSaved(res.schedule)
          setLastRun(res.run.status)
          setLastRunDetail(
            res.run.zip !== undefined && res.run.zip !== ''
              ? res.run.zip
              : res.run.skipReason !== undefined
                ? describeSkipReason(res.run.skipReason, syncT)
                : formatRunTime(res.schedule.lastRunAt),
          )
        }
        // 结果通知不看挂载态：备份常在用户离页后才结束，走全局 Toast 才看得见
        onBackupDone?.()
      },
      (err) => {
        // 失败同样不看挂载态：离页那次静默掉，用户只会以为备份成功了
        toast.error(redactErrorText(err))
      },
    ).finally(() => {
      // 无条件收尾：夹在 mountedRef 里会让离页那次把「进行中」永久留在按钮上
      endBackup()
    })
  }

  const dirty = backupDraftDirty({ ...draft, retention: retentionDraft }, saved)
  const busy = saving || running

  /**
   * 事实行「备份间隔」文案：整行事实统一取宿主权威值 saved（与事实行语义一致，
   * 也与 SyncSettingsView 的状态事实行同源 —— 草稿编辑只在下方设置行体现，
   * 未保存前不改写事实行，避免把未生效的档位显示成已生效）。
   * custom 档在窄格内显示具体时刻（如「周一 03:00」），其余档位用档位文案。
   */
  const intervalFactText = (): string => {
    const fact = scheduleIntervalFact(saved)
    if (fact.kind === 'none') return '—'
    if (fact.kind === 'interval') return t(backupIntervalLabelKey(fact.interval))
    const dayKey = weekdayLabelKey(fact.dayOfWeek)
    const day = dayKey === null ? String(fact.dayOfWeek) : t(dayKey)
    return day + ' ' + String(fact.hour).padStart(2, '0') + ':' + String(fact.minute).padStart(2, '0')
  }

  /** 上次运行状态文案（未知 → '—'）。 */
  const runStatusText = (value: BackupScheduleStatus['lastRunStatus']): string => {
    const key = backupRunStatusLabelKey(value)
    return key === null ? '—' : t(key)
  }

  /** 星期文案（值域外回退原始数字，绝不吞掉取值）。 */
  const weekdayText = (day: number): string => {
    const key = weekdayLabelKey(day)
    return key === null ? String(day) : t(key)
  }

  /** 当前草稿的备份范围摘要文案（默认推荐 vs 自定义计数）。 */
  const sectionsSummaryText = (): string => {
    if (draft.sections === undefined) return t('backupSchedule.sectionsDefault')
    const count = String(draft.sections.length)
    if (draft.sections.includes('sessions') && draft.sessionsLimit !== undefined) {
      return t('backupSchedule.sectionsCustomWithLimit', { count, limit: String(draft.sessionsLimit) })
    }
    return t('backupSchedule.sectionsCustom', { count })
  }

  if (pickingSections && status === 'ready') {
    return (
      <BackupSectionsPicker
        api={api}
        t={t}
        sections={draft.sections}
        sessionsLimit={draft.sessionsLimit}
        includeItems={draft.includeItems}
        onApply={({ sections, sessionsLimit, includeItems }) => {
          const next: BackupScheduleDraft = {
            enabled: draft.enabled,
            interval: draft.interval,
            ...(draft.customSchedule !== undefined ? { customSchedule: draft.customSchedule } : {}),
            retention: retentionDraft,
            ...(sections !== undefined ? { sections } : {}),
            ...(sections !== undefined && sessionsLimit !== undefined ? { sessionsLimit } : {}),
            ...(sections !== undefined && includeItems !== undefined ? { includeItems } : {}),
          }
          updateDraft(next)
          setPickingSections(false)
        }}
        onCancel={() => { setPickingSections(false) }}
      />
    )
  }

  return (
    <>
      <Modal.Body scroll>
        <div aria-busy={status === 'loading' || undefined}>
          {/* 加载态复用就绪态的 .factBox 单行三列几何，数据到货原位替换不跳动 */}
          {status === 'loading' && (
            <div role="status" aria-busy="true" aria-label={t('backupSchedule.loading')}>
              <div className={css.factBox} aria-hidden="true">
                <div className={css.factCell}>
                  <span className={css.skeletonBar + ' ' + css.skcFactLabel} />
                  <span className={css.skeletonBar + ' ' + css.skcFactValue} />
                </div>
                <div className={css.factCell}>
                  <span className={css.skeletonBar + ' ' + css.skcFactLabel} />
                  <span className={css.skeletonBar + ' ' + css.skcFactValue} />
                </div>
                <div className={css.factCell}>
                  <span className={css.skeletonBar + ' ' + css.skcFactLabel} />
                  <span className={css.skeletonBar + ' ' + css.skcFactValue} />
                </div>
              </div>
            </div>
          )}

          {status === 'error' && (
            <ErrorBanner error={error ?? t('backupSchedule.error')} onRetry={load} t={api.t} />
          )}

          {status === 'ready' && (
            <>
              {/* 事实摘要行：状态 / 备份间隔 / 上次运行单行三列排布，消除右侧空列 */}
              <div className={css.factBox}>
                <div className={css.factCell}>
                  <span className={css.factLabel}>{t('snapshots.status')}</span>
                  <span className={css.factValue}>
                    <span className={css.infoValue}>
                      <StatusDot kind={(saved?.enabled ?? false) ? 'ok' : 'idle'} />
                      {(saved?.enabled ?? false) ? t('overview.state.on') : t('overview.state.off')}
                    </span>
                  </span>
                </div>
                <div className={css.factCell}>
                  <span className={css.factLabel}>{t('backupSchedule.interval')}</span>
                  <span className={css.factValue}>{intervalFactText()}</span>
                </div>
                <div className={css.factCell}>
                  <span className={css.factLabel}>{t('backupSchedule.lastRun')}</span>
                  <span className={css.factValue}>
                    {lastRun === undefined
                      ? <span className={css.hint}>{t('backupSchedule.never')}</span>
                      : (
                        <span className={css.infoValue}>
                          <Badge kind={backupRunBadgeKind(lastRun)}>{runStatusText(lastRun)}</Badge>
                          <span className={css.mono}>
                            {lastRunDetail !== null && lastRunDetail !== '' ? lastRunDetail : '—'}
                          </span>
                        </span>
                      )}
                  </span>
                </div>
              </div>

              {/* 设置行：左开关与标签、右频率下拉（自定义档含星期/时/分） */}
              <div className={css.retentionSection}>
                <div className={css.scheduleControlRow}>
                  <Switch
                    id={enabledSwitchId}
                    checked={draft.enabled}
                    onChange={(checked: boolean) => { updateDraft({ ...draft, enabled: checked }) }}
                    label={t('backupSchedule.enabled')}
                    disabled={busy}
                  />
                  <label className={css.toggleLabel} htmlFor={enabledSwitchId} title={t('backupSchedule.enabledHint')}>{t('backupSchedule.enabled')}</label>
                  <span className={css.statusSpacer} />
                  {draft.enabled && (
                    <Select
                      value={draft.interval}
                      disabled={busy}
                      style={{ width: 'auto' }}
                      ariaLabel={t('backupSchedule.interval')}
                      onChange={(next) => { updateDraft({ ...draft, interval: next as BackupScheduleDraft['interval'] }) }}
                      options={BACKUP_INTERVAL_OPTIONS.map((interval) => ({
                        value: interval,
                        label: t(backupIntervalLabelKey(interval)),
                      }))}
                    />
                  )}
                  {draft.enabled && draft.interval === 'custom' && (
                    <Select
                      value={String(draft.customSchedule?.dayOfWeek ?? 1)}
                      disabled={busy}
                      style={{ width: 'auto' }}
                      ariaLabel={t('backupSchedule.weekday')}
                      title={t('backupSchedule.customHint')}
                      onChange={(next) => {
                        updateDraft({
                          ...draft,
                          customSchedule: { dayOfWeek: Number(next), hour: draft.customSchedule?.hour ?? 3, minute: draft.customSchedule?.minute ?? 0 },
                        })
                      }}
                      options={WEEKDAY_OPTIONS.map((w) => ({ value: String(w), label: weekdayText(w) }))}
                    />
                  )}
                  {draft.enabled && draft.interval === 'custom' && (
                    <Select
                      value={String(draft.customSchedule?.hour ?? 3)}
                      disabled={busy}
                      style={{ width: 'auto' }}
                      ariaLabel={t('backupSchedule.hour')}
                      title={t('backupSchedule.customHint')}
                      onChange={(next) => {
                        updateDraft({
                          ...draft,
                          customSchedule: { dayOfWeek: draft.customSchedule?.dayOfWeek ?? 1, hour: Number(next), minute: draft.customSchedule?.minute ?? 0 },
                        })
                      }}
                      options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: String(h).padStart(2, '0') + ':00' }))}
                    />
                  )}
                  {draft.enabled && draft.interval === 'custom' && (
                    <Select
                      value={String(draft.customSchedule?.minute ?? 0)}
                      disabled={busy}
                      style={{ width: 'auto' }}
                      ariaLabel={t('backupSchedule.minute')}
                      title={t('backupSchedule.customHint')}
                      onChange={(next) => {
                        updateDraft({
                          ...draft,
                          customSchedule: { dayOfWeek: draft.customSchedule?.dayOfWeek ?? 1, hour: draft.customSchedule?.hour ?? 3, minute: Number(next) },
                        })
                      }}
                      options={MINUTE_OPTIONS.map((m) => ({ value: String(m), label: String(m).padStart(2, '0') }))}
                    />
                  )}
                </div>
              </div>

              {/* 备份范围（常驻行）：展示草稿当前分区摘要，点「选择分区」进入同层分区选择视图；
                  与间隔、保留策略共用同一份草稿，统一由底部「保存设置」落盘。 */}
              <div className={css.retentionSection}>
                <div className={css.groupHeader}>
                  <span className={css.groupLabel} title={t('backupSchedule.sectionsHint')}>{t('backupSchedule.sectionsTitle')}</span>
                  <span className={css.statusSpacer} />
                  <span className={css.hint}>{sectionsSummaryText()}</span>
                  <Button size="sm" disabled={busy} onClick={() => { setPickingSections(true) }}>
                    {t('backupSchedule.sectionsPick')}
                  </Button>
                </div>
              </div>

              {/* 保留策略（四层）：与间隔同属草稿，随「保存设置」一起提交。 */}
              <div className={css.retentionSection}>
                <div className={css.groupHeader}>
                  <span className={css.groupLabel} title={t('retention.hint')}>{t('retention.titleScoped')}</span>
                  <span className={css.statusSpacer} />
                  <span className={css.hint}>{!hasRetentionTiers(retentionDraft) && t('retention.tiersOff')}</span>
                </div>
                <div
                  className={css.retentionGrid}
                  title={hasRetentionTiers(retentionDraft)
                    ? [t('retention.keepDaysHint'), t('retention.keepLastHint'), t('retention.keepMonthlyHint'), t('retention.keepYearlyHint')].join(' · ')
                    : undefined}
                >
                  {RETENTION_FIELDS.map((field) => {
                    const limits = RETENTION_FIELD_LIMITS[field]
                    const label = field === 'keepDays'
                      ? t('retention.keepDays')
                      : field === 'keepLast' ? t('retention.keepLast')
                      : field === 'keepMonthly' ? t('retention.keepMonthly') : t('retention.keepYearly')
                    const unit = field === 'keepDays'
                      ? t('retention.days')
                      : field === 'keepLast' ? t('retention.unit')
                      : field === 'keepMonthly' ? t('retention.months') : t('retention.years')
                    return (
                      <label key={field} className={css.retentionCard}>
                        <span className={css.retentionCardLabel}>{label}</span>
                        <input
                          className={css.input}
                          type="number"
                          min={limits.min}
                          max={limits.max}
                          step={1}
                          value={retentionDraft[field]}
                          disabled={busy}
                          onChange={(event) => {
                            const raw = event.target.value
                            const parsed = raw === '' ? 0 : Number(raw)
                            updateRetention({ ...retentionDraft, [field]: Number.isFinite(parsed) ? parsed : 0 })
                          }}
                        />
                        <span className={css.hint}>{unit}</span>
                      </label>
                    )
                  })}
                </div>
              </div>

              {(saved?.consecutiveFailures ?? 0) > 0 && (
                <div style={{ marginTop: 8 }}>
                  <Banner kind="error">
                    {t('backupSchedule.consecutiveFailures', { count: String(saved?.consecutiveFailures ?? 0) })}
                  </Banner>
                </div>
              )}
            </>
          )}

          {draftError !== null && <Banner kind="error">{draftError}</Banner>}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button loading={running} disabled={saving || !(saved?.enabled ?? false)} onClick={runNow}>
          {t('backupSchedule.runNow')}
        </Button>
        <span className={css.statusSpacer} />
        {onClose !== undefined && (
          <Button onClick={onClose}>{t('common.done')}</Button>
        )}
        <Button
          variant="primary"
          loading={saving}
          disabled={running || !dirty}
          onClick={save}
          title={dirty ? undefined : t('backupSchedule.saved')}
        >
          {t('backupSchedule.save')}
        </Button>
      </Modal.Footer>
    </>
  )
}
