/**
 * 进度投影守卫（WS-F 项 3）。
 *
 * 这组测试真正的目标不是「函数能跑」，而是钉死三件容易在下一轮被改坏的事：
 *   ① **界面永不除 done/total**（源级断言 + 行为断言两条）；
 *   ② `ratio === null` 时没有百分比 —— `0 / 0`、`3 / 10` 都不许折成数字；
 *   ③ 越界比例被**说出来**，不是被夹起来偷偷修好。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  describeCountdown,
  projectBarState,
  projectTaskProgress,
  projectTaskProgressRows,
  ratioToPercent,
  summarizeProgress,
} from './progress-view.ts'
import type { SyncV2TaskRow } from './read-models.ts'

/* -------------------------------------------------------------- 夹具 */

function row(overrides: Partial<SyncV2TaskRow> = {}): SyncV2TaskRow {
  const base: SyncV2TaskRow = {
    id: 'task-1',
    kind: 'sync',
    groupId: 'g1',
    providerId: null,
    priority: 1,
    state: 'running',
    phase: 'merging',
    partial: false,
    terminal: false,
    progress: { done: 3, total: 10, ratio: 0.3 },
    attempts: 1,
    nextAttemptAt: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:05.000Z',
    error: null,
    paused: false,
    canCancel: true,
    canPause: true,
    canResume: false,
    log: [],
  }
  return { ...base, ...overrides }
}

const NOW = '2026-12-02T12:00:00.000Z'

/* -------------------------------------------------------------- 源级钉子 */

test('R2 钉子：本模块源码里没有 done/total 相除，也没有 ×100 的量纲换算以外的算术捷径', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, 'progress-view.ts'), 'utf8')
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
  assert.doesNotMatch(code, /done\s*\/\s*total/, '出现了 done / total：这是界面自算进度，R2 明令禁止')
  assert.doesNotMatch(code, /total\s*===\s*0[\s\S]{0,80}percent/, '出现「分母为零就补 0」的写法')
  // 反向自检：这条钉子必须真的能命中（否则正则写空了也没人知道）
  assert.match('const p = done / total', /done\s*\/\s*total/)
})

/* -------------------------------------------------------------- 百分比 */

test('ratioToPercent：只认 ratio，0/1 边界与四舍五入都照实折', () => {
  assert.deepEqual(ratioToPercent(0.5), { percent: 50, outOfRange: false })
  assert.deepEqual(ratioToPercent(0), { percent: 0, outOfRange: false })
  assert.deepEqual(ratioToPercent(1), { percent: 100, outOfRange: false })
  assert.deepEqual(ratioToPercent(0.335), { percent: 34, outOfRange: false })
  assert.deepEqual(ratioToPercent(null), { percent: null, outOfRange: false })
})

test('ratioToPercent：越界不夹起来修好，percent 按边界 + outOfRange 置真', () => {
  assert.deepEqual(ratioToPercent(1.4), { percent: 100, outOfRange: true })
  assert.deepEqual(ratioToPercent(-0.2), { percent: 0, outOfRange: true })
  assert.deepEqual(ratioToPercent(Number.NaN), { percent: null, outOfRange: true })
})

/* -------------------------------------------------------------- 条形状态 */

test('R2：ratio 为 null 时哪怕 done/total 俱全，也没有百分比（不从 done/total 现算）', () => {
  const bar = projectBarState({ done: 3, total: 10, ratio: null }, false)
  assert.equal(bar.percent, null, 'ratio 为 null 时 percent 必须为 null')
  assert.equal(bar.state, 'indeterminate')
})

test('R2：分母为零不造 0% —— 「没有进度」与「进度是零」必须分开', () => {
  const bar = projectBarState({ done: 0, total: 0, ratio: null }, false)
  assert.equal(bar.percent, null)
  assert.equal(bar.state, 'indeterminate')
})

test('从未上报进度：进行中 = indeterminate，已终态 = settled（不再画成「在动」）', () => {
  assert.equal(projectBarState(null, false).state, 'indeterminate')
  assert.equal(projectBarState(null, true).state, 'settled')
  assert.equal(projectBarState(null, true).percent, null)
})

test('有比例的终态仍是 determinate（100% 是引擎给的，不是界面补的）', () => {
  const bar = projectBarState({ done: 8, total: 8, ratio: 1 }, true)
  assert.deepEqual(bar, { state: 'determinate', percent: 100, outOfRange: false })
})

/* -------------------------------------------------------------- 倒计时 */

test('describeCountdown：五种事实各自可辨，none 与 due 不许混', () => {
  assert.deepEqual(describeCountdown(null, NOW), { kind: 'none' })
  assert.deepEqual(describeCountdown('2026-12-02T11:59:00.000Z', NOW), { kind: 'due' })
  assert.deepEqual(describeCountdown('2026-12-02T12:00:30.000Z', NOW), { kind: 'seconds' })
  assert.deepEqual(describeCountdown('2026-12-02T12:01:30.000Z', NOW), { kind: 'minutes', value: 2 })
  assert.deepEqual(describeCountdown('not-a-time', NOW), { kind: 'invalid' })
})

/* -------------------------------------------------------------- 行视图 */

test('projectTaskProgress：引擎字段原样透传，bar 一定来自 projectBarState', () => {
  const view = projectTaskProgress(row({ partial: true, attempts: 3, nextAttemptAt: '2026-12-02T12:00:30.000Z' }), NOW)
  assert.equal(view.taskId, 'task-1')
  assert.equal(view.phase, 'merging')
  assert.equal(view.state, 'running')
  assert.equal(view.partial, true)
  assert.equal(view.attempts, 3)
  assert.deepEqual(view.bar, { state: 'determinate', percent: 30, outOfRange: false })
  assert.equal(view.done, 3)
  assert.equal(view.total, 10)
  assert.equal(view.hasProgress, true)
  assert.deepEqual(view.retry, { kind: 'seconds' })
  assert.equal(view.paused, false)
  assert.equal(view.canCancel, true)
  assert.equal(view.canPause, true)
  assert.equal(view.canResume, false)
})

test('projectTaskProgress：`paused` 原样透传（动作矩阵的唯一依据，这里不做二次解释）', () => {
  const paused = projectTaskProgress(row({ paused: true, canPause: false, canResume: true }), NOW)
  assert.equal(paused.paused, true)
  assert.equal(paused.canResume, true)
  assert.equal(paused.canPause, false)
  /* 反向自检：源行没带锚点就不得凭空变成 true。 */
  assert.equal(projectTaskProgress(row(), NOW).paused, false)
})

test('projectTaskProgress：没有进度对象时 hasProgress=false，且 done/total 不会被当成「零进度」展示', () => {
  const view = projectTaskProgress(row({ progress: null }), NOW)
  assert.equal(view.hasProgress, false)
  assert.equal(view.bar.percent, null)
})

test('projectTaskProgressRows：顺序沿用数据面给的确定性排序，不重排', () => {
  const rows = [row({ id: 'b' }), row({ id: 'a' })]
  assert.deepEqual(projectTaskProgressRows(rows, NOW).map((r) => r.taskId), ['b', 'a'])
})

/* -------------------------------------------------------------- 摘要 */

test('summarizeProgress：只数条数，没有任何加权百分比字段', () => {
  const rows = projectTaskProgressRows(
    [
      row({ id: 't1', state: 'running', terminal: false }),
      row({ id: 't2', state: 'succeeded', phase: 'completed', terminal: true }),
      row({ id: 't3', state: 'succeeded', phase: 'partially_completed', partial: true, terminal: true }),
      row({ id: 't4', state: 'failed', phase: 'failed', terminal: true }),
      row({ id: 't5', state: 'dead', phase: 'retrying', terminal: true }),
    ],
    NOW,
  )
  const summary = summarizeProgress(rows)
  assert.deepEqual(summary, { total: 5, running: 1, partial: 1, failed: 2, settled: 4 })
  assert.deepEqual(Object.keys(summary).sort(), ['failed', 'partial', 'running', 'settled', 'total'],
    '摘要里一旦出现 percent / ratio，跨任务加权自算就会从这儿溜进来')
})
