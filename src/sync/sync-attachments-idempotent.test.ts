/**
 * A14（计划 2026-11-28-sync-attachments §6，D3/D6 幂等与收敛面）：
 *
 *  ① push 两次，第二次**不新建快照**（内容没变 ⇒ 只收养远端指针，不 upload、不建目录）；
 *  ② push → 会话墓碑 → push ⇒ 那条会话独占的附件对象**不再入包**（白名单只跟活着的引用）；
 *  ③ `applyingSections` 残留收敛后 `hasLocalChanges() === false`（幂等，不会每轮真推一次）；
 *  ④ sessions 的 limit 与全量两种口径下，`hashSection(本机载荷) === 基线`（基线跟着**实际入包的那一份**走）；
 *  ⑤ 同一轮内先 `hasLocalChanges()` 再 push ⇒ 载荷仍等于白名单集合（先读后写不得互相污染缓存）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';

import { SyncEngine } from './sync-engine.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { computeSnapshotMeta } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { Importer } from '../core/importer.ts';
import { hashSection, loadSyncState, saveSyncState } from './sync-state.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';

const NS = ['general', 'theme'];

class MemSyncTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.snapshots.set(snapshot.id, snapshot);
    this.metas.push(computeSnapshotMeta(snapshot));
    return computeSnapshotMeta(snapshot);
  }
  async download(id: string): Promise<SyncSnapshot> {
    const s = this.snapshots.get(id);
    if (!s) throw new Error('快照不存在: ' + id);
    return s;
  }
  async delete(id: string): Promise<void> {
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

const hex = (seed: string): string => seed.repeat(64).slice(0, 64);
const HEX_A = hex('a');
const HEX_B = hex('b');
const HEX_ORPHAN = hex('c');
const ID_A = `sha256:${HEX_A}`;
const ID_B = `sha256:${HEX_B}`;
const UNIT_A = '--proj--/session-a';
const UNIT_B = '--proj--/session-b';
const LOG_A = `sessions/${UNIT_A}/session.jsonl.zstd`;
const LOG_B = `sessions/${UNIT_B}/session.jsonl.zstd`;
const OBJ = (h: string): string => `attachments/v1/${h}`;
const SHIPPED = (h: string): string => `v1/${h}`;

function logBytes(ids: readonly string[]): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({ type: 'user', index: i, data: { attachmentId: id } })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

function makeEngine(ctx: ReturnType<typeof makeContext>, transport: SyncTransport, stateDir: string) {
  const adapters = createAdapters({ namespaces: NS, includeSessions: true });
  return new SyncEngine({
    ctx,
    transport,
    stateDir,
    adapters,
    importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
    now: () => new Date('2026-08-16T12:00:00.000Z'),
    optInSections: ['sessions'] satisfies SectionId[],
  } as ConstructorParameters<typeof SyncEngine>[0]);
}

const attachmentsOf = (snap: SyncSnapshot | undefined): FilesSection | undefined =>
  snap === undefined
    ? undefined
    : ((snap.sections as Partial<Record<SectionId, SectionData>>)['attachments'] as FilesSection | undefined);
const shippedPaths = (snap: SyncSnapshot | undefined): string[] => (attachmentsOf(snap)?.files ?? []).map((f) => f.relativePath).sort();

/** 单会话 + 单附件 + 一个孤儿对象的最小夹具。 */
async function seedAlice(): Promise<ReturnType<typeof makeContext>> {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await ctx.fs.writeFile(LOG_A, logBytes([ID_A]));
  ctx.fs.setMtime(LOG_A, 1000);
  await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('attachment-A-bytes', 'utf8'));
  await ctx.fs.writeFile(OBJ(HEX_ORPHAN), Buffer.from('orphan-bytes', 'utf8'));
  return ctx;
}

test('A14 ①：push 两次，第二次不新建快照（内容没变），基线 hash 不变', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a14-1-'));
  resetAttachmentsScanCache();
  try {
    const ctx = await seedAlice();
    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);

    const first = await engine.push({ snapshotId: 'sync-a14-1', sessions: {} });
    assert.equal(first.ok, true, '首次 push 必须成功: ' + (first.message ?? ''));
    assert.equal(transport.metas.length, 1);
    const stateAfterFirst = await loadSyncState(tmp);
    const baselineAfterFirst = stateAfterFirst.sections.attachments?.hash;
    assert.notEqual(baselineAfterFirst, undefined, '首次 push 必须写 attachments 基线');

    const second = await engine.push({ snapshotId: 'sync-a14-2', sessions: {} });
    assert.equal(second.ok, true, '内容没变的第二次 push 必须成功（不是冲突）: ' + (second.message ?? ''));
    assert.equal(transport.metas.length, 1, '内容没变 ⇒ 不得新 upload 快照');
    assert.equal(transport.snapshots.has('sync-a14-2'), false, '未上传的快照 id 不该凭空存在');
    assert.equal(second.snapshotId, 'sync-a14-1', '第二次必须收养远端最新指针（不是自己那个虚构的新 id）');

    const stateAfterSecond = await loadSyncState(tmp);
    assert.equal(stateAfterSecond.sections.attachments?.hash, baselineAfterFirst, '基线 hash 必须逐字不变');
    assert.equal(await engine.hasLocalChanges(), false, '两次 push 后仍必须判「无改动」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A14 ②：push → 会话墓碑 → push ⇒ 该会话独占的附件不再入包', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a14-2-'));
  resetAttachmentsScanCache();
  try {
    const ctx = await seedAlice();
    // 墓碑需要「删了一个、还剩别的会话」：`localUnits.length === 0` 时引擎保守地不判删除
    // （`computeSessionBookkeeping` 早退 tracked:false，无法区分「真的删光」与「home 指错了」）。
    await ctx.fs.writeFile(LOG_B, logBytes([ID_B]));
    ctx.fs.setMtime(LOG_B, 2000);
    await ctx.fs.writeFile(OBJ(HEX_B), Buffer.from('attachment-B-bytes', 'utf8'));

    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);

    const first = await engine.push({ snapshotId: 'sync-a14-t1', sessions: {} });
    assert.equal(first.ok, true, '首次 push 必须成功: ' + (first.message ?? ''));
    assert.deepEqual(
      shippedPaths(transport.snapshots.get('sync-a14-t1')),
      [SHIPPED(HEX_A), SHIPPED(HEX_B)],
      '首次入包 = 两个被引用对象',
    );

    // 会话 A 被删除（本机日志消失，B 还在）⇒ 下一次 push 必须记墓碑，且 A 的独占对象不再入包
    await ctx.fs.remove(LOG_A);
    const second = await engine.push({ snapshotId: 'sync-a14-t2', sessions: {} });
    assert.equal(second.ok, true, '墓碑轮 push 必须成功: ' + (second.message ?? ''));
    assert.equal(transport.metas.length, 2, '墓碑只随新快照的 manifest 传播 ⇒ 必须新建快照（不得走 same-content 短路）');

    const state = await loadSyncState(tmp);
    assert.equal(
      (state.deletedSessions ?? []).some((id) => id.includes(UNIT_A)),
      true,
      '必须记下会话墓碑: ' + JSON.stringify(state.deletedSessions ?? []),
    );

    const tombstoneSnap = transport.snapshots.get('sync-a14-t2');
    assert.ok(tombstoneSnap !== undefined);
    assert.deepEqual(shippedPaths(tombstoneSnap), [SHIPPED(HEX_B)], '会话已删 ⇒ 它独占的附件对象不得再入包');
    assert.equal(
      (tombstoneSnap.manifest.deletedSessions ?? []).some((id) => id.includes(UNIT_A)),
      true,
      '墓碑必须写进 manifest（否则别的设备会把它复活回来）',
    );
    // 对象本身仍在本机（墓碑不删本机数据），只是不再上行
    assert.equal(await ctx.fs.exists(OBJ(HEX_A)), true, '墓碑不删本机数据');
    assert.equal(await engine.hasLocalChanges(), false, '墓碑轮之后必须收敛为「无改动」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A14 ③：applyingSections 残留收敛后 hasLocalChanges() === false（幂等，不每轮真推）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a14-3-'));
  resetAttachmentsScanCache();
  try {
    const ctx = await seedAlice();
    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);
    assert.equal((await engine.push({ snapshotId: 'sync-a14-r1', sessions: {} })).ok, true);

    const state = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...state, applyingSections: ['attachments'] as SectionId[] });

    // 残留 + 无改动：收敛成「已落地」，本轮仍不新建快照
    const converged = await engine.push({ snapshotId: 'sync-a14-r2', sessions: {} });
    assert.equal(converged.ok, true, '收敛轮 push 必须成功: ' + (converged.message ?? ''));
    assert.equal(transport.metas.length, 1, '残留收敛不得顺手新建快照');
    const settled = await loadSyncState(tmp);
    assert.equal(settled.applyingSections, undefined, '残留必须被收敛掉');
    assert.equal(await engine.hasLocalChanges(), false, '收敛后必须判「无改动」');
    // 预览与推送同源：attachments 行只报白名单集合（孤儿不在内），而不是整库
    const preview = await engine.previewPush({ sessions: {} });
    const attachRow = preview.sections.find((row) => row.section === 'attachments');
    assert.ok(attachRow !== undefined, '预览必须含 attachments 行');
    assert.equal(attachRow.count, 1, '预览条目数 = 白名单集合（孤儿不计入）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A14 ④：limit 与全量两口径下 hashSection(载荷) === 基线（基线跟着实际入包的那一份）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a14-4-'));
  resetAttachmentsScanCache();
  try {
    const ctx = await seedAlice();
    // 第二个会话（更新的 mtime ⇒ limit=1 时被保留），引用第二个附件
    await ctx.fs.writeFile(LOG_B, logBytes([ID_B]));
    ctx.fs.setMtime(LOG_B, 3000);
    await ctx.fs.writeFile(OBJ(HEX_B), Buffer.from('attachment-B-bytes', 'utf8'));

    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);

    const limited = await engine.push({ snapshotId: 'sync-a14-l1', sessions: { limit: 1 } });
    assert.equal(limited.ok, true, 'limit 口径 push 必须成功: ' + (limited.message ?? ''));
    const limitedSnap = transport.snapshots.get('sync-a14-l1');
    const limitedPaths = shippedPaths(limitedSnap);
    const limitedState = await loadSyncState(tmp);
    assert.equal(
      limitedState.sections.attachments?.hash,
      hashSection((attachmentsOf(limitedSnap) ?? { version: 1, files: [] }) as SectionData),
      'limit 口径：基线 hash 必须等于该口径实际入包的 attachments 载荷',
    );
    assert.equal(
      limitedState.sections.sessions?.hash,
      hashSection((limitedSnap!.sections as Partial<Record<SectionId, SectionData>>)['sessions'] as SectionData),
      'limit 口径：sessions 基线同理',
    );

    const full = await engine.push({ snapshotId: 'sync-a14-l2', sessions: {} });
    assert.equal(full.ok, true, '全量口径 push 必须成功: ' + (full.message ?? ''));
    const fullSnap = transport.snapshots.get('sync-a14-l2');
    const fullState = await loadSyncState(tmp);
    assert.equal(
      fullState.sections.attachments?.hash,
      hashSection((attachmentsOf(fullSnap) ?? { version: 1, files: [] }) as SectionData),
      '全量口径：基线 hash 必须等于全量载荷',
    );
    assert.equal(shippedPaths(fullSnap).length, 2, '全量口径必须带两个会话的两个对象');
    assert.ok(shippedPaths(fullSnap).length >= limitedPaths.length, '全量口径不得比 limit 口径更窄');
    assert.equal(await engine.hasLocalChanges(), false, '全量口径收敛后必须判「无改动」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A14 ⑤：同轮先 hasLocalChanges() 再 push ⇒ 载荷仍等于白名单集合（先读后写不互相污染）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a14-5-'));
  resetAttachmentsScanCache();
  try {
    const ctx = await seedAlice();
    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);

    // 无基线 ⇒ 必然有改动；这一次读会先把引用面扫一遍（缓存键 = mtime+size）
    assert.equal(await engine.hasLocalChanges(), true, '首次（无基线）必须判「有改动」');
    const report = await engine.push({ snapshotId: 'sync-a14-o1', sessions: {} });
    assert.equal(report.ok, true, 'push 必须成功: ' + (report.message ?? ''));

    const snap = transport.snapshots.get('sync-a14-o1');
    assert.deepEqual(shippedPaths(snap), [SHIPPED(HEX_A)], '载荷必须恰好等于「被引用对象」白名单集合（孤儿不在内）');
    const state = await loadSyncState(tmp);
    assert.equal(
      state.sections.attachments?.hash,
      hashSection((attachmentsOf(snap) ?? { version: 1, files: [] }) as SectionData),
      '基线必须与同轮载荷同源',
    );
    assert.equal(await engine.hasLocalChanges(), false, 'push 后同盘面必须收敛');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
