// 只读实测：拿真会话日志跑一次 `repackSessionLogZstd`，把计划 §1/A5 的收益与形状结论
// 变成**可复现、带退出码**的判据（红队 RT4-4 / RT4-6 / rt5-3 要求）。
//
// 用法：
//   node docs/plans/poc-repack.mjs                        # 用缺省真样本（本机 DSH 会话库）
//   DCM_REPACK_SAMPLE=<path> node docs/plans/poc-repack.mjs
//   DSH_CM_DSH_INSTALL=<DSH 安装根> node docs/plans/poc-repack.mjs
//
// 硬约束（计划 S5）：
//   - 必须 import 真实实现 `src/utils/zstd-repack.ts`，**不许**在本脚本里再写一份
//     4 MiB/行边界/L9 的重组逻辑（否则脚本与被测对象可以一起错）；
//   - 只用异步编码路径（这里的压缩全部由模块内部完成，脚本不自己压任何字节）；
//   - 源文件 `readFileSync` 只调用一次，跑完用 `statSync` 复核，变了就判 NOT VERIFIED。
import { readFileSync, statSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  REPACK_BLOCK_BYTES,
  repackSessionLogZstd,
} from '../../src/utils/zstd-repack.ts';
import { decodeZstdFrame, scanZstdFrames } from '../../src/utils/zstd-frame.ts';
import { verifySessionLogBytes } from '../../src/utils/session/session-verify.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');

/** 缺省真样本：本机 DSH 会话库里那份 9.5 MB 的 v4 日志（可用环境变量替换）。 */
const DEFAULT_SAMPLE =
  'C:/Users/yzbtdmz1/.dsh/sessions/--D-Projects-personal-dsh-config-manager--/' +
  'session-c87e336f-32bc-4a2e-b589-52fc9a965ffe/session.v4.jsonl.zstd';
const SAMPLE = process.env['DCM_REPACK_SAMPLE'] ?? DEFAULT_SAMPLE;
const INSTALL_ANCHOR = process.env['DSH_CM_DSH_INSTALL'] ?? 'D:/Apps/DSH';

/** 输出体积上限（相对源字节）：0.60 = 计划 A5 的门槛，真样本实测 0.505。 */
const MAX_RATIO = 0.6;

const failures = [];
const unverified = [];

if (!existsSync(SAMPLE)) {
  console.error(
    `[poc-repack] SKIP (sample not found: ${SAMPLE}：本项记 NOT VERIFIED，不记 PASS)`,
  );
  process.exit(0);
}

const beforeStat = statSync(SAMPLE);
// 源文件只读一次：后面所有断言都对着这份内存字节，避免「读两次拿到两份不同内容」。
const src = readFileSync(SAMPLE);
console.log(`srcBytes=${src.length} srcMtimeMs=${beforeStat.mtimeMs.toFixed(0)} srcPath=${SAMPLE}`);

const result = await repackSessionLogZstd(src);

// 先区分「真改写」与「降级原样搬运」——降级时 ratio 恒为 1，不能拿来算收益。
if (result.reason !== undefined) {
  console.error(`[poc-repack] FAIL reason=${result.reason}（真样本被降级，重打包没有发生）`);
  process.exit(1);
}

const out = result.data;
const inFrames = scanZstdFrames(src).frames;
const outFrames = scanZstdFrames(out).frames;
if (inFrames.length === 0 || outFrames.length === 0) {
  console.error('[poc-repack] FAIL 帧扫描为空（源或输出不是合法 zstd 容器）');
  process.exit(1);
}

/** 逐帧解码后按序拼成的字节流的 sha256（等价于「解帧拼接逐字节相等」）。 */
function hashFrames(buffer, frames) {
  const hash = createHash('sha256');
  for (const frame of frames) hash.update(decodeZstdFrame(buffer.subarray(frame.start, frame.end)));
  return hash.digest('hex');
}

const inHeader = src.subarray(inFrames[0].start, inFrames[0].end);
const outHeader = out.subarray(outFrames[0].start, outFrames[0].end);
const headerEqual = inHeader.equals(outHeader);
const equal = hashFrames(src, inFrames) === hashFrames(out, outFrames);

/** 输出包内最大的单帧“解压后”字节数（计划 A5 的 F）。 */
let firstDataFrame = 0;
for (const frame of outFrames.slice(1)) {
  const plain = decodeZstdFrame(out.subarray(frame.start, frame.end)).length;
  if (plain > firstDataFrame) firstDataFrame = plain;
}

const before = src.length;
const after = out.length;
const ratio = Number((after / before).toFixed(4));
const framesOut = outFrames.length;
const plainBytes = result.plaintextBytes;

console.log(
  `before=${before} after=${after} headerEqual=${headerEqual} equal=${equal} ` +
    `framesOut=${framesOut} ratio=${ratio} firstDataFrame=${firstDataFrame}`,
);
console.log(
  `framesIn=${inFrames.length} headerFrameBytes=${result.headerFrameBytes} ` +
    `firstBlockEncodedBytes=${result.firstBlockEncodedBytes} plainBytes=${plainBytes} ` +
    `dataFrames=${result.dataFrames} blockBytes=${REPACK_BLOCK_BYTES}`,
);

if (!(after < before)) failures.push(`after ${after} 不小于 before ${before}`);
if (!(after <= Math.ceil(MAX_RATIO * before))) {
  failures.push(`after ${after} > ceil(${MAX_RATIO} * ${before}) = ${Math.ceil(MAX_RATIO * before)}`);
}
if (!(ratio <= MAX_RATIO)) failures.push(`ratio ${ratio} > ${MAX_RATIO}`);
if (!headerEqual) failures.push('首帧不是逐字节原样（headerEqual=false）');
if (!equal) failures.push('解帧明文流不相等（equal=false）');

// 形状判据：一个首帧 + 若干明文块帧；F 是最大单帧解压长度，B 是块目标。
const lowerFrames = 1 + Math.floor(plainBytes / (REPACK_BLOCK_BYTES + firstDataFrame));
const upperFrames = Math.floor(plainBytes / REPACK_BLOCK_BYTES) + 2;
if (!(framesOut >= lowerFrames && framesOut <= upperFrames)) {
  failures.push(`framesOut ${framesOut} 不在 [${lowerFrames}, ${upperFrames}]`);
}

/* ───────────────── ② 全库语料：复用已提交的 poc-corpus.mjs ───────────────── */

const corpus = spawnSync(
  process.execPath,
  [resolve(REPO_ROOT, 'docs', 'plans', 'poc-corpus.mjs')],
  { encoding: 'utf8' },
);
const corpusOut = `${corpus.stdout ?? ''}${corpus.stderr ?? ''}`;
if (corpusOut.includes('[poc-corpus] PASS')) {
  const passLine = corpusOut.split('\n').find((line) => line.includes('[poc-corpus] PASS'));
  console.log(`corpus=${(passLine ?? '').trim()}`);
} else if (corpusOut.includes('[poc-corpus] SKIP')) {
  const skipLine = corpusOut.split('\n').find((line) => line.includes('[poc-corpus] SKIP'));
  console.error(`[poc-repack] NOT VERIFIED（全库语料样本不足）: ${(skipLine ?? '').trim()}`);
} else {
  failures.push('全库语料判据未通过（poc-corpus.mjs 未输出 PASS）');
}

/* ───────── ③ DSH 真读档：同一代际下逐事件复验（拿不到锚点就 NOT VERIFIED） ───────── */

const original = await verifySessionLogBytes(src, { installAnchor: INSTALL_ANCHOR });
const repacked = await verifySessionLogBytes(out, { installAnchor: INSTALL_ANCHOR });
const generationMatches =
  original.verified === true && original.equivalentToReadPath === true;

if (!generationMatches) {
  // session-verify 没有导出 catalog 访问器，所以「代际是否匹配」只能由**同一函数跑原日志**证明：
  // 原日志 verified:true 且 equivalentToReadPath:true ⇔ header.version === catalog.currentVersion
  // === 已装 DSH 的现役格式版本。代际不符 / 锚点缺失时，重新打包的包本来就不该被判「现役可直接读」。
  unverified.push(
    `真读档（代际不符或锚点不可用）：original=${JSON.stringify(original)} repacked=${JSON.stringify(repacked)}`,
  );
} else {
  const ok =
    repacked.verified === true &&
    repacked.events === original.events &&
    repacked.equivalentToReadPath === true;
  if (!ok) {
    failures.push(
      `真读档不一致：original.events=${original.events} repacked=${JSON.stringify(repacked)}`,
    );
  } else {
    console.log(`verify=ok events=${repacked.events} equivalentToReadPath=true`);
  }
}

/* ───────────────── ④ 源文件在跑的过程中被改过 ⇒ 结论作废 ───────────────── */

const afterStat = statSync(SAMPLE);
if (afterStat.size !== beforeStat.size || afterStat.mtimeMs !== beforeStat.mtimeMs) {
  console.error(
    `[poc-repack] NOT VERIFIED (source changed while running) ` +
      `size ${beforeStat.size}→${afterStat.size} mtime ${beforeStat.mtimeMs.toFixed(0)}→${afterStat.mtimeMs.toFixed(0)}`,
  );
  process.exit(0);
}

if (failures.length > 0) {
  console.error(`[poc-repack] FAIL\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
for (const line of unverified) console.error(`[poc-repack] NOT VERIFIED ${line}`);
console.error('[poc-repack] PASS');
