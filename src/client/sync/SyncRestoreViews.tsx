/**
 * 「从某一版恢复对象」的**展示层**（全部无状态；D4-B 删掉结果页 / 进度态）。
 *
 * 四段：选快照（含恢复副本入口）→ 选对象 → 确认 → 恢复副本列表。
 */
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, Checkbox, Empty, Spinner } from '../common/primitives/ui.tsx'
import { CopyButton } from '../common/primitives/CopyButton.tsx'
import css from '../config-manager.module.css'
import type { SyncSnapshotLite } from './sync-api.ts'
import type { SyncV2RestoreCopy, SyncV2SnapshotObjects } from '../../sync/v2/view-types.ts'
import type { SyncV2Unavailable } from '../../ui/sync-v2/availability.ts'
import type { PluginKeptView } from '../../ui/plugin/kept-view.ts'
import {
  restoreCoverage,
  type RestoreCandidate,
  type RestorePlanSummary,
  type RestoreSelection,
} from '../../ui/sync-restore.ts'

export interface RestoreSnapshotPickerProps {
  snapshots: readonly SyncSnapshotLite[]
  t: TranslateNS<'config-manager-sync'>
  onPick: (snapshotId: string) => void
}

/** ① 选快照：一行一份，带时间 / 设备（有才显示） / 分区数。 */
export function RestoreSnapshotPicker({ snapshots, t, onPick }: RestoreSnapshotPickerProps) {
  if (snapshots.length === 0) return <Empty>{t('syncflow.restoreNoSnapshot')}</Empty>
  return (
    <div className={css.planScroll}>
      <ul className={css.reportList}>
        {snapshots.map((snapshot) => (
          <li key={snapshot.id}>
            <span className={css.mono}>{snapshot.createdAt.slice(0, 16).replace('T', ' ')}</span>
            {' · '}
            {snapshot.deviceName === undefined || snapshot.deviceName === ''
              ? t('syncflow.restoreDeviceUnknown')
              : snapshot.deviceName}
            {' · '}
            {t('syncflow.snapshotOption', { date: snapshot.createdAt.slice(0, 10), count: String(snapshot.sectionCount) })}
            {' '}
            <Button size="sm" onClick={() => { onPick(snapshot.id) }}>{t('syncflow.restorePick')}</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface RestoreObjectPickerProps {
  data: SyncV2SnapshotObjects
  candidates: readonly RestoreCandidate[]
  selection: RestoreSelection
  t: TranslateNS<'config-manager-sync'>
  onToggle: (path: string, next: boolean) => void
  onSelectAll: (next: boolean) => void
}

/**
 * ② 选对象：覆盖口径先说清，再列可恢复对象。
 *
 * 「objects 就是全部内容」不成立时必须显式说出来 —— 否则用户会以为「没列出来的都不需要恢复」。
 */
export function RestoreObjectPicker({ data, candidates, selection, t, onToggle, onSelectAll }: RestoreObjectPickerProps) {
  const coverage = restoreCoverage(data)
  return (
    <>
      <div className={css.statRow}>
        <Badge kind="info">{t('syncflow.restoreObjectCount', { n: String(coverage.objectCount) })}</Badge>
        <Button size="sm" onClick={() => { onSelectAll(true) }}>{t('syncflow.restoreSelectAll')}</Button>
        <Button size="sm" onClick={() => { onSelectAll(false) }}>{t('syncflow.restoreSelectNone')}</Button>
      </div>
      {coverage.objectsAreEverything ? null : (
        <Banner kind="warn">
          {t('syncflow.restorePartialCoverage', {
            sections: String(coverage.nonObjectSections),
            skipped: String(coverage.skippedTotal),
          })}
        </Banner>
      )}
      {candidates.length === 0 ? (
        <Empty>{t('syncflow.restoreNoObject')}</Empty>
      ) : (
        <div className={css.planScroll}>
          <ul className={css.reportList}>
            {candidates.map((candidate) => (
              <li key={candidate.path}>
                <Checkbox
                  checked={selection[candidate.path] === true}
                  onChange={(checked) => { onToggle(candidate.path, checked) }}
                  label={(
                    <>
                      <span className={css.mono}>{candidate.path}</span>
                      {' · '}
                      {candidate.size === null ? t('syncflow.restoreSizeUnknown') : String(candidate.size) + ' B'}
                    </>
                  )}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

export interface RestoreConfirmBodyProps {
  summary: RestorePlanSummary
  t: TranslateNS<'config-manager-sync'>
}

/** ③ 确认：写几个、写哪里、留不留退路；不承诺整版原子回滚。 */
export function RestoreConfirmBody({ summary, t }: RestoreConfirmBodyProps) {
  return (
    <>
      <Banner kind="warn">{t('syncflow.restoreConfirmWarn', { n: String(summary.selected) })}</Banner>
      <Card>
        <div className={css.groupLabel}>{t('syncflow.restoreConfirmTitle')}</div>
        <ul className={css.reportList}>
          <li>
            {t(summary.bytesIncomplete ? 'syncflow.restoreBytesAtLeast' : 'syncflow.restoreBytesTotal', {
              size: String(summary.selectedBytes),
            })}
          </li>
          {/* 逐项写入 + 每个留副本 + 失败不回滚：三句话都要能被宿主的真实行为证明 */}
          <li>{t('syncflow.restorePerObjectWrite')}</li>
          <li>{t('syncflow.restoreNoRollbackOnFail')}</li>
        </ul>
      </Card>
    </>
  )
}

export type RestoreCopiesLoad =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly copies: readonly SyncV2RestoreCopy[] }
  | { readonly kind: 'unavailable'; readonly answer: SyncV2Unavailable }

export interface RestoreCopiesBodyProps {
  load: RestoreCopiesLoad
  busy: boolean
  error: string | null
  t: TranslateNS<'config-manager-sync'>
  onRevert: (token: string, planId: string) => void
}

/** ④ 恢复副本列表：每项显示时间 / 路径 / 原本是否存在，并按后端 planId 退回。 */
export function RestoreCopiesBody({ load, busy, error, t, onRevert }: RestoreCopiesBodyProps) {
  return (
    <>
      {error !== null && <Banner kind="error">{error}</Banner>}
      {load.kind === 'loading' && <Spinner label={t('syncflow.restoreCopiesLoading')} />}
      {load.kind === 'unavailable' && (
        <Banner kind="warn">
          {t('syncflow.restoreCopiesUnreadable')} ({load.answer.reason})
        </Banner>
      )}
      {load.kind === 'idle' && error === null && <Empty>{t('syncflow.restoreCopiesEmpty')}</Empty>}
      {load.kind === 'ready' && (
        load.copies.length === 0
          ? <Empty>{t('syncflow.restoreCopiesEmpty')}</Empty>
          : (
            <div className={css.planScroll}>
              <ul className={css.reportList}>
                {load.copies.map((copy) => (
                  <li key={copy.token}>
                    <span className={css.mono}>{copy.createdAt.slice(0, 16).replace('T', ' ')}</span>
                    {' · '}
                    <span className={css.mono}>{copy.path}</span>
                    {' · '}
                    {copy.existed ? t('syncflow.restoreCopiesExisted') : t('syncflow.restoreCopiesNew')}
                    {' '}
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busy}
                      onClick={() => { onRevert(copy.token, copy.planId) }}
                    >
                      {t('syncflow.restoreCopiesRevert')}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )
      )}
    </>
  )
}

export interface PluginKeptSectionProps {
  /** 已本地化的展示模型（`buildPluginKeptView` 的产物）：空清单整节不渲染。 */
  view: PluginKeptView
  /** 复制回执（`CopyButton` 的 toast 文案）所在的 locale 命名空间。 */
  copyT: TranslateNS<'config-manager'>
  /** 可选：独立结果卡（Sync v2 同步结果）标题行右侧的关闭入口。 */
  onDismiss?: () => void
  dismissLabel?: string
}

/**
 * 「保留的插件（N）+ 为什么没删」（issue #176）——同步确认/结果视图共用的只读小节。
 * 口径在 `ui/plugin-kept-view.ts`，本组件只装配；空清单整节消失。
 */
export function PluginKeptSection({ view, copyT, onDismiss, dismissLabel }: PluginKeptSectionProps) {
  if (view.isEmpty) return null
  return (
    <div data-plugin-kept="section">
      <div className={css.statRow}>
        <span className={css.fieldLabel}>{view.title}</span>
        <CopyButton text={view.copyText} label={view.copyLabel} t={copyT} />
        {onDismiss !== undefined && dismissLabel !== undefined && (
          <Button variant="ghost" onClick={onDismiss}>{dismissLabel}</Button>
        )}
      </div>
      <ul className={css.reportList}>
        {view.rows.map((row) => (
          <li key={row.name} data-plugin-kept-row={row.reason}>{row.line}</li>
        ))}
      </ul>
      {view.summary === null ? null : <div className={css.hint}>{view.summary}</div>}
    </div>
  )
}
