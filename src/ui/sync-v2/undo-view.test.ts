import assert from 'node:assert/strict'
import test from 'node:test'

import {
  UNDO_SKIP_REASON_KEYS,
  canApplyUndoPlan,
  isUndoPlanChanged,
  summarizeUndoTxPaths,
} from './undo-view.ts'
import type { SyncV2UndoView } from './read-models.ts'

function planWith(counts: { restore: number; delete: number; skipped: number }): SyncV2UndoView {
  return {
    txId: 'tx-1',
    planId: 'undo-0123456789abcdef',
    restores: [],
    deletions: [],
    skipped: [],
    counts,
  }
}

test('canApplyUndoPlan：仅当存在 restore 或 delete 时才允许执行；全 skipped 禁止提交', () => {
  assert.equal(canApplyUndoPlan(null), false)
  assert.equal(canApplyUndoPlan(planWith({ restore: 0, delete: 0, skipped: 2 })), false)
  assert.equal(canApplyUndoPlan(planWith({ restore: 1, delete: 0, skipped: 1 })), true)
  assert.equal(canApplyUndoPlan(planWith({ restore: 0, delete: 1, skipped: 0 })), true)
})

test('UNDO_SKIP_REASON_KEYS：覆盖全部四种跳过原因且键名互不重复', () => {
  const values = Object.values(UNDO_SKIP_REASON_KEYS)
  assert.equal(values.length, 4)
  assert.equal(new Set(values).size, 4)
})

test('isUndoPlanChanged：仅命中 invalid-request + plan-changed', () => {
  assert.equal(isUndoPlanChanged({ available: false, reason: 'invalid-request', detail: 'plan-changed' }), true)
  assert.equal(isUndoPlanChanged({ available: false, reason: 'invalid-request', detail: 'bad-arg' }), false)
  assert.equal(isUndoPlanChanged({ available: false, reason: 'not-found', detail: 'plan-changed' }), false)
})

test('summarizeUndoTxPaths：最多展示前两条路径并准确计算剩余条数', () => {
  assert.deepEqual(summarizeUndoTxPaths(['a.json'], 1), { preview: 'a.json', moreCount: 0 })
  assert.deepEqual(summarizeUndoTxPaths(['a.json', 'b.md', 'c.md'], 5), { preview: 'a.json · b.md', moreCount: 3 })
  assert.deepEqual(summarizeUndoTxPaths([], 0), { preview: '', moreCount: 0 })
})
