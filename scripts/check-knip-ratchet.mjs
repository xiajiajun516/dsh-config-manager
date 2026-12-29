#!/usr/bin/env node
/**
 * knip 死导出棘轮守卫（只许降不许增）。
 *
 * 理由：`config/knip.json` 把 `exports` / `types` 设成 warn，单独运行不会阻断 CI。
 * 本脚本沿用 `file-size-ratchet` 与 `check-layout` 同一模式：锁定当前基线，
 * 任何 PR 新增未使用的导出或导出类型都会直接非零退出；同时仍保留 knip 原有
 * 的 error 级规则（files / dependencies / devDependencies / unlisted / unresolved）。
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_UNUSED_EXPORTS = 114;
const MAX_UNUSED_TYPES = 103;

// config/knip.json 的 entry 显式包含 tests/**/*.ts 与 scripts/**/*.ts：
// 它们经目录 index.ts 消费的符号必须计入「已使用」，否则 src/sync barrel 收口会产生假 unused 告警。
// 不要把这两个 entry 当作冗余删掉（2026-12-29 起）。

const knipBin = resolve(ROOT, 'node_modules/knip/bin/knip.js');
let stdout = '';
let knipExit = 0;
try {
  stdout = execFileSync(
    process.execPath,
    [knipBin, '--config', 'config/knip.json', '--no-config-hints', '--reporter', 'json'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
  );
} catch (err) {
  knipExit = typeof err?.status === 'number' ? err.status : 1;
  stdout = typeof err?.stdout === 'string' ? err.stdout : '';
  if (!stdout.trim()) {
    console.error(`[knip-ratchet] knip 执行失败（exit ${knipExit}）：`, err?.stderr || err?.message || err);
    process.exit(knipExit || 1);
  }
}

let report;
try {
  report = JSON.parse(stdout);
} catch (err) {
  console.error('[knip-ratchet] 无法解析 knip JSON 输出：', err?.message || err);
  process.exit(1);
}

let unusedExports = 0;
let unusedTypes = 0;
let errorCount = 0;
for (const file of report.issues ?? []) {
  unusedExports += (file.exports ?? []).length;
  unusedTypes += (file.types ?? []).length;
  errorCount +=
    (file.files?.length ?? 0) +
    (file.dependencies?.length ?? 0) +
    (file.devDependencies?.length ?? 0) +
    (file.optionalPeerDependencies?.length ?? 0) +
    (file.unlisted?.length ?? 0) +
    (file.binaries?.length ?? 0) +
    (file.unresolved?.length ?? 0);
}

const problems = [];
if (knipExit !== 0 || errorCount > 0) {
  problems.push(`knip error 级问题 ${errorCount} 个（exit ${knipExit}）`);
}
if (unusedExports > MAX_UNUSED_EXPORTS) {
  problems.push(`unused exports ${unusedExports} > 基线 ${MAX_UNUSED_EXPORTS}（棘轮只许降不许增）`);
}
if (unusedTypes > MAX_UNUSED_TYPES) {
  problems.push(`unused exported types ${unusedTypes} > 基线 ${MAX_UNUSED_TYPES}（棘轮只许降不许增）`);
}

if (problems.length > 0) {
  console.error(`[knip-ratchet] FAIL: ${problems.join('；')}`);
  process.exit(1);
}

console.log(
  `[knip-ratchet] OK: unused exports ${unusedExports}/${MAX_UNUSED_EXPORTS}, unused types ${unusedTypes}/${MAX_UNUSED_TYPES}`,
);
if (unusedExports < MAX_UNUSED_EXPORTS || unusedTypes < MAX_UNUSED_TYPES) {
  console.log('[knip-ratchet] 提示：计数已低于基线，可同步下调 scripts/check-knip-ratchet.mjs 上限。');
}
