/**
 * P1-1b：「勾选会跟着数据走」的迁移预览（纯渲染层）。
 *
 * 背景：`stableIdentity` 一旦打开，无 `id` 的区域换成派生身份，用户机器上的**旧勾选**拿的是旧串。
 * `core/selection-model.ts` 的 `previewIdentityMigration` 回答「会映射多少、丢多少」，
 * 但**界面此前完全不可见** —— 用户不知道自己的勾选会不会被清空。本模块只把那份事实讲成人话：
 *
 *  - `mappedSelections > 0` ⇒ 说明这些勾选保住了（不是清空）；
 *  - `unmappedSelections > 0` ⇒ 必须可见（认不出的键不猜、不吞，用户要自己处理）；
 *  - 预览缺省 / 全零 ⇒ **零输出**（不要说「0 个勾选会迁移」这种废话）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeUiT } from '../i18n/i18n.ts';
import { renderIdentityMigration } from './identity-migration.ts';

const t = makeUiT('zh');

test('P1-1b 一：有勾选会迁移 ⇒ 说清「跟着数据走」且给出条数', () => {
  const lines = renderIdentityMigration({ reidentified: 2, mappedSelections: 3, unmappedSelections: 0 }, t);
  assert.equal(lines.length, 1, `应恰有一条：${JSON.stringify(lines)}`);
  assert.match(lines[0]!, /3/, '必须给出会迁移的勾选条数');
  assert.match(lines[0]!, /跟着数据走|不会丢/, '要让用户知道勾选没被清空');
  assert.doesNotMatch(lines[0]!, /stableIdentity|remapSelection|unmapped/, '禁止渲染机器码/内部标识');
});

test('P1-1b 二：认不出的勾选必须可见（不猜、不吞）', () => {
  const lines = renderIdentityMigration({ reidentified: 0, mappedSelections: 1, unmappedSelections: 4 }, t);
  assert.equal(lines.length, 2, `摘要 + 无法映射两条：${JSON.stringify(lines)}`);
  const joined = lines.join(' | ');
  assert.match(joined, /4/, '必须给出无法映射的条数');
  assert.match(joined, /无法映射|卸载/, '要说清为什么映射不上');
  assert.doesNotMatch(joined, /remapSelection|unmapped/, '禁止渲染机器码');
});

test('P1-1b 三：没有迁移事实 ⇒ 什么都不显示（不占位、不说空话）', () => {
  assert.deepEqual(renderIdentityMigration(undefined, t), [], '预览缺省（开关关 / 宿主未给）必须零输出');
  assert.deepEqual(renderIdentityMigration({ reidentified: 0, mappedSelections: 0, unmappedSelections: 0 }, t), [],
    '没有要迁移的勾选时同样零输出');
});

test('P1-1b 四：英文界面不混中文（两本字典都补齐）', () => {
  const en = makeUiT('en');
  const lines = renderIdentityMigration({ reidentified: 1, mappedSelections: 2, unmappedSelections: 1 }, en);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.doesNotMatch(line, /[\u4e00-\u9fa5]/, '英文界面不得出现中文');
});
