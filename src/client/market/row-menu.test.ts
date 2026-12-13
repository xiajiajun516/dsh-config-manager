/**
 * 市场行 `⋯` 菜单模型单测（定稿裁决 2）。
 *
 * 钉三件事：① 行内只留 更新 / 装回本地 / `⋯` 时菜单里有什么、顺序如何；② 危险项前才有分隔线；
 * ③ 三个动作产出**互不相同**的意图（「三个按钮弹同一个框」只能靠这里断言）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { marketRowMenuIntent, marketRowMenuItems, marketRowMenuLabelKey } from './row-menu.ts';

test('marketRowMenuItems：顺序固定为 打开仓库 → 查看收录 PR → 删除，且只有删除是危险项', () => {
  const items = marketRowMenuItems({ openRepo: true, viewPr: true, delete: true });
  assert.deepEqual(items.map((i) => i.id), ['open-repo', 'view-pr', 'delete']);
  assert.deepEqual(items.map((i) => i.danger), [false, false, true]);
});

test('marketRowMenuItems：分隔线只出现在危险项之前；第一项永远没有分隔线', () => {
  const all = marketRowMenuItems({ openRepo: true, viewPr: true, delete: true });
  assert.deepEqual(all.map((i) => i.separatorBefore), [false, false, true]);
  // 只有删除时：第一项，不许画一条悬空的分隔线
  assert.deepEqual(marketRowMenuItems({ openRepo: false, viewPr: false, delete: true }), [
    { id: 'delete', danger: true, separatorBefore: false },
  ]);
});

test('marketRowMenuItems：能力缺失时对应项不出现（仓库地址没有就没有「打开仓库」）', () => {
  assert.deepEqual(marketRowMenuItems({ openRepo: false, viewPr: true, delete: true }).map((i) => i.id), ['view-pr', 'delete']);
  assert.deepEqual(marketRowMenuItems({ openRepo: true, viewPr: false, delete: false }).map((i) => i.id), ['open-repo']);
});

test('marketRowMenuLabelKey：三项各对一个字典键，不拼前缀、不回落', () => {
  assert.equal(marketRowMenuLabelKey('open-repo'), 'market.openRepo');
  assert.equal(marketRowMenuLabelKey('view-pr'), 'market.viewPr');
  assert.equal(marketRowMenuLabelKey('delete'), 'market.delete');
});

test('marketRowMenuIntent：三个动作产出三种不同 kind，且都带同一 itemId', () => {
  const intents = (['open-repo', 'view-pr', 'delete'] as const).map((id) => marketRowMenuIntent(id, 'cfg-1'));
  assert.deepEqual(intents.map((i) => i.kind), ['open-repo', 'view-pr', 'confirm-delete']);
  assert.equal(new Set(intents.map((i) => i.kind)).size, 3, '三个动作必须是三种意图，不能共用同一个 handler');
  for (const intent of intents) assert.equal(intent.itemId, 'cfg-1');
  // 删除必须落在「确认」这一层，而不是直接删
  assert.equal(marketRowMenuIntent('delete', 'x').kind, 'confirm-delete');
});
