/**
 * m-sync-flow：分级自动应用策略测试。
 * 覆盖：风险映射、首次强制预览、决策分流、形状 contract、互斥分组。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { SECTION_RISK_TIER, classifyMergePlan, riskTierOf, summarizeApplyPlan } from './risk.ts';
import type { MergePlan, MergeSectionResult } from './merge.ts';
import { SECTION_IDS, SECTION_REGISTRY } from '../schema/section-registry.ts';
import type { SectionId } from '../schema/types.ts';

const sec = (
  id: MergeSectionResult['id'],
  decision: MergeSectionResult['decision'],
  merged?: MergeSectionResult['merged'],
  conflicts: MergeSectionResult['conflicts'] = [],
): MergeSectionResult => ({ id, decision, conflicts, ...(merged !== undefined ? { merged } : {}) });

test('SECTION_RISK_TIER：规划表约定的映射正确', () => {
  assert.equal(SECTION_RISK_TIER.settings, 'low');
  assert.equal(SECTION_RISK_TIER.ui, 'low');
  assert.equal(SECTION_RISK_TIER.providers, 'low');
  assert.equal(SECTION_RISK_TIER.prompts, 'low');
  assert.equal(SECTION_RISK_TIER.workspaces, 'medium');
  assert.equal(SECTION_RISK_TIER.plugins, 'medium');
  assert.equal(SECTION_RISK_TIER.mcp, 'medium');
  assert.equal(SECTION_RISK_TIER.credentialsStatus, 'high');
  assert.equal(SECTION_RISK_TIER.secrets, 'high');
});

test('SECTION_RISK_TIER：是注册表的派生视图（分级字面量只存在于 section-registry.ts）', () => {
  assert.deepEqual(
    { ...SECTION_RISK_TIER },
    Object.fromEntries(SECTION_IDS.map((id) => [id, SECTION_REGISTRY[id].riskTier])),
  );
});

test('riskTierOf：读注册表；未注册 id → undefined（绝不落回默认 low）', () => {
  for (const id of SECTION_IDS) {
    assert.equal(riskTierOf(id), SECTION_REGISTRY[id].riskTier, `${id} 必须取注册表分级`);
  }
  // 远端快照 manifest 可携带任意字符串 → 一律 undefined（调用方按待审处理）
  assert.equal(riskTierOf('ghost' as SectionId), undefined);
  assert.equal(riskTierOf('toString' as SectionId), undefined, '原型链键不得命中');
  assert.notEqual(riskTierOf('ghost' as SectionId), 'low', '未注册分区不得被当成 low 自动应用');
});

test('classifyMergePlan：未注册分区（远端任意 id）进 review，不被自动应用', () => {
  const plan: MergePlan = { sections: [
    sec('ghost' as MergeSectionResult['id'], 'useRemote', { version: 1, namespaces: {} }),
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false });
  assert.equal(out.autoApply.length, 1, '仅已注册的 low 分区自动应用');
  assert.equal(out.autoApply[0]?.id, 'settings');
  assert.equal(out.review.length, 1, '未注册分区必须待审');
  assert.equal(out.review[0]?.id, 'ghost');
});

test('classifyMergePlan：firstSync=false 时低风险 useRemote/keepLocal → autoApply', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('providers', 'useRemote', { version: 1, providers: {} }),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false });
  assert.equal(out.autoApply.length, 2);
  assert.equal(out.review.length, 0);
  assert.equal(out.skipped.length, 0);
});

test('classifyMergePlan：firstSync=false 时中风险 → review', () => {
  const plan: MergePlan = { sections: [
    sec('workspaces', 'useRemote', { version: 1, workspaces: [] }),
    sec('plugins', 'keepLocal', { version: 1, plugins: [], patch: [] }),
    sec('mcp', 'useRemote', { version: 1, servers: [] }),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false });
  assert.equal(out.autoApply.length, 0);
  assert.equal(out.review.length, 3);
  assert.equal(out.skipped.length, 0);
});

test('classifyMergePlan：firstSync=false 时 high → review（永不自动）', () => {
  const plan: MergePlan = { sections: [
    sec('credentialsStatus', 'useRemote', { version: 1, credentials: [] }),
    sec('secrets', 'keepLocal', { version: 1, files: [] } as MergeSectionResult['merged']),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false });
  assert.equal(out.autoApply.length, 0);
  assert.equal(out.review.length, 2);
});

test('classifyMergePlan：双向冲突永远进 review（无论 firstSync）', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'conflict', undefined, [{ path: 'general', kind: 'key' }]),
  ]};
  assert.equal(classifyMergePlan(plan, { firstSync: false }).review.length, 1);
  assert.equal(classifyMergePlan(plan, { firstSync: true }).review.length, 1);
});

test('classifyMergePlan：firstSync=true 时所有非 skip 项一律进 review', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('providers', 'keepLocal', { version: 1, providers: {} }),
    sec('workspaces', 'useRemote', { version: 1, workspaces: [] }),
    sec('settings', 'skip'), // 重复测试：skip 永远进 skipped
  ]};
  const out = classifyMergePlan(plan, { firstSync: true });
  assert.equal(out.review.length, 3, '低+中风险全部进 review');
  assert.equal(out.autoApply.length, 0);
  assert.equal(out.skipped.length, 1);
});

test('classifyMergePlan：决策为 skip → skipped（与 firstSync 无关）', () => {
  const plan: MergePlan = { sections: [sec('settings', 'skip')] };
  assert.equal(classifyMergePlan(plan, { firstSync: false }).skipped.length, 1);
  assert.equal(classifyMergePlan(plan, { firstSync: true }).skipped.length, 1);
});

test('classifyMergePlan：同一 section 不出现在多个分组', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('providers', 'skip'),
    sec('workspaces', 'conflict', undefined, [{ path: '$', kind: 'key' }]),
    sec('mcp', 'keepLocal', { version: 1, servers: [] }),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false });
  const seen = new Set<string>();
  for (const bucket of [out.autoApply, out.review, out.skipped]) {
    for (const r of bucket) {
      assert.ok(!seen.has(r.id), `section ${r.id} 出现在多个分组`);
      seen.add(r.id);
    }
  }
  assert.equal(out.autoApply.length, 1, 'settings → autoApply');
  assert.equal(out.review.length, 2, 'workspaces conflict + mcp medium → review');
  assert.equal(out.skipped.length, 1, 'providers skip → skipped');
});

test('classifyMergePlan：输出 SyncApplyPlan 形状符合 contract', () => {
  const plan: MergePlan = { sections: [] };
  const out = classifyMergePlan(plan, { firstSync: false });
  assert.ok(Array.isArray(out.autoApply));
  assert.ok(Array.isArray(out.review));
  assert.ok(Array.isArray(out.skipped));
});

test('summarizeApplyPlan：计数正确', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('providers', 'useRemote', { version: 1, providers: {} }),
    sec('workspaces', 'useRemote', { version: 1, workspaces: [] }),
    sec('settings', 'skip'),
  ]};
  const apply = classifyMergePlan(plan, { firstSync: false });
  const sum = summarizeApplyPlan(apply);
  assert.equal(sum.autoApplyCount, 2);
  assert.equal(sum.reviewCount, 1);
  assert.equal(sum.skippedCount, 1);
  assert.equal(sum.totalCount, 4);
});

/* --------------------------------------- 自动应用分区白名单（autoApplySections） */

test('classifyMergePlan：给了白名单 ⇒ 等级阈值不再生效（medium 在名单内也自动应用）', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('plugins', 'keepLocal', { version: 1, plugins: [], patch: [] }),
    sec('mcp', 'useRemote', { version: 1, servers: [] }),
  ]};
  // maxAutoTier='low' 本来会把 plugins/mcp 推进 review；白名单把它们点名放行
  const out = classifyMergePlan(plan, { firstSync: false, maxAutoTier: 'low', autoApplySections: ['settings', 'plugins', 'mcp'] });
  assert.equal(out.autoApply.length, 3, '名单内的 medium 也自动应用');
  assert.equal(out.review.length, 0);
  assert.deepEqual(out.autoApply.map((r) => r.id), ['settings', 'plugins', 'mcp']);
});

test('classifyMergePlan：白名单外的分区一律进 review（连 low 也不放行）', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('plugins', 'keepLocal', { version: 1, plugins: [], patch: [] }),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false, maxAutoTier: 'medium', autoApplySections: ['plugins'] });
  assert.deepEqual(out.autoApply.map((r) => r.id), ['plugins'], '名单外 = 待审，即便 low 且 tier 阈值够高');
  assert.deepEqual(out.review.map((r) => r.id), ['settings']);
});

test('classifyMergePlan：白名单为 []（用户显式清空）⇒ 全部待审', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('mcp', 'useRemote', { version: 1, servers: [] }),
  ]};
  const out = classifyMergePlan(plan, { firstSync: false, maxAutoTier: 'medium', autoApplySections: [] });
  assert.equal(out.autoApply.length, 0);
  assert.equal(out.review.length, 2);
});

test('classifyMergePlan：白名单不能放行未注册分区（注册表那道闸在前）', () => {
  const plan: MergePlan = { sections: [
    sec('ghost' as MergeSectionResult['id'], 'useRemote', { version: 1, namespaces: {} }),
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
  ]};
  const out = classifyMergePlan(plan, {
    firstSync: false,
    autoApplySections: ['ghost' as SectionId, 'settings'],
  });
  assert.deepEqual(out.autoApply.map((r) => r.id), ['settings']);
  assert.deepEqual(out.review.map((r) => r.id), ['ghost']);
});

test('classifyMergePlan：白名单不改 skip/conflict/firstSync 的优先级', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'skip'),
    sec('plugins', 'conflict', undefined, [{ path: 'general', kind: 'key' }]),
    sec('mcp', 'useRemote', { version: 1, servers: [] }),
  ]};
  const opts = { firstSync: false as const, autoApplySections: ['settings', 'plugins', 'mcp'] as const };
  const out = classifyMergePlan(plan, opts);
  assert.deepEqual(out.skipped.map((r) => r.id), ['settings'], 'skip 仍进 skipped');
  assert.deepEqual(out.review.map((r) => r.id), ['plugins'], '双向冲突仍待审');
  assert.deepEqual(out.autoApply.map((r) => r.id), ['mcp']);
  // firstSync=true 仍压过白名单
  const first = classifyMergePlan(plan, { ...opts, firstSync: true });
  assert.equal(first.autoApply.length, 0);
});

test('classifyMergePlan：autoApplySections 缺省（undefined）⇒ 分流与引入白名单前逐字一致', () => {
  const plan: MergePlan = { sections: [
    sec('settings', 'useRemote', { version: 1, namespaces: {} }),
    sec('plugins', 'keepLocal', { version: 1, plugins: [], patch: [] }),
    sec('mcp', 'useRemote', { version: 1, servers: [] }),
  ]};
  for (const maxAutoTier of ['low', 'medium'] as const) {
    assert.deepEqual(
      classifyMergePlan(plan, { firstSync: false, maxAutoTier }),
      classifyMergePlan(plan, { firstSync: false, maxAutoTier, autoApplySections: undefined }),
      `maxAutoTier=${maxAutoTier}：undefined 必须等价于不传`,
    );
  }
  // 缺省阈值（low）下只有 settings 自动应用
  const out = classifyMergePlan(plan, { firstSync: false });
  assert.deepEqual(out.autoApply.map((r) => r.id), ['settings']);
  assert.deepEqual(out.review.map((r) => r.id), ['plugins', 'mcp']);
});
