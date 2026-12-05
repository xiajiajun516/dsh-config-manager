/**
 * 整包级内存预算闸门（2026-11 整包上限 256 MiB → 2 GiB）。
 *
 * 为什么必须钉住：2 GiB 包的最坏驻留 ≈ 4 GiB（整包 Buffer + 解压数据），宿主没有内存配额，
 * 超了就是 OOM kill —— 用户看不到错误，只看到「插件没了」。判据必须**先算再干**，
 * 且必须能在单测里触发（注入极小 `freeBytes`，不真的吃掉 2 GiB）。
 *
 * 覆盖：
 *  ① 峰值口径与 `>` 语义（恰好等于上限不拒绝，临界机不误杀）；
 *  ② 未注入预算时回落 `os.freemem()`，正常量级不误报；
 *  ③ 错误文案含分卷建议与三个 MiB 数字（zh）；
 *  ④ Analyzer：解析**之前**就拒绝（parseZip 一次都不调），预算充足时照常分析；
 *  ⑤ Exporter：收集后按已驻留字节拒绝，预算充足时照常出包。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  BUNDLE_MEMORY_HEADROOM_RATIO,
  ResidentBudget,
  bundleMemoryError,
  bundleMemoryVerdict,
  estimateBundlePeakBytes,
  BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR,
  maxSectionEntryBytes,
  sectionBytesOf,
} from './bundle-memory.ts';
import { Analyzer } from './analyzer.ts';
import { Exporter } from './exporter.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore, sha256Hex } from '../adapters/test-helpers.ts';
import { makeMsg } from './messages.ts';
import { buildManifest } from '../schema/manifest.ts';
import { buildChecksums } from '../utils/hashing.ts';
import { BUNDLE_ZIP_LIMITS, parseZip, writeZip } from '../utils/zip.ts';
import { SECTION_IDS } from '../schema/config.ts';
import type { ConfigAdapter, ExportSection } from './types.ts';
import type { SectionId } from '../schema/types.ts';

const MSG = makeMsg('zh');
const MIB = 1024 * 1024;

/* ---------------- ① 峰值口径 + 判据语义 ---------------- */

test('bundle-memory: 峰值 = 包字节 + min(声明解压量, maxTotalBytes)，非正/非有限输入按 0 处理', () => {
  const cap = BUNDLE_ZIP_LIMITS.maxTotalBytes as number;
  // 小包大解压：13 MB 包声明 2.25 GB 解压 —— 旧的 2×B 口径只估 26 MB（低估两个数量级）。
  // 声明量超过读侧累计闸的部分不可能真的同时驻留 ⇒ 按 maxTotalBytes 截断到 2048 MiB。
  assert.equal(estimateBundlePeakBytes(1024), 1024, '没有声明解压量时峰值就是包字节');
  assert.equal(estimateBundlePeakBytes(13 * MIB, 2250 * MIB), 13 * MIB + cap);
  assert.ok(estimateBundlePeakBytes(13 * MIB, 2250 * MIB) > 2 * (13 * MIB) * 78, '必须远大于旧的 2×B 口径');
  assert.equal(estimateBundlePeakBytes(MIB, 200 * MIB), 201 * MIB, 'ratio ≈ 200 的包必须按真实声明估');
  assert.equal(estimateBundlePeakBytes(MIB, 400 * 1024 * MIB), MIB + cap, '声明解压量按 maxTotalBytes 截断');
  assert.equal(estimateBundlePeakBytes(0), 0);
  assert.equal(estimateBundlePeakBytes(-5), 0);
  assert.equal(estimateBundlePeakBytes(Number.NaN), 0);
  assert.equal(estimateBundlePeakBytes(Number.POSITIVE_INFINITY), 0);
  assert.equal(estimateBundlePeakBytes(MIB, -1), MIB);
  assert.equal(estimateBundlePeakBytes(MIB, Number.NaN), MIB);
  assert.equal(estimateBundlePeakBytes(MIB, Number.POSITIVE_INFINITY), MIB);
});

test('bundle-memory: 判据是 `>` 语义 —— 恰好等于上限不拒绝，多 1 字节即拒绝', () => {
  assert.equal(BUNDLE_MEMORY_HEADROOM_RATIO, 0.6, '缺省给宿主留 40%');
  // freeBytes 1000、ratio 0.6 ⇒ 上限 600；peak = bundle + declared
  assert.equal(bundleMemoryVerdict(300, 300, 0, { freeBytes: 1000 }), null, 'peak 600 == limit 600 ⇒ 通过');
  const over = bundleMemoryVerdict(301, 301, 0, { freeBytes: 1000 });
  assert.ok(over !== null, 'peak 602 > 600 ⇒ 拒绝');
  assert.equal(over?.peakBytes, 602);
  assert.equal(over?.limitBytes, 600);
  assert.equal(over?.ratio, 0.6);
  // 小包大解压：包 10 字节但声明 1000 字节 ⇒ peak 1010 > 600，必须拒绝
  assert.ok(bundleMemoryVerdict(10, 1000, 0, { freeBytes: 1000 }) !== null, '声明解压量必须计入');
  // 0 字节包永不拒绝（即使 freeBytes = 0）
  assert.equal(bundleMemoryVerdict(0, 0, 0, { freeBytes: 0 }), null);
  // 显式 ratio 覆盖缺省值
  assert.ok(bundleMemoryVerdict(100, 100, 0, { freeBytes: 1000, ratio: 0.1 }) !== null, 'ratio 0.1 ⇒ 上限 100 < peak 200');
});

/* ---------------- ② 缺省回落 os.freemem，正常量级不误报 ---------------- */

test('bundle-memory: 未注入预算时回落 os.freemem()，300 MiB 包在正常机器上不误报', () => {
  const freeBytes = os.freemem();
  assert.ok(freeBytes > 0);
  // 300 MiB 包 ⇒ 600 MiB 峰值。若本机空闲内存连 1 GiB 都不到，这条断言无意义 —— 直接跳过语义检查。
  if (freeBytes > 1024 * MIB) {
    assert.equal(bundleMemoryVerdict(300 * MIB, 0, 0, undefined), null, `空闲 ${Math.round(freeBytes / MIB)} MiB 不该拒绝 300 MiB 包`);
  }
  // 上限之外一定拒绝（与机器无关的相对关系：peak = free + free = 2 × free > 0.6 × free）
  assert.ok(bundleMemoryVerdict(freeBytes, freeBytes, 0, undefined) !== null, '与空闲内存等大的包必然被拒（peak 是它的两倍）');
});

/* ---------------- ③ 错误文案 ---------------- */

test('bundle-memory: 超限错误给分卷建议与三个 MiB 数字（导入/导出两套文案）', () => {
  const verdict = { peakBytes: 4 * 1024 * MIB, freeBytes: 3 * 1024 * MIB, limitBytes: 1800 * MIB, ratio: 0.6 };
  const imp = bundleMemoryError(verdict, MSG, 'import');
  assert.match(imp.message, /4096 MiB/, '必须报出估算峰值');
  assert.match(imp.message, /3072 MiB/, '必须报出本机可用内存');
  assert.match(imp.message, /1800 MiB/, '必须报出上限');
  assert.match(imp.message, /60%/, '必须报出比例');
  assert.match(imp.message, /分卷/, '必须给出可行动建议');
  assert.doesNotMatch(imp.message, /\{\w+\}/, '占位符必须全部被替换');

  const exp = bundleMemoryError(verdict, MSG, 'export');
  assert.match(exp.message, /减少导出范围/, '导出侧建议收窄范围');
  assert.doesNotMatch(exp.message, /\{\w+\}/);
  assert.notEqual(exp.message, imp.message, '两侧文案必须可区分（用户据此判断该缩哪里）');
});

/* ---------------- ⑤ 单条目项：实测 RSS 回归表 ---------------- */

test('bundle-memory: 峰值估算必须 ≥ 三组真机实测 RSS（单条目项不能漏）', () => {
  // 实测（生产 Exporter → writeZip → 生产 Importer，见 docs/evidence/sessions-import-export.md）：
  //   单条目 2 GiB      B=2 148 139 858  ΣU=2 147 483 648  maxSingle=2 147 483 648  实测 10 548.3 MiB
  //   8×256 MiB = 2 GiB B=2 148 141 115  ΣU=2 147 483 648  maxSingle=268 435 456    实测 4 983.7 MiB
  //   2 047 MiB         B=2 147 092 218  ΣU=2 146 435 072  maxSingle=268 435 456    实测 4 983.7 MiB
  const rows = [
    { b: 2_148_139_858, sum: 2_147_483_648, maxSingle: 2_147_483_648, actual: 10_548.3 },
    { b: 2_148_141_115, sum: 2_147_483_648, maxSingle: 268_435_456, actual: 4_983.7 },
    { b: 2_147_092_218, sum: 2_146_435_072, maxSingle: 268_435_456, actual: 4_983.7 },
  ];
  assert.equal(BUNDLE_MEMORY_SINGLE_ENTRY_FACTOR, 3.5, '系数按三例拟合，改小会让单条目例低于实测');
  for (const row of rows) {
    const estimate = estimateBundlePeakBytes(row.b, row.sum, row.maxSingle) / MIB;
    assert.ok(estimate >= row.actual, `estimate ${estimate.toFixed(1)} MiB 必须 ≥ 实测 ${row.actual} MiB`);
  }
});

test('bundle-memory: 没有单条目信息时与旧公式等价（maxSingle = 0 不凭空变大）', () => {
  const b = 13 * MIB;
  assert.equal(estimateBundlePeakBytes(b, 2250 * MIB, 0), estimateBundlePeakBytes(b, 2250 * MIB));
  assert.equal(estimateBundlePeakBytes(b, 2250 * MIB, 0), b + (BUNDLE_ZIP_LIMITS.maxTotalBytes as number), '仍然截断到 maxTotalBytes（2 GiB + 64 MiB）');
  assert.equal(estimateBundlePeakBytes(b, 2250 * MIB, Number.NaN), estimateBundlePeakBytes(b, 2250 * MIB));
  assert.equal(estimateBundlePeakBytes(b, 2250 * MIB, -1), estimateBundlePeakBytes(b, 2250 * MIB));
});

test('bundle-memory: maxSectionEntryBytes 取已收集数据的最大单文件（导出侧第三项）', () => {
  assert.equal(maxSectionEntryBytes(null), 0);
  assert.equal(maxSectionEntryBytes({ files: [] }), 0);
  assert.equal(maxSectionEntryBytes({ files: [{ data: Buffer.alloc(10) }, { data: Buffer.alloc(40) }] }), 40);
  assert.equal(maxSectionEntryBytes('text'), 0, '标量不参与');
  const json = { version: 1, namespaces: { a: 'x'.repeat(100) } };
  assert.equal(maxSectionEntryBytes(json), Buffer.byteLength(JSON.stringify(json), 'utf8'), 'JSON 分区整体视作一个条目');
});

/* ---------------- sectionBytesOf ---------------- */

test('bundle-memory: 分区驻留字节 = 文件 data 之和；结构化分区按序列化 UTF-8 长度估', () => {
  assert.equal(sectionBytesOf(null), 0);
  assert.equal(sectionBytesOf(undefined), 0);
  assert.equal(sectionBytesOf('text'), 0, '标量不参与累计');
  const files = {
    version: 1,
    files: [
      { relativePath: 'a.bin', contentHash: '', data: new Uint8Array(1000) },
      { relativePath: 'b.bin', contentHash: '', data: new Uint8Array(24) },
    ],
  };
  assert.equal(sectionBytesOf(files), 1024, '只数 data 字节，不含路径/哈希等元数据');
  const json = { version: 1, namespaces: { llm: { value: { model: 'x' } } } };
  assert.equal(sectionBytesOf(json), Buffer.byteLength(JSON.stringify(json), 'utf8'));
  // 序列化失败不得把导出带崩（循环引用只在测试里可能出现）
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  assert.equal(sectionBytesOf(cyclic), 0);
});

/* ---------------- ④ Analyzer：解析之前就拒绝 ---------------- */

/** 造一份最小合法备份（manifest + settings + integrity/checksums.json）。 */
async function buildBundle(settingsValue: string): Promise<{ zipPath: string; tmp: string }> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-mem-'));
  const flags: Record<string, boolean> = {};
  for (const sid of SECTION_IDS) flags[sid] = false;
  flags['settings'] = true;
  const manifest = buildManifest({
    exporterVersion: '0.13.0',
    dshVersion: '0.1.54',
    platform: 'win32',
    arch: 'x64',
    sections: flags as Record<SectionId, boolean>,
    containsSecrets: false,
    encrypted: false,
    encryption: null,
  });
  const entries = [{ name: 'config/settings.json', data: Buffer.from(settingsValue, 'utf8') }];
  const checksums = buildChecksums(entries);
  entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') });
  entries.push({ name: 'integrity/checksums.json', data: Buffer.from(JSON.stringify(checksums), 'utf8') });
  const zipPath = path.join(tmp, 'bundle.zip');
  await writeZip(zipPath, entries);
  return { zipPath, tmp };
}

test('Analyzer：内存预算超限在读取归档前就拒绝（parseZip 零调用），预算充足时照常分析', async () => {
  const { zipPath, tmp } = await buildBundle('{"version":1,"namespaces":{}}');
  try {
    let parses = 0;
    const counting = (buf: Uint8Array, limits?: Parameters<typeof parseZip>[1]) => {
      parses += 1;
      return parseZip(buf, limits);
    };
    const make = (freeBytes: number): Analyzer => new Analyzer({
      ctx: makeContext('linux', '/home/bob'),
      adapters: createAdapters({ namespaces: ['llm'] }),
      snapshotStore: new MemSnapshotStore(),
      parseZipOverride: counting,
      memoryBudget: { freeBytes, ratio: 1 },
    });

    // freeBytes = 1 字节 ⇒ 任何非空包都超限：必须在 readFile/parseZip 之前失败
    await assert.rejects(() => make(1).analyzeImport(zipPath), /MiB[\s\S]*分卷|分卷/);
    assert.equal(parses, 0, '拒绝时一次都不许解析归档（不做无谓的 2 GiB 读取）');

    // 预算充足 ⇒ 不误报，分析成功
    const analyzed = await make(2 ** 40).analyzeImport(zipPath);
    assert.equal(parses, 1, '预算充足时必须真解析');
    assert.ok(analyzed !== null && typeof analyzed === 'object', '分析结果必须是对象');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- ⑤ Exporter：收集后按已驻留字节拒绝 ---------------- */

/** skills 文件分区替身：产出一份 `bytes` 字节的文件。 */
function filesStub(bytes: number): ConfigAdapter {
  return {
    id: 'skills' as SectionId,
    displayName: 'Skills',
    defaultIncluded: true,
    portability: 'portable',
    async export(): Promise<ExportSection> {
      const data = new Uint8Array(bytes);
      return {
        sectionId: 'skills' as SectionId,
        data: { version: 1, files: [{ relativePath: 'big/a.bin', contentHash: sha256Hex(data), data }] },
        counts: { files: 1 },
        warnings: [],
      };
    },
    async validate(): Promise<{ valid: boolean; issues: [] }> { return { valid: true, issues: [] }; },
    async analyzeImport(): Promise<never[]> { return []; },
    async applyItem(): Promise<{ ok: boolean }> { return { ok: true }; },
  } as unknown as ConfigAdapter;
}

test('Exporter：收集后按驻留字节拒绝超限导出，预算充足时照常出包', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-mem-exp-'));
  try {
    const opts = (freeBytes: number, outPath: string) => ({
      ctx: makeContext('linux', '/home/bob'),
      adapters: [filesStub(2 * MIB)],
      memoryBudget: { freeBytes, ratio: 1 },
      now: () => new Date('2026-11-25T00:00:00.000Z'),
    });
    // freeBytes = 1 字节 ⇒ 4 MiB 峰值必然超限：收集到第一个分区就停，且不留半成品
    await assert.rejects(
      () => new Exporter(opts(1, path.join(tmp, 'rejected.zip'))).export({ includeSecrets: false, only: ['skills' as SectionId], outPath: path.join(tmp, 'rejected.zip') }),
      /减少导出范围/,
    );
    assert.deepEqual(await fs.readdir(tmp), [], '拒绝时不得留下半成品 ZIP');

    // 预算充足 ⇒ 正常出包且可读回
    const outPath = path.join(tmp, 'ok.zip');
    await new Exporter(opts(2 ** 40, outPath)).export({ includeSecrets: false, only: ['skills' as SectionId], outPath });
    const archive = parseZip(await fs.readFile(outPath));
    assert.ok(archive.names().some((name) => name.endsWith('big/a.bin')), '预算充足时文件必须进包：' + archive.names().join(','));
    assert.deepEqual((await fs.readdir(tmp)).sort(), ['ok.zip']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- ④b 声明解压量：从中央目录求和 + 解析后复核 ---------------- */

/** 造一个「数据很小、中央目录声明的解压量很大」的 ZIP（parse 不解压，只读目录）。 */
function craftDeclaredZip(zipPath: string, declaredBytes: number): Promise<void> {
  const name = Buffer.from('custom/skills/big/declared.bin', 'utf8');
  const data = Buffer.alloc(64, 7);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 8); // method 0 = store
  local.writeUInt32LE(data.length, 18); // compressedSize
  local.writeUInt32LE(declaredBytes, 22); // uncompressedSize（谎报）
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declaredBytes, 24);
  central.writeUInt16LE(name.length, 28);
  const cdOffset = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + name.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return fs
    .writeFile(zipPath, Buffer.concat([local, name, data, central, name, eocd]))
    .then(() => undefined);
}

test('bundle-memory: declaredUncompressedTotal 从中央目录求和（不解压），解析后按真实声明复核', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-declared-'));
  try {
    const zipPath = path.join(tmp, 'declared.zip');
    const declared = 64 * MIB;
    await craftDeclaredZip(zipPath, declared);
    const raw = await fs.readFile(zipPath);
    const archive = parseZip(raw);
    assert.equal(archive.declaredUncompressedTotal, declared, '声明解压量必须来自中央目录的 uncompressedSize 求和');
    assert.ok(raw.length < MIB, '包本身很小（制造小包大解压）');

    // 预算按「能装下包、装不下声明解压量」设定：B 通过、B + ΣU 拒绝
    const memoryBudget = { freeBytes: 64 * MIB };
    const make = (): Analyzer =>
      new Analyzer({
        ctx: makeContext('win32', 'C:\\Users\\alice'), // 只为取 msg；解析后立刻拒绝，不会碰 fs 布局
        adapters: createAdapters(),
        sessionFormatProbe: () => null,
        snapshotStore: new MemSnapshotStore(),
        msg: MSG,
        memoryBudget,
      } as never);
    await assert.rejects(make().analyzeImport(zipPath), /分卷|MiB/u, '小包大解压必须在解析后立刻拒绝');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('bundle-memory: 读取期实际驻留复核（ResidentBudget）按已读字节递增并在超限时停止', () => {
  const cap = BUNDLE_ZIP_LIMITS.maxTotalBytes as number;
  const budget = new ResidentBudget(MSG, 1024);
  budget.add(600);
  budget.add(424); // 恰好 1024：不拒绝（`>` 语义）
  assert.throws(() => budget.add(1), /MiB/u);
  assert.throws(() => budget.add(1), /分卷/u, '超限文案必须给分卷建议');
  budget.add(-100); // 负数按 0 处理
  budget.add(Number.NaN);
  // 缺省上限 = 整包读侧上限；只累加数字，不真的分配内存
  const wide = new ResidentBudget(MSG);
  wide.add(cap);
  assert.throws(() => wide.add(1), /MiB/u);
});

test('P2-8/F4-04 Exporter：单分区收集途中触发内存闸门即抛错并停止读取后续文件', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-early-mem-'));
  try {
    const ctx = makeContext('linux', '/home/alice');
    for (let i = 0; i < 10; i += 1) {
      await ctx.fs.writeFile(`skills/pack-${String(i).padStart(2, '0')}/a.bin`, new Uint8Array(1024).fill(i + 1));
    }
    let readCount = 0;
    const origReadFile = ctx.fs.readFile.bind(ctx.fs);
    ctx.fs.readFile = async (rel: string): Promise<Uint8Array> => {
      readCount += 1;
      return origReadFile(rel);
    };
    const exporter = new Exporter({
      ctx,
      adapters: [createAdapters().find((a) => a.id === 'skills')!],
      memoryBudget: { freeBytes: 3000, ratio: 1 },
    });
    await assert.rejects(
      () => exporter.export({ includeSecrets: false, only: ['skills'], outPath: path.join(tmp, 'abort.zip') }),
      /分卷|减少导出范围/,
    );
    assert.ok(readCount < 10, `收集途中应提前停止，实际 readFile=${readCount}`);
    assert.deepEqual(await fs.readdir(tmp), [], '提前中止后不得留半成品 ZIP');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
