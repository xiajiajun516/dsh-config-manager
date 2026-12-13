import assert from 'node:assert/strict'
import test from 'node:test'
import type { RunState } from '../../../core/run-registry.ts'
import { selectOperationProgress } from './use-operation-progress.ts'

function makeRun(overrides: Partial<RunState> = {}): RunState {
  return {
    runId: 'r-1',
    kind: 'operation',
    op: 'profile-copy',
    status: 'running',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    section: null,
    sectionTotal: null,
    item: 2,
    itemTotal: 5,
    detail: 'node_modules',
    log: [],
    ...overrides,
  }
}

test('selectOperationProgress: 命中运行中的目标 op 并映射真实进度', () => {
  const res = selectOperationProgress([
    makeRun({ runId: 'r-done', status: 'done', item: 5, itemTotal: 5 }),
    makeRun({ runId: 'r-other', op: 'disk-usage-cleanup', item: 1, itemTotal: 2 }),
    makeRun({ runId: 'r-target', op: 'profile-copy', item: 3, itemTotal: 8, detail: 'package.json' }),
  ], 'profile-copy')

  assert.ok(res !== null)
  assert.equal(res.step, 3)
  assert.equal(res.total, 8)
  assert.equal(res.detail, 'package.json')
})

test('selectOperationProgress: 无运行中匹配项（已完成/失败/不同 op）时返回 null', () => {
  assert.equal(selectOperationProgress([], 'profile-copy'), null)
  assert.equal(selectOperationProgress([makeRun({ status: 'done' })], 'profile-copy'), null)
  assert.equal(selectOperationProgress([makeRun({ status: 'failed' })], 'profile-copy'), null)
  assert.equal(selectOperationProgress([makeRun({ kind: 'import' })], 'profile-copy'), null)
  assert.equal(selectOperationProgress([makeRun({ op: 'foreign-import' })], 'profile-copy'), null)
})
