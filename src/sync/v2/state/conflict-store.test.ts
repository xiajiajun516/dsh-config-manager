import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { hashBytes } from '../core/handlers/conflict.ts';
import type { ConflictResolutionIntent } from '../repair-contracts.ts';
import {
  CONFLICTS_SCHEMA,
  CONFLICTS_SCHEMA_V1,
  CONFLICTS_V1_BACKUP_FILE_NAME,
  createSyncV2ConflictStore,
  SyncV2ConflictStoreError,
} from './conflict-store.ts';
import type { StoredConflictRecord } from './conflict-store.ts';

const h = (s: string) => hashBytes(new TextEncoder().encode(s));

test('conflict-store: 空目录返回 null/[]；record → get/list → resolve 完整闭环', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    assert.equal(await store.get('skills/a.md'), null);
    assert.deepEqual(await store.list(), []);

    await store.record({
      path: 'skills/b.md',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-12T10:00:00.000Z',
      ancestor: { hash: h('base'), modifiedAt: null },
      local: { hash: h('local'), modifiedAt: null },
      remote: { hash: null, modifiedAt: null },
    });
    await store.record({
      path: 'config/settings.json',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-12T10:00:01.000Z',
      local: { hash: h('l2'), modifiedAt: null },
      remote: { hash: h('r2'), modifiedAt: null },
    });

    const listed = await store.list();
    assert.deepEqual(listed.map((c) => c.path), ['config/settings.json', 'skills/b.md']);
    const one = await store.get('skills/b.md');
    assert.equal(one?.reason, 'delete-vs-modify');
    assert.equal(one?.remote?.hash, null);

    await store.resolve('skills/b.md');
    assert.equal(await store.get('skills/b.md'), null);
    assert.equal((await store.list()).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conflict-store: 文件损坏或 schema 不符必须抛 SyncV2ConflictStoreError（R-03）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-'));
  try {
    await mkdir(join(dir, 'v2'), { recursive: true });
    await writeFile(join(dir, 'v2', 'conflicts.json'), '{not-json', 'utf8');
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await assert.rejects(
      () => store.get('skills/a.md'),
      (err: unknown) => err instanceof SyncV2ConflictStoreError && err.code === 'conflicts-corrupt',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function openRecord(overrides: Partial<StoredConflictRecord> = {}): StoredConflictRecord {
  return {
    path: 'skills/a.md',
    reason: 'both-modified-same-region',
    detectedAt: '2026-12-13T00:00:00.000Z',
    ancestor: { hash: h('base'), modifiedAt: null },
    local: { hash: h('local'), modifiedAt: null },
    remote: { hash: h('remote'), modifiedAt: null },
    ...overrides,
  };
}

function intentOf(
  record: {
    readonly path: string;
    readonly reason: StoredConflictRecord['reason'];
    readonly ancestor?: StoredConflictRecord['ancestor'];
    readonly local?: StoredConflictRecord['local'];
    readonly remote?: StoredConflictRecord['remote'];
  },
  planId: string,
  choice: ConflictResolutionIntent['choice'],
): ConflictResolutionIntent {
  return {
    choice,
    planId,
    conflictId: planId,
    recordedTriple: {
      reason: record.reason,
      ancestor: record.ancestor,
      local: record.local,
      remote: record.remote,
    },
    requestedAt: '2026-12-13T00:01:00.000Z',
  };
}

test('conflict-store v2：record → setPending → 幂等/supersede 转移全部在写门内一致', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-v2-'));
  try {
    const store = createSyncV2ConflictStore({
      syncDir: dir,
      now: () => Date.parse('2026-12-13T00:05:00.000Z'),
    });
    const first = openRecord();
    const recorded = await store.record(first);
    assert.equal(recorded.schemaVersion, 2);
    assert.equal(recorded.state, 'open');
    assert.match(recorded.conflictId, /^conflict-[0-9a-f]{16}$/);

    // 旧 planId 不匹配 → 不写 intent
    const stale = await store.setPending('skills/a.md', intentOf(first, 'conflict-0000000000000000', 'keep-local'), {
      planId: 'conflict-0000000000000000',
    });
    assert.equal(stale.kind, 'plan-changed');
    const wrongPlan = await store.setPending(
      'skills/a.md',
      intentOf(first, 'conflict-0000000000000000', 'keep-local'),
      { planId: recorded.conflictId },
    );
    assert.equal(wrongPlan.kind, 'plan-changed');
    assert.equal((await store.get('skills/a.md'))?.state, 'open');

    const pending = await store.setPending('skills/a.md', intentOf(first, recorded.conflictId, 'keep-local'), {
      planId: recorded.conflictId,
    });
    assert.equal(pending.kind, 'ok');
    if (pending.kind !== 'ok') return;
    assert.equal(pending.record.state, 'resolved-pending');
    assert.equal(pending.record.intent?.choice, 'keep-local');

    // 同三元组再次检测：保留 pending 与 intent，只刷新 detectedAt
    const same = await store.record(openRecord({ detectedAt: '2026-12-13T00:06:00.000Z' }));
    assert.equal(same.state, 'resolved-pending');
    assert.equal(same.intent?.choice, 'keep-local');
    assert.equal(same.detectedAt, '2026-12-13T00:06:00.000Z');

    // pending 期间换 choice：supersede 旧意图后保持 pending
    const changed = await store.setPending('skills/a.md', intentOf(first, recorded.conflictId, 'delete'), {
      planId: recorded.conflictId,
    });
    assert.equal(changed.kind, 'ok');
    if (changed.kind !== 'ok') return;
    assert.equal(changed.record.intent?.choice, 'delete');
    assert.equal(changed.record.superseded?.choice, 'keep-local');
    assert.equal(changed.record.superseded?.planId, recorded.conflictId);

    // 三元组变化时由执行器上报：旧 intent 记 superseded 后以新三元组重开 open（不继承 intent）
    const newTriple = openRecord({ remote: { hash: h('remote-new'), modifiedAt: null } });
    const reopened = await store.record(newTriple);
    assert.equal(reopened.state, 'open');
    assert.equal(reopened.intent, undefined);
    assert.equal(reopened.remote?.hash, h('remote-new'));
    assert.equal(reopened.superseded?.choice, 'delete');
    assert.equal(reopened.superseded?.cause, 'new-conflict');

    // 受保护侧变化重开：显式 cause=state-changed
    const pendingKeep = await store.setPending(
      'skills/a.md',
      intentOf(newTriple, reopened.conflictId, 'keep-local'),
      { planId: reopened.conflictId },
    );
    assert.equal(pendingKeep.kind, 'ok');
    const stateChanged = await store.record(
      openRecord({ remote: { hash: h('remote-new'), modifiedAt: null }, local: { hash: h('local-2'), modifiedAt: null } }),
      { supersedeCause: 'state-changed' },
    );
    assert.equal(stateChanged.state, 'open');
    assert.equal(stateChanged.superseded?.cause, 'state-changed');
    assert.equal(stateChanged.superseded?.choice, 'keep-local');

    // list 返回 v2 完整形状
    const listed = await store.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.schemaVersion, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('旧 v1 文件：兼容读为 open；首次写回升级 v2 前原子备份 conflicts.v1.bak；损坏不覆盖', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-v1-'));
  try {
    const v2Dir = join(dir, 'v2');
    await mkdir(v2Dir, { recursive: true });
    const conflictPath = join(v2Dir, 'conflicts.json');
    const v1Raw = `${JSON.stringify(
      {
        schema: CONFLICTS_SCHEMA_V1,
        updatedAt: '2026-12-12T10:00:00.000Z',
        conflicts: {
          'skills/a.md': {
            path: 'skills/a.md',
            reason: 'delete-vs-modify',
            detectedAt: '2026-12-12T10:00:00.000Z',
            ancestor: { hash: h('base'), modifiedAt: null },
            local: { hash: h('local'), modifiedAt: null },
            remote: { hash: null, modifiedAt: null },
          },
        },
      },
      null,
      2,
    )}\n`;
    await writeFile(conflictPath, v1Raw, 'utf8');

    const store = createSyncV2ConflictStore({ syncDir: dir });
    const loaded = await store.get('skills/a.md');
    assert.equal(loaded?.state, 'open');
    assert.equal(loaded?.schemaVersion, 2);
    assert.equal(loaded?.intent, undefined);
    assert.match(loaded!.conflictId, /^conflict-[0-9a-f]{16}$/);
    assert.equal(await readFile(conflictPath, 'utf8'), v1Raw, '只读加载不得改写 v1 文件');

    // 首次写回：先原子备份 v1 原字节，再写 v2
    const pending = await store.setPending(
      'skills/a.md',
      {
        choice: 'delete',
        planId: loaded!.conflictId,
        conflictId: loaded!.conflictId,
        recordedTriple: {
          reason: loaded!.reason,
          ancestor: loaded!.ancestor,
          local: loaded!.local,
          remote: loaded!.remote,
        },
        requestedAt: '2026-12-13T00:00:00.000Z',
      },
      { planId: loaded!.conflictId },
    );
    assert.equal(pending.kind, 'ok');
    assert.equal(
      await readFile(join(v2Dir, CONFLICTS_V1_BACKUP_FILE_NAME), 'utf8'),
      v1Raw,
      '升级前备份必须是 v1 原始字节',
    );
    const upgraded = JSON.parse(await readFile(conflictPath, 'utf8')) as { schema: string };
    assert.equal(upgraded.schema, CONFLICTS_SCHEMA);

    // 损坏文件：读取抛 conflicts-corrupt；写尝试也抛且不覆盖原文件、不生成备份
    await writeFile(conflictPath, '{not-json', 'utf8');
    const broken = createSyncV2ConflictStore({ syncDir: dir });
    await assert.rejects(
      () => broken.record(openRecord()),
      (err: unknown) => err instanceof SyncV2ConflictStoreError && err.code === 'conflicts-corrupt',
    );
    assert.equal(await readFile(conflictPath, 'utf8'), '{not-json');
    assert.equal(
      await readFile(join(v2Dir, CONFLICTS_V1_BACKUP_FILE_NAME), 'utf8'),
      v1Raw,
      '损坏文件不得被覆盖，也不得被当成 v1 重备份',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unknown schema 视为冲突库损坏（conflicts-corrupt），不写任何东西', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-schema-'));
  try {
    await mkdir(join(dir, 'v2'), { recursive: true });
    const conflictPath = join(dir, 'v2', 'conflicts.json');
    const raw = JSON.stringify({ schema: 'something-else', conflicts: {} });
    await writeFile(conflictPath, raw, 'utf8');
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await assert.rejects(
      () => store.list(),
      (err: unknown) => err instanceof SyncV2ConflictStoreError && err.code === 'conflicts-corrupt',
    );
    assert.equal(await readFile(conflictPath, 'utf8'), raw);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('convergePath：open 只在证据收敛时清；pending 只在目标终态达成时清', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-converge-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    const L = h('local');
    const R = h('remote');
    const OTHER = h('other');
    const record = openRecord({ local: { hash: L, modifiedAt: null }, remote: { hash: R, modifiedAt: null } });

    // open：无证据（旧调用）只清 open；非收敛证据保留
    await store.record(record);
    const keptOpen = await store.convergePath('skills/a.md', { localHash: L, remoteHash: R, reason: 'merge' });
    assert.equal(keptOpen.cleared, false);
    assert.equal((await store.get('skills/a.md'))?.state, 'open');
    const legacy = await store.convergePath('skills/a.md');
    assert.equal(legacy.cleared, true);
    assert.equal(await store.get('skills/a.md'), null);

    // pending delete：单侧缺失/保留必须保持 pending；双方 null 才清
    await store.record(record);
    const rec = (await store.get('skills/a.md'))!;
    await store.setPending('skills/a.md', intentOf(record, rec.conflictId, 'delete'), { planId: rec.conflictId });
    const noEvidence = await store.convergePath('skills/a.md');
    assert.equal(noEvidence.cleared, false);
    const oneSide = await store.convergePath('skills/a.md', { localHash: null, remoteHash: R, reason: 'partial' });
    assert.equal(oneSide.cleared, false);
    assert.equal((await store.get('skills/a.md'))?.state, 'resolved-pending');
    const bothGone = await store.convergePath('skills/a.md', { localHash: null, remoteHash: null, reason: 'delete' });
    assert.equal(bothGone.cleared, true);
    assert.equal(await store.get('skills/a.md'), null);

    // pending keep-local：local=L && remote=L 才清；local=L remote=R 保留；local=R remote=R 不算达成
    await store.record(record);
    const rec2 = (await store.get('skills/a.md'))!;
    await store.setPending('skills/a.md', intentOf(record, rec2.conflictId, 'keep-local'), { planId: rec2.conflictId });
    assert.equal(
      (await store.convergePath('skills/a.md', { localHash: L, remoteHash: R, reason: 'unchanged' })).cleared,
      false,
    );
    assert.equal(
      (await store.convergePath('skills/a.md', { localHash: R, remoteHash: R, reason: 'wrong-target' })).cleared,
      false,
    );
    assert.equal((await store.convergePath('skills/a.md', { localHash: L, remoteHash: L, reason: 'done' })).cleared, true);
    assert.equal(await store.get('skills/a.md'), null);

    // pending use-remote：local=R && remote=R 才清；remote 变化（非 R）不算达成
    await store.record(record);
    const rec3 = (await store.get('skills/a.md'))!;
    await store.setPending('skills/a.md', intentOf(record, rec3.conflictId, 'use-remote'), {
      planId: rec3.conflictId,
    });
    assert.equal(
      (await store.convergePath('skills/a.md', { localHash: L, remoteHash: R, reason: 'unchanged' })).cleared,
      false,
    );
    assert.equal(
      (await store.convergePath('skills/a.md', { localHash: R, remoteHash: OTHER, reason: 'remote-changed' })).cleared,
      false,
    );
    assert.equal((await store.convergePath('skills/a.md', { localHash: R, remoteHash: R, reason: 'done' })).cleared, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
