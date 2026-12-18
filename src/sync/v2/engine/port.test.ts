/**
 * 端口数据面：任务/设备/差异/冲突/版本/撤销的委托与失败码。
 *
 * 重点不是「能返回数据」，而是**读不出必须能区分**：队列损坏不得退化成空列表，
 * 数据源缺失不得返回 `available:true` 配空数组，未知任务不得当成「没有任务」。
 * 断言全部打在原因码与副作用上，不打在提示文案上。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ContentHash, ObjectPath, SyncTask, UndoPlan } from '../contracts.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import { hashOf, makeManifest } from '../coordinator/test-fixtures.ts';
import { PersistentTaskQueue } from '../state/task-queue.ts';
import { SyncV2NotFoundError } from '../../../ui/sync-v2/availability.ts';
import type {
  SyncV2ConflictTriple,
  SyncV2DashboardCounts,
  SyncV2DiffEntry,
  SyncV2Device,
  SyncV2RestoreResult,
} from '../../../ui/sync-v2/read-models.ts';
import { SyncV2EngineError, createSyncV2Engine } from './port.ts';
import type { SyncV2DiffSource, SyncV2RemoteView, SyncV2TaskQueueSource } from './port.ts';
import { computeUndoPlanId } from '../view-types.ts';
import { SyncV2SourceError } from './sources.ts';

const HASH_A = hashOf(1);
const HASH_C = hashOf(3);

function allowView(overrides: Partial<SyncV2RemoteView> = {}): SyncV2RemoteView {
  const remote: RemoteObservation = { status: 'ok', manifest: makeManifest({ objects: 1 }) };
  return {
    baseline: makeManifest({ objects: 1 }),
    remote,
    encrypted: false,
    ...overrides,
  };
}

function diffSource(
  view: SyncV2RemoteView,
  entries: readonly SyncV2DiffEntry[],
): {
  calls: { observe: number; preview: number };
  handles: { observed: unknown[]; previewed: unknown[] };
  source: SyncV2DiffSource;
} {
  const calls = { observe: 0, preview: 0 };
  const handles = { observed: [] as unknown[], previewed: [] as unknown[] };
  let seq = 0;
  return {
    calls,
    handles,
    source: {
      async observe(groupId) {
        calls.observe += 1;
        seq += 1;
        const observation = {
          id: `port-test-handle-${seq}`,
          kind: 'diff-preview' as const,
          groupId,
          providerId: 'test',
          providerIdentity: 'test',
          observedAt: new Date(0).toISOString(),
          pin: { kind: 'provider-version' as const, version: 'test' },
          remote: view.remote,
          singleUse: true,
          baseline: view.baseline,
          encrypted: view.encrypted,
          ...(view.maxDropRatio === undefined ? {} : { maxDropRatio: view.maxDropRatio }),
        };
        handles.observed.push(observation);
        return observation;
      },
      async preview(handle) {
        calls.preview += 1;
        handles.previewed.push(handle);
        return entries;
      },
    },
  };
}

async function makeQueue(): Promise<{ dir: string; queue: PersistentTaskQueue }> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-engine-port-'));
  const queue = new PersistentTaskQueue({ dir, now: () => 1_800_000_000_000, random: () => 0 });
  return { dir, queue };
}

function draft(idempotencyKey: string, overrides: Partial<Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>> = {}) {
  return {
    kind: 'sync' as const,
    groupId: 'group-test',
    priority: 1 as const,
    idempotencyKey,
    payload: {},
    ...overrides,
  };
}

function engineError(error: unknown): SyncV2EngineError {
  assert.ok(error instanceof SyncV2EngineError, `expected SyncV2EngineError, got ${String(error)}`);
  return error;
}

test('listTasks delegates state filtering and never invents tasks', async () => {
  const { dir, queue } = await makeQueue();
  try {
    await queue.enqueue(draft('k1'));
    await queue.enqueue(draft('k2'));
    const engine = createSyncV2Engine({ queue });
    assert.equal((await engine.listTasks()).length, 2);
    assert.equal((await engine.listTasks({ state: 'queued' })).length, 2);
    assert.equal((await engine.listTasks({ state: 'running' })).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('getTask returns the real task and maps an unknown id to not-found', async () => {
  const { dir, queue } = await makeQueue();
  try {
    const created = await queue.enqueue(draft('k1'));
    const engine = createSyncV2Engine({ queue });
    const loaded = await engine.getTask(created.id);
    assert.equal(loaded.id, created.id);
    await assert.rejects(
      async () => await engine.getTask('missing-task'),
      (error: unknown) => error instanceof SyncV2NotFoundError,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('getTask falls back to list() when the queue exposes no get()', async () => {
  const { dir, queue } = await makeQueue();
  try {
    const created = await queue.enqueue(draft('k1'));
    const minimal: SyncV2TaskQueueSource = {
      list: async (filter) => await queue.list(filter),
      cancel: async (id) => await queue.cancel(id),
    };
    const engine = createSyncV2Engine({ queue: minimal });
    assert.equal((await engine.getTask(created.id)).id, created.id);
    await assert.rejects(
      async () => await engine.getTask('missing-task'),
      (error: unknown) => error instanceof SyncV2NotFoundError,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cancelTask cancels a queued task, is a no-op on terminals, and 404s unknown ids', async () => {
  const { dir, queue } = await makeQueue();
  try {
    const created = await queue.enqueue(draft('k1'));
    const engine = createSyncV2Engine({ queue });
    await engine.cancelTask(created.id);
    assert.equal((await engine.getTask(created.id)).state, 'cancelled');
    await engine.cancelTask(created.id);
    await assert.rejects(
      async () => await engine.cancelTask('missing-task'),
      (error: unknown) => error instanceof SyncV2NotFoundError,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('setPaused reports a structured code when the queue cannot pause', async () => {
  // 队列只实现 list/cancel，没有 setPaused 时端口必须给出结构化码，不能假装成功。
  const queue: SyncV2TaskQueueSource = {
    list: async () => [],
    cancel: async () => undefined,
  };
  const engine = createSyncV2Engine({ queue });
  const error = await engine.setPaused('task-1', true).then(
    () => null,
    (caught: unknown) => engineError(caught),
  );
  assert.ok(error !== null);
  assert.equal(error.code, 'task-pause-unsupported');
});

test('setPaused delegates to an extended queue and preserves not-found', async () => {
  const calls: Array<{ id: string; paused: boolean }> = [];
  const queue: SyncV2TaskQueueSource = {
    list: async () => [],
    cancel: async () => undefined,
    setPaused: async (id, paused) => {
      calls.push({ id, paused });
      if (id === 'missing') throw Object.assign(new Error('missing'), { code: 'task-not-found' });
    },
  };
  const engine = createSyncV2Engine({ queue });
  await engine.setPaused('task-1', true);
  assert.deepEqual(calls, [{ id: 'task-1', paused: true }]);
  await assert.rejects(
    async () => await engine.setPaused('missing', false),
    (error: unknown) => error instanceof SyncV2NotFoundError,
  );
});

test('dashboardCounts composes the five counts from the gated diff, queue and device source', async () => {
  const { dir, queue } = await makeQueue();
  try {
    // fail 只对 running 任务生效：先入队再 claim，才能造出 failed/dead 终态。
    const failed = await queue.enqueue(draft('k2'));
    assert.equal((await queue.claim())?.id, failed.id);
    await queue.fail(failed.id, { kind: 'io', message: 'io', retryable: false });
    const dead = await queue.enqueue(draft('k3'));
    assert.equal((await queue.claim())?.id, dead.id);
    await queue.fail(dead.id, { kind: 'io', message: 'io', retryable: false });
    await queue.enqueue(draft('k1'));
    const { source } = diffSource(allowView(), [
      { path: 'a.txt', class: 'local-only' },
      { path: 'b.txt', class: 'local-only' },
      { path: 'c.txt', class: 'remote-only' },
      { path: 'd.txt', class: 'conflict' },
      { path: 'e.txt', class: 'both' },
      { path: 'f.txt', class: 'new' },
    ]);
    const devices = {
      list: async (): Promise<readonly SyncV2Device[]> => [],
      activeCount: async () => 3,
    };
    const engine = createSyncV2Engine({ queue, diff: source, devices });
    const counts: SyncV2DashboardCounts = await engine.dashboardCounts();
    assert.deepEqual(counts, {
      localOnly: 2,
      remoteOnly: 1,
      conflicts: 1,
      failedTasks: 2,
      activeDevices: 3,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('dashboardCounts is all-or-nothing: a missing device source throws instead of a partial object', async () => {
  const { dir, queue } = await makeQueue();
  try {
    const { source } = diffSource(allowView(), []);
    const engine = createSyncV2Engine({ queue, diff: source });
    const error = await engine.dashboardCounts().then(
      () => null,
      (caught: unknown) => engineError(caught),
    );
    assert.ok(error !== null);
    assert.equal(error.code, 'capability-missing');
    assert.equal(error.detail, 'devices');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('dashboardCounts refuses on a cleared remote: no counts, preview never called', async () => {
  const { dir, queue } = await makeQueue();
  try {
    const view = allowView({ remote: { status: 'missing' } });
    const { calls, source } = diffSource(view, [{ path: 'a.txt', class: 'local-only' }]);
    const engine = createSyncV2Engine({ queue, diff: source, devices: { list: async () => [], activeCount: async () => 0 } });
    const error = await engine.dashboardCounts().then(
      () => null,
      (caught: unknown) => engineError(caught),
    );
    assert.ok(error !== null);
    assert.equal(error.code, 'remote-vanished');
    assert.equal(calls.observe, 1);
    assert.equal(calls.preview, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('previewDiff passes allowed entries through unchanged', async () => {
  const entries: SyncV2DiffEntry[] = [
    { path: 'a.txt', class: 'local-only' },
    { path: 'b.txt', class: 'remote-only' },
  ];
  const { source } = diffSource(allowView(), entries);
  const engine = createSyncV2Engine({ queue: { list: async () => [], cancel: async () => undefined }, diff: source });
  assert.deepEqual(await engine.previewDiff(null), entries);
});

test('previewDiff hands the same observation handle the safety gate saw to preview', async () => {
  const { source, handles } = diffSource(allowView(), [{ path: 'a.txt', class: 'local-only' }]);
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    diff: source,
  });
  await engine.previewDiff('group-handle');
  assert.equal(handles.observed.length, 1);
  assert.equal(handles.previewed.length, 1);
  assert.equal(handles.previewed[0], handles.observed[0], '安全门与 preview 必须消费同一 handle');
});

test('previewDiff refuses an object collapse above the 30% threshold without computing a diff', async () => {
  const view = allowView({
    baseline: makeManifest({ objects: 10 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 6 }) },
  });
  const { calls, source } = diffSource(view, [{ path: 'sections/o9.json', class: 'local-only' }]);
  const engine = createSyncV2Engine({ queue: { list: async () => [], cancel: async () => undefined }, diff: source });
  const error = await engine.previewDiff('group-test').then(
    () => null,
    (caught: unknown) => engineError(caught),
  );
  assert.ok(error !== null);
  assert.equal(error.code, 'remote-objects-collapsed');
  assert.equal(calls.preview, 0);
});

test('previewDiff reports a missing diff source as capability-missing', async () => {
  const engine = createSyncV2Engine({ queue: { list: async () => [], cancel: async () => undefined } });
  const error = await engine.previewDiff(null).then(
    () => null,
    (caught: unknown) => engineError(caught),
  );
  assert.ok(error !== null);
  assert.equal(error.code, 'capability-missing');
  assert.equal(error.detail, 'diff');
});

test('listDevices delegates and wraps a source failure with its own code', async () => {
  const devices: SyncV2Device[] = [
    { deviceId: 'device-a', deviceName: 'A', lastSeenAt: '2026-12-02T00:00:00.000Z', isCurrent: true },
  ];
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    devices: { list: async () => devices, activeCount: async () => 1 },
  });
  assert.deepEqual(await engine.listDevices(), devices);

  const failing = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    devices: {
      list: async () => {
        throw new Error('registry offline');
      },
      activeCount: async () => 0,
    },
  });
  const error = await failing.listDevices().then(
    () => null,
    (caught: unknown) => engineError(caught),
  );
  assert.ok(error !== null);
  assert.equal(error.code, 'device-source-failed');
});

test('conflictTriple returns a real triple and maps null to not-found', async () => {
  const triple: SyncV2ConflictTriple = {
    path: 'a.txt',
    reason: 'both-modified-same-region',
    ancestor: { hash: HASH_A, text: 'a' },
    local: { hash: hashOf(2), text: 'b' },
    remote: { hash: HASH_C, text: 'c' },
  };
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    conflicts: { get: async (path: ObjectPath) => (path === 'a.txt' ? triple : null) },
  });
  assert.deepEqual(await engine.conflictTriple('a.txt'), triple);
  await assert.rejects(
    async () => await engine.conflictTriple('missing.txt'),
    (error: unknown) => error instanceof SyncV2NotFoundError,
  );
});

test('planUndo returns the delegated plan and maps null to not-found', async () => {
  const plan: UndoPlan = { txId: 'tx-1', restores: [], deletions: [], skipped: [] };
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    undo: { plan: async (txId: string) => (txId === 'tx-1' ? plan : null) },
  });
  assert.deepEqual(await engine.planUndo('tx-1'), plan);
  await assert.rejects(
    async () => await engine.planUndo('tx-missing'),
    (error: unknown) => error instanceof SyncV2NotFoundError,
  );
});

test('restoreVersion resolves first, then restores exactly once', async () => {
  const restored: SyncV2RestoreResult = {
    path: 'a.txt',
    hash: HASH_A,
    action: 'restored',
        safetyCopy: { token: 'safety-1', createdAt: '2026-12-02T00:00:00.000Z', existed: true },
  };
  let resolveCalls = 0;
  let restoreCalls = 0;
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    versions: {
      resolve: async (_path: string, _hash: ContentHash) => {
        resolveCalls += 1;
        return true;
      },
      restore: async () => {
        restoreCalls += 1;
        return restored;
      },
    },
  });
  assert.deepEqual(await engine.restoreVersion('a.txt', HASH_A), restored);
  assert.equal(resolveCalls, 1);
  assert.equal(restoreCalls, 1);
});

test('restoreVersion 404s an unknown version before any write', async () => {
  let restoreCalls = 0;
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    versions: {
      resolve: async () => false,
      restore: async () => {
        restoreCalls += 1;
        throw new Error('must not be called');
      },
    },
  });
  await assert.rejects(
    async () => await engine.restoreVersion('a.txt', HASH_A),
    (error: unknown) => error instanceof SyncV2NotFoundError,
  );
  assert.equal(restoreCalls, 0);
});

test('restoreVersion aborts on a half write without retrying', async () => {
  let restoreCalls = 0;
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    versions: {
      resolve: async () => true,
      restore: async () => {
        restoreCalls += 1;
        // 模拟「写了半个字节就抛」：端口不得重试，也不得把半写当成功。
        throw Object.assign(new Error('ENOSPC after partial write'), { code: 'ENOSPC' });
      },
    },
  });
  const error = await engine.restoreVersion('a.txt', HASH_A).then(
    () => null,
    (caught: unknown) => engineError(caught),
  );
  assert.ok(error !== null);
  assert.equal(error.code, 'restore-aborted');
  assert.equal(restoreCalls, 1);
});

test('a corrupt task snapshot surfaces queue-corrupt, never an empty list', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-engine-port-'));
  try {
    await writeFile(join(dir, 'tasks.json'), '{ this is not json', 'utf8');
    const queue = new PersistentTaskQueue({ dir });
    const engine = createSyncV2Engine({ queue });
    const error = await engine.listTasks().then(
      () => null,
      (caught: unknown) => engineError(caught),
    );
    assert.ok(error !== null);
    assert.equal(error.code, 'queue-corrupt');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('runSync rejects a missing run key and an unknown group with structured codes', async () => {
  const engine = createSyncV2Engine({ queue: { list: async () => [], cancel: async () => undefined } });
  const missingKey = await engine
    .runSync({ groupId: 'group-test', runKey: '', trigger: 'manual', baseline: null, remote: { status: 'missing' }, plan: [] })
    .then(() => null, (caught: unknown) => engineError(caught));
  assert.ok(missingKey !== null);
  assert.equal(missingKey.code, 'run-key-missing');

  const unknownGroup = await engine
    .runSync({ groupId: 'group-test', runKey: 'run-1', trigger: 'manual', baseline: null, remote: { status: 'missing' }, plan: [] })
    .then(() => null, (caught: unknown) => engineError(caught));
  assert.ok(unknownGroup !== null);
  assert.equal(unknownGroup.code, 'run-unknown-group');
});

test('BUG-23a：applyUndo 必须把 expectedCurrentHash 前置条件传给 versions.restore', async () => {
  const seenExpected: Array<{ readonly current: string | null } | undefined> = [];
  const targetBytes = new TextEncoder().encode('before-undo-bytes');
  const plan = {
    txId: 'tx-precond',
    restores: [{ path: 'a.txt', expectedCurrentHash: HASH_A, bytes: targetBytes }],
    deletions: [],
    skipped: [],
  };
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    undo: { plan: async () => plan },
    versions: {
      resolve: async () => true,
      restore: async (_path, _hash, expected) => {
        seenExpected.push(expected);
        throw new SyncV2SourceError('version-precondition-failed', 'a.txt changed');
      },
    },
  });
  const result = await engine.applyUndo!('tx-precond', computeUndoPlanId(plan));
  assert.deepEqual(seenExpected, [{ current: HASH_A }], 'applyUndo 必须把 expectedCurrentHash 透传给 versions.restore');
  assert.equal(result.restored.length, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0]?.path, 'a.txt');
});

test('BUG-23b：restoreVersion 透传 expected 前置条件并将 version-precondition-failed 翻成 restore-precondition-failed', async () => {
  let received: { readonly current: string | null } | undefined;
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    versions: {
      resolve: async () => true,
      restore: async (_path, _hash, expected) => {
        received = expected;
        throw new SyncV2SourceError('version-precondition-failed', 'a.txt expected absent');
      },
    },
  });
  const err = await engine.restoreVersion('a.txt', HASH_A, { current: null }).then(
    () => null,
    (caught: unknown) => engineError(caught),
  );
  assert.deepEqual(received, { current: null });
  assert.ok(err !== null);
  assert.equal(err.code, 'restore-precondition-failed');
});

test('resolveConflict 包装失败时保留底层安全失败码，不把路径/整句塞进 detail', async () => {
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    resolveConflict: async () => {
      throw new SyncV2SourceError('restore-write-failed', 'json section object cannot be deleted: C:\\secret\\settings.json');
    },
  });
  const err = await engine
    .resolveConflict!({ path: 'settings/a.json', choice: 'delete', planId: 'conflict-1' })
    .then(() => null, (caught: unknown) => engineError(caught));
  assert.ok(err !== null);
  assert.equal(err.code, 'conflict-source-failed');
  assert.equal(err.detail, 'resolve: restore-write-failed', '底层码是比自由文本更精确且安全的 detail');
  assert.doesNotMatch(err.message, /secret/);
});
