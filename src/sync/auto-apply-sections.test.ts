/**
 * 自动应用候选面单测（S0 契约层）。
 *
 * 三个函数都是纯函数，这里只钉**判据**：谁能进候选、白名单怎么规范化。
 * 分流（谁真的进 autoApply）在 `risk.test.ts`，配置持久化在 `autosync-config.test.ts`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SECTION_IDS } from '../schema/section-registry.ts';
import { autoApplyCandidates, isAutoSyncEligible, normalizeAutoApplySections } from './auto-apply-sections.ts';

test('isAutoSyncEligible：low / medium 且非 manual-only 的分区可以放行', () => {
  // low（settings/ui/…）与 medium（plugins/mcp）都在候选面内
  assert.equal(isAutoSyncEligible('settings'), true);
  assert.equal(isAutoSyncEligible('plugins'), true);
  // mcp 是 syncOptIn='auto' 的 medium —— 自动同步的默认业务目标，必须在面内
  assert.equal(isAutoSyncEligible('mcp'), true);
});

test('isAutoSyncEligible：manual-only 分区不进候选（即使等级只是 medium）', () => {
  assert.equal(isAutoSyncEligible('workspaces'), false, 'workspaces：medium 但 syncOptIn=manual');
  assert.equal(isAutoSyncEligible('sessions'), false, 'sessions：high + manual，两条都该拒');
});

test('isAutoSyncEligible：high 风险分区不进候选（安全边界，不是配置项）', () => {
  for (const id of ['secrets', 'credentialsStatus', 'pluginFiles', 'pluginData', 'attachments', 'customData', 'pluginAssets'] as const) {
    assert.equal(isAutoSyncEligible(id), false, `${id} 是 high，必须拒绝`);
  }
});

test('isAutoSyncEligible：未注册 id 一律 false（不落回默认等级）', () => {
  assert.equal(isAutoSyncEligible('nope' as never), false);
  // 原型链上的名字不得冒充注册表键（sectionMetaOf 走 hasOwnProperty 守卫）
  assert.equal(isAutoSyncEligible('toString' as never), false);
  assert.equal(isAutoSyncEligible('__proto__' as never), false);
});

test('autoApplyCandidates：按注册表顺序保留可放行分区，且带上风险等级', () => {
  const got = autoApplyCandidates(SECTION_IDS);
  const ids = got.map((c) => c.id);
  // 候选面 = 全部已注册分区 − high − manual-only
  const expected = SECTION_IDS.filter((id) => isAutoSyncEligible(id));
  assert.deepEqual(ids, expected);
  // 顺序 = 输入顺序（SECTION_IDS 是 applyOrder）
  assert.deepEqual(ids.slice(0, 3), ['settings', 'ui', 'providers']);
  assert.equal(ids.includes('plugins'), true);
  assert.equal(ids.includes('mcp'), true);
  assert.equal(ids.includes('workspaces'), false);
  assert.equal(ids.includes('sessions'), false);
  assert.equal(ids.includes('secrets'), false);
  // 等级随行（界面徽章用），medium 分区不会被降级成 low
  const tierOf = (id: string): string | undefined => got.find((c) => c.id === id)?.riskTier;
  assert.equal(tierOf('settings'), 'low');
  assert.equal(tierOf('plugins'), 'medium');
  assert.equal(tierOf('mcp'), 'medium');
});

test('autoApplyCandidates：保序去重（重复入参不产生重复条目）', () => {
  const got = autoApplyCandidates(['plugins', 'settings', 'plugins', 'secrets', 'settings', 'unknown' as never]);
  assert.deepEqual(got.map((c) => c.id), ['plugins', 'settings']);
});

test('normalizeAutoApplySections：undefined / 非数组 ⇒ undefined（= 沿用 autoApplyTier 旧行为）', () => {
  assert.equal(normalizeAutoApplySections(undefined), undefined);
  assert.equal(normalizeAutoApplySections(null), undefined);
  assert.equal(normalizeAutoApplySections('settings'), undefined);
  assert.equal(normalizeAutoApplySections({ 0: 'settings' }), undefined);
  assert.equal(normalizeAutoApplySections(42), undefined);
  assert.equal(normalizeAutoApplySections(true), undefined);
});

test('normalizeAutoApplySections：[] ⇒ []（显式「一个都不自动」，绝不并成 undefined）', () => {
  assert.deepEqual(normalizeAutoApplySections([]), []);
});

test('normalizeAutoApplySections：去重 + 字典序排序 + 非字符串元素丢弃', () => {
  assert.deepEqual(
    normalizeAutoApplySections(['settings', 'plugins', 'settings']),
    ['plugins', 'settings'],
  );
  assert.deepEqual(
    normalizeAutoApplySections([1, 'settings', null, undefined, {}, ['plugins']]),
    ['settings'],
  );
});

test('normalizeAutoApplySections：未知 id / high / manual-only 一律丢弃（写入口也拦）', () => {
  assert.deepEqual(
    normalizeAutoApplySections(['settings', 'nope', 'toString', 'secrets', 'sessions', 'workspaces', 'pluginFiles']),
    ['settings'],
  );
});

test('normalizeAutoApplySections：给了 candidates 就按候选面再收窄', () => {
  const candidates = autoApplyCandidates(SECTION_IDS).map((c) => c.id);
  assert.deepEqual(
    normalizeAutoApplySections(['settings', 'plugins', 'mcp'], candidates),
    ['mcp', 'plugins', 'settings'],
  );
  // 候选面之外的已注册分区（即便本身 eligible）也剔掉
  assert.deepEqual(normalizeAutoApplySections(['settings', 'plugins'], ['settings']), ['settings']);
  assert.deepEqual(normalizeAutoApplySections(['settings'], []), []);
});

test('normalizeAutoApplySections：幂等（再规范化一次结果不变）', () => {
  const once = normalizeAutoApplySections(['plugins', 'plugins', 'settings', 'secrets']);
  assert.deepEqual(normalizeAutoApplySections(once), once);
});
