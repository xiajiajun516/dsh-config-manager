/**
 * Sync 2.0 设备卡（WS-F 项 6）。
 *
 * 这里最容易犯的错是「把读不出来的时间画成很久以前」—— 于是「昨晚刚同步的那台」看起来像离线三周。
 * 所以时间说明有五档互斥语义（`device-view.ts` 的 `describeElapsed`）：未知 / 读不出 / 时钟不一致 /
 * 刚刚 / N 分钟前，档与档之间不许互相顶替。组件只负责把档位翻成文案，不做任何时间减法。
 *
 * 「本机」标记来自数据面 `SyncV2DevicesView.current`（引擎指明），不是拿 hostname 猜的。
 * 名字缺失时用 deviceId 兜底并单独出一句说明：宁可露出 id，也不给一个空白行。
 */

import type { TranslateNS } from '../../client-types.ts'
import { Badge, Card, Empty } from '../../common/primitives/ui.tsx'
import css from '../../config-manager.module.css'
import { SyncV2UnavailableNote } from './SyncV2UnavailableNote.tsx'
import { ELAPSED_LABEL_KEYS } from './v2-labels.ts'
import type { SyncV2Result } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2DevicesView } from '../../../ui/sync-v2/read-models.ts'
import type { SyncV2DeviceRow, SyncV2Elapsed } from '../../../ui/sync-v2/device-view.ts'
import { projectDeviceRows } from '../../../ui/sync-v2/device-view.ts'

export interface SyncV2DevicesProps {
  /** 数据面答案（设备列表）。顺序由投影定死：本机优先、最近活跃在前、读不出的垫底。 */
  result: SyncV2Result<SyncV2DevicesView>
  t: TranslateNS<'config-manager-sync'>
  /** 「现在」的 ISO 时刻；缺省取当前时间。只用于「多久以前」的说明。 */
  now?: string
}

/** 时间说明：五档互斥，`elapsed.kind` 决定用哪一句。 */
function elapsedText(elapsed: SyncV2Elapsed, t: TranslateNS<'config-manager-sync'>): string {
  switch (elapsed.kind) {
    case 'minutes':
    case 'hours':
    case 'days':
      return t(ELAPSED_LABEL_KEYS[elapsed.kind], { n: elapsed.value })
    default:
      return t(ELAPSED_LABEL_KEYS[elapsed.kind])
  }
}

/** 设备卡。 */
export function SyncV2Devices({ result, t, now }: SyncV2DevicesProps) {
  const nowIso = now ?? new Date().toISOString()
  const rows = result.available ? projectDeviceRows(result.data, nowIso) : []
  return (
    <Card className={css.v2Card}>
      <div className={css.v2CardHead}>
        <span className={css.v2CardTitle}>{t('v2.devices.title')}</span>
        {result.available && rows.length > 0 ? (
          <span className={css.v2TaskMeta}>{t('v2.devices.count', { n: rows.length })}</span>
        ) : null}
      </div>
      {result.available ? (
        rows.length === 0 ? (
          <Empty>{t('v2.devices.empty')}</Empty>
        ) : (
          <ul className={`${css.v2TaskList} ${css.v2Scroll}`}>
            {rows.map((row: SyncV2DeviceRow) => (
              <li key={row.deviceId} className={css.v2DeviceRow}>
                <span className={css.v2DeviceName} title={row.deviceId}>{row.label}</span>
                {row.isCurrent ? <Badge kind="info">{t('v2.devices.current')}</Badge> : null}
                {row.nameMissing ? (
                  <span className={css.v2TaskMeta}>{t('v2.devices.nameMissing')}</span>
                ) : null}
                <span className={css.v2DeviceMeta}>{elapsedText(row.elapsed, t)}</span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <SyncV2UnavailableNote answer={result} t={t} />
      )}
    </Card>
  )
}
