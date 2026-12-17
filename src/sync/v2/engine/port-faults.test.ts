/**
 * 端口故障注入与一致性夹具（WS-H）。
 *
 * 断言口径：
 * - 安全门拒绝时**执行器零调用**（不是"调了再回滚"），拒绝码逐字对位 safety-gate；
 * - 半写失败不进基线、不冒充整体成功（R-08）；
 * - 同一 run 并发重复触发只执行一次（R-12）；
 * - 1 万对象差异只测端口委托/计数的线性开销；机器无关的耗时承诺不在本文件承诺。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import type { ManifestV2 } from '../contracts.ts';
import { createSyncGroup } from '../coordinator/sync-group.ts';
import type { SectionExecution, SectionExecutor, SyncRunResult } from '../coordinator/sync-group.ts';
import type { SectionPlanItem } from '../coordinator/types.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import { makeManifest, makeProvider } from '../coordinator/test-fixtures.ts';
import type { SyncV2DiffEntry } from '../../../ui/sync-v2/read-models.ts';
import { createSyncV2Engine } from './port.ts';
import type { SyncV2DiffSource, SyncV2RunRequest } from './port.ts';

let diffHandleSeq = 0;

function emptyDiffSource(view: {
  baseline: ManifestV2 | null;
  remote: RemoteObservation;
  encrypted: boolean;
}): SyncV2DiffSource {
  return {
    observe: async (groupId) => ({
      id: `port-fault-handle-${(diffHandleSeq += 1)}`,
      kind: 'diff-preview',
      groupId,
      providerId: 'test',
      providerIdentity: 'test',
      observedAt: new Date(0).toISOString(),
      pin: { kind: 'provider-version', version: 'test' },
      remote: view.remote,
      singleUse: true,
      baseline: view.baseline,
      encrypted: view.encrypted,
    }),
    preview: async () => [],
  };
}

interface CountingExecutor extends SectionExecutor {
  readonly calls: SectionPlanItem[];
}

function countingExecutor(onExecute?: (item: SectionPlanItem) => SectionExecution | Promise<SectionExecution>): CountingExecutor {
  const calls: SectionPlanItem[] = [];
  return {
    calls,
    async execute(item) {
      calls.push({ sectionId: item.sectionId, providerId: item.providerId });
      if (onExecute !== undefined) return await onExecute(item);
      return { status: 'succeeded' };
    },
  };
}

function engineWithGroup(
  executor: SectionExecutor,
  diff: SyncV2DiffSource,
): ReturnType<typeof createSyncV2Engine> {
  const group = createSyncGroup({
    groupId: 'group-fault',
    mode: 'independent',
    providers: [makeProvider('local', ['list', 'read', 'write', 'delete'])],
    executor,
    now: () => 1_800_000_000_000,
    random: () => 0.5,
  });
  return createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    diff,
    devices: { list: async () => [], activeCount: async () => 1 },
    groups: (groupId) => (groupId === 'group-fault' ? group : undefined),
  });
}

const PLAN: readonly SectionPlanItem[] = [
  { sectionId: 'sessions', providerId: 'local' },
  { sectionId: 'settings', providerId: 'local' },
];

function runRequest(overrides: Partial<SyncV2RunRequest> = {}): SyncV2RunRequest {
  return {
    groupId: 'group-fault',
    runKey: 'run-1',
    trigger: 'manual',
    baseline: makeManifest({ objects: 1, sections: 1 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 1, sections: 1 }) },
    plan: PLAN,
    ...overrides,
  };
}

function refusalCode(result: SyncRunResult): string | null {
  return result.refusal === undefined ? null : result.refusal.code;
}

test('fault: a cleared remote refuses before any executor call', async () => {
  const executor = countingExecutor();
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({
      baseline: makeManifest({ objects: 1, sections: 1 }),
      remote: { status: 'missing' },
      encrypted: false,
    }),
  );
  const result = await engine.runSync(runRequest({ remote: { status: 'missing' } }));
  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(refusalCode(result), 'remote-vanished');
  assert.equal(executor.calls.length, 0);
  assert.equal(result.outcomes.length, 0);
  assert.equal(result.baselineComplete, false);
});

test('fault: a >30% object collapse refuses before any executor call', async () => {
  const executor = countingExecutor();
  const before = makeManifest({ objects: 10, sections: 8 });
  const after = makeManifest({ objects: 6, sections: 8 });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: before, remote: { status: 'ok', manifest: after }, encrypted: false }),
  );
  const result = await engine.runSync(runRequest({ baseline: before, remote: { status: 'ok', manifest: after } }));
  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(refusalCode(result), 'remote-objects-collapsed');
  assert.equal(executor.calls.length, 0);
});

test('fault: an encrypted channel with empty sections refuses', async () => {
  const executor = countingExecutor();
  const empty = makeManifest({ objects: 0, sections: 0 });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'ok', manifest: empty }, encrypted: true }),
  );
  const result = await engine.runSync(
    runRequest({ baseline: null, encrypted: true, remote: { status: 'ok', manifest: empty } }),
  );
  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(refusalCode(result), 'encrypted-sections-empty');
  assert.equal(executor.calls.length, 0);
});

test('fault: an encrypted channel with a plaintext section refuses', async () => {
  const executor = countingExecutor();
  const plain = makeManifest({ objects: 0, sections: 1, encrypted: false });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'ok', manifest: plain }, encrypted: true }),
  );
  const result = await engine.runSync(
    runRequest({ baseline: null, encrypted: true, remote: { status: 'ok', manifest: plain } }),
  );
  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(refusalCode(result), 'encrypted-section-not-marked');
  assert.equal(executor.calls.length, 0);
});

test('fault: a corrupt remote manifest refuses and never degrades to empty', async () => {
  const executor = countingExecutor();
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'corrupt', reason: 'bad-json' }, encrypted: false }),
  );
  const result = await engine.runSync(
    runRequest({ baseline: null, remote: { status: 'corrupt', reason: 'bad-json' } }),
  );
  assert.equal(result.verdict, 'CONFLICT');
  assert.equal(refusalCode(result), 'remote-manifest-corrupt');
  assert.equal(executor.calls.length, 0);
});

test('fault: a half write marks the item failed and never advances the full baseline', async () => {
  const executor = countingExecutor((item) => {
    if (item.sectionId === 'settings') throw Object.assign(new Error('ENOSPC after partial write'), { code: 'ENOSPC' });
    return { status: 'succeeded' };
  });
  const empty = makeManifest({ objects: 0, sections: 0 });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'ok', manifest: empty }, encrypted: false }),
  );
  const result = await engine.runSync(runRequest({ baseline: null, remote: { status: 'ok', manifest: empty } }));
  assert.equal(result.verdict, 'PARTIAL');
  assert.equal(result.baselineComplete, false);
  assert.equal(result.landed.length, 1);
  assert.equal(result.notLanded.length, 1);
  assert.equal(result.baselineAdvance.length, 1);
  assert.equal(result.baselineAdvance[0]?.sectionId, 'sessions');
  assert.equal(result.retries.length, 1);
  assert.equal(executor.calls.length, 2);
});

test('R-12: duplicate plan items execute once within a run', async () => {
  const executor = countingExecutor();
  const empty = makeManifest({ objects: 0, sections: 0 });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'ok', manifest: empty }, encrypted: false }),
  );
  const first = PLAN[0] as SectionPlanItem;
  const result = await engine.runSync(
    runRequest({
      baseline: null,
      remote: { status: 'ok', manifest: empty },
      plan: [first, first],
    }),
  );
  assert.equal(result.verdict, 'PASS');
  assert.equal(executor.calls.length, 1);
  assert.equal(result.landed.length, 1);
});

test('R-12: concurrent duplicate run keys share one execution', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const executor = countingExecutor(async () => {
    await gate;
    return { status: 'succeeded' };
  });
  const empty = makeManifest({ objects: 0, sections: 0 });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'ok', manifest: empty }, encrypted: false }),
  );
  const request = runRequest({ baseline: null, remote: { status: 'ok', manifest: empty } });
  const first = engine.runSync(request);
  const second = engine.runSync(request);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(executor.calls.length, 2, 'two distinct sections, one pass');
  assert.equal(a, b);
});

test('R-12: the in-flight guard releases after completion so an explicit re-run still works', async () => {
  const executor = countingExecutor();
  const empty = makeManifest({ objects: 0, sections: 0 });
  const engine = engineWithGroup(
    executor,
    emptyDiffSource({ baseline: null, remote: { status: 'ok', manifest: empty }, encrypted: false }),
  );
  const request = runRequest({ baseline: null, remote: { status: 'ok', manifest: empty } });
  await engine.runSync(request);
  await engine.runSync(request);
  assert.equal(executor.calls.length, 4);
});

test('performance: previewDiff keeps 10k entries linear and bounded', async (t) => {
  const entries: SyncV2DiffEntry[] = [];
  for (let index = 0; index < 10_000; index += 1) {
    entries.push({ path: `dir/f${index}.txt`, class: index % 3 === 0 ? 'local-only' : 'both' });
  }
  const empty = makeManifest({ objects: 0, sections: 0 });
  const perfHandle = {
    id: 'port-fault-perf-handle',
    kind: 'diff-preview' as const,
    groupId: null,
    providerId: 'test',
    providerIdentity: 'test',
    observedAt: new Date(0).toISOString(),
    pin: { kind: 'provider-version' as const, version: 'test' },
    remote: { status: 'ok' as const, manifest: empty },
    singleUse: true,
    baseline: null,
    encrypted: false,
  };
  const engine = engineWithGroup(countingExecutor(), {
    observe: async () => perfHandle,
    preview: async () => entries,
  });
  const started = performance.now();
  const result = await engine.previewDiff(null);
  const elapsedMs = performance.now() - started;
  t.diagnostic(`previewDiff(10k)=${elapsedMs.toFixed(2)}ms`);
  assert.equal(result.length, 10_000);
  // 只钉「不得退化成平方级」：5s 对 1 万条纯搬运是极宽的上限，机器相关绝对值不作承诺。
  assert.ok(elapsedMs < 5_000, `previewDiff(10k) took ${elapsedMs.toFixed(2)}ms`);
});
