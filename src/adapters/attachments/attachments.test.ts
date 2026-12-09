/**
 * attachments adapter 测试（P1）：只带被会话引用过的附件 + 缺失计数 + 降级方向。
 *
 * 判据全部来自「会话日志文本里的 attachmentId」——因此样本日志必须是真的 zstd 帧，
 * 否则测的就不是真实路径。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AttachmentsAdapter, resetAttachmentsScanCache, scheduleAttachmentRefWarmup } from './attachments.ts';
import { makeContext, MemSnapshotStore } from '../test-helpers.ts';
import { createAdapters } from '../index.ts';
import { ATTACHMENT_CACHE_REL } from './attachment-index-cache.ts';
import { zhMsg } from '../../core/messages.ts';
import { Exporter } from '../../core/exporter.ts';
import { Importer } from '../../core/importer.ts';
import { encodeZstdFrame, zstdAvailable } from '../../utils/zstd-frame.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigAdapter, ImportContext } from '../../core/types.ts';
import type { FilesSection, SectionId } from '../../schema/types.ts';

const CAPABLE = zstdAvailable();
const hex = (ch: string): string => ch.repeat(64);
const ID_A = 'sha256:' + hex('a');
const ID_B = 'sha256:' + hex('b');
const ID_C = 'sha256:' + hex('c');
const ID_MISSING = 'sha256:' + hex('d');

/** 一个会话日志帧：内容是真实 DSH 事件形状里的附件引用。 */
function logFrame(ids: readonly string[]): Uint8Array {
  const events = ids.map((id, i) => JSON.stringify({
    seq: i,
    type: 'message',
    data: { type: 'image', attachment: { attachmentId: id, mediaType: 'image/png', bytes: 10 } },
  }));
  return encodeZstdFrame(Buffer.from(events.join('\n') + '\n', 'utf8'));
}

/** 一帧带真名的附件引用（宿主真实形状：name 排在对象末尾）。 */
function logFrameNamed(id: string, name: string | undefined): Uint8Array {
  const attachment = name === undefined
    ? { attachmentId: id, mediaType: 'image/png', bytes: 10 }
    : { attachmentId: id, mediaType: 'image/png', bytes: 10, width: 715, height: 516, name };
  const event = JSON.stringify({ seq: 0, type: 'message', data: { type: 'image', attachment } });
  return encodeZstdFrame(Buffer.from(event + '\n', 'utf8'));
}

/** 造一台「本机库 + 两个会话」的宿主：对象 A/B/C 存在，D 被引用但已不在库里。 */
async function makeFixture(): Promise<ReturnType<typeof makeContext>> {
  // 引用面缓存是模块级状态（TTL 60s）：每个用例从干净缓存开始，否则用例之间会互相漏气
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  const put = async (rel: string, data: Uint8Array): Promise<void> => { await ctx.fs.writeFile(rel, data); };
  await put('attachments/v1/objects/aa/' + hex('a'), Buffer.from('A'));
  await put('attachments/v1/objects/bb/' + hex('b'), Buffer.from('BB'));
  await put('attachments/v1/objects/cc/' + hex('c'), Buffer.from('CCC'));
  await put('sessions/proj-1/sess-1/session.jsonl', logFrame([ID_A, ID_C, ID_MISSING]));
  await put('sessions/proj-1/sess-2/session.jsonl', logFrame([ID_B]));
  return ctx;
}

test('P1-1 export：只带被选中会话引用过、且本机存在的附件；缺失额计入告警', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:proj-1/sess-1'] },
  });
  const rels = out.data.files.map((f) => f.relativePath).sort();
  assert.deepEqual(rels, ['v1/objects/aa/' + hex('a'), 'v1/objects/cc/' + hex('c')]);
  assert.equal(out.data.files.length, 2);
  assert.ok(
    out.warnings.includes(zhMsg('export.attachmentsReferenced', {
      count: '2', total: '3', missing: '1',
    })),
    '告警必须同时给出「带走的 / 库内的 / 引用但缺失的」三个数',
  );
});

test('P1-2 单元 id = attachments:<attachmentId>（一个对象一个单元）', async () => {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  const units = adapter.listUnits(out);
  const ids = units.map((u) => u.id).sort();
  assert.deepEqual(ids, ['attachments:' + ID_A, 'attachments:' + ID_B, 'attachments:' + ID_C].sort());
});

test('P1-3 会话分区选空 ⇒ 附件一条都不带（附告警），不静默给出整库', async () => {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: [] } });
  assert.equal(out.data.files.length, 0);
  assert.ok(out.warnings.includes(zhMsg('export.attachmentsNoSessions')));
});

test('P1-4 未指定会话选择 ⇒ 按全部会话收集（只有被引用过的进包）', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.files.length, 3, 'A/B/C 三个对象都被某个会话引用过');
});

test('P1-5 sessions.limit 不复刻排序：如实告警且仍按全部会话收集', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false, sessions: { limit: 1 } });
  assert.ok(out.warnings.includes(zhMsg('export.attachmentsLimitIgnored')));
  assert.equal(out.data.files.length, 3);
});

test('P1-6 会话日志帧损坏 ⇒ 退回整库并告警（宁可多带，不静默丢图）', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  // 魔数正确、帧体是垃圾：扫描能认出帧头，解压必然失败。
  const corrupt = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.alloc(24, 0x41)]);
  await ctx.fs.writeFile('sessions/proj-1/sess-1/session.jsonl', corrupt);
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.files.length, 3, '降级方向 = 整库（3 个对象）');
  assert.ok(out.warnings.some((w) => w.includes(zhMsg('export.attachmentsScanFailed', { count: '1' }))));
});

test('P1-7 未收窄会话范围 ⇒ 如实告警「按全部会话算引用面」，不静默给出整库', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const out = await new AttachmentsAdapter().export(ctx, { includeSecrets: false });
  assert.ok(
    out.warnings.includes(zhMsg('export.attachmentsAllSessions', { count: '3', total: '3', missing: '1' })),
    '未指定会话时必须明说范围是全部会话',
  );
});

test('P1-8 引用面缓存：mtime 未变则复用，mtime 一变即失效', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const log = 'sessions/proj-1/sess-1/session.jsonl';
  ctx.fs.setMtime(log, 1_000);
  ctx.fs.setMtime('sessions/proj-1/sess-2/session.jsonl', 2_000);
  const adapter = new AttachmentsAdapter();
  assert.equal((await adapter.export(ctx, { includeSecrets: false })).data.files.length, 3);

  // 内容改了但 mtime 没变：TTL 内必须继续复用旧引用面（否则缓存没有意义）
  await ctx.fs.writeFile(log, logFrame([ID_C]));
  ctx.fs.setMtime(log, 1_000);
  assert.equal((await adapter.export(ctx, { includeSecrets: false })).data.files.length, 3, '缓存命中：按旧引用面');

  // mtime 变了：缓存必须失效，按新内容重算（A 不再被引用）
  ctx.fs.setMtime(log, 3_000);
  const third = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(third.data.files.length, 2, '只剩 B、C');
});

/* ------------------------------------------------------------------------------------------------
 * G5：预览富化 —— 附件挂到「用过它的会话」下面
 * ---------------------------------------------------------------------------------------------- */

/** 取一次真实导出 + 单元清单，然后按预览路径富化（与 /export-preview 调用顺序一致）。 */
async function enrichedFixture(): Promise<{
  ctx: ReturnType<typeof makeContext>
  units: Awaited<ReturnType<AttachmentsAdapter['enrichUnits']>>
}> {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  return { ctx, units: await adapter.enrichUnits(ctx, adapter.listUnits(out)) };
}

test('G5-1 同一附件被两条会话用过 ⇒ 两个父单元都写上（任一处取消即不带）', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  // sess-2 也用了 A：A 成为两条会话共用的附件
  await ctx.fs.writeFile('sessions/proj-1/sess-2/session.jsonl', logFrame([ID_B, ID_A]));
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  const units = await adapter.enrichUnits(ctx, adapter.listUnits(out));
  assert.ok(units !== null);
  const a = units.find((u) => u.id === 'attachments:' + ID_A);
  assert.deepEqual([...(a?.parentUnitIds ?? [])].sort(), ['sessions:proj-1/sess-1', 'sessions:proj-1/sess-2']);
});

test('G5-2 展示名：有 mediaType 用它 + 短哈希作次要信息；没有 mediaType 就用短哈希', { skip: !CAPABLE }, async () => {
  const { units } = await enrichedFixture();
  assert.ok(units !== null);
  const a = units.find((u) => u.id === 'attachments:' + ID_A);
  assert.equal(a?.label, 'image/png', '有 mediaType 时展示名是类型，不是 64 位 sha');
  assert.equal(a?.detail, 'sha256:aaaaaaaa…', '次要信息只留前 8 位，足够分辨不同对象');
});

test('G5-5 日志里带真名 ⇒ 行标题是真名，短哈希降为次要信息', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  await ctx.fs.writeFile('sessions/proj-1/sess-1/session.jsonl', logFrameNamed(ID_A, 'P-01-after.png'));
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  const units = await adapter.enrichUnits(ctx, adapter.listUnits(out));
  const a = units?.find((u) => u.id === 'attachments:' + ID_A);
  assert.equal(a?.label, 'P-01-after.png', '有真名就用真名，不再显示 MIME');
  assert.equal(a?.detail, 'sha256:aaaaaaaa…', '真名与短哈希不同，短哈希仍留作次要信息');
});

test('G5-6 同一对象先在无 name 的帧出现、后在带 name 的帧出现 ⇒ 保留真名', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const frames = Buffer.concat([
    Buffer.from(logFrameNamed(ID_A, undefined)),
    Buffer.from(logFrameNamed(ID_A, 'P-01-after.png')),
  ]);
  await ctx.fs.writeFile('sessions/proj-1/sess-1/session.jsonl', frames);
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  const units = await adapter.enrichUnits(ctx, adapter.listUnits(out));
  assert.equal(units?.find((u) => u.id === 'attachments:' + ID_A)?.label, 'P-01-after.png');
});

test('G5-3 本机日志损坏 ⇒ 富化返回 null（界面按扁平渲染），绝不猜归属', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const corrupt = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.alloc(24, 0x41)]);
  await ctx.fs.writeFile('sessions/proj-1/sess-1/session.jsonl', corrupt);
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(await adapter.enrichUnits(ctx, adapter.listUnits(out)), null);
});

test('G5-4 没有会话日志 ⇒ 单元原样返回（无归属 ≠ 因故障降级）', async () => {
  // 直接喂单元，绕开导出：没有引用时 export 本来就一条都不带，那是 P1 的正常行为，与富化无关。
  const ctx = makeContext('linux', '/home/alice');
  const adapter = new AttachmentsAdapter();
  const units = await adapter.enrichUnits(ctx, [{ id: 'attachments:' + ID_A, label: ID_A, sizeBytes: 1 }]);
  assert.deepEqual(units?.map((u) => u.id), ['attachments:' + ID_A]);
  assert.equal(units?.[0]?.parentUnitIds, undefined, '没有引用就是不知道，不能写成空数组');
});
test('P1-7 持久化缓存命中：第二次扫描只 stat 不读日志字节（清掉内存缓存也成立）', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const put = 'sessions/proj-1/sess-1/session.jsonl';
  const put2 = 'sessions/proj-1/sess-2/session.jsonl';
  // 缓存键是 mtime + size：不登记 mtime 就永远不命中（MemFs 未登记返回 null，与真实门面同语义）
  ctx.fs.setMtime(put, 1_000);
  ctx.fs.setMtime(put2, 2_000);

  let sessionReads = 0;
  const realRead = ctx.fs.readFile.bind(ctx.fs);
  ctx.fs.readFile = async (rel: string) => {
    if (rel.startsWith('sessions/')) sessionReads += 1;
    return realRead(rel);
  };

  const adapter = new AttachmentsAdapter();
  const first = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(sessionReads, 2, '首轮如实读两份日志');
  assert.ok(await ctx.fs.exists(ATTACHMENT_CACHE_REL), '首轮必须把索引落到磁盘');
  assert.equal(first.data.files.length, 3);

  resetAttachmentsScanCache();
  const second = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(sessionReads, 2, '第二轮一次字节都不读（否则 230 MB 的解压又白跑一遍）');
  assert.deepEqual(
    second.data.files.map((f) => f.relativePath).sort(),
    first.data.files.map((f) => f.relativePath).sort(),
    '命中缓存不得改变结果',
  );
});

test('P1-8 缓存文件损坏 ⇒ 照常重扫并重建（缓存坏不许影响正确性）', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  ctx.fs.setMtime('sessions/proj-1/sess-1/session.jsonl', 1_000);
  ctx.fs.setMtime('sessions/proj-1/sess-2/session.jsonl', 2_000);
  await ctx.fs.writeFile(ATTACHMENT_CACHE_REL, Buffer.from('{ broken', 'utf8'));

  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.files.length, 3, '损坏的缓存必须被忽略，结果与无缓存一致');
  const rebuilt = await ctx.fs.readFile(ATTACHMENT_CACHE_REL);
  // 不钉版本号（升版本是内部事），钉「真的按当前内容重写了一条」：mtime 原样落盘。
  assert.ok(
    Buffer.from(rebuilt).toString('utf8').includes('"mtimeMs":1000'),
    '重扫后要把缓存重建出来（损坏内容整份丢弃后重写）',
  );
});

// ── 导入侧：归属与真名由**包内** sessions 日志算出（导出侧读本机盘，口径同一份 refsOfLogBytes） ──

/** 造一个文件分区的载荷（contentHash 留空：目标机没有同名文件时走 Create，不比较哈希）。 */
function filesSection(files: readonly { relativePath: string; data: Uint8Array }[]): FilesSection {
  return { version: 1, files: files.map((f) => ({ relativePath: f.relativePath, data: f.data, contentHash: '' })) };
}

/** 造一个导入上下文：只有 sections 里的 sessions 分区对附件适配器有意义。 */
function importCtxOf(
  sessions: FilesSection | undefined,
  sharedLogScan?: Map<string, { events: number; attachmentIds: Set<string> }>,
): ImportContext {
  const sections = new Map<SectionId, unknown>();
  if (sessions !== undefined) sections.set('sessions', sessions);
  return {
    sections,
    ...(sharedLogScan === undefined ? {} : { sharedLogScan }),
    target: makeContext('linux', '/home/alice'),
    targetPlatform: 'linux',
    msg: zhMsg,
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as ImportContext;
}

test('I-1 导入：包内日志能算出归属与真名 ⇒ 计划项带上 parentUnitIds + 真名 + 短哈希', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  const ctx = importCtxOf(filesSection([
    { relativePath: 'proj-1/sess-1/session.jsonl', data: logFrameNamed(ID_A, 'P-01-after.png') },
  ]));
  const items = await adapter.analyzeImport(pkg, ctx);
  assert.equal(items.length, 1);
  const first = items[0]!;
  assert.equal(first.unitId, 'attachments:' + ID_A, '单元 id 仍与导出侧同一条规则');
  assert.equal(first.label, 'P-01-after.png', '导入树里显示真名，不再是一串 sha');
  assert.equal(first.detail, 'sha256:aaaaaaaa…', '短哈希留作次要信息');
  assert.deepEqual(first.parentUnitIds, ['sessions:proj-1/sess-1'], '挂在用它的那条对话下（与导出侧同一形状）');
});

test('I-2 导入：同一对象被包内两条会话引用 ⇒ 两个父单元都写上', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([
    { relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') },
    { relativePath: 'v1/objects/bb/' + hex('b'), data: Buffer.from('BB') },
  ]);
  const ctx = importCtxOf(filesSection([
    { relativePath: 'proj-1/sess-1/session.jsonl', data: logFrame([ID_A, ID_B]) },
    { relativePath: 'proj-1/sess-2/session.jsonl', data: logFrame([ID_A]) },
  ]));
  const items = await adapter.analyzeImport(pkg, ctx);
  const a = items.find((i) => i.unitId === 'attachments:' + ID_A);
  assert.deepEqual([...(a?.parentUnitIds ?? [])].sort(), ['sessions:proj-1/sess-1', 'sessions:proj-1/sess-2']);
});

test('I-3 导入：包内没有 sessions 分区 ⇒ 计划项原样（不猜归属、不造名）', async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  const items = await adapter.analyzeImport(pkg, importCtxOf(undefined));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.parentUnitIds, undefined, '算不出归属就不写字段（不能写成空数组）');
  assert.equal(items[0]?.label, undefined, '没有日志就没有名字，不编造');
});

test('I-4 导入：包内日志损坏 ⇒ 计划项原样返回，绝不拿半份当完整', { skip: !CAPABLE }, async () => {
  const corrupt = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.alloc(24, 0x41)]);
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  const items = await adapter.analyzeImport(pkg, importCtxOf(filesSection([
    { relativePath: 'proj-1/sess-1/session.jsonl', data: logFrame([ID_A]) },
    { relativePath: 'proj-1/sess-2/session.jsonl', data: corrupt },
  ])));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.parentUnitIds, undefined, '有坏日志就整批不认，不把半个引用面当完整');
});

test('I-5 导入：日志里没有 name ⇒ 退回 mediaType（与导出侧同一降级）', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  const items = await adapter.analyzeImport(pkg, importCtxOf(filesSection([
    { relativePath: 'proj-1/sess-1/session.jsonl', data: logFrame([ID_A]) },
  ])));
  assert.equal(items[0]?.label, 'image/png');
  assert.equal(items[0]?.detail, 'sha256:aaaaaaaa…');
});

test('P1-9 拿不到 mtime ⇒ 不写缓存（不能靠猜的时间做失效键）', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const adapter = new AttachmentsAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.files.length, 3, '没有 mtime 也要照常扫出结果');
  assert.equal(await ctx.fs.exists(ATTACHMENT_CACHE_REL), false, '时间不可读时宁可不缓存');
});


test('P1-10 宿主没有 mtimeMs 时：用 statInfo 的 mtime+size 计算键 ⇒ 进程内记忆仍然生效', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  const put = 'sessions/proj-1/sess-1/session.jsonl';
  const put2 = 'sessions/proj-1/sess-2/session.jsonl';
  // 模拟「门面只有 statInfo、没有 mtimeMs」的宿主：mtimeMs 从实例上抹掉
  Object.defineProperty(ctx.fs, 'mtimeMs', { value: undefined, configurable: true });
  const statInfo = async (rel: string): Promise<{ size: number; mtimeMs: number } | null> => {
    const data = ctx.fs.files.get(`${ctx.fs.homeDir}/${rel}`) ?? ctx.fs.files.get(rel);
    if (data === undefined) return null;
    return { size: data.byteLength, mtimeMs: rel === put ? 1_000 : rel === put2 ? 2_000 : 5_000 };
  };
  ctx.fs.statInfo = statInfo;

  let sessionReads = 0;
  const realRead = ctx.fs.readFile.bind(ctx.fs);
  ctx.fs.readFile = async (rel: string) => {
    if (rel.startsWith('sessions/')) sessionReads += 1;
    return realRead(rel);
  };

  const adapter = new AttachmentsAdapter();
  await adapter.preview(ctx, { includeSecrets: false });
  assert.equal(sessionReads, 2, '首轮如实读两份日志');
  const afterFirst = sessionReads;
  await adapter.preview(ctx, { includeSecrets: false });
  assert.equal(sessionReads, afterFirst, '第二次预览必须命中记忆（旧实现这里会重扫整库，实测 8.7 s）');
});

test('P1-11 挂载预热：排期一次、后台建好索引 ⇒ 用户第一次预览就不必解压整库', { skip: !CAPABLE }, async () => {
  const ctx = await makeFixture();
  ctx.fs.setMtime('sessions/proj-1/sess-1/session.jsonl', 1_000);
  ctx.fs.setMtime('sessions/proj-1/sess-2/session.jsonl', 2_000);
  let sessionReads = 0;
  const realRead = ctx.fs.readFile.bind(ctx.fs);
  ctx.fs.readFile = async (rel: string) => {
    if (rel.startsWith('sessions/')) sessionReads += 1;
    return realRead(rel);
  };
  scheduleAttachmentRefWarmup(ctx, 0);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const afterWarmup = sessionReads;
  assert.equal(afterWarmup, 2, '预热把两份日志读了一遍');
  const adapter = new AttachmentsAdapter();
  await adapter.preview(ctx, { includeSecrets: false });
  assert.equal(sessionReads, afterWarmup, '预热后再预览：一次日志字节都不读');
});

/* ---------------- T4：消费会话扫描摘要（只读；未命中必须自己解） ---------------- */

/** 有 zstd 魔数却解不开的日志字节（同 I-4）。 */
const CORRUPT_LOG = Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.alloc(24, 0x41)]);

/**
 * 探针构造：好日志（真名引用）+ 坏日志。
 *
 * 为什么必须用**坏日志**当探针：摘要只有「条数 + 附件 id」，没有 mediaType/name，所以
 * 命中零引用摘要与「解出来是空表」在计划项上完全等价 —— 只有拿一条**解不开**的日志，
 * 才能把「走了共享值」与「自己解了一遍」区分开（后者会让整批归属不可知）。
 */
function sharedProbeSessions(): FilesSection {
  return filesSection([
    { relativePath: 'proj-1/sess-1/session.jsonl', data: logFrameNamed(ID_A, 'P-01-after.png') },
    { relativePath: 'proj-1/sess-2/session.jsonl', data: CORRUPT_LOG },
  ]);
}

test('T4-1 导入：命中 sharedLogScan 且零引用 ⇒ 不再解这条日志，坏日志也不再拖垮整批归属', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  // 摘要声称这条坏日志「解得出、零引用」—— 只有真的用了共享值，才不会去解那份坏字节
  const shared = new Map([['proj-1/sess-2/session.jsonl', { events: 1, attachmentIds: new Set<string>() }]]);
  const items = await adapter.analyzeImport(pkg, importCtxOf(sharedProbeSessions(), shared));
  assert.equal(items[0]?.label, 'P-01-after.png', '命中摘要后，好日志的真名/归属照常算出来');
  assert.deepEqual(items[0]?.parentUnitIds, ['sessions:proj-1/sess-1']);
  assert.equal(items[0]?.detail, 'sha256:aaaaaaaa…');
});

test('T4-2 导入：未命中 sharedLogScan ⇒ 仍自己解（坏日志照旧降级退回扁平）', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  // 同一份分区、同样有一条坏日志，但共享表里**没有它** ⇒ 必须自己解，解不出就整批不认
  const items = await adapter.analyzeImport(pkg, importCtxOf(sharedProbeSessions(), new Map()));
  assert.equal(items[0]?.label, undefined, '没有共享数据 ≠ 没有引用：仍要自己解，且不编造名字');
  assert.equal(items[0]?.parentUnitIds, undefined, '自己解到坏日志 ⇒ 归属不可知，退回扁平');
});

test('T4-3 导入：摘要里有引用也仍要自己解（真名/MIME 不在摘要里）', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  // 摘要说这条日志引用了 ID_A：拿它当「已解析」会让 ID_A 挂到 sess-2 上并丢掉真名。
  // 正确行为是**照样自己解**（解不开 ⇒ 整批退回扁平），所以这里必然拿不到 label。
  const shared = new Map([['proj-1/sess-2/session.jsonl', { events: 1, attachmentIds: new Set([ID_A]) }]]);
  const items = await adapter.analyzeImport(pkg, importCtxOf(sharedProbeSessions(), shared));
  assert.equal(items[0]?.label, undefined, '摘要不含 mediaType/name，绝不能拿它替代解码');
  assert.equal(items[0]?.parentUnitIds, undefined, '不能把摘要里的 id 直接当成归属结论');
});

test('T4-4 导入：共享表里有别的日志的摘要 ⇒ 本条照旧自己解（键 = 分区内相对路径）', { skip: !CAPABLE }, async () => {
  const adapter = new AttachmentsAdapter();
  const pkg = filesSection([{ relativePath: 'v1/objects/aa/' + hex('a'), data: Buffer.from('A') }]);
  // 键错位（前缀多带 sessions/）⇒ 未命中，行为必须与「没有共享表」逐字相同
  const shared = new Map([['sessions/proj-1/sess-2/session.jsonl', { events: 1, attachmentIds: new Set<string>() }]]);
  const items = await adapter.analyzeImport(pkg, importCtxOf(sharedProbeSessions(), shared));
  assert.equal(items[0]?.parentUnitIds, undefined, '键对不上就是未命中，不许猜成命中');
});

/* ---------------- T4-5：生产顺序（analyzer 全链路）真的命中同一趟解码的摘要 ---------------- */

/**
 * 为什么必须走全链路：摘要命中与「解出来是空表」在计划项上完全等价（见 T4-1），所以在适配器层
 * 手工塞一张 Map 只能证明消费者会读，**证明不了生产顺序里它真的读到了**。这条用例跑真实 zip +
 * 真实 host 门面的 `createImportPlan`：analyzer 先比对（生产者在 sessions.compareSessions 里写
 * 摘要），再跑适配器循环（attachments 消费）。
 *
 * 探针 = 只把 attachments 看到的那份**消费侧副本**里的「零引用日志」换成坏字节：
 *  - 命中摘要 ⇒ 这条日志被跳过，坏字节永不被解码 ⇒ 好日志的真名/归属照常算出；
 *  - 未命中（例如把 analyzer 里的调用顺序改回去）⇒ 必须自己解 ⇒ 解不开 ⇒ 整批归属不可知，
 *    计划项退化成扁平（label / parentUnitIds 均 undefined）。
 * 包本身是完好的（坏字节只存在于消费侧视图里），所以「包内日志本来就坏了」这种替代解释被排除。
 */
test('T4-5 生产顺序：analyzer 全链路里 attachments 真的命中 sessions 摘要（未命中则会自己解并退化）', { skip: !CAPABLE }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-t4-prod-'));
  try {
    resetAttachmentsScanCache();
    const ZERO_REF_REL = 'proj-1/sess-2/session.jsonl';
    const goodLog = logFrameNamed(ID_A, 'P-01-after.png');
    // 零引用但**有事件**的日志（`logFrame([])` 只有空行 ⇒ events 0，测不出条数对不对）
    const zeroRefLog = encodeZstdFrame(Buffer.from(
      JSON.stringify({ seq: 0, type: 'message', data: { type: 'text', text: 'hi' } }) + '\n',
      'utf8',
    ));

    // 包源头：sess-1 引用 ID_A 且带真名；sess-2 解得出但零引用（探针就是把它在消费侧弄坏）
    const source = makeContext('linux', '/home/src');
    await source.fs.writeFile('sessions/proj-1/sess-1/session.jsonl', goodLog);
    await source.fs.writeFile(`sessions/${ZERO_REF_REL}`, zeroRefLog);
    await source.fs.writeFile('attachments/v1/objects/aa/' + hex('a'), Buffer.from('A'));
    const zipPath = join(dir, 'pkg.zip');
    await new Exporter({
      ctx: source,
      adapters: createAdapters({ namespaces: [], includeSessions: true }),
      exporterVersion: 'test-t4-production',
    }).export({ includeSecrets: false, only: ['sessions', 'attachments'], outPath: zipPath });

    // 目标机：同名会话就在本机（比对走 identical），附件库为空
    const target = makeContext('linux', '/home/dst');
    await target.fs.writeFile('sessions/proj-1/sess-1/session.jsonl', goodLog);
    await target.fs.writeFile(`sessions/${ZERO_REF_REL}`, zeroRefLog);

    let seen: { events: number; ids: number } | null = null;
    const adapters = createAdapters({ namespaces: [], includeSessions: true });
    const index = adapters.findIndex((adapter) => adapter.id === 'attachments');
    assert.ok(index >= 0, '适配器表里必须有 attachments');
    const real = adapters[index] as ConfigAdapter;
    const spy = Object.create(real) as ConfigAdapter;
    spy.analyzeImport = async (data, ctx) => {
      const summary = ctx.sharedLogScan?.get(ZERO_REF_REL);
      seen = summary === undefined ? null : { events: summary.events, ids: summary.attachmentIds.size };
      // 只改「消费侧看到的那份分区副本」：零引用日志换坏字节。命中摘要就不会碰它。
      const sections = new Map(ctx.sections);
      const sessions = sections.get('sessions') as FilesSection | undefined;
      if (sessions !== undefined) {
        sections.set('sessions', {
          ...sessions,
          files: sessions.files.map((file) => (
            file.relativePath === ZERO_REF_REL ? { ...file, data: CORRUPT_LOG } : file
          )),
        });
      }
      return await real.analyzeImport(data, { ...ctx, sections });
    };
    adapters[index] = spy;

    const importer = new Importer({ ctx: target, adapters, snapshotStore: new MemSnapshotStore() });
    const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    const item = plan.items.find((candidate) => candidate.adapter === 'attachments');
    assert.ok(item !== undefined, '包里应有附件项');
    // 一个三元组同时钉住三件事，任一退化都会在 diff 里原形毕露：
    //   hit    = 生产者写摘要的时点（必须在适配器循环之前）+ 消费者拿到的就是它
    //   label  = 好日志的真名（命中摘要 ⇒ 零引用的坏日志不被解码 ⇒ 整批归属仍可算）
    //   parents = 归属本身（未命中会退化成扁平 = 空数组）
    assert.deepEqual(
      { hit: seen, label: item.label, parents: item.parentUnitIds },
      { hit: { events: 1, ids: 0 }, label: 'P-01-after.png', parents: ['sessions:proj-1/sess-1'] },
      '生产顺序必须命中：分析器先比对（写摘要）再跑适配器（读摘要）；未命中则会自己解坏字节并退化成扁平',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
