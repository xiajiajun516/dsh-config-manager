/**
 * 「回到某一版」的**展示层**（全部无状态）。
 *
 * 为什么拆出来：容器（`SyncRestoreDialog`）要持状态（选快照 / 选对象 / 正在跑 / 结果），
 * 而 `view-01` 那条口径是「视图不许自持状态」。这里只收 props、只出 JSX，
 * 于是「覆盖口径怎么说」「失败逐条怎么列」都能被源码断言钉住。
 *
 * 四段：选快照 → 选对象 → 确认 → 结果。不可逆操作，所以每段都把「写什么、留没留副本、
 * 哪几个失败」说到能被代码逐条证明为止。
 */
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, Checkbox, Empty } from '../common/primitives/ui.tsx'
import { CopyButton } from '../common/primitives/CopyButton.tsx'
import css from '../config-manager.module.css'
import { redact } from '../../security/redaction.ts'
import { unavailableReasonText } from './v2/v2-labels.ts'
import type { SyncSnapshotLite } from './sync-api.ts'
import type { SyncV2SnapshotObjects } from '../../sync/v2/view-types.ts'
import type { PluginKeptView } from '../../ui/plugin/kept-view.ts'
import {
  failedItems,
  restoreCoverage,
  restoredItems,
  type RestoreCandidate,
  type RestoreItemOutcome,
  type RestorePlanSummary,
  type RestoreRunResult,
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

/** ③ 确认：写几个、写哪里、留不留退路。 */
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

export interface RestoreResultBodyProps {
  result: RestoreRunResult
  t: TranslateNS<'config-manager-sync'>
  /**
   * issue #176：「保留的插件（N）+ 为什么没删」的展示模型（`ui/plugin-kept-view.ts` 造）。
   *
   * 缺省 = 本轮没有插件保留项（或调用方还没接上）→ 整节不出现；空清单由 `PluginKeptSection`
   * 自己吞掉（渲染「保留 0 个」的空卡片比如实不显示更糟）。
   */
  pluginKept?: PluginKeptView
  /** 复制回执文案所在的 locale 命名空间（与 `CopyButton` 同约定；与 `pluginKept` 成对出现） */
  pluginKeptCopyT?: TranslateNS<'config-manager'>
}

/** 结果导语：三个数 + 失败逐条 + 安全副本清单。 */
function outcomeText(
  item: Extract<RestoreItemOutcome, { kind: 'failed' }>,
  t: TranslateNS<'config-manager-sync'>,
): string {
  if (item.reason === 'request-failed') {
    return redact(item.detail ?? t('v2.unavailable.reason.unknown'))
  }
  const text = unavailableReasonText(item.reason, item.detail ?? undefined, t)
  return item.detail === null || text.includes(item.detail) ? text : text + ' · ' + redact(item.detail)
}

/** ④ 结果：已写入 / 已是最新 / 失败 三数并列，失败与副本都逐条列。 */
export function RestoreResultBody({ result, t, pluginKept, pluginKeptCopyT }: RestoreResultBodyProps) {
  const failed = failedItems(result)
  const restored = restoredItems(result)
  return (
    <>
      <div className={css.statRow}>
        <Badge kind={result.restored > 0 ? 'ok' : 'info'}>{t('syncflow.restoreDoneRestored', { n: String(result.restored) })}</Badge>
        <Badge kind="info">{t('syncflow.restoreDoneNoop', { n: String(result.noop) })}</Badge>
        <Badge kind={result.failed > 0 ? 'error' : 'info'}>{t('syncflow.restoreDoneFailed', { n: String(result.failed) })}</Badge>
      </div>
      {result.failed === 0 ? null : (
        <Banner kind="error">{t('syncflow.restoreFailedKeptLanded', { n: String(result.restored) })}</Banner>
      )}
      {failed.length === 0 ? null : (
        <div>
          <span className={css.fieldLabel}>{t('syncflow.restoreFailedItems')}</span>
          <ul className={css.warnList}>
            {failed.map((item) => (
              <li key={item.path}>
                <span className={css.mono}>{item.path}</span>
                {' —— '}
                {outcomeText(item, t)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {restored.length === 0 ? null : (
        <div>
          <span className={css.fieldLabel}>{t('syncflow.restoreSafetyCopies')}</span>
          <ul className={css.reportList}>
            {restored.map((item) => (
              <li key={item.path}>
                <span className={css.mono}>{item.path}</span>
                {' · '}
                {item.safetyCopy === null
                  ? t('syncflow.restoreSafetyMissing')
                  : item.safetyCopy.token + ' · ' + item.safetyCopy.createdAt.slice(11, 19)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {pluginKept === undefined || pluginKeptCopyT === undefined
        ? null
        : <PluginKeptSection view={pluginKept} copyT={pluginKeptCopyT} />}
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
 * ⑤「保留的插件（N）+ 为什么没删」（issue #176）。
 *
 * 口径落在纯函数 `ui/plugin-kept-view.ts` 里，本组件只做装配：
 *  - 4 类真保留原因逐条一行（自身 / 外壳层 / 开关关着 / 本机没装），版本改过的也在其中；
 *  - `still-in-remote` 折成一句汇总（含条数），**不逐条列**；
 *  - 复制粒度是**整节**（一个按钮复制标题 + 全部行 + 汇总句），不做逐条复制；
 *  - 空清单整节消失 —— 本组件对 `view.isEmpty` 直接返回 null，调用方无需自己判。
 *
 * `data-plugin-kept` 是给面板侧测试与真机验收用的锚点（与 `data-sync-notice` 同一手法）：
 * 有这个属性 = 本节确实上屏了。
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
