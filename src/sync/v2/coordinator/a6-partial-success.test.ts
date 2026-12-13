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
import { makeManifest, makeProvider } from './test-fixtures.ts';
import { planItemKey } from './types.ts';
import type { SectionPlanItem } from './types.ts';
import type { ContentHash, ManifestV2, ProviderCapability, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SyncTransportError } from '../../transport.ts';
import { listOk } from '../providers/listing.ts';
import { createSectionExecutor, type DetailedLister, type LocalSectionSource } from '../engine/executor.ts';

/** 同一分区（settings）落在两个 provider 上：mirror 模式的典型执行单元。 */
const ITEM_A: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-a' };
const ITEM_B: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-b' };
const SETTINGS_PATH = 'config/settings.json';
const SETTINGS_BYTES = new TextEncoder().encode('{"general":{"theme":"light"}}\n');
const SETTINGS_HASH = hashBytes(SETTINGS_BYTES);

function healthyRemote() {
	return { status: 'ok' as const, manifest: makeManifest({ objects: 10 }) };
}

interface MirrorProvider extends SyncProvider, DetailedLister {
	readonly store: Map<string, Uint8Array>;
}

function makeMirrorProvider(id: string, failing: ReadonlySet<string>, calls: string[]): MirrorProvider {
	const store = new Map<string, Uint8Array>();
	const capabilities = new Set<ProviderCapability>(['list', 'read', 'write', 'delete']);
	const provider: MirrorProvider = {
		id,
		kind: 'webdav',
		capabilities,
		store,
		async connect() {},
		async test() {
			return { ok: true, message: 'ok', capabilities };
		},
		async listDetailed(prefix: string) {
			calls.push(id);
			const objects: RemoteObjectRef[] = [];
			for (const [key, data] of store.entries()) {
				if (prefix === '' || key.startsWith(prefix)) {
					objects.push({ key, size: data.byteLength, hash: hashBytes(data) });
				}
			}
			return listOk(objects);
		},
		async list(prefix: string) {
			const outcome = await provider.listDetailed(prefix);
			return outcome.kind === 'ok' ? outcome.objects : [];
		},
		async read(ref: RemoteObjectRef) {
			const data = store.get(ref.key);
			if (data === undefined) throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
			return new Uint8Array(data);
		},
		async write(key: string, body: Uint8Array) {
			if (failing.has(id)) {
				throw new SyncTransportError('upstream down', { kind: 'server', status: 503, retryable: true });
			}
			const copy = new Uint8Array(body);
			store.set(key, copy);
			return { key, size: copy.byteLength, hash: hashBytes(copy) };
		},
		async remove(key: string) {
			store.delete(key);
		},
		async getVersion() {
			return undefined;
		},
		async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
			const data = store.get(ref.key);
			if (data === undefined) return 'missing';
			return hashBytes(data) === expected ? 'ok' : 'mismatch';
		},
	};
	return provider;
}

function makeLocalSettings(): LocalSectionSource {
	const manifest: ManifestV2 = {
		schema: MANIFEST_V2_SCHEMA,
		schemaVersion: MANIFEST_V2_VERSION,
		groupId: 'group-mirror',
		generation: 1,
		parentGeneration: null,
		createdAt: '2026-12-03T00:00:00.000Z',
		deviceId: 'dev-mirror',
		providerId: 'provider-a',
		objects: {
			[SETTINGS_PATH]: {
				path: SETTINGS_PATH,
				hash: SETTINGS_HASH,
				size: SETTINGS_BYTES.byteLength,
				kind: 'file',
				sectionId: 'settings',
			},
		},
		tombstones: {},
		sections: {} as ManifestV2['sections'],
		capabilitiesUsed: ['list', 'read', 'write', 'delete'],
	};
	return {
		async scan() {
			return {
				manifest,
				async read(p: string) {
					if (p === SETTINGS_PATH) return SETTINGS_BYTES;
					throw new Error(`unexpected local read: ${p}`);
				},
			};
		},
	};
}

function harnessOf(failing: ReadonlySet<string>) {
	const calls: string[] = [];
	const providerA = makeMirrorProvider('provider-a', failing, calls);
	const providerB = makeMirrorProvider('provider-b', failing, calls);
	const executor = createSectionExecutor({
		providers: [providerA, providerB],
		local: makeLocalSettings(),
		getBaseline: async () => null,
	});
	const group = createSyncGroup({
		groupId: 'group-mirror',
		mode: 'mirror',
		providers: [
			makeProvider('provider-a', ['list', 'read', 'write', 'delete']),
			makeProvider('provider-b', ['list', 'read', 'write', 'delete']),
		],
		executor,
	});
	return { group, providerA, providerB, calls };
}

test('A6：同一分区跨两个 provider、其一写失败 ⇒ 成功项落地、失败项不进 baselineAdvance、整轮 partially_completed', async () => {
	const { group, providerA, providerB, calls } = harnessOf(new Set(['provider-b']));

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
	assert.equal(calls.length, 2, '两个 provider 各执行一次，不重不漏');
	assert.deepEqual(providerA.store.get(SETTINGS_PATH), SETTINGS_BYTES, '成功的 provider-a 必须真实写入对象字节');
	assert.equal(providerB.store.has(SETTINGS_PATH), false, '失败的 provider-b 不得写入对象字节');
	assert.equal(
		first.landedObjects.some((r) => r.path === SETTINGS_PATH && r.action === 'pushed'),
		true,
		'成功项的真实 landedObjects 必须被透传',
	);
});

test('A6：下一轮只重跑未落地单元；失败项第二次成功时 baselineAdvance 才补齐', async () => {
	// ── 第一轮：provider-b 失败 ──
	const round1 = harnessOf(new Set(['provider-b']));
	const first = await round1.group.run({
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
	const round2 = harnessOf(new Set());
	const second = await round2.group.run({
		trigger: 'timer',
		direction: 'push',
		baseline: makeManifest({ objects: 10 }),
		remote: healthyRemote(),
		plan: first.notLanded,
	});

	assert.deepEqual(round2.calls, ['provider-b'], '第二轮只重跑未落地的 provider-b，已成功的 provider-a 不得重跑');
	assert.equal(second.verdict, 'PASS', '剩下的也成功了 ⇒ 本轮 PASS');
	assert.equal(second.phase, 'completed');
	assert.deepEqual(round2.providerB.store.get(SETTINGS_PATH), SETTINGS_BYTES, '第二轮 provider-b 真实落盘对象字节');
	assert.equal(round2.providerA.store.size, 0, '第二轮不得再次触碰 provider-a');
	assert.deepEqual(
		second.baselineAdvance.map(planItemKey),
		[planItemKey(ITEM_B)],
		'失败项第二次成功后才补齐基线',
	);
	assert.equal(second.baselineComplete, true, '全部落地 ⇒ baselineComplete 才为 true');

	// ── 两轮并起来才覆盖两个单元：A 全程只跑一次，B 跑了两次（失败一次 + 重试一次）──
	const advanced = [...first.baselineAdvance, ...second.baselineAdvance].map(planItemKey);
	assert.deepEqual(advanced.sort(), [planItemKey(ITEM_A), planItemKey(ITEM_B)].sort(), '两轮基线并集正好是两个单元');
	const allCalls = [...round1.calls, ...round2.calls];
	assert.equal(allCalls.filter((id) => id === 'provider-a').length, 1, '已成功的 provider-a 全程只执行一次，绝不重跑');
	assert.equal(allCalls.filter((id) => id === 'provider-b').length, 2, '未落地的 provider-b 只在第二轮被重试一次');
});
