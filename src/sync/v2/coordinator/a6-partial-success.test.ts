/**
 * 计划 §10 A6：多 Provider 部分成功（跨 provider 的 R-08 专测）。
 *
 * 终审时 A6 判 NOT VERIFIED 的理由是「S2/S3 只覆盖单通道语义」——即部分成功只在
 * 「同一 provider 的两个分区」上验过，没验过「同一分区落在两个 provider 上，其一写失败」。
 * 后者才是 mirror 模式的真实形态：`landed` 必须只含成功那半，`baselineAdvance`
 * 不得把失败那半带进去，且下一轮只重跑未落地单元。
 *
 * 本文件只加测试，不改实现：`sync-group.ts` 一行未动。若断言与实现不符，
 * 按「停下报队长」处理，不在这里顺手改状态机。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSyncGroup } from './sync-group.ts';
import type { SectionExecution, SectionExecutor } from './sync-group.ts';
import { makeManifest, makeProvider } from './test-fixtures.ts';
import { planItemKey } from './types.ts';
import type { SectionPlanItem } from './types.ts';

/** 同一分区（settings）落在两个 provider 上：mirror 模式的典型执行单元。 */
const ITEM_A: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-a' };
const ITEM_B: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-b' };

function healthyRemote() {
	return { status: 'ok' as const, manifest: makeManifest({ objects: 10 }) };
}

interface RecordingExecutor extends SectionExecutor {
	/** 按 provider 记录被执行的次数与顺序；用于证明「已成功单元不重跑」。 */
	calls: string[];
}

/** `failing` 里的 provider 抛 503（transient/可重试），其余成功。 */
function executorFailing(failing: ReadonlySet<string>): RecordingExecutor {
	const calls: string[] = [];
	return {
		calls,
		async execute(item: SectionPlanItem): Promise<SectionExecution> {
			calls.push(item.providerId);
			if (failing.has(item.providerId)) throw { status: 503, message: 'upstream down' };
			return { status: 'succeeded' };
		},
	};
}

function groupOf(executor: SectionExecutor) {
	return createSyncGroup({
		groupId: 'group-mirror',
		mode: 'mirror',
		providers: [makeProvider('provider-a', ['read', 'write']), makeProvider('provider-b', ['read', 'write'])],
		executor,
	});
}

test('A6：同一分区跨两个 provider、其一写失败 ⇒ 成功项落地、失败项不进 baselineAdvance、整轮 partially_completed', async () => {
	const executor = executorFailing(new Set(['provider-b']));
	const group = groupOf(executor);

	const first = await group.run({
		trigger: 'manual',
		direction: 'push',
		baseline: makeManifest({ objects: 10 }),
		remote: healthyRemote(),
		plan: [ITEM_A, ITEM_B],
	});

	assert.equal(first.verdict, 'PARTIAL', '一成功一失败 ⇒ PARTIAL（不是 FAIL，也不是 PASS）');
	assert.equal(first.phase, 'partially_completed', '轮次终态是 partially_completed 这一等公民');
	assert.deepEqual(
		first.landed.map(planItemKey),
		[planItemKey(ITEM_A)],
		'landed 只含成功那半，失败那半不得混进来',
	);
	assert.deepEqual(
		first.baselineAdvance.map(planItemKey),
		[planItemKey(ITEM_A)],
		'baselineAdvance 只推进成功项（R-08：未落地项一律不推进）',
	);
	assert.equal(first.baselineComplete, false, '只落地一半 ⇒ baselineComplete 必须为 false');
	assert.deepEqual(first.notLanded.map(planItemKey), [planItemKey(ITEM_B)], 'notLanded 精确等于失败项');

	const failedOutcome = first.outcomes.find((outcome) => outcome.providerId === 'provider-b');
	assert.equal(failedOutcome?.status, 'failed', '失败必须显式标记，不许静默丢弃');
	assert.equal(failedOutcome?.failure?.retryable, true, '503 属可重试，供下一轮重排');
	assert.equal(executor.calls.length, 2, '两个 provider 各执行一次，不重不漏');
});

test('A6：下一轮只重跑未落地单元；失败项第二次成功时 baselineAdvance 才补齐', async () => {
	// ── 第一轮：provider-b 失败 ──
	const firstExecutor = executorFailing(new Set(['provider-b']));
	const first = await groupOf(firstExecutor).run({
		trigger: 'manual',
		direction: 'push',
		baseline: makeManifest({ objects: 10 }),
		remote: healthyRemote(),
		plan: [ITEM_A, ITEM_B],
	});
	assert.equal(first.verdict, 'PARTIAL');
	assert.deepEqual(
		first.baselineAdvance.map(planItemKey),
		[planItemKey(ITEM_A)],
		'第一轮只有 A 能进基线',
	);

	// ── 第二轮：按 notLanded 重跑（`sync-group.ts:346-347` 那条「队列 − landed」路径）──
	const secondExecutor = executorFailing(new Set());
	const second = await groupOf(secondExecutor).run({
		trigger: 'timer',
		direction: 'push',
		baseline: makeManifest({ objects: 10 }),
		remote: healthyRemote(),
		plan: first.notLanded,
	});

	assert.deepEqual(secondExecutor.calls, ['provider-b'], '第二轮只重跑未落地的 provider-b，已成功的 provider-a 不得重跑');
	assert.equal(second.verdict, 'PASS', '剩下的也成功了 ⇒ 本轮 PASS');
	assert.equal(second.phase, 'completed');
	assert.deepEqual(
		second.baselineAdvance.map(planItemKey),
		[planItemKey(ITEM_B)],
		'失败项第二次成功后才补齐基线',
	);
	assert.equal(second.baselineComplete, true, '全部落地 ⇒ baselineComplete 才为 true');

	// ── 两轮并起来才覆盖两个单元：A 全程只跑一次，B 跑了两次（失败一次 + 重试一次）──
	const advanced = [...first.baselineAdvance, ...second.baselineAdvance].map(planItemKey);
	assert.deepEqual(advanced.sort(), [planItemKey(ITEM_A), planItemKey(ITEM_B)].sort(), '两轮基线并集正好是两个单元');
	const allCalls = [...firstExecutor.calls, ...secondExecutor.calls];
	assert.equal(allCalls.filter((id) => id === 'provider-a').length, 1, '已成功的 provider-a 全程只执行一次，绝不重跑');
	assert.equal(allCalls.filter((id) => id === 'provider-b').length, 2, '未落地的 provider-b 只在第二轮被重试一次');
});
