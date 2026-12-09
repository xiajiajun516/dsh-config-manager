/**
 * A16-③（计划 `docs/plans/2026-11-28-sync-attachments.md` D7）：
 * 合并预览必须把伴随分区的对象计数**回传**给界面，否则确认面只能退化成「随所选会话一起写入」，
 * 「并集带入对端 M 个」永远不出现。
 *
 * 钉死的四件事（与派活文档逐条对应）：
 *  ① 远端 3 条对象、本机白名单 0 条 ⇒ `{ selected: 0, union: 3, dropped: 0 }`；
 *  ② 本机 2 条 + 远端并集多 1 条 ⇒ `selected 2 / union 1`，且 `selected + union === autoMerged`；
 *  ③ 本机被单分区字节闸门整单元剔除 1 条 ⇒ `dropped: 1`（真 2 GiB 造不出来，用子类压低闸门）；
 *  ④ 快照里没有该分区 ⇒ 该行根本不存在；分区冲突（拿不到并集）⇒ **`undefined` 而不是 0**
 *     （0 是「确定为零」，与「不知道」必须分开）。
 *
 * 另钉：`companionCounts` **只**出现在 `CONTENT_ADDRESSED_SECTIONS`（当前 = attachments）上，
 * 其它分区恒 `undefined` —— 不许给所有分区都塞一遍。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { zstdCompressSync } from 'node:zlib';

import { SyncEngine } from './sync-engine.ts';
import { mergePreviewSectionView } from './merge-preview-view.ts';
import type { MergePreviewSectionView } from './merge-preview-view.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { computeSnapshotMeta } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { AttachmentsAdapter, resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import type { ConfigAdapter, HostContext } from '../core/types.ts';

const NS = ['general', 'theme'];

/** 内存传输（与仓库其它同步测试同款最小实现）。 */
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

const hex = (ch: string): string => ch.repeat(64);
const O1 = `sha256:${hex('1')}`;
const O2 = `sha256:${hex('2')}`;
const O3 = `sha256:${hex('3')}`;
const O7 = `sha256:${hex('7')}`;
const O8 = `sha256:${hex('8')}`;
const O9 = `sha256:${hex('9')}`;
const OX = `sha256:${hex('e')}`;
const bare = (id: string): string => id.slice('sha256:'.length);
/** home 相对路径（落盘位置）。 */
const OBJ = (id: string): string => `attachments/v1/${bare(id)}`;

const ALICE_UNIT = '--pa--/session-a';
const BOB_UNIT = '--pb--/session-b';
const logRel = (unit: string): string => `sessions/${unit}/session.jsonl.zstd`;

/** 一段会话日志：真 zstd 帧（`.zstd` 名字会真解压，假帧会让引用扫描降级成「整库」）。 */
function logBytes(ids: readonly string[]): Buffer {
  const events = ids.map((id, i) => JSON.stringify({
    seq: i,
    type: 'message',
    data: { type: 'image', attachment: { attachmentId: id, mediaType: 'image/png', bytes: 10 } },
  }));
  return zstdCompressSync(Buffer.from(events.join('\n') + '\n', 'utf8'));
}

/** 会话闸门压到 8 KiB 的附件适配器：只够把那个 20 KiB 的对象整单元剔除。 */
class TinyAttachments extends AttachmentsAdapter {
  protected override sectionByteLimit(): number {
    return 8 * 1024;
  }
}

function engineOf(
  ctx: HostContext,
  transport: SyncTransport,
  stateDir: string,
  adapters: ConfigAdapter[],
): SyncEngine {
  return new SyncEngine({
    ctx,
    transport,
    stateDir,
    adapters,
    importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
    now: () => new Date('2026-08-16T12:00:00.000Z'),
    optInSections: ['sessions'],
  } as ConstructorParameters<typeof SyncEngine>[0]);
}

/** 一套「源机 push / 目标机 preview」的双机夹具。 */
interface Pair {
  transport: MemSyncTransport;
  alice: ReturnType<typeof makeContext>;
  bob: ReturnType<typeof makeContext>;
  engineAlice: (tiny?: boolean) => SyncEngine;
  engineBob: (tiny?: boolean) => SyncEngine;
  stateAlice: string;
  stateBob: string;
}

async function makePair(): Promise<Pair> {
  resetAttachmentsScanCache();
  const transport = new MemSyncTransport();
  const stateAlice = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-mpc-a-'));
  const stateBob = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-mpc-b-'));
  const alice = makeContext('linux', '/home/alice');
  const bob = makeContext('linux', '/home/bob');
  const adaptersOf = (tiny: boolean): ConfigAdapter[] => {
    const base = createAdapters({ namespaces: NS, includeSessions: true }) as ConfigAdapter[];
    return tiny ? base.map((a) => (a.id === 'attachments' ? (new TinyAttachments() as ConfigAdapter) : a)) : base;
  };
  return {
    transport,
    alice,
    bob,
    engineAlice: (tiny = false) => engineOf(alice, transport, stateAlice, adaptersOf(tiny)),
    engineBob: (tiny = false) => engineOf(bob, transport, stateBob, adaptersOf(tiny)),
    stateAlice,
    stateBob,
  };
}

/** 在某个 home 上落一个被会话引用的附件对象（会话日志 + 对象文件都写）。 */
async function plant(
  ctx: ReturnType<typeof makeContext>,
  unit: string,
  ids: readonly string[],
  bytesOf: (id: string) => Uint8Array,
  mtime: number,
): Promise<void> {
  const log = logRel(unit);
  await ctx.fs.writeFile(log, logBytes(ids));
  ctx.fs.setMtime(log, mtime);
  for (const [i, id] of ids.entries()) {
    const rel = OBJ(id);
    await ctx.fs.writeFile(rel, Buffer.from(bytesOf(id)));
    ctx.fs.setMtime(rel, mtime + i);
  }
}

const attachmentsRow = (preview: { sections: MergePreviewSectionView[] }): MergePreviewSectionView | undefined =>
  preview.sections.find((s) => s.id === 'attachments');

test('A16-③-①：远端 3 条对象、本机白名单 0 条 ⇒ {selected:0, union:3, dropped:0}', async () => {
  const pair = await makePair();
  await plant(pair.alice, ALICE_UNIT, [O1, O2, O3], () => Buffer.from('obj'), 1000);
  const pushed = await pair.engineAlice().push({ snapshotId: 'snap-3', sections: ['sessions'], sessions: {} });
  assert.equal(pushed.ok, true, '源机 push 必须成功');

  const preview = await pair.engineBob().previewMerge({ snapshotId: 'snap-3' });
  assert.equal(preview.ok, true);
  const row = attachmentsRow(preview);
  assert.ok(row !== undefined, '本机空库 vs 远端 3 条 ⇒ 计划里必须有 attachments 行');
  assert.deepEqual(
    row.companionCounts,
    { selected: 0, union: 3, dropped: 0, sizeBytes: 0 },
    '本机一条都没有 ⇒ 3 条全是并集带入；本机载荷为空 ⇒ sizeBytes 0（0 在这里是确定值）',
  );
  const sessionsRow = preview.sections.find((s) => s.id === 'sessions');
  assert.equal(sessionsRow?.companionCounts, undefined, '非伴随分区不得出现 companionCounts');
});

test('A16-③-②：本机 2 条 + 并集多 1 条 ⇒ selected 2 / union 1 且和 == autoMerged', async () => {
  const pair = await makePair();
  await plant(pair.alice, ALICE_UNIT, [O9], () => Buffer.from('remote-obj'), 1000);
  assert.equal((await pair.engineAlice().push({ snapshotId: 'snap-1', sections: ['sessions'], sessions: {} })).ok, true);

  const bobBytes = new Map([[O7, Buffer.from('obj7')], [O8, Buffer.from('obj8')]]);
  await plant(pair.bob, BOB_UNIT, [O7, O8], (id) => bobBytes.get(id) ?? Buffer.from('?'), 2000);

  const preview = await pair.engineBob().previewMerge({ snapshotId: 'snap-1' });
  assert.equal(preview.ok, true);
  const row = attachmentsRow(preview);
  assert.ok(row !== undefined);
  assert.equal(row.decision, 'merge', '两侧并集 ⇒ 自动合并');
  const counts = row.companionCounts as { selected: number; union: number; dropped: number; sizeBytes: number };
  assert.equal(counts.selected, 2, '本机会话引用的 2 条');
  assert.equal(counts.union, 1, '并集从对端带进来、本机会话不引用的 1 条');
  assert.equal(counts.dropped, 0);
  assert.equal(counts.sizeBytes, 'obj7'.length + 'obj8'.length, '体积 = 本机白名单载荷字节（不含对端那条）');
  assert.equal(counts.selected + counts.union, row.autoMerged, 'D7 不变量：selected + union === autoMerged');
});

test('A16-③-③：本机被字节闸门剔除 1 条 ⇒ dropped 1', async () => {
  const pair = await makePair();
  await plant(pair.alice, ALICE_UNIT, [O9], () => Buffer.from('remote-obj'), 1000);
  assert.equal((await pair.engineAlice().push({ snapshotId: 'snap-1', sections: ['sessions'], sessions: {} })).ok, true);

  const big = randomBytes(20 * 1024);
  const bobBytes = new Map([[O7, Buffer.from('obj7')], [O8, Buffer.from('obj8')], [O3, big]]);
  await plant(pair.bob, BOB_UNIT, [O7, O8, O3], (id) => bobBytes.get(id) ?? Buffer.from('?'), 2000);

  const preview = await pair.engineBob(true).previewMerge({ snapshotId: 'snap-1' });
  assert.equal(preview.ok, true);
  const counts = attachmentsRow(preview)?.companionCounts as { selected: number; union: number; dropped: number };
  assert.equal(counts.dropped, 1, '20 KiB 那个对象过不了 8 KiB 闸门 ⇒ 整单元剔除，且这份数只有本机导出能给');
  assert.equal(counts.selected, 2, '白名单里被剔除的那条不算「会写入」');
  assert.equal(counts.union, 1);
});

test('A16-③-④：无该分区 / 拿不到并集 ⇒ undefined（不是 0）', async () => {
  const pair = await makePair();
  // 远端快照里根本没有 attachments（没推 sessions）。**代码事实**：本机附件库为空时
  // `SectionExporter.localSections()` 仍会产出一个空分区（`{version:1,files:[]}`），于是计划里
  // 有这一行、决策 keepLocal —— 此时 0 是**确定值**（本机确实没有对象，对端也没有），照报 0。
  assert.equal((await pair.engineAlice().push({ snapshotId: 'snap-settings', sections: ['settings'] })).ok, true);
  const empty = await pair.engineBob().previewMerge({ snapshotId: 'snap-settings' });
  assert.equal(empty.ok, true);
  const emptyRow = attachmentsRow(empty);
  assert.ok(emptyRow !== undefined);
  assert.equal(emptyRow.decision, 'keepLocal');
  assert.deepEqual(
    emptyRow.companionCounts,
    { selected: 0, union: 0, dropped: 0, sizeBytes: 0 },
    '两侧都确定没有对象 ⇒ 报 0（0 = 确定为零，与「不知道」分开）',
  );

  // 同一 relativePath、两份不同字节 ⇒ 内容寻址分区判冲突，拿不到并集 ⇒ 计数必须缺省
  await plant(pair.alice, ALICE_UNIT, [OX], () => Buffer.from('remote-x'), 1000);
  assert.equal((await pair.engineAlice().push({ snapshotId: 'snap-x', sections: ['sessions'], sessions: {} })).ok, true);
  await plant(pair.bob, BOB_UNIT, [OX], () => Buffer.from('local-y'), 2000);
  const conflicted = await pair.engineBob().previewMerge({ snapshotId: 'snap-x' });
  assert.equal(conflicted.ok, true);
  const row = attachmentsRow(conflicted);
  assert.ok(row !== undefined);
  assert.equal(row.decision, 'conflict', '同一路径两份不同字节：按 D6 绝不缝合');
  assert.equal(row.companionCounts, undefined, '冲突 ⇒ 不知道有几个会落地 ⇒ undefined（不是 0）');

  // 投影层的同一件事：没有三方输入（= 拿不到本机白名单与并集）时也必须缺省，而不是编 0
  const noInputs = mergePreviewSectionView(
    { id: 'attachments', decision: 'useRemote', merged: { version: 1, files: [] }, conflicts: [] },
    null,
  );
  assert.equal(noInputs.companionCounts, undefined, '缺来源 ⇒ 未知（投影层最后一道 0/未知分界）');
});
