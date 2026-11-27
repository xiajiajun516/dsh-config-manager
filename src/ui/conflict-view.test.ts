/**
 * conflict-view 测试（m6-ui，规范 §11）：
 * Keep Current / Use Imported / Review 决策收集与 core 决策表转换。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ConflictCollector } from './conflict-view.ts';
import { makePlan, makePlanItem } from './test-helpers.ts';

function conflictPlan() {
  return makePlan({
    items: [
      makePlanItem({ id: 'settings:a', kind: 'Conflict', description: '设置 a 与目标不同', detail: 'current={x:1} imported={x:2}' }),
      makePlanItem({ id: 'settings:b', kind: 'Conflict', description: '设置 b 与目标不同' }),
      makePlanItem({ id: 'plugin:c', kind: 'Conflict', adapter: 'plugins', description: '插件 c 版本不同' }),
      makePlanItem({ id: 'prompt:d', kind: 'Create', adapter: 'prompts', description: '创建提示 d' }),
    ],
  });
}

test('conflict-view: 只收集 Conflict 项', () => {
  const c = new ConflictCollector(conflictPlan());
  assert.equal(c.conflicts.length, 3);
  assert.equal(c.hasUnresolved, true);
});

test('conflict-view: resolve 设置决策；未知 id 忽略', () => {
  const c = new ConflictCollector(conflictPlan());
  assert.equal(c.resolve('settings:a', 'useImported'), true);
  assert.equal(c.resolve('nope', 'review'), false);
  assert.equal(c.decisionOf('settings:a'), 'useImported');
});

test('conflict-view: unresolved 只含未决/ review 项', () => {
  const c = new ConflictCollector(conflictPlan());
  c.resolve('settings:a', 'keepCurrent');
  c.resolve('plugin:c', 'review');
  const unresolved = c.unresolved();
  assert.deepEqual(unresolved.map((i) => i.id), ['settings:b', 'plugin:c']);
  assert.equal(c.hasUnresolved, true);
  c.resolve('settings:b', 'useImported');
  c.resolve('plugin:c', 'useImported');
  assert.equal(c.hasUnresolved, false);
});

test('conflict-view: toResolutions 输出 core 决策表', () => {
  const c = new ConflictCollector(conflictPlan());
  c.resolve('settings:a', 'keepCurrent');
  c.resolve('settings:b', 'useImported');
  const resolutions = c.toResolutions();
  assert.deepEqual(resolutions, { 'settings:a': 'keepCurrent', 'settings:b': 'useImported' });
});

test('conflict-view: viewItems 提供视图数据（React 绑定）', () => {
  const c = new ConflictCollector(conflictPlan());
  c.resolve('settings:a', 'useImported');
  const views = c.viewItems();
  assert.equal(views.length, 3);
  const first = views.find((v) => v.item.id === 'settings:a')!;
  assert.equal(first.resolution, 'useImported');
  assert.ok(first.currentSummary !== undefined);
});

test('conflict-view: 批量决策（ConflictList 按钮语义）遍历所有冲突并清空未决', () => {
  const c = new ConflictCollector(conflictPlan());
  const applied = c.resolveAll('keepCurrent');
  assert.equal(applied, 3, '批量决策应用到全部 3 个冲突项');
  assert.equal(c.hasUnresolved, false, '批量决策后无未决项');
  const resolutions = c.toResolutions();
  assert.deepEqual(Object.keys(resolutions), ['settings:a', 'settings:b', 'plugin:c']);
  assert.ok(Object.values(resolutions).every((r) => r === 'keepCurrent'), '全部决策为 keepCurrent');
});

test('conflict-view: resolveAll 支持 useImported 且结果可逐项覆写', () => {
  const c = new ConflictCollector(conflictPlan());
  c.resolveAll('useImported');
  // 批量后仍可逐项微调（与 ConflictList「批量 + 单选微调」语义一致）
  assert.equal(c.resolve('settings:a', 'keepCurrent'), true);
  assert.equal(c.decisionOf('settings:a'), 'keepCurrent');
  assert.equal(c.decisionOf('settings:b'), 'useImported');
  assert.equal(c.hasUnresolved, false);
});

test('conflict-view: severity:error 项不进批量（旧计划的危险目标由归一函数处理）', () => {
  // R17-1 的 P0：一次「全部使用备份」不得整文件替换 cordis.patch.yml / 启动关键文件。
  // 2026-11-27 起宿主不再产出这类项（危险目标降级成 Update/warning），旧计划由
  // normalizeLegacyDangerItems() 归一；这里钉住「万一还有 error 项，批量不碰它」。
  const plan = makePlan({
    items: [
      makePlanItem({ id: 'extras:cordis.patch.yml', kind: 'Conflict', adapter: 'extras', severity: 'error', description: '启动补丁与目标不同' }),
      makePlanItem({ id: 'settings:b', kind: 'Conflict', description: '设置 b 与目标不同' }),
    ],
  });
  const c = new ConflictCollector(plan);
  assert.equal(c.conflicts.length, 2);
  assert.deepEqual(c.batchEligible.map((i) => i.id), ['settings:b']);

  // 批量只作用于普通冲突；危险目标保持未决
  assert.equal(c.resolveAll('useImported'), 1);
  assert.equal(c.toResolutions()['settings:b'], 'useImported');
  assert.equal(c.toResolutions()['extras:cordis.patch.yml'], undefined);
  assert.equal(c.hasUnresolved, true);

  // 逐项仍可选边（用户在 ConfirmDialog 里明确确认）
  assert.equal(c.resolve('extras:cordis.patch.yml', 'useImported'), true);
  assert.equal(c.toResolutions()['extras:cordis.patch.yml'], 'useImported');

  // 视图必须能看出「这一行只许逐项确认」
  const view = new ConflictCollector(plan).viewItems();
  assert.equal(view.find((v) => v.item.id === 'extras:cordis.patch.yml')?.requiresPerItem, true);
  assert.equal(view.find((v) => v.item.id === 'settings:b')?.requiresPerItem, false);
});

test('conflict-view: 批量决策与逐项决策结果一致（UI 语义回归）', () => {
  // 「全部保留当前配置」
  const keepAll = new ConflictCollector(conflictPlan());
  const keepApplied = keepAll.resolveAll('keepCurrent');
  assert.equal(keepApplied, 3);
  assert.equal(keepAll.hasUnresolved, false);
  assert.equal(keepAll.toResolutions()['settings:a'], 'keepCurrent');
  assert.equal(keepAll.toResolutions()['plugin:c'], 'keepCurrent');

  // 「全部使用备份配置」
  const useAll = new ConflictCollector(conflictPlan());
  const useApplied = useAll.resolveAll('useImported');
  assert.equal(useApplied, 3);
  assert.equal(useAll.hasUnresolved, false);
  assert.equal(useAll.toResolutions()['settings:a'], 'useImported');
  assert.equal(useAll.toResolutions()['plugin:c'], 'useImported');
});
