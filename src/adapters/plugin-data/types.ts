import { CUSTOM_DATA_RULES_FILE } from '../../core/custom-data-rules.ts';
import type {
  NonParentOverlapConflict, PluginDataArea, PluginDataDroppedArea, PluginDataRoot, PluginDataSource,
} from '../../core/plugin-data-registry.ts';
import type { ManifestArea } from '../../schema/types.ts';
import type { DeclaredAreaRecord } from '../../core/plugin-data-drift.ts';
import type { DataDirHint, HostContext, ReportDiagnostic } from '../../core/types.ts';

export const CUSTOM_DATA_RULE_FILE_TARGET = `@$/dsh-config-manager/${CUSTOM_DATA_RULES_FILE}`;
export const DECLARED_TTL_MS = 5_000;
export const DECLARATION_LEDGER_REL = 'plugin-data/dsh-config-manager/declarations.json';
export const STORAGES_LISTING_MAX_ENTRIES = 500;
export const MAX_DECLARATION_WARNINGS = 20;
export const MAX_LISTED_PATHS = 2000;

export const EXTRA_SENSITIVE_BASENAMES: readonly string[] = [
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'token.json', 'tokens.json',
  'credentials.json', '.netrc', '.npmrc', '.pypirc',
];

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
  | 'invalid-value'
  | 'ambiguous-namespace';

export type ResolveReadResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: ResolveReadFailureReason };

export const RESOLVE_FAILURE_REASON_KEYS: Readonly<Record<ResolveReadFailureReason, string>> = {
  missing: 'adapter.pluginDataResolveFail.missing',
  unreadable: 'adapter.pluginDataResolveFail.unreadable',
  'too-large': 'adapter.pluginDataResolveFail.tooLarge',
  'not-regular': 'adapter.pluginDataResolveFail.notRegular',
  'bad-json': 'adapter.pluginDataResolveFail.badJson',
  'key-absent': 'adapter.pluginDataResolveFail.keyAbsent',
  empty: 'adapter.pluginDataResolveFail.empty',
  'unsafe-path': 'adapter.pluginDataResolveFail.unsafePath',
  'invalid-value': 'adapter.pluginDataResolveFail.invalidValue',
  'ambiguous-namespace': 'adapter.pluginDataResolveFail.ambiguousNamespace',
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

export const DROP_REASON_KEYS: Readonly<Record<PluginDataDroppedArea['reason'], string>> = {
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
export interface DeclaredScanSnapshot {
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

export interface CollectScope {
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
