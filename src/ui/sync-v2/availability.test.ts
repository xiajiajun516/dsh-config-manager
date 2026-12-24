/**
 * 诚实信封的单测：available / unavailable 的判别联合必须让「把未就绪当空数据」写不出来。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SYNC_V2_STATE_DIRNAME,
  SYNC_V2_TASKS_FILE,
  SYNC_V2_TASKS_JOURNAL_FILE,
  SYNC_V2_UNAVAILABLE_REASONS,
  SyncV2NotFoundError,
  available,
  isAvailable,
  unavailable,
} from './availability.ts'
import type { SyncV2Result, SyncV2StateProbe } from './availability.ts'

const PROBE: SyncV2StateProbe = {
  stateDir: 'C:/dsh/sync/v2',
  tasks: { present: true, bytes: 12, mtimeMs: 1_700_000_000_000 },
  journal: { present: false, bytes: null, mtimeMs: null },
}

test('计划 §6.4 的落盘名字与状态根目录名逐字固定', () => {
  assert.equal(SYNC_V2_STATE_DIRNAME, 'v2')
  assert.equal(SYNC_V2_TASKS_FILE, 'tasks.json')
  assert.equal(SYNC_V2_TASKS_JOURNAL_FILE, 'tasks.journal.jsonl')
})

test('原因码表无重复且含「未实现 / 读不出 / 超时 / 参数 / 不存在 / 无主基线」六档', () => {
  assert.equal(new Set(SYNC_V2_UNAVAILABLE_REASONS).size, SYNC_V2_UNAVAILABLE_REASONS.length)
  assert.deepEqual([...SYNC_V2_UNAVAILABLE_REASONS], [
    'engine-not-implemented',
    'state-unreadable',
    'timeout',
    'invalid-request',
    'not-found',
    'baseline-unowned',
  ])
})

test('available：有数据才带 data；有盘面事实才带 state', () => {
  assert.deepEqual(available([1, 2]), { available: true, data: [1, 2] })
  assert.deepEqual(available([], PROBE), { available: true, data: [], state: PROBE })
})

test('unavailable：只有原因码与可选诊断，没有 data 字段', () => {
  const bare = unavailable('engine-not-implemented')
  assert.deepEqual(bare, { available: false, reason: 'engine-not-implemented' })
  assert.equal('data' in bare, false)

  const detailed = unavailable('state-unreadable', { detail: 'EACCES', state: PROBE })
  assert.deepEqual(detailed, { available: false, reason: 'state-unreadable', detail: 'EACCES', state: PROBE })
})

test('isAvailable：判别后 data 才可读（unavailable 分支上 data 不存在）', () => {
  const yes: SyncV2Result<number> = available(7)
  const no: SyncV2Result<number> = unavailable('timeout')
  assert.equal(isAvailable(yes), true)
  assert.equal(isAvailable(no), false)
  if (isAvailable(yes)) assert.equal(yes.data, 7)
  else assert.fail('available 分支不应被判成 unavailable')
  assert.equal(no.available, false)
})

test('SyncV2NotFoundError 是可 instanceof 的独立类型（端口用它区分「没有」与「读不出」）', () => {
  const error = new SyncV2NotFoundError('task-not-found: t-1')
  assert.equal(error.name, 'SyncV2NotFoundError')
  assert.equal(error instanceof Error, true)
  assert.equal(error instanceof SyncV2NotFoundError, true)
})
