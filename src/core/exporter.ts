/**
 * Export 编排（规范 §1/§18/§21，设计 §4.4）：
 *   adapter 收集各分区 → Secret 过滤 → manifest → checksum → ZIP。
 *
 * 安全不变量：
 *  - Secret 值默认永不进入导出数据（结构化分区逐一过 SecretScanner）；
 *  - includeSecrets=true 必须注入 EncryptionProvider（m4 实现），否则拒绝导出；
 *  - 注入 EncryptionProvider 时备份标记为加密（encrypted=true）：includeSecrets=false
 *    时 secrets.enc 加密空内容占位，备份仍需要密码导入，但不含任何凭据值；
 *  - 加密密码/秘密值绝不写入 manifest 与日志。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildChecksums } from '../utils/hashing.ts';
import { stringifyJsonSafe } from '../utils/json.ts';
import { buildManifest, CHECKSUMS_FILE, MANIFEST_FILE, EXPORTER_NAME } from '../schema/manifest.ts';
import { SECTION_JSON_PATHS, SECTION_FILE_PREFIXES, isFileSection } from '../schema/config.ts';
import { PACKAGE_META_PREFIX } from '../schema/coverage-map.ts';
import { DEFAULT_SENSITIVE_RELS, refreshVault } from '../security/vault.ts';
import { isSensitiveHomeRel } from '../utils/paths.ts';
import { isSensitiveFileName } from './backup-plan.ts';
import { planZipWrite, writeZip, BUNDLE_ZIP_LIMITS, type ZipSafetyLimits } from '../utils/zip.ts';
import {
  BundleMemoryBudgetError, assertBundlePeakBytes, estimateExportPeakBytes, maxSectionEntryBytes, sectionBytesOf,
  type BundleMemoryBudget,
} from './bundle-memory.ts';
import { formatDateOnly } from '../utils/time.ts';
import { assertNotAborted, isIoControlError, withIoTimeout } from '../utils/io-control.ts';
import { msgOf } from './messages.ts';
import { sanitizeSectionData } from './section-sanitize.ts';
// #164：文件类分区的文本级脱敏与扫描复用 security/secret-scanner 的**同一套判定**，
// 不在这里新写第二套密钥识别规则。
import { redactText as redactTextContent } from '../security/secret-scanner.ts';
import { clearCoverageAuditCache } from './coverage-audit.ts';
import { declareBundledSessionsInWorkspaces, normalizeSessionLimit, sessionIdKey } from './session-select.ts';
// issue #45 连带匹配的第二判据：工作区 path 的 cwd 目录键（DSH 的 sessionIds 覆盖率很低，见 coupleSessionWorkspaces）
import { projectKeyOf } from './session-meta.ts';
import type { MsgFunc } from './messages.ts';

/** 会话单元 id（`sessions:<项目键>/<目录名>`）→ cwd 目录键（项目键）；形状不符 → undefined。 */
function projectKeyOfUnitId(unitId: string): string | undefined {
  const rest = unitId.startsWith('sessions:') ? unitId.slice('sessions:'.length) : unitId
  const slash = rest.lastIndexOf('/')
  return slash <= 0 ? undefined : rest.slice(0, slash)
}
import type {
  FileSectionExclusionReason, FileSectionSecretManifestEntry, Manifest, ManifestArea, SectionId,
} from '../schema/types.ts';
import type {
  ConfigAdapter, EncryptionProvider, ExportOptions, ExportReport,
  ExportSection, HostContext, ReportDiagnostic, SecretScanner, SensitiveHit,
} from './types.ts';

/** m1：每导出一个分区前的进度回调信息（Host 侧 run 状态更新用；section = adapter id） */
export interface SectionProgress {
  section: string;
  /** 当前分区序号（1 起） */
  index: number;
  /** 选中分区总数 */
  total: number;
}

export interface ExporterOptions {
  ctx: HostContext;
  adapters: ConfigAdapter[];
  /** Secret 扫描器；缺省用字段名黑名单剥离（m4 可注入强化版） */
  scanner?: SecretScanner;
  /** 加密提供者（m4 用 node:crypto 实现）；includeSecrets 时必填；提供时备份标记 encrypted=true */
  encryption?: EncryptionProvider | null;
  /** 插件自身版本（manifest.exporter.version） */
  exporterVersion?: string;
  /** 整包内存预算闸门（缺省读 os.freemem()；测试注入小阈值，见 core/bundle-memory.ts） */
  memoryBudget?: BundleMemoryBudget;
  /** 写侧整包限额（缺省 BUNDLE_ZIP_LIMITS；测试注入小值构造「两分区合计超限」） */
  bundleLimits?: ZipSafetyLimits;
  now?: () => Date;
  /** 消息翻译器（缺省 ctx.msg ?? zh） */
  msg?: MsgFunc;
  /** m1：每导出一个分区前调用（真实进度埋点；不传则无埋点） */
  onSection?: (info: SectionProgress) => void;
  /**
   * 插件数据目录（文件级 vault 位于 <vaultDataDir>/vault，缺省 <homeDir>/dsh-config-manager）。
   * includeSecrets=false 时导出会自动刷新 vault；宿主自定义 dataDir 时应注入实际值
   * （HostContext 不携带 dataDir，故经选项注入）。
   */
  vaultDataDir?: string;
}

/** 缺省 SecretScanner：递归黑名单字段剥离（字段名大小写不敏感；二进制/Uint8Array 原样跳过） */
export function defaultSecretScanner(): SecretScanner {
  const SENSITIVE_FIELDS = [
    'password', 'passwd', 'token', 'accesstoken', 'refreshtoken', 'apikey',
    'secret', 'credential', 'authorization', 'cookie', 'privatekey', 'clientsecret',
  ];
  /** 仅存「引用名」而非值的字段（如 apiKeyEnv=DEEPSEEK_API_KEY 是环境变量名，不是秘密） */
  const REFERENCE_FIELDS = new Set([
    'apikeyenv', 'api_key_env', 'apikeyname', 'tokenenv', 'accesstokenenv',
    'refreshtokenenv', 'clientsecretenv', 'passwordenv',
  ]);
  return {
    scanAndRedact(data: unknown): { sanitized: unknown; hits: SensitiveHit[] } {
      const hits: SensitiveHit[] = [];
      const walk = (v: unknown, p: string): unknown => {
        if (v === null || typeof v !== 'object') return v;
        if (v instanceof Uint8Array) return v; // 二进制内容不按字段展开
        if (Array.isArray(v)) return v.map((item, i) => walk(item, `${p}[${i}]`));
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          const lower = k.toLowerCase().replace(/[^a-z0-9]/g, '');
          const isRefName = REFERENCE_FIELDS.has(lower);
          const sensitive = !isRefName && SENSITIVE_FIELDS.some((f) => lower.includes(f));
          if (sensitive && typeof val === 'string' && val !== '') {
            hits.push({ path: p === '' ? k : `${p}.${k}`, field: k });
            out[k] = ''; // 值剥离为空串（保留字段名与位置，供「需补录」提示）
            continue;
          }
          out[k] = walk(val, p === '' ? k : `${p}.${k}`);
        }
        return out;
      };
      return { sanitized: walk(data, ''), hits };
    },
  };
}

/* ---------------- #164 / G-09：文件类分区文本级脱敏 + 默认排除 ---------------- */

/**
 * 单文件处理字节上限（1 MiB）。超限文件只处理前 1 MiB：
 * 凭据通常出现在配置/脚本的头部；超过上限的剩余部分无法安全改写 —— 若前 1 MiB 已命中凭据，
 * 整个文件被排除（宁可少带一个文件，也不把未改写的命中后半段带出）。
 */
export const FILE_SECTION_SCAN_MAX_BYTES = 1024 * 1024;

/** 一次导出中所有文件类分区的累计处理字节上限（16 MiB），防「成千上万小文件」拖慢导出 */
export const FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES = 16 * 1024 * 1024;

/** 每个分区最多告警的**不同文件**数（不是 hit 条数）；命中仍全量计入 redactedHits（报告统计通道），超出部分由一条汇总告警兜底，避免「真有凭据的文件被静默淹没」或「截断即静默丢失」 */
export const MAX_FILE_SECTION_WARNINGS_PER_SECTION = 5;

/** 二进制探测窗口（前 4 KiB 出现 NUL 即视为二进制，不按文本处理） */
const BINARY_SNIFF_BYTES = 4096;

/** 默认可做文本级脱敏的扩展名（其余文本文件命中凭据即整文件排除，绝不原样带出） */
const REDACTABLE_TEXT_EXTENSIONS: readonly string[] = ['.json', '.yaml', '.yml', '.toml', '.env'];

/**
 * 默认排除的凭据文件形态（#164）：命中即整文件不进包（不读内容、不做脱敏），
 * 报告与 manifest 只列路径与原因。命中判定只看相对路径。
 */
export const FILE_SECTION_SECRET_EXCLUSIONS: readonly { re: RegExp; reason: FileSectionExclusionReason }[] = [
  // oauth.json（含 skills/.system/**/oauth.json：token/refreshToken 是**可用凭据**，脱敏后也失去语义，直接排除）
  { re: /(^|\/)oauth\.json$/i, reason: 'oauth-token-file' },
  { re: /(^|\/)\.system(\/.*)?\/oauth\.json$/i, reason: 'oauth-token-file' },
  // credentials*.json / credentials*.yaml / credentials*.yml（大小写不敏感；含 .credentials.yaml 之外的变体）
  { re: /(^|\/)credentials[a-z0-9._-]*\.(json|ya?ml)$/i, reason: 'credentials-file' },
];

/** 文件类分区脱敏结果（`data` 为**最终要写进 ZIP 的**分区数据；未变化时与原对象同一引用） */
export interface FileSectionSecretOutcome {
  data: unknown;
  /** 已实际改写落包字节的命中（path = 分区内相对路径，field = line:N） */
  hits: SensitiveHit[];
  /** 已脱敏的文件相对路径（manifest / 报告用，只有路径） */
  redactedPaths: string[];
  /** 被排除的文件与原因（只有路径与原因码） */
  excluded: { path: string; reason: FileSectionExclusionReason }[];
  /** 累计预算耗尽后未做凭据检测的文件数（必须告警，不能静默） */
  unscannedCount: number;
  changed: boolean;
}

/** 文本脱敏能力（`SecretScanner` 契约之外的扩展；scanner 未实现时退回模块级内置规则） */
interface TextRedactor { redactText(text: string): { text: string; hits: SensitiveHit[] } }

/** 文本扫描能力（同上） */
interface TextScanner { scanText(text: string): SensitiveHit[] }

/** 是否为二进制内容（含 NUL 字节 → 不是 UTF-8 文本；避免对二进制做无意义的文本扫描/误报） */
function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < n; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

/** 相对路径是否落在默认可脱敏的文本扩展名内（`.env` / `.env.*` 按文件名判，其余按最后一个扩展名） */
function isRedactableTextFile(relativePath: string): boolean {
  const base = (relativePath.slice(relativePath.lastIndexOf('/') + 1)).toLowerCase();
  if (base === '') return false;
  if (base === '.env' || base.startsWith('.env.')) return true;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  return REDACTABLE_TEXT_EXTENSIONS.includes(base.slice(dot));
}

/** 默认排除判定：命中返回原因码，否则 undefined */
function exclusionReasonOf(relativePath: string): FileSectionExclusionReason | undefined {
  for (const rule of FILE_SECTION_SECRET_EXCLUSIONS) {
    if (rule.re.test(relativePath)) return rule.reason;
  }
  return undefined;
}

/** 排除原因码 → 字典键（报告只给路径与原因，不含值） */
function exclusionReasonMsgKey(reason: FileSectionExclusionReason): string {
  switch (reason) {
    case 'oauth-token-file': return 'export.fileSectionReason.oauthTokenFile';
    case 'credentials-file': return 'export.fileSectionReason.credentialsFile';
    case 'unsupported-file-type': return 'export.fileSectionReason.unsupportedFileType';
    case 'file-too-large': return 'export.fileSectionReason.fileTooLarge';
  }
}

/** 从分区数据里取出文件条目（非文件类/结构异常 → null；保留其它字段，只识别 files 数组） */
function extractFileEntryList(data: unknown): unknown[] | null {
  if (data === null || typeof data !== 'object') return null;
  const files = (data as { files?: unknown }).files;
  return Array.isArray(files) ? files : null;
}

type FileEntry = Record<string, unknown> & { relativePath: string; data: Uint8Array };

function isFileEntry(value: unknown): value is FileEntry {
  return value !== null && typeof value === 'object'
    && typeof (value as { relativePath?: unknown }).relativePath === 'string'
    && (value as { data?: unknown }).data instanceof Uint8Array;
}

/**
 * 文件类分区凭据处理（#164 的唯一实现，导出侧入口）：
 *
 *  1. 默认排除 `oauth.json` / `credentials*.{json,yaml,yml}`（只列路径与原因，不读值）；
 *  2. `.json/.yaml/.yml/.toml/.env` 文本文件走 **文本级脱敏** 后写入（`redactText`，与 `scanText`
 *     同一套判定）；PEM 私钥整段替换为占位符；二进制（含 NUL / 非法 UTF-8）跳过；
 *  3. 其它文本文件命中凭据 → 整文件排除（`unsupported-file-type`）：
 *     没有安全的改写能力时，绝不把已检测到的凭据原样带出；
 *  4. 可脱敏文件超过单文件上限且窗口内已命中 → 整文件排除（`file-too-large`，避免只改写前半段）。
 *
 * 结果里的 `hits` 只统计**实际改写**的命中；`excluded` 只含路径与原因码，值永不外泄。
 *
 * 只服务**明文**导出：加密导出（`includeSecrets=true`）由调用点跳过本函数 —— 用户已用密码明确选择
 * 「带着秘密一起走」，此时文件类分区原样入包（#164 放宽）。
 */
export function redactFileSectionSecrets(scanner: SecretScanner, data: unknown): FileSectionSecretOutcome | null {
  const files = extractFileEntryList(data);
  if (files === null) return null;

  const redactor: TextRedactor = typeof (scanner as Partial<TextRedactor>).redactText === 'function'
    ? (scanner as unknown as TextRedactor)
    // 旧 scanner 只实现 scanText：检测口径不变，改写复用同一套模块级规则（不是第二套判定）。
    : { redactText: (text: string) => redactTextContent(text) };
  const scanTextFn = (scanner as Partial<TextScanner>).scanText;
  const textScanner: TextScanner | null = typeof scanTextFn === 'function'
    ? (scanner as unknown as TextScanner)
    // 无 scanText 的 scanner（core 内置 defaultSecretScanner）：**没有检测能力，但有改写能力**。
    // 因此不按「不可判 ⇒ 整文件排除」处理 —— 那会把默认导出路径上所有干净文本文件一起丢掉
    // （实测 E-03/E-04/E-05 往返用例全红）。改为：改写/检测一律走同一套模块级规则（不是第二套判定），
    // 干净文件原样入包，命中凭据的文件脱敏或排除，绝不原样带走明文 token（#165 接线返工）。
    : null;
  // 检测口径：有 scanText 用它；没有就用模块级 redactText 的命中（同一份规则表）。
  const detect = (text: string): { path: string }[] =>
    textScanner === null ? redactor.redactText(text).hits : textScanner.scanText(text);

  const hits: SensitiveHit[] = [];
  const redactedPaths: string[] = [];
  const excluded: { path: string; reason: FileSectionExclusionReason }[] = [];
  const outFiles: unknown[] = [];
  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  let budget = FILE_SECTION_SCAN_TOTAL_BUDGET_BYTES;
  let unscannedCount = 0;
  let changed = false;

  for (const entry of files) {
    if (!isFileEntry(entry)) { outFiles.push(entry); continue; }
    const relativePath = entry.relativePath;

    // 1) 默认排除：不读内容、不进包，只记路径与原因（与 scanner 能力无关，始终生效）。
    const exclusion = exclusionReasonOf(relativePath);
    if (exclusion !== undefined) {
      excluded.push({ path: relativePath, reason: exclusion });
      // 排除也是「本包处理过凭据」：计入命中（field = 'excluded'），报告与 containsSecrets 同口径。
      hits.push({ path: relativePath, field: 'excluded' });
      changed = true;
      continue;
    }

    const bytes = entry.data;
    if (bytes.length === 0) { outFiles.push(entry); continue; }
    if (budget <= 0) { outFiles.push(entry); unscannedCount += 1; continue; }

    const window = bytes.subarray(0, Math.min(bytes.length, FILE_SECTION_SCAN_MAX_BYTES, budget));
    budget -= window.length;
    if (looksBinary(window)) { outFiles.push(entry); continue; }

    let text: string;
    try {
      text = decoder.decode(window);
    } catch {
      outFiles.push(entry);
      continue;
    }
    // 非法 UTF-8（含替换字符）按二进制处理：改写会破坏原始字节，扫到的内容也不可信。
    if (text.includes('\uFFFD')) { outFiles.push(entry); continue; }

    if (isRedactableTextFile(relativePath)) {
      const redacted = redactor.redactText(text);
      if (redacted.hits.length === 0) { outFiles.push(entry); continue; }
      // 窗口没覆盖整个文件：只能改写前 1 MiB，后半段无法保证 —— 整文件排除（fail-closed）。
      if (window.length < bytes.length) {
        excluded.push({ path: relativePath, reason: 'file-too-large' });
        hits.push({ path: relativePath, field: 'excluded' });
        changed = true;
        continue;
      }
      outFiles.push({ ...entry, data: encoder.encode(redacted.text) });
      for (const hit of redacted.hits) hits.push({ path: relativePath, field: hit.path });
      redactedPaths.push(relativePath);
      changed = true;
      continue;
    }

    // 2) 不可改写的文本类型：命中凭据 → 整文件排除（绝不原样带出已检测到的凭据）。
    const detected = detect(text);
    if (detected.length > 0) {
      excluded.push({ path: relativePath, reason: 'unsupported-file-type' });
      // 该文件所有命中都被「整文件排除」处理：按全量计入统计（报告统计通道不去重、不截断）。
      for (const hit of detected) hits.push({ path: relativePath, field: hit.path });
      changed = true;
      continue;
    }
    outFiles.push(entry);
  }

  return {
    data: changed ? { ...(data as Record<string, unknown>), files: outFiles } : data,
    hits,
    redactedPaths,
    excluded,
    unscannedCount,
    changed,
  };
}

export class Exporter {
  private readonly ctx: HostContext;
  private readonly adapters: ConfigAdapter[];
  private readonly scanner: SecretScanner;
  private readonly encryption: EncryptionProvider | null;
  private readonly exporterVersion: string;
  private readonly now: () => Date;
  private readonly msg: MsgFunc;
  private readonly onSection: ((info: SectionProgress) => void) | undefined;
  private readonly vaultDataDir: string;
  private readonly memoryBudget: BundleMemoryBudget | undefined;
  private readonly bundleLimits: ZipSafetyLimits;

  constructor(opts: ExporterOptions) {
    this.ctx = opts.ctx;
    this.adapters = opts.adapters;
    this.scanner = opts.scanner ?? defaultSecretScanner();
    this.encryption = opts.encryption ?? null;
    this.exporterVersion = opts.exporterVersion ?? '0.1.0';
    this.now = opts.now ?? (() => new Date());
    this.msg = opts.msg ?? msgOf(opts.ctx);
    this.onSection = opts.onSection;
    this.vaultDataDir = opts.vaultDataDir ?? path.join(opts.ctx.homeDir, 'dsh-config-manager');
    this.memoryBudget = opts.memoryBudget;
    this.bundleLimits = opts.bundleLimits ?? BUNDLE_ZIP_LIMITS;
  }

  /**
   * 勾选/导出 sessions 时，自动把这些会话所属的工作区记录纳入导出范围（issue #45）。
   *
   * 为什么必须自动：DSH 里会话能不能显示出来取决于「有没有一条工作区记录指向它的 cwd 且 id 在
   * sessionIds 里」—— 只带会话文件不带工作区，目标机必然「数据恢复了却显示不出来」。这条依赖不该
   * 由用户来记。
   *
   * 「所属」判定（宽进严出）：用户做了条目级选择时精确匹配 sessionIds；只给了 sessions.limit
   * （选中的是「最新 N 个」，此刻还不知道是哪几个）或整分区选择时，凡声明了 sessionIds 的工作区都算。
   *
   * **一条都没匹配上时不再放弃**（真机事故加固）：只要本机存在工作区记录，就整分区带上 —— 会话能否显示
   * 完全取决于「有没有工作区指向它的 cwd」，多带几条纯元数据（path/title/sessionIds）没有副作用，而漏带
   * 的代价是用户以为对话丢了。读不到注册表、或本机一条记录都没有时如实返回，交由报告层显式告警。
   *
   * @returns 连带结果：ids = 要带的工作区单元 id；total = 本机记录总数；matched = 是否按会话归属匹配出来；
   *   unreadable = 注册表读不到（此时 ids 恒为空、不做任何白名单限制，绝不因为这里失败而让导出整体失败）
   */
  private async coupleSessionWorkspaces(options: ExportOptions): Promise<{ ids: string[]; total: number; matched: boolean; unreadable: boolean }> {
    const selectedSessions = options.includeItems?.['sessions'];
    let records: { id: string; path: string; sessionIds: string[] }[];
    try {
      records = await this.ctx.workspace.listRecords();
    } catch {
      return { ids: [], total: 0, matched: false, unreadable: true };
    }
    const sessionIds = selectedSessions === undefined
      ? undefined
      // 单元末段是**目录名**（`session-<uuid>` / 裸 `<uuid>` 两种形态并存），注册表一律 `session-<uuid>`：
      // 必须归一化后比较，否则「所属」判定对绝大多数会话失配（真机实测 546/570 失配）。
      : new Set(selectedSessions.map((unit) => sessionIdKey(unit.split('/').pop() ?? '')).filter((value) => value !== ''));
    // 第二判据：会话 cwd 的目录键 == 工作区 path 的目录键（与 DSH 把会话显示在工作区下的口径一致）。
    // 为什么必须有：注册表 sessionIds 覆盖率很低（真机实测：一次可选择的 570 条会话里只有 23 条在里面），
    // 只按 sessionIds 匹配会让绝大多数会话「认不出所属工作区」，连带就退化成「整分区带上」。
    const projectKeys = selectedSessions === undefined
      ? undefined
      : new Set(selectedSessions.map(projectKeyOfUnitId).filter((value): value is string => value !== undefined));
    const owned = records
      .filter((rec) => {
        // 数量筛选（limit）：此刻还不知道是哪几条 → 保持既有宽进口径：只连带「声明过会话」的工作区
        if (sessionIds === undefined || projectKeys === undefined) return rec.sessionIds.length > 0;
        if (rec.sessionIds.some((id) => sessionIds.has(sessionIdKey(id)))) return true;
        return rec.path !== '' && projectKeys.has(projectKeyOf(rec.path));
      })
      .map((rec) => 'workspace:' + rec.id);
    const picked = options.includeItems?.['workspaces'] ?? [];
    // 匹配上 → 只带「所属」的（用户自己勾选的照旧并集）；一条都没匹配上 → 整分区带上（广撒网比漏带安全）。
    const target = owned.length > 0 ? owned : records.map((rec) => 'workspace:' + rec.id);
    return { ids: [...new Set([...picked, ...target])], total: records.length, matched: owned.length > 0, unreadable: false };
  }

  /**
   * 导出：收集 → 过滤 → checksum → manifest → ZIP。
   * 返回 zipPath（含文件名）、manifest、报告。
   */
  async export(options: ExportOptions): Promise<{ zipPath: string; manifest: Manifest; report: ExportReport }> {
    const { includeSecrets, only } = options;
    if (includeSecrets && !this.encryption) {
      throw new Error(this.msg('export.encryptionRequired'));
    }

    // 1. 选定分区（only 过滤 + 默认包含）
    //    条目级选择（Phase 1）：includeItems[s] === [] 表示用户把该分区整个取消了 ——
    //    与「未勾选该分区」等价，在选定阶段即剔除，不产出空载荷分区，
    //    manifest.sections / report.excluded 如实反映（绝不静默变成「导出成功但内容为空」）。
    //    纵深防御：宿主已保证不下发空白名单，此处覆盖 CLI / 第三方直接调用 core 的情况。
    // issue #39 Feature 1：`sessions: { limit }` 是**显式分区选择 + 数量筛选**。
    // sessions 的 defaultIncluded=false（Quick Export 不带会话），所以键存在必须自己把该分区
    // 选上；limit=0 反之把该分区整体剔除（等价于未勾选，不产出空载荷分区）。
    const sessionsLimit = options.sessions === undefined
      ? undefined
      : normalizeSessionLimit(options.sessions.limit);
    const sessionsRequested = options.sessions !== undefined && sessionsLimit !== 0;
    // issue #45：导出会话必须连带其所属工作区（否则目标机上会话显示不出来）。
    // 「导出了会话」有三种表达方式：sessions 键（数量筛选）、only 列表、条目级 includeItems.sessions。
    const sessionsSelected = sessionsRequested
      || (options.only?.includes('sessions') ?? false)
      || (options.includeItems?.['sessions']?.length ?? 0) > 0;
    // 加固（真机事故复现）：只要导出会话，工作区**一定**跟着走 —— 归属判定不出来就整分区带上，
    // 连一条工作区记录都没有也必须显式告警。绝不产出「有会话、没工作区」的包：那在目标机上就是
    // 「数据恢复了却看不见」，用户会直接理解成「对话丢了」。
    const coupling = sessionsSelected ? await this.coupleSessionWorkspaces(options) : undefined;
    const carryWorkspaces = coupling !== undefined && coupling.ids.length > 0;
    // 连带白名单必须与分区选定共用**同一份** includeItems：否则用户「把工作区全部取消勾选」
    // （includeItems.workspaces = []）会在第二个 filter 里把刚被强制选中的分区再挡掉。
    const effectiveIncludeItems: Partial<Record<SectionId, string[]>> | undefined = carryWorkspaces
      ? { ...options.includeItems, workspaces: coupling.ids }
      : options.includeItems;
    const selected = this.adapters
      .filter((a) => {
        if (a.id === 'sessions') {
          if (sessionsLimit === 0) return false;
          if (sessionsRequested) return true;
        }
        // issue #45：勾选/导出 sessions 时，工作区分区**强制**跟着走（用户没勾也要带 —— 不带就必然显示不出来）
        if (a.id === 'workspaces' && carryWorkspaces) return true;
        return only === undefined ? a.defaultIncluded : only.includes(a.id);
      })
      .filter((a) => (effectiveIncludeItems?.[a.id]?.length ?? 1) > 0)
      .map((a) => a.id);

    // 2. 逐 adapter 收集（导出数据）
    const sections: ExportSection[] = [];
    // #163：本次是不是「默认选择」——`only` 缺省 = 走各 adapter 的 defaultIncluded，属默认路径。
    // 文件类分区据此收窄自己的默认收集面（`pluginData` 默认只收 `role === 'memory'` 的区域；
    // 用户显式勾选该分区时收全部区域）。调用方显式给出该字段时以调用方为准。
    const defaultSelection = options.defaultSelection ?? only === undefined;
    const effectiveOptions: ExportOptions = {
      ...(effectiveIncludeItems === options.includeItems
        ? options
        : { ...options, includeItems: effectiveIncludeItems }),
      defaultSelection,
    };
    const warnings: string[] = [];
    // 连带行为必须**永远**在报告里可见：带了几条 / 一条都没匹配上（整分区带上）/ 本机根本没有记录。
    if (coupling !== undefined) {
      if (coupling.unreadable) warnings.push(this.msg('export.sessionsWorkspacesUnreadable'));
      else if (coupling.total === 0) warnings.push(this.msg('export.sessionsWithoutWorkspaces'));
      else if (coupling.matched) warnings.push(this.msg('export.sessionsWorkspacesCoupled', { count: String(coupling.ids.length) }));
      else warnings.push(this.msg('export.sessionsWorkspacesCarriedAll', { count: String(coupling.ids.length) }));
    }
    const redactedHits: SensitiveHit[] = [];
    /** #164：文件类分区是否真的处理过凭据（脱敏或排除）→ containsSecrets 的判据之一 */
    let secretsHandledInFileSections = false;
    /** #164：manifest 脱敏清单（只有路径 / 动作 / 原因码，绝不含值） */
    const fileSectionRedactions: FileSectionSecretManifestEntry[] = [];
    const included: ExportReport['included'] = [];
    const excluded: SectionId[] = this.adapters.filter((a) => !selected.includes(a.id)).map((a) => a.id);

    // m1 埋点：每导出一个分区前上报真实进度（onSection 抛错不得中断导出）
    let sectionIndex = 0;
    /** 已驻留的分区数据字节（内存闸门用；只加不减，见 core/bundle-memory.ts） */
    let residentBytes = 0;
    let maxEntryBytes = 0;
    /** `P1-3` 包内区域清单：由支持该能力的分区自己报（其余分区不产条目） */
    const bundleAreas: ManifestArea[] = [];
    const diagnostics: ReportDiagnostic[] = [];
    for (const adapter of this.adapters) {
      if (!selected.includes(adapter.id)) continue;
      assertNotAborted(options.signal, `export:${adapter.id}`);
      sectionIndex += 1;
      try {
        this.onSection?.({ section: adapter.id, index: sectionIndex, total: selected.length });
      } catch {
        // 埋点回调失败不影响导出本身（进度是尽力而为）
      }
      let inFlightBytes = 0;
      let inFlightMaxEntry = 0;
      const adapterOptions: ExportOptions = {
        ...effectiveOptions,
        onBytes: (deltaBytes, entryBytes) => {
          effectiveOptions.onBytes?.(deltaBytes, entryBytes);
          inFlightBytes += Math.max(0, deltaBytes);
          inFlightMaxEntry = Math.max(inFlightMaxEntry, entryBytes);
          assertBundlePeakBytes(
            estimateExportPeakBytes(residentBytes + inFlightBytes, Math.max(maxEntryBytes, inFlightMaxEntry)),
            this.memoryBudget,
            this.msg,
            'export',
          );
        },
      };
      let section: ExportSection;
      try {
        section = await withIoTimeout(
          adapter.export(this.ctx, adapterOptions),
          options.ioTimeoutMs,
          `export:${adapter.id}`,
          options.signal,
        );
      } catch (err) {
        if (err instanceof BundleMemoryBudgetError || isIoControlError(err)) throw err;
        // 单个分区失败不拖垮整体（§34.17）；如实告警并跳过
        warnings.push(this.msg('export.sectionFailed', { adapter: adapter.id, reason: err instanceof Error ? err.message : String(err) }));
        excluded.push(adapter.id);
        continue;
      }
      // `P1-3`：分区若能报出「包内区域清单」，在这里收上来（能力可选，缺省不产条目）。
      const areaSource = adapter as { areaManifestOf?: (section: ExportSection) => ManifestArea[] };
      if (typeof areaSource.areaManifestOf === 'function') {
        try {
          bundleAreas.push(...areaSource.areaManifestOf(section));
        } catch {
          // 区域清单是**附加信息**：它坏了不许影响导出本身
        }
      }
      // 3. Secret 过滤：结构化数据逐一过 scanner（剥离值）；
      //    文件类分区（skills/agentPresets/agentInstructions/pluginFiles/sessions/self…）是用户的真实文件，
      //    #164 起：命中凭据的文本文件**先脱敏再落包**，凭据文件按路径默认排除，二进制保持原样跳过。
      let sanitized = section.data;
      if (!isFileSection(adapter.id)) {
        // issue #136 C：脱敏 + 归属标注走唯一入口（与同步侧五个出口同一份字节）。
        // 归属信息随载荷走（plugins 的 patch 行 `redactedPaths`），报告统计仍用全量命中。
        const scanned = sanitizeSectionData(adapter, this.scanner, section.data);
        redactedHits.push(...scanned.hits);
        sanitized = scanned.sanitized;
      } else {
        // 加密导出（includeSecrets=true）表示用户已用密码明确选择「带着秘密一起走」：文件类分区原样入包，
        // 不再做默认排除与脱敏（oauth.json / credentials*.json 也随之进包，不写脱敏清单）。
        // 但仍做一次**只读检测**，让报告里的 containsSecrets 与包里真实字节一致（以落包字节为准）。
        const outcome = redactFileSectionSecrets(this.scanner, section.data);
        if (includeSecrets) {
          if (outcome !== null && outcome.hits.length > 0) secretsHandledInFileSections = true;
        } else if (outcome !== null) {
          sanitized = outcome.data;
          // 报告统计只认**实际改写**的命中：未落包的命中不再计入 redactedHits。
          redactedHits.push(...outcome.hits);
          if (outcome.redactedPaths.length > 0 || outcome.excluded.length > 0) {
            secretsHandledInFileSections = true;
          }
          // 已脱敏：逐文件告警 + 截断汇总（同一文件多行命中只报一次）
          const warnedRedacted = outcome.redactedPaths.slice(0, MAX_FILE_SECTION_WARNINGS_PER_SECTION);
          for (const redactedPath of warnedRedacted) {
            warnings.push(this.msg('export.fileSectionSecretRedacted', { section: adapter.id, path: redactedPath }));
          }
          if (outcome.redactedPaths.length > warnedRedacted.length) {
            warnings.push(this.msg('export.fileSectionSecretRedactedTruncated', {
              section: adapter.id, count: outcome.redactedPaths.length - warnedRedacted.length,
            }));
          }
          // 已排除：路径 + 原因（只列路径，绝不含值）；与脱敏同一档位：
          // 每分区逐条列出的文件数 ≤ MAX_FILE_SECTION_WARNINGS_PER_SECTION，超出补一条汇总（截断不得静默）。
          const warnedExcluded = outcome.excluded.slice(0, MAX_FILE_SECTION_WARNINGS_PER_SECTION);
          for (const item of warnedExcluded) {
            warnings.push(this.msg('export.fileSectionSecretExcluded', {
              section: adapter.id,
              path: item.path,
              reason: this.msg(exclusionReasonMsgKey(item.reason)),
            }));
          }
          if (outcome.excluded.length > warnedExcluded.length) {
            warnings.push(this.msg('export.fileSectionSecretExcludedTruncated', {
              section: adapter.id, count: outcome.excluded.length - warnedExcluded.length,
            }));
          }
          if (outcome.unscannedCount > 0) {
            warnings.push(this.msg('export.fileSectionScanBudgetExhausted', {
              section: adapter.id, count: outcome.unscannedCount,
            }));
          }
          // manifest 脱敏清单（只有路径 / 动作 / 原因码）：schema 类型不在本改动作用域，结构扩展写入。
          for (const redactedPath of outcome.redactedPaths) {
            fileSectionRedactions.push({ section: adapter.id, path: redactedPath, action: 'redacted' });
          }
          for (const item of outcome.excluded) {
            fileSectionRedactions.push({ section: adapter.id, path: item.path, action: 'excluded', reason: item.reason });
          }
        }
      }
      sections.push({ ...section, data: sanitized });
      included.push({ section: adapter.id, counts: section.counts });
      warnings.push(...section.warnings);
      if (section.diagnostics !== undefined && section.diagnostics.length > 0) {
        for (const diag of section.diagnostics) {
          diagnostics.push(diag.section === undefined ? { ...diag, section: adapter.id } : diag);
        }
      }
      // 3b. 内存闸门：每收一个分区复核一次（写盘还要 deflate 输出，越早停手越少拖后续分区进内存）。
      residentBytes += sectionBytesOf(sanitized);
      maxEntryBytes = Math.max(maxEntryBytes, maxSectionEntryBytes(sanitized));
      assertBundlePeakBytes(estimateExportPeakBytes(residentBytes, maxEntryBytes), this.memoryBudget, this.msg, 'export');
    }

    // issue #45 ③（真机事故加固）：导出会话时让包**自洽** —— 把本次真正带走的会话 id 声明进所属工作区记录。
    // 为什么必须：DSH 注册表的 sessionIds 覆盖率极低（真机实测 570 条里只有 23 条在里面），用户勾选的
    // 对话往往**不在**里面 —— 于是目标机上「工作区记录里没有它 → 没有任何人把它登记进工作区 → 对话
    // 看不见」（真机复现：导出 3 次对话 + 7 条工作区，导入后 3 次对话全部不可见，反倒刷出 156 条
    // 「未能登记」的误报）。**只增不减**：注册表原有的 id 保留，它们对「目标机本来就有这些会话」的
    // 场景仍然有用；包内没带数据的 id 由导入侧按「不在此包内」如实分类，不再当成路径映射错误。
    if (sessionsSelected) {
      const sessionsSection = sections.find((s) => s.sectionId === 'sessions');
      const workspacesSection = sections.find((s) => s.sectionId === 'workspaces');
      if (sessionsSection !== undefined && workspacesSection !== undefined) {
        const linked = declareBundledSessionsInWorkspaces(sessionsSection.data, workspacesSection.data);
        if (linked.declared > 0) {
          warnings.push(this.msg('export.sessionsDeclaredInWorkspaces', {
            count: String(linked.declared), workspaces: String(linked.workspaces),
          }));
        }
      }
    }

    // 4. 组装 ZIP 条目（JSON 分区 + 文件类分区 + secrets.enc + checksums + manifest）
    const entries: { name: string; data: Uint8Array }[] = [];
    const sectionFlags = buildSectionFlags(sections);
    // #164：containsSecrets 以**最终落包字节**为准 —— 文件类分区里被脱敏 / 被排除的凭据也算
    // 「本包处理过秘密」，不能让含明文 JWT 的包自称 false。
    let containsSecrets = secretsHandledInFileSections;
    let encrypted = false;
    let encryption: Manifest['security']['encryption'] = null;

    for (const section of sections) {
      if (isFileSection(section.sectionId)) {
        const prefix = SECTION_FILE_PREFIXES[section.sectionId]!;
        const files = (section.data as { files?: { relativePath: string; data: Uint8Array }[] }).files ?? [];
        // 打包侧兜底（审计 P2-1 P0）：第三方插件数据分区的根是**系统主目录**，收集侧已按同一判据
        // 剔除凭据文件；这里再判一次，防止「收集侧漏判 / 消费者手工构造 section」把整文件秘密写进 ZIP。
        // 判据唯一来源 = utils/paths.ts 的 isSensitiveHomeRel（只守 pluginData/pluginAssets 两个分区）；
        // P0-4 起另有一档「与分区无关」的文件名判据，见下方 excludedByName（F3-01 / F3-02）。
        const guardCredentials = section.sectionId === 'pluginData' || section.sectionId === 'pluginAssets';
        let droppedSensitive = 0;
        let droppedSample = '';
        // P0-4（F3-01/F3-02）· 敏感判据统一出口：`isSensitiveFileName`（core/backup-plan.ts 的单一来源）
        // 在这里补一次**分区无关**的判定。为什么必须在装配口再判：`FilesSection.files[]` 的消费者不止
        // 收集侧（手工构造的 section / 外部来源 / 市场包都走这条装配路径），出厂口是唯一必经点；
        // 只改收集侧等于「换个入口就漏」。
        // 加密导出（includeSecrets=true）不进这一档：那是用户用密码**明确要求**带着秘密一起走，
        // 与 #164 对文件类分区的放宽同语义。否则加密备份会静默丢掉用户的私钥，恢复后只剩残缺。
        const excludedByName: string[] = [];
        for (const file of files) {
          if (guardCredentials && isSensitiveHomeRel(file.relativePath)) {
            droppedSensitive += 1;
            if (droppedSample === '') droppedSample = file.relativePath;
            continue;
          }
          if (isSensitiveFileName(file.relativePath)) {
            if (!includeSecrets) {
              excludedByName.push(file.relativePath);
              continue;
            }
            // 加密导出：按名已知是秘密，而内容扫描**认不出全部私钥形态**（非 PEM 的副本、
            // `*.p12`/`*.keystore` 这类二进制容器按二进制整文件跳过 —— 实测 `pem-private-key` 规则
            // 只认 `-----BEGIN … PRIVATE KEY-----`）⇒ 必须在这里置位，否则 manifest 会一边把私钥写进包、
            // 一边报 `containsSecrets=false`。
            // 注意：`containsSecrets` 已在装配循环**之前**由 `secretsHandledInFileSections` 初始化过一次
            // （#164「以最终落包字节为准」），所以这里必须直接置位，只改标志等于改一个已经读走的变量。
            secretsHandledInFileSections = true;
            containsSecrets = true;
          }
          entries.push({ name: `${prefix}${file.relativePath}`, data: file.data });
        }
        if (excludedByName.length > 0) {
          // 报告口径与 #164 的排除档一致：逐条列路径 + 原因码，超出上限补一条汇总（截断不静默）。
          const warnedExcluded = excludedByName.slice(0, MAX_FILE_SECTION_WARNINGS_PER_SECTION);
          for (const rel of warnedExcluded) {
            warnings.push(this.msg('export.fileSectionSecretExcluded', {
              section: section.sectionId,
              path: rel,
              reason: this.msg(exclusionReasonMsgKey('credentials-file')),
            }));
          }
          if (excludedByName.length > warnedExcluded.length) {
            warnings.push(this.msg('export.fileSectionSecretExcludedTruncated', {
              section: section.sectionId, count: excludedByName.length - warnedExcluded.length,
            }));
          }
          for (const rel of excludedByName) {
            fileSectionRedactions.push({ section: section.sectionId, path: rel, action: 'excluded', reason: 'credentials-file' });
          }
        }
        if (droppedSensitive > 0) {
          warnings.push(this.msg('export.pluginDataSensitiveSkipped', {
            count: String(droppedSensitive), sample: droppedSample,
          }));
        }
        // 包内元数据（extras 的 symlinks.json / excluded.json）：**不**放进分区前缀，而是 zip 根
        // `meta/<sectionId>/<name>`（见 `coverage-map.ts` 的 `PACKAGE_META_PREFIX`）。理由：extras 的
        // 包内相对路径与 home 相对路径 1:1，若载体也落在 `extras/` 下，用户 home 里真有一个顶层
        // `symlinks.json` 就会撞成同名 zip 条目。放在 `meta/` 下既不撞名，也仍被 checksums 逐条校验。
        for (const meta of section.metaFiles ?? []) {
          entries.push({ name: `${PACKAGE_META_PREFIX}${section.sectionId}/${meta.relativePath}`, data: meta.data });
        }
        continue;
      }
      const jsonPath = SECTION_JSON_PATHS[section.sectionId];
      if (jsonPath === undefined) continue;
      entries.push({
        name: jsonPath,
        data: Buffer.from(stringifyJsonSafe(section.data, { space: 2 }), 'utf8'),
      });
    }

    // 4a. extras 写侧体积复核（计划 §3h / RT4-2）：压缩比只有压完才知道，而 manifest 与 checksums
    //     必须在写盘前定稿（读侧按 checksums 逐条校验，缺一条就是坏包）。所以在**生成 checksums 之前**
    //     先度量一遍，把「本包读侧限额（BUNDLE_ZIP_LIMITS）必然拒绝」的 extras 单元整块剔掉，清单交给 manifest.extrasSkipped。
    //     既有分区（unitOf 返回 undefined）永不剔除，但仍然计入累计量（`planZipWrite` 的边界语义）。
    //     代价：仅当本包含 extras 条目时，被复核条目压缩两遍（度量 + 写出）；其余分区零开销。
    const extrasPrefix = SECTION_FILE_PREFIXES.extras ?? 'extras/';
    // 包内元数据不是单元：它们落在 `meta/` 下（`PACKAGE_META_PREFIX`），永不命中 `extrasPrefix`，
    // 所以不需要额外排除；预算复核只按 extras 单元判。
    const extrasPlan = entries.some((e) => e.name.startsWith(extrasPrefix))
      ? await planZipWrite(entries, this.bundleLimits, (name) => (name.startsWith(extrasPrefix) ? name : undefined))
      : null;
    if (extrasPlan !== null && extrasPlan.skipped.length > 0) {
      entries.splice(0, entries.length, ...extrasPlan.kept);
    }
    // 4b. 写侧整包总量闸（t36 的第二半）：分区闸是 **per-adapter** 的，两分区各 1.9 GiB 合计 3.8 GiB 也放行；
    //     而读侧 maxTotalBytes 只认 2 GiB ⇒ 不在这里硬失败，就会产出一个「自家导入必拒」的包。
    //     不做静默剔除：宁可明确失败，也不给用户半个包。
    const bundleTotalBytes = entries.reduce((sum, e) => sum + e.data.length, 0);
    const bundleMaxTotal = this.bundleLimits.maxTotalBytes ?? (BUNDLE_ZIP_LIMITS.maxTotalBytes as number);
    if (bundleTotalBytes > bundleMaxTotal) {
      const mib = (n: number): number => Math.max(1, Math.round(n / (1024 * 1024)));
      throw new Error(this.msg('export.bundleTooLarge', { actual: mib(bundleTotalBytes), limit: mib(bundleMaxTotal) }));
    }

    // 预算跳过清单：收集侧（单文件/累计/条目/长路径）+ 写侧（压缩比）= 同一份 `manifest.extrasSkipped`
    const extrasSkipped: NonNullable<Manifest['extrasSkipped']> = [
      ...sections.flatMap((section) => section.extrasSkipped ?? []),
      ...(extrasPlan?.skipped ?? []).map((skip) => ({
        path: skip.name.slice(extrasPrefix.length),
        bytes: skip.bytes,
        reason: skip.reason,
      })),
    ];

    // secrets.enc：有加密提供者即生成。includeSecrets=true 时加密真实的凭据原文；
    // 只勾选加密（不导出密钥）时加密空内容占位，备份仍标记 encrypted（导入需密码），
    // 但绝不把凭据值放进去（containsSecrets 保持 false；安全不变量不破）。
    if (this.encryption) {
      const credentialsFile = path.join(this.ctx.homeDir, '.credentials.yaml');
      let plaintext: string;
      if (includeSecrets) {
        try {
          const raw = await this.ctx.fs.readFile(credentialsFile);
          plaintext = Buffer.from(raw).toString('utf8');
        } catch (err) {
          warnings.push(this.msg('export.credentialsReadFailed', { reason: err instanceof Error ? err.message : String(err) }));
          plaintext = '';
        }
      } else {
        plaintext = '';
      }
      const result = await this.encryption.encrypt(plaintext);
      entries.push({ name: 'security/secrets.enc', data: result.blob });
      encryption = result.info;
      // 只置 true、绝不回写 false：文件类分区的脱敏结论不能被「未勾选密钥」覆盖。
      if (includeSecrets && plaintext !== '') containsSecrets = true;
      encrypted = true;
    }

    // 4b. 文件级 vault（includeSecrets=false：敏感文件明文不进归档 → 镜像到本机 vault）。
    //     尽力而为：任何失败仅记警告，不中断导出。includeSecrets=true 时秘密已加密进归档，
    //     无需镜像（vault 只服务于「明文不进备份」的本机留存场景）。
    let vaultRefreshed = 0;
    if (!includeSecrets) {
      try {
        const vault = await refreshVault(this.ctx.fs, this.vaultDataDir, this.ctx.homeDir, DEFAULT_SENSITIVE_RELS);
        vaultRefreshed = vault.mirrored.length;
        if (vault.mirrored.length > 0) {
          warnings.push(this.msg('export.vaultRefreshed', { count: vault.mirrored.length }));
        }
        for (const s of vault.skipped) {
          warnings.push(this.msg('export.vaultRefreshSkipped', { rel: s.rel, reason: s.reason }));
        }
      } catch (err) {
        warnings.push(this.msg('export.vaultRefreshFailed', { reason: err instanceof Error ? err.message : String(err) }));
      }
    }

    // 5. checksums（覆盖除 manifest/checksums 外的全部条目）
    const checksums = buildChecksums(entries);
    entries.push({ name: CHECKSUMS_FILE, data: Buffer.from(stringifyJsonSafe(checksums, { space: 2 }), 'utf8') });

    // 6. manifest（最后写：需要完整分区与安全信息）
    const manifest = buildManifest({
      // 跨机基础路径重定基的依据（issue #45）：本机 DSH home 随包走
      sourceHome: this.ctx.homeDir,
      exporterVersion: this.exporterVersion,
      dshVersion: this.ctx.dshVersion,
      platform: this.ctx.platform as Manifest['source']['platform'],
      arch: this.ctx.arch,
      sections: sectionFlags,
      containsSecrets,
      encrypted,
      encryption,
      exportedAt: this.now().toISOString(),
    });
    // 预算超限清单是「可缺省」字段（计划 §5）：为空即不写，旧包/无 extras 的包字节不变。
    if (extrasSkipped.length > 0) manifest.extrasSkipped = extrasSkipped;
    // #164 脱敏清单：可缺省字段，为空即不写（旧包字节不变）；结构扩展写入，
    // 因为 src/schema/types.ts 的 Manifest 类型不在本次改动作用域内。
    if (fileSectionRedactions.length > 0) {
      manifest.fileSectionRedactions = fileSectionRedactions;
    }
    // `P1-3` 包内区域清单：可缺省字段，为空即不写（旧包字节不变）。两阶段上线：本版只写不读。
    if (bundleAreas.length > 0) manifest.areas = bundleAreas;
    entries.push({ name: MANIFEST_FILE, data: Buffer.from(stringifyJsonSafe(manifest, { space: 2 }), 'utf8') });

    // 7. 落盘
    const outPath = options.outPath ?? defaultOutPath(this.now());
    await writeZip(outPath, entries);
    // 体检缓存失效（计划 D11 三处之一）：导出会在 vault 刷新 / 快照落盘后改变盘面事实，
    // 之前算出的覆盖率结论可能已过期 —— 成功写出包即失效一次，下一次查询重算。
    clearCoverageAuditCache();
    const stat = await fs.stat(outPath);

    // 日志不泄值：只记分区与命中数量
    this.ctx.log.info('导出完成', {
      file: path.basename(outPath),
      sizeBytes: stat.size,
      sections: Object.keys(sectionFlags).filter((k) => sectionFlags[k as SectionId]),
      redactedFields: redactedHits.length,
      containsSecrets,
      encrypted,
      vaultRefreshed,
    });

    const report: ExportReport = {
      included,
      excluded,
      security: {
        secretsExcluded: !includeSecrets,
        containsSecrets,
        encrypted,
        redactedHits: redactedHits.length,
        vaultRefreshed,
      },
      file: { name: path.basename(outPath), sizeBytes: stat.size },
      warnings,
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
    return { zipPath: outPath, manifest, report };
  }
}

/** 构建 manifest.sections 布尔表（只含实际导出分区） */
function buildSectionFlags(sections: ExportSection[]): Manifest['sections'] {
  const flags = {} as Manifest['sections'];
  for (const id of Object.keys(SECTION_JSON_PATHS) as SectionId[]) flags[id] = false;
  for (const id of Object.keys(SECTION_FILE_PREFIXES) as SectionId[]) flags[id] = false;
  flags['secrets'] = false;
  for (const section of sections) flags[section.sectionId] = true;
  return flags;
}

function defaultOutPath(now: Date): string {
  return `dsh-config-${formatDateOnly(now)}.zip`;
}

/** 供报告使用：导出器身份（避免与 manifest 常量重复维护） */
export const EXPORTER_INFO = { name: EXPORTER_NAME };
