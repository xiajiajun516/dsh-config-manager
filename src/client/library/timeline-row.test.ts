/**
 * 产物库列表 = **时间线**（2026-12-08 用户亲自定案，见 `library-page/README.md` §定案）。
 *
 * 定案原文四条：左列竖轴 + 来源色轴点；**分隔线由竖轴取代，行不再画 border-bottom**；
 * 相对时间并入元数据行首项；展开 chevron 挪到名称后、淡显。本测试逐条钉住 ——
 * 判据是「结构 + CSS 声明都对得上」，不是「加了个类」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadBundledCss } from '../../../scripts/css-bundle.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const ROW = fs.readFileSync(path.join(ROOT, 'src/client/library/ArtifactRow.tsx'), 'utf8');
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'));

/** 取一条规则体（找不到 → ''）。 */
function rule(selector: string): string {
  const at = CSS.indexOf('\n' + selector + ' {');
  if (at < 0) return '';
  const end = CSS.indexOf('}', at);
  return end < 0 ? '' : CSS.slice(at, end);
}

test('时间线：左列竖轴 + 来源色轴点，且轴整列 aria-hidden', () => {
  assert.match(ROW, /<div className=\{css\.artifactAxis\} aria-hidden="true">/, '轴列必须存在且对读屏隐藏（来源已由 Chip 表达，不念第二遍）')
  assert.match(ROW, /<span className=\{css\.artifactDot\} data-kind=\{row\.kind\} \/>/, '轴点必须按行 kind 上色')
  const axis = rule('.artifactAxis')
  assert.match(axis, /width: 12px/, '轴列宽 12px（稿 .lb-axis）')
  const axisLine = rule('.artifactAxis::before')
  assert.match(axisLine, /width: 1px/, '竖线 1px')
  assert.match(axisLine, /background: var\(--cm-line-1\)/, '竖线颜色走 --cm-line-1（不许硬编码）')
  assert.match(CSS, /\.artifactRow:first-child \.artifactAxis::before \{ top: 16px; \}/, '首行竖线内缩到轴点高度')
  assert.match(CSS, /\.artifactRow:last-child \.artifactAxis::before \{ bottom: calc\(100% - 16px\); \}/, '末行竖线内缩')
})

test('时间线：轴点 7px 实心圆，四来源各一档色', () => {
  const dot = rule('.artifactDot')
  assert.match(dot, /width: 7px/, '轴点 7px（稿 .lb-dot）')
  assert.match(dot, /border-radius: 50%/, '圆的')
  assert.match(dot, /z-index: var\(--cm-z-raise\)/, '轴点必须压在竖线之上（且 z-index 走 token）')
  const kinds = {
    snapshot: '--cm-info',
    'backup-file': '--cm-ok',
    'remote-snapshot': '--cm-warn',
    market: '--cm-accent',
  }
  for (const [kind, token] of Object.entries(kinds)) {
    assert.match(
      CSS,
      new RegExp(`\\.artifactDot\\[data-kind='${kind}'\\] \\{ background: var\\(${token.replace(/-/g, '\\-')}\\); \\}`),
      `来源色缺失：${kind} → ${token}`,
    )
  }
})

test('时间线：分隔线由竖轴取代 —— .artifactRow 不再画 border-bottom', () => {
  const row = rule('.artifactRow')
  assert.match(row, /display: flex/, '行必须是 flex（轴 + 行体并排）')
  assert.doesNotMatch(row, /flex-wrap:\s*wrap/, '.artifactRow 不得折行 —— 折行会让 row-gap 与展开详情区把左列竖轴截断')
  assert.doesNotMatch(row, /border-bottom/, '.artifactRow 不得再画 border-bottom（定案：竖轴取代分隔线）')
  assert.doesNotMatch(CSS, /\.artifactRow:last-child \{[^}]*border-bottom/, '「末行去边框」那条规则应一并删除')
  assert.match(ROW, /<div className=\{css\.artifactBody\}>/, '行头与展开详情须同在 .artifactBody 列内，使左列 .artifactAxis 始终拉满整行高度')
  const body = rule('.artifactBody')
  assert.match(body, /flex-direction: column/, '.artifactBody 须纵向排布行头与展开详情')
})

test('时间线：相对时间并入元数据行首项，且不与「标题就是时间」的行重复', () => {
  assert.match(
    ROW,
    /\[\.\.\.\(relative === null \? \[\] : \[relative\]\), \.\.\.row\.meta, \.\.\.\(deviceLabel === undefined \? \[\] : \[deviceLabel\]\)\]\.join\(' · '\)/,
    '元数据行拼装顺序必须是 相对时间 → meta → 设备名',
  )
  assert.match(
    ROW,
    /const relative = row\.title\.kind === 'text' && row\.at !== null \? relTimeLabel\(row\.at, t\) : null/,
    '只有「标题是文本」的行才补相对时间（快照/远端的标题本身是时间，补了就是同一行说两遍）',
  )
  assert.match(ROW, /from '\.\.\/\.\.\/ui\/overview-view\.ts'/, '相对时间复用 ui 层唯一实现（relTime），不在这里再写阈值')
})

test('时间线：展开 chevron 挪到名称之后（键盘入口不变）', () => {
  const nameAt = ROW.indexOf('{row.title.kind === \'text\' ? midEllipsis(name) : name}')
  const chevAt = ROW.indexOf('className={css.artifactExpand}')
  assert.ok(nameAt > 0 && chevAt > nameAt, 'chevron 必须在名称之后')
  assert.match(ROW, /aria-expanded=\{expanded\}/, '展开键仍是按钮且带 aria-expanded（键盘/读屏入口不能丢）')
  assert.match(ROW, /aria-controls=\{detailId\}/, 'aria-controls 仍在')
  const expand = rule('.artifactExpand')
  assert.match(expand, /opacity: 0\.45/, '常态淡显')
  assert.match(CSS, /\.artifactRow:hover \.artifactExpand,/, 'hover 整行才亮')
  const rowHover = rule('.artifactRow:hover')
  assert.match(rowHover, /background: var\(--cm-hover\)/, '悬停背景须落在 .artifactRow 上以覆盖左侧时间线')
  assert.equal(rule('.artifactRowHead:hover'), '', '悬停背景不得只落在 .artifactRowHead 上（会漏掉左侧时间线列）')
})

test('分割下拉操作按钮：合并主操作与更多操作、危险项在分隔线下方、右上角弹簧弹出', () => {
  assert.match(ROW, /<MoreMenu[\s\S]*?mode="split"/, '产物行有次级操作时必须合并为 split 模式 MoreMenu')
  assert.match(ROW, /items=\{buildArtifactMenuItems\(rest, encrypted, uiT\)\}/, '菜单项必须由 buildArtifactMenuItems 构造（含图标与危险分隔线）')
  assert.match(ROW, /items\.push\(\{ kind: 'separator' \}\)/, '常规操作与删除项之间必须插入数据型分隔线')
  assert.match(ROW, /danger: true/, '删除项必须标记 danger: true')
  const group = rule('.splitMenuGroup')
  assert.match(group, /height: var\(--cm-h-lg\)/, '分割触发按钮高 32px（--cm-h-lg）')
  assert.match(group, /border-radius: var\(--cm-r-2\)/, '分割触发按钮圆角走 --cm-r-2')
  assert.match(CSS, /\n\.splitMenuToggle\s*\{[^}]*border-left: 0\.5px solid var\(--cm-line-3\)/, '右侧箭头与左侧主操作之间须有竖向分隔线')
  const surface = rule('.splitMenuSurface')
  assert.match(surface, /border-radius: var\(--cm-r-3\)/, '下拉浮层圆角走 --cm-r-3（12px）')
  assert.match(surface, /transform-origin: top right/, '展开缩放锚点必须在右上角')
  assert.match(surface, /animation: splitMenuPop 340ms cubic-bezier\(/, '展开动效必须为 340ms 弹簧缩放弹出')
  assert.match(CSS, /\.splitMenuSurface\[data-side='top'\]\s*\{[\s\S]*?transform-origin: bottom right;/, '向上翻转时缩放锚点须切到右下角')
  assert.match(CSS, /\.selectRoot\[data-open\] \.selectChevron\s*\{[\s\S]*?transform: rotate\(180deg\);/, '展开时右侧箭头须旋转 180 度')
  assert.match(CSS, /\.selectOption\[data-danger\]\[data-active\]\s*\{[\s\S]*?background: var\(--cm-hover-danger\);/, '危险菜单项高亮态须使用 --cm-hover-danger')
})
