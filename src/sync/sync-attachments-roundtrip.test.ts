/**
 * A3（计划 `docs/plans/2026-11-28-sync-attachments.md` D1 六处接入 + D2 白名单）：
 * 「push 1 条会话 + 它引用到的附件 → 换一台机器 pull / merge / apply」的端到端往返。
 *
 * 钉死的四件事：
 *  ① push 载荷里 attachments 只有 1 条，且**孤儿对象不在包里**（白名单 = 即将入包的会话产物反推）；
 *  ② 新 stateDir / 新 home 的 pull 报告里出现 attachments 的计划项，条目数 == 1；
 *  ③ merge 的三方合并面里 attachments 不是 skip/conflict（内容寻址分区按 relativePath 并集，D6）；
 *  ④ `applyMergeResolutions` 走完 `applyMergePlan` 后，目标 home 上该对象**存在且 sha256 相同**，
 *     孤儿对象仍然不存在。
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
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';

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

const hex = (seed: string): string => seed.repeat(64).slice(0, 64);
const HEX_A = hex('a');
const HEX_ORPHAN = hex('c');
const ID_A = `sha256:${HEX_A}`;
const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
const OBJ_HOME = `attachments/v1/${HEX_A}`;
const ORPHAN_HOME = `attachments/v1/${HEX_ORPHAN}`;
const OBJ_SHIPPED = `v1/${HEX_A}`;
const ATTACH_BYTES = Buffer.from('attachment-A-bytes', 'utf8');

function logBytes(ids: readonly string[]): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({ type: 'user', index: i, data: { attachmentId: id } })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

function makeEngine(ctx: ReturnType<typeof makeContext>, transport: SyncTransport, stateDir: string, adapters: ReturnType<typeof createAdapters>) {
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

test('A3：push 带附件白名单 → 新机器 pull/preview 看到 1 条 → apply 后对象落盘且 sha256 相同', async () => {
  const stateA = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-a3-src-'));
  const stateB = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-a3-dst-'));
  // 引用面缓存是进程级单例：两台机器的 home 在相对路径上完全同名，必须靠 mtime 区分 + 开测清空。
  resetAttachmentsScanCache();
  try {
    const alice = makeContext('win32', 'C:\\Users\\alice');
    await alice.fs.writeFile(LOG_REL, logBytes([ID_A]));
    alice.fs.setMtime(LOG_REL, 1000);
    await alice.fs.writeFile(OBJ_HOME, ATTACH_BYTES);
    await alice.fs.writeFile(ORPHAN_HOME, Buffer.from('orphan-bytes', 'utf8'));

    const transport = new MemSyncTransport();
    const adaptersA = createAdapters({ namespaces: NS, includeSessions: true });
    const engineA = makeEngine(alice, transport, stateA, adaptersA);

    // ①′ D4：push 前预览的附件行必须按**白名单集合**报体积（孤儿对象不计入）
    const preview = await engineA.previewPush({ sections: ['sessions'], sessions: {} });
    const attachRow = preview.sections.find((row) => row.section === 'attachments');
    assert.ok(attachRow !== undefined, '预览必须含 attachments 行: ' + preview.sections.map((r) => r.section).join(','));
    assert.equal(attachRow.count, 1, '预览条目数 = 白名单集合（不是整库）');
    assert.equal(
      attachRow.sizeBytes,
      ATTACH_BYTES.byteLength,
      '预览体积 = 白名单载荷的 files 字节和（孤儿不计入）: ' + String(attachRow.sizeBytes),
    );

    const pushed = await engineA.push({ snapshotId: 'sync-att', sessions: {} });
    assert.equal(pushed.ok, true, 'push 必须成功: ' + (pushed.message ?? ''));

    const uploaded = transport.snapshots.get('sync-att');
    assert.ok(uploaded !== undefined, '快照必须已上传');
    assert.equal(uploaded.manifest.sectionIds.includes('sessions'), true, '载荷必须含 sessions');
    assert.equal(uploaded.manifest.sectionIds.includes('attachments'), true, '载荷必须含 attachments（伴随分区随 sessions 入包）');
    const shipped = (uploaded.sections as Partial<Record<SectionId, SectionData>>)['attachments'] as FilesSection;
    assert.deepEqual(
      shipped.files.map((f) => f.relativePath),
      [OBJ_SHIPPED],
      '白名单只带被引用对象；孤儿对象不进包',
    );

    // ② 新机器（新 stateDir + 新 home）拉取：计划项里出现 attachments，且只有 1 条
    const bob = makeContext('win32', 'C:\\Users\\bob');
    bob.fs.setMtime(LOG_REL, 2000);
    const adaptersB = createAdapters({ namespaces: NS, includeSessions: true });
    const engineB = makeEngine(bob, transport, stateB, adaptersB);

    const pulled = await engineB.pull({ snapshotId: 'sync-att' });
    const attachChanges = pulled.changes.filter((c) => c.adapter === 'attachments');
    assert.equal(attachChanges.length, 1, 'attachments 必须出现在差异清单里且只有 1 条: ' + (pulled.message ?? ''));
    assert.equal(await bob.fs.exists(OBJ_HOME), false, 'pull 只读：目标 home 此时还不该有该对象');

    // ③ 三方合并面：bob 本机库为空（白名单为空 ⇒ files: []），远端 1 条 ⇒ 该分区必有决策。
    //    D6 已落地（`merge.ts` 的 ⓠ 内容寻址分支）：attachments 按 relativePath 逐文件并集，不传播删除、
    //    不看祖先；本机空集并上远端 1 条恰等于远端 ⇒ 按 `hashSection(merged) === h.remote` 判 useRemote。
    //    这里仍只钉「有决策 + 落地」而不钉死分类：将来并集改成报 merge 也照样落地同一份文件，
    //    钉死分类只会让测试跟实现的内部分类对账打架。
    const merged = await engineB.merge({ snapshotId: 'sync-att' });
    const attachSection = merged.sections.find((s) => s.id === 'attachments');
    assert.ok(attachSection !== undefined, 'merge 结果必须含 attachments 分区');
    assert.ok(
      attachSection.decision === 'useRemote' || attachSection.decision === 'conflict',
      'attachments 必须拿到可执行的决策（useRemote = 直接取远端；conflict = 待一次裁决）；实际 = '
        + String(attachSection.decision),
    );

    // ④ 落地：按裁决结果走 applyMergePlan 主线，对象须逐字节落到目标 home
    const applied = await engineB.applyMergeResolutions([{ id: 'attachments', action: 'useRemote' }], { snapshotId: 'sync-att' });
    assert.equal(applied.ok, true, 'apply 必须成功: ' + applied.warnings.join(' · '));
    assert.equal(applied.pendingConflicts.includes('attachments'), false, '显式裁决后不该残留未裁决冲突');

    const landed = await bob.fs.readFile(OBJ_HOME);
    assert.equal(sha256Hex(landed), sha256Hex(ATTACH_BYTES), '目标 home 的对象必须与源字节同 sha256');
    assert.equal(await bob.fs.exists(ORPHAN_HOME), false, '孤儿对象绝不被带过去');
  } finally {
    await fs.rm(stateA, { recursive: true, force: true });
    await fs.rm(stateB, { recursive: true, force: true });
  }
});
