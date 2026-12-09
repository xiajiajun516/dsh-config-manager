/**
 * ADV-1（对抗测试）：附件「载荷自洽」—— 引用面索引按 `mtime + size` 采信，**看不见等长改写**。
 *
 * 复现路径（审计实测）：一条会话日志引用 `sha256:A`、`setMtime(1000)` → push 载荷 `[v1/A]` →
 * **等长**改写该日志为引用 `sha256:B`（时间还是 1000、大小一模一样）→ 索引两条缓存都判定「没变」，
 * 于是 `previewPush()` 与 `push()` 仍然只带 A、零告警：推出去的快照里会话引用了 B，**悬空**。
 *
 * 这里钉死两件事：
 *  ① 等长改写 + mtime 不变 ⇒ 载荷（与预览的体积/条数）必须跟着换成 B，并给出「补带」告警；
 *     同时 sessions 在一次 push 里仍只导一次（§5 硬要求 1 的探针不因这层复核而破）；
 *  ② 引用的对象**不在本机** ⇒ 只告警、不阻断推送（`ok === true`，载荷里没有它）。
 *
 * 夹具为什么用**明文**日志：这层复核读的是「即将入包的那份字节」（`refsOfLogBytes`，无 zstd 魔数时
 * 直接按文本抽引用），明文才能构造出「字节数完全相同」的改写 —— 正是索引失效的充要条件。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';

import { SyncEngine } from './sync-engine.ts';
import { SectionExporter, refProbeDecodeCount, resetRefProbeCache } from './section-export.ts';
import { defaultSecretScanner } from '../core/exporter.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { computeSnapshotMeta } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { AttachmentsAdapter, resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';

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
const HEX_B = hex('b');
const HEX_C = hex('c');
const ID_A = `sha256:${HEX_A}`;
const ID_B = `sha256:${HEX_B}`;
const ID_C = `sha256:${HEX_C}`;

const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
/** home 相对路径（落盘位置）。 */
const OBJ = (h: string): string => `attachments/v1/${h}`;
/** 导出产物里的相对路径（相对 attachments 根目录）。 */
const SHIPPED = (h: string): string => `v1/${h}`;

/**
 * 会话日志夹具：真 zstd 帧（引用面解析对非 zstd 字节直接判损坏 ⇒ 不能拿明文冒充日志）。
 *
 * 等长性是本用例的关键 —— 只替换 64 位 hex 里的字符，明文与压缩帧的字节数都不变，
 * 于是「mtime + size」这把缓存键纹丝不动（这就是 ADV-1 的复现前提）。
 */
function logBytes(ids: readonly string[]): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({ type: 'user', index: i, data: { attachmentId: id } })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

interface Probe<T> {
  calls: () => number;
  sections: ExportSection<T>[];
}

/** 给 adapter 实例挂自有 `export` 做计数（不改原型，不动适配器源码）。 */
function instrument<T>(adapter: ConfigAdapter<T>): Probe<T> {
  const original = adapter.export.bind(adapter);
  const sections: ExportSection<T>[] = [];
  let calls = 0;
  (adapter as unknown as { export: unknown }).export = async (ctx: HostContext, options: ExportOptions): Promise<ExportSection<T>> => {
    calls += 1;
    const section = await original(ctx, options);
    sections.push(section);
    return section;
  };
  return { calls: () => calls, sections };
}

function filesOf(section: ExportSection<FilesSection>): string[] {
  return section.data.files.map((f) => f.relativePath);
}

/** 一套最小引擎 + 两条探针（sessions / attachments）。 */
function makeRig(ctx: HostContext, stateDir: string, adapters = createAdapters({ namespaces: NS, includeSessions: true })) {
  const sessions = adapters.find((a) => a.id === 'sessions');
  const attachments = adapters.find((a) => a.id === 'attachments');
  assert.ok(sessions !== undefined, 'includeSessions: true 必须带 sessions 适配器');
  assert.ok(attachments !== undefined, 'includeSessions: true 必须带 attachments 适配器');
  const sessionsProbe = instrument<FilesSection>(sessions as ConfigAdapter<FilesSection>);
  const attachProbe = instrument<FilesSection>(attachments as ConfigAdapter<FilesSection>);
  const transport = new MemSyncTransport();
  const engine = new SyncEngine({
    ctx,
    transport,
    stateDir,
    adapters,
    importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
    now: () => new Date('2026-08-16T12:00:00.000Z'),
    optInSections: ['sessions'] satisfies SectionId[],
  } as ConstructorParameters<typeof SyncEngine>[0]);
  return { engine, sessionsProbe, attachProbe };
}

test('ADV-1：等长改写会话日志且 mtime 不变 ⇒ 载荷必须跟着换（不是静默少带）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv1-'));
  // 引用面缓存是进程级单例：跨用例必须显式清空
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    const bytesA = Buffer.from('AAAA', 'utf8');
    const bytesB = Buffer.from('BB', 'utf8');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    // mtime 恒定是本用例的前提：索引键 = mtime + size，两者都不许变
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), bytesA);

    const { engine, sessionsProbe, attachProbe } = makeRig(ctx, tmp);

    // ① 首次推送：载荷只带 A
    const first = await engine.push({ snapshotId: 'adv1-1', sessions: {} });
    assert.equal(first.ok, true, '首次 push 必须成功');
    const firstAttach = attachProbe.sections.at(-1);
    assert.ok(firstAttach !== undefined);
    assert.deepEqual(filesOf(firstAttach), [SHIPPED(HEX_A)], '首次载荷只含 A');

    // ② 等长改写：同字节数、同 mtime，只有引用的 id 换了 —— 索引（mtime+size）完全看不出来
    const rewritten = logBytes([ID_B]);
    assert.equal(rewritten.byteLength, logBytes([ID_A]).byteLength, '夹具前提：改写必须等长');
    await ctx.fs.writeFile(LOG_REL, rewritten);
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_B), bytesB);

    // ③ 推送：载荷必须是 B —— 这才是「推出去的快照与入包会话自洽」
    //    （先做 push 而不是先做 preview：本来就只有**一次**复核机会 —— 校验过索引后盘面就自洽了，
    //     先跑 preview 会把这次修正用掉，之后 push 只是照常读到正确结果，反而证明不了复核存在。）
    const beforeSessions = sessionsProbe.calls();
    const beforeAttach = attachProbe.calls();
    const second = await engine.push({ snapshotId: 'adv1-2', sessions: {} });
    assert.equal(second.ok, true, '复核层不得阻断正常推送');
    assert.equal(sessionsProbe.calls() - beforeSessions, 1, '探针：一次 push 中 sessions 仍只导一次（复核不吃二次导出）');
    assert.ok(
      attachProbe.calls() - beforeAttach >= 2,
      '复核触发一次强制重导（≥2 次 attachments 导出）；实测 delta=' + (attachProbe.calls() - beforeAttach),
    );
    const secondAttach = attachProbe.sections.at(-1);
    assert.ok(secondAttach !== undefined);
    assert.deepEqual(filesOf(secondAttach), [SHIPPED(HEX_B)], '载荷必须换成 B（只带 A 就是悬空引用）');
    assert.equal(
      second.warnings.some((w) => w.includes('补带')),
      true,
      '必须如实告警「补带 N 个被引用对象」：' + second.warnings.join(' | '),
    );

    // ④ 预览：条数 1、体积必须是 B 的字节数（A 是 4 字节、B 是 2 字节 ⇒ 数字能区分是谁）
    const preview = await engine.previewPush({ sections: ['sessions'], sessions: {} });
    assert.equal(preview.ok, true, '预览必须成功');
    const row = preview.sections.find((s) => s.section === 'attachments');
    assert.ok(row !== undefined, '预览必须含 attachments 行');
    assert.equal(row.count, 1, '预览条数 1；实测 count=' + row.count);
    assert.equal(row.sizeBytes, bytesB.byteLength, '预览体积必须按 B 算（按 A 算就是 4 字节）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('ADV-1：被引用对象不在本机 ⇒ 只告警，不阻断推送', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv1-missing-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_C]));
    ctx.fs.setMtime(LOG_REL, 1000);
    // 故意**不写** C 的对象文件：引用存在、对象不存在（用户清过缓存 / 对象被外部删掉）

    const { engine, sessionsProbe, attachProbe } = makeRig(ctx, tmp);
    const beforeSessions = sessionsProbe.calls();
    const beforeAttach = attachProbe.calls();
    const report = await engine.push({ snapshotId: 'adv1-missing', sessions: {} });

    assert.equal(report.ok, true, '缺对象不阻断推送（降级为告警）');
    assert.equal(sessionsProbe.calls() - beforeSessions, 1, '探针：sessions 仍只导一次');
    assert.ok(attachProbe.calls() - beforeAttach >= 2, '复核只重导一次（含首次导出共 ≥2 次，且不循环）；实测 delta=' + (attachProbe.calls() - beforeAttach) + ' warnings=' + report.warnings.join(' | '));
    const attach = attachProbe.sections.at(-1);
    assert.ok(attach !== undefined);
    assert.deepEqual(filesOf(attach), [], '载荷里没有 C（本机没有它，编不出来）');
    assert.equal(
      report.warnings.some((w) => w.includes('不在本机')),
      true,
      '必须告警「N 个被引用对象不在本机」：' + report.warnings.join(' | '),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/** 单分区额度压到 10 字节：16 字节的对象整块剔除（真 2 GiB 造不出来，同 attachments 体积阈值测试的做法）。 */
class TinyAttachments extends AttachmentsAdapter {
  protected override sectionByteLimit(): number {
    return 10;
  }
}

/** 导出一定失败的附件适配器：用来证明「失败的分区不会从预览里消失」。 */
class BrokenAttachments extends AttachmentsAdapter {
  override async export(): Promise<never> {
    throw new Error('boom-attachments');
  }
}

/** 16 字节（> TinyAttachments 的 10 字节额度）。 */
const BYTES_16 = Buffer.alloc(16, 0x61);

test('ADV-3：闸门剔除的分区在预览里必须留行并说明原因（不许哑）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv3-limit-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), BYTES_16);
    ctx.fs.setMtime(OBJ(HEX_A), 2000);
    const adapters = createAdapters({ namespaces: NS, includeSessions: true })
      .map((a) => (a.id === 'attachments' ? new TinyAttachments() : a));
    const { engine } = makeRig(ctx, tmp, adapters);

    const preview = await engine.previewPush({ sections: ['sessions'], sessions: {} });
    const row = preview.sections.find((s) => s.section === 'attachments');
    assert.ok(row !== undefined, '被剔除的分区不能从决策面上整行消失');
    assert.equal(row.count, 0, '剔除后条数必须是 0；实测 ' + row.count);
    assert.equal(row.sizeBytes, 0, '没有载荷就不能报体积');
    assert.equal(
      (preview.message ?? '').includes('整块未进备份'),
      true,
      '预览必须说明为什么少带（闸门文案）：' + String(preview.message),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('ADV-3：分区导出失败时预览要留一行并写明原因', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv3-fail-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), BYTES_16);
    ctx.fs.setMtime(OBJ(HEX_A), 2000);
    const adapters = createAdapters({ namespaces: NS, includeSessions: true })
      .map((a) => (a.id === 'attachments' ? new BrokenAttachments() : a));
    const { engine } = makeRig(ctx, tmp, adapters);

    const preview = await engine.previewPush({ sections: ['sessions'], sessions: {} });
    const row = preview.sections.find((s) => s.section === 'attachments');
    assert.ok(row !== undefined, '导出失败的分区也要占一行（否则用户看不出它没被推）');
    assert.equal(row.count, 0);
    assert.equal(
      (preview.message ?? '').includes('boom-attachments'),
      true,
      '预览必须写明失败原因：' + String(preview.message),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('ADV-9：被闸门剔除的引用对象报「本次未随包带出」，不报「不在本机」', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv9-excluded-'));
  resetAttachmentsScanCache();
  resetRefProbeCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    // 对象**就在本机**，只是 16 字节 > 10 字节额度 ⇒ 被闸门整单元剔除
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.alloc(16, 0x61));
    ctx.fs.setMtime(OBJ(HEX_A), 2000);
    const adapters = createAdapters({ namespaces: NS, includeSessions: true })
      .map((a) => (a.id === 'attachments' ? new TinyAttachments() : a));
    const { engine } = makeRig(ctx, tmp, adapters);

    const report = await engine.push({ snapshotId: 'adv9-1', sessions: {} });
    const text = report.warnings.join(' | ');
    assert.equal(report.ok, true, '被剔除不是错误，推送照常完成');
    assert.equal(text.includes('体积/闸门原因'), true, '必须说明「是这次带不动」：' + text);
    assert.equal(text.includes('个被引用对象不在本机'), false, '对象就在本机，不能说它不在：' + text);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('ADV-9：对象真不在本机时仍报「不在本机」，不误报成剔除', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv9-missing-'));
  resetAttachmentsScanCache();
  resetRefProbeCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_C]));
    ctx.fs.setMtime(LOG_REL, 1000);
    // 故意不写 C 的对象
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const { engine } = makeRig(ctx, tmp, adapters);

    const report = await engine.push({ snapshotId: 'adv9-2', sessions: {} });
    const text = report.warnings.join(' | ');
    assert.equal(text.includes('个被引用对象不在本机'), true, '必须报「不在本机」：' + text);
    assert.equal(text.includes('体积/闸门原因'), false, '没有任何剔除，不得凭空说「带不动」：' + text);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('ADV-10：同一份 sessions 载荷只解压一次；内容变一个字节必须重解', async () => {
  resetAttachmentsScanCache();
  resetRefProbeCache();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv10-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const sessions = adapters.find((a) => a.id === 'sessions');
    const attachments = adapters.find((a) => a.id === 'attachments');
    assert.ok(sessions !== undefined && attachments !== undefined);
    const sessionsSection = await sessions.export(ctx, { includeSecrets: false });
    const exporter = new SectionExporter({
      ctx,
      adapters,
      scanner: defaultSecretScanner(),
      cache: null,
      msg: (key: string) => key,
    });
    const call = () => exporter.forTarget(attachments, { includeSecrets: false }, sessionsSection, false);

    const base = refProbeDecodeCount();
    await call();
    const afterFirst = refProbeDecodeCount();
    assert.ok(afterFirst - base >= 1, '首次复核必须真解压；实测 delta=' + (afterFirst - base));

    await call();
    assert.equal(refProbeDecodeCount(), afterFirst, '第二次同一份载荷必须零解压（内容 digest 命中）');

    const files = (sessionsSection.data as FilesSection).files;
    const first = files[0];
    assert.ok(first !== undefined, 'sessions 载荷里必须有日志');
    files[0] = { relativePath: first.relativePath, contentHash: first.contentHash, data: logBytes([ID_C]) };
    await call();
    assert.equal(refProbeDecodeCount(), afterFirst + 1, '内容变一个字节 ⇒ 必须重解（不许拿旧记忆冒充）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
