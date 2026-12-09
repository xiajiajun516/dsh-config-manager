/**
 * Sync 2.0 概览卡（WS-F 项 1 Dashboard）。
 *
 * 只做三件事：渲染五个**引擎给定的**计数、给「要不要人管」一个颜色、把刷新交给装配层。
 *
 * 硬约束（计划 §11 R2）：本组件不接收任何百分比入参，也从不做加法以外的算术。
 * `attention`（冲突 + 失败）与 `busy` 都是数据面 `projectDashboard` 算好的派生量 ——
 * 组件这边连 `+` 都不出现，所以「界面上那个数字是怎么来的」永远只有一个答案。
 *
 * 五计数**全有或全无**：`SyncV2DashboardView` 是七个必填数字，缺一个都会在编译期炸掉，
 * 因此不存在「一半有数、一半显示 0」的仪表盘（那比没有仪表盘更糟）。
 */

import type { TranslateNS } from '../../client-types.ts'
import { Badge, Button, Card } from '../../common/primitives/ui.tsx'
import css from '../../config-manager.module.css'
import { SyncV2UnavailableNote } from './SyncV2UnavailableNote.tsx'
import type { SyncKey } from '../i18n/sync-locales.ts'
import type { SyncV2Result } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2DashboardCounts, SyncV2DashboardView } from '../../../ui/sync-v2/read-models.ts'

export interface SyncV2DashboardProps {
  /** 数据面答案：有数据 / 说不出两种分支都必须被渲染出来。 */
  result: SyncV2Result<SyncV2DashboardView>
  t: TranslateNS<'config-manager-sync'>
  /** 刷新动作由装配层绑定（组件自己不 fetch，也不持有读状态）。给了才渲染按钮。 */
  onRefresh?: () => void
  /** 刷新进行中（由装配层决定真假，组件不自行计时）。 */
  refreshing?: boolean
}

/** 五个计数的展示顺序与文案键（顺序固定：本机 → 远端 → 冲突 → 失败 → 设备）。 */
const COUNT_FIELDS: ReadonlyArray<{ field: keyof SyncV2DashboardCounts; labelKey: SyncKey }> = [
  { field: 'localOnly', labelKey: 'v2.dashboard.localOnly' },
  { field: 'remoteOnly', labelKey: 'v2.dashboard.remoteOnly' },
  { field: 'conflicts', labelKey: 'v2.dashboard.conflicts' },
  { field: 'failedTasks', labelKey: 'v2.dashboard.failedTasks' },
  { field: 'activeDevices', labelKey: 'v2.dashboard.activeDevices' },
]

/** 同步概览卡。 */
export function SyncV2Dashboard({ result, t, onRefresh, refreshing = false }: SyncV2DashboardProps) {
  const view = result.available ? result.data : null
  return (
    <Card className={css.v2Card}>
      <div className={css.v2CardHead}>
        <span className={css.v2CardTitle}>{t('v2.dashboard.title')}</span>
        {view === null ? null : view.attention > 0
          ? <Badge kind="warn">{t('v2.dashboard.attention', { n: view.attention })}</Badge>
          : view.busy ? null : <Badge kind="ok">{t('v2.dashboard.allClear')}</Badge>}
        {onRefresh === undefined ? null : (
          <Button
            variant="ghost"
            size="sm"
            className={css.v2HeadAction}
            onClick={onRefresh}
            disabled={refreshing}
          >
            {refreshing ? t('v2.common.refreshing') : t('v2.common.refresh')}
          </Button>
        )}
      </div>
      {result.available ? (
        <div className={css.v2CountGrid}>
          {COUNT_FIELDS.map(({ field, labelKey }) => (
            <div key={field} className={css.v2Count}>
              <span className={css.v2CountValue}>{result.data[field]}</span>
              <span className={css.v2CountLabel}>{t(labelKey)}</span>
            </div>
          ))}
        </div>
      ) : (
        <SyncV2UnavailableNote answer={result} t={t} />
      )}
    </Card>
  )
}
