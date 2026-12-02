/**
 * SyncGroup 编排层（WS-E）。
 *
 * 四条硬判据都在这一个文件里被钉住：
 * 1. R-01/R-02/R-03：观测不成立时**执行器一次都不许被调用**（拒绝发生在提交前）；
 * 2. R-08：部分成功是一等终态 —— 成功的进 `landed`、失败的显式标记、
 *    未落地项**一律不进 `baselineAdvance`**（漏记就等于把没写上去的东西记成已同步）；
 * 3. R-12：同一 provider × section 一轮只执行一次（同一路径不出现两个写者）；
 * 4. 可重试性：只有 transient/rate-limited 才入队重试，冲突与权限错误不排期。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSyncGroup } from './sync-group.ts';
import type { SectionExecution, SectionExecutionContext, SectionExecutor, SyncRunResult } from './sync-group.ts';
import { makeManifest, makeProvider } from './test-fixtures.ts';
import { planItemKey } from './types.ts';
import type { SectionPlanItem } from './types.ts';
import type { SyncTask } from '../contracts.ts';

/** 只记调用次数、按 `behaviour` 决定成败的执行器。 */
interface FakeExecutor extends SectionExecutor {
  calls: SectionPlanItem[];
  contexts: SectionExecutionContext[];
}

type Behaviour = (item: SectionPlanItem) => Promise<SectionExecution>;

function makeExecutor(behaviour: Behaviour): FakeExecutor {
  const calls: SectionPlanItem[] = [];
  const contexts: SectionExecutionContext[] = [];
  return {
    calls,
    contexts,
    async execute(item: SectionPlanItem, context: SectionExecutionContext): Promise<SectionExecution> {
      calls.push(item);
      contexts.push(context);
      return behaviour(item);
    },
  };
}

const succeed: Behaviour = async () => ({ status: 'succeeded' });

function planOf(...items: SectionPlanItem[]): SectionPlanItem[] {
  return items;
}

const itemA: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-a' };
const itemB: SectionPlanItem = { sectionId: 'ui', providerId: 'provider-a' };
const itemC: SectionPlanItem = { sectionId: 'mcp', providerId: 'provider-b' };

/** 一个"远端与基线一致"的观测，用来让安全门放行。 */
function healthyRemote(): { status: 'ok'; manifest: ReturnType<typeof makeManifest> } {
  return { status: 'ok', manifest: makeManifest({ objects: 10 }) };
}

test('全成功 ⇒ PASS / completed，全部项进基线', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write']), makeProvider('provider-b', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'manual',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA, itemB, itemC),
  });

  assert.equal(result.verdict, 'PASS');
  assert.equal(result.phase, 'completed');
  assert.equal(result.baselineComplete, true);
  assert.deepEqual(result.notLanded, []);
  assert.deepEqual(
    result.baselineAdvance.map(planItemKey),
    [itemA, itemB, itemC].map(planItemKey),
  );
  assert.equal(result.retries.length, 0);
  assert.equal(executor.calls.length, 3);
});

test('R-08: 部分成功 ⇒ PARTIAL / partially_completed，成功项落地、失败项显式标记', async () => {
  const executor = makeExecutor(async (item) => {
    if (item.sectionId === 'ui') throw { status: 503, message: 'upstream down' };
    return { status: 'succeeded' };
  });
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write']), makeProvider('provider-b', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'local-change',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA, itemB, itemC),
  });

  assert.notEqual(result.verdict, 'PASS');
  assert.equal(result.verdict, 'PARTIAL');
  assert.equal(result.phase, 'partially_completed');
  assert.equal(result.baselineComplete, false);

  assert.deepEqual(result.landed.map(planItemKey), [itemA, itemC].map(planItemKey));
  assert.deepEqual(result.notLanded.map(planItemKey), [itemB].map(planItemKey));

  const failed = result.outcomes.filter((outcome) => outcome.status === 'failed');
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.failure?.class, 'transient');
  assert.equal(failed[0]?.failure?.retryable, true);
});

test('R-08: 未落地的项一律不得推进基线（漏记等于把没写上去的东西记成已同步）', async () => {
  const executor = makeExecutor(async (item) => {
    if (item.sectionId === 'ui') throw { status: 409, message: 'precondition failed' };
    return { status: 'succeeded' };
  });
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write']), makeProvider('provider-b', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'manual',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA, itemB, itemC),
  });

  const advanced = result.baselineAdvance.map(planItemKey);
  assert.ok(!advanced.includes(planItemKey(itemB)), '失败的 ui 分区不得进入基线推进清单');
  assert.ok(advanced.every((key) => result.landed.map(planItemKey).includes(key)), '基线只能包含已落地项');
  assert.equal(result.baselineComplete, false);
});

test('R-01: 远端对象骤降 ⇒ CONFLICT，且执行器一次都不许被调用', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'timer',
    baseline: makeManifest({ objects: 10 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 1 }) },
    plan: planOf(itemA),
  });

  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(result.phase, 'conflict');
  assert.equal(result.refusal?.risk, 'R-01');
  assert.equal(result.refusal?.code, 'remote-objects-collapsed');
  assert.equal(executor.calls.length, 0, '安全门拒绝后不得执行任何写操作');
  assert.deepEqual(result.landed, []);
  assert.equal(result.baselineComplete, false);
  assert.deepEqual(result.notLanded.map(planItemKey), [planItemKey(itemA)]);
});

test('R-01: 有基线时远端 manifest 消失 ⇒ CONFLICT，拒绝按空远端提交', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'startup',
    baseline: makeManifest({ objects: 10 }),
    remote: { status: 'missing' },
    plan: planOf(itemA),
  });

  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(result.refusal?.risk, 'R-01');
  assert.equal(result.refusal?.code, 'remote-vanished');
  assert.equal(executor.calls.length, 0);
});

test('R-02: 加密通道 sections 为空 ⇒ CONFLICT，执行器零调用', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'remote-change',
    baseline: makeManifest({ objects: 10, sections: 8 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 10, sections: 0, encrypted: true }) },
    encrypted: true,
    plan: planOf(itemA),
  });

  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(result.refusal?.risk, 'R-02');
  assert.equal(result.refusal?.code, 'encrypted-sections-empty');
  assert.equal(executor.calls.length, 0);
});

test('R-03: 远端 manifest 损坏 ⇒ CONFLICT，不得当「远端为空」继续推', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'timer',
    baseline: makeManifest({ objects: 10 }),
    remote: { status: 'corrupt', reason: 'bad json' },
    plan: planOf(itemA),
  });

  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(result.refusal?.risk, 'R-03');
  assert.equal(result.refusal?.code, 'remote-manifest-corrupt');
  assert.equal(executor.calls.length, 0);
});

test('R-06: provider 缺必需能力位 ⇒ 该项失败为 unsupported，不假装成功', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    // 只有 read，没有 write ⇒ push 不成立
    providers: [makeProvider('provider-a', ['read'])],
    executor,
  });

  const result = await group.run({
    trigger: 'local-change',
    direction: 'push',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA),
  });

  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.phase, 'failed');
  const outcome = result.outcomes[0];
  assert.equal(outcome?.status, 'failed');
  assert.equal(outcome?.failure?.class, 'unsupported');
  assert.equal(executor.calls.length, 0, '能力不够时不得调用执行器');
});

test('未配置的 provider ⇒ 显式失败并进 notLanded，不静默跳过', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'manual',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemC),
  });

  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.outcomes[0]?.failure?.class, 'unsupported');
  assert.deepEqual(result.notLanded.map(planItemKey), [planItemKey(itemC)]);
});

test('R-12: 同一 provider × section 一轮只执行一次（不出现两个写者）', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'manual',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA, itemA, itemA),
  });

  assert.equal(executor.calls.length, 1);
  assert.equal(result.outcomes.length, 1);
  assert.ok(result.diagnostics.some((line) => line.includes('duplicate execution unit ignored')));
});

test('可重试错误入队重试，不可重试错误不排期', async () => {
  const enqueued: Array<Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>> = [];
  const executor = makeExecutor(async (item) => {
    if (item.sectionId === 'settings') throw { status: 503, message: 'down' };
    throw { status: 403, message: 'forbidden' };
  });
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
    now: () => Date.parse('2026-12-02T00:00:00.000Z'),
    random: () => 0.5,
    retrySink: {
      async enqueue(task) {
        enqueued.push(task);
        return task;
      },
    },
  });

  const result = await group.run({
    trigger: 'local-change',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA, itemB),
  });

  assert.equal(result.verdict, 'FAIL');
  assert.equal(result.retries.length, 2);
  const transientRetry = result.retries.find((retry) => retry.failure.class === 'transient');
  const authRetry = result.retries.find((retry) => retry.failure.class === 'auth');
  assert.ok(transientRetry !== undefined);
  assert.ok(authRetry !== undefined);
  assert.equal(transientRetry.retryable, true);
  assert.equal(transientRetry.nextAttemptAt, '2026-12-02T00:00:01.000Z');
  assert.equal(authRetry.retryable, false);
  assert.equal(authRetry.nextAttemptAt, undefined);

  assert.equal(enqueued.length, 1, '只有可重试的那条进队列');
  assert.equal(enqueued[0]?.idempotencyKey, 'sync:group-a:provider-a:settings');
});

test('重试预算用尽后不再入队（dead 停在台账里等用户）', async () => {
  const enqueued: unknown[] = [];
  const executor = makeExecutor(async () => {
    throw { status: 500, message: 'still down' };
  });
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
    retrySink: {
      async enqueue(task) {
        enqueued.push(task);
        return task;
      },
    },
  });

  const result = await group.run({
    trigger: 'timer',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA),
    attempts: { [planItemKey(itemA)]: 7 },
  });

  const retry = result.retries[0];
  assert.equal(retry?.dead, true);
  assert.equal(retry?.attemptsAfterFailure, 8);
  assert.equal(enqueued.length, 0);
});

test('取消：剩余项标 skipped，已完成的项仍算落地，不吞掉成功部分', async () => {
  const controller = new AbortController();
  const executor: SectionExecutor = {
    async execute(item: SectionPlanItem): Promise<SectionExecution> {
      if (item.sectionId === 'settings') {
        controller.abort();
        return { status: 'succeeded' };
      }
      return { status: 'succeeded' };
    },
  };
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write']), makeProvider('provider-b', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'manual',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA, itemB, itemC),
    signal: controller.signal,
  });

  assert.equal(result.phase, 'cancelled');
  assert.equal(result.verdict, 'PARTIAL');
  assert.deepEqual(result.landed.map(planItemKey), [planItemKey(itemA)]);
  const skipped = result.outcomes.filter((outcome) => outcome.status === 'skipped');
  assert.equal(skipped.length, 2);
  assert.ok(skipped.every((outcome) => outcome.skipReason === 'cancelled'));
  assert.equal(result.baselineComplete, false);
});

test('执行器返回 skipped 时不进 landed（跳过不是成功）', async () => {
  const executor = makeExecutor(async () => ({ status: 'skipped', reason: 'not-opt-in' }));
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result = await group.run({
    trigger: 'manual',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA),
  });

  assert.equal(result.verdict, 'PASS', 'skipped 不是失败，整体不算失败');
  assert.deepEqual(result.landed, []);
  assert.equal(result.baselineComplete, false, '没有落地项就不能说基线完整');
});

test('执行器拿到的是本轮真实上下文（方向/触发源/group）', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-z',
    mode: 'mirror',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  await group.run({
    trigger: 'resume',
    direction: 'pull',
    baseline: makeManifest({ objects: 10 }),
    remote: healthyRemote(),
    plan: planOf(itemA),
  });

  const context = executor.contexts[0];
  assert.equal(context?.groupId, 'group-z');
  assert.equal(context?.mode, 'mirror');
  assert.equal(context?.direction, 'pull');
  assert.equal(context?.trigger, 'resume');
});

test('安全门拒绝时 phase 停在 conflict，不进入 committing', async () => {
  const executor = makeExecutor(succeed);
  const group = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [makeProvider('provider-a', ['read', 'write'])],
    executor,
  });

  const result: SyncRunResult = await group.run({
    trigger: 'timer',
    baseline: makeManifest({ objects: 10 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 0 }) },
    plan: planOf(itemA),
  });

  assert.equal(result.phase, 'conflict');
  assert.ok(result.refusal !== undefined);
  assert.ok(result.diagnostics.some((line) => line.includes('R-01')));
});
