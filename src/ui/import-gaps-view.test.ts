/**
 * 缺口清单视图 **与 core 引擎的 parity** 测试（计划 §3b / §3j）。
 *
 * 为什么要有 parity 而不是各测各的：`buildImportGaps()`（core，宿主/CLI/告警共用）与
 * `buildImportGapsView()`（本仓新增，结果页用）判的是同一批计划项。两边一旦口径漂移，
 * 用户会在结果页看到「无需处理」，而分析告警里却有缺口 —— 这正是计划 §3j 禁止的终态。
 * 这里把同一批 fixture 喂给两边，逐条比对 `(kind, code)` 序列与顺序（含排序）。
 *
 * 客户端**看不到**的三类输入（`manifest.skipped`、`customDataSkipped`、链接载体、目标机现状）
 * 不参与本断言：它们由宿主在分析阶段就渲染进 `analysis.warnings`，客户端不重复、不编造。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildImportGaps, flattenGaps } from '../core/import-gaps.ts'
import type { PlanItem } from '../core/types.ts'
import { buildImportGapsView, flattenGapsView, importGapsViewOf, isEmptyGapsView, outstandingGapsView } from './import-gaps-view.ts'
import { restartRequiredItems } from './next-steps.ts'
import type { ImportPlan } from '../core/types.ts'

function item(over: Partial<PlanItem> & { id: string }): PlanItem {
  return {
    kind: 'Conflict',
    adapter: 'customData',
    description: 'stub',
    severity: 'info',
    ...over,
  } as PlanItem
}

/**
 * 覆盖 core 第 1–6 步的 corpus（客户端可见事实内的全部 11 类）。
 * 注意每个 extras 危险目标会同时产 needsRestart(raw-write) + needsManual，这正是要钉住的。
 */
const corpus: PlanItem[] = [
  // 1) 结构上不可写（extras，无 ref）
  item({ id: 'e:structure', kind: 'Error', severity: 'error' }),
  // 1b) 敏感文件（extras，有 ref，命中 core 的敏感名单）
  item({ id: 'e:sensitive', kind: 'Error', severity: 'error', target: { adapter: 'customData', ref: 'nested/secrets.yaml' } }),
  // 1c) 非 extras 的 Error：两边都不产缺口（敏感判定只有宿主能做）
  item({ id: 'c:error', adapter: 'providers', kind: 'Error', severity: 'error' }),
  // 2) 启动关键文件（.env / AGENTS.md）：逐项 useImported 才真写 ⇒ 只产 raw-write
  item({ id: 'e:env', kind: 'Update', severity: 'info', target: { adapter: 'customData', ref: '.env' }, conflict: { itemId: 'e:env', resolution: 'useImported', decidedBy: 'item' } }),
  item({ id: 'e:agents', kind: 'Update', severity: 'info', target: { adapter: 'customData', ref: 'AGENTS.md' }, conflict: { itemId: 'e:agents', resolution: 'useImported', decidedBy: 'item' } }),
  // 2b) 启动关键且 raw write（cordis.patch.yml）⇒ raw-write + partial-coverage
  item({ id: 'e:cordis', kind: 'Update', severity: 'info', target: { adapter: 'customData', ref: 'cordis.patch.yml' }, conflict: { itemId: 'e:cordis', resolution: 'useImported', decidedBy: 'item' } }),
  // 2c) 没获逐项确认（replace 的 Update / 危险目标冲突）⇒ 只有 executable-surface，不报写入与重启
  item({ id: 'e:cordis-undecided', kind: 'Update', severity: 'info', target: { adapter: 'customData', ref: 'cordis.patch.yml' } }),
  item({ id: 'e:runsh', kind: 'Conflict', severity: 'error', target: { adapter: 'customData', ref: 'run.sh' } }),
  // 2d) 非启动关键的危险目标：Create（本机没有 ⇒ 照常写），不进缺口清单
  item({ id: 'e:ps1', kind: 'Create', severity: 'info', target: { adapter: 'customData', ref: 'tools/run.ps1' } }),
  // 3) 普通冲突：目标机已存在且未覆盖
  item({ id: 'e:existing', severity: 'info', target: { adapter: 'customData', ref: 'notes/readme.md' } }),
  // 4) plugins/ 下写入：需重新安装
  item({ id: 'e:plugin', kind: 'Create', target: { adapter: 'customData', ref: 'plugins/foo/index.js' } }),
  // 5) 非文件类
  item({ id: 'p:install', kind: 'Install', adapter: 'plugins', severity: 'warning', label: 'dsh-foo' }),
  item({ id: 'm:create', kind: 'Create', adapter: 'mcp', target: { adapter: 'mcp', ref: 'mcp/foo' } }),
  item({ id: 'm:skip', kind: 'Skip', adapter: 'mcp', target: { adapter: 'mcp', ref: 'mcp/bar' } }),
  item({ id: 's:secret', kind: 'MissingSecret', adapter: 'providers', severity: 'warning', target: { adapter: 'providers', ref: 'openai', file: 'openai' } }),
  item({ id: 'd:dependency', kind: 'MissingDependency', adapter: 'plugins', severity: 'warning', label: 'pnpm' }),
  // 6) profile 内文件：随包走但不随迁移生效
  item({ id: 'c:profile', kind: 'Create', adapter: 'settings', target: { adapter: 'settings', ref: 'profiles/default/settings.yaml', file: 'profiles/default/settings.yaml' } }),
  // 5b) 第三方插件数据目标读不出（§3.4 三格表第三格）：带 ref → 出缺口；缺 ref → 不出
  item({ id: 'pd:unreadable', kind: 'Skip', adapter: 'pluginData', severity: 'warning', target: { adapter: 'pluginData', ref: 'dshHome/plugin-data/db.json' } }),
  item({ id: 'pd:noref', kind: 'Skip', adapter: 'pluginData', severity: 'warning' }),
]

function sequenceOf(items: { kind: string; code: string }[]): string[] {
  return items.map((i) => `${i.kind}/${i.code}`)
}

test('parity：客户端缺口视图与 core 引擎的 (kind, code) 序列逐条一致', () => {
  const core = buildImportGaps({ items: corpus, msg: (key) => key })
  const view = buildImportGapsView({ items: corpus })
  assert.deepEqual(sequenceOf(flattenGapsView(view)), sequenceOf(flattenGaps(core)))
})

test('parity：分组归属一致（不是只在展平后偶然相等）', () => {
  const core = buildImportGaps({ items: corpus, msg: (key) => key })
  const view = buildImportGapsView({ items: corpus })
  for (const group of ['needsRestart', 'needsManual', 'skipped'] as const) {
    assert.deepEqual(
      view[group].map((i) => `${i.kind}/${i.code}`),
      core[group].map((i) => `${i.kind}/${i.code}`),
      `分组 ${group} 与 core 不一致`,
    )
  }
})

test('同一路径既需重启又需人工时两侧都产两条（不合并）', () => {
  const cordis = corpus.find((i) => i.id === 'e:cordis')! // cordis.patch.yml + 逐项决议
  const view = buildImportGapsView({ items: [cordis] })
  assert.deepEqual(view.needsRestart.map((i) => i.code), ['raw-write'])
  assert.deepEqual(view.needsManual.map((i) => i.code), ['partial-coverage'])
})

test('未获逐项确认：同一路径只产一条 executable-surface（不谎称已写入 / 不含重启）', () => {
  const undecided = corpus.find((i) => i.id === 'e:cordis-undecided')!
  const view = buildImportGapsView({ items: [undecided] })
  assert.deepEqual(view.needsRestart, [], '没写就不该宣布需重启')
  assert.deepEqual(view.needsManual.map((i) => [i.code, i.severity]), [['executable-surface', 'error']])
})

test('组内排序：error → warning → info，再按路径（与 core 同口径）', () => {
  const view = buildImportGapsView({
    items: [
      item({ id: 'a', severity: 'info', target: { adapter: 'customData', ref: 'z-notes.md' } }),
      item({ id: 'b', kind: 'Update', severity: 'warning', target: { adapter: 'customData', ref: 'settings.yaml' } }),
      item({ id: 'c', kind: 'Update', severity: 'warning', target: { adapter: 'customData', ref: 'cordis.patch.yml' } }),
    ],
  })
  assert.deepEqual(view.needsManual.map((i) => i.path), ['cordis.patch.yml', 'settings.yaml'])
  assert.deepEqual(view.skipped.map((i) => i.path), ['z-notes.md'])
})

test('空计划 = 空缺口（调用方据此决定是否渲染面板）', () => {
  assert.equal(isEmptyGapsView(importGapsViewOf(null)), true)
  assert.equal(importGapsViewOf(undefined).needsRestart.length, 0)
  assert.equal(isEmptyGapsView(importGapsViewOf({ items: [] } as never)), true)
  assert.equal(isEmptyGapsView(buildImportGapsView({ items: corpus })), false)
})

test('结果页面板少报的两个码，必须由收尾清单逐条覆盖（否则就是少报）', () => {
  // 契约：`outstandingGapsView()` 去掉 `plugin-install` / `mcp-restart` 的前提是
  // `restartRequiredItems()` 把**同一批计划项**逐条列出来。这里不测「实现里写了哪两个码」，
  // 而测「去重是否安全」：被去掉的项在收尾清单里一个不少、且不多。
  const plan = {
    id: 'plan-1',
    items: [
      item({ id: 'plugins:foo', kind: 'Install', adapter: 'plugins', description: '安装 foo' }),
      item({ id: 'mcp:srv', kind: 'Update', adapter: 'mcp', description: '更新 srv' }),
      item({ id: 'plugins:skipped', kind: 'Skip', adapter: 'plugins', description: '跳过' }),
    ],
  } as unknown as ImportPlan

  const full = importGapsViewOf(plan)
  const shown = outstandingGapsView(plan)
  const dropped = full.needsRestart.filter((i) => !shown.needsRestart.some((s) => s.itemId === i.itemId))

  assert.deepEqual(dropped.map((i) => i.code).sort(), ['mcp-restart', 'plugin-install'], '去重的只有这两类')
  const restart = restartRequiredItems(plan).map((i) => i.id).sort()
  assert.deepEqual(dropped.map((i) => i.itemId).sort(), restart, '被去掉的项必须与收尾清单逐条同集')
})
