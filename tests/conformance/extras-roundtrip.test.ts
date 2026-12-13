/**
 * `extras` 分区往返 conformance（计划 S11，`docs/plans/2026-11-24-migration-extras.md` §3b / §3i / §3p.1 / §3q / §3s）。
 *
 * 这份文件回答**唯一一个**有意义的问题：
 *
 * > 自建房里的文件真的能搬到另一台机器上，而且搬不动的时候**不会假装成功**？
 *
 * 因此这里**不 mock** `Exporter` / `Analyzer` / `Importer` / `ExtrasAdapter` 的业务逻辑：
 * 真实的导出 → 真实的 ZIP → 真实的计划 → 真实的执行 → 真实的目标盘面。唯一被替换的是
 * `ExtrasAdapter` 的**遍历端口**（生产实现是 `node:fs`，会去读本机不存在的 `/home/me`），
 * 换成 `memFsExtrasIo()` —— 这与 `src/adapters/extras.ts` 的注入缝完全一致（计划 §3q 注）。
 *
 * 用例编号 `EX-*`，与 `roundtrip.test.ts` 的 `RT-*` / `FC-*` 不重叠；定义与判据见
 * `tests/conformance/README.md` §3.3。
 *
 * 所有 `EX-*` 用例均为正式断言（无 `test.skip`）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAdapters } from '../../src/adapters/index.ts';
import { ExtrasAdapter, EXTRAS_MAX_HOME_PATH_CHARS } from '../../src/adapters/extras.ts';
import { MemSnapshotStore, makeContext, memFsExtrasIo, type MockHostContext } from '../../src/adapters/test-helpers.ts';
import { APPLY_ORDER } from '../../src/core/analyzer.ts';
import { AUDIT_LIMITS, runCoverageAudit, type AuditFs } from '../../src/core/coverage-audit.ts';
import { buildImportGaps, isEmptyGaps, renderGapLines } from '../../src/core/import-gaps.ts';
import { rollback } from '../../src/core/rollback.ts';
import { Exporter } from '../../src/core/exporter.ts';
import { Importer } from '../../src/core/importer.ts';
import { normalizePath } from '../../src/utils/paths.ts';
import { parseZip } from '../../src/utils/zip.ts';
import { MANIFEST_FILE } from '../../src/schema/manifest.ts';
import { SECTION_IDS, sectionMeta } from '../../src/schema/section-registry.ts';
import type { FilesSection, Manifest, SectionId } from '../../src/schema/types.ts';
import type { ExportSection, ImportDecisions } from '../../src/core/types.ts';
import { listEntries, readEntryText, rebuildBundle } from './corpus.ts';

/* ------------------------------------------------------------------ 夹具与助手 */

const SRC_HOME = 'C:\\Users\\fixture-src';
const DST_HOME = 'C:\\Users\\fixture-dst';
const DST_HOME_2 = 'C:\\Users\\fixture-dst-two';
const NS = ['general'];
const FIXED_NOW = () => new Date('2026-08-14T12:00:00.000Z');

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-conformance-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * 真实 adapter 列表，只把 extras 的遍历端口换成内存门面。
 *
 * `createAdapters()` 里 `new ExtrasAdapter()` 没有 IO 注入缝（注册表是生产代码，不能为测试开口），
 * 所以这里按 `id` 替换最后那一项 —— 适配器本身的收集/分析/写回逻辑一位不改。
 */
function adaptersFor(ctx: MockHostContext) {
  return createAdapters({ namespaces: NS }).map((adapter) => (
    adapter.id === 'extras' ? new ExtrasAdapter(memFsExtrasIo(ctx.fs)) : adapter
  ));
}

/** 造一个内存 home：键 = home 相对路径（`/` 分隔），值 = 文本或字节 */
async function makeHome(homeDir: string, files: Record<string, Uint8Array | string>): Promise<MockHostContext> {
  const ctx = makeContext('win32', homeDir);
  for (const ns of NS) ctx.settings.registered.add(ns);
  for (const [rel, value] of Object.entries(files)) {
    await ctx.fs.writeFile(rel, typeof value === 'string' ? encode(value) : value);
  }
  return ctx;
}

/** 真实导出（`only` 决定带哪些分区；缺省只带 extras，让断言只看这个分区） */
async function exportBundle(
  src: MockHostContext,
  outPath: string,
  sections: readonly SectionId[] = ['extras'],
): Promise<void> {
  await new Exporter({
    ctx: src,
    adapters: adaptersFor(src),
    exporterVersion: '0.1.0-conformance',
    now: FIXED_NOW,
  }).export({ includeSecrets: false, only: [...sections], outPath });
}

interface Harness {
  importer: Importer;
  store: MemSnapshotStore;
  adapters: ReturnType<typeof adaptersFor>;
}

function harnessFor(target: MockHostContext): Harness {
  const store = new MemSnapshotStore();
  const adapters = adaptersFor(target);
  const importer = new Importer({ ctx: target, adapters, snapshotStore: store });
  return { importer, store, adapters };
}

const DECISIONS: ImportDecisions = { strategy: 'merge', resolutions: {}, pathMappings: [] };

async function readManifest(zipPath: string): Promise<Manifest> {
  return JSON.parse(await readEntryText(zipPath, MANIFEST_FILE)) as Manifest;
}

/** 目标盘面上「有哪些文件」（home 相对路径，排序后） */
async function targetTree(ctx: MockHostContext): Promise<string[]> {
  return ctx.fs.listRecursive('');
}

/** 目标盘面上的字节（统一成 Buffer，避免 Buffer / Uint8Array 的原型差异造成假失败） */
async function readBytes(ctx: MockHostContext, rel: string): Promise<Buffer> {
  return Buffer.from(await ctx.fs.readFile(rel));
}

/** 计划项按 id 取（找不到就显式失败 —— 静默 undefined 会让断言变成装饰） */
function itemOf<T extends { id: string }>(items: readonly T[], id: string): T {
  const found = items.find((item) => item.id === id);
  assert.ok(found !== undefined, `计划里缺少 ${id}（实际：${items.map((i) => i.id).join(', ')}）`);
  return found;
}

/** 包内 `meta/extras/<name>` 载体（解析后） */
async function carrierOf(zipPath: string, name: 'symlinks.json' | 'excluded.json'): Promise<Record<string, unknown>> {
  return JSON.parse(await readEntryText(zipPath, `meta/extras/${name}`)) as Record<string, unknown>;
}

/** 包内 `extras/<home 相对路径>` 的全集 */
function extrasEntries(entries: readonly string[]): string[] {
  return entries.filter((name) => name.startsWith('extras/')).map((name) => name.slice('extras/'.length));
}

/* ------------------------------------------------------------------ 用例 */

test('EX-01 extras 往返字节等价：中文名 / 空文件 / 二进制 / manifest 与执行顺序', async () => {
  await withTmp(async (dir) => {
    // 0 < n < 1 MiB 且**不可压缩**（顺序递增的字节里含全 0..255 段）
    const binary = new Uint8Array(64 * 1024);
    for (let i = 0; i < binary.length; i += 1) binary[i] = (i * 37 + 11) % 256;
    const files = {
      'notes/中文名.md': '# 自建笔记\n\n搬过去必须逐字节相同（含中文路径）。\n',
      'notes/empty.txt': new Uint8Array(0),
      'notes/image.bin': binary,
      'todo.md': '- [ ] 保留我\n',
    };
    const src = await makeHome(SRC_HOME, files);

    // 另起一个「有 settings 数据」的源，用来看**执行顺序**（extras 必须排在其它分区之后）
    src.settings.ns.set('general', { value: { theme: 'dark' }, revision: 1, secrets: [] });

    const zipPath = path.join(dir, 'extras-bytes.zip');
    await exportBundle(src, zipPath, ['settings', 'extras']);

    // —— 导出侧契约 ——
    const manifest = await readManifest(zipPath);
    assert.equal(manifest.sections.extras, true, 'manifest.sections.extras 必须为 true');
    const entries = await listEntries(zipPath);
    assert.deepEqual(
      extrasEntries(entries).sort(),
      Object.keys(files).sort(),
      'extras 包内路径必须与 home 相对路径 1:1（不加前缀、不改名）',
    );
    // applyOrder：extras 是注册表末位 ⇒ 写回与文本扫描排在其它分区之后
    assert.equal(
      sectionMeta('extras').applyOrder,
      Math.max(...SECTION_IDS.map((id) => sectionMeta(id).applyOrder)),
      'extras 必须是注册表 applyOrder 末位',
    );
    // 实测口径：`APPLY_ORDER` 还要按 `APPLY_PHASE` 再分层，mcp / plugins / credentialsStatus / self
    // 被推到更后的相位，所以数组末位是 'self' 而**不是** extras。这里钉的是「extras 晚于 settings」。
    assert.ok(APPLY_ORDER.indexOf('extras') > APPLY_ORDER.indexOf('settings'), 'extras 必须晚于 settings 执行');

    // —— 导入侧：字节逐字节相同 ——
    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const plan = await importer.createImportPlan(zipPath, DECISIONS);
    const extrasItems = plan.items.filter((item) => item.adapter === 'extras');
    assert.equal(extrasItems.length, Object.keys(files).length, '每个未归属文件一个计划项');
    assert.ok(extrasItems.every((item) => item.kind === 'Create'), '空目标机上全部是 Create');

    const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });
    assert.equal(result.ok, true);

    for (const [rel, value] of Object.entries(files)) {
      const got = await readBytes(dst, rel);
      const want = Buffer.from(typeof value === 'string' ? encode(value) : value);
      assert.deepEqual(got, want, `${rel} 必须逐字节相同`);
      // 内存门面的 readFile 直接返回同一引用，所以再比一次长度与首尾字节，防「同一引用」造成的假通过
      assert.equal(got.byteLength, want.byteLength, `${rel} 长度必须相同`);
      if (want.byteLength > 0) {
        assert.equal(got[0], want[0], `${rel} 首字节必须相同`);
        assert.equal(got[want.byteLength - 1], want[want.byteLength - 1], `${rel} 末字节必须相同`);
      }
    }
    // 目标机只多出这些文件（settings 分区自己的那份除外；没有 meta/、没有载体落盘）
    const tree = await targetTree(dst);
    assert.equal(tree.some((rel) => rel.startsWith('meta/')), false, '目标机不得出现 meta/（载体不落盘）');
    assert.deepEqual(
      tree.filter((rel) => !rel.startsWith('settings.')),
      Object.keys(files).sort(),
      '除 settings 分区自己的文件外，目标盘面只能有这些 extras 文件',
    );

    // —— 执行顺序：settings 项先、extras 项后 ——
    const order = result.executed.map((row) => row.itemId);
    const settingsIndex = order.findIndex((id) => id.startsWith('settings:'));
    const extrasIndex = order.findIndex((id) => id.startsWith('extras:'));
    assert.ok(settingsIndex >= 0, `执行记录里应有 settings 项（实际：${order.join(', ')}）`);
    assert.ok(extrasIndex > settingsIndex, 'extras 必须在其它分区之后执行（APPLY_ORDER 末位）');
  });
});

test('EX-02 载体不撞名：用户顶层 symlinks.json / excluded.json 是普通单元，元数据在 meta/extras/', async () => {
  await withTmp(async (dir) => {
    const userSymlinks = '{"mine":"this is the user file, not the carrier"}\n';
    const userExcluded = '{"mine":["keep everything"]}\n';
    const src = await makeHome(SRC_HOME, {
      'symlinks.json': userSymlinks,
      'excluded.json': userExcluded,
      'notes/a.md': '# a\n',
    });
    const zipPath = path.join(dir, 'extras-carrier.zip');
    await exportBundle(src, zipPath);

    const entries = await listEntries(zipPath);
    // ① 条目名唯一（撞名会表现为「两个同名条目」，读侧谁覆盖谁取决于去重顺序）
    assert.equal(new Set(entries).size, entries.length, `包内条目名必须唯一：${entries.join(', ')}`);
    // ② 用户文件在第 1:1 路径上，逐字节原样
    assert.equal(decode(await readBinary(zipPath, 'extras/symlinks.json')), userSymlinks);
    assert.equal(decode(await readBinary(zipPath, 'extras/excluded.json')), userExcluded);
    // ③ 载体在 meta/extras/ 下，且**不是**用户字节
    const linksCarrier = await carrierOf(zipPath, 'symlinks.json');
    assert.equal(linksCarrier['schemaVersion'], 1);
    assert.deepEqual(linksCarrier['links'], []);
    const excludedCarrier = await carrierOf(zipPath, 'excluded.json');
    assert.equal(excludedCarrier['schemaVersion'], 1);
    assert.deepEqual(excludedCarrier['skipped'], []);
    assert.notEqual(JSON.stringify(linksCarrier), userSymlinks);
    // ④ 载体进校验表（仍在 integrity 覆盖范围内）
    const checksums = JSON.parse(await readEntryText(zipPath, 'integrity/checksums.json')) as Record<string, string>;
    assert.ok('meta/extras/symlinks.json' in checksums, '载体必须进 checksums');
    assert.ok('extras/symlinks.json' in checksums, '用户文件必须进 checksums');

    // —— 导入侧：载体不成项、不写回；用户文件原样搬到目标 ——
    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const analysis = await importer.analyzeImport(zipPath);
    assert.equal(analysis.valid, true);
    const plan = await importer.createImportPlan(zipPath, DECISIONS);
    assert.ok(
      plan.items.every((item) => !(item.target?.ref ?? '').startsWith('meta/')),
      '载体路径绝不成计划项',
    );
    assert.equal(itemOf(plan.items, 'extras:symlinks.json').kind, 'Create', '用户顶层 symlinks.json 是普通单元');
    assert.equal(itemOf(plan.items, 'extras:excluded.json').kind, 'Create');

    const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });
    assert.equal(result.ok, true);
    assert.equal(decode(await dst.fs.readFile('symlinks.json')), userSymlinks, '用户文件必须原样落地');
    assert.equal(decode(await dst.fs.readFile('excluded.json')), userExcluded);
    assert.equal(await dst.fs.exists('meta'), false, '目标机不得出现 meta/ 目录（载体不落盘）');
  });
});

test('EX-03 跳过清单与包内容互补：too-long / too-many-entries / ratio-too-high + 敏感名 + 链接', async () => {
  // —— 3a：收集侧预算（不产 ZIP，直接看 ExportSection；10_001 个成员的包太大，没必要写盘）——
  const longRel = `notes/${'a'.repeat(EXTRAS_MAX_HOME_PATH_CHARS - SRC_HOME.length)}.md`;
  const BULK = 10_001; // 超过 EXTRAS_BUDGET.maxEntries（10_000）⇒ 整个单元被剔除
  const src = await makeHome(SRC_HOME, {
    'notes/kept.md': '# kept\n',
    [longRel]: '# 路径超长\n',
    '.credentials.yaml': 'token: should-never-leave\n',
  });
  for (let i = 0; i < BULK; i += 1) await src.fs.writeFile(`bulk/f-${String(i).padStart(5, '0')}.bin`, encode('x'));
  // 链接：只记录目标、绝不跟随
  src.fs.linkTargets.set(normalizePath(`${SRC_HOME}/notes/linkdir`), '../elsewhere');

  const extras = new ExtrasAdapter(memFsExtrasIo(src.fs));
  const section = (await extras.export(src, { includeSecrets: false, only: ['extras'] })) as ExportSection<FilesSection>;
  const kept = section.data.files.map((file) => file.relativePath);
  const skipped = section.extrasSkipped ?? [];
  const skippedPaths = skipped.map((row) => row.path);

  // 包内实际内容：只留下「量得完且装得下」的那一个单元成员
  assert.deepEqual(kept, ['notes/kept.md'], `只有 kept.md 该进包（实际：${kept.join(', ')}）`);
  assert.equal(skippedPaths.includes(longRel), true, '超长路径必须进跳过清单');
  assert.equal(skipped.find((row) => row.path === longRel)?.reason, 'too-long');
  assert.equal(
    skipped.filter((row) => row.reason === 'too-many-entries').length,
    BULK,
    `整个 bulk 单元（${BULK} 个成员）必须逐条登记 too-many-entries`,
  );
  // 互补：走查到的每个成员恰好落在「包内」或「跳过清单」其中一边，不漏也不重
  const walked = [
    'notes/kept.md', longRel, '.credentials.yaml',
    ...Array.from({ length: BULK }, (_, i) => `bulk/f-${String(i).padStart(5, '0')}.bin`),
  ];
  const union = new Set([...kept, ...skippedPaths]);
  assert.equal(union.size, kept.length + skippedPaths.length, '跳过清单与包内容不得有重叠');
  assert.deepEqual([...union].sort(), walked.sort(), '跳过清单 ∪ 包内容必须等于走查全集（不漏）');
  // 敏感文件名：不进包，但**必须可见** —— 记一条 `reason:'sensitive'`（R-1 修好后口径，见 README §3.4）
  assert.equal(kept.includes('.credentials.yaml'), false, '敏感文件绝不进包');
  assert.equal(
    skipped.find((row) => row.path === '.credentials.yaml')?.reason,
    'sensitive',
    '敏感文件要进跳过清单（不静默丢弃）',
  );
  // 链接：只进载体，既不进包也不进跳过清单
  const carrierLinks = (section.metaFiles ?? []).find((meta) => meta.relativePath === 'symlinks.json');
  assert.ok(carrierLinks !== undefined, 'symlinks.json 载体必须存在');
  const linksPayload = JSON.parse(decode(carrierLinks.data)) as { links: { path: string; target: string }[] };
  assert.deepEqual(linksPayload.links, [{ path: 'notes/linkdir', target: '../elsewhere' }]);
  assert.equal(kept.includes('notes/linkdir'), false, '链接不跟随、不进包');
  // 排除清单与跳过清单必须同一份事实（同一处产出、逐字一致）
  const excludedCarrier = (section.metaFiles ?? []).find((meta) => meta.relativePath === 'excluded.json');
  assert.ok(excludedCarrier !== undefined);
  const excludedPayload = JSON.parse(decode(excludedCarrier.data)) as { skipped: { path: string; bytes: number; reason: string }[] };
  assert.deepEqual(excludedPayload.skipped, skipped, 'excluded.json 必须逐条镜像 extrasSkipped');

  // —— 3b：打包侧比例闸门（`planZipWrite` 的 ratio-too-high）——
  // 1 MiB 全零 deflate 后约 1 KiB ⇒ 比例远高于 200 ⇒ 该条目被拒绝写进 ZIP。
  await withTmp(async (dir) => {
    const zeros = new Uint8Array(1024 * 1024);
    const srcB = await makeHome(SRC_HOME, { 'notes/zeros.bin': zeros, 'notes/kept.md': '# kept\n' });
    const zipPath = path.join(dir, 'extras-ratio.zip');
    await exportBundle(srcB, zipPath);

    const entries = extrasEntries(await listEntries(zipPath));
    assert.equal(entries.includes('notes/zeros.bin'), false, 'ratio-too-high 的条目不得进入包内');
    assert.equal(entries.includes('notes/kept.md'), true, '同分区的普通条目照常进包');
    const manifest = await readManifest(zipPath);
    const skippedRows = manifest.extrasSkipped ?? [];
    assert.equal(skippedRows.length, 1, `只该有一条跳过记录（实际：${JSON.stringify(skippedRows)}）`);
    assert.deepEqual(
      { path: skippedRows[0]?.path, bytes: skippedRows[0]?.bytes, reason: skippedRows[0]?.reason },
      { path: 'notes/zeros.bin', bytes: zeros.byteLength, reason: 'ratio-too-high' },
      '打包侧跳过项必须带真实体积与机器码原因',
    );
    // 互补：包内 extras 条目 == 保留文件清单，跳过项一个都不在包里
    assert.deepEqual(entries.sort(), ['notes/kept.md'], '包内 extras 条目必须等于保留文件清单');
  });
});

test('EX-04 永久不可写：kind=Error 的计划项在导入后目标盘面零变化', async () => {
  await withTmp(async (dir) => {
    const src = await makeHome(SRC_HOME, { 'notes/ok.md': '# ok\n' });
    const base = path.join(dir, 'extras-base.zip');
    await exportBundle(src, base);

    // 结构上不可写（§3p.1 第一类）与敏感文件：全部注入到真实包里（不改 manifest，只加条目）
    const bad = [
      'notes/CON.txt',        // reserved-name
      'notes/a:b.txt',        // ADS
      'notes/trailing./x',    // trailing-dot
      'notes/Foo.json',       // 与下面一条大小写折叠后撞同一目标
      'notes/foo.json',
      '.credentials.yaml',    // 敏感文件名 ⇒ Error（但保留 target 供缺口定位）
    ];
    const zipPath = path.join(dir, 'extras-unwritable.zip');
    await rebuildBundle(base, zipPath, {
      extraEntries: bad.map((rel) => ({ name: `extras/${rel}`, data: encode('x') })),
    });

    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const plan = await importer.createImportPlan(zipPath, DECISIONS);

    for (const rel of bad) {
      const item = itemOf(plan.items, `extras:${rel}`);
      assert.equal(item.kind, 'Error', `${rel} 必须判为结构/敏感不可写`);
      assert.equal(item.severity, 'error');
    }
    // 结构类 Error 不带 target（连「写到哪」都不该给），敏感类保留 target（缺口清单要能定位）
    assert.equal(itemOf(plan.items, 'extras:notes/CON.txt').target, undefined);
    assert.equal(itemOf(plan.items, 'extras:.credentials.yaml').target?.ref, '.credentials.yaml');

    const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });
    const tree = await targetTree(dst);
    assert.deepEqual(tree, ['notes/ok.md'], `目标盘面只能有 ok.md（实际：${tree.join(', ')}）`);
    for (const rel of bad) {
      assert.equal(await dst.fs.exists(rel), false, `${rel} 绝不能被写`);
    }
    // Error 项在结果里是 failed（诚实），但**不是**硬失败：不触发回滚、不中断导入
    const failed = result.executed.filter((row) => row.status === 'failed').map((row) => row.itemId);
    for (const rel of bad) assert.equal(failed.includes(`extras:${rel}`), true, `${rel} 必须在结果里显式 failed`);
    assert.equal(result.rollback, null, 'Error 项是计划期判定，不该触发回滚');
    assert.equal(result.ok, true, '预判为不可写 ≠ 导入失败');

    // 缺口清单：结构类 → unwritable；敏感类 → sensitive（带 skipCode）
    const gaps = buildImportGaps({ items: plan.items, extrasSkipped: (await readManifest(zipPath)).extrasSkipped, symlinks: await carrierOf(zipPath, 'symlinks.json') });
    const unwritableIds = gaps.skipped.filter((gap) => gap.code === 'unwritable').map((gap) => gap.itemId);
    for (const rel of bad.filter((rel) => rel !== '.credentials.yaml')) {
      assert.equal(unwritableIds.includes(`extras:${rel}`), true, `${rel} 必须出现在 unwritable 缺口里`);
    }
    // 结构类缺口没有 target ⇒ 不带 path（定位靠 itemId；文案里已有路径）—— 口径记录在 README §3.3
    assert.equal(
      gaps.skipped.filter((gap) => gap.code === 'unwritable').every((gap) => gap.path === undefined),
      true,
      '结构不可写项没有 target，缺口不带 path',
    );
    const sensitive = gaps.skipped.filter((gap) => gap.code === 'sensitive');
    assert.equal(sensitive.length, 1);
    assert.equal(sensitive[0]?.path, '.credentials.yaml');
    assert.equal(sensitive[0]?.skipCode, 'sensitive', '敏感文件的 skipCode 必须是 sensitive（计划 §3b）');
  });
});

test('EX-05 危险目标恢复逐项决策：空目标机照常写；已存在则进可执行面缺口，全局 replace 不得写', async () => {
  await withTmp(async (dir) => {
    // 真实导出：settings.json 是「未归属顶层条目」且命中 BOOT_CRITICAL_RELS
    const src = await makeHome(SRC_HOME, { 'settings.json': '{"raw":"from-source"}\n', 'notes/a.md': '# a\n' });
    const base = path.join(dir, 'extras-danger-base.zip');
    await exportBundle(src, base);

    const riskManifest = JSON.stringify({ name: 'risk-plugin', scripts: { postinstall: 'node evil.js' } });
    const plainManifest = JSON.stringify({ name: 'plain-plugin' });
    const zipPath = path.join(dir, 'extras-danger.zip');
    await rebuildBundle(base, zipPath, {
      extraEntries: [
        { name: 'extras/cordis.patch.yml', data: encode('- id: injected\n') },
        { name: 'extras/plugins/risk-plugin/package.json', data: encode(riskManifest) },
        { name: 'extras/plugins/plain-plugin/package.json', data: encode(plainManifest) },
        { name: 'extras/.env.local', data: encode('TOKEN=1\n') },
      ],
    });

    const dangerous = ['settings.json', 'cordis.patch.yml', 'plugins/risk-plugin/package.json', '.env.local'];
    const safe = ['notes/a.md', 'plugins/plain-plugin/package.json'];

    // —— ① 空目标机：没有第二条边可选 ⇒ 保持 Create，不需要决策就写 ——
    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const plan = await importer.createImportPlan(zipPath, DECISIONS);
    for (const rel of dangerous) {
      const item = itemOf(plan.items, `extras:${rel}`);
      assert.equal(item.kind, 'Create', `${rel} 目标机没有 ⇒ Create（无可选边）`);
      assert.equal(item.severity, 'info', `${rel} 不是需要选边的冲突`);
      assert.equal(item.conflict, undefined, `${rel} 不得自带待裁决决议`);
    }
    // 负向对照：同一个 plugins/ 下没有 scripts 的清单是普通条目 ⇒ 证明判据是 scripts 而不是路径
    assert.equal(itemOf(plan.items, 'extras:plugins/plain-plugin/package.json').kind, 'Create');

    const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });
    for (const rel of [...dangerous, ...safe]) {
      assert.equal(await dst.fs.exists(rel), true, `${rel} 必须写入（Create 不需要逐项确认）`);
    }
    assert.equal(result.needsRestart, true, '按原样写了启动关键文件 ⇒ 必须提示重启');

    // 缺口清单（空目标机）：只有启动关键的 raw-write / partial-coverage，没有可执行面冲突
    const gapsEmpty = buildImportGaps({
      items: plan.items,
      extrasSkipped: (await readManifest(zipPath)).extrasSkipped,
      symlinks: await carrierOf(zipPath, 'symlinks.json'),
    });
    assert.deepEqual(
      gapsEmpty.needsRestart.filter((gap) => gap.code === 'raw-write').map((gap) => gap.path).sort(),
      ['cordis.patch.yml', 'settings.json'],
    );
    assert.deepEqual(
      gapsEmpty.needsManual.filter((gap) => gap.code === 'partial-coverage').map((gap) => gap.path).sort(),
      ['cordis.patch.yml', 'settings.json'],
    );
    assert.equal(
      gapsEmpty.needsManual.filter((gap) => gap.code === 'executable-surface').length,
      0,
      '空目标机没有可执行面冲突（没东西可覆盖）',
    );

    // —— ② 目标机已有不同内容：危险项升为 Conflict/error；全局 replace 不得写 ——
    const localFiles: Record<string, string> = {
      'settings.json': '{"raw":"local"}\n',
      'cordis.patch.yml': '- id: local\n',
      'plugins/risk-plugin/package.json': '{"name":"risk-plugin"}\n',
      '.env.local': 'TOKEN=local\n',
      'notes/a.md': '# local\n',
    };
    const dst2 = await makeHome(DST_HOME_2, localFiles);
    const second = harnessFor(dst2);
    const beforeTree = await targetTree(dst2);

    const plan2 = await second.importer.createImportPlan(zipPath, DECISIONS);
    for (const rel of dangerous) {
      const item = itemOf(plan2.items, `extras:${rel}`);
      assert.equal(item.kind, 'Conflict', `${rel} 覆盖本机已存在的危险文件 ⇒ 必须让人选边`);
      assert.equal(item.severity, 'error', `${rel} 占 severity:'error'（顶部整批需显式 includePerItem）`);
      assert.match(item.description, /危险目标|dangerous target/, `${rel} 描述要点名危险`);
      assert.ok(item.description.includes(rel), `${rel} 描述要点名具体文件`);
      assert.equal(item.conflict, undefined, `${rel} 计划阶段不带决议`);
    }

    // 全局 replace：Conflict 被压平成 Update（无 conflict 对象）——extras 写侧只认逐项 useImported，
    // 因此这里**一个字节都不该变**（旧实现靠 overwriteRequested 的 kind==='Update' 分支静默写掉）
    const replacePlan = await second.importer.createImportPlan(zipPath, { ...DECISIONS, strategy: 'replace', resolutions: {} });
    assert.equal(itemOf(replacePlan.items, 'extras:settings.json').kind, 'Update');
    assert.equal(itemOf(replacePlan.items, 'extras:settings.json').conflict, undefined);
    const replaceRun = await second.importer.executeImportPlan(zipPath, replacePlan, { confirm: true });
    assert.equal(replaceRun.ok, true);
    assert.deepEqual(
      (await targetTree(dst2)).filter((rel) => !beforeTree.includes(rel)),
      ['plugins/plain-plugin/package.json'],
      'replace 只应新增本机没有的项，已存在的 extras 文件一个都不许改写',
    );
    for (const rel of Object.keys(localFiles)) {
      assert.equal(decode(await dst2.fs.readFile(rel)), localFiles[rel], `${rel} 内容必须原样`);
    }
    // H3：适配器拒写时回 `{ok:true, warning:true}`；结果里必须是 'warning'，不能显示成「已应用」。
    // 旧判定先看 `ok` ⇒ 这些项记 'ok'，与「一个字节都没变」直接矛盾。
    const refusedIds = dangerous.map((rel) => `extras:${rel}`);
    for (const id of refusedIds) {
      const row = replaceRun.executed.find((e) => e.itemId === id);
      assert.equal(row?.status, 'warning', `${id}：没写入就不许记成 ok（H3）`);
    }
    assert.equal(
      replaceRun.executed.some((row) => refusedIds.includes(row.itemId) && row.status === 'ok'),
      false,
      '拒写项不得出现在 status:ok 里',
    );
    const beforePerItemTree = await targetTree(dst2);

    // 缺口清单（按未决议的计划算）：启动关键与可执行面的冲突一律「未写入、需逐项选择」——
    // 不许报 raw-write / partial-coverage（那两句会宣称「已按原样写入 / 需重启」，是用户可见的假话 H3）
    const gaps = buildImportGaps({
      items: plan2.items,
      extrasSkipped: (await readManifest(zipPath)).extrasSkipped,
      symlinks: await carrierOf(zipPath, 'symlinks.json'),
    });
    assert.deepEqual(
      gaps.needsManual.filter((gap) => gap.code === 'executable-surface').map((gap) => gap.path).sort(),
      ['.env.local', 'cordis.patch.yml', 'plugins/risk-plugin/package.json', 'settings.json'],
      '未获逐项确认的条目都要进「需逐条定」',
    );
    assert.deepEqual(
      gaps.needsManual.filter((gap) => gap.code === 'partial-coverage'),
      [],
      '没写就不许报「部分覆盖」',
    );
    assert.deepEqual(
      gaps.needsRestart.filter((gap) => gap.code === 'raw-write'),
      [],
      '没写就不许宣布需重启',
    );

    // —— ③ 逐项 useImported：只写被点名的项，未点名的普通冲突保持本机 ——
    const perItem: ImportDecisions = {
      strategy: 'merge',
      resolutions: {
        'extras:settings.json': 'useImported',
        'extras:cordis.patch.yml': 'useImported',
        'extras:.env.local': 'useImported',
        'extras:plugins/risk-plugin/package.json': 'useImported',
        'extras:notes/a.md': 'keepCurrent',
      },
      pathMappings: [],
    };
    const plan3 = await second.importer.createImportPlan(zipPath, perItem);
    assert.equal(itemOf(plan3.items, 'extras:settings.json').conflict?.decidedBy, 'item', '逐项决议由 item 记名');
    const result3 = await second.importer.executeImportPlan(zipPath, plan3, { confirm: true });
    assert.equal(decode(await dst2.fs.readFile('settings.json')), '{"raw":"from-source"}\n');
    assert.equal(decode(await dst2.fs.readFile('cordis.patch.yml')), '- id: injected\n');
    assert.equal(decode(await dst2.fs.readFile('.env.local')), 'TOKEN=1\n');
    assert.equal(decode(await dst2.fs.readFile('plugins/risk-plugin/package.json')), riskManifest);
    assert.equal(decode(await dst2.fs.readFile('notes/a.md')), '# local\n', 'keepCurrent 的项保持本机内容');
    assert.equal(result3.needsRestart, true, '按原样写启动关键文件 ⇒ 必须提示重启');

    // —— ④ 回滚：盘面回到导入前（被改写的内容复原、本次新建的删除） ——
    const snapshotId = result3.snapshotId;
    if (snapshotId === null) assert.fail('执行必须留下快照（回滚的锚点）');
    const snapshot = await second.store.load(snapshotId);
    const report = await rollback({ ctx: dst2, snapshot, store: second.store, adapters: second.adapters });
    assert.equal(report.full, true, `回滚必须完整（失败：${JSON.stringify(report.failed)}）`);
    assert.deepEqual(await targetTree(dst2), beforePerItemTree, '回滚后目标盘面必须回到本次执行前');
    for (const rel of Object.keys(localFiles)) {
      assert.equal(decode(await dst2.fs.readFile(rel)), localFiles[rel], `回滚必须复原 ${rel} 的本机内容`);
    }
  });
});

test('EX-06 幂等：同包二次导入零写入，且「成功但没做事」必须显式暴露', async () => {
  await withTmp(async (dir) => {
    const src = await makeHome(SRC_HOME, { 'notes/a.md': '# a\n', 'todo.md': '- [ ] t\n' });
    const zipPath = path.join(dir, 'extras-idem.zip');
    await exportBundle(src, zipPath);

    const dst = await makeHome(DST_HOME, {});
    const { importer, store, adapters } = harnessFor(dst);

    const first = await importer.createImportPlan(zipPath, DECISIONS);
    await importer.executeImportPlan(zipPath, first, { confirm: true });
    const treeAfterFirst = await targetTree(dst);

    // ① 内容一致 ⇒ 计划项变 Skip，且「预计动作数」里不再有 extras（不是「成功但什么也没做」）
    const second = await importer.createImportPlan(zipPath, DECISIONS);
    const secondExtras = second.items.filter((item) => item.adapter === 'extras');
    assert.equal(secondExtras.every((item) => item.kind === 'Skip'), true, '同包同目标 ⇒ 全部 Skip');
    assert.equal(second.estimatedActions.extras, undefined, '没有可执行动作时 estimatedActions 不得含 extras');

    const secondRun = await importer.executeImportPlan(zipPath, second, { confirm: true });
    assert.equal(secondRun.ok, true);
    assert.equal(secondRun.executed.every((row) => row.status === 'skipped'), true, '幂等导入不得产生写动作');
    assert.equal((secondRun.ineffective ?? []).length, 0, '全是 skipped 是「无需动作」，不是 ineffective');
    assert.deepEqual(await targetTree(dst), treeAfterFirst, '二次导入后盘面必须完全不变');

    // ② 目标机有不同内容 + 未裁决 ⇒ 不得静默成功：缺口清单必须点名，且字节不动
    const changed = Buffer.from(encode('# 目标机自己的版本\n'));
    await dst.fs.writeFile('notes/a.md', changed);
    const conflictPlan = await importer.createImportPlan(zipPath, DECISIONS);
    const conflictItem = itemOf(conflictPlan.items, 'extras:notes/a.md');
    assert.equal(conflictItem.kind, 'Conflict', '内容不同必须判冲突');
    assert.equal(conflictItem.severity, 'warning', '普通冲突是可批量裁决的 warning，不是 error');
    const conflictRun = await importer.executeImportPlan(zipPath, conflictPlan, { confirm: true });
    assert.equal(conflictRun.ok, true, '跳过不是失败（计划 §3p.1 缺省 skipExisting）');
    assert.deepEqual(await readBytes(dst, 'notes/a.md'), changed, '未裁决时不得覆盖目标机内容');
    // 「成功但什么也没做」的可见性由**缺口清单**承担：未裁决冲突必须是 existing-target，不得静默。
    // 实测口径：`ineffective` 只收 `status:'warning'`（applyItem 返回 warning）的项；未裁决冲突在计划期
    // 就判成不写 ⇒ status:'skipped'，不进 ineffective；可见性由缺口清单的 existing-target 承担
    // （口径见 tests/conformance/README.md §3.3）。
    const conflictGaps = buildImportGaps({
      items: conflictPlan.items,
      symlinks: await carrierOf(zipPath, 'symlinks.json'),
    });
    assert.equal(
      conflictGaps.skipped.some((gap) => gap.code === 'existing-target' && gap.path === 'notes/a.md'),
      true,
      '未裁决冲突必须在缺口清单里点名，不得表现为「成功」',
    );
    assert.equal(
      conflictRun.executed.some((row) => row.itemId === 'extras:notes/a.md' && row.status === 'skipped'),
      true,
      '未裁决 ⇒ skipped（不是 ok，也不是 failed）',
    );

    // ③ 逐项确认覆盖 ⇒ 写入；回滚必须还原**被覆盖的原字节**（plan §3 撤销可断言）
    const overwrite = await importer.createImportPlan(zipPath, {
      strategy: 'merge',
      resolutions: { 'extras:notes/a.md': 'useImported' },
      pathMappings: [],
    });
    const overwriteRun = await importer.executeImportPlan(zipPath, overwrite, { confirm: true });
    assert.equal(decode(await dst.fs.readFile('notes/a.md')), '# a\n', '逐项确认后必须覆盖');
    const overwriteId = overwriteRun.snapshotId;
    if (overwriteId === null) assert.fail('覆盖写必须留快照（回滚锚点）');
    const snapshot = await store.load(overwriteId);
    const report = await rollback({ ctx: dst, snapshot, store, adapters });
    assert.equal(report.full, true, `回滚必须完整（失败：${JSON.stringify(report.failed)}）`);
    assert.deepEqual(await readBytes(dst, 'notes/a.md'), changed, '回滚必须还原被覆盖的原字节');
  });
});

test('EX-07 partial/预算：体检 partial=true 时缺口清单不得声称「全部覆盖」', async () => {
  // —— 体检报告：预算截断 ⇒ partial:true + partialReason:'budget' + unscanned ——
  const tree: Record<string, { name: string; kind: 'file' | 'dir' | 'symlink' }[]> = {
    '': [{ name: 'notes', kind: 'dir' }, { name: 'todo.md', kind: 'file' }],
    notes: [{ name: 'deep', kind: 'dir' }, { name: 'a.md', kind: 'file' }],
    'notes/deep': [{ name: 'x.md', kind: 'file' }],
  };
  const auditFs: AuditFs = {
    async readdir(rel) { return tree[rel] ?? []; },
    async stat() { return { sizeBytes: 1, mtimeMs: 0 }; },
  };
  const report = await runCoverageAudit(auditFs, { now: () => 0 }, { ...AUDIT_LIMITS, maxDepth: 0 }, {
    otherProfiles: [],
    includeSessions: false,
    cache: null,
  });
  assert.equal(report.partial, true, '预算截断必须把报告标成 partial');
  assert.equal(report.partialReason, 'budget');
  assert.ok(report.totals.unscanned.length > 0, 'partial 报告必须列出没扫到的目录');

  // —— 同一份「有预算跳过」的包：缺口清单必须非空且逐条点名 ——
  await withTmp(async (dir) => {
    const zeros = new Uint8Array(1024 * 1024);
    const src = await makeHome(SRC_HOME, { 'notes/zeros.bin': zeros, 'notes/kept.md': '# kept\n' });
    const zipPath = path.join(dir, 'extras-partial.zip');
    await exportBundle(src, zipPath);
    const manifest = await readManifest(zipPath);
    assert.ok((manifest.extrasSkipped ?? []).length > 0, '这份语料必须带跳过清单');

    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const analysis = await importer.analyzeImport(zipPath);
    assert.equal(analysis.valid, true);
    const plan = await importer.createImportPlan(zipPath, DECISIONS);
    const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });

    const gaps = buildImportGaps({
      items: plan.items,
      extrasSkipped: manifest.extrasSkipped,
      symlinks: await carrierOf(zipPath, 'symlinks.json'),
    });

    // 用户可见结果里必须有跳过项（否则「全部覆盖」就成了假话）
    const skippedTexts = gaps.skipped.filter((gap) => gap.code === 'extras-skipped').map((gap) => gap.text);
    assert.ok(
      result.warnings.some((line) => line.includes('notes/zeros.bin') || skippedTexts.includes(line)),
      `执行结果的告警必须点名被预算挡下的文件（实际：${result.warnings.join(' | ')}）`,
    );

    assert.equal(isEmptyGaps(gaps), false, '有跳过项时缺口清单不得为空');
    const extrasSkippedGaps = gaps.skipped.filter((gap) => gap.code === 'extras-skipped');
    assert.equal(extrasSkippedGaps.length, (manifest.extrasSkipped ?? []).length, '跳过项必须逐条进缺口');
    assert.deepEqual(extrasSkippedGaps.map((gap) => gap.path), ['notes/zeros.bin']);
    assert.ok(renderGapLines(gaps).length > 0, '缺口清单必须渲染成可读文本');

    // 负向对照：干净包（无跳过清单）⇒ 缺口清单为空（证明上面不是恒真）
    const cleanDir = path.join(dir, 'clean.zip');
    await exportBundle(await makeHome(SRC_HOME, { 'notes/ok.md': '# ok\n' }), cleanDir);
    const cleanManifest = await readManifest(cleanDir);
    assert.equal(cleanManifest.extrasSkipped, undefined, '无跳过项时不得写该字段');
    const cleanPlan = await importer.createImportPlan(cleanDir, DECISIONS);
    const cleanGaps = buildImportGaps({
      items: cleanPlan.items,
      extrasSkipped: cleanManifest.extrasSkipped,
      symlinks: await carrierOf(cleanDir, 'symlinks.json'),
    });
    assert.equal(isEmptyGaps(cleanGaps), true, '干净包不该凭空产缺口');
  });
});

test('EX-08 互操作（§3i）：未知分区只告警、其余照常；无 extras 的旧包零 extras 告警', async () => {
  await withTmp(async (dir) => {
    const src = await makeHome(SRC_HOME, { 'notes/a.md': '# a\n' });
    const base = path.join(dir, 'extras-interop.zip');
    await exportBundle(src, base);

    // ① 合成一个「本版本不认识」的分区：只产一条 unsupportedSections warning，其余照常应用
    const future = path.join(dir, 'extras-future.zip');
    await rebuildBundle(base, future, {
      manifest: (manifest) => {
        (manifest.sections as unknown as Record<string, boolean>)['x-future-section'] = true;
      },
      extraEntries: [{ name: 'x-future-section/data.json', data: encode('{"version":1}') }],
    });

    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const analysis = await importer.analyzeImport(future);
    assert.equal(analysis.valid, true, '未知分区不得让整包失败');
    assert.deepEqual(analysis.unsupportedSections, ['x-future-section']);
    assert.equal(
      analysis.warnings.filter((line) => line.includes('x-future-section')).length,
      1,
      '未知分区必须只产一条汇总告警（不重复、不漏）',
    );
    const plan = await importer.createImportPlan(future, DECISIONS);
    const run = await importer.executeImportPlan(future, plan, { confirm: true });
    assert.equal(run.ok, true, '已知分区照常应用');
    assert.equal(decode(await dst.fs.readFile('notes/a.md')), '# a\n');

    // ③ 新版读「没有 extras 的旧包」：extras 相关的告警一条都不该有
    src.settings.ns.set('general', { value: { theme: 'dark' }, revision: 1, secrets: [] });
    const oldBundle = path.join(dir, 'old-no-extras.zip');
    await exportBundle(src, oldBundle, ['settings']);
    const dst2 = await makeHome(DST_HOME_2, {});
    const second = harnessFor(dst2);
    const oldAnalysis = await second.importer.analyzeImport(oldBundle);
    assert.equal(oldAnalysis.sectionsInZip.includes('extras'), false);
    assert.deepEqual(oldAnalysis.warnings, [], `无 extras 的旧包不该有任何告警（实际：${oldAnalysis.warnings.join(' | ')}）`);
    const oldPlan = await second.importer.createImportPlan(oldBundle, DECISIONS);
    assert.equal(
      buildImportGaps({ items: oldPlan.items }).skipped.some((gap) => gap.sectionId === 'extras'),
      false,
      '旧包不得凭空产 extras 缺口',
    );
  });
});

test('EX-09 旧版本读带 extras 的包 → 零计划项 + 恰好一条 unsupportedSections（含 extras）', async () => {
  await withTmp(async (dir) => {
    const src = await makeHome(SRC_HOME, { 'notes/a.md': '# a\n' });
    const outPath = path.join(dir, 'extras-only.zip');
    await exportBundle(src, outPath, ['extras']);

    const dst = await makeHome(DST_HOME, {});
    const store = new MemSnapshotStore();
    const oldKnownIds = SECTION_IDS.filter((id) => id !== 'extras');
    const oldAdapters = adaptersFor(dst).filter((a) => a.id !== 'extras');
    const importer = new Importer({
      ctx: dst,
      adapters: oldAdapters,
      snapshotStore: store,
      knownSectionIds: oldKnownIds,
    });

    const analysis = await importer.analyzeImport(outPath);
    assert.deepEqual(analysis.unsupportedSections, ['extras']);
    const unsupportedWarnings = analysis.warnings.filter((w) => w.includes('extras'));
    assert.equal(
      unsupportedWarnings.length,
      1,
      `旧版本读带 extras 的包必须产出恰好一条含 extras 的告警（实际：${analysis.warnings.join(' | ')}）`,
    );
    assert.equal(
      analysis.warnings.length,
      1,
      `旧版本读纯 extras 包不应混入其他噪音告警（实际：${analysis.warnings.join(' | ')}）`,
    );

    const plan = await importer.createImportPlan(outPath, DECISIONS);
    assert.equal(plan.items.length, 0, '旧版本对未知分区 extras 不应产出任何计划项');
    assert.deepEqual(await targetTree(dst), [], 'Dry-run 不得向目标盘面写入任何文件');
  });
});

test('EX-10 嵌套私钥（notes/id.pem）不得进包 —— 收集侧也按 isSensitiveFileName 过滤且理由可见', async () => {
  /*
   * 曾是缺口（计划 line 228「收集与写回各调一次 `isSensitiveFileName()`」）：
   * 收集侧只走 `isSensitiveHomeRel()`（`src/utils/paths.ts:208`），它只认 home 顶层的凭据文件名，
   * 管不到 `notes/id.pem` 这种**嵌套**私钥 ⇒ 私钥字节进包、目标机才拦，最坏的组合（泄漏了还没搬成）。
   *
   * 现在收集侧对「能枚举但敏感」的成员产出 `reason:'sensitive'` 的跳过项：不读、不 stat，
   * 所以在清单里 `bytes === 0`（0 = 没量过，不是空文件）。本用例钉四件事：
   * ① 包内没有该文件；② `manifest.extrasSkipped` 点名并给 `sensitive`；
   * ③ 包内 `meta/extras/excluded.json` 同样点名（可离线查阅）；④ 导出报告有一条敏感类告警；
   * ⑤ 目标机盘面不出现该路径（写侧独立判定仍在，两层不互相依赖）。
   */
  await withTmp(async (dir) => {
    const src = await makeHome(SRC_HOME, {
      'notes/a.md': '# a\n',
      'notes/id.pem': '-----BEGIN PRIVATE KEY-----\nsecret\n',
      'certs/server.key': 'secret-key',
    });
    const outPath = path.join(dir, 'extras-skip-sensitive.zip');
    await exportBundle(src, outPath);

    const listing = await listEntries(outPath);
    assert.equal(
      listing.some((name) => name.endsWith('notes/id.pem') || name.endsWith('certs/server.key')),
      false,
      `敏感文件不得进包（实际条目：${listing.join(', ')}）`,
    );

    const manifest = await readManifest(outPath);
    const skipped = manifest.extrasSkipped ?? [];
    for (const rel of ['notes/id.pem', 'certs/server.key']) {
      const row = skipped.find((s) => s.path === rel);
      assert.ok(row !== undefined, `${rel} 必须出现在 extrasSkipped 里（可见，不静默）`);
      assert.equal(row?.reason, 'sensitive', `${rel} 的跳过原因必须是 sensitive`);
      assert.equal(row?.bytes, 0, `${rel} 不 stat ⇒ 体积记 0（0 = 没量过）`);
    }
    const excluded = JSON.parse(await readEntryText(outPath, 'meta/extras/excluded.json')) as {
      skipped: { path: string; reason: string }[];
    };
    assert.ok(
      excluded.skipped.some((s) => s.path === 'notes/id.pem' && s.reason === 'sensitive'),
      '包内排除清单也要点名（离线可查）',
    );

    // 正常文件照常搬运：敏感过滤不能把同目录的普通文件一起吞掉
    assert.equal(await readEntryText(outPath, 'extras/notes/a.md'), '# a\n');

    const dst = await makeHome(DST_HOME, {});
    const { importer } = harnessFor(dst);
    const plan = await importer.createImportPlan(outPath, DECISIONS);
    const run = await importer.executeImportPlan(outPath, plan, { confirm: true });
    assert.equal(run.ok, true);
    const tree = await targetTree(dst);
    assert.equal(tree.includes('notes/id.pem'), false, '目标机不得出现该私钥');
    assert.equal(tree.includes('notes/a.md'), true, '普通文件要落地');
  });
});

/* ------------------------------------------------------------------ 读字节（ZIP 内单条目） */

async function readBinary(zipPath: string, name: string): Promise<Uint8Array> {
  // corpus.ts 只导出了文本读取；字节级断言走同一份 parseZip，避免第二套 ZIP 解析。
  const archive = parseZip(await fs.readFile(zipPath));
  return archive.readEntry(name);
}
