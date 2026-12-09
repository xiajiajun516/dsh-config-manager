/**
 * ADV-15 / ADV-16 收口（计划 2026-11-28-sync-attachments §11）：**能沿用远端副本就不整轮拒绝**。
 *
 * 既有两道守卫（`sync.pushSkipUnlandedDropped` / `sync.pushExportFailedDropped`）对「本轮载荷不含某分区、
 * 而远端带着它」一律整轮拒绝：安全，但一处读权限坏掉就让自动同步永久卡死。本文件钉住的三件事：
 *  ① **远端有明文副本 ⇒ 沿用**：`push()` 仍 `ok:true`，报告 `preservedRemoteSections` 点名该分区，
 *    快照 `sectionIds` 含它（内容 = 远端原样副本），而 `state.sections[sid].hash` **一个字节都不动**
 *    （沿用 ≠ 合并：基线不推进，修好后下一轮照样真推），`sections`（本轮真推口径）不含它。
 *  ② **远端沿不了 ⇒ 保持整轮拒绝**：远端清单不可见（加密）时零远端写入、基线不动，文案补两条出路。
 *  ③ **显式窄化不沿用但要报数**：`opts.sections` 把远端分区挤出新快照 ⇒ `droppedRemoteSections` 列出它们。
 * 另钉两条成本/边界：远端没有该分区 ⇒ 不沿用也不告警；一次推送至多 1 次 `transport.download`。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';

import { SyncEngine } from './sync-engine.ts';
import { loadSyncState, hashSection, saveSyncState } from './sync-state.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { computeSnapshotMeta } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';

const NS = ['general', 'theme'];

class MemSyncTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  /** 本次推送里 `download` 被真调用了几次（沿用逻辑的成本上限：held/failed 至多 1 次）。 */
  downloads: string[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.snapshots.set(snapshot.id, snapshot);
    this.metas.push(computeSnapshotMeta(snapshot));
    return computeSnapshotMeta(snapshot);
  }
  async download(id: string): Promise<SyncSnapshot> {
    this.downloads.push(id);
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
const ID_A = `sha256:${HEX_A}`;
const ID_B = `sha256:${HEX_B}`;

const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
const OBJ = (h: string): string => `attachments/v1/${h}`;
const SHIPPED = (h: string): string => `v1/${h}`;

/** 真 zstd 帧（`.zstd` 名字会真解压，假帧会被判「读不出」并退回整库）。`tag` 只用来制造真实内容差异。 */
function logBytes(ids: readonly string[], tag?: string): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({
    type: 'user', index: i, data: { attachmentId: id, ...(tag === undefined ? {} : { text: tag }) },
  })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

interface Broken {
  restore: () => void;
  calls: () => number;
}

/** 让 `listRecursive('attachments'…)` 抛 EACCES：sessions 等其它分区照常可读（ADV-12 的危险形状）。 */
function breakAttachmentsListing(ctx: ReturnType<typeof makeContext>): Broken {
  const real = ctx.fs.listRecursive.bind(ctx.fs);
  let calls = 0;
  const target = ctx.fs as unknown as { listRecursive: unknown };
  target.listRecursive = async (dir: string): Promise<string[]> => {
    const normalized = dir.replace(/^[\\/]+/, '');
    if (normalized === 'attachments' || normalized.startsWith('attachments/')) {
      calls += 1;
      const err = new Error(`EACCES: permission denied, scandir '${dir}'`) as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    }
    return real(dir);
  };
  return {
    restore: () => {
      target.listRecursive = real;
    },
    calls: () => calls,
  };
}

function engineOf(ctx: ReturnType<typeof makeContext>, transport: MemSyncTransport, stateDir: string): SyncEngine {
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

function shippedFiles(snapshot: SyncSnapshot | undefined): string[] {
  const sections = snapshot?.sections as Partial<Record<SectionId, unknown>> | undefined;
  const section = sections?.['attachments'] as FilesSection | undefined;
  return section === undefined ? [] : section.files.map((f) => f.relativePath);
}

/** 模拟加密通道：`transport.ts` 对加密快照不暴露分区清单（`meta.sections` 恒空）。 */
function hideRemoteSections(transport: MemSyncTransport): void {
  for (const meta of transport.metas) {
    (meta as unknown as { sections: Partial<Record<SectionId, unknown>> }).sections = {};
  }
}

/**
 * 本机侧**真实**改动（改会话日志内容）：让本轮载荷与远端确实不同 ⇒ 会真的走 upload，
 * 而不是 `skipped:'unchanged'` 快路径（那条路径不发布新快照，也就没有「快照里有沿用分区」可查）。
 */
async function bumpSessionLog(ctx: ReturnType<typeof makeContext>, ids: readonly string[], tag: string, mtime: number): Promise<void> {
  await ctx.fs.writeFile(LOG_REL, logBytes(ids, tag));
  ctx.fs.setMtime(LOG_REL, mtime);
  resetAttachmentsScanCache();
}

async function setup(home: string, prefix: string): Promise<{
  ctx: ReturnType<typeof makeContext>;
  transport: MemSyncTransport;
  engine: SyncEngine;
  stateDir: string;
}> {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  resetAttachmentsScanCache();
  const ctx = makeContext('win32', home);
  await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
  ctx.fs.setMtime(LOG_REL, 1000);
  await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
  const transport = new MemSyncTransport();
  return { ctx, transport, engine: engineOf(ctx, transport, stateDir), stateDir };
}

test('ADV-15：远端带着未落地分区 ⇒ 沿用远端副本、push 成功、基线不动', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\alice', 'dcm-adv15-');
  try {
    const first = await engine.push({ snapshotId: 'adv15-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    const hashAfterFirst = (await loadSyncState(stateDir)).sections.attachments?.hash;
    assert.ok(hashAfterFirst !== undefined && hashAfterFirst !== '', '首推必须记下 attachments 基线');
    const metasAfterFirst = transport.metas.length;

    // 用户把 attachments 判成「未落地」（上一轮没完整落地）+ 改了主题：本轮载荷确实不含 attachments
    await bumpSessionLog(ctx, [ID_A], 'edit-1', 1500);
    const before = await loadSyncState(stateDir);
    await saveSyncState(stateDir, { ...before, unlandedSections: ['attachments'] satisfies SectionId[] });

    const report = await engine.push({ snapshotId: 'adv15-2' });
    assert.equal(report.ok, true, `远端有明文副本 ⇒ 不拒：${report.message ?? ''}`);
    assert.deepEqual(report.preservedRemoteSections, ['attachments'], '报告必须点名沿用的分区');
    assert.equal(report.droppedRemoteSections, undefined, '不是窄化造成的，不得报「主动丢掉」');
    assert.equal(report.sections.includes('attachments'), false, '沿用 ≠ 真推：sections 只算本轮推上去的');
    assert.ok((report.warnings ?? []).some((w) => w.includes('远端最新快照里那份原样保留')), '必须留下沿用说明');

    const uploaded = transport.snapshots.get('adv15-2');
    assert.ok(uploaded !== undefined, '必须真的发布新快照');
    assert.equal(transport.metas.length, metasAfterFirst + 1, '远端写入恰好一份');
    assert.equal(uploaded.manifest.sectionIds.includes('attachments'), true, '沿用分区必须进快照（否则远端那份被抹掉）');
    assert.deepEqual(shippedFiles(uploaded), [SHIPPED(HEX_A)], '快照里是远端那份原样副本（不是本机残缺产物）');
    assert.equal(
      (await loadSyncState(stateDir)).sections.attachments?.hash,
      hashAfterFirst,
      '沿用不等于合并：基线哈希一个字节都不许动（修好后下一轮仍会真推）',
    );
    assert.deepEqual((await loadSyncState(stateDir)).unlandedSections, ['attachments'], '沿用不撤销「未落地」记录');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-15：远端清单不可见（加密）⇒ 沿不了，保持整轮拒绝且文案给出两条出路', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\bob', 'dcm-adv15-enc-');
  try {
    const first = await engine.push({ snapshotId: 'adv15-enc-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    const hashAfterFirst = (await loadSyncState(stateDir)).sections.attachments?.hash;
    const metasAfterFirst = transport.metas.length;

    hideRemoteSections(transport);
    await bumpSessionLog(ctx, [ID_A], 'edit-1', 1500);
    const before = await loadSyncState(stateDir);
    await saveSyncState(stateDir, { ...before, unlandedSections: ['attachments'] satisfies SectionId[] });

    const blocked = await engine.push({ snapshotId: 'adv15-enc-2' });
    assert.equal(blocked.ok, false, '取不到明文副本 ⇒ 必须仍然整轮拒绝');
    assert.equal(blocked.snapshotId, '', '拒绝时不得返回快照 id');
    assert.equal(transport.metas.length, metasAfterFirst, '零远端写入：不得发布任何快照');
    assert.equal((await loadSyncState(stateDir)).sections.attachments?.hash, hashAfterFirst, '基线不得被推进');
    const message = blocked.message ?? '';
    assert.ok(message.includes('attachments'), `文案必须点名分区：${message}`);
    assert.ok(message.includes('沿不了远端副本'), `文案必须说清沿不了：${message}`);
    assert.ok(message.includes('修好读权限'), `出路①：${message}`);
    assert.ok(message.includes('关闭加密'), `出路②（加密）：${message}`);
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-16：导不出（EACCES）+ 远端有明文副本 ⇒ 沿用而非整轮拒绝', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\carol', 'dcm-adv16-');
  try {
    const first = await engine.push({ snapshotId: 'adv16-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    const hashAfterFirst = (await loadSyncState(stateDir)).sections.attachments?.hash;
    const metasAfterFirst = transport.metas.length;

    const broken = breakAttachmentsListing(ctx);
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A, ID_B]));
    ctx.fs.setMtime(LOG_REL, 2000);
    await ctx.fs.writeFile(OBJ(HEX_B), Buffer.from('B', 'utf8'));
    assert.equal(await engine.hasLocalChanges(), true, 'ADV-8：读不出附件必须报「有改动」');

    const report = await engine.push({ snapshotId: 'adv16-2' });
    assert.equal(report.ok, true, `远端有明文副本 ⇒ 沿用而不是拒绝：${report.message ?? ''}`);
    assert.deepEqual(report.preservedRemoteSections, ['attachments'], '报告必须点名沿用的分区');
    assert.equal(transport.metas.length, metasAfterFirst + 1, '恰好发布一份新快照');
    const uploaded = transport.snapshots.get('adv16-2');
    assert.ok(uploaded !== undefined);
    assert.equal(uploaded.manifest.sectionIds.includes('attachments'), true, '沿用分区必须在快照里');
    assert.deepEqual(shippedFiles(uploaded), [SHIPPED(HEX_A)], '沿用远端那份（本机这轮读不到 B，不许假装推上去）');
    assert.equal((await loadSyncState(stateDir)).sections.attachments?.hash, hashAfterFirst, '基线不得被推进');
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');

    // 修好权限后仍然「有改动」⇒ 下一轮把 A、B 都真推上去（沿用没有吞掉这次改动）
    broken.restore();
    assert.equal(await engine.hasLocalChanges(), true, '沿用不推进基线 ⇒ 修好后仍报有改动');
    const healer = await engine.push({ snapshotId: 'adv16-3' });
    assert.equal(healer.ok, true, `修好后必须能推：${healer.message ?? ''}`);
    assert.deepEqual([...shippedFiles(transport.snapshots.get('adv16-3'))].sort(), [SHIPPED(HEX_A), SHIPPED(HEX_B)].sort());
    assert.equal(await engine.hasLocalChanges(), false, '补齐后回到「无改动」');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-16：导不出 + 远端清单不可见 ⇒ 仍然整轮拒绝（不靠 manifest.sectionIds 猜明文）', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\dave', 'dcm-adv16-enc-');
  try {
    const first = await engine.push({ snapshotId: 'adv16-enc-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    const metasAfterFirst = transport.metas.length;
    const latest = transport.metas.at(-1);
    assert.ok(latest !== undefined && latest.manifest.sectionIds.includes('attachments'), '夹具前提：manifest 仍写着该分区');

    hideRemoteSections(transport);
    const broken = breakAttachmentsListing(ctx);
    await bumpSessionLog(ctx, [ID_A], 'edit-1', 1500);

    const blocked = await engine.push({ snapshotId: 'adv16-enc-2' });
    assert.equal(blocked.ok, false, '清单不可见 ⇒ 沿不了 ⇒ 必须拒绝（manifest.sectionIds 不足以证明有明文）');
    assert.equal(transport.metas.length, metasAfterFirst, '零远端写入');
    assert.ok((blocked.message ?? '').includes('关闭加密'), `必须给出加密那条出路：${blocked.message ?? ''}`);
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-15：opts.sections 显式窄化 ⇒ 不沿用但报 droppedRemoteSections（含报数文案）', async () => {
  const { transport, engine, stateDir } = await setup('C:\\Users\\erin', 'dcm-adv15-narrow-');
  try {
    const first = await engine.push({ snapshotId: 'adv15-narrow-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    const remoteIds = transport.metas.at(-1)?.sections ?? {};
    assert.ok(remoteIds['attachments'] !== undefined, '夹具前提：远端带着 attachments');

    const report = await engine.push({ snapshotId: 'adv15-narrow-2', sections: ['sessions'] });
    assert.equal(report.ok, true, `窄化是可推的显式动作：${report.message ?? ''}`);
    assert.deepEqual(report.preservedRemoteSections, undefined, '窄化不是「沿不了」，别混成沿用');
    const dropped = report.droppedRemoteSections ?? [];
    assert.ok(dropped.includes('settings'), `窄化后不在载荷里的远端分区都要报：${JSON.stringify(dropped)}`);
    assert.equal(dropped.includes('sessions'), false, '本轮载荷里的分区不算被丢');
    assert.equal(dropped.includes('attachments'), false, 'attachments 是 sessions 的伴随分区，跟着进了载荷');
    assert.ok(
      (report.warnings ?? []).some((w) => w.includes(`${dropped.length} 个分区`)),
      `告警必须报数：${JSON.stringify(report.warnings)}`,
    );
    const uploaded = transport.snapshots.get('adv15-narrow-2');
    assert.ok(uploaded !== undefined);
    assert.equal(uploaded.manifest.sectionIds.includes('settings'), false, '窄化后快照确实不含它（旧快照仍在历史里）');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-15：远端没有该分区 ⇒ 不沿用、不告警（首次推送不被阻断）', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\frank', 'dcm-adv15-missing-');
  try {
    const broken = breakAttachmentsListing(ctx);
    const report = await engine.push({ snapshotId: 'adv15-missing-1' });
    assert.equal(report.ok, true, `远端没有 ⇒ 不拦：${report.message ?? ''}`);
    assert.equal(report.preservedRemoteSections, undefined, '没有远端副本可沿用');
    assert.equal(report.droppedRemoteSections, undefined, '不是窄化');
    assert.equal(
      (report.warnings ?? []).some((w) => w.includes('远端最新快照里那份原样保留')),
      false,
      '没有沿用就不得发沿用说明',
    );
    const uploaded = transport.snapshots.get('adv15-missing-1');
    assert.ok(uploaded !== undefined);
    assert.equal(uploaded.manifest.sectionIds.includes('attachments'), false, '导不出的分区不在快照里');
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-15：一次推送至多 1 次 download（沿用成本有上限）', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\gina', 'dcm-adv15-cost-');
  try {
    const first = await engine.push({ snapshotId: 'adv15-cost-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);

    // 未落地分区要沿用 ⇒ 必须去取「远端最新快照」那一份明文；成本上限 = 一次 list + 一次 download
    await bumpSessionLog(ctx, [ID_A], 'edit-1', 1500);
    const state0 = await loadSyncState(stateDir);
    await saveSyncState(stateDir, { ...state0, unlandedSections: ['attachments'] satisfies SectionId[] });

    transport.downloads = [];
    const report = await engine.push({ snapshotId: 'adv15-cost-2' });
    assert.equal(report.ok, true, `必须成功：${report.message ?? ''}`);
    assert.deepEqual(report.preservedRemoteSections, ['attachments'], '本用例只需一个沿用分区');
    assert.deepEqual(transport.downloads, ['adv15-cost-1'], '同一个远端快照只下载一次（多个沿用分区共用）');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});
test('ADV-18：隔离路径带远端会话副本 ⇒ 照常推送但会话台账扣下（不写对端单元集、不出墓碑）', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv18-'));
  const peerState = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv18-peer-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\hank');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    const transport = new MemSyncTransport();
    const engine = engineOf(ctx, transport, stateDir);

    const first = await engine.push({ snapshotId: 'adv18-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);

    // 对端推进：**多一个会话单元**（--proj--/session-b）——这才能让「台账写成对端单元集」的后果可观测
    const peerCtx = makeContext('win32', 'C:\\Users\\iris');
    await peerCtx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    peerCtx.fs.setMtime(LOG_REL, 1000);
    await peerCtx.fs.writeFile('sessions/--proj--/session-b/session.jsonl.zstd', logBytes([ID_B]));
    peerCtx.fs.setMtime('sessions/--proj--/session-b/session.jsonl.zstd', 1000);
    await peerCtx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    await peerCtx.fs.writeFile(OBJ(HEX_B), Buffer.from('B', 'utf8'));
    const peerPush = await engineOf(peerCtx, transport, peerState).push({ snapshotId: 'adv18-remote' });
    assert.equal(peerPush.ok, true, `对端推送必须成功：${peerPush.message ?? ''}`);
    assert.equal(peerPush.snapshotId, 'adv18-remote');

    // 本机挂上待裁决（sessions 在磁盘待裁决）+ 显式扣下 sessions ⇒ 走隔离；另加一处真改动保证有 target
    const before = await loadSyncState(stateDir);
    const unitsBefore = before.sessionUnits;
    await saveSyncState(stateDir, {
      ...before,
      pendingMerge: { remoteSnapshotId: 'adv18-remote', sections: ['sessions'], since: '2026-08-16T00:00:00.000Z' },
    });
    await ctx.fs.writeFile('skills/notes.md', Buffer.from('# notes', 'utf8'));
    const metasBefore = transport.metas.length;

    const report = await engine.push({ snapshotId: 'adv18-isolated', skipSections: ['sessions'] });
    assert.equal(report.ok, true, `隔离推送照常成功（拒绝会让多设备自动同步长期卡死）：${report.message ?? ''}`);
    assert.equal(transport.metas.length, metasBefore + 1, '必须真的发布新快照');

    // ① 快照里是远端会话副本（不抹掉对端内容），但不算「本轮真推」
    const uploaded = transport.snapshots.get('adv18-isolated');
    assert.ok(uploaded !== undefined);
    const carriedSessions = (uploaded.sections as Partial<Record<SectionId, SectionData>>).sessions;
    const remoteSessions = (transport.snapshots.get('adv18-remote')?.sections as Partial<Record<SectionId, SectionData>> | undefined)?.sessions;
    assert.ok(carriedSessions !== undefined && remoteSessions !== undefined, '两边都必须有 sessions');
    assert.equal(hashSection(carriedSessions), hashSection(remoteSessions), '快照带的是远端那份原件');
    assert.equal(report.sections.includes('sessions'), false, '不算本轮真推的分区');

    // ② 台账扣下：不得把对端单元集写进 state.sessionUnits，且不出墓碑
    const after = await loadSyncState(stateDir);
    assert.deepEqual(after.sessionUnits, unitsBefore, '会话台账必须一个单元都不动');
    assert.equal((after.sessionUnits ?? []).some((u) => u.includes('session-b')), false, '绝不写入对端独有单元');
    assert.deepEqual(uploaded.manifest.deletedSessions ?? [], [], '不写台账 ⇒ 也不得冒出新墓碑');
    assert.ok(
      (report.warnings ?? []).some((w) => w.includes('会话台账本轮不推进')),
      `必须说明台账被扣下：${(report.warnings ?? []).join(' | ')}`,
    );
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
    await fs.rm(peerState, { recursive: true, force: true });
  }
});

test('ADV-19：skipped=unchanged 时沿用字段照报，文案不再声称「快照里已改用远端副本」', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\jane', 'dcm-adv19-');
  try {
    const first = await engine.push({ snapshotId: 'adv19-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);

    await bumpSessionLog(ctx, [ID_A], 'edit-1', 1500);
    const state0 = await loadSyncState(stateDir);
    await saveSyncState(stateDir, { ...state0, unlandedSections: ['attachments'] satisfies SectionId[] });

    const upload = await engine.push({ snapshotId: 'adv19-2' });
    assert.equal(upload.ok, true, `必须成功：${upload.message ?? ''}`);
    assert.deepEqual(upload.preservedRemoteSections, ['attachments'], '先制造一次真实的沿用推送');
    const hashAfterUpload = (await loadSyncState(stateDir)).sections.attachments?.hash;

    // 立刻再推一次：本机没有任何新内容 ⇒ 走 unchanged 快路径（不建新快照），但沿用事实仍在
    const metasBefore = transport.metas.length;
    const again = await engine.push({ snapshotId: 'adv19-3' });
    assert.equal(again.ok, true, `必须成功：${again.message ?? ''}`);
    assert.equal(again.skipped, 'unchanged', '本机无改动 ⇒ 内容一致快路径');
    assert.equal(transport.metas.length, metasBefore, 'unchanged 分支不得发布新快照');
    assert.deepEqual(again.preservedRemoteSections, ['attachments'], '没有新快照也要报告「哪些分区沿用着远端副本」');
    assert.equal(again.droppedRemoteSections, undefined, '不是窄化');
    const warnings = again.warnings ?? [];
    assert.ok(warnings.some((w) => w.includes('远端最新快照里那份原样保留')), `沿用说明必须与实际一致：${warnings.join(' | ')}`);
    assert.equal(warnings.some((w) => w.includes('快照里改用')), false, '不得声称「已改用」——本轮根本没上传');
    assert.equal((await loadSyncState(stateDir)).sections.attachments?.hash, hashAfterUpload, '基线仍不推进');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-20：force 覆盖「清单不可见」的远端 ⇒ ok:true 且明说会丢弃其分区', async () => {
  const { ctx, transport, engine, stateDir } = await setup('C:\\Users\\kara', 'dcm-adv20-');
  try {
    const first = await engine.push({ snapshotId: 'adv20-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);

    // 远端最新快照的「清单不可见」：与加密快照同一可见性形状（manifest.sectionIds 有、meta.sections 恒空）
    await bumpSessionLog(ctx, [ID_A], 'edit-1', 1500);
    hideRemoteSections(transport);
    for (const meta of transport.metas) (meta.manifest as { encrypted?: boolean }).encrypted = true;

    const metasBefore = transport.metas.length;
    const report = await engine.push({ snapshotId: 'adv20-forced', force: true });
    assert.equal(report.ok, true, `force 语义不变（仍然覆盖）：${report.message ?? ''}`);
    assert.equal(transport.metas.length, metasBefore + 1, 'force 必须真的发布新快照');
    assert.ok(
      (report.warnings ?? []).some((w) => w.includes('force 强制覆盖')),
      `必须出风险句：${(report.warnings ?? []).join(' | ')}`,
    );
    assert.equal(report.droppedRemoteSections, undefined, '清单不可见 ⇒ 结构性报不出具体分区（这正是要提示的原因）');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});
