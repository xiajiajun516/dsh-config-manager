/**
 * pluginData / pluginAssets 分区 adapter（第三方插件数据迁移）。
 *
 * 数据来源 = `src/core/plugin-data-registry.ts` 的来源注册表：内置已取证来源 + 已安装插件在
 * 自己 package.json 里声明的 `dsh.dataDirs`。每个「区域（area）」在备份里是**一个可勾选单元**，
 * 单元 id = 区域的根内相对 POSIX 路径（如 `.dsh-wallpaper-engine/uploads`）——
 * 用户能在导出选择器里逐区域看到「几个文件 / 多大」，也能只带走配置、不带几百 MB 的上传壁纸。
 *
 * 为什么两个分区而不是一个：
 *  - `pluginData` = 配置与轻量状态；`pluginAssets` = 大体积用户数据（上传的壁纸、本地数据库）；
 *  - 「默认不勾选大资产」在既有 UI 选择模型里**只有分区级开关**这一条可靠通道（单元级只有
 *    「默认全选 + 稀疏排除」，没有「默认排除」的概念）—— 拆成两个分区后，「可见但默认不勾选」
 *    就是既有的 `defaultIncluded=false` 语义，不需要动共享选择模型，也不会与导入/市场两处选择语义打架。
 *
 * 两个根（2026-11 起）：区域自带 `root`
 *  - `osHome`（缺省）= 系统主目录（`ctx.homeFs`，如 `~/.dsh-wallpaper-engine/uploads`）；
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

import { isReservedInternalRel, isSensitiveHomeRel, normalizePath } from '../utils/paths.ts';
import { isSensitiveFileName } from '../core/backup-plan.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { errnoCodeOf, isENOENT } from '../utils/guards.ts';
import { EXTERNAL_ENTRY_THRESHOLD } from '../core/bundle-memory.ts';
import { engineMsg } from './messages.ts';
import { listFilesDetailed } from './link-report.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import {
  BUILTIN_PLUGIN_DATA_SOURCES, RESERVED_ROOT_MAX_ENTRIES, areaKey, areaOfPath, areasForSection,
  buildIdentityTable,
  convergeOwners,
  cacheHolesOf, dshHomePrefixInOsHome, encodeRootRef, isDeductedRel, isExcludedByDeclaration,
  isExcludedRel, isUnderCacheHole, isWithinAnyPrefix,
  resolveDeclaredOverlaps, reservedRootSources, splitRootRef,
} from '../core/plugin-data-registry.ts';
import { declaredProfileName, readProfileDependencies, scanDeclaredDataSources } from './plugin-data-declared.ts';
import {
  EMPTY_LEDGER, classifyDrift, diffDeclarations, driftPaths, isEmptyDrift, ledgerKey, parseLedger, recordOf, withPackage,
} from '../core/plugin-data-drift.ts';
import type { DeclaredAreaRecord } from '../core/plugin-data-drift.ts';
import type {
  PluginDataArea, PluginDataDroppedArea, PluginDataRoot, PluginDataSource, PluginDataSection, IdentityRecord,
  IdentityTable, OwnerConvergenceDrop,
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
import type { ListRelPathsScope } from './file-collection.ts';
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
  | 'empty';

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
  'unknown-parent': 'adapter.pluginDataDropReason.unknownParent',
  'parent-cycle': 'adapter.pluginDataDropReason.parentCycle',
  'parent-not-ancestor': 'adapter.pluginDataDropReason.parentNotAncestor',
  'parent-is-cache': 'adapter.pluginDataDropReason.parentIsCache',
  'id-required': 'adapter.pluginDataDropReason.idRequired',
};

/**
 * 默认选择时收窄收集面（issue #163）。
 *
 * 背景：定时备份 / HTTP 默认导出都不点名分区，只按 `defaultIncluded` 过滤；`pluginData`
 * 一个分区里同时住着记忆（`role === 'memory'`）与配置/资产（wallpaper 设置与上传、ds-bot
 * 工作区、storages、`*.runtime` 等）。让整个分区进默认集会把后者一并带走 —— 于是默认路径
 * 只放行记忆类区域，其余仍由用户显式勾选（没带 `defaultSelection: true` 的调用原样全收 ——
 * 用户点名了这个分区，就该拿到完整区域表）。
 */
function narrowByDefaultSelection(
  entries: readonly PluginDataEntry[],
  sectionId: PluginDataSection,
  defaultSelection: boolean,
): readonly PluginDataEntry[] {
  if (sectionId !== 'pluginData' || !defaultSelection) return entries;
  return entries.filter((entry) => entry.area.role === 'memory');
}

/**
 * 单次收集 / 分析调用的作用域：`listRelPaths()` 往里写区域表与告警，`unitIdOf()` 从里面读。
 *
 * 为什么必须是**按调用持有**的对象（审计 P2-7）：这两个钩子一个 async 一个 sync，本来靠
 * 「实例字段 this.active / this.pendingWarnings」在中间传话 —— 同一 adapter 上并发两路
 * （两个 export / preview / collect）时，后起的那路会把前一路的字段覆盖掉，于是前一路的
 * 文件被归到后一路的区域、告警也串到别人头上（unitId 直接由后者决定）。
 * 作用域用 AsyncLocalStorage 绑定到**调用链**上，`unitIdOf` 这个同步钩子因此仍能读到本次调用的那份。
 */
interface CollectScope {
  /** 本轮区域表；undefined = 尚未解析（或本次调用没走到 listRelPaths） */
  entries?: readonly PluginDataEntry[];
  /** 本轮要并入返回值的告警（环境变量覆盖 / 凭据剔除 / 缺 home 门面 / 读不出 / 声明被覆盖） */
  warnings: string[];
  /** 本轮被全来源收敛掉的区域（`P1-2`；开关关着时恒为空） */
  convergenceDrops?: readonly OwnerConvergenceDrop[];
  /** 本轮产出的结构化提示（`P1-12b`）：收集期才拿得到的事实（未授权 / 环境变量覆盖） */
  hints?: DataDirHint[];
  /** 本轮产出的机器可读诊断（`P2-1` / `F1-15`） */
  diagnostics?: ReportDiagnostic[];
}

export interface PluginDataAdapterOptions {
  /** 内置来源（缺省 = BUILTIN_PLUGIN_DATA_SOURCES；测试注入假来源） */
  readonly sources?: readonly PluginDataSource[];
  /** 自述声明缓存 TTL；测试可传 0 关闭缓存 */
  readonly declaredTtlMs?: number;
  /**
   * 环境变量快照（缺省 process.env）。
   *
   * 为什么走构造参数而不是 HostContext：HostContext 上没有 env（它是宿主门面的集合），
   * 而「区域被环境变量搬走」这件事必须在**同一次调用**里可判定、可注入测试值 ——
   * 直接读 process.env 会让单测无法造「被覆盖」的场景（本机若恰好设了该变量，测试还会 flaky）。
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * 父子扣除开关（`V3-D-01`）。**缺省 false = 完全保留旧行为**。
   *
   * 打开后父区域不再重复收录子区域的文件（同一份字节只进一个分区）。缺省关是因为包体积会明显
   * 下降，用户会以为丢数据 —— 先让报告解释「因归属收敛不再重复」，观察无回归再改缺省。
   */
  readonly ownerDeduction?: boolean;
  /**
   * 身份稳定（`V3-A-01`）。**缺省 false = 沿用旧的路径派生单元 id**（回滚方案：旧 `unitIdOf`
   * 并行留一版）。
   *
   * 打开后单元 id 统一走 `DataIdentity`（`id:<pkg>/<areaId>`），没有手写 `id` 的区域换成派生
   * 身份 `id:<pkg>/<派生段>` —— 这是**用户可见的身份变化**，机器上已存的勾选拿着旧串，必须靠
   * `core/selection-model.ts` 的别名映射接回来（`remapSelection`），否则等于替用户清空勾选。
   */
  readonly stableIdentity?: boolean;
  /**
   * 全来源 owner 收敛（`P1-2`）。**缺省 false = 行为与接线前逐字一致**。
   *
   * 打开后同一物理目录只由一条来源认领（内置 > 声明 > absolute），被收敛掉的区域从界面消失
   * —— 数据不丢，但用户会看到插件少了一块，所以默认关，并在报告里点名「先归谁」。
   */
  readonly ownerConvergence?: boolean;
}

export class PluginDataAdapter extends FileCollectionAdapter {
  readonly id: PluginDataSection;
  readonly displayName: string;
  /**
   * 默认包含（#163）：`pluginData` 进默认集 —— 但默认路径只收 `role === 'memory'` 的区域
   * （见 `listRelPaths` 的 `scope.defaultSelection`）；配置/资产仍需用户显式勾选该分区。
   * `pluginAssets` 恒不进默认集（大体积资产，显式勾选才带走）。
   */
  get defaultIncluded(): boolean {
    return this.id === 'pluginData';
  }
  readonly portability = 'deviceSpecific' as const;
  /** home 根（相对路径 = 根内相对路径，与 agentInstructions 同形） */
  readonly baseDir = '';

  private readonly builtin: readonly PluginDataSource[];
  private readonly declaredTtlMs: number;
  private readonly env: Readonly<Record<string, string | undefined>>;
  /** 父子扣除是否生效（缺省 false：保留旧行为一版，见 `PluginDataAdapterOptions.ownerDeduction`） */
  private readonly ownerDeduction: boolean;
  /** 身份稳定是否生效（缺省 false：旧 `unitIdOf` 并行留一版，见 `stableIdentity`） */
  private readonly stableIdentity: boolean;
  /** 全来源 owner 收敛是否生效（缺省 false：见 `ownerConvergence`） */
  private readonly ownerConvergence: boolean;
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
   * 自述声明缓存。**必须带 ctx 键**（homeDir + profile + dshHomeDir）：这台机器装了某插件，
   * 不代表另一台装了 —— 缓存若按实例共享，导入到「没装该插件」的目标机时会拿源机的声明去放行写入，
   * 白名单就变成了「谁先导入谁说了算」。
   */
  private declaredMemo: {
    key: string;
    at: number;
    sources: PluginDataSource[];
    shadowed: {
      name: string;
      path: string;
      root: PluginDataRoot;
      shadowedBy: { sourceId: string; root: PluginDataRoot; relPath: string };
    }[];
  } | undefined;
  /**
   * 预留根的本轮白名单与既收集集（只用于告警判定）：与 `allSources` 同一次调用写入，
   * 不参与任何写入决策 —— 白名单始终现读，缓存只影响「越权目录」这条提示。
   */
  private reservedDeps: readonly string[] | undefined;
  /** 本次扫描的漂移告警（在 declaredSources 里算出，由 collect 合并进导出告警） */
  private driftWarnings: string[] = [];
  /** 本次扫描被忽略的区域声明（逐条点名：包名 + 原始 path + 原因） */
  private declarationWarnings: string[] = [];
  /** 「写了但不生效」的单项（`exclude: ["cache/"]` 这类）：区域仍在，只是那条规则没生效 */
  private patternWarnings: string[] = [];
  /** `P1-11`：`resolve` 读插件配置失败七因告警（回退默认 path 时不再静默） */
  private resolveWarnings: string[] = [];
  /** 因超过展示上限而被省略的声明告警计数（绝不静默截断） */
  private declarationWarningsOverflow = 0;
  private resolveWarningsOverflow = 0;
  /** `P2-1`：声明解析与定位阶段产出的机器码诊断 */
  private declarationDiagnostics: ReportDiagnostic[] = [];
  private positionDiagnostics: ReportDiagnostic[] = [];
  /** 同一批事实的结构化出口（`P1-12b`）：中文串留给 warnings，界面用这份 */
  private patternHints: DataDirHint[] = [];
  /** 本次扫描的声明集合（key = profile|pkg），供 recordLedger 写回 */
  private driftPending: ReadonlyMap<string, { name: string; areas: DeclaredAreaRecord[] }> | undefined;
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
    this.declaredTtlMs = options.declaredTtlMs ?? DECLARED_TTL_MS;
    this.env = options.env ?? process.env;
    this.ownerDeduction = options.ownerDeduction === true;
    this.stableIdentity = options.stableIdentity === true;
    this.ownerConvergence = options.ownerConvergence === true;
  }

  /**
   * 区域对应的门面：osHome = 系统主目录门面；dshHome = 宿主 $DSH_HOME 门面（恒存在）。
   *
   * absolute（`allowOutsideHome` 解析到主目录外）暂时返回 undefined：现有宿主只提供「$DSH_HOME」
   * 与「主目录」两个门面，没有「按任意绝对目录构造、栅栏收敛在该目录内」的工厂。调用方一律走
   * 「门面缺失 ⇒ 明确报码并跳过」，绝不退回 homeFs —— 那会把 `D:/x` 读成 `<主目录>/D:/x`，
   * 读错目录比读不到更糟。
   */
  private facadeOf(ctx: HostContext, root: PluginDataRoot): FileSystemFacade | undefined {
    if (root === 'absolute') return undefined;
    return root === 'dshHome' ? ctx.fs : ctx.homeFs;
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
    return [...this.declarationDiagnostics, ...this.positionDiagnostics, ...(scope.diagnostics ?? [])];
  }

  /**
   * 本轮的结构化提示：声明扫描那份（实例，随扫描结果一起更新）+ 收集期那份（作用域）。
   *
   * 空数组、同一 (kind, plugin, area, field) 只留一条：界面按 kind 分组渲染，重复行只会是噪音。
   */
  private collectHints(scope: CollectScope): DataDirHint[] {
    const all = [...this.patternHints, ...(scope.hints ?? [])];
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

  /** 本分区可收集区域（内置 + 自述声明） */
  private async allowedEntries(ctx: HostContext): Promise<readonly PluginDataEntry[]> {
    const sources = await this.allSources(ctx);
    return areasForSection(sources, this.id, { parentDeduction: this.ownerDeduction });
  }

  private async allSources(ctx: HostContext): Promise<readonly PluginDataSource[]> {
    const declared = await this.declaredSources(ctx);
    const reserved = await this.reservedSources(ctx);
    const all = [...this.builtin, ...declared, ...reserved];
    if (!this.ownerConvergence) return all;
    // `P1-2`：同一物理目录只留一条来源（内置 > 声明 > absolute）。丢弃项挂到**本次调用**的
    // 作用域上，由 listRelPaths 合成一条可解释报告 —— 绝不放实例字段（审计 P2-7 同一条根因）。
    const result = convergeOwners(all);
    const scope = this.scope.getStore();
    if (scope !== undefined && result.drops.length > 0) scope.convergenceDrops = result.drops;
    return result.kept;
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
    this.reservedDeps = deps;
    return reservedRootSources(present);
  }

  /**
   * 预留根的诚实面：「磁盘上有、白名单没有」与「超过读取上限」必须在导出告警里可见，
   * 否则这部分数据既没收进包、也不会出现在任何清单里（审计 AU-3 的形状）。
   */
  private async reservedWarnings(ctx: HostContext): Promise<string[]> {
    const warnings: string[] = [];
    const deps = this.reservedDeps ?? [];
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
  ): Promise<PluginDataSource[]> {
    this.resolveWarnings = [];
    this.resolveWarningsOverflow = 0;
    this.positionDiagnostics = [];
    const cache = new Map<string, ResolveReadResult>();
    const homeAbs = osHomeDirOf(ctx);
    const out: PluginDataSource[] = [];
    for (const source of sources) {
      if (!source.areas.some((a) => a.resolve !== undefined || a.envOverrides !== undefined)) {
        out.push(source);
        continue;
      }
      const pkgName = declaredPackageOf(source) ?? source.id;
      const areas: PluginDataArea[] = [];
      for (const area of source.areas) {
        const envHit = this.envPositionOf(ctx, area);
        const resolve = area.resolve;
        let value: string | null = envHit !== null ? envHit.value : null;
        if (envHit === null && resolve !== undefined) {
          const fromResolve = await this.readResolveValue(ctx, resolve.from, resolve.key, cache);
          if (fromResolve.ok) {
            value = fromResolve.value;
          } else if (this.resolveWarnings.length < MAX_DECLARATION_WARNINGS) {
            const msg = engineMsg('adapter.pluginDataResolveFallback', {
              name: pkgName,
              path: area.relPath,
              from: resolve.from,
              key: resolve.key,
              reason: engineMsg(RESOLVE_FAILURE_REASON_KEYS[fromResolve.reason]),
            });
            this.resolveWarnings.push(msg);
            this.positionDiagnostics.push({
              code: `resolve.${fromResolve.reason}`,
              detail: {
                plugin: pkgName,
                path: area.relPath,
                from: resolve.from,
                key: resolve.key,
                reason: fromResolve.reason,
              },
              message: msg,
            });
          } else {
            this.resolveWarningsOverflow += 1;
          }
        }
        if (value === null) {
          areas.push(area);
          continue;
        }
        const pos = resolveAreaPosition(area, value, homeAbs);
        // F1-01：`not-allowed` / `forbidden` 不是「值不成立」，是「这个位置不被授权」。
        // 旧实现告警后仍按声明里的 `path` 收集 —— 用户看到一条「未授权」却照样带着数据进包，
        // 而那块数据在目标机上会被写到默认位置（源机的另一个目录），恢复结果比不恢复更难解释。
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
          this.patternWarnings.push(msg);
          this.positionDiagnostics.push({
            code: `position.${pos.disposition}`,
            detail: { plugin: pkgName, path: area.relPath, disposition: pos.disposition },
            message: msg,
          });
          // 未授权，已跳过（不是「已拒绝」：我们从没向用户要过这份授权）
          // `P1-12b`：结构化提示 —— 用户要能照着改 `package.json`，所以 field 给完整那一行。
          this.pushHint({
            kind: 'notAuthorized',
            plugin: pkgName,
            area: area.relPath,
            field: 'allowOutsideHome: true',
            target: clipReportValue(value ?? ''),
          });
          continue;
        }
        // `declaredRelPath` 记的是**声明里写的**那个路径：身份锚在它上面，`resolve` 搬家时
        // 身份不跟着变（`V3-A-01`：路径一变勾选就丢，而契约承诺的恰恰相反）。
        areas.push(pos.root === area.root && pos.relPath === area.relPath
          ? area
          : {
            ...area,
            root: pos.root,
            relPath: pos.relPath,
            declaredRelPath: area.declaredRelPath ?? area.relPath,
          });
      }
      out.push({ ...source, areas });
    }
    return out;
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
    const rel = from.startsWith('~/') ? from.slice(2) : from;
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
    if (typeof raw !== 'string') return fail('empty');
    const value = raw.trim();
    if (value === '') return fail('empty');
    const okRes: ResolveReadResult = { ok: true, value };
    cache.set(memo, okRes);
    return okRes;
  }

  private async declaredSources(ctx: HostContext): Promise<PluginDataSource[]> {
    const now = Date.now();
    const memoKey = ctx.homeDir + '|' + declaredProfileName(ctx.profile);
    if (
      this.declaredMemo !== undefined
      && this.declaredMemo.key === memoKey
      && now - this.declaredMemo.at < this.declaredTtlMs
    ) {
      return this.declaredMemo.sources;
    }
    const {
      sources: scanned, dropped, warnings: patterns, warningsOverflow: scanWarningsOverflow, areasTruncated,
    } = await scanDeclaredDataSources(ctx);
    const declDiagnostics: ReportDiagnostic[] = [];
    // 非法 include/exclude/env/枚举/未知键逐条点名（审计 B-1 + P1-10）：区域照常收集，但那条规则或字段不会生效
    this.patternWarnings = patterns.slice(0, MAX_DECLARATION_WARNINGS).map((w) => {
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
    this.patternHints = patterns.slice(0, MAX_DECLARATION_WARNINGS).map((w) => ({
      kind: 'droppedRule' as const,
      plugin: w.packageName,
      area: w.path,
      field: w.field === 'unknownKey' ? clipReportValue(w.value) : w.field,
      value: clipReportValue(w.value),
    }));
    // 坏声明逐条点名（审计 A4）：只丢那一条区域，同一声明的其它区域照旧收集 ——
    // 静默丢掉等于让用户以为「这个插件没有数据」，而它其实有一半数据在包外
    this.declarationWarnings = dropped.slice(0, MAX_DECLARATION_WARNINGS).map((d) => {
      const msg = engineMsg(
        'adapter.pluginDataDeclarationDropped',
        { name: d.packageName, path: d.path, reason: engineMsg(DROP_REASON_KEYS[d.reason]) },
      );
      declDiagnostics.push({
        code: `declaration.${d.reason}`,
        detail: { plugin: d.packageName, path: clipReportValue(d.path), reason: d.reason },
        message: msg,
      });
      return msg;
    });
    if (areasTruncated > 0) {
      const capMsg = engineMsg('adapter.pluginDataAreaCapExceeded', {
        perPkg: String(MAX_DECLARED_AREAS_PER_PACKAGE),
        totalCap: String(MAX_TOTAL_DECLARED_AREAS),
        truncated: String(areasTruncated),
      });
      this.declarationWarnings.push(capMsg);
      declDiagnostics.push({
        code: 'declaration.area-cap-exceeded',
        detail: {
          truncated: areasTruncated,
          perPkgCap: MAX_DECLARED_AREAS_PER_PACKAGE,
          totalCap: MAX_TOTAL_DECLARED_AREAS,
        },
        message: capMsg,
      });
    }
    this.declarationDiagnostics = declDiagnostics;
    this.declarationWarningsOverflow =
      scanWarningsOverflow
      + Math.max(0, patterns.length - MAX_DECLARATION_WARNINGS)
      + Math.max(0, dropped.length - MAX_DECLARATION_WARNINGS);
    // 自己的声明不参与第三方数据收集：`plugin-data/dsh-config-manager/` 是本插件的台账目录，
    // 把它收进自己的包只会让每次导出都多带一份「上一轮导出的历史」
    const externalRaw = scanned.filter((s) => !s.packages.some((name) => isReservedSelfPackage(name)));
    // `resolve` 指向的位置先读出来，再参与覆盖/阴影判定（理由见 applyResolve 的注释）
    const external = await this.applyPosition(ctx, externalRaw);
    const prefix = dshHomePrefixInOsHome(osHomeDirOf(ctx), ctx.homeDir);
    const resolved = resolveDeclaredOverlaps(this.builtin, external, prefix);
    this.declaredMemo = {
      key: memoKey,
      at: now,
      sources: resolved.kept,
      shadowed: resolved.shadowed.map((s) => ({
        name: s.pkg,
        path: s.path,
        root: s.root,
        shadowedBy: s.shadowedBy,
      })),
    };
    await this.refreshDrift(ctx, external);
    return resolved.kept;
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
  ): Promise<void> {
    this.driftWarnings = [];
    const pending = new Map<string, { name: string; areas: DeclaredAreaRecord[] }>();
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
      this.driftWarnings.push(engineMsg('adapter.pluginDataDeclaredDrift', {
        name: pkg,
        detail: parts.join(' / '),
        sample: driftPaths(drift, MAX_LISTED_PATHS).join(', '),
      }));
    }
    // P1-9 卸载可见：台账里有、本轮声明清单里已消失 ⇒ 借助四分类判断「原数据仍在磁盘上」
    const profilePrefix = profile + '|';
    for (const [key, entry] of Object.entries(ledger.packages)) {
      if (!key.startsWith(profilePrefix) || seenKeys.has(key) || entry.areas.length === 0) continue;
      const cls = classifyDrift(entry.areas, []);
      if (cls.unclaimed.length === 0) continue;
      const pkg = key.slice(profilePrefix.length);
      const listed = cls.unclaimed.slice(0, MAX_LISTED_PATHS).map((a) => a.relPath);
      const sample = cls.unclaimed.length > MAX_LISTED_PATHS
        ? [...listed, '+' + String(cls.unclaimed.length - MAX_LISTED_PATHS)].join(', ')
        : listed.join(', ');
      this.driftWarnings.push(engineMsg('adapter.pluginDataDriftUnclaimed', {
        name: pkg,
        count: String(cls.unclaimed.length),
        sample,
      }));
    }
    this.driftPending = pending;
  }

  /** 把本次声明写回台账（best-effort：写失败只影响下一次的「上次声明」，不影响本次收集） */
  private async recordLedger(ctx: HostContext): Promise<void> {
    const pending = this.driftPending;
    if (pending === undefined || pending.size === 0) return;
    let ledger = EMPTY_LEDGER;
    try {
      const bytes = await ctx.fs.readFile(DECLARATION_LEDGER_REL);
      ledger = parseLedger(JSON.parse(new TextDecoder().decode(bytes)) as unknown);
    } catch {
      ledger = EMPTY_LEDGER;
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
   * 判定口径：变量**存在且解析结果与默认位置不同**才算覆盖 —— 仅仅 `DSH_WE_DATA_DIR=~/.dsh-wallpaper-engine`
   * 这种「设成同一个值」的写法不该让区域凭空消失（那会让用户以为「没有数据」）。
   * 解析只做 `~` 展开与分隔符归一（不做 realpath：不读盘、不猜）。
   */
  private envPositionOf(ctx: HostContext, area: PluginDataArea): { name: string; value: string } | null {
    for (const name of area.envOverrides ?? []) {
      const raw = this.env[name];
      if (raw === undefined || raw.trim() === '') continue;
      const value = raw.trim();
      const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '');
      // 默认位置以该区域的根为基准：osHome = 系统主目录，dshHome = $DSH_HOME，absolute = 路径自身
      const base = area.root === 'absolute'
        ? ''
        : (area.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx)).replace(/\\/g, '/').replace(/\/+$/, '');
      const expanded = normalized.startsWith('~/') ? base + normalized.slice(1) : normalized;
      const defaultAbs = base === '' ? area.relPath : base + '/' + area.relPath;
      // 值等于默认位置 = 作者写了个同值变量，不算「改了位置」，按没设处理
      if (expanded !== defaultAbs) return { name, value };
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
  protected override async listRelPaths(ctx: HostContext, listScope?: ListRelPathsScope): Promise<RecursiveListing> {
    // 作用域按调用持有（审计 P2-7）：没人包住本次调用时（直接调 listRelPaths 的测试）退化成丢弃用的空壳，
    // 绝不写回实例字段 —— 那正是并发串台的根因。
    const scope: CollectScope = this.scope.getStore() ?? { warnings: [] };
    // #163：默认选择（`defaultSelection === true`）时只收记忆类区域；其余调用（用户点名该分区）原样。
    const entries = narrowByDefaultSelection(
      await this.allowedEntries(ctx),
      this.id,
      listScope?.defaultSelection === true,
    );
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
     * 「这块已经归子区域了」。开关关着时也要数出来（文件本轮仍按旧行为收录），否则用户既看不到
     * 包体积变化也看不到解释。
     */
    let ownerConverged = 0;
    const seen = new Set<string>();
    const pushUnique = (ref: string): void => {
      if (seen.has(ref)) { overlapSkipped += 1; return; }
      seen.add(ref);
      paths.push(ref);
    };
    let unreadableAreas = 0;
    for (const w of await this.reservedWarnings(ctx)) warnings.push(w);
    for (const w of await this.storagesWarnings(ctx)) warnings.push(w);
    for (const w of this.driftWarnings) warnings.push(w);
    for (const w of this.declarationWarnings) warnings.push(w);
    for (const w of this.patternWarnings) warnings.push(w);
    for (const w of this.resolveWarnings) warnings.push(w);
    const unreadableSample: string[] = [];
    const shadowedAll = this.declaredMemo?.shadowed ?? [];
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
      this.declarationWarningsOverflow
      + this.resolveWarningsOverflow
      + Math.max(0, shadowedAll.length - shadowedShown.length);
    if (omittedDeclWarnings > 0) {
      const shownDeclWarnings =
        this.declarationWarnings.length
        + this.patternWarnings.length
        + this.resolveWarnings.length
        + shadowedShown.length;
      const total = shownDeclWarnings + omittedDeclWarnings;
      const msg = engineMsg('adapter.pluginDataWarningsTruncated', {
        omitted: String(omittedDeclWarnings),
        total: String(total),
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'declaration.warnings-truncated',
        detail: { omitted: omittedDeclWarnings, total },
        message: msg,
      });
    }
    for (const entry of entries) {
      const { area } = entry;
      const facade = this.facadeOf(ctx, area.root);
      if (facade === undefined) {
        if (area.root === 'absolute') {
          // 主目录外的区域：宿主没有对应通道，逐条点名（不是「同一个全局缺失」，不能只报一次）
          warnings.push(engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: area.relPath }));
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
      // 自述声明来源的 env 已经在 applyPosition 里变成「位置」了；只剩内置来源仍走
      // 「发现被覆盖就跳过」—— 内置区域是已取证来源，跳过比按未知路径收集更保守。
      if (!entry.source.id.startsWith('declared:')) {
        const env = this.envPositionOf(ctx, area);
        if (env !== null) {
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
      // 这条区域本次真正收进了几个文件：required 的判据是「声明了却一个都没收到」
      let areaPushed = 0;
      if (await this.isRegularFile(facade, rel)) {
        if (this.isSensitiveRef(rel)) {
          sensitiveSkipped += 1;
          if (sensitiveSample === '') sensitiveSample = rel;
          continue;
        }
        // 文件本身就是区域根：`include` 描述的是「目录里的哪些子路径」，对单文件没有意义 ⇒ 不参与过滤
        const ref = encodeRootRef(area.root, rel);
        if (ref !== null) { pushUnique(ref); areaPushed += 1; }
        continue;
      }
      let sub: RecursiveListing;
      try {
        sub = await listFilesDetailed(facade, rel);
      } catch (err) {
        // 区域目录存在但读不出：**不得静默当空**（那会让「清单完整」变成假象）
        unreadableAreas += 1;
        if (unreadableSample.length < MAX_LISTED_PATHS) {
          unreadableSample.push(rel);
          warnings.push(engineMsg('adapter.pluginDataListingUnavailable', { path: rel, code: codeOf(err) }));
        }
        continue;
      }
      listing.skippedLinks.push(...sub.skippedLinks);
      listing.skippedDepDirs.push(...sub.skippedDepDirs);
      listing.unreadableDirs.push(...sub.unreadableDirs);
      listing.followedLinks += sub.followedLinks;
      for (const p of sub.paths) {
        // 归属收敛计数必须在 `isExcludedRel` 之前：扣除生效时这些路径正是被它排除的，开关关着时
        // 它们照旧被收录 —— 两种模式都要把「本该归子区域」的文件数报出来。
        if (isDeductedRel(area, p) && !isExcludedByDeclaration(area, p)) ownerConverged += 1;
        if (isExcludedRel(area, p)) continue;
        // `include` 是**区域相对**白名单，而 p 是 home 相对：先把区域前缀剥掉再比
        // （不剥会让 `include: ['sub']` 永远命中不了，整片区域静默变空）
        const inner = p === rel ? '' : p.startsWith(rel + '/') ? p.slice(rel.length + 1) : p;
        if (!isWithinAnyPrefix(inner, area.includeRel ?? [])) continue;
        if (isUnderCacheHole(area.root, p, holes)) continue;
        if (this.isSensitiveRef(p)) {
          sensitiveSkipped += 1;
          if (sensitiveSample === '') sensitiveSample = p;
          continue;
        }
        const ref = encodeRootRef(area.root, p);
        if (ref !== null) { pushUnique(ref); areaPushed += 1; }
      }
      // required：声明方说「这块数据必须有」，目标机器上却一个文件都没有 —— 必须让用户看见，
      // 否则「文件丢了」和「本来就没配」在报告里长得一模一样。
      if (area.required === true && areaPushed === 0) {
        warnings.push(engineMsg('adapter.pluginDataRequiredMissing', { name: area.label ?? rel }));
      }
    }
    // 同一份文件只能进包一次：同一条区域里撞名时，包内重名条目会让读侧直接拒收
    // （zip.ts 的 duplicateEntryName），备份通道会静默自毁 —— 这里先收口并留痕。
    if (overlapSkipped > 0) {
      warnings.push(engineMsg('adapter.pluginDataAreaOverlap', { count: String(overlapSkipped) }));
    }
    // 归属收敛（父子扣除）单独一条，且**按开关真值分流**：开关关着时文件确实还在重复收录，
    // 复用「只保留了一份」那句就是假话（与 P0-5 旧文案同一类问题）。
    if (ownerConverged > 0) {
      warnings.push(engineMsg(
        this.ownerDeduction
          ? 'adapter.pluginDataOwnerConverged'
          : 'adapter.pluginDataOwnerConvergeable',
        { count: String(ownerConverged) },
      ));
    }
    // `P1-2` 全来源收敛：丢弃项必须点名「先归谁」，否则用户只会看到一块数据凭空消失。
    const drops = this.scope.getStore()?.convergenceDrops ?? [];
    const firstDrop = drops[0];
    if (firstDrop !== undefined) {
      warnings.push(engineMsg('adapter.pluginDataOwnerConvergedSources', {
        count: String(drops.length),
        claimedBy: firstDrop.claimedBy,
      }));
    }
    if (sensitiveSkipped > 0) {
      warnings.push(engineMsg('adapter.pluginDataSensitiveSkipped', {
        count: String(sensitiveSkipped), sample: sensitiveSample,
      }));
    }
    listing.paths = paths;
    scope.warnings = warnings;
    // 台账写回放在收集末尾：只有这次真的走完了收集，才把「本次声明」记成下一次的「上次声明」
    await this.recordLedger(ctx);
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
      ?? areasForSection(this.builtin, this.id, { parentDeduction: this.ownerDeduction });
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
   * `P1-3` 写入侧：把本轮区域表摊成包内清单。
   *
   * 只写身份与位置，**不含内容**；`relPath` 是导出时的物理位置，`identity` 才是跨机器认得出的那串。
   */
  private buildAreaManifest(entries: readonly PluginDataEntry[]): ManifestArea[] {
    const table = this.identityTableFor(entries);
    const out: ManifestArea[] = [];
    for (const record of table.records) {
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
    const facade = this.facadeOf(ctx, decoded.root);
    if (facade === undefined) {
      throw new Error(decoded.root === 'absolute'
        ? engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel })
        : engineMsg('adapter.pluginDataNoOsHome'));
    }
    return super.readMember({ ...ctx, fs: facade }, decoded.rel, mode, statTimes);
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
    if (scope.entries !== undefined) this.areasOf.set(merged, this.buildAreaManifest(scope.entries));
    return merged;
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
    if (scope.entries !== undefined) this.areasOf.set(section, this.buildAreaManifest(scope.entries));
    return { ...out, section };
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
    if (entries === undefined) return super.listUnits(section);
    return this.scope.run({ entries, warnings: [] }, () => super.listUnits(section));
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
    ctx: HostContext,
    root: PluginDataRoot,
    rel: string,
    memo: Map<string, string | null>,
  ): Promise<string | null> {
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if (dir === '') return null;
    const key = root + '|' + dir;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    const facade = this.facadeOf(ctx, root);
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
    const entries = await this.allowedEntries(target);
    const sources = await this.allSources(target);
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
        const facade = this.facadeOf(target, decoded.root);
        // 旧宿主没有系统 home 门面：osHome 目标一律拒绝并说明（dshHome 走 ctx.fs，不受影响）
        if (facade === undefined) {
          out.push(fail(decoded.root === 'absolute'
            ? engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel })
            : engineMsg('adapter.pluginDataNoOsHome')));
          continue;
        }
        const area = areaOfPath(entries, decoded.root, decoded.rel);
        if (
          area === null
          || isExcludedRel(area.area, decoded.rel)
          || !this.includeAllows(area.area, decoded.rel)
          || isUnderCacheHole(decoded.root, decoded.rel, holes)
          || this.isSensitiveRef(decoded.rel)
          || (decoded.root === 'dshHome' && isReservedInternalRel(normalizePath(decoded.rel)))
        ) {
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        // 三格决策的第一格：目标目录存在但读不出 → 该项 Skip（其余照写）
        const unreadable = await this.targetUnreadable(target, decoded.root, decoded.rel, memo);
        if (unreadable !== null) {
          out.push({
            id, unitId, kind: 'Skip', adapter: this.id,
            description: engineMsg('adapter.pluginDataTargetUnreadable', { path: ref, code: unreadable }),
            severity: 'warning',
            // 带 target：Skip 永不写目标（planItemWritesTarget 对 Skip 恒 false），但缺口视图要靠
            // target.ref 才能把这条「目录读不出、没写」变成可点击的 importGaps 行。
            target: { adapter: this.id, ref },
          });
          continue;
        }
        const verdict = await this.decide(facade, decoded.rel, ref, file.contentHash, ctx);
        out.push({
          id, unitId, kind: verdict.kind, adapter: this.id,
          description: verdict.description,
          severity: verdict.kind === 'Error' ? 'error' : verdict.kind === 'Conflict' ? 'warning' : 'info',
          ...(verdict.kind === 'Skip' ? {} : { target: { adapter: this.id, ref } }),
        });
      }
      return out;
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

  /** 应用前再查一遍白名单（纵深防御：plan 可能来自消费者手工构造/缓存反序列化） */
  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const target = item.target;
    const ref = target?.ref;
    if (target === undefined || ref === undefined) return super.applyItem(item, ctx);
    const decoded = splitRootRef(ref);
    if (decoded === null) {
      return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
    }
    const facade = this.facadeOf(ctx.target, decoded.root);
    if (facade === undefined) {
      return {
        ok: false,
        message: decoded.root === 'absolute'
          ? engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel })
          : engineMsg('adapter.pluginDataNoOsHome'),
      };
    }
    const entries = await this.allowedEntries(ctx.target);
    const sources = await this.allSources(ctx.target);
    const area = areaOfPath(entries, decoded.root, decoded.rel);
    if (
      area === null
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
    // 换门面 + 换回根内相对路径：基类的写入/比对逻辑一字不动。
    // 分区载荷里的 relativePath 是**带根**的包内身份（`@$/` 前缀），而基类按 ref 在 files 里查表，
    // 所以这里给它一份「只把这一个条目改写成根内相对路径」的临时视图。
    const section = ctx.sections.get(this.id) as FilesSection | undefined;
    const sections = new Map(ctx.sections);
    if (section !== undefined) {
      sections.set(this.id, {
        ...section,
        files: section.files.map((f) => (f.relativePath === ref ? { ...f, relativePath: decoded.rel } : f)),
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
      remapped.set(decoded.rel, externalEntry);
      externalEntries = remapped;
    }
    // 基类的大条目复制走 `osHomeDir`（它不看门面）：dshHome 根的条目必须把该根指回 $DSH_HOME，
    // 否则会复制到系统 home 下的同名路径。
    const osHomeDir = decoded.root === 'dshHome' ? ctx.target.homeDir : ctx.target.osHomeDir;
    return super.applyItem(
      { ...item, target: { ...target, adapter: target.adapter ?? this.id, ref: decoded.rel } },
      { ...ctx, sections, externalEntries, target: { ...ctx.target, fs: facade, osHomeDir } },
    );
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
