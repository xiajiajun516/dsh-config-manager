/**
 * 需求 2（`rollbackOnError: false`）：分区级部分落地的判定与结算（`src/sync/partial-apply.ts`）。
 *
 * 这层单独有测试的原因：#155 的伤不是「算错一次」，而是**判据用错字段**与**该扣的没扣**：
 *  - 只看 `ImportResult.ok` ⇒ 关掉回滚后它恒为 true（analyzer 的 `ok: !keptPartial`，硬失败只有
 *    `rollbackOnError` 为 true 时才改成 `ok:false`）⇒ 半成品照旧记进基线、下一轮上行；
 *  - 把 `kind:'Error'` 的预判阻断项算成失败 ⇒ 那个分区一个字节都没写却被永久扣住；
 *  - finalize 项（`<adapter>:finalize`，不在 `plan.items` 里）映射不到分区 ⇒ 要么整轮被扣、
 *    要么（若去猜前缀）猜错分区 —— 必须只认 `executedSectionIds`；
 *  - 报告里的 unlanded 与写盘那份**不是同一次计算** ⇒ 「报过未落地却上行」。
 * 五条都在这里逐条钉住，另加一条「`rollbackOnError` 缺省路径逐字不变」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  failedAsIneffective,
  sectionOfPlanItem,
  settleApplyOutcome,
  settlePartialApply,
} from './partial-apply.ts';
import type { StateStoreDeps } from './apply-accounting.ts';
import { markApplyingSections, nextUnlandedRounds, settleLandedSections } from './apply-accounting.ts';
import { createSnapshotFs } from './fs.ts';
import { loadSyncState } from './sync-state.ts';
import { recordUnlandedAfterApply } from './unlanded.ts';
import { makeMsg, zhMsg } from '../core/messages.ts';
import type {
  ExecutedItem, ImportIneffectiveItem, ImportPlan, ImportResult, PlanItem, PlanItemKind,
} from '../core/types.ts';
import type { SectionData, SectionId } from '../schema/types.ts';

/** 计划项（`PlanItem` 其余字段与本票判定无关）。 */
function itemOf(id: string, adapter: SectionId, kind: PlanItemKind = 'Create'): PlanItem {
  return { id, adapter, kind, description: id, severity: 'info' };
}

function planOf(items: PlanItem[]): ImportPlan {
  return {
    items,
    globalStrategy: 'merge',
    pathMappings: [],
    missingSecrets: [],
    needsRestart: false,
    estimatedActions: {} as Record<SectionId, number>,
  };
}

function execOf(itemId: string, status: ExecutedItem['status'], extra: Partial<ExecutedItem> = {}): ExecutedItem {
  return { itemId, status, ...extra };
}

function resultOf(executed: ExecutedItem[], extra: Partial<ImportResult> = {}): ImportResult {
  return { ok: true, executed, needsRestart: false, missingSecrets: [], warnings: [], rollback: null, snapshotId: 'snap-1', ...extra };
}

/** 引擎「重新导出本机现状」的替身：值不参与判定，只记录**导出到了哪些分区**。 */
function exporter(seen?: SectionId[]): (ids: readonly SectionId[]) => Promise<Record<string, SectionData> | null> {
  return async (ids) => {
    if (seen !== undefined) seen.push(...ids);
    return Object.fromEntries(ids.map((id) => [id, { marker: id }])) as unknown as Record<string, SectionData>;
  };
}

function failureOf(itemId: string, sectionId?: SectionId): ImportIneffectiveItem {
  return {
    itemId,
    adapter: itemId.split(':')[0] ?? itemId,
    message: 'apply failed',
    ...(sectionId === undefined ? {} : { sectionId }),
  };
}

/** 每组用例一个干净状态目录（结算会真写 `sync-state.json`，读回值本身就是判定对象）。 */
async function withDeps(fn: (deps: StateStoreDeps) => Promise<void>): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-partial-apply-'));
  try {
    await fn({ stateDir: tmp, fsx: createSnapshotFs(), msg: zhMsg });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

test('partial-1 失败项 ⇒ 该分区进 unlanded，干净分区照旧落地', async () => {
  await withDeps(async (deps) => {
    const plan = planOf([itemOf('settings:a', 'settings'), itemOf('providers:b', 'providers')]);
    const result = resultOf([execOf('settings:a', 'failed', { message: 'boom' }), execOf('providers:b', 'ok')]);
    const seen: SectionId[] = [];
    const settled = await settleApplyOutcome({
      deps,
      applied: ['providers', 'settings'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(seen),
    });
    assert.equal(settled.partial, true, '有真实失败项 ⇒ partial');
    assert.deepEqual(settled.unlanded, ['settings'], '失败项所属分区必须进 unlanded');
    assert.deepEqual(settled.applied, ['providers'], 'unlanded 分区绝不进「可上行」集合（R2）');
    assert.deepEqual(seen, ['providers'], '只重导出真正落地的分区（基线不得包含半成品）');
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['settings'], '必须真的落盘');
    // 报告里必须有那条失败项（界面要说清「哪一项写了又失败」）
    assert.deepEqual(settled.ineffective.map((i) => i.itemId), ['settings:a']);
    // 反向断言：精确失败路径（知道哪一块脏）不得出现 unproven 告警 —— 那条只给「不知道写了什么」用
    assert.equal(settled.warnings, undefined, '精确失败路径不得产 unproven 告警');
  });
});

test('partial-2 干净分区不进 unlanded（同一个混合轮次里）', async () => {
  await withDeps(async (deps) => {
    // 上一轮 providers 脏过；这一轮它干净落地 ⇒ 必须被清除，而不是留在 unlanded 里
    await recordUnlandedAfterApply(deps, { applied: ['providers'], ineffective: [failureOf('providers:b', 'providers')] });
    const plan = planOf([itemOf('providers:b', 'providers'), itemOf('settings:a', 'settings')]);
    const result = resultOf([execOf('providers:b', 'ok'), execOf('settings:a', 'failed')]);
    const settled = await settleApplyOutcome({
      deps,
      applied: ['providers', 'settings'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    assert.deepEqual(settled.unlanded, ['settings'], '干净落地的 providers 必须被清除');
    assert.ok(!settled.unlanded?.includes('providers'));
    assert.ok(settled.applied.includes('providers'), '干净分区照旧可以上行');
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['settings']);
  });
});

test('partial-3 status:warning 也算 dirty（先记未落地，再摘标记）', async () => {
  await withDeps(async (deps) => {
    const seen: SectionId[] = [];
    const outcome = await settlePartialApply(
      deps,
      ['plugins', 'settings'],
      [failureOf('plugin:@acme/x', 'plugins')], // warning 项（analyzer 只把 warning 放进 ineffective）
      [],
      exporter(seen),
    );
    assert.deepEqual(outcome.unlanded, ['plugins'], 'warning = 没生效 ⇒ 该分区不得上行');
    assert.deepEqual(seen, ['settings'], '导出集只含干净分区');
    assert.deepEqual(Object.keys(outcome.landed ?? {}), ['settings']);
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['plugins']);
    assert.deepEqual((await loadSyncState(deps.stateDir)).applyingSections, undefined, '标记必须摘掉');
  });
});

test("partial-4 plan.items 里 kind:'Error' 的 failed 项不进 dirty", async () => {
  await withDeps(async (deps) => {
    const plan = planOf([itemOf('mcp:x', 'mcp', 'Error'), itemOf('settings:a', 'settings')]);
    const result = resultOf([execOf('mcp:x', 'failed'), execOf('settings:a', 'failed')]);
    // 公开面：Error 项被排除（一个字节都没写），settings 真失败保留
    assert.deepEqual(
      failedAsIneffective(plan, result.executed, sectionOfPlanItem(plan)).map((i) => [i.itemId, i.sectionId]),
      [['settings:a', 'settings']],
    );
    const settled = await settleApplyOutcome({
      deps,
      applied: ['mcp', 'settings'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    assert.deepEqual(settled.unlanded, ['settings'], 'Error 项所在分区绝不进 unlanded（否则被永久扣住）');
    assert.equal(settled.warnings, undefined, '有真实失败项 ⇒ 走精确路径，不得产 unproven 告警');
    assert.ok(!settled.unlanded?.includes('mcp'));
    // 只有 Error 项的轮次：连 partial 都不算（没有真实失败 ⇒ 基线照旧推进）
    const onlyErrorPlan = planOf([itemOf('mcp:x', 'mcp', 'Error')]);
    const onlyError = await settleApplyOutcome({
      deps,
      applied: ['mcp'],
      plan: onlyErrorPlan,
      result: resultOf([execOf('mcp:x', 'failed')]),
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    assert.equal(onlyError.partial, false);
  });
});

test('partial-5 finalize 失败 ⇒ 只该分区 unlanded（靠 executedSectionIds，不按前缀猜）', async () => {
  await withDeps(async (deps) => {
    const plan = planOf([itemOf('settings:a', 'settings'), itemOf('providers:b', 'providers')]);
    const result = resultOf(
      [execOf('settings:a', 'ok'), execOf('settings:finalize', 'failed', { message: 'finalize failed' }), execOf('providers:b', 'ok')],
      {
        executedSectionIds: new Map<string, SectionId>([
          ['settings:a', 'settings'],
          ['settings:finalize', 'settings'],
          ['providers:b', 'providers'],
        ]),
      },
    );
    const settled = await settleApplyOutcome({
      deps,
      applied: ['providers', 'settings'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    assert.equal(settled.partial, true, 'finalize 失败也是「写了又失败」');
    assert.deepEqual(settled.unlanded, ['settings'], '只扣 finalize 所属分区');
    assert.deepEqual(settled.applied, ['providers'], '其它分区照旧上行');
  });
});

test('partial-6 完全映射不到 ⇒ 全部 applied 进 unlanded（兜底，宁可多扣）', async () => {
  await withDeps(async (deps) => {
    // 老结果：没有 executedSectionIds；失败项 `settings:finalize` 不在 plan.items 里 ⇒ 不可归属
    const plan = planOf([itemOf('settings:a', 'settings'), itemOf('providers:b', 'providers')]);
    const result = resultOf([execOf('settings:a', 'ok'), execOf('settings:finalize', 'failed'), execOf('providers:b', 'ok')]);
    const settled = await settleApplyOutcome({
      deps,
      applied: ['providers', 'settings'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    assert.equal(settled.partial, true);
    assert.deepEqual(settled.unlanded, ['providers', 'settings'], '哪一块没落地不可证 ⇒ 本轮 applied 全扣');
    assert.deepEqual(settled.applied, [], '一个分区都不许上行');
    // FE-3：全扣却零告警 ⇒ 用户只看到 ok:false + 空 applied，读不出「一个都没落地」
    assert.equal(settled.warnings?.length, 1, '全扣必须给告警：' + JSON.stringify(settled.warnings));
    assert.ok(
      settled.warnings?.[0]?.includes('本轮应用结果不可证'),
      '必须是那条「不可证」文案：' + settled.warnings?.[0],
    );
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['providers', 'settings']);
    // 公开面仍然不猜：映射不到的项不进 failedAsIneffective（兜底由结算侧显式表达）
    assert.deepEqual(failedAsIneffective(plan, result.executed, sectionOfPlanItem(plan)), []);
  });
});

test('partial-7 landed 只含干净分区，unlanded 与写盘值一致（同一次计算）', async () => {
  await withDeps(async (deps) => {
    const out = await settlePartialApply(
      deps,
      ['plugins', 'settings'],
      [],
      [failureOf('plugin:@acme/x', 'plugins')],
      exporter(),
    );
    assert.deepEqual(Object.keys(out.landed ?? {}), ['settings'], 'landed 只含干净分区');
    assert.deepEqual(out.unlanded, ['plugins']);
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, out.unlanded, '报告与盘面必须是同一份');
  });
});

test('partial-8 sectionOfPlanItem 只认 PlanItem.adapter（不含 finalize 项、不按前缀派生）', () => {
  const plan = planOf([
    itemOf('plugin:@acme/x', 'plugins'),
    itemOf('settings:namespaces', 'settings'),
    itemOf('unknown:whatever', 'mcp'),
  ]);
  const map = sectionOfPlanItem(plan);
  assert.deepEqual([...map.entries()], [
    ['plugin:@acme/x', 'plugins'],
    ['settings:namespaces', 'settings'],
    ['unknown:whatever', 'mcp'],
  ]);
  assert.equal(map.has('plugins:finalize'), false, '收尾项不在 plan.items 里 ⇒ 只能来自 executedSectionIds');
});

test('partial-9 rollbackOnError 缺省路径（partialEnabled=false）逐字不变', async () => {
  await withDeps(async (deps) => {
    // 即使 executed 里有失败项，只要没关回滚，就不许出现 partial / unlanded（今天的行为）
    const plan = planOf([itemOf('settings:a', 'settings')]);
    const result = resultOf([execOf('settings:a', 'failed')]);
    const written = failureOf('settings:a', 'settings');
    const settled = await settleApplyOutcome({
      deps,
      applied: ['settings'],
      plan,
      result,
      ineffective: [written],
      partialEnabled: false,
      exportApplied: exporter(),
    });
    assert.equal(settled.partial, false);
    assert.equal(settled.unlanded, undefined, '缺省路径不新增字段');
    assert.deepEqual(settled.applied, ['settings'], '报告 applied 与改造前一致（本轮应用过的）');
    assert.deepEqual(settled.ineffective, [written], 'ineffective 原样透传');
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['settings'], '未生效项照旧记 unlanded（#155 语义未被改坏）');
  });
});

test('partial-10 partial 时导出失败 ⇒ landed=null，但 unlanded 仍已落盘', async () => {
  await withDeps(async (deps) => {
    const plan = planOf([itemOf('settings:a', 'settings'), itemOf('providers:b', 'providers')]);
    const result = resultOf([execOf('settings:a', 'failed'), execOf('providers:b', 'ok')]);
    const settled = await settleApplyOutcome({
      deps,
      applied: ['providers', 'settings'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: async () => null, // 导出失败：无法证明「基线 == 本机现状」
    });
    assert.equal(settled.partial, true);
    assert.equal(settled.landed, null, 'null ⇒ 调用方不推进基线');
    assert.deepEqual(settled.unlanded, ['settings'], '判定与写盘不依赖导出结果');
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['settings']);
  });
});

/*
 * fail-closed（`ok:false` 且**没有一个可归属的失败项**）：整体回滚 / 取消+保留已应用项。
 * 与「部分成功」的区别是判定性的 —— 后者知道哪一块脏，前者根本不知道写了什么。所以既不能
 * 少扣一个，也不能顺手把既有扣留清掉（`nextUnlandedSections` 只在「应用了 ∧ 本轮无未生效项」
 * 时清除 ⇒ 必须让它看见一个不可归属的失败项）。
 */
test('partial-11 fail-closed：ok:false 且无可归属失败 ⇒ 本轮 applied 全扣、既有扣留一个都不清除', async () => {
  await withDeps(async (deps) => {
    // 上一轮 plugins 已脏、且**不在**本轮 applied 里：fail-closed 绝不许把它顺手清掉
    await recordUnlandedAfterApply(deps, { applied: ['plugins'], ineffective: [failureOf('plugin:@acme/x', 'plugins')] });
    const plan = planOf([itemOf('settings:a', 'settings'), itemOf('providers:b', 'providers')]);
    const seen: SectionId[] = [];
    const settled = await settleApplyOutcome({
      deps,
      applied: ['providers', 'settings'],
      plan,
      // 整体回滚 / 取消+保留：executed 里没有任何 status:'failed'（结构上就证不出哪一块脏）
      result: resultOf([], { ok: false }),
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(seen),
    });
    assert.equal(settled.partial, true, 'ok:false ⇒ 仍是 partial（fail-closed，不是「干净轮次」）');
    assert.deepEqual(settled.applied, [], '一个分区都不许上行');
    assert.deepEqual(settled.unlanded, ['plugins', 'providers', 'settings'], '本轮 applied 全扣 + 既有扣留不被清除');
    assert.deepEqual(seen, [], '一个分区都不许被导出成「已落地」');
    assert.deepEqual(
      (await loadSyncState(deps.stateDir)).unlandedSections,
      ['plugins', 'providers', 'settings'],
      '盘面必须是同一份结论',
    );
    assert.deepEqual(settled.ineffective, [], '不可归属的占位项绝不泄漏进报告（报告只说实话）');
    assert.equal(settled.warnings?.length, 1, '必须带一条可区分的告警');
  });
});

test('partial-12 fail-closed 的告警与「部分成功」可区分：zh 逐字命中目录、en 无 CJK', async () => {
  await withDeps(async (deps) => {
    const settled = await settleApplyOutcome({
      deps,
      applied: ['settings'],
      plan: planOf([itemOf('settings:a', 'settings')]),
      result: resultOf([], { ok: false }),
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    const warning = settled.warnings?.[0] ?? '';
    assert.equal(
      warning,
      zhMsg('sync.partialApplyUnproven', { sections: 'settings' }),
      '文案必须来自引擎目录（sync.partialApplyUnproven），不是就地拼字符串',
    );
    assert.match(warning, /全部记为未落地/, '用户要能读到「一个都没落地」');
    assert.match(warning, /settings/, '要指名分区');
    const en = makeMsg('en')('sync.partialApplyUnproven', { sections: 'settings' });
    assert.ok(en.length > 0 && en !== 'sync.partialApplyUnproven', 'en 必须命中目录（不是回退键名）');
    assert.equal(/[\u4e00-\u9fff]/.test(en), false, 'en 不得含 CJK');
  });
});

/*
 * AE2-3：`applied` 为空时模板里的 `{sections}` 没有值可填，会渲染成
 * 「本轮应用结果不可证： 全部记为未落地」—— 病句。引擎侧的空集早返回让它从 `applyMergePlan`
 * 不可达，但 `settleApplyOutcome` 是导出 API，所以在这个边界上单列一条文案。
 */
test('partial-13 applied 为空 ⇒ 用「没有分区可点名」的第二条文案（不留空 {sections} 空位）', async () => {
  await withDeps(async (deps) => {
    // 既有扣留：本轮一个分区都没应用 ⇒ 既不参与清除，也不新增
    await recordUnlandedAfterApply(deps, { applied: ['plugins'], ineffective: [failureOf('plugin:@acme/x', 'plugins')] });
    const seen: SectionId[] = [];
    const settled = await settleApplyOutcome({
      deps,
      applied: [],
      plan: planOf([]),
      result: resultOf([], { ok: false }),
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(seen),
    });
    assert.equal(settled.partial, true, '结构上失败 ⇒ 仍按 fail-closed（不推进基线）');
    assert.deepEqual(settled.applied, [], '没有任何分区算已落地');
    assert.deepEqual(seen, [], '一个分区都不许导出');
    assert.deepEqual(settled.warnings, [zhMsg('sync.partialApplyUnprovenEmpty')], '空 applied 必须走第二条文案');
    const warning = settled.warnings?.[0] ?? '';
    assert.equal(warning.includes('{sections}'), false, '模板占位不得残留');
    assert.equal(/[：:]\s+全部/.test(warning), false, '不得渲染出「不可证： 全部记为未落地」的病句');
    assert.deepEqual(settled.unlanded, ['plugins'], '既有扣留原样保留，且不新增');
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['plugins']);
    const en = makeMsg('en')('sync.partialApplyUnprovenEmpty');
    assert.ok(en !== 'sync.partialApplyUnprovenEmpty', 'en 必须成对（不是回退键名）');
    assert.equal(/[\u4e00-\u9fff]/.test(en), false, 'en 不得含 CJK');
  });
});

/*
 * FE-2：`ok:false` 但 `executed` 里还留着「回滚前的手术记录」—— 支 A 只看 `failed` 非空就会把
 * 已经整体回滚掉的分区报成 applied。判据必须以 `ImportResult.rollback` 为准：发生过回滚 ⇒ 写结果不可信。
 */
test('partial-14 已整体回滚（rollback != null）⇒ 即使有可归属失败也一律不可证：applied 空、全扣', async () => {
  await withDeps(async (deps) => {
    const plan = planOf([itemOf('skills:a', 'skills'), itemOf('settings:a', 'settings')]);
    const result = resultOf(
      [execOf('skills:a', 'failed', { message: 'boom' }), execOf('settings:a', 'ok')],
      { ok: false, rollback: { full: true, restored: [], failed: [] } },
    );
    const seen: SectionId[] = [];
    const settled = await settleApplyOutcome({
      deps,
      applied: ['settings', 'skills'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(seen),
    });
    assert.equal(settled.partial, true, '回滚过的轮次仍要按 partial 处理（不推进基线）');
    assert.deepEqual(settled.applied, [], '整体回滚已经把字节抹掉 ⇒ 一个分区都不许报 applied');
    assert.deepEqual(settled.unlanded, ['settings', 'skills'], '本轮 applied 全扣');
    assert.deepEqual(seen, [], '一个分区都不许导出（导出等于替回滚作证）');
    assert.equal(settled.warnings?.length, 1, '必须带可区分的「不可证」告警');
    assert.ok(settled.warnings?.[0]?.includes('全部记为未落地'), '文案必须点名全部扣下：' + settled.warnings?.[0]);
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedSections, ['settings', 'skills']);
  });
});

/*
 * FE-1：结算摘 `applyingSections` 时必须传「干净落地集合」。传全量等于替失败分区宣布
 * 「已证明完整」，`apply-accounting.ts` 的 fail-closed 口径就此失效（下一轮不会再把它们收敛成未落地）。
 */
test('partial-15 结算只摘干净落地的 applying 标记，失败分区留着继续 fail-closed', async () => {
  await withDeps(async (deps) => {
    // 引擎在本轮动配置前给全量 applied 打了预标记
    await markApplyingSections(deps, ['settings', 'skills']);
    assert.deepEqual((await loadSyncState(deps.stateDir)).applyingSections, ['settings', 'skills']);
    const plan = planOf([itemOf('skills:a', 'skills'), itemOf('settings:a', 'settings')]);
    const result = resultOf([execOf('skills:a', 'failed'), execOf('settings:a', 'ok')]);
    const settled = await settleApplyOutcome({
      deps,
      applied: ['settings', 'skills'],
      plan,
      result,
      ineffective: [],
      partialEnabled: true,
      exportApplied: exporter(),
    });
    assert.deepEqual(settled.applied, ['settings'], '干净分区照旧落地');
    assert.deepEqual(
      (await loadSyncState(deps.stateDir)).applyingSections,
      ['skills'],
      '失败分区的标记必须留着（摘掉 = 宣布已证明完整）',
    );
  });
});

/**
 * issue #178：连续未落地轮数。
 *
 * 为什么必须单独测：面板的「基线过期 ⇒ 本轮不跟随远端删除」判定只认这个轮数，
 * 而它有两个极易写错的方向 ——
 *  - 干净落地写成 `0` 而不是**删键** ⇒ 判定层把 0 当坏值丢弃、盘面却永远留着一条死记录；
 *  - 本轮没碰到的分区**不 +1** ⇒ 基线同样没推进，却被数成「刚失败一轮」，过期永远报不出来。
 */
test('issue #178：nextUnlandedRounds —— 连续未落地 +1、干净落地删键、没碰到的分区也 +1、空集整表消失', () => {
  // 第一轮失败：从「没记过」开始 ⇒ 1
  assert.deepEqual(nextUnlandedRounds(undefined, ['plugins']), { plugins: 1 });
  // 连续第二轮 ⇒ 2（阈值在这里被跨过，判定层才开始报「基线过期」）
  assert.deepEqual(nextUnlandedRounds({ plugins: 1 }, ['plugins']), { plugins: 2 });
  // 本轮只碰了 settings：plugins 不在 applied 里 ⇒ 保留并按轮 +1（基线同样没推进）
  assert.deepEqual(nextUnlandedRounds({ plugins: 2, settings: 1 }, ['plugins', 'settings']), { plugins: 3, settings: 2 });
  // 干净落地（不在未落地集合里）⇒ 该分区删键，不给别的分区陪绑
  assert.deepEqual(nextUnlandedRounds({ plugins: 3, settings: 2 }, ['settings']), { settings: 3 });
  // 全部干净 ⇒ 整表 undefined（`withoutEmptyLists` 因此不写这个键，绝不写 `{}` / 0）
  assert.equal(nextUnlandedRounds({ plugins: 3 }, []), undefined);
  assert.equal(nextUnlandedRounds(undefined, []), undefined);
  // 重复 id 不双计；键序稳定（盘面可比对）
  assert.deepEqual(nextUnlandedRounds(undefined, ['settings', 'plugins', 'settings']), { plugins: 1, settings: 1 });
});

test('issue #178：settleLandedSections 连跑三轮 —— 1→2 累加，干净落地后轮数与清单一起删键', async () => {
  await withDeps(async (deps) => {
    const failPlugins = [failureOf('plugins:install', 'plugins')];

    // 第 1 轮：plugins 没落地 ⇒ 1 轮
    await settleLandedSections(deps, ['plugins'], failPlugins, exporter());
    assert.deepEqual((await loadSyncState(deps.stateDir)).unlandedRounds, { plugins: 1 }, '首轮失败记 1 轮（不是 2）');

    // 第 2 轮：仍然没落地 ⇒ 2 轮（面板从这里开始说「基线过期」）
    await settleLandedSections(deps, ['plugins'], failPlugins, exporter());
    const second = await loadSyncState(deps.stateDir);
    assert.deepEqual(second.unlandedRounds, { plugins: 2 });
    assert.deepEqual(second.unlandedSections, ['plugins'], '轮数与清单必须出自同一份结算');

    // 第 3 轮：干净落地 ⇒ 清单与轮数**一起删键**（写 0 等于在盘上留一条死记录）
    await settleLandedSections(deps, ['plugins'], [], exporter());
    const third = await loadSyncState(deps.stateDir);
    assert.equal(third.unlandedRounds, undefined, '干净落地必须删键，不能写 0');
    assert.equal(third.unlandedSections, undefined);
    const raw = JSON.parse(await fs.readFile(path.join(deps.stateDir, 'sync-state.json'), 'utf8')) as Record<string, unknown>;
    assert.equal('unlandedRounds' in raw, false, '盘面上也不许留空对象');
  });
});
