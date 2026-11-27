#!/usr/bin/env node
/**
 * ZIP 工具层基准（改前基线）：在确定性 fixture 上量三件事的成本 ——
 *
 *   1. `metaLookupTotalMs`      —— 对每个名字调一次 `archive.has(name)` 的累计耗时。
 *                                  `ZipArchive.has()` 是 `metas.some(...)` 的线性扫描 ⇒ 坏情况 O(n²)，
 *                                  9000 条目时是真实热点（analyzer 每个文件分区都会扫一遍）。
 *   2. `readEntryDigestTotalMs` —— 对每个条目 `archive.readEntry(name)` + sha256 的累计耗时。
 *                                  这是 `analyzeImport` 每跑一次就要重复一次的全量解压。
 *   3. `compressedTotalBytes`   —— 中央目录声明的压缩总量（`archive` 没有这个 getter，按 `entries()` 求和）。
 *
 * 用法：
 *   node scripts/bench-zip.mjs                 # small 档 fixture（9000 条目 / ~95 MiB 解压量）后量它
 *   node scripts/bench-zip.mjs --tier large    # large 档（包 >64 MiB，走文件后端，~400+ MiB 解压量）
 *   node scripts/bench-zip.mjs --zip <path>    # 量指定的包（fixtureSha256 取该文件的 sha256）
 *
 * 输出契约（不可改）：stdout 恰好一行 JSON，字段固定；本脚本不测的字段一律 null。
 * 失败：stdout 打印 `{"error":"…"}` 并以 1 退出。临时文件写在 os.tmpdir()，退出前删除。
 *
 * **退出码即判据（ACC-6）**：默认 small 档真有判定 —— 全项达标 exit 0、任一项未达标 exit 1，
 * 未达标项逐条往 stderr 写 `字段: measured=… baseline=… threshold=…`。`--tier large` 与 `--zip`
 * 是非判定档位，恒 exit 0（同参数两次运行实测差 −47 %/−20 %，噪声足以让 CI 随机红；
 * 门槛与理由只在 `scripts/bench-thresholds.mjs` 一处）。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BUNDLE_ZIP_LIMITS, openZipFile } from '../src/utils/zip.ts';
import { buildFixture, parseArgs, sha256OfFile } from './bench-fixture.mjs';
import { gate } from './bench-thresholds.mjs';

/** 输出字段顺序（与计划的基线表一致，改动即破坏回填）。 */
const OUTPUT_FIELDS = [
  'fixtureSha256',
  'entries',
  'compressedTotalBytes',
  'metaLookupTotalMs',
  'readEntryDigestTotalMs',
  'readRangeCalls',
  'analyzeBundleMs',
  'maxEventLoopGapMs',
  'peakRssMb',
  'fileBacked',
];

const ROUND_MS = (value) => Math.round(value * 100) / 100;

/**
 * `readRange` 调用计数：T2 成员会把计数器加进 `src/utils/zip.ts` 的 `DCM_BENCH`。
 * 它现在还不存在 ⇒ 返回 null（**不许**编数字）。存在时按几种可能的导出形状取真值。
 */
function readReadRangeCalls(zipModule) {
  const bench = zipModule?.DCM_BENCH;
  if (bench === undefined || bench === null) return null;
  if (typeof bench === 'number') return bench;
  if (typeof bench === 'function') {
    try {
      const value = bench();
      return typeof value === 'number' ? value : null;
    } catch {
      return null;
    }
  }
  if (typeof bench === 'object') {
    for (const key of ['readRangeCalls', 'readRange', 'calls']) {
      const candidate = bench[key];
      if (typeof candidate === 'number') return candidate;
    }
    const counts = bench.counts;
    if (counts !== null && typeof counts === 'object' && typeof counts.readRange === 'number') return counts.readRange;
  }
  return null;
}

function logInfo(line) {
  process.stderr.write(`[bench-zip] ${line}\n`);
}

/** 输出一行 JSON 后按契约退出：等 stdout 落盘再 exit（管道下 `write` + 立即 `exit` 会丢字）。 */
function emit(payload, code) {
  const guard = setTimeout(() => process.exit(code), 5000);
  guard.unref();
  process.stdout.write(`${JSON.stringify(payload)}\n`, () => {
    clearTimeout(guard);
    process.exit(code);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  /** @type {string | null} */
  let workDir = null;
  /** @type {Record<string, unknown>} */
  const result = Object.fromEntries(OUTPUT_FIELDS.map((key) => [key, null]));
  logInfo(`tier=${args.zip !== undefined ? 'external' : args.tier}`);
  try {
    /** @type {string} */
    let zipPath;
    if (args.zip !== undefined) {
      zipPath = path.resolve(args.zip);
      result.fixtureSha256 = await sha256OfFile(zipPath);
      logInfo(`使用外部包：${zipPath}`);
    } else {
      workDir = await mkdtemp(path.join(tmpdir(), 'dcm-bench-zip-'));
      zipPath = path.join(workDir, 'bench-fixture.zip');
      const fixture = await buildFixture(zipPath, args.tier);
      result.fixtureSha256 = fixture.sha256;
      logInfo(
        `fixture 就绪：tier=${fixture.tier} / ${fixture.entryCount} 条目 / 包 ${(fixture.zipBytes / 1048576).toFixed(2)} MiB `
        + `/ 解压 ${(fixture.totalUncompressedBytes / 1048576).toFixed(2)} MiB / 时间戳覆写 ${fixture.patchedEntries} 条`,
      );
    }

    const archive = openZipFile(zipPath, BUNDLE_ZIP_LIMITS);
    result.fileBacked = archive.isFileBacked;
    const metas = archive.entries();
    const names = archive.names();
    result.entries = names.length;

    let compressedTotalBytes = 0;
    for (const meta of metas) compressedTotalBytes += meta.compressedSize;
    result.compressedTotalBytes = compressedTotalBytes;

    // 逐名字一次 has()，逐次累加耗时（等价于「总会话耗时」，同时保留单次样本上限信息）。
    let metaLookupTotalMs = 0;
    let misses = 0;
    for (const name of names) {
      const started = process.hrtime.bigint();
      const found = archive.has(name);
      metaLookupTotalMs += Number(process.hrtime.bigint() - started) / 1e6;
      if (!found) misses += 1;
    }
    result.metaLookupTotalMs = ROUND_MS(metaLookupTotalMs);

    // 逐条目 readEntry + sha256（与 analyzer 的 readEntryDigest 同口径：解压 + 哈希都算成本）。
    let readEntryDigestTotalMs = 0;
    let digestedBytes = 0;
    for (const name of names) {
      const started = process.hrtime.bigint();
      const data = archive.readEntry(name);
      createHash('sha256').update(data).digest('hex');
      readEntryDigestTotalMs += Number(process.hrtime.bigint() - started) / 1e6;
      digestedBytes += data.length;
    }
    result.readEntryDigestTotalMs = ROUND_MS(readEntryDigestTotalMs);

    const zipModule = await import('../src/utils/zip.ts');
    result.readRangeCalls = readReadRangeCalls(zipModule);

    logInfo(
      `fileBacked=${archive.isFileBacked} declaredUncompressedTotal=${archive.declaredUncompressedTotal} `
      + `maxEntryUncompressed=${archive.maxEntryUncompressed} has() 未命中=${misses} `
      + `解压总量校验=${digestedBytes === archive.declaredUncompressedTotal ? 'ok' : 'mismatch'}`
      + ` readRangeCalls=${result.readRangeCalls === null ? 'null(DCM_BENCH 未就绪)' : result.readRangeCalls}`,
    );

    const ordered = Object.fromEntries(OUTPUT_FIELDS.map((key) => [key, result[key]]));
    // 退出码即判据：只有「默认 small 档且非外部包」才判定；large / external 恒 0（口径见 bench-thresholds.mjs）。
    const code = gate(
      {
        label: args.zip !== undefined ? 'external' : args.tier,
        gating: args.zip === undefined && args.tier === 'small',
        log: logInfo,
      },
      ordered,
    );
    emit(ordered, code);
    return code;
  } finally {
    if (workDir !== null) await rm(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  emit({ error: err instanceof Error ? err.message : String(err) }, 1);
});
