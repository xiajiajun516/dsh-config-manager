/**
 * 设备视图投影（WS-F 项 6）—— 纯函数：无 IO、无 i18n、无 React。
 *
 * 数据面（`read-models.ts` 的 `SyncV2DevicesView`）已经把顺序排好（当前设备优先、
 * `lastSeenAt` 倒序、null 垫底）。本模块只补两件界面必须做对、但数据面不该管的事：
 *
 * 1. **名字缺失**：`deviceName` 是字符串，可能是空串或纯空白。此时退回 `deviceId` 并置
 *    `nameMissing` —— 界面要说「这台设备没报名字」，而不是渲染一个空行或 `undefined`。
 * 2. **`lastSeenAt` 的三种「不知道」**：null（引擎不知道）、读不出来的时间戳、
 *    以及晚于本机时钟的时刻（跨机时钟偏差）。三者都不能被折成「刚见过」。
 */

import type { SyncV2DevicesView } from './read-models.ts'

/* -------------------------------------------------------------- 上次在线 */

/**
 * 上次在线的**时间差事实**（文案在字典里）。
 *
 * `skew` 单独成一档：时间戳晚于本机时钟时，「刚刚」是假话（它可能来自一台时钟走快的机器），
 * 而「未知」也不对（我们确实拿到了一个时刻，只是没法与本地比较）。
 */
export type SyncV2Elapsed =
  | { kind: 'unknown' }
  | { kind: 'invalid' }
  | { kind: 'skew' }
  | { kind: 'just-now' }
  | { kind: 'minutes'; value: number }
  | { kind: 'hours'; value: number }
  | { kind: 'days'; value: number }

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** 时刻 + 现在 → 时间差事实。 */
export function describeElapsed(iso: string | null, nowIso: string): SyncV2Elapsed {
  if (iso === null) return { kind: 'unknown' }
  const seen = Date.parse(iso)
  const now = Date.parse(nowIso)
  if (!Number.isFinite(seen) || !Number.isFinite(now)) return { kind: 'invalid' }
  const delta = now - seen
  if (delta < 0) return { kind: 'skew' }
  if (delta < MINUTE_MS) return { kind: 'just-now' }
  if (delta < HOUR_MS) return { kind: 'minutes', value: Math.floor(delta / MINUTE_MS) }
  if (delta < DAY_MS) return { kind: 'hours', value: Math.floor(delta / HOUR_MS) }
  return { kind: 'days', value: Math.floor(delta / DAY_MS) }
}

/* -------------------------------------------------------------- 设备行 */

/** 一台设备的**渲染视图**。 */
export interface SyncV2DeviceRow {
  deviceId: string
  /** 展示用标签：`deviceName` 去掉首尾空白；为空则退回 `deviceId`。 */
  label: string
  /** label 是兜底来的（设备没报名字）——界面要能说出这件事。 */
  nameMissing: boolean
  isCurrent: boolean
  elapsed: SyncV2Elapsed
}

/** 设备名 → 标签（空串 / 纯空白一律兜底成 `deviceId`）。 */
export function deviceLabel(device: { deviceId: string; deviceName: string }): { label: string; nameMissing: boolean } {
  const name = device.deviceName.trim()
  if (name === '') return { label: device.deviceId, nameMissing: true }
  return { label: name, nameMissing: false }
}

/** 设备视图 → 渲染行（顺序沿用数据面给的顺序）。 */
export function projectDeviceRows(view: SyncV2DevicesView, nowIso: string): SyncV2DeviceRow[] {
  return view.devices.map((device): SyncV2DeviceRow => {
    const { label, nameMissing } = deviceLabel(device)
    return {
      deviceId: device.deviceId,
      label,
      nameMissing,
      isCurrent: device.isCurrent,
      elapsed: describeElapsed(device.lastSeenAt, nowIso),
    }
  })
}
