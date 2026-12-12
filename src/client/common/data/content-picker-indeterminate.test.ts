/**
 * ContentPicker 树选择器父节点半选态（indeterminate 正方形点）回归守卫：
 *
 * 1. 所有父节点 Checkbox（分区行、子分组行、插件根、单个插件、插件桶）在部分选中时
 *    必须传入 `indeterminate={... === 'partial'}`，否则父节点退化为空框；
 * 2. Checkbox 的 `:indeterminate` 样式必须呈现为「描边方框 + 居中品牌色正方形点」
 *    （Ant Design Tree 口径），而非横线或全填充底色。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const contentPicker = readFileSync(new URL('./ContentPicker.tsx', import.meta.url), 'utf8');
const pluginTree = readFileSync(new URL('./ContentPickerPluginTree.tsx', import.meta.url), 'utf8');
const controlsCss = readFileSync(new URL('../../styles/base/primitives-controls.css', import.meta.url), 'utf8');

test('ContentPicker 分区行与子分组行均传递 indeterminate 半选态', () => {
  assert.ok(
    contentPicker.includes("indeterminate={pickState === 'partial'}"),
    '分区行 Checkbox 必须在 pickState === partial 时传入 indeterminate',
  );
  assert.ok(
    contentPicker.includes("indeterminate={groupState === 'partial'}"),
    '子分组行 Checkbox 必须在 groupState === partial 时传入 indeterminate',
  );
});

test('ContentPickerPluginTree 插件根、单插件与桶均传递 indeterminate 半选态', () => {
  assert.ok(
    pluginTree.includes("indeterminate={rootState === 'partial'}"),
    '插件根节点 Checkbox 必须在 rootState === partial 时传入 indeterminate',
  );
  assert.ok(
    pluginTree.includes("indeterminate={pickState === 'partial'}"),
    '单插件节点 Checkbox 必须在 pickState === partial 时传入 indeterminate',
  );
  assert.ok(
    pluginTree.includes("indeterminate={bucketState === 'partial'}"),
    '插件桶节点 Checkbox 必须在 bucketState === partial 时传入 indeterminate',
  );
});

test('Checkbox :indeterminate 呈现为描边方框 + 居中品牌色正方形点', () => {
  const boxRule = controlsCss.match(/\.section input\[type='checkbox'\]:indeterminate\s*\{([^}]*)\}/);
  assert.ok(boxRule !== null, '缺少 .section input[type=checkbox]:indeterminate 规则');
  assert.match(boxRule[1]!, /border-color:\s*var\(--cm-line-2\)/, '半选外框应保持常规描边色');
  assert.match(boxRule[1]!, /background-color:\s*var\(--cm-input-bg\)/, '半选外框底色应保持输入底色（非整块填充）');

  const dotRule = controlsCss.match(/\.section input\[type='checkbox'\]:indeterminate::after\s*\{([^}]*)\}/);
  assert.ok(dotRule !== null, '缺少 .section input[type=checkbox]:indeterminate::after 规则');
  assert.match(dotRule[1]!, /inset:\s*3px/, '半选内点应通过 inset: 3px 居中为 8×8 正方形点');
  assert.match(dotRule[1]!, /background-color:\s*var\(--cm-brand\)/, '半选内点应使用品牌色填充');
  assert.match(dotRule[1]!, /mask-image:\s*none/, '半选内点应清除勾形 mask 以呈现纯正方形');
  assert.match(dotRule[1]!, /clip-path:\s*inset\(0 0 0 0\)/, '半选内点应完整露出');
});
