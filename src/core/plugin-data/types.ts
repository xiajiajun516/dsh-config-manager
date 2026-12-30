import type { SectionId } from '../../schema/types.ts';

/**
 * `dsh.dataDirs` 当前协议版本（与 DSH 软件版本解耦；未声明时默认按 1 解释）。
 *
 * 历史：
 *  - 1：原始协议（`path` 只相对 OS 主目录）；
 *  - 2：新增 `root: "osHome" | "dshHome"`（缺省随父/顶层 osHome），v2 的 env/resolve 结果按物理包含归类；
 *  - 3：新增 `resolve.fromSetting`（宿主代理读取插件 settings 键）与 `consistency: "default" | "sqlite-wal"`。
 */
export const DATA_DIRS_PROTOCOL_VERSION = 3;

/** 当前运行时/离线校验器仍接受的协议版本（旧声明无需改写）。 */
export const SUPPORTED_DATA_DIRS_VERSIONS: readonly number[] = Object.freeze([1, 2, 3]);

/** `dsh.dataDirsVersion` 是否受当前实现支持（非整数、字符串一律不支持）。 */
export function isSupportedDataDirsVersion(version: unknown): version is 1 | 2 | 3 {
  return version === 1 || version === 2 || version === 3;
}

/** 统一机器可读诊断结构（跨运行时、离线校验器与 `dcm doctor` 同口径）。 */
export interface DataDirDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly packageName?: string;
  readonly areaId?: string;
  readonly field?: string;
  readonly message: string;
}

/** 插件数据分区（pluginData / pluginAssets；customData 复用同一套区域协议与适配器） */
export type PluginDataSection = Extract<SectionId, 'pluginData' | 'pluginAssets' | 'customData'>;

/**
 * 区域角色 —— 决定它进哪个分区（与冻结的 `dsh.dataDirs` v1 契约三角色一致）：
 *  - config：配置与轻量状态（进 pluginData，用户显式勾选该分区或具体区域时带走）；
 *  - assets：大体积用户数据（上传的壁纸、本地数据库；进 pluginAssets）；
 *  - cache：可再生产物，两个分区都不进，只出现在报告里。
 */
export type PluginDataRole = 'config' | 'assets' | 'cache';

/** 是否随包带走（与 role 正交：cache 也能选 take，config 也能选 skip） */
export type PluginDataBackup = 'take' | 'skip';

/**
 * `resolve`：让 DSH 去读插件自己的配置文件，用里面某个键的值决定目录位置。
 *
 * `from` 相对**主目录**（与 `path` 同一基准），允许 `~` 开头 —— 配置文件通常在区域**之外**
 * （常见是父目录里的 `config.json`），所以不能按「相对本区域的根」解释，否则会解析成
 * `<区域>/<配置文件的 home 相对路径>` 这种一定读不到的位置。
 * 与 `path` 的差别：`path` 里写 `~` 判非法，`from` 只允许 `~` 作为首段（`~/.x/config.json`）。
 *
 * 内核只保存声明、**不读文件**：读盘、大小上限、普通文件判定与失败回退都在适配器里做，
 * registry 保持纯函数（同一条声明在任何机器上解析出的结构相同）。
 */
export type PluginDataConsistency = 'default' | 'sqlite-wal';

export type PluginDataResolve =
  | {
      /** 配置文件路径，相对主目录；允许 `~/` 开头 */
      readonly from: string;
      /** 配置文件里的顶层键名（不解析嵌套键） */
      readonly key: string;
    }
  | {
      /** 宿主 settings.yaml 中当前插件命名空间下的设置键（v3 新增，与 from/key 互斥） */
      readonly fromSetting: string;
    };

/**
 * 区域所在的根：
 *  - osHome：系统主目录（HostContext.osHomeDir / homeFs，现有内置来源都在这里）；
 *  - dshHome：$DSH_HOME（ctx.fs 已 confinement 在此）。
 *
 * 必须显式声明、不给缺省值：同一个 relPath 在两个根下是两个完全不同的物理目录
 * （`~/.dsh/bot` 与 `$DSH_HOME/bot`），缺省会让身份与最长前缀匹配同时串根。
 */
/**
 * 区域落在哪一套根上。
 *
 * `absolute` 只由声明产生（`allowOutsideHome: true` 且 `env`/`resolve` 解析出主目录外的绝对
 * 路径），内置来源永远是前两种。它的 `relPath` 存的是**规范化的绝对路径**（盘符形态 `D:/x`、
 * POSIX 形态 `home/other/x` 不带前导 `/`），只由 `normalizeAbsolutePath` 校验 —— 与 home 相对
 * 路径基准不同，混用会算出两个身份，所以一律经 root 分支处理，不做隐式回退。
 */
export type PluginDataRoot = 'osHome' | 'dshHome' | 'absolute';

/** 取证强度（字段必填：未取证的来源不可能被悄悄列出来） */
export type PluginDataEvidence =
  /** 本机实测：目录确实存在，且据此实现 */
  | 'measured'
  /** 有可复现取证方式：夹具 + 单测端到端跑同一份布局 */
  | 'fixture'
  /** 只有插件自己的文档（README 明示的位置/环境变量） */
  | 'documented';

/** 一个数据区域：home 相对 POSIX 路径（文件或目录同形，按磁盘实际形态判定） */
export interface PluginDataArea {
  /** 本区域相对哪个 home 根（必填；同名路径在两个根下是两个区域） */
  readonly root: PluginDataRoot;
  readonly relPath: string;
  readonly role: PluginDataRole;
  /**
   * 声明方给的**显示名**（如「壁纸设置」「用户上传」）。只影响界面文案，绝不进单元 id、
   * 不参与冲突判定、不落进包 —— 身份永远只有 `root + relPath`。
   */
  /** 界面语言可切换：内置来源给字典键（adapter 侧解析成当前语言），绝不把中文写进内核。 */
  readonly labelKey?: string;
  /** 声明方给的显示名（package.json 里的字面量或按语言键映射的多语言对象，如 `{ zh, en }`）。 */
  readonly label?: PluginDataAreaLabel;
  /**
   * 最终身份（进单元 id）：作者手写的 `id`，或由父派生的 `<父身份>/<相对段>`。
   *
   * 手写时形状 `[a-z0-9][a-z0-9._-]{0,39}`、同一来源内唯一；派生值**可以含 `/`**，
   * 因此不要拿它过 `normalizeAreaId`。既没手写、也没有父 ⇒ 回退到 `root + relPath`（改名即换身份）。
   * 只用于界面与勾选，**绝不进包、不参与冲突判定**。
   */
  readonly areaId?: string;
  /** 作者手写的 id（`areaId` 可能是派生值；唯一性与报告只认这个）。 */
  readonly declaredId?: string;
  /** 父区域在同一 `source.areas` 数组中的下标（前序展开恒满足 `parentIndex < index`）；本区域的 `relPath` 已按父相对解析成完整路径。 */
  readonly parentIndex?: number;
  /** 当存在 `parentIndex` 时保留声明里的相对子段，便于父区域被 `env`/`resolve` 搬移后重新推导子路径。 */
  readonly parentRelPath?: string;
  /** 让 DSH 读插件自己的配置决定实际位置；解析失败退回 `relPath`。 */
  readonly resolve?: PluginDataResolve;
  /** 导出期快照一致性策略（v3 新增，缺省 default；sqlite-wal 对 SQLite 库做在线一致快照）。 */
  readonly consistency?: PluginDataConsistency;
  /**
   * 允许 `resolve`/`env` 把位置解析到主目录之外（只认严格 `true`；必须同时有最终身份）。
   *
   * 用途是「数据确实在另一个盘」（媒体库、外置盘）。没写它时主目录外的解析结果被丢弃 ——
   * 一条写错的声明不该让备份去读 `C:/Windows` 或别人的主目录。
   */
  readonly allowOutsideHome?: boolean;
  /**
   * 是否随包带走（与 `role` 正交）：
   *  - take：收录（缺省；`role === 'cache'` 时缺省 skip）；
   *  - skip：不收录，但保留声明 —— 与 exclude 的区别是它描述「整块数据的性质」而不是子路径。
   */
  readonly backup?: PluginDataBackup;
  /** 只收这些**区域相对**子路径（POSIX 前缀）；缺省整棵。用于「一个大目录里只有一两个子目录要带」。 */
  readonly includeRel?: readonly string[];
  /** 声明方要求「必须有」：目标不存在时给出告警，而不是静默略过。 */
  readonly required?: boolean;
  /**
   * 会整体搬走本区域的环境变量名（任一存在即跳过本区域并报码）。
   *
   * 必须把「祖先区域的环境变量」也列进来：父区域的环境变量搬走的是整个目录时，只列子区域
   * 自己的变量会让子区域在数据目录已被搬走时仍被当成「默认位置」去读（读到空目录）。
   */
  readonly envOverrides?: readonly string[];
  /** 仅目录区域：永不收集的**区域相对**子路径（POSIX 前缀），如 cache / bin */
  readonly excludeRel?: readonly string[];
  /**
   * 由**父区域自动追加**的扣除项（区域相对；v1 固定协议语义，不可关闭）。
   *
   * 与 `excludeRel` 分开记：`excludeRel` 只放作者写的东西（声明台账比对读它，掺进派生值会被
   * 当成「声明变了」），`deductedRel` 放「这块已经归子区域了」。
   */
  readonly deductedRel?: readonly string[];
  /**
   * 声明里写的原始路径（只在 `resolve` 把位置搬到别处时才有值）。
   *
   * 数据身份必须锚在**声明**上，不能锚在 `relPath` 上：`resolve` 每轮按插件自己的配置重解析，
   * 路径一变 `relPath` 就变，身份跟着变 ⇒ 用户勾选丢失（`V3-A-01` 的根）。所以派生身份读这个。
   */
  readonly declaredRelPath?: string;
}

/** 一个第三方插件来源 */
export interface PluginDataSource {
  /** 稳定机器 id（进单元 id 与报告；不随文案变化） */
  readonly id: string;
  /** 该来源对应的 npm 包名（自述声明的去重键） */
  readonly packages: readonly string[];
  readonly evidence: PluginDataEvidence;
  readonly areas: readonly PluginDataArea[];
  /**
   * 可选的展示分组名：导出 / 备份 / 同步选择器按它把单元归到同一组。
   * 目前仅用户自定义数据规则使用（规则名）；不进单元身份、不进包。
   */
  readonly groupLabel?: string;
  /**
   * 来源的协议版本（仅自述声明来源会带）。
   *
   * 省略 = v1 语义：env/resolve 解析结果永远按 OS 主目录归类；2/3（v2 及以上）= 按物理包含归
   * `dshHome` / `osHome` / `absolute`。由 `dataDirsVersion` 无损透传；只影响
   * `resolveAreaPosition` 的调用口径，不进包。
   */
  readonly protocolVersion?: 1 | 2 | 3;
}

/**
 * 内置来源 —— 只放已取证的。
 *
 * 收录口径（2026-10-14 调研：按 GitHub star + npm 周下载量排序后逐一核对）：
 *  - 有自有数据目录（不在 DSH 三个核心存储里，也不在 profile 树里）；
 *  - 目录里不含凭据（~/.commandcode/auth.json、~/.dsh/agy-accounts 这类命中即整来源不收录 ——
 *    文件类分区的内容不进 SecretScanner 的剥离路径，带出去就是明文）；
 *  - 位置由插件自己的 README 明示，或本机实测。
 *
 * 未收录但确实有数据目录的插件（如实登记，避免「没列出来 = 不存在」的误读）：
 *  - dsh-better-sidebar（4175 star）：状态全在 DSH settings/storages，已被既有分区覆盖；
 *  - @mars-sea/dsh-commandcode-provider（389 star）：~/.commandcode/ 含 auth.json（凭据）；
 *  - dsh-agy-link（111 star）：~/.dsh/agy-accounts 为账号池（凭据）。
 *  - dsh-ops：~/.fastctx/ 是已移除的 FastCtx 后台组件留下的遗留态，当前 dsh-ops 从不读写它
 *    （README 只说「不删」，没有任何读写路径）⇒ 2026-11-30 按 A 方案整条移除，不留「后台采集一个
 *    永远不会更新的目录」。若将来该插件重新启用 FastCtx，重新按实测加回。
 *  - wallpaper-engine、dsh-any-background、@opencode2dsh/dsh-plugin：2026-12-14 移出内置来源，
 *    改由插件通过 dsh.dataDirs 自述声明提供位置。
 *  - dsh-mnemon：2026-12-18 移出内置来源，改由插件通过 dsh.dataDirs 自述声明提供位置。
 *
 * root 的历史：2026-11-29 之前所有内置区域都隐含「相对 OS home」；引入 root 后逐条显式标注
 * osHome，新增的 dshHome 来源（DSH 自身 storages、ds-bot、C 预留根）才与它们区分开。
 */

/** 区域条目（`areasForSection` 的产出形态；与 adapter 的 `PluginDataEntry` 同形） */
export interface PluginDataEntryRef {
  readonly source: PluginDataSource;
  readonly area: PluginDataArea;
}

/**
 * 父子扣除：每个子区域从**祖先区域**的收集面里减掉（v1 固定协议语义，不可关闭）。
 *
 * 规则：
 *  - 无论子区域是 `config`、`assets`、`cache` 还是 `backup: "skip"`，都必须从其父/祖先区域扣除；
 *  - 对自述声明来源（`declared:*`），只沿嵌套 `children` 展开建立的 `parentIndex` 链扣除（无父子关系的
 *    嵌套路径属非父子重叠，交由 P0-3 冲突检测安全跳过，不猜父子）；
 *  - 若子区域自带 `env`/`resolve` 并已脱离父目录或跨根，因 `relPath` 不再落在父内，自然不扣除；
 *  - 对内置/预留来源，沿同一来源内同 `root` 的严格子路径扣除；
 *  - 只沿 `root + 路径段` 判定：`~/.x` 与 `$DSH_HOME/x` 是两个物理目录，扣不得。
 */

export type PluginDataAreaLabel = string | Readonly<Record<string, string>>;
