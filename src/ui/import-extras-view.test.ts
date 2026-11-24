/**
 * 导入预览页三分法视图的单测（计划 §3p.1 / §3j）。
 *
 * 判据：
 *  - `kind:'Error'` 只进只读面，且不提供任何可写开关（本模块不返回可写载体）；
 *  - 危险目标 = `Conflict` + `severity:'error'` + 有 `target.ref`，缺省决策恒为 `keepCurrent`；
 *  - 启动关键文件（`BOOT_CRITICAL_RELS`）与普通可执行面在弹窗文案上必须分开；
 *  - 弹窗里的逐条勾选只影响**该条**：没勾的退回跳过，勾上的放行。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  dangerConflicts,
  defaultDangerResolutions,
  pendingDangerAdoptions,
  readOnlyItemText,
  readOnlyPlanItems,
  resolveDangerAdoptions,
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

test('危险面：只收 Conflict + severity error + 有 ref', () => {
  const views = dangerConflicts(fixture)
  assert.deepEqual(views.map((v) => v.itemId), ['e:env', 'e:agents'])
  assert.deepEqual(views.map((v) => v.path), ['.env', 'AGENTS.md'])
})

test('启动关键文件与普通可执行面必须可区分（弹窗文案分叉）', () => {
  const views = dangerConflicts(planOf([
    item({ id: 'a', severity: 'error', target: { adapter: 'extras', ref: 'cordis.patch.yml' } }),
    item({ id: 'b', severity: 'error', target: { adapter: 'extras', ref: 'tools/run.ps1' } }),
  ]))
  assert.equal(views[0]!.bootCritical, true)
  assert.equal(views[1]!.bootCritical, false)
})

test('缺省决策恒为「跳过」（用户什么都不做 = 安全的那一边）', () => {
  const resolutions = defaultDangerResolutions(fixture)
  assert.deepEqual(resolutions, { 'e:env': 'keepCurrent', 'e:agents': 'keepCurrent' })
})

test('待确认采纳：只挑「已选写入但还没在弹窗放行」的项', () => {
  const views = dangerConflicts(fixture)
  const resolutions: Record<string, string> = { 'e:env': 'useImported', 'e:agents': 'keepCurrent' }
  const pending = pendingDangerAdoptions(views, (id) => resolutions[id] ?? null, new Set())
  assert.deepEqual(pending.map((v) => v.itemId), ['e:env'])
  // 放行过的不再反复问
  assert.deepEqual(
    pendingDangerAdoptions(views, (id) => resolutions[id] ?? null, new Set(['e:env'])),
    [],
  )
})

test('弹窗逐条勾选：没勾的退回跳过，勾上的放行', () => {
  const outcome = resolveDangerAdoptions([
    { itemId: 'e:env', checked: true },
    { itemId: 'e:agents', checked: false },
  ])
  assert.deepEqual(outcome.adopted, ['e:env'])
  assert.deepEqual(outcome.reverted, ['e:agents'])
})

test('空计划/缺省 plan 不炸（结果页可能拿不到计划）', () => {
  assert.deepEqual(readOnlyPlanItems(null), [])
  assert.deepEqual(dangerConflicts(undefined), [])
  assert.deepEqual(defaultDangerResolutions(null), {})
})

test('只读行的文本：有路径用路径，结构问题退回描述（渲染点只包一层 redact）', () => {
  const views = readOnlyPlanItems(fixture)
  assert.equal(readOnlyItemText(views[0]!), 'stub')
  assert.equal(readOnlyItemText(views[1]!), '.ssh/id_rsa')
})
