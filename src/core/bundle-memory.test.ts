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
  BUNDLE_MEMORY_PEAK_FACTOR,
  bundleMemoryError,
  bundleMemoryVerdict,
  estimateBundlePeakBytes,
  sectionBytesOf,
} from './bundle-memory.ts';
import { Analyzer } from './analyzer.ts';
import { Exporter } from './exporter.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore, sha256Hex } from '../adapters/test-helpers.ts';
import { makeMsg } from './messages.ts';
import { buildManifest } from '../schema/manifest.ts';
import { buildChecksums } from '../utils/hashing.ts';
import { parseZip, writeZip } from '../utils/zip.ts';
import { SECTION_IDS } from '../schema/config.ts';
import type { ConfigAdapter, ExportSection } from './types.ts';
import type { SectionId } from '../schema/types.ts';

const MSG = makeMsg('zh');
const MIB = 1024 * 1024;

/* ---------------- ① 峰值口径 + 判据语义 ---------------- */

test('bundle-memory: 峰值 = 包字节 × 2，非正/非有限输入按 0 处理', () => {
  assert.equal(BUNDLE_MEMORY_PEAK_FACTOR, 2, '峰值倍数必须固定为 2（整包 Buffer + 解压数据）');
  assert.equal(estimateBundlePeakBytes(1024), 2048);
  assert.equal(estimateBundlePeakBytes(2 * 1024 * 1024 * 1024), 4 * 1024 * 1024 * 1024, '2 GiB 包 ⇒ 4 GiB 峰值');
  assert.equal(estimateBundlePeakBytes(0), 0);
  assert.equal(estimateBundlePeakBytes(-5), 0);
  assert.equal(estimateBundlePeakBytes(Number.NaN), 0);
  assert.equal(estimateBundlePeakBytes(Number.POSITIVE_INFINITY), 0);
});

test('bundle-memory: 判据是 `>` 语义 —— 恰好等于上限不拒绝，多 1 字节即拒绝', () => {
  assert.equal(BUNDLE_MEMORY_HEADROOM_RATIO, 0.6, '缺省给宿主留 40%');
  // freeBytes 1000、ratio 0.6 ⇒ 上限 600；peak = bundle × 2
  assert.equal(bundleMemoryVerdict(300, { freeBytes: 1000 }), null, 'peak 600 == limit 600 ⇒ 通过');
  const over = bundleMemoryVerdict(301, { freeBytes: 1000 });
  assert.ok(over !== null, 'peak 602 > 600 ⇒ 拒绝');
  assert.equal(over?.peakBytes, 602);
  assert.equal(over?.limitBytes, 600);
  assert.equal(over?.ratio, 0.6);
  // 0 字节包永不拒绝（即使 freeBytes = 0）
  assert.equal(bundleMemoryVerdict(0, { freeBytes: 0 }), null);
  // 显式 ratio 覆盖缺省值
  assert.ok(bundleMemoryVerdict(100, { freeBytes: 1000, ratio: 0.1 }) !== null, 'ratio 0.1 ⇒ 上限 100 < peak 200');
});

/* ---------------- ② 缺省回落 os.freemem，正常量级不误报 ---------------- */

test('bundle-memory: 未注入预算时回落 os.freemem()，300 MiB 包在正常机器上不误报', () => {
  const freeBytes = os.freemem();
  assert.ok(freeBytes > 0);
  // 300 MiB 包 ⇒ 600 MiB 峰值。若本机空闲内存连 1 GiB 都不到，这条断言无意义 —— 直接跳过语义检查。
  if (freeBytes > 1024 * MIB) {
    assert.equal(bundleMemoryVerdict(300 * MIB, undefined), null, `空闲 ${Math.round(freeBytes / MIB)} MiB 不该拒绝 300 MiB 包`);
  }
  // 上限之外一定拒绝（与机器无关的相对关系：peak = 2 × free > 0.6 × free）
  assert.ok(bundleMemoryVerdict(freeBytes, undefined) !== null, '与空闲内存等大的包必然被拒（peak 是它的两倍）');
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
