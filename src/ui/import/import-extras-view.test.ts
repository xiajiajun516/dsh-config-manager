/**
 * 导入预览页视图的单测（计划 §3p.1 / §3j）。
 *
 * 判据：
 *  - `kind:'Error'` 只进只读面，且不提供任何可写开关（本模块不返回可写载体）；
 *  - 危险目标（`Conflict` + `severity:'error'`）**留在可写面**：本模块不降级、不改判，
 *    由决策页单独成组逐项选边（2026-11-28 恢复；降级函数 `normalizeLegacyDangerItems()` 已删）；
 *  - 敏感文件名（`kind:'Error'`）与其它分区必须原样通过。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readOnlyItemText, readOnlyPlanItems } from './import-extras-view.ts'
import type { ImportPlan, PlanItem } from '../../core/types.ts'

function item(over: Partial<PlanItem> & { id: string }): PlanItem {
  return {
    kind: 'Conflict',
    adapter: 'extras',
    description: 'stub',
    severity: 'info',
    ...over,
  } as PlanItem
}

function planOf(items: PlanItem[]): ImportPlan {
  return { items } as unknown as ImportPlan
}

const fixture = planOf([
  item({ id: 'e:structure', kind: 'Error', severity: 'error' }),
  item({
    id: 'e:sensitive',
    kind: 'Error',
    severity: 'error',
    description: 'sensitive target',
    target: { adapter: 'extras', ref: '.ssh/id_rsa' },
  }),
  item({ id: 'e:env', severity: 'error', description: 'dangerous', target: { adapter: 'extras', ref: '.env' } }),
  item({ id: 'e:agents', severity: 'error', target: { adapter: 'extras', ref: 'AGENTS.md' } }),
  item({ id: 'e:normal', severity: 'info', target: { adapter: 'extras', ref: 'notes.md' } }),
  item({ id: 'e:no-ref', severity: 'error', target: { adapter: 'extras' } as unknown as PlanItem['target'] }),
  item({ id: 'c:create', kind: 'Create', target: { adapter: 'extras', ref: 'sub/app.conf' } }),
  item({ id: 's:error', adapter: 'settings', severity: 'error' }),
])

test('只读面：Error 项按「结构 / 敏感」分桶，非 extras 一律结构', () => {
  const views = readOnlyPlanItems(fixture)
  assert.deepEqual(views.map((v) => v.itemId), ['e:structure', 'e:sensitive'])
  assert.equal(views[0]!.reason, 'unwritable')
  assert.equal(views[0]!.path, undefined)
  assert.equal(views[1]!.reason, 'sensitive')
  assert.equal(views[1]!.path, '.ssh/id_rsa')
})

test('只读面不随 Conflict / Create 变化（危险目标留在可写面，不混进来）', () => {
  const views = readOnlyPlanItems(fixture)
  assert.equal(views.some((v) => v.itemId === 'e:env'), false)
  assert.equal(views.some((v) => v.itemId === 'c:create'), false)
  // 危险目标仍是可决策的 Conflict（severity:'error'），本模块不改写计划项
  const danger = fixture.items.find((i) => i.id === 'e:env')!
  assert.equal(danger.kind, 'Conflict')
  assert.equal(danger.severity, 'error')
})

test('空计划/缺省 plan 不炸（结果页可能拿不到计划）', () => {
  assert.deepEqual(readOnlyPlanItems(null), [])
  assert.deepEqual(readOnlyPlanItems(undefined), [])
})

test('只读行的文本：有路径用路径，结构问题退回描述（渲染点只包一层 redact）', () => {
  const views = readOnlyPlanItems(fixture)
  assert.equal(readOnlyItemText(views[0]!), 'stub')
  assert.equal(readOnlyItemText(views[1]!), '.ssh/id_rsa')
})
