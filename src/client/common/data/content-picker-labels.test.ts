/**
 * 导出选择器的叶子文案守卫（2026-11-30 用户要求）：
 *
 * 区域行曾经渲染成「数据目录（配置）· .mnemon/runtime」「大文件（壁纸 / 数据库）· .mnemon/data」——
 * 前半句不携带任何信息、还会把真正的路径挤到后面。现在规则只有一条：**声明方给了 label 就用它，
 * 没给就显示 home 相对路径**，绝不发明泛称。本测试钉住这三件事，避免文案被加回来。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const picker = [
  './ContentPicker.tsx',
  './ContentPickerPluginTree.tsx',
  './ContentPickerUnitRow.tsx',
  './use-content-picker-state.ts',
].map((rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')).join('\n');
const locales = readFileSync(new URL('../../locales/export.ts', import.meta.url), 'utf8');

test('区域叶子：优先声明名，缺省回落 home 相对路径', () => {
  assert.ok(
    picker.includes('redact(leaf.name ?? leaf.label)'),
    '区域行必须渲染 leaf.name ?? leaf.label（声明名优先，缺省显示路径）',
  );
  assert.ok(
    picker.includes("? t('picker.pluginLeafPlugin')"),
    '插件清单条目仍用显式文案（它不是数据区域）',
  );
});

test('泛称「数据目录（配置）/ 大文件」已从渲染与字典中移除', () => {
  for (const source of [picker, locales]) {
    assert.equal(
      /pluginLeaf(Config|Assets)/.test(source),
      false,
      '泛称键不得回到 ContentPicker / 字典（它们只会盖掉真实路径）',
    );
  }
});

test('声明了显示名时，悬停仍能看到 home 相对路径', () => {
  assert.ok(
    picker.includes('leaf.name) + \' · \' + redact(leaf.label)'),
    'leafTitle 必须把「显示名 · 路径」拼起来，否则声明了 label 就再也看不到路径',
  );
  assert.equal(
    (picker.match(/title=\{leafTitle\(leaf\) \+ leafOrigin\(leaf\)\}/g) ?? []).length,
    2,
    '两处叶子渲染（可勾 / 不可勾）都要用同一个 leafTitle（并带上来源档案，若有）',
  );
});

test('搜索命中计数：只在搜索词非空时出，且口径是「剩下的分区 + 它们保留的单元」', () => {
  // 计数必须由过滤结果推导（不是沿用全量合计），否则搜完显示的仍是原来的数
  assert.ok(
    picker.includes('sections: visible.length'),
    '分区数必须取过滤后的 visible.length',
  );
  assert.ok(
    picker.includes('units: visible.reduce((sum, node) => sum + node.units.length, 0)'),
    '条目数必须取过滤后各分区保留的单元数合计',
  );
  // 空搜索下它与页脚合计是同一个数 —— 不该说两遍
  assert.ok(
    picker.includes("query.trim() !== '' &&"),
    '只在搜索词非空时渲染命中计数',
  );
  assert.ok(picker.includes("t('picker.matchCount'"), '必须走字典键 picker.matchCount');
  // 字典 zh/en 都要有（en 缺键会在英文界面透出裸 key）
  const zh = locales.indexOf("'picker.matchCount': '匹配");
  const en = locales.indexOf("'picker.matchCount': ");
  assert.ok(zh >= 0, 'zh 必须有 picker.matchCount');
  assert.ok(en >= 0, 'en 必须有 picker.matchCount');
});
