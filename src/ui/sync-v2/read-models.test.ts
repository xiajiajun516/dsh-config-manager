/**
 * 只读投影的单测：钉住三件事 —— 白名单（payload / Uint8Array 不出网）、
 * 不编数（分母为零没有比例、未知时间给 null）、R-08 的 partially_completed 一等地位。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SYNC_V2_DIFF_CLASSES,
  isSyncTaskState,
  isSyncV2DiffClass,
  projectConflictTriple,
  projectDashboard,
  projectDevices,
  projectDiff,
  projectRestoreResult,
  projectTaskRow,
  projectTaskRows,
  projectUndoPlan,
} from './read-models.ts'
import type { SyncTask } from '../../sync/v2/contracts.ts'

const HASH = 'sha256:' + 'b'.repeat(64)

/** 以上三项之外，队列还会在 `queued` 上带一个 `pausedAt` 锚点（冻结契约里没有它）。 */
type QueueTask = SyncTask & { readonly pausedAt?: string }

function task(overrides: Partial<QueueTask> = {}): QueueTask {
  return {
    id: 't-1',
    kind: 'sync',
    groupId: 'g-1',
    priority: 1,
    idempotencyKey: 'key-1',
    state: 'queued',
    attempts: 0,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    payload: { blob: new Uint8Array([9, 9, 9]) },
    ...overrides,
  }
}

/* ------------------------------------------------------------------ 任务 */

test('projectTaskRow：payload 与 idempotencyKey 绝不出口，缺省字段给 null 而不是 undefined', () => {
  const row = projectTaskRow(task())
  const keys = Object.keys(row)
  assert.equal(keys.includes('payload'), false)
  assert.equal(keys.includes('idempotencyKey'), false)
  assert.equal(row.providerId, null)
  assert.equal(row.phase, null)
  assert.equal(row.progress, null)
  assert.equal(row.nextAttemptAt, null)
  assert.equal(row.error, null)
  assert.equal(row.partial, false)
  assert.equal(row.terminal, false)
  assert.equal(row.paused, false)
  assert.equal(row.canCancel, true)
  assert.equal(row.canPause, true)
  assert.equal(row.canResume, false)
})

test('projectTaskRow：R-08 partially_completed 单独成档且算终态', () => {
  const partial = projectTaskRow(task({ state: 'succeeded', phase: 'partially_completed' }))
  assert.equal(partial.partial, true)
  assert.equal(partial.terminal, true)
  const completed = projectTaskRow(task({ state: 'succeeded', phase: 'completed' }))
  assert.equal(completed.partial, false)
  assert.equal(completed.terminal, true)
})

test('projectTaskRow：分母为零时不给比例（ratio = null，但 done/total 原值照给）', () => {
  const row = projectTaskRow(task({ state: 'running', phase: 'scanning', progress: { done: 0, total: 0 } }))
  assert.deepEqual(row.progress, { done: 0, total: 0, ratio: null })
  const halfway = projectTaskRow(task({ state: 'running', phase: 'merging', progress: { done: 1, total: 3 } }))
  assert.deepEqual(halfway.progress, { done: 1, total: 3, ratio: 1 / 3 })
})

test('projectTaskRow：暂停锚点在 ⇒ paused/可恢复为真、不可再暂停（`phase` 保持原值）', () => {
  /* 队列暂停时只写 `pausedAt`，`state` 仍是 queued、`phase` 保持暂停前的阶段（实测 scanning）。 */
  const paused = projectTaskRow(task({ state: 'queued', phase: 'scanning', pausedAt: '2026-12-02T10:05:00.000Z' }))
  assert.equal(paused.paused, true)
  assert.equal(paused.canResume, true)
  assert.equal(paused.canPause, false)
  assert.equal(paused.canCancel, true, '暂停中的任务仍然可以取消')
  assert.equal(paused.phase, 'scanning', '行里的 phase 是引擎原值，不许被暂停改写成 paused')
})

test('projectTaskRow：无锚点的 queued 只能暂停、不能恢复；终态三个按钮全不出', () => {
  const queued = projectTaskRow(task({ state: 'queued' }))
  assert.equal(queued.paused, false)
  assert.equal(queued.canResume, false)
  assert.equal(queued.canPause, true)

  const done = projectTaskRow(task({ state: 'succeeded', phase: 'completed' }))
  assert.equal(done.paused, false)
  assert.equal(done.canPause, false)
  assert.equal(done.canResume, false)
  assert.equal(done.canCancel, false)
})

test('projectTaskRow 反向自检：`phase: paused` 但无 pausedAt ⇒ 不可恢复（死路不许写回来）', () => {
  /* 契约的 `SyncPhase` 里有 'paused'，但队列从不写它；靠 phase 判暂停是永远不会成立的老路。 */
  const stale = projectTaskRow(task({ state: 'queued', phase: 'paused' }))
  assert.equal(stale.paused, false)
  assert.equal(stale.canResume, false, '`phase === paused` 不能当作可恢复的依据')
  assert.equal(stale.canPause, true)
  /* 反向对照：同一份输入加上真锚点才会翻转 —— 证明前一条不是被「恒 false」蒙对的。 */
  const real = projectTaskRow(task({ state: 'queued', phase: 'paused', pausedAt: '2026-12-02T10:05:00.000Z' }))
  assert.equal(real.canResume, true)
})

test('projectTaskRow 反向自检：取消不清理 pausedAt，故终态即便带锚点也不可恢复', () => {
  /* `cancelLocked` 只改 state，不删 `pausedAt` ⇒ 只看锚点会把已取消的行读成「可恢复」。 */
  const cancelled = projectTaskRow(task({ state: 'cancelled', pausedAt: '2026-12-02T10:05:00.000Z' }))
  assert.equal(cancelled.paused, true, '锚点确实还在（如实投影）')
  assert.equal(cancelled.canResume, false, '但终态不可恢复 —— 所以 canResume 必须连带判 state')
})

test('projectTaskRow：dead 不可取消；FSM 终态也算终态', () => {
  const dead = projectTaskRow(task({ state: 'dead', attempts: 8 }))
  assert.equal(dead.canCancel, false)
  assert.equal(dead.terminal, true)
  const cancelled = projectTaskRow(task({ state: 'queued', phase: 'cancelled' }))
  assert.equal(cancelled.terminal, true, 'FSM 终态也算终态（队列状态还没回过神也不能当进行中）')
})

test('projectTaskRow：引擎给负数/小数即抛（夹取等于替引擎撒谎）', () => {
  assert.throws(() => projectTaskRow(task({ attempts: -1 })), /sync-v2-invalid-count: attempts=-1/)
  assert.throws(() => projectTaskRow(task({ progress: { done: 0, total: 1.5 } })), /sync-v2-invalid-count: progress\.total=1\.5/)
})

test('projectTaskRows：createdAt 倒序、同刻按 id 升序（确定性，与引擎顺序无关）', () => {
  const rows = projectTaskRows([
    task({ id: 'b', createdAt: '2026-12-02T00:00:00.000Z' }),
    task({ id: 'a', createdAt: '2026-12-02T00:00:00.000Z' }),
    task({ id: 'z', createdAt: '2026-12-01T00:00:00.000Z' }),
  ])
  assert.deepEqual(rows.map((row) => row.id), ['a', 'b', 'z'])
})

test('isSyncTaskState：只认契约里的六个状态', () => {
  for (const state of ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'dead']) {
    assert.equal(isSyncTaskState(state), true, state)
  }
  for (const bad of ['paused', '', 'QUEUED', null, 1]) {
    assert.equal(isSyncTaskState(bad), false, String(bad))
  }
})

/* -------------------------------------------------------------- Dashboard */

test('projectDashboard：attention 只做加法，busy 由五项相加判定', () => {
  const view = projectDashboard({ localOnly: 1, remoteOnly: 2, conflicts: 3, failedTasks: 4, activeDevices: 5 })
  assert.equal(view.attention, 7)
  assert.equal(view.busy, true)
  const idle = projectDashboard({ localOnly: 0, remoteOnly: 0, conflicts: 0, failedTasks: 0, activeDevices: 0 })
  assert.equal(idle.attention, 0)
  assert.equal(idle.busy, false)
})

test('projectDashboard：任一计数非法即抛（不许出现半张表）', () => {
  assert.throws(
    () => projectDashboard({ localOnly: 0, remoteOnly: -2, conflicts: 0, failedTasks: 0, activeDevices: 0 }),
    /sync-v2-invalid-count: remoteOnly=-2/,
  )
  assert.throws(
    () => projectDashboard({ localOnly: Number.NaN, remoteOnly: 0, conflicts: 0, failedTasks: 0, activeDevices: 0 }),
    /sync-v2-invalid-count: localOnly=NaN/,
  )
})

/* ------------------------------------------------------------------ 差异 */

test('projectDiff：byClass 恒含每个类别键（含 unknown）、条目按 path 升序', () => {
  const view = projectDiff([
    { path: 'b/c.json', class: 'conflict' },
    { path: 'a.json', class: 'both' },
  ])
  assert.deepEqual(Object.keys(view.byClass).sort(), [...SYNC_V2_DIFF_CLASSES].sort())
  assert.deepEqual(view.byClass, { 'local-only': 0, 'remote-only': 0, both: 1, new: 0, conflict: 1, unknown: 0 })
  assert.equal(view.total, 2)
  assert.deepEqual(view.entries.map((entry) => entry.path), ['a.json', 'b/c.json'])
})

test('projectDiff：unknown 是真实计数类别，不是被省略的键', () => {
  const view = projectDiff([{ path: 'a.json', class: 'unknown' }])
  assert.equal(view.byClass.unknown, 1, '读不出的路径必须能计数（与「无差异」区分）')
  assert.equal(view.total, 1)
})

test('projectDiff：重复 path / 未知类别即抛（不静默计 0）', () => {
  assert.throws(() => projectDiff([
    { path: 'a.json', class: 'both' },
    { path: 'a.json', class: 'conflict' },
  ]), /sync-v2-duplicate-diff-path: a\.json/)
  assert.throws(
    () => projectDiff([{ path: 'a.json', class: 'weird' } as never]),
    /sync-v2-invalid-diff-class: weird/,
  )
  assert.equal(isSyncV2DiffClass('new'), true)
  assert.equal(isSyncV2DiffClass('weird'), false)
})

/* ------------------------------------------------------------------ 设备 */

test('projectDevices：当前设备优先、lastSeenAt 倒序且未知垫底、current 为 null 表示引擎没标', () => {
  const view = projectDevices([
    { deviceId: 'd-unknown', deviceName: 'linux', lastSeenAt: null, isCurrent: false },
    { deviceId: 'd-old', deviceName: 'mac', lastSeenAt: '2026-11-01T00:00:00.000Z', isCurrent: false },
    { deviceId: 'd-new', deviceName: 'win', lastSeenAt: '2026-12-01T00:00:00.000Z', isCurrent: false },
  ])
  assert.deepEqual(view.devices.map((device) => device.deviceId), ['d-new', 'd-old', 'd-unknown'])
  assert.equal(view.current, null)
  assert.equal(view.total, 3)
})

test('projectDevices：多给的字段不外传', () => {
  const view = projectDevices([
    { deviceId: 'd-1', deviceName: 'win', lastSeenAt: null, isCurrent: true, secret: 'leak' } as never,
  ])
  assert.deepEqual(Object.keys(view.devices[0] ?? {}).sort(), ['deviceId', 'deviceName', 'isCurrent', 'lastSeenAt'])
})

/* ------------------------------------------------------------------ 冲突 */

test('projectConflictTriple：三侧原文可见性 + 缺 remote 原文即 lineDiffReady=false', () => {
  const view = projectConflictTriple({
    path: 'a.json',
    reason: 'both-modified-same-region',
    ancestor: { hash: HASH, text: '{}\n' },
    local: { hash: HASH, text: '{"a":1}\n' },
    remote: { hash: null, text: null },
  })
  assert.deepEqual(view.sidesWithText, ['ancestor', 'local'])
  assert.equal(view.lineDiffReady, false)

  const ready = projectConflictTriple({
    path: 'a.json',
    reason: 'both-modified-same-region',
    ancestor: { hash: null, text: null },
    local: { hash: HASH, text: '{"a":1}\n' },
    remote: { hash: HASH, text: '{"a":2}\n' },
  })
  assert.deepEqual(ready.sidesWithText, ['local', 'remote'])
  assert.equal(ready.lineDiffReady, true)
})

/* ------------------------------------------------------------------ 撤销 */

test('projectUndoPlan：原文只给字节数，三档计数齐全', () => {
  const view = projectUndoPlan({
    txId: 'tx-1',
    restores: [
      { path: 'a.json', expectedCurrentHash: HASH, bytes: new Uint8Array([1, 2, 3]) },
      { path: 'b.json', expectedCurrentHash: HASH },
    ],
    deletions: [{ path: 'c.json', expectedCurrentHash: HASH }],
    skipped: [
      { path: 'd.json', reason: 'moved-on' },
      { path: 'e.json', reason: 'missing' },
      { path: 'f.json', reason: 'conflict' },
    ],
  })
  assert.deepEqual(view.restores.map((entry) => entry.bytes), [3, null])
  assert.deepEqual(view.counts, { restore: 2, delete: 1, skipped: 3 })
  assert.equal(JSON.stringify(view).includes('"0":1'), false)
})

test('projectUndoPlan：if-none-exists 与 not-recreatable 原样透出，不被当成别的档', () => {
  const view = projectUndoPlan({
    txId: 'tx-2',
    restores: [{ path: 'a.json', expectedCurrentHash: null, bytes: new Uint8Array([7]) }],
    deletions: [{ path: 'c.json', expectedCurrentHash: null }],
    skipped: [{ path: 'b.json', reason: 'not-recreatable' }],
  })
  assert.equal(view.restores[0]!.expectedCurrentHash, null, 'null = if-none-exists，不许被填空成 hash')
  assert.equal(view.deletions[0]!.expectedCurrentHash, null)
  assert.deepEqual(view.skipped, [{ path: 'b.json', reason: 'not-recreatable' }], '撤不了 ≠ 文件丢了')
  assert.deepEqual(view.counts, { restore: 1, delete: 1, skipped: 1 })
})

/* -------------------------------------------------------------- 历史恢复 */

test('projectRestoreResult：白名单重建，安全副本凭证原样透出', () => {
  const stripped = projectRestoreResult({
    path: 'profile.yml',
    hash: HASH,
    action: 'restored',
    safetyCopy: { token: 'sc-123', createdAt: '2026-12-02T10:00:00.000Z', existed: true, extra: 'leak' },
  } as never)
  assert.deepEqual(Object.keys(stripped).sort(), ['action', 'hash', 'path', 'safetyCopy'])
  assert.deepEqual(stripped.safetyCopy, { token: 'sc-123', createdAt: '2026-12-02T10:00:00.000Z', existed: true })

  const noop = projectRestoreResult({ path: 'profile.yml', hash: HASH, action: 'noop', safetyCopy: null })
  assert.equal(noop.safetyCopy, null, '引擎没建副本就是 null，绝不补假 token')
})
