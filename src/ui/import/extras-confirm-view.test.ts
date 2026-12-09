/**
 * 导出侧「一次勾选 = 授权一整棵顶层目录」判定的单测（计划 §3j / RT16-6）。
 *
 * 判据：
 *  - 只有 **新变成选中** 且带 `needsConfirm` 的单元触发确认（已勾着的不再反复打扰）；
 *  - 合计文件数 / 体积按 `needsConfirm` 求和（不是按成员数近似）；
 *  - 取消弹窗只退回「本次要授权的那些单元」，不动同时期别的勾选变化。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  confirmBadgeOf,
  newlyConfirmedUnits,
  revertConfirmedSelection,
} from './extras-confirm-view.ts'
import type { Selection, SelectionSection } from '../selection/selection-model.ts'

const sections: SelectionSection[] = [
  {
    section: 'extras',
    count: 3,
    sizeBytes: 100,
    units: [
      {
        id: 'extras:big-dir',
        label: 'big-dir',
        sizeBytes: 60 * 1024 * 1024,
        needsConfirm: { fileCount: 5000, sizeBytes: 60 * 1024 * 1024 },
      },
      { id: 'extras:small', label: 'notes.md', sizeBytes: 1024 },
    ],
  },
]

const empty: Selection = { sections: [], excluded: [] }
const extrasOn: Selection = { sections: ['extras'], excluded: ['extras:big-dir', 'extras:small'] }

test('新勾选整树单元 → 求出确认请求（合计来自 needsConfirm）', () => {
  const next: Selection = { sections: ['extras'], excluded: ['extras:small'] }
  const prompt = newlyConfirmedUnits(sections, extrasOn, next)
  assert.ok(prompt !== null)
  assert.equal(prompt.units.length, 1)
  assert.equal(prompt.units[0]!.unitId, 'extras:big-dir')
  assert.equal(prompt.fileCount, 5000)
  assert.equal(prompt.sizeBytes, 60 * 1024 * 1024)
})

test('已勾着的整树单元不会在别处改动时反复弹窗', () => {
  const was: Selection = { sections: ['extras'], excluded: ['extras:small'] }
  const next: Selection = { sections: ['extras'], excluded: [] }
  assert.equal(newlyConfirmedUnits(sections, was, next), null)
})

test('没有 needsConfirm 的单元不弹窗（小条目勾选就是勾选）', () => {
  const next: Selection = { sections: ['extras'], excluded: ['extras:big-dir'] }
  // 勾的是 extras:small（无 needsConfirm），big-dir 仍排除
  const prompt = newlyConfirmedUnits(sections, extrasOn, next)
  assert.equal(prompt, null)
})

test('分区块勾上（excluded 清空）时逐个整树单元都进确认面', () => {
  const next: Selection = { sections: ['extras'], excluded: [] }
  const prompt = newlyConfirmedUnits(sections, empty, next)
  assert.ok(prompt !== null)
  assert.deepEqual(prompt.units.map((u) => u.unitId), ['extras:big-dir'])
})

test('取消弹窗：只退回本次授权的单元，保留同期的其它变化', () => {
  const next: Selection = { sections: ['extras', 'ui'], excluded: [] }
  const prompt = newlyConfirmedUnits(sections, extrasOn, next)
  assert.ok(prompt !== null)
  const reverted = revertConfirmedSelection(next, prompt)
  assert.deepEqual(reverted.sections, ['extras', 'ui'])
  assert.deepEqual(reverted.excluded, ['extras:big-dir'])
})

test('徽章：只有 needsConfirm 的单元才有「整棵树」事实', () => {
  assert.deepEqual(confirmBadgeOf(sections[0]!.units[0]!), {
    fileCount: 5000,
    sizeBytes: 60 * 1024 * 1024,
  })
  assert.equal(confirmBadgeOf(sections[0]!.units[1]!), null)
})
