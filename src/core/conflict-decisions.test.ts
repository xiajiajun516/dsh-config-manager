/**
 * 冲突决策单点实现（`applyItemResolution`）单测。
 *
 * 守的是「导入与其它写回路径共用同一份语义」这条不变量：
 *  - 非 Conflict 项**原样返回**（同引用），决策不能顺手改写其它 kind；
 *  - 逐项决议优先于全局策略；
 *  - `useImported` 必须带 `decidedBy: 'item'`（写回守卫据此才允许清空被剥空叶子）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { applyItemResolution } from './conflict-decisions.ts';
import { makeMsg } from './messages.ts';
import type { ImportDecisions, PlanItem, PlanItemKind } from './types.ts';

const msg = makeMsg('zh');

function conflictItem(overrides: Partial<PlanItem> = {}): PlanItem {
  return {
    id: 'plugins:foo',
    kind: 'Conflict',
    adapter: 'plugins',
    description: '插件 foo 与包内版本不同',
    detail: '插件已存在：',
    severity: 'warning',
    conflict: { itemId: 'plugins:foo', resolution: 'review' },
    ...overrides,
  };
}

function decisions(partial: Partial<ImportDecisions> = {}): ImportDecisions {
  return { strategy: 'merge', resolutions: {}, pathMappings: [], ...partial };
}

test('conflict: 非 Conflict 项返回同一引用', () => {
  const kinds: PlanItemKind[] = [
    'Create', 'Update', 'Skip', 'Install', 'MissingSecret',
    'MissingDependency', 'PathMapping', 'Warning', 'Error',
  ];
  for (const kind of kinds) {
    const item: PlanItem = {
      id: `plugins:${kind}`,
      kind,
      adapter: 'plugins',
      description: `描述 ${kind}`,
      severity: 'info',
    };
    // 决策表里放一条同名决议也不得生效：非 Conflict 项根本不看决议
    const out = applyItemResolution(item, decisions({ resolutions: { [item.id]: 'useImported' } }), msg);
    assert.equal(out, item, `${kind} 必须原样返回（同引用）`);
  }
});

test('conflict: 决议与策略的映射表', () => {
  const item = conflictItem();

  // 逐项决议 useImported：写，且标注决议来源
  const imported = applyItemResolution(item, decisions({ resolutions: { [item.id]: 'useImported' } }), msg);
  assert.equal(imported.kind, 'Update');
  assert.equal(imported.severity, 'info');
  assert.equal(imported.conflict?.resolution, 'useImported');
  assert.deepEqual(imported.conflict, { itemId: item.id, resolution: 'useImported', decidedBy: 'item' });

  // 逐项决议 keepCurrent：跳过，detail 追加文案（保留原 detail 前缀）
  const kept = applyItemResolution(item, decisions({ resolutions: { [item.id]: 'keepCurrent' } }), msg);
  assert.equal(kept.kind, 'Skip');
  assert.equal(kept.severity, 'info');
  assert.ok(kept.detail?.includes(msg('import.conflictKeepCurrent')), `实际：${kept.detail ?? ''}`);
  assert.ok(kept.detail?.startsWith('插件已存在：'));

  // merge + 无决议：保持 Conflict 原样交回（由报告列明）
  const pending = applyItemResolution(item, decisions(), msg);
  assert.equal(pending, item);

  // replace 策略兜底：写，detail 追加文案
  const replaced = applyItemResolution(item, decisions({ strategy: 'replace' }), msg);
  assert.equal(replaced.kind, 'Update');
  assert.equal(replaced.severity, 'info');
  assert.ok(replaced.detail?.includes(msg('import.conflictReplace')), `实际：${replaced.detail ?? ''}`);

  // skipExisting 策略兜底：跳过，detail 追加文案
  const skipped = applyItemResolution(item, decisions({ strategy: 'skipExisting' }), msg);
  assert.equal(skipped.kind, 'Skip');
  assert.equal(skipped.severity, 'info');
  assert.ok(skipped.detail?.includes(msg('import.conflictSkipExisting')), `实际：${skipped.detail ?? ''}`);

  // 决议优先于策略：**同时**给逐项决议与全局策略时，决议必须赢（策略只在无决议时兜底）。
  // 上面每条用例都只给其中一项，所以把策略分支挪到决议分支之前仍然全绿 —— 这两条才钉住顺序。
  const keptOverReplace = applyItemResolution(
    item,
    decisions({ strategy: 'replace', resolutions: { [item.id]: 'keepCurrent' } }),
    msg,
  );
  assert.equal(keptOverReplace.kind, 'Skip', 'keepCurrent 不得被 replace 策略抢走');
  assert.ok(
    keptOverReplace.detail?.includes(msg('import.conflictKeepCurrent')),
    `实际：${keptOverReplace.detail ?? ''}`,
  );
  assert.equal(
    keptOverReplace.detail?.includes(msg('import.conflictReplace')),
    false,
    '被决议接管后不得再叠加策略文案（否则报告两种结论并存）',
  );

  const importedOverSkip = applyItemResolution(
    item,
    decisions({ strategy: 'skipExisting', resolutions: { [item.id]: 'useImported' } }),
    msg,
  );
  assert.equal(importedOverSkip.kind, 'Update', 'useImported 不得被 skipExisting 策略抢走');
  assert.equal(importedOverSkip.conflict?.decidedBy, 'item', '来源必须记为逐项决策');
  assert.deepEqual(importedOverSkip.conflict, { itemId: item.id, resolution: 'useImported', decidedBy: 'item' });
});
