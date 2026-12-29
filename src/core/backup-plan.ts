/**
 * 离线文件级备份计划（CLI `backup`）：把 $DSH_HOME 下**离线可直读**的配置打成
 * 与 GUI 导出同结构的 ZIP（manifest.json + integrity/checksums.json + 分区目录）。
 *
 * ## 为什么是「文件级」
 * CLI 的硬约束是**绝不 import `@deepseek-ai/*`**（README 明示：peer 缺失也能跑）。
 * 结构化分区（settings/ui/providers/plugins/mcp/prompts/workspaces/credentialsStatus）
 * 必须经 DSH Service 门面（HostContext）读值，离线根本拿不到；而文件类分区
 * （skills / agentPresets / agentInstructions / pluginFiles / self）在磁盘上**本来就是
 * 真实文件**，因此离线可完整收集并原样重建。
 *
 * 本模块**不伪造**结构化分区载荷：读不到的分区一律不进归档、manifest 标记 false，
 * 并在报告里显式列为不可用（宁可如实告知，也不给一个「声称含设置、实际为空」的
 * 假备份——那会让恢复者以为配置已经保住）。
 *
 * ## 产物兼容性
 * ZIP 内路径直接复用 `schema/config.ts` 的 `SECTION_FILE_PREFIXES`，
 * manifest / checksums 复用 `schema/manifest.ts` + `utils/hashing.ts` 的同一构造方式，
 * 因此产物可被 GUI 导入向导按既有格式解析。
 *
 * ## relativePath 语义（与各 adapter 严格一致）
 * 各 adapter 的 `relativePath` 是**相对其 baseDir** 的路径（见
 * `adapters/file-collection.ts`：导出时把 home 相对路径裁掉 baseDir 前缀）。因此
 * 归档条目名 = `SECTION_FILE_PREFIXES[section] + (homeRel 去掉 baseDir 前缀)`，
 * 导入时 `path.join(baseDir, relativePath)` 才能精确还原原位置。
 *
 * ## 安全不变量（与 README「默认不含任何密钥」硬规则一致）
 *  - 凭据类文件（`.credentials.*` / `.env` / `*.pem` 等）**显式黑名单排除**；
 *  - 只收集白名单目录与显式文件，**绝不对 homeDir 整目录递归**；
 *  - 只收普通文件：特殊文件（设备/FIFO/套接字）一律跳过；**目录 junction / 符号链接
 *    会被跟随**（issue #37：与 GUI 导出同一内核 `utils/recursive-walk.ts`），
 *    目标越出 homeDir 或断链的链接跳过但**写进 warnings**——绝不静默少收内容；
 *    普通目录**超过层级上限**同样留痕（cli-F2），且告警措辞按**真实来源**分派（t37：链接类 vs 目录超深）；
 *  - 命中 `isReservedInternalRel` 的内部命名空间（locks/snapshots/transactions…）跳过；
 *  - 运行时依赖目录 node_modules（任意深度）**整棵跳过**（issue #76：与 plugins 分区的 npm pack 同口径，
 *    依赖树可由包内 package.json / lock 重建），跳过了哪些目录、各多少文件一律写进 warnings；
 *  - `pluginFiles`（第三方插件自有文件）**默认不收**：与 GUI 侧同为 deviceSpecific「任意文件
 *    直通、无内容过滤」，需用户显式 `--sections pluginFiles` 选中并附带显式告警；
 *    `dsh-ssh.json` 等含明文主机密码的文件已纳入统一敏感名黑名单（`isSensitivePluginFile`），
 *    即便显式选中也不读取、不进包。
 *
 * 零 DSH 运行时依赖：仅 `node:fs/promises` + `node:path` + 本仓库零依赖模块。
 */
import { engineMsg } from './messages-core-domain.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import {
  buildPluginDataAreaManifest,
  classifyPluginDataFile,
  collectReservedRootSourcesVia,
  encodePluginDataArchiveEntry,
  mergePluginDataSources,
  scanDeclaredDataSourcesVia,
  scanSafePluginDataArea,
} from './plugin-data-declared.ts';
import { buildChecksums } from '../utils/hashing.ts';
import { stringifyJsonSafe } from '../utils/json.ts';
import { buildManifest, CHECKSUMS_FILE, MANIFEST_FILE } from '../schema/manifest.ts';
import { listRecursiveFollowingLinks } from '../utils/recursive-walk.ts';
import type { ListRecursiveOptions, RecursiveListing, SkippedLink } from '../utils/recursive-walk.ts';
import { assertNotAborted, isIoControlError, withIoTimeout } from '../utils/io-control.ts';
import {
  normalizePath,
  isPathSafe,
  isReservedInternalRel,
  isSensitiveFileName,
  isSensitivePluginFile,
  SENSITIVE_FILE_BASENAMES,
} from '../utils/paths.ts';
import {
  BUILTIN_PLUGIN_DATA_SOURCES,
  areaKey,
  areasForSection,
  cacheHolesOf,
  dshHomePrefixInOsHome,
  isForbiddenDshHomeClaim,
  type PluginDataArea,
  type PluginDataCacheHole,
  type PluginDataSource,
} from './plugin-data-registry.ts';
import { SECTION_FILE_PREFIXES, SECTION_IDS, requireSectionMeta } from '../schema/config.ts';
import {
  DEFAULT_PLUGIN_FILE_WHITELIST,
  PLUGIN_FILES_DEFAULT_COLLECT_DIR,
  SELF_BASE_DIR,
  SELF_CONFIG_FILES,
} from '../schema/backup-specs.ts';
import type { FileSectionExclusionReason, Manifest, ManifestArea, SectionId } from '../schema/types.ts';
import {
  MAX_FILE_SECTION_WARNINGS_PER_SECTION,
  NOOP_OBJECT_SECRET_SCANNER,
  redactFileSectionSecrets,
} from './file-section-secrets.ts';

/**
 * 默认离线备份分区（顺序 = 归档内写入顺序，保证产物可复现）。
 * 均属 GUI 侧 portable + 默认包含语义，且不含整文件秘密。
 */
export const DEFAULT_BACKUP_SECTIONS: readonly SectionId[] = [
  'skills', 'agentPresets', 'agentInstructions', 'self',
] as const;

/**
 * 需**显式选中**才收集的分区（deviceSpecific：文件内容不受控，可能含明文凭据）。
 * 与 GUI 侧 `pluginFiles.defaultIncluded = false` 严格对齐。
 */
export const OPT_IN_BACKUP_SECTIONS: readonly SectionId[] = ['pluginFiles', 'pluginData'] as const;

/** 全部可离线收集的分区（默认 ∪ 显式选中） */
export const OFFLINE_BACKUP_SECTIONS: readonly SectionId[] = [
  ...DEFAULT_BACKUP_SECTIONS, ...OPT_IN_BACKUP_SECTIONS,
] as const;

/**
 * 离线 CLI **明确不收集**的分区（第三方插件数据 / 附加文件）。
 *
 * 为什么不做：它的收集目标不是静态路径，而是「本机内置来源注册表 + 已安装插件自述声明」推导出来的
 * 区域（见 `core/plugin-data-registry.ts`），还要尊重环境变量覆盖判定 —— 这套判定住在 adapter 里
 * （走 HostContext 门面），而 CLI 的硬约束是**绝不 import DSH 门面**（peer 缺失也要能跑）。
 * 在这里手抄一份区域表会立刻与注册表漂移（正是本文件开头反复说的那类缺陷），所以选择**显式不适用**：
 * 用户显式 `--sections pluginData` 时给一条可执行的提示（改用 GUI 导出/导入），而不是静默不收。
 *
 * `customData` 同理：它的收集面由用户规则的 dsh.dataDirs 解析决定（含 env/resolve/allowOutsideHome），
 * 离线侧无从得知 ⇒ 显式不适用（用户显式选中时给可执行提示，改用 GUI 导出/导入）。
 */
export const OFFLINE_EXCLUDED_SECTIONS: readonly SectionId[] = ['pluginAssets', 'customData', 'sharedAgents'] as const;

/**
 * 离线**无法**收集的分区（需要 DSH Service 门面读值/权威脱敏）。仅用于报告与参数校验，
 * 绝不写进归档：这些分区的权威形态是 GUI 导出（经 DSH `describe({redactSecrets:true})`
 * 逐字段脱敏 + 可选加密），离线启发式脱敏做不到同等强度。
 */
export const OFFLINE_UNAVAILABLE_SECTIONS: readonly SectionId[] = [
  'settings', 'ui', 'providers', 'plugins', 'mcp', 'prompts', 'workspaces', 'credentialsStatus',
  // attachments 属用户数据、且**只允许带被选中会话引用过的对象**（见 adapters/attachments.ts）：
  // 离线 CLI 本就不收集会话，拿不到引用集合就只剩「整库照搬」—— 正是产品明确不做的行为。
  // 因此这里显式归入「离线不可用」，让 `--sections attachments` 得到可执行提示（改用 GUI 导出）。
  'attachments',
] as const;

// 加载期自检（注册表派生，t30）：三个离线清单里的 id 必须都是**已注册分区**。
// 「离线可收集性」是注册表未建模的另一条轴（要脱离 DSH 读盘收集），故这三份清单仍是显式声明；
// 但拼错 id / 分区改名过去会让该分区「静默永不收集、永不报告」，现在模块加载即失败。
for (const id of [
  ...DEFAULT_BACKUP_SECTIONS, ...OPT_IN_BACKUP_SECTIONS, ...OFFLINE_UNAVAILABLE_SECTIONS,
  ...OFFLINE_EXCLUDED_SECTIONS,
]) {
  requireSectionMeta(id);
}

/**
 * 凭据类文件名黑名单（**整文件即秘密**，绝不进备份）。与 `security/vault.ts` 的
 * `DEFAULT_SENSITIVE_RELS` 同语义（此处独立声明，避免 CLI 传递依赖 `security/vault.ts`
 * 而拉入 FileSystemFacade 面）。
 */
export { SENSITIVE_FILE_BASENAMES, isSensitiveFileName, isSensitivePluginFile };

/**
 * 一个分区的收集定义。
 *  - `baseDir`：该分区 adapter 的基目录（相对 $DSH_HOME；'' = homeDir 根），
 *    决定 relativePath 的裁剪基准（必须与真实 adapter 一致）；
 *  - `dirs` / `files`：**home 相对路径**的收集目标（目录递归 / 固定文件）。
 */
interface SectionCollectSpec {
  baseDir: string;
  dirs?: readonly string[];
  files?: readonly string[];
  /** 报告用：该分区在 GUI 侧的人类可读名 */
  label: string;
  /** 收集该分区时必须提示的风险（第三方插件文件不受控） */
  risk?: string;
  /**
   * 动态区域：目录不是静态声明，而是由「已装插件自述声明」推导（`pluginData`）。
   * 离线侧复用同一份扫描器（`core/plugin-data-declared.ts`），不手抄区域表。
   */
  dynamic?: 'pluginData';
}

/**
 * `self` 分区**离线（CLI）导出**实际会打进包的文件（home 相对路径，带 `dsh-config-manager/` 前缀）。
 *
 * 为什么单独具名导出：它是「导出侧白名单」在 CLI 路径上的唯一事实源，必须能被守卫测试直接读到
 * （`tests/core/collection-drift-guard.test.ts` 拿它与 GUI 侧的 `SELF_CONFIG_FILES` 做集合比对）。
 * 内联在 `SECTION_SPECS` 里会让守卫只能读字符串字面量，等于没有守卫。
 *
 * **不含** `sync/sync-config.json` 与 `sync/sync-autosync.json`（SEC-01）：同步目标与自动同步开关是
 * 「目标机自己的决定」，跨机搬运等于让包决定把本机配置推到哪里。注意这与
 * `src/adapters/self.ts` 的 `SELF_IMPORT_BLOCKED_RELS` 是**两张故意分开的表**——那张管「包里有也
 * 不落地」（导入侧），这张管「根本不带走」（导出侧）；一边将来因别的理由变宽，不该连带解除另一边。
 */
export const SELF_OFFLINE_FILES: readonly string[] = SELF_CONFIG_FILES.map((rel) => `${SELF_BASE_DIR}/${rel}`);

/**
 * `pluginFiles` 分区**离线（CLI）导出**固定白名单文件（home 相对路径）。
 * 直接派生自 `src/core/backup-specs.ts` 的 `DEFAULT_PLUGIN_FILE_WHITELIST`。
 */
export const PLUGIN_FILES_OFFLINE_FILES: readonly string[] = DEFAULT_PLUGIN_FILE_WHITELIST;

/** 分区 → 离线收集定义（与各 adapter 的 baseDir / 白名单严格对齐） */
const SECTION_SPECS: Partial<Record<SectionId, SectionCollectSpec>> = {
  // adapters/skills.ts（FileCollectionAdapter，baseDir='skills'）
  skills: { baseDir: 'skills', dirs: ['skills'], label: 'Skills' },
  // adapters/agent-presets.ts（baseDir='.agent-presets'）
  agentPresets: { baseDir: '.agent-presets', dirs: ['.agent-presets'], label: 'Agent Presets' },
  // adapters/agent-instructions.ts（baseDir=''，仅全局 AGENTS.md）
  agentInstructions: { baseDir: '', files: ['AGENTS.md'], label: 'Agent Instructions' },
  // adapters/plugin-files.ts（baseDir=''，默认白名单 + 约定配置目录）——deviceSpecific
  pluginFiles: {
    baseDir: '',
    files: PLUGIN_FILES_OFFLINE_FILES,
    dirs: [PLUGIN_FILES_DEFAULT_COLLECT_DIR],
    label: "Other Plugins' Loose Files",
    get risk() { return engineMsg('core.backupPlan.pluginFilesRisk') },
  },
  // adapters/plugin-data.ts（区域 = 内置来源表 + 已装插件自述 dsh.dataDirs；离线复用同一扫描器）——deviceSpecific
  pluginData: {
    baseDir: '',
    label: 'Plugin data dirs',
    dynamic: 'pluginData',
    get risk() { return engineMsg('core.backupPlan.pluginDataRisk') },
  },  // adapters/self.ts（baseDir='dsh-config-manager'，SELF_CONFIG_FILES 白名单）
  self: {
    baseDir: 'dsh-config-manager',
    files: SELF_OFFLINE_FILES,
    label: "This Plugin's Own Config",
  },
};

/** 归档内一个条目（name 为 ZIP 内 posix 相对路径） */
export interface BackupEntry {
  name: string;
  data: Uint8Array;
}

/** 单个分区的收集结果（报告用，无内容） */
export interface SectionCollection {
  sectionId: SectionId;
  label: string;
  /** 实际进归档的条目数 */
  entryCount: number;
  /** 因凭据黑名单 / 保留命名空间 / 非常规文件而排除的数量 */
  excludedCount: number;
  /** 该分区附带的显式风险提示（选中的话输出层必须打印） */
  risk?: string;
}

/** 收集结果（尚未写盘） */
export interface BackupCollection {
  entries: BackupEntry[];
  sections: SectionCollection[];
  warnings: string[];
  /** 实际有内容、需要在 manifest.sections 置 true 的分区 */
  included: SectionId[];
  /** 选中但无内容（未写入）的分区 id */
  empty: SectionId[];
  /** 内容级凭据脱敏或排除是否命中（W8：真值推导 manifest.security.containsSecrets） */
  secretsHandled: boolean;
  /** 本轮实际收进包内的 pluginData 区域身份清单（供写入 manifest.areas[]） */
  areas: ManifestArea[];
}

/**
 * skippedLinks 条目 → 用户可见告警（t37：cli-F2 的措辞残留）。
 *
 * 为什么必须按 reason 分派措辞：`loop` / `outside-home` / `broken` / `unreadable` 是**链接**特有的
 * 跳过原因；而 `too-deep` 自 cli-F2 起对**普通目录**同样会记录（此前只有链接超深才记）—— 整块内容被
 * 深度上限裁掉时若仍写成「链接未进备份」，用户看到的原因就与真实来源（目录层级超出上限）不符。
 * 措辞里**不编具体层数**：上限常量住在 utils/recursive-walk.ts，本模块不 import 它的私有常量。
 *
 * 路径**不叠加分区前缀**：内核返回的 `s.path` 已是 homeDir 相对路径（含分区目录），再加一层
 * 会打印成 `skills/skills/...`（真机规模探针实测），与相邻的「目录读取失败」行口径也不一致。
 */
function skippedLinkWarning(s: SkippedLink): string {
  const at = engineMsg('core.backupPlan.pathWithReason', { path: s.path, reason: s.reason });
  if (s.reason === 'too-deep') {
    return engineMsg('core.backupPlan.tooDeep', { at });
  }
  return engineMsg('core.backupPlan.linkSkipped', { at });
}

/**
 * 递归列出目录下全部普通文件（**相对 homeDir** 的 posix 路径，已排序）；目录不存在 → 空。
 *
 * issue #37：与 GUI 导出共用 `utils/recursive-walk.ts` —— **跟随**目录 junction / 符号链接，
 * 并把「跟随了多少链接」「哪些链接/目录没进来（及原因）」写进 warnings。
 * 旧实现遇到链接目录直接跳过且零告警，用户拿到的是「成功但缺斤少两」的备份。
 */
function emitRecursiveListingWarnings(listing: RecursiveListing, warnings: string[]): void {
  for (const s of listing.skippedLinks) {
    warnings.push(skippedLinkWarning(s));
  }
  for (const dir of listing.unreadableDirs) {
    warnings.push(engineMsg('core.backupPlan.dirUnreadable', { dir }));
  }
  // issue #76：运行时依赖目录整棵跳过（内容未进备份）——必须可见，绝不静默。
  for (const dep of listing.skippedDepDirs) {
    const files = dep.files === null
      ? engineMsg('core.backupPlan.countNotMeasured')
      : engineMsg('core.backupPlan.fileCount', { count: dep.files });
    warnings.push(engineMsg('core.backupPlan.depDirSkipped', { path: dep.path, files }));
  }
  if (listing.followedLinks > 0) {
    warnings.push(engineMsg('core.backupPlan.followedLinks', { count: listing.followedLinks }));
  }
}

async function listFilesRecursive(
  dirAbs: string,
  homeDir: string,
  warnings: string[],
  options: ListRecursiveOptions = {},
): Promise<string[]> {
  const listing = await listRecursiveFollowingLinks(dirAbs, homeDir, options);
  emitRecursiveListingWarnings(listing, warnings);
  // P0-4c（F3-02 · CLI 侧）：链接目标命中凭据/私钥判据 ⇒ 该链接**按链接名收进来的目标内容**必须剔除。
  // 为什么必须在这里补：GUI 那条路已由 `adapters/file-collection.ts` 的 `dropSensitiveLinks` 堵住，但 CLI
  // 离线收集不走 adapter —— 它直接消费 walker 的 `paths`，而 `paths` 里放的是**链接名**，
  // `isSensitiveFileName(链接名)` 恒不命中，凭据明文会顶着 `x` 的名字进包（实测过）。
  // 判据与 GUI 同一份、不复制常量表：`utils/paths.ts` 的 isSensitiveHomeRel（凭据/token 形态）
  // ＋本文件的 isSensitiveFileName（凭据名 / 私钥证书形态）。只剔除 + 告警：walker 已经跟随过，
  // 这里不重复 walk、也不读目标内容（内容压根不会被读，因为路径已从返回面移除）。
  const sensitiveLinks = new Set<string>();
  for (const link of listing.followedFileLinks ?? []) {
    if (!isSensitivePluginFile(link.target)) continue;
    sensitiveLinks.add(link.path);
    warnings.push(engineMsg('core.backupPlan.linkSensitive', { path: link.path }));
  }
  return sensitiveLinks.size === 0 ? listing.paths : listing.paths.filter((p) => !sensitiveLinks.has(p));
}

/** home 相对路径去 baseDir 前缀 → 该分区 adapter 的 relativePath */
function toRelativePath(baseDir: string, homeRel: string): string {
  if (baseDir === '') return homeRel;
  const prefix = `${baseDir}/`;
  return homeRel.startsWith(prefix) ? homeRel.slice(prefix.length) : homeRel;
}

/** `--sections` 取值校验：返回选中分区或可读错误（未知 id 一律拒绝并列出合法值） */
export function parseSectionsArg(raw: string): { ok: true; sections: SectionId[] } | { ok: false; error: string } {
  const parts = raw.split(/[,\uFF0C\s]+/).filter((p) => p !== '');
  if (parts.length === 0) {
    return { ok: false, error: engineMsg('core.backupPlan.sectionsMissingValue') };
  }
  // 显式请求「不支持离线」的分区 → 单独一条可执行提示（不得当成「不存在的分区」）
  const notOffline = parts.filter((p) => (OFFLINE_EXCLUDED_SECTIONS as readonly string[]).includes(p));
  if (notOffline.length > 0) {
    return { ok: false, error: engineMsg('core.backupPlan.sectionNotOffline', { section: notOffline.join(', ') }) };
  }
  const unknown = parts.filter((p) => !(OFFLINE_BACKUP_SECTIONS as readonly string[]).includes(p));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: engineMsg('core.backupPlan.unknownSections', { unknown: unknown.join(', '), available: OFFLINE_BACKUP_SECTIONS.join(', ') }),
    };
  }
  // 去重并保持声明顺序，保证产物可复现
  const want = new Set(parts);
  return { ok: true, sections: OFFLINE_BACKUP_SECTIONS.filter((id) => want.has(id)) };
}

/** 离线备份收集的可选超时与中断控制参数（P2-7 / F4-11 · F4-12） */
export interface CollectBackupOptions {
  readonly signal?: AbortSignal;
  readonly ioTimeoutMs?: number;
  /** 断点续扫游标：跳过小于等于该 home 相对路径的条目 */
  readonly resumeAfterRel?: string;
  /** profile 名：`pluginData` 的区域表取本 profile 实际安装的插件声明（缺省 `web`） */
  readonly profile?: string;
  /** 区域级白名单（键形 `pluginData:<relPath>`，dshHome 区域为 `pluginData:@$<relPath>`）；缺省 = 该 profile 全部声明区域 */
  readonly includeItems?: readonly string[];
  /** OS 主目录（`pluginData` 的 `osHome` 根；缺省 `os.homedir()`，测试可注入） */
  readonly osHomeDir?: string;
}

interface PluginDataAreaTarget {
  readonly root: 'osHome' | 'dshHome';
  readonly relPath: string;
  readonly base: string;
  readonly area: PluginDataArea;
}

/**
 * 解析离线要收的插件数据区域。
 *
 * 区域表复用 GUI 同一份扫描器（`core/plugin-data-declared.ts` 的端口版），**不手抄**：
 *  - 声明被忽略（版本不支持 / 形状非法）→ 逐条 `pluginDataDropped` 告警；
 *  - `absolute` 区域离线不收（越出主目录的路径不进归档，安全不变量）；
 *  - 声明了 `envOverrides` 且该环境变量确实被设置 → 位置由环境决定，离线不复现，跳过并告警。
 */
async function resolvePluginDataAreas(
  homeDir: string,
  options: CollectBackupOptions,
  warnings: string[],
): Promise<{
  areas: PluginDataAreaTarget[];
  holes: readonly PluginDataCacheHole[];
  excluded: number;
  sourceEntries: readonly { source: PluginDataSource; area: PluginDataArea }[];
}> {
  const read = (rel: string): Promise<Uint8Array> =>
    fs.readFile(path.join(homeDir, ...normalizePath(rel).split('/')));
  const exists = async (rel: string): Promise<boolean> => {
    try {
      await fs.stat(path.join(homeDir, ...normalizePath(rel).split('/')));
      return true;
    } catch {
      return false;
    }
  };
  const scan = await scanDeclaredDataSourcesVia(read, options.profile);
  for (const d of scan.dropped) {
    warnings.push(engineMsg('core.backupPlan.pluginDataDropped', { packageName: d.packageName, path: d.path, reason: d.reason }));
  }
  const reserved = await collectReservedRootSourcesVia(exists, read, options.profile);
  const want = options.includeItems === undefined ? null : new Set(options.includeItems);
  const osHome = options.osHomeDir ?? homedir();
  const prefix = dshHomePrefixInOsHome(osHome, homeDir);
  const merged = mergePluginDataSources(BUILTIN_PLUGIN_DATA_SOURCES, scan.sources, reserved.sources, prefix);
  const areas: PluginDataAreaTarget[] = [];
  const holes = cacheHolesOf(merged.sources);
  const sourceEntries = areasForSection(merged.sources, 'pluginData');
  let excluded = 0;
  for (const { source: src, area } of sourceEntries) {
    const key = areaKey(area.root, area.relPath);
    if (want !== null && (key === null || !want.has('pluginData:' + key))) continue;
    if (area.root === 'absolute') {
      warnings.push(engineMsg('core.backupPlan.pluginDataAbsoluteSkipped', { path: area.relPath }));
      excluded += 1;
      continue;
    }
    // 禁认领闸门（与 GUI 导出同口径）：dshHome 声明、以及 osHome 声明经本机前缀映射后
    // 落进 $DSH_HOME 控制面/噪声入口的，离线也不收录并留告警。
    if (isForbiddenDshHomeClaim(area.root, area.relPath, prefix)) {
      warnings.push(engineMsg('core.backupPlan.pluginDataDropped', {
        packageName: src.packages[0] ?? src.id,
        path: area.relPath,
        reason: 'reserved-dsh-path',
      }));
      excluded += 1;
      continue;
    }
    const overridden = (area.envOverrides ?? []).some((name) => {
      const v = process.env[name];
      return v !== undefined && v !== '';
    });
    if (overridden) {
      warnings.push(engineMsg('core.backupPlan.pluginDataEnvOverridden', { path: area.relPath }));
      excluded += 1;
      continue;
    }
    areas.push({ root: area.root, relPath: area.relPath, base: area.root === 'dshHome' ? homeDir : osHome, area });
  }
  return { areas, holes, excluded, sourceEntries };
}

/**
 * 收集一次离线备份的全部条目（纯收集，**不写盘**）。
 * `homeDir` 必须为绝对路径；`only` 为空 = 只收集默认分区（显式选中的 opt-in 分区才收集）。
 * 返回的 `entry.name` 一律为已过 `isPathSafe` 的 ZIP 内 posix 相对路径。
 */
export async function collectBackupEntries(
  homeDir: string,
  only: readonly SectionId[] = [],
  options: CollectBackupOptions = {},
): Promise<BackupCollection> {
  const { signal, ioTimeoutMs, resumeAfterRel } = options;
  assertNotAborted(signal, 'backup-plan');
  const entries: BackupEntry[] = [];
  const sections: SectionCollection[] = [];
  const warnings: string[] = [];
  const included: SectionId[] = [];
  const empty: SectionId[] = [];
  const selected = only.length > 0 ? only : DEFAULT_BACKUP_SECTIONS;
  let secretsHandled = false;
  const manifestAreas: ManifestArea[] = [];

  for (const sectionId of selected) {
    assertNotAborted(signal, `backup-plan:${sectionId}`);
    const spec = SECTION_SPECS[sectionId];
    if (spec === undefined) continue;
    const prefix = SECTION_FILE_PREFIXES[sectionId] ?? '';

    const rawSectionFiles: Array<{ relativePath: string; zipName: string; data: Uint8Array }> = [];
    let excluded = 0;
    const push = (relPath: string, zipName: string, data: Uint8Array): void => {
      if (!isPathSafe(zipName)) {
        warnings.push(engineMsg('core.backupPlan.unsafeEntryName', { name: zipName }));
        excluded += 1;
        return;
      }
      rawSectionFiles.push({ relativePath: relPath, zipName, data });
    };

    /** 收集一个 home 相对路径的普通文件 */
    const consider = async (homeRel: string): Promise<void> => {
      assertNotAborted(signal, `backup-plan:${sectionId}`, { lastPath: homeRel });
      const norm = normalizePath(homeRel);
      if (resumeAfterRel !== undefined && resumeAfterRel !== '' && norm <= resumeAfterRel) {
        return;
      }
      const sensitive = sectionId === 'pluginFiles'
        ? isSensitivePluginFile(norm)
        : isSensitiveFileName(norm);
      if (isReservedInternalRel(norm) || sensitive) {
        excluded += 1;
        return;
      }
      const abs = path.join(homeDir, ...norm.split('/'));
      let stat;
      try {
        stat = await withIoTimeout(fs.stat(abs), ioTimeoutMs, `stat:${norm}`, signal);
      } catch (err) {
        if (isIoControlError(err)) throw err;
        // 不存在 → 静默跳过（按需创建的文件）
        if ((err as { code?: string }).code !== 'ENOENT') {
          warnings.push(engineMsg('core.backupPlan.statFailed', { path: norm, reason: err instanceof Error ? err.message : String(err) }));
        }
        return;
      }
      if (!stat.isFile()) {
        excluded += 1;
        return;
      }
      try {
        const data = await withIoTimeout(fs.readFile(abs), ioTimeoutMs, `readFile:${norm}`, signal);
        const rel = toRelativePath(spec.baseDir, norm);
        push(rel, `${prefix}${rel}`, new Uint8Array(data));
      } catch (err) {
        if (isIoControlError(err)) throw err;
        warnings.push(engineMsg('core.backupPlan.readFailed', { path: norm, reason: err instanceof Error ? err.message : String(err) }));
      }
    };

    // 1) 固定文件（存在才收）
    for (const homeRel of spec.files ?? []) await consider(homeRel);

    // 2) 递归目录（跟随 junction/符号链接；未跟随的链接与不可读目录写进 warnings）
    for (const dirRel of spec.dirs ?? []) {
      const dirAbs = path.join(homeDir, ...normalizePath(dirRel).split('/'));
      const rels = await listFilesRecursive(dirAbs, homeDir, warnings, { signal, ioTimeoutMs, resumeAfterRel });
      for (const homeRel of rels) await consider(homeRel);
    }

    // 2b) 动态区域（pluginData）：区域 = 内置来源 + 已装插件自述 dsh.dataDirs，路径带 root 段
    //     （两个根下同名 relPath 是不同区域，包内必须能分开，否则撞名）。
    let pluginDataSourceEntries: readonly { source: PluginDataSource; area: PluginDataArea }[] | undefined;
    if (spec.dynamic === 'pluginData') {
      const resolved = await resolvePluginDataAreas(homeDir, options, warnings);
      excluded += resolved.excluded;
      pluginDataSourceEntries = resolved.sourceEntries;
      for (const area of resolved.areas) {
        assertNotAborted(signal, `backup-plan:${sectionId}:${area.relPath}`);
        const areaRel = normalizePath(area.relPath);
        const scan = await scanSafePluginDataArea(area.area, area.base, { signal, ioTimeoutMs, resumeAfterRel });
        if (scan.kind === 'unsafe') {
          warnings.push(skippedLinkWarning({ path: areaRel, reason: scan.reason }));
          excluded += 1;
          continue;
        }
        let rels: readonly string[];
        if (scan.kind === 'file') {
          rels = [scan.path];
        } else {
          emitRecursiveListingWarnings(scan.listing, warnings);
          rels = scan.listing.paths;
        }
        for (const baseRel of rels) {
          const norm = normalizePath(baseRel);
          const inner = norm === areaRel ? '' : norm.startsWith(areaRel + '/') ? norm.slice(areaRel.length + 1) : norm;
          if (classifyPluginDataFile(area.area, area.root, norm, inner, resolved.holes) !== 'keep') {
            excluded += 1;
            continue;
          }
          const encoded = encodePluginDataArchiveEntry(prefix, area.root, norm);
          if (encoded === null) {
            warnings.push(engineMsg('core.backupPlan.unsafeEntryName', { name: `${prefix}${norm}` }));
            excluded += 1;
            continue;
          }
          try {
            const data = await withIoTimeout(
              fs.readFile(path.join(area.base, ...norm.split('/'))), ioTimeoutMs, `readFile:${norm}`, signal,
            );
            push(encoded.ref, encoded.zipName, new Uint8Array(data));
          } catch (err) {
            if (isIoControlError(err)) throw err;
            warnings.push(engineMsg('core.backupPlan.readFailed', { path: norm, reason: err instanceof Error ? err.message : String(err) }));
          }
        }
      }
    }

    // 3) 内容级凭据脱敏与默认排除（W8 / #164 同一实现）
    let finalFiles = rawSectionFiles;
    const outcome = redactFileSectionSecrets(NOOP_OBJECT_SECRET_SCANNER, { files: rawSectionFiles });
    if (outcome !== null) {
      finalFiles = (outcome.data as { files: typeof rawSectionFiles }).files;
      if (outcome.redactedPaths.length > 0 || outcome.excluded.length > 0) secretsHandled = true;
      excluded += outcome.excluded.length;
      const warnedRedacted = outcome.redactedPaths.slice(0, MAX_FILE_SECTION_WARNINGS_PER_SECTION);
      for (const redactedPath of warnedRedacted) {
        warnings.push(engineMsg('core.backupPlan.secretRedacted', { section: sectionId, path: redactedPath }));
      }
      if (outcome.redactedPaths.length > warnedRedacted.length) {
        warnings.push(engineMsg('core.backupPlan.secretRedactedTruncated', {
          section: sectionId, count: outcome.redactedPaths.length - warnedRedacted.length,
        }));
      }
      const warnedExcluded = outcome.excluded.slice(0, MAX_FILE_SECTION_WARNINGS_PER_SECTION);
      for (const item of warnedExcluded) {
        warnings.push(engineMsg('core.backupPlan.secretExcluded', {
          section: sectionId, path: item.path, reason: engineMsg(secretExclusionReasonKey(item.reason)),
        }));
      }
      if (outcome.excluded.length > warnedExcluded.length) {
        warnings.push(engineMsg('core.backupPlan.secretExcludedTruncated', {
          section: sectionId, count: outcome.excluded.length - warnedExcluded.length,
        }));
      }
      if (outcome.unscannedCount > 0) {
        warnings.push(engineMsg('core.backupPlan.secretScanBudgetExhausted', { section: sectionId, count: outcome.unscannedCount }));
      }
    }
    for (const f of finalFiles) entries.push({ name: f.zipName, data: f.data });
    if (sectionId === 'pluginData' && pluginDataSourceEntries !== undefined) {
      manifestAreas.push(...buildPluginDataAreaManifest('pluginData', pluginDataSourceEntries, finalFiles));
    }
    const collected = finalFiles.length;

    sections.push({
      sectionId, label: spec.label, entryCount: collected, excludedCount: excluded,
      ...(spec.risk !== undefined ? { risk: spec.risk } : {}),
    });
    if (collected > 0) {
      included.push(sectionId);
    } else {
      empty.push(sectionId);
      warnings.push(engineMsg('core.backupPlan.sectionEmpty', { section: sectionId }));
    }
  }

  return { entries, sections, warnings, included, empty, secretsHandled, areas: manifestAreas };
}

function secretExclusionReasonKey(reason: FileSectionExclusionReason): string {
  switch (reason) {
    case 'oauth-token-file': return 'core.backupPlan.secretReason.oauthTokenFile';
    case 'credentials-file': return 'core.backupPlan.secretReason.credentialsFile';
    case 'unsupported-file-type': return 'core.backupPlan.secretReason.unsupportedFileType';
    case 'file-too-large': return 'core.backupPlan.secretReason.fileTooLarge';
  }
}

/**
 * 把收集结果归纳成 manifest.sections 布尔表（未收集的分区一律 false，绝不虚报）。
 *
 * t30：分区全集由注册表 `SECTION_IDS` 派生，**不再手抄 15 项清单** —— 新增分区无需改本文件，
 * 也不可能因为漏抄某一行而让该分区在 manifest 里凭空消失（缺键 = 按 false 处理 = 恢复侧认为
 * 「备份不含该分区」）。
 */
export function buildSectionFlags(included: readonly SectionId[]): Record<SectionId, boolean> {
  const has = new Set<string>(included);
  const flags = {} as Record<SectionId, boolean>;
  for (const id of SECTION_IDS) flags[id] = has.has(id);
  return flags;
}

export interface FinalizeBackupArchiveInput {
  readonly entries: readonly { name: string; data: Uint8Array }[];
  readonly sourceHome?: string;
  readonly exporterVersion: string;
  readonly dshVersion: string;
  readonly platform: Manifest['source']['platform'];
  readonly arch: string;
  readonly sections: Record<SectionId, boolean>;
  readonly containsSecrets: boolean;
  readonly credentialsEmbedded?: boolean;
  readonly encrypted: boolean;
  readonly encryption: Manifest['security']['encryption'];
  readonly exportedAt?: string;
  readonly areas?: readonly ManifestArea[];
  readonly customDataSkipped?: Manifest['customDataSkipped'];
  readonly fileSectionRedactions?: Manifest['fileSectionRedactions'];
  readonly customDataRules?: Manifest['customDataRules'];
}

/**
 * 为已收集好的归档条目追加 `integrity/checksums.json` 与 `manifest.json`，返回可直接写入 ZIP 的完整条目与 manifest。
 */
export function finalizeBackupEntries(input: FinalizeBackupArchiveInput): {
  readonly entries: { name: string; data: Uint8Array }[];
  readonly manifest: Manifest;
} {
  const checksums = buildChecksums([...input.entries]);
  const manifest = buildManifest({
    ...(input.sourceHome !== undefined ? { sourceHome: input.sourceHome } : {}),
    exporterVersion: input.exporterVersion,
    dshVersion: input.dshVersion,
    platform: input.platform,
    arch: input.arch,
    sections: input.sections,
    containsSecrets: input.containsSecrets,
    ...(input.credentialsEmbedded !== undefined ? { credentialsEmbedded: input.credentialsEmbedded } : {}),
    encrypted: input.encrypted,
    encryption: input.encryption,
    ...(input.exportedAt !== undefined ? { exportedAt: input.exportedAt } : {}),
  });
  if (input.customDataSkipped !== undefined && input.customDataSkipped.length > 0) {
    manifest.customDataSkipped = [...input.customDataSkipped];
  }
  if (input.fileSectionRedactions !== undefined && input.fileSectionRedactions.length > 0) {
    manifest.fileSectionRedactions = [...input.fileSectionRedactions];
  }
  if (input.areas !== undefined && input.areas.length > 0) {
    manifest.areas = [...input.areas];
  }
  if (input.customDataRules !== undefined && input.customDataRules.length > 0) {
    manifest.customDataRules = [...input.customDataRules];
  }
  const encoder = new TextEncoder();
  const entries = [
    ...input.entries,
    { name: CHECKSUMS_FILE, data: encoder.encode(stringifyJsonSafe(checksums, { space: 2 })) },
    { name: MANIFEST_FILE, data: encoder.encode(stringifyJsonSafe(manifest, { space: 2 })) },
  ];
  return { entries, manifest };
}
