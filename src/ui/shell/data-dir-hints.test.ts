/**
 * P1-12：三条「数据没进备份」的可动作提示（纯渲染层）。
 *
 * 判据（计划 §7.2 P1-12 验收）：
 *  - **不出现裸枚举**：界面只许出现字典映射后的句子，禁把 `notAuthorized` / `not-allowed` /
 *    `forbidden` / `droppedRule` / `envOverride` 这类机器码渲染出来；
 *  - **可动作**：每条要能让用户知道下一步改什么（字段名 / 开关名 / 环境变量名）；
 *  - **只留能改变用户决定的信息**：`hints` 缺失或为空 ⇒ 什么都不显示（不说空话）。
 *
 * 这些用例**直接喂 hints**，不依赖生产端（生产端由 P1-12b 在 `plugin-data.ts` 接）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeUiT } from '../i18n/i18n.ts';
import { MAX_HINT_LINES, renderDataDirHints } from './data-dir-hints.ts';

const t = makeUiT('zh');

test('P1-12 一：丢弃原因 ⇒ 点名字段与非法值，且不出现机器码', () => {
  const lines = renderDataDirHints([
    { kind: 'droppedRule', plugin: 'dsh-mnemon', field: 'excludeRel', value: 'secrets/**/*.tmp' },
  ], t);

  assert.equal(lines.length, 1, `应恰有一条提示：${JSON.stringify(lines)}`);
  const line = lines[0]!;
  assert.match(line, /dsh-mnemon/, '点名是哪个插件/来源');
  assert.match(line, /excludeRel/, '可动作：告诉用户改哪个字段');
  assert.match(line, /secrets\/\*\*\/\*\.tmp/, '给出被丢弃的原值，用户才知道改哪一条');
  assert.doesNotMatch(line, /droppedRule|excluded|not-allowed|forbidden/, '禁止渲染裸枚举');
});

test('P1-12 二：环境变量覆盖 ⇒ 点名变量与当前指向', () => {
  const lines = renderDataDirHints([
    { kind: 'envOverride', plugin: 'dsh-mnemon', area: 'data', envVar: 'DSH_MNEMON_DIR', target: 'D:/ext/mnemon' },
  ], t);

  assert.equal(lines.length, 1);
  const line = lines[0]!;
  assert.match(line, /DSH_MNEMON_DIR/, '可动作：点名是哪个环境变量');
  assert.match(line, /D:\/ext\/mnemon/, '点明它现在指向哪儿');
  assert.match(line, /环境变量/, '说清原因来源');
  assert.doesNotMatch(line, /envOverride|resolved|fallback/, '禁止渲染裸枚举');
});

test('P1-12 三：未授权 ⇒ 点名 allowOutsideHome 开关，不是「出错了」', () => {
  const lines = renderDataDirHints([
    { kind: 'notAuthorized', plugin: 'dsh-mnemon', area: 'media', field: 'allowOutsideHome: true', target: 'D:/ext/media' },
  ], t);

  assert.equal(lines.length, 1);
  const line = lines[0]!;
  assert.match(line, /allowOutsideHome/, '可动作：告诉用户打开哪个开关');
  assert.match(line, /D:\/ext\/media/, '点明位置');
  assert.match(line, /没有收录|没进备份|跳过/, '说清后果（数据这次没带走）');
  assert.doesNotMatch(line, /notAuthorized|not-allowed|forbidden/, '禁止渲染裸枚举');
});

test('P1-12 四：hints 缺失或为空 ⇒ 什么都不显示（不说空话）', () => {
  assert.deepEqual(renderDataDirHints(undefined, t), [], '缺省（旧宿主 / 未接生产端）必须零输出');
  assert.deepEqual(renderDataDirHints([], t), [], '空数组同样零输出');
});

test('P1-12 五：同类提示超过上限时折叠为计数（截断不静默）', () => {
  const many = Array.from({ length: MAX_HINT_LINES + 2 }, (_, i) => ({
    kind: 'notAuthorized' as const,
    plugin: `p${i}`,
    area: 'data',
    field: 'allowOutsideHome: true',
    target: `D:/ext/${i}`,
  }));
  const lines = renderDataDirHints(many, t);
  assert.equal(lines.length, MAX_HINT_LINES + 1, '上限内逐条 + 一条折叠计数');
  assert.match(lines[lines.length - 1]!, /2/, '折叠行必须给出没展开的条数');
});

test('P1-12 六：英文语言下同样不出现机器码（两本字典都补齐）', () => {
  const en = makeUiT('en');
  const lines = renderDataDirHints([
    { kind: 'notAuthorized', plugin: 'p', area: 'data', field: 'allowOutsideHome: true', target: 'D:/ext/x' },
  ], en);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /allowOutsideHome/);
  assert.doesNotMatch(lines[0]!, /notAuthorized|not-allowed/);
  assert.doesNotMatch(lines[0]!, /[\u4e00-\u9fa5]/, '英文界面不得混出中文');
});
