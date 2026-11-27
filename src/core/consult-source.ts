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

/** 文件分区文本扫描的切片大小（按整行切，见 `ReadSession.scanTextByLine`）。 */
const SCAN_SLAB_BYTES = 1024 * 1024;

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

  /** 中央目录声明的解压字节（内存判据用）。 */
  declaredSizes(): number[] {
    return this.archive.entries().map((m) => m.uncompressedSize);
  }

  /** 流式算条目摘要（不整条驻留）。 */
  async digest(name: string): Promise<string> {
    return (await this.bounded(this.archive.readEntryDigest(name))).sha256;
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
   * 流式扫描一个条目的文本：按**整行**切片回调（`text` + 该片第一行的绝对行号）。
   *
   * 为什么按行切：`scanText` 的命中形如 `line:N`，跨块拼行会把行号算错；按 '\n' 切保证每片
   * 都是完整行，绝对行号 = 累计已完成行数 + 片内行号。
   */
  async scanTextByLine(name: string, onSlab: (text: string, baseLine: number) => void): Promise<number> {
    let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    let baseLine = 0;
    let total = 0;
    await this.consume(name, (chunk) => {
      total += chunk.length;
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      if (pending.length < SCAN_SLAB_BYTES) return;
      const cut = pending.lastIndexOf(0x0a);
      if (cut < 0) return; // 单行超过切片：继续攒（单条目上限由 ZIP 读侧限额兜底）
      const slab = pending.subarray(0, cut + 1);
      pending = Buffer.from(pending.subarray(cut + 1));
      onSlab(slab.toString('utf8'), baseLine);
      baseLine += countNewlines(slab);
    });
    if (pending.length > 0) onSlab(pending.toString('utf8'), baseLine);
    return total;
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
    const manifest = await readManifest(session);
    const checksums = await readChecksums(session);
    const sections = await readSections(session, manifest.manifest);
    const sensitiveHits = await scanSensitive(session, sections.sections, highEntropy);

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
      checksums: checksums.checksums,
      checksumIssues: checksums.checksumIssues,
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
 * 3. checksums（捕获不匹配，不抛错）。
 *
 * 摘要**流式**逐条算（`readEntryDigest`）：旧实现把包内每个条目都读成 Buffer 攒进
 * `Map<string, Uint8Array>`，470 MB 的包就是第二份 470 MB 常驻 —— 完整性校验只需要摘要。
 */
async function readChecksums(session: ReadSession): Promise<{ checksums: Record<string, string> | null; checksumIssues: string[] }> {
  const checksumIssues: string[] = [];
  if (!session.has(CHECKSUMS_FILE)) return { checksums: null, checksumIssues };
  try {
    const table = parseChecksumsTable(await session.text(CHECKSUMS_FILE, CHECKSUMS_MAX_BYTES));
    const digests = new Map<string, string>();
    for (const relPath of Object.keys(table)) {
      if (!session.has(relPath)) continue; // 表里有、包里没有 → verifyChecksumsByDigest 报 missing
      try {
        digests.set(relPath, await session.digest(relPath));
      } catch (err) {
        // 坏条目（CRC / 尺寸 / 解不开）：摘要缺席 → 由 missing 报出，不让整包失败。
        // 但总预算耗尽不是「坏条目」：那一条必须上抛，否则超时会被静默改写成「条目缺失」。
        if (session.expired()) throw err;
      }
    }
    const result = verifyChecksumsByDigest(digests, table);
    for (const m of result.mismatches) checksumIssues.push(engineMsg('core.consult.hashMismatch', { name: m }));
    for (const m of result.missing) checksumIssues.push(engineMsg('core.consult.entryMissing', { name: m }));
    return { checksums: result.ok ? table : null, checksumIssues };
  } catch (err) {
    checksumIssues.push(errorText(err));
    return { checksums: null, checksumIssues };
  }
}

/** 4. 提取分区（捕获缺失/不可解析；文件分区只留摘要） */
async function readSections(
  session: ReadSession,
  manifest: Manifest | null,
): Promise<{
  sections: Map<SectionId, unknown>;
  sectionFiles: Map<string, ConsultSectionFileSummary>;
  missingSections: SectionId[];
}> {
  const sections = new Map<SectionId, unknown>();
  const sectionFiles = new Map<string, ConsultSectionFileSummary>();
  const missingSections: SectionId[] = [];
  if (manifest === null) return { sections, sectionFiles, missingSections };

  for (const [sid, enabled] of Object.entries(manifest.sections) as [SectionId, boolean][]) {
    if (!enabled) continue;
    if (isFileSection(sid)) {
      const prefix = SECTION_FILE_PREFIXES[sid]!;
      for (const name of session.names()) {
        if (!name.startsWith(prefix) || name === prefix) continue;
        const rel = name.slice(prefix.length);
        if (rel === '' || rel.endsWith('/')) continue;
        // 只留摘要：字节不再驻留（`sectionFiles` 除本模块外无消费方，评分只读 `sections`）
        const bytes = await session.scanTextByLine(name, () => undefined);
        sectionFiles.set(`${sid}/${rel}`, { bytes });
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
    } catch {
      missingSections.push(sid);
    }
  }
  return { sections, sectionFiles, missingSections };
}

/** 5. 敏感暴露面（结构化分区 `scanAndRedact` + 文件分区流式 `scanText`） */
async function scanSensitive(
  session: ReadSession,
  sections: Map<SectionId, unknown>,
  highEntropy: boolean,
): Promise<ConsultSourceData['sensitiveHits']> {
  const sensitiveHits: ConsultSourceData['sensitiveHits'] = [];
  for (const [sid, data] of sections) {
    const { hits } = scanAndRedact(data, { highEntropy });
    for (const h of hits) sensitiveHits.push({ path: `${sid}:${h.path}`, field: h.field });
  }
  for (const name of session.names()) {
    const isFileEntry = Object.entries(SECTION_FILE_PREFIXES).some(
      ([, prefix]) => prefix !== undefined && name.startsWith(prefix) && name !== prefix && !name.endsWith('/'),
    );
    if (!isFileEntry) continue;
    await session.scanTextByLine(name, (text, baseLine) => {
      for (const h of scanText(text, { highEntropy })) {
        const local = Number.parseInt(h.path.slice('line:'.length), 10);
        const abs = Number.isFinite(local) ? baseLine + local : baseLine + 1;
        sensitiveHits.push({ path: `${name}:line:${abs}`, field: h.field });
      }
    });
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
