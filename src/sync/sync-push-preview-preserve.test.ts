/**
 * ADV-15 / ADV-16 收口（计划 `docs/plans/2026-11-28-sync-attachments.md` §11）：**只读预览**侧的沿用口径。
 *
 * 预览 = 实际（AGENTS.md 同步域）：预览行与 push 报告必须是同一份事实 ——
 *  - 沿用分区在预览里标 `preserved: true`、`changed: false`、`sizeBytes: 0`（本轮没真推、也没真读）；
 *  - 窄化丢远端的 `droppedRemoteSections` 与 push 报告逐字一致（不是两套算法各算一遍）。
 *
 * 为什么必须与 push 那条路径分开测：`previewPush` 不做上传、不走 `snapshotPlainSections` 那条流水线，
 * 它的 preserved 行是从 `heldUnlanded ∪ failed` 与远端 meta 直接算出来的，很容易和 push 悄悄分叉。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { zstdCompressSync } from 'node:zlib';

import { createAdapters } from '../adapters/index.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import type { SectionId } from '../schema/types.ts';
import { SyncEngine } from '../sync/sync-engine.ts';
import { loadSyncState, saveSyncState } from '../sync/sync-state.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from '../sync/transport.ts';
import { computeSnapshotMeta } from '../sync/transport.ts';

class MemSyncTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  downloads: string[] = [];
  async list(): Promise<SyncSnapshotMeta[]> { return [...this.metas]; }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.snapshots.set(snapshot.id, snapshot);
    const meta = computeSnapshotMeta(snapshot);
    this.metas = [...this.metas.filter((m) => m.id !== meta.id), meta];
    return meta;
  }
  async download(id: string): Promise<SyncSnapshot> {
    this.downloads.push(id);
    const snap = this.snapshots.get(id);
    if (snap === undefined) throw new Error(`missing ${id}`);
    return snap;
  }
  async delete(id: string): Promise<void> {
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

const HEX_A = 'a'.repeat(64);
const ID_A = `sha256:${HEX_A}`;
const LOG_REL = 'sessions/--proj--/session-a/session.jsonl.zstd';
const OBJ_REL = `attachments/v1/${HEX_A}`;

function logBytes(tag: string): Uint8Array {
  const row = JSON.stringify({ type: 'user', index: 0, data: { attachmentId: ID_A, text: tag } });
  return zstdCompressSync(Buffer.from(row, 'utf8'));
}

function engineOf(ctx: ReturnType<typeof makeContext>, transport: SyncTransport, stateDir: string): SyncEngine {
  const adapters = createAdapters({ namespaces: ['general', 'theme'], includeSessions: true });
  return new SyncEngine({
    ctx,
    transport,
    stateDir,
    adapters,
    importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
    now: () => new Date('2026-08-16T12:00:00.000Z'),
    optInSections: ['sessions'] satisfies SectionId[],
  });
}

async function setup(prefix: string): Promise<{
  ctx: ReturnType<typeof makeContext>; transport: MemSyncTransport; engine: SyncEngine; stateDir: string;
}> {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  resetAttachmentsScanCache();
  const ctx = makeContext('win32', 'C:\\Users\\preview');
  await ctx.fs.writeFile(LOG_REL, logBytes('edit-0'));
  ctx.fs.setMtime(LOG_REL, 1000);
  await ctx.fs.writeFile(OBJ_REL, Buffer.from('A', 'utf8'));
  const transport = new MemSyncTransport();
  return { ctx, transport, engine: engineOf(ctx, transport, stateDir), stateDir };
}

/** 让本机真的「有改动」：会话日志内容变了 ⇒ 会走真 upload（不是 `skipped:'unchanged'` 快路径）。 */
async function bumpSessionLog(ctx: ReturnType<typeof makeContext>, tag: string, mtime: number): Promise<void> {
  await ctx.fs.writeFile(LOG_REL, logBytes(tag));
  ctx.fs.setMtime(LOG_REL, mtime);
  resetAttachmentsScanCache();
}

async function markUnlanded(stateDir: string, ids: SectionId[]): Promise<void> {
  const state = await loadSyncState(stateDir);
  await saveSyncState(stateDir, { ...state, unlandedSections: ids });
}

test('ADV-15：预览把沿用的分区标 preserved（changed:false、sizeBytes:0），与 push 报告同一份事实', async () => {
  const { ctx, engine, stateDir } = await setup('dcm-adv15-preview-');
  try {
    assert.equal((await engine.push({ snapshotId: 'pv-1' })).ok, true);
    await bumpSessionLog(ctx, 'edit-1', 1500);
    await markUnlanded(stateDir, ['attachments']);

    const preview = await engine.previewPush({});
    assert.equal(preview.ok, true, `远端有明文副本 ⇒ 预览不拒：${preview.message ?? ''}`);
    const row = preview.sections.find((s) => s.section === 'attachments');
    assert.ok(row !== undefined, '沿用分区必须在预览里出现（否则用户会以为本轮不带上它）');
    assert.equal(row.preserved, true, '必须标 preserved');
    assert.equal(row.changed, false, '沿用不是本机改动 ⇒ changed:false');
    assert.equal(row.sizeBytes ?? 0, 0, '本轮没真读、没真推 ⇒ 体积只能缺省或 0');
    assert.equal(row.count, 0, '没真打包 ⇒ 条目数只能是 0');

    const report = await engine.push({ snapshotId: 'pv-2' });
    assert.equal(report.ok, true, `push 必须与预览同口径：${report.message ?? ''}`);
    assert.deepEqual(report.preservedRemoteSections, ['attachments'], '预览说沿用的分区，push 报告必须点名');
    assert.equal(preview.sections.some((s) => s.preserved === true), true, '预览至少要有一行 preserved');
    assert.deepEqual(
      preview.sections.filter((s) => s.preserved === true).map((s) => s.section),
      report.preservedRemoteSections,
      '预览的 preserved 行与 push 报告逐字一致',
    );
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-15：预览的 droppedRemoteSections 与 push 报告逐字一致（同一份算法）', async () => {
  const { ctx, transport, engine, stateDir } = await setup('dcm-adv15-preview-narrow-');
  try {
    assert.equal((await engine.push({ snapshotId: 'pvn-1' })).ok, true);
    await bumpSessionLog(ctx, 'edit-2', 1500);

    const narrow = { sections: ['sessions'] satisfies SectionId[] };
    const preview = await engine.previewPush(narrow);
    assert.equal(preview.ok, true, `窄化预览可推：${preview.message ?? ''}`);
    const dropped = preview.droppedRemoteSections ?? [];
    assert.ok(dropped.includes('settings'), `必须报出被丢掉的远端分区：${JSON.stringify(dropped)}`);
    assert.ok(
      !(preview.message ?? '').includes(`${dropped.length} 个分区`),
      `预览 message 不再重复这条文案（同一事实由结构化 droppedRemoteSections 承载，UI 自己渲染）：${preview.message ?? ''}`,
    );

    const report = await engine.push({ snapshotId: 'pvn-2', ...narrow });
    assert.equal(report.ok, true, `窄化推送可推：${report.message ?? ''}`);
    assert.ok(
      report.warnings.some((w) => w.includes(`${dropped.length} 个分区`)),
      `push 报告必须仍带报数文案（非 GUI 调用者只看得到 warnings）：${JSON.stringify(report.warnings)}`,
    );
    assert.deepEqual(report.droppedRemoteSections, dropped, '预览与 push 必须同一份算法、同一个顺序');
    assert.equal(report.preservedRemoteSections, undefined, '窄化不是沿用');
    assert.ok(transport.metas.length >= 2, '两轮都真的发布了快照');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-15：远端清单不可见 ⇒ 预览同样整轮拒绝并给出两条出路（不留「预览能过、push 被拒」的错位）', async () => {
  const { ctx, transport, engine, stateDir } = await setup('dcm-adv15-preview-enc-');
  try {
    assert.equal((await engine.push({ snapshotId: 'pve-1' })).ok, true);
    await bumpSessionLog(ctx, 'edit-3', 1500);
    await markUnlanded(stateDir, ['attachments']);
    const metas = transport.metas.length;
    for (const meta of transport.metas) meta.sections = {};

    const preview = await engine.previewPush({});
    assert.equal(preview.ok, false, '沿不了 ⇒ 预览也必须拒绝');
    const message = preview.message ?? '';
    assert.ok(message.includes('attachments'), `文案必须点名分区：${message}`);
    assert.ok(message.includes('修好读权限'), `出路①：${message}`);
    assert.ok(message.includes('关闭加密'), `出路②：${message}`);
    assert.equal(transport.metas.length, metas, '只读预览绝不写远端');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});
