/**
 * `dcm audit`（离线体检）与 `dcm audit --compare`（两份报告对比）的编排层。
 *
 * 分工（这样每一层都能单独测）：
 *  - `src/cli/audit-fs-node.ts`：`AuditFs` 的 node 实现（`readdir` + `lstat`，不跟随链接）；
 *  - `src/core/coverage-audit.ts`：体检引擎（S2 交付，**本文件只调用不改它**）；
 *  - `src/cli/audit-compare.ts`：四桶对比（纯函数，零 I/O）；
 *  - 本文件：参数解析 + 跑一遍 + 人读摘要 / `--json` / `--out` / compare 输出。
 *
 * 三条本文件自己守的纪律：
 *  ① **只读**：除 `--out`（以及 `--deep` 时它旁边的摘要侧车）之外不写任何路径 —— 不建缓存目录、
 *     不碰被体检的 home、不改报告；
 *  ② **不猜**：读不出的目录/文件如实进报告（引擎已把 `skipped/unreadable` 记成条目），
 *     `profiles/` 读不出就明说「无法识别其他档案」，绝不按「没有其他档案」处理；
 *  ③ **不 import 上层**：不 import `src/index.ts`，也不 import `./index.ts`（CLI 子模块只向下依赖）；
 *     被体检 home 的解析与 `index.ts` 的 `resolveDshHome` 同口径，照抄三行而不是反向依赖。
 *
 * 摘要为什么不进报告：`parseAuditReport()` 的 entry 白名单只有
 * `relPath/bucket/sectionId/skipCode/sizeBytes/mtimeMs/coverage/contentUnverified`（严格校验，
 * 未知字段即 `audit-invalid`），所以 `--deep` 算出的 sha256 只能落**侧车** `<out>.hashes.json`，
 * 再由 `--compare` 按同名规则读回来。没有侧车 ⇒ 对比只到「尺寸」这一档，同尺寸的进 `unknowns`。
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AUDIT_LIMITS, runCoverageAudit } from '../core/coverage-audit.ts';
import type { AuditClock, AuditFs } from '../core/coverage-audit.ts';
import { parseAuditReport } from '../schema/audit-report.ts';
import type { AuditReport } from '../schema/audit-report.ts';
import type { CoverageEntry } from '../schema/coverage-map.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { parseJsonSafe, stringifyJsonSafe } from '../utils/json.ts';
import { createNodeAuditFs } from './audit-fs-node.ts';
import { compareAuditReports } from './audit-compare.ts';
import type { AuditCompareResult, AuditHashMap } from './audit-compare.ts';

/** 报告里 home 的占位（计划 §3q.2：CLI `--json` 缺省只给占位，`--absolute` 才给绝对路径） */
export const DSH_HOME_PLACEHOLDER = '<dsh-home>';

/** `--deep` 读内容的上限（体检自己的预算在 `AUDIT_LIMITS`，这一档是**额外**的读字节预算） */
export const DEEP_LIMITS = {
  /** 最多算多少个文件的摘要 */
  maxFiles: 20_000,
  /** 最多读多少字节（按报告里的 sizeBytes 预扣，读之前就停） */
  maxBytes: 256 * 1024 * 1024,
  /** 读内容的墙钟上限 */
  maxMs: 60_000,
} as const;

/** 摘要侧车（`<out>.hashes.json`）：报告 schema 装不下 hash，这是唯一落盘位置 */
export interface AuditHashSidecar {
  kind: 'dcm-audit-hashes';
  schemaVersion: 1;
  createdAt: string;
  /** 与报告同口径：缺省占位，`--absolute` 时是绝对路径 */
  home: string;
  algorithm: 'sha256';
  /** relPath → 小写十六进制 sha256 */
  files: Record<string, string>;
  /** 触顶/读不出时如实记录，绝不把「没算」当成「算过且相同」 */
  truncation: { reason: 'files' | 'bytes' | 'ms'; reached: number } | null;
  unreadable: string[];
}

/** 命令层要的参数（不用 `CliOptions` 是为了不 import `./index.ts`；字段全部可选以便结构兼容） */
export interface AuditRunOptions {
  readonly json?: boolean;
  readonly out?: string;
  readonly compare?: readonly [string, string];
  readonly deep?: boolean;
  readonly absolute?: boolean;
  readonly profile?: string;
  readonly home?: string;
  readonly positionals?: readonly string[];
}

/** 与 `src/cli/index.ts` 的 `CliIo` 同形（结构化匹配，不互相 import） */
export interface AuditIo {
  log: (line: string) => void;
  error: (line: string) => void;
}

/** 解析产物：字段与 `CliOptions` 同名同型，便于 `parseCli` 直接返回 */
export interface AuditParsedOptions {
  /** `--help` 与其它命令同口径：交回 `help` 路由并由 `helpTopic` 指向本命令 */
  command: 'audit' | 'help';
  helpTopic?: string;
  json: boolean;
  out?: string;
  compare?: readonly [string, string];
  deep?: boolean;
  absolute?: boolean;
  profile: string;
  home?: string;
  dryRun: boolean;
  yes: boolean;
  list: boolean;
  wipeConfig: boolean;
  positionals: string[];
}

export type AuditParseResult = { ok: true; options: AuditParsedOptions } | { ok: false; error: string };

function missingValue(flag: string): AuditParseResult {
  return { ok: false, error: `参数 ${flag} 缺少值 / missing value for ${flag}` };
}

function notAllowed(command: string, flag: string): AuditParseResult {
  return { ok: false, error: `${command} 子命令不支持参数 / flag not allowed here: ${flag}` };
}

/**
 * 解析 `dcm audit` 的参数（纯函数）。
 *
 * `isFlagAllowed` 由调用方从 `FLAG_ALLOWED_COMMANDS` 派生 —— 注册进白名单才认，
 * 让「flags 必须进白名单」这条仓库硬规则在 audit 这条独立解析路径上同样生效
 * （通用循环在 `parseCli` 里，audit 走自己的解析器就必须自己再问一遍白名单）。
 */
export function parseCliAudit(
  argv: readonly string[],
  isFlagAllowed: (flag: string) => boolean,
): AuditParseResult {
  const options: AuditParsedOptions = {
    command: 'audit', json: false, profile: 'web', dryRun: false,
    yes: false, list: false, wipeConfig: false, positionals: [],
  };
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i += 1) {
    const raw = rest[i]!;
    if (raw === '--help' || raw === '-h') {
      return { ok: true, options: { ...options, command: 'help', helpTopic: 'audit' } };
    }
    const eq = raw.startsWith('-') ? raw.indexOf('=') : -1;
    const flag = eq > 0 ? raw.slice(0, eq) : raw;
    const inline = eq > 0 ? raw.slice(eq + 1) : undefined;
    if (!flag.startsWith('-')) {
      return { ok: false, error: `未知参数 / unknown flag: ${raw}（--compare 需要两个文件：--compare <a.json> <b.json>）` };
    }
    if (flag === '--compare') {
      if (inline !== undefined) {
        return { ok: false, error: '参数 --compare 需要两个文件 / --compare takes two paths: --compare <a.json> <b.json>' };
      }
      if (!isFlagAllowed('--compare')) return notAllowed('audit', '--compare');
      const left = rest[i + 1];
      const right = rest[i + 2];
      if (left === undefined || left === '' || left.startsWith('-')
        || right === undefined || right === '' || right.startsWith('-')) {
        return { ok: false, error: '参数 --compare 需要两个文件 / --compare takes two paths: --compare <a.json> <b.json>' };
      }
      options.compare = [left, right];
      i += 2;
      continue;
    }
    if (flag === '--json') {
      options.json = true;
      continue;
    }
    if (flag === '--deep') {
      if (!isFlagAllowed('--deep')) return notAllowed('audit', '--deep');
      options.deep = true;
      continue;
    }
    if (flag === '--absolute') {
      if (!isFlagAllowed('--absolute')) return notAllowed('audit', '--absolute');
      options.absolute = true;
      continue;
    }
    if (flag === '--out' || flag === '--home' || flag === '--profile') {
      if (!isFlagAllowed(flag)) return notAllowed('audit', flag);
      const value = inline ?? rest[i + 1];
      if (value === undefined || value === '' || (inline === undefined && value.startsWith('-'))) return missingValue(flag);
      if (flag === '--out') options.out = value;
      else if (flag === '--home') options.home = value;
      else options.profile = value;
      if (inline === undefined) i += 1;
      continue;
    }
    return { ok: false, error: `未知参数 / unknown flag: ${raw}` };
  }
  if (options.compare !== undefined) {
    if (options.out !== undefined || options.deep === true || options.absolute === true) {
      return { ok: false, error: '--compare 只读两份 JSON，不接受 --out / --deep / --absolute / --compare reads reports only' };
    }
  }
  return { ok: true, options };
}

/* ------------------------------------------------------------------ 主入口 */

/** 与 `index.ts` 的 `resolveDshHome` 同口径（`--home` → `$DSH_HOME` → `~/.dsh`），照抄以免反向依赖 */
function resolveAuditedHome(override: string | undefined, env: Record<string, string | undefined>): string {
  const explicit = override?.trim();
  if (explicit !== undefined && explicit !== '') return path.resolve(explicit);
  const fromEnv = env.DSH_HOME?.trim();
  if (fromEnv !== undefined && fromEnv !== '') return path.resolve(fromEnv);
  return path.join(os.homedir(), '.dsh');
}

function homeLabel(home: string, absolute: boolean): string {
  return absolute ? home : DSH_HOME_PLACEHOLDER;
}

/** 报告里的 home 折成占位（`--absolute` 时原样返回）—— 只改 home 一个字段，其余逐字保留 */
function presentReport(report: AuditReport, absolute: boolean): AuditReport {
  if (absolute) return report;
  return { ...report, home: DSH_HOME_PLACEHOLDER };
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

/**
 * 跑一条 audit 命令，返回进程退出码。
 *
 * 退出码（计划 S6）：`0` 成功（有缺口也算成功）/ `1` 用法或 I/O 错误 / `2` 报告（或摘要侧车）解析失败。
 */
export async function runAuditCommand(
  options: AuditRunOptions,
  io: AuditIo,
  env: Record<string, string | undefined> = process.env,
): Promise<number> {
  if (options.compare !== undefined) {
    return runCompare(options, io);
  }
  return runAudit(options, io, env);
}

/* ------------------------------------------------------------------ compare */

async function readTextFile(target: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    return { ok: true, text: await fsp.readFile(target, 'utf8') };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN';
    return { ok: false, error: `读不到 ${target}（${code}）/ cannot read ${target}` };
  }
}

function sidecarPathFor(reportPath: string): string {
  return `${reportPath}.hashes.json`;
}

function parseSidecar(text: string): { ok: true; sidecar: AuditHashSidecar } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = parseJsonSafe(text);
  } catch {
    return { ok: false, error: '摘要侧车不是合法 JSON' };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '摘要侧车不是对象' };
  const body = raw as Record<string, unknown>;
  if (body.kind !== 'dcm-audit-hashes' || body.schemaVersion !== 1 || body.algorithm !== 'sha256') {
    return { ok: false, error: '摘要侧车形状不对（需要 kind=dcm-audit-hashes / schemaVersion=1 / algorithm=sha256）' };
  }
  if (body.files === null || typeof body.files !== 'object' || Array.isArray(body.files)) {
    return { ok: false, error: '摘要侧车缺 files' };
  }
  const files: Record<string, string> = {};
  for (const [relPath, hash] of Object.entries(body.files as Record<string, unknown>)) {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/u.test(hash.trim().toLowerCase())) {
      return { ok: false, error: `摘要侧车里 ${relPath} 的 sha256 不合法` };
    }
    files[relPath] = hash.trim().toLowerCase();
  }
  const truncation = body.truncation ?? null;
  const sidecar: AuditHashSidecar = {
    kind: 'dcm-audit-hashes',
    schemaVersion: 1,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : '',
    home: typeof body.home === 'string' ? body.home : DSH_HOME_PLACEHOLDER,
    algorithm: 'sha256',
    files,
    truncation: truncation === null || typeof truncation !== 'object'
      ? null
      : {
        reason: (truncation as AuditHashSidecar['truncation'] extends null ? never : { reason: 'files' | 'bytes' | 'ms' }).reason,
        reached: Number((truncation as { reached?: unknown }).reached ?? 0),
      },
    unreadable: Array.isArray(body.unreadable)
      ? (body.unreadable as unknown[]).filter((item): item is string => typeof item === 'string')
      : [],
  };
  return { ok: true, sidecar };
}

interface LoadedSide {
  report: AuditReport;
  hashes: AuditHashMap | undefined;
  sidecar: AuditHashSidecar | undefined;
}

async function loadSide(target: string): Promise<{ ok: true; side: LoadedSide } | { ok: false; code: 1 | 2; error: string }> {
  const text = await readTextFile(target);
  if (!text.ok) return { ok: false, code: 1, error: text.error };
  const parsed = parseAuditReport(text.text);
  if (!parsed.ok) {
    return { ok: false, code: 2, error: `${target} 不是合法的体检报告（${parsed.code}）/ not a valid audit report` };
  }
  const sidecarText = await readTextFile(sidecarPathFor(target));
  if (!sidecarText.ok) {
    // 侧车不存在是正常情况（没跑过 --deep）；读不出别的错误也按「没有摘要」处理，但要说出来。
    if (!sidecarText.error.includes('ENOENT')) {
      return { ok: false, code: 1, error: sidecarText.error };
    }
    return { ok: true, side: { report: parsed.report, hashes: undefined, sidecar: undefined } };
  }
  const sidecar = parseSidecar(sidecarText.text);
  if (!sidecar.ok) {
    return { ok: false, code: 2, error: `${sidecarPathFor(target)} 解析失败：${sidecar.error}` };
  }
  return { ok: true, side: { report: parsed.report, hashes: sidecar.sidecar.files, sidecar: sidecar.sidecar } };
}

function describeReason(reason: AuditCompareResult['changed'][number]['reasons'][number]): string {
  switch (reason) {
    case 'bucket': return 'bucket 变了';
    case 'section': return '分区归属变了';
    case 'skip': return '跳过原因变了';
    case 'coverage': return '覆盖档位变了（full/partial）';
    case 'size': return '尺寸变了';
    case 'content': return 'sha256 不同（内容变了）';
    default: return String(reason);
  }
}

async function runCompare(options: AuditRunOptions, io: AuditIo): Promise<number> {
  const [leftPath, rightPath] = options.compare as readonly [string, string];
  const left = await loadSide(leftPath);
  if (!left.ok) {
    io.error(`错误：${left.error}`);
    return left.code;
  }
  const right = await loadSide(rightPath);
  if (!right.ok) {
    io.error(`错误：${right.error}`);
    return right.code;
  }
  const result = compareAuditReports(left.side.report, right.side.report, {
    leftHashes: left.side.hashes,
    rightHashes: right.side.hashes,
  });
  if (options.json === true) {
    io.log(stringifyJsonSafe({
      left: { path: leftPath, createdAt: left.side.report.createdAt, home: left.side.report.home, entries: left.side.report.totals.entries, hashes: result.hashes.left },
      right: { path: rightPath, createdAt: right.side.report.createdAt, home: right.side.report.home, entries: right.side.report.totals.entries, hashes: result.hashes.right },
      counts: result.counts,
      added: result.added,
      removed: result.removed,
      changed: result.changed,
      unchanged: result.unchanged,
      unknowns: result.unknowns,
    }, { space: 2 }));
    return 0;
  }
  io.log(`对比：${leftPath}（${left.side.report.createdAt}，条目 ${left.side.report.totals.entries}）`
    + ` ↔ ${rightPath}（${right.side.report.createdAt}，条目 ${right.side.report.totals.entries}）`);
  io.log(`摘要可用：左 ${result.hashes.left} 条 / 右 ${result.hashes.right} 条`
    + (result.hashes.left === 0 || result.hashes.right === 0
      ? '（没有 <报告>.hashes.json ⇒ 同尺寸条目只能进「未知」，不能判内容）'
      : '（内容可判）'));
  io.log(`added ${result.counts.added} · removed ${result.counts.removed} · changed ${result.counts.changed}`
    + ` · unchanged ${result.counts.unchanged} · 未知 ${result.counts.unknown}`);
  if (result.added.length > 0) {
    io.log('');
    io.log('+ added（右有左无）');
    for (const row of result.added) io.log(`  + ${row.relPath}${row.sizeBytes === undefined ? '' : `  ${formatBytes(row.sizeBytes)}`}`);
  }
  if (result.removed.length > 0) {
    io.log('');
    io.log('- removed（左有右无）');
    for (const row of result.removed) io.log(`  - ${row.relPath}${row.sizeBytes === undefined ? '' : `  ${formatBytes(row.sizeBytes)}`}`);
  }
  if (result.changed.length > 0) {
    io.log('');
    io.log('~ changed（可证差异）');
    for (const row of result.changed) {
      const detail = row.reasons.map(describeReason).join('；');
      const size = row.left.sizeBytes === undefined || row.right.sizeBytes === undefined
        ? ''
        : `  ${formatBytes(row.left.sizeBytes)} → ${formatBytes(row.right.sizeBytes)}`;
      io.log(`  ~ ${row.relPath}  [${detail}]${size}`);
    }
  }
  if (result.unknowns.length > 0) {
    io.log('');
    io.log('! 未知（判不了内容，不冒充 changed）');
    for (const row of result.unknowns) io.log(`  ! ${row.relPath}  ${row.note}`);
  }
  if (result.counts.added + result.counts.removed + result.counts.changed === 0) {
    io.log('');
    io.log('结论：没有可证差异' + (result.counts.unknown > 0 ? `（但 ${result.counts.unknown} 条内容判不了，见上）` : ''));
  }
  return 0;
}

/* ------------------------------------------------------------------ audit */

/** 从 `profiles/` 目录读出「其他档案」名单；读不出就返回 `null`（调用方必须如实告警，不当空处理） */
async function readOtherProfiles(home: string, current: string): Promise<{ ok: true; names: string[] } | { ok: false; error: string }> {
  try {
    const entries = await fsp.readdir(path.join(home, 'profiles'), { withFileTypes: true });
    const names = entries
      .filter((entry) => entry.isDirectory() && entry.name !== current)
      .map((entry) => entry.name)
      .sort();
    return { ok: true, names };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN';
    if (code === 'ENOENT') return { ok: true, names: [] };
    return { ok: false, error: `${code}（无法识别其他档案，本次不跳过任何 profiles/ 子目录）` };
  }
}

interface DeepOutcome {
  sidecar: AuditHashSidecar;
  /** 因为触顶没算的文件数（报告里没人替我们记，摘要行要说出来） */
  skippedForBudget: number;
}

/** 给有尺寸的文件条目算 sha256（唯一读字节的地方；触顶/读不出都如实记录） */
async function computeDeepHashes(
  report: AuditReport,
  home: string,
  absolute: boolean,
): Promise<DeepOutcome> {
  const files: Record<string, string> = {};
  const unreadable: string[] = [];
  const startedAt = Date.now();
  let truncation: AuditHashSidecar['truncation'] = null;
  let bytesRead = 0;
  let hashed = 0;
  let skippedForBudget = 0;
  for (const entry of report.entries) {
    // 判据是「有尺寸」而不是 bucket：未归属分区的真实文件同样需要内容判定力
    if (entry.sizeBytes === undefined) continue; // 目录 / 结构行：没有内容可算
    if (hashed >= DEEP_LIMITS.maxFiles) {
      truncation = { reason: 'files', reached: hashed };
      skippedForBudget += 1;
      continue;
    }
    if (bytesRead + entry.sizeBytes > DEEP_LIMITS.maxBytes) {
      truncation = { reason: 'bytes', reached: bytesRead };
      skippedForBudget += 1;
      continue;
    }
    if (Date.now() - startedAt > DEEP_LIMITS.maxMs) {
      truncation = { reason: 'ms', reached: Date.now() - startedAt };
      skippedForBudget += 1;
      continue;
    }
    const abs = path.join(home, ...entry.relPath.split('/'));
    try {
      const bytes = await fsp.readFile(abs);
      files[entry.relPath] = sha256Hex(bytes);
      bytesRead += bytes.byteLength;
      hashed += 1;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN';
      unreadable.push(`${entry.relPath}（${code}）`);
    }
  }
  return {
    sidecar: {
      kind: 'dcm-audit-hashes',
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      home: homeLabel(home, absolute),
      algorithm: 'sha256',
      files,
      truncation,
      unreadable,
    },
    skippedForBudget,
  };
}

function countBy<T extends string>(items: readonly T[]): Array<{ key: T; count: number }> {
  const map = new Map<T, number>();
  for (const item of items) map.set(item, (map.get(item) ?? 0) + 1);
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => (b.count - a.count) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

function summarizeSections(report: AuditReport): string[] {
  const bySection = new Map<string, { files: number; partial: number }>();
  for (const entry of report.entries) {
    const sectionId = entry.sectionId;
    if (sectionId === undefined) continue;
    const bucket = bySection.get(sectionId) ?? { files: 0, partial: 0 };
    if (entry.sizeBytes !== undefined) bucket.files += 1;
    if (entry.coverage === 'partial') bucket.partial += 1;
    bySection.set(sectionId, bucket);
  }
  return [...bySection.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([sectionId, stat]) => `${sectionId} ${stat.files} 个文件${stat.partial > 0 ? `（${stat.partial} 条 partial）` : ''}`);
}

/** 报告里的未读条目 / 链接 / 预算缺口，逐类点名（只列前几条路径，避免刷屏） */
function deepDiveLines(report: AuditReport): string[] {
  const lines: string[] = [];
  const unreadable = report.entries.filter((entry) => entry.skipCode === 'unreadable').map((entry) => entry.relPath);
  if (unreadable.length > 0) {
    lines.push(`读不出 ${unreadable.length} 条：${unreadable.slice(0, 5).join('、')}${unreadable.length > 5 ? ' …' : ''}`);
  }
  const symlinks = report.entries.filter((entry) => entry.skipCode === 'symlink').length;
  if (symlinks > 0) lines.push(`符号链接/junction ${symlinks} 条（不跟随、不进入）`);
  const partialRows = report.entries.filter((entry) => entry.coverage === 'partial').length;
  if (partialRows > 0) lines.push(`partial 覆盖 ${partialRows} 条（共享载体/provider 段，归属只能到分区级）`);
  return lines;
}

async function runAudit(options: AuditRunOptions, io: AuditIo, env: Record<string, string | undefined>): Promise<number> {
  const home = resolveAuditedHome(options.home, env);
  const profile = options.profile !== undefined && options.profile !== '' ? options.profile : 'web';
  const absolute = options.absolute === true;

  const fs: AuditFs = createNodeAuditFs(home);
  const clock: AuditClock = { now: () => Date.now() };
  const others = await readOtherProfiles(home, profile);
  const otherProfiles = others.ok ? others.names : [];
  if (!others.ok) io.error(`警告：读不到 ${path.join(home, 'profiles')}（${others.error}）`);

  let report: AuditReport;
  try {
    report = await runCoverageAudit(fs, clock, AUDIT_LIMITS, {
      otherProfiles,
      // 会话内容一律不扫：S6 的口径是「结构体检」，--deep 也只读非会话文件（计划 §3h）。
      includeSessions: false,
      homeDir: home,
      profile,
      // CLI 是一次性进程：跨进程缓存没有意义，还会让别人以为「只读」跑了写。
      cache: null,
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN';
    io.error(`错误：体检根目录读不到（${code}）${home} / cannot read audit root`);
    io.error(`提示：确认 --home 指向 DSH home（含 settings.yaml 的目录），或先建好它。`);
    return 1;
  }

  let deep: DeepOutcome | undefined;
  if (options.deep === true) deep = await computeDeepHashes(report, home, absolute);
  if (deep !== undefined && options.out === undefined) {
    // 摘要没有出口 = 能力被降级，必须说出来（报告 schema 装不下 hash，只有侧车能带走它）
    io.error('提示：--deep 的摘要只在 --out 时落侧车；本次没有出口，所以对比时不会有内容判定力。');
  }

  const presented = presentReport(report, absolute);
  const reportText = stringifyJsonSafe(presented, { space: 2 });

  if (options.out !== undefined) {
    try {
      await fsp.mkdir(path.dirname(path.resolve(options.out)), { recursive: true });
      await fsp.writeFile(options.out, reportText, 'utf8');
      if (deep !== undefined) {
        await fsp.writeFile(sidecarPathFor(options.out), stringifyJsonSafe(deep.sidecar, { space: 2 }), 'utf8');
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? 'EUNKNOWN';
      io.error(`错误：写不了 ${options.out}（${code}）/ cannot write ${options.out}`);
      return 1;
    }
    if (options.json !== true) {
      io.log(`已写入 ${options.out}${deep === undefined ? '' : ` + ${sidecarPathFor(options.out)}`}`);
    }
  }

  if (options.json === true) {
    // --json 的输出永远是「一份可被 parseAuditReport 通过的完整报告」：摘要另走侧车。
    io.log(reportText);
    return 0;
  }

  io.log(`dcm audit — ${homeLabel(home, absolute)}${absolute ? '' : `（${home}）`} · profile ${profile}`);
  io.log(`报告时间 ${report.createdAt} · 条目 ${report.totals.entries} · ${formatBytes(report.totals.bytes)}`
    + ` · ${report.partial ? `partial（${report.partialReason ?? 'budget'}：未扫 ${report.totals.unscanned.length} 项）` : '完整扫描'}`);
  io.log(`覆盖 covered ${report.buckets.covered} · 跳过 skipped ${report.buckets.skipped}`
    + ` · 未知 unknown ${report.buckets.unknown} · 动态 dynamic ${report.buckets.dynamic}`);
  const skips = countBy(report.entries.filter((entry) => entry.bucket === 'skipped').map((entry: CoverageEntry) => entry.skipCode ?? 'other'));
  if (skips.length > 0) {
    io.log(`跳过原因：${skips.map((item) => `${item.key} ${item.count}`).join(' · ')}`);
  }
  const sections = summarizeSections(report);
  if (sections.length > 0) io.log(`分区：${sections.join(' · ')}`);
  const warnings = deepDiveLines(report);
  warnings.push('sessions 未纳入（结构体检不读会话；--deep 也不读）');
  if (!others.ok) warnings.push('其他档案未识别（profiles/ 读不到）');
  if (report.partial) warnings.push(`预算触顶：未扫 ${report.totals.unscanned.slice(0, 5).join('、')}${report.totals.unscanned.length > 5 ? ' …' : ''}`);
  if (deep !== undefined) {
    const hashed = Object.keys(deep.sidecar.files).length;
    warnings.push(`--deep 已算摘要 ${hashed} 条${deep.sidecar.truncation === null ? '' : `（触顶 ${deep.sidecar.truncation.reason}，${deep.skippedForBudget} 条没算）`}`
      + (deep.sidecar.unreadable.length > 0 ? `；读不出 ${deep.sidecar.unreadable.length} 条` : ''));
  }
  io.log(`告警：${warnings.join(' · ')}`);
  if (options.out === undefined) {
    io.log('提示：报告只在内存里。要给别人比对就加 --out <path>（--deep 时连摘要侧车一起写）。');
  }
  return 0;
}
