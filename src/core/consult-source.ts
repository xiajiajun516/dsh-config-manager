/**
 * 迁移前咨询的源读取（Phase 7，只读分析层）。
 *
 * 把 3 种可迁移源（export-zip / local-snapshot / remote-snapshot）归一化为
 * `ConsultSourceData`，供 `computeConsultReport` 评分。本模块**只读**：
 *  - 只读**中央目录 + 按需分块**解压（`openZipFile` 文件后端，整包不进内存）；
 *  - 复用安全/schema 工具（parseManifest / parseChecksumsTable / verifyChecksumsByDigest /
 *    parseJsonSafe / scanAndRedact / scanText）；
 *  - 可迁移性经宿主注入的 `computeMigratability`（analyzeImport / createImportPlan，零写入）。
 *
 * **限额按包族取**（RT-4 的反转结论）：export-zip 与 remote-snapshot 都是本插件自己的产物
 * （`src/sync/snapshot-zip.ts` 的 `writeZip` 写、`BUNDLE_ZIP_LIMITS` 读），一律 BUNDLE；
 * 外部来源（市场包 / 恢复包 / CLI 审计）才守 DEFAULT。读侧与写侧必须是**同一份**限额 ——
 * 否则「自己导出的备份包，自己的咨询读不回」：470 MB 的合法包在 DEFAULT 的
 * `maxCompressedBytes`（200 MiB）上直接抛 `utils.zip.compressedTotalExceeded`。
 *
 * **失败语义**：解析 / 读取失败进专属字段 `zipParseFailure`；`zipSlipIssues` 只装**真正的**
 * 路径越界。两者曾共用同一个槽位，于是「压缩总量超过上限」被界面渲染成「ZIP 路径越界」，
 * 用户拿到的是假线索（真实原因一个字都没露）。
 *
 * READ-ONLY 磁盘边界：临时 ZIP 可写但必须净空（调用方负责 try/finally 清理）；
 * 配置 / 快照存储 / journal 零写。
 */
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { CHECKSUMS_FILE, MANIFEST_FILE, parseManifest, validateManifest, type ManifestIssue } from '../schema/manifest.ts';
import { SECTION_JSON_PATHS, SECTION_FILE_PREFIXES, isFileSection } from '../schema/config.ts';
import { BUNDLE_ZIP_LIMITS, openZipFile, type ZipArchive, type ZipSafetyLimits } from '../utils/zip.ts';
import { parseChecksumsTable } from '../security/integrity.ts';
import { verifyChecksumsByDigest } from '../utils/hashing.ts';
import { parseJsonSafe } from '../utils/json.ts';
import { utilsMsg } from '../utils/messages-utils.ts';
import { scanAndRedact, scanText } from '../security/secret-scanner.ts';
import { assertBundlePeakBytes, estimateStreamedImportPeakBytes, type BundleMemoryBudget } from './bundle-memory.ts';
import type { Manifest, SectionId } from '../schema/types.ts';
import type { ConsultSectionFileSummary, ConsultSourceData, ConsultSourceRef, MigratabilityResult } from './migration-consult.ts';
import { engineMsg } from './messages-core.ts';

/**
 * 咨询读 ZIP 的默认限额 = `BUNDLE_ZIP_LIMITS`（本插件自己的产物）。
 *
 * 导出单一常量而不是在函数里直接写常量名：`tests/bundle-limits-wiring.test.ts` 用它钉住
 * 「咨询的默认限额就是备份包读侧限额」，改动这两个常量之一都要红。
 */
export const CONSULT_SOURCE_ZIP_LIMITS: ZipSafetyLimits = BUNDLE_ZIP_LIMITS;

/**
 * 一次咨询的 ZIP 读取总时长上限（缺省 10 分钟）。
 *
 * 为什么必须有：文件后端的读取量随包线性增长（checksums 全量摘要 + 文件分区全量文本扫描），
 * 磁盘慢 / 包巨大时只读端点会长时间占住事件循环外的 I/O 与宿主的那条请求。取 10 分钟是因为
 * 路由侧 `withImportReadTimeout` 是 15 分钟 —— 这条先到，用户拿到的才是「读包超时」这个
 * 具体原因，而不是笼统的导入超时。
 */
export const CONSULT_SOURCE_READ_TIMEOUT_MS = 10 * 60_000;

/** manifest / checksums / 分区 JSON 的**单条目**读取上限（超限即降级，不当成硬失败）。 */
const MANIFEST_MAX_BYTES = 4 * 1024 * 1024;
const CHECKSUMS_MAX_BYTES = 32 * 1024 * 1024;
const SECTION_JSON_MAX_BYTES = 64 * 1024 * 1024;

/**
 * 文件分区文本扫描的切片大小（按整行切，见 `LineSlabber`）。
 *
 * 取 64 MiB（= `STREAM_CHUNK_BYTES`，一个 chunk 一片）：切小**更慢** —— `scanText` 的每次
 * 调用都有实打实的固定成本，493 MB 的包实测 64 MiB/片 31.9 s，1 MiB/片 59.9 s（同一份字节、
 * 同样命中 48 处）。切片只为「行号可还原」，不是为了省内存。
 */
const SCAN_SLAB_BYTES = 64 * 1024 * 1024;

/** 探测文案模板用的哨兵条目名（见 `isUnsafeEntryName`）。 */
const PROBE_ENTRY_NAME = '@@consult-probe@@';

/**
 * 受控区内「**源本身**不可用」的 fs 错误码（路由据此给 400；ENOENT / ENOTDIR 另有 404）。
 *
 * 与「包读不出来」是两件事：源不可用必须原样上抛，由路由给结构化 404/400 —— 绝不能吞成
 * `zipParseFailure`，否则尾随空格 / 目录自身这类路径会被报成「备份包损坏」，还会把 fs 原文
 * （含服务端绝对路径）写进给浏览器看的报告里。
 */
export const CONSULT_SOURCE_UNREADABLE_CODES: readonly string[] = ['EACCES', 'EPERM', 'EISDIR', 'EBADF', 'EINVAL'];

/** 源不可用（路径不存在 / 读不了）⇒ 上抛；其余才归「包读不出来」。 */
export function isConsultSourceUnreadable(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === 'ENOENT' || code === 'ENOTDIR') return true;
  return typeof code === 'string' && CONSULT_SOURCE_UNREADABLE_CODES.includes(code);
}

export interface ConsultSourceReaderOptions {
  /** 计算可迁移性（宿主注入；缺省 null = 不评估） */
  computeMigratability?: (zipPath: string) => Promise<MigratabilityResult>;
  /** 高熵扫描开关（固定 true 保证确定性；缺省 true） */
  highEntropy?: boolean;
  /** ZIP 读侧限额（缺省 `CONSULT_SOURCE_ZIP_LIMITS` = BUNDLE；测试注入小值用） */
  limits?: ZipSafetyLimits;
  /** 读取总时长上限毫秒（缺省 `CONSULT_SOURCE_READ_TIMEOUT_MS`） */
  timeoutMs?: number;
  /**
   * 整包内存预算闸门（缺省读 `os.freemem()`）。与 Analyzer / Exporter 同一注入点：
   * 测试给小 `freeBytes` 触发，不必真的吃掉几个 GiB。
   */
  memoryBudget?: BundleMemoryBudget;
}

/* ---------------- 有界读会话 ---------------- */

/** Buffer 里 '\n' 的个数（= 已完成的行数，用于跨切片还原绝对行号）。 */
function countNewlines(bytes: Buffer): number {
  let count = 0;
  for (let i = 0; i < bytes.length; i += 1) if (bytes[i] === 0x0a) count += 1;
  return count;
}

/** 二进制探测窗口（前 4 KiB 出现 NUL 即视为二进制，不按文本扫描）。 */
const BINARY_SNIFF_BYTES = 4096;

/**
 * 是否二进制内容 —— 判据与导出侧的 `scanFileSectionText`（`src/core/exporter.ts:135`）**同一套**：
 * 前 4 KiB 出现 NUL ⇒ 不是 UTF-8 文本 ⇒ 不做文本扫描。
 *
 * 为什么必须跳过：文本扫描对二进制无意义且必然误报，而代价是实打实的 —— 493 MB 的包里
 * 单个 `dsh-runtimes/.../node.exe` 号称「一行」，`scanText` 在这条 90 MB 的「行」上正则
 * 跑了 **20.8 s**（占整个 pass 的三分之一）。
 */
function isBinaryChunk(chunk: Buffer): boolean {
  const n = Math.min(chunk.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < n; i += 1) if (chunk[i] === 0) return true;
  return false;
}

/**
 * 把流式 chunk 切成**整行**切片（`SCAN_SLAB_BYTES` 粒度），回调 `(text, baseLine)`。
 *
 * 为什么按行切：`scanText` 的命中形如 `line:N`，跨块拼行会把行号算错；按 '\n' 切保证每片
 * 都是完整行，绝对行号 = 累计已完成行数 + 片内行号。
 *
 * 为什么是独立的类而不是每条目内联：摘要与敏感扫描必须在**同一个** pass 里跑（见 `scanEntries`），
 * 两条读取路径共用这一份切片逻辑，才不会有「一处修了行号、另一处没修」。
 */
class LineSlabber {
  private parts: Buffer[] = [];
  private size = 0;
  private baseLine = 0;
  private total = 0;
  private stalled = false;
  private readonly onSlab: (text: string, baseLine: number) => void;

  constructor(onSlab: (text: string, baseLine: number) => void) {
    this.onSlab = onSlab;
  }

  push(chunk: Buffer): void {
    this.total += chunk.length;
    this.parts.push(chunk);
    this.size += chunk.length;
    if (this.size >= SCAN_SLAB_BYTES && !this.stalled) this.drain();
  }

  /**
   * 拼够一片就切：切片粒度固定为 `SCAN_SLAB_BYTES`，每条目最多一次 `Buffer.concat`。
   *
   * 两个都在这里踩过的坑，别再改回去：
   *  - `Buffer.lastIndexOf` 是「从 0 扫到 byteOffset」，**必须**先在 `subarray` 窗口里查，
   *    否则每片白扫 64 MiB（实测把 32 s 的 pass 变成 780 s CPU）；
   *  - 窗口里找不到换行（超长单行 / 无换行的二进制）必须 `stalled` 并停手攒到 `flush()`，
   *   否则把同一段原样塞回 `parts` 会**死循环**。
   */
  private drain(): void {
    let buf: Buffer = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts, this.size);
    this.parts = [];
    this.size = 0;
    for (;;) {
      if (buf.length < SCAN_SLAB_BYTES) break;
      const cut = buf.subarray(0, SCAN_SLAB_BYTES).lastIndexOf(0x0a);
      if (cut <= 0) {
        this.stalled = true;
        break;
      }
      const slab = buf.subarray(0, cut + 1);
      this.onSlab(slab.toString('utf8'), this.baseLine);
      this.baseLine += countNewlines(slab);
      buf = buf.subarray(cut + 1);
    }
    if (buf.length > 0) {
      this.parts.push(buf);
      this.size = buf.length;
    }
  }

  flush(): void {
    if (this.size === 0) return;
    const buf = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts, this.size);
    this.parts = [];
    this.size = 0;
    this.onSlab(buf.toString('utf8'), this.baseLine);
    this.baseLine += countNewlines(buf);
  }

  get bytes(): number {
    return this.total;
  }
}

/**
 * 一次咨询的 ZIP 读取会话：所有条目读取都挂同一个 deadline。
 *
 * 为什么不是每步一个 `withTimeout`：整包读取由成百上千次条目读组成，单步超时挡不住
 * 「每步都刚好没超」的总体拖长。这里只有**一个**总预算。
 *
 * 超时**不中断**底层流：`readEntryStream` 的生产者在消费者提前退出时会被背压永远挂住并
 * 泄漏 fd（`AsyncChunkQueue` 的 highWater 语义），所以 `bounded()` 只是不再等待，让那条流
 * 自己跑完释放句柄。对只读扫描而言，这比泄漏 fd 便宜。
 */
class ReadSession {
  private readonly archive: ZipArchive;
  private readonly timeoutMs: number;
  private readonly deadline: number;

  constructor(archive: ZipArchive, timeoutMs: number) {
    this.archive = archive;
    this.timeoutMs = timeoutMs;
    this.deadline = Date.now() + timeoutMs;
  }

  private timeoutError(): Error {
    const minutes = Math.max(1, Math.round(this.timeoutMs / 60_000));
    return new Error(engineMsg('core.consult.zipReadTimeout', { minutes }));
  }

  private remaining(): number {
    const left = this.deadline - Date.now();
    if (left <= 0) throw this.timeoutError();
    return left;
  }

  /** 总预算是否已耗尽（用于把「超时」与「这条读不出来」分开）。 */
  expired(): boolean {
    return Date.now() >= this.deadline;
  }

  private async bounded<T>(pending: Promise<T>): Promise<T> {
    const left = this.remaining();
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { reject(this.timeoutError()); }, left);
      timer.unref();
      pending.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error: unknown) => { clearTimeout(timer); reject(error); },
      );
    });
  }

  has(name: string): boolean {
    return this.archive.has(name);
  }

  names(): string[] {
    return this.archive.names();
  }

  /** 中央目录声明的「条目名 → 解压字节」（内存判据与文件分区摘要共用，免二次解压）。 */
  declaredSizeByName(): Map<string, number> {
    return new Map(this.archive.entries().map((m) => [m.name, m.uncompressedSize]));
  }

  /** 流式消费一个条目（调用方保证 `onChunk` 不抛错，避免生产者半途被弃）。 */
  private async consume(name: string, onChunk: (chunk: Buffer) => void): Promise<void> {
    await this.bounded((async (): Promise<void> => {
      for await (const chunk of this.archive.readEntryStream(name)) onChunk(chunk);
    })());
  }

  /**
   * 有界读取一个条目的文本（JSON 条目用）。
   *
   * 超过 `maxBytes` 时**仍把整条读完**（只是不再攒字节）—— 半途退出会让生产者挂住，见类注释。
   */
  async text(name: string, maxBytes: number): Promise<string> {
    const parts: Buffer[] = [];
    let size = 0;
    let overflow = false;
    await this.consume(name, (chunk) => {
      if (overflow) return;
      size += chunk.length;
      if (size > maxBytes) {
        overflow = true;
        return;
      }
      parts.push(chunk);
    });
    if (overflow) throw new Error(engineMsg('core.consult.entryTooLarge', { name, max: Math.round(maxBytes / (1024 * 1024)) }));
    return Buffer.concat(parts).toString('utf8');
  }

  /**
   * 流式读取一个条目：每个 chunk 回调一次（不攒整条、不落盘）。
   *
   * 供一次 pass 里**同时**喂摘要与文本扫描（见 `scanEntries`）——那是本模块唯一的整包 pass。
   */
  async stream(name: string, onChunk: (chunk: Buffer) => void): Promise<void> {
    await this.consume(name, onChunk);
  }
}

/* ---------------- 失败分类 ---------------- */

/**
 * 该解析错误是否是**真正的路径越界**（`utils.zip.unsafeEntryName`）。
 *
 * 为什么用哨兵探针而不是正则匹配文案：错误 message 是本地化文案（`utilsMsg`），拿中文/英文
 * 子串或裸 `utils.zip.*` 键名去匹配都会在多语言下漂移；「模板原文的前后缀 + 哨兵名」与语言
 * 无关 —— 只要 `{name}` 的位置不变就恒成立。
 */
function isUnsafeEntryName(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const probe = utilsMsg('utils.zip.unsafeEntryName', { name: PROBE_ENTRY_NAME });
  const at = probe.indexOf(PROBE_ENTRY_NAME);
  if (at <= 0) return false;
  const head = probe.slice(0, at);
  const tail = probe.slice(at + PROBE_ENTRY_NAME.length);
  return error.message.startsWith(head) && error.message.endsWith(tail);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/* ---------------- 导出 ZIP 源 ---------------- */

/** 从导出 ZIP 读取并归一化源数据（只读） */
export async function readExportZipSource(
  ref: ConsultSourceRef,
  zipPath: string,
  opts: ConsultSourceReaderOptions = {},
): Promise<ConsultSourceData> {
  const highEntropy = opts.highEntropy ?? true;
  const limits = opts.limits ?? CONSULT_SOURCE_ZIP_LIMITS;
  const timeoutMs = opts.timeoutMs ?? CONSULT_SOURCE_READ_TIMEOUT_MS;

  // 1. 源形态先行：目录在 Windows 上能过 open，只会在解析阶段变成「不是合法的 ZIP 文件（体积过小）」
  //    这种误导文案；形态不符必须按 fs 语义上抛（路由 → 400 / 404）。
  if (!statSync(zipPath).isFile()) {
    throw Object.assign(new Error('EISDIR: illegal operation on a directory'), { code: 'EISDIR' });
  }

  // 2. 安全解析 ZIP：只读 EOCD + 中央目录，整包不进内存（条目名 / 重复名 / symlink /
  //    localOffset 越界 / 条目数 / 压缩总量 —— 判据与内存后端完全一致，同一份 parseCentralDirectory）
  let archive: ZipArchive;
  try {
    archive = openZipFile(zipPath, limits);
  } catch (err) {
    // 源不可用（不存在 / 读不了）不是包的问题：原样上抛，交给路由给 404 / 400
    if (isConsultSourceUnreadable(err)) throw err;
    return emptySource(ref, isUnsafeEntryName(err) ? [errorText(err)] : [], isUnsafeEntryName(err) ? null : errorText(err));
  }

  // 2. 峰值复核（文件后端口径，与 Analyzer.loadBundle 同一套判据）：不够就在解压任何条目之前拒绝
  assertBundlePeakBytes(
    estimateStreamedImportPeakBytes(archive.entries().map((m) => m.uncompressedSize)),
    opts.memoryBudget,
    engineMsg,
    'import',
  );

  const session = new ReadSession(archive, timeoutMs);
  try {
    // 只读三步 + **一次**整包 pass：
    //  - 4 manifest / 5 checksums 表原文 / 6 分区 JSON 与「文件分区有哪些条目」都只读少量条目；
    //  - 7 摘要与文本扫描合并到同一次 inflate（`scanEntries`）。
    // 为什么合并：整包 pass 的成本 = 解压 + 解码 + 逐行扫描，重复一次就是几十秒。旧实现先
    // 单独算摘要、再单独数文件分区字节、再单独扫文本 —— 同一个 493 MB 包要读三遍（实测
    // 6.2 s + 17.7 s + 34.2 s），而 analyze 的「提取 + 摘要同一次 inflate」只要 2.5 s。
    const manifest = await readManifest(session);
    const checksums = await readChecksums(session);
    const sections = await readSections(session, manifest.manifest);
    const pass = await scanEntries(session, checksums.table, sections.fileNames, highEntropy);
    const verdict = checksumVerdict(checksums, pass.digests);
    const sensitiveHits = [...scanStructured(sections.sections, highEntropy), ...pass.sensitiveHits];

    // 6. 可迁移性（宿主注入；零写入）
    const migratability = opts.computeMigratability !== undefined
      ? await opts.computeMigratability(zipPath)
      : null;

    return {
      source: ref,
      manifest: manifest.manifest,
      manifestIssues: manifest.manifestIssues,
      sections: sections.sections,
      sectionFiles: sections.sectionFiles,
      checksums: verdict.checksums,
      checksumIssues: verdict.checksumIssues,
      zipSlipIssues: [],
      zipParseFailure: null,
      encrypted: manifest.manifest?.security.encrypted ?? false,
      containsSecrets: manifest.manifest?.security.containsSecrets ?? false,
      sourceDsh: manifest.manifest?.source.dshVersion ?? '',
      sourcePlatform: manifest.manifest?.source.platform ?? '',
      schemaVersion: manifest.manifest?.schemaVersion ?? 0,
      missingSections: sections.missingSections,
      sensitiveHits,
      migratability,
    };
  } catch (err) {
    // 读侧失败（超时 / 条目解不开 / CRC 不符 / 内存不够）：结论落到「解析失败」，不冒充路径越界。
    if (isConsultSourceUnreadable(err)) throw err;
    return emptySource(ref, [], errorText(err));
  }
}

/** 解析 / 读取失败时的空源（只有 `zipParseFailure` 有内容，评分据此报 `integrity.zipParseFailed`）。 */
function emptySource(ref: ConsultSourceRef, zipSlipIssues: string[], zipParseFailure: string | null): ConsultSourceData {
  return {
    source: ref,
    manifest: null,
    manifestIssues: [],
    sections: new Map(),
    sectionFiles: new Map(),
    checksums: null,
    checksumIssues: [],
    zipSlipIssues,
    zipParseFailure,
    encrypted: false,
    containsSecrets: false,
    sourceDsh: '',
    sourcePlatform: '',
    schemaVersion: 0,
    missingSections: [],
    sensitiveHits: [],
    migratability: null,
  };
}

/* ---------------- 各步骤 ---------------- */

/** 2. manifest（捕获结构问题，不抛错） */
async function readManifest(session: ReadSession): Promise<{ manifest: Manifest | null; manifestIssues: ManifestIssue[] }> {
  if (!session.has(MANIFEST_FILE)) {
    return { manifest: null, manifestIssues: [{ path: '$', message: engineMsg('core.consult.manifestMissing'), severity: 'error' }] };
  }
  let raw: string;
  try {
    raw = await session.text(MANIFEST_FILE, MANIFEST_MAX_BYTES);
  } catch (err) {
    // 总预算耗尽不是「manifest 坏了」：超时必须整体落到 zipParseFailure，否则又会伪装成
    // 「manifest 缺失」这条假线索（T1 修的就是这个形状）。
    if (session.expired()) throw err;
    return { manifest: null, manifestIssues: [{ path: '$', message: errorText(err), severity: 'error' }] };
  }
  try {
    return { manifest: parseManifest(raw), manifestIssues: [] };
  } catch {
    // parseManifest 抛错 → 用 validateManifest 捕获具体问题
    try {
      return { manifest: null, manifestIssues: validateManifest(parseJsonSafe(raw)) };
    } catch {
      return { manifest: null, manifestIssues: [{ path: '$', message: engineMsg('core.consult.manifestUnparsable'), severity: 'error' }] };
    }
  }
}

/**
 * 3. checksums：**只读表原文并解析**（不碰任何条目字节）。
 *
 * 摘要校验挪到 `scanEntries` 的同一次 pass 里做（`checksumVerdict` 再比对）——
 * 旧实现为了算摘要把整包又解压了一遍（493 MB 包实测 6.2 s），而 analyze 早就
 * 「提取 + 摘要同一次 inflate」了，咨询没有理由比它多读一遍。
 */
interface ChecksumsRead {
  table: Record<string, string> | null;
  issues: string[];
}

async function readChecksums(session: ReadSession): Promise<ChecksumsRead> {
  const issues: string[] = [];
  if (!session.has(CHECKSUMS_FILE)) return { table: null, issues };
  try {
    return { table: parseChecksumsTable(await session.text(CHECKSUMS_FILE, CHECKSUMS_MAX_BYTES)), issues };
  } catch (err) {
    if (session.expired()) throw err;
    issues.push(errorText(err));
    return { table: null, issues };
  }
}

/** 摘要比对（`verifyChecksumsByDigest` 与 `verifyChecksums` 语义逐字等价，见 utils/hashing.ts） */
function checksumVerdict(
  read: ChecksumsRead,
  digests: ReadonlyMap<string, string>,
): { checksums: Record<string, string> | null; checksumIssues: string[] } {
  if (read.table === null) return { checksums: null, checksumIssues: [...read.issues] };
  const result = verifyChecksumsByDigest(digests, read.table);
  const checksumIssues: string[] = [...read.issues];
  for (const m of result.mismatches) checksumIssues.push(engineMsg('core.consult.hashMismatch', { name: m }));
  for (const m of result.missing) checksumIssues.push(engineMsg('core.consult.entryMissing', { name: m }));
  return { checksums: result.ok ? read.table : null, checksumIssues };
}

/** 4. 提取分区（捕获缺失/不可解析；文件分区只留摘要） */
async function readSections(
  session: ReadSession,
  manifest: Manifest | null,
): Promise<{
  sections: Map<SectionId, unknown>;
  sectionFiles: Map<string, ConsultSectionFileSummary>;
  missingSections: SectionId[];
  /** 文件分区在包内的**全部**条目名（下一步一次 pass 要扫它们） */
  fileNames: string[];
}> {
  const sections = new Map<SectionId, unknown>();
  const sectionFiles = new Map<string, ConsultSectionFileSummary>();
  const missingSections: SectionId[] = [];
  const fileNames: string[] = [];
  if (manifest === null) return { sections, sectionFiles, missingSections, fileNames };
  const names = session.names();
  const declared = session.declaredSizeByName();

  for (const [sid, enabled] of Object.entries(manifest.sections) as [SectionId, boolean][]) {
    if (!enabled) continue;
    if (isFileSection(sid)) {
      const prefix = SECTION_FILE_PREFIXES[sid]!;
      for (const name of names) {
        if (!name.startsWith(prefix) || name === prefix) continue;
        const rel = name.slice(prefix.length);
        if (rel === '' || rel.endsWith('/')) continue;
        // 只留摘要：字节不再驻留，也不再为了「数一下多大」把整条解压一遍 ——
        // 中央目录已经声明了 `uncompressedSize`，而这份摘要除本模块外无消费方（评分只读 `sections`）。
        sectionFiles.set(`${sid}/${rel}`, { bytes: declared.get(name) ?? 0 });
        fileNames.push(name);
      }
      sections.set(sid, { version: 1, files: [] });
      continue;
    }
    const jsonPath = SECTION_JSON_PATHS[sid];
    if (jsonPath === undefined) continue;
    if (!session.has(jsonPath)) {
      missingSections.push(sid);
      continue;
    }
    try {
      sections.set(sid, parseJsonSafe(await session.text(jsonPath, SECTION_JSON_MAX_BYTES)));
    } catch (err) {
      if (session.expired()) throw err;
      missingSections.push(sid);
    }
  }
  return { sections, sectionFiles, missingSections, fileNames };
}

/**
 * 5. **唯一的一次整包 pass**：摘要与文本扫描共用同一次 inflate。
 *
 * 每条目只解压一次，chunk 同时喂两件事：
 *  - 在 checksums 表里的条目 → 增量 SHA-256（`verifyChecksumsByDigest` 用）；
 *  - 文件分区条目 → `LineSlabber` 切整行 + `scanText`（绝对行号还原）。
 *
 * 语义与原「两条独立 pass」逐项等价：摘要对同一批字节、`scanText` 对同一批整行。
 * 差别只有一个：坏条目在摘要侧的失败仍降级成「条目缺失」（不让整包失败），而文件分区条目
 * 读不出来一律上抛 → `zipParseFailure`（旧实现里文件分区字节 pass 也是这么失败的）。
 */
async function scanEntries(
  session: ReadSession,
  table: Record<string, string> | null,
  fileNames: readonly string[],
  highEntropy: boolean,
): Promise<{ digests: Map<string, string>; sensitiveHits: ConsultSourceData['sensitiveHits'] }> {
  const digests = new Map<string, string>();
  const sensitiveHits: ConsultSourceData['sensitiveHits'] = [];
  const scanTargets = new Set(fileNames);
  const checksumTargets = new Set(table === null ? [] : Object.keys(table).filter((name) => session.has(name)));

  for (const name of new Set([...checksumTargets, ...scanTargets])) {
    const hash = checksumTargets.has(name) ? createHash('sha256') : null;
    let sniffed = false;
    let binary = false;
    const slabber = scanTargets.has(name)
      ? new LineSlabber((text, baseLine) => {
        for (const h of scanText(text, { highEntropy })) {
          const local = Number.parseInt(h.path.slice('line:'.length), 10);
          sensitiveHits.push({ path: `${name}:line:${Number.isFinite(local) ? baseLine + local : baseLine + 1}`, field: h.field });
        }
      })
      : null;
    // 二进制条目不扫（判据与导出侧一致）：解压照做，摘要照算，只是不喂文本扫描。
    const feed = (chunk: Buffer): void => {
      if (slabber === null || binary) return;
      if (!sniffed) {
        sniffed = true;
        if (isBinaryChunk(chunk)) {
          binary = true;
          return;
        }
      }
      slabber.push(chunk);
    };

    try {
      await session.stream(name, (chunk) => {
        hash?.update(chunk);
        feed(chunk);
      });
      slabber?.flush();
      if (hash !== null) digests.set(name, hash.digest('hex'));
    } catch (err) {
      // 文件分区条目读不出来 = 包坏了（旧实现里同样整包失败）；只有「纯摘要条目」才降级成缺失。
      if (slabber !== null) throw err;
      // 坏条目（CRC / 尺寸 / 解不开）：摘要缺席 → 由 missing 报出，不让整包失败。
      // 但总预算耗尽不是「坏条目」：那一条必须上抛，否则超时会被静默改写成「条目缺失」。
      if (session.expired()) throw err;
    }
  }
  return { digests, sensitiveHits };
}

/** 6. 结构化分区的敏感暴露面（文件分区已在 `scanEntries` 的同一次 pass 里扫过） */
function scanStructured(
  sections: Map<SectionId, unknown>,
  highEntropy: boolean,
): ConsultSourceData['sensitiveHits'] {
  const sensitiveHits: ConsultSourceData['sensitiveHits'] = [];
  for (const [sid, data] of sections) {
    const { hits } = scanAndRedact(data, { highEntropy });
    for (const h of hits) sensitiveHits.push({ path: `${sid}:${h.path}`, field: h.field });
  }
  return sensitiveHits;
}

/* ---------------- 非 ZIP 源（local-snapshot） ---------------- */

export interface LocalSnapshotSourceInput {
  /** 快照捕获的分区数据（按 adapter 分组；best-effort） */
  sections: Map<SectionId, unknown>;
  /** 快照完整性校验结果（verifySnapshot） */
  verify: { ok: boolean; reason?: string };
  /** 恢复计划（planRestore）→ 可迁移性 */
  restorePlan: { itemCount: number; conflicts: number; warnings: number; sections: SectionId[]; errors: string[] };
  /** 合成 manifest 的源信息（宿主 dshVersion/platform） */
  sourceDsh: string;
  sourcePlatform: string;
}

/**
 * 从本地快照（rollback 点）构建 ConsultSourceData。
 * 快照无导出 manifest → 用合成 manifest（schemaVersion=1，sections 来自捕获分区），
 * 避免「无导出 manifest」被误判为 compatibility/integrity critical。
 * 完整性 = verifySnapshot（blob hashes / metadataHash）；可迁移性 = planRestore。
 * 本分支**不解析 ZIP**（不做导出包限额措辞：快照是目录，读法完全不同）。
 */
export function buildLocalSnapshotSource(
  ref: ConsultSourceRef,
  input: LocalSnapshotSourceInput,
): ConsultSourceData {
  const sectionFlags = {} as Record<SectionId, boolean>;
  for (const sid of input.sections.keys()) sectionFlags[sid] = true;
  const manifest: Manifest = {
    schemaVersion: 1,
    exporter: { name: 'DSH Config Manager', version: 'snapshot' },
    source: { dshVersion: input.sourceDsh, platform: input.sourcePlatform as Manifest['source']['platform'], arch: 'unknown' },
    exportedAt: new Date().toISOString(),
    sections: sectionFlags,
    security: { containsSecrets: false, encrypted: false, encryption: null },
  };
  const manifestIssues = input.verify.ok ? [] : [{ path: '$', message: input.verify.reason ?? engineMsg('core.consult.snapshotIntegrityFailed'), severity: 'error' as const }];
  const checksumIssues = input.verify.ok ? [] : [input.verify.reason ?? engineMsg('core.consult.snapshotIntegrityFailed')];
  const migratability: MigratabilityResult = {
    ok: input.restorePlan.errors.length === 0,
    itemCount: input.restorePlan.itemCount,
    fatalConflicts: input.restorePlan.conflicts,
    warnings: input.restorePlan.warnings,
    sections: input.restorePlan.sections,
    errors: input.restorePlan.errors,
  };
  return {
    source: ref,
    manifest,
    manifestIssues,
    sections: input.sections,
    sectionFiles: new Map(),
    checksums: input.verify.ok ? {} : null,
    checksumIssues,
    zipSlipIssues: [],
    zipParseFailure: null,
    encrypted: false,
    containsSecrets: false,
    sourceDsh: input.sourceDsh,
    sourcePlatform: input.sourcePlatform,
    schemaVersion: 1,
    missingSections: [],
    sensitiveHits: [],
    migratability,
  };
}
