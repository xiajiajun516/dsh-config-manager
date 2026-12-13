/**
 * 迁移历史组头 = **小标题 + 细线 + 计数**（§3-8 / 稿 `hiGroup`）。
 *
 * 之前是两枚 `info` 徽章并排：蓝底药丸把「分组名」画成了一个**状态**，读起来像筛选器；
 * 计数也不是状态，不该抢四态色。判据两条：结构换了（小标题 + 细线 + 灰字计数）、
 * 且**不再有**第二枚 Badge 计数。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadBundledCss } from '../../../scripts/css-bundle.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PANEL = fs.readFileSync(path.join(ROOT, 'src/client/history/HistoryPanel.tsx'), 'utf8');
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'));

function rule(selector: string): string {
  const at = CSS.indexOf('\n' + selector + ' {');
  if (at < 0) return '';
  const end = CSS.indexOf('}', at);
  return end < 0 ? '' : CSS.slice(at, end);
}

test('结构：小标题 + 细线 + 计数（三段同排，细线吃剩余宽度）', () => {
  assert.match(PANEL, /<div className=\{css\.historyGroupHead\}>/, '组头容器必须在')
  assert.match(PANEL, /<span className=\{css\.historyGroupTitle\}>\{t\(g\.kindLabelKey\)\}<\/span>/, '分组名走小标题')
  assert.match(PANEL, /<span className=\{css\.historyGroupRule\} aria-hidden="true" \/>/, '细线是装饰（aria-hidden）')
  assert.match(PANEL, /<span className=\{css\.historyGroupCount\}>\{g\.count\}<\/span>/, '计数是同排灰字')
  const head = rule('.historyGroupHead')
  assert.match(head, /display: flex/, '三段同排')
  assert.match(rule('.historyGroupRule'), /flex: 1 1 auto/, '细线吃剩余宽度（把组切开）')
})

test('计数不再是徽章：不借四态色', () => {
  const groupHead = PANEL.slice(PANEL.indexOf('historyGroupHead'), PANEL.indexOf('historyGroupCount') + 120)
  assert.doesNotMatch(groupHead, /<Badge\b/, '组头里不得再有 Badge（分组名不是状态）')
  assert.match(rule('.historyGroupCount'), /color: var\(--cm-text-3\)/, '计数是次要文字档')
  assert.match(rule('.historyGroupTitle'), /letter-spacing: 0\.04em/, '小标题的字符间距（与段头同一档）')
})

test('组头四个类都在 CSS 里（不留「代码有引用、样式没有」的悬空）', () => {
  for (const cls of ['historyGroupHead', 'historyGroupTitle', 'historyGroupRule', 'historyGroupCount']) {
    assert.notEqual(rule('.' + cls), '', `.${cls} 必须有规则`)
  }
})
