/**
 * A13（计划 2026-11-28-sync-attachments §6，D6 中断收敛）：`applyingSections` 残留的附件分区，
 * 若**本机现值已经与基线一致**，必须判成「已真正落地」（dropped）而不是「未落地」（unlanded）。
 *
 * 为什么这条对 attachments 特别重要：附件是最大的分区，`unlanded` 会被永久扣下（每轮 push 都不上行，
 * 用户看到「同步成功但附件一直不动」）。而附件应用只要字节落盘就完成、没有「部分应用」的中间态，
 * 所以「基线 == 本机现值」就是落地完成的充分证据 —— 判 unlanded 属于把已完成的活重开。
 *
 * 反向也钉住（fail-closed）：本机现值与基线不一致 ⇒ 必须判 unlanded（证明不了就不许当成落地）。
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
import { makeContext, MemSnapshotStore, sha256Hex } from '../adapters/test-helpers.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { Importer } from '../core/importer.ts';
import { engineMsg } from '../core/engine-locale.ts';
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
const HEX_ORPHAN = hex('c');
const ID_A = `sha256:${HEX_A}`;
const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
/** home 落盘位置 */
const OBJ = (h: string): string => `attachments/v1/${h}`;
/** 载荷里的相对路径（相对 attachments 根） */
const SHIPPED = (h: string): string => `v1/${h}`;
const ATTACH_BYTES = Buffer.from('attachment-A-bytes', 'utf8');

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

const payloadAttachments = (snap: SyncSnapshot | undefined): FilesSection | undefined =>
  snap === undefined
    ? undefined
    : ((snap.sections as Partial<Record<SectionId, SectionData>>)['attachments'] as FilesSection | undefined);

test('A13：applyingSections=[attachments] 且本机与基线一致 ⇒ 判 dropped（已落地），不是 unlanded', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a13-'));
  // 引用面缓存是进程级单例：清空后再建夹具
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), ATTACH_BYTES);
    // 库里有孤儿对象（当前无会话引用）⇒ 白名单载荷 ≠ 整库，基线必须跟载荷同口径
    await ctx.fs.writeFile(OBJ(HEX_ORPHAN), Buffer.from('orphan-bytes', 'utf8'));

    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);

    const first = await engine.push({ snapshotId: 'sync-a13-1', sessions: {} });
    assert.equal(first.ok, true, '首次 push 必须成功: ' + (first.message ?? ''));
    assert.equal(await engine.hasLocalChanges(), false, 'push 后本机与基线一致');

    const uploaded = transport.snapshots.get('sync-a13-1');
    const pushedAttachments = payloadAttachments(uploaded);
    assert.ok(pushedAttachments !== undefined, '载荷必须含 attachments');
    assert.deepEqual(pushedAttachments.files.map((f) => f.relativePath), [SHIPPED(HEX_A)], '白名单只有被引用的 A');
    const whitelistHash = hashSection(pushedAttachments as SectionData);

    const before = await loadSyncState(tmp);
    assert.equal(before.sections.attachments?.hash, whitelistHash, '基线 hash == 白名单载荷 hash');

    // 模拟「应用附件到一半崩溃」：盘上留下 applyingSections 标记（本机内容此时已与基线一致）
    await saveSyncState(tmp, { ...before, applyingSections: ['attachments'] as SectionId[] });

    const second = await engine.push({ snapshotId: 'sync-a13-2', sessions: {} });
    assert.equal(second.ok, true, '收敛残留后 push 必须成功: ' + (second.message ?? ''));

    const after = await loadSyncState(tmp);
    assert.equal(after.applyingSections, undefined, '残留必须被收敛掉（标记不回写）');
    assert.equal(
      (after.unlandedSections ?? []).includes('attachments' as SectionId),
      false,
      '本机现值 == 基线 ⇒ 判 dropped（已真正落地），不得进 unlandedSections 被永久扣下',
    );
    // 可见面：必须说「已落地」，不能报成「转未落地」
    const landedNote = engineMsg('sync.applyingRecoveredLanded', { sections: 'attachments' });
    const unlandedNote = engineMsg('sync.applyingRecovered', { sections: 'attachments' });
    assert.equal(second.warnings.some((w) => w.includes(landedNote)), true, '必须给出「已真正落地」的告警: ' + second.warnings.join(' | '));
    assert.equal(second.warnings.some((w) => w === unlandedNote), false, '不得把它说成未落地');

    // settle 之后：无改动，且基线 hash 仍等于白名单载荷 hash（不是「整库」）
    assert.equal(await engine.hasLocalChanges(), false, 'settle 后 hasLocalChanges() 必须为 false');
    assert.equal(after.sections.attachments?.hash, whitelistHash, '基线 hash 必须仍是白名单载荷 hash');

    // 对照：整库（含孤儿）hash 必须不同 —— 证明基线不是「把整库当载荷」算出来的
    const fullLibrary: FilesSection = {
      version: 1,
      files: [SHIPPED(HEX_A), SHIPPED(HEX_ORPHAN)].sort().map((relativePath) => {
        const data = relativePath === SHIPPED(HEX_A) ? new Uint8Array(ATTACH_BYTES) : new Uint8Array(Buffer.from('orphan-bytes', 'utf8'));
        return { relativePath, data, contentHash: sha256Hex(data) };
      }),
    };
    assert.notEqual(hashSection(fullLibrary as SectionData), whitelistHash, '夹具前提：整库 hash 与白名单 hash 不同');

    const later = transport.snapshots.get(after.lastSnapshotId);
    assert.deepEqual(payloadAttachments(later)?.files.map((f) => f.relativePath), [SHIPPED(HEX_A)], '孤儿对象始终不进包');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('A13：反面 —— 本机现值与基线不一致时，残留必须判 unlanded（fail-closed，绝不猜已落地）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t6-a13b-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), ATTACH_BYTES);

    const transport = new MemSyncTransport();
    const engine = makeEngine(ctx, transport, tmp);
    assert.equal((await engine.push({ snapshotId: 'sync-a13b-1', sessions: {} })).ok, true);

    const before = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...before, applyingSections: ['attachments'] as SectionId[] });
    // 让本机现值偏离基线：新增一个**被引用**的附件（并让引用面缓存失效）
    const HEX_D = hex('d');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A, `sha256:${HEX_D}`]));
    ctx.fs.setMtime(LOG_REL, 2000);
    await ctx.fs.writeFile(OBJ(HEX_D), Buffer.from('attachment-D-bytes', 'utf8'));

    const report = await engine.push({ snapshotId: 'sync-a13b-2', sessions: {} });
    const after = await loadSyncState(tmp);
    assert.equal(after.applyingSections, undefined, '无论判定如何，标记都要被收敛掉');
    assert.equal(
      (after.unlandedSections ?? []).includes('attachments' as SectionId),
      true,
      '证明不了「基线 == 本机现值」⇒ 必须判 unlanded（不能当成已落地丢掉，否则这次附件永远不上行）',
    );
    assert.equal(
      report.warnings.some((w) => w.includes(engineMsg('sync.applyingRecovered', { sections: 'attachments' }))),
      true,
      '必须给出「转未落地」的告警: ' + report.warnings.join(' | '),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
