#!/usr/bin/env node
/**
 * 端到端分析基准（改前基线）：`Importer.analyzeImport()` 一次真实导入分析要多久、
 * 主线程被同步解压卡住多久、峰值 RSS 多少。
 *
 * 为什么这三个数：导入慢的根因是「一次导入跑 5 遍 analyzeBundle」，而每遍都要把整包重新解压
 * 并重算 sha256 —— 这段工作是同步的（`zlib.inflateRawSync`），所以：
 *   - `analyzeBundleMs`        端到端墙钟耗时（含 loadBundle：读包 / 扫校验表 / 解压全部条目）；
 *   - `maxEventLoopGapMs`      `setInterval(20)` 的最大间隔 —— 事件循环被同步解压阻塞的直接度量
 *                              （宿主/插件在这个窗口里不能响应任何请求）；
 *   - `peakRssMb`              同一定时器采样的 `process.memoryUsage().rss` 峰值。
 *
 * Host mock 的口径：完全照抄 `tests/core/importer.test.ts` 的做法 —— 真实的 `createAdapters()` +
 * `makeContext()` 内存 HostContext + `MemSnapshotStore`，**不自己发明 Host 接口**。
 * 平台固定 'win32'（与 makeManifest 缺省一致）：包内的路径映射判定与机器无关，跨机可比。
 *
 * 用法：
 *   node scripts/bench-analyze.mjs                 # small 档 fixture（9000 条目 / ~95 MiB 解压量）
 *   node scripts/bench-analyze.mjs --tier large    # large 档（包 >64 MiB ⇒ 走文件后端）
 *   node scripts/bench-analyze.mjs --zip <path>    # 分析指定的包（fixtureSha256 取该文件的 sha256）
 *
 * 输出契约（不可改）：stdout 恰好一行 JSON，字段固定；ZIP 层指标（本脚本不测）一律 null。
 * `fileBacked` 报告 `analyzeImport` 实际用的后端（`ZipArchive.isFileBacked` 的运行时读数）：
 * 包体 > 64 MiB ⇒ 文件后端（`loadBundle` 里 `identity.size > EXTERNAL_ENTRY_THRESHOLD`）。
 * 失败：stdout 打印 `{"error":"…"}` 并以 1 退出。临时文件写在 os.tmpdir()，退出前删除。
 *
 * **退出码即判据（ACC-7）**：默认 small 档真有判定 —— `analyzeBundleMs` / `maxEventLoopGapMs` /
 * `peakRssMb` 全项达标 exit 0、任一项未达标 exit 1，未达标项逐条往 stderr 写
 * `字段: measured=… baseline=… threshold=…`。`--tier large` 与 `--zip` 是非判定档位，恒 exit 0
 * （large 档单跑实测 74.4 s、同机 warm 重跑 28.1 s，噪声足以让 CI 随机红；
 * 门槛与理由只在 `scripts/bench-thresholds.mjs` 一处）。
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Importer } from '../src/core/importer.ts';
import { createAdapters } from '../src/adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../src/adapters/test-helpers.ts';
import { BUNDLE_ZIP_LIMITS, openZipFile, ZipArchive } from '../src/utils/zip.ts';
import { buildFixture, FIXTURE_ENTRY_COUNT, parseArgs, sha256OfFile } from './bench-fixture.mjs';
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

/** namespace 白名单：与 tests/core/importer.test.ts 的 NS 一致。 */
const NS = ['general', 'llm-deepseek'];
/** 采样周期（契约：20 ms）。 */
const SAMPLE_INTERVAL_MS = 20;

const MIB = 1048576;
const ROUND_MS = (value) => Math.round(value * 100) / 100;
const ROUND_MB = (value) => Math.round(value * 10) / 10;

function logInfo(line) {
  process.stderr.write(`[bench-analyze] ${line}\n`);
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

/**
 * 事件循环间隔 + RSS 采样器。
 * 间隔 gap = 相邻两次 tick 的实际间隔 − 目标间隔？**不减**：目标是「主线程被卡了多久」，
 * 用实际间隔更能说明问题，且减不减只差一个常数 20 ms（口径写在这里，回填时不必猜）。
 */
function startSampler(intervalMs = SAMPLE_INTERVAL_MS) {
  const state = { maxGapMs: 0, peakRssMb: 0, ticks: 0 };
  let last = process.hrtime.bigint();
  const sample = () => {
    const rssMb = process.memoryUsage().rss / MIB;
    if (rssMb > state.peakRssMb) state.peakRssMb = rssMb;
  };
  sample();
  const timer = setInterval(() => {
    const now = process.hrtime.bigint();
    const gapMs = Number(now - last) / 1e6;
    last = now;
    state.ticks += 1;
    if (gapMs > state.maxGapMs) state.maxGapMs = gapMs;
    sample();
  }, intervalMs);
  return {
    stop() {
      clearInterval(timer);
      sample(); // 收尾再采一次：避免「最后一次涨上去又没轮到 tick」被漏计
      return state;
    },
  };
}

/**
 * 探测 `analyzeImport` 实际用的后端：包住 `ZipArchive.prototype.isFileBacked` 的 getter，
 * 记录运行时读数（`analyzeBundle` 一定会读它来决定是否建临时目录）。
 * 只在脚本进程内 monkey-patch，**不动 src**；探测不到就保持 null 并在 stderr 说明。
 */
function backendProbe() {
  const state = { fileBacked: null, reads: 0 };
  const descriptor = Object.getOwnPropertyDescriptor(ZipArchive.prototype, 'isFileBacked');
  if (descriptor === undefined || typeof descriptor.get !== 'function') {
    return { state, restore() {} };
  }
  const originalGet = descriptor.get;
  Object.defineProperty(ZipArchive.prototype, 'isFileBacked', {
    configurable: true,
    enumerable: descriptor.enumerable,
    get() {
      const value = originalGet.call(this);
      state.reads += 1;
      state.fileBacked = value;
      return value;
    },
  });
  return {
    state,
    restore() {
      Object.defineProperty(ZipArchive.prototype, 'isFileBacked', descriptor);
    },
  };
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
    /** @type {number} */
    let entries;
    if (args.zip !== undefined) {
      zipPath = path.resolve(args.zip);
      result.fixtureSha256 = await sha256OfFile(zipPath);
      entries = openZipFile(zipPath, BUNDLE_ZIP_LIMITS).names().length;
      logInfo(`使用外部包：${zipPath}（${entries} 条目）`);
    } else {
      workDir = await mkdtemp(path.join(tmpdir(), 'dcm-bench-analyze-'));
      zipPath = path.join(workDir, 'bench-fixture.zip');
      const fixture = await buildFixture(zipPath, args.tier);
      result.fixtureSha256 = fixture.sha256;
      entries = fixture.entryCount;
      logInfo(
        `fixture 就绪：tier=${fixture.tier} / ${fixture.entryCount} 条目 / 包 ${(fixture.zipBytes / MIB).toFixed(2)} MiB `
        + `/ 解压 ${(fixture.totalUncompressedBytes / MIB).toFixed(2)} MiB / 时间戳覆写 ${fixture.patchedEntries} 条`,
      );
    }
    result.entries = entries;

    // HostContext mock：照抄 tests/core/importer.test.ts 的构造方式（真实 adapters + 内存宿主）。
    // 外部包模式下也要一个**我们自己的**临时目录当 home：否则 home 会落到 os.tmpdir() 根上且退出前删不掉。
    if (workDir === null) workDir = await mkdtemp(path.join(tmpdir(), 'dcm-bench-analyze-'));
    const homeDir = path.join(workDir, 'bench-home');
    await mkdir(homeDir, { recursive: true });
    const host = makeContext('win32', homeDir);
    const adapters = createAdapters({ namespaces: NS });
    // limits 必须与生产路径一致：`src/index.ts:2453` 备份包导入恒传 `BUNDLE_ZIP_LIMITS`
    // （2 GiB 解压总量 / 2 GiB 单条），市场包与外部来源才用 DEFAULT（500 MiB 解压总量）。
    // 不传 ⇒ Analyzer.limits 为 undefined ⇒ `openZipFile(zipPath, undefined)` 落回 DEFAULT，
    // 大包会在累计解压到 500 MiB 时抛 `utils.zip.totalUncompressedExceeded`（实测 large 档 60% 处）。
    const importer = new Importer({
      ctx: host,
      adapters,
      snapshotStore: new MemSnapshotStore(),
      limits: BUNDLE_ZIP_LIMITS,
    });

    const probe = backendProbe();
    const sampler = startSampler();
    const startedAt = process.hrtime.bigint();
    const analysis = await importer.analyzeImport(zipPath);
    const analyzeBundleMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    probe.restore();
    // 冲刷最后一个间隔：analyzeImport 的同步段落结束时，Promise 续体在**微任务**阶段就恢复执行，
    // 会赶在「已经过期的那次 tick」之前跑完 clearInterval —— 于是这段阻塞永远不会被计入 gap
    // （实测：8998 次同步 readEntry 连成一段 900 ms、期间 0 次 tick，采样器却只报 49 ms）。
    // 先等两个采样周期把过期 tick 放出来，再停表；analyzeBundleMs 已在上面取好，不受影响。
    await new Promise((resolve) => { setTimeout(resolve, SAMPLE_INTERVAL_MS * 2); });
    const sample = sampler.stop();

    result.analyzeBundleMs = ROUND_MS(analyzeBundleMs);
    result.maxEventLoopGapMs = ROUND_MS(sample.maxGapMs);
    result.peakRssMb = ROUND_MB(sample.peakRssMb);
    result.fileBacked = probe.state.fileBacked === null ? null : probe.state.fileBacked === true;

    logInfo(`后端：fileBacked=${String(result.fileBacked)}（isFileBacked 运行时读数 ${probe.state.reads} 次）`);

    logInfo(
      `analyzeImport 完成：valid=${analysis?.valid} compatibility=${analysis?.compatibility} `
      + `sections=${Array.isArray(analysis?.sections) ? analysis.sections.length : 'n/a'} `
      + `warnings=${Array.isArray(analysis?.warnings) ? analysis.warnings.length : 'n/a'} `
      + `采样 tick=${sample.ticks}`,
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
