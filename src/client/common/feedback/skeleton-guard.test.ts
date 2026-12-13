/**
 * 骨架屏守卫（源码级、零依赖、只读）：2026-11-04 用户第二条 ——
 * 「删除骨架屏的所有关于加载的描述（如左下角的『加载中』），骨架屏只保留骨架」。
 *
 * 为什么值得一条守卫：可见文案是「二次反馈」——骨架已经说明正在加载，色块下面再写一行
 * 「加载中…」既与 Spinner 的措辞重复，又会在数据到达时消失（旧的抖动来源）。删掉之后**不许**
 * 再被『可访问性所以要可见文案』这类理由加回来：加载语义由外框的 role=status + aria-busy +
 * aria-label 承担，读屏照样播报，视觉上只剩骨架。
 *
 * 复现：`node --test src/client/common/skeleton-guard.test.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { stripJsComments } from '../../../utils/bundle-scan.ts';
import { loadBundledCss } from '../../../../scripts/css-bundle.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const SKELETON_FILE = 'src/client/common/feedback/Skeleton.tsx';
const UI_FILE = 'src/client/common/primitives/ui.tsx';
const HOME_FILE = 'src/client/home/HomePanel.tsx';
const SYNC_TOP_FILE = 'src/client/sync/SyncPageTop.tsx';
const SYNC_SETTINGS_FILE = 'src/client/sync/SyncSettingsDialog.tsx';
const HISTORY_FILE = 'src/client/history/HistoryPanel.tsx';
const STYLE_FILE = 'src/client/config-manager.module.css';

const read = (rel: string): string =>
  rel === STYLE_FILE
    ? loadBundledCss(path.join(ROOT, rel))
    : fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

function mutate(text: string, from: string, to: string): string {
  assert.ok(text.includes(from), '负向自检锚点未命中（源码改写后需同步守卫）：' + from);
  return text.replace(from, to);
}

/** 可见加载文案的违规扫描（骨架侧）。 */
function findVisibleLoadingTextViolations(source: string): string[] {
  const violations: string[] = [];
  if (source.includes('skeletonCaption')) violations.push('骨架不得渲染可见的 caption（用户要求：骨架只保留骨架）');
  if (!/aria-label=\{label\}/.test(source)) violations.push('骨架外框必须用 aria-label={label} 承担加载语义（删掉可见文案后这是唯一的读屏来源）');
  return violations;
}

test('t14-1 骨架不渲染可见加载文案（label 只做 aria-label）', () => {
  const code = stripJsComments(read(SKELETON_FILE), true, false);
  const violations = findVisibleLoadingTextViolations(code);
  assert.deepEqual(violations, [], '骨架的加载反馈不干净：\n' + violations.join('\n'));

  const withCaption = mutate(code, '      aria-label={label}', '      aria-label={label}\n    >{label}</div><div');
  assert.ok(findVisibleLoadingTextViolations(withCaption + 'skeletonCaption').length >= 1, '负向自检：把文案渲回可见位置必须报红');
  const noName = code.split('aria-label={label}').join('');
  assert.ok(findVisibleLoadingTextViolations(noName).length >= 1, '负向自检：删掉 aria-label 必须报红');
});

test('t14-2 样式表与首页不再留加载说明的落点', () => {
  const css = read(STYLE_FILE);
  assert.ok(!css.includes('.skeletonCaption'), '样式表里不应再有 .skeletonCaption 规则（骨架不渲染可见文案）');
  assert.ok(!css.includes('.activityLoadingNote'), '样式表里不应再有 .activityLoadingNote（列头不挂加载说明）');

  const home = stripJsComments(read(HOME_FILE), true, false);
  assert.ok(!home.includes('activityLoadingNote'), '首页列头不应再挂加载说明');
  assert.equal(home.includes('>{t(\'common.loading\')}<'), false, '首页不得把 common.loading 渲染成可见文本');
});

test('t14-3 Spinner 缺省带 role="status"，Card 支持 busy -> aria-busy="true"', () => {
  const ui = stripJsComments(read(UI_FILE), true, false);
  assert.match(ui, /role=\{decorative \? undefined : 'status'\}/, '独立 Spinner 必须带 role="status"');
  assert.match(ui, /aria-hidden=\{decorative \? 'true' : undefined\}/, '按钮内联 decorative Spinner 应标 aria-hidden');
  assert.match(ui, /<Spinner decorative \/>/, 'Button loading 应向内联 Spinner 传 decorative');
  assert.match(ui, /aria-busy=\{busy === true \? 'true' : undefined\}/, 'Card 必须支持 busy -> aria-busy="true"');

  const noRole = mutate(ui, "role={decorative ? undefined : 'status'}", 'role={undefined}');
  assert.doesNotMatch(noRole, /role=\{decorative \? undefined : 'status'\}/, '负向自检：去掉 Spinner 的 role="status" 必须报红');
});

test('t14-4 已知卡片布局用同几何骨架并标注 aria-busy="true"（不退回裸 Spinner）', () => {
  const syncTop = stripJsComments(read(SYNC_TOP_FILE), true, false);
  assert.doesNotMatch(syncTop, /overview\.kind === 'loading' && <Spinner\b/, '同步页概览卡布局已知，不得用裸 Spinner 占位');
  assert.match(syncTop, /overview\.kind === 'loading' && \(\s*<Card busy\b/, '同步页概览卡加载态必须标 Card busy（aria-busy="true"）');

  const history = stripJsComments(read(HISTORY_FILE), true, false);
  assert.match(history, /<div className=\{css\.viewBody\} role="status" aria-busy="true"/, '历史页加载区须在整块 .viewBody 上标注 aria-busy="true"');

  const regressed = mutate(syncTop, '<Card busy', '<Card');
  assert.doesNotMatch(regressed, /overview\.kind === 'loading' && \(\s*<Card busy\b/, '负向自检：去掉 Card busy 必须报红');
});

test('t14-5 骨架防闪烁（200ms 出现延迟）、GPU 合成扫光（禁 background-position）与错误态不死循环', () => {
  const css = read(STYLE_FILE);
  assert.match(css, /--cm-motion-skeleton-delay:\s*200ms;/, '必须定义 200ms 骨架出现延迟令牌，防止 <200ms 加载闪屏');
  assert.match(css, /@keyframes skeletonReveal\s*\{\s*from\s*\{\s*opacity:\s*0;\s*\}\s*to\s*\{\s*opacity:\s*1;\s*\}\s*\}/, '骨架出现延迟必须走 opacity 渐显（保留几何不跳动）');
  assert.match(css, /\.skeletonBar::after\s*\{[\s\S]*?transform:\s*translateX\(-100%\)/, '扫光必须放在 ::after 上走 GPU 合成 transform');
  assert.doesNotMatch(css, /@keyframes skeletonShimmer\s*\{[^}]*background-position/, 'skeletonShimmer 不得动画化 background-position（会触发主线程逐帧重绘拖慢滚动）');
  assert.match(css, /@keyframes skeletonShimmer\s*\{\s*to\s*\{\s*transform:\s*translateX\(100%\);\s*\}\s*\}/, 'skeletonShimmer 必须只动画化 transform: translateX');

  const syncSettings = stripJsComments(read(SYNC_SETTINGS_FILE), true, false);
  assert.match(syncSettings, /catalogLoading\s*\?\s*<Skeleton\b/, 'SyncSettingsDialog 空目录分支必须以 catalogLoading 守卫，错误/空结果时不得让骨架无限循环');
  assert.match(syncSettings, /catalogError !== null/, 'SyncSettingsDialog 空目录失败态必须渲染错误提示替代骨架');
});
