#!/usr/bin/env node
/**
 * 全库「按份分类」计数器（会话日志导出重打包，issue #45）。
 *
 * 与 `poc-corpus.mjs` 的区别：那个脚本用自带的最小实现统计聚合体积比（证明「值不值得做」），
 * 这个脚本直接调**生产模块** `src/utils/zstd-repack.ts`，回答「一份日志会走哪条分支」——
 * 也就是 `docs/evidence/sessions-import-export.md` 里引用的 `repacked=… degraded=…` 与
 * 逐 reason 直方图从哪来。两者口径不同（生产模块多两道标题窗口闸门），不能互相替代。
 *
 * 用法：node docs/plans/poc-repack-counts.mjs [sessionsRoot]
 * 输出：一行以 `[poc-repack-counts]` 开头的 key=value（数值可复现；耗时与机器负载相关）。
 * 退出码：0 = 有样本且跑完；2 = 样本目录缺失或没有日志（不是失败）。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { isNoGainReason, repackSessionLogZstd } from '../../src/utils/zstd-repack.ts';

const ROOT = process.argv[2] ?? join(homedir(), '.dsh', 'sessions');
const LOG_NAME = /^session(\.[A-Za-z0-9]+)*\.jsonl(\.zstd)?$/;

/** @type {string[]} */
const files = [];
// 读不出/读不了的子树与单份日志都要计数：静默跳过会让「全库」低报，而取证脚本
// 又必须给出一个能自证的覆盖率分母（跳过数为 0 才代表这一轮真的全覆盖）。
let skippedDirs = 0;
/** @param {string} dir */
const walk = (dir) => {
  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    skippedDirs += 1;
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && LOG_NAME.test(entry.name)) files.push(full);
  }
};

walk(ROOT);
if (files.length === 0) {
  console.error(`[poc-repack-counts] SKIP (no session logs under ${ROOT})`);
  process.exit(2);
}
files.sort();

let bytes = 0;
let plain = 0;
let repacked = 0;
let noGain = 0;
let degraded = 0;
let totalMs = 0;
/** @type {Record<string, number>} */
const reasons = {};

let readFailed = 0;
for (const file of files) {
  /** @type {Buffer} */
  let data;
  try {
    data = readFileSync(file);
  } catch {
    readFailed += 1;
    continue;
  }
  bytes += data.length;
  const startedAt = performance.now();
  const result = await repackSessionLogZstd(data);
  totalMs += performance.now() - startedAt;
  plain += result.plaintextBytes;
  if (result.reason === undefined) {
    repacked += 1;
    continue;
  }
  reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
  if (isNoGainReason(result.reason)) noGain += 1;
  else degraded += 1;
}

const shape = Object.keys(reasons)
  .sort()
  .map((key) => `${key}:${reasons[key]}`)
  .join(',');
console.error(
  [
    '[poc-repack-counts]',
    `files=${files.length}`,
    `bytes=${bytes}`,
    `plain=${plain}`,
    `repacked=${repacked}`,
    `noGain=${noGain}`,
    `degraded=${degraded}`,
    `reasons={${shape}}`,
    `totalMs=${Math.round(totalMs)}`,
    `perFileMs=${Math.round(totalMs / files.length)}`,
    `skippedDirs=${skippedDirs}`,
    `readFailed=${readFailed}`,
    `root=${ROOT}`,
  ].join(' '),
);
if (skippedDirs > 0) console.error(`[poc-repack-counts] warn: ${skippedDirs} 个子目录不可读`);
if (readFailed > 0) console.error(`[poc-repack-counts] warn: ${readFailed} 份日志读取失败`);
