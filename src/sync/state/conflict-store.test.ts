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
  conflictPathOwnershipOf,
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
    assert.equal(loaded?.sectionId, undefined, '旧 v1 记录没有 sectionId（缺省，不当成任何分区）');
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

test('ADR-014：sectionId 持久化/保留/校验 + 非属主 record 不覆盖 pending + convergePath 属主校验', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-owner-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    const path = 'notes/shared.txt';
    const record = openRecord({
      path,
      sectionId: 'pluginAssets',
      ancestor: { hash: h('base'), modifiedAt: null },
      local: { hash: h('local'), modifiedAt: null },
      remote: { hash: h('remote'), modifiedAt: null },
    });
    const stored = await store.record(record);
    assert.equal(stored.sectionId, 'pluginAssets');
    const onDisk = JSON.parse(await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8')) as {
      conflicts: Record<string, { sectionId?: string; state?: string }>;
    };
    assert.equal(onDisk.conflicts[path]?.sectionId, 'pluginAssets', 'sectionId 必须落盘');
    assert.equal((await store.get(path))?.sectionId, 'pluginAssets');
    assert.equal((await store.list())[0]?.sectionId, 'pluginAssets');

    // resolve 写 intent 后 sectionId 保留
    const pending = await store.setPending(
      path,
      intentOf(record, stored.conflictId, 'keep-local'),
      { planId: stored.conflictId },
    );
    assert.equal(pending.kind, 'ok');
    if (pending.kind !== 'ok') return;
    assert.equal(pending.record.state, 'resolved-pending');
    assert.equal(pending.record.sectionId, 'pluginAssets', 'setPending 必须保留属主');

    // 非属主（pluginData）上报冲突/重开：不得覆盖或 supersede 属主 pending
    const beforeBytes = await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8');
    const nonOwner = await store.record({
      ...record,
      sectionId: 'pluginData',
      detectedAt: '2026-12-13T00:10:00.000Z',
      local: { hash: h('local-other'), modifiedAt: null },
    });
    assert.equal(nonOwner.state, 'resolved-pending', '非属主不得改动 pending 状态');
    assert.equal(nonOwner.sectionId, 'pluginAssets');
    assert.equal(nonOwner.intent?.choice, 'keep-local');
    assert.equal(nonOwner.superseded, undefined, '非属主不得把 pending 记为 superseded');
    assert.equal(await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8'), beforeBytes);

    // 属主自身重开（受保护侧变化）：保留 sectionId 并记 superseded
    const reopened = await store.record(
      { ...record, local: { hash: h('local-2'), modifiedAt: null } },
      { supersedeCause: 'state-changed' },
    );
    assert.equal(reopened.state, 'open');
    assert.equal(reopened.sectionId, 'pluginAssets');
    assert.equal(reopened.superseded?.cause, 'state-changed');

    // 旧调用不带 sectionId 再次检测同一路径：保留已有 sectionId，不把属主抹掉
    const withoutSection = await store.record({ ...openRecord({ path }) });
    assert.equal(withoutSection.sectionId, 'pluginAssets', '缺 sectionId 的上报必须保留既有属主');

    // convergePath：非属主即使证据收敛也不能清记录
    const wrongOwner = await store.convergePath(path, {
      localHash: h('local-2'),
      remoteHash: h('local-2'),
      sectionId: 'pluginData',
    });
    assert.equal(wrongOwner.cleared, false);
    assert.equal(wrongOwner.kept, 'owner-mismatch');
    assert.ok((await store.get(path)) !== null);

    // 属主带 sectionId 证据可清
    const rightOwner = await store.convergePath(path, {
      localHash: h('local-2'),
      remoteHash: h('local-2'),
      sectionId: 'pluginAssets',
    });
    assert.equal(rightOwner.cleared, true);
    assert.equal(await store.get(path), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ADR-014：旧记录无 sectionId 时，唯一路径可证明归属；共享根歧义路径 fail-closed（仅显式证据可清）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-legacy-owner-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    const L = h('local');
    const R = h('remote');
    const ambiguous = 'notes/shared.txt';
    const unique = 'skills/a.md';

    // 路径归属判定
    assert.deepEqual(conflictPathOwnershipOf(unique), { kind: 'unique', sectionId: 'skills' });
    assert.deepEqual(conflictPathOwnershipOf('config/settings.json'), { kind: 'unique', sectionId: 'settings' });
    assert.deepEqual(conflictPathOwnershipOf('AGENTS.md'), { kind: 'unique', sectionId: 'agentInstructions' });
    const amb = conflictPathOwnershipOf(ambiguous);
    assert.equal(amb.kind, 'ambiguous');
    if (amb.kind === 'ambiguous') {
      assert.deepEqual([...amb.candidates].sort(), ['customData', 'pluginAssets', 'pluginData', 'pluginFiles']);
    }

    // 旧记录（无 sectionId）在歧义路径上：无可信证据 → 任何 sectionId 都不能清
    await store.record(openRecord({ path: ambiguous, local: { hash: L, modifiedAt: null }, remote: { hash: R, modifiedAt: null } }));
    // 非属主直接 record 试图给旧歧义记录“认领/覆盖”sectionId：无对象证据必须被拒（字节不变）
    const legacyBytes = await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8');
    const rejectedClaim = await store.record(
      openRecord({
        path: ambiguous,
        sectionId: 'pluginData',
        local: { hash: h('other'), modifiedAt: null },
        remote: { hash: R, modifiedAt: null },
      }),
    );
    assert.equal(rejectedClaim.sectionId, undefined);
    assert.equal(rejectedClaim.state, 'open');
    assert.equal(await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8'), legacyBytes, '无证据认领不得改写旧记录');

    const noEvidence = await store.convergePath(ambiguous, { localHash: R, remoteHash: R });
    assert.equal(noEvidence.cleared, false);
    assert.equal(noEvidence.kept, 'owner-mismatch');
    const wrongUniqueProof = await store.convergePath(ambiguous, {
      localHash: R,
      remoteHash: R,
      sectionId: 'pluginAssets',
      ownership: 'unique-path',
    });
    assert.equal(wrongUniqueProof.cleared, false, '歧义路径不能靠 unique-path 证明');
    assert.ok((await store.get(ambiguous)) !== null);

    // 显式对象/清单归属证据（ownership=object-section）才能清歧义旧记录
    const withObjectProof = await store.convergePath(ambiguous, {
      localHash: R,
      remoteHash: R,
      sectionId: 'pluginAssets',
      ownership: 'object-section',
    });
    assert.equal(withObjectProof.cleared, true, '有明确归属证据的旧记录仍可清');

    // 唯一路径旧记录：属主可清，非属主不可清
    await store.record(openRecord({ path: unique, local: { hash: L, modifiedAt: null }, remote: { hash: R, modifiedAt: null } }));
    assert.equal(
      (await store.convergePath(unique, { localHash: L, remoteHash: L, sectionId: 'pluginData' })).cleared,
      false,
      '唯一路径的非属主不能清',
    );
    assert.equal(
      (await store.convergePath(unique, { localHash: L, remoteHash: L, sectionId: 'skills', ownership: 'unique-path' })).cleared,
      true,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ADR-014：v2 文件中的非法 sectionId 视为 conflicts-corrupt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-badowner-'));
  try {
    await mkdir(join(dir, 'v2'), { recursive: true });
    const conflictPath = join(dir, 'v2', 'conflicts.json');
    const raw = JSON.stringify({
      schema: CONFLICTS_SCHEMA,
      updatedAt: '2026-12-13T00:00:00.000Z',
      conflicts: {
        'notes/shared.txt': {
          schemaVersion: 2,
          sectionId: 'not-a-section',
          conflictId: 'conflict-0000000000000000',
          path: 'notes/shared.txt',
          reason: 'both-modified-same-region',
          detectedAt: '2026-12-13T00:00:00.000Z',
          state: 'open',
        },
      },
    });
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

test('pending 目标收敛：单侧缺席时 keep-local / use-remote 目标为 absent，两侧都空才清', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-single-side-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    const localGone = openRecord({
      path: 'skills/local-gone.md',
      reason: 'delete-vs-modify',
      local: { hash: null, modifiedAt: null },
      remote: { hash: h('remote'), modifiedAt: null },
    });
    await store.record(localGone);
    const rec1 = (await store.get('skills/local-gone.md'))!;
    await store.setPending('skills/local-gone.md', intentOf(localGone, rec1.conflictId, 'keep-local'), {
      planId: rec1.conflictId,
    });
    assert.equal(
      (await store.convergePath('skills/local-gone.md', {
        localHash: null,
        remoteHash: h('remote'),
        reason: 'unchanged',
      })).cleared,
      false,
    );
    assert.equal(
      (await store.convergePath('skills/local-gone.md', {
        localHash: null,
        remoteHash: null,
        reason: 'done',
      })).cleared,
      true,
    );

    const remoteGone = openRecord({
      path: 'skills/remote-gone.md',
      reason: 'delete-vs-modify',
      local: { hash: h('local'), modifiedAt: null },
      remote: { hash: null, modifiedAt: null },
    });
    await store.record(remoteGone);
    const rec2 = (await store.get('skills/remote-gone.md'))!;
    await store.setPending('skills/remote-gone.md', intentOf(remoteGone, rec2.conflictId, 'use-remote'), {
      planId: rec2.conflictId,
    });
    assert.equal(
      (await store.convergePath('skills/remote-gone.md', {
        localHash: h('local'),
        remoteHash: null,
        reason: 'unchanged',
      })).cleared,
      false,
    );
    assert.equal(
      (await store.convergePath('skills/remote-gone.md', {
        localHash: null,
        remoteHash: null,
        reason: 'done',
      })).cleared,
      true,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
