/**
 * ADV-12（对抗测试第 3 轮，medium）：**导出失败 ≠ 该分区没了**。
 *
 * 复现的真实链路：首推带附件成功 → 列举附件目录 EACCES → `hasLocalChanges()` 因 ADV-8 返回 true
 * ⇒ 自动同步每轮都 `push()` → 这一轮 push **成功发布**了一份不含 attachments 的快照
 * （`manifest.sectionIds` 里没有该分区）⇒ 新设备 pull 它即缺附件；恢复权限后基线没动、也没有任何
 * 记录记住「远端已缺这个分区」⇒ `hasLocalChanges()` 回到 false ⇒ 永不再补推。
 *
 * 钉死的三件事：
 *  ① 远端最新快照带着 attachments、而本轮导不出它 ⇒ `push()` 必须 `ok:false`、`snapshotId === ''`、
 *     **零远端写入**（快照数不变）、`sync-state.json` 里该分区的基线哈希不变；
 *  ② 修好权限（并真的产生了新附件）后 `hasLocalChanges() === true`，再 `push()` 能把附件补回去；
 *  ③ **首次推送**就失败（远端根本没有该分区）⇒ 保持旧行为：`ok:true`、其它分区照常发布
 *     —— 不能因为「远端没有」而阻断初次同步。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';

import { SyncEngine } from './sync-engine.ts';
import { loadSyncState, saveSyncState } from './sync-state.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { computeSnapshotMeta } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import type { HostContext } from '../core/types.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';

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
const ID_A = `sha256:${HEX_A}`;
const ID_B = `sha256:${HEX_B}`;

const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
const OBJ = (h: string): string => `attachments/v1/${h}`;
const SHIPPED = (h: string): string => `v1/${h}`;

/** 真 zstd 帧（`.zstd` 名字会真解压，假帧会被判「读不出」并退回整库）。 */
function logBytes(ids: readonly string[]): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({ type: 'user', index: i, data: { attachmentId: id } })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

interface Broken {
  restore: () => void;
  /** 本次「坏窗口」里列举附件的调用次数（确认失败确实来自这条路径）。 */
  calls: () => number;
}

/**
 * 让 `listRecursive('attachments'…)` 抛 EACCES（模拟权限/磁盘故障）。
 * 只拦附件目录：sessions 等其它分区照常可读 —— 这正是 ADV-12 的危险形状（部分成功）。
 */
function breakAttachmentsListing(ctx: HostContext): Broken {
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

function engineOf(ctx: HostContext, transport: MemSyncTransport, stateDir: string): SyncEngine {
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

test('ADV-12 / ADV-16：远端带着 attachments 而本轮导不出 ⇒ 沿用远端副本（不再整轮拒绝），修好后再补推', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv12-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));

    const transport = new MemSyncTransport();
    const engine = engineOf(ctx, transport, stateDir);

    // 首推：附件正常入包
    const first = await engine.push({ snapshotId: 'adv12-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    assert.deepEqual(shippedFiles(transport.snapshots.get('adv12-1')), [SHIPPED(HEX_A)]);
    const metasAfterFirst = transport.metas.length;
    const hashAfterFirst = (await loadSyncState(stateDir)).sections.attachments?.hash;
    assert.ok(hashAfterFirst !== undefined && hashAfterFirst !== '', '首推必须记下 attachments 基线');

    // 坏窗口：附件目录列举 EACCES；期间用户又产生了一个新附件 B（本机看不到它）
    const broken = breakAttachmentsListing(ctx);
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A, ID_B]));
    ctx.fs.setMtime(LOG_REL, 2000);
    await ctx.fs.writeFile(OBJ(HEX_B), Buffer.from('B', 'utf8'));

    // ADV-8：读不出 ≠ 没变化 ⇒ 自动同步这一轮会真的发起 push
    assert.equal(await engine.hasLocalChanges(), true, '读不出附件时必须报「有改动」，否则永不自愈');

    const preserved = await engine.push({ snapshotId: 'adv12-2' });
    assert.equal(preserved.ok, true, 'ADV-16：远端有明文副本 ⇒ 沿用远端那份，不再整轮拒绝');
    assert.deepEqual(preserved.preservedRemoteSections, ['attachments'], '报告必须点名沿用的分区');
    assert.equal(transport.metas.length, metasAfterFirst + 1, '沿用也要发布一份新快照（不是零写入）');
    const carried = transport.snapshots.get('adv12-2');
    assert.equal(carried?.manifest.sectionIds.includes('attachments'), true, '沿用分区必须在快照里（否则这次上传就把它抹掉了）');
    assert.deepEqual(shippedFiles(carried), [SHIPPED(HEX_A)], '沿用远端那份（本机这轮读不到 B，不许假装推上去）');
    assert.equal((await loadSyncState(stateDir)).sections.attachments?.hash, hashAfterFirst, '沿用不推进基线');
    assert.ok(
      (preserved.warnings ?? []).some((w) => w.includes('attachments') && w.includes('原样保留')),
      `文案必须说清「沿用远端副本」：${JSON.stringify(preserved.warnings)}`,
    );
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');

    // 修好权限：新增的被引用附件让载荷与基线不同 ⇒ 有改动，再推能把 A、B 都补回
    broken.restore();
    assert.equal(await engine.hasLocalChanges(), true, '恢复后仍带着未同步的附件改动 ⇒ 有改动');
    const healer = await engine.push({ snapshotId: 'adv12-3' });
    assert.equal(healer.ok, true, `修好后必须能推：${healer.message ?? ''}`);
    const healed = transport.snapshots.get('adv12-3');
    assert.deepEqual([...shippedFiles(healed)].sort(), [SHIPPED(HEX_A), SHIPPED(HEX_B)].sort(), 'A 与 B 都必须补进载荷');
    assert.deepEqual(transport.metas.at(-1)?.sections['attachments'] !== undefined, true, '远端最新快照必须重新带上附件');    assert.equal(await engine.hasLocalChanges(), false, '补齐后回到「无改动」');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-12：首次推送就导不出附件（远端没有该分区）⇒ 保持旧行为，其它分区照常发布', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv12-first-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    await ctx.fs.writeFile('theme/current.json', Buffer.from(JSON.stringify({ theme: 'dark' }), 'utf8'));

    const transport = new MemSyncTransport();
    const engine = engineOf(ctx, transport, stateDir);
    const broken = breakAttachmentsListing(ctx);

    const report = await engine.push({ snapshotId: 'adv12-first' });
    assert.equal(report.ok, true, `远端没有该分区 ⇒ 不拦（初次同步不能被阻断）：${report.message ?? ''}`);
    const snapshot = transport.snapshots.get('adv12-first');
    assert.ok(snapshot !== undefined, '必须照常发布快照');
    assert.equal(snapshot.manifest.sectionIds.includes('attachments'), false, '导不出的分区不在快照里');
    assert.ok(snapshot.manifest.sectionIds.length > 0, '其它分区必须照常发布');
    assert.ok((report.warnings ?? []).length > 0, '失败必须留下告警（不能静默少带）');
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

/**
 * 模拟加密通道：`transport.ts` 对加密快照不暴露分区清单（`meta.sections` 恒空）。
 * 这里把已发布快照的清单抹空，等价于「远端看得见快照、看不见里面有哪些分区」。
 */
function hideRemoteSections(transport: MemSyncTransport): void {
  for (const meta of transport.metas) {
    (meta as unknown as { sections: Partial<Record<SectionId, unknown>> }).sections = {};
  }
}

test('ADV-12：加密快照（远端清单不可见）但本机基线带着 attachments ⇒ 仍然整轮拒绝', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv12-enc-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\carol');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));

    const transport = new MemSyncTransport();
    const engine = engineOf(ctx, transport, stateDir);

    const first = await engine.push({ snapshotId: 'adv12-enc-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    const metasAfterFirst = transport.metas.length;
    const hashAfterFirst = (await loadSyncState(stateDir)).sections.attachments?.hash;
    assert.ok(hashAfterFirst !== undefined, '首推必须记下 attachments 基线');

    // 加密通道：远端清单恒空；本机基线仍然记得「上一轮推上去过 attachments」
    hideRemoteSections(transport);
    assert.deepEqual(transport.metas.at(-1)?.sections, {}, '夹具前提：远端分区清单不可见');

    const broken = breakAttachmentsListing(ctx);
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A, ID_B]));
    ctx.fs.setMtime(LOG_REL, 2000);
    await ctx.fs.writeFile(OBJ(HEX_B), Buffer.from('B', 'utf8'));
    assert.equal(await engine.hasLocalChanges(), true, '坏窗口里必须报「有改动」');

    const blocked = await engine.push({ snapshotId: 'adv12-enc-2' });
    assert.equal(blocked.ok, false, '远端清单空但基线带着 ⇒ 必须拒绝（否则加密通道上这条守卫形同虚设）');
    assert.equal(blocked.snapshotId, '', '拒绝时不得返回快照 id');
    assert.equal(transport.metas.length, metasAfterFirst, '零远端写入：不得发布任何快照');
    assert.equal((await loadSyncState(stateDir)).sections.attachments?.hash, hashAfterFirst, '基线不得被推进');
    assert.ok((blocked.message ?? '').includes('attachments'), `文案必须点名分区：${blocked.message ?? '(空)'}`);
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

test('ADV-12：本机基线也没有、远端清单也空 ⇒ 不拦（首次同步语义不变）', async () => {
  const firstDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv12-seed-'));
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv12-noenc-'));
  resetAttachmentsScanCache();
  try {
    // 远端已有快照，但清单不可见（加密形态）
    const seedCtx = makeContext('win32', 'C:\\Users\\dave');
    await seedCtx.fs.writeFile('theme/current.json', Buffer.from(JSON.stringify({ theme: 'dark' }), 'utf8'));
    const transport = new MemSyncTransport();
    const seed = await engineOf(seedCtx, transport, firstDir).push({ snapshotId: 'adv12-seed' });
    assert.equal(seed.ok, true, `播种快照必须成功：${seed.message ?? ''}`);
    hideRemoteSections(transport);

    // 本机是一台全新机器：没有 sync-state 基线；附件又正好导不出
    const ctx = makeContext('win32', 'C:\\Users\\erin');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    const engine = engineOf(ctx, transport, stateDir);
    const broken = breakAttachmentsListing(ctx);

    const report = await engine.push({ snapshotId: 'adv12-noenc' });
    assert.equal(report.ok, true, `两边都没有该分区的痕迹 ⇒ 不拦：${report.message ?? ''}`);
    assert.equal(transport.snapshots.get('adv12-noenc')?.manifest.sectionIds.includes('attachments'), false, '导不出的分区不在快照里');
    assert.ok((report.warnings ?? []).length > 0, '失败必须留下告警');
    assert.ok(broken.calls() > 0, '失败必须真的来自附件目录列举');
  } finally {
    await fs.rm(firstDir, { recursive: true, force: true });
    await fs.rm(stateDir, { recursive: true, force: true });
  }
});

/**
 * ADV-14（low，可用性）：守卫不能把「走隔离的推送」也一起拦掉。
 *
 * 事实链：`buildConflictIsolatedSnapshot`（`partial-conflict-push.ts`）对 `localData === undefined` 的分区
 * **沿用远端副本**，而导出失败的分区必不在 `plainSections` 里 ⇒ 隔离快照照样带着远端那份 ⇒ 上传不会抹掉它。
 * 所以有 carryOver 时不拦：否则用户一有未裁决冲突，连其它分区的改动都推不上去，autosync 会每轮记 failed。
 */
test('ADV-14：有未裁决冲突走隔离推送时，导出失败的分区沿用远端副本 ⇒ 不拦（其它改动照常上行）', async () => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv14-'));
  const bobState = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-adv14-bobstate-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\frank');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    const transport = new MemSyncTransport();
    const engine = engineOf(ctx, transport, stateDir);

    // ① 本机首推（附件入包），基线就位
    const first = await engine.push({ snapshotId: 'adv14-1' });
    assert.equal(first.ok, true, `首推必须成功：${first.message ?? ''}`);
    assert.equal(first.snapshotId, 'adv14-1');

    // ② 对端推进：会话字节与首推那份不同（否则 diffSnapshotContent 判 same-content ⇒ 不建新快照、基线指针不落后，
    //    本用例就走不到隔离），并带着同一份附件
    const bobCtx = makeContext('win32', 'C:\\Users\\bobdee');
    await bobCtx.fs.writeFile(LOG_REL, logBytes([ID_A, ID_A]));
    bobCtx.fs.setMtime(LOG_REL, 1000);
    await bobCtx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    const bobPush = await engineOf(bobCtx, transport, bobState).push({ snapshotId: 'adv14-remote' });
    assert.equal(bobPush.ok, true, `对端推送必须成功：${bobPush.message ?? ''}`);
    assert.equal(bobPush.snapshotId, 'adv14-remote', '对端必须真的建了新快照（不是 same-content 收养）');
    const remoteSnap = transport.snapshots.get('adv14-remote');
    assert.deepEqual(shippedFiles(remoteSnap), [SHIPPED(HEX_A)], '对端快照必须带着附件（否则本用例证明不了「沿用」）');

    // ③ 本机挂上待裁决（ui 冲突，指针指向对端快照），同时制造本机真改动（另一个会话没碰的分区）+ 附件读不出
    const before = await loadSyncState(stateDir);
    await saveSyncState(stateDir, {
      ...before,
      pendingMerge: { remoteSnapshotId: 'adv14-remote', sections: ['ui'], since: '2026-08-16T00:00:00.000Z' },
    });
    await ctx.fs.writeFile('skills/notes.md', Buffer.from('# notes', 'utf8'));
    const broken = breakAttachmentsListing(ctx);
    const metasBefore = transport.metas.length;

    const report = await engine.push({ snapshotId: 'adv14-isolated', skipSections: ['ui'] });
    assert.equal(report.ok, true, `走隔离时不得被「导出失败」整轮拒掉：${report.message ?? ''}`);
    assert.ok(broken.calls() > 0, '附件必须真的读不出（否则本用例没走到守卫）');
    assert.ok(transport.metas.length > metasBefore, '必须真的上传了新快照');
    const pushed = transport.snapshots.get('adv14-isolated');
    assert.ok(pushed !== undefined, '快照必须已发布');
    assert.ok(
      pushed.manifest.sectionIds.includes('attachments'),
      `隔离快照必须沿用远端那份附件（sectionIds = ${pushed.manifest.sectionIds.join(',')}）`,
    );
    assert.deepEqual(shippedFiles(pushed), [SHIPPED(HEX_A)], '沿用 = 远端那份原件，不是空集合');

    // ④ 反向（ADV-16 收口后的新语义）：没有 carryOver 时**不再整轮拒绝** —— 远端最新快照带着明文副本
    //    ⇒ 沿用那份；与 ③ 的差别只是「这次不是隔离推送」，结论必须相同（否则用户只能靠冲突才能推上去）。
    const aligned = await loadSyncState(stateDir);
    await saveSyncState(stateDir, { ...aligned, pendingMerge: undefined });
    const hashBefore = (await loadSyncState(stateDir)).sections.attachments?.hash;
    await ctx.fs.writeFile('skills/more.md', Buffer.from('# more', 'utf8'));
    const metasBefore2 = transport.metas.length;
    const carried = await engine.push({ skipSections: ['ui'] });
    assert.equal(carried.ok, true, `远端有明文副本 ⇒ 沿用而不是拒绝：${carried.message ?? ''}`);
    assert.deepEqual(carried.preservedRemoteSections, ['attachments'], '必须点名沿用的分区');
    assert.equal(transport.metas.length, metasBefore2 + 1, '恰好发布一份新快照');
    const carriedSnap = transport.snapshots.get(carried.snapshotId);
    assert.equal(carriedSnap?.manifest.sectionIds.includes('attachments'), true, '沿用分区必须在快照里');
    assert.deepEqual(shippedFiles(carriedSnap), [SHIPPED(HEX_A)], '沿用 = 远端那份原件，不是空集合');
    assert.equal((await loadSyncState(stateDir)).sections.attachments?.hash, hashBefore, '沿用不推进基线');
  } finally {
    await fs.rm(stateDir, { recursive: true, force: true });
    await fs.rm(bobState, { recursive: true, force: true });
  }
});
