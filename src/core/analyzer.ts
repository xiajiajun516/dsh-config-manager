/**
 * 三段式核心（对齐设计 §5.1/§13.5）：
 *   analyzeImport()      → ImportAnalysis（纯计算，零写入）
 *   createImportPlan()   → ImportPlan（汇总 PlanItem + 冲突决策 + 路径映射；纯计算）
 *   executeImportPlan()  → ImportResult（快照 → 分阶段 apply → 校验 → 结果/回滚）
 *
 * Dry Run 保证：analyzeImport / createImportPlan 除读取 ZIP 字节外不做任何系统修改，
 * ZIP 以内存方式解析（不进磁盘），杜绝不可信输入在分析阶段落盘。
 */
import { randomBytes } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sha256File, sha256Hex } from '../utils/hashing.ts';
import { SECTION_IDS, isFileSection } from '../schema/config.ts';
import { MANIFEST_FILE, parseManifest } from '../schema/manifest.ts';
import {
  CURRENT_SCHEMA_VERSION, canImport, describeVersion, isSupported, isTooNew, needsMigration,
} from '../schema/versions.ts';
import { openZipFile, parseZip, type ZipArchive, type ZipSafetyLimits } from '../utils/zip.ts';
import type { BootSafetyReport } from './boot-safety.ts';
import type { FilesSection, Manifest, SectionId } from '../schema/types.ts';
import { DEFAULT_SENSITIVE_RELS, restoreVaultFiles } from '../security/vault.ts';
import { applyUnverifiedFileBlocks, unverifiedNoticeText } from '../security/unverified-file-blocks.ts';
import { UNVERIFIED_FILE_ENTRY_CODE } from '../security/integrity.ts';
import {
  createSnapshot, planItemWritesTarget, resolveFileTarget, resolveFileTargetRel, resolveFileTargetWithFs,
} from './backup.ts';
import { applyDuplicateTargetBlocks, applyTargetFence, planWriteOutcomeLine } from './target-fence.ts';
import { isCredentialConfigured } from './credential-status.ts';
import { rollback } from './rollback.ts';
import { extrasGapLines, extrasWriteGate, refusalOutcome } from './extras-import-hooks.ts';
import { clearCoverageAuditCache } from './coverage-audit.ts';
import { compatibilityReasons, computeCompatibility } from './validator.ts';
import { msgOf, type MsgFunc } from './messages.ts';
import {
  EXTERNAL_ENTRY_THRESHOLD, assertBundleMemory, assertBundlePeakBytes,
  estimateStreamedImportPeakBytes, type BundleMemoryBudget,
} from './bundle-memory.ts';
import { readFileChunked } from '../utils/fs-read-large.ts';
// 计划装配（createImportPlan 的纯计算半边）外提：analyzeWithPlan 要在同一次 analyzeBundle 之后
// 依次产出 analysis 与 plan，而本文件受 1400 行体量棘轮约束 —— 依赖方向单行：analyzer → analyzer-plan。
import { buildPlanFromAnalyzed } from './analyzer-plan.ts';
import { toIneffectiveItems } from './analyzer-ineffective.ts';
// 可执行文件清单（§19.6）：扩展名表与分区归属的单一来源，规则与理由见该模块文件头。
import {
  executableEntriesOf,
  type ImportAnalysisWithExecutables,
  type ImportResultWithExecutables,
} from './executable-entries.ts';
import { extractSectionsMerged, readChecksumsTable } from './analyzer-integrity.ts';
import type { EntryByteTap } from './analyzer-integrity.ts';
import { createConsultTextScan } from './consult-text-scan.ts';
import {
  resolveSessionCompare, resolveSessionFormats, sessionCompareWarnings,
  sessionFormatWarnings, sessionTornTailWarning,
} from './session-analyze.ts';
import type { AnalyzedBundle, Bundle, ConsultAnalysisBundle } from './bundle-types.ts';
import {
  ImportNotConfirmedError, ImportUserSkippedError, type ApplyResult, type ConfigAdapter,
  type ExecutedItem, type HostContext, type ImportAnalysis, type ImportContext,
  type ImportDecisions, type ImportPlan, type ImportResult,
  type FileSystemFacade, type PlanItem, type SessionFormatProbeResult,
  type TransactionSnapshotContext, type Snapshot, type SnapshotStore,
} from './types.ts';

/**
 * 导入执行**相位**（策略，不是分区清单）：只表达「谁必须排在后面」——
 *  - 1：MCP 配置（改完需重启才生效）；
 *  - 2：插件安装 / patch 行写入（副作用最大，历史上排在 MCP 之后）；
 *  - 3：尾段 —— 凭据状态、插件自身配置（低风险配置文件，设计 §5.4 的收尾）。
 * 未列出的分区一律相位 0（常规配置写入）。**新增分区无需改本表**。
 */
const APPLY_PHASE: Partial<Record<SectionId, 0 | 1 | 2 | 3>> = {
  mcp: 1,
  plugins: 2,
  credentialsStatus: 3,
  self: 3, // P1-1：self（插件自身配置）曾在手抄清单里漏掉 → 导入时被静默丢弃，现由派生兜住
};

/**
 * 执行阶段顺序（设计 §5.4：副作用大的 patch/安装最后）。导出供宿主生命周期等复用同一顺序。
 *
 * t30：分区全集来自注册表 `SECTION_IDS`（已按 applyOrder 升序），本数组只做**稳定排序**按相位分层 ——
 * 原先手抄的 13 项清单已删除，因此不再可能「漏抄一个分区 → 它的计划项被静默跳过」。
 * 与历史顺序的逐项等价由 core/backup-plan.test.ts 钉住（相位内保持注册表顺序 ⇒ 真实分区相对次序不变）。
 */
export const APPLY_ORDER: readonly SectionId[] = [...SECTION_IDS].sort(
  (a, b) => (APPLY_PHASE[a] ?? 0) - (APPLY_PHASE[b] ?? 0),
);

/** 已知外部依赖（MCP command 检测用，§15） */
const KNOWN_DEPENDENCIES = new Set([
  'npx', 'node', 'npm', 'pnpm', 'yarn', 'bun', 'python', 'python3', 'pip', 'pip3',
  'uv', 'git', 'docker', 'rg', 'bash', 'zsh', 'code', 'cargo', 'go',
]);

export interface AnalyzerOptions {
  ctx: HostContext;
  adapters: ConfigAdapter[];
  snapshotStore: SnapshotStore;
  limits?: ZipSafetyLimits;
  /** 整包内存预算闸门（缺省读 os.freemem()；测试注入小阈值，见 core/bundle-memory.ts） */
  memoryBudget?: BundleMemoryBudget;
  /** 依赖存在性检查器（缺省不检查；m5/宿主可注入 which 类实现） */
  dependencyChecker?: (command: string) => Promise<boolean>;
  /** m4 可注入强化版 ZIP 安全解析 */
  parseZipOverride?: (buf: Uint8Array, limits?: ZipSafetyLimits) => ZipArchive;
  /** 消息翻译器（缺省 ctx.msg ?? zh） */
  msg?: MsgFunc;
  /**
   * 会话格式探针（宿主注入；**core 不解析 DSH 存储格式**，只消费探针结果）。
   *
   * 缺省 = 不做会话格式体检（旧调用方零改动）。
   */
  sessionFormatProbe?: (files: readonly { relativePath: string; data: Uint8Array }[]) => SessionFormatProbeResult;
  /** SEC-05：按分区豁免「表外条目阻断」（缺省空 = 严格）；判据见 security/unverified-file-blocks.ts */
  extraEntryExemptSections?: readonly SectionId[];
  /** 可选已知分区白名单注入点（缺省 = `SECTION_IDS`；用于模拟旧版本读新分区包） */
  knownSectionIds?: readonly string[];
}

/** m1：每完成一个计划项的进度回调信息（Host 侧 run 状态更新用） */
export interface PlanItemProgress {
  adapter: SectionId;
  /** 已处理计划项序号（1 起，含 skip/warning 信息项） */
  index: number;
  /** 将实际执行的计划项总数（APPLY_ORDER 内各项合计） */
  total: number;
  /** 该项最终状态（ok/skipped/warning/failed） */
  status?: ExecutedItem['status'];
  /** 当前计划项 id（非敏感） */
  detail?: string;
}

/**
 * 已验证归档的**进程内**缓存（跨请求共享）。
 *
 * 为什么必须跨请求：宿主每次请求都新建 Importer/Analyzer（`makeImporter()`，见 src/index.ts
 * 与 src/routes/*.ts），于是实例级 `bundleCache` 在两个请求之间永远命中不了 —— 一次导入向导
 * （analyze → plan → execute，且每改一次决策还会再 plan）会把同一个 ZIP 完整读入 + 全量解压
 * + 逐条 SHA-256 校验 3~4 次（实测单次全量解压 108 ms / 29 MiB 归档，全程阻塞事件循环）。
 *
 * 安全边界（不许放宽）：
 *  - 缓存键 = **绝对路径 + 文件大小 + mtimeMs**；文件被改写（大小或时间变了）→ 自动重新校验；
 *  - **只有只读入口**（`analyzeImport` / `createImportPlan`）会**读**它；`executeImportPlan`
 *    （真正写盘的那一步）一律 `refresh`：每次执行前重新读盘 + 重新校验，关掉「校验通过之后、
 *    写盘之前文件被换掉」的 TOCTOU 窗口；
 *  - 只缓存 ≤ 64 MiB 的归档：Bundle 持有整个 ZIP 缓冲，不能让进程为两个大包常驻几百 MB。
 */
const verifiedBundles = new Map<string, { stamp: string; bundle: Bundle; at: number }>();
const VERIFIED_CACHE_MAX_ENTRIES = 2;
const VERIFIED_CACHE_TTL_MS = 120_000;
const VERIFIED_CACHE_MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

/** 清空已验证归档缓存（测试用；宿主在「归档被本插件自己改写」等场景也可调用）。 */
export function clearVerifiedBundleCache(): void {
  verifiedBundles.clear();
}

/** 归档身份（大小 + mtime）；stat 失败 → null = 本次不参与缓存（绝不凭路径猜）。 */
async function archiveStamp(zipPath: string): Promise<{ stamp: string; size: number } | null> {
  try {
    const st = await fs.stat(zipPath);
    return { stamp: `${st.size}|${st.mtimeMs}`, size: st.size };
  } catch {
    return null;
  }
}

/** 过期即删；超过条目上限时淘汰最旧的（按写入时刻）。 */
function pruneVerifiedBundles(): void {
  const now = Date.now();
  for (const [key, entry] of verifiedBundles) {
    if (now - entry.at > VERIFIED_CACHE_TTL_MS) verifiedBundles.delete(key);
  }
  while (verifiedBundles.size > VERIFIED_CACHE_MAX_ENTRIES) {
    let oldestKey: string | undefined;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [key, entry] of verifiedBundles) {
      if (entry.at < oldestAt) {
        oldestAt = entry.at;
        oldestKey = key;
      }
    }
    if (oldestKey === undefined) break;
    verifiedBundles.delete(oldestKey);
  }
}

export class Analyzer {
  private readonly ctx: HostContext;
  private readonly adapters: ConfigAdapter[];
  private readonly snapshotStore: SnapshotStore;
  private readonly limits?: ZipSafetyLimits;
  private readonly memoryBudget?: BundleMemoryBudget;
  private readonly dependencyChecker?: (command: string) => Promise<boolean>;
  private readonly parseZipFn: (buf: Uint8Array, limits?: ZipSafetyLimits) => ZipArchive;
  private readonly msg: MsgFunc;
  private readonly sessionFormatProbe?: (files: readonly { relativePath: string; data: Uint8Array }[]) => SessionFormatProbeResult;
  private readonly extraEntryExemptSections: readonly string[];
  private readonly knownSectionIds?: readonly string[];
  /**
   * 会话内 bundle 缓存（zipPath → { 身份, 解析结果 }）。
   *
   * t14 / core-F1 修：与跨请求 `verifiedBundles` **共用同一套硬边界** ——
   *  - `refresh`（写盘入口）一律不看它；
   *  - `reuse` 命中也必须身份（大小 + mtimeMs）一致；stat 读不到就不命中（宁可多读）。
   * 修前它只按路径命中且位于身份判定之前，于是**同一个 Importer 实例**上 plan → execute
   * （sync-engine.applyMergePlan 的生产形态）会拿陈旧结果去改用户数据，refresh 语义在门面上不成立。
   */
  private readonly bundleCache = new Map<string, { stamp: string; bundle: Bundle }>();

  constructor(opts: AnalyzerOptions) {
    this.ctx = opts.ctx;
    this.adapters = opts.adapters;
    this.snapshotStore = opts.snapshotStore;
    this.limits = opts.limits;
    this.memoryBudget = opts.memoryBudget;
    this.dependencyChecker = opts.dependencyChecker;
    // 默认回落 = core parseZip：**它本身就是最严解析器**（条目名/重复条目名/symlink/
    // 本地文件头越界/条目数与体积限额）。注入点只用于特殊限额或测试替身，
    // 不再是「默认弱解析 + 宿主注入强化版」的分工。
    this.parseZipFn = opts.parseZipOverride ?? parseZip;
    this.msg = opts.msg ?? msgOf(opts.ctx);
    this.sessionFormatProbe = opts.sessionFormatProbe;
    this.extraEntryExemptSections = opts.extraEntryExemptSections ?? [];
    this.knownSectionIds = opts.knownSectionIds;
  }

  /* ---------------- 第 1-6 步：ZIP 读入 → 安全解析 → manifest → 完整性 → schema ---------------- */

  /**
   * 读入 + 校验归档。
   *
   * @param mode `reuse` = 只读入口（analyze / plan）：同一份归档（路径 + 大小 + mtime 全同）
   *   可以复用**已校验**的结果；`refresh` = 写盘入口（execute）：一律重新读盘 + 重新校验，
   *   不给「校验后文件被换掉」留窗口。
   */
  private async loadBundle(zipPath: string, mode: 'reuse' | 'refresh'): Promise<Bundle> {
    // 身份判定先行：实例缓存与跨请求缓存**共用同一把钥匙**（路径 + 大小 + mtimeMs）。
    const identity = await archiveStamp(zipPath);
    // t14 / core-F1：写盘入口（refresh）一律不看任何缓存 —— 同实例 plan → execute
    // （sync-engine.applyMergePlan）也必须关掉「校验后被换包」的窗口。
    // 只读入口（reuse）命中也必须身份一致；stat 读不到（被删/不可读）不命中任何缓存，
    // 让下面的 fs.readFile 给出它自己的精确错误。
    if (mode === 'reuse' && identity !== null) {
      const cached = this.bundleCache.get(zipPath);
      if (cached !== undefined && cached.stamp === identity.stamp) return cached.bundle;
      const hit = verifiedBundles.get(zipPath);
      if (hit !== undefined && hit.stamp === identity.stamp && Date.now() - hit.at <= VERIFIED_CACHE_TTL_MS) {
        this.bundleCache.set(zipPath, { stamp: identity.stamp, bundle: hit.bundle });
        return hit.bundle;
      }
    }

    // 1. 选 ZIP（存在性）
    //    1a 小包先过内存闸门（只知包字节）：不够就在读盘**之前**拒绝，避免 OOM kill。
    //    1b 大包走**文件后端**（`openZipFile`）：整包不做 Buffer，改在 parse 后按「小条目 + 单条目」判。
    const fileBacked = identity !== null && identity.size > EXTERNAL_ENTRY_THRESHOLD;
    if (!fileBacked && identity !== null) assertBundleMemory(identity.size, 0, 0, this.memoryBudget, this.msg, 'import');
    let raw: Uint8Array = Buffer.alloc(0);
    if (!fileBacked) {
      try {
        raw = await readFileChunked(zipPath);
      } catch (err) {
        throw new Error(this.msg('import.readFailed', { zip: zipPath, reason: err instanceof Error ? err.message : String(err) }));
      }
    }
    // 2. 校验 ZIP（安全解析：条目名/数量/体积上限）。两条后端共用 `parseCentralDirectory`，判据同一套。
    const archive = fileBacked ? openZipFile(zipPath, this.limits) : this.parseZipFn(raw, this.limits);
    // 2b 峰值复核：文件后端按 P2 口径（小条目 + 单条目解码），内存后端按整包 + 声明解压量。
    if (fileBacked) {
      assertBundlePeakBytes(
        estimateStreamedImportPeakBytes(archive.entries().map((m) => m.uncompressedSize)),
        this.memoryBudget, this.msg, 'import',
      );
    } else {
      assertBundleMemory(raw.length, archive.declaredUncompressedTotal, archive.maxEntryUncompressed, this.memoryBudget, this.msg, 'import');
    }

    // 3. manifest
    if (!archive.has(MANIFEST_FILE)) throw new Error(this.msg('import.noManifest'));
    let manifest: Manifest;
    try {
      manifest = parseManifest(archive.readEntryText(MANIFEST_FILE));
    } catch (err) {
      throw new Error(this.msg('import.manifestParseFailed', { reason: err instanceof Error ? err.message : String(err) }));
    }

    // 4. 校验表：逐条解压比对已下沉到 analyzeBundleWith（与分区提取共用一次 inflate，见
    //    core/analyzer-integrity.ts）；此处只读表原文，不在读入阶段整包解压一遍。
    const zipWarnings: string[] = [];
    const checksums = readChecksumsTable(archive);

    // 5. schema 版本判定（集中）：过新（isTooNew）或过旧（低于 MIN_SUPPORTED）→ 一律硬失败（行为不变）
    if (isTooNew(manifest.schemaVersion) || !isSupported(manifest.schemaVersion)) {
      throw new Error(this.msg('import.schemaUnsupported', { version: describeVersion(manifest.schemaVersion) }));
    }

    // 5b. G-06：把「可迁移的旧 schema」真正沿迁移链升级——此前 `migrateToCurrent` 在 src/ 内零引用，
    //     迁移链有定义、有单测、却从未执行。迁移结果 doc 成为后续 manifest，并重新校验其合法性。
    //     注：当前 MIN_SUPPORTED = CURRENT = 1 ⇒ needsMigration 恒假 ⇒ 此处零迁移（旧 v1 行为不变）；
    //     一旦 CURRENT > MIN，旧备份会在这里被真实迁移，而不是「判定可迁移却按新格式直接用」。
    const migrationWarnings: string[] = [];
    if (needsMigration(manifest.schemaVersion)) {
      const migrated = runSchemaMigration(manifest, manifest.schemaVersion, CURRENT_SCHEMA_VERSION, this.msg);
      manifest = migrated.manifest;
      migrationWarnings.push(...migrated.warnings);
    }

    // 6. 可执行文件条目（§19.6）**不再逐条生成警告文案**：改由 core/executable-entries.ts 收集成
    //    结构化清单（界面默认折叠、按分区分组），一包 100+ 个 node.exe 因此只占一行标题。

    const bundle: Bundle = { archive, manifest, checksums, zipWarnings, migrationWarnings };
    // 身份读得到才入实例缓存（与跨请求缓存同一判据：不拿未知身份签结果）。
    if (identity !== null) this.bundleCache.set(zipPath, { stamp: identity.stamp, bundle });
    // 写入跨请求缓存：execute（refresh）也写 —— 它刚做过完整校验，这份结果对后续只读入口同样有效。
    if (identity !== null && identity.size <= VERIFIED_CACHE_MAX_ARCHIVE_BYTES) {
      verifiedBundles.set(zipPath, { stamp: identity.stamp, bundle, at: Date.now() });
      pruneVerifiedBundles();
    }
    return bundle;
  }

  private async analyzeBundle(bundle: Bundle, tap: EntryByteTap | null = null): Promise<AnalyzedBundle> {
    // P2：文件后端的归档没有整包 Buffer，但大条目要落盘 —— 临时目录**按调用**创建，
    // 成功或失败都在 finally 里整体删除（旁路文件不得跨调用存活：`verifiedBundles` 会缓存 Bundle）。
    const externalDir = bundle.archive.isFileBacked
      ? await fs.mkdtemp(path.join(os.tmpdir(), `dcm-import-${randomBytes(6).toString('hex')}-`))
      : null;
    try {
      return await this.analyzeBundleWith(bundle, externalDir, tap);
    } finally {
      if (externalDir !== null) await fs.rm(externalDir, { recursive: true, force: true });
    }
  }

  private async analyzeBundleWith(
    bundle: Bundle,
    externalDir: string | null,
    tap: EntryByteTap | null = null,
  ): Promise<AnalyzedBundle> {
    // 第 7 步 = 分区提取 + 完整性校验**同一次 inflate**（T3 方案 B，实现在 analyzer-integrity.ts）：
    // 每条目只解压一次，同时产出「驻留 Buffer / 落盘文件」与「SHA-256 摘要」。
    const extraction = await extractSectionsMerged({
      archive: bundle.archive,
      manifest: bundle.manifest,
      checksums: bundle.checksums,
      externalDir,
      externalizable: new Set(this.adapters.filter((a) => a.supportsExternalEntries === true).map((a) => a.id)),
      msg: this.msg,
      tap,
      knownSectionIds: this.knownSectionIds,
    });
    const externalEntries = extraction.externalEntries;
    const { sections } = extraction;
    const { manifest } = bundle;

    // 守卫：包里有落盘旁路条目，而目标适配器没声明 `supportsExternalEntries` ⇒ 硬失败。
    // 绝不能静默把空 `data` 当内容写出去（那等于丢文件，且结果看起来「成功」）。
    for (const id of extraction.externalSectionIds ?? []) {
      const adapter = this.adapters.find((a) => a.id === id);
      if (adapter?.supportsExternalEntries !== true) {
        throw new Error(this.msg('import.externalEntryUnsupported', { section: id }));
      }
    }

    const importCtx: ImportContext = {
      manifest,
      targetPlatform: this.ctx.platform,
      target: this.ctx,
      sections,
      pathMappings: [],
      resolutions: {},
      secretInputs: {},
      log: this.ctx.log,
      msg: this.msg,
      ...(extraction.externalEntries !== undefined && extraction.externalEntries.size > 0
        ? { externalEntries: extraction.externalEntries }
        : {}),
    };

    // 会话格式体检只跑一次：告警、计划项标记、ImportAnalysis 摘要共用（探针要解首帧，别重复跑）。
    const sessionFormats = resolveSessionFormats(sections, this.sessionFormatProbe, this.ctx.sessionFormatVersion);
    // P3：同名会话逐条比对（只读；包内日志要解码 → 走 sessions adapter 的字节能力）。
    // 必须排在适配器循环**之前**：它顺带产出「每份包内日志的事件条数 + 附件 id 摘要」
    // （`ImportContext.sharedLogScan`），attachments 适配器在循环里复用这份摘要，不再把同一批
    // 日志解码第二遍（实测那条重复解码链 6.28 s）。先后不影响任何字段：比对摘要在计划项阶段
    // 才被读（markSessionVerdicts），计划项也不反过来影响比对。
    const sessionCompare = await resolveSessionCompare(sections, this.adapters, this.ctx, extraction.externalEntries);

    const adapterItems: PlanItem[] = [];
    const adapterIssues: string[] = [];
    for (const adapter of this.adapters) {
      const data = sections.get(adapter.id);
      if (data === undefined) continue;
      try {
        const v = await adapter.validate(data, this.msg);
        for (const issue of v.issues) {
          if (issue.severity === 'error') adapterIssues.push(this.msg('import.adapterValidationIssue', { adapter: adapter.id, message: issue.message }));
        }
        if (!v.valid) continue;
        const items = await adapter.analyzeImport(data, importCtx);
        adapterItems.push(...items);
      } catch (err) {
        adapterIssues.push(this.msg('import.adapterAnalyzeFailed', { adapter: adapter.id, reason: err instanceof Error ? err.message : String(err) }));
      }
    }

    // 计划期阻断的两条判据共用同一形态：命中项就地标 Error + description，不另存一份名单（单一事实）。
    // SEC-05 = 表外条目必须在校验表内；Q15 = 目标路径越界（执行侧对 Error 逐项记 failed、其余照写）。
    applyUnverifiedFileBlocks(extraction.unverified, adapterItems, this.fileCollectionIds(), this.extraEntryExemptSections, this.msg);
    applyTargetFence(this.ctx, adapterItems, this.msg); applyDuplicateTargetBlocks(this.ctx, adapterItems, this.msg);

    // 包内会话日志末帧不完整（导出瞬间仍在追加 / 传输截断）时，读取侧会**静默**截到最后一个完整帧 ——
    // 必须在点执行之前说出来。分区形状先窄化（库里存的是 `unknown`），形状不符就当作「没有可判定的分区」。
    const rawSessions = sections.get('sessions');
    const sessionsSection = typeof rawSessions === 'object' && rawSessions !== null
      && Array.isArray((rawSessions as { files?: unknown }).files)
      ? rawSessions as FilesSection : undefined;
    const tornWarning = sessionTornTailWarning(sessionsSection, externalEntries, this.msg);

    return {
      ...bundle,
      // 完整性告警（表缺失/为空）仍排在 zipWarnings 最前：与「校验在读入阶段做」时的顺序逐字一致。
      zipWarnings: [...extraction.integrityWarnings, ...bundle.zipWarnings],
      unverifiedEntries: extraction.unverified,
      sections,
      unsupportedSections: extraction.unsupportedSections,
      unsupportedVersions: extraction.unsupportedVersions,
      // issue #45 加固：包含会话却**完全没有工作区数据**的包（旧版插件导出的历史包就是这样）——会话能不能
      // 显示完全取决于有没有工作区指向它的 cwd，导入前就必须让用户看见这条风险，而不是导入完发现「对话没了」。
      sectionWarnings: [
        ...extraction.warnings,
        ...(sections.has('sessions') && !sections.has('workspaces') ? [this.msg('import.sessionsWithoutWorkspaces')] : []),
        ...sessionFormatWarnings(sessionFormats, this.msg),
        ...sessionCompareWarnings(sessionCompare, this.msg),
        ...(tornWarning === null ? [] : [tornWarning]),
      ],
      sessionFormats,
      sessionCompare,
      ...(externalEntries !== undefined && externalEntries.size > 0 ? { externalEntries } : {}),
      adapterItems,
      adapterIssues,
      // 同一次 inflate 里顺手算出的摘要（咨询侧直接消费，不再自己读第二遍整包）。
      digests: extraction.digests,
    };
  }

  /**
   * e2e-F1 的第二道门（**不得放宽**）：归档声明携带凭据值（`containsSecrets=true` —— 导出侧只在
   * 凭据原文非空时才置位，见 exporter.ts:449）却一条 ref 都解不出来时，必须显式告警：
   * 「读不到 ≠ 没有凭据」。没给密码的情形由安全阀拒绝（`import.encryptedPasswordRequired`），不重复告警。
   */
  private secretsPayloadWarnings(manifest: Manifest, decrypted: Map<string, string> | undefined): string[] {
    if (manifest.security.containsSecrets !== true) return [];
    if (decrypted === undefined || decrypted.size > 0) return [];
    return [this.msg('import.secretsPayloadEmpty')];
  }

  /* ---------------- 第 8 步：analyzeImport ---------------- */

  /**
   * @param opts.decryptedCredentials 宿主用备份密码解开 `security/secrets.enc` 后的
   *   `ref → 值` Map（仅内存；issue #39 Feature 2）。**只用于统计 ref 名与「本机是否已配置」**，
   *   绝不写回、绝不进任何返回值/日志。缺省（密码不存在/备份未加密）→ refs 为空数组。
   */
  async analyzeImport(
    zipPath: string,
    opts: { decryptedCredentials?: Map<string, string> } = {},
  ): Promise<ImportAnalysisWithExecutables> {
    const bundle = await this.loadBundle(zipPath, 'reuse');
    const analyzed = await this.analyzeBundle(bundle);
    // FC-05 的接线记号：adapterIssues 一律记进 **errors**（不是 warnings、更不是静默）。
    // 这一行被 tests/conformance/roundtrip.test.ts 的源码守卫逐字钉住，因此留在两个入口里，
    // 由 buildAnalysis 接收，而不是搬进它内部。
    const errors = [...analyzed.adapterIssues];
    return this.buildAnalysis(bundle, analyzed, opts, errors);
  }

  /**
   * 咨询（迁移前评分）专用：**一次** loadBundle + **一次** analyzeBundle 同时产出 analysis 与 plan。
   *
   * 为什么要有它：`analyzeImport` 与 `createImportPlan` 各自全量读一遍包，在 470 MB 备份上各约
   * 18 s，而两者读的是同一份字节 —— /consult 的 56 s 里有一半是这次重复。复用只发生在**本次调用内**，
   * 绝不引入按 zipPath 的缓存（写盘入口 `executeImportPlan` 仍走 'refresh' 重读，门面语义不变）。
   *
   * ⚠️ 顺序不能反：`buildPlanFrom` 里的 `applyMappingsToSections` 会**原地改写** `analyzed.sections`，
   * analysis 必须在映射之前算完 —— 否则报告里的路径/分区是映射后的样子（与单独 /analyze 不一致）。
   */
  async analyzeWithPlan(
    zipPath: string,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string> } = {},
  ): Promise<{ analysis: ImportAnalysis; plan: ImportPlan }> {
    const bundle = await this.loadBundle(zipPath, 'reuse');
    const analyzed = await this.analyzeBundle(bundle);
    // 与 analyzeImport 同一道 FC-05 接线：先把 adapterIssues 记进 errors，再算报告。
    const errors = [...analyzed.adapterIssues];
    const analysis = await this.buildAnalysis(bundle, analyzed, opts, errors);
    const plan = await this.buildPlanFrom(bundle, analyzed, decisions, opts);
    return { analysis, plan };
  }

  /**
   * 咨询（/consult）专用：一次 `loadBundle + analyzeBundle` 同时产出 analysis、plan 与「同一次
   * pass 的副产物」（条目摘要 + 文件分区文本命中）。三样共用同一次整包读取 —— 两遍变一遍就在这。
   *
   * `pass.archive` 交给调用方继续读 manifest / 校验表 / 分区 JSON（不必关：文件后端的 fd 是
   * 按需租用、读完自动释放）；其余语义与 `analyzeWithPlan` 完全一致（同一 decisions、同一
   * buildAnalysis → buildPlanFrom 顺序）。
   */
  async analyzeForConsult(
    zipPath: string,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string>; highEntropy?: boolean } = {},
  ): Promise<ConsultAnalysisBundle> {
    const bundle = await this.loadBundle(zipPath, 'reuse');
    const scan = createConsultTextScan(opts.highEntropy ?? true);
    const analyzed = await this.analyzeBundle(bundle, scan);
    // 与 analyzeImport 同一道 FC-05 接线：先把 adapterIssues 记进 errors，再算报告。
    const errors = [...analyzed.adapterIssues];
    const analysis = await this.buildAnalysis(bundle, analyzed, opts, errors);
    const plan = await this.buildPlanFrom(bundle, analyzed, decisions, opts);
    scan.report();
    return { analysis, plan, pass: { archive: bundle.archive, digests: analyzed.digests, sensitiveHits: scan.hits } };
  }

  /**
   * analyzeImport 的主体：只依赖「已读好的 bundle + 已分析结果」，供上面两个入口共用。
   * `errors` 由入口传入（FC-05 要求 adapterIssues 的并入点留在入口里）。
   */
  private async buildAnalysis(
    bundle: Bundle,
    analyzed: AnalyzedBundle,
    opts: { decryptedCredentials?: Map<string, string> },
    errors: string[],
  ): Promise<ImportAnalysisWithExecutables> {
    const { manifest } = bundle;
    // 可执行文件清单（§19.6）：与 warnings 同源，但只作为结构化字段回传（不逐条生成整句）。
    const executableEntries = executableEntriesOf(bundle.archive.names());

    // SEC-05：未覆盖条目（表外 + 校验表缺失时的全部文件分区条目）≠ 被篡改 —— 逐条 Error 已保证零写入，
    // 不再把整包判死。全仓只此一条 warning（RV1-F11：与 scanArchiveIntegrity 的 import.extraEntries 合并）；
    // 名单取**全部**未覆盖条目而非「被阻断」子集：豁免分区（历史包兼容）不阻断但仍必须被说出来。
    const blockedCount = analyzed.adapterItems.filter((i) => i.detail === UNVERIFIED_FILE_ENTRY_CODE).length;
    const unverifiedNotice = analyzed.unverifiedEntries.length > 0 ? [unverifiedNoticeText(this.msg, analyzed.unverifiedEntries, blockedCount)] : [];
    const warnings = [...analyzed.zipWarnings, ...bundle.migrationWarnings, ...analyzed.sectionWarnings, ...unverifiedNotice];
    warnings.push(...this.secretsPayloadWarnings(manifest, opts.decryptedCredentials));
    if (!canImport(manifest.schemaVersion)) {
      errors.push(this.msg('import.versionUnsupported', { version: describeVersion(manifest.schemaVersion) }));
    }

    // 兼容性（第 6 步）
    const sectionsInZip = [...analyzed.sections.keys()];
    // G-01/G-02/G-03/G-05：被「跳过」的分区（本版本不认识的未知分区 / 数据版本过高）**不是缺失**，
    // 必须从 missingSections 剔除；missingSections 只统计「已知分区但 ZIP 内文件缺失」。
    const unsupportedSections = analyzed.unsupportedSections;
    const skippedSections = new Set<string>([
      ...unsupportedSections,
      ...analyzed.unsupportedVersions.map((u) => u.section),
    ]);
    const missingSections = (Object.entries(manifest.sections) as [SectionId, boolean][])
      .filter(([id, on]) => on && !skippedSections.has(id) && !analyzed.sections.has(id))
      .map(([id]) => id);
    if (missingSections.length > 0) {
      warnings.push(this.msg('import.missingSections', { sections: missingSections.join(', ') }));
    }
    // 评分与「为什么是这个评分」出自同一份输入：compatibility 由 compatibilityReasons 派生
    // （见 validator.computeCompatibility），这里把两侧都回传，界面据此解释而不是猜。
    const compatibilityInput = {
      sourceDsh: manifest.source.dshVersion,
      targetDsh: this.ctx.dshVersion,
      sourcePlatform: manifest.source.platform,
      targetPlatform: this.ctx.platform,
      schemaVersion: manifest.schemaVersion,
      missingSections,
    };
    const compatibility = computeCompatibility(compatibilityInput);
    const compatReasons = compatibilityReasons(compatibilityInput);

    // 路径问题（第 12 步检测；核心只做形态判定，最终映射由 UI 确认）
    const pathIssues = detectPathIssues(
      manifest.source.platform,
      this.ctx.platform,
      analyzed.sections,
    );

    // 依赖检测（§15：缺失不阻塞，标记 Requires Attention）
    const dependencyIssues: ImportAnalysis['dependencyIssues'] = [];
    if (this.dependencyChecker) {
      const mcp = analyzed.sections.get('mcp') as { servers?: { serverName?: string; command?: string }[] } | undefined;
      for (const server of mcp?.servers ?? []) {
        const cmd = (server.command ?? '').trim();
        if (cmd === '') continue;
        const base = cmd.split(/[\\/ ]/).pop() ?? cmd;
        if (!KNOWN_DEPENDENCIES.has(base)) continue;
        try {
          const ok = await this.dependencyChecker(base);
          if (!ok) dependencyIssues.push({ item: server.serverName ?? base, dependency: base });
        } catch {
          // 检查器异常视为未知，不误报
        }
      }
    }

    // 秘密计数：普通备份中已配置（有值）但未导出的凭据数
    const creds = analyzed.sections.get('credentialsStatus') as { credentials?: { configured?: boolean; hasValue?: boolean }[] } | undefined;
    const secretCount = (creds?.credentials ?? []).filter((c) => c.configured === true && c.hasValue !== true).length;

    // 插件摘要
    const plugins = analyzed.sections.get('plugins') as { plugins?: unknown[] } | undefined;
    const toInstall = analyzed.adapterItems.filter((i) => i.kind === 'Install').length;
    const pluginSummary = {
      installed: Math.max((plugins?.plugins?.length ?? 0) - toInstall, 0),
      toInstall,
    };

    // issue #39 Feature 2：凭据可恢复性摘要。宿主不必自己解 secrets.enc 解析 YAML
    // （那等于把 .credentials.yaml 的布局知识复制到每个宿主，正是 issue #39 的坑）。
    // **只回传 ref 名**：值永不出现，连长度都不出现。
    const refs = opts.decryptedCredentials === undefined
      ? []
      : [...opts.decryptedCredentials.keys()].sort();
    const satisfied: string[] = [];
    for (const ref of refs) {
      try {
        const status = await this.ctx.credentials.describe(ref);
        if (status.configured === true) satisfied.push(ref);
      } catch {
        // 凭据服务不可用 / ref 不合法 → 保守判为「未满足」，不声称已就绪
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      executableEntries,
      compatibility,
      compatibilityReasons: compatReasons,
      source: {
        dshVersion: manifest.source.dshVersion,
        platform: manifest.source.platform,
        schemaVersion: manifest.schemaVersion,
      },
      target: { dshVersion: this.ctx.dshVersion, platform: this.ctx.platform },
      sectionsInZip,
      unsupportedSections,
      unsupportedVersions: analyzed.unsupportedVersions,
      pluginSummary,
      pathIssues,
      secretCount,
      dependencyIssues,
      encrypted: manifest.security.encrypted,
      credentials: {
        inArchive: manifest.security.containsSecrets === true,
        refs,
        satisfied,
      },
      // 会话格式体检摘要（不可判定时缺省，UI 不得据此宣称兼容）。
      ...(analyzed.sessionFormats !== null
        ? {
            sessionFormats: {
              target: analyzed.sessionFormats.target,
              unreadable: analyzed.sessionFormats.unreadable,
              sampled: analyzed.sessionFormats.examined,
              skipped: analyzed.sessionFormats.skipped,
            },
          }
        : {}),
      // P3：逐会话比对摘要（包内同名会话 vs 本机）。缺省 = 没比对（无 sessions 分区 /
      // 适配器不提供 / 解码失败），UI 不得把「缺省」渲染成「全部一致」。
      ...(analyzed.sessionCompare !== null ? { sessionCompare: analyzed.sessionCompare } : {}),
    };
  }

  /** 文件集合分区 id：这些分区的相对路径必须逐字保留（见 ConfigAdapter.fileCollection）。 */
  private fileCollectionIds(): ReadonlySet<string> {
    return new Set(this.adapters.filter((a) => a.fileCollection === true).map((a) => a.id));
  }

  /* ---------------- 第 9 步：createImportPlan（Dry Run 复用） ---------------- */

  /**
   * @param opts.decryptedCredentials 宿主用备份密码解开 `security/secrets.enc` 得到的 ref→值
   *   （仅内存）。**必须**传进来：它决定「归档里到底有哪些凭据值」——加密备份可能携带
   *   未被任何 settings namespace 引用的 ref（凭据文件是原文加密，不止 credentialsStatus 那几个），
   *   这些值若不在计划里出现就永远不会被写回（真机反馈：导入密钥没生效）。
   */
  async createImportPlan(
    zipPath: string,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string> } = {},
  ): Promise<ImportPlan> {
    const bundle = await this.loadBundle(zipPath, 'reuse');
    const analyzed = await this.analyzeBundle(bundle);
    return this.buildPlanFrom(bundle, analyzed, decisions, opts);
  }

  /**
   * 计划装配：纯计算那半边已外提到 `./analyzer-plan.ts`（本文件受 1400 行体量棘轮约束），
   * 这里只注入依赖。**顺序**：调用方必须先把 analysis 算完（见 analyzeWithPlan 的顺序说明）。
   */
  private buildPlanFrom(
    bundle: Bundle,
    analyzed: AnalyzedBundle,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string> },
  ): Promise<ImportPlan> {
    return buildPlanFromAnalyzed(bundle, analyzed, decisions, {
      ctx: this.ctx,
      msg: this.msg,
      fileCollectionIds: this.fileCollectionIds(),
      isCredentialConfigured: (ref) => isCredentialConfigured(this.ctx, ref),
    }, opts.decryptedCredentials);
  }

  /* ---------------- 第 11-14 步：executeImportPlan（快照 → 执行 → 校验 → 结果/回滚） ---------------- */

  async executeImportPlan(
    zipPath: string,
    plan: ImportPlan,
    opts: {
      confirm?: boolean;
      secretInputs?: Record<string, string>;
      decryptedCredentials?: Map<string, string>;
      rollbackOnError?: boolean;
      /** m1：每完成一个计划项调用（真实进度埋点；不传则无埋点） */
      onItem?: (info: PlanItemProgress) => void;
      /** m1：每开始一个计划项调用（供 UI 显示「正在执行项 X」/ 判定跳过按钮；不传则无埋点） */
      onItemStart?: (info: { adapter: SectionId; index: number; total: number; detail: string }) => void;
      /** 执行日志回调（逐计划项操作 + 子进程命令行；注入 ImportContext 供适配器调用；不传则无日志） */
      onLog?: (line: string) => void;
      /**
       * Phase 4 生产 journal↔snapshot 绑定（deferred 模式）。
       * 宿主经 runJournaled({ deferredSnapshot:true }) 的 ctx 注入；引擎在快照创建/首 mutation 时绑定，
       * 保证快照 durable+verified 且 journal 已知先于任何写。不传 = 无 journal 绑定（非生产 journaled 路径）。
       */
      snapshotBinding?: TransactionSnapshotContext;
      /**
       * 用户终止信号（宿主 /runs/cancel 触发）。**只在计划项边界检查** ——
       * 绝不在项中途 abort：那是 ImportContext.signal（「跳过当前项」）的语义。
       * 与 rollbackOnError 无关：终止是独立于「失败策略」的用户动作。
       */
      cancelSignal?: AbortSignal;
      /**
       * 在安全点询问用户如何处置已应用部分。缺省 / 抛错 / 超时一律按 **rollback**（安全侧）。
       * 宿主实现：把 run 置为「待决策」并阻塞等 /runs/cancel/decision。
       */
      onCancelDecision?: () => Promise<'rollback' | 'keep'>;
      /**
       * 「保留已应用项」分支的启动自洽审计（宿主注入；缺省 = 未审计，结果里如实标注）。
       * 引擎在**所有分区收尾之后**调用 —— 审计必须看到最终盘面。实现不得抛错
       * （调用方正在正常返回路径上，抛错会把已知结论换成异常并触发 journal SAFE MODE）。
       */
      bootSafetyAudit?: () => Promise<BootSafetyReport>;
    } = {},
  ): Promise<ImportResultWithExecutables> {
    // 写盘入口一律 refresh：**不复用**跨请求缓存，绝不能拿「几分钟前校验过」的结果去改用户数据
    // （校验通过之后、真正写盘之前归档被换掉，是这条路径必须自己关掉的窗口）。
    const bundle = await this.loadBundle(zipPath, 'refresh');
    // P3：旁路临时文件必须活到「执行」结束 —— 计划里的 externalEntries 指向这里，
    // 分析结束就删会让 applyItem 拿到不存在的路径（P2 的 execute 路径缺陷）。
    const externalDir = bundle.archive.isFileBacked
      ? await fs.mkdtemp(path.join(os.tmpdir(), `dcm-import-${randomBytes(6).toString('hex')}-`))
      : null;
    try {
      const analyzed = await this.analyzeBundleWith(bundle, externalDir);
      applyMappingsToSections(analyzed.sections, plan.pathMappings, this.fileCollectionIds());

      // 10. 用户确认（安全阀：不确认绝不动数据）
      if (opts.confirm !== true) {
        throw new ImportNotConfirmedError(this.msg);
      }

      // 10b. 加密不变量：加密备份必须已成功解密（decryptedCredentials 由宿主用备份密码
      // 解开 security/secrets.enc 后注入）。未解密（undefined）一律拒绝执行——
      // 不允许把加密凭据静默降级为「缺凭据照常导入」，否则加密备份与普通备份无区别。
      if (bundle.manifest.security.encrypted && opts.decryptedCredentials === undefined) {
        throw new Error(this.msg('import.encryptedPasswordRequired'));
      }

      const importCtx: ImportContext = {
        manifest: bundle.manifest,
        targetPlatform: this.ctx.platform,
        target: this.ctx,
        sections: analyzed.sections,
        ...(analyzed.externalEntries !== undefined ? { externalEntries: analyzed.externalEntries } : {}),
        pathMappings: plan.pathMappings,
        resolutions: {},
        secretInputs: opts.secretInputs ?? {},
        decryptedCredentials: opts.decryptedCredentials,
        log: this.ctx.log,
        msg: this.msg,
        onLog: opts.onLog,
      };

      // 11. 快照（强制：导入前必须先备份将被修改的目标）。
      //     Phase 4：宿主注入 snapshotBinding 时，把 op-bound 元数据写入快照，并立即绑定 journal
      //     （SNAPSHOT_CREATED），保证「快照 durable+verified 且 journal 已知」先于首个 mutation。
      const snapshot = await createSnapshot({
        ctx: this.ctx,
        plan,
        sourceZip: zipPath,
        store: this.snapshotStore,
        adapters: this.adapters,
        operationId: opts.snapshotBinding?.operationId,
        operationType: opts.snapshotBinding?.operationType,
        environmentFingerprint: opts.snapshotBinding?.environmentFingerprint,
        ownerInstanceId: opts.snapshotBinding?.ownerInstanceId,
      });
      if (opts.snapshotBinding !== undefined) {
        await opts.snapshotBinding.bindSnapshot(snapshot.id);
        // 首个 destructive side effect 前：SNAPSHOT_CREATED→APPLYING（在首个 applyOne 之前调 markApplying）
        await opts.snapshotBinding.markApplying();
      }

      // P2-B（Phase 8）：逐计划项 WAL 预登记。将产生真实 side effect 的项在 apply 之前
      // 记为 planned（文件类带 beforeFp），使 crash 中途可按「仍 planned ⇒ 未应用」保守判定；
      // 非文件项 external=true（不可证明 → reconcile 恒 needs-attention，安全边界不放宽）。
      const sb = opts.snapshotBinding;
      const beforeFpByItem = new Map<string, string | null>();
      if (sb?.recordStep !== undefined) {
        for (const item of plan.items) {
          if (!this.shouldJournalStep(item)) continue;
          let rel: string | null = null;
          let beforeFp: string | null = null;
          if (Analyzer.fileRelFor(item, importCtx.target.profile) !== null) {
            rel = Analyzer.fileRelFor(item, importCtx.target.profile) as string;
            beforeFp = await this.fileFp(importCtx, item);
          }
          beforeFpByItem.set(item.id, beforeFp);
          await sb.recordStep({
            id: item.id,
            adapter: item.adapter,
            kind: item.kind,
            ref: rel !== null ? resolveFileTarget(importCtx.target, item.adapter, item.target?.ref ?? '') : '',
            external: rel === null,
            status: 'planned',
            beforeFp,
            afterFp: null,
          });
        }
      }

      const executed: ExecutedItem[] = [];
      const warnings: string[] = [...analyzed.zipWarnings, ...bundle.migrationWarnings, ...analyzed.sectionWarnings];
      warnings.push(...this.secretsPayloadWarnings(bundle.manifest, opts.decryptedCredentials));
      // 可执行文件清单（§19.6）：与 /analyze 同口径；回滚/未确认分支不产出该字段 ⇒ 类型里可选。
      const executableEntries = executableEntriesOf(analyzed.archive.names());
      let needsRestart = plan.needsRestart;
      let anyFailed = false;
      /** 用户终止已在**安全点**生效（项边界；当前项已完整结束）。 */
      let cancelled = false;
      /** 终止后用户的处置选择（null = 尚未询问）。 */
      let cancelDecision: 'rollback' | 'keep' | null = null;
      /** 保留分支已标记（决定快照状态与结果字段）。 */
      let keptPartial = false;
      let bootSafety: BootSafetyReport | null = null;

      /**
       * 安全点取消：只在**计划项边界**调用（当前项已完整 applyOne 结束）。
       * 绝不中途 abort 单项 —— 那会把「半装插件 / 半写文件」留在盘上，正是本功能要避免的。
       * 决策通道失败 / 抛错 → 一律按 rollback（安全侧），绝不把「已知结论」换成异常。
       */
      const requestCancel = async (): Promise<void> => {
        cancelled = true;
        try {
          opts.onLog?.(this.msg('import.cancelRequested'));
        } catch { /* 日志埋点失败不影响终止 */ }
        let decision: 'rollback' | 'keep' = 'rollback';
        try {
          decision = (await opts.onCancelDecision?.()) ?? 'rollback';
        } catch (err) {
          this.ctx.log.warn(`终止决策通道失败，按安全侧默认回滚: ${err instanceof Error ? err.message : String(err)}`);
          decision = 'rollback';
        }
        cancelDecision = decision === 'keep' ? 'keep' : 'rollback';
      };

      // 12. 分阶段执行
      const byAdapter = new Map<SectionId, PlanItem[]>();
      for (const item of plan.items) {
        const list = byAdapter.get(item.adapter) ?? [];
        list.push(item);
        byAdapter.set(item.adapter, list);
      }
      const totalItems = APPLY_ORDER.reduce((sum, id) => sum + (byAdapter.get(id)?.length ?? 0), 0);
      let itemIndex = 0;

      const extrasGate = extrasWriteGate(plan.items, this.ctx);

      // issue #154：在「产生该项的那一层」记下真分区（插件项前缀是 plugin、真分区是 plugins）。
      const sectionOfItem = new Map<string, SectionId>();

      for (const adapterId of APPLY_ORDER) {
        const adapter = this.adapters.find((a) => a.id === adapterId);
        if (!adapter) continue;
        // 终止已在上一分区的边界生效：不再开新分区（已跑到这里的分区仍会做下方收尾）
        if (cancelled) break;
        for (const item of byAdapter.get(adapterId) ?? []) {
          // 安全点：每项**开始之前**检查终止信号 —— 当前项要么完整跑完、要么根本没开始，
          // 绝不留下半截项（半装插件 / 半写文件）。
          if (!cancelled && opts.cancelSignal?.aborted === true) await requestCancel();
          if (cancelled) break;
          // 每项一个 AbortController：宿主可 abort「当前项」（用户跳过当前插件）→
          // 该项子进程被杀、标记为 user-skipped；不影响后续项执行。
          const controller = new AbortController();
          importCtx.signal = controller.signal;
          // m1 埋点：每开始一个计划项上报（UI 显示「正在执行项 X」/ 判定跳过按钮）
          const startIndex = itemIndex + 1;
          try {
            opts.onItemStart?.({ adapter: item.adapter, index: startIndex, total: totalItems, detail: item.id });
          } catch {
            // 埋点回调失败不影响导入执行
          }
          const outcome = extrasGate.rescueRefuses && item.adapter === 'extras' && item.kind !== 'Error' && planItemWritesTarget(item)
            ? refusalOutcome(this.msg, item)
            : await this.applyOne(adapter, item, importCtx);
          importCtx.signal = undefined;
          // m1 埋点：每完成一个计划项上报（真实进度；onItem 抛错不得中断导入）
          itemIndex += 1;
          try {
            opts.onItem?.({
              adapter: item.adapter,
              index: itemIndex,
              total: totalItems,
              status: outcome.executed.status,
              detail: item.id,
            });
          } catch {
            // 埋点回调失败不影响导入执行（进度是尽力而为）
          }
          executed.push(outcome.executed);
          sectionOfItem.set(outcome.executed.itemId, adapterId);
          // P2-B（Phase 8）：逐项更新 journal step。文件类成功 → done + afterFp（reconcile 可判
          // recovered）；失败/warning/跳过 → 无不可靠 afterFp（attention/skipped → 保守 needs-attention）。
          if (sb?.recordStep !== undefined && beforeFpByItem.has(item.id)) {
            const rel = Analyzer.fileRelFor(item, importCtx.target.profile);
            let afterFp: string | null = null;
            if (rel !== null && outcome.executed.status === 'ok') {
              afterFp = await this.fileFp(importCtx, item);
            }
            await sb.recordStep({
              id: item.id,
              adapter: item.adapter,
              kind: item.kind,
              ref: rel !== null ? resolveFileTarget(importCtx.target, item.adapter, item.target?.ref ?? '') : '',
              external: rel === null,
              // issue #35：'warning'（如插件安装失败但非致命 §34.17）此前被记为 'skipped'，
              // 与「用户主动跳过」在持久层不可区分 —— 事后审计会得出「用户跳过了这些插件」的错误结论。
              // 失败/警告都是**不可证明已应用** → 一律 attention；'skipped' 只留给真正的跳过。
              status:
                outcome.executed.status === 'ok'
                  ? 'done'
                  : outcome.executed.status === 'skipped'
                    ? 'skipped'
                    : 'attention',
              beforeFp: beforeFpByItem.get(item.id) ?? null,
              afterFp,
              message: outcome.executed.message ?? null,
            });
          }
          // 仅硬失败计入 anyFailed（warning 属非致命：目标不可达等，不触发回滚，§34.17）。
          // 「硬失败」= 真的尝试过写、并且失败了（applyOne/adapter 抛错、applyItem 返回 failed、写一半的
          // 目标不可达）。执行前就被策略拦下的项（kind 'Error'：安全白名单 / SEC-05 未覆盖条目）**根本没
          // 碰目标** —— 它连一个字节都没写，把它算成失败只会让 rollbackOnError（IE-02 缺省 true）在
          // 「本来能导入的部分」上做一次整笔回滚，等于用安全策略制造数据损失；它也没留下半套状态可回滚。
          // 因此这类预判阻断只记账（executed 里 status 'failed'，用户可见），不触发回滚、不中断后续条目。
          const hardFailed = outcome.executed.status === 'failed' && item.kind !== 'Error';
          if (hardFailed) anyFailed = true;
          if (outcome.needsRestart) needsRestart = true;
          if (outcome.warning) warnings.push(outcome.warning);
          if (opts.rollbackOnError && hardFailed) break;
        }
        // 分区收尾（issue #45 ④）：会话位置护栏等必须等本分区全部写完才做的动作。
        // 「终止 + 回滚」例外：整笔马上要被回滚，再跑收尾纯属浪费且可能中途失败。
        if (adapter.finalizeApply !== undefined && !(opts.rollbackOnError && anyFailed) && !(cancelled && cancelDecision === 'rollback')) {
          let finalized: ApplyResult[] = [];
          try {
            finalized = await adapter.finalizeApply(importCtx);
          } catch (error) {
            // 收尾自身抛错 → 记非致命告警（绝不静默；也不把一个护栏失败升级成整体导入失败）
            finalized = [{
              ok: false,
              warning: true,
              message: `finalize ${adapterId}: ${error instanceof Error ? error.message : String(error)}`,
            }];
          }
          for (const result of finalized) {
            const status: ExecutedItem['status'] = result.warning === true ? 'warning' : (result.ok ? 'ok' : 'failed');
            executed.push({
              itemId: `${adapterId}:finalize`,
              status,
              ...(result.message !== undefined ? { message: result.message } : {}),
              ...(result.category === undefined ? {} : { category: result.category }),
            });
            sectionOfItem.set(`${adapterId}:finalize`, adapterId);
            if (status === 'failed') anyFailed = true;
            // 分区收尾也能宣布「需要重启」（会话写入即属此类：DSH 的会话列表在启动期读取，
            // 不重启就看不到新导入的对话）。此前该字段只在逐项结果里被消费，收尾结果里的
            // needsRestart 会被静默丢掉 —— 用户拿不到这条必需提示。
            if (result.needsRestart === true) needsRestart = true;
            if (status !== 'ok' && result.message !== undefined) warnings.push(result.message);
          }
        }
        if ((cancelled && cancelDecision === 'rollback') || (opts.rollbackOnError && anyFailed)) break;
      }

      if (extrasGate.willWrite) clearCoverageAuditCache();

      // 全部分区收尾之后的一次性收尾（issue #45）：把会话登记进工作区要求会话文件已写盘且首帧已按
      // 映射改写/归位，而 workspaces 在 APPLY_ORDER 里排在 sessions 之前 —— 只能在所有分区收尾后再做。
      // 「保留」分支**必须跑**这一段：有会话数据却没登记进工作区 = 用户看不到对话（issue #45 真机事故）。
      if (!(opts.rollbackOnError && anyFailed) && !(cancelled && cancelDecision === 'rollback')) {
        for (const adapterId of APPLY_ORDER) {
          const adapter = this.adapters.find((a) => a.id === adapterId);
          if (adapter?.finalizeImport === undefined) continue;
          if ((byAdapter.get(adapterId)?.length ?? 0) === 0) continue;
          let finalized: ApplyResult[] = [];
          try {
            finalized = await adapter.finalizeImport(importCtx);
          } catch (error) {
            finalized = [{
              ok: false,
              warning: true,
              message: 'finalizeImport ' + adapterId + ': ' + (error instanceof Error ? error.message : String(error)),
            }];
          }
          for (const result of finalized) {
            const status: ExecutedItem['status'] = result.warning === true ? 'warning' : (result.ok ? 'ok' : 'failed');
            executed.push({
              itemId: adapterId + ':finalizeImport',
              status,
              ...(result.message !== undefined ? { message: result.message } : {}),
              ...(result.category === undefined ? {} : { category: result.category }),
            });
            sectionOfItem.set(adapterId + ':finalizeImport', adapterId);
            if (status === 'failed') anyFailed = true;
            if (status !== 'ok' && result.message !== undefined) warnings.push(result.message);
          }
        }
      }

      // 用户终止 + 选择「回滚」：与「失败整体回滚」复用同一条补偿路径（绝不新造第二份回滚）
      if (cancelled && cancelDecision === 'rollback') {
        const rolledBack = await this.rollbackApplied(snapshot, executed, warnings, plan, opts.snapshotBinding, 'cancelled')
        return { ...rolledBack, cancelled: true, keptPartial: false }
      }

      /**
       * 用户终止 + 选择「保留已应用项」：在安全点停下之后必须补齐三件事，否则「保留」就退化成
       * 「把半成品丢给用户、DSH 起不来再让用户自己猜」：
       *  ① 分区收尾（上方 finalizeApply / finalizeImport 已按条件跑完）；
       *  ② journal 收敛：未执行项从 planned 显式改成 skipped —— journal 正常返回会被判
       *     COMMITTED 并移出 active/（所以不会触发下次启动 SAFE MODE），但留着 planned 会让
       *     事后审计读到「已提交」而盘面只应用了一部分，与审计 P0-3 是同一类「journal 与盘面不符」。
       *     语义上沿用本仓库已钉死的 skipped = 「用户主动跳过」（issue #35），此处是用户主动放弃剩余项；
       *  ③ 启动自洽审计：profile 插件清单里解析不到的包会让 DSH 下次启动直接失败。
       *
       * 快照**保持可用**（不标 done / 不标 rolled-back）——这是「保留」的可撤销承诺：
       * 用户随时可以在「备份」页用这笔导入前快照手动回滚。
       * 本分支**绝不允许抛错**：调用方处于正常返回路径上，抛错会把「已知结论：部分保留」换成
       * 异常 → runJournaled 记 NEEDS_ATTENTION + SAFE MODE，正好是本功能要避免的结局。
       */
      if (cancelled && cancelDecision === 'keep') {
        keptPartial = true;
        const executedIds = new Set(executed.map((e) => e.itemId));
        let abandoned = 0;
        if (sb?.recordStep !== undefined) {
          for (const item of plan.items) {
            if (!beforeFpByItem.has(item.id) || executedIds.has(item.id)) continue;
            abandoned += 1;
            try {
              const rel = Analyzer.fileRelFor(item, importCtx.target.profile);
              await sb.recordStep({
                id: item.id,
                adapter: item.adapter,
                kind: item.kind,
                ref: rel !== null ? resolveFileTarget(importCtx.target, item.adapter, item.target?.ref ?? '') : '',
                external: rel === null,
                status: 'skipped',
                beforeFp: beforeFpByItem.get(item.id) ?? null,
                afterFp: null,
                message: this.msg('import.cancelKeptSkippedItem'),
              });
            } catch (err) {
              warnings.push(this.msg('import.cancelKeptJournalFailed', {
                id: item.id,
                reason: err instanceof Error ? err.message : String(err),
              }));
            }
          }
        }
        try {
          opts.onLog?.(this.msg('import.cancelKept', { applied: String(executedIds.size), skipped: String(abandoned) }));
        } catch { /* 日志埋点失败不影响终止结论 */ }
        if (opts.bootSafetyAudit === undefined) {
          warnings.push(this.msg('import.cancelKeptNoAudit', { reason: 'audit-not-injected' }));
        } else {
          try {
            bootSafety = await opts.bootSafetyAudit();
            for (const issue of bootSafety.issues) warnings.push(issue.detail);
            if (bootSafety.unchecked.length > 0) {
              warnings.push(this.msg('import.cancelKeptUnchecked', { items: bootSafety.unchecked.join(', ') }));
            }
          } catch (err) {
            bootSafety = null;
            warnings.push(this.msg('import.cancelKeptNoAudit', { reason: err instanceof Error ? err.message : String(err) }));
          }
        }
      }

      // 失败整体回滚（rollbackOnError）：逆序补偿 + 诚实报告
      if (opts.rollbackOnError && anyFailed) {
        return await this.rollbackApplied(snapshot, executed, warnings, plan, opts.snapshotBinding, 'failed')
      }

      // 13. 校验（执行后：对最终数据再 validate；失败仅告警，不掩盖已完成项）
      // 保留分支跳过：analyzed.sections 是整个包的数据，而盘上只有一部分，校验结论会系统性偏负
      // （「该分区数据不完整」类告警）——那属于噪声，不是真问题。改由启动自洽审计报真实风险。
      for (const adapter of keptPartial ? [] : this.adapters) {
        const data = analyzed.sections.get(adapter.id);
        if (data === undefined) continue;
        try {
          const v = await adapter.validate(data, this.msg);
          for (const issue of v.issues) {
            if (issue.severity === 'error') warnings.push(this.msg('import.postValidationIssue', { adapter: adapter.id, message: issue.message }));
          }
        } catch (err) {
          warnings.push(this.msg('import.postValidationFailed', { adapter: adapter.id, reason: err instanceof Error ? err.message : String(err) }));
        }
      }

      // 14. 结果
      // t14 / core-F2：与计划期、执行期共用同一个「值可用」判据（非空字符串）。修前用 Map.has()
      // 会把「值为空串」算成已满足：没写进去的凭据既不报缺失，还被计入「从归档恢复」条数。
      const missingSecrets = plan.missingSecrets.filter((s) => !usableSecretValue(importCtx.decryptedCredentials, importCtx.secretInputs, s.ref)).map((s) => s.ref);
      // issue #39：从**加密归档内**解出并回填的条数（用户手工补录不计入）。只回传条数。
      const credentialsRestored = plan.missingSecrets.filter((s) => usableSecretValue(importCtx.decryptedCredentials, undefined, s.ref)).length;

      // M1：导入成功 → 快照标记 done（元数据写失败只告警，不改变导入结论）。
      // 保留分支**不标** done：这笔导入并没有完成，快照必须保持可用 —— 它是「保留」的可撤销承诺
      // （用户可事后在「备份」页用它手动回滚）；标 done 会让它看起来像一笔正常完成的导入。
      if (keptPartial) {
        warnings.push(this.msg('import.cancelKeptSnapshotKept', { snapshotId: snapshot.id }));
      } else {
        await this.markSnapshotStatus(snapshot.id, 'done');
      }

      // F1 vault 回填：导出时敏感文件（.credentials.yaml 等）明文未进备份（includeSecrets=false
      // 时镜像到 <dataDir>/vault），导入成功后从本机 vault 回填 $DSH_HOME；vault 缺失
      // （跨机恢复 / 从未镜像过）记入警告提示用户重填。尽力而为：失败仅警告，不影响导入结论。
      try {
        const vaultDataDir = path.join(this.ctx.homeDir, 'dsh-config-manager');
        const vault = await restoreVaultFiles(this.ctx.fs, vaultDataDir, this.ctx.homeDir, DEFAULT_SENSITIVE_RELS);
        for (const rel of vault.restored) warnings.push(this.msg('import.vaultRestored', { rel }));
        // issue #39：includeSecrets=true 时凭据走包内密文、**不**镜像明文 vault（见 exporter 4b），
        // 目标机 vault 必然为空。值已随包回填（plan 里全部 ref 被 decryptedCredentials 满足）时
        // 再提示「跨机恢复需人工重填」纯属误导 —— 换成如实说明。只有确实还缺 ref 时才保留原提示。
        const satisfiedByArchive = credentialsRestored > 0 && missingSecrets.length === 0;
        if (satisfiedByArchive && vault.missing.length > 0) {
          warnings.push(this.msg('import.vaultCredentialsFromArchive', {
            count: String(credentialsRestored),
            rel: vault.missing.join(', '),
          }));
        } else {
          for (const rel of vault.missing) warnings.push(this.msg('import.vaultMissing', { rel }));
        }
        for (const s of vault.skipped) {
          // targetExists = 目标已有更新的凭据，属预期跳过，不打扰用户
          if (s.reason !== 'targetExists') warnings.push(this.msg('import.vaultBackfillFailed', { rel: s.rel, reason: s.reason }));
        }
      } catch (err) {
        warnings.push(this.msg('import.vaultBackfillFailed', { rel: DEFAULT_SENSITIVE_RELS.join(', '), reason: err instanceof Error ? err.message : String(err) }));
      }

      // issue #56 第二条线：把「未生效项」（status='warning'）结构化出来（纯投影在 analyzer-ineffective.ts）。
      const ineffective = toIneffectiveItems(executed, sectionOfItem);

      // Q15：用户必须能读出「N 项失败、其余 M 项已写入」——否则会以为整包没写，转身手工回滚把已写项弄坏。
      const writeOutcome = planWriteOutcomeLine(plan, executed, this.msg); if (writeOutcome !== null) warnings.push(writeOutcome);

      warnings.push(...extrasGapLines({ plan, manifest: bundle.manifest, archive: bundle.archive, msg: this.msg, log: this.ctx.log }));

      return {
        // 单项失败已如实记录在 executed；无未捕获异常即完成。
        // 保留分支恒 ok:false —— 这笔导入**没有完成**，只是用户选择了留下已应用部分。
        ok: !keptPartial,
        executed,
        needsRestart,
        missingSecrets,
        warnings,
        executableEntries,
        rollback: null,
        snapshotId: snapshot.id,
        executedSectionIds: sectionOfItem, // 需求 2：executed 的 itemId → 分区（含 finalize 项）；引擎据此判「哪块写了又失败」
        // 字段只增不改：没有未生效项时**不出现**（旧行为逐字节不变）
        ...(ineffective.length > 0 ? { ineffective } : {}),
        skippedTombstoned: plan.skippedTombstoned ?? [],
        // issue #39 Feature 3：字段只增不改；未经归档恢复时省略（旧行为逐字节不变）
        ...(credentialsRestored > 0 ? { credentialsRestored } : {}),
        // 终止语义（字段只增不改）：保留分支额外带上启动自洽审计结论；未审计时**不出现**该字段
        ...(keptPartial ? { cancelled: true, keptPartial: true } : {}),
        ...(keptPartial && bootSafety !== null ? { bootSafety } : {}),
      };
    } finally {
      if (externalDir !== null) await fs.rm(externalDir, { recursive: true, force: true });
    }
  }

  /** 快照状态标记（M1）：成功→done / 失败回滚→rolled-back。元数据写失败只告警不抛错。 */
  private async markSnapshotStatus(id: string, status: 'done' | 'rolled-back'): Promise<void> {
    try {
      await this.snapshotStore.updateStatus(id, status);
    } catch (err) {
      this.ctx.log.warn(`快照 ${id} 状态标记 ${status} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * 逆序补偿 + 诚实报告（两条触发路径共用：导入失败整体回滚 / 用户终止并选择回滚）。
   *
   * 审计 P0-3：必须把「已就地回滚」的结论上报给 journal 宿主（runJournaled）——
   * 没有这条上报，宿主只能凭「fn 是否返回」推断成功，而这里是「回滚完成 + 正常返回
   * ok:false」，于是整笔 operation 被误记成 COMMITTED 终态（回滚点失去 prune 豁免、
   * 事后审计读到与盘面相反的结论）。可选调用：非 journaled 路径不传 snapshotBinding。
   */
  private async rollbackApplied(
    snapshot: Snapshot,
    executed: ExecutedItem[],
    warnings: string[],
    plan: ImportPlan,
    binding: TransactionSnapshotContext | undefined,
    cause: 'failed' | 'cancelled',
  ): Promise<ImportResult> {
    const rollbackReport = await rollback({
      ctx: this.ctx,
      snapshot,
      store: this.snapshotStore,
      adapters: this.adapters,
    });
    await reportRollbackToJournal(binding, {
      full: rollbackReport.full,
      failed: rollbackReport.failed.map((f) => f.item),
    });
    // M1：回滚完成 → 快照标记 rolled-back（元数据写失败只告警，不影响回滚结论）
    await this.markSnapshotStatus(snapshot.id, 'rolled-back');
    this.ctx.log.warn(
      cause === 'cancelled'
        ? `导入被用户终止，已回滚（${rollbackReport.full ? '完整' : '部分'}）`
        : `导入失败，已回滚（${rollbackReport.full ? '完整' : '部分'}）`,
      { failed: executed.filter((e) => e.status === 'failed').map((e) => e.itemId) },
    );
    return {
      ok: false,
      executed,
      needsRestart: false,
      missingSecrets: [],
      warnings,
      rollback: rollbackReport,
      snapshotId: snapshot.id,
      skippedTombstoned: plan.skippedTombstoned ?? [],
    };
  }

  /* -------------------------------------------------- P2-B 逐计划项指纹（Phase 8） */

  /**
   * 该计划项是否会产生真实 side effect（需 journal step 追踪）。
   * 与「会写目标」同一谓词（backup.planItemWritesTarget 单点）——信息/跳过/错误项与
   * 未采用其导入内容的 Conflict 都不写目标，记录只会保守化 reconcile 而无收益。
   */
  private shouldJournalStep(item: PlanItem): boolean {
    return planItemWritesTarget(item);
  }

  /** 文件类且可指纹 → 返回「根相对路径」（journal 的 ref 身份）；否则 null（不可指纹外部项）。
   *  profile 必须传入：plugins 分区的 pnpm-workspace.yaml / patch 文件位于
   *  `profiles/<profile>/` 下，缺了它算出的相对路径不存在 → 指纹恒 null（issue #35）。 */
  private static fileRelFor(item: PlanItem, profile?: string): string | null {
    if (!isFileSection(item.adapter)) return null;
    const ref = item.target?.ref;
    if (ref === undefined || ref === '') return null;
    return resolveFileTargetRel(item.adapter, ref, profile);
  }

  /**
   * 文件类且可指纹 → 返回「该分区自己的门面 + 绝对路径」。
   *
   * 为什么不能只拿 home-relative 路径去读：`pluginData` / `pluginAssets` 的根是**系统 home**
   * （见 `core/backup.ts` 的 `fsForSection`），用 `ctx.fs` 读会落到 $DSH_HOME 下的错误位置
   * 或被越界守卫拦下 —— 指纹会静默变成「读不到」，reconcile 因此永远判不出是否已应用。
   * 宿主未提供该门面 / 路径不可解析 → null（保守：不可证明）。
   */
  private static fileTargetFor(
    ctx: ImportContext, item: PlanItem,
  ): { fs: FileSystemFacade; abs: string } | null {
    if (!isFileSection(item.adapter)) return null;
    const ref = item.target?.ref;
    if (ref === undefined || ref === '') return null;
    try {
      const resolved = resolveFileTargetWithFs(ctx.target, item.adapter, ref);
      return { fs: resolved.fs, abs: resolved.abs };
    } catch {
      return null;
    }
  }

  /** 读目标文件算 sha256（经该分区自己的门面，测试 mock 可注入）。失败返回 null。 */
  private async fileFp(ctx: ImportContext, item: PlanItem): Promise<string | null> {
    const target = Analyzer.fileTargetFor(ctx, item);
    if (target === null) return null;
    try {
      // 2 GiB 级回声文件不能整读进内存：Node 的 fs.readFile 本身还有 2 GiB 硬上限。
      // 能落到真实磁盘就按 64 MiB 分块算摘要；测试门面 / 内存目标退回门面读。
      if (fsSync.existsSync(target.abs)) return await sha256File(target.abs);
      return sha256Hex(await target.fs.readFile(target.abs));
    } catch {
      return null;
    }
  }

  private async applyOne(
    adapter: ConfigAdapter,
    item: PlanItem,
    ctx: ImportContext,
  ): Promise<{ executed: ExecutedItem; needsRestart: boolean; warning?: string }> {
    // 执行日志（导入面板展示）：仅非敏感文本（项 id / 命令），绝不写密钥/密码/补录值
    const onLog = ctx.onLog;
    if (item.kind === 'Error') {
      // 硬失败项：如实记 failed，不调用 applyItem（也不写目标）。
      // 文案优先 `description`：`detail` 是**机器码**（SEC-05 的 `unverified-file-entry` / Q15 的
      // `target-fence:<原因>`），只给日志与判定用；把它当 message 渲染出去，用户只看到一串码。
      onLog?.(`✗ ${item.id}`);
      return { executed: { itemId: item.id, status: 'failed', message: item.description ?? item.detail }, needsRestart: false };
    }
    // 会不会写目标由 backup.planItemWritesTarget 单点决定（与快照范围同源，见该函数文档）：
    // Skip / Warning / MissingDependency 是信息项；未采纳（keepCurrent / review / 未决策）的
    // Conflict 不写；MissingSecret 无值时不写 —— 三类一律不调用 applyItem。
    // 补录值只经 adapter.applyItem 写入（m5 实现），引擎不直接触碰凭据。
    const secretRef = item.kind === 'MissingSecret' ? item.id.replace(/^secret:/, '') : null;
    const writesTarget = planItemWritesTarget(item, {
      secretValueAvailable: (ref) => usableSecretValue(ctx.decryptedCredentials, ctx.secretInputs, ref),
    });
    if (!writesTarget) {
      onLog?.(`– ${item.id}`);
      return {
        executed: {
          itemId: item.id,
          status: 'skipped',
          ...(secretRef !== null ? { message: this.msg('import.secretNotProvided') } : {}),
        },
        needsRestart: false,
      };
    }
    onLog?.(`▶ ${item.id}`);
    try {
      const result: ApplyResult = await adapter.applyItem(item, ctx);
      // `warning` 先判。不变量：`ok:true + warning:true` = 目标**未按备份写入或只写了一部分**（危险目标
      // 未获逐项确认 / 缺省跳过已有文件 / 密钥字段保留本机）；先看 `ok` 会把它记成已应用（H3）。
      // 适配器若**已完整写入**，备注只放 `message`，不要置 `warning`（否则会进「未生效」名单，B-01）。
      const status = result.warning === true ? 'warning' : (result.ok ? 'ok' : 'failed');
      onLog?.(`${status === 'ok' ? '✓' : status === 'warning' ? '⚠' : '✗'} ${item.id}`);
      return {
        executed: { itemId: item.id, status, message: result.message, ...(result.category === undefined ? {} : { category: result.category }) },
        needsRestart: result.needsRestart === true,
        warning: result.warning === true ? `${item.id}: ${result.message ?? item.description}` : undefined,
      };
    } catch (err) {
      // 用户跳过（宿主 install 中止子进程）：记为 skipped + skippedByUser，非失败，不触发回滚
      if (err instanceof ImportUserSkippedError) {
        onLog?.(`⏭ ${item.id}`);
        return {
          executed: {
            itemId: item.id,
            status: 'skipped',
            skippedByUser: true,
            message: this.msg('import.userSkipped'),
          },
          needsRestart: false,
        };
      }
      this.ctx.log.error(`应用计划项失败 ${item.id}: ${err instanceof Error ? err.message : String(err)}`);
      onLog?.(`✗ ${item.id}`);
      return {
        executed: { itemId: item.id, status: 'failed', message: err instanceof Error ? err.message : String(err) },
        needsRestart: false,
      };
    }
  }
}

/* ---------------- 计划期纯函数（P4 拆分，已外提到 ./import-planning.ts） ---------------- */
// analyzer 只保留三段式引擎本体；路径重定基/映射、schema 迁移校验、逐路径 issue、凭据计划项、
// 墓碑过滤、journal 上报这些**纯计算**都搬去 `./import-planning.ts`（本文件 1824 → 约 1490 行）。
// 依赖方向单行：analyzer → import-planning，后者绝不 import 本文件（避免第二个入口环）。
import {
  applyMappingsToSections, detectPathIssues, reportRollbackToJournal,
  runSchemaMigration, usableSecretValue,
} from './import-planning.ts';

// 对外导入面保持不变（core/index.ts 与既有测试按 './analyzer.ts' 取这三个名字）。
export { applyMappingsToSections, rebaseMapping, runSchemaMigration } from './import-planning.ts';
