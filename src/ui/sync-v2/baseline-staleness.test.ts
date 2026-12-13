/**
 * 浏览器安全的基线过期判定（SYNC-BUSY-04）：搬移后的实现必须与宿主入口**同一份**。
 *
 * 为什么单独测：这两个函数现在同时被宿主（经 `src/sync/baseline/staleness.ts` 转发）与客户端
 * （直接 import）使用。任何一边偷偷改语义，另一边的行为就会漂——那正是「两处各写一套」的老路。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BASELINE_STALE_MIN_ROUNDS,
  evaluateBaselineStaleness,
  normalizeUnlandedSections,
} from './baseline-staleness.ts'
import {
  evaluateBaselineStaleness as hostEvaluate,
  normalizeUnlandedSections as hostNormalize,
} from '../../sync/baseline/staleness.ts'

test('SYNC-BUSY-04-01 归一化：去空、去重、排序，非数组一律空集（诊断字段不抛错）', () => {
  assert.deepEqual(normalizeUnlandedSections(['b', '', 'a', 'b']), ['a', 'b'])
  assert.deepEqual(normalizeUnlandedSections(undefined), [])
  assert.deepEqual(normalizeUnlandedSections('not-an-array'), [])
  assert.deepEqual(normalizeUnlandedSections([1, null, {}]), [])
})

test('SYNC-BUSY-04-02 判定：连续两轮未落地 → stale，轮数可核对', () => {
  const result = evaluateBaselineStaleness({
    rounds: [
      { unlandedSections: ['plugins'] },
      { unlandedSections: ['plugins', 'settings'] },
    ],
  })
  assert.equal(result.stale, true)
  assert.equal(result.summary.threshold, BASELINE_STALE_MIN_ROUNDS)
  // 只有 plugins 连续两轮都在；settings 只在最近一轮出现 → 计数 1，未达阈值（这正是「中间断一轮就出局」）。
  assert.deepEqual(result.sections.map((s) => s.id), ['plugins'])
  assert.equal(result.sections[0]?.rounds, 2)
})

test('SYNC-BUSY-04-03 判定：一轮都没有 → unknown（绝不回落成「没问题」）', () => {
  assert.equal(evaluateBaselineStaleness({}).stale, undefined)
  assert.equal(evaluateBaselineStaleness({ rounds: [] }).stale, undefined)
})

test('SYNC-BUSY-04-04 宿主转发面与 ui 实现是同一份（不许各写一套）', () => {
  assert.equal(hostEvaluate, evaluateBaselineStaleness, 'eval 必须是同一个函数引用')
  assert.equal(hostNormalize, normalizeUnlandedSections, 'normalize 必须是同一个函数引用')
})
