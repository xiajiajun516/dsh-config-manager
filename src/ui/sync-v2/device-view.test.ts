/**
 * 设备视图投影守卫（WS-F 项 6）。
 *
 * 钉死两件「说不清就会撒谎」的事：名字缺失时的兜底、以及 `lastSeenAt` 的三种「不知道」。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { describeElapsed, deviceLabel, projectDeviceRows } from './device-view.ts'
import type { SyncV2DevicesView } from './read-models.ts'

const NOW = '2026-12-02T12:00:00.000Z'

test('describeElapsed：null 是「未知」，不是「刚刚」', () => {
  assert.deepEqual(describeElapsed(null, NOW), { kind: 'unknown' })
})

test('describeElapsed：时间戳读不出来单独成一档，不冒充未知', () => {
  assert.deepEqual(describeElapsed('2026-13-45T99:99:99Z', NOW), { kind: 'invalid' })
})

test('describeElapsed：晚于本机时钟 ⇒ skew（跨机时钟偏差），不许说成「刚刚」', () => {
  assert.deepEqual(describeElapsed('2026-12-02T12:05:00.000Z', NOW), { kind: 'skew' })
})

test('describeElapsed：分 / 时 / 天三档边界', () => {
  assert.deepEqual(describeElapsed('2026-12-02T11:59:30.000Z', NOW), { kind: 'just-now' })
  assert.deepEqual(describeElapsed('2026-12-02T11:55:00.000Z', NOW), { kind: 'minutes', value: 5 })
  assert.deepEqual(describeElapsed('2026-12-02T09:00:00.000Z', NOW), { kind: 'hours', value: 3 })
  assert.deepEqual(describeElapsed('2026-11-30T12:00:00.000Z', NOW), { kind: 'days', value: 2 })
})

test('deviceLabel：名字缺省或纯空白一律退回 deviceId，绝不留空行或 undefined', () => {
  assert.deepEqual(deviceLabel({ deviceId: 'dev-1', deviceName: 'Mac mini' }), { label: 'Mac mini', nameMissing: false })
  assert.deepEqual(deviceLabel({ deviceId: 'dev-2', deviceName: '' }), { label: 'dev-2', nameMissing: true })
  assert.deepEqual(deviceLabel({ deviceId: 'dev-3', deviceName: '   ' }), { label: 'dev-3', nameMissing: true })
  assert.deepEqual(deviceLabel({ deviceId: 'dev-4', deviceName: ' MBP ' }), { label: 'MBP', nameMissing: false })
})

test('projectDeviceRows：顺序沿用数据面排序，每行各带自己的时间差事实', () => {
  const view: SyncV2DevicesView = {
    total: 3,
    current: 'dev-1',
    devices: [
      { deviceId: 'dev-1', deviceName: 'Mac mini', lastSeenAt: '2026-12-02T11:55:00.000Z', isCurrent: true },
      { deviceId: 'dev-2', deviceName: '', lastSeenAt: null, isCurrent: false },
      { deviceId: 'dev-3', deviceName: 'ThinkPad', lastSeenAt: '2026-11-30T12:00:00.000Z', isCurrent: false },
    ],
  }
  const rows = projectDeviceRows(view, NOW)
  assert.deepEqual(rows.map((r) => r.deviceId), ['dev-1', 'dev-2', 'dev-3'])
  assert.deepEqual(rows[0]?.elapsed, { kind: 'minutes', value: 5 })
  assert.equal(rows[0]?.isCurrent, true)
  assert.deepEqual(rows[1], {
    deviceId: 'dev-2',
    label: 'dev-2',
    nameMissing: true,
    isCurrent: false,
    elapsed: { kind: 'unknown' },
  })
  assert.deepEqual(rows[2]?.elapsed, { kind: 'days', value: 2 })
})

test('projectDeviceRows：空列表就是空数组（不伪造一台「本机」）', () => {
  assert.deepEqual(projectDeviceRows({ devices: [], total: 0, current: null }, NOW), [])
})
