/**
 * 文件类分区导出的**字节闸门**（审计 core-flow F-12 / sync#F-12）测试。
 *
 * 覆盖：
 *  ① 超限 → 单元**整块**剔除，且被剔除的单元写进 warnings（报告可见，绝不静默）；
 *  ② 未超限 → 与「改造前」的收集逻辑**逐项一致**（自包含对照：legacy 循环逐字内联，不依赖 git 回退）；
 *  ③ 单元不可拆分：只放得下一半时一个文件都不留（宁可少带，不可半带）；
 *  ④ 单元成员在遍历结果里**不连续**也不会被劈开（分组在闸门之前完成）；
 *  ⑤ 放不下的单元跳过后**继续尝试后面的单元**（后面的小单元仍可能入选）；
 *  ⑥ 告警列表有上限（大分区不刷屏），被折叠的数量的确进了文案。
 *  ⑦ validate 的样板收敛：object 守卫并入共享骨架 validateJsonSection（走可选 objectMessageKey）后，
 *     5 个文件类分区的用户可见报错文案与改造前逐字相同（zh / en / 缺省三条路径）。
 *
 * 阈值：测试用探针把闸门降到几十~几百字节 —— 真实阈值 MAX_FILE_SECTION_BYTES = 2 GiB
 * 无法在单测里构造而不吃掉 256 MiB 内存（这正是闸门要防的东西）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import nodeFs from 'node:fs/promises';
import nodeOs from 'node:os';

import { decodeTextPreview, FileCollectionAdapter, MAX_FILE_SECTION_BYTES } from './file-collection.ts';
import { listRecursiveFollowingLinks } from '../utils/recursive-walk.ts';
import { BUNDLE_MAX_BYTES } from '../utils/zip.ts';
import { SkillsAdapter } from './skills.ts';
import { listFilesDetailed } from './link-report.ts';
import { makeContext, makeImportContext, MemFs, sha256Hex } from './test-helpers.ts';
import { AgentPresetsAdapter } from './agent-presets.ts';
import { AgentInstructionsAdapter } from './agent-instructions.ts';
import { SessionsAdapter } from './sessions.ts';
import { SelfAdapter } from './self.ts';
import { makeMsg, zhMsg } from '../core/messages.ts';
import { validateJsonSection } from './json-section.ts';
import { defaultUnitId, unitsFromEntries, unitsFromFiles } from './units.ts';
import { planItemWritesTarget } from '../core/backup.ts';
import { normalizePath } from '../utils/paths.ts';
import type { FileEntry, FilesSection } from '../schema/types.ts';
import type { PlanItem } from '../core/types.ts';
import type { MockHostContext } from './test-helpers.ts';

/** 探针：与 skills 同构，但把闸门降到 `limit` 字节（生产代码不覆写 sectionByteLimit） */
class ProbeAdapter extends FileCollectionAdapter {
  readonly id = 'skills' as const;
  readonly displayName = 'Skills';
  readonly defaultIncluded = true;
  readonly portability = 'portable' as const;
  readonly baseDir = 'skills';
  private readonly limit: number;
  constructor(limit: number) {
    super();
    this.limit = limit;
  }
  protected override sectionByteLimit(): number {
    return this.limit;
  }
}

/** 写入 n 字节的零内容文件（内容无所谓，闸门只看 byteLength） */
async function writeSized(ctx: MockHostContext, rel: string, n: number): Promise<void> {
  await ctx.fs.writeFile(rel, new Uint8Array(n));
}

function paths(section: { data: { files: { relativePath: string }[] } }): string[] {
  return section.data.files.map((f) => f.relativePath);
}

/* ---------------- ② 未超限：与改造前逐项一致（自包含对照） ---------------- */

/**
 * 「改造前」的收集循环（逐字复刻 Gate 落地前的实现）：
 * listFilesDetailed → relPathOf → unitIdOf 白名单 → readFile → push。
 * 用它当参照，验证闸门在**未触发**时不改变任何一项（顺序 / 路径 / 字节 / hash）。
 */
async function legacyCollect(ctx: MockHostContext, baseDir: string, allow: readonly string[] | undefined): Promise<FileEntry[]> {
  const listing = await listFilesDetailed(ctx.fs, baseDir);
  const out: FileEntry[] = [];
  for (const rel of listing.paths) {
    const relPath = rel.replace(new RegExp('^' + baseDir + '[\\\\/]'), '');
    const unit = relPath.includes('/') ? relPath.slice(0, relPath.indexOf('/')) : relPath;
    if (allow !== undefined && !allow.includes('skills:' + unit)) continue;
    const data = await ctx.fs.readFile(rel);
    out.push({ relativePath: relPath, data, contentHash: sha256Hex(data) });
  }
  return out;
}

test('字节闸门：未超限时与改造前的收集逻辑逐项一致（顺序/路径/字节/hash + 零告警）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await writeSized(ctx, 'skills/alpha/a.md', 100);
  await writeSized(ctx, 'skills/alpha/b.md', 50);
  await writeSized(ctx, 'skills/beta/c.md', 70);
  await writeSized(ctx, 'skills/loose.md', 10);

  // 闸门远大于总字节（190）→ 一次都不该触发
  const section = await new ProbeAdapter(10_000).export(ctx, { includeSecrets: false });
  const legacy = await legacyCollect(ctx, 'skills', undefined);

  assert.deepEqual(section.warnings, [], '未超限不得产出任何告警');
  assert.deepEqual(
    section.data.files.map((f) => ({ relativePath: f.relativePath, bytes: f.data.byteLength, contentHash: f.contentHash })),
    legacy.map((f) => ({ relativePath: f.relativePath, bytes: f.data.byteLength, contentHash: f.contentHash })),
    '逐项一致：顺序 + 相对路径 + 字节数 + SHA-256',
  );
  assert.deepEqual(paths(section), ['alpha/a.md', 'alpha/b.md', 'beta/c.md', 'loose.md']);
  assert.equal(section.counts.files, 4);

  // 白名单路径同样逐项一致（闸门不改变 includeItems 语义）
  const allow = ['skills:alpha'];
  const filtered = await new ProbeAdapter(10_000).export(ctx, { includeSecrets: false, includeItems: { skills: allow } });
  const filteredLegacy = await legacyCollect(ctx, 'skills', allow);
  assert.deepEqual(paths(filtered), filteredLegacy.map((f) => f.relativePath));
  assert.deepEqual(filtered.warnings, []);
});

/* ---------------- ① 超限：整块剔除 + 告警可见 ---------------- */

test('字节闸门：超限时按单元整块剔除，并把该单元写进告警（绝不静默）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await writeSized(ctx, 'skills/alpha/a.md', 120);
  await writeSized(ctx, 'skills/alpha/b.md', 80);   // alpha = 200
  await writeSized(ctx, 'skills/beta/c.md', 200);   // beta = 200，room 只剩 100 → 放不下

  const section = await new ProbeAdapter(300).export(ctx, { includeSecrets: false });

  assert.deepEqual(paths(section), ['alpha/a.md', 'alpha/b.md'], 'beta 整块不进备份');
  assert.equal(section.counts.files, 2, 'counts 反映实际带走的文件数');
  const gate = section.warnings.filter((w) => w.includes('单分区上限'));
  assert.equal(gate.length, 1, `应恰有一条闸门告警，实际: ${section.warnings.join(' | ')}`);
  const line = gate[0] ?? '';
  assert.match(line, /1 个单元/, '告警给出被剔除的单元数');
  assert.match(line, /300 B/, '告警给出上限值');
  assert.match(line, /200\.0 B|200 B/, '告警给出实际保留量');
  assert.match(line, /—— beta$/, '告警列出被剔除的单元 id（无折叠后缀）');

  // 内容确实不在产物里（不是「报了警但其实还在」）
  assert.equal(section.data.files.some((f) => f.relativePath.startsWith('beta/')), false);
});

test('字节闸门：单元不可拆分 —— 只放得下一半时，该单元一个文件都不留', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await writeSized(ctx, 'skills/skill-a/one.md', 60);
  await writeSized(ctx, 'skills/skill-a/two.md', 60);   // 单元合计 120 > 上限 100

  const section = await new ProbeAdapter(100).export(ctx, { includeSecrets: false });

  assert.deepEqual(section.data.files, [], '整块剔除：不能只留 60 字节的那一半');
  assert.equal(section.counts.files, 0);
  assert.match(section.warnings.find((w) => w.includes('单分区上限')) ?? '', /—— skill-a$/);
});

/* ---------------- ④ 成员不连续也不会被劈开 ---------------- */

test('字节闸门：单元的成员在遍历结果里不连续时同样整块判定（不会被劈成两半）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await ctx.fs.writeFile('skills/a/1.md', new Uint8Array(60));
  await ctx.fs.writeFile('skills/b/1.md', new Uint8Array(60));
  await ctx.fs.writeFile('skills/a/2.md', new Uint8Array(60));
  // 故意让遍历结果按 a、b、a 交错返回（真实 walk 不保证顺序，mock 直接钉住这条边界）
  ctx.fs.listRecursiveDetailed = async () => ({
    paths: ['skills/a/1.md', 'skills/b/1.md', 'skills/a/2.md'],
    skippedLinks: [],
    skippedDepDirs: [],
    followedLinks: 0,
    unreadableDirs: [],
  });

  const section = await new ProbeAdapter(150).export(ctx, { includeSecrets: false });

  // a = 120（两段合计）→ 入选；b = 60（room 只剩 30）→ 整块剔除
  assert.deepEqual(paths(section), ['a/1.md', 'a/2.md'], 'a 的两段一起入选（未按段拆开），b 整体剔除');
  assert.match(section.warnings.find((w) => w.includes('单分区上限')) ?? '', /—— b$/);
});

/* ---------------- ⑤ 跳过后继续尝试后面的单元 ---------------- */

test('字节闸门：一个巨型单元被剔除后，后面的小单元仍可能入选（尽量多带）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  // 遍历顺序是字典序：big < huge < small —— 前 200 入选，huge（200）放不下被整块剔除，
  // 后面 room 仍是 100 的 small 不受牵连（硬停会把 small 一起丢掉）。
  await writeSized(ctx, 'skills/big/a.md', 200);
  await writeSized(ctx, 'skills/huge/a.md', 200);
  await writeSized(ctx, 'skills/small/a.md', 50);

  const section = await new ProbeAdapter(300).export(ctx, { includeSecrets: false });

  assert.deepEqual(paths(section), ['big/a.md', 'small/a.md'], '一个巨型单元不该把它之后的内容一起带走');
  assert.match(section.warnings.find((w) => w.includes('单分区上限')) ?? '', /—— huge$/);
});

/* ---------------- ⑥ 告警列表有上限，折叠数量不丢 ---------------- */

test('字节闸门：被剔除单元很多时告警只列前 5 个，剩余折叠为 (+ N)（不刷屏也不静默）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await writeSized(ctx, 'skills/first/a.md', 100);
  for (let i = 0; i < 7; i += 1) await writeSized(ctx, `skills/u${i}/a.md`, 100);  // 每个 100，room 只剩 0 → 全部剔除

  const section = await new ProbeAdapter(100).export(ctx, { includeSecrets: false });

  const line = section.warnings.find((w) => w.includes('单分区上限')) ?? '';
  assert.deepEqual(paths(section), ['first/a.md']);
  assert.match(line, /7 个单元/);
  assert.match(line, /\(\+ 2\)/, '折叠数量必须出现在文案里（否则截断本身又成了静默丢失）');
  for (const name of ['u0', 'u1', 'u2', 'u3', 'u4']) assert.match(line, new RegExp('\\b' + name + '\\b'));
  assert.equal(line.includes('u5'), false, '第 6 个起折叠');
});

/* ---------------- 默认阈值 ---------------- */

test('字节闸门：默认阈值 = 2 GiB（与整包上限同源），且普通内容不触发', async () => {
  assert.equal(MAX_FILE_SECTION_BYTES, 2 * 1024 * 1024 * 1024);
  assert.equal(MAX_FILE_SECTION_BYTES, 2147483648);

  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await writeSized(ctx, 'skills/big/a.md', 2 * 1024 * 1024);   // 2 MiB：远低于阈值
  const section = await new SkillsAdapter().export(ctx, { includeSecrets: false });
  assert.deepEqual(paths(section), ['big/a.md'], '真实适配器在默认阈值下不做任何剔除');
  assert.deepEqual(section.warnings, []);
});

/* ---------------- ⑦ validate：object 守卫并入共享骨架后文案逐字不变 ---------------- */

test('validateJsonSection：objectMessageKey 可选，缺省即 adapter.validate.object，且不改变其余语义', () => {
  // ① 不传第 6 参 = 既有 9 个调用点的行为（缺省键 + subject 插值）
  assert.deepEqual(validateJsonSection<{ version?: unknown }>('skills', null, zhMsg), {
    valid: false,
    issues: [{ path: '$', message: 'skills 数据必须是对象', severity: 'error' }],
  });
  // ② 自定义键：文案取自该键；文件类分区的专用键不含 {subject}，故第 5 参取值不影响输出
  assert.deepEqual(validateJsonSection<{ version?: unknown }>('skills', null, zhMsg, undefined, 'skills', 'adapter.validate.fileSection'), {
    valid: false,
    issues: [{ path: '$', message: '文件分区数据必须是对象', severity: 'error' }],
  });
  assert.deepEqual(validateJsonSection<{ version?: unknown }>('skills', null, zhMsg, undefined, '别名', 'adapter.validate.fileSection'), {
    valid: false,
    issues: [{ path: '$', message: '文件分区数据必须是对象', severity: 'error' }],
  });
  // ③ en 目录同样走自定义键
  assert.deepEqual(validateJsonSection<{ version?: unknown }>('skills', null, makeMsg('en'), undefined, 'skills', 'adapter.validate.fileSection'), {
    valid: false,
    issues: [{ path: '$', message: 'File-section data must be an object', severity: 'error' }],
  });
  // ④ object 守卫之外的语义与新增参数无关（version 不匹配仍继续做形状检查）
  assert.deepEqual(validateJsonSection<{ version?: unknown }>('skills', { version: 2 }, zhMsg), {
    valid: false,
    issues: [{ path: 'version', message: 'version 必须为 1（收到 2）', severity: 'error' }],
  });
});

test('validate：5 个文件类分区的 object 守卫并入骨架后，用户可见文案与改造前逐字相同', async () => {
  const fileAdapters = [
    new SkillsAdapter(), new AgentPresetsAdapter(), new AgentInstructionsAdapter(),
    new SessionsAdapter(), new SelfAdapter(),
  ];
  const zhExpected = { valid: false, issues: [{ path: '$', message: '文件分区数据必须是对象', severity: 'error' }] };
  const enExpected = { valid: false, issues: [{ path: '$', message: 'File-section data must be an object', severity: 'error' }] };
  for (const adapter of fileAdapters) {
    assert.deepEqual(await adapter.validate(null as never), zhExpected, adapter.id + '：缺省（zh）文案');
    assert.deepEqual(await adapter.validate('x' as never, makeMsg('en')), enExpected, adapter.id + '：en 文案');
    assert.deepEqual(await adapter.validate(42 as never, makeMsg('zh')), zhExpected, adapter.id + '：任何非对象都是同一条');
    // 专用键不含 {subject}：并入骨架后若误用缺省键，文案会变成「<分区 id> 数据必须是对象」
    const message = (await adapter.validate(null as never)).issues[0]?.message ?? '';
    assert.equal(message.includes(adapter.id), false, adapter.id + '：文案不得退化成 <subject> 数据必须是对象');
  }
});

/* ---------------- ⑧ 只读预览（preview）：与导出同口径，且不读文件内容 ---------------- */

/**
 * 统计 readFile 调用的 MemFs。
 *
 * 「预览不读内容」这件事必须用**调用次数**钉住，而不是靠体积数字反推 —— 体积相同
 * 也可能仍然读了 528 MB（那正是要修的性能问题）。
 */
class CountingFs extends MemFs {
  readonly reads: string[] = [];
  override async readFile(rel: string): Promise<Uint8Array> {
    this.reads.push(rel);
    return super.readFile(rel);
  }
}

/** 模拟「宿主门面没有实现 statSize」的旧宿主：在实例上遮蔽原型方法（预览应退回 readFile）。 */
function dropStatSize(ctx: MockHostContext): void {
  Object.defineProperty(ctx.fs, 'statSize', { value: undefined, configurable: true });
}

test('preview：不读文件内容（readFile 零调用），且单元/体积/条目数/告警与 export 逐项相等', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.fs = new CountingFs(ctx.homeDir);
  await ctx.fs.writeFile('skills/alpha/SKILL.md', new Uint8Array(100));
  await ctx.fs.writeFile('skills/alpha/extra.md', new Uint8Array(50));
  await ctx.fs.writeFile('skills/beta/SKILL.md', new Uint8Array(7));
  const adapter = new ProbeAdapter(1024 * 1024);

  const exported = await adapter.export(ctx, { includeSecrets: false });
  const readsAfterExport = (ctx.fs as CountingFs).reads.length;
  const previewed = await adapter.preview(ctx, { includeSecrets: false });
  const readsDuringPreview = (ctx.fs as CountingFs).reads.slice(readsAfterExport);

  assert.deepEqual(readsDuringPreview, [], '预览不得读任何文件内容（体积必须来自 statSize）');
  assert.equal(previewed.sizeBytes, 157, '体积 = 成员文件字节合计');
  assert.deepEqual(previewed.items, adapter.listUnits(exported), '预览的单元清单必须与导出的 listUnits 逐项相同');
  assert.deepEqual(previewed.section.counts, exported.counts);
  assert.deepEqual(previewed.section.warnings, exported.warnings);
  assert.deepEqual(
    previewed.section.data.files.map((f) => f.relativePath),
    exported.data.files.map((f) => f.relativePath),
    '预览的文件集合与顺序必须与导出相同',
  );
  assert.ok(
    previewed.section.data.files.every((f) => f.data.length === 0 && f.contentHash === ''),
    '预览产出的 FilesSection 是无内容形态（绝不进 ZIP：空内容一旦被当导出产物就会写出空文件）',
  );
});

test('preview：字节闸门下的剔除与告警与 export 逐项相等（预览说会带什么，导出就带什么）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await ctx.fs.writeFile('skills/big/a.md', new Uint8Array(100));
  await ctx.fs.writeFile('skills/big/b.md', new Uint8Array(100));
  await ctx.fs.writeFile('skills/small/c.md', new Uint8Array(10));
  // 闸门 150 B：big 单元 200 B 整块放不下，small 单元 10 B 放得下
  const adapter = new ProbeAdapter(150);

  const exported = await adapter.export(ctx, { includeSecrets: false });
  const previewed = await adapter.preview(ctx, { includeSecrets: false });

  assert.deepEqual(paths(exported), ['small/c.md'], '导出：放不下的单元整块剔除');
  assert.deepEqual(previewed.items.map((u) => u.label), ['small'], '预览：被剔除的单元不得出现在选择器里');
  assert.equal(previewed.sizeBytes, 10);
  assert.deepEqual(previewed.section.warnings, exported.warnings, '闸门告警必须逐字相同（绝不静默）');
});


/* ---------------- ⑨ statInfo：体积与时间合并成一次 stat（2026-09） ---------------- */

/**
 * 「宿主实现 statInfo」的门面：一次 stat 同时给体积与 mtime。
 *
 * 断言口径与 ⑧ 同源：必须用**调用次数**证明合并生效 —— 旧的两个门面（statSize / mtimeMs）
 * 与 readFile 都装成「一被调用就抛哨兵」，只要还走老路就立刻红。
 */
function withStatInfo(ctx: MockHostContext, sizes: Record<string, number>, mtimes: Record<string, number>): string[] {
  const calls: string[] = [];
  Object.defineProperty(ctx.fs, 'statInfo', {
    configurable: true,
    value: async (rel: string): Promise<{ size: number; mtimeMs: number } | null> => {
      calls.push(rel);
      const size = sizes[rel];
      const mtimeMs = mtimes[rel];
      return size === undefined || mtimeMs === undefined ? null : { size, mtimeMs };
    },
  });
  const boom = async (): Promise<never> => { throw new Error('__SHOULD_NOT_BE_CALLED__'); };
  Object.defineProperty(ctx.fs, 'statSize', { value: boom, configurable: true });
  Object.defineProperty(ctx.fs, 'mtimeMs', { value: boom, configurable: true });
  return calls;
}

test('preview：宿主实现 statInfo 时一次 stat 同时拿到体积与时间（不再调 statSize / mtimeMs / readFile）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.fs = new CountingFs(ctx.homeDir);
  await ctx.fs.writeFile('skills/alpha/SKILL.md', new Uint8Array(100));
  await ctx.fs.writeFile('skills/alpha/extra.md', new Uint8Array(50));
  const calls = withStatInfo(
    ctx,
    { 'skills/alpha/SKILL.md': 100, 'skills/alpha/extra.md': 50 },
    { 'skills/alpha/SKILL.md': 111, 'skills/alpha/extra.md': 222 },
  );
  const adapter = new ProbeAdapter(1024 * 1024);

  const previewed = await adapter.preview(ctx, { includeSecrets: false });

  assert.equal(previewed.sizeBytes, 150);
  assert.deepEqual(calls.sort(), ['skills/alpha/SKILL.md', 'skills/alpha/extra.md'], '每个文件恰好一次 statInfo');
  assert.deepEqual(
    [...(previewed.statTimes ?? new Map()).entries()].sort(),
    [['skills/alpha/SKILL.md', 111], ['skills/alpha/extra.md', 222]],
    '本趟 stat 顺带的时间必须带出来（调用方据此省掉第二趟）',
  );
  assert.deepEqual((ctx.fs as CountingFs).reads, [], '预览仍然不得读文件内容');
});

test('preview：statInfo 对某个文件返回 null → 退回 statSize（只慢不坏），且不产出该文件的时间', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.fs = new CountingFs(ctx.homeDir);
  await ctx.fs.writeFile('skills/alpha/SKILL.md', new Uint8Array(100));
  await ctx.fs.writeFile('skills/alpha/extra.md', new Uint8Array(50));
  const calls = withStatInfo(
    ctx,
    { 'skills/alpha/extra.md': 50 },
    { 'skills/alpha/extra.md': 222 },
  );
  // 只把 statSize 换成可用实现（mtimeMs 保持哨兵：退回路径也不该调它）
  const realStatSize = MemFs.prototype.statSize.bind(ctx.fs);
  Object.defineProperty(ctx.fs, 'statSize', { value: realStatSize, configurable: true });
  const adapter = new ProbeAdapter(1024 * 1024);

  const previewed = await adapter.preview(ctx, { includeSecrets: false });
  assert.equal(previewed.sizeBytes, 150, '两个文件的体积都对（一个走 statInfo，一个走 statSize）');
  assert.deepEqual(calls, ['skills/alpha/SKILL.md', 'skills/alpha/extra.md'], '两个文件都先试 statInfo');
  assert.deepEqual([...(previewed.statTimes ?? new Map()).entries()], [['skills/alpha/extra.md', 222]], '只有拿到 statInfo 的文件有时间');
});

test('preview：宿主未实现 statSize 时退回 readFile，体积与导出一致（只慢，不坏）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.fs = new CountingFs(ctx.homeDir);
  dropStatSize(ctx);
  await ctx.fs.writeFile('skills/a/x.md', new Uint8Array(33));
  const adapter = new ProbeAdapter(1024 * 1024);

  const exported = await adapter.export(ctx, { includeSecrets: false });
  const readsAfterExport = (ctx.fs as CountingFs).reads.length;
  const previewed = await adapter.preview(ctx, { includeSecrets: false });

  assert.equal((ctx.fs as CountingFs).reads.length, readsAfterExport + 1, '退回路径按文件读一次（只取长度）');
  assert.equal(previewed.sizeBytes, 33);
  assert.deepEqual(previewed.items, adapter.listUnits(exported));
});

test('unitsFromEntries：与 unitsFromFiles 对同一批文件给出逐项相同的单元（两条聚合规则只有一份）', () => {
  const files = [
    { relativePath: 'a/1.md', data: new Uint8Array(10) },
    { relativePath: 'a/2.md', data: new Uint8Array(5) },
    { relativePath: 'b.md', data: new Uint8Array(3) },
  ];
  assert.deepEqual(
    unitsFromEntries('skills', files.map((f) => ({ relativePath: f.relativePath, sizeBytes: f.data.byteLength })), defaultUnitId),
    unitsFromFiles('skills', files, defaultUnitId),
  );
});


/* ------------------------------------------- 读失败口径（ADV-1：读不出 ≠ 不存在） */

const UNREADABLE_HOME = 'C:\\Users\\fixture-unreadable';

/** 让目标 fs 的 readFile 按给定 errno 失败（EACCES / EPERM / EBUSY / EIO）。 */
function failingRead(ctx: MockHostContext, code: string): void {
  ctx.fs.readFile = async () => {
    throw Object.assign(new Error(`${code}: simulated`), { code });
  };
}

function filesSectionOf(rel: string, data: Uint8Array): FilesSection {
  return { version: 1, files: [{ relativePath: rel, data, contentHash: sha256Hex(data) }] };
}

test('读失败（ADV-1）：EACCES 判 Error、不带 target、写入闸门为 false —— 绝不当成「不存在」去覆盖', async () => {
  const target = makeContext('win32', UNREADABLE_HOME);
  const data = new TextEncoder().encode('包内的技能内容');
  const section = filesSectionOf('bundle-a/SKILL.md', data);
  failingRead(target, 'EACCES');

  const items = await new SkillsAdapter().analyzeImport(section, makeImportContext(target, new Map()));
  assert.equal(items.length, 1);
  const item = items[0] as PlanItem;
  assert.equal(item.kind, 'Error');
  assert.equal(item.severity, 'error');
  assert.equal(item.target, undefined, '读失败项不得带 target（否则执行期会覆盖）');
  assert.ok(item.description.includes('EACCES'), '文案要带 errno 码：' + item.description);
  assert.ok(item.description.includes('bundle-a/SKILL.md'), '文案要带相对路径：' + item.description);
  assert.equal(planItemWritesTarget(item), false);
});

test('读失败（ADV-1）：EPERM / EBUSY / EIO 同样判 Error（只有 ENOENT 才允许继续判 Create）', async () => {
  const data = new TextEncoder().encode('x');
  const section = filesSectionOf('bundle-a/SKILL.md', data);
  for (const code of ['EPERM', 'EBUSY', 'EIO']) {
    const target = makeContext('win32', UNREADABLE_HOME);
    failingRead(target, code);
    const items = await new SkillsAdapter().analyzeImport(section, makeImportContext(target, new Map()));
    const item = items[0] as PlanItem;
    assert.equal(item.kind, 'Error', `${code} 必须判 Error`);
    assert.equal(item.target, undefined, `${code} 不得带 target`);
    assert.ok(item.description.includes(code), `${code} 要出现在文案里`);
  }
});

test('读失败（ADV-1）：ENOENT 仍是 Create 带 target（既有语义不许变）', async () => {
  const target = makeContext('win32', UNREADABLE_HOME);
  const data = new TextEncoder().encode('x');
  const items = await new SkillsAdapter().analyzeImport(
    filesSectionOf('bundle-a/SKILL.md', data), makeImportContext(target, new Map()),
  );
  const item = items[0] as PlanItem;
  assert.equal(item.kind, 'Create');
  assert.equal(item.target?.ref, 'bundle-a/SKILL.md');
  assert.equal(planItemWritesTarget(item), true);
});

test('读失败（ADV-1）：能读但内容不同仍是 Conflict（成功路径没被改坏）', async () => {
  const target = makeContext('win32', UNREADABLE_HOME);
  await target.fs.writeFile('skills/bundle-a/SKILL.md', new TextEncoder().encode('本机版本'));
  const items = await new SkillsAdapter().analyzeImport(
    filesSectionOf('bundle-a/SKILL.md', new TextEncoder().encode('包内版本')),
    makeImportContext(target, new Map()),
  );
  const item = items[0] as PlanItem;
  assert.equal(item.kind, 'Conflict');
  assert.equal(planItemWritesTarget(item), false, '未裁决的 Conflict 不写');
});

test('读失败（ADV-1）：sessions 分区同样拒绝覆盖，applyItem 零写入', async () => {
  const target = makeContext('win32', UNREADABLE_HOME);
  const rel = '--p--/session-1/session.v4.jsonl';
  const existing = new TextEncoder().encode('本机已有内容');
  await target.fs.writeFile(`sessions/${rel}`, existing);
  const before = await target.fs.readFile(`sessions/${rel}`);
  const realRead = target.fs.readFile.bind(target.fs);
  failingRead(target, 'EACCES');

  const data = new TextEncoder().encode('包内内容');
  const section = filesSectionOf(rel, data);
  const adapter = new SessionsAdapter();
  const ctx = makeImportContext(target, new Map([['sessions', section]]));
  const items = await adapter.analyzeImport(section, ctx);

  const item = items[0] as PlanItem;
  assert.equal(item.kind, 'Error');
  assert.equal(item.target, undefined);
  assert.equal(planItemWritesTarget(item), false);

  // 引擎真实写入路径：Error 项没有 target ⇒ applyItem 直接拒绝，盘面零变化
  const applied = await adapter.applyItem(item, ctx);
  assert.equal(applied.ok, false);
  target.fs.readFile = realRead; // 验盘面时恢复真实读，避免读到注入的 errno
  assert.deepEqual(await target.fs.readFile(`sessions/${rel}`), before);
});

test('读失败（ADV-1）：errno 取不到时文案回落到 EIO（不吞成「不存在」）', async () => {
  const target = makeContext('win32', UNREADABLE_HOME);
  target.fs.readFile = async () => {
    throw new Error('boom'); // 无 code 的非 errno 错误
  };
  const items = await new SkillsAdapter().analyzeImport(
    filesSectionOf('bundle-a/SKILL.md', new TextEncoder().encode('x')), makeImportContext(target, new Map()),
  );
  const item = items[0] as PlanItem;
  assert.equal(item.kind, 'Error');
  assert.ok(item.description.includes('EIO'), '无 errno 时用 EIO：' + item.description);
});

/* ---------------- 整包上限 2 GiB（2026-11）：闸门边界 ---------------- */

const GIB = 1024 * 1024 * 1024;

/**
 * 闸门在 2 GiB 边界上的三档行为（不真读 2 GiB：内容只写 1 字节，体积由 `statInfo` 伪造）。
 *
 * 生产阈值是 `MAX_FILE_SECTION_BYTES = BUNDLE_MAX_BYTES = 2 GiB`；预览路径（size 模式）只 stat
 * 不读内容，正是「预算判定不需要把字节驻留内存」的那条链路，所以用它驱动真实阈值。
 */
test('字节闸门（2 GiB）：恰好 2 GiB 通过 / 2 GiB+1 剔除 / 跨单元累加越界', async () => {
  assert.equal(MAX_FILE_SECTION_BYTES, 2 * GIB, '生产闸门必须是 2 GiB');
  assert.equal(MAX_FILE_SECTION_BYTES, BUNDLE_MAX_BYTES, '分区闸门与整包限额必须同源（同一常量）');

  const build = async (sizes: Record<string, number>) => {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    for (const unit of Object.keys(sizes)) await writeSized(ctx, `skills/${unit}/f.md`, 1);
    // 伪造体积：真实文件只有 1 字节，`statInfo` 报告 1 GiB 级大小 ⇒ 单测不吞内存
    ctx.fs.statInfo = async (rel: string) => {
      for (const [unit, size] of Object.entries(sizes)) {
        if (rel === `skills/${unit}/f.md`) return { size, mtimeMs: 1_000 };
      }
      return null;
    };
    return ctx;
  };

  // ① 恰好 2 GiB：两个 1 GiB 单元全部入选，之后再无余量 ⇒ 第三个单元整块剔除
  const exact = await new SkillsAdapter().preview(await build({ alpha: GIB, beta: GIB, gamma: 1 }), { includeSecrets: false });
  assert.deepEqual(paths(exact.section).sort(), ['alpha/f.md', 'beta/f.md'], '恰好 2 GiB 必须全部保留');
  assert.equal(exact.sizeBytes, 2 * GIB, '累计字节数必须正好 2 GiB');
  assert.equal(exact.section.warnings.length, 1, '剔除必须留一条告警（绝不静默）');
  assert.match(exact.section.warnings[0] ?? '', /gamma/, '告警必须点名被剔除的单元');

  // ② 2 GiB + 1：单个单元越界 1 字节即整块剔除（单元不可拆分）
  const overSingle = await new SkillsAdapter().preview(await build({ alpha: 2 * GIB + 1 }), { includeSecrets: false });
  assert.deepEqual(paths(overSingle.section), [], '2 GiB + 1 字节的单元必须整块剔除');
  assert.equal(overSingle.sizeBytes, 0);

  // ②' 先放满 1 GiB，再来一个 1 GiB + 1 的单元：余量不足 ⇒ 后者剔除，已入选的不动
  const overRest = await new SkillsAdapter().preview(await build({ alpha: GIB, beta: GIB + 1 }), { includeSecrets: false });
  assert.deepEqual(paths(overRest.section), ['alpha/f.md'], '余量 1 GiB 装不下 1 GiB + 1 字节');
  assert.equal(overRest.sizeBytes, GIB);

  // ③ 跨单元累加：三个 0.75 GiB 单元，累计到 1.5 GiB 后第三个放不下（0.75 > 0.5 余量）
  const cross = await new SkillsAdapter().preview(
    await build({ alpha: 0.75 * GIB, beta: 0.75 * GIB, gamma: 0.75 * GIB }),
    { includeSecrets: false },
  );
  assert.deepEqual(paths(cross.section).sort(), ['alpha/f.md', 'beta/f.md'], '累加到上限为止，第三个单元必须剔除');
  assert.equal(cross.sizeBytes, 1.5 * GIB);
  assert.match(cross.section.warnings[0] ?? '', /gamma/);
});

/* ---------------- ⑨ analyzeImport 并发预读（T5）：保序 + 内存闸门 ---------------- */

/**
 * 预读探针 fs：记录起读顺序 / 完成顺序 / 起读瞬间的在飞数，并可用**微任务阶梯**制造确定的
 * 乱序完成 —— 不用计时器，慢机器或 CI 高负载都不会翻转结论。
 *
 * `ladder(callIndex)` = 该次读返回前先 `await Promise.resolve()` 的次数：链越长完成越晚，
 * 于是「越靠前的条目越晚完成」，完成顺序与输入顺序严格相反。
 */
class PrefetchProbeFs extends MemFs {
  readonly starts: string[] = [];
  readonly completions: string[] = [];
  /** 每次读起手那一刻的在飞数（1 = 串行，>1 = 并发） */
  readonly startLevels: number[] = [];
  readonly failOn = new Map<string, string>();
  inFlight = 0;
  maxInFlight = 0;
  ladder: (callIndex: number) => number = () => 0;

  override async readFile(relPath: string): Promise<Uint8Array> {
    const key = normalizePath(relPath);
    const callIndex = this.starts.length;
    this.starts.push(key);
    this.startLevels.push(this.inFlight + 1);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      for (let i = this.ladder(callIndex); i > 0; i -= 1) await Promise.resolve();
      const code = this.failOn.get(key);
      if (code !== undefined) throw Object.assign(new Error(`${code}: simulated`), { code });
      return await super.readFile(relPath);
    } finally {
      this.inFlight -= 1;
      this.completions.push(key);
    }
  }
}

/** 预读探针：把并发预读的累计字节阈值降到 `prefetchBytes`（生产代码不覆写，同 sectionByteLimit） */
class PrefetchAdapter extends ProbeAdapter {
  private readonly prefetchBytes: number;
  constructor(sectionLimit: number, prefetchBytes: number) {
    super(sectionLimit);
    this.prefetchBytes = prefetchBytes;
  }
  protected override analyzeReadPrefetchBytes(): number {
    return this.prefetchBytes;
  }
}

/** 造 `count` 条 `prefetch/f-NN.md`，每条 `bytesAt(i)` 字节（内容随条目变化，避免同字节误判） */
function prefetchSection(count: number, bytesAt: (i: number) => number): FilesSection {
  return {
    version: 1,
    files: Array.from({ length: count }, (_, i) => {
      const data = new Uint8Array(bytesAt(i)).fill(i % 251);
      return { relativePath: `prefetch/f-${String(i).padStart(2, '0')}.md`, data, contentHash: sha256Hex(data) };
    }),
  };
}

/** 按 `modeOf(i)` 预置本机状态：same=同字节、diff=不同字节、missing=不写（ENOENT） */
async function seedLocalFiles(
  target: MockHostContext,
  section: FilesSection,
  modeOf: (i: number) => 'same' | 'diff' | 'missing',
): Promise<void> {
  for (let i = 0; i < section.files.length; i += 1) {
    const file = section.files[i] as FileEntry;
    const mode = modeOf(i);
    if (mode === 'missing') continue;
    const data = mode === 'same' ? file.data : new TextEncoder().encode(`本机版本 ${i}`);
    await target.fs.writeFile(path.join('skills', file.relativePath), data);
  }
}

test('并发预读（T5）：读的完成顺序被打乱也不改变判定顺序（与串行版逐字一致）', async () => {
  const COUNT = 20;
  const section = prefetchSection(COUNT, (i) => 8 + i);
  // 期望 kinds 只由「本机状态」决定：同字节 Skip / 不同字节 Conflict / 缺失 Create / EACCES Error
  const expectedKinds = section.files.map((file, i) => {
    if (file.relativePath === 'prefetch/f-07.md') return 'Error';
    if (i % 4 === 2) return 'Create';
    if (i % 4 === 0) return 'Skip';
    return 'Conflict';
  });

  const run = async (ladder: (callIndex: number) => number) => {
    const target = makeContext('win32', 'C:\\Users\\alice');
    const fs = new PrefetchProbeFs(target.homeDir);
    fs.ladder = ladder;
    // 只有第 7 条读不出（errno 从预读槽位原样带回，不是被当成「不存在」）
    fs.failOn.set('skills/prefetch/f-07.md', 'EACCES');
    target.fs = fs;
    await seedLocalFiles(target, section, (i) => (i % 4 === 2 ? 'missing' : i % 4 === 0 ? 'same' : 'diff'));
    const items = await new ProbeAdapter(1024 * 1024).analyzeImport(section, makeImportContext(target, new Map()));
    return { items, fs };
  };

  // ① 完成顺序严格倒序（越靠前完成越晚）② 完成顺序与输入顺序一致 ③ 不设阶梯（自然微任务顺序）
  const reversed = await run((callIndex) => COUNT - callIndex);
  const ascending = await run((callIndex) => callIndex);
  const natural = await run(() => 0);

  // 前提自检：倒序那轮必须真的乱序完成，否则这条用例什么也没验证到
  assert.notDeepEqual(reversed.fs.completions, reversed.fs.starts, '倒序阶梯必须让完成顺序偏离起读顺序');
  assert.deepEqual(ascending.fs.completions, ascending.fs.starts, '升序阶梯的完成顺序应与起读顺序一致');

  // 核心断言：三次的判定结果逐项相同（顺序 + 内容），且顺序 = 原输入顺序
  assert.deepEqual(reversed.items, natural.items, '乱序完成不得改变任何一项（顺序语义与串行版一致）');
  assert.deepEqual(ascending.items, natural.items, '完成顺序不同但结果必须逐项相同');
  assert.deepEqual(
    natural.items.map((item) => item.id),
    section.files.map((file) => `skills:${file.relativePath}`),
    '计划项顺序必须与 data.files 的原顺序严格一致（归位按输入 index，不按完成先后）',
  );
  assert.deepEqual(natural.items.map((item) => item.kind), expectedKinds, '每一项的判定必须由本机状态决定');
  assert.ok(
    natural.items[7]?.description.includes('EACCES'),
    'errno 必须从预读槽位原样带回：' + (natural.items[7]?.description ?? ''),
  );

  // 并发确实在用，且有上限（上限 = previewStatConcurrency = 16，见下一条用例的精确断言；
  // 本用例有 1 条 EACCES 在读之前就失败、不占在飞名额，故峰值只会 ≤ 16）
  assert.ok(
    natural.fs.maxInFlight > 1 && natural.fs.maxInFlight <= 16,
    `并发必须真的发生且不超过 16：实测峰值 ${natural.fs.maxInFlight}`,
  );
  assert.equal(natural.fs.starts.length, COUNT, '每条只读一次（预读不重复读）');
});

test('并发预读（T5）：累计字节超阈值后退回串行 —— 仍全部读完、顺序不变、不再并发', async () => {
  const COUNT = 40;
  const BYTES = 64;
  const section = prefetchSection(COUNT, () => BYTES);
  const CONCURRENCY = 16; // previewStatConcurrency
  const expectedIds = section.files.map((file) => `skills:${file.relativePath}`);

  const run = async (prefetchBytes: number) => {
    const target = makeContext('win32', 'C:\\Users\\alice');
    const fs = new PrefetchProbeFs(target.homeDir);
    target.fs = fs;
    // 全部与本机同字节 ⇒ 每条都应判 Skip（顺带证明「读到了」而不只是「没报错」）
    await seedLocalFiles(target, section, () => 'same');
    const items = await new PrefetchAdapter(1024 * 1024, prefetchBytes)
      .analyzeImport(section, makeImportContext(target, new Map()));
    return { items, fs };
  };

  // 阈值 64 B ≈ 一条：第一个窗口（16 × 64 B = 1024 B）就超阈值 ⇒ 第 16 条起退回串行
  const limited = await run(64);
  assert.deepEqual(limited.items.map((item) => item.id), expectedIds, '越阈值后顺序仍必须与原顺序一致');
  assert.deepEqual(limited.items.map((item) => item.kind), section.files.map(() => 'Skip'), '越阈值不是放弃：每条都要读完并判定');
  assert.equal(limited.fs.starts.length, COUNT, '每条读且只读一次（串行回退不重复读）');
  assert.equal(limited.fs.maxInFlight, CONCURRENCY, '第一个窗口仍是并发（否则测的不是「回退」而是「一开始就串行」）');
  assert.deepEqual(
    limited.fs.startLevels.slice(CONCURRENCY),
    section.files.slice(CONCURRENCY).map(() => 1),
    '超出驻留预算后必须严格串行（每次起读时在飞数恒为 1）',
  );
  assert.deepEqual(
    limited.fs.starts.slice(CONCURRENCY),
    section.files.slice(CONCURRENCY).map((file) => `skills/${file.relativePath}`),
    '串行回退段按原输入顺序逐条读',
  );

  // 对照组：同一批夹具、只把阈值放大到总量之上 ⇒ 不再回退（证明上面的串行是阈值触发的）
  const unlimited = await run(1024 * 1024);
  assert.deepEqual(unlimited.items, limited.items, '阈值只影响怎么读，不影响判定结果');
  assert.ok(
    unlimited.fs.startLevels.slice(CONCURRENCY).some((level) => level > 1),
    '阈值足够时后面的批次仍在并发（对照组成立）',
  );
});

/* ---------------- ⑧ 列举失败：只有 ENOENT 才是「空目录」（ADV-2） ---------------- */

/** 让 `listRecursive(dir)` 抛带 errno 码的错误（模拟「存在但读不出」/「真的不存在」） */
function breakListing(ctx: MockHostContext, dir: string, code: string): void {
  const real = ctx.fs.listRecursive.bind(ctx.fs);
  Object.defineProperty(ctx.fs, 'listRecursive', {
    configurable: true,
    value: async (target: string): Promise<string[]> => {
      if (target.replace(/\\/g, '/').replace(/\/+$/, '') === dir) {
        throw Object.assign(new Error(`${code}: simulated`), { code });
      }
      return real(target);
    },
  });
}

/**
 * 审计 ADV-2（medium）：`catch {}` 把「读不出」当成「空目录」。
 *
 * 后果不是少带文件，而是**用空分区覆盖远端**：files=0 进包 ⇒ 目标机按「本机删光了」处理。
 * 所以判据只有一条：ENOENT（真的不存在）= 空；其余 errno = 该分区导出失败（由既有
 * `sync.sectionFailed` 通道兜住，失败分区不进载荷）。这条同时保护 sessions 等所有文件类分区。
 */
test('ADV-2-⑧：列举抛 EACCES 必须失败（不得当作空分区），ENOENT 才是空目录', async () => {
  // EACCES：导出必须抛错，且文案说「读不出」+ 给出 errno 码与分区名
  const denied = makeContext('linux', '/home/alice');
  await writeSized(denied, 'skills/alpha/a.txt', 4);
  breakListing(denied, 'skills', 'EACCES');
  await assert.rejects(
    () => new ProbeAdapter(1024).export(denied, { includeSecrets: false }),
    (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      assert.match(message, /读不出/, '文案必须说「读不出」，不得说成「空」');
      assert.match(message, /EACCES/, '必须带上 errno 码（这不是一句泛泛的「失败」）');
      assert.match(message, /Skills/, '必须点名分区');
      return true;
    },
  );

  // ENOENT：本机真的没有该分区 ⇒ 仍然是「空库」正常路径（零错误、只报空目录）
  const missing = makeContext('linux', '/home/alice');
  breakListing(missing, 'skills', 'ENOENT');
  const out = await new ProbeAdapter(1024).export(missing, { includeSecrets: false });
  assert.deepEqual(paths(out), [], 'ENOENT 仍是空分区');
  assert.ok(out.warnings.includes(zhMsg('adapter.dirEmpty', { type: 'Skills' })), '空目录告警照旧');
  assert.ok(!out.warnings.some((w) => w.includes('读不出')), 'ENOENT 不该触发「读不出」');
});

/* ---------------- ⑨ P0-4b：链接目标的敏感复核（F3-02） ---------------- */

test('P0-4b ①：链接目标命中凭据 ⇒ 内容不进包，且报告里有一条 sensitive 原因', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  // 链接内容以**链接名**落在盘上：`skills/keys/x` → `~/.dsh/.credentials.yaml`
  await ctx.fs.writeFile('skills/keys/x', new TextEncoder().encode('token: super-secret\n'));
  await ctx.fs.writeFile('skills/notes/a.md', new TextEncoder().encode('# keep\n'));
  // 真实链接构造见下一条（POSIX）；本条钉「判定 + 报告口径」，用真实 walker 的产出形状喂进去
  ctx.fs.listRecursiveDetailed = async () => ({
    paths: ['skills/keys/x', 'skills/notes/a.md'],
    skippedLinks: [],
    skippedDepDirs: [],
    followedLinks: 1,
    unreadableDirs: [],
    followedFileLinks: [{ path: 'skills/keys/x', target: '.dsh/.credentials.yaml' }],
  });

  const section = await new ProbeAdapter(1024).export(ctx, { includeSecrets: false });

  assert.deepEqual(paths(section), ['notes/a.md'], '链接指向凭据 ⇒ 整条不进包，同分区其它文件照旧');
  assert.equal(
    section.data.files.some((f) => f.relativePath === 'keys/x'),
    false,
    '链接内容确实不在产物里（不是「报了警但其实还在」）',
  );
  const line = section.warnings.find((w) => w.includes('指向凭据文件的链接')) ?? '';
  assert.notEqual(line, '', `报告必须有 sensitive 原因的跳过行，实际: ${section.warnings.join(' | ')}`);
  assert.match(line, /skills\/keys\/x/, '被跳过的链接路径必须点名（用户要能去处理它）');
});

test('P0-4b ②：链接目标不是凭据时照旧跟随（不得误伤普通链接）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await ctx.fs.writeFile('skills/keys/notes.md', new TextEncoder().encode('# linked note\n'));
  ctx.fs.listRecursiveDetailed = async () => ({
    paths: ['skills/keys/notes.md'],
    skippedLinks: [],
    skippedDepDirs: [],
    followedLinks: 1,
    unreadableDirs: [],
    followedFileLinks: [{ path: 'skills/keys/notes.md', target: 'skills/dotfiles/notes.md' }],
  });

  const section = await new ProbeAdapter(1024).export(ctx, { includeSecrets: false });

  assert.deepEqual(paths(section), ['keys/notes.md'], '目标不敏感 ⇒ 链接内容照旧进包');
  assert.equal(section.warnings.some((w) => w.includes('指向凭据文件的链接')), false, '不该报敏感跳过');
});

test('P0-4b ③：真实符号链接指向凭据（真盘 + 真 walker，POSIX）', async (t) => {
  // 造真链接需要权限：Windows 上普通用户进程建文件链接要开发者模式 / SeCreateSymbolicLinkPrivilege。
  // 建不出来就**跳过并如实标注**，不许把它写成已通过（POSIX 跑法见回执）。
  const home = await nodeFs.mkdtemp(path.join(nodeOs.tmpdir(), 'dcm-link-home-'));
  try {
    await nodeFs.mkdir(path.join(home, '.dsh'), { recursive: true });
    await nodeFs.mkdir(path.join(home, 'skills', 'keys'), { recursive: true });
    await nodeFs.writeFile(path.join(home, '.dsh', '.credentials.yaml'), 'token: super-secret\n', 'utf8');
    try {
      await nodeFs.symlink(path.join(home, '.dsh', '.credentials.yaml'), path.join(home, 'skills', 'keys', 'x'));
    } catch (err) {
      t.skip('本机建不了符号链接（Windows 需开发者模式）: ' + (err instanceof Error ? err.message : String(err)));
      return;
    }

    const listing = await listRecursiveFollowingLinks(path.join(home, 'skills'), home);
    assert.deepEqual(
      listing.followedFileLinks,
      [{ path: 'skills/keys/x', target: '.dsh/.credentials.yaml' }],
      '真实遍历必须把「链接名 → 目标」记下来（判据靠它，不靠猜）',
    );

    // 端到端：同一份真实 listing 喂给适配器 ⇒ 内容不进包 + 报告点名
    const ctx = makeContext('linux', home);
    await ctx.fs.writeFile('skills/keys/x', new TextEncoder().encode('token: super-secret\n'));
    ctx.fs.listRecursiveDetailed = async () => listing;
    const section = await new ProbeAdapter(1024).export(ctx, { includeSecrets: false });

    assert.deepEqual(paths(section), [], '链接指向凭据 ⇒ 分区里一条都不该进包');
    const line = section.warnings.find((w) => w.includes('指向凭据文件的链接')) ?? '';
    assert.match(line, /skills\/keys\/x/, `报告必须点名被跳过的链接，实际: ${section.warnings.join(' | ')}`);
  } finally {
    await nodeFs.rm(home, { recursive: true, force: true });
  }
});

test('P0-4b ④：home 拼写与 realpath 形态不同（8.3 短名 / 目录链接）时，链接目标仍须是 home 相对', async (t) => {
  // 回归 P0-4b ③ 在 GitHub windows-latest / macos-latest 上的红：
  // 链接目标取自 `realpathSafe`（长名形态），而相对基准曾用调用方拼写的 home。
  // 两侧形态不同 ⇒ `path.relative` 剥不掉共同前缀，结果退化成 `../../../../../runneradmin/…` 链。
  // 这与 recovery-rules「围栏两侧须同一坐标系」同源。
  //
  // 构造要点：**不能用大小写错位**（`path.win32.relative` 内部会折小写，测不出来），
  // 也不能靠真实 8.3 短名（要 `GetShortPathName`，还依赖卷设置）。这里用「经目录链接间接引用」：
  // `path.resolve(链接路径)` 保留链接拼写，`realpathSync.native` 一定解析到目标真实路径 ⇒
  // 两个基准必然不同，与 CI 上 `C:\Users\RUNNER~1\…` vs `runneradmin` 是同一类错位。
  // Windows 用 `junction`（普通用户可建，不需要开发者模式），POSIX 用 `dir`。
  const root = await nodeFs.mkdtemp(path.join(nodeOs.tmpdir(), 'dcm-link-coord-'));
  try {
    const realHome = path.join(root, 'real-home');
    await nodeFs.mkdir(path.join(realHome, '.dsh'), { recursive: true });
    await nodeFs.mkdir(path.join(realHome, 'skills', 'keys'), { recursive: true });
    await nodeFs.writeFile(path.join(realHome, '.dsh', '.credentials.yaml'), 'token: super-secret\n', 'utf8');
    try {
      await nodeFs.symlink(path.join(realHome, '.dsh', '.credentials.yaml'), path.join(realHome, 'skills', 'keys', 'x'));
    } catch (err) {
      t.skip('本机建不了文件符号链接（Windows 需开发者模式）: ' + (err instanceof Error ? err.message : String(err)));
      return;
    }

    const viaLink = path.join(root, 'via-home');
    try {
      await nodeFs.symlink(realHome, viaLink, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (err) {
      t.skip('本机建不了目录链接: ' + (err instanceof Error ? err.message : String(err)));
      return;
    }

    const listing = await listRecursiveFollowingLinks(path.join(viaLink, 'skills'), viaLink);
    assert.deepEqual(
      listing.followedFileLinks,
      [{ path: 'skills/keys/x', target: '.dsh/.credentials.yaml' }],
      'home 拼写与 realpath 不同（8.3 短名 / 目录链接 / macOS /var）时，'
      + '链接目标仍必须是 home 相对路径；退化成 `..` 链说明两个基准没对齐同一坐标系',
    );
  } finally {
    await nodeFs.rm(root, { recursive: true, force: true });
  }
});

test('P2-6/F3-09：NFD 归档与本机 NFC 文件在 unitId 与幂等判定上一致，且导出不改 relativePath 载荷', async () => {
  const nfdRel = 'cafe\u0301/SKILL.md';
  const nfcRel = 'caf\u00e9/SKILL.md';
  const bytes = new TextEncoder().encode('# cafe skill\n');

  // ① 导出保持 NFD relativePath 原样不改写，同时 listUnits 的 unitId 按 NFC 归一
  const src = makeContext('darwin', '/Users/alice');
  await src.fs.writeFile('skills/' + nfdRel, bytes);
  const exported = await new ProbeAdapter(1024).export(src, { includeSecrets: false });
  assert.deepEqual(paths(exported), [nfdRel], '载荷 relativePath 必须逐字保留原字节');
  const units = new ProbeAdapter(1024).listUnits(exported);
  assert.equal(units[0]?.id, 'skills:caf\u00e9', '单元 id 必须按 NFC 归一');

  // ② 目标机盘上是 NFC，导入 NFD 同内容条目 ⇒ 判 Skip（不重复 Create）
  const dst = makeContext('linux', '/home/bob');
  await dst.fs.writeFile('skills/' + nfcRel, bytes);
  const items = await new ProbeAdapter(1024).analyzeImport(exported.data, makeImportContext(dst, new Map()));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'Skip', 'NFC/NFD 同内容应判 Skip');
  assert.equal(items[0]?.unitId, 'skills:caf\u00e9');
});

test('decodeTextPreview：UTF-8 文本正常解码、超长截断不破多字节字符、二进制与非法 UTF-8 返回 undefined', () => {
  const enc = new TextEncoder();
  assert.equal(decodeTextPreview(enc.encode('# AGENTS\nhello 世界')), '# AGENTS\nhello 世界');

  // 超过 2048 字节的中文文本：按 UTF-8 边界回退后截断并加省略号，不抛错也不出替换符
  const longCjk = '中'.repeat(1000); // 3000 bytes
  const preview = decodeTextPreview(enc.encode(longCjk));
  assert.ok(preview !== undefined && preview.endsWith('…'));
  assert.equal(preview.includes('\uFFFD'), false);

  // 含 NUL 字节的二进制 ⇒ undefined
  assert.equal(decodeTextPreview(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])), undefined);

  // 非法 UTF-8 ⇒ undefined
  assert.equal(decodeTextPreview(new Uint8Array([0xff, 0xfe, 0x80])), undefined);
});

test('文件类冲突：文本文件（如 AGENTS.md）带两方 conflictPreview，二进制与敏感文件不带', async () => {
  const enc = new TextEncoder();
  const localText = '# Local AGENTS\nrule-1';
  const remoteText = '# Remote AGENTS\nrule-2';
  const dst = makeContext('win32', 'C:\\Users\\alice');
  await dst.fs.writeFile('AGENTS.md', enc.encode(localText));
  await dst.fs.writeFile('skills/bin/a.bin', new Uint8Array([1, 2, 0, 3]));
  await dst.fs.writeFile('skills/sec/.env', enc.encode('SECRET=local'));

  const instItems = await new AgentInstructionsAdapter().analyzeImport(
    { version: 1, files: [{ relativePath: 'AGENTS.md', data: enc.encode(remoteText), contentHash: sha256Hex(enc.encode(remoteText)) }] },
    makeImportContext(dst, new Map()),
  );
  assert.equal(instItems[0]?.kind, 'Conflict');
  assert.deepEqual(instItems[0]?.conflictPreview, { local: localText, remote: remoteText });

  const skillItems = await new SkillsAdapter().analyzeImport(
    {
      version: 1,
      files: [
        { relativePath: 'bin/a.bin', data: new Uint8Array([9, 8, 0, 7]), contentHash: sha256Hex(new Uint8Array([9, 8, 0, 7])) },
        { relativePath: 'sec/.env', data: enc.encode('SECRET=remote'), contentHash: sha256Hex(enc.encode('SECRET=remote')) },
      ],
    },
    makeImportContext(dst, new Map()),
  );
  const binItem = skillItems.find((i) => i.id === 'skills:bin/a.bin');
  const envItem = skillItems.find((i) => i.id === 'skills:sec/.env');
  assert.equal(binItem?.kind, 'Conflict');
  assert.equal(binItem?.conflictPreview, undefined, '二进制文件不生成文本预览');
  assert.equal(envItem?.kind, 'Conflict');
  assert.equal(envItem?.conflictPreview, undefined, '敏感文件名不生成文本预览');
});
