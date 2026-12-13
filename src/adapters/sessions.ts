/**
 * sessions 分区 adapter（默认关，设计 §3.3/§15）：
 * 数据源 = ~/.dsh/sessions/<projectKey>/<sessionId>/…（zstd jsonl，含敏感信息）。
 * defaultIncluded=false：Quick Export 不包含，用户显式勾选才导出（v1 文件级复制）。
 * 研究报告 §4.9：DSH 无会话批量导出 API，逐会话文件复制是唯一通道。
 *
 * issue #39 Feature 1：支持按数量筛选（`ExportOptions.sessions.limit`），挑选规则与排序在
 * core/session-select.ts（单位 = 会话目录、文件名判据不写死、按日志最新 mtime 倒序）。
 */
import { FileCollectionAdapter } from './file-collection.ts';
import { listFilesDetailed } from './link-report.ts';
import { msgOf } from '../core/messages.ts';
// t6：注册 adapters 域追加目录（本模块只消费注入的 msg，故只引它的注册副作用）。
import './messages.ts';
import { groupSessionUnits, isSessionLogFileName, normalizeSessionLimit, pickLatestSessionUnits, sessionIdKey } from '../core/session-select.ts';
import { projectKeyOf } from '../core/session-meta.ts';
import { applyPathMapping } from '../core/path-mapping.ts';
import { toNativePath } from '../utils/paths.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { stat } from 'node:fs/promises';
import { readLogHeaderFromBytes, readLogHeaderFromFile, readSessionLogShapeFromBytes, type SessionLogHeader } from '../utils/session-log.ts';
import { isNoGainReason, repackSessionLogZstd, type RepackReason } from '../utils/zstd-repack.ts';
import { aggregateSessionRows, compareEventStreamsStreamingAsync, type EventStreamDiff } from '../core/session-compare.ts';
import {
  CanonicalLineSplitter, iterateCanonicalLines, iterateCanonicalLinesFromFile, iterateLogText, iterateLogTextFromFile,
  scanLog, scanLogFromFile, SessionLogDecodeError,
} from '../core/session-stream.ts';
import { ZSTD_MAGIC, decodeZstdFrame, scanZstdFrames, zstdAvailable } from '../utils/zstd-frame.ts';
import { AttachmentIdScanner } from '../utils/attachment-refs.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 同步迭代器 → 异步迭代器（比对统一走异步版；内存路径不复制数据）。 */
async function* asAsyncLines(lines: Iterable<string>): AsyncGenerator<string> {
  yield* lines;
}
import type {
  ApplyResult, ExportOptions, ExportSection, HostContext, ImportContext, PlanItem,
  SessionCompareRow, SessionCompareSummary,
} from '../core/types.ts';
import type { FileEntry, FilesSection } from '../schema/types.ts';
import { toPosixRel } from './units.ts';
import { sessionUnitIdOf } from './session-units.ts';

/** 逐批并发 stat 的批大小：会话树可能有上千个日志文件，一次性开满 Promise 会打爆 libuv 线程池 */
const MTIME_BATCH = 16;

/**
 * 「本次导入真正写入了几个会话文件」的计数（T2）。
 *
 * 为什么用 WeakMap<ImportContext, number> 而不是适配器实例字段：宿主**每个插件进程只
 * createAdapters 一次**（makeImporter() 复用同一批适配器实例），实例字段会跨导入累积 ——
 * 第二次导入即使一个会话都没勾，也会因为「上次写过」而提示「需重启 DSH」。
 * ImportContext 是**每次导入新建**的，用它当键天然按导入隔离；WeakMap 不阻止回收，
 * 请求结束后计数随之消失（不会把会话内容或路径长期留在内存里）。
 */
const writtenSessionFiles = new WeakMap<ImportContext, number>();

/**
 * 本次导入**真正写过的会话单元**（`<项目键>/<会话目录>`，与 `unitIdOf` 同一口径）。
 *
 * 为什么需要它（ui-F1）：`finalizeApply` 拿到的是**整份分区载荷**，而用户可以在确认页
 * 逐条取消勾选（`buildSelectedPlan` 只裁 `plan.items`，载荷不受影响）。按载荷做归位判定时，
 * 「用户取消勾选、盘上根本没有」的会话会以 `relocateDir → unavailable` 收场，被记成**硬失败**
 * → `anyFailed` → 在 `rollbackOnError=true`（向导默认、同步通道恒 true）下**整笔导入回滚**。
 * 与 `writtenSessionFiles` 同样以 ImportContext 为键：宿主每个进程只建一次 adapters。 */
const writtenSessionUnits = new WeakMap<ImportContext, Set<string>>();

/**
 * 本次导入中实际改写首帧/归位目录后的会话单元最终 projectKey（`<源 projectKey>/<会话目录>` → `<目标 projectKey>`）。
 *
 * 为什么需要它：PathMapper 只改写 workspaces[].path，不改写 sessions.files[].relativePath；
 * 跨路径映射或位置护栏归位后，`WorkspacesAdapter.finalizeImport` 若仍拿目标机 `projectKeyOf(rec.path)`
 * 去查未改写的 `bundledSessionDirs(sessions)` 必然查空，导致未在源机 sessionIds 里的会话漏登记、
 * 且包内会话登记失败被误归类成包外会话。按 ImportContext 隔离，与 writtenSessionUnits 同生命周期。
 */
const relocatedSessionProjectKeys = new WeakMap<ImportContext, Map<string, string>>();

function recordRelocatedProjectKey(ctx: ImportContext, unit: string, projectKey: string): void {
  let map = relocatedSessionProjectKeys.get(ctx);
  if (map === undefined) {
    map = new Map<string, string>();
    relocatedSessionProjectKeys.set(ctx, map);
  }
  map.set(unit, projectKey);
}

/** 读取本次导入中已改写/归位会话单元的最终 projectKey 映射（供 workspaces.finalizeImport 对齐归属）。 */
export function resolvedSessionProjectKeys(ctx: ImportContext): ReadonlyMap<string, string> | undefined {
  return relocatedSessionProjectKeys.get(ctx);
}

/** 比对预算：条数 + 总字节（体检是分析阶段的附加只读动作，不许把导入前分析拖成分钟级）。 */
const COMPARE_MAX_UNITS = 200;
const COMPARE_MAX_BYTES = 64 * 1024 * 1024;

/**
 * 撕裂尾重试：导出瞬间那次追加通常几十毫秒就收尾（120 + 240 + 360 ms 三轮）。
 * 重试后仍撕裂才把该会话整单元剔除 —— 宁可本次少带一个会话，也不把残帧搬给另一台机器。
 */
const TORN_TAIL_RETRIES = 3;
const TORN_TAIL_RETRY_DELAY_MS = 120;

/**
 * 单条会话日志的扫描摘要（形状 = `ImportContext.sharedLogScan` 的值）。
 *
 * 为什么只留这一份形状：事件条数与附件 id 是**两个消费者都要、且与日志长度无关**的全部事实。
 * 摘要之外不留行数组、不留明文 —— 任何一份中间产物都会跟 2 GiB 日志同量级。
 */
interface LogScanSummary {
  events: number;
  attachmentIds: Set<string>;
}

/** 扫描累加器：摘要 + 「这条日志解不出」标记（= 整条作废，与 `scanLog` 的 catch 同义）。 */
interface LogScanTally extends LogScanSummary {
  decodeFailed: boolean;
}

/** 日志来源：旁路落盘的文件（>64 MiB 走这条）或内存里的字节。 */
type LogScanSource = { bytes: Uint8Array } | { path: string };

/**
 * `ImportContext.sharedLogScan` 与 `compareSessions` 之间的桥。
 *
 * 为什么需要桥：`compareSessions` 的签名是适配器契约里的 `(ctx: HostContext, data, external)`，
 * 手里没有 ImportContext，写不进 `ctx.sharedLogScan`。两者拿到的 `sessions` 分区对象是同一份
 * （analyzer 从同一张 `sections` 里取），所以拿分区对象当弱键：不跨导入串味，也不阻止回收。
 *
 * 桥要支撑两种调用顺序（analyzer 把比对排在适配器循环之前，实验/宿主也可能反过来）：
 * 谁先来谁建表，后到的复用同一张 —— 见 `sharedScanFor`。
 */
const sharedScanBySection = new WeakMap<object, Map<string, LogScanSummary>>();

/** 取该 sessions 分区对象对应的共享摘要表（没有就建）：`compareSessions` 与 `analyzeImport` 共用。 */
function sharedScanFor(section: object): Map<string, LogScanSummary> {
  const existing = sharedScanBySection.get(section);
  if (existing !== undefined) return existing;
  const created = new Map<string, LogScanSummary>();
  sharedScanBySection.set(section, created);
  return created;
}

/**
 * 一趟解码、两个消费者：产出规范事件行（交给比对），同时把事件条数与附件 id 记进 `tally`。
 *
 * 为什么能合并：`scanLog` 与 `iterateCanonicalLines*` 的差别只是「要不要把行交出去」——
 * 解码、切行、规范化用的是同一份实现。先扫一遍再比对一遍，等于把同一份 zstd 明文
 * 与同一批规范化行算两次（实测那条链 20.71 s，zstd 本身只占 2.0 s）。
 *
 * 两条与旧实现严格对齐的口径：
 *  - 附件扫描喂的是**原始文本片段**（`scanner.push(piece)`），不是规范化后的行：规范化会
 *    重排 JSON 键，`"attachmentId":"sha256:…"` 的邻接关系随之改变，喂规范行会漂移命中；
 *  - 空行丢弃、残行补一条，事件计数与 `scanLog` 逐条相同（`push().length` + `flush()`）。
 *
 * 只把**解码**失败标成 `decodeFailed`：`canonicalEventLine` 对解析不了的行回落原文、绝不抛，
 * 所以这里抛出来的一定是容器问题（缺 zstd 能力 / 帧损坏），调用方据此区分「包内日志坏了」
 * 与「本机日志读不出」。
 */
async function* scannedCanonicalLines(source: LogScanSource, tally: LogScanTally): AsyncGenerator<string> {
  const splitter = new CanonicalLineSplitter();
  const scanner = new AttachmentIdScanner();
  const pieces = 'path' in source
    ? iterateLogTextFromFile(source.path)
    : asAsyncLines(iterateLogText(source.bytes));
  try {
    for await (const piece of pieces) {
      scanner.push(piece);
      const lines = splitter.push(piece);
      if (lines.length === 0) continue;
      tally.events += lines.length;
      yield* lines;
    }
    const rest = splitter.flush();
    if (rest !== null) {
      tally.events += 1;
      yield rest;
    }
  } catch (error) {
    tally.decodeFailed = true;
    throw error;
  }
  // 只在**迭代正常跑完**之后收附件 id：半途抛出的那一趟不完整，不能当成「零引用」。
  for (const id of scanner.result()) tally.attachmentIds.add(id);
}

/** 只要摘要、不要行内容：把迭代器推到底（结构丢弃，不物化明文）。 */
async function drainScan(lines: AsyncIterable<string>): Promise<void> {
  for await (const line of lines) void line;
}

/* ---------------- 摘要扫描的字节通路（T5-B） ----------------
 *
 * 实测（同一个 493 MB 包、453 份会话日志、183.6 MB 压缩 → 1 146 MB 明文）：
 * 纯 zstd 解压 **3.3 s**，但把解压结果 `toString('utf8')` 造出字符串要 **7.0 s** —— 明文一大半的
 * 时间只是「为了两个数字去造 1 亿字符的字符串」。摘要只需要两个判据：
 *
 *   1. 这一行 trim 之后是不是空的（= 事件条数）；
 *   2. 这份日志引用了哪些 attachmentId。
 *
 * 两者都能直接在 UTF-8 字节上判：行判据用「ASCII 空白 + Unicode 空白序列表」的字节比较；id
 * 判据先用 `"attachmentId"` 这个纯 ASCII 锚做字节预筛（合法 id 必然由该锚引导，见
 * `src/utils/attachment-refs.ts:23`），只有命中处才把 ±窗口解成字符串交给同一个
 * `AttachmentIdScanner`（判据正则一字未改，所以 id 集合逐项相同）。
 */

/** id 锚的 ASCII 字面量（`ATTACHMENT_ID_ANCHOR` 的前缀；`\s*` 只出现在锚之后）。 */
const ATTACHMENT_ID_NEEDLE = Buffer.from('"attachmentId"', 'latin1');
/** 命中点前后各取多少字节：锚之后到 id 结束约 90 字节，锚之前留出同一对象的字段。 */
const ATTACHMENT_ID_WINDOW_BEFORE = 1024;
const ATTACHMENT_ID_WINDOW_AFTER = 2048;

/**
 * 在 `at` 处开始的一个「空白单位」有多少字节；不是空白返回 0。
 *
 * 空白集 = `String.prototype.trim` 的那一套：ASCII 的 TAB/LF/VT/FF/CR/SP（LF 另行当行分隔符由
 * 调用方处理）以及 U+00A0 / U+1680 / U+2000–U+200A / U+2028 / U+2029 / U+202F / U+205F /
 * U+3000 / U+FEFF。只列真实存在的这三种长度（多字节空白最长 3 字节）。
 */
function whitespaceBytesAt(bytes: Uint8Array, at: number): number {
  const byte = bytes[at] as number;
  if (byte === 0x09 || byte === 0x0b || byte === 0x0c || byte === 0x0d || byte === 0x20) return 1;
  const second = at + 1 < bytes.length ? (bytes[at + 1] as number) : -1;
  const third = at + 2 < bytes.length ? (bytes[at + 2] as number) : -1;
  if (byte === 0xc2) return second === 0xa0 ? 2 : 0; // U+00A0
  if (byte === 0xe1) return second === 0x9a && third === 0x80 ? 3 : 0; // U+1680
  if (byte === 0xe3) return second === 0x80 && third === 0x80 ? 3 : 0; // U+3000
  if (byte === 0xef) return second === 0xbb && third === 0xbf ? 3 : 0; // U+FEFF
  if (byte !== 0xe2) return 0;
  if (second === 0x80 && third >= 0x80 && third <= 0x8a) return 3; // U+2000–U+200A
  if (second === 0x80 && (third === 0xa8 || third === 0xa9 || third === 0xaf)) return 3; // U+2028/9、U+202F
  if (second === 0x81 && third === 0x9f) return 3; // U+205F
  return 0;
}

/** 数「trim 之后非空」的行（行判据与 `CanonicalLineSplitter` 逐字一致：CRLF 的左 CR 归空白）。 */
function countNonEmptyLinesBytes(bytes: Uint8Array): number {
  let lines = 0;
  let start = 0;
  for (;;) {
    const newline = bytes.indexOf(0x0a, start);
    const end = newline === -1 ? bytes.length : newline;
    let cursor = start;
    let hasContent = false;
    while (cursor < end) {
      const width = whitespaceBytesAt(bytes, cursor);
      if (width === 0) {
        hasContent = true;
        break;
      }
      cursor += width;
    }
    if (hasContent) lines += 1;
    if (newline === -1) return lines;
    start = newline + 1;
  }
}

/**
 * 只解锚点附近窗口拿 attachmentId（判据仍是同一个 `AttachmentIdScanner`）。
 *
 * 每个窗口用独立扫描器再合并：跨窗口的 `carry` 会把「实际上不相邻」的两段文本拼在一起，
 * 虽然要凑出合法 id 极难，但这里没有理由承担那个风险 —— 每个窗口自成一体就完全没有歧义。
 */
function attachmentIdsFromBytes(bytes: Uint8Array): Set<string> {
  const ids = new Set<string>();
  // 字节视图：Uint8Array 的 indexOf 只收数字，而锚是字节串 ⇒ 走 Buffer 的重载。
  const view = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = view.indexOf(ATTACHMENT_ID_NEEDLE, 0);
  while (at !== -1) {
    const from = Math.max(0, at - ATTACHMENT_ID_WINDOW_BEFORE);
    const to = Math.min(view.length, at + ATTACHMENT_ID_NEEDLE.length + ATTACHMENT_ID_WINDOW_AFTER);
    const scanner = new AttachmentIdScanner();
    scanner.push(view.subarray(from, to).toString('utf8'));
    for (const id of scanner.result()) ids.add(id);
    at = view.indexOf(ATTACHMENT_ID_NEEDLE, at + 1);
  }
  return ids;
}

/** 单字节换行（复刻 `iterateLogText` 的帧间 `'\n'`）。 */
const NEWLINE_BYTE = Uint8Array.of(0x0a);

/** 是否 zstd 日志（魔数按小端读，与 `src/core/session-stream.ts` 的 `isZstdLog` 同判据）。 */
function isZstdLogBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const magic = (((bytes[0] as number) | ((bytes[1] as number) << 8) | ((bytes[2] as number) << 16) | ((bytes[3] as number) << 24)) >>> 0);
  return magic === ZSTD_MAGIC;
}

/**
 * 日志字节 → 一段连续的明文（帧间补 `'\n'`，复刻 `iterateLogText(...).join('')` 的等价形态）。
 *
 * 为什么先拼成一段：行判据与 id 预筛都要跨块连续（半行、跨块的锚），而单份日志的明文本来
 * 就是几 MB 量级（真实 470 份日志里最大一份 < 8 MB），拼一次换来的是**整段零分配**的字节扫描。
 * 解不出的三种形态（无魔数以外的坏帧、零帧、帧解码抛错）与 `iterateLogText` 同样抛
 * `SessionLogDecodeError`，由调用方决定「读不出」的处置。
 */
function decodeLogBytesJoined(bytes: Uint8Array): Uint8Array {
  if (!isZstdLogBytes(bytes)) return bytes;
  if (!zstdAvailable()) throw new SessionLogDecodeError();
  let frames: { start: number; end: number }[];
  try {
    frames = scanZstdFrames(bytes).frames;
  } catch {
    throw new SessionLogDecodeError();
  }
  if (frames.length === 0) throw new SessionLogDecodeError();
  const parts: Uint8Array[] = [];
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index] as { start: number; end: number };
    let decoded: Uint8Array;
    try {
      decoded = decodeZstdFrame(bytes.subarray(frame.start, frame.end));
    } catch {
      throw new SessionLogDecodeError();
    }
    if (index > 0) parts.push(NEWLINE_BYTE);
    if (decoded.length > 0) parts.push(decoded);
  }
  if (parts.length === 1) return parts[0] as Uint8Array;
  return Buffer.concat(parts);
}
/**
 * 数行器：切行规则与 `CanonicalLineSplitter` **逐字相同**，只是不产出规范行。
 *
 * 为什么需要：`scanPack` / `giveUp` 分支只要「事件条数」这一个数字，而规范化（深拷贝 + 键排序
 * + stringify）比解码本身还贵（实测 353 MB / 358 k 行：只解码 7.4 s、加 JSON.parse 12.4 s、
 * 再加规范化 21 s 起）。`canonicalEventLine(x) === '' ⇔ x.trim() === ''`，所以条数可以
 * 不规范化直接数出来 —— 与 `push().length + flush()` 的计数口径完全一致。
 */
class NonEmptyLineCounter {
  private carry = '';
  private lines = 0;

  /**
   * 判一行（`[start, end)`，不含行分隔符）trim 之后是否非空。
   *
   * 不用 `slice().trim()`：353 MB / 358 k 行真实日志上，逐行分配临时字符串会把这条路径从
   * 7.5 s 抬到 11.5–17 s（GC 主导）。ASCII 空白走码点比较、零分配；只有整行都是非 ASCII
   * 时才回落到 `trim()` 兜底（NBSP / 全角空格等，真实日志里基本不出现）。
   */
  private countLine(start: number, end: number): void {
    const text = this.carry;
    for (let at = start; at < end; at += 1) {
      const code = text.charCodeAt(at);
      if (code > 0x7f) {
        if (text.slice(start, end).trim() !== '') this.lines += 1;
        return;
      }
      // 0x09 TAB / 0x0b VT / 0x0c FF / 0x0d CR / 0x20 SP —— 其余（含 0x0a 之外的可见字符）算内容。
      if (code !== 9 && code !== 11 && code !== 12 && code !== 13 && code !== 32) {
        this.lines += 1;
        return;
      }
    }
  }

  /** 喂一块文本；CRLF 的左 CR 属于分隔符（与 `CanonicalLineSplitter` 同一判据）。 */
  push(piece: string): void {
    if (piece === '') return;
    this.carry += piece;
    let start = 0;
    for (;;) {
      const at = this.carry.indexOf('\n', start);
      if (at === -1) break;
      const end = at > start && this.carry.charCodeAt(at - 1) === 13 ? at - 1 : at;
      this.countLine(start, end);
      start = at + 1;
    }
    if (start > 0) this.carry = this.carry.slice(start);
  }

  /** 收尾：残行（末行无换行是最常见形态）同样按「非空才计一条」处理。 */
  finish(): number {
    this.countLine(0, this.carry.length);
    this.carry = '';
    return this.lines;
  }
}

/**
 * 只要摘要（事件条数 + 附件 id）、不要行内容，且**不做规范化**。
 *
 * 与 `scannedCanonicalLines` 的关系：解码、切行、附件扫描喂的原始片段、解不出时抛
 * `SessionLogDecodeError` 的判据全部相同，只有「产不产规范行」这一处差别 —— 因此产出的事件
 * 条数与附件 id 集合逐项相同（等价性由 `sessions.test.ts` 的随机对照用例钉住）。
 */
async function scanSummaryOnly(source: LogScanSource, tally: LogScanTally): Promise<void> {
  // 内存字节（包内条目、比对一侧的本地日志）：走字节通路，不为两个数字造 GB 级字符串。
  if (!('path' in source)) {
    try {
      const text = decodeLogBytesJoined(source.bytes);
      tally.events = countNonEmptyLinesBytes(text);
      for (const id of attachmentIdsFromBytes(text)) tally.attachmentIds.add(id);
      return;
    } catch (error) {
      tally.decodeFailed = true;
      throw error;
    }
  }
  // 落盘旁路（>64 MiB 单份日志）：仍然流式读文件，半行 carry 留在计数器里，峰值与日志长度无关。
  const counter = new NonEmptyLineCounter();
  const scanner = new AttachmentIdScanner();
  try {
    for await (const piece of iterateLogTextFromFile(source.path)) {
      scanner.push(piece);
      counter.push(piece);
    }
  } catch (error) {
    tally.decodeFailed = true;
    throw error;
  }
  tally.events = counter.finish();
  // 只在**迭代正常跑完**之后收附件 id：半途抛出的那一趟不完整，不能当成「零引用」。
  for (const id of scanner.result()) tally.attachmentIds.add(id);
}

export class SessionsAdapter extends FileCollectionAdapter {
  readonly id = 'sessions' as const;
  readonly displayName = 'Sessions';
  readonly defaultIncluded = false;
  readonly portability = 'deviceSpecific' as const;
  readonly baseDir = 'sessions';

  /**
   * 接管落盘旁路（P3）：>64 MiB 的会话日志由 analyzer 落到临时文件，这里**流式**读它 ——
   * 首帧 header / 逐行比对 / 附件引用 / cwd 都有文件版本，绝不把 2 GiB 日志读进内存。
   * 旁路缺失时（老路径、内存 fs、导出侧）逐字回落原来的字节路径。
   */
  override readonly supportsExternalEntries: boolean = true;

  /**
   * 单元 = `<projectKey>/<sessionId>`。
   *
   * 不能用基类默认的「首个路径段」——那会把**整个项目的所有会话**捆成一个单元，
   * 粒度粗到用户无法只挑几次会话；也不能取全部路径段，那会把一次会话的文件拆散
   * （jsonl / 附件 / 索引必须同进同出）。
   */
  protected override unitIdOf(relativePath: string): string {
    return sessionUnitIdOf(relativePath);
  }

  /**
   * 「最新 N 个会话」预筛选（issue #39 Feature 1）。
   *
   * 语义与 `ExportOptions.sessions.limit` 一致：缺省 / 负数 = 不筛选；0 = 一个都不带；
   * 正数 = 最新 N 个（按会话目录下最新一份会话日志的 mtime 倒序）。
   * 宿主门面不提供 `mtimeMs`（或整棵树的日志都读不到时间）时**退回全量 + 告警** ——
   * 绝不把「时间未知」当成「最旧」，那会静默丢掉最近的会话。
   */
  protected override async restrictUnits(
    ctx: HostContext,
    rels: readonly string[],
    options: ExportOptions,
  ): Promise<{ keep: Set<string> | null; warnings: string[] } | null> {
    const limit = normalizeSessionLimit(options.sessions?.limit);
    if (limit === undefined || limit < 0) return null;
    const msg = msgOf(ctx);
    // baseDir 相对路径 → homeDir 相对路径（FileSystemFacade 只认后者）
    const homeRelOf = new Map<string, string>();
    const relPaths: string[] = [];
    for (const rel of rels) {
      const relPath = toPosixRel(this.relPathOf(rel));
      homeRelOf.set(relPath, rel);
      relPaths.push(relPath);
    }
    const logRels = relPaths.filter((p) => isSessionLogFileName(p.split('/').pop() ?? ''));
    if (ctx.fs.mtimeMs === undefined) {
      return { keep: null, warnings: [msg('export.sessionsLimitNoMtime')] };
    }
    const mtimes = await this.logMtimes(ctx, logRels, homeRelOf);
    const units = groupSessionUnits(relPaths, (rel) => mtimes.get(rel) ?? null);
    // 一个会话的日志时间都读不到 → 排序无意义，退回全量（宁可多带，不可静默少带）
    if (units.length > 0 && units.every((u) => u.latestMtimeMs === null)) {
      return { keep: null, warnings: [msg('export.sessionsLimitNoMtime')] };
    }
    const keep = pickLatestSessionUnits(units, limit);
    const warnings = limit === 0
      ? [msg('export.sessionsNone')]
      : [msg('export.sessionsLimited', { count: String(keep.size), total: String(units.length) })];
    return { keep, warnings };
  }

  /**
   * 本机**全部**会话单元 id（P1-5 会话删除墓碑的「本机现存集合」）。
   *
   * 只做「列目录 + 按单元分组」，**不 stat 时间**（时间只用于排序，这里只要集合）——比
   * restrictUnits 少一轮 stat，扫描千级会话库的代价可接受。目录不可读 → 空数组：调用方
   * 据此**跳过**本轮删除检测（把「读不到」当成「全删了」会误标一大片墓碑）。
   */
  async listAllUnitIds(ctx: HostContext): Promise<string[]> {
    let listing: Awaited<ReturnType<typeof listFilesDetailed>>;
    try {
      listing = await listFilesDetailed(ctx.fs, this.baseDir);
    } catch {
      return [];
    }
    const relPaths = listing.paths.map((rel) => toPosixRel(this.relPathOf(rel)));
    // mtime 恒 null：只要「哪些单元存在」，排序规则在此无意义（绝不因此丢单元）
    return groupSessionUnits(relPaths, () => null).map((u) => `${this.id}:${u.unitId}`);
  }

  /**
   * 会话日志文件 → mtime（毫秒；读不到 = null）。批量并发 stat，避免一次性开满 Promise 打爆 libuv 线程池。
   *
   * 两个调用方共用同一实现（口径不许漂移）：
   *  - `restrictUnits`：「最新 N 个会话」预筛选（issue #39 Feature 1）；
   *  - `unitActivityTimes`：导出选择器「历史对话按最新到最旧排序」的时间来源。
   *
   * @param rels 调用方的键（这里一律是 baseDir 相对路径）；@param homeRelOf 把它们映射到
   *   FileSystemFacade 认的 homeDir 相对路径（缺省 = 键本身就是 homeDir 相对路径）。
   */
  private async logMtimes(
    ctx: HostContext,
    rels: readonly string[],
    homeRelOf: ReadonlyMap<string, string> = new Map(),
  ): Promise<Map<string, number | null>> {
    const mtimeMs = ctx.fs.mtimeMs;
    const out = new Map<string, number | null>();
    if (mtimeMs === undefined) {
      for (const rel of rels) out.set(rel, null);
      return out;
    }
    for (let i = 0; i < rels.length; i += MTIME_BATCH) {
      const batch = rels.slice(i, i + MTIME_BATCH);
      const read = await Promise.all(batch.map(async (rel): Promise<number | null> => {
        try {
          return await mtimeMs.call(ctx.fs, homeRelOf.get(rel) ?? rel);
        } catch {
          return null;
        }
      }));
      batch.forEach((rel, idx) => out.set(rel, read[idx] ?? null));
    }
    return out;
  }

  /**
   * 导出选择器的排序时间源（宿主 `/export-preview` 调用）：会话裸键 → 该会话**最新一份**日志的 mtime。
   *
   * 为什么需要它：会话标题与活跃时间来自 DSH 的 `storages/session_projcache.json`，而那份缓存只覆盖
   * **一部分**会话（真机实测：同一项目 731 个会话目录里 347 个不在缓存内）。这些会话拿不到时间，
   * 只能按 uuid 字典序排在组尾 —— 用户看到的就是「历史对话没有按最新到最旧排序」。会话日志 mtime
   * 对每个会话都存在，且与「最新 N 个会话」预筛选（restrictUnits）**同一口径**（同一门面、同一批大小）。
   *
   * 返回键 = `sessionIdKey(目录名)`（`session-<uuid>` 与裸 `<uuid>` 归一化成同一个会话，取较大者）；
   * 时间读不到的会话**不进 Map**（调用方按「时间未知」处理，绝不把未知当成 0 —— 那会把它排到最旧）。
   * 宿主不提供 `mtimeMs` 门面 → 返回空 Map（调用方退回元数据缓存时间，行为与改造前一致）。
   *
   * @param precomputed 预览**顺带**取到的时间（`SectionPreview.statTimes`：homeDir 相对路径 → mtime）。
   *   给了就**不再逐文件 stat**（这正是「合并成一次 stat」的落点）；只认那些确实是会话日志的路径。
   *   缺省（旧宿主 / 未实现 `statInfo`）→ 走原来的逐文件 `mtimeMs`。
   */
  async unitActivityTimes(
    ctx: HostContext,
    section: ExportSection<FilesSection>,
    precomputed?: ReadonlyMap<string, number>,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const logRels: string[] = [];
    const homeRelOf = new Map<string, string>();
    const keyOfRel = new Map<string, string>();
    for (const file of section.data.files) {
      const relPath = toPosixRel(file.relativePath);
      const name = relPath.split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      const dir = toPosixRel(this.unitIdOf(relPath)).split('/')[1] ?? '';
      if (dir === '') continue;
      logRels.push(relPath);
      homeRelOf.set(relPath, toPosixRel(this.baseDir + '/' + relPath));
      keyOfRel.set(relPath, sessionIdKey(dir));
    }
    // 预览已 stat 过 → 直接按 homeRel 取时间（过滤掉非日志路径），不再发起第二趟 I/O。
    const mtimes = precomputed !== undefined
      ? new Map<string, number | null>(
          logRels.map((rel) => {
            const at = precomputed.get(homeRelOf.get(rel) ?? rel);
            return [rel, at === undefined ? null : at];
          }),
        )
      : await this.logMtimes(ctx, logRels, homeRelOf);
    for (const [rel, at] of mtimes) {
      if (at === null) continue;
      const key = keyOfRel.get(rel);
      if (key === undefined) continue;
      const prev = out.get(key);
      if (prev === undefined || at > prev) out.set(key, at);
    }
    return out;
  }

  /**
   * 分区收尾（issue #45）：把用户填的路径映射**同时**作用到会话日志首帧 cwd 与目录位置。
   *
   * 为什么必须做：DSH 判定工作区成员要求 realpath(会话首帧 cwd) == workspace.path 且 id 在
   * sessionIds 里；跨机恢复时 header 还是源机路径，attachSession 必然被拒 —— 这正是
   * 「会话数据恢复了却显示不出来」。workspace.path 侧已由 analyzer 应用了同一份映射，
   * 这里补上会话侧，两边共用同一个 applyPathMapping（口径不许漂移）。
   *
   * 顺序与一致性（DSH 启动时校验「日志位置 == projectKeyOf(header.cwd)/id」，不一致直接拒绝启动）：
   *   ① 先改写首帧（全部 generation）→ ② 再按映射后的 cwd 归位目录 → ③ 目录搬不动就回滚首帧。
   * 任何一步失败都如实报告，绝不留「header 与位置不一致」的半套状态；回滚也失败时按硬失败上报
   * （宁可让 rollbackOnError 把这次导入整体回滚，也不要悄悄留下坏状态）。
   *
   * 没有命中映射时退回原有护栏：只校验「目录段 == projectKeyOf(首帧 cwd)」，不一致就归位。
   * 读不出 cwd（非日志 / 非 zstd / 首帧不完整）→ 跳过该单元：不猜、不动、也不谎报通过。
   */
  /**
   * 导出收尾：选中子代理会话时**连带它的父对话**（真机事故：导入全部成功，工作区里却看不见）。
   *
   * 为什么（DSH 客户端源码 dsh-client-ui-workspace 的 sessionVisible）：
   *   session.origin !== "subagent" && ...
   * —— 工作区列表**只显示** origin !== 'subagent' 的会话；子代理会话只在**父对话之下**出现。
   * 于是「只导出子会话、不带父对话」的包在导入侧一切成功（文件落盘、workspace.json 也登记了），
   * 用户在 DSH 工作区里却一条都看不到（真机：用户勾了 4 条子代理会话导出再导入，全无踪影）。
   * 所以导出侧按父链补齐（父对话本身也可能是子代理会话 → 继续往上追），并在报告里如实说明；
   * 追不到（本机没有 / 超出分区上限）也绝不静默。
   */
  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    const section = await super.export(ctx, options);
    const coupled = await this.coupleSessionParents(ctx, section);
    const intact = await this.guardTornSessionLogs(ctx, coupled);
    return await this.repackSessionLogs(ctx, options, intact);
  }

  /**
   * 导出前的最后一道完整性闸门：会话日志**末帧撕裂**（导出瞬间仍在追加）。
   *
   * 为什么要加这道闸：本仓库的读取侧（`frameBuffersFromFile` / `scanZstdFrames`）对「末帧未
   * 完结」的语义是**静默截到最后一个完整帧**，于是残字节会被原样打进快照并判定成功；接收侧
   * 宿主的「自愈」又会把残帧整帧丢掉 —— 那一帧里的事件在**两台机器上都永久消失**，而两侧
   * 报告都是成功。撕裂检测能力本来就有（`readSessionLogShapeFromBytes` → `torn-tail`），只是
   * 同步链路从不调用它。
   *
   * 处置：先就地重读同一路径（写入收尾通常几十毫秒），拿到完整字节就替换并如实说明；
   * 重试后仍撕裂则把该会话**整单元**踢出本次导出并告警 —— 宁缺不残：少一个会话是用户看得见
   * 的缺，少一帧消息是沉默的错。
   *
   * 与 preview 的关系：`preview` 只读 stat、不读字节，看不到这个竞态；因此这道闸只加在导出
   * 收尾（与 `compressSessions` 同一位置、同一口径），`collect` 的单元选择口径不变。
   */
  private async guardTornSessionLogs(
    ctx: HostContext,
    section: ExportSection<FilesSection>,
  ): Promise<ExportSection<FilesSection>> {
    const files = section.data.files;
    if (!Array.isArray(files) || files.length === 0) return section;
    const msg = msgOf(ctx);
    const unitOf = (rel: string): string => toPosixRel(rel).split('/').slice(0, 2).join('/');
    const tornTail = (data: Uint8Array): boolean => {
      try {
        const shape = readSessionLogShapeFromBytes(data);
        return shape.ok === false && shape.reason === 'torn-tail';
      } catch {
        // 判不出来就当没撕裂：这里只处理「确知撕裂」，其余交给 decode 失败与校验层
        return false;
      }
    };

    let pending = files.filter((file) => {
      const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
      return isSessionLogFileName(name) && tornTail(file.data);
    });
    if (pending.length === 0) return section;

    // 重读同一路径：写入收尾后字节会变长，必须以新字节替换（contentHash 同步重算，
    // 它同时是包内身份与导入侧幂等判据）。
    const recovered = new Map<string, Uint8Array>();
    for (let attempt = 1; attempt <= TORN_TAIL_RETRIES && pending.length > 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, TORN_TAIL_RETRY_DELAY_MS * attempt));
      const still: FileEntry[] = [];
      for (const file of pending) {
        try {
          // 重读必须走**盘上路径**（`sessions/<相对路径>`）：section 里的 relativePath 已经剥掉
          // baseDir 前缀，直接拿它读会 ENOENT，把「能救回来」误判成「仍撕裂」。
          const fresh = await ctx.fs.readFile(`${this.baseDir}/${file.relativePath}`);
          if (!tornTail(fresh)) {
            recovered.set(file.relativePath, fresh);
            continue;
          }
        } catch {
          // 重读失败（导出途中被删/被锁）：仍按撕裂处理，绝不把残字节当完整字节搬走
        }
        still.push(file);
      }
      pending = still;
    }
    for (const file of files) {
      const fresh = recovered.get(file.relativePath);
      if (fresh === undefined) continue;
      file.data = fresh;
      file.contentHash = sha256Hex(fresh);
    }

    const warnings = [...section.warnings];
    if (recovered.size > 0) {
      warnings.push(
        msg('export.sessionsTornTailRecovered', {
          units: new Set([...recovered.keys()].map(unitOf)).size,
        }),
      );
    }
    if (pending.length === 0) return { ...section, warnings };

    const dropped = new Set(pending.map((file) => unitOf(file.relativePath)));
    const kept = files.filter((file) => !dropped.has(unitOf(file.relativePath)));
    warnings.push(
      msg('export.sessionsTornTailDropped', {
        retries: TORN_TAIL_RETRIES,
        units: dropped.size,
        sample: [...dropped][0] ?? '',
      }),
    );
    return {
      ...section,
      data: { ...section.data, files: kept },
      counts: { ...section.counts, files: kept.length },
      warnings,
    };
  }

  /**
   * 导出收尾（重打包，`ExportOptions.compressSessions === true` 才生效）。
   *
   * 为什么在适配器收尾而不是在 Exporter 里做：日志字节到这里才刚被读出来，且必须**在**父对话
   * 补齐之后 —— 连带补进来的父对话日志也要一起重打包，否则同一个包里一半大帧一半小帧。
   *
   * 三条不变量：
   *  - 只动会话**日志**文件（`isSessionLogFileName`，与比对/标题同一套判据），其余文件逐字节不变；
   *  - `contentHash` 必须跟着新字节重算 —— 它同时是包内身份与幂等判据（`analyzeImport` 比它）；
   *  - 任何降级都不影响导出：整文件原样搬运 + 计数，收益与降级条数只进 `warnings`，
   *    `counts.files` 口径不变（文件数按「导出了几份」，与体积无关）。
   *
   * 计数口径：`before`/`after`/`saved` 只统计**真的重打包了**的那些文件（逐份相加），被降级与
   * 「压不动」的份数分别计数；一份都没重打包时只说一句「本次未能重打包」（不谎报 0 字节收益）。
   */
  private async repackSessionLogs(
    ctx: HostContext,
    options: ExportOptions,
    section: ExportSection<FilesSection>,
  ): Promise<ExportSection<FilesSection>> {
    if (options.compressSessions !== true) return section;
    const files = section.data.files;
    if (!Array.isArray(files) || files.length === 0) return section;
    const msg = msgOf(ctx);
    let repacked = 0;
    let keptNoGain = 0;
    let keptDegraded = 0;
    let bytesBefore = 0;
    let bytesAfter = 0;
    // 降级明细：只收「降级」reason（`no-gain` 是压不动，不是降级）。按 reason 聚合，
    // 记下该 reason 第一份日志的相对路径，供报告指名到文件（ADV-6）。
    const degraded = new Map<RepackReason, { count: number; firstRel: string }>();
    for (const file of files) {
      const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      let result;
      try {
        result = await repackSessionLogZstd(file.data);
      } catch {
        // 重打包自身出意外（理论上所有失败都已折成 reason）：按降级处理，绝不中断导出
        keptDegraded += 1;
        continue;
      }
      if (result.reason !== undefined) {
        if (isNoGainReason(result.reason)) keptNoGain += 1;
        else {
          keptDegraded += 1;
          const reason = result.reason;
          const prev = degraded.get(reason);
          degraded.set(reason, {
            count: (prev?.count ?? 0) + 1,
            firstRel: prev?.firstRel ?? toPosixRel(file.relativePath),
          });
        }
        continue;
      }
      file.data = result.data;
      file.contentHash = sha256Hex(result.data);
      repacked += 1;
      bytesBefore += result.bytesBefore;
      bytesAfter += result.bytesAfter;
    }
    // 每个降级 reason 各一条（条数降序、同数按 reason 名升序 ⇒ 输出稳定），指名到一份文件。
    // reason 直接给代码标识符：用户可拿它去搜文档，不为 13 条各造一句翻译。
    const degradedRows = [...degraded.entries()].sort((left, right) => (
      right[1].count - left[1].count || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)
    ));
    if (repacked > 0) {
      // 六个参数都是原始整数（`MsgParams` 接受 number，插值侧自己字符串化）：AUD-5 的字面口径
      section.warnings.push(msg('export.sessionsRepacked', {
        files: repacked,
        before: bytesBefore,
        after: bytesAfter,
        saved: bytesBefore - bytesAfter,
        keptNoGain,
        keptDegraded,
      }));
    } else if (keptNoGain + keptDegraded > 0) {
      section.warnings.push(msg('export.sessionsRepackSkipped'));
    }
    // 收益行在前、降级明细在后（ADV-6）：先给结论，再给「为什么、哪一份」
    for (const [reason, detail] of degradedRows) {
      section.warnings.push(msg('export.sessionsRepackDegraded', {
        count: detail.count,
        reason,
        path: detail.firstRel,
      }));
    }
    return section;
  }

  /** 一个会话单元的 header（取该单元第一份日志；读不出 → undefined，不猜）。 */
  private async firstUnitHeader(
    files: readonly FilesSection['files'][number][],
    external?: ReadonlyMap<string, { path: string; size: number }>,
  ): Promise<SessionLogHeader | undefined> {
    for (const file of files) {
      const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      const ext = external?.get(toPosixRel(file.relativePath));
      // 旁路只在表里真有这条时生效；否则逐字走原来的字节路径（绝不当空内容）
      const header = ext !== undefined ? await readLogHeaderFromFile(ext.path) : readLogHeaderFromBytes(file.data);
      if (header !== undefined) return header;
    }
    return undefined;
  }

  /**
   * 按「父会话 id」在本机找它的会话目录（两种命名形态 + 子会话所在项目键优先）。
   * 只认「目录里真有会话日志」的候选：空目录 / 同名目录不算命中（不猜）。
   */
  private async findSessionDir(
    ctx: HostContext,
    parentId: string,
    childKey: string,
    otherKeys: readonly string[],
  ): Promise<string | null> {
    const bare = sessionIdKey(parentId);
    const names = parentId.startsWith('session-') ? [parentId, bare] : ['session-' + bare, bare];
    for (const key of [childKey, ...otherKeys]) {
      if (key === '') continue;
      for (const name of names) {
        if (name === '') continue;
        const dirRel = this.baseDir + '/' + key + '/' + name;
        let listing;
        try {
          listing = await listFilesDetailed(ctx.fs, dirRel);
        } catch {
          continue;
        }
        if (listing.paths.some((p) => isSessionLogFileName(p.split(/[\\/]/).pop() ?? ''))) return dirRel;
      }
    }
    return null;
  }

  /**
   * 目标机上是否已有该父对话。
   *
   * 探测面 = 两种目录命名形态（`session-<uuid>` / 裸 `<uuid>`）× 目录本身 + 三种已知日志文件名：
   * 目录级探测在真实宿主上就够，文件级探测则让内存 fs（单测）与「日志名不按常见形态」的机器也能命中。
   * 探针异常按「不知道」处理 —— 宁可多告警一条（可解释），也不静默放过。
   */
  private async parentExistsLocally(ctx: ImportContext, parentId: string, key: string): Promise<boolean> {
    if (key === '') return false;
    const bare = sessionIdKey(parentId);
    const names = parentId.startsWith('session-') ? [parentId, bare] : ['session-' + bare, bare];
    const probes: string[] = [];
    for (const name of names) {
      if (name === '') continue;
      const dir = this.baseDir + '/' + key + '/' + name;
      probes.push(dir);
      for (const file of ['session.jsonl.zstd', 'session.v3.jsonl.zstd', 'session.jsonl']) probes.push(dir + '/' + file);
    }
    for (const rel of probes) {
      try {
        if (await ctx.target.fs.exists(rel)) return true;
      } catch {
        // 探测失败继续试下一个候选
      }
    }
    return false;
  }

  /**
   * 导出侧会话族补齐：**只向上补父对话**（选中子代理会话 → 连带它的父对话，否则 DSH 工作区列表里
   * 一条都看不见）。追不到（本机没有 / 超出分区上限）一律进报告，绝不静默。
   *
   * **引擎为什么不再向下展开**（历史上这里还有一条「勾父带子」）：条目级白名单是**用户意图的唯一事实**，
   * 而引擎看不到「界面为什么没勾这条子会话」—— 一旦自己向下补，「用户在界面上单独取消某条子代理会话」
   * 就会被无声地加回包里（真机事故：只勾 2 条，导出 41 个会话目录）。所以「勾父带子」改由**界面**在
   * 勾选时联动完成（`src/ui/selection-model.ts` 的 `applySessionParentCoupling`：勾父自动勾上它的子代理
   * 会话、勾子自动带上父、取消父连带取消子），引擎只保留这条「不让用户吃亏」的**向上**兜底
   * （父对话缺席 = 导入后在工作区里完全看不见）。
   */
  private async coupleSessionParents(
    ctx: HostContext,
    section: ExportSection<FilesSection>,
  ): Promise<ExportSection<FilesSection>> {
    const files = section.data.files;
    if (!Array.isArray(files) || files.length === 0) return section;
    const msg = msgOf(ctx);
    const byUnit = new Map<string, FilesSection['files']>();
    for (const file of files) {
      const unit = toPosixRel(this.unitIdOf(file.relativePath));
      const list = byUnit.get(unit) ?? [];
      list.push(file);
      byUnit.set(unit, list);
    }
    const present = new Set<string>();
    const headers = new Map<string, SessionLogHeader>();
    for (const [unit, members] of byUnit) {
      const header = await this.firstUnitHeader(members);
      if (header === undefined) continue;
      headers.set(unit, header);
      present.add(sessionIdKey(header.id ?? unit.split('/')[1] ?? ''));
    }
    const allKeys = [...new Set([...byUnit.keys()].map((unit) => unit.split('/')[0] ?? '').filter((key) => key !== ''))];
    /** 待补齐的父对话（key 只用于「优先在同一项目里找」）。 */
    const queue: { sessionId: string; key: string }[] = [];
    // 向上：子代理会话缺父对话 → 补（父对话本身也可能是子代理会话 → 循环里继续往上追）
    for (const [unit, header] of headers) {
      if (header.origin !== 'subagent') continue;
      const parentId = header.parentSessionId;
      if (parentId === undefined || parentId === '') continue;
      if (present.has(sessionIdKey(parentId))) continue;
      queue.push({ sessionId: parentId, key: unit.split('/')[0] ?? '' });
    }
    if (queue.length === 0) return section;
    const addedParents: string[] = [];
    const uncoupled: string[] = [];
    const limit = this.sectionByteLimit();
    let usedBytes = files.reduce((n, file) => n + file.data.byteLength, 0);
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      if (present.has(sessionIdKey(next.sessionId))) continue;
      const dirRel = await this.findSessionDir(ctx, next.sessionId, next.key, allKeys);
      if (dirRel === null) {
        uncoupled.push(msg('adapter.sessionUncoupledNote', { id: next.sessionId, reason: msg('export.sessionRelationNotFound') }));
        continue;
      }
      const listing = await listFilesDetailed(ctx.fs, dirRel);
      const loaded: FilesSection['files'] = [];
      let unitBytes = 0;
      let tooLarge = false;
      for (const rel of listing.paths) {
        const data = await ctx.fs.readFile(rel);
        unitBytes += data.byteLength;
        if (usedBytes + unitBytes > limit) { tooLarge = true; break; }
        loaded.push({ relativePath: this.relPathOf(rel), data, contentHash: sha256Hex(data) });
      }
      if (tooLarge || loaded.length === 0) {
        uncoupled.push(msg('adapter.sessionUncoupledNote', { id: next.sessionId, reason: msg('export.sessionParentTooLarge') }));
        continue;
      }
      usedBytes += unitBytes;
      const unit = toPosixRel(this.unitIdOf(this.relPathOf(dirRel)));
      for (const file of loaded) files.push(file);
      byUnit.set(unit, loaded);
      const header = await this.firstUnitHeader(loaded);
      const bare = sessionIdKey(header?.id ?? unit.split('/')[1] ?? '');
      present.add(bare);
      addedParents.push(unit);
      // 连带进来的父对话自己还可能是子代理会话（父链多层）→ 继续向上追
      if (header?.origin === 'subagent' && header.parentSessionId !== undefined && !present.has(sessionIdKey(header.parentSessionId))) {
        queue.push({ sessionId: header.parentSessionId, key: unit.split('/')[0] ?? '' });
      }
    }
    if (addedParents.length > 0) {
      section.counts.files = files.length;
      section.warnings.push(msg('export.sessionParentsCoupled', { count: String(addedParents.length) }));
    }
    if (uncoupled.length > 0) {
      section.warnings.push(msg('export.sessionParentsUncoupled', {
        count: String(uncoupled.length),
        detail: uncoupled.slice(0, 5).join(', '),
      }));
    }
    return section;
  }

  /**
   * 导入侧：子代理会话的父对话**既不在本包内、本机也没有** → 一条 warning。
   *
   * 为什么要探测「本机有没有」：目标机本来就有该父对话时（例如把旧包导回同机），子会话会正常
   * 挂在本地父对话之下 —— 无脑告警会把正常情况说成「看不到」，比不告警更糟。
   */
  private async orphanSubagentWarnings(
    ctx: ImportContext,
    byUnit: Map<string, FilesSection['files']>,
  ): Promise<ApplyResult[]> {
    const imported = new Set<string>();
    const headers = new Map<string, SessionLogHeader>();
    for (const [unit, files] of byUnit) {
      const header = await this.firstUnitHeader(files, ctx.externalEntries);
      if (header === undefined) continue;
      headers.set(unit, header);
      imported.add(sessionIdKey(header.id ?? unit.split('/')[1] ?? ''));
    }
    const orphans: string[] = [];
    for (const [unit, header] of headers) {
      if (header.origin !== 'subagent') continue;
      const parentId = header.parentSessionId;
      if (parentId === undefined || parentId === '') continue;
      if (imported.has(sessionIdKey(parentId))) continue;
      if (await this.parentExistsLocally(ctx, parentId, unit.split('/')[0] ?? '')) continue;
      orphans.push(unit.split('/')[1] ?? unit);
    }
    if (orphans.length === 0) return [];
    return [{
      ok: false,
      warning: true,
      message: ctx.msg('import.subagentSessionsWithoutParents', {
        count: String(orphans.length),
        units: orphans.slice(0, 5).join(', '),
      }),
    }];
  }

  /** 本机同名会话目录（两种命名形态都试）；都没有 → null（= 包内是新增会话）。 */
  private async localSessionDir(ctx: HostContext, unit: string): Promise<string | null> {
    const parts = toPosixRel(unit).split('/');
    const key = parts[0] ?? '';
    const dir = parts[1] ?? '';
    if (key === '' || dir === '') return null;
    const bare = sessionIdKey(dir);
    const names = dir.startsWith('session-') ? [dir, bare] : ['session-' + bare, bare];
    for (const name of names) {
      if (name === '') continue;
      const rel = this.baseDir + '/' + key + '/' + name;
      try {
        if (await ctx.fs.exists(rel)) return rel;
      } catch {
        // 探测失败 → 继续试下一个候选形态（不因一次 stat 失败就断言「本机没有」）
      }
    }
    return null;
  }

  /**
   * P3「逐条会话比对」：包内会话 vs **本机同名会话**（只读，零写入）。
   *
   * 判据（详见 core/session-compare.ts 文件头）：同名 = 同一 projectKey + 同一会话目录
   * （两种目录命名形态都试）；按**日志文件名**配对比较事件流，同一单元多份日志取最严重结论。
   *
   * 三条不猜的边界：
   *  - 包内日志解不出（容器损坏 / 缺 zstd 能力）→ 该单元不比对，绝不当作「新增」；
   *  - 本机目录在、但没有任何可配对的日志 → verdict=`unreadable`（不是 new）；
   *  - 本机读失败 → `unreadable`；只有「目录形态都探不到」才是 `new`。
   *
   * 预算：条数与字节双上限（超限的单元计入 skipped，报告必须写明「另有 N 条未比对」）。
   * 附件引用统计覆盖**全部**可解码单元（缺口数不能因预算被截断而少报）。
   */
  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    // 把本次导入的共享摘要表挂到两处：分区对象上（弱键，比对阶段只有 HostContext 也能拿到），
    // 以及 `ctx.sharedLogScan`（真正的消费者 attachments 从这里读，它在适配器循环里排我之后）。
    // 这里零 I/O —— 比对先跑时采纳它建好并填满的表，后跑时建一张空表由比对填。
    ctx.sharedLogScan = sharedScanFor(data);
    return super.analyzeImport(data, ctx);
  }

  async compareSessions(
    ctx: HostContext,
    data: FilesSection,
    external?: ReadonlyMap<string, { path: string; size: number }>,
  ): Promise<SessionCompareSummary | null> {
    const files = Array.isArray(data.files) ? data.files : [];
    if (files.length === 0) return null;
    const byUnit = new Map<string, { relativePath: string; data: Uint8Array; external?: { path: string; size: number } }[]>();
    for (const file of files) {
      const rel = toPosixRel(file.relativePath);
      const name = rel.split('/').pop() ?? '';
      if (!isSessionLogFileName(name)) continue;
      const unit = toPosixRel(this.unitIdOf(rel));
      const list = byUnit.get(unit) ?? [];
      list.push({ relativePath: rel, data: file.data, external: external?.get(rel) });
      byUnit.set(unit, list);
    }
    if (byUnit.size === 0) return null;
    const units = [...byUnit.keys()].sort();
    // 建/取同一张表：`analyzeImport` 若不在这之前跑过，这里建，之后它采纳（见 sharedScanFor）。
    // 有表就写（生产顺序恒有）；写入的值只有摘要，不含行文本。
    const shared = sharedScanFor(data);
    const referenced = new Set<string>();
    const rows: SessionCompareRow[] = [];
    let skipped = 0;
    let bytes = 0;

    /** 包内日志来源（旁路文件优先，与改前 `log.external !== undefined` 同一判据）。 */
    const sourceOf = (log: { data: Uint8Array; external?: { path: string } }): LogScanSource => (
      log.external !== undefined ? { path: log.external.path } : { bytes: log.data }
    );

    /**
     * 只扫不比：单元需要「包内事件数 + 可解码条数」时用（new / unreadable / 超预算）。
     *
     * 扫到的摘要照样并进 `referenced` 与共享表 —— 附件缺口统计必须覆盖**全部**可解码单元，
     * 不能因为「本机目录不存在」「本机多一份日志」或「预算超限」就少报。
     */
    const scanPack = async (
      logs: readonly { relativePath: string; data: Uint8Array; external?: { path: string; size: number } }[],
    ): Promise<{ events: number; decodable: number }> => {
      let events = 0;
      let decodable = 0;
      for (const log of logs) {
        const tally: LogScanTally = { events: 0, attachmentIds: new Set<string>(), decodeFailed: false };
        try {
          await scanSummaryOnly(sourceOf(log), tally);
        } catch {
          continue; // 解不出 ⇒ 整条日志作废（与改前 `scanLog` 的 catch 同义）
        }
        decodable += 1;
        events += tally.events;
        for (const id of tally.attachmentIds) referenced.add(id);
        shared.set(toPosixRel(log.relativePath), { events: tally.events, attachmentIds: tally.attachmentIds });
      }
      return { events, decodable };
    };

    for (const unit of units) {
      const logs = (byUnit.get(unit) ?? []).slice()
        .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
      const bytesBeforeUnit = bytes;
      // 包内字节先记账（旁路条目记落盘大小），本地字节留到真正读时再加 —— 记账时点与改前
      // 一致，预算判据才不会前后移动。
      for (const log of logs) bytes += log.external?.size ?? log.data.byteLength;
      if (rows.length >= COMPARE_MAX_UNITS || bytes > COMPARE_MAX_BYTES) {
        // 超预算单元不比对，但**照扫**：附件缺口数不能因预算被截断而少报。
        await scanPack(logs);
        skipped += 1;
        continue;
      }

      /** 拿不到比对结果时收尾：一条都解不出记「未比对」，否则如实给 new / unreadable。 */
      const giveUp = async (verdict: 'new' | 'unreadable'): Promise<void> => {
        const scanned = await scanPack(logs);
        if (scanned.decodable === 0) {
          // 解不出（容器损坏 / 缺 zstd 能力）：不比对，绝不谎报 new；但必须计入未比对，
          // 否则报告会静默少一条会话（「没结论」与「比对过且一致」必须分开）。
          skipped += 1;
          return;
        }
        rows.push({ unitId: unit, verdict, packEvents: scanned.events, localEvents: 0 });
      };

      // 包内日志末尾帧撕裂（导出瞬间仍在追加的残字节）：比对只能看到完整帧，被截掉的那一帧
      // 会被当成「不存在」，于是给出 identical / packAhead 这类**假的一致**结论。整单元如实判
      // unreadable —— 「读不出可比对内容」与「比对过且一致」必须分开，后者会让人放心覆盖。
      const tornPack = logs.some((log) => {
        if (log.external !== undefined) return false;
        try {
          const shape = readSessionLogShapeFromBytes(log.data);
          return shape.ok === false && shape.reason === 'torn-tail';
        } catch {
          // 判不出来就走正常比对路径：只有「确知撕裂」才拒绝比对
          return false;
        }
      });
      if (tornPack) {
        await giveUp('unreadable');
        continue;
      }

      const localDir = await this.localSessionDir(ctx, unit);
      if (localDir === null) {
        await giveUp('new');
        continue;
      }
      let localNames: string[];
      try {
        localNames = (await listFilesDetailed(ctx.fs, localDir)).paths
          .map((entry) => entry.split(/[\\/]/).pop() ?? '')
          .filter((name) => isSessionLogFileName(name))
          .sort();
      } catch {
        await giveUp('unreadable');
        continue;
      }
      if (localNames.length === 0) {
        // 目录在、却没有会话日志：不是「新增」，也不是「一致」——如实说读不出可比对内容
        await giveUp('unreadable');
        continue;
      }
      const packLogs = logs.map((log) => ({
        name: log.relativePath.split('/').pop() ?? '',
        relativePath: log.relativePath,
        source: sourceOf(log),
      }));
      let pairs = packLogs.filter((stream) => localNames.includes(stream.name));
      // 未配对的本地日志（本机多出一份代际日志）**必须参与判定**：只比同名文件会把
      // 「本机整份日志都是新增」误判成 identical / packAhead，从而少报覆盖风险。
      if (pairs.length < packLogs.length || pairs.length < localNames.length) {
        if (packLogs.length === localNames.length) {
          // 份数相同、名字不同（代际命名差异）⇒ 排序后一一对应，两侧内容都进比对
          const sortedPack = [...packLogs].sort((a, b) => a.name.localeCompare(b.name));
          pairs = sortedPack.map((stream, index) => ({ ...stream, name: localNames[index] ?? '' }));
        } else {
          // 份数都对不上（本机多/少一份日志）：无从对应，绝不猜成「一致」
          await giveUp('unreadable');
          continue;
        }
      }

      const totals: LogScanTally = { events: 0, attachmentIds: new Set<string>(), decodeFailed: false };
      const diffs: EventStreamDiff[] = [];
      let localError = false;
      let packFailed = false;
      let stalledAt = 0;
      for (; stalledAt < pairs.length; stalledAt += 1) {
        const pair = pairs[stalledAt]!;
        const tally: LogScanTally = { events: 0, attachmentIds: new Set<string>(), decodeFailed: false };
        // 包装一遍就是「第二遍不再解码」：这一趟既产出比对用的规范行，又顺手把第一遍
        // 要的条数/附件 id 算出来（同一份明文、同一批规范化行，只算一次）。
        const packLines = scannedCanonicalLines(pair.source, tally);
        const localRel = localDir + '/' + pair.name;
        let diff: EventStreamDiff | undefined;
        try {
          const localAbs = this.absoluteLogPath(ctx, localRel);
          // 两侧都能落盘读时走文件流：2 GiB 日志的公共前缀比对也不占内存
          if ('path' in pair.source && localAbs !== null) {
            bytes += (await stat(localAbs)).size;
            diff = await compareEventStreamsStreamingAsync(packLines, iterateCanonicalLinesFromFile(localAbs));
          } else {
            const localBytes = await ctx.fs.readFile(localRel);
            bytes += localBytes.byteLength;
            diff = await compareEventStreamsStreamingAsync(packLines, asAsyncLines(iterateCanonicalLines(localBytes)));
          }
        } catch {
          if (tally.decodeFailed) {
            // 包内日志解不出 ⇒ 配对与统计都要按「可解码子集」重算，退回改前的实现（见下）
            packFailed = true;
            break;
          }
          // 本机侧读不出：只影响 verdict。改前扫描与比对是两趟，本机出错时包侧的条数与
          // 引用一个都不会少 —— 这里补扫到底，保持同一口径。
          localError = true;
          try {
            await drainScan(packLines);
          } catch {
            packFailed = true;
          }
        }
        if (!packFailed && !tally.decodeFailed) {
          totals.events += tally.events;
          for (const id of tally.attachmentIds) totals.attachmentIds.add(id);
          shared.set(toPosixRel(pair.relativePath), { events: tally.events, attachmentIds: tally.attachmentIds });
        }
        if (packFailed || localError) break;
        if (diff !== undefined) diffs.push(diff);
      }

      if (packFailed) {
        // 快速路径把配对算在「全部待比对日志」上；包内有日志解不出时，改前的配对基数是
        // 解出来的子集。两者可能给出不同结论 —— 与其把两套语义揉进一个循环，不如整单元
        // 退回改前的实现：这条路径只在损坏的包上触发，代价是重扫一遍，换来逐字相同的输出。
        bytes = bytesBeforeUnit;
        const legacy = await this.compareUnitLegacy(ctx, unit, logs, referenced);
        bytes += legacy.bytes;
        if (legacy.row === undefined) skipped += 1;
        else rows.push(legacy.row);
        continue;
      }
      if (localError) {
        // 已比过的那几条已进 totals；剩下的包内日志只补摘要（不再比对）。
        for (const rest of pairs.slice(stalledAt + 1)) {
          const tally: LogScanTally = { events: 0, attachmentIds: new Set<string>(), decodeFailed: false };
          try {
            await scanSummaryOnly(rest.source, tally);
          } catch {
            continue; // 这条包内日志本身解不出：整条作废（不计条数、不计引用）
          }
          totals.events += tally.events;
          for (const id of tally.attachmentIds) totals.attachmentIds.add(id);
          shared.set(toPosixRel(rest.relativePath), { events: tally.events, attachmentIds: tally.attachmentIds });
        }
        for (const id of totals.attachmentIds) referenced.add(id);
        rows.push({ unitId: unit, verdict: 'unreadable', packEvents: totals.events, localEvents: 0 });
        continue;
      }
      for (const id of totals.attachmentIds) referenced.add(id);
      rows.push(aggregateSessionRows(unit, diffs));
    }
    return {
      rows,
      skipped,
      attachmentsReferenced: referenced.size,
      attachmentsMissing: [...referenced].sort(),
    };
  }

  /**
   * 改前的逐单元实现，**逐字保留**，只在「包内日志解不出」时兜底。
   *
   * 为什么留着它：旧语义是「解不出的日志整条作废，配对与统计都按可解码子集重算」，而快速
   * 路径的配对是按**全部**待比对日志算的 —— 损坏的包上两者会分叉。这条路径极少触发，
   * 与其把两套配对语义揉在一起，不如整单元退回这里，换来与改前逐字相同的输出。
   *
   * 预算判据不在这里重复：调用方（快速路径）已经用一个相同口径的 `bytes`（包内字节已进账、
   * 本地字节都没进账）过过闸，所以这里能走到就说明该单元没超预算。
   */
  private async compareUnitLegacy(
    ctx: HostContext,
    unit: string,
    logs: readonly { relativePath: string; data: Uint8Array; external?: { path: string; size: number } }[],
    referenced: Set<string>,
  ): Promise<{ bytes: number; row?: SessionCompareRow }> {
    let bytes = 0;
    const packStreams: { name: string; size: number; bytes?: Uint8Array; path?: string }[] = [];
    let packEvents = 0;
    // 第一遍：数事件条数 + 收集附件引用（同一轮解码；解不出 ⇒ 整条日志作废）。
    for (const log of logs) {
      const size = log.external?.size ?? log.data.byteLength;
      bytes += size;
      let scanned: { events: number; attachmentIds: Set<string> };
      try {
        // 旁路条目落盘了：一遍流过临时文件收条数与附件 id（不物化明文）
        scanned = log.external !== undefined ? await scanLogFromFile(log.external.path) : scanLog(log.data);
      } catch {
        continue;
      }
      for (const id of scanned.attachmentIds) referenced.add(id);
      packEvents += scanned.events;
      packStreams.push({
        name: log.relativePath.split('/').pop() ?? '',
        size,
        ...(log.external !== undefined ? { path: log.external.path } : { bytes: log.data }),
      });
    }
    if (packStreams.length === 0) return { bytes };
    const localDir = await this.localSessionDir(ctx, unit);
    if (localDir === null) return { bytes, row: { unitId: unit, verdict: 'new', packEvents, localEvents: 0 } };
    let localNames: string[];
    try {
      localNames = (await listFilesDetailed(ctx.fs, localDir)).paths
        .map((entry) => entry.split(/[\\/]/).pop() ?? '')
        .filter((name) => isSessionLogFileName(name))
        .sort();
    } catch {
      return { bytes, row: { unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 } };
    }
    if (localNames.length === 0) {
      // 目录在、却没有会话日志：不是「新增」，也不是「一致」——如实说读不出可比对内容
      return { bytes, row: { unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 } };
    }
    let pairs = packStreams.filter((stream) => localNames.includes(stream.name));
    // 未配对的本地日志（本机多出一份代际日志）**必须参与判定**：只比同名文件会把
    // 「本机整份日志都是新增」误判成 identical / packAhead，从而少报覆盖风险。
    if (pairs.length < packStreams.length || pairs.length < localNames.length) {
      if (packStreams.length === localNames.length) {
        // 份数相同、名字不同（代际命名差异）⇒ 排序后一一对应，两侧内容都进比对
        const sortedPack = [...packStreams].sort((a, b) => a.name.localeCompare(b.name));
        pairs = sortedPack.map((stream, index) => (
          { ...stream, name: localNames[index] ?? '' }
        ));
      } else {
        // 份数都对不上（本机多/少一份日志）：无从对应，绝不猜成「一致」
        return { bytes, row: { unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 } };
      }
    }
    const diffs: EventStreamDiff[] = [];
    let unreadable = false;
    for (const pair of pairs) {
      const localRel = localDir + '/' + pair.name;
      try {
        const localAbs = this.absoluteLogPath(ctx, localRel);
        // 两侧都能落盘读时走文件流：2 GiB 日志的 public 前缀比对也不占内存
        if (pair.path !== undefined && localAbs !== null) {
          bytes += (await stat(localAbs)).size;
          diffs.push(await compareEventStreamsStreamingAsync(
            iterateCanonicalLinesFromFile(pair.path),
            iterateCanonicalLinesFromFile(localAbs),
          ));
          continue;
        }
        const localBytes = await ctx.fs.readFile(localRel);
        bytes += localBytes.byteLength;
        // 第二遍：逐条比对。两侧都是迭代器 —— 只有「公共前缀 + 与差异条数相关」的状态驻留内存。
        const packLines = pair.path !== undefined && pair.bytes === undefined
          ? iterateCanonicalLinesFromFile(pair.path)
          : asAsyncLines(iterateCanonicalLines(pair.bytes as Uint8Array));
        diffs.push(await compareEventStreamsStreamingAsync(packLines, asAsyncLines(iterateCanonicalLines(localBytes))));
      } catch {
        unreadable = true;
        break;
      }
    }
    if (unreadable) return { bytes, row: { unitId: unit, verdict: 'unreadable', packEvents, localEvents: 0 } };
    return { bytes, row: aggregateSessionRows(unit, diffs) };
  }

  /** 会话文件的绝对路径（只在 $DSH_HOME 真实存在时给出；内存 fs / 测试环境返回 null）。 */
  private absoluteLogPath(ctx: HostContext, rel: string): string | null {
    if (typeof ctx.homeDir !== 'string' || ctx.homeDir === '') return null;
    try {
      const abs = join(ctx.homeDir, rel);
      return existsSync(abs) ? abs : null;
    } catch {
      return null;
    }
  }

  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const result = await super.applyItem(item, ctx);
    // 只累计「本次导入（同一 ImportContext）」写成功的数量 —— 见 writtenSessionFiles 的说明。
    if (result.ok) {
      writtenSessionFiles.set(ctx, (writtenSessionFiles.get(ctx) ?? 0) + 1);
      const ref = item.target?.ref;
      if (ref !== undefined && ref !== '') {
        let units = writtenSessionUnits.get(ctx);
        if (units === undefined) {
          units = new Set<string>();
          writtenSessionUnits.set(ctx, units);
        }
        units.add(toPosixRel(this.unitIdOf(ref)));
      }
    }
    return result;
  }

  /**
   * 目标机上是否存在该会话单元的**任何文件**（ui-F1 的判据）。
   *
   * 用途：归位失败且宿主报 `unavailable` 时，区分「目录不存在（本次没写它）」与「真的搬不动」。
   * 目录列表都读不到（门面抛错）按「不确定」处理 → 返回 true：保守地保留原有的硬失败上报，
   * 绝不把一次真实的搬迁失败悄悄降级成成功。
   */
  private async unitOnTargetDisk(ctx: ImportContext, unit: string): Promise<boolean> {
    try {
      const listing = await listFilesDetailed(ctx.target.fs, this.baseDir + '/' + unit);
      return listing.paths.length > 0;
    } catch {
      return true;
    }
  }

  async finalizeApply(ctx: ImportContext): Promise<ApplyResult[]> {
    const data = ctx.sections.get('sessions') as FilesSection | undefined;
    if (data === undefined || !Array.isArray(data.files)) return [];
    // T2：DSH 的会话列表在**启动期**读取（会话注册表 + 工作区投影都在进程启动时建立），
    // 所以写入会话后必须显式提示「重启 DSH 才会出现」。生态同类插件（dsh-chatsync）同结论。
    // 位置放在收尾结果的最前：它是本次会话导入的**唯一必读提示**，不该被逐会话明细淹没。
    const writtenCount = writtenSessionFiles.get(ctx) ?? 0;
    const restartNotice: ApplyResult[] = writtenCount > 0
      ? [{
          ok: true,
          needsRestart: true,
          message: ctx.msg('import.sessionsNeedRestart', { count: String(writtenCount) }),
        }]
      : [];
    const byUnit = new Map<string, FilesSection['files']>();
    for (const file of data.files) {
      const unit = toPosixRel(this.unitIdOf(file.relativePath));
      const list = byUnit.get(unit) ?? [];
      list.push(file);
      byUnit.set(unit, list);
    }
    // 父对话缺席的子代理会话：先如实告警（这是数据层面的结论，与本机有没有归位能力无关）
    const results: ApplyResult[] = [...restartNotice, ...await this.orphanSubagentWarnings(ctx, byUnit)];
    const store = ctx.target.sessions;
    if (store?.readLogCwd === undefined || store.relocateDir === undefined) return results;
    const mappings = ctx.pathMappings ?? [];
    const rewrite = store.rewriteLogDir;
    const reindex = store.reindexSessionHeader;
    // ui-F1：本次没有写过的单元（用户取消勾选 / 未进计划）不做归位与改写判定 ——
    // 「目录不存在」是它的正常形态，不是失败。appliedUnits 缺省（整批都没走 applyItem，
    // 例如用户取消全部会话或单测直接调用）时保持既有行为：按载荷逐单元判定。
    const appliedUnits = writtenSessionUnits.get(ctx);
    for (const [unit, files] of byUnit) {
      if (appliedUnits !== undefined && !appliedUnits.has(unit)) continue;
      let cwd: string | undefined;
      for (const file of files) {
        const name = toPosixRel(file.relativePath).split('/').pop() ?? '';
        if (!isSessionLogFileName(name)) continue;
        const external = ctx.externalEntries?.get(toPosixRel(file.relativePath));
        try {
          // 旁路条目没有内存字节：首帧 cwd 从临时文件读（仍只读首帧窗口）
          cwd = external !== undefined
            ? (await readLogHeaderFromFile(external.path))?.cwd
            : store.readLogCwd(file.data);
        } catch {
          cwd = undefined;
        }
        if (cwd !== undefined && cwd !== '') break;
      }
      if (cwd === undefined || cwd === '') continue;
      const parts = unit.split('/');
      const current = parts[0] ?? '';
      const sessionDir = parts[1] ?? '';
      if (current === '' || sessionDir === '') continue;
      const dirRel = current + '/' + sessionDir;
      // ① 命中路径映射 → 同一条映射也改会话首帧（用户只填一次）
      const mapped = applyPathMapping(cwd, mappings);
      if (mapped !== null) {
        // 写进首帧的 cwd 必须与 DSH 工作区记录里的 path **逐字一致**（issue #45 不变量）：
        // 工作区一侧由 DSH 按 realpath 落库（Windows 上是反斜杠原生形），而 applyPathMapping 的
        // 输出统一是正斜杠 —— 直接写进去两边只差分隔符，如今全靠 DSH 的 realpath 兜着
        // （真机实测：能列出、重启不被剪，但任何按字符串比较的校验都会判不一致）。
        const mappedNative = toNativePath(mapped, ctx.targetPlatform);
        const expectedMapped = projectKeyOf(mappedNative);
        if (rewrite === undefined) {
          results.push({ ok: false, warning: true, message: ctx.msg('import.sessionRewriteFailed', { unit, reason: 'unavailable' }) });
          continue;
        }
        const rewritten = await rewrite.call(store, dirRel, mappedNative);
        if (!rewritten.ok) {
          results.push({ ok: false, warning: true, message: ctx.msg('import.sessionRewriteFailed', { unit, reason: rewritten.reason ?? 'unavailable' }) });
          continue;
        }
        // ② 目录必须跟着 header 一起归位
        if (current !== expectedMapped) {
          const moved = await store.relocateDir(dirRel, expectedMapped);
          if (!moved.moved && moved.reason !== 'already-there') {
            // ③ 搬不动 → 回滚首帧，绝不留半套
            let back: { ok: boolean } = { ok: false };
            try {
              back = await rewrite.call(store, dirRel, cwd);
            } catch {
              back = { ok: false };
            }
            results.push({
              ok: false,
              ...(back.ok ? { warning: true } : {}),
              message: ctx.msg(back.ok ? 'import.sessionRewriteRolledBack' : 'import.sessionRewriteRollbackFailed', { unit, reason: moved.reason ?? 'unavailable' }),
            });
            continue;
          }
          recordRelocatedProjectKey(ctx, unit, expectedMapped);
        }
        // 注册表内存里可能仍是旧 cwd（改写后 attachSession 会拿旧值校验）→ 尽力刷新，但失败
        // **必须说出来**：索引没刷新时列表里仍是旧路径，用户会以为会话没搬/丢了。这是一条
        // warning（会话字节已经正确落盘并归位），不是硬失败 —— 绝不能因为索引没刷成就把整笔
        // 导入回滚掉。
        if (reindex !== undefined) {
          try {
            await reindex.call(store, sessionDir);
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            results.push({ ok: false, warning: true, message: ctx.msg('import.sessionReindexFailed', { unit, reason }) });
          }
        }
        results.push({ ok: true, message: ctx.msg('import.sessionRewritten', { unit, from: cwd, to: mappedNative, key: expectedMapped }) });
        continue;
      }
      // ② 未命中映射 → 原有位置护栏（只搬目录，不改内容）
      const expected = projectKeyOf(cwd);
      if (current === expected) continue;
      const moved = await store.relocateDir(dirRel, expected);
      if (moved.moved) {
        recordRelocatedProjectKey(ctx, unit, expected);
        results.push({ ok: true, message: ctx.msg('import.sessionRelocated', { unit, from: current, to: expected }) });
      } else if (moved.reason === 'unavailable' && !(await this.unitOnTargetDisk(ctx, unit))) {
        // ui-F1：目录在目标机上根本不存在 ⇒ 本次没有它的数据（用户取消勾选 / 未写盘）。
        // 没有可归位的东西，绝不能记硬失败（会 no-op 地触发 rollbackOnError 整体回滚）。
        continue;
      } else {
        results.push({ ok: false, message: ctx.msg('import.sessionRelocateFailed', { unit, reason: moved.reason ?? 'unavailable' }) });
      }
    }
    return results;
  }
}
