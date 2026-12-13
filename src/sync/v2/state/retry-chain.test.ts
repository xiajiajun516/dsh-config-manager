/**
 * 计划 §10 B3：断网恢复链路（`ECONNRESET` ⇒ 可重试失败 ⇒ 恢复后续跑）。
 *
 * 终审判 NOT VERIFIED 的原因不是没测，而是**两段各自被测、中间断开**：
 * `engine/port-faults.test.ts` 只测「半写标 failed 不前移基线」，
 * `coordinator/autosync.test.ts` 只测「network-recovery 触发源立即补跑」。
 *
 * 上一版本文件仍是假信心：它自己 `queue.claim()` + `queue.fail()`，再单独调一次
 * `group.run()`，等于把两段手接起来 —— 真正决定「失败会不会变成退避」的那条
 * `runPending → engine.runSync → queue.fail/complete` 一次都没跑到。
 * 现在整条链路真跑：真队列（临时磁盘）+ 真 `runPending` + 真 `SyncGroup` 编排，
 * 只有 provider 与执行器是注入件（远端字节本来就只能靠注入）。
 *
 * 为什么放在 `state/`：被钉的主体是「任务在断网后的状态迁移与下一次尝试」，归队列所有；
 * 分类与基线由 `coordinator/` 消费，本文件只调用、不改它们（`contracts.ts` 与
 * `engine/sources.ts` 均未触碰）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { PersistentTaskQueue } from './task-queue.ts';
import type { ContentHash, ManifestV2, ProviderCapability, RemoteObjectRef, SyncProvider, SyncTask } from '../contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { classifyError } from '../coordinator/errors.ts';
import { classifyProviderFailure } from '../providers/errors.ts';
import { listOk } from '../providers/listing.ts';
import { SyncTransportError, classifyNetworkErrorText } from '../../transport.ts';
import { createSyncGroup } from '../coordinator/sync-group.ts';
import type { SyncRunInput, SyncRunResult } from '../coordinator/sync-group.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import { makeManifest, makeProvider } from '../coordinator/test-fixtures.ts';
import { planItemKey } from '../coordinator/types.ts';
import type { SectionPlanItem } from '../coordinator/types.ts';
import { createSectionExecutor, type DetailedLister, type LocalSectionSource } from '../engine/executor.ts';
import { runPending } from '../engine/runner.ts';
import type { SyncRunnerEngine } from '../engine/runner.ts';

const BASE_MS = Date.parse('2026-12-03T00:00:00.000Z');

const ITEM: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-a' };
const SETTINGS_PATH = 'config/settings.json';
const SETTINGS_BYTES = new TextEncoder().encode('{"general":{"theme":"dark"}}\n');
const SETTINGS_HASH = hashBytes(SETTINGS_BYTES);

type EnqueueInput = Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>;

function taskInput(): EnqueueInput {
	return {
		kind: 'sync',
		groupId: 'group-a',
		providerId: ITEM.providerId,
		priority: 1,
		idempotencyKey: `sync:group-a:${planItemKey(ITEM)}`,
		payload: { sectionId: ITEM.sectionId, trigger: 'timer' },
	};
}

/**
 * provider 层真实形态：`http.ts:82 toTransportError` 把裸 socket 错误包成 `SyncTransportError`，
 * `kind` 由 `classifyNetworkErrorText` 判定。这里复刻同一套既有归一化，不自造错误类型。
 */
function providerNetworkError(): SyncTransportError {
	const raw = resetByPeer();
	const classified = classifyNetworkErrorText(`Error: ${raw.message}`);
	return new SyncTransportError(
		`provider request failed: https://provider.invalid/objects/x —— Error: ${raw.message}`,
		{ kind: classified.kind, retryable: classified.retryable, cause: raw },
	);
}

/** 裸 socket 错误：若某个 provider 忘了包装，编排层还必须认得出它（纵深防御，见第 2 条用例）。 */
function resetByPeer(): Error & { code: string } {
	return Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
}

interface QueueHarness {
	dir: string;
	clock: { now: number };
	queue: PersistentTaskQueue;
}

/** 真磁盘 + 注入时钟；`random: () => 0.5` 让退避零抖动，到点时刻可精确断言。 */
async function makeQueue(): Promise<QueueHarness> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-retry-chain-'));
	const clock = { now: BASE_MS };
	const queue = new PersistentTaskQueue({
		dir,
		now: () => clock.now,
		random: () => 0.5,
	});
	return { dir, clock, queue };
}

function healthyRemote(): RemoteObservation {
	return { status: 'ok', manifest: makeManifest({ objects: 10 }) };
}

/** `runPending` 的入参构造：远端观测与基线在这里成形（与 `runtime.ts` 的分工一致）。 */
function buildRequestOf(
	task: SyncTask,
): SyncRunInput & { readonly groupId: string; readonly runKey: string } {
	return {
		groupId: 'group-a',
		runKey: task.id,
		trigger: 'timer',
		direction: 'push',
		baseline: makeManifest({ objects: 10 }),
		remote: healthyRemote(),
		plan: [ITEM],
	};
}

interface FlakyProvider extends SyncProvider, DetailedLister {
	readonly store: Map<string, Uint8Array>;
	readonly attempts: number[];
}

/** 真执行器背后的可控断网 provider：断网时在传输层抛 ECONNRESET，恢复后真实落盘对象字节。 */
function makeFlakyProvider(state: { online: boolean; attempts: number[] }): FlakyProvider {
	const store = new Map<string, Uint8Array>();
	const capabilities = new Set<ProviderCapability>(['list', 'read', 'write', 'delete']);
	const provider: FlakyProvider = {
		id: ITEM.providerId,
		kind: 'webdav',
		capabilities,
		store,
		attempts: state.attempts,
		async connect() {},
		async test() {
			return { ok: true, message: 'ok', capabilities };
		},
		async listDetailed(prefix: string) {
			state.attempts.push(state.online ? 2 : 1);
			if (!state.online) throw providerNetworkError();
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
			if (!state.online) throw providerNetworkError();
			const data = store.get(ref.key);
			if (data === undefined) throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
			return new Uint8Array(data);
		},
		async write(key: string, body: Uint8Array) {
			if (!state.online) throw providerNetworkError();
			const copy = new Uint8Array(body);
			store.set(key, copy);
			return { key, size: copy.byteLength, hash: hashBytes(copy) };
		},
		async remove(key: string) {
			if (!state.online) throw providerNetworkError();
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

function makeLocalSettingsSource(): LocalSectionSource {
	const manifest: ManifestV2 = {
		schema: MANIFEST_V2_SCHEMA,
		schemaVersion: MANIFEST_V2_VERSION,
		groupId: 'group-a',
		generation: 1,
		parentGeneration: null,
		createdAt: '2026-12-03T00:00:00.000Z',
		deviceId: 'dev-a',
		providerId: ITEM.providerId,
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

/**
 * 真引擎：`runSync` 委托给真 `SyncGroup` + 真 `createSectionExecutor`（安全门、逐对象收敛、
 * 落地判据、基线推进判据全走生产路径，不再用空壳假执行器）。
 */
function engineOver(provider: FlakyProvider): SyncRunnerEngine {
	const executor = createSectionExecutor({
		providers: [provider],
		local: makeLocalSettingsSource(),
		getBaseline: async () => null,
	});
	return {
		async runSync(request): Promise<SyncRunResult> {
			const group = createSyncGroup({
				groupId: request.groupId,
				mode: 'independent',
				providers: [makeProvider(provider.id, ['list', 'read', 'write', 'delete'])],
				executor,
				now: () => BASE_MS,
				random: () => 0.5,
			});
			return await group.run(request);
		},
	};
}

test('B3 真链路：runPending 把 ECONNRESET 记成可重试（queued + retryable + nextAttemptAt），本轮不推进基线', async () => {
	const { dir, queue } = await makeQueue();
	const enqueued = await queue.enqueue(taskInput());
	const state = { online: false, attempts: [] as number[] };
	const provider = makeFlakyProvider(state);
	let failedRound: SyncRunResult | undefined;

	// 归一化走既有两层：provider 层（providers/errors.ts）与编排层（coordinator/errors.ts）。
	assert.equal(classifyProviderFailure(providerNetworkError()), 'retryable', 'provider 层：网络类故障可重试');

	const report = await runPending(queue, engineOver(provider), {
		maxTasks: 1,
		buildRequest: buildRequestOf,
		onTaskResult: (_task, result) => {
			failedRound = result;
		},
	});

	assert.equal(report.claimed, 1, '这一轮必须真的取到任务');
	assert.equal(report.retried, 1, '可重试失败必须交回队列等退避（不是 succeeded，也不是落终态）');
	assert.equal(report.succeeded, 0);
	assert.equal(report.failed, 0, '断网不是终态失败');
	assert.deepEqual(state.attempts, [1], '执行器必须真被调用一次（不是安全门提前拒绝）');

	const after = await queue.get(enqueued.id);
	assert.equal(after?.state, 'queued', '可重试失败回到 queued 等下一次');
	assert.equal(after?.error?.retryable, true, '失败原因必须带 retryable 供 UI 与调度共用');
	assert.equal(after?.error?.kind, 'network', 'kind 保留 provider 层的故障类');
	assert.equal(after?.attempts, 1, 'attempts 是已尝试次数，失败不重置');
	assert.ok(after?.nextAttemptAt !== undefined, '必须排定下一次尝试时刻');

	// 零落地 ⇒ 基线一个字都不推进（R-08）。
	assert.equal(failedRound?.verdict, 'FAIL');
	assert.deepEqual(failedRound?.landed, [], '断网项不得进 landed');
	assert.deepEqual(failedRound?.baselineAdvance, [], '未落地项一律不推进基线');
	assert.equal(failedRound?.baselineComplete, false);
	assert.equal(provider.store.size, 0, '断网轮次远端不得落地任何对象字节');
	assert.deepEqual(failedRound?.landedObjects, [], '断网轮次 landedObjects 必须为空');

	assert.equal(await queue.claim(), null, '退避窗口未到点，claim 不得取到它');

	await fs.rm(dir, { recursive: true, force: true });
});

test('B3：provider 漏包成 SyncTransportError 时，裸 ECONNRESET 在编排层仍判可重试（两层分工的兜底）', () => {
	const raw = resetByPeer();
	// provider 层只认 SyncTransportError（`providers/errors.ts:151` 的 `if (!isSyncTransportError(err)) return 'fatal'`），
	// 裸错误落 fatal —— 这是该层的设计边界，不是缺陷：它不猜裸错误的语义。
	assert.equal(classifyProviderFailure(raw), 'fatal', 'provider 层对裸错误给 fatal：边界明确');

	// 但队列与重试判据消费的是编排层分类；裸 ECONNRESET 必须仍可重试，
	// 否则「某个 provider 忘了包装」就等于把网络抖动钉成永久失败。
	const failure = classifyError(raw);
	assert.equal(failure.class, 'transient', '编排层按 code 文本兜底判 transient');
	assert.equal(failure.retryable, true, '兜底同样可重试');
	assert.equal(failure.kind, 'ECONNRESET', 'kind 保留原始错误码');
});

test('B3 真链路：退避到点后 runPending 重试同一条任务并成功 ⇒ 基线只在成功那轮推进', async () => {
	const { dir, clock, queue } = await makeQueue();
	const enqueued = await queue.enqueue(taskInput());
	const state = { online: false, attempts: [] as number[] };
	const provider = makeFlakyProvider(state);
	const engine = engineOver(provider);

	const first = await runPending(queue, engine, { maxTasks: 1, buildRequest: buildRequestOf });
	assert.equal(first.retried, 1, '第一轮：断网 ⇒ 可重试失败');

	const scheduled = await queue.get(enqueued.id);
	const nextAttemptAt = scheduled?.nextAttemptAt;
	assert.ok(nextAttemptAt !== undefined, '失败必须排定下一次尝试时刻');
	assert.equal(await queue.claim(), null, '退避窗口未到点，claim 不得取到它');

	// 到点（+1 ms 避免边界等于）+ 网络恢复：仍是**同一条**任务。
	clock.now = Date.parse(nextAttemptAt) + 1;
	state.online = true;
	let successRound: SyncRunResult | undefined;

	const second = await runPending(queue, engine, {
		maxTasks: 1,
		buildRequest: buildRequestOf,
		onTaskSuccess: async (_task, result) => {
			successRound = result;
		},
	});

	assert.equal(second.claimed, 1, '到点后必须取到任务');
	assert.equal(second.succeeded, 1, '恢复后这一轮跑完');
	assert.deepEqual(state.attempts, [1, 2], '执行器调用顺序：先断网、后成功（同一条任务被重试）');

	const done = await queue.get(enqueued.id);
	assert.equal(done?.state, 'succeeded');
	assert.equal(done?.attempts, 2, '第二次尝试的 attempts 必须递增');
	assert.equal(done?.nextAttemptAt, undefined, '成功后清掉退避锚点');

	assert.equal(successRound?.verdict, 'PASS');
	assert.deepEqual(
		successRound?.baselineAdvance.map(planItemKey),
		[planItemKey(ITEM)],
		'成功那一轮才推进基线，且只推进这一项',
	);
	assert.equal(successRound?.baselineComplete, true);
	assert.deepEqual(provider.store.get(SETTINGS_PATH), SETTINGS_BYTES, '恢复成功后真实对象字节必须落盘到远端');
	assert.equal(
		successRound?.landedObjects.some((r) => r.path === SETTINGS_PATH && r.action === 'pushed'),
		true,
		'恢复成功后 landedObjects 必须记录真实 pushed 对象',
	);

	await fs.rm(dir, { recursive: true, force: true });
});
