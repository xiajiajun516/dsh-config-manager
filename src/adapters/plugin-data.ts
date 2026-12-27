/**
 * pluginData / pluginAssets 分区 adapter（第三方插件数据迁移）。
 *
 * 数据来源 = `src/core/plugin-data-registry.ts` 的来源注册表：内置已取证来源 + 已安装插件在
 * 自己 package.json 里声明的 `dsh.dataDirs`。每个「区域（area）」在备份里是**一个可勾选单元**，
 * 单元 id = 区域的根内相对 POSIX 路径（如 `storages/schedule.json` 或第三方声明路径）——
 * 用户能在导出选择器里逐区域看到「几个文件 / 多大」，也能只带走配置、不带几百 MB 的上传壁纸。
 *
 * 为什么两个分区而不是一个：
 *  - `pluginData` = 配置与轻量状态；`pluginAssets` = 大体积用户数据（上传的壁纸、本地数据库）；
 *  - 「默认不勾选大资产」在既有 UI 选择模型里**只有分区级开关**这一条可靠通道（单元级只有
 *    「默认全选 + 稀疏排除」，没有「默认排除」的概念）—— 拆成两个分区后，「可见但默认不勾选」
 *    就是既有的 `defaultIncluded=false` 语义，不需要动共享选择模型，也不会与导入/市场两处选择语义打架。
 *
 * 两个根（2026-11 起）：区域自带 `root`
 *  - `osHome`（缺省）= 系统主目录（`ctx.homeFs`，如第三方声明的 `~/.example/data`）；
 *  - `dshHome` = `$DSH_HOME`（`ctx.fs`，如 `storages/schedule.json`、`bot/state.json`、`plugin-data/<pkg>`）。
 * 包内身份必须带根：osHome 的 ref 就是根内相对路径，dshHome 的 ref 是 `@$/` + 相对路径
 * （`@$` 是保留前缀，声明层出现即整条丢弃）。**同一个 ref 只落一个根**，否则两边同名的
 * `bot/` 会撞成一个单元。
 *
 * 实现：继承 FileCollectionAdapter（baseDir = ''，与 agentInstructions 同一形态），
 * 复用它的单元分组 / 单分区字节闸门 / 预览-导出一致性 / 幂等哈希比对；只覆写：
 *  ① `listRelPaths()` —— 清单来自来源注册表（逐根换门面，并如实记录被环境变量覆盖 / 读不出的区域）；
 *  ② `unitIdOf()` —— 单元 = 区域（按根 + 最长前缀归属）；
 *  ③ `readMember()` —— 按根换门面读内容；
 *  ④ `analyzeImport() / applyItem()` —— **写入路径白名单**（见下）。
 *
 * 安全不变量（本分区是全仓唯一「按相对路径任意写」的分区，必须自己守住）：
 *  - **导入白名单**：只有「本机内置来源的区域」与「本机已安装插件声明的区域」之下的路径才允许写，
 *    且必须按根匹配。恶意/损坏的包想把 `.credentials.yaml` 或 `AGENTS.md` 塞进来，在这里被判 Error
 *    （计划里可见，执行期不写）；applyItem 再查一遍（纵深防御），内层还有基类的 control-plane
 *    namespace 拒绝。**白名单不得依赖任何导出期状态**（那会让跨机恢复变成静默空写）。
 *  - **缓存永不收录**：role === 'cache' 的区域不属于任何分区；更浅的 config 区域若覆盖了 cache
 *    区域，cache 子路径按「洞」剔掉（否则声明 `macros` + `macros/cache` 时 cache 会跟着配置走）。
 *  - **环境变量覆盖即跳过**：区域声明的 env 存在且解析结果与默认位置不同 → 报码跳过，绝不猜新位置。
 *  - **敏感文件永不进包**：`~/.credentials.yaml`、`secrets.json`、`~/.ssh/id_rsa`、`*.pem` 等按
 *    路径判据与文件名判据两道剔掉（声明 `.dsh`/`.ssh`/`.config` 时这是唯一的防线）。
 *  - **不产生用户可见散文**：告警与计划项文案一律走消息目录（i18n 铁律）。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { isReservedInternalRel, isSensitiveHomeRel, normalizePath } from '../utils/paths.ts';
import { checkAncestorSymlinks, createTargetSafetyChecker, nearestExistingRealpath } from '../utils/target-safety.ts';
import { isSensitiveFileName } from '../core/backup-plan.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { errnoCodeOf, isENOENT } from '../utils/guards.ts';
import { EXTERNAL_ENTRY_THRESHOLD } from '../core/bundle-memory.ts';
import { engineMsg } from './messages.ts';
import { getEngineLocale } from '../core/engine-locale.ts';
import { listFilesDetailed } from './link-report.ts';
import {
  CUSTOM_DATA_RULES_FILE, CUSTOM_DATA_SOURCE_ID, parseCustomDataRules, readCustomDataRules, writeCustomDataRules,
} from '../core/custom-data-rules.ts';
import type { CustomDataRuleDeclaration, CustomDataRuleSnapshot } from '../core/custom-data-rules.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import {
  BUILTIN_PLUGIN_DATA_SOURCES, RESERVED_ROOT_MAX_ENTRIES, areaKey, areaOfPath, areasForSection,
  buildIdentityTable,
  cacheHolesOf, detectNonParentOverlaps, dshHomePrefixInOsHome, encodeRootRef, isDeductedRel, isExcludedByDeclaration,
  isExcludedRel, isForbiddenAbsolutePath, isForbiddenDshHomeClaim, isUnderCacheHole, isValidFromSettingKey, isWithinAnyPrefix, normalizeEnvPath, normalizeResolveFrom,
  resolveAreaLabel, resolveDeclaredOverlaps, reservedRootSources, splitRootRef, storedAbsoluteToOsPath,
} from '../core/plugin-data-registry.ts';
import { declaredProfileName, readProfileDependencies, scanDeclaredDataSources } from '../core/plugin-data-declared.ts';
import {
  EMPTY_LEDGER, classifyDrift, diffDeclarations, driftPaths, isEmptyDrift, ledgerKey, parseLedger, recordOf, withPackage,
} from '../core/plugin-data-drift.ts';
import type { DeclaredAreaRecord } from '../core/plugin-data-drift.ts';
import type {
  PluginDataArea, PluginDataDroppedArea, PluginDataRoot, PluginDataSource, PluginDataSection, IdentityRecord,
  IdentityTable, NonParentOverlapConflict,
} from '../core/plugin-data-registry.ts';
import {
  MAX_DECLARED_AREAS_PER_PACKAGE,
  MAX_RESOLVE_CONFIG_BYTES,
  MAX_TOTAL_DECLARED_AREAS,
  resolveAreaPosition,
} from '../core/plugin-data-registry.ts';
import { parseJsonSafe } from '../utils/json.ts';
import { osHomeDirOf } from '../core/backup.ts';
import { FileCollectionAdapter } from './file-collection.ts';

/** 规则创建项的目标 ref：`@$/` 指 `$DSH_HOME`（customData 根按规则区域决定，见 backup.ts）。 */
const CUSTOM_DATA_RULE_FILE_TARGET = `@$/dsh-config-manager/${CUSTOM_DATA_RULES_FILE}`;
import type { FilesSection } from '../schema/types.ts';
import type { ManifestArea } from '../schema/types.ts';
import type {
  ApplyResult, DataDirHint, ExportOptions, ExportSection, ExportUnit, FileSystemFacade, HostContext,
  ImportContext, PlanItem, ReportDiagnostic, SectionPreview,
} from '../core/types.ts';

/** 区域条目（来源 + 区域），编译期与运行期唯一的区域表示 */
export type PluginDataEntry = { source: PluginDataSource; area: PluginDataArea };

/** `P1-11`：读 `resolve` 配置文件失败的七种原因（不再全部折叠成静默 `null`）。 */
export type ResolveReadFailureReason =
  | 'missing'
  | 'unreadable'
  | 'too-large'
  | 'not-regular'
  | 'bad-json'
  | 'key-absent'
  | 'empty'
  | 'unsafe-path'
  | 'invalid-value';

export type ResolveReadResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: ResolveReadFailureReason };

const RESOLVE_FAILURE_REASON_KEYS: Readonly<Record<ResolveReadFailureReason, string>> = {
  missing: 'adapter.pluginDataResolveFail.missing',
  unreadable: 'adapter.pluginDataResolveFail.unreadable',
  'too-large': 'adapter.pluginDataResolveFail.tooLarge',
  'not-regular': 'adapter.pluginDataResolveFail.notRegular',
  'bad-json': 'adapter.pluginDataResolveFail.badJson',
  'key-absent': 'adapter.pluginDataResolveFail.keyAbsent',
  empty: 'adapter.pluginDataResolveFail.empty',
  'unsafe-path': 'adapter.pluginDataResolveFail.unsafePath',
  'invalid-value': 'adapter.pluginDataResolveFail.invalidValue',
};

/* ------------------------------------------------ P1-3 包内区域清单的导入侧校验 */

/** 一条包内区域在本机的判定 */
export type BundleAreaVerdict = 'matched' | 'unknown-package' | 'declaration-changed';

export interface BundleAreaJudgement {
  readonly area: ManifestArea;
  readonly verdict: BundleAreaVerdict;
}

export interface BundleAreasReview {
  /** 包里没有 `areas[]`（旧包）：按本机白名单重算，**不拒** */
  readonly legacy: boolean;
  readonly matched: readonly BundleAreaJudgement[];
  /** 认不出来的那些（未装插件 / 声明已变）——调用方必须让用户看见，绝不静默 */
  readonly anomalies: readonly BundleAreaJudgement[];
}

/**
 * `P1-3` 导入侧的三种情况。
 *
 * 判据只看**身份与命名空间**，不看包内 `relPath`：
 *  - 本机身份表里有同一身份 ⇒ `matched`（路径搬过家也算对得上，这正是身份稳定的意义）；
 *  - 没有、但同 `pkg + areaId` 存在且位置不同 ⇒ `declaration-changed`；
 *  - 连这个包在本机都不存在 ⇒ `unknown-package`。
 *
 * 三条都**不拒整包**：包里有这块数据是事实，本机有没有它能放的位置是另一件事。
 */
export function judgeBundleAreas(
  areas: readonly ManifestArea[] | undefined,
  local: IdentityTable,
  section: string,
): BundleAreasReview {
  if (!Array.isArray(areas) || areas.length === 0) {
    return { legacy: true, matched: [], anomalies: [] };
  }
  const matched: BundleAreaJudgement[] = [];
  const anomalies: BundleAreaJudgement[] = [];
  for (const area of areas) {
    if (area === null || typeof area !== 'object') continue;
    if (area.section !== section) continue;
    if (typeof area.identity !== 'string' || typeof area.pkg !== 'string') continue;
    if (local.byIdentity.has(area.identity)) {
      matched.push({ area, verdict: 'matched' });
      continue;
    }
    const sameArea = [...local.records].some((record) =>
      record.identity.packageName === area.pkg && record.identity.areaId === area.areaId);
    const samePkg = [...local.records].some((record) => record.identity.packageName === area.pkg);
    anomalies.push({
      area,
      verdict: sameArea || samePkg ? 'declaration-changed' : 'unknown-package',
    });
  }
  return { legacy: false, matched, anomalies };
}

/**
 * 自述声明来源的包名（内置来源返回 null）。
 *
 * 单元 id 里必须有它：`pluginData` 是**所有插件共享**的 section，只写 `id: "<areaId>"` 时，
 * 两个插件都声明 `id: "runtime"` 会算出同一个单元 id —— 勾选一处的「runtime」会同时管到
 * 另一处插件的数据。内置来源不进这个命名空间，id 形状保持原样。
 */
function declaredPackageOf(source: PluginDataSource): string | null {
  if (!source.id.startsWith('declared:')) return null;
  const first = source.packages[0];
  return first === undefined ? null : first;
}

/** 声明来源缓存的 TTL（毫秒）：一次导出/导入/执行里会多次解析，逐次读 15+ 个 package.json 是净开销 */
const DECLARED_TTL_MS = 5_000;

/** 单条告警里最多列出的路径数（其余折叠为计数，避免把报告撑爆） */
const MAX_LISTED_PATHS = 5;
/** 声明类逐条告警展示上限（与 MAX_DECLARED_WARNINGS=20 对齐；超出时不静默截断，统一出 +N 汇总） */
const MAX_DECLARATION_WARNINGS = 20;

/** 报告里回显的声明原值上限（声明方可以塞超长字符串，截断而不是原样铺满报告） */
const MAX_REPORT_VALUE_CHARS = 80;

function clipReportValue(value: string): string {
  return value.length > MAX_REPORT_VALUE_CHARS
    ? value.slice(0, MAX_REPORT_VALUE_CHARS) + '…'
    : value;
}

/**
 * 漂移台账的落盘位置：`$DSH_HOME/plugin-data/dsh-config-manager/declarations.json`。
 *
 * 放在预留根里是刻意的 —— 那里本来就是「插件自己的数据」的正式位置；本文件只记声明本身，
 * 不含任何文件内容。`dsh-config-manager` 因此被排除在「第三方插件数据」的收集面之外。
 */
const DECLARATION_LEDGER_REL = 'plugin-data/dsh-config-manager/declarations.json';

/** 本插件的包名：预留根里自己的目录永不被当作第三方插件数据收走 */
const SELF_PACKAGES: readonly string[] = ['dsh-config-manager'];

function isReservedSelfPackage(name: string): boolean {
  return SELF_PACKAGES.includes(name);
}

/**
 * 被忽略的区域声明原因 → 字典键。
 *
 * 界面只渲染人话（AGENTS.md：原因→字典键，禁渲染裸枚举）；这里加 `Record<union, …>` 的
 * 完整形状约束，新增 reason 时漏配会当场类型错。
 */
const DROP_REASON_KEYS: Readonly<Record<PluginDataDroppedArea['reason'], string>> = {
  'not-an-object': 'adapter.pluginDataDropReason.notAnObject',
  'reserved-prefix': 'adapter.pluginDataDropReason.reservedPrefix',
  'invalid-path': 'adapter.pluginDataDropReason.invalidPath',
  'invalid-id': 'adapter.pluginDataDropReason.invalidId',
  'duplicate-id': 'adapter.pluginDataDropReason.duplicateId',
  'invalid-children': 'adapter.pluginDataDropReason.invalidChildren',
  'max-depth-exceeded': 'adapter.pluginDataDropReason.maxDepthExceeded',
  'child-excluded-by-parent': 'adapter.pluginDataDropReason.childExcludedByParent',
  'id-required': 'adapter.pluginDataDropReason.idRequired',
  'invalid-root': 'adapter.pluginDataDropReason.invalidRoot',
  'reserved-dsh-path': 'adapter.pluginDataDropReason.reservedDshPath',
  'unsupported-protocol-version': 'adapter.pluginDataDropReason.unsupportedProtocolVersion',
  'invalid-data-dirs': 'adapter.pluginDataDropReason.invalidDataDirs',
};

/**
 * 单次收集 / 分析调用的作用域：`listRelPaths()` 往里写区域表与告警，`unitIdOf()` 从里面读。
 *
 * 为什么必须是**按调用持有**的对象（审计 P2-7）：这两个钩子一个 async 一个 sync，本来靠
 * 「实例字段 this.active / this.pendingWarnings」在中间传话 —— 同一 adapter 上并发两路
 * （两个 export / preview / collect）时，后起的那路会把前一路的字段覆盖掉，于是前一路的
 * 文件被归到后一路的区域、告警也串到别人头上（unitId 直接由后者决定）。
 * 作用域用 AsyncLocalStorage 绑定到**调用链**上，`unitIdOf` 这个同步钩子因此仍能读到本次调用的那份。
 */
interface DeclaredScanSnapshot {
  readonly key: string;
  readonly at: number;
  readonly sources: PluginDataSource[];
  readonly shadowed: readonly {
    readonly name: string;
    readonly path: string;
    readonly root: PluginDataRoot;
    readonly shadowedBy: { readonly sourceId: string; readonly root: PluginDataRoot; readonly relPath: string };
  }[];
  readonly driftWarnings: readonly string[];
  readonly declarationWarnings: readonly string[];
  readonly patternWarnings: readonly string[];
  readonly resolveWarnings: readonly string[];
  readonly declarationWarningsOverflow: number;
  readonly resolveWarningsOverflow: number;
  readonly declarationDiagnostics: readonly ReportDiagnostic[];
  readonly positionDiagnostics: readonly ReportDiagnostic[];
  readonly patternHints: readonly DataDirHint[];
  readonly driftPending: ReadonlyMap<string, { name: string; areas: DeclaredAreaRecord[] }>;
  readonly driftRemovedKeys: readonly string[];
}

interface CollectScope {
  /** 本轮区域表；undefined = 尚未解析（或本次调用没走到 listRelPaths） */
  entries?: readonly PluginDataEntry[];
  /** 本轮声明扫描快照（含告警、诊断与提示；与调用链绑定，避免并发串台与 TTL 命中丢提示） */
  declared?: DeclaredScanSnapshot;
  /** 本轮要并入返回值的告警（环境变量覆盖 / 凭据剔除 / 缺 home 门面 / 读不出 / 声明被覆盖） */
  warnings: string[];
  /** 本轮被非父子重叠检测安全跳过的冲突明细（P0-3） */
  overlapConflicts?: readonly NonParentOverlapConflict[];
  /** 本轮预留根白名单（仅告警判定用；隔离在 CollectScope 中避免并发串台，见 P2-03） */
  reservedDeps?: readonly string[];
  /** 本轮产出的结构化提示（`P1-12b`）：收集期才拿得到的事实（未授权 / 环境变量覆盖） */
  hints?: DataDirHint[];
  /** 本轮产出的机器可读诊断（`P2-1` / `F1-15`） */
  diagnostics?: ReportDiagnostic[];
  /** Move 3 `consistency: "sqlite-wal"` 区域命中的 SQLite 数据库 ref 集合 */
  sqliteWalRefs?: Set<string>;
  /** 单轮 `describeAll` 设置快照缓存（避免多插件 `fromSetting` 触发 O(N²) 全量序列化） */
  settingsAllPromise?: Promise<ReadonlyMap<string, unknown> | null>;
}

const SQLITE_DB_EXT_RE = /\.(?:sqlite|sqlite3|db)$/i;
const SQLITE_WAL_SIDECAR_RE = /\.(?:sqlite|sqlite3|db)-(?:wal|shm)$/i;

function isSqliteDbRel(relPath: string): boolean {
  return SQLITE_DB_EXT_RE.test(relPath);
}

function isSqliteWalSidecarRel(relPath: string): boolean {
  return SQLITE_WAL_SIDECAR_RE.test(relPath);
}

export interface PluginDataAdapterOptions {
  /** 内置来源（缺省 = BUILTIN_PLUGIN_DATA_SOURCES；测试注入假来源） */
  readonly sources?: readonly PluginDataSource[];
  /**
   * 动态来源提供者（issue #179）：给出时替代内置来源与已安装插件声明扫描，
   * 供 customData 适配器从用户规则文件生成来源（每次收集调用实时读取）。
   */
  readonly dynamicSources?: (ctx: HostContext) => Promise<readonly PluginDataSource[]> | readonly PluginDataSource[];
  /** 自述声明缓存 TTL；测试可传 0 关闭缓存 */
  readonly declaredTtlMs?: number;
  /**
   * 环境变量快照（缺省 process.env）。
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * @internal 宿主内部身份策略开关（**非 `package.json` 公共声明字段**）。
   * 缺省 false = 沿用旧的路径派生单元 id；开启后单元 id 走 `DataIdentity`。
   */
  readonly stableIdentity?: boolean;
}

export class PluginDataAdapter extends FileCollectionAdapter {
  readonly id: PluginDataSection;
  readonly displayName: string;
  /** 第三方插件数据（pluginData / pluginAssets）默认均不自动包含，需用户显式勾选（可在定时备份或手动导出中按区域细选）。 */
  readonly defaultIncluded = false;
  readonly portability = 'deviceSpecific' as const;
  /** home 根（相对路径 = 根内相对路径，与 agentInstructions 同形） */
  readonly baseDir = '';

  private readonly builtin: readonly PluginDataSource[];
  private readonly dynamicSources: ((ctx: HostContext) => Promise<readonly PluginDataSource[]> | readonly PluginDataSource[]) | undefined;
  private readonly declaredTtlMs: number;
  private readonly env: Readonly<Record<string, string | undefined>>;
  /** @internal 宿主内部身份策略开关（缺省 false） */
  private readonly stableIdentity: boolean;
  /** 本轮身份表（`stableIdentity` 开着时建好，`unitIdOf` 读它） */
  private readonly identityTables = new WeakMap<readonly PluginDataEntry[], IdentityTable>();
  /**
   * 产物 section → 包内区域清单（`P1-3`）。
   *
   * 与 `unitsOf` 同一个理由：清单必须在**收完之后**被读（`exporter` 在分区循环里取），那时作用域
   * 已退出；重新解析会和实际收集面不一致。
   */
  private readonly areasOf = new WeakMap<object, ManifestArea[]>();
  /**
   * 自述声明缓存（含该快照对应的告警、诊断与提示）。**必须带 ctx 键**（homeDir + profile）：
   * 缓存快照不可变，每次调用绑定到本次 `CollectScope`，既防止并发串台又防止 TTL 命中丢失提示。
   */
  private declaredMemo: DeclaredScanSnapshot | undefined;
  /** 每次收集调用一份作用域（listRelPaths 写、unitIdOf 读）：绝不放实例字段，否则并发两路互相覆盖 */
  private readonly scope = new AsyncLocalStorage<CollectScope>();
  /**
   * 产物 section → 本轮区域表。
   *
   * `listUnits()` 在收集**结束之后**才被调用（作用域已退出），但它必须用「当初归组这批文件的那张区域表」
   * —— 重新解析会与清单不一致（声明来源在这期间装了/卸了插件就会出现「单元 id 不在清单里」）。
   * 键是产物对象本身，因此两路并发各挂各的，不存在覆盖。
   */
  private readonly unitsOf = new WeakMap<object, readonly PluginDataEntry[]>();

  constructor(section: PluginDataSection, options: PluginDataAdapterOptions = {}) {
    super();
    this.id = section;
    this.displayName = sectionMeta(section).displayName;
    this.builtin = options.sources ?? BUILTIN_PLUGIN_DATA_SOURCES;
    this.dynamicSources = options.dynamicSources;
    this.declaredTtlMs = options.declaredTtlMs ?? DECLARED_TTL_MS;
    this.env = options.env ?? process.env;
    this.stableIdentity = options.stableIdentity === true;
  }

  /**
   * 区域对应的门面：osHome = 系统主目录门面；dshHome = 宿主 $DSH_HOME 门面（恒存在）。
   *
   * absolute（`allowOutsideHome` 解析到主目录外）必须经 `facadeForAbsoluteArea` 按具体声明区域
   * 构造「栅栏严格收敛在该区域目录内」的受限门面，绝不退回 homeFs。
   */
  private facadeOf(ctx: HostContext, root: PluginDataRoot): FileSystemFacade | undefined {
    if (root === 'absolute') return undefined;
    return root === 'dshHome' ? ctx.fs : ctx.homeFs;
  }

  /** 为已解析的 `absolute` 区域取受限门面（禁区或旧宿主未提供 `absoluteFsOf` 时返回 null）。 */
  private facadeForAbsoluteArea(
    ctx: HostContext,
    area: PluginDataArea,
  ): { facade: FileSystemFacade; areaRootAbs: string } | null {
    const osPath = storedAbsoluteToOsPath(area.relPath);
    if (osPath === null) return null;
    const areaRootAbs = path.resolve(osPath);
    if (isForbiddenAbsolutePath(areaRootAbs, osHomeDirOf(ctx))) return null;
    const facade = ctx.absoluteFsOf?.(areaRootAbs);
    if (facade === undefined) return null;
    return { facade, areaRootAbs };
  }

  /** 为 `absolute` 区域内的单文件或子文件取受限门面（单文件区域退回父目录门面 + basename，与 backup.ts 同口径）。 */
  private facadeForAbsoluteFile(
    ctx: HostContext,
    area: PluginDataArea,
    innerRel: string,
  ): { facade: FileSystemFacade; areaRootAbs: string; facadeRootAbs: string; fileRel: string } | null {
    const absInfo = this.facadeForAbsoluteArea(ctx, area);
    if (absInfo === null) return null;
    if (innerRel !== '') {
      return {
        facade: absInfo.facade,
        areaRootAbs: absInfo.areaRootAbs,
        facadeRootAbs: absInfo.areaRootAbs,
        fileRel: innerRel,
      };
    }
    const parentDir = path.dirname(absInfo.areaRootAbs);
    if (isForbiddenAbsolutePath(parentDir, osHomeDirOf(ctx))) return null;
    const parentFacade = ctx.absoluteFsOf?.(parentDir);
    if (parentFacade === undefined) return null;
    return {
      facade: parentFacade,
      areaRootAbs: absInfo.areaRootAbs,
      facadeRootAbs: parentDir,
      fileRel: path.basename(absInfo.areaRootAbs),
    };
  }

  /**
   * 本适配器已按根精确校验 `isReservedInternalRel`（仅限 `dshHome` 根）；
   * 关闭基类的无条件 `$DSH_HOME` 保留前缀拦截，避免误杀 `~/sessions`、`D:/Data/skills` 等合法区域。
   */
  protected override enforceReservedInternalRel(): boolean {
    return false;
  }

  /** 多根适配器（osHome / dshHome / absolute）禁止基类用单根 `ctx.fs` 预取预览 stat（P2-05）。 */
  protected override shouldPrefetchPreviewStat(): boolean {
    return false;
  }

  /**
   * 对外只读解析入口（P1-02）：供 GUI 插件树（`PluginsAdapter`）与 `PluginDataAdapter`
   * 共用同一套 `applyPosition` + 内置阴影 + 三阶段非父子重叠检测，避免双端分叉。
   */
  async resolveEffectiveSources(ctx: HostContext): Promise<readonly PluginDataSource[]> {
    return this.allSources(ctx);
  }

  /** 真实磁盘上校验 `absolute` 区域根（含祖先段及可选子路径）的符号链接/junction/禁区逃逸（P0-01）。 */
  private absoluteAreaSafetyError(
    areaRootAbs: string,
    osHome: string,
    innerRel?: string,
  ): 'outside-home' | 'link' | 'unreadable' | null {
    if (isForbiddenAbsolutePath(areaRootAbs, osHome)) return 'outside-home';
    const rootAnc = checkAncestorSymlinks(areaRootAbs);
    if (rootAnc !== null) return rootAnc === 'target-symlink' ? 'link' : 'unreadable';
    const nearestReal = nearestExistingRealpath(areaRootAbs);
    if (nearestReal !== null && isForbiddenAbsolutePath(nearestReal, osHome)) return 'outside-home';
    if (innerRel !== undefined && innerRel !== '') {
      const targetAbs = path.resolve(areaRootAbs, innerRel);
      const innerAnc = checkAncestorSymlinks(targetAbs, areaRootAbs);
      if (innerAnc !== null) return innerAnc === 'target-symlink' ? 'link' : 'unreadable';
      const denied = createTargetSafetyChecker(areaRootAbs)(targetAbs);
      if (denied !== null) {
        return denied === 'parent-escape' ? 'outside-home' : denied === 'target-symlink' ? 'link' : 'unreadable';
      }
    }
    return null;
  }

  /** 结构化提示只进本次调用的作用域（绝不放实例字段：审计 P2-7 的并发串台） */
  private pushHint(hint: DataDirHint): void {
    const scope = this.scope.getStore();
    if (scope === undefined) return;
    if (scope.hints === undefined) scope.hints = [];
    scope.hints.push(hint);
  }

  private pushDiagnostic(diag: ReportDiagnostic): void {
    const scope = this.scope.getStore();
    if (scope === undefined) return;
    if (scope.diagnostics === undefined) scope.diagnostics = [];
    scope.diagnostics.push(diag);
  }

  private collectDiagnostics(scope: CollectScope): ReportDiagnostic[] {
    return [
      ...(scope.declared?.declarationDiagnostics ?? []),
      ...(scope.declared?.positionDiagnostics ?? []),
      ...(scope.diagnostics ?? []),
    ];
  }

  /**
   * 本轮的结构化提示：声明扫描快照那份（含 `notAuthorized` 与 `droppedRule`）+ 收集期那份（作用域）。
   *
   * 空数组、同一 (kind, plugin, area, field) 只留一条：界面按 kind 分组渲染，重复行只会是噪音。
   */
  private collectHints(scope: CollectScope): DataDirHint[] {
    const all = [...(scope.declared?.patternHints ?? []), ...(scope.hints ?? [])];
    const seen = new Set<string>();
    const out: DataDirHint[] = [];
    for (const hint of all) {
      const key = [hint.kind, hint.plugin, hint.area ?? '', hint.field ?? '', hint.envVar ?? ''].join('\u0000');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(hint);
    }
    return out;
  }

  /** 本分区可收集区域（内置 + 自述声明；父子扣除为 v1 固定语义） */
  private async allowedEntries(ctx: HostContext): Promise<readonly PluginDataEntry[]> {
    const sources = await this.allSources(ctx);
    return areasForSection(sources, this.id);
  }

  private async allSources(ctx: HostContext): Promise<readonly PluginDataSource[]> {
    if (this.dynamicSources !== undefined) {
      const sources = await this.dynamicSources(ctx);
      const scope = this.scope.getStore();
      if (scope !== undefined) scope.declared = undefined;
      return sources;
    }
    const declaredSnap = await this.declaredSnapshot(ctx);
    const scope = this.scope.getStore();
    if (scope !== undefined) scope.declared = declaredSnap;
    const declared = declaredSnap.sources;
    const reserved = await this.reservedSources(ctx);
    const all = [...this.builtin, ...declared, ...reserved];
    // P0-3 / P1-2：非父子区域物理路径重叠统一走保守安全跳过（跨 config/assets/cache 全分区，
    // 含真实磁盘符号链接指向同一真实目录与无法确认重叠时的安全降级），不再做自动优先级决胜。
    const osHome = osHomeDirOf(ctx);
    const dshHome = ctx.homeDir;
    const osExists = osHome !== '' && fsSync.existsSync(osHome);
    const dshExists = dshHome !== '' && fsSync.existsSync(dshHome);
    const resolveRealPath = (osExists || dshExists)
      ? (area: PluginDataArea): { ok: true; real: string | null } | { ok: false; reason: string } => {
        if (area.root === 'absolute') {
          const abs = storedAbsoluteToOsPath(area.relPath);
          if (abs === null) return { ok: true, real: null };
          try {
            return { ok: true, real: fsSync.realpathSync.native(path.resolve(abs)) };
          } catch (err) {
            if (isENOENT(err)) return { ok: true, real: null };
            return { ok: false, reason: codeOf(err) };
          }
        }
        const base = area.root === 'dshHome' ? dshHome : osHome;
        const baseExists = area.root === 'dshHome' ? dshExists : osExists;
        if (!baseExists) return { ok: true, real: null };
        const targetAbs = path.resolve(base, area.relPath);
        try {
          return { ok: true, real: fsSync.realpathSync.native(targetAbs) };
        } catch (err) {
          if (isENOENT(err)) return { ok: true, real: null };
          return { ok: false, reason: codeOf(err) };
        }
      }
      : undefined;
    const overlap = detectNonParentOverlaps(all, resolveRealPath);
    if (overlap.conflicts.length === 0) return all;
    if (scope !== undefined) scope.overlapConflicts = overlap.conflicts;
    const filtered: PluginDataSource[] = [];
    for (const source of all) {
      const areas = source.areas.filter((area) => !overlap.conflictAreas.has(area));
      if (areas.length > 0) filtered.push(areas.length === source.areas.length ? source : { ...source, areas });
    }
    return filtered;
  }

  /**
   * C 的读取侧：`$DSH_HOME/plugin-data/<pkg>/` = 磁盘上存在 ∩ 本 profile `dependencies`。
   *
   * 白名单取本 profile 装的 `package.json`（`$DSH_HOME` 是全局的，而安装是 per-profile，
   * 用别的 profile 的清单会漏收或越权收）；逐个 `exists` 比列举更稳 —— 不受 pnpm 布局与链接
   * 影响，也不遍历 `node_modules`（计划 D4）。目录不存在 = 空，DSH 未落地也不阻塞。
   */
  private async reservedSources(ctx: HostContext): Promise<PluginDataSource[]> {
    const deps = await readProfileDependencies(ctx);
    const present: string[] = [];
    for (const name of deps) {
      if (isReservedSelfPackage(name)) continue;
      if (await ctx.fs.exists('plugin-data/' + name)) present.push(name);
    }
    const scope = this.scope.getStore();
    if (scope !== undefined) scope.reservedDeps = deps;
    return reservedRootSources(present);
  }

  /**
   * 预留根的诚实面：「磁盘上有、白名单没有」与「超过读取上限」必须在导出告警里可见，
   * 否则这部分数据既没收进包、也不会出现在任何清单里（审计 AU-3 的形状）。
   */
  private async reservedWarnings(ctx: HostContext): Promise<string[]> {
    const warnings: string[] = [];
    const deps = this.scope.getStore()?.reservedDeps ?? [];
    let listing: string[];
    try {
      listing = await ctx.fs.listRecursive('plugin-data');
    } catch {
      return warnings; // 目录不存在 / 读不出：没有可报告的越权目录
    }
    if (listing.length > RESERVED_ROOT_MAX_ENTRIES) {
      warnings.push(engineMsg('adapter.pluginDataReservedTruncated', { count: String(RESERVED_ROOT_MAX_ENTRIES) }));
    }
    const known = new Set(deps);
    const unknown = new Set<string>();
    for (const rel of listing.slice(0, RESERVED_ROOT_MAX_ENTRIES)) {
      if (rel === '' || rel.includes('../')) continue;
      // listRecursive 返回的是相对门面根的路径（含首段目录名），先剥掉它再取包名
      const inner = rel.startsWith('plugin-data/') ? rel.slice('plugin-data/'.length) : rel;
      if (inner === '') continue;
      const seg = inner.split('/');
      const name = seg[0]?.startsWith('@') === true ? seg[0] + '/' + (seg[1] ?? '') : (seg[0] ?? '');
      if (name === '' || name.endsWith('/') || known.has(name)) continue;
      unknown.add(name);
    }
    const names = [...unknown].slice(0, 10);
    for (const name of names) {
      warnings.push(engineMsg('adapter.pluginDataReservedUnknownPackage', { name }));
    }
    return warnings;
  }

  /**
   * 已安装插件的自述声明（dsh.dataDirs）—— 本方法只做**缓存**，扫描实现见 plugin-data-declared.ts。
   *
   * 与内置来源的重叠在这里一次性消解（`resolveDeclaredOverlaps`）：内置可收集区域覆盖声明区域、
   * 内置 cache 区域不覆盖（cache 不参与收集，覆盖会让声明的 config 区域凭空消失）。
   * 被覆盖的包名进 `shadowed`，收集期如实报码（否则用户会以为「这插件没声明过」）。
   */
  /**
   * 声明里 `resolve` 指向的位置读出来，写进区域的 root/relPath（v2 §4.10）。
   *
   * 读文件的三道闸都在读之前定：普通文件（`statSize` 对目录与缺失都返回 null）、不超过
   * `MAX_RESOLVE_CONFIG_BYTES`、同一 (from,key) 一轮只读一次。任何一侧不成立都按 v2 §4.11
   * 「值不成立 ⇒ 回 path」处理 —— 声明里的 `path` 本身就是作者给的默认值，不必让区域消失。
   *
   * 必须在覆盖判定**之前**应用：内置覆盖按 root+relPath 比，拿声明里的旧 path 比会把
   * 「解析到主目录外」的区域误判成被内置目录覆盖，从而静默丢掉一个真实区域。
   */
  private async applyPosition(
    ctx: HostContext,
    sources: readonly PluginDataSource[],
    patternWarnings: string[],
    patternHints: DataDirHint[],
  ): Promise<{
    readonly sources: PluginDataSource[];
    readonly resolveWarnings: string[];
    readonly resolveWarningsOverflow: number;
    readonly positionDiagnostics: ReportDiagnostic[];
    readonly forbiddenDropped: readonly { readonly packageName: string; readonly path: string }[];
  }> {
    const resolveWarnings: string[] = [];
    let resolveWarningsOverflow = 0;
    const positionDiagnostics: ReportDiagnostic[] = [];
    const forbiddenDropped: { packageName: string; path: string }[] = [];
    const cache = new Map<string, ResolveReadResult>();
    const homeAbs = osHomeDirOf(ctx);
    const out: PluginDataSource[] = [];
    for (const source of sources) {
      const pkgName = declaredPackageOf(source) ?? source.id;
      const resolvedByIndex = new Map<number, { area: PluginDataArea; movedByOwn: boolean }>();
      for (let i = 0; i < source.areas.length; i += 1) {
        const area = source.areas[i]!;
        const envHit = this.envPositionOf(ctx, area, source.id.startsWith('declared:'));
        if (envHit !== null && envHit.kind === 'invalid') {
          const msg = engineMsg('adapter.pluginDataEnvInvalid', {
            name: pkgName,
            path: area.relPath,
            env: envHit.name,
            reason: envHit.reason,
          });
          patternWarnings.push(msg);
          positionDiagnostics.push({
            code: 'position.env-invalid',
            severity: 'error',
            packageName: pkgName,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'env',
            detail: { plugin: pkgName, path: area.relPath, env: envHit.name, reason: envHit.reason },
            message: msg,
          });
          continue;
        }
        const resolve = area.resolve;
        let value: string | null = envHit !== null ? envHit.value : null;
        if (envHit === null && resolve !== undefined) {
          const isFromSetting = 'fromSetting' in resolve;
          const resolveFromLabel = isFromSetting ? 'settings.yaml' : resolve.from;
          const resolveKeyLabel = isFromSetting ? resolve.fromSetting : resolve.key;
          const fromResolve = isFromSetting
            ? await this.readPluginSettingValue(ctx, pkgName, resolve.fromSetting, cache)
            : await this.readResolveValue(ctx, resolve.from, resolve.key, cache);
          if (fromResolve.ok) {
            value = fromResolve.value;
          } else {
            const msg = engineMsg('adapter.pluginDataResolveFallback', {
              name: pkgName,
              path: area.relPath,
              from: resolveFromLabel,
              key: resolveKeyLabel,
              reason: engineMsg(RESOLVE_FAILURE_REASON_KEYS[fromResolve.reason]),
            });
            if (resolveWarnings.length < MAX_DECLARATION_WARNINGS) {
              resolveWarnings.push(msg);
            } else {
              resolveWarningsOverflow += 1;
            }
            // P2-03：结构化诊断（尤其是 error 级 resolve.unsafe-path）绝不因 20 条展示上限丢弃
            positionDiagnostics.push({
              code: `resolve.${fromResolve.reason}`,
              severity: fromResolve.reason === 'unsafe-path' ? 'error' : 'warning',
              packageName: pkgName,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'resolve',
              detail: {
                plugin: pkgName,
                path: area.relPath,
                from: resolveFromLabel,
                key: resolveKeyLabel,
                reason: fromResolve.reason,
              },
              message: msg,
            });
            // 安全边界失败（符号链接/junction/路径越界/无法验证对象）：绝不静默回退到 path 继续收集
            if (fromResolve.reason === 'unsafe-path') {
              continue;
            }
          }
        }
        if (value === null) {
          resolvedByIndex.set(i, { area, movedByOwn: false });
          continue;
        }
        const pos = resolveAreaPosition(area, value, homeAbs, ctx.platform ?? process.platform, {
          dshHomeAbs: ctx.homeDir,
          classifyDshHome: (source.protocolVersion ?? 1) >= 2,
        });
        if (pos.disposition === 'fallback') {
          // AUD-03：第一个非空 env 变量若无法落到合法子目录（例如恰好指向用户主目录本身），
          // 必须按 position.env-invalid 跳过该区域，绝不静默回退默认 path。
          if (envHit !== null) {
            const msg = engineMsg('adapter.pluginDataEnvInvalid', {
              name: pkgName,
              path: area.relPath,
              env: envHit.name,
              reason: 'invalid-target',
            });
            patternWarnings.push(msg);
            positionDiagnostics.push({
              code: 'position.env-invalid',
              severity: 'error',
              packageName: pkgName,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'env',
              detail: { plugin: pkgName, path: area.relPath, env: envHit.name, reason: 'invalid-target' },
              message: msg,
            });
            continue;
          }
          if (resolve !== undefined) {
            const resolveFromLabel = 'fromSetting' in resolve ? 'settings.yaml' : resolve.from;
            const resolveKeyLabel = 'fromSetting' in resolve ? resolve.fromSetting : resolve.key;
            const msg = engineMsg('adapter.pluginDataResolveFallback', {
              name: pkgName,
              path: area.relPath,
              from: resolveFromLabel,
              key: resolveKeyLabel,
              reason: engineMsg(RESOLVE_FAILURE_REASON_KEYS['invalid-value']),
            });
            if (resolveWarnings.length < MAX_DECLARATION_WARNINGS) {
              resolveWarnings.push(msg);
            } else {
              resolveWarningsOverflow += 1;
            }
            positionDiagnostics.push({
              code: 'resolve.invalid-value',
              severity: 'warning',
              packageName: pkgName,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'resolve',
              detail: {
                plugin: pkgName,
                path: area.relPath,
                from: resolveFromLabel,
                key: resolveKeyLabel,
                reason: 'invalid-value',
              },
              message: msg,
            });
          }
          resolvedByIndex.set(i, { area, movedByOwn: false });
          continue;
        }
        // F1-01：`not-allowed` / `forbidden` 不是「值不成立」，是「这个位置不被授权」。
        // 本轮该区域**零 ref**，告警保留：用户必须知道「这里有块数据没带」。
        if (pos.disposition === 'not-allowed' || pos.disposition === 'forbidden') {
          const vars = {
            name: pkgName,
            path: area.relPath,
            value: clipReportValue(value ?? ''),
          };
          const msg = engineMsg(
            pos.disposition === 'not-allowed'
              ? 'adapter.pluginDataResolveOutsideNotAllowed'
              : 'adapter.pluginDataResolveForbidden',
            vars,
          );
          patternWarnings.push(msg);
          positionDiagnostics.push({
            code: `position.${pos.disposition}`,
            severity: 'error',
            packageName: pkgName,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: envHit !== null ? 'env' : 'resolve',
            detail: {
              plugin: pkgName,
              path: area.relPath,
              disposition: pos.disposition,
              ...(envHit !== null ? { env: envHit.name } : {}),
            },
            message: msg,
          });
          patternHints.push({
            kind: 'notAuthorized',
            plugin: pkgName,
            area: area.relPath,
            field: 'allowOutsideHome: true',
            target: clipReportValue(value ?? ''),
          });
          continue;
        }
        const nextArea = pos.root === area.root && pos.relPath === area.relPath
          ? area
          : {
            ...area,
            root: pos.root,
            relPath: pos.relPath,
            declaredRelPath: area.declaredRelPath ?? area.relPath,
          };
        resolvedByIndex.set(i, { area: nextArea, movedByOwn: true });
      }
      // 前序展开保证父恒在子之前：单遍顺序完成父子位置联动。
      // - 未自带 env/resolve 的子区域随父搬家；父不可用时按 position.parent-unavailable 丢弃；
      // - 自带 env/resolve 并搬出父目录/跨根的子区域允许脱离父目录独立生效（剥离 parentIndex，后续仍走非父子重叠校验）。
      const areas: PluginDataArea[] = [];
      const oldToNew = new Map<number, number>();
      const detachParent = (a: PluginDataArea): PluginDataArea => {
        const { parentIndex: _pi, parentRelPath: _pr, ...rest } = a;
        return rest;
      };
      for (let i = 0; i < source.areas.length; i += 1) {
        const entry = resolvedByIndex.get(i);
        if (entry === undefined) continue;
        const { area, movedByOwn } = entry;
        if (area.parentIndex === undefined) {
          oldToNew.set(i, areas.length);
          areas.push(area);
          continue;
        }
        const newParentIdx = oldToNew.get(area.parentIndex);
        if (movedByOwn) {
          if (newParentIdx !== undefined) {
            const parentArea = areas[newParentIdx]!;
            const stillInside = area.root === parentArea.root && area.relPath.startsWith(parentArea.relPath + '/');
            oldToNew.set(i, areas.length);
            areas.push(stillInside ? { ...area, parentIndex: newParentIdx } : detachParent(area));
          } else {
            oldToNew.set(i, areas.length);
            areas.push(detachParent(area));
          }
          continue;
        }
        if (newParentIdx === undefined) {
          const parentPath = source.areas[area.parentIndex]?.relPath ?? String(area.parentIndex);
          const msg = engineMsg('adapter.pluginDataChildParentUnavailable', {
            name: pkgName,
            path: area.relPath,
            parent: parentPath,
          });
          patternWarnings.push(msg);
          positionDiagnostics.push({
            code: 'position.parent-unavailable',
            severity: 'warning',
            packageName: pkgName,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'children',
            detail: { plugin: pkgName, path: area.relPath, parent: parentPath },
            message: msg,
          });
          continue;
        }
        const parentArea = areas[newParentIdx]!;
        let candidate: PluginDataArea = { ...area, parentIndex: newParentIdx };
        if (area.parentRelPath !== undefined) {
          const expectedRel = parentArea.relPath + '/' + area.parentRelPath;
          if (parentArea.root !== area.root || expectedRel !== area.relPath) {
            candidate = {
              ...candidate,
              root: parentArea.root,
              relPath: expectedRel,
              declaredRelPath: area.declaredRelPath ?? area.relPath,
            };
          }
        }
        oldToNew.set(i, areas.length);
        areas.push(candidate);
      }
      // 禁认领闸门（只作用于自述声明）：dshHome 声明、以及 osHome 声明经本机前缀映射后落进
      // $DSH_HOME 控制面/噪声入口的，都在收集/导入白名单之前剔除并留诊断。
      // 内置/预留来源不经 applyPosition，不受此限（内置 storages 等照旧可认领）。
      const prefix = dshHomePrefixInOsHome(osHomeDirOf(ctx), ctx.homeDir);
      const allowed: PluginDataArea[] = [];
      for (const candidate of areas) {
        if (isForbiddenDshHomeClaim(candidate.root, candidate.relPath, prefix)) {
          forbiddenDropped.push({
            packageName: pkgName,
            path: candidate.declaredRelPath ?? candidate.relPath,
          });
        } else {
          allowed.push(candidate);
        }
      }
      out.push({ ...source, areas: allowed });
    }
    return { sources: out, resolveWarnings, resolveWarningsOverflow, positionDiagnostics, forbiddenDropped };
  }

  /** 读 Move 3 `resolve.fromSetting`（宿主代理读取当前插件命名空间设置键，不暴露 settings.yaml 原文）。 */
  private async readPluginSettingValue(
    ctx: HostContext,
    packageName: string,
    settingKey: string,
    cache: Map<string, ResolveReadResult>,
  ): Promise<ResolveReadResult> {
    const memo = `setting:${packageName}\u0000${settingKey}`;
    const hit = cache.get(memo);
    if (hit !== undefined) return hit;
    const fail = (reason: ResolveReadFailureReason): ResolveReadResult => {
      const res: ResolveReadResult = { ok: false, reason };
      cache.set(memo, res);
      return res;
    };
    if (packageName === '' || packageName === 'unknown-package' || !isValidFromSettingKey(settingKey)) {
      return fail('unreadable');
    }
    let raw: unknown;
    try {
      if (typeof ctx.readPluginSetting === 'function') {
        raw = await ctx.readPluginSetting(packageName, settingKey);
      } else if (ctx.settings !== undefined) {
        let nsValue: unknown;
        if (typeof ctx.settings.describeAll === 'function') {
          const scope = this.scope.getStore();
          const loadAll = async (): Promise<ReadonlyMap<string, unknown> | null> => {
            const items = await ctx.settings.describeAll!({ redactSecrets: true });
            const map = new Map<string, unknown>();
            for (const item of items) map.set(item.ns, item.info.value);
            return map;
          };
          const allPromise = scope !== undefined
            ? (scope.settingsAllPromise ??= loadAll())
            : loadAll();
          const allMap = await allPromise;
          nsValue = allMap?.get(packageName);
        } else if (typeof ctx.settings.describe === 'function') {
          const info = await ctx.settings.describe(packageName, { redactSecrets: true });
          nsValue = info?.value;
        } else {
          return fail('unreadable');
        }
        let cur: unknown = nsValue;
        for (const seg of settingKey.split('.')) {
          if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') {
            return fail('unsafe-path');
          }
          if (typeof cur !== 'object' || cur === null || Array.isArray(cur) || !Object.prototype.hasOwnProperty.call(cur, seg)) {
            cur = undefined;
            break;
          }
          cur = (cur as Record<string, unknown>)[seg];
        }
        raw = cur;
      } else {
        return fail('unreadable');
      }
    } catch {
      return fail('unreadable');
    }
    if (raw === undefined) return fail('key-absent');
    if (typeof raw !== 'string') return fail('invalid-value');
    const trimmed = raw.trim();
    if (trimmed === '') return fail('empty');
    if (trimmed.length > 4096 || /[\u0000-\u001f]/.test(trimmed)) return fail('invalid-value');
    const okRes: ResolveReadResult = { ok: true, value: trimmed };
    cache.set(memo, okRes);
    return okRes;
  }

  /** 读 `resolve` 指向的配置键（P1-11）：返回成功值或七类失败原因之一（不抛）。 */
  private async readResolveValue(
    ctx: HostContext,
    from: string,
    key: string,
    cache: Map<string, ResolveReadResult>,
  ): Promise<ResolveReadResult> {
    const memo = from + '\u0000' + key;
    const hit = cache.get(memo);
    if (hit !== undefined) return hit;
    const fail = (reason: ResolveReadFailureReason): ResolveReadResult => {
      const res: ResolveReadResult = { ok: false, reason };
      cache.set(memo, res);
      return res;
    };
    const safeFrom = normalizeResolveFrom(from);
    if (safeFrom === null) return fail('unsafe-path');
    const rel = safeFrom.startsWith('~/') ? safeFrom.slice(2) : safeFrom;
    const osHome = osHomeDirOf(ctx);
    if (osHome !== '' && fsSync.existsSync(osHome)) {
      const targetAbs = path.resolve(osHome, rel);
      const fence = createTargetSafetyChecker(osHome)(targetAbs);
      if (fence !== null) return fail('unsafe-path');
      // 逐段 lstat：阻止符号链接文件、符号链接祖先目录与 Windows junction 绕过读取边界
      let cur = osHome;
      for (const seg of rel.split('/')) {
        if (seg === '') continue;
        cur = path.join(cur, seg);
        try {
          if (fsSync.lstatSync(cur).isSymbolicLink()) return fail('unsafe-path');
        } catch (err) {
          if (isENOENT(err)) break;
          // 无法验证的安全对象（如 lstat 非 ENOENT 失败）：归入安全边界失败，拒绝读取且不回退
          return fail('unsafe-path');
        }
      }
    }
    const facade = ctx.homeFs;
    if (facade === undefined) return fail('unreadable');
    const statSize = facade.statSize;
    if (typeof statSize !== 'function') return fail('unreadable');
    let size: number | null;
    try {
      size = await statSize.call(facade, rel);
    } catch (err) {
      return fail(isENOENT(err) ? 'missing' : 'unreadable');
    }
    // null 同时表示「不存在」与「不是普通文件」：借 exists() 区分，不再混成同一句「读不到」
    if (size === null) {
      const exists = await facade.exists(rel).catch(() => false);
      return fail(exists ? 'not-regular' : 'missing');
    }
    if (size > MAX_RESOLVE_CONFIG_BYTES) return fail('too-large');
    let text: string;
    try {
      text = new TextDecoder().decode(await facade.readFile(rel));
    } catch (err) {
      return fail(isENOENT(err) ? 'missing' : 'unreadable');
    }
    let parsed: unknown;
    try {
      parsed = parseJsonSafe(text, { maxBytes: MAX_RESOLVE_CONFIG_BYTES });
    } catch {
      return fail('bad-json');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail('bad-json');
    if (!Object.prototype.hasOwnProperty.call(parsed, key) || (parsed as Record<string, unknown>)[key] === undefined) {
      return fail('key-absent');
    }
    const raw = (parsed as Record<string, unknown>)[key];
    if (typeof raw !== 'string') return fail('invalid-value');
    const value = raw.trim();
    if (value === '') return fail('empty');
    const okRes: ResolveReadResult = { ok: true, value };
    cache.set(memo, okRes);
    return okRes;
  }

  private async declaredSnapshot(ctx: HostContext): Promise<DeclaredScanSnapshot> {
    const now = Date.now();
    const memoKey = ctx.homeDir + '|' + declaredProfileName(ctx.profile) + '|' + osHomeDirOf(ctx);
    if (
      this.declaredMemo !== undefined
      && this.declaredMemo.key === memoKey
      && now - this.declaredMemo.at < this.declaredTtlMs
    ) {
      return this.declaredMemo;
    }
    const {
      sources: scanned, dropped, warnings: patterns, warningsOverflow: scanWarningsOverflow,
      areasTruncated, truncatedPackages, packagesTruncated,
    } = await scanDeclaredDataSources(ctx);
    const declDiagnostics: ReportDiagnostic[] = [];
    // 非法 include/exclude/env/枚举/未知键逐条点名（审计 B-1 + P1-10）：区域照常收集，但那条规则或字段不会生效
    const patternWarnings = patterns.slice(0, MAX_DECLARATION_WARNINGS).map((w) => {
      const vars = {
        name: w.packageName,
        path: w.path,
        field: w.field,
        value: clipReportValue(w.value),
      };
      // 三类后果不同：未知键是「不认识的字段（常见拼写错误）」；include/exclude/env 是「少了一条规则」；
      // role/backup/required/label/resolve/allowOutsideHome 是「该字段按缺省处理」。
      const key = w.field === 'unknownKey'
        ? 'adapter.pluginDataUnknownKey'
        : w.field === 'include' || w.field === 'exclude' || w.field === 'env'
          ? 'adapter.pluginDataPatternIgnored'
          : 'adapter.pluginDataFieldIgnored';
      const msg = engineMsg(key, vars);
      declDiagnostics.push({
        code: w.field === 'unknownKey'
          ? 'declaration.unknown-key'
          : w.field === 'include' || w.field === 'exclude' || w.field === 'env'
            ? 'declaration.pattern-ignored'
            : 'declaration.field-ignored',
        severity: 'warning',
        packageName: w.packageName,
        field: w.field === 'unknownKey' ? clipReportValue(w.value) : w.field,
        detail: {
          plugin: w.packageName,
          path: w.path,
          ...(w.field === 'unknownKey' ? { key: clipReportValue(w.value) } : { field: w.field, value: clipReportValue(w.value) }),
        },
        message: msg,
      });
      return msg;
    });
    // `P1-12b`：同一批事实的结构化出口。**不从中文串反推**（那正是要消灭的反模式），
    // `field` 写作者能照抄进 package.json 的键名；`unknownKey` 时原键名就在 `w.value` 里，绝不把内部枚举 `'unknownKey'` 放进提示。
    const patternHints: DataDirHint[] = patterns.slice(0, MAX_DECLARATION_WARNINGS).map((w) => ({
      kind: 'droppedRule' as const,
      plugin: w.packageName,
      area: w.path,
      field: w.field === 'unknownKey' ? clipReportValue(w.value) : w.field,
      value: clipReportValue(w.value),
    }));
    // 坏声明逐条点名（审计 A4）：人类可读告警最多展示 20 条 + 溢出计数；
    // AUD-15：error 级结构化诊断完整保留，不因 20 条展示上限而丢失。
    const declarationWarnings: string[] = [];
    for (let i = 0; i < dropped.length; i += 1) {
      const d = dropped[i]!;
      const msg = engineMsg(
        'adapter.pluginDataDeclarationDropped',
        { name: d.packageName, path: d.path, reason: engineMsg(DROP_REASON_KEYS[d.reason]) },
      );
      if (i < MAX_DECLARATION_WARNINGS) declarationWarnings.push(msg);
      declDiagnostics.push({
        code: `declaration.${d.reason}`,
        severity: 'error',
        packageName: d.packageName,
        detail: { plugin: d.packageName, path: clipReportValue(d.path), reason: d.reason },
        message: msg,
      });
    }
    if (areasTruncated > 0) {
      const capMsg = engineMsg('adapter.pluginDataAreaCapExceeded', {
        perPkg: String(MAX_DECLARED_AREAS_PER_PACKAGE),
        totalCap: String(MAX_TOTAL_DECLARED_AREAS),
        truncated: String(areasTruncated),
      });
      declarationWarnings.push(capMsg);
      if (truncatedPackages.length > 0) {
        for (const tp of truncatedPackages) {
          declDiagnostics.push({
            code: 'declaration.area-cap-exceeded',
            severity: 'warning',
            packageName: tp.packageName,
            detail: {
              plugin: tp.packageName,
              truncated: tp.truncated,
              totalTruncated: areasTruncated,
              perPkgCap: MAX_DECLARED_AREAS_PER_PACKAGE,
              totalCap: MAX_TOTAL_DECLARED_AREAS,
            },
            message: capMsg,
          });
        }
      } else {
        declDiagnostics.push({
          code: 'declaration.area-cap-exceeded',
          severity: 'warning',
          detail: {
            truncated: areasTruncated,
            perPkgCap: MAX_DECLARED_AREAS_PER_PACKAGE,
            totalCap: MAX_TOTAL_DECLARED_AREAS,
          },
          message: capMsg,
        });
      }
    }
    if (packagesTruncated > 0) {
      const capMsg = engineMsg('adapter.pluginDataAreaCapExceeded', {
        perPkg: String(MAX_DECLARED_AREAS_PER_PACKAGE),
        totalCap: String(MAX_TOTAL_DECLARED_AREAS),
        truncated: String(packagesTruncated),
      });
      declarationWarnings.push(capMsg);
      declDiagnostics.push({
        code: 'declaration.package-cap-exceeded',
        severity: 'warning',
        detail: { truncatedPackages: packagesTruncated },
        message: capMsg,
      });
    }
    let declarationWarningsOverflow =
      scanWarningsOverflow
      + Math.max(0, patterns.length - MAX_DECLARATION_WARNINGS)
      + Math.max(0, dropped.length - MAX_DECLARATION_WARNINGS);
    // 自己的声明不参与第三方数据收集：`plugin-data/dsh-config-manager/` 是本插件的台账目录，
    // 把它收进自己的包只会让每次导出都多带一份「上一轮导出的历史」
    const externalRaw = scanned.filter((s) => !s.packages.some((name) => isReservedSelfPackage(name)));
    // `resolve` 指向的位置先读出来，再参与覆盖/阴影判定（理由见 applyResolve 的注释）
    const positioned = await this.applyPosition(ctx, externalRaw, patternWarnings, patternHints);
    for (const forbidden of positioned.forbiddenDropped) {
      const msg = engineMsg('adapter.pluginDataDeclarationDropped', {
        name: forbidden.packageName,
        path: forbidden.path,
        reason: engineMsg(DROP_REASON_KEYS['reserved-dsh-path']),
      });
      if (declarationWarnings.length < MAX_DECLARATION_WARNINGS) declarationWarnings.push(msg);
      else declarationWarningsOverflow += 1;
      declDiagnostics.push({
        code: 'declaration.reserved-dsh-path',
        severity: 'error',
        packageName: forbidden.packageName,
        detail: { plugin: forbidden.packageName, path: clipReportValue(forbidden.path), reason: 'reserved-dsh-path' },
        message: msg,
      });
    }
    const external = positioned.sources;
    const prefix = dshHomePrefixInOsHome(osHomeDirOf(ctx), ctx.homeDir);
    const resolved = resolveDeclaredOverlaps(this.builtin, external, prefix);
    const drift = await this.refreshDrift(ctx, external);
    const snapshot: DeclaredScanSnapshot = {
      key: memoKey,
      at: now,
      sources: resolved.kept,
      shadowed: resolved.shadowed.map((s) => ({
        name: s.pkg,
        path: s.path,
        root: s.root,
        shadowedBy: s.shadowedBy,
      })),
      driftWarnings: drift.driftWarnings,
      declarationWarnings,
      patternWarnings,
      resolveWarnings: positioned.resolveWarnings,
      declarationWarningsOverflow,
      resolveWarningsOverflow: positioned.resolveWarningsOverflow,
      declarationDiagnostics: declDiagnostics,
      positionDiagnostics: positioned.positionDiagnostics,
      patternHints,
      driftPending: drift.pending,
      driftRemovedKeys: drift.removedKeys,
    };
    this.declaredMemo = snapshot;
    return snapshot;
  }

  /** AUD-09 / P2-01：核验已卸载插件的残留目录在磁盘上是否确实仍然存在（兼容 POSIX 与 Windows 绝对路径）。 */
  private async unclaimedAreaExistsOnDisk(ctx: HostContext, area: DeclaredAreaRecord): Promise<boolean> {
    const isAbsoluteRecord = area.root === 'absolute'
      || /^[A-Za-z]:\//.test(area.relPath)
      || area.relPath.startsWith('/');
    if (isAbsoluteRecord) {
      const absOs = storedAbsoluteToOsPath(area.relPath);
      if (absOs !== null) return fsSync.existsSync(path.resolve(absOs));
    }
    if (area.root === 'dshHome') {
      try {
        return await ctx.fs.exists(area.relPath);
      } catch {
        return true;
      }
    }
    if (ctx.homeFs === undefined) return true;
    try {
      return await ctx.homeFs.exists(area.relPath);
    } catch {
      return true;
    }
  }

  /**
   * 漂移记账：比对「本次声明」与「上次声明」，把新增 / 消失 / 改名记进告警。
   *
   * 为什么在只读扫描里也要读一次台账：不做对比就只能看见「这一次有什么」，看不见
   * 「上次有什么而现在没了」—— 那正是插件升级后数据静默脱管的那一段。
   * 台账读不出 / 写坏 → 当作没有历史（只丢提示，不丢区域、不阻塞）。
   */
  private async refreshDrift(
    ctx: HostContext,
    scanned: readonly PluginDataSource[],
  ): Promise<{
    readonly driftWarnings: string[];
    readonly pending: Map<string, { name: string; areas: DeclaredAreaRecord[] }>;
    readonly removedKeys: string[];
  }> {
    const driftWarnings: string[] = [];
    const pending = new Map<string, { name: string; areas: DeclaredAreaRecord[] }>();
    const removedKeys: string[] = [];
    let ledger = EMPTY_LEDGER;
    try {
      const bytes = await ctx.fs.readFile(DECLARATION_LEDGER_REL);
      ledger = parseLedger(JSON.parse(new TextDecoder().decode(bytes)) as unknown);
    } catch {
      ledger = EMPTY_LEDGER;
    }
    const profile = declaredProfileName(ctx.profile);
    const seenKeys = new Set<string>();
    for (const source of scanned) {
      const pkg = source.packages[0] ?? source.id;
      const key = ledgerKey(profile, pkg);
      seenKeys.add(key);
      const areas = source.areas.map(recordOf);
      pending.set(key, { name: pkg, areas });
      const drift = diffDeclarations(ledger.packages[key]?.areas, areas);
      if (isEmptyDrift(drift)) continue;
      const parts: string[] = [];
      if (drift.added.length > 0) parts.push(engineMsg('adapter.pluginDataDriftAdded', { count: String(drift.added.length) }));
      if (drift.removed.length > 0) parts.push(engineMsg('adapter.pluginDataDriftRemoved', { count: String(drift.removed.length) }));
      if (drift.moved.length > 0) parts.push(engineMsg('adapter.pluginDataDriftMoved', { count: String(drift.moved.length) }));
      driftWarnings.push(engineMsg('adapter.pluginDataDeclaredDrift', {
        name: pkg,
        detail: parts.join(' / '),
        sample: driftPaths(drift, MAX_LISTED_PATHS).join(', '),
      }));
    }
    // P1-9 & AUD-09 卸载可见：台账里有、本轮声明清单里已消失 ⇒ 核验对应目录在磁盘上是否仍存在；
    // 仍存在才报「原数据仍在磁盘上」，全部已清理则记入 removedKeys 供 recordLedger 清理台账。
    const profilePrefix = profile + '|';
    for (const [key, entry] of Object.entries(ledger.packages)) {
      if (!key.startsWith(profilePrefix) || seenKeys.has(key) || entry.areas.length === 0) continue;
      const cls = classifyDrift(entry.areas, []);
      if (cls.unclaimed.length === 0) continue;
      const stillPresent: DeclaredAreaRecord[] = [];
      for (const area of cls.unclaimed) {
        if (await this.unclaimedAreaExistsOnDisk(ctx, area)) stillPresent.push(area);
      }
      if (stillPresent.length === 0) {
        removedKeys.push(key);
        continue;
      }
      const pkg = key.slice(profilePrefix.length);
      const listed = stillPresent.slice(0, MAX_LISTED_PATHS).map((a) => a.relPath);
      const sample = stillPresent.length > MAX_LISTED_PATHS
        ? [...listed, '+' + String(stillPresent.length - MAX_LISTED_PATHS)].join(', ')
        : listed.join(', ');
      driftWarnings.push(engineMsg('adapter.pluginDataDriftUnclaimed', {
        name: pkg,
        count: String(stillPresent.length),
        sample,
      }));
    }
    return { driftWarnings, pending, removedKeys };
  }

  /** 把本次声明写回台账（best-effort：写失败只影响下一次的「上次声明」，不影响本次收集） */
  private async recordLedger(ctx: HostContext, snap: DeclaredScanSnapshot | undefined): Promise<void> {
    if (snap === undefined) return;
    const { driftPending: pending, driftRemovedKeys: removedKeys } = snap;
    if (pending.size === 0 && removedKeys.length === 0) return;
    let ledger = EMPTY_LEDGER;
    try {
      const bytes = await ctx.fs.readFile(DECLARATION_LEDGER_REL);
      ledger = parseLedger(JSON.parse(new TextDecoder().decode(bytes)) as unknown);
    } catch {
      ledger = EMPTY_LEDGER;
    }
    if (removedKeys.length > 0) {
      const nextPackages = { ...ledger.packages };
      for (const key of removedKeys) delete nextPackages[key];
      ledger = { version: 1, packages: nextPackages };
    }
    const at = new Date().toISOString();
    for (const [key, entry] of pending) ledger = withPackage(ledger, key, entry.areas, at);
    try {
      await ctx.fs.writeFile(DECLARATION_LEDGER_REL, new TextEncoder().encode(JSON.stringify(ledger)));
    } catch {
      // 台账是辅助状态：写不进（只读档案 / 权限）只丢下一次的对比，不阻断导出
    }
  }

  /**
   * storages/ 的顶层枚举告警（审计 AU-6）。
   *
   * 为什么必须有：storages/ 整片被 extras 认领，而本来源只声明了其中 5 条 —— 其余条目
   * （如 mcp_connector.json.bak-*）若不报，就谁也导不出、用户也看不见（静默丢弃）。
   * 三条规则：读到的白名单外条目 → storagesUncovered（只列名字）；*.lock → storagesSkipped；
   * 读不出的目录 → dirsUnreadable（连名字都没读到，不计入 uncovered）。
   * 宿主没实现 listRecursiveDetailed 时静默返回：不猜、不假装是空目录。
   */
  private async storagesWarnings(ctx: HostContext): Promise<string[]> {
    const listing = ctx.fs.listRecursiveDetailed;
    if (listing === undefined) return [];
    let result;
    try {
      result = await listing.call(ctx.fs, 'storages');
    } catch (error) {
      return [engineMsg('adapter.storagesUnreadable', { code: codeOf(error) })];
    }
    const out: string[] = [];
    const prefix = 'storages/';
    const entries = result.paths.filter((path) => path.startsWith(prefix));
    const unreadable = result.unreadableDirs.filter((path) => path === prefix.slice(0, -1) || path.startsWith(prefix));
    const sources = await this.allSources(ctx);
    const declared = new Set<string>();
    for (const source of sources) {
      for (const area of source.areas) {
        if (area.root !== 'dshHome' || !area.relPath.startsWith(prefix)) continue;
        declared.add(area.relPath.slice(prefix.length).split('/')[0] ?? '');
      }
    }
    const uncovered = new Set<string>();
    const locks = new Set<string>();
    for (const path of entries) {
      const top = path.slice(prefix.length).split('/')[0] ?? '';
      if (top === '' || declared.has(top)) continue;
      if (top.startsWith('session_projcache')) continue;
      if (top.endsWith('.lock')) { locks.add(top); continue; }
      uncovered.add(top);
    }
    if (entries.length > STORAGES_LISTING_MAX_ENTRIES) {
      out.push(engineMsg('adapter.storagesListingTruncated', {
        count: String(entries.length),
        limit: String(STORAGES_LISTING_MAX_ENTRIES),
      }));
    }
    if (uncovered.size > 0) {
      const names = [...uncovered].sort();
      out.push(engineMsg('adapter.storagesUncovered', {
        count: String(names.length),
        sample: names.slice(0, MAX_LISTED_PATHS).join(', '),
      }));
    }
    if (locks.size > 0) {
      const names = [...locks].sort();
      out.push(engineMsg('adapter.storagesSkipped', {
        count: String(names.length),
        sample: names.slice(0, MAX_LISTED_PATHS).join(', '),
      }));
    }
    if (unreadable.length > 0) {
      out.push(engineMsg('adapter.dirsUnreadable', {
        type: 'storages',
        count: String(unreadable.length),
        detail: unreadable.slice(0, MAX_LISTED_PATHS).join(', '),
      }));
    }
    return out;
  }

  /**
   * 区域是否被环境变量覆盖（覆盖 → 返回变量名；未覆盖 / 未声明 → null）。
   *
   * 判定口径：变量**存在且解析结果与默认位置不同**才算覆盖 —— 仅仅 `EXAMPLE_DATA_DIR=~/.example`
   * 这种「设成同一个值」的写法不该让区域凭空消失（那会让用户以为「没有数据」）。
   * 解析只做 `~` 展开与分隔符归一（不做 realpath：不读盘、不猜）。
   */
  private envPositionOf(
    ctx: HostContext,
    area: PluginDataArea,
    isDeclared: boolean = false,
  ): { readonly kind: 'override'; readonly name: string; readonly value: string } | { readonly kind: 'invalid'; readonly name: string; readonly reason: string } | null {
    // 自述声明的 env 相对路径统一以用户主目录（osHome）为基准，绝不因 parent 改变基准，也不借 $DSH_HOME 绕过主目录限制
    const base = isDeclared
      ? osHomeDirOf(ctx)
      : (area.root === 'absolute'
        ? ''
        : (area.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx)));
    const platform = ctx.platform ?? process.platform;
    for (const name of area.envOverrides ?? []) {
      const norm = normalizeEnvPath(this.env[name], base, area.relPath, platform);
      if (norm.kind === 'empty') continue;
      if (norm.kind === 'invalid') return { kind: 'invalid', name, reason: norm.reason };
      if (!norm.sameAsDefault) return { kind: 'override', name, value: norm.expanded };
    }
    return null;
  }

  /**
   * 区域是否是**普通文件**（而不是目录 / 不存在）。
   *
   * 判据顺序为什么是这样：`statSize` 对「非普通文件」与「不存在」都返回 null，无法单独区分
   * 目录与缺失；所以先判「是文件」，其余一律按目录走遍历 —— 目录不存在时遍历返回空，
   * 结果同样是「没有内容」，不会把缺失误报成文件，也不会把目录误读成空内容而静默丢数据。
   * 门面未实现 statSize（旧宿主）时退回读一次内容：读得出来就是文件。
   */
  private async isRegularFile(fsFacade: FileSystemFacade, rel: string): Promise<boolean> {
    if (fsFacade.statSize !== undefined) {
      try {
        return (await fsFacade.statSize(rel)) !== null;
      } catch {
        return false;
      }
    }
    try {
      await fsFacade.readFile(rel);
      return true;
    } catch {
      return false;
    }
  }

  private static emptyListing(): RecursiveListing {
    return { paths: [], skippedLinks: [], skippedDepDirs: [], followedLinks: 0, unreadableDirs: [] };
  }

  /**
   * 清单枚举 = 来源注册表的区域（覆写基类的目录递归；baseDir='' 时基类实现会递归**整个根**）。
   *
   * **必须覆写**：home 根上递归会遍历 profiles/ sessions/ attachments/ 等全部内容（本机实测
   * 4000+ 文件 / 数百 MB），既慢又会把无关目录当成该分区的「可勾选单元」。
   */
  protected override async listRelPaths(ctx: HostContext): Promise<RecursiveListing> {
    // 作用域按调用持有（审计 P2-7）：没人包住本次调用时（直接调 listRelPaths 的测试）退化成丢弃用的空壳，
    // 绝不写回实例字段 —— 那正是并发串台的根因。
    const scope: CollectScope = this.scope.getStore() ?? { warnings: [] };
    const entries = await this.allowedEntries(ctx);
    scope.entries = entries;
    const sources = await this.allSources(ctx);
    const holes = cacheHolesOf(sources);
    const warnings: string[] = [];
    const paths: string[] = [];
    const listing = PluginDataAdapter.emptyListing();
    let noHomeWarned = false;
    let sensitiveSkipped = 0;
    let sensitiveSample = '';
    let overlapSkipped = 0;
    /**
     * 因**归属收敛**（`V3-D-01` 父子扣除）不再重复的文件数。
     *
     * 与 `overlapSkipped` 分开数、合并成一条报告：前者是「同一区域内撞名，只留一份」，这里是
     * 「这块已经归子区域了」。归属扣除是 v1 固定语义（P0-2b 的临时开关已被 `7b1fcb2e` 移除），
     * 这里统计的是实际被扣除的文件数，用于让用户看到包体积为什么变小。
     */
    let ownerConverged = 0;
    const seen = new Set<string>();
    const pushUnique = (ref: string): void => {
      if (seen.has(ref)) { overlapSkipped += 1; return; }
      seen.add(ref);
      paths.push(ref);
    };
    let unreadableAreas = 0;
    const declaredSnap = scope.declared;
    for (const w of await this.reservedWarnings(ctx)) warnings.push(w);
    for (const w of await this.storagesWarnings(ctx)) warnings.push(w);
    for (const w of declaredSnap?.driftWarnings ?? []) warnings.push(w);
    for (const w of declaredSnap?.declarationWarnings ?? []) warnings.push(w);
    for (const w of declaredSnap?.patternWarnings ?? []) warnings.push(w);
    for (const w of declaredSnap?.resolveWarnings ?? []) warnings.push(w);
    const unreadableSample: string[] = [];
    const shadowedAll = declaredSnap?.shadowed ?? [];
    const shadowedShown = shadowedAll.slice(0, MAX_DECLARATION_WARNINGS);
    for (const shadowed of shadowedShown) {
      const msg = engineMsg('adapter.pluginDataDeclaredShadowedDetail', {
        name: shadowed.name,
        path: shadowed.path,
        root: shadowed.root,
        sourceId: shadowed.shadowedBy.sourceId,
        ownerRoot: shadowed.shadowedBy.root,
        ownerPath: shadowed.shadowedBy.relPath,
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'overlap.shadowed',
        severity: 'info',
        packageName: shadowed.name,
        detail: {
          plugin: shadowed.name,
          path: shadowed.path,
          root: shadowed.root,
          shadowedBySource: shadowed.shadowedBy.sourceId,
          shadowedByRoot: shadowed.shadowedBy.root,
          shadowedByPath: shadowed.shadowedBy.relPath,
        },
        message: msg,
      });
    }
    const omittedDeclWarnings =
      (declaredSnap?.declarationWarningsOverflow ?? 0)
      + (declaredSnap?.resolveWarningsOverflow ?? 0)
      + Math.max(0, shadowedAll.length - shadowedShown.length);
    if (omittedDeclWarnings > 0) {
      const shownDeclWarnings =
        (declaredSnap?.declarationWarnings.length ?? 0)
        + (declaredSnap?.patternWarnings.length ?? 0)
        + (declaredSnap?.resolveWarnings.length ?? 0)
        + shadowedShown.length;
      const total = shownDeclWarnings + omittedDeclWarnings;
      const msg = engineMsg('adapter.pluginDataWarningsTruncated', {
        omitted: String(omittedDeclWarnings),
        total: String(total),
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'declaration.warnings-truncated',
        severity: 'info',
        detail: { omitted: omittedDeclWarnings, total },
        message: msg,
      });
    }
    for (const entry of entries) {
      const { area } = entry;
      const absInfo = area.root === 'absolute' ? this.facadeForAbsoluteArea(ctx, area) : null;
      const facade = area.root === 'absolute' ? absInfo?.facade : this.facadeOf(ctx, area.root);
      if (facade === undefined) {
        if (area.root === 'absolute') {
          // 主目录外的区域：宿主未提供受限通道或命中禁区，逐条点名并产出结构化诊断（P1-04）
          const msg = engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: area.relPath });
          warnings.push(msg);
          this.pushDiagnostic({
            code: 'position.absolute-unsupported',
            severity: 'warning',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'allowOutsideHome',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: area.relPath },
            message: msg,
          });
          continue;
        }
        // 旧宿主没有系统 home 门面：osHome 区域整块不可读（dshHome 走 ctx.fs，不受影响）
        if (!noHomeWarned) {
          warnings.push(engineMsg('adapter.pluginDataNoOsHome'));
          noHomeWarned = true;
        }
        continue;
      }
      const rel = area.relPath;
      const scanRoot = area.root === 'absolute' ? '' : rel;
      // 自述声明来源的 env 已经在 applyPosition 里变成「位置」了；只剩内置来源仍走
      // 「发现被覆盖就跳过」—— 内置区域是已取证来源，跳过比按未知路径收集更保守。
      if (!entry.source.id.startsWith('declared:')) {
        const env = this.envPositionOf(ctx, area);
        if (env !== null) {
          if (env.kind === 'invalid') {
            const msg = engineMsg('adapter.pluginDataEnvInvalid', {
              name: entry.source.id,
              path: rel,
              env: env.name,
              reason: env.reason,
            });
            warnings.push(msg);
            this.pushDiagnostic({
              code: 'position.env-invalid',
              severity: 'error',
              packageName: declaredPackageOf(entry.source) ?? entry.source.id,
              field: 'env',
              detail: { plugin: entry.source.id, path: rel, env: env.name, reason: env.reason },
              message: msg,
            });
            continue;
          }
          warnings.push(engineMsg('adapter.pluginDataEnvOverridden', { path: rel, env: env.name }));
          // `P1-12b`：让用户看见「哪个变量把它搬走了、现在指向哪」——这是他能动手改的那一项。
          this.pushHint({
            kind: 'envOverride',
            plugin: declaredPackageOf(entry.source) ?? entry.source.id,
            area: rel,
            envVar: env.name,
            target: clipReportValue(env.value),
          });
          continue;
        }
      }
      if (isUnderCacheHole(area.root, rel, holes)) continue;
      // P0-3：在真实磁盘上校验区域根本身及祖先段（拒绝符号链接 / Windows junction / 路径逃逸）
      if (area.root === 'absolute' && absInfo !== null) {
        const skipReason = this.absoluteAreaSafetyError(absInfo.areaRootAbs, osHomeDirOf(ctx));
        if (skipReason !== null) {
          listing.skippedLinks.push({ path: rel, reason: skipReason });
          this.pushDiagnostic({
            code: 'scan.unsafe-path',
            severity: 'error',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'path',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel, reason: skipReason },
            message: engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }),
          });
          continue;
        }
      } else {
        const rootAbs = area.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx);
        if (rootAbs !== '' && fsSync.existsSync(rootAbs)) {
          const targetAbs = path.resolve(rootAbs, rel);
          const ancDenied = checkAncestorSymlinks(targetAbs, rootAbs);
          const denied = ancDenied ?? createTargetSafetyChecker(rootAbs)(targetAbs);
          if (denied !== null) {
            const skipReason = denied === 'parent-escape' ? 'outside-home' : denied === 'target-symlink' ? 'link' : 'unreadable';
            listing.skippedLinks.push({ path: rel, reason: skipReason });
            this.pushDiagnostic({
              code: 'scan.unsafe-path',
              severity: 'error',
              packageName: declaredPackageOf(entry.source) ?? entry.source.id,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'path',
              detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel, reason: denied },
              message: engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }),
            });
            continue;
          }
        }
      }
      // 这条区域本次真正收进了几个文件：required 的判据是「声明了却一个都没收到」
      let areaPushed = 0;
      if (await this.isRegularFile(facade, scanRoot)) {
        if (this.isSensitiveRef(rel)) {
          sensitiveSkipped += 1;
          if (sensitiveSample === '') sensitiveSample = rel;
          continue;
        }
        // 文件本身就是区域根：`include` 描述的是「目录里的哪些子路径」，对单文件没有意义 ⇒ 不参与过滤
        const ref = encodeRootRef(area.root, rel);
        if (ref !== null) {
          if (area.consistency === 'sqlite-wal' && isSqliteDbRel(rel)) {
            scope.sqliteWalRefs ??= new Set();
            scope.sqliteWalRefs.add(ref);
          }
          pushUnique(ref);
          areaPushed += 1;
        }
        continue;
      }
      let sub: RecursiveListing;
      try {
        // P0-3：dsh.dataDirs MVP 默认不跟随目录符号链接、Windows junction 及其他目录重解析点；
        // 同时按 deductedRel 做扫描期目录剪枝，避免父区域重复遍历已划出的子区域/大缓存子树。
        const pruneDirs = (area.deductedRel ?? []).map((d) => (scanRoot === '' ? d : scanRoot + '/' + d));
        sub = await listFilesDetailed(facade, scanRoot, {
          followLinks: false,
          ...(pruneDirs.length > 0 ? { pruneDirs } : {}),
        });
      } catch (err) {
        // 区域目录存在但读不出：**不得静默当空**（那会让「清单完整」变成假象）
        unreadableAreas += 1;
        const errCode = codeOf(err);
        const msg = engineMsg('adapter.pluginDataListingUnavailable', { path: rel, code: errCode });
        if (unreadableSample.length < MAX_LISTED_PATHS) {
          unreadableSample.push(rel);
          warnings.push(msg);
        }
        this.pushDiagnostic({
          code: 'scan.unreadable',
          severity: 'error',
          packageName: declaredPackageOf(entry.source) ?? entry.source.id,
          ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
          field: 'path',
          detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel, code: errCode },
          message: msg,
        });
        continue;
      }
      listing.skippedLinks.push(...sub.skippedLinks);
      listing.skippedDepDirs.push(...sub.skippedDepDirs);
      listing.unreadableDirs.push(...sub.unreadableDirs);
      listing.followedLinks += sub.followedLinks;
      for (const rawP of sub.paths) {
        const p = area.root === 'absolute' ? `${rel}/${rawP}` : rawP;
        // 归属收敛计数必须在 `isExcludedRel` 之前：扣除生效时这些路径正是被它排除的，
        // 放到 `isExcludedRel` 之后就会永远数到 0 —— 这里统计的正是「本该归子区域」的文件数。
        if (isDeductedRel(area, p) && !isExcludedByDeclaration(area, p)) ownerConverged += 1;
        if (isExcludedRel(area, p)) continue;
        // `include` 是**区域相对**白名单，而 p 是根内相对：先把区域前缀剥掉再比
        // （不剥会让 `include: ['sub']` 永远命中不了，整片区域静默变空）
        const inner = area.root === 'absolute'
          ? rawP
          : (p === rel ? '' : p.startsWith(rel + '/') ? p.slice(rel.length + 1) : p);
        if (!isWithinAnyPrefix(inner, area.includeRel ?? [])) continue;
        if (isUnderCacheHole(area.root, p, holes)) continue;
        if (this.isSensitiveRef(p)) {
          sensitiveSkipped += 1;
          if (sensitiveSample === '') sensitiveSample = p;
          continue;
        }
        if (area.consistency === 'sqlite-wal' && isSqliteWalSidecarRel(p)) {
          // WAL / SHM 碎片文件随在线一致快照合并进主库，不单独裸拷进包
          continue;
        }
        const ref = encodeRootRef(area.root, p);
        if (ref !== null) {
          if (area.consistency === 'sqlite-wal' && isSqliteDbRel(p)) {
            scope.sqliteWalRefs ??= new Set();
            scope.sqliteWalRefs.add(ref);
          }
          pushUnique(ref);
          areaPushed += 1;
        }
      }
      // required：声明方说「这块目录必须存在」；仅在目录确实不存在时告警（空目录或全过滤不误报缺失，见 P2-04）。
      if (area.required === true && areaPushed === 0) {
        const existsOnDisk = await facade.exists(scanRoot).catch(() => false);
        if (!existsOnDisk) {
          const msg = engineMsg('adapter.pluginDataRequiredMissing', {
            name: resolveAreaLabel(area.label, getEngineLocale()) ?? rel,
          });
          warnings.push(msg);
          this.pushDiagnostic({
            code: 'area.required-missing',
            severity: 'warning',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'required',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel },
            message: msg,
          });
        }
      }
    }
    // 同一份文件只能进包一次：同一条区域里撞名时，包内重名条目会让读侧直接拒收
    // （zip.ts 的 duplicateEntryName），备份通道会静默自毁 —— 这里先收口并留痕。
    if (overlapSkipped > 0) {
      warnings.push(engineMsg('adapter.pluginDataAreaOverlap', { count: String(overlapSkipped) }));
    }
    // 归属收敛（父子扣除）为 v1 固定语义，统计实际扣除的文件数
    if (ownerConverged > 0) {
      warnings.push(engineMsg('adapter.pluginDataOwnerConverged', { count: String(ownerConverged) }));
    }
    // P0-3：非父子重叠冲突已安全跳过并产出结构化诊断
    const overlapConflicts = this.scope.getStore()?.overlapConflicts ?? [];
    for (const conflict of overlapConflicts) {
      const msg = engineMsg('adapter.pluginDataOverlapConflict', {
        name: conflict.pkg,
        path: conflict.area.relPath,
        other: conflict.otherSourceId,
        otherPath: conflict.otherPath,
        reason: conflict.reason,
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'overlap.conflict',
        severity: 'error',
        packageName: conflict.pkg,
        ...(conflict.area.areaId !== undefined ? { areaId: conflict.area.areaId } : {}),
        field: 'path',
        detail: {
          plugin: conflict.pkg,
          path: conflict.area.relPath,
          otherSource: conflict.otherSourceId,
          otherPath: conflict.otherPath,
          reason: conflict.reason,
        },
        message: msg,
      });
    }
    if (sensitiveSkipped > 0) {
      warnings.push(engineMsg('adapter.pluginDataSensitiveSkipped', {
        count: String(sensitiveSkipped), sample: sensitiveSample,
      }));
    }
    listing.paths = paths;
    scope.warnings = warnings;
    // 台账写回放在收集末尾：只有这次真的走完了收集，才把「本次声明」记成下一次的「上次声明」
    await this.recordLedger(ctx, declaredSnap);
    return listing;
  }

  /**
   * 敏感文件判据：路径形态（`.credentials.yaml` / `~/.ssh/...`）**或**文件名形态（`id_rsa`、
   * `secrets.json`、`*.pem`）。两道都必须有 —— 声明 `.dsh` 时靠前者，声明 `.ssh` / 某个包目录时
   * 靠后者（`<pkg>/id_rsa` 路径形态并不敏感）。
   */
  private isSensitiveRef(rel: string): boolean {
    if (isSensitiveHomeRel(rel) || isSensitiveFileName(rel)) return true;
    const base = rel.slice(rel.lastIndexOf('/') + 1).toLowerCase();
    return EXTRA_SENSITIVE_BASENAMES.includes(base);
  }

  /**
   * 单元 = 区域（按根 + 最长前缀归属）。
   *
   * 用「本轮清单写入的区域表」而不是重新解析：listRelPaths 与本函数在同一次 collect 里成对调用，
   * 重算会让两次解析结果不一致时出现「单元 id 不在清单里」（选择器勾不上）。测试/异常路径下
   * 作用域可能没有区域表（例如直接调 listUnits），此时退回**内置来源**的最长前缀 —— 与清单口径同源。
   */
  protected override unitIdOf(relativePath: string): string {
    const entries = this.scope.getStore()?.entries
      ?? areasForSection(this.builtin, this.id);
    const decoded = splitRootRef(relativePath);
    if (decoded === null) return normalizePath(relativePath);
    const hit = areaOfPath(entries, decoded.root, decoded.rel);
    if (hit === null) return relativePath;
    // `stableIdentity` 开：身份走 `DataIdentity`（锚在声明路径上，`resolve` 搬家不换身份）。
    // 关（缺省）：保持旧形态，一字不改 —— 旧 unitIdOf 并行留一版，迁移期不许有静默行为变化。
    if (this.stableIdentity) {
      const record = this.identityRecordFor(entries, hit.area);
      if (record !== null) return record.identity.key;
    }
    // 声明方给了稳定 id 就用它（目录改名不换单元身份）；否则回退到根 + 相对路径。
    // 自述来源的 id 必须带包名：section 是共享的，两个插件同写 `id: "runtime"` 时只写 areaId
    // 会算出同一个单元 id（A 的勾选管到 B 的数据）—— 与 selection-model 的树侧同一条规则
    const pkg = declaredPackageOf(hit.source);
    const id = hit.area.areaId !== undefined
      ? 'id:' + (pkg !== null ? pkg + '/' : '') + hit.area.areaId
      : areaKey(hit.area.root, hit.area.relPath);
    return id === null ? relativePath : id;
  }

  /**
   * 一轮清单的身份表（按区域表缓存：一张表服务整轮，不逐文件重算）。
   *
   * 表从**本轮区域表**建而不是从实例字段：同样的 (根, 相对路径) 在两路并发里可能属于不同来源，
   * 实例字段会串台（审计 P2-7 的同一条根因）。
   */
  private identityTableFor(entries: readonly PluginDataEntry[]): IdentityTable {
    const cached = this.identityTables.get(entries);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    const sources: PluginDataSource[] = [];
    for (const entry of entries) {
      if (seen.has(entry.source.id)) continue;
      seen.add(entry.source.id);
      sources.push(entry.source);
    }
    const table = buildIdentityTable(sources);
    this.identityTables.set(entries, table);
    return table;
  }

  private identityRecordFor(
    entries: readonly PluginDataEntry[],
    area: PluginDataArea,
  ): IdentityRecord | null {
    for (const record of this.identityTableFor(entries).records) {
      if (record.root === area.root && record.relPath === area.relPath) return record;
    }
    return null;
  }

  /**
   * `P1-3` 写入侧：把本轮实际导出到本分区的区域摊成包内清单。
   *
   * 只写身份与位置，**不含内容**；`relPath` 是导出时的物理位置，`identity` 才是跨机器认得出的那串。
   * 必须按本轮实际导出的 `files` 收窄：未勾选的插件、空区域及归属另一分区的区域绝不得混入 `manifest.areas[]`。
   */
  private buildAreaManifest(
    entries: readonly PluginDataEntry[],
    files: readonly { relativePath: string }[],
  ): ManifestArea[] {
    if (files.length === 0) return [];
    const hitKeys = new Set<string>();
    for (const file of files) {
      const decoded = splitRootRef(file.relativePath);
      if (decoded === null) continue;
      const hit = areaOfPath(entries, decoded.root, decoded.rel);
      if (hit !== null) hitKeys.add(`${hit.source.id}\0${hit.area.root}\0${hit.area.relPath}`);
    }
    if (hitKeys.size === 0) return [];
    const table = this.identityTableFor(entries);
    const out: ManifestArea[] = [];
    for (const record of table.records) {
      if (!hitKeys.has(`${record.sourceId}\0${record.root}\0${record.relPath}`)) continue;
      out.push({
        section: this.id,
        pkg: record.identity.packageName,
        areaId: record.identity.areaId,
        root: record.root,
        relPath: record.relPath,
        identity: record.identity.key,
      });
    }
    return out;
  }

  /** `P1-3` 导出侧入口（`exporter` 通过可选能力调用；没有清单就返回空，不产字段） */
  areaManifestOf(section: ExportSection): ManifestArea[] {
    return this.areasOf.get(section) ?? [];
  }

  /** `P1-1b`：本适配器是否开启了身份稳定（缺省 false；未开启前宿主不下发迁移预览）。 */
  isStableIdentityEnabled(): boolean {
    return this.stableIdentity;
  }

  /** `P1-1b`：返回某次 preview/export 产物对应的本轮身份表（零额外 I/O，复用本轮作用域缓存）。 */
  identityTableOf(section: ExportSection): IdentityTable | undefined {
    const entries = this.unitsOf.get(section);
    return entries === undefined ? undefined : this.identityTableFor(entries);
  }


  /**
   * 读一个成员文件：**按根换门面**（基类的其余逻辑 —— 体积、哈希、字节闸门 —— 一字不动）。
   *
   * 能走到这里说明 listRelPaths 产出过条目，因此解不出根 / 缺门面即**抛错**，
   * 不再造一个「空文件」出来（那会把缺通道伪装成空内容）。
   */
  protected override async readMember(
    ctx: HostContext, rel: string, mode: 'content' | 'size', statTimes?: Map<string, number>,
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string }> {
    const decoded = splitRootRef(rel);
    if (decoded === null) throw new Error(engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }));
    const scope = this.scope.getStore();
    const isSqliteWalEntry = scope?.sqliteWalRefs?.has(rel) === true && isSqliteDbRel(decoded.rel);
    const useSqliteSnapshot = mode === 'content' && isSqliteWalEntry;
    if (decoded.root === 'absolute') {
      const entries = scope?.entries ?? await this.allowedEntries(ctx);
      const hit = areaOfPath(entries, 'absolute', decoded.rel);
      if (hit === null) throw new Error(engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }));
      const innerRel = decoded.rel === hit.area.relPath ? '' : decoded.rel.slice(hit.area.relPath.length + 1);
      const absFile = this.facadeForAbsoluteFile(ctx, hit.area, innerRel);
      if (absFile === null) {
        throw new Error(engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel }));
      }
      const areaRootAbs = storedAbsoluteToOsPath(hit.area.relPath);
      const srcAbs = areaRootAbs === null ? '' : (innerRel === '' ? areaRootAbs : path.resolve(areaRootAbs, innerRel));
      if (useSqliteSnapshot) {
        const snap = await this.tryReadSqliteSnapshot(srcAbs, rel);
        if (snap !== null) return snap;
      }
      const base = await super.readMember({ ...ctx, fs: absFile.facade }, absFile.fileRel, mode, statTimes);
      return mode === 'size' && isSqliteWalEntry ? this.addSqliteWalSizeEstimate(srcAbs, base) : base;
    }
    const facade = this.facadeOf(ctx, decoded.root);
    if (facade === undefined) {
      throw new Error(engineMsg('adapter.pluginDataNoOsHome'));
    }
    const rootAbs = decoded.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx);
    const srcAbs = rootAbs === '' ? '' : path.resolve(rootAbs, decoded.rel);
    if (useSqliteSnapshot) {
      const snap = await this.tryReadSqliteSnapshot(srcAbs, rel);
      if (snap !== null) return snap;
    }
    const base = await super.readMember({ ...ctx, fs: facade }, decoded.rel, mode, statTimes);
    return mode === 'size' && isSqliteWalEntry ? this.addSqliteWalSizeEstimate(srcAbs, base) : base;
  }

  /** 在 `preview(size)` 模式下将未 checkpoint 的 `-wal` 体积计入预估上界。 */
  private async addSqliteWalSizeEstimate(
    srcAbs: string,
    base: { data: Uint8Array; sizeBytes: number; contentHash: string },
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string }> {
    if (srcAbs === '') return base;
    try {
      const walStat = await fs.stat(`${srcAbs}-wal`);
      if (walStat.isFile() && walStat.size > 0) {
        return { ...base, sizeBytes: base.sizeBytes + walStat.size };
      }
    } catch {
      // 无 -wal 文件时保持主库体积
    }
    return base;
  }

  /** 使用 Node 内置 `node:sqlite` 对 WAL 数据库做在线一致快照（异步文件 I/O，失败时记录诊断并回退普通读取）。 */
  private async tryReadSqliteSnapshot(
    srcAbs: string,
    rel: string,
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string } | null> {
    if (srcAbs === '') return null;
    try {
      const st = await fs.stat(srcAbs);
      if (!st.isFile()) return null;
    } catch {
      return null;
    }
    const tmpSnap = path.join(os.tmpdir(), `dcm-sqlite-snap-${randomUUID()}.sqlite`);
    try {
      const { DatabaseSync, backup } = await import('node:sqlite');
      const srcDb = new DatabaseSync(srcAbs, { readOnly: true });
      try {
        await backup(srcDb, tmpSnap);
      } finally {
        srcDb.close();
      }
      const data = new Uint8Array(await fs.readFile(tmpSnap));
      return { data, sizeBytes: data.byteLength, contentHash: sha256Hex(data) };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const msg = engineMsg('adapter.pluginDataSqliteSnapshotFallback', { path: rel, reason });
      this.scope.getStore()?.warnings.push(msg);
      this.pushDiagnostic({
        code: 'consistency.sqlite-snapshot-fallback',
        severity: 'warning',
        field: 'consistency',
        detail: { path: rel, reason },
        message: msg,
      });
      return null;
    } finally {
      try {
        await fs.rm(tmpSnap, { force: true });
      } catch {
        // 清理临时文件失败不阻塞导出
      }
    }
  }

  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    // 每次导出各持一份作用域（审计 P2-7）：告警与区域表都属于**这一次**调用，收尾时从它合并/登记
    const scope: CollectScope = { warnings: [] };
    const out = await this.scope.run(scope, () => super.export(ctx, options));
    const diagnostics = this.collectDiagnostics(scope);
    const merged: ExportSection<FilesSection> = {
      ...out,
      warnings: [...out.warnings, ...scope.warnings],
      hints: this.collectHints(scope),
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
    if (scope.entries !== undefined) this.unitsOf.set(merged, scope.entries);
    if (scope.entries !== undefined) this.areasOf.set(merged, this.buildAreaManifest(scope.entries, merged.data.files));
    return merged;
  }

  /** 给单元附着所属插件/内置来源名（供导出/备份/同步树形选择器归组，避免未装插件或内置来源被平铺）。 */
  private attachUnitGroups(units: ExportUnit[], activeEntries: readonly PluginDataEntry[]): ExportUnit[] {
    const groupByUnitKey = new Map<string, { group: string; root: PluginDataRoot }>();
    for (const entry of activeEntries) {
      const group = entry.source.groupLabel ?? entry.source.packages[0] ?? entry.source.id;
      if (group === '') continue;
      const ref = encodeRootRef(entry.area.root, entry.area.relPath);
      if (ref === null) continue;
      const unitKey = this.unitIdOf(ref);
      if (!groupByUnitKey.has(unitKey)) groupByUnitKey.set(unitKey, { group, root: entry.area.root });
    }
    return units.map((u) => {
      const info = groupByUnitKey.get(u.label);
      return info === undefined ? u : { ...u, group: info.group, dataRoot: info.root };
    });
  }

  override async preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>> {
    const scope: CollectScope = { warnings: [] };
    const out = await this.scope.run(scope, () => super.preview(ctx, options));
    const diagnostics = this.collectDiagnostics(scope);
    const section: ExportSection<FilesSection> = {
      ...out.section,
      warnings: [...out.section.warnings, ...scope.warnings],
      hints: this.collectHints(scope),
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
    if (scope.entries !== undefined) this.unitsOf.set(section, scope.entries);
    if (scope.entries !== undefined) this.areasOf.set(section, this.buildAreaManifest(scope.entries, section.data.files));
    const activeEntries = scope.entries ?? areasForSection(this.builtin, this.id);
    const items = out.items === undefined
      ? undefined
      : this.scope.run({ entries: activeEntries, warnings: [] }, () => this.attachUnitGroups(out.items!, activeEntries));
    return { ...out, ...(items === undefined ? {} : { items }), section };
  }

  /**
   * 收集结束后按**那一次收集**的区域表归组（审计 P2-7）。
   *
   * listUnits 通常在 export/preview 返回之后才被调用（作用域已退出），因此 export/preview 把区域表
   * 挂在产物对象上；这里重新铺作用域再交给基类，unitIdOf 规则只有一处实现。
   * 拿不到登记（例如消费者自己构造的 section、来自快照反序列化）→ 交给基类，走内置来源的兜底口径。
   */
  override listUnits(section: ExportSection<FilesSection>): ExportUnit[] {
    const entries = this.unitsOf.get(section);
    const activeEntries = entries ?? areasForSection(this.builtin, this.id);
    const run = (): ExportUnit[] => this.attachUnitGroups(super.listUnits(section), activeEntries);
    if (entries === undefined) return run();
    return this.scope.run({ entries, warnings: [] }, run);
  }

  /**
   * include 子路径白名单（写侧同口径）：`includeRel` 是**区域相对**前缀，空清单 = 全部允许。
   *
   * 区域本身就是一个文件时，白名单非空一律不放行 —— 文件没有「子路径」可匹配，
   * 否则声明 `include` 的文件区域会变成「写什么都过」的后门。
   */
  private includeAllows(area: PluginDataArea, rel: string): boolean {
    const includes = area.includeRel ?? [];
    if (includes.length === 0) return true;
    if (rel === area.relPath) return false;
    const inner = rel.startsWith(area.relPath + '/') ? rel.slice(area.relPath.length + 1) : rel;
    return isWithinAnyPrefix(inner, includes);
  }

  /** 导入目标是否「存在但读不出」（按根 + 目录记忆化；只在白名单已通过后调用） */
  private async targetUnreadable(
    facade: FileSystemFacade | undefined,
    keyPrefix: string,
    rel: string,
    memo: Map<string, string | null>,
  ): Promise<string | null> {
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if (dir === '') return null;
    const key = keyPrefix + '|' + dir;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    if (facade === undefined) {
      memo.set(key, null);
      return null;
    }
    // null = 可读（含「不存在」：不存在允许创建）；字符串 = 读不出的错误码
    let code: string | null = null;
    try {
      if (await facade.exists(dir)) {
        try {
          await listFilesDetailed(facade, dir);
        } catch (err) {
          code = codeOf(err);
        }
      }
    } catch (err) {
      // exists 本身抛错 = 状态不确定；按「读不出」处理（宁可跳过也不盲写）
      code = codeOf(err);
    }
    memo.set(key, code);
    return code;
  }

  /**
   * 导入分析 + **写入路径白名单**（本分区唯一的越界防线）。
   *
   * 判据：路径必须是本机可解析的某个区域（内置来源，或已安装插件的自述声明）之下、按 `(root, rel)`
   * 精确匹配，且未被该区域的 excludeRel 排除、不在 cache 洞里、不是敏感文件。
   * 不满足 → Error（计划里可见、执行期不写），绝不「尽力而为」地写出去。
   *
   * 三格决策（§3.4）：目标不存在 → 允许创建并写入；存在且目录可读 → 正常写；
   * 存在但目录读不出 → 该项 Skip（`adapter.pluginDataTargetUnreadable`），其余照写。
   * 判定不依赖任何导出期状态 —— 跨机恢复时本进程没有「上次列过什么」，白名单必须能独立重算。
   */
  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const target = ctx.target;
    let sources = await this.allSources(target);
    let entries = areasForSection(sources, this.id);
    let missingRules: { rule: CustomDataRuleSnapshot; finalName: string }[] = [];
    if (this.id === 'customData') {
      const localSnapshot = await readCustomDataRules(target.homeDir);
      const manifestRules = Array.isArray(ctx.manifest?.customDataRules) ? ctx.manifest.customDataRules : [];
      const bundleParsed = parseCustomDataRules({ rules: manifestRules });
      const localIds = new Set(localSnapshot.rules.map((rule) => rule.id));
      const takenNames = new Set(localSnapshot.rules.map((rule) => rule.name));
      for (const rule of bundleParsed.rules) {
        if (localIds.has(rule.id)) continue;
        let finalName = rule.name;
        if (takenNames.has(finalName)) {
          let n = 2;
          while (takenNames.has(`${rule.name} (${n})`)) n += 1;
          finalName = `${rule.name} (${n})`;
        }
        takenNames.add(finalName);
        missingRules.push({ rule, finalName });
      }
      if (missingRules.length > 0) {
        // 本机规则 + 包内缺失规则声明一起解析：沿用同一套跨规则重叠/身份判据，只是不落盘。
        const staged = parseCustomDataRules({
          rules: [
            ...localSnapshot.rules.map((rule) => ({
              id: rule.id,
              name: rule.name,
              dataDirsVersion: rule.dataDirsVersion,
              dataDirs: rule.dataDirs,
            })),
            ...missingRules.map(({ rule, finalName }) => ({
              id: rule.id,
              name: finalName,
              dataDirsVersion: rule.dataDirsVersion,
              dataDirs: rule.dataDirs,
            })),
          ],
        });
        sources = staged.sources;
        entries = areasForSection(sources, this.id);
      }
    }
    const holes = cacheHolesOf(sources);
    const memo = new Map<string, string | null>();
    // `P1-3` 包内区域清单的三条校验（老包降级 / 未装插件 / 声明已变）。
    // 三条都**不构成整包拒收**：事实进宿主日志，用户可见的可动作提示由 UI 那一层负责。
    const judged = judgeBundleAreas(ctx.manifest?.areas, buildIdentityTable(sources), this.id);
    if (judged.legacy) {
      ctx.log?.info('plugin-data: bundle carries no areas[] manifest, area list re-derived from local declarations');
    }
    for (const anomaly of judged.anomalies) {
      ctx.log?.warn('plugin-data: bundle area does not match this machine', {
        area: anomaly.area.identity,
        verdict: anomaly.verdict,
        pkg: anomaly.area.pkg,
      });
    }
    // 用**本机**白名单表铺作用域：unitIdOf 在这里按 (根, 相对路径) 归区域，不读实例字段（审计 P2-7）。
    return this.scope.run({ entries, warnings: [] }, async () => {
      const out: PlanItem[] = [];
      for (const file of data.files) {
        const ref = file.relativePath;
        const id = `${this.id}:${ref}`;
        const unitId = `${this.id}:${this.unitIdOf(ref)}`;
        const fail = (description: string): PlanItem => ({
          id, unitId, kind: 'Error', adapter: this.id, description, severity: 'error',
        });
        const decoded = splitRootRef(ref);
        if (decoded === null) {
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        if (decoded.root !== 'absolute') {
          const facade = this.facadeOf(target, decoded.root);
          // 旧宿主没有系统 home 门面：osHome 目标一律拒绝并说明（dshHome 走 ctx.fs，不受影响）
          if (facade === undefined) {
            out.push(fail(engineMsg('adapter.pluginDataNoOsHome')));
            continue;
          }
        }
        const area = areaOfPath(entries, decoded.root, decoded.rel);
        const declaredForbidden = area !== null && area.source.id.startsWith('declared:')
          && isForbiddenDshHomeClaim(decoded.root, decoded.rel, dshHomePrefixInOsHome(osHomeDirOf(target), target.homeDir));
        if (
          area === null
          || declaredForbidden
          || isExcludedRel(area.area, decoded.rel)
          || !this.includeAllows(area.area, decoded.rel)
          || isUnderCacheHole(decoded.root, decoded.rel, holes)
          || this.isSensitiveRef(decoded.rel)
          || (decoded.root === 'dshHome' && isReservedInternalRel(normalizePath(decoded.rel)))
        ) {
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        let facade: FileSystemFacade | undefined;
        let facadeRel = decoded.rel;
        let unreadableKeyPrefix: string = decoded.root;
        if (decoded.root === 'absolute') {
          const innerRel = decoded.rel === area.area.relPath ? '' : decoded.rel.slice(area.area.relPath.length + 1);
          const absFile = this.facadeForAbsoluteFile(target, area.area, innerRel);
          if (absFile === null) {
            out.push(fail(engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel })));
            continue;
          }
          if (this.absoluteAreaSafetyError(absFile.areaRootAbs, osHomeDirOf(target), innerRel) !== null) {
            out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
            continue;
          }
          facade = absFile.facade;
          facadeRel = absFile.fileRel;
          unreadableKeyPrefix = 'absolute|' + absFile.facadeRootAbs;
        } else {
          facade = this.facadeOf(target, decoded.root);
        }
        if (facade === undefined) {
          out.push(fail(engineMsg('adapter.pluginDataNoOsHome')));
          continue;
        }
        // 三格决策的第一格：目标目录存在但读不出 → 该项 Skip（其余照写）
        const unreadable = await this.targetUnreadable(facade, unreadableKeyPrefix, facadeRel, memo);
        if (unreadable !== null) {
          out.push({
            id, unitId, kind: 'Skip', adapter: this.id,
            description: engineMsg('adapter.pluginDataTargetUnreadable', { path: ref, code: unreadable }),
            severity: 'warning',
            ...(area.source.groupLabel === undefined ? {} : { group: area.source.groupLabel }),
            // 带 target：Skip 永不写目标（planItemWritesTarget 对 Skip 恒 false），但缺口视图要靠
            // target.ref 才能把这条「目录读不出、没写」变成可点击的 importGaps 行。
            target: { adapter: this.id, ref },
          });
          continue;
        }
        const verdict = await this.decide(facade, facadeRel, ref, file.contentHash, ctx);
        out.push({
          id, unitId, kind: verdict.kind, adapter: this.id,
          description: verdict.description,
          severity: verdict.kind === 'Error' ? 'error' : verdict.kind === 'Conflict' ? 'warning' : 'info',
          ...(area.source.groupLabel === undefined ? {} : { group: area.source.groupLabel }),
          ...(verdict.kind === 'Skip' ? {} : { target: { adapter: this.id, ref } }),
        });
      }
      if (missingRules.length === 0) return out;
      // 只为「本次确有可导入文件」的缺失规则生成创建项；按单元选择时它们与文件项同组。
      const usedRuleIds = new Set<string>();
      for (const item of out) {
        if (item.kind === 'Error' || item.target === undefined || item.target.adapter !== this.id) continue;
        const decoded = splitRootRef(item.target.ref);
        if (decoded === null) continue;
        const hit = areaOfPath(entries, decoded.root, decoded.rel);
        const sourceId = hit?.source.id;
        const prefix = CUSTOM_DATA_SOURCE_ID + '-';
        if (sourceId !== undefined && sourceId.startsWith(prefix)) usedRuleIds.add(sourceId.slice(prefix.length));
      }
      const createItems: PlanItem[] = [];
      for (const { rule, finalName } of missingRules) {
        if (!usedRuleIds.has(rule.id)) continue;
        createItems.push({
          id: `customData:rule:${rule.id}`,
          adapter: 'customData',
          kind: 'Create',
          severity: 'info',
          description: ctx.msg('adapter.customDataRuleCreate', { name: finalName }),
          label: finalName,
          group: finalName,
          target: { adapter: 'customData', ref: CUSTOM_DATA_RULE_FILE_TARGET },
          mergeTarget: true,
          customDataRule: {
            id: rule.id,
            name: finalName,
            dataDirsVersion: rule.dataDirsVersion,
            dataDirs: [...rule.dataDirs],
          },
        });
      }
      return [...createItems, ...out];
    });
  }

  /**
   * 一条包内条目的本机比对结论（Create / Skip / Conflict / Error）。
   *
   * 为什么不用基类 \`analyzeImport\` 逐条判定（2026-11 E2E 实测）：基类把 \`relativePath\` 当「本机根内
   * 相对路径」直接喂给 \`ctx.target.fs\`，而本分区的包内身份是**带根**的（dshHome 以 \`@$/\` 为前缀）——
   * 把编码后的 ref 交给基类，读盘必然 ENOENT，所有条目都被判成 Create，目标机既有文件因此**不会**
   * 被判冲突，一次导入就静默覆盖。所以这里按 (root, rel) 自己换门面判定，其余语义与基类逐条对齐：
   * 读不出只放行 ENOENT → Create，其余 errno → Error（「读不出」≠「不存在」）。
   */
  private async decide(
    facade: FileSystemFacade,
    rel: string,
    ref: string,
    importedHash: string,
    ctx: ImportContext,
  ): Promise<{ kind: 'Create' | 'Skip' | 'Conflict' | 'Error'; description: string }> {
    const msg = ctx.msg;
    const external = ctx.externalEntries?.get(ref);
    let local: Uint8Array | null = null;
    try {
      if (external !== undefined) {
        const size = facade.statSize === undefined ? null : await facade.statSize(rel);
        if (size === null) {
          local = await facade.readFile(rel);
          if (local.byteLength !== external.size) {
            return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
          }
        } else if (size !== external.size) {
          // 体积已不等 ⇒ 判冲突，不必再读一份全量内容（同基类旁路分支的短路）
          return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
        } else if (external.size > EXTERNAL_ENTRY_THRESHOLD) {
          // 体积相等且超大：门面没有流式哈希口，整读会把峰值拉回条目大小 ⇒ 保守判冲突
          // （冲突不默认覆盖，用户仍可逐项选「用导入覆盖」），绝不静默覆盖。
          return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
        }
      }
      if (local === null) local = await facade.readFile(rel);
    } catch (error) {
      if (isENOENT(error)) {
        return { kind: 'Create', description: msg('adapter.fileCreate', { type: this.displayName, path: rel }) };
      }
      return {
        kind: 'Error',
        description: msg('adapter.fileUnreadable', { type: this.displayName, path: rel, code: errnoCodeOf(error) ?? 'EIO' }),
      };
    }
    if (sha256Hex(local) === importedHash) {
      return { kind: 'Skip', description: msg('adapter.fileSame', { path: rel }) };
    }
    return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
  }

  /** 把一条缺失的 customData 规则合并进规则文件（保留其它规则；同 id 不覆盖；冲突则拒绝且不改文件）。 */
  private async applyCustomDataRule(
    rule: NonNullable<PlanItem['customDataRule']>,
    ctx: ImportContext,
  ): Promise<ApplyResult> {
    const snapshot = await readCustomDataRules(ctx.target.homeDir);
    if (snapshot.fileError !== undefined) {
      return { ok: false, message: ctx.msg('adapter.customDataRuleFileUnreadable', { name: rule.name }) };
    }
    const raw = snapshot.raw;
    const rawRules = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      && Array.isArray((raw as { rules?: unknown }).rules)
      ? (raw as { rules: unknown[] }).rules
      : [];
    if (rawRules.some((entry) => (
      entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      && (entry as { id?: unknown }).id === rule.id
    ))) {
      // 同 id 规则已存在（可能并发写入）：本地规则定义是权威，绝不覆盖。
      return { ok: true };
    }
    const names = new Set<string>();
    for (const entry of rawRules) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const name = (entry as { name?: unknown }).name;
      if (typeof name === 'string' && name.trim() !== '') names.add(name.trim());
    }
    let finalName = rule.name;
    if (names.has(finalName)) {
      let n = 2;
      while (names.has(`${rule.name} (${n})`)) n += 1;
      finalName = `${rule.name} (${n})`;
    }
    const declaration: CustomDataRuleDeclaration = {
      id: rule.id,
      name: finalName,
      dataDirsVersion: rule.dataDirsVersion,
      dataDirs: rule.dataDirs,
    };
    const nextRules = [...rawRules, declaration];
    const parsed = parseCustomDataRules({ rules: nextRules });
    const invalidNewRule = parsed.ruleErrors.some((error) => error.index === nextRules.length - 1);
    const overlapsExisting = parsed.dropped.some((drop) => (
      drop.ruleId === rule.id && drop.reason === 'duplicate-rule-path'
    ));
    if (parsed.fileError !== undefined || invalidNewRule || overlapsExisting) {
      return { ok: false, message: ctx.msg('adapter.customDataRuleConflict', { name: finalName }) };
    }
    try {
      await writeCustomDataRules(ctx.target.homeDir, {
        rules: nextRules as CustomDataRuleDeclaration[],
      });
    } catch (error) {
      return {
        ok: false,
        message: ctx.msg('adapter.customDataRuleWriteFailed', {
          name: finalName,
          reason: error instanceof Error ? error.message : String(error),
        }),
      };
    }
    return { ok: true };
  }

  /** 应用前再查一遍白名单（纵深防御：plan 可能来自消费者手工构造/缓存反序列化） */
  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    if (this.id === 'customData' && item.customDataRule !== undefined) {
      return this.applyCustomDataRule(item.customDataRule, ctx);
    }
    const target = item.target;
    const ref = target?.ref;
    if (target === undefined || ref === undefined) return super.applyItem(item, ctx);
    const decoded = splitRootRef(ref);
    if (decoded === null) {
      return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
    }
    if (decoded.root !== 'absolute' && this.facadeOf(ctx.target, decoded.root) === undefined) {
      return { ok: false, message: engineMsg('adapter.pluginDataNoOsHome') };
    }
    const entries = await this.allowedEntries(ctx.target);
    const sources = await this.allSources(ctx.target);
    const area = areaOfPath(entries, decoded.root, decoded.rel);
    const declaredForbidden = area !== null && area.source.id.startsWith('declared:')
      && isForbiddenDshHomeClaim(decoded.root, decoded.rel, dshHomePrefixInOsHome(osHomeDirOf(ctx.target), ctx.target.homeDir));
    if (
      area === null
      || declaredForbidden
      || isExcludedRel(area.area, decoded.rel)
      || !this.includeAllows(area.area, decoded.rel)
      || isUnderCacheHole(decoded.root, decoded.rel, cacheHolesOf(sources))
      // AU-8：与 analyzeImport 同口径的纵深防御 —— dshHome 根的保留内部路径（sessions/ 等）
      // 由 DSH 自己维护，即便有人手工构造 plan 也不许经本分区写回。
      || (decoded.root === 'dshHome' && isReservedInternalRel(normalizePath(decoded.rel)))
      || this.isSensitiveRef(decoded.rel)
    ) {
      return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
    }
    let facade: FileSystemFacade | undefined;
    let writeRel = decoded.rel;
    let osHomeDir: string | undefined;
    if (decoded.root === 'absolute') {
      const innerRel = decoded.rel === area.area.relPath ? '' : decoded.rel.slice(area.area.relPath.length + 1);
      const absFile = this.facadeForAbsoluteFile(ctx.target, area.area, innerRel);
      if (absFile === null) {
        return { ok: false, message: engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel }) };
      }
      if (this.absoluteAreaSafetyError(absFile.areaRootAbs, osHomeDirOf(ctx.target), innerRel) !== null) {
        return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
      }
      facade = absFile.facade;
      writeRel = absFile.fileRel;
      osHomeDir = absFile.facadeRootAbs;
    } else {
      facade = this.facadeOf(ctx.target, decoded.root);
      osHomeDir = decoded.root === 'dshHome' ? ctx.target.homeDir : ctx.target.osHomeDir;
    }
    if (facade === undefined) {
      return { ok: false, message: engineMsg('adapter.pluginDataNoOsHome') };
    }
    // 换门面 + 换回根内相对路径：基类的写入/比对逻辑一字不动。
    // 分区载荷里的 relativePath 是**带根**的包内身份（`@$/` / `//` 前缀），而基类按 ref 在 files 里查表，
    // 所以这里给它一份「只把这一个条目改写成根内相对路径」的临时视图。
    const section = ctx.sections.get(this.id) as FilesSection | undefined;
    const sections = new Map(ctx.sections);
    if (section !== undefined) {
      sections.set(this.id, {
        ...section,
        files: section.files.map((f) => (f.relativePath === ref ? { ...f, relativePath: writeRel } : f)),
      });
    }
    // AU-1：外部大条目的旁路表键是**包内身份**（带根前缀），基类按「根内相对路径」查表 ⇒
    // 这里把这一条重映射过去；否则基类取不到临时文件，会把空的 file.data 写成 0 字节文件
    // 还报 ok:true（>64 MiB 的条目必然命中）。只搬这一个键，其余条目原样保留。
    let externalEntries = ctx.externalEntries;
    const externalEntry = ctx.externalEntries?.get(ref);
    if (ctx.externalEntries !== undefined && externalEntry !== undefined) {
      const remapped = new Map(ctx.externalEntries);
      remapped.delete(ref);
      remapped.set(writeRel, externalEntry);
      externalEntries = remapped;
    }
    const res = await super.applyItem(
      { ...item, target: { ...target, adapter: target.adapter ?? this.id, ref: writeRel } },
      { ...ctx, sections, externalEntries, target: { ...ctx.target, fs: facade, osHomeDir } },
    );
    if (res.ok && area.area.consistency === 'sqlite-wal' && isSqliteDbRel(writeRel)) {
      for (const sidecar of [`${writeRel}-wal`, `${writeRel}-shm`]) {
        try {
          if (await facade.exists(sidecar)) {
            await facade.remove(sidecar);
          }
        } catch {
          // 清理残留 WAL/SHM 碎片失败不阻断已成功写回的主库
        }
      }
    }
    return res;
  }
}

/**
 * 插件自有区域里的「整文件即秘密」补充名单（共享黑名单只覆盖 DSH 自己的形状）。
 *
 * 第三方插件常把私钥 / 访问令牌直接落在数据目录里（`id_rsa`、`token.json`），
 * 它们不属于任何分区的敏感路径清单，但同样绝不能进包 —— 按 basename 判定，防子目录绕过。
 */
const EXTRA_SENSITIVE_BASENAMES: readonly string[] = [
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'token.json', 'tokens.json',
  'credentials.json', '.netrc', '.npmrc', '.pypirc',
];
/** storages/ 顶层枚举的展示上限（超限只截提示里的名字，uncovered 计数仍精确） */
const STORAGES_LISTING_MAX_ENTRIES = 500;

/** 从任意异常里取一个可展示的错误码（errno code 优先，其次 message；绝不吞成空串） */
function codeOf(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' && code !== '' ? code : err.message;
  }
  return String(err);
}
