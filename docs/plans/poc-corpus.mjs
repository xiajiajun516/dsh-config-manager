// 只读语料统计：全库会话日志在 4 MiB/行边界 + L9 重打包后的真实体积与耗时。
// 用途：给计划 §1/§8/A5 的量化结论提供可复现实测（红队 RT4-4 / RT4-6 要求）。
// 用法：node docs/plans/poc-corpus.mjs [sessionsRoot]
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import nodeZstd from 'node:zlib';

import { scanZstdFrames, decodeZstdFrame } from '../../src/utils/zstd-frame.ts';

const ROOT = process.argv[2] ?? join(homedir(), '.dsh', 'sessions');
const BLOCK_BYTES = 4 * 1024 * 1024;
const LEVEL = 9;
const CHECKSUM = nodeZstd.constants?.ZSTD_c_checksumFlag;
const LEVEL_KEY = nodeZstd.constants?.ZSTD_c_compressionLevel;

function encode(data) {
  const params = {};
  if (LEVEL_KEY !== undefined) params[LEVEL_KEY] = LEVEL;
  if (CHECKSUM !== undefined) params[CHECKSUM] = 1;
  return nodeZstd.zstdCompressSync(data, { params });
}

async function* walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && entry.name.endsWith('.jsonl.zstd')) yield full;
  }
}

function repack(buffer) {
  const scan = scanZstdFrames(buffer);
  if (scan.tornStart !== undefined) return { skip: 'torn-tail' };
  const frames = scan.frames;
  if (frames.length === 0) return { skip: 'no-frames' };
  const header = buffer.subarray(frames[0].start, frames[0].end);
  const headerText = decodeZstdFrame(header);
  if (headerText.length === 0 || headerText.indexOf(10) !== headerText.length - 1) {
    return { skip: 'header-not-single-line' };
  }
  if (frames.length === 1) return { skip: 'header-only' };
  const parts = [];
  for (let i = 1; i < frames.length; i += 1) {
    parts.push(decodeZstdFrame(buffer.subarray(frames[i].start, frames[i].end)));
  }
  const plain = Buffer.concat(parts);
  const out = [header];
  let offset = 0;
  let firstDataFrame = 0;
  while (offset < plain.length) {
    let end = Math.min(offset + BLOCK_BYTES, plain.length);
    if (end < plain.length) {
      const nl = plain.indexOf(10, end);
      end = nl === -1 ? plain.length : nl + 1;
    }
    const frame = encode(plain.subarray(offset, end));
    if (firstDataFrame === 0) firstDataFrame = frame.length;
    out.push(frame);
    offset = end;
  }
  const repacked = Buffer.concat(out);
  if (repacked.length >= buffer.length) {
    return { skip: 'no-gain', after: repacked.length, firstDataFrame, plainBytes: plain.length };
  }
  const roundTrip = Buffer.concat([decodeZstdFrame(header), plain]);
  const decodedBack = Buffer.concat([
    decodeZstdFrame(header),
    ...out.slice(1).map((frame) => decodeZstdFrame(frame)),
  ]);
  if (!roundTrip.equals(decodedBack)) return { skip: 'roundtrip-mismatch' };
  return {
    after: repacked.length,
    headerBytes: header.length,
    firstDataFrame,
    plainBytes: plain.length,
    framesIn: frames.length,
    framesOut: out.length,
  };
}

const files = [];
for await (const file of walk(ROOT)) files.push(file);
files.sort();

let before = 0;
let after = 0;
let plainTotal = 0;
let frameTotal = 0;
let gained = 0;
const ratios = [];
const skips = new Map();
const started = Date.now();
let decodeMs = 0;
let biggest = null;

for (const file of files) {
  const size = (await stat(file)).size;
  const buffer = await import('node:fs').then((fs) => fs.readFileSync(file));
  const t0 = Date.now();
  const result = repack(buffer);
  const elapsed = Date.now() - t0;
  if (result.skip !== undefined) {
    skips.set(result.skip, (skips.get(result.skip) ?? 0) + 1);
    before += size;
    after += size;
    continue;
  }
  before += size;
  after += result.after;
  plainTotal += result.plainBytes;
  frameTotal += result.framesIn;
  gained += 1;
  ratios.push(result.after / size);
  decodeMs += elapsed;
  if (biggest === null || size > biggest.size) {
    biggest = { size, ...result, file };
  }
}

ratios.sort((a, b) => a - b);
const median = ratios.length === 0 ? 0 : ratios[Math.floor(ratios.length / 2)];

const report = {
  root: ROOT,
  files: files.length,
  gained,
  skipped: Object.fromEntries(skips),
  before,
  after,
  corpusRatio: Number((after / before).toFixed(4)),
  savedBytes: before - after,
  meanGainedRatio: ratios.length === 0 ? 0 : Number((ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(4)),
  medianGainedRatio: Number(median.toFixed(4)),
  plainTotal,
  frameTotal,
  totalMs: Date.now() - started,
  biggest: biggest === null ? null : {
    file: biggest.file,
    size: biggest.size,
    after: biggest.after,
    headerBytes: biggest.headerBytes,
    firstDataFrame: biggest.firstDataFrame,
    plainBytes: biggest.plainBytes,
    framesIn: biggest.framesIn,
    framesOut: biggest.framesOut,
  },
};
console.log(JSON.stringify(report, null, 2));

// 判据（rt5-3）：没有非零退出码的断言等于没有判据。
// 样本不足不算失败（rt6-1）：新装 DSH / CI / 同事机器可能只有几份日志，
// 让「样本不够」直接 exit 1 会与「压缩率回归」混成同一种红。
const MAX_RATIO = 0.6;
const MIN_GAINED_FRACTION = 0.95;
const MIN_FILES = 100;
if (!(report.files >= MIN_FILES)) {
  console.error(`[poc-corpus] SKIP (files=${report.files} < ${MIN_FILES}：样本不足，本项记 NOT VERIFIED，不记 PASS)`);
  process.exit(0);
}
const fail = [];
if (!(report.corpusRatio <= MAX_RATIO)) fail.push(`corpusRatio ${report.corpusRatio} > ${MAX_RATIO}`);
const minGained = Math.ceil(MIN_GAINED_FRACTION * report.files);
if (!(report.gained >= minGained)) {
  fail.push(`gained ${report.gained} < ceil(${MIN_GAINED_FRACTION} * ${report.files}) = ${minGained}`);
}
if (fail.length > 0) {
  console.error(`[poc-corpus] FAIL\n- ${fail.join('\n- ')}`);
  process.exit(1);
}
console.error(`[poc-corpus] PASS (corpusRatio=${report.corpusRatio} <= ${MAX_RATIO}, gained=${report.gained}/${report.files} >= ${minGained})`);
