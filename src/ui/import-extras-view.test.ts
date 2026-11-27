/**
 * 导入预览页视图的单测（计划 §3p.1 / §3j）。
 *
 * 判据：
 *  - `kind:'Error'` 只进只读面，且不提供任何可写开关（本模块不返回可写载体）；
 *  - 旧计划里 extras 的危险目标（`Conflict` + `severity:'error'`）由 `normalizeLegacyDangerItems()`
 *    就地归一成普通覆盖项 —— 冲突页不再要求逐项确认（2026-11-27 用户裁决，宿主侧同步降级）；
 *  - 归一只碰 extras 的危险目标：敏感文件名（`kind:'Error'`）与其它分区必须保持原样。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeLegacyDangerItems,
  readOnlyItemText,
  readOnlyPlanItems,
} from './import-extras-view.ts'
import type { ImportPlan, PlanItem } from '../core/types.ts'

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

test('只读面不随 Conflict / Create 变化（它们是可写面，不能混进来）', () => {
  const views = readOnlyPlanItems(fixture)
  assert.equal(views.some((v) => v.itemId === 'e:env'), false)
  assert.equal(views.some((v) => v.itemId === 'c:create'), false)
})

test('旧计划归一：extras 的 Conflict+error 变 Update+warning，冲突决议被摘掉', () => {
  const out = normalizeLegacyDangerItems(fixture)
  const byId = new Map(out.items.map((i) => [i.id, i]))
  for (const id of ['e:env', 'e:agents', 'e:no-ref']) {
    const view = byId.get(id)!
    assert.equal(view.kind, 'Update', id + ' 应改判覆盖')
    assert.equal(view.severity, 'warning', id + ' 应只标警示')
    assert.equal(view.conflict, undefined, id + ' 不应再带冲突决议')
  }
  // 描述与目标保留：归一不能把「为什么危险」抹掉
  assert.equal(byId.get('e:env')!.description, 'dangerous')
  assert.equal(byId.get('e:env')!.target?.ref, '.env')
})

test('归一只碰 extras 的危险目标：只读项、普通冲突、Create、其它分区原样', () => {
  const out = normalizeLegacyDangerItems(fixture)
  const byId = new Map(out.items.map((i) => [i.id, i]))
  assert.deepEqual(byId.get('e:structure'), fixture.items[0])
  assert.deepEqual(byId.get('e:sensitive'), fixture.items[1])
  assert.deepEqual(byId.get('e:normal'), fixture.items[4])
  assert.deepEqual(byId.get('c:create'), fixture.items[6])
  assert.deepEqual(byId.get('s:error'), fixture.items[7])
})

test('归一不就地改原计划，且二次调用无变化（幂等）', () => {
  const out = normalizeLegacyDangerItems(fixture)
  assert.notEqual(out, fixture)
  assert.equal(fixture.items[2]!.kind, 'Conflict')
  assert.equal(fixture.items[2]!.severity, 'error')
  const again = normalizeLegacyDangerItems(out)
  assert.deepEqual(again, out)
})

test('空计划/缺省 plan 不炸（结果页可能拿不到计划）', () => {
  assert.deepEqual(readOnlyPlanItems(null), [])
  assert.equal(normalizeLegacyDangerItems(null), null)
})

test('只读行的文本：有路径用路径，结构问题退回描述（渲染点只包一层 redact）', () => {
  const views = readOnlyPlanItems(fixture)
  assert.equal(readOnlyItemText(views[0]!), 'stub')
  assert.equal(readOnlyItemText(views[1]!), '.ssh/id_rsa')
})
