/**
 * 第三方插件「数据目录」来源注册表（pluginData / pluginAssets 两个分区的唯一知识源）。
 *
 * 为什么需要它：DSH 插件的数据目录不由宿主统一提供（2026-10-14 核对 dsh-config-manager /
 * dsh-mnemon / dsh-better-sidebar 的 package.json，均无任何「数据目录」声明字段），而现实里它们
 * 散落在 ~/.dsh-<name>/、~/.<name>/、~/.dsh/<name>/ 三种形态 —— 既有的 pluginFiles 分区只认
 * 「相对 ~/.dsh 根的白名单文件」，够不到其中任何一类。
 *
 * 本模块只做五件事，全部是纯函数 / 静态数据（不 import 任何 node 内置模块；只有
 * dshHomeRelOfOsHomeRel 用 process.platform 决定大小写口径）：
 *  ① 冻结来源与「区域（area）」的形状，区域必须声明 root（相对 OS home 还是 $DSH_HOME）；
 *  ② 内置已取证来源（每条如实标注取证强度，与 src/foreign/types.ts 的 ForeignEvidenceKind 同款纪律）；
 *  ③ root 感知的身份编码/解码（areaKey / encodeRootRef / splitRootRef）；
 *  ④ 「路径 → 区域」的最长前缀匹配（root 必须相等）与 dsh.dataDirs 自述声明的解析；
 *  ⑤ 内置区域已覆盖路径上的声明重叠消解，以及「只报告、不收录」的 cache 挖洞。
 *
 * 四条不变量：
 *  - 不猜：路径一律来自插件自己的 README 明示位置或本机实测；不确定的来源宁可不收。
 *  - 缓存永不收录：role === 'cache' 的区域只用于报告（「我知道它在那儿，但不带」），绝不进包 ——
 *    缓存是可再生产物，带出去只会撑爆包体。
 *  - 环境变量覆盖即跳过且不读值：区域被环境变量覆盖时，绝不去读那个变量指向的目录（目标机的
 *    同名变量可能指向完全不同的盘符，按 home 相对路径写进包，换机后就落到「看起来对」的错误位置）。
 *  - 前缀与洞一律按完整路径段判定：`bot/x` 不能命中 `botx/x`，`bot/cache` 不能命中 `bot/cache.bak`。
 */
import type { SectionId } from '../schema/types.ts';

/** 第三方插件数据分区（两个：配置类与资产类） */
export type PluginDataSection = Extract<SectionId, 'pluginData' | 'pluginAssets'>;

/**
 * 区域角色 —— 决定它进哪个分区：
 *  - config：配置与轻量状态（进 pluginData，只有用户显式勾选时才带走）；
 *  - memory：长期记忆（mnemon 的 data/documents）—— 与配置同分区，但**默认进包**：
 *    `pluginData` 默认只收这一类区域（issue #163），其余角色仍走「显式勾选」；
 *  - assets：大体积用户数据（上传的壁纸、本地数据库；进 pluginAssets）；
 *  - cache：可再生产物，两个分区都不进，只出现在报告里。
 */
export type PluginDataRole = 'config' | 'memory' | 'assets' | 'cache';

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
export interface PluginDataResolve {
  /** 配置文件路径，相对主目录；允许 `~/` 开头 */
  readonly from: string;
  /** 配置文件里的顶层键名（不解析嵌套键） */
  readonly key: string;
}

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
  /** 声明方给的显示名（package.json 里的字面量，原样呈现：它的语言不可判定）。 */
  readonly label?: string;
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
  /** 父区域的手写 id；本区域的 `relPath` 已按父相对解析成完整 home 相对路径。 */
  readonly parentId?: string;
  /** 让 DSH 读插件自己的配置决定实际位置；解析失败退回 `relPath`。 */
  readonly resolve?: PluginDataResolve;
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
   * 必须把「祖先区域的环境变量」也列进来：wallpaper-engine 的 DSH_WE_DATA_DIR 搬走的是整个
   * ~/.dsh-wallpaper-engine，只列 DSH_WE_UPLOAD_DIR 会让 uploads 在数据目录已被搬走时仍被当成
   * 「默认位置」去读（读到空目录 → 用户以为「没有上传的壁纸」）。
   */
  readonly envOverrides?: readonly string[];
  /** 仅目录区域：永不收集的**区域相对**子路径（POSIX 前缀），如 cache / bin */
  readonly excludeRel?: readonly string[];
  /**
   * 由**父区域自动追加**的扣除项（区域相对；`V3-D-01` 父子扣除的派生值，不来自声明）。
   *
   * 与 `excludeRel` 分开记：`excludeRel` 只放作者写的东西（声明台账比对读它，掺进派生值会被
   * 当成「声明变了」），`deductedRel` 放「这块已经归子区域了」。报告要能把「因归属收敛不再重复」
   * 单独数出来 —— 混在一起就分不清是作者排除的还是归属收敛掉的。
   */
  readonly deductedRel?: readonly string[];
  /** 扣除是否正在生效（开关关着时 `deductedRel` 仍挂着供报告计数，但不参与收集判定） */
  readonly deductionApplied?: boolean;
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
 *
 * root 的历史：2026-11-29 之前所有内置区域都隐含「相对 OS home」；引入 root 后逐条显式标注
 * osHome，新增的 dshHome 来源（DSH 自身 storages、ds-bot、C 预留根）才与它们区分开。
 */
export const BUILTIN_PLUGIN_DATA_SOURCES: readonly PluginDataSource[] = [
  {
    // README「配置与数据」表逐项明示：数据目录 + 缓存/上传/官方资源的覆盖变量
    id: 'wallpaper-engine',
    packages: ['dsh-plugin-wallpaper-engine'],
    evidence: 'documented',
    areas: [
      {
        root: 'osHome',
        relPath: '.dsh-wallpaper-engine',
        role: 'config',
        labelKey: 'pluginAreaLabel.wallpaperSettings',
        envOverrides: ['DSH_WE_DATA_DIR'],
        // cache = 抽帧/转码/缩略图（可再生产物）；uploads 进 assets；bin 由插件管理（按需下载的运行时）
        excludeRel: ['cache', 'uploads', 'bin'],
      },
      {
        root: 'osHome',
        relPath: '.dsh-wallpaper-engine/uploads',
        role: 'assets',
        labelKey: 'pluginAreaLabel.wallpaperUploads',
        envOverrides: ['DSH_WE_DATA_DIR', 'DSH_WE_UPLOAD_DIR'],
      },
      {
        root: 'osHome',
        relPath: '.dsh-wallpaper-engine/cache',
        role: 'cache',
        labelKey: 'pluginAreaLabel.wallpaperCache',
        envOverrides: ['DSH_WE_DATA_DIR', 'DSH_WE_CACHE_DIR'],
      },
    ],
  },
  {
    // 本机实测（~/.mnemon 下 runtime / data / documents 三个子目录）；MNEMON_DATA_DIR 覆盖整个根
    id: 'mnemon',
    packages: ['dsh-mnemon'],
    evidence: 'measured',
    areas: [
      { root: 'osHome', relPath: '.mnemon/runtime', role: 'config', labelKey: 'pluginAreaLabel.mnemonRuntime', envOverrides: ['MNEMON_DATA_DIR'] },
      // issue #163：记忆本身（mnemon 的 data/memory）是用户唯一无法重建的资产 —— 属 memory 角色，
      // 默认进包；runtime 仍是配置（缓存/索引类状态），factory 勾选才带走。
      { root: 'osHome', relPath: '.mnemon/data', role: 'memory', labelKey: 'pluginAreaLabel.mnemonData', envOverrides: ['MNEMON_DATA_DIR'] },
      { root: 'osHome', relPath: '.mnemon/documents', role: 'memory', labelKey: 'pluginAreaLabel.mnemonDocuments', envOverrides: ['MNEMON_DATA_DIR'] },
      // 本机实测：skills/ledger.json 存已安装技能、草稿、评审与版本轨迹（suggestions/drafts/reviews/
      // versions/trajectories/installs），是用户资产；skills/market 只是官方市场清单缓存（可重建）⇒ 排除。
      {
        root: 'osHome', relPath: '.mnemon/skills', role: 'assets', labelKey: 'pluginAreaLabel.mnemonSkills',
        envOverrides: ['MNEMON_DATA_DIR'], excludeRel: ['market'],
      },
    ],
  },
  {
    // 源码实测（lib/index.js:318-345、551-555）：主题设置 theme-config.json、上传的壁纸 wallpaper.jpg、
    // 视频 wallpaper.<ext>（≤2GB）、字体、轮换池 rotation/ —— 全是用户资产，不是配置。
    // 两个 *.upload.tmp / *.download.tmp 是上传/下载中途的临时文件（可能半截且巨大）⇒ 排除。
    id: 'any-background',
    packages: ['dsh-any-background'],
    evidence: 'documented',
    areas: [{
      root: 'osHome', relPath: '.dsh/.dsh-any-background-data', role: 'assets', labelKey: 'pluginAreaLabel.anyBackground',
      excludeRel: ['*.upload.tmp', '*.download.tmp'],
    }],
  },
  {
    // README 明示 ~/.opencode2dsh/adapter-status.json
    id: 'opencode2dsh',
    packages: ['@opencode2dsh/dsh-plugin'],
    evidence: 'documented',
    areas: [{ root: 'osHome', relPath: '.opencode2dsh', role: 'config', labelKey: 'pluginAreaLabel.opencode2dsh' }],
  },
  {
    // DSH 宿主自己的 storages/：三个单文件是配置类状态；会话工程缓存是可再生产物（只报告不收录）。
    // 目录与文件同形（一个叫 session_projcache 的目录 + 一个 session_projcache.json 单文件）。
    id: 'dsh-storages',
    packages: [],
    evidence: 'measured',
    areas: [
      { root: 'dshHome', relPath: 'storages/schedule.json', role: 'config', labelKey: 'pluginAreaLabel.storagesSchedule' },
      { root: 'dshHome', relPath: 'storages/dsh_prompt.json', role: 'config', labelKey: 'pluginAreaLabel.storagesPrompt' },
      { root: 'dshHome', relPath: 'storages/deep-ptc-project-cards.json', role: 'config', labelKey: 'pluginAreaLabel.storagesProjectCards' },
      { root: 'dshHome', relPath: 'storages/session_projcache.json', role: 'cache', labelKey: 'pluginAreaLabel.storagesProjCache' },
      { root: 'dshHome', relPath: 'storages/session_projcache', role: 'cache', labelKey: 'pluginAreaLabel.storagesProjCache' },
    ],
  },
  {
    // ds-bot 把 bot 工作区放在 $DSH_HOME/bot；只有 DS_BOT_HOME 会把它整体搬走。
    // 不能列 DSH_HOME：该区域的根本来就是 $DSH_HOME，一旦列上，凡是设了 DSH_HOME 的机器
    // （真机几乎都有）都会恒判「被覆盖并跳过」—— 看起来「内置来源没生效」，实际是被自己挡掉
    // （exec-s5 在真机实测复现；同 docs/proposals/ds-bot-data-dirs.md §2.2）。
    // logs 与 state.lock 是可重建/运行时锁，永不收录；聊天索引是缓存（带出去只会撑爆包体）。
    id: 'ds-bot',
    packages: ['ds-bot'],
    evidence: 'documented',
    areas: [
      {
        root: 'dshHome',
        relPath: 'bot',
        role: 'config',
        labelKey: 'pluginAreaLabel.botWorkspace',
        envOverrides: ['DS_BOT_HOME'],
        excludeRel: ['logs', 'state.lock'],
      },
      { root: 'dshHome', relPath: 'bot/chat-index.sqlite', role: 'cache', labelKey: 'pluginAreaLabel.botChatIndex' },
    ],
  },
];

/** 角色 → 分区（cache 不属于任何分区） */
export function sectionOfRole(role: PluginDataRole): PluginDataSection | null {
  if (role === 'config') return 'pluginData';
  // issue #163：记忆与配置同住 pluginData，但默认导出只带 memory 区域（见 adapter 的 defaultSelector）
  if (role === 'memory') return 'pluginData';
  if (role === 'assets') return 'pluginAssets';
  return null;
}


/** 区域是否随包带走：显式 `backup` 优先，否则 cache 一律 skip、其余 take */
export function areaBackup(area: PluginDataArea): PluginDataBackup {
  if (area.backup !== undefined) return area.backup;
  return area.role === 'cache' ? 'skip' : 'take';
}

/**
 * 区域最终落到哪个分区（null = 不进包）。
 *
 * 这是 `role` 与 `backup` 的唯一合流点：分类决定落哪个分区，backup 决定要不要。
 */
export function areaSection(area: PluginDataArea): PluginDataSection | null {
  if (areaBackup(area) === 'skip') return null;
  return sectionOfRole(area.role);
}

/** 该分区要收集的区域清单（保序：来源顺序 → 区域内顺序） */
export function areasForSection(
  sources: readonly PluginDataSource[],
  section: PluginDataSection,
  options: AreasForSectionOptions = {},
): readonly PluginDataEntryRef[] {
  // 扣除项**始终算**（报告条目在开关关着时也要出现）；只有 `parentDeduction` 打开时才并进
  // `excludeRel` 真正生效 —— 缺省关 = 完全保留旧行为，让用户先看到解释再看包体积变化。
  const deductions = parentDeductions(sources);
  const apply = options.parentDeduction === true;
  const out: PluginDataEntryRef[] = [];
  for (const source of sources) {
    for (const area of source.areas) {
      if (areaSection(area) !== section) continue;
      out.push({ source, area: withDeductions(area, deductions.get(area) ?? [], apply) });
    }
  }
  return out;
}

/** 区域条目（`areasForSection` 的产出形态；与 adapter 的 `PluginDataEntry` 同形） */
export interface PluginDataEntryRef {
  readonly source: PluginDataSource;
  readonly area: PluginDataArea;
}

/** `areasForSection` 的可选行为 */
export interface AreasForSectionOptions {
  /**
   * 应用父子扣除（`V3-D-01`）。**缺省 false = 完全保留旧行为**。
   *
   * 为什么不缺省开：扣除上线会让包体积明显下降，用户第一反应是「数据丢了」。先保留一版旧行为，
   * 报告里把「N 个文件因归属收敛不再重复」讲清楚，观察无回归再打开。
   */
  readonly parentDeduction?: boolean;
}

/**
 * 父子扣除：每个子区域从**祖先区域**的收集面里减掉（`V3-D-01`）。
 *
 * 契约（`plugin-data-declaration.md` §5.3）承诺「声明成 cache 的子目录不需要父区域再写一遍
 * `exclude`——扣除是自动的」，而实现里从来没有扣除动作：父区域把整棵子树收一遍，子区域再收一遍，
 * 同一份字节**同时进两个分区**（父在 pluginData、子在 pluginAssets），恢复侧看到同一个物理目录
 * 被两份副本写回。这里一次算完（O(区域²)，只在声明解析后算一遍），收集期只查 `excludeRel` 表。
 *
 * 只沿 `root + 路径段` 判定：`~/.x` 与 `$DSH_HOME/x` 是两个物理目录，扣不得。
 */
export function parentDeductions(
  sources: readonly PluginDataSource[],
): Map<PluginDataArea, readonly string[]> {
  const all: PluginDataArea[] = [];
  for (const source of sources) for (const area of source.areas) all.push(area);
  const out = new Map<PluginDataArea, readonly string[]>();
  for (const parent of all) {
    const deducted: string[] = [];
    for (const child of all) {
      if (child === parent || child.root !== parent.root) continue;
      if (!child.relPath.startsWith(parent.relPath + '/')) continue;
      deducted.push(child.relPath.slice(parent.relPath.length + 1));
    }
    if (deducted.length > 0) out.set(parent, deducted);
  }
  return out;
}

/** 把扣除项挂到区域上（`excludeRel` 一律不动：它只放作者写的，台账比对要读它） */
function withDeductions(
  area: PluginDataArea,
  deducted: readonly string[],
  apply: boolean,
): PluginDataArea {
  if (deducted.length === 0) return area;
  return { ...area, deductedRel: deducted, deductionApplied: apply };
}

/**
 * `(root, rel)` 到底归哪个区域 —— 父子扣除与「同一文件不得重复进包」的判定核心。
 *
 * 口径（`V3-D-01` 推荐方案）：**最长前缀**优先；区域自身的 `excludeRel` 命中即不算候选
 * （作者明确说过「这块不属于我」）；同长度时按声明顺序**后到者优先**。
 *
 * 同长度的两个前缀同时命中同一个 rel，只可能是**同一个路径串被声明了不止一次**：
 *  - 同一来源里重复写两遍 ⇒ 后到者优先（确定性的，不走「谁先谁赢」这种无法复现的顺序）；
 *  - 两个来源都要同一路径 ⇒ **抛错**。这不是能靠排序消解的重复，而是「这份数据到底归谁」没有
 *    答案：静默挑一个会让同一个物理目录在两台机器上落进不同分区。契约 `INV-V3-1` 要求
 *    「同一 ref 在同一分区内恰好一个 owner」，所以让它以测试失败暴露，绝不在收集期猜。
 */
export function ownerOfRef(
  root: PluginDataRoot,
  rel: string,
  entries: readonly PluginDataEntryRef[],
): PluginDataEntryRef | null {
  const norm = normalizeHomeRel(rel);
  if (norm === null) return null;
  let bestLength = -1;
  const winners: PluginDataEntryRef[] = [];
  for (const entry of entries) {
    if (entry.area.root !== root) continue;
    if (!relInArea(entry.area, norm)) continue;
    if (isExcludedByDeclaration(entry.area, norm)) continue;
    if (isDeductedRel(entry.area, norm)) continue;
    const length = entry.area.relPath.length;
    if (length > bestLength) {
      bestLength = length;
      winners.length = 0;
      winners.push(entry);
    } else if (length === bestLength) {
      winners.push(entry);
    }
  }
  if (winners.length === 0) return null;
  if (winners.length === 1) return winners[0] as PluginDataEntryRef;
  const ownerIds = [...new Set(winners.map((w) => w.source.id))];
  if (ownerIds.length > 1) {
    throw new Error(
      'duplicate-owner: ' + root + ':' + norm + ' is claimed by ' + ownerIds.join(', '),
    );
  }
  // 同一来源重复声明同一路径：按声明顺序后到者优先
  return winners[winners.length - 1] as PluginDataEntryRef;
}


/**
 * home 相对路径归一化 + 安全判定。
 *
 * 只接受 POSIX 相对路径：拒绝绝对路径（含 Windows 盘符写法 C:/x）、..、反斜杠、空段、
 * 以 / 结尾、含 NUL 的值。
 *
 * `~` 段同样拒绝（含 `~`、`~/x`、`a/~/b`）：本函数产出「相对 home 的路径」，而写 `~/.x` 的
 * 声明意图是家目录，拼出来的却是 `<home>/~/.x` —— 静默收错位置比直接判非法更糟。只有整段
 * 恰好是 `~` 才拒，`~backup` 这类合法目录名照常通过。
 *
 * 返回 null = 调用方必须报错/跳过，绝不「尽力而为」地拼一个路径出来。
 */
export function normalizeHomeRel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v === '' || v.startsWith('/') || /^[A-Za-z]:/.test(v) || v.includes('\u0000')) return null;
  if (v.endsWith('/')) return null;
  for (const part of v.split('/')) {
    if (part === '' || part === '.' || part === '..' || part === '~') return null;
  }
  return v;
}

/**
 * `resolve.from` 的校验：相对主目录，且只允许 `~` 作为**首段**。
 *
 * 与 `normalizeHomeRel` 的差别只有这一处：`path` 里 `~` 一律非法，而配置文件常在主目录下的
 * 固定位置（`~/.dsh-wallpaper-engine/config.json`），作者会自然写 `~`。
 * 裸 `~`、中间的 `~` 段仍然拒绝 —— 那不是文件路径。
 */
function normalizeResolveFrom(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v.startsWith('~/')) {
    const rest = v.slice(2);
    const norm = normalizeHomeRel(rest);
    return norm === null || norm !== rest ? null : '~/' + rest;
  }
  if (v.includes('~')) return null;
  const norm = normalizeHomeRel(v);
  return norm === null || norm !== v ? null : v;
}

/**
 * 绝对路径的规范形态：盘符形态保留 `D:`（盘符转大写），POSIX 形态去掉前导 `/`。
 *
 * 为什么 POSIX 要去前导 `/`：这个值要进包内 ref（`//home/other/media`），而 ref 的前缀本身
 * 就是 `//`；留着前导 `/` 会拼出 `///home/other/media`，解码时前缀与路径分不开。存成不带 `/`
 * 的形态后，`//` + 值恒等于 ref，`areaKey` 与 `encodeRootRef` 也因此天然同形。
 *
 * 拒绝：空串、NUL、尾斜杠、`x:` 后没有段、`.git`/`..`/空段/`~` 段（`normalizeHomeRel` 的口径）。
 */
function normalizeAbsolutePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v === '' || v.includes('\u0000') || v.endsWith('/')) return null;
  if (/^[A-Za-z]:\//.test(v)) {
    const rest = normalizeHomeRel(v.slice(3));
    return rest === null ? null : v.slice(0, 1).toUpperCase() + ':/' + rest;
  }
  if (!v.startsWith('/')) return null;
  return normalizeHomeRel(v.slice(1));
}

/**
 * **存储形态**的绝对路径 → 规范值。与 `normalizeAbsolutePath` 的区别只有一处基准：
 *
 * 校验输入时用绝对形态（`/home/x`、`D:/x`），而存进 `relPath` / 包内 ref 的形态是去掉前导
 * `/` 的 POSIX（`home/x`）或盘符形态 —— 因为 ref 前缀本身就是 `//`，留着前导 `/` 会拼成
 * `///home/x`。两个函数各管一侧，混用会让同一条路径校验不过或算出两个身份。
 */
function normalizeStoredAbsolute(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v === '' || v.includes('\u0000') || v.endsWith('/')) return null;
  if (/^[A-Za-z]:\//.test(v)) {
    const rest = normalizeHomeRel(v.slice(3));
    return rest === null ? null : v.slice(0, 1).toUpperCase() + ':/' + rest;
  }
  if (v.startsWith('/')) return null;
  return normalizeHomeRel(v);
}

/** `resolve` 读插件配置文件的字节上限（v2 §4.10：超过就不读，回落到 `path`） */
export const MAX_RESOLVE_CONFIG_BYTES = 64 * 1024;

/**
 * 主目录之外绝对路径的禁区（v2 §5.6）。
 *
 * 只按**规范化形态**比段，不做 realpath：解析符号链接要读盘，而声明解析必须保持纯函数。
 * 符号链接绕过由运行时兜底 —— 显示的是解析后的实际路径，且首次授权要用户确认。
 *
 * 盘符形态跳过首段（`D:`），所以 `D:/Windows` 与 `D:/Program Files` 都能命中；盘根（`D:/`）
 * 在 `normalizeAbsolutePath` 阶段已经因为「没有剩余段」被拒，不靠这张表。
 */
const FORBIDDEN_ABSOLUTE_SEGMENTS: readonly string[] = [
  // Windows
  'windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin',
  'system volume information', 'users', 'system32',
  // POSIX
  'etc', 'usr', 'var', 'bin', 'sbin', 'boot', 'dev', 'proc', 'sys', 'root', 'home',
  'lib', 'lib32', 'lib64',
];

/**
 * 绝对路径是否落在禁区（或与主目录重叠）。
 *
 * `homeAbs` 给定时额外要求「不得等于主目录、不得是主目录的祖先」：绝对路径区域本就只表达
 * 主目录之外，若解析结果又落回主目录里，说明声明与机器状态矛盾，按禁区处理并报码。
 */
export function isForbiddenAbsolutePath(abs: string, homeAbs?: string): boolean {
  const norm = normalizeAbsolutePath(abs);
  if (norm === null) return true;
  const segs = norm.split('/');
  const rest = /^[A-Za-z]:$/.test(segs[0] ?? '') ? segs.slice(1) : segs;
  const first = (rest[0] ?? '').toLowerCase();
  if (first === '') return true;
  if (FORBIDDEN_ABSOLUTE_SEGMENTS.includes(first)) return true;
  if (homeAbs !== undefined) {
    const home = normalizeAbsolutePath(homeAbs);
    if (home !== null) {
      const lower = (v: string) => v.toLowerCase();
      if (lower(norm) === lower(home) || isRelWithin(lower(home), lower(norm))) return true;
    }
  }
  return false;
}

/**
 * `resolve` 的结果落位（v2 §4.10 / §4.12 / §5.6 的实现口径）。
 *
 * 只做纯计算：**不读文件**，配置文件里的值由适配器读好后传进来。`fallback` 表示「值不成立，
 * 位置按声明的 `path` 走」（正常回落）；`not-allowed` / `forbidden` **不是**回落：它们是「这个位置
 * 不被授权」，适配器侧本轮必须**零收集**并保留告警（`F1-01`，见 `applyPosition`）：
 *  - `fallback`：值空/缺失/不是合法路径 —— 声明里的 `path` 本来就是默认，属正常回落；
 *  - `not-allowed`：解析到主目录之外，但该区域没写 `allowOutsideHome: true`；
 *  - `forbidden`：越界且命中了系统目录/主目录重叠的禁区（v2 §5.6）。
 *
 * 为什么两者必须分开：旧实现把 `not-allowed` 也当回落，于是用户看到一条「未授权」却照样把默认
 * 位置的数据带进包 —— 到目标机上它会落到默认位置，恢复结果比「没恢复」更难解释。
 *
 * 主目录内的绝对路径会转成 home 相对（仍走 `osHome` 根）：同一台机器上同一个目录不该因为
 * 作者写的是绝对路径而多出一个身份，否则 unit id 会随机器变化。
 */
export interface ResolvedAreaPosition {
  readonly root: PluginDataRoot;
  readonly relPath: string;
  readonly disposition: 'resolved' | 'fallback' | 'not-allowed' | 'forbidden';
}

export function resolveAreaPosition(
  area: PluginDataArea,
  value: string | null,
  homeAbs: string,
): ResolvedAreaPosition {
  const fallback: ResolvedAreaPosition = { root: area.root, relPath: area.relPath, disposition: 'fallback' };
  if (value === null) return fallback;
  const raw = value.trim().replace(/\\/g, '/');
  if (raw === '') return fallback;

  const asInput = normalizeAbsolutePath(raw);
  if (asInput === null) {
    // 相对形态：按主目录解析（与 `path` 同一基准），根仍是 osHome
    const rel = normalizeHomeRel(raw);
    return rel === null ? fallback : { root: 'osHome', relPath: rel, disposition: 'resolved' };
  }
  /**
   * 先判「是否落在主目录内」：落在里面就不是越界，不需要 `allowOutsideHome`，也不该产生
   * 第二种身份。顺序不能颠倒 —— 先判开关会把合法的「主目录内绝对路径」误判成越界。
   */
  const homeNorm = normalizeAbsolutePath(homeAbs);
  if (homeNorm !== null) {
    const lower = (v: string) => v.toLowerCase();
    if (lower(asInput) === lower(homeNorm)) return fallback;
    if (isRelWithin(lower(asInput), lower(homeNorm))) {
      const rel = normalizeHomeRel(asInput.slice(homeNorm.length + 1));
      if (rel !== null) return { root: 'osHome', relPath: rel, disposition: 'resolved' };
    }
  }
  if (area.allowOutsideHome !== true) return { ...fallback, disposition: 'not-allowed' };
  if (isForbiddenAbsolutePath(raw, homeAbs)) return { ...fallback, disposition: 'forbidden' };
  return { root: 'absolute', relPath: asInput, disposition: 'resolved' };
}

/** rel 是否等于 base 或落在 base 之下（完整路径段边界，不看字符串前缀） */
function isRelWithin(rel: string, base: string): boolean {
  return rel === base || rel.startsWith(base + '/');
}

/**
 * 单元 id 里的 root 前缀：dshHome 用 `@$`，osHome 不加前缀。
 *
 * 例：`areaKey('osHome','bot') === 'bot'`，`areaKey('dshHome','bot') === '@$bot'`。
 * rel 必须已经是 normalizeHomeRel 的结果（逐字相等）：编码函数不做「顺手修一下」，
 * 否则同一个物理目录会算出两个身份。非法输入返回 null。
 */
export function areaKey(root: PluginDataRoot, rel: string): string | null {
  if (root === 'absolute') {
    const abs = normalizeStoredAbsolute(rel);
    return abs === null || abs !== rel ? null : '//' + abs;
  }
  const norm = normalizeHomeRel(rel);
  if (norm === null || norm !== rel) return null;
  return root === 'dshHome' ? '@$' + norm : norm;
}

/**
 * 区域的数据身份（`V3-A-01`）—— 与物理路径解耦的那一半。
 *
 * 四个概念从这一版起分开，别再互相代用：
 *  - **物理路径** `PhysicalLocation`：`root + relPath`，`resolve`/`env` 每轮都可能改；
 *  - **数据身份** `DataIdentity`：`id:<pkg>/<areaId>`，跨路径变化保持同一串；
 *  - **选择键** `selectionKey`：`<section>:<identity|回退路径键>`，用户在界面上勾的那个；
 *  - **区域 id** `areaId`：作者手写的那个（`declaredId`），派生的不算作者意图。
 *
 * 为什么派生身份要锚在**声明路径**上：`resolve` 让路径搬家时 `relPath` 会变，若身份从它派生，
 * 路径一变勾选就丢（契约 §2.4 承诺的恰恰相反）。
 */
export interface DataIdentity {
  /** 身份串：`id:<pkg>/<areaId>`（pkg 对内置来源是来源 id） */
  readonly key: string;
  /** 命名空间：声明来源是 npm 包名，内置来源是来源 id */
  readonly packageName: string;
  readonly areaId: string;
  /** 是不是由路径派生（作者没写 `id`）；阶段一自动补，阶段二要求作者显式写 */
  readonly derived: boolean;
}

/** 身份的命名空间：声明来源 → 包名（`pluginData` 是所有插件共享的 section，必须靠它区分） */
export function packageNamespaceOf(source: PluginDataSource): string {
  if (source.id.startsWith('declared:')) return source.packages[0] ?? source.id;
  return source.id;
}

/** 派生 `areaId`：取声明路径的末段并按 `areaId` 字符集归一（`.mnemon/data` → `data`） */
export function derivedAreaId(relPath: string): string {
  const last = relPath.split('/').filter((s) => s !== '').pop() ?? relPath;
  const cleaned = last
    .replace(/^\.+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+/, '')
    .replace(/[-._]+$/, '');
  return cleaned === '' ? 'root' : cleaned.slice(0, 40);
}

/** 单区域的基础身份（同一包内撞名由 `buildIdentityTable` 消歧，见该函数） */
export function identityOf(source: PluginDataSource, area: PluginDataArea): DataIdentity {
  const packageName = packageNamespaceOf(source);
  const declared = area.declaredId ?? area.areaId;
  if (declared !== undefined && declared !== '') {
    return { key: 'id:' + packageName + '/' + declared, packageName, areaId: declared, derived: false };
  }
  const areaId = derivedAreaId(area.declaredRelPath ?? area.relPath);
  return { key: 'id:' + packageName + '/' + areaId, packageName, areaId, derived: true };
}

/** 旧形态的路径键：改了身份之后仍要能被认出来（别名表用它把旧勾选接回来） */
export function identityAliasesOf(area: PluginDataArea): readonly string[] {
  const keys: string[] = [];
  const declaredRel = area.declaredRelPath ?? area.relPath;
  for (const rel of [declaredRel, area.relPath]) {
    const key = areaKey(area.root, rel);
    if (key !== null && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** 一个区域的身份记录：身份 + 物理位置 + 旧键别名（选择键映射的唯一输入） */
export interface IdentityRecord {
  readonly identity: DataIdentity;
  readonly sourceId: string;
  readonly root: PluginDataRoot;
  readonly relPath: string;
  /** 旧形态的选择键（不含 section 前缀）；顺序：声明路径在前，当前路径在后 */
  readonly aliases: readonly string[];
}

export interface IdentityTable {
  readonly records: readonly IdentityRecord[];
  /** 身份串 → 记录 */
  readonly byIdentity: ReadonlyMap<string, IdentityRecord>;
  /** 旧键（别名）→ 身份串 */
  readonly byAlias: ReadonlyMap<string, string>;
  /** 同一包里派生 id 撞名、被迫退回「整串路径」形态的那些区域（报告要能解释） */
  readonly collisions: readonly IdentityRecord[];
}

/**
 * 全来源身份表（`V3-A-01` 的映射表）。
 *
 * 撞名消歧：同一命名空间里两个区域派生出同一个 `areaId`（`.pkg/x/data` 与 `.pkg/y/data`）
 * 时，**后到者**退回「整串路径归一」形态，而不是随机挑一个 —— 身份必须确定性，否则同一台机器
 * 两次解析出来的选择键不一样，勾选会自己漂。
 */
export function buildIdentityTable(sources: readonly PluginDataSource[]): IdentityTable {
  const base: { source: PluginDataSource; area: PluginDataArea; identity: DataIdentity }[] = [];
  for (const source of sources) {
    for (const area of source.areas) base.push({ source, area, identity: identityOf(source, area) });
  }
  const taken = new Set<string>();
  const records: IdentityRecord[] = [];
  const collisions: IdentityRecord[] = [];
  for (const item of base) {
    let identity = item.identity;
    if (taken.has(identity.key)) {
      const rel = item.area.declaredRelPath ?? item.area.relPath;
      const fallback = rel.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+/, '').slice(0, 40) || 'root';
      let key = 'id:' + identity.packageName + '/' + fallback;
      let n = 2;
      while (taken.has(key)) { key = 'id:' + identity.packageName + '/' + fallback + '-' + n; n += 1; }
      identity = { ...identity, key, areaId: fallback };
    }
    taken.add(identity.key);
    const record: IdentityRecord = {
      identity,
      sourceId: item.source.id,
      root: item.area.root,
      relPath: item.area.relPath,
      aliases: identityAliasesOf(item.area),
    };
    if (identity.areaId !== item.identity.areaId) collisions.push(record);
    records.push(record);
  }
  const byIdentity = new Map<string, IdentityRecord>();
  const byAlias = new Map<string, string>();
  for (const record of records) {
    byIdentity.set(record.identity.key, record);
    for (const alias of record.aliases) {
      // 别名只登记一次：两个区域抢同一个旧键时，先到者保留（另一个的身份仍可按身份命中）
      if (!byAlias.has(alias)) byAlias.set(alias, record.identity.key);
    }
  }
  return { records, byIdentity, byAlias, collisions };
}

/**
 * 包内 ref 的编码：dshHome 用 `@$/`，osHome 不加前缀。
 *
 * 与 areaKey 分开是因为两种载体形状不同（单元 id 是 `<section>:<key>`，包内 ref 是
 * `<rel>` / `@$/rel`）；两者共用同一份 root 语义，编解码必须互逆。
 */
export function encodeRootRef(root: PluginDataRoot, rel: string): string | null {
  if (root === 'absolute') {
    const abs = normalizeStoredAbsolute(rel);
    return abs === null || abs !== rel ? null : '//' + abs;
  }
  const norm = normalizeHomeRel(rel);
  if (norm === null || norm !== rel) return null;
  return root === 'dshHome' ? '@$/' + norm : norm;
}

/**
 * 包内 ref 的解码：`@$/rel` → dshHome，其余合法 home 相对路径 → osHome。
 *
 * 明确拒绝（返回 null，不剥前缀猜根）：
 *  - 非字符串 / 空串 / 含反斜杠（编码形态只有 POSIX）；
 *  - 以 `@$` 开头但不是 `@$/rel` 的任何形状（裸 `@$`、`@$foo`、`@$$x`）——
 *    `@$` 是 dshHome 的保留前缀，绝不回退成 osHome 路径，避免与 dshHome 身份碰撞；
 *  - `@$/` 后为空、`..`、`.`、空段、绝对路径等 normalizeHomeRel 拒绝的形状。
 */
export function splitRootRef(ref: unknown): { root: PluginDataRoot; rel: string } | null {
  if (typeof ref !== 'string' || ref === '' || ref.includes('\\')) return null;
  /**
   * `//` 是绝对路径的保留前缀（v2 §5.5：`//D:/GameData/media`、`//home/other/media`）。
   *
   * 纯增量：此前任何以 `/` 开头的 ref 都被 `normalizeHomeRel` 拒掉，所以 `//` 不会撞上
   * 今天合法的 osHome 路径；而 `@abs/` 这类「看起来也能用」的前缀会撞 `@abs/x`（今天是合法
   * 的 home 相对路径）。UNC（`//server/share`）与这个前缀同形，因此无法表达 —— 按不支持处理。
   */
  if (ref.startsWith('//')) {
    const raw = ref.slice(2);
    if (raw === '') return null;
    const abs = normalizeStoredAbsolute(raw);
    if (abs === null || abs !== raw) return null;
    return { root: 'absolute', rel: abs };
  }
  if (ref.startsWith('@$/')) {
    const rel = ref.slice(3);
    const norm = normalizeHomeRel(rel);
    if (norm === null || norm !== rel) return null;
    return { root: 'dshHome', rel };
  }
  // `@$` 是 dshHome 的保留前缀：只接受 `@$/rel`，其余一律拒绝，绝不回退成 osHome 路径
  if (ref.startsWith('@$')) return null;
  const norm = normalizeHomeRel(ref);
  if (norm === null || norm !== ref) return null;
  return { root: 'osHome', rel: ref };
}

/** 目录比较前的折叠：去首尾空白、反斜杠折 POSIX、去尾斜杠（根 `/` 保留） */
function foldDir(value: string): string {
  const folded = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return folded === '' ? '/' : folded;
}

/** 是否 Windows 形态的绝对目录（盘符或 UNC）；只有这种形态才按大小写不敏感比较 */
function looksLikeWindowsAbs(value: string): boolean {
  return /^[A-Za-z]:\//.test(value) || value.startsWith('//');
}

/**
 * dshHome 相对 OS home 的前缀（规划术语：`dshHomePrefixInOsHome`）。
 *
 * 只认同一个目录边界：`C:/Users/x` 与 `C:/Users/x/.dsh` → `.dsh`；`C:/Users/x2/.dsh` → null。
 * dshHome 不在 OS home 内、或任一参数缺失 → null（调用方据此判定「不是 A 声明场景」）。
 * 两者相等（dshHome === osHome）→ 空串（合法前缀：声明路径就是 dshHome 相对路径）。
 * Windows 形态路径按大小写不敏感比较（NTFS），返回的后缀保留 dshHomeDir 的原始大小写。
 */
export function dshHomePrefixInOsHome(osHomeDir: string | undefined, dshHomeDir: string): string | null {
  if (typeof osHomeDir !== 'string' || typeof dshHomeDir !== 'string') return null;
  const home = foldDir(osHomeDir);
  const dsh = foldDir(dshHomeDir);
  if (home === '/' || dsh === '/') return null;
  const caseFold = looksLikeWindowsAbs(home) || looksLikeWindowsAbs(dsh);
  const cmpHome = caseFold ? home.toLowerCase() : home;
  const cmpDsh = caseFold ? dsh.toLowerCase() : dsh;
  if (cmpDsh === cmpHome) return '';
  if (!cmpDsh.startsWith(cmpHome + '/')) return null;
  const rel = dsh.slice(home.length + 1);
  return rel === '' ? null : rel;
}

/**
 * 把「OS home 相对路径」换算成「dshHome 相对路径」：`('.dsh', '.dsh/bot')` → `'bot'`。
 *
 * 前缀必须按完整路径段匹配：`.dshx/bot` 不命中 `.dsh` → null。
 * rel 等于前缀 → 空串（dshHome 根本身）。prefix 为 null（未知）→ null；prefix 为空串
 * （两个根重合）→ rel 原样返回。Windows 下按大小写不敏感比较（NTFS）。
 * rel 必须已经归一化：本函数只做换算，不替调用方修路径。
 */
export function dshHomeRelOfOsHomeRel(prefix: string | null, rel: string): string | null {
  if (prefix === null) return null;
  const normRel = normalizeHomeRel(rel);
  if (normRel === null || normRel !== rel) return null;
  const foldedPrefix = prefix.replace(/\\/g, '/').replace(/\/+$/, '');
  if (foldedPrefix === '') return normRel;
  const normPrefix = normalizeHomeRel(foldedPrefix);
  if (normPrefix === null || normPrefix !== foldedPrefix) return null;
  const caseFold = process.platform === 'win32';
  const cmpPrefix = caseFold ? normPrefix.toLowerCase() : normPrefix;
  const cmpRel = caseFold ? normRel.toLowerCase() : normRel;
  if (cmpRel === cmpPrefix) return '';
  if (!cmpRel.startsWith(cmpPrefix + '/')) return null;
  return normRel.slice(normPrefix.length + 1);
}

/** 一个 cache 洞：某个 root 下的 home 相对路径（文件或目录），其本身与整棵子树都不收录 */
export interface PluginDataCacheHole {
  readonly root: PluginDataRoot;
  readonly rel: string;
}

/**
 * 收集所有 cache 区域的洞（只报告、不收录）。
 *
 * 内置来源里的 cache 区域与自述声明里的 cache 区域都算：只要区域角色是 cache，它的
 * relPath 与整棵子树就必须在收集侧被挖掉（否则「配置区域在前、cache 文件在后」的遍历顺序
 * 会把缓存悄悄带进包）。按 root + rel 去重，保持来源顺序。
 */
export function cacheHolesOf(sources: readonly PluginDataSource[]): PluginDataCacheHole[] {
  const holes: PluginDataCacheHole[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    for (const area of source.areas) {
      if (area.role !== 'cache') continue;
      const rel = normalizeHomeRel(area.relPath);
      if (rel === null) continue;
      const key = area.root + '\u0000' + rel;
      if (seen.has(key)) continue;
      seen.add(key);
      holes.push({ root: area.root, rel });
    }
  }
  return holes;
}

/**
 * rel 是否落在某个 cache 洞里（root 必须相等，按完整路径段判定）。
 *
 * `bot/chat-index.sqlite` 命中洞 `bot/chat-index.sqlite`；`bot/chat-index.sqlite.bak`
 * 与 `botx/chat-index.sqlite` 都不命中。rel 先归一化，非法路径一律不命中。
 */
export function isUnderCacheHole(
  root: PluginDataRoot,
  rel: string,
  holes: readonly PluginDataCacheHole[],
): boolean {
  const norm = normalizeHomeRel(rel);
  if (norm === null) return false;
  for (const hole of holes) {
    if (hole.root !== root) continue;
    if (isRelWithin(norm, hole.rel)) return true;
  }
  return false;
}

/**
 * 目录区域的排除判定（issue：**excludeRel 是区域相对路径，rel 是 home 相对路径**）。
 *
 * 必须先把 rel 折成区域相对再比：`excludeRel: ['uploads']` 配 `.dsh-wallpaper-engine` 区域时，
 * 真正的判别对象是 `uploads/a.mp4`（区域相对），不是 `.dsh-wallpaper-engine/uploads/a.mp4`（home 相对）——
 * 直接拿 home 相对路径去 startsWith，排除项永远不命中，缓存与大资产会悄悄跟着配置分区一起进包。
 */
export function isExcludedRel(area: PluginDataArea, rel: string): boolean {
  if (isExcludedByDeclaration(area, rel)) return true;
  // 扣除只在该区域本轮「生效」时才参与收集判定：开关关着时同一批文件仍按旧行为收录，
  // 但 `deductedRel` 照样挂着 —— 报告要能在开关关着时数出「本该收敛」的数量。
  return area.deductionApplied === true && isDeductedRel(area, rel);
}
/** 作者手写的 `excludeRel` 是否命中（不含父子扣除 —— 报告要把两者分开数） */
export function isExcludedByDeclaration(area: PluginDataArea, rel: string): boolean {
  const inner = innerRelOf(area, rel);
  if (inner === null || inner === '') return false;
  return matchesAnyRel(area.excludeRel ?? [], inner);
}

/** 父子扣除（`V3-D-01` 派生的 `deductedRel`）是否命中 —— 「这块已经归子区域了」 */
export function isDeductedRel(area: PluginDataArea, rel: string): boolean {
  const inner = innerRelOf(area, rel);
  if (inner === null || inner === '') return false;
  return matchesAnyRel(area.deductedRel ?? [], inner);
}

/** rel 剥成区域相对（不在区域内 = null；区域自身 = 空串） */
function innerRelOf(area: PluginDataArea, rel: string): string | null {
  if (rel === area.relPath) return '';
  return rel.startsWith(area.relPath + '/') ? rel.slice(area.relPath.length + 1) : null;
}

/** 区域相对路径是否命中任一条排除模式（手写排除与父子扣除共用同一套匹配口径） */
function matchesAnyRel(patterns: readonly string[], inner: string): boolean {
  for (const ex of patterns) {
    // 通配形态（`*.upload.tmp`）：`*` 只吃一个路径段内的字符。不带 `/` 的模式同时按 basename 比对，
    // 这样 `*.upload.tmp` 也能命中 `sub/wallpaper.upload.tmp`（上传中途文件的落点不受声明方控制）。
    if (ex.includes('*')) {
      if (globSegmentMatch(ex, inner)) return true;
      if (!ex.includes('/') && globSegmentMatch(ex, inner.slice(inner.lastIndexOf('/') + 1))) return true;
      continue;
    }
    if (inner === ex || inner.startsWith(ex + '/')) return true;
  }
  return false;
}

/**
 * 通配匹配：`*` 只吃**一个路径段内**的字符，`**` 吃**任意多段**（含零段）。
 *
 * 为什么不把 pattern 拼成一条正则：`a/** /b`（去掉空格）要同时命中 `a/b`、`a/x/b`、`a/x/y/b`，
 * 而正则里没有「零或多段」的原语 —— `.*` 会把 `/` 一起吃掉变成跨层误配，`[^/]*` 又一层都跨不了，
 * 拼出来的正则要么多收要么少收（后者意味着 `exclude: ["diag/**"]` 只排掉一层）。
 * 段级动态规划没有这个问题，且 `a**b` 这类写法自然退化成「同一段里两个 `*`」。
 */
function globSegmentMatch(pattern: string, value: string): boolean {
  const pSegs = pattern.split('/');
  const vSegs = value.split('/');
  // dp[j] = 「pattern 已用掉的段」能否匹配 value 的前 j 段
  let dp: boolean[] = new Array<boolean>(vSegs.length + 1).fill(false);
  dp[0] = true;
  for (const seg of pSegs) {
    const next: boolean[] = new Array<boolean>(vSegs.length + 1).fill(false);
    if (seg === '**') {
      // `**` 匹配 0..n 段：只要前面某一处已经可达，从这里往后的每个 j 都可达
      let reachable = false;
      for (let j = 0; j <= vSegs.length; j += 1) {
        reachable = reachable || dp[j] === true;
        next[j] = reachable;
      }
    } else {
      const re = new RegExp('^' + seg.split('').map((ch) => (ch === '*'
        ? '[^/]*'
        : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
      for (let j = 1; j <= vSegs.length; j += 1) {
        next[j] = dp[j - 1] === true && re.test(vSegs[j - 1] as string);
      }
    }
    dp = next;
  }
  return dp[vSegs.length] === true;
}

/** rel 是否属于该区域（文件区域 = 精确相等；目录区域 = 精确相等或前缀） */
export function relInArea(area: PluginDataArea, rel: string): boolean {
  if (rel === area.relPath) return true;
  return rel.startsWith(area.relPath + '/');
}

/**
 * 路径 → 区域（最长前缀优先，root 必须相等）。
 *
 * 为什么必须最长优先：.dsh-wallpaper-engine 与 .dsh-wallpaper-engine/uploads 同时是区域，
 * 短前缀先匹配会把上传的壁纸算进「配置」分区（用户取消勾选大资产也照样带走几百 MB）。
 *
 * 为什么必须带 root：`~/.dsh/bot` 与 `$DSH_HOME/bot` 的 relPath 都叫 `bot`，只按字符串匹配会
 * 把两个物理目录当成同一个区域（双 root 同名）。三参签名是正式契约；两参重载等价于
 * `root='osHome'`，仅为旧调用点保留。
 */
export function areaOfPath(
  entries: readonly { source: PluginDataSource; area: PluginDataArea }[],
  root: PluginDataRoot,
  rel: string,
): { source: PluginDataSource; area: PluginDataArea } | null;
export function areaOfPath(
  entries: readonly { source: PluginDataSource; area: PluginDataArea }[],
  rel: string,
): { source: PluginDataSource; area: PluginDataArea } | null;
export function areaOfPath(
  entries: readonly { source: PluginDataSource; area: PluginDataArea }[],
  rootOrRel: PluginDataRoot | string,
  maybeRel?: string,
): { source: PluginDataSource; area: PluginDataArea } | null {
  let root: PluginDataRoot;
  let rel: string;
  if (maybeRel === undefined) {
    root = 'osHome';
    rel = rootOrRel as string;
  } else {
    root = rootOrRel as PluginDataRoot;
    rel = maybeRel;
  }
  const norm = normalizeHomeRel(rel);
  if (norm === null) return null;
  let best: { source: PluginDataSource; area: PluginDataArea } | null = null;
  for (const entry of entries) {
    if (entry.area.root !== root) continue;
    if (!relInArea(entry.area, norm)) continue;
    if (isExcludedRel(entry.area, norm)) continue;
    if (best === null || entry.area.relPath.length > best.area.relPath.length) best = entry;
  }
  return best;
}

/** 被内置区域挡掉的声明区域（报告与诊断用：含所属 root 与命中的内置来源） */
export interface PluginDataShadow {
  readonly pkg: string;
  readonly path: string;
  readonly root: PluginDataRoot;
  readonly shadowedBy: {
    readonly sourceId: string;
    readonly root: PluginDataRoot;
    readonly relPath: string;
  };
}

/** 重叠消解结果：保留下来的声明来源 / 整条被挡掉的来源 / 逐区域命中明细 */
export interface PluginDataOverlapResult {
  readonly kept: PluginDataSource[];
  readonly dropped: PluginDataSource[];
  readonly shadowed: PluginDataShadow[];
}

interface BuiltinCoverEntry {
  readonly sourceId: string;
  readonly root: PluginDataRoot;
  readonly relPath: string;
}

/** 内置区域的覆盖集：按 root 分组，只收「可收集」角色（cache 不产生覆盖） */
function builtinCoverage(builtin: readonly PluginDataSource[]): {
  osHome: BuiltinCoverEntry[];
  dshHome: BuiltinCoverEntry[];
  absolute: BuiltinCoverEntry[];
} {
  const cover = {
    osHome: [] as BuiltinCoverEntry[],
    dshHome: [] as BuiltinCoverEntry[],
    absolute: [] as BuiltinCoverEntry[],
  };
  for (const source of builtin) {
    for (const area of source.areas) {
      // 内置 cache 是「知道但不带」，不得挡住用户对同一路径的声明（计划 D2a）。
      if (sectionOfRole(area.role) === null) continue;
      if (area.root === 'absolute') {
        cover.absolute.push({ sourceId: source.id, root: 'absolute', relPath: area.relPath });
        continue;
      }
      const rel = normalizeHomeRel(area.relPath);
      if (rel === null) continue;
      const entry: BuiltinCoverEntry = { sourceId: source.id, root: area.root, relPath: rel };
      if (area.root === 'dshHome') cover.dshHome.push(entry);
      else cover.osHome.push(entry);
    }
  }
  return cover;
}

/** rel 是否被任一同 root 的内置区域覆盖（含其子树），命中返回命中的内置来源 */
function coveredBy(rel: string, bases: readonly BuiltinCoverEntry[]): BuiltinCoverEntry | null {
  for (const base of bases) {
    if (isRelWithin(rel, base.relPath)) return base;
  }
  return null;
}

/* ---------------------------------------------- P1-2 全来源 owner 收敛 */

/** 来源类别：内置 / 插件自述声明 / 主目录外绝对路径 */
export type CoverageClass = 'builtin' | 'declared' | 'absolute';

/** 一组覆盖集：osHome 与 dshHome 必须分开（同名路径是两个物理目录） */
export interface CoverageSet {
  readonly osHome: readonly string[];
  readonly dshHome: readonly string[];
  readonly absolute: readonly string[];
}

/** 三分组覆盖集：内置 / 声明 / absolute，各自独立（这一层只做归类，不做优先级） */
export interface OwnerCoverage {
  readonly builtin: CoverageSet;
  readonly declared: CoverageSet;
  readonly absolute: CoverageSet;
}

/** 区域属于哪一类：绝对路径优先（它可能来自任何来源），其余按来源是否自述 */
export function coverageClassOf(source: PluginDataSource, area: PluginDataArea): CoverageClass {
  if (area.root === 'absolute') return 'absolute';
  return source.id.startsWith('declared:') ? 'declared' : 'builtin';
}

/**
 * 覆盖集三分组（`P1-2`）。
 *
 * 与旧的 `builtinCoverage` 的差别：那个只回答「内置挡住了哪些声明」，把「声明之间也互相
 * 重叠」「absolute 区域既可能来自内置也可能来自声明」两种情况丢在了视野外。这里先按类别把
 * 覆盖面摊平，优先级由 `convergeOwners` 单独决定 —— 归类与裁决分开，报告才能解释「谁盖了谁」。
 *
 * 只收「可收集角色」（cache 不产生覆盖）：cache 是「知道但不带」，不得挡住别人对同一路径的声明。
 */
export function ownerCoverage(sources: readonly PluginDataSource[]): OwnerCoverage {
  const empty = (): { osHome: string[]; dshHome: string[]; absolute: string[] } =>
    ({ osHome: [], dshHome: [], absolute: [] });
  const out = { builtin: empty(), declared: empty(), absolute: empty() };
  for (const source of sources) {
    for (const area of source.areas) {
      if (sectionOfRole(area.role) === null) continue;
      const bucket = out[coverageClassOf(source, area)];
      if (area.root === 'absolute') {
        const abs = normalizeStoredAbsolute(area.relPath);
        if (abs !== null) bucket.absolute.push(abs);
        continue;
      }
      const rel = normalizeHomeRel(area.relPath);
      if (rel === null) continue;
      if (area.root === 'dshHome') bucket.dshHome.push(rel);
      else bucket.osHome.push(rel);
    }
  }
  return out;
}

/** 一条被收敛掉的区域（报告用：谁被谁盖了，不静默挑一个） */
export interface OwnerConvergenceDrop {
  readonly sourceId: string;
  readonly pkg: string;
  readonly root: PluginDataRoot;
  readonly relPath: string;
  readonly class: CoverageClass;
  /** 胜出者的来源 id（报告必须点名，用户才知道数据去了哪） */
  readonly claimedBy: string;
}

/** 收敛结果：存活来源 / 整条消失的来源 / 逐区域明细 */
export interface OwnerConvergenceResult {
  readonly kept: PluginDataSource[];
  readonly dropped: PluginDataSource[];
  readonly drops: readonly OwnerConvergenceDrop[];
}

/** 优先级：内置 > 声明 > absolute（同组内先到者胜；内置优先级保留是计划明写的） */
const COVERAGE_PRECEDENCE: Record<CoverageClass, number> = { builtin: 0, declared: 1, absolute: 2 };

/**
 * 全来源 owner 收敛（`P1-2`）。
 *
 * 规则：同一 `root + relPath` 只留一个来源，按 `COVERAGE_PRECEDENCE` 裁决；同类别内先到者胜。
 * **每一次丢都产出一条 `OwnerConvergenceDrop`**，点名胜出者 —— 计划要求「双 owner 可解释」，
 * 静默挑一个会让同一份数据在两台机器上进不同分区，且用户看不到它去哪了。
 *
 * 注意：`ownerOfRef` 遇到跨来源同路径会抛错（那是收集期的最后一道保险）。收敛器负责在
 * **收集之前**把这种重复消解掉，两者配合而不是互相替代。
 */
export function convergeOwners(sources: readonly PluginDataSource[]): OwnerConvergenceResult {
  const winner = new Map<string, { source: PluginDataSource; area: PluginDataArea; class: CoverageClass }>();
  const drops: OwnerConvergenceDrop[] = [];
  const droppedKeys = new Set<string>();
  for (const source of sources) {
    const pkg = source.packages[0] ?? source.id;
    for (const area of source.areas) {
      const key = area.root + '\u0000' + area.relPath;
      const cls = coverageClassOf(source, area);
      const current = winner.get(key);
      if (current === undefined) {
        winner.set(key, { source, area, class: cls });
        continue;
      }
      const challengerWins = COVERAGE_PRECEDENCE[cls] < COVERAGE_PRECEDENCE[current.class];
      const loser = challengerWins
        ? { source: current.source, area: current.area, class: current.class, sourceId: current.source.id }
        : { source, area, class: cls, sourceId: source.id };
      if (challengerWins) winner.set(key, { source, area, class: cls });
      drops.push({
        sourceId: loser.sourceId,
        pkg,
        root: area.root,
        relPath: area.relPath,
        class: loser.class,
        claimedBy: winner.get(key)!.source.id,
      });
      droppedKeys.add(loser.sourceId + '\u0000' + area.root + '\u0000' + area.relPath);
    }
  }
  const kept: PluginDataSource[] = [];
  const dropped: PluginDataSource[] = [];
  for (const source of sources) {
    const areas = source.areas.filter((area) =>
      !droppedKeys.has(source.id + '\u0000' + area.root + '\u0000' + area.relPath));
    if (areas.length === 0 && source.areas.length > 0) dropped.push(source);
    else kept.push(areas.length === source.areas.length ? source : { ...source, areas });
  }
  return { kept, dropped, drops };
}

/**
 * 内置区域已覆盖路径上的声明消解（计划 §3.1 D2a）。
 *
 * 规则：同一物理目录不得被两个来源同时认领 —— 内置已覆盖的路径上，用户声明的区域丢弃并
 * 记一条 shadow；只有「可收集角色」（sectionOfRole !== null）的内置区域产生覆盖，内置
 * cache 不挡声明。声明相对 OS home 时，若 `prefix` 已知（dshHome 在 OS home 内的相对前缀），
 * 先换算到 dshHome 再比；换算不命中（`.dshx/...`、段边界外）就保留，绝不按字符串前缀猜。
 *
 * 返回值采用「kept / dropped / shadowed」三态：
 *  - kept：至少还有一个区域存活的声明来源（areas 已剥掉被挡区域）；
 *  - dropped：所有区域都被挡掉、整条不再出现的声明来源；
 *  - shadowed：逐区域的命中明细（pkg = 首个包名，path = 用户声明的原始 relPath）。
 * 声明区域覆盖内置区域的反向情况（例如声明整个 `.dsh`）不在本函数拆分范围 —— 计划只要求
 * 处理「内置已覆盖路径上的声明」，拆子树需要新的采集语义，留给后续步骤。
 */
export function resolveDeclaredOverlaps(
  builtin: readonly PluginDataSource[],
  declared: readonly PluginDataSource[],
  prefix: string | null = null,
): PluginDataOverlapResult {
  const cover = builtinCoverage(builtin);
  const prefixRel = prefix === null ? null : prefix === '' ? '' : normalizeHomeRel(prefix);
  const kept: PluginDataSource[] = [];
  const dropped: PluginDataSource[] = [];
  const shadowed: PluginDataShadow[] = [];
  for (const source of declared) {
    const pkg = source.packages[0] ?? source.id;
    const remaining: PluginDataArea[] = [];
    for (const area of source.areas) {
      let covered: BuiltinCoverEntry | null = null;
      if (area.root === 'absolute') {
        covered = coveredBy(area.relPath, cover.absolute);
      } else {
        const rel = normalizeHomeRel(area.relPath);
        if (rel !== null) {
          if (area.root === 'dshHome') {
            covered = coveredBy(rel, cover.dshHome);
            if (covered === null && prefixRel !== null) {
              const asOsHome = prefixRel === '' ? rel : prefixRel + '/' + rel;
              covered = coveredBy(asOsHome, cover.osHome);
            }
          } else {
            covered = coveredBy(rel, cover.osHome);
            if (covered === null && prefixRel !== null) {
              // A 声明落在 $DSH_HOME 内：换算成 dshHome 相对再看内置是否已覆盖。
              const mapped = dshHomeRelOfOsHomeRel(prefixRel, rel);
              if (mapped !== null && mapped !== '') covered = coveredBy(mapped, cover.dshHome);
            }
          }
        }
      }
      if (covered !== null) {
        shadowed.push({
          pkg,
          path: area.relPath,
          root: area.root,
          shadowedBy: {
            sourceId: covered.sourceId,
            root: covered.root,
            relPath: covered.relPath,
          },
        });
      } else {
        remaining.push(area);
      }
    }
    if (remaining.length === 0) dropped.push(source);
    else kept.push({ ...source, areas: remaining });
  }
  return { kept, dropped, shadowed };
}

/**
 * C 类（第三方插件自带、落在 `$DSH_HOME/plugin-data/<pkg>/` 下）的预留根来源。
 *
 * 形状固定为三段：`plugin-data/<pkg>` 是 config（并排除 assets/cache 子树）、
 * `.../assets` 是 assets、`.../cache` 是 cache（只报告不收录）。包名必须是合法 npm 名
 * （小写、可带 @scope/），非法包名直接丢弃 —— 包名要拼进磁盘路径，`..`、反斜杠与绝对
 * 路径形态一律不猜。同名包按首次出现去重。
 */
/**
 * dshHome 根下被内置来源认领的顶层目录名（S3：extras 让位的静态依据）。
 *
 * 纯函数、只看内置来源表：动态声明的区域要等扫描后才知，不能进这条静态判据。
 */
/** C 方案的预留根（DSH home 下的顶层目录名）：pluginData 的区域族，不是任何插件的数据目录 */
export const RESERVED_PLUGIN_DATA_ROOT = 'plugin-data';
/**
 * extras 必须让位的 `$DSH_HOME` 顶层段。
 *
 * `prefix` 是本机「OS home → $DSH_HOME」的相对前缀（`dshHomePrefixInOsHome` 的结果）：
 * 传了就**同时**把 osHome 区域换算进 dshHome 命名空间 —— 当 `$DSH_HOME` 落在系统家目录
 * 里面时（默认 `~/.dsh` 就是），`.dsh/xxx` 与 `xxx` 指的是同一块数据；只认 dshHome 区域
 * 会让 pluginData 收 `xxx`、extras 又收一遍 `.dsh/xxx`（审计 AU-4 的双收）。
 * 缺省 null = 不换算（静态清单口径，供源码级守卫与本机无关的场景用）。
 */
export function claimedDshHomeTopLevels(
  sources: readonly PluginDataSource[] = BUILTIN_PLUGIN_DATA_SOURCES,
  prefix: string | null = null,
): string[] {
  // C 方案的预留根不是「来源区域」，但同样归 pluginData 管：一并让位，别让它落进 extras。
  const out = new Set<string>([RESERVED_PLUGIN_DATA_ROOT]);
  for (const source of sources) {
    for (const area of source.areas) {
      const rel = area.root === 'dshHome'
        ? area.relPath
        : (prefix === null ? null : dshHomeRelOfOsHomeRel(prefix, area.relPath));
      if (rel === null) continue;
      const top = rel.split('/')[0];
      if (top !== undefined && top !== '') out.add(top);
    }
  }
  return [...out].sort();
}
/** 预留根清单的读取上限（超过即停并报码：目录可能被其它进程灌满，遍历成本不受控） */
export const RESERVED_ROOT_MAX_ENTRIES = 1000;

/**
 * 声明区域规模软上限（P2-11 / F4-16，由 `node scripts/bench-area-scale.mjs` 实测定值）：
 * 压测 parseDeclaredAreas + convergeOwners + parentDeductions + areasForSection：
 *   10 areas   → P50 0.08ms / P99 0.67ms
 *   50 areas   → P50 0.35ms / P99 0.93ms
 *   100 areas  → P50 0.65ms / P99 0.81ms
 *   200 areas  → P50 2.23ms / P99 2.33ms
 *   500 areas  → P50 17.83ms / P99 23.42ms
 *   1000 areas → P50 65.72ms / P99 68.89ms（越过 50ms 交互预算拐点）
 * 据此把单包上限设 100（P99 < 1ms）、跨包总上限设 500（P99 < 25ms），超限截断并告警。
 */
export const MAX_DECLARED_AREAS_PER_PACKAGE = 100;
export const MAX_TOTAL_DECLARED_AREAS = 500;

export function reservedRootSources(packageNames: readonly string[]): PluginDataSource[] {
  const out: PluginDataSource[] = [];
  const seen = new Set<string>();
  for (const name of packageNames) {
    if (typeof name !== 'string' || !isNpmPackageName(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    const base = 'plugin-data/' + name;
    out.push({
      id: 'reserved:' + name,
      packages: [name],
      evidence: 'fixture',
      areas: [
        { root: 'dshHome', relPath: base, role: 'config', excludeRel: ['assets', 'cache'] },
        { root: 'dshHome', relPath: base + '/assets', role: 'assets' },
        { root: 'dshHome', relPath: base + '/cache', role: 'cache' },
      ],
    });
  }
  return out;
}

/** npm 包名（含 scope）的保守形状：全小写；不含 `/` 以外的路径分隔符；拒绝 `.`/`..` 段 */
function isNpmPackageName(name: string): boolean {
  if (name.includes('..') || name.includes('\\')) return false;
  return /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name);
}

/** 自述声明里被丢弃的一条区域（path 仅用于报告，可能是非字符串的原值） */
export interface PluginDataDroppedArea {
  readonly path: string;
  /**
   * not-an-object：条目不是对象；reserved-prefix：path 以 dshHome 保留前缀 `@$` 开头；
   * invalid-path：路径形状非法；invalid-id：声明了 id 但形状非法；
   * duplicate-id：同一来源内 id 重复（保留先出现的）；
   * unknown-parent：`parent` 指向的 id 不存在（或父自己没写 id）；
   * parent-cycle：`parent` 链成环；parent-not-ancestor：拼出来不在父之下；
   * parent-is-cache：父区域是缓存（缓存不进包，没有可划分的东西）；
   * id-required：`allowOutsideHome: true` 却没有最终身份
   */
  readonly reason:
    | 'not-an-object'
    | 'reserved-prefix'
    | 'invalid-path'
    | 'invalid-id'
    | 'duplicate-id'
    | 'unknown-parent'
    | 'parent-cycle'
    | 'parent-not-ancestor'
    | 'parent-is-cache'
    | 'id-required';
}

/**
 * 声明条目合法的 12 个契约字段名（`P1-10` 未知键差集；与 `docs/contracts/plugin-data-declaration.md` 同口径）。
 */
export const KNOWN_DECLARED_AREA_KEYS: ReadonlySet<string> = new Set([
  'path', 'role', 'backup', 'id', 'parent', 'include', 'exclude', 'env', 'required', 'label',
  'resolve', 'allowOutsideHome',
]);

/**
 * 声明里「写了但不会生效」的**单项 / 字段**（`include` / `exclude` 里的非法路径、`env` 里的非字符串、
 * `role` / `backup` / `required` / `label` / `resolve` / `allowOutsideHome` 非法值、或未知键）。
 *
 * 为什么不能进 `dropped`：区域本身仍然有效，只是少了或降级了某条规则。把它们混进 dropped 会让调用方
 * 报成「这条区域被丢弃」，反而误导作者去删区域。但也不能静默兜底/忽略 —— 写错必须有可见线索。
 */
export interface PluginDataDeclaredWarning {
  /** 所在区域的 relPath（定位用，不是原值） */
  readonly path: string;
  /**
   * `include`/`exclude`/`env`：单项非法或非数组，区域保留、该项丢弃；
   * `resolve`/`allowOutsideHome`/`role`/`backup`/`required`/`label`：字段级非法，区域保留、按缺省处理；
   * `unknownKey`：声明对象里出现未知键（拼错字段名等），value 记录原键名。
   */
  readonly field:
    | 'include' | 'exclude' | 'env'
    | 'resolve' | 'allowOutsideHome'
    | 'role' | 'backup' | 'required' | 'label'
    | 'unknownKey';
  /** 原值，只用于报告（`describeDeclaredPath` 的结果，或未知键名） */
  readonly value: string;
}

/** 逐区域解析结果：areas 是合法区域（与 source.areas 同一数组），source 全非法时为 null */
export interface ParsedDeclaredAreas {
  readonly source: PluginDataSource | null;
  readonly areas: readonly PluginDataArea[];
  readonly dropped: readonly PluginDataDroppedArea[];
  /** 写了但不生效的单项（见 {@link PluginDataDeclaredWarning}）；区域仍保留 */
  readonly warnings: readonly PluginDataDeclaredWarning[];
  /** 因超过单项上限而被截断未展开的告警条数（绝不静默截断） */
  readonly warningsOverflow: number;
  /** P2-11：超过 MAX_DECLARED_AREAS_PER_PACKAGE 被截断的条目数（绝不静默丢弃） */
  readonly areasTruncated: number;
}

/** 把声明里的 path 原值变成可读的报告文本（不回读、不修正；toString 抛错时退回空串） */
function describeDeclaredPath(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return String(value);
  } catch {
    return '';
  }
}

/** 显示名的长度上限（界面一行放得下；超出按非法处理，不截断也不丢区域） */
const MAX_AREA_LABEL_CHARS = 40;

/**
 * 归一化声明方的显示名：**只影响文案**，所以形状不合就当成「没写」—— 不丢区域、不猜修正。
 * 拒绝：非字符串 / 空白 / 含控制字符（换行会把界面撑破）/ 超过 40 字符。
 */
function normalizeAreaLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '' || text.length > MAX_AREA_LABEL_CHARS) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return undefined;
  return text;
}

/**
 * 归一化声明方的稳定身份：小写字母/数字开头，其余只允许小写字母、数字、`.`、`_`、`-`，
 * 总长 1–40。
 *
 * 形状非法返回 null（调用方据此丢弃**整条区域**：身份是勾选状态的锚，静默改名会让用户
 * 的勾选悄悄漂到另一块数据上）。
 */
export function normalizeAreaId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || text.length > 40) return null;
  return /^[a-z0-9][a-z0-9._-]*$/.test(text) ? text : null;
}

/** 一份声明里允许点名的单项告警上限（一条坏声明不该把报告撑到几千行） */
const MAX_DECLARED_WARNINGS = 20;

interface WarningSink {
  readonly list: PluginDataDeclaredWarning[];
  overflow: number;
}

function pushDeclaredWarning(
  sink: WarningSink,
  next: PluginDataDeclaredWarning,
): void {
  if (sink.list.length >= MAX_DECLARED_WARNINGS) {
    sink.overflow += 1;
    return;
  }
  sink.list.push(next);
}

/**
 * 收集 `include` / `exclude`：合法项归一化后保留，非法项进 warnings 点名。
 *
 * 为什么逐项判而不是一次 `map(...).filter(...)`：`filter` 会让 `exclude: ["cache/"]` 这条规则
 * 整个消失，且没有任何可见痕迹 —— 作者以为排掉了缓存，包里照样有（静默失效比报错更贵）。
 */
function collectPatterns(
  raw: unknown,
  field: 'include' | 'exclude',
  path: string,
  warnings: WarningSink,
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    pushDeclaredWarning(warnings, { path, field, value: describeDeclaredPath(raw) });
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    const norm = normalizeHomeRel(item);
    if (norm === null) pushDeclaredWarning(warnings, { path, field, value: describeDeclaredPath(item) });
    else out.push(norm);
  }
  return out;
}

/** 收集 `env`：空串等于「没设」（正常语义，不告警），非字符串/非数组才是写错了 */
function collectEnvNames(
  raw: unknown,
  path: string,
  warnings: WarningSink,
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    pushDeclaredWarning(warnings, { path, field: 'env', value: describeDeclaredPath(raw) });
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      if (item !== '') out.push(item);
      continue;
    }
    pushDeclaredWarning(warnings, { path, field: 'env', value: describeDeclaredPath(item) });
  }
  return out;
}

/** rel 是否落在任一条 `prefixes` 之下（完整路径段边界；空清单 = 全部命中） */
export function isWithinAnyPrefix(rel: string, prefixes: readonly string[]): boolean {
  if (prefixes.length === 0) return true;
  for (const prefix of prefixes) {
    if (isRelWithin(rel, prefix)) return true;
  }
  return false;
}

/**
 * 解析一个已安装插件 package.json 里的自述声明（dsh.dataDirs），**逐区域**判定。
 *
 * 契约（对外文档见 docs/contracts/plugin-data-declaration.md）：
 *   { "dsh": { "dataDirs": [ { "path": ".my-plugin", "role": "config", "env": ["MY_PLUGIN_DIR"] } ] } }
 *
 * 与旧 parseDeclaredDataDirs 的差别：单个区域非法只丢该条（进 dropped），合法区域照常保留，
 * 不再「一条坏声明作废整包」。形状不认识（manifest/dsh/dataDirs 不是对象或数组）仍返回
 * source: null 且 dropped 为空 —— 那是「没有声明」，不是「声明坏了」。
 * role 缺省 config（只认 assets/cache）；`include`/`exclude` 里的非法路径、`env` 里的非字符串
 * 逐项进 `warnings`（区域照常保留，不再静默过滤 —— 作者写了 `exclude: ["cache/"]` 必须能看见它没生效）。
 * 新字段（都可不写）：`id`（稳定身份，形状非法或同源重复 → 整条丢弃）、`backup`（take/skip，
 * 与 role 正交）、`include`（只收这些子路径）、`required`
 * （没有就在导出时告警）。
 * path 以 dshHome 保留前缀 `@$` 开头的区域整条丢弃（reason: 'reserved-prefix'），不剥前缀猜根。
 */
export function parseDeclaredAreas(packageName: string, manifest: unknown): ParsedDeclaredAreas {
  const empty: ParsedDeclaredAreas = { source: null, areas: [], dropped: [], warnings: [], warningsOverflow: 0, areasTruncated: 0 };
  if (manifest === null || typeof manifest !== 'object') return empty;
  const dsh = (manifest as { dsh?: unknown }).dsh;
  if (dsh === null || typeof dsh !== 'object') return empty;
  const raw = (dsh as { dataDirs?: unknown }).dataDirs;
  if (!Array.isArray(raw) || raw.length === 0) return empty;
  const areasTruncated = Math.max(0, raw.length - MAX_DECLARED_AREAS_PER_PACKAGE);
  const capped = areasTruncated > 0 ? raw.slice(0, MAX_DECLARED_AREAS_PER_PACKAGE) : raw;

  /** 第一遍的结果：形状已校验，但 `path` 还没按父解析 */
  interface Draft {
    /** 无 parent 时是最终 home 相对路径；有 parent 时是**相对父**的段 */
    readonly path: string;
    readonly role: PluginDataRole;
    readonly backup: PluginDataBackup;
    readonly declaredId?: string;
    readonly parentId?: string;
    readonly includes: readonly string[];
    readonly excludes: readonly string[];
    readonly envOverrides: readonly string[];
    readonly required: boolean;
    readonly label?: string;
    readonly resolve?: PluginDataResolve;
    readonly allowOutsideHome: boolean;
  }

  const drafts: Draft[] = [];
  const dropped: PluginDataDroppedArea[] = [];
  const warningSink: WarningSink = { list: [], overflow: 0 };
  /** 手写 id → drafts 下标。派生身份含 `/`，不进这张表 —— 它不能被 `parent` 引用。 */
  const byId = new Map<string, number>();

  for (let index = 0; index < capped.length; index += 1) {
    const item = capped[index];
    if (item === null || typeof item !== 'object') {
      dropped.push({ path: `(dataDirs[${index}])`, reason: 'not-an-object' });
      continue;
    }
    const rec = item as {
      path?: unknown; role?: unknown; backup?: unknown; id?: unknown; parent?: unknown;
      include?: unknown; required?: unknown; env?: unknown; exclude?: unknown; label?: unknown;
      resolve?: unknown; allowOutsideHome?: unknown;
    };
    // `@$` 是 dshHome 的保留前缀：自述声明一律相对 OS home，出现该前缀说明条目在试探编码空间，
    // 整条丢弃（不剥前缀、不猜根），避免与 dshHome 区域撞同一身份。
    if (typeof rec.path === 'string' && rec.path.trim().startsWith('@$')) {
      dropped.push({ path: rec.path, reason: 'reserved-prefix' });
      continue;
    }
    const relPath = normalizeHomeRel(rec.path);
    if (relPath === null) {
      dropped.push({ path: describeDeclaredPath(rec.path), reason: 'invalid-path' });
      continue;
    }
    for (const key of Object.keys(item as Record<string, unknown>)) {
      if (!KNOWN_DECLARED_AREA_KEYS.has(key)) {
        pushDeclaredWarning(warningSink, { path: relPath, field: 'unknownKey', value: key });
      }
    }
    let role: PluginDataRole = 'config';
    if (rec.role !== undefined) {
      if (rec.role === 'config' || rec.role === 'assets' || rec.role === 'cache') {
        role = rec.role;
      } else {
        pushDeclaredWarning(warningSink, { path: relPath, field: 'role', value: describeDeclaredPath(rec.role) });
      }
    }
    let backup: PluginDataBackup = 'take';
    if (rec.backup !== undefined) {
      if (rec.backup === 'take' || rec.backup === 'skip') {
        backup = rec.backup;
      } else {
        pushDeclaredWarning(warningSink, { path: relPath, field: 'backup', value: describeDeclaredPath(rec.backup) });
      }
    }
    let required = false;
    if (rec.required !== undefined) {
      if (typeof rec.required === 'boolean') required = rec.required;
      else pushDeclaredWarning(warningSink, { path: relPath, field: 'required', value: describeDeclaredPath(rec.required) });
    }
    const label = normalizeAreaLabel(rec.label);
    if (rec.label !== undefined && label === undefined) {
      pushDeclaredWarning(warningSink, { path: relPath, field: 'label', value: describeDeclaredPath(rec.label) });
    }
    const declaredId = rec.id === undefined ? null : normalizeAreaId(rec.id);
    if (rec.id !== undefined && declaredId === null) {
      dropped.push({ path: relPath, reason: 'invalid-id' });
      continue;
    }
    if (declaredId !== null && byId.has(declaredId)) {
      dropped.push({ path: relPath, reason: 'duplicate-id' });
      continue;
    }
    // `parent` 只认声明过的**手写** id：派生身份随路径变，拿它当锚会把两处改动绑在一起。
    let parentId: string | undefined;
    if (rec.parent !== undefined) {
      const norm = typeof rec.parent === 'string' ? normalizeAreaId(rec.parent) : null;
      if (norm === null) {
        dropped.push({ path: relPath, reason: 'unknown-parent' });
        continue;
      }
      parentId = norm;
    }
    const includes = collectPatterns(rec.include, 'include', relPath, warningSink);
    const envOverrides = collectEnvNames(rec.env, relPath, warningSink);
    const excludes = collectPatterns(rec.exclude, 'exclude', relPath, warningSink);
    // `resolve` 非法只丢这个字段（区域仍在，退回用 path），不像 path 非法那样整条丢。
    let resolve: PluginDataResolve | undefined;
    if (rec.resolve !== undefined) {
      const from = typeof rec.resolve === 'object' && rec.resolve !== null
        ? normalizeResolveFrom((rec.resolve as { from?: unknown }).from)
        : null;
      const key = typeof rec.resolve === 'object' && rec.resolve !== null
        ? (rec.resolve as { key?: unknown }).key
        : undefined;
      const keyOk = typeof key === 'string' && key.trim() !== '' && key.trim().length <= 64
        && !/[\u0000-\u001f]/.test(key);
      if (from !== null && keyOk) resolve = { from, key: (key as string).trim() };
      else pushDeclaredWarning(warningSink, { path: relPath, field: 'resolve', value: describeDeclaredPath(rec.resolve) });
    }
    let allowOutsideHome = false;
    if (rec.allowOutsideHome !== undefined) {
      if (rec.allowOutsideHome === true) allowOutsideHome = true;
      else if (rec.allowOutsideHome !== false) {
        pushDeclaredWarning(warningSink, {
          path: relPath,
          field: 'allowOutsideHome',
          value: describeDeclaredPath(rec.allowOutsideHome),
        });
      }
    }
    if (declaredId !== null) byId.set(declaredId, drafts.length);
    drafts.push({
      path: relPath,
      role,
      backup,
      ...(declaredId !== null ? { declaredId } : {}),
      ...(parentId !== undefined ? { parentId } : {}),
      includes,
      excludes,
      envOverrides,
      required,
      ...(label !== undefined ? { label } : {}),
      ...(resolve !== undefined ? { resolve } : {}),
      allowOutsideHome,
    });
  }

  type Final =
    | { readonly relPath: string; readonly areaId?: string }
    | { readonly reason: 'unknown-parent' | 'parent-cycle' | 'parent-not-ancestor' | 'parent-is-cache' };
  const memo = new Map<number, Final>();

  /**
   * 第二遍：沿 `parent` 链求最终路径与身份。
   *
   * 必须递归而不是「按数组顺序一遍过」：子可以出现在父之前，父子还可能多级。
   * 环用调用栈上的集合判（不用深度计数 —— 深度计数要靠上限猜，环是确定的）。
   */
  const finalOf = (i: number, stack: ReadonlySet<number>): Final => {
    const cached = memo.get(i);
    if (cached !== undefined) return cached;
    if (stack.has(i)) return { reason: 'parent-cycle' };
    const d = drafts[i] as Draft;
    let out: Final;
    if (d.parentId === undefined) {
      out = { relPath: d.path, ...(d.declaredId !== undefined ? { areaId: d.declaredId } : {}) };
    } else {
      const parentIndex = byId.get(d.parentId);
      if (parentIndex === undefined) out = { reason: 'unknown-parent' };
      else if ((drafts[parentIndex] as Draft).role === 'cache') out = { reason: 'parent-is-cache' };
      else {
        const parentFinal = finalOf(parentIndex, new Set([...stack, i]));
        if ('reason' in parentFinal) out = parentFinal;
        else {
          const childRel = parentFinal.relPath + '/' + d.path;
          if (childRel === parentFinal.relPath || !isRelWithin(childRel, parentFinal.relPath)) {
            out = { reason: 'parent-not-ancestor' };
          } else {
            const seg = childRel.slice(parentFinal.relPath.length + 1);
            const derived = parentFinal.areaId === undefined
              ? undefined
              : parentFinal.areaId + '/' + seg;
            const identity = d.declaredId ?? derived;
            out = { relPath: childRel, ...(identity !== undefined ? { areaId: identity } : {}) };
          }
        }
      }
    }
    memo.set(i, out);
    return out;
  };

  const areas: PluginDataArea[] = [];
  for (let i = 0; i < drafts.length; i += 1) {
    const d = drafts[i] as Draft;
    const fin = finalOf(i, new Set<number>());
    if ('reason' in fin) {
      dropped.push({ path: d.path, reason: fin.reason });
      continue;
    }
    // 主目录外的位置无法用路径拼出稳定身份（换个盘就换身份），所以必须由作者给 id。
    if (d.allowOutsideHome && fin.areaId === undefined) {
      dropped.push({ path: fin.relPath, reason: 'id-required' });
      continue;
    }
    areas.push({
      root: 'osHome',
      relPath: fin.relPath,
      role: d.role,
      ...(d.backup === 'skip' ? { backup: d.backup } : {}),
      ...(fin.areaId !== undefined ? { areaId: fin.areaId } : {}),
      ...(d.declaredId !== undefined ? { declaredId: d.declaredId } : {}),
      ...(d.parentId !== undefined ? { parentId: d.parentId } : {}),
      ...(d.resolve !== undefined ? { resolve: d.resolve } : {}),
      ...(d.allowOutsideHome ? { allowOutsideHome: true } : {}),
      ...(d.includes.length > 0 ? { includeRel: d.includes } : {}),
      ...(d.required ? { required: true } : {}),
      ...(d.label !== undefined ? { label: d.label } : {}),
      ...(d.envOverrides.length > 0 ? { envOverrides: d.envOverrides } : {}),
      ...(d.excludes.length > 0 ? { excludeRel: d.excludes } : {}),
    });
  }
  const source: PluginDataSource | null = areas.length === 0
    ? null
    : { id: 'declared:' + packageName, packages: [packageName], evidence: 'documented', areas };
  return { source, areas, dropped, warnings: warningSink.list, warningsOverflow: warningSink.overflow, areasTruncated };
}

/**
 * 旧契约薄包装：形状不认识或**任一区域非法** → 整条 null（parseDeclaredDataDirs 的历史语义）。
 *
 * 收集侧已改用 scanDeclaredDataSources 的逐区域口径，本函数现在只有测试在用（钉住历史
 * 语义），新代码应改用 parseDeclaredAreas 拿到逐区域明细。这里只做转调，不复制解析逻辑，
 * 避免两套语义分叉。
 */
export function parseDeclaredDataDirs(packageName: string, manifest: unknown): PluginDataSource | null {
  const parsed = parseDeclaredAreas(packageName, manifest);
  if (parsed.dropped.length > 0) return null;
  return parsed.source;
}
