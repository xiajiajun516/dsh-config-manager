/**
 * ADV-3 守卫：一键同步结果区的「N 项未写入（其中 M 个插件未安装）」。
 *
 * 被证伪的错法（本轮对抗测试 finding）：把「恢复时安装插件」关掉后，npm 插件项在宿主侧被摘成
 * `skip` —— `applyMergePlan` 回 `SkippedApplyItem[]`（对象），`applyItems` 仍回 `string[]`（历史形状）。
 * 而 `SyncConfirmView` 的结果卡**根本不读** `skipped`，所以用户看到的是「全都恢复了」，
 * 少装的插件在界面上没有任何痕迹；`docs/evidence/sync-channel.md` 还把两路写成同形。
 *
 * 这里钉四件事：
 *  A-1 两形归一后数两个数（旧 `string[]` / 新对象数组）—— 挑一种形状认都会把另一路滤成 0；
 *  A-2 归一不得给 `sectionId` 补默认值（`'sectionId' in item === false`），否则「宿主给没给」被抹平；
 *  A-3 渲染装配点逐字存在 —— 删掉那一行 JSX，本文件的 A-1 用例必须变红（变异自查口径）。
 *      本仓无 DOM 测试环境，做法同 `plugin-switch-source-guard.test.ts`。
 *  A-4 归因诚实：`skipped` 是「未写入全集」，只有 `plugin:` 前缀项才能叫「插件未安装」；
 *      `m === 0` 与「全是非插件 skip」的渲染串里**不得出现**「插件」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  applySkippedNotice,
  applySkippedText,
  isPluginSkipItemId,
  normalizeApplySkipped,
} from './apply-skipped.ts';
import type { ApplySkippedTranslate } from './apply-skipped.ts';
import { en as syncEn, zh as syncZh } from './sync-locales.ts';

// EOL 归一：源码守卫在入口折 LF，避免 CRLF 检出把整段字面量拆开。
const confirmView = readFileSync(new URL('./SyncConfirmView.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/**
 * 复刻宿主 `translate()` 的插值（`dsh-client-locale/lib/client.js` 只有
 * `template.replace(/\{(\w+)\}/g, …)`；README：registry does not add plural rules）。
 * 用它渲染 = 走真机同一条替换路径，`{n, plural, …}` 会原样露出 ⇒ 断言能抓住。
 */
function translator(dict: Record<string, string>): ApplySkippedTranslate {
  return (key, params) => {
    const template = dict[key];
    assert.equal(typeof template, 'string', `字典缺键 ${key}`);
    return (template ?? '').replace(/\{(\w+)\}/g, (match: string, name: string) =>
      (name in params ? String(params[name]) : match));
  };
}

const zhText = translator(syncZh);
const enText = translator(syncEn);

test('apply-skipped-visible-count: 旧 string[] 计 2、新对象数组计 1、空/缺省整行不渲染', () => {
  // 旧宿主形状（`applyItems` 现状）：字符串就是 itemId；其中 `plugin:a` 是 npm 插件项
  assert.deepEqual(applySkippedNotice(['plugin:a', 'patch:b']), { n: 2, m: 1 });
  // 新宿主形状（与 `applyMergePlan` 的 SkippedApplyItem 同形）：一条对象只算一项
  assert.deepEqual(
    applySkippedNotice([{ itemId: 'plugin:a', adapter: 'plugin', sectionId: 'plugins' }]),
    { n: 1, m: 1 },
  );
  // 新旧混合：`m` 只数 `plugin:` 前缀，且不看 sectionId（旧形根本没有）
  assert.deepEqual(
    applySkippedNotice([
      { itemId: 'plugin:a', sectionId: 'plugins' },
      { itemId: 'secret:x', sectionId: 'secrets' },
    ]),
    { n: 2, m: 1 },
  );
  // 0 项 ⇒ null（调用方据此整行不渲染，绝不出现「0 项…」）
  assert.equal(applySkippedNotice(undefined), null);
  assert.equal(applySkippedNotice([]), null);
  // 认不出的条目丢弃而不是抛错：跳过项只是提示，不该让整份应用结果渲染失败
  assert.equal(applySkippedNotice(['', { adapter: 'plugin' }, 42, null]), null);

  // A-3 变异守卫：把结果区那一行整段删掉，本用例必须红。
  assert.ok(
    confirmView.includes('applySkippedNotice(result.skipped)'),
    'SyncConfirmView 的 ApplyResultCard 必须对 result.skipped 调归一（否则用户看不见跳过项）',
  );
  assert.ok(
    confirmView.includes('applySkippedText(skipped, t)'),
    '跳过项文案必须由 applySkippedText 按 m 选键（两个数都得进文案）',
  );
  assert.ok(
    confirmView.includes('skipped !== null && <Banner kind="info">'),
    '0 项时整行不渲染：渲染点必须以 skipped !== null 守住',
  );
});

test('apply-skipped-no-section-default: 缺 sectionId 时不得补默认值', () => {
  const [missing] = normalizeApplySkipped([{ itemId: 'plugin:a', adapter: 'plugin' }]);
  assert.equal(missing?.itemId, 'plugin:a');
  assert.equal(
    missing !== undefined && 'sectionId' in missing,
    false,
    "缺 sectionId 时不得补 'plugins' 或其他默认值（「宿主给没给」必须保持可分辨）",
  );
  // 空串等同未给（不渲染一个空分区名）
  const [blank] = normalizeApplySkipped([{ itemId: 'plugin:b', sectionId: '' }]);
  assert.equal(blank !== undefined && 'sectionId' in blank, false);
  // 真的给了就原样带，不改写、不丢
  assert.deepEqual(normalizeApplySkipped([{ itemId: 'plugin:c', sectionId: 'plugins' }]), [
    { itemId: 'plugin:c', sectionId: 'plugins' },
  ]);
  // 旧形永不凭空长出 sectionId
  const [legacy] = normalizeApplySkipped(['plugin:d']);
  assert.deepEqual(legacy, { itemId: 'plugin:d' });
  assert.equal(legacy !== undefined && 'sectionId' in legacy, false);
});

test('apply-skipped-copy: 两条分支逐字、en 零 CJK 无 plural、m=0 不得提插件', () => {
  // ---- m > 0：带插件归因 ----
  assert.equal(syncZh['syncflow.applySkippedPlugins'], '{n} 项未写入（其中 {m} 个插件未安装）');
  assert.equal(syncEn['syncflow.applySkippedPlugins'], '{n} not written (plugin installs skipped: {m})');
  // ---- m === 0：只说「未写入」----
  assert.equal(syncZh['syncflow.applySkipped'], '{n} 项未写入');
  assert.equal(syncEn['syncflow.applySkipped'], '{n} not written');
  // en 不得用 `{n, plural, item|items}`：宿主 translate 只替换 `{name}`，plural 段会原样露出。
  for (const key of ['syncflow.applySkipped', 'syncflow.applySkippedPlugins'] as const) {
    assert.doesNotMatch(syncEn[key], /\{\w+,\s*plural,/, `en 文案 ${key} 不得含 plural 段（宿主不解析）`);
    assert.doesNotMatch(syncEn[key], /[\u4e00-\u9fff]/, `en 文案 ${key} 不得含 CJK`);
  }

  // ---- 走宿主同一条插值路径渲染 ----
  const withPlugins = applySkippedNotice(['plugin:a', 'patch:b']);
  assert.ok(withPlugins !== null);
  assert.equal(applySkippedText(withPlugins, zhText), '2 项未写入（其中 1 个插件未安装）');
  assert.equal(applySkippedText(withPlugins, enText), '2 not written (plugin installs skipped: 1)');
  // m=1 时 en 也不得出现复数名词（宿主不解析 plural 段，`{m} plugins` 会写出「1 plugins」）
  assert.doesNotMatch(applySkippedText(withPlugins, enText), /plugins/, 'en 整句不得出现复数名词 plugins');
  assert.doesNotMatch(applySkippedText({ n: 1, m: 1 }, enText), /plugins/, 'n=1、m=1 同样不得出现 plugins');

  // m === 0：文案不得出现「插件」——归因必须被代码证明，不能靠一句现成的套话
  const noPlugins = applySkippedNotice(['secret:x', 'patch:y']);
  assert.deepEqual(noPlugins, { n: 2, m: 0 });
  assert.ok(noPlugins !== null, '非空输入必须给出两个数');
  const zhPlain = applySkippedText(noPlugins, zhText);
  const enPlain = applySkippedText(noPlugins, enText);
  assert.equal(zhPlain, '2 项未写入');
  assert.equal(enPlain, '2 not written');
  assert.doesNotMatch(zhPlain, /插件/, 'm === 0 时不得把非插件 skip 归因成「插件未安装」');
  assert.doesNotMatch(enPlain, /plugin/i, 'm === 0 时不得把非插件 skip 归因成插件未安装');

  // 反向断言：非插件 skip 的渲染串里永远没有「插件」（防止以后有人把归因加回单形文案）
  assert.doesNotMatch(applySkippedText({ n: 1, m: 0 }, zhText), /插件/);
  assert.doesNotMatch(applySkippedText({ n: 1, m: 0 }, enText), /plugin/i);

  // 判据与宿主同源：前缀必须等于 `src/adapters/plugins.ts` 的 `PLUGIN_NPM_ITEM_PREFIX`
  const hostPlugins = readFileSync(new URL('../../adapters/plugins.ts', import.meta.url), 'utf8');
  assert.match(hostPlugins, /PLUGIN_NPM_ITEM_PREFIX = 'plugin:'/, '宿主前缀常量已变，客户端判据须同步');
  assert.equal(isPluginSkipItemId('plugin:a'), true);
  assert.equal(isPluginSkipItemId('plugin'), false);
  assert.equal(isPluginSkipItemId('patches:plugin:a'), false);
});
