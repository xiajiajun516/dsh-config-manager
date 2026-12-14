/**
 * RunRegistry 的运行中心扩展（2026-09）单测：pendingDecision + listRecent。
 *
 * 为什么单独立文件：这两项服务的都是「用户能看见/能终止正在跑的 run」这条链路 ——
 *  - pendingDecision：终止请求已到达、run 停在安全点等人选择（UI 据此弹决策框）；
 *  - listRecent：运行中心一次拿全 running + 刚结束的 run（终态受 retentionMs 约束）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { RunRegistry, appendCurrentOperationLog, currentOperationRunId, isBackgroundAutosyncRun, isIdleAutosyncRun, isLocalChangeAutosyncRun, trackOperation, updateCurrentOperation } from './run-registry.ts';
import { failureOfOkResult, runTrackedMutation } from './env-lock-lifecycle.ts';
import { EnvironmentLockUnavailableError } from '../utils/env-lock.ts';
import type { MutationLockContext, MutationLockPort, MutationLockToken } from '../utils/env-lock.ts';

test('pendingDecision：登记后可见，终态 run 上的晚到写入被忽略', () => {
  const runs = new RunRegistry({ now: () => 1000 });
  const run = runs.register('import');
  assert.equal(run.pendingDecision, null, '登记时必须是 null（不是 undefined）');
  assert.equal(runs.setPendingDecision(run.runId, 'cancel')?.pendingDecision, 'cancel');
  assert.equal(runs.get(run.runId)?.pendingDecision, 'cancel');
  assert.equal(runs.setPendingDecision(run.runId, null)?.pendingDecision, null, '决策完成后必须能清掉');
  runs.finish(run.runId, { ok: true });
  assert.equal(runs.setPendingDecision(run.runId, 'cancel')?.pendingDecision, null, '终态后不得再挂起决策');
});

test('pendingDecision：未知 runId 返回 undefined（不伪造状态）', () => {
  const runs = new RunRegistry();
  assert.equal(runs.setPendingDecision('deadbeef', 'cancel'), undefined);
});

test('pendingDecision 不进入 update 的白名单（进度更新不得清掉待决策态）', () => {
  const runs = new RunRegistry();
  const run = runs.register('import');
  runs.setPendingDecision(run.runId, 'cancel');
  runs.update(run.runId, { detail: '正在等待选择' });
  assert.equal(runs.get(run.runId)?.pendingDecision, 'cancel');
});

test('listRecent：含 running 与终态，按 updatedAt 倒序，支持 limit', () => {
  let now = 100;
  const runs = new RunRegistry({ now: () => now });
  const a = runs.register('export');
  now = 200;
  const b = runs.register('import');
  now = 300;
  runs.finish(a.runId, { zipPath: 'x' });
  const recent = runs.listRecent();
  assert.deepEqual(recent.map((r) => r.runId), [a.runId, b.runId], '最新更新在前');
  assert.equal(runs.listRecent(1).length, 1);
  assert.equal(runs.listActive().length, 1, 'listActive 仍只回 running（语义未变）');
});

test('listRecent：终态超过保留期后被清理（不是持久审计）', () => {
  let now = 0;
  const runs = new RunRegistry({ now: () => now, retentionMs: 1000 });
  const run = runs.register('import');
  runs.finish(run.runId, {});
  assert.equal(runs.listRecent().length, 1);
  now = 5000;
  assert.equal(runs.listRecent().length, 0, '超过 retentionMs 的终态 run 必须被惰性清理');
});
test('requestCancel：记录首个请求时刻（重复请求不刷新，界面显示的是真实等待时长）', () => {
  let now = 1_000;
  const runs = new RunRegistry({ now: () => now });
  const run = runs.register('import');
  assert.equal(run.cancelRequestedAt, null, '登记时必须显式 null（不是 undefined）');
  assert.equal(runs.requestCancel(run.runId)?.cancelRequestedAt, 1_000);
  now = 9_000;
  assert.equal(runs.requestCancel(run.runId)?.cancelRequestedAt, 1_000, '重复请求不得把等待计时清零');
  runs.finish(run.runId, {});
  assert.equal(runs.requestCancel(run.runId)?.cancelRequestedAt, 1_000, '终态后的晚到请求被忽略');
  assert.equal(runs.requestCancel('nope'), undefined, '未知 runId 返回 undefined（不伪造状态）');
});

/**
 * 2026-11-09：空转的自动同步轮次不进运行中心。
 *
 * 现场：realtime 开着时每 60s 一轮远端探测，每轮都 register('autosync') → 运行中心每分钟一张
 * 「自动同步 · 已完成」卡片（与迁移历史同一种噪音）。判据只认调度器写入的 result.idle，
 * 不在 UI 猜 skipReason；running 与真干活的轮次必须照常显示。
 */
test('isIdleAutosyncRun：只认 result.idle（running / 其它 kind / 无 result 一律不算）', () => {
  const runs = new RunRegistry({ now: () => 1000 });
  const idle = runs.register('autosync');
  runs.finish(idle.runId, { kind: 'autosync', idle: true });
  assert.equal(isIdleAutosyncRun(runs.get(idle.runId)!), true);

  const real = runs.register('autosync');
  runs.finish(real.runId, { kind: 'autosync' });
  assert.equal(isIdleAutosyncRun(runs.get(real.runId)!), false, '真推/真拉的轮次必须留卡片');

  const running = runs.register('autosync');
  assert.equal(isIdleAutosyncRun(runs.get(running.runId)!), false, '进行中的轮次不得被过滤（否则看不到在跑的任务）');

  const other = runs.register('import');
  runs.finish(other.runId, { idle: true });
  assert.equal(isIdleAutosyncRun(runs.get(other.runId)!), false, '标志只对 autosync 生效');
});

/**
 * 2026-12-14 用户要求：「本地改动即时同步」触发的自动同步轮次不进运行中心、也不进底部状态栏。
 *
 * 现场：开了「本地改动即时同步」后，每存一次配置就有 `local-change` 轮 —— 运行中心每分钟一张
 * 「自动同步」卡片，底部状态栏每分钟闪一次「同步执行」。判据只认调度器写入的 result.trigger；
 * 定时兜底 / 远端轮询 / 手动轮次必须照常显示（它们解释「刚才发生了什么」）。
 */
test('isLocalChangeAutosyncRun / isBackgroundAutosyncRun：后台轮次（含运行中）一律不展示', () => {
  const runs = new RunRegistry({ now: () => 1000 });

  // 关键回归：**运行中**的即时同步轮也必须被认出来（旧实现只在收尾写标记，跑到一半的那几秒照样露脸）
  const runningLocalChange = runs.register('autosync', { trigger: 'local-change' });
  assert.equal(isLocalChangeAutosyncRun(runs.get(runningLocalChange.runId)!), true, '登记时就要带标记');
  assert.equal(isBackgroundAutosyncRun(runs.get(runningLocalChange.runId)!), true, '运行中的即时同步轮不得展示');
  runs.finish(runningLocalChange.runId, { kind: 'autosync', idle: true });
  assert.equal(isBackgroundAutosyncRun(runs.get(runningLocalChange.runId)!), true);

  const poll = runs.register('autosync', { trigger: 'remote-poll' });
  assert.equal(isBackgroundAutosyncRun(runs.get(poll.runId)!), true, '远端轮询轮同样是后台行为');
  runs.finish(poll.runId, { kind: 'autosync' });
  assert.equal(isBackgroundAutosyncRun(runs.get(poll.runId)!), true);

  const manual = runs.register('autosync', { trigger: 'manual' });
  assert.equal(isBackgroundAutosyncRun(runs.get(manual.runId)!), false, '用户手动跑的一轮必须看得见');
  runs.finish(manual.runId, { kind: 'autosync' });
  assert.equal(isBackgroundAutosyncRun(runs.get(manual.runId)!), false);

  const retry = runs.register('autosync', { trigger: 'unlanded-retry' });
  assert.equal(isBackgroundAutosyncRun(runs.get(retry.runId)!), false, '手动重试未落地必须看得见');
  runs.finish(retry.runId, { kind: 'autosync', idle: true });
  assert.equal(isBackgroundAutosyncRun(runs.get(retry.runId)!), true, '没有实际动作的轮次仍旧按空转隐藏');

  const sub = runs.register('import', { trigger: 'local-change' });
  assert.equal(isLocalChangeAutosyncRun(runs.get(sub.runId)!), false, '标志只对 autosync 生效');
});

function makeFakeLock(mode: 'free' | 'locked' = 'free'): {
  port: MutationLockPort;
  releaseCount: number;
  activeToken: MutationLockToken | null;
} {
  const state = {
    releaseCount: 0,
    activeToken: null as MutationLockToken | null,
    port: {
      async acquire(opts: { op: string; parentContext?: MutationLockContext }) {
        if (mode === 'locked' || state.activeToken !== null) {
          return { state: 'LOCKED' as const, token: null, detail: 'held' };
        }
        const token: MutationLockToken = {
          tokenId: `tok-${opts.op}`,
          managerId: 'mgr-1',
          instanceId: 'inst-1',
          acquiredAt: Date.now(),
        };
        state.activeToken = token;
        return { state: 'ACQUIRED' as const, token };
      },
      validate(token: unknown): token is MutationLockToken {
        return state.activeToken !== null && token === state.activeToken;
      },
      async release(token: MutationLockToken) {
        if (state.activeToken === token) {
          state.activeToken = null;
          state.releaseCount += 1;
        }
      },
    } satisfies MutationLockPort,
  };
  return state;
}

test('RunRegistry.register(operation)：保留 op 且不做同 kind 防重', () => {
  const runs = new RunRegistry();
  const a = runs.register('operation', { op: 'sync-push' });
  const b = runs.register('operation', { op: 'profile-delete' });
  assert.equal(a.kind, 'operation');
  assert.equal(a.op, 'sync-push');
  assert.equal(b.op, 'profile-delete');
  assert.equal(runs.listActive().length, 2);
});

test('trackOperation：成功记 done，抛错只记错误类名并原样 rethrow', async () => {
  const runs = new RunRegistry();
  let seenActiveOp: string | undefined;
  let seenRunId: string | undefined;
  const ok = await trackOperation(runs, 'sync-push', async () => {
    seenActiveOp = runs.listActive()[0]?.op;
    seenRunId = currentOperationRunId();
    updateCurrentOperation(runs, { item: 2, itemTotal: 5, detail: 'settings' });
    appendCurrentOperationLog(runs, '✓ settings/a.json');
    return 42;
  });
  assert.equal(ok, 42);
  assert.equal(seenActiveOp, 'sync-push', '执行中必须在 listActive 可见');
  assert.ok(seenRunId !== undefined, 'trackOperation 内必须能读到当前 runId');
  assert.equal(currentOperationRunId(), undefined, '退出 trackOperation 后不得残留 runId');
  const finished = runs.listRecent()[0];
  assert.equal(finished?.status, 'done');
  assert.equal(finished?.item, 2);
  assert.equal(finished?.itemTotal, 5);
  assert.equal(finished?.detail, 'settings');
  assert.deepEqual(finished?.log, ['✓ settings/a.json']);
  // 在 trackOperation 外调用 updateCurrentOperation / appendCurrentOperationLog 必须安全无副作用
  updateCurrentOperation(runs, { item: 99, itemTotal: 99 });
  appendCurrentOperationLog(runs, 'outside');
  assert.equal(runs.listRecent()[0]?.item, 2);
  assert.deepEqual(runs.listRecent()[0]?.log, ['✓ settings/a.json']);

  await assert.rejects(
    () => trackOperation(runs, 'profile-delete', async () => {
      throw new TypeError('C:/Users/secret/path failed');
    }),
    /C:\/Users\/secret\/path failed/,
  );
  const failed = runs.listRecent().find((r) => r.op === 'profile-delete');
  assert.equal(failed?.status, 'failed');
  assert.equal(failed?.error, 'TypeError', '不得把可能含路径的 error.message 落进 RunState');
});

test('trackOperation：failureOf 返回非 null 时记 failed；runs 缺省时直通', async () => {
  const runs = new RunRegistry();
  const res = await trackOperation(
    runs,
    'rollback-rewind',
    async () => ({ ok: false, code: 'session-active' }),
    failureOfOkResult,
  );
  assert.equal(res.ok, false);
  const latest = runs.listRecent()[0];
  assert.equal(latest?.status, 'failed');
  assert.equal(latest?.error, 'session-active');

  const passthrough = await trackOperation(undefined, 'sync-push', async () => 'ok');
  assert.equal(passthrough, 'ok');
});

test('runTrackedMutation：被锁挡住时不留卡片；拿到锁后在运行中可见且嵌套复用不重复登记', async () => {
  const runs = new RunRegistry();
  const blockedLock = makeFakeLock('locked');
  await assert.rejects(
    () => runTrackedMutation(runs, blockedLock.port, { op: 'sync-push' }, async () => 'never'),
    EnvironmentLockUnavailableError,
  );
  assert.equal(runs.listRecent().length, 0, '未拿到锁的被拒请求不得留下任何 run 卡片');

  const freeLock = makeFakeLock('free');
  let nestedCountDuringRun = -1;
  await runTrackedMutation(runs, freeLock.port, { op: 'sync-apply' }, async (ctx) => {
    assert.ok(ctx !== null);
    await runTrackedMutation(runs, freeLock.port, { op: 'nested-op', parentContext: ctx }, async () => {
      nestedCountDuringRun = runs.listActive().length;
    });
  });
  assert.equal(nestedCountDuringRun, 1, '复用父 token 的嵌套调用不得重复登记第二张卡片');
  assert.equal(runs.listRecent().length, 1);
  assert.equal(runs.listRecent()[0]?.op, 'sync-apply');
  assert.equal(runs.listRecent()[0]?.status, 'done');
  assert.equal(freeLock.releaseCount, 1);
});

test('failureOfOkResult：只认显式 ok===false', () => {
  assert.equal(failureOfOkResult({ ok: true }), null);
  assert.equal(failureOfOkResult(null), null);
  assert.equal(failureOfOkResult('plain'), null);
  assert.equal(failureOfOkResult({ ok: false }), 'not-ok');
  assert.equal(failureOfOkResult({ ok: false, code: 'plan-changed' }), 'plan-changed');
});
