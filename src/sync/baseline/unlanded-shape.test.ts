/**
 * 未落地清单的纯形状层（SYNC-BUSY-04）：`src/sync/unlanded.ts` 与判定层共用同一份归一化。
 *
 * 为什么单独测：这个函数现在有两个入口（`unlanded.ts` re-export 给记账层、`staleness.ts` 直接
 * import 给判定层）。任何一次「顺手改一下」都会同时影响两边的轮数统计，必须钉住形状。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeUnlandedSections } from './unlanded-shape.ts'
import { normalizeUnlandedSections as viaUnlanded } from '../unlanded.ts'

test('SYNC-BUSY-04-01 归一化：去空串、去重、排序', () => {
  assert.deepEqual(normalizeUnlandedSections(['b', '', 'a', 'b']), ['a', 'b'])
})

test('SYNC-BUSY-04-02 归一化：形状不符一律空集，绝不抛错（诊断字段）', () => {
  assert.deepEqual(normalizeUnlandedSections(undefined), [])
  assert.deepEqual(normalizeUnlandedSections(null), [])
  assert.deepEqual(normalizeUnlandedSections('not-an-array'), [])
  assert.deepEqual(normalizeUnlandedSections([1, null, {}, '']), [])
})

test('SYNC-BUSY-04-03 两个入口是同一份实现（不许各写一套）', () => {
  assert.equal(viaUnlanded, normalizeUnlandedSections, 'unlanded.ts 必须是 re-export，不是第二份实现')
})
