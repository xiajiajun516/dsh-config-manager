/**
 * 核心引擎契约类型（对齐 Docs/design/architecture.md §13.2/§13.3/§13.5）。
 *
 * 关键解耦原则：核心引擎只依赖这里的接口，绝不 import DSH 运行时包。
 * HostContext 是 m3 定义、m5 实现的 DSH Service 门面（研究报告 §3.2 的叶子方法最小集），
 * 测试用内存 mock 即可驱动完整导出→导入往返。
 */
import type {
  EncryptionInfo, Manifest, ManifestCustomDataRule, ManifestCustomDataSkipped, SectionId, WorkspaceRecord,
} from '../schema/types.ts';
import type { TombstoneKind } from '../schema/tombstones.ts';
import type { MutationLockPort } from '../utils/env-lock.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import type { PatchChainRead, PatchWriteOutcome } from './patch-chain.ts';
import type { Logger } from '../utils/logger.ts';
import type { PathMapping } from '../utils/paths.ts';
import type { SecretScanner, SensitiveHit } from '../security/secret-scanner.ts';
import type { JournalStepRecord } from './journal.ts';
import { zhMsg } from './messages.ts';
import type { MsgFunc } from './messages.ts';

/* ---------------- 导出选项与分区产出 ---------------- */

export interface ExportOptions {
  /** 是否包含真实秘密（必须配合 encryption 提供者；缺省 false = 只导状态） */
  includeSecrets: boolean;
  /** 仅导出指定分区（缺省 = 全部默认包含分区） */
  only?: SectionId[];
  /**
   * 条目级选择（Phase 1）：分区 → 允许导出的「最小可拆单元」id 白名单。
   *
   * 语义（三分，必须严格区分）：
   *  - 键**缺省** → 该分区全量导出（向后兼容：旧调用方零改动，行为与改造前完全一致）；
   *  - 键存在且为**空数组** → 该分区整体不导出（等价于未勾选该分区；Exporter 在选定阶段即剔除，
   *    不会产出空载荷分区，manifest.sections 相应为 false）；
   *  - 键存在且非空 → 只导出白名单内的单元，其余单元被剔除。
   *
   * 单元 id 由 ConfigAdapter.listUnits() 声明（规则见 adapters/units.ts）——
   * 未实现 listUnits 的分区不可细分，传入白名单一律忽略（保持全量）。
   */
  includeItems?: Partial<Record<SectionId, string[]>>;
  /**
   * 会话分区按数量筛选（issue #39 Feature 1；**键缺省 = 现有行为**，旧调用方零改动）。
   *
   * 语义（档位与宿主界面一致）：
   *  - 键存在且 `limit` 缺省 / 非整数 → 显式选中 sessions 分区，但不施加数量限制（全带）；
   *  - `limit === 0` → 整个 sessions 分区不带（等价于未勾选）；
   *  - `limit < 0` → 全带（并显式选中该分区）；
   *  - `limit > 0` → 只带「最新 N 个会话」。
   *
   * 「最新」= 该会话目录下**会话日志文件**的最新 mtime（不用目录 mtime：增量写入时不可靠）。
   * 单位是**会话目录**（`<projectKey>/<sessionId>`）——同一会话的新旧日志必须一起走；
   * 文件名判据与排序见 `core/session-select.ts`（不写死文件名）。
   */
  sessions?: { limit?: number };
  /**
   * 会话日志重打包（**键缺省 / false = 现有行为**，字节与改造前逐字节相同）。
   *
   * 语义：开启后导出侧把每份会话日志的**首帧逐字节原样**保留、其余数据帧合并成 4 MiB 明文块重编码
   * （zstd L9 + checksum），实测包体积降到约 0.5×；任何无法自证的形态整文件原样搬运并计数（导出
   * 不中断），收益与降级条数写进该分区的 `warnings`。
   *
   * 谁开：只有用户手点的导出（宿主侧）传 `true`。同步快照、定时备份、agent 工具与离线 CLI 一律
   * 不传 —— 它们的产物要与既有字节口径保持一致（判据见计划 A8）。导入侧对重打包包是透明的：事件
   * 逐条一致，比对结论仍是 `identical`（展示上按 D6 改判 Skip）。
   */
  compressSessions?: boolean;
  /** 导出文件路径（缺省自动生成 dsh-config-<date>.zip） */
  outPath?: string;
  /** 导出备注（P0-④：host 写入 exports/.backup-notes.json，随 self 分区迁移；非敏感） */
  note?: string;
  /** P2-8 / F4-04：收集途中增量字节通知（内存闸门前移至单分区收集期间） */
  onBytes?: (deltaBytes: number, entryBytes: number) => void;
  /** P2-7 / F4-11 · F4-12：可选取消信号与单次 I/O 超时 ms（缺省不生效） */
  signal?: AbortSignal;
  ioTimeoutMs?: number;
}

/** adapter.export() 的产出：数据 + 文件 + 报告计数 + 告警 */
export interface ExportSection<T = unknown> {
  sectionId: SectionId;
  data: T;
  /** 文件类分区（skills/agentPresets/pluginFiles/sessions）以真实文件形式进入 ZIP */
  files?: { relativePath: string; data: Uint8Array }[];
  counts: Record<string, number>;
  warnings: string[];
  /**
   * 单分区字节闸门**整单元**剔除的清单（计划 §4 D4 / RT-53；缺省 = 本趟没有剔除）。
   *
   * 为什么要有结构化字段而不是只靠 `warnings`：告警文案把单元名折叠成 "(+ N)"
   * （`MAX_UNITS_PER_GATE_WARNING`），机器侧（SSE 进度、同步报告）读 warnings 拿不到完整清单，
   * 用户也就没法知道「到底哪个单元没进包」。
   *
   * **单元定义因分区而异**（`unitIdOf` 的口径不同，`paths` 的填法随之不同）：
   *  - attachments：单元 = **一个对象 id**（`sha256:<hex>`）。同一 id 可能折叠多条 relativePath
   *    （`v1/file-objects/<sha>` 与 `v1/files/<sha>/<name>`，字节还不同），因此必须填 `paths`
   *    列出该单元被剔除的**全部**路径 —— 只给 unitId，用户没法定位要清理的文件。
   *  - sessions：单元 = **一整个 `<projectKey>/<sessionDir>`**（一个会话的全部日志一起走）。按路径
   *    展开会炸成几百条，因此只填 `unitId`、不填 `paths`。
   *  - 其余分区按各自 `unitIdOf` 的语义，只填 `unitId`（单元 id 本身就是路径前缀，再抄成员没有新信息）。
   *
   * 不变量：**有剔除 ⇒ 该次导出不得是「成功且零告警」** —— `warnings` 里必须同时有
   * `adapter.fileSectionByteLimit` 那一条（产出点见 `src/adapters/file-collection.ts` 的 `collect()`）。
   */
  droppedUnits?: { unitId: string; paths?: string[] }[];
  /**
 * 预算超限清单（`manifest.customDataSkipped` 的产出源；当前只有 customData 分区会给）。
   *
   * 为什么挂在 section 上而不是让 adapter 直接写 manifest：manifest 由 exporter 组装
   * （`buildManifest`），adapter 拿不到它；section 是两者之间**已有**的那条数据通道，
   * 多一条通道就等于多一处「谁说了算」。
   */
  customDataSkipped?: ManifestCustomDataSkipped[];
  /**
   * 包内**元数据**条目（当前只有 extras 的 `symlinks.json` / `excluded.json`）。
   *
   * 为什么不塞进 `files`：`files` 的相对路径就是 home 相对路径，用户自己的顶层
   * `symlinks.json` 与包内载体同名 —— 一旦混在 `files` 里，两者按构造就分不开
   * （计划 §3b：元数据按**固定相对路径**识别，同名用户文件不得被遮蔽）。分开放之后，
   * `files` 里出现的每一个名字都仍然是「用户文件」，元数据不参与单元、不参与导入。
   */
  metaFiles?: { relativePath: string; data: Uint8Array }[];
  /**
   * 「这块数据为什么没进备份」的**结构化**原因（P1-12；缺省 = 本分区没有这类提示）。
   *
   * 为什么要有结构化字段：同一批事实今天只以 `warnings` 的中文串存在，而界面要做的是
   * 「原因 → 字典键 + 参数」—— 界面**不许**去匹配告警文案反推原因（那是全仓在消灭的反模式），
   * 也不许把 `not-allowed` / `excluded` 这类机器码渲染给用户。所以原因必须是数据，文案在 UI 层。
   *
   * 不变量：**缺省即不提示**。没有结构化事实时界面什么都不显示（「只留能改变用户决定的信息」），
   * 而不是退化成一条泛泛的说明。生产端接法见 `DataDirHint` 各字段注释。
   */
  hints?: DataDirHint[];
  /**
   * 报告里的结构化诊断（P2-1 / F1-15；缺省 = 本分区没有诊断条目）。
   * 仅在非空时挂出，供自动化按稳定 `code` 检索而不必解析本地化字符串。
   */
  diagnostics?: ReportDiagnostic[];
}

/** 报告里的结构化诊断条目（P2-1 / F1-15 / P1-4：机器可检索、绝不含凭据值） */
export interface ReportDiagnostic {
  readonly code: string;
  readonly severity?: 'error' | 'warning' | 'info';
  readonly section?: SectionId;
  readonly packageName?: string;
  readonly areaId?: string;
  readonly field?: string;
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
  readonly message?: string;
}

/**
 * 「数据没进备份」的结构化原因（P1-12）。
 *
 * 三种 kind 对应用户能采取的三类动作，**界面文案由字典决定**（`src/ui/i18n.ts` 的
 * `hint.dataDir.*`），这里只带事实：
 *  - `droppedRule`：声明里的某条子规则写法不合法被丢弃 ⇒ 用户改 `field`；
 *  - `envOverride`：区域位置被环境变量改写 ⇒ 用户改/删 `envVar`；
 *  - `notAuthorized`：位置在主目录之外且未授权 ⇒ 用户加 `allowOutsideHome`。
 */
export type DataDirHintKind = 'droppedRule' | 'envOverride' | 'notAuthorized';

/** 一条「数据没进备份」的结构化原因（见 `DataDirHintKind`） */
export interface DataDirHint {
  kind: DataDirHintKind;
  /** 声明方（包名；内置来源用来源 id）——界面第一句就要点名是谁 */
  plugin: string;
  /** 出问题的区域（声明里的 `path` 或区域 id；`droppedRule` 可缺省） */
  area?: string;
  /** 用户要改的字段 / 开关：`excludeRel` / `allowOutsideHome: true` / 声明里的 key */
  field?: string;
  /** 环境变量名（`envOverride` 必填） */
  envVar?: string;
  /** 当前指向的位置（沿用既有 `clipReportValue` 截断口径，绝不带凭据值） */
  target?: string;
  /** 被丢弃的原值（仅 `droppedRule`） */
  value?: string;
}

/**
 * `/export-preview` 的只读摘要（内存中间表示，**不是格式的一部分**）。
 *
 * `section` 是**无内容**形态：文件类分区里每个条目的 `data` 为空、`contentHash` 为空串，
 * 只保留 `relativePath`（单元枚举与 `unitActivityTimes` 只认它）。调用方**绝不能**把它当
 * 导出产物交给 exporter / importer / 快照 —— 它只服务于预览端点。
 */
export interface SectionPreview<T = unknown> {
  section: ExportSection<T>;
  /** 分区体积（字节；文件类 = 成员文件大小合计，JSON 分区 = stringify 估算） */
  sizeBytes: number;
  /** 单元清单（与 `listUnits()` 同口径；文件类的体积来自 stat 而非读盘） */
  items: ExportUnit[];
  /**
   * 「homeDir 相对路径 → mtimeMs」：本趟预览**顺带**取到的文件时间（可选）。
   *
   * 为什么放在预览结果里：体积与时间都要 stat，而 `ctx.fs.statInfo` 一次 stat 就能同时给出
   * 两者（见 FileSystemFacade.statInfo）。宿主未实现该门面时这里是 `undefined`，调用方必须
   * 退回自己的取时间路径（例如 `SessionsAdapter.unitActivityTimes()` 的逐文件 stat），
   * **绝不假定「没有时间 = 时间不明」以外的含义**。
   */
  statTimes?: Map<string, number>;
}

/**
 * 分区内「可单独勾选的最小单元」（Phase 1 条目级导出选择）。
 *
 * 单元是**语义整体、不可再拆**：一个技能目录 bundle、一个会话目录、一个插件包。
 * 由 ConfigAdapter.listUnits() 声明；id 命名空间与导入侧 PlanItem.id 一致，
 * 保证「导出时勾选的单元」将来能直接映射到「导入时排除的条目」。
 */
export interface ExportUnit {
  /** 全局唯一 id（`<section>:<单元路径>` / `plugin:<包名>` / `workspace:<id>` …） */
  id: string;
  /** 展示名（包名 / 目录名 / 工作区标题） */
  label: string;
  /** 副标题补充（版本 / 绝对路径等自行格式化的信息；**不要放 UI 文案模板**，文案由 i18n 负责） */
  detail?: string;
  /** 成员文件数（文件类单元用；UI 据此渲染「N 个文件」） */
  fileCount?: number;
  /** 单元体积（字节；文件类 = 成员文件合计） */
  sizeBytes: number;
  /**
   * 超大单元标记（计划 §3o RT16-6）：adapter 侧给出的**可判定**判据，界面据此决定要不要弹确认框。
   *
   * 为什么不在 adapter 里弹窗：host 侧不碰界面；而「整棵顶层目录一次点击授权」这件事的确认属于
   * 视图层（S8/S9）。这里只提供事实（文件数 + 体积），阈值判据留在产生它的 adapter 里。
   */
  needsConfirm?: { fileCount: number; sizeBytes: number };
  /** 原子组：必须与本单元同进同出的其它单元 id（如 pnpm-workspace.yaml ↔ patch 文件） */
  lockedWith?: string[];
  /**
   * 本单元**拥有的会话 id**（工作区单元专用；issue #45）。
   *
   * 用途：勾选联动 —— 勾了会话就自动勾上它所属的工作区，取消工作区就取消它的会话。
   * 取值 = 工作区记录 sessionIds 原样（`session-<uuid>` 形态，与会话单元 id 的末段目录名归一化后配对），
   * 不翻译路径（跨机时路径不可靠）。
   */
  sessionIds?: string[];
  /**
   * 本单元 **path 的 cwd 目录键**（`projectKeyOf(path)`；工作区单元专用；issue #45）。
   *
   * 为什么需要第二判据：DSH 的 `sessionIds` **只登记了一部分会话**（真机实测：一次可选择 570 条会话里
   * 只有 23 条落在 sessionIds 内），而 DSH 自己按「会话 cwd 的目录键 == 工作区 path 的目录键」把会话显示在
   * 工作区下。勾选联动必须与**显示口径**一致，否则用户在界面上看到对话挂在某工作区下、勾它却不联动。
   */
  projectKey?: string;
  /**
   * 分组名（同分区内的二级分组；如 sessions 按工作区聚合——用户要求「按工作区分类对话」）。
   *
   * 语义：**纯展示层分组**，不参与勾选/导出契约（契约只认 id）。缺省 = 该单元按现有方式
   * 平铺渲染（skills / pluginFiles 等分区行为逐像素不变）。分组名是宿主直出的原始字符串
   * （工作区标题 / 项目键），UI 渲染前同样要过 redact()。
   */
  group?: string;
  /** 数据根（pluginData / pluginAssets / customData 单元；absolute 仅 customData 同步需显式勾选） */
  dataRoot?: 'osHome' | 'dshHome' | 'absolute';
  /**
   * 本单元**挂在哪些父单元下面**（跨分区的展示嵌套；附件单元专用）。
   *
   * 用途：导出选择器把附件渲染成「会话行下面的子行」（用户要求：历史会话 > 工作区 > 会话 > 附件）。
   * 取值是**完整单元 id**（`sessions:<projectKey>/<sessionId>`），由 `enrichUnits()` 在预览期填；
   * 同一附件被多条会话引用时给出多个父 id（每个父下面都出现一次）。
   *
   * 与勾选契约的关系：**纯展示**。子行仍属自己那个分区，勾选照旧落到 `includeItems[父分区]`
   * ⇒ 导出请求不需要新字段（`buildExportRequest` 只按分区归集 id）。
   * 缺省 ≠ 空数组：缺省 = 不知道归属（扁平渲染），空数组不该出现（无父的单元不设该字段）。
   */
  parentUnitIds?: string[];
  /**
   * 父对话的会话裸键（`sessionIdKey(目录名)`；**只有 `origin='subagent'` 的子代理会话才有值**）。
   *
   * 用途：导出选择器里的「父 ↔ 子会话」勾选联动（勾父自动勾上它的子代理会话；勾子自动带上父）。
   * 为什么必须由宿主下发：父子关系只存在于 DSH 的会话存储里（`SessionStoreFacade.parentRelations()`），
   * 浏览器侧无从推断 —— 不下发时联动静默失效，界面勾选与包内容就会不一致（用户实测：勾 2 条、
   * 包里 41 条）。非 sessions 分区 / 非子代理会话一律不设该字段（不猜）。
   */
  parentSessionId?: string;
  /**
   * 空白会话（**从未提问过**；只有 sessions 分区的单元可能有值）。
   *
   * 用途：DSH 自己给这类会话的标题就是本地化的「新会话」（`session.new`），没有标题可显示。
   * 只下发**事实**，不下发文案 —— 界面按当前语言显示（与 DSH 同口径），绝不用 uuid 冒充标题。
   */
  blank?: boolean;
  /**
   * 该插件**声明的第三方数据区域**（只有 \`plugin:<包名>\` 单元可能有值；导出选择器「按插件看」用）。
   *
   * 用途：选择器要在**不读任何数据目录**的前提下画出「插件 → 数据目录 / 大文件」的树骨架 ——
   * 区域清单来自来源注册表（内置来源表 + 插件自述 dsh.dataDirs），是静态知识，零额外 I/O；
   * 体积与「实际有没有内容」等该分区的清单到货后再填。
   *
   * 语义：**纯展示**，不参与勾选/导出契约（契约只认 id）。这里是「注册表说它应该在哪儿」，
   * **不是**「磁盘上确实有」—— 界面必须把两者分开渲染（unread / 无内容 / 已读到）。
   */
  relatedAreas?: readonly PluginAreaRef[];
}

/** 声明来源：这条区域是被「哪个档案里安装的插件」声明出来的（内置来源没有这个字段）。 */
export interface PluginSourceRef {
  readonly packageName: string;
  readonly profile: string;
}

/** 插件数据区域引用（pluginData / pluginAssets；只读展示用，不参与勾选契约）。 */
export interface PluginAreaRef {
  section: 'pluginData' | 'pluginAssets';
  /** 区域所在的根（缺省按 osHome）：dshHome 区域的单元 id 必须带 `@$` 前缀，否则树里恒判 absent */
  root?: 'osHome' | 'dshHome' | 'absolute';
  /** home 相对 POSIX 路径 —— 就是该分区单元的 id 后缀（\`pluginData:storages/schedule.json\` 的末段） */
  relPath: string;
  /** 区域角色：config 归 pluginData，assets 归 pluginAssets */
  role: 'config' | 'assets';
  /** 声明方给的显示名（缺省 = 没写）。展示用，绝不参与勾选/导出契约。 */
  label?: string;
  /**
   * 声明方给的稳定身份（`dsh.dataDirs[].id`）。给了它，单元 id 用它而不是路径 —— 目录改名
   * 不会让用户的勾选悄悄漂走。展示用之外**只**影响单元 id，不进包、不参与冲突判定。
   */
  areaId?: string;
  /**
   * 这条区域来自哪份「已安装插件」的声明（档案名 + 包名）。**展示用**：数据本身在系统主目录、
   * 与档案无关，换档案后同一份数据仍在这里；界面必须说清它属于哪个档案，别让用户以为当前档案在用它。
   */
  source?: PluginSourceRef;
}

export interface ValidationResult {
  valid: boolean;
  issues: { path: string; message: string; severity: 'error' | 'warning' }[];
}

/* ---------------- Secret 扫描（m4 可替换实现） ---------------- */

export type { SensitiveHit, SecretScanner };

/* ---------------- DSH Service 门面（m5 对接真实 ctx） ---------------- */

export interface NamespaceInfo {
  value: unknown;
  base?: unknown;
  revision: number;
  applies?: string[];
  secrets: { path: string[]; set: boolean }[];
}

/** `SettingsFacade.describeAll()` 的单条结果：namespace 名 + 该 namespace 的 `NamespaceInfo`。 */
export interface NamedNamespaceInfo {
  ns: string;
  info: NamespaceInfo;
}

export interface SettingsFacade {
  /** 读某 namespace（redactSecrets 剥离密钥值）；返回含乐观锁 revision */
  describe(namespace: string, opts?: { redactSecrets?: boolean }): Promise<NamespaceInfo>;
  /** 整体替换（导入/回滚主通道）；expectedRevision 不一致时抛 SETTINGS_CONFLICT 类错误 */
  replace(namespace: string, value: unknown, expectedRevision?: number): Promise<void>;
  /** 部分更新（未来 Merge 策略用） */
  update?(namespace: string, patch: unknown, expectedRevision?: number): Promise<void>;
  /**
   * 一次读回**全部**已注册 namespace（可选；未实现 = 调用方退回逐名 `describe()`）。
   *
   * 为什么需要：真实 DSH 的 `SettingsProvider.describe()` 根本没有 namespace 参数 ——
   * 它每次都对**全部**注册项做 `schema.toJSON()` + 多次 `structuredClone` + `redactSecrets`，
   * 「按名单逐个 describe」于是成了 O(N²)：真机 24 个 namespace 实测 ≈1.7 s，而一次全量
   * 只需 ≈70 ms（`/export-preview` 的 settings / credentialsStatus 两个分区各占 1.5 s 以上，
   * 是总览页卡顿的第二大来源）。
   */
  describeAll?(opts?: { redactSecrets?: boolean }): Promise<NamedNamespaceInfo[]>;
}

export interface CredentialsFacade {
  /** 只返回状态，永不返回值 */
  describe(ref: string): Promise<{ configured: boolean; source?: string; writable?: boolean }>;
  set(ref: string, value: string): Promise<void>;
  unset(ref: string): Promise<void>;
}

export interface PluginInfo {
  name: string;
  version: string;
  enabled: boolean;
  isBundle?: boolean;
  inBundles?: string[];
  /** 声明依赖 spec（profile package.json dependencies 原样）；文件视图来自 readInstalled */
  spec?: string;
  /**
   * 只在 `dsh.profile.bundles` 里声明、`dependencies` 里没有该包，且本 profile 的
   * `node_modules` 里也没有它的落盘副本（issue #95）。
   *
   * DSH 对这类层从**自己的安装位置**解析（`boot-safety.ts` 的「@deepseek-ai/* 由 DSH 从它自己的
   * 安装位置解析」与 `RESCUE_KEEP_BUNDLE_PREFIXES` 同一口径），因此导入端**不得**把它当
   * registry 依赖去 `dsh plugin add`：那会把 npm dist-tag `latest` 的副本装进目标 profile，
   * 与 host 的版本线脱节（issue #95 的真机故障）。只能把名字声明进目标机的 bundles。
   */
  bundlesOnly?: boolean;
}

export interface PluginsFacade {
  listInstalled(): Promise<PluginInfo[]>;
  /**
   * 安装/更新插件。`target` 是**已经推导好的完整安装目标**（`name@1.2.3`、`github:user/repo`、
   * `file:/abs/path.tgz`），由 `core/plugin-cli.ts` 的 `pluginInstallTarget()` 统一决策 ——
   * 门面只负责执行，不再二次推导（否则「执行日志里写的」与「真正跑的命令」会分叉，issue #101）。
   * 缺省按裸包名装 npm 最新版（旧调用方 / 旧备份）。
   *
   * `installedVersion`：安装后回读 `node_modules/<pkg>/package.json` 的实际版本（读不到为 null）。
   * 调用方据此校验升级是否真的落地，而不是「子进程返回 0 就当成功」（issue #101）。
   * signal 可选：中止时宿主应 kill 子进程并清理半装状态（恢复 package.json + 删 node_modules/<pkg>）。
   */
  install(pkg: string, target?: string, signal?: AbortSignal): Promise<{ needsRestart: boolean; installedVersion?: string | null }>;
  /**
   * 卸载插件（issue #132 跟随远端删除；`dsh plugin remove <pkg>`）。
   *
   * 失败即抛（消息经 `classifyDshPluginFailure` 给出可操作诊断，例如 desktop 保留档案被 CLI 拒绝）。
   * 调用方逐项记录 warning、**不阻断**其余项：一次卸载失败不该让整轮同步回滚。
   * `signal` 中止语义与 install 一致（宿主 kill 子进程）。
   */
  uninstall(pkg: string, signal?: AbortSignal): Promise<{ needsRestart: boolean }>;
}

export interface WorkspaceFacade {
  listRecords(): Promise<WorkspaceRecord[]>;
  /**
   * 列举工作区并显式报告无法解析主目录的孤立/损坏记录（不抛错、不静默丢失）。
   * 导出侧优先调用此方法，避免单个失效工作区中断整份备份。
   */
  listRecordsWithWarnings?(): Promise<{ records: WorkspaceRecord[]; warnings: string[] }>;
  writeRecord(record: WorkspaceRecord): Promise<void>;
  removeRecord?(id: string): Promise<void>;
  /**
   * 把一个**已存储在目标机**的会话登记进工作区（issue #45 会话归位）。
   *
   * 对应 DSH `workspaceRegistry` 的 `Workspace.attachSession()`：DSH 自己会读会话 header、
   * 用 realpath 校验 cwd 必须等于该工作区 path，再走 storage domain 原子写入 sessionIds
   * （自动去重，并按 cwd 剪掉不属于本工作区的候选）。因此插件**不得**旁路直写 workspace.json。
   *
   * 可选：未实现（或 registry 不可用）时，归位功能只能产出计划、不能落地。
   */
  attachSession?(workspaceId: string, sessionId: string): Promise<void>;
  /**
   * 读**注册表级**归档集（P2），对应 DSH `workspaceRegistry.archivedSessionIds`。
   *
   * 可选：宿主没暴露（老宿主 / 测试替身）时导出侧不带 `archivedSessionIds` 字段，
   * 导入侧也不会凭空归档任何会话 —— 「读不到」与「确实为空」必须分开。
   */
  listArchivedSessionIds?(): Promise<string[] | undefined>;
  /**
   * 归档一个会话（P2），对应 DSH `workspaceRegistry.archiveSession()`。
   *
   * 宿主自己校验会话存在性（live / 已索引 header / 持久化列表任一命中），不认识就抛。
   * 插件只负责逐条尝试并把失败原因如实上报，绝不因为归档失败回滚整轮导入。
   */
  archiveSession?(sessionId: string): Promise<void>;
  /**
   * 按给定顺序重排工作区显示顺序（P2），对应 `workspaceRegistry.insertBefore()`。
   *
   * 语义是 DOM insertBefore：宿主只提供「把 A 挪到 B 前面」，所以「变成某个目标顺序」
   * 由适配器按这个原语推出（后往前落位）。传入不存在的 id 由实现自行跳过。
   */
  reorderWorkspaces?(orderedIds: readonly string[]): Promise<void>;
  /**
   * 读**注册表级**置顶集（P2-pin），对应 DSH `workspaceRegistry.pinnedSessionIds`。
   *
   * 值序 = 宿主口径「最近置顶在前」。与 `listArchivedSessionIds` 同一条边界：
   * 返回 `undefined` 表示「宿主没这个能力」（导出侧据此不带字段），
   * `[]` 表示「确实没有置顶会话」—— 两者绝不合并。
   */
  listPinnedSessionIds?(): Promise<string[] | undefined>;
  /**
   * 置顶一个会话（P2-pin），对应 DSH `workspaceRegistry.pinSession()`。
   *
   * 宿主语义：**前插**到置顶集（最近置顶排最前）；会话已归档时抛错（置顶与归档互斥）；
   * 会话不存在时抛错。插件只逐条尝试并如实上报失败，不因置顶失败让整轮导入失败。
   */
  pinSession?(sessionId: string): Promise<void>;
}



/**
 * 会话存储端口（会话归位用；宿主侧对接 `ctx.sessionPersistence`）。
 *
 * 纪律：**该端口不暴露任何字节级细节**——多帧 zstd 与「目录由 header cwd 推导」是 DSH
 * 私有存储格式，格式知识只允许存在于宿主适配器里（core 保持与 DSH 解耦）。
 */
export interface SessionStoreFacade {
  /**
   * 让工作区注册表重新索引某个会话的 header —— 改写后**必须**调用：注册表内存里仍是旧 cwd，
   * 不刷新的话 `attachSession` 会拿旧 cwd 做 realpath 校验而失败。
   * 返回 false = 宿主无法刷新（诚实降级：需重启 DSH 后再执行一次归位）。
   */
  reindexSessionHeader?(sessionId: string): Promise<boolean>;
  /**
   * 只读：从会话日志的**字节**里取出首帧 header 的 cwd（issue #45 ④ 导入期位置校验用）。
   *
   * 为什么是字节而不是路径：导入时才刚写完文件、甚至可能处在「位置与 header 不一致」的
   * 中间态 —— 此时会话存储的 list/解析接口会**抛错**（DSH 的 `corrupt session log`），
   * 只有「拿字节自己解首帧」这条路仍然可用。zstd 知识留在宿主侧，core 不碰格式。
   * 解不出来（非日志 / 非 zstd / 首帧不完整）→ 返回 undefined（调用方按「无法判定」处理，绝不猜）。
   */
  readLogCwd?(bytes: Uint8Array): string | undefined;
  /**
   * 按**路径**把一个会话目录搬到目标 projectKey 段下（同 `moveSession` 的安全约束：
   * 同一会话根内、目标已存在不覆盖、POSIX 有 `session.lock` 不搬、搬后自检失败回滚）。
   *
   * 与 `moveSession` 的区别：这条不依赖会话存储的解析接口（导入刚写完时那里可能是坏的），
   * 只认路径。`sessionDirRel` = 相对会话根的目录（`<projectKey>/<会话目录>`）。
   */
  relocateDir?(sessionDirRel: string, targetProjectKey: string): Promise<SessionMoveResult>;
  /**
   * 按**路径**改写一个会话目录下全部 generation 的首帧 header cwd（导入期跨机路径映射用）。
   *
   * 与 rewriteCwd 的区别：这条不依赖会话存储的解析接口（导入刚写完时那里可能是坏的），只认路径。
   * sessionDirRel = 相对会话根的目录（projectKey/会话目录）。宿主契约：只替换第 1 帧、
   * 其余帧逐字节保留、发布前自检 + 原子替换，失败不发布并尽量回滚已改写的其它 generation。
   */
  rewriteLogDir?(sessionDirRel: string, newCwd: string): Promise<SessionRewriteResult>;
  /**
   * 只读：本机会话的**父子关系**（子会话 id → 父会话 id，均按日志 header 原样形态）。
   *
   * 为什么需要：DSH 工作区把子代理会话显示在父对话的树状图下面，导出父对话时必须连带它的
   * 子会话（否则目标机上那棵树是空的）；而逐个读日志首帧去反查父子关系等于把整棵会话树读一遍
   * （用户实测会话树数百 MB）。宿主用 DSH 自己的存储列举实现（解析成本在 DSH 侧已付）。
   * 缺省 = 无法连带子会话（本次导出只有「子会话带父对话」这一个方向，如实反映在报告里）。
   *
   * 失败语义（F-1，**必须区分「读不到」与「没有」**）：
   *  - 服务未接线（宿主没有会话存储）→ 空 Map（确定性事实）；
   *  - 列举失败 / 元素形状一个都解析不出 → **抛错**，绝不返回空 Map 冒充「本机没有任何父子关系」
   *    （空 Map 会进宿主侧 5 s TTL 缓存，且让「导出子代理会话连带父对话」再次静默失效）。
   *  - 调用方必须自己决定回退路径（如退回 storages 缓存枚举 / 只放弃「勾父带子」联动）。
   */
  parentRelations?(): Promise<Map<string, SessionParentRelation>>;
}

/**
 * 一条会话的父关系（宿主从 DSH 存储列举得到）。
 *
 * `subagent` = 该会话自己是不是**子代理会话**（header.origin === 'subagent'）：DSH 只把子代理会话
 * 显示在父对话之下，`origin` 非 subagent 的会话即使有 parentSession 也是顶层行 —— 连带导出必须按
 * 这个标记筛选，否则会把顶层对话也当成「树上的子节点」带进来。
 */
export interface SessionParentRelation {
  parent: string;
  subagent: boolean;
}

/** 会话日志首帧 header 改写结果（issue #45 P3）。 */
export interface SessionRewriteResult {
  ok: boolean;
  /** 实际改写的文件绝对路径（一个会话可能有多份 generation，必须一起改） */
  rewritten?: string[];
  /** ok=false 时的机器可读原因 */
  reason?: SessionRewriteReason;
}

  /** 改写失败/不可用的原因（文案由宿主适配器/CLI 输出层决定；core 不产出用户文案）。 */
export type SessionRewriteReason =
  /** 运行时缺 zstd 能力或宿主未实现该能力 */
  | 'unavailable'
  /** 会话目录被其它进程持有（POSIX 的 session.lock） */
  | 'locked'
  /** 找不到会话日志文件 */
  | 'no-log'
  /** 不是 zstd 容器（魔数/帧结构损坏） */
  | 'not-zstd'
  /** 首帧不完整（撕裂日志） */
  | 'torn-frame'
  /** 首帧超出读取上限（异常文件，不猜） */
  | 'frame-too-large'
  /** files 里的 cwd 与预期不符（不擅自改别人的会话） */
  | 'cwd-mismatch'
  /** 首帧不是单行 JSON 对象，或序列化会改动其它字段 */
  | 'invalid-header'
  /** 写临时文件 / 原子替换失败 */
  | 'write-failed'
  /** 发布前自检不过 */
  | 'verify-failed';

/** 会话目录搬迁结果（moved=false 时 reason 说明为什么没搬，属正常路径而非异常）。 */
export interface SessionMoveResult {
  moved: boolean;
  from?: string;
  to?: string;
  reason?: 'no-current-log' | 'already-there' | 'conflict' | 'locked' | 'unavailable';
}

export interface PatchChange { lineId: string; raw: unknown; action: 'insert' | 'update' | 'remove'; }

export interface PatchFileFacade {
  readPatchLines(file: string): Promise<{ lineId: string; raw: unknown }[]>;
  /**
   * 写回一层 patch 并返回本次的降级记录（issue #144）。
   *
   * 返回 `PatchWriteOutcome` 而不是 `void`：请求 insert、但**生效链上已有别的层**提供该 id 时，
   * 门面会把它降级成顶层覆盖行（否则就是两条 insert 抢同一个 id，插件保存配置时必然报
   * `overridden by a home patch or command-line overlay`）。调用方据此给用户一条 warning。
   */
  applyPatchChanges(file: string, changes: PatchChange[]): Promise<PatchWriteOutcome>;
  /**
   * 读**整条生效 patch 链**（bundle 层 + profile 层 + home 层）的文档，issue #144。
   *
   * 可选能力：老宿主 / 测试替身不实现 ⇒ 调用方的链判据退化为「两层 patch 文件」的旧口径
   * （fail-open，绝不因为读不到 bundle 层而拒绝写入）。
   */
  readPatchChain?(): Promise<PatchChainRead>;
}

/**
 * 技能摘要（`ctx.skills.list()` 的返回项；DSH `SkillSummary` 的结构子集）。
 *
 * 为什么只声明用得到的字段：core / adapters 不允许 import `@deepseek-ai/*`（架构边界测试），
 * 宿主的实现在 `src/index.ts` 里做结构适配；这里只钉住备份真正需要的字段。
 */
export interface SkillSummaryView {
  name: string;
  description: string;
  whenToUse?: string;
  invocation?: { modelInvocable?: boolean; userInvocable?: boolean };
  source?: string;
  provider?: string;
}

/** 技能定义（`ctx.skills.get(name)` 的返回项）：摘要 + 正文。 */
export interface SkillDefinitionView extends SkillSummaryView {
  content: string;
}

/**
 * skills 服务端口（issue #71）。
 *
 * 为什么需要它：DSH 的技能**不落在一个可枚举的目录里**。技能 provider 由插件在 apply 时
 * 注册（`ctx.skills.registerProvider`），可以来自 pnpm 装出来的 profile 插件包
 * （`profiles/<p>/node_modules` 下任意层级的 `SKILL.md`）、`customSkillDirs` 配置项、或
 * `DSH_BUNDLED_SKILL_DIR` 的内置目录。此前 dcm 只扫 `$DSH_HOME/skills`，
 * 于是真机上「一个技能都备份不到」（用户报告的「备份不到外壳 skills」）。
 *
 * 可选：宿主未提供（旧宿主 / 无 skills 服务的环境）时 skills 分区退回纯目录扫描，
 * 行为与改造前完全一致 —— 绝不因为缺这个端口而报错或静默丢分区。
 */
export interface SkillStoreFacade {
  list(): Promise<SkillSummaryView[]>;
  get(name: string): Promise<SkillDefinitionView | undefined>;
}

export interface FileSystemFacade {
  readFile(relPath: string): Promise<Uint8Array>;
  writeFile(relPath: string, data: Uint8Array, options?: { symlink?: 'follow' | 'reject' }): Promise<void>;
  exists(relPath: string): Promise<boolean>;
  copy(from: string, to: string): Promise<void>;
  remove(relPath: string): Promise<void>;
  listRecursive(dir: string): Promise<string[]>;
  /**
   * 与 listRecursive 相同的遍历，但**跟随**目录 junction / 符号链接，并附带被跳过的链接清单
   * （issue #37）。可选：未实现时调用方回退到 listRecursive（行为与旧版一致）。
   */
  listRecursiveDetailed?(dir: string, options?: { readonly followLinks?: boolean; readonly pruneDirs?: readonly string[] }): Promise<RecursiveListing>;
  /**
   * 文件最后修改时间（毫秒时间戳；文件不存在 / 读不到 → null）。
   *
   * 可选：未实现时，依赖它的能力（sessions 的「最新 N 个」）必须**退回安全行为**
   * （全量导出 + 告警），绝不假定 0——把未知当成「最旧」会静默丢掉最近的会话。
   */
  mtimeMs?(relPath: string): Promise<number | null>;
  /**
   * 一次性取「字节数 + mtime」（文件不存在 / 读不到 → null）。
   *
   * 为什么需要：`/export-preview` 对同一个文件既要体积（`statSize`）又要时间（`mtimeMs`，
   * sessions 的排序兜底），分两次调用 = 两次 `fs.stat`。本门面一次 stat 同时给出两者，
   * 预览把时间顺带带回来（`SectionPreview.statTimes`），省掉第二趟逐文件 stat。
   *
   * 可选：未实现时两个旧门面各自退回（行为与改造前一致，只多一趟 I/O）。
   * 非普通文件返回 null（与 `statSize` 同语义：目录的 size 毫无意义）。
   */
  statInfo?(relPath: string): Promise<{ size: number; mtimeMs: number } | null>;
  /**
   * 文件字节数（文件不存在 / 读不到 → null）。
   *
   * 用途：**只读预览**（`/export-preview` 与文件类分区的 `preview()`）—— 选择器只需要
   * 「N 个文件 / X MiB」这两个数字，不需要内容。实测（本机 941 个会话文件 / 528 MB）：
   * 走 readFile 取长度要 2.27 s、常驻内存 +306 MiB，只为算几个数字；`statSize` 走 stat，
   * 时间与内存都掉一个量级。
   *
   * 可选：未实现时预览退回 readFile 取长度（行为与改造前一致，只慢不坏）。
   */
  statSize?(relPath: string): Promise<number | null>;
  mkdir(dir: string): Promise<void>;
  /**
   * 绝对路径的 realpath（issue #45 会话归位用）。
   *
   * 语义与 DSH `realpathNormalize` 对齐：只接受**已存在**的目录，解析符号链接 / `..` / 结尾斜杠
   * 后返回规范化绝对路径；路径不存在或不可解析 → null（**不得**退回原字符串：那会把
   * 「不存在的源机路径」误判成可归位）。
   *
   * 可选：未实现时归位功能只产出 ungrouped 计划 + 告警，绝不猜测 cwd 与工作区是否同一目录。
   */
  realpathDir?(absPath: string): Promise<string | null>;
  /**
   * 目录体积上界（只读预览用；不是目录 / 读不到 → null）。
   *
   * 用途：本地源插件里的 `link:` 指向**目录**（`npm pack` 的输入），只读预览要给出量级又不能
   * spawn 打包进程。`statSize` 对目录一律返回 null（目录 size 毫无意义），`listRecursiveDetailed`
   * 走的是 home 相对路径 + home 边界校验（真机这些源目录在 `$DSH_HOME` 之外，必然被挡），
   * 所以需要一条与 `realpathDir` 同族的「绝对路径目录度量」。
   *
   * 语义：入参只可能是本机插件 spec 推导出的绝对路径（与 `realpathDir` 同一条约定，
   * **不受 home 边界限制**）；返回常规文件字节数之和 —— 是 `npm pack` 产物的**上界**
   * （真机比值约 0.29：pack 产物是 gzip）；不跟随符号链接目录、跳过 `node_modules`
   * （npm pack 自己也排除它，数进去只会把量级抬高一个数量级）；`maxEntries` 兜底，
   * 超限即停并返回已累计值（宁可低估，不可卡住预览）。
   *
   * 可选：未实现时调用方对这类目录退回「体积按 0」（旧行为，只少一个数字）。
   */
  dirSizeBytes?(absPath: string, opts?: { maxEntries?: number }): Promise<number | null>;
  /**
   * 确保绝对路径目录存在（issue #45 已知缺口：导入工作区记录前不建目录 → DSH `create()`
   * 的 realpath 直接 ENOENT，只留一句非致命警告）。
   *
   * 语义：只接受**完全限定**的绝对路径；拒绝含 `..` 的路径（即使 resolve 会折叠它，
   * 也说明来源可疑 —— 路径来自备份，属不可信输入）；已存在 → 返回空数组；
   * 否则递归创建并返回**实际新建**的目录（由外到内），供报告如实展示。
   *
   * 可选：未实现时调用方退回既有行为（不建目录 → 由 DSH 报 realpath 失败的非致命警告）。
   */
  ensureDir?(absPath: string): Promise<string[]>;
}

/* ---------------- 会话格式体检（core 只编排，不解析 DSH 存储格式） ---------------- */

/**
 * 宿主注入的会话格式探针产出。
 *
 * core **不得**解析会话日志字节（AGENTS.md：只有宿主侧能碰 DSH 存储格式），
 * 所以宿主把「抽查到了哪些格式版本」以数字形式送进来，core 只负责比对与告警。
 */
export interface SessionFormatProbeResult {
  /** 抽查到的格式版本（每条会话日志一项，可能重复） */
  versions: number[];
  /** 真的解出 header 的日志数 */
  sampled: number;
  /** 命中会话日志文件名但**解不出** header 的条数（撕裂/损坏/环境缺 zstd）——绝不当作「没问题」 */
  unreadable: number;
  /** 因抽样上限没有检查的会话单元数 */
  skipped: number;
  /**
   * 每条已体检会话的「单元 id + 格式版本」（上限内完整）。
   *
   * 为什么需要：有了它，core 才能把「本机读不了」**落到具体计划项**（而不是只报一个总数），
   * UI 也才能对这批单元做「跳过 / 中止 / 引导升级」的处置。
   */
  units?: { unitId: string; version: number }[];
}

/** DSH 运行时门面：m3 只依赖此接口；m5 用真实 ctx.settings/credentials/… 实现 */
export interface HostContext {
  platform: string;
  arch: string;
  homeDir: string;
  dshVersion: string;
  /**
   * 本机 DSH 支持的**会话日志格式版本**（= 运行中 DSH 的 `SESSION_FORMAT_VERSION`）。
   *
   * 为什么需要：DSH 的会话日志 header 带 `version`，读不出来的（更高的）格式会被 DSH
   * **静默跳过** —— 不报错、不在工作区列表里，用户看到的是「对话消失」。导入/同步因此在
   * 分析阶段就把风险说清楚。
   *
   * 宿主 best-effort 解析（桌面端在 app.asar 内）；缺省 = 无法判定，此时调用方**不得**
   * 猜版本，也不得据此宣称兼容。
   */
  sessionFormatVersion?: number;
  log: Logger;
  settings: SettingsFacade;
  credentials: CredentialsFacade;
  plugins: PluginsFacade;
  workspace: WorkspaceFacade;
  patchFile: PatchFileFacade;
  fs: FileSystemFacade;
  /**
   * **系统 home 的绝对路径**（宿主解析；缺省 = 进程 `homedir()`）。
   *
   * 为什么需要：一部分第三方插件把数据放在 **$DSH_HOME 之外**（`~/.example/` 等），
   * 而 `fs` 被**限制在 $DSH_HOME 内**（越界即抛
   * `host.fsPathEscape`）。`pluginData` / `pluginAssets` 两个分区的 ref 因此以**系统 home 为根**
   * （见 `core/backup.ts` 的 `OS_HOME_FILE_SECTIONS`）。
   *
   * 判定纪律：**路径计算**用 `ctx.osHomeDir ?? homedir()`（`~` 的定义就是它，不是猜）；
   * **真正的读写**必须经 `homeFs`，缺了它一律显式失败 —— 绝不退回 $DSH_HOME 写错位置。
   */
  osHomeDir?: string;
  /**
   * 以**系统 home 为根**的文件门面（与 `fs` 同一套方法、同样越界即抛；缺省 undefined）。
   *
   * 只允许 `pluginData` / `pluginAssets` 使用；其余分区一律走 `fs`（$DSH_HOME 内）。
   * 缺省 = 宿主未提供（旧宿主）→ 这两个分区**不收集也不写入**，由 adapter 如实报码。
   */
  homeFs?: FileSystemFacade;
  /**
   * 为主目录之外的已授权绝对目录（`allowOutsideHome: true`）构造受限文件门面。
   *
   * 每次调用只构造「栅栏严格收敛在 `absRootDir` 之内」的门面，绝不开放 `/` 或盘根；
   * 若 `absRootDir` 落入禁区（系统目录/盘根/主目录祖先）返回 undefined。
   * 缺省（旧宿主 / 未接入测试 mock）= undefined，适配器按旧口径跳过并报 `adapter.pluginDataAbsoluteUnsupported`。
   */
  absoluteFsOf?(absRootDir: string): FileSystemFacade | undefined;
  /**
   * 会话存储端口（issue #45 会话归位；宿主注入对应 `ctx.sessionPersistence`）。
   *
   * 可选：缺省时归位功能整体不可用（依赖它的调用点必须报「宿主未提供会话存储」而不是静默成功）。
   */
  sessions?: SessionStoreFacade;
  /**
   * 技能服务端口（issue #71；宿主注入对应 `ctx.skills`）。
   *
   * 可选：缺省时 skills 分区只扫 `$DSH_HOME/skills`（改造前行为），不报错。
   */
  skills?: SkillStoreFacade;
  /** 当前管理的 DSH profile 名（如 web）；引擎用它定位 profiles/<profile>/cordis.patch.yml。宿主不暴露时缺省 */
  profile?: string;
  /**
   * 代理读取指定设置命名空间下的设置键（Move 3 `resolve.fromSetting`）。
   * 命名空间 = profile 插件条目 id（issue #276：不保证等于 npm 包名）；缺省回退 `ctx.settings.describe(namespace, { redactSecrets: true })`。
   */
  readPluginSetting?(namespace: string, settingKey: string): Promise<unknown> | unknown;
  /**
   * profile 目录的**绝对路径**（宿主解析，缺省 undefined）。
   *
   * 为什么不能由调用方拼接 `homeDir + '/profiles/' + profile`：DSH 的档案目录不保证是
   * 默认布局（issue #57 场景），拼出来的路径可能不存在 —— 于是 `file:./x` 这类
   * 相对 spec 会被解析到错误位置。缺省时调用方应按既有约定拼接（保持旧行为）。
   */
  profileDir?: string;
  /**
   * 消息翻译器（zh/en 目录，见 messages.ts）。由宿主按 DSH 应用语言注入；
   * 缺省 zh（改造前行为）。引擎与适配器用它生成所有用户可见动态文案。
   */
  msg?: MsgFunc;
  /**
   * 跨进程环境锁契约（Phase 2，可选注入）。宿主在构造时注入 GLOBAL EXCLUSIVE MUTATION LOCK
   * 的 port；核心 destructive 入口用 runWithMutationLock(ctx.mutationLock, …) 包住 ——
   * 无有效父 token → acquire（被别的进程/操作持有则抛 EnvironmentLockUnavailableError），
   * 有有效父 token（nested rollback 等）→ reuse，不 reacquire。
   * 测试 mock 缺省不注入 → 无锁环境（不锁定、不抛）。绝不用进程级 reentrancy 判断嵌套。
   */
  mutationLock?: MutationLockPort;
  /**
   * Phase 3 SAFE MODE：同步谓词（读内存标志），供 runWithMutationLock/withMutationLock 的
   * isBlocked 注入（env-lock 不识 policy）。true → 阻断 destructive。
   */
  safeModeIsBlocked?: () => boolean;
  /** Phase 3 恢复/事务（JournalStore + reconcile + runJournaled/runExternalIntent）。宿主注入。 */
  phase3Recovery?: import('./phase3-host.ts').Phase3Recovery;
  /**
   * 宿主可用的 fetch 能力（本机自请求），对应 Cordis 的 `ctx.fetch` 服务（F-2）。
   *
   * 为什么需要：「下载原始日志 (ZIP)」走的是 **DSH 自己的** `/api/session.export` —— 它挂在带
   * 浏览器认证的 `/api` 前缀下，浏览器半既分不清 401 / 404 / 网络失败，也无法把「路由根本没注册」
   * 与「持久化后端缺服务」分开。宿主在进程内自请求探测一次就能拿到**状态码 + 正文**，从而把可
   * 操作的原因下发给界面（详见 src/routes/history.ts 的文件头）。
   *
   * 可选：缺省时调用点必须如实降级（探测回「拿不到状态码」的保守三态、代理回 503），绝不猜成
   * 「会话不存在」或「本机不支持」。
   */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /**
   * 本实例 web 监听的端口（未监听 web 的部署为 undefined），与 `fetch` 配对使用（F-2）。
   *
   * 为什么必须显式给：自请求要带 `Host: 127.0.0.1:<port>` —— DSH 的 `/api` 围栏按 Host 头判
   * 「是不是本机」并做同源比较，端口写错会被判成不允许的来源（403）；而 403 在本插件里代表
   * 「被认证挡在门外」→ 后果是**入口恒隐藏**（正是要避免的那一类静默错误）。
   * 因此端口未知时一律**不发请求**，如实降级。
   */
  webPort?: number;
}

/* ---------------- 导入计划（§13.3 十类 + 决策） ---------------- */

export type PlanItemKind =
  | 'Create' | 'Update' | 'Skip' | 'Conflict' | 'Install'
  | 'MissingSecret' | 'MissingDependency' | 'PathMapping' | 'Warning' | 'Error';

export type ItemResolution = 'keepCurrent' | 'useImported' | 'review';
export type GlobalConflictStrategy = 'merge' | 'replace' | 'skipExisting';

/**
 * 会话格式处置（T1）：导入/同步遇到「本机读不了的会话」时怎么办。
 *
 * 是 client ↔ host 的**线上契约**（请求体字段 `sessionFormatDisposition`），因此登记在 core
 * （与 ItemResolution / GlobalConflictStrategy 同级），由 `src/ui/session-format-disposition.ts`
 * 提供判定与展示逻辑；core 引擎本身不消费它（由路由在计划阶段判定，core 只负责把
 * 「哪条会话读不了」标到 PlanItem.formatUnsupported 上）。
 */
export type SessionFormatDisposition = 'abort' | 'skip' | 'guide';

export interface ConflictDecision {
  itemId: string;
  resolution: ItemResolution;
  /**
   * 这条裁决是**谁**下的（issue #136 A）：
   * - `'item'`：用户对该计划项逐项决策（`decisions.resolutions[id]`，含导入页的逐行确认）——
   *   适配器可把它当作「我确实要这一行按导入值写」的确认。
   * - `'section'`：由**分区级**裁决换算而来（合并落地 `planMergeApply` 的 second pass 把
   *   「该分区已裁决」逐项注入成 `useImported`）。分区级裁决决定「分区是否应用」，
   *   不构成对某一行值的确认，写回守卫不得据此清空本机明文。
   * - 缺省：未标注来源。写回守卫按**未确认**处理（默认拒绝清空）—— 忘了标注只会少清空，
   *   不会误清空；确认必须显式写明来源。
   */
  decidedBy?: 'item' | 'section';
}

export type { PathMapping };

export interface PathIssue {
  kind: 'missing' | 'platformMismatch' | 'homeMismatch';
  value: string;
  mappedTo?: string;
  /**
   * 这条路径来自哪个分区（目前只有 workspaces / mcp 会被探测出路径问题）。
   *
   * 为什么要有它：导入向导的路径映射页必须**只问这次真的会写盘的路径** ——
   * 用户没勾「工作区」时不该被要求为工作区路径指定新位置（真机反馈：明明没选工作区，
   * 却被列了 7 条工作区路径）。core 只负责如实标注来源，是否要问由调用方结合本次选择决定。
   * 缺省 = 来源未知（旧宿主未回传该字段）→ 调用方按「保守显示」处理。
   */
  section?: SectionId;
}

export interface SnapshotTarget {
  adapter: SectionId;
  ref: string;
  /**
   * patch 行类目标的**所在层**（相对 homeDir 的 POSIX 路径，见 core/patch-layers.ts）。
   *
   * 为什么必须带上：patch 行有两层（home 层 + profile 层），同一 `ref`（lineId）在两层的
   * 原值不同、写入位置也不同。缺省 = 用户层（`cordis.patch.yml`），保持旧调用方行为不变。
   */
  file?: string;
}

export interface PlanItem {
  id: string;                 // 稳定项 id（plugin:pkg / prompt:name / workspace:<id> …）
  /**
   * 「最小可拆单元」id（Phase 2 条目级导入选择，可选）。
   *
   * 为什么需要它：导入选择器不能按裸计划项勾选 —— skills/sessions 的计划项是**逐文件**的
   * （`skills:bar/SKILL.md`、`skills:bar/ref.md`），而用户心智里是一个技能/一次会话。
   * 由适配器用与导出侧 `listUnits()` **同一套** unitIdOf 规则声明单元 id，两端因此自动对齐
   * （排除 `skills:bar` 即排除其全部成员项），UI 无需猜前缀。
   *
   * 缺省 = 本项自身即一个单元（插件包、工作区记录、patch 行等）。
   */
  unitId?: string;
  /**
   * 单元的**展示名**（可选；宿主在计划生成后填充，如 sessions 的「会话标题」）。
   *
   * 为什么由宿主填：会话标题在 DSH 自己的存储里（`$DSH_HOME/storages/session_projcache.json`），
   * 引擎看不到也不该猜。缺省 = UI 退回用单元 id（会话目录名）显示 —— 用户实测「导入页只显示
   * 文件名」就是这个缺省态。纯展示字段：不参与勾选/执行契约。
   */
  label?: string;
  /** 单元的**二级分组名**（可选，同 `/export-preview` 的 `ExportUnit.group` 语义；纯展示）。 */
  group?: string;
  /** 空白会话（从未提问；同 `ExportUnit.blank`，只下发事实、文案由界面本地化）。 */
  blank?: boolean;
  /** 本项对应的**工作区记录拥有的会话 id**（工作区计划项专用；issue #45 勾选联动）。 */
  sessionIds?: string[];
  /** 本工作区计划项 **path 的 cwd 目录键**（`projectKeyOf(path)`；issue #45 勾选联动第二判据）。 */
  projectKey?: string;
  /**
   * 本单元挂在哪些父单元下面（跨分区展示嵌套；**目前只有附件计划项会带**）。
   *
   * 与 `ExportUnit.parentUnitIds` 同义，只是数据来源相反：导出侧由 `enrichUnits()` 读**本机**
   * 会话日志算归属，导入侧由 `AttachmentsAdapter.analyzeImport()` 读**包内** sessions 日志算
   * （`refsOfLogBytes()` 同一份解析口径）。缺省 = 归属不可知（解析失败 / 无 sessions 分区 / 日志
   * 超上限），UI 退回扁平渲染；**不在清单里的父 id** 由 UI 过滤掉，不猜归属。
   */
  parentUnitIds?: string[];
  /**
   * 父对话的会话裸键（只有子代理会话的计划项可能有值）。
   *
   * 与 `ExportUnit.parentSessionId` 同义（勾选联动「勾子带父、勾父带子树」）。导入侧由包内
   * sessions 的分区数据算出；算不出就不设字段（不猜）。
   */
  parentSessionId?: string;
  /**
   * 本插件声明的关联数据区域（`plugin:<包名>` 计划项专用；与 `ExportUnit.relatedAreas` 同源）。
   *
   * 导入预览页的「按插件看」树依赖它把 `pluginData` / `pluginAssets` 单元挂到对应插件名下；
   * 缺省 = 该插件无关联区域，纯展示字段，不参与执行契约。
   */
  relatedAreas?: readonly PluginAreaRef[];
  kind: PlanItemKind;
  adapter: SectionId;
  description: string;
  detail?: string;
  severity: 'info' | 'warning' | 'error';
  /**
   * 本项对应的会话单元**本机读不了**（格式版本高于本机 DSH 支持的版本）。
   *
   * 语义：DSH 读会话时对非本 build 的 `header.version` 直接拒绝，而会话列表静默跳过
   * → 这一项即使写入成功，用户在 DSH 里也看不到这条对话。UI 据此提供「中止 / 跳过 / 引导升级」。
   */
  formatUnsupported?: { version: number; target: number };
  /**
   * P3：本项对应的会话单元**与本机同名会话的逐条比对结论**（展示字段；唯一会动 kind 的场合见下）。
   *
   * 为什么必须下沉到计划项：用户勾选/取消的是计划项，而「这一条会把本机多出来的 40 条消息
   * 覆盖掉」这句话只有挂在这一项上才指认得清。缺失 = 未比对（本机没有同名会话 / 未跑比对）。
   *
   * 唯一例外（D6）：导出侧重打包过的会话日志「字节不同、事件逐条一致」，文件哈希判等必然判
   * 冲突；此时 `verdict === 'identical'` 且两侧都没有单边领先的事件条数 → 该项被改判 `Skip`
   * （不写入任何内容），description 换成 `import.sessionIdentical`。判定只在
   * `session-verdict-plan.ts` 一处，且不碰 `Error` 项与其它分区。
   */
  sessionVerdict?: SessionVerdictFlag;
  conflict?: ConflictDecision;
  /** 冲突项的两方/三方展示快照（纯展示字段；由适配器填充，出口须脱敏，不参与执行契约）。 */
  conflictPreview?: {
    local?: unknown;
    remote?: unknown;
    ancestor?: unknown;
    diff?: string;
  };
  pathMapping?: PathMapping;
  missingDependency?: string;
  /**
   * customData 规则创建项携带的规则声明（只有 customData 适配器会产出/消费；不用于展示）。
   * 目标机缺少该规则时由导入计划生成一项，apply 时合并进规则文件。
   */
  customDataRule?: ManifestCustomDataRule;
  /**
   * 该项写入是「读已有内容后合并」而不是整文件覆盖：目标冲突守卫据此放行同一目标上的多个合并写。
   * 目前只有 customData 规则创建项使用。
   */
  mergeTarget?: boolean;
  target?: SnapshotTarget;    // 该项将修改的目标（快照登记用）
}

/** applyItem 结果。warning=true 表示“未应用但属非致命”（如目标路径不可达/需人工映射），
 * 引擎记为警告、不触发失败回滚（§34.17 单项失败不拖垮整体）。 */
export interface ApplyResult {
  ok: boolean;
  message?: string;
  needsRestart?: boolean;
  warning?: boolean;
  /**
   * 失败类别（issue #154 的结构化归因；**可选，缺省 = 适配器没给出类别，引擎不猜**）。
   *
   * 只有真正「尝试了但没生效」的分支才该带它，例如插件通道的
   * `'plugin-install'` / `'plugin-update'`；其它 warning（目标不可达、需人工映射）
   * 没有稳定类别，保持省略。引擎把它原样带到 `ExecutedItem.category` →
   * `ImportIneffectiveItem.category`，供上层按类别分句，而不是让用户数同质告警。
   */
  category?: string;
}

/**
 * `ConfigAdapter.clearLocal()` 的结果（未裁决冲突「删除本机」的 JSON 分区路径）。
 *
 * `cleared` = 实际被清掉的本机条目/行数；`needsRestart` 透传宿主要求（如卸载插件、改 patch）；
 * `warnings` 只放非致命说明（不改变「已清空」这一结论，调用方不得据此把失败说成成功）。
 */
export interface ClearLocalResult {
  cleared: number;
  needsRestart?: boolean;
  warnings?: string[];
}

/* ---------------- 三段式输入输出 ---------------- */

/* ---------------- P3：会话逐条比对（导入前体检） ---------------- */

/**
 * 同名会话的比对结论。
 *
 * - `new`：本机没有这条会话（导入 = 新增，不覆盖任何东西）；
 * - `identical`：逐条一致（含「只差 bookkeeping 事件」）；
 * - `packAhead`：包内是本机的延长 → 导入后本机多出 N 条；
 * - `localAhead`：本机是包内的延长 → **导入会覆盖掉本机多出的 N 条**；
 * - `diverged`：前缀之后两边都有内容（分叉；导入按包为准）；
 * - `unreadable`：本机那一份读不出来（日志损坏/门面不可用）→ 不猜，不算一致。
 */
export type SessionVerdict = 'new' | 'identical' | 'packAhead' | 'localAhead' | 'diverged' | 'unreadable';

/** 单个会话单元的比对结果（unitId 与计划项同形：`<projectKey>/<会话目录>`）。 */
export interface SessionCompareRow {
  unitId: string;
  verdict: SessionVerdict;
  /** 包内该单元的事件条数（多份日志累加） */
  packEvents: number;
  /** 本机同名单位的事件条数 */
  localEvents: number;
  /** 包比本机多出的条数（packAhead / diverged 时给出） */
  packAheadBy?: number;
  /** 本机比包多出的条数（localAhead / diverged 时给出；diverged = 会被覆盖掉的条数） */
  localAheadBy?: number;
  /** 首个不一致位置（0 起；diverged 时给出） */
  divergedAt?: number;
  /** 会话标题（读得到时给；读不到不猜） */
  title?: string;
}

/** 体检摘要：逐条明细 + 附件缺口 + 抽样情况。 */
export interface SessionCompareSummary {
  /** 真正比对过的会话单元**
   *  （受条数/字节预算约束；未比对的不进 rows） */
  rows: SessionCompareRow[];
  /** 因预算未比对的单元数（>0 时报告必须写明「另有 N 条未比对」） */
  skipped: number;
  /** 包内会话日志引用到的附件 id 总数（含重复去重后） */
  attachmentsReferenced: number;
  /** 被引用但**包内没有**该对象的附件 id（导入后会显示为缺失） */
  attachmentsMissing: string[];
}

/** 计划项上的比对标记（只读展示用；不含本机事件正文）。 */
export interface SessionVerdictFlag {
  verdict: SessionVerdict;
  packEvents: number;
  localEvents: number;
  /** 本机比包多出的条数（>0 时 UI 必须明说「会覆盖掉」） */
  localAheadBy?: number;
  packAheadBy?: number;
}

export interface ImportAnalysis {
  valid: boolean;
  errors: string[];
  warnings: string[];
  compatibility: 'excellent' | 'good' | 'partial' | 'unsupported';
  /**
   * 兼容性判定的**结构化原因**（可选；旧调用方缺省即不展示 —— 界面按原因解释评分，
   * 见 `CompatibilityReason`）。与 `compatibility` 同源，永不单独维护。
   */
  compatibilityReasons?: CompatibilityReason[];
  /**
   * 备份侧事实（可选）：来源 DSH 版本 / 平台 / schema 版本。
   * 界面用它解释「为什么是部分兼容」（例如跨平台、来源更旧/更新）。
   */
  source?: { dshVersion: string; platform: string; schemaVersion: number };
  /** 本机侧对照（可选）：当前 DSH 版本 / 平台。与 `source` 成对展示，缺省则界面不显示对照行。 */
  target?: { dshVersion: string; platform: string };
  sectionsInZip: SectionId[];
  /**
   * 备份 manifest 声明启用、但**本版本不认识**的分区 id（不在 `SECTION_IDS` 中）。
   *
   * 语义（G-01/G-02/G-03）：这些分区的数据被跳过、未导入，且**绝不**计入
   * `missingSections` —— 它们并非「备份声明了但文件缺失」，而是「本插件不认识」。
   *
   * 当前用户可见路径是 `warnings` 里的文案键 `import.unsupportedSections`
   * （`ImportWizardView` 直接渲染 `analysis.warnings`）；本字段供第三方实现者与
   * 后续 UI 做结构化展示（例如把「未知分区」与「版本过高」分列）。**尚无 UI 消费点。**
   */
  unsupportedSections: string[];
  /**
   * 已知分区、但其数据 `version` **高于**本版本支持的 1 → 该分区已被跳过（G-05）。
   *
   * 与 `unsupportedSections` 的区别：那个是「本插件不认识这个分区」，这个是
   * 「认识这个分区，但它来自更新的格式」。两者都只告警、不阻断整个 bundle。
   *
   * 当前用户可见路径是 `warnings` 里的文案键 `import.unsupportedSectionVersion`；
   * 本字段供第三方实现者与后续 UI 与 `unsupportedSections` 分列展示。**尚无 UI 消费点。**
   */
  unsupportedVersions: { section: SectionId; version: number }[];
  pluginSummary: { installed: number; toInstall: number };
  pathIssues: PathIssue[];
  secretCount: number;
  dependencyIssues: { item: string; dependency: string }[];
  /** 备份是否加密（manifest.security.encrypted）：加密备份的凭据必须用解密密码恢复 */
  encrypted: boolean;
  /**
   * 会话格式体检摘要（可选；宿主未注入探针 / 本机版本解析不到时为 undefined）。
   *
   * `unreadable` 只含**明确判定读不了**的会话单元（version > 本机支持版本）；
   * `target` 为 null 表示本机版本无法判定（此时不猜、不判读不了）。
   */
  sessionFormats?: {
    target: number | null;
    unreadable: { unitId: string; version: number }[];
    sampled: number;
    skipped: number;
  };
  /**
   * P3：会话逐条比对摘要（可选；包里没有会话 / 本机读不到会话目录时为 undefined）。
   *
   * 与 `sessionFormats` 互补：格式体检回答「本机读不读得了」，本字段回答「导入会覆盖掉什么」。
   */
  sessionCompare?: SessionCompareSummary;
  /**
   * 凭据可恢复性摘要（issue #39 Feature 2；**可选字段**，旧调用方零改动）。
   *
   * 目的：让宿主不必自己解开 `security/secrets.enc` 再解析 `.credentials.yaml` 才能
   * 判断「包里的凭据能不能自动回填」（那等于把 `.credentials.yaml` 的布局知识复制到
   * 每个宿主，正是 issue #39 的坑）。**只回传 ref 名，永远不回传任何值。**
   *
   *  - `inArchive`：归档声明携带真实凭据值（`manifest.security.containsSecrets`）；
   *  - `refs`：本次分析**实际解出**的凭据 ref 名（宿主未提供解密结果时为 `[]`；
   *    即「包含密码」这一前提不具备时，只能给出 `inArchive=true` 而不能给出名字）；
   *  - `satisfied`：`refs` 中**本机已配置**的子集（无需回填、也无需人工补录）。
   */
  credentials?: { inArchive: boolean; refs: string[]; satisfied: string[] };
}

export interface ImportDecisions {
  strategy: GlobalConflictStrategy;
  resolutions: Record<string, ItemResolution>;
  pathMappings: PathMapping[];
  /**
   * P4「导入到 <目录>」：把包内每个工作区放到该目录下的同名子目录里（重名顺延 -2 / -3）。
   *
   * 缺省/空 = 不推导（工作区路径仍由基础路径重定基与用户映射决定，行为与改造前一致）。
   * 推导结果以 PathMapping（appliesTo: ['workspaces']）形式并入计划，排在基础路径重定基**之前**，
   * 因此它覆盖「导出机 home → 本机 home」的自动重定基；用户手填的工作区映射仍然最优先（被跳过的源路径不推导）。
   */
  workspaceRoot?: string;
}

export interface ImportPlan {
  items: PlanItem[];
  globalStrategy: GlobalConflictStrategy;
  pathMappings: PathMapping[];
  /**
   * 本次**自动**加入的基础路径重定基规则（导出机 DSH home → 本机 DSH home；issue #45）。
   *
   * 只读展示用：它已被并入 pathMappings（排在最前，用户映射随后生效）。缺省 = 两边基础路径相同
   * 或旧包没带 sourceHome（此时不做任何自动改写，行为与改造前一致）。
   */
  automaticMappings?: PathMapping[];
  missingSecrets: { ref: string; required: boolean }[];
  needsRestart: boolean;
  estimatedActions: Record<SectionId, number>;
  /** F4：被删除墓碑（tombstone）过滤掉的计划项（缺省/空数组 = 无过滤；UI 据此提示用户） */
  skippedTombstoned?: SkippedTombstone[];
}

/** F4：被墓碑过滤的计划项记录（条目级：kind+id；分区级：kind='section'，id=分区 id） */
export interface SkippedTombstone {
  kind: TombstoneKind;
  id: string;
  adapter: SectionId;
}

export interface ExecutedItem {
  itemId: string;
  /** warning = 未应用但非致命（目标不可达等），不计入失败、不触发回滚 */
  status: 'ok' | 'skipped' | 'warning' | 'failed';
  message?: string;
  /** 用户主动跳过（导入中点击「跳过当前插件」）：status 为 skipped 且此标记为 true。
   * 结果页据此区分「用户跳过」与「引擎跳过」，并提供重试入口。 */
  skippedByUser?: boolean;
  /** 失败类别（透传自 `ApplyResult.category`；缺省 = 该项所属适配器没给出类别） */
  category?: string;
}

/**
 * 本次导入「没有生效」的计划项（`status: 'warning'`：非致命失败，未触发回滚也不计入失败）。
 *
 * 为什么必须单独成一个字段（issue #56 的第二条线）：插件安装失败是**刻意**的 warning
 * （一个装不上的插件不该拖垮已成功的其余配置，§34.17），但结果对象里只有 `ok: true` 与
 * 一串 warnings —— 同步/导入的上层据此只报「成功」，用户看到的是「同步完成」，
 * 而**排在它后面的步骤根本没执行**（真机：插件安装排在凭据之前，于是密钥没导进来，
 * 用户是靠事后翻日志才发现）。本字段让「哪一项没生效」成为结果的一部分，
 * 由上层如实展示，而不是埋在告警列表里。
 *
 * `adapter` 是自由字符串（**刻意不声明为 SectionId**）：warning 项也可能来自分区收尾
 * （itemId 形如 `plugins:finalize`），此处只作展示用的分类标签。
 */
export interface ImportIneffectiveItem {
  /** 计划项 id（含收尾项 `<adapter>:finalizeImport`） */
  itemId: string;
  /** 分区/步骤分类（展示用） */
  adapter: string;
  /** 如实原因（已含可复制的手动修复提示） */
  message?: string;
  /**
   * 失败类别（issue #154）：插件通道用 `'plugin-install'` / `'plugin-update'` /
   * `'plugin-remove'`；缺省 = 适配器没给出类别（不猜、不按 itemId 前缀推导）。
   *
   * 上层据此把「N 条同质告警」折成「N 个安装失败、N 个更新失败」，
   * 并让「部分应用不得回推」有稳定判据（谁没落地、落的是哪一类）。
   */
  category?: string;
  /**
   * 该项**真正所属的分区 id**（issue #154）：插件项恒为 `'plugins'`。
   *
   * 必须与 `adapter` 分开：`adapter` 是展示字符串（插件项取到的是 `'plugin'`），
   * 不能当分区 id 用（`plugin` 不是 `SectionId`）。这里取「当前正在执行的那个适配器」
   * 的 `id`，不从 `itemId` 前缀猜。
   */
  sectionId?: SectionId;
}

export interface ImportResult {
  ok: boolean;
  executed: ExecutedItem[];
  needsRestart: boolean;
  missingSecrets: string[];
  warnings: string[];
  rollback: RollbackReport | null;
  snapshotId: string | null;
  /**
   * 未生效项（status='warning'；字段只增不改，旧调用方忽略即可）。
   *
   * 与 `ok` 的关系：**不改变** ok 语义（warning 仍不算失败、不触发回滚）——
   * 这里只是把「部分成功」从「一串文字」升级为「可判定的结论」。
   * 空数组时省略该字段（旧行为逐字节不变）。
   */
  ineffective?: ImportIneffectiveItem[];
  /** F4：本次导入被删除墓碑过滤掉的条目（缺省/空 = 无过滤；UI 据此提示用户） */
  skippedTombstoned?: SkippedTombstone[];
  /**
   * issue #39：本次导入**从加密归档内解出并回填本机**的凭据条数（字段只增不改）。
   * 缺省 = 未经归档恢复（普通备份 / 用户手工补录），此时不出现该字段。
   * 只回传条数，绝不回传 ref 名或值——结果会进 run 账并回传浏览器。
   */
  credentialsRestored?: number;
  /**
   * 用户在运行中心终止了本次导入（宿主 /runs/cancel 在**计划项边界**协作式取消）。
   * true 时 executed 只覆盖已尝试的项，且 keptPartial 表明用户如何处置已应用部分。
   */
  cancelled?: boolean;
  /**
   * 终止时用户选择「保留已应用项」（cancelled=true 时才有意义）。
   * 保留 = 在安全点停下 + 跑完分区收尾 + 未执行项在 journal 里显式标 skipped。
   * 此时快照**保持可用**（不标 done / 不标 rolled-back），用户可事后在「备份」页手动回滚。
   */
  keptPartial?: boolean;
  /**
   * keptPartial=true 时的启动自洽审计结论（缺省 = 未审计，UI 必须如实说「未验证」）。
   * 字段只增不改：旧客户端忽略它即可。
   */
  bootSafety?: {
    verdict: 'safe' | 'repaired' | 'unsafe';
    issues: { id: string; severity: 'warn' | 'error'; detail: string; fixed: boolean }[];
    prunedBundles: { name: string; reason: string }[];
    unchecked: string[];
  };
  /**
   * 本轮 executed 的 `itemId` → 分区 id（含 `<adapter>:finalize` / `:finalizeImport` 这类收尾项）。
   * 缺省 = 老结果无此信息（调用方按「映射不到」的保守侧处理）。
   *
   * 为什么必须由 analyzer 透出：收尾项不在 `plan.items` 里，只按计划建表必然把它们判成
   * 「无法归属」⇒ 整轮 applied 全记未落地；按 itemId 前缀反推分区会误判（`plugins:install:xxx`）。
   * 字段只增不改：旧调用方忽略即可。
   */
  executedSectionIds?: ReadonlyMap<string, SectionId>;
}

/* ---------------- 导入上下文（传给 adapter.analyzeImport / applyItem） ---------------- */

export interface ImportContext {
  manifest: Manifest;
  targetPlatform: string;
  /** 目标 DSH 门面（adapter 比较目标状态 / 写入 / 读取数据用） */
  target: HostContext;
  /** 已由 PathMapper 处理后的各分区最终数据（adapter.applyItem 从这取写入内容） */
  sections: Map<SectionId, unknown>;
  pathMappings: PathMapping[];
  resolutions: Record<string, ItemResolution>;
  /** 用户补录的秘密值（仅内存，永不落盘/日志） */
  secretInputs: Record<string, string>;
  decryptedCredentials?: Map<string, string>;
  log: Logger;
  /** 消息翻译器（analyzer 注入；适配器用它生成计划项描述/校验/结果消息） */
  msg: MsgFunc;
  /**
   * 超大文件条目的**落盘旁路表**：ZIP 内相对路径 → 已解压到临时目录的文件。
   *
   * 只由 analyzer 在「文件后端 + 条目 > EXTERNAL_ENTRY_THRESHOLD」时注入；sync / export
   * 永不经过它。适配器**必须**先声明 `supportsExternalEntries` 才能拿到它；拿到后
   * `files[].data` 是空字节（内容在盘上），只能用 `path` 做流式比对 / `copyFile` 落盘。
   * 临时文件的生命周期 = 一次 `analyzeImport` / `createImportPlan` / `executeImportPlan` 调用，
   * 调用结束（含失败）由 analyzer 整体删除。
   */
  externalEntries?: ReadonlyMap<string, { path: string; size: number }>;
  /**
   * 会话日志扫描摘要（跨适配器共享；**只放摘要，绝不缓存原始行文本**）。
   *
   * 键 = 分区内相对路径（`sessions` 分区 `files[].relativePath` 的 POSIX 形态，不带
   * `sessions/` 前缀）；值 = 该日志的事件条数 + 被引用的 attachmentId 集合。
   *
   * 生产者只有 sessions（比对/统计那一趟解码顺手写入），消费者只读：命中时省掉一次
   * 同日志解码，**未命中必须自己解**（没有共享数据 ≠ 这条日志没有引用）。
   * 值里没有 mediaType/name 这类逐引用的元数据，所以需要真名/MIME 的消费者仍要自己解 ——
   * 摘要是「省重复解码」的通道，不是「替代解析」的通道。
   */
  sharedLogScan?: Map<string, { events: number; attachmentIds: Set<string> }>;
  /**
   * 执行日志回调（executeImportPlan 注入；适配器在发出子进程命令等动作时调用）。
   * 行文本只允许非敏感内容（命令/操作摘要），绝不写入密钥/密码/补录值；
   * Dry Run / 分析阶段未注入（undefined），调用方可空调用。
   */
  onLog?: (line: string) => void;
  /**
   * 当前计划项的中止信号（executeImportPlan 注入；适配器在启动子进程时传给宿主 install）。
   * 用户点击「跳过当前插件」时宿主 abort 该信号 → 子进程被 kill → 该项标记为 user-skipped。
   * 非插件项 / Dry Run 阶段为 undefined。
   */
  signal?: AbortSignal;
}

/* ---------------- Snapshot / Rollback（§8） ---------------- */

export type SnapshotEntryKind = 'settingsNamespace' | 'credential' | 'patchLine' | 'file' | 'workspaceRecord';

export interface SnapshotEntry {
  kind: SnapshotEntryKind;
  adapter: SectionId;
  ref: string;
  /** patchLine 条目：原行所在层（相对 homeDir 的 POSIX 路径）。缺省 = 用户层（旧快照） */
  file?: string;
  /** 原值（credential 条目不含值，仅 existed 标志；file 条目不需要） */
  before?: unknown;
  revision?: number;
  /** file 条目：原文件副本在快照存储中的位置 */
  copiedTo?: string;
  /** credential/file 条目：原目标是否存在 */
  existed?: boolean;
  /** 所属快照 id（file 条目回滚读取 blob 时使用） */
  snapshotId?: string;
  /** P1-8：原文件权限位（仅 file + existed=true；**不进** computeMetadataHash，兼容旧快照） */
  mode?: number;
  /** P1-8：原文件修改时间 ms（仅 file + existed=true；**不进** computeMetadataHash，兼容旧快照） */
  mtimeMs?: number;
}

/** 快照生命周期状态（M1 增强；旧快照无此字段，视为未知/兼容） */
export type SnapshotStatus = 'pending' | 'done' | 'rolled-back';

/** 快照 readiness（Phase 4）：CREATING = 未完成不可用；READY = 已验证可恢复。旧快照无此字段 → LEGACY。 */
export type SnapshotReadiness = 'CREATING' | 'READY';

/** 快照完整性 manifest（Phase 4，F1）：blob hashes + 破坏性内容 hash。 */
export interface SnapshotManifest {
  schemaVersion: number;
  snapshotId: string;
  entryCount: number;
  /** blobPath → sha256（blob 完整性） */
  blobHashes: Record<string, string>;
  /** 破坏性内容（entries + hostFileBackups + beforePlugins）的 sha256；稳定（不含 readiness/status） */
  metadataHash: string;
}

/** 宿主整文件备份登记（M1）：导入前对 $DSH_HOME 关键文件的整文件快照。
 * relPath 相对 $DSH_HOME（如 settings.yaml / cordis.patch.yml / profiles/<p>/cordis.patch.yml），
 * blobPath 为快照内 blob 路径（existed=false 时为空串，表示该文件当时确实不存在）。 */
export interface HostFileBackup {
  relPath: string;
  blobPath: string;
  existed: boolean;
  /**
   * 探测到**存在**、但这一次读不出来（EACCES / EBUSY / IO 错）：existed 仍为 true、blobPath 为空串。
   *
   * 为什么必须与 existed:false 分开：恢复侧「快照里没有、现在有 → 删掉」这条动作是按 existed 判定的，
   * 把「没读到」写成「本来不存在」会让恢复**删掉用户真实的文件**（Windows 上 settings.yaml 被占用即触发）。
   * 存在但读不到的条目一律只跳过并如实告警，绝不参与删除判定（与「读不到 ≠ 没有」同一条口径）。
   */
  unreadable?: boolean;
  /** P1-8：原文件权限位（仅 existed=true && !unreadable；**不进** computeMetadataHash） */
  mode?: number;
  /** P1-8：原文件修改时间 ms（仅 existed=true && !unreadable；**不进** computeMetadataHash） */
  mtimeMs?: number;
}

/**
 * 一轮同步里**跟随远端删除**掉的插件（issue #132）。
 *
 * 为什么写进快照：undo 必须能把用户装回去 —— 删插件是不可逆的外部副作用，只有快照记得
 * 「删的是谁、哪个版本」。有意**不进** computeMetadataHash（它只覆盖 entries/hostFileBackups/
 * beforePlugins 三样破坏性内容），因此记录它不需要重写 manifest 与 blob。
 */
export interface SnapshotPluginRemoval {
  name: string;
  /** 删除时本机已装的版本（快照记的是事实；重装用 target = name@version） */
  version: string;
  /** 重装目标（name@version；版本未知时就是裸包名） */
  target: string;
}

export interface Snapshot {
  id: string;
  createdAt: string;
  sourceZip: string;
  entries: SnapshotEntry[];
  /** 生命周期状态：pending（已生成，导入未完成）/ done（导入成功）/ rolled-back（失败已回滚）。旧快照缺省 */
  status?: SnapshotStatus;
  /** 导入前已安装插件清单（M2 restore 撤销插件时与当前已装对比）。旧快照缺省 */
  beforePlugins?: PluginInfo[];
  /** 本轮跟随远端删除的插件（issue #132；restore 计划里对称地重装）。旧快照缺省 */
  pluginRemovals?: SnapshotPluginRemoval[];
  /** 宿主整文件备份（settings.yaml / settings.json / cordis.patch.yml / profiles/<p>/cordis.patch.yml）。旧快照缺省 */
  hostFileBackups?: HostFileBackup[];
  /**
   * 拍这份快照时**本机 DSH 的版本**（F-4；可选）。
   *
   * 为什么需要：恢复是**离线**路径，否则事后无从知道「这份快照是哪个 DSH 版本下拍的」——
   * 跨版本恢复恰恰是最需要说清楚的一种情况。三条硬边界：
   *  ① **必须可选**：旧快照没有这个字段是常态，旧快照恢复路径一字不变；
   *  ② 只在**两侧都已知且不同**时才给可见告警，**绝不硬拒**（本插件的兼容性口径是「打分 + 原因」）；
   *  ③ 值只写**能证明的真实版本**（宿主 `HostContext.dshVersion`）；解析不到时**不写** ——
   *     绝不写 'unknown' 之类的占位值，否则恢复时会拿占位值当「已知版本」误报版本不同。
   */
  dshVersion?: string;
  /**
   * 拍这份快照时**所属档案名**（originProfile；可选）。
   *
   * 为什么需要：插件数据目录 `$DSH_HOME/dsh-config-manager` 被所有 DSH profile 共用，
   * 快照库会混进 web / desktop / Test1 等多个档案的条目 —— 不记来源就分不清哪条属于谁。
   * 三条硬边界（与 dshVersion 同口径）：
   *  ① **必须可选**：旧快照没有这个字段是常态，旧快照的列表与恢复路径一字不变；
   *  ② 值只写**能证明的真实档案名**（宿主 `HostContext.profile`）；取不到时**不写** ——
   *     绝不写 'unknown' 之类的占位值，否则界面会把「不知道」当成一个真实档案去分组与筛选；
   *  ③ 只用于**标注与筛选**，绝不参与恢复/保留判定（来自他人档案的快照照样可恢复）。
   */
  originProfile?: string;
  /** 置顶标记（P1-⑧）：置顶快照在保留清理（自动删最旧）中豁免，需用户手动删除 */
  pinned?: boolean;
  // ---- Phase 4 新增（F1：operation-bound + integrity + readiness）----
  /** 绑定 upgrade operation（journal.operationId ↔ snapshot.operationId） */
  operationId?: string;
  /** 来源操作类型（import/profile-switch/sync-apply/reinstall） */
  operationType?: string;
  /** 环境绑定（journal.environmentFingerprint ↔ snapshot.environmentFingerprint） */
  environmentFingerprint?: string;
  /** ownership epoch（journal.ownerInstanceId ↔ snapshot.ownerInstanceId） */
  ownerInstanceId?: string;
  /** readiness：CREATING = 未完成不可用；READY = 已验证可恢复。旧快照缺省 → LEGACY */
  readiness?: SnapshotReadiness;
  /** 完整性 manifest（blob hashes + 破坏性内容 hash） */
  manifest?: SnapshotManifest;
}

/** 快照存储（默认文件实现见 core/backup.ts；测试可用内存实现） */
export interface SnapshotStore {
  save(snapshot: Snapshot, blobs?: Map<string, Uint8Array>): Promise<string>;
  load(id: string): Promise<Snapshot>;
  readBlob(id: string, blobPath: string): Promise<Uint8Array>;
  /** 标记快照生命周期状态（导入成功→done；失败回滚→rolled-back；持久化由实现负责） */
  updateStatus(id: string, status: SnapshotStatus): Promise<void>;
  /**
   * 记录「本轮跟删掉的插件」（issue #132）：只重写 snapshot.json 的这一个字段，
   * 不动 manifest 与 blob（它不在 metadataHash 覆盖面内）。不可用时调用方**跳过记录**并靠
   * 报告里的重装目标人工兜底，绝不因为记不上就中止同步。
   */
  recordPluginRemovals?(id: string, removals: SnapshotPluginRemoval[]): Promise<void>;
}

/**
 * Phase 4 生产 journal↔snapshot 绑定 context（由宿主注入引擎，引擎在首 destructive side effect 前调用）。
 * 保证「快照 durable+verified 且 journal 已知」先于任何写。结构上兼容 phase3-host 的 JournalRunContext；
 * 这里用最小接口避免 core 引擎依赖 phase3 宿主实现（显式 ctx，无 process-global）。
 */
/** 逐计划项 WAL step 记录（P2-B，Phase 8）：供 reconcile 判精度。 */
export type { JournalStepRecord };

export interface TransactionSnapshotContext {
  operationId: string;
  operationType: string;
  environmentFingerprint: string;
  ownerInstanceId: string;
  /** 记录 journal.snapshotId 并推进 SNAPSHOT_CREATED（快照已 durable+verified 后调用）。 */
  bindSnapshot: (snapshotId: string) => Promise<void>;
  /** 首个 destructive side effect 前调用：SNAPSHOT_CREATED→APPLYING。 */
  markApplying: () => Promise<void>;
  /**
   * 逐计划项 WAL（P2-B，可选）：记录一个将执行/已执行的 step。
   * 文件类项带 beforeFp/afterFp（可证明）；非文件项 external=true（reconcile 维持保守）。
   * 不实现/不传 = 无逐项 journal（opaque intent，保持 Phase 3 行为）。
   */
  recordStep?: (step: JournalStepRecord) => Promise<void>;
}

export interface RollbackReport {
  full: boolean;
  restored: string[];
  failed: { item: string; reason: string; manualHint?: string }[];
}

/* ---------------- 兼容性（§13.3 注释规则） ---------------- */

export interface CompatibilityInput {
  sourceDsh: string;
  targetDsh: string;
  sourcePlatform: string;
  targetPlatform: string;
  schemaVersion: number;
  missingSections: SectionId[];
}

export type CompatibilityScore = 'excellent' | 'good' | 'partial' | 'unsupported';

/**
 * 兼容性判定的**结构化原因**（2026-09：把「为什么是这个评分」暴露给 UI）。
 *
 * 为什么需要：此前只有一档总分（excellent/good/partial/unsupported），用户看到
 * 「部分兼容」却不知道该处理什么；core 里唯一能解释的 `describeCompatibility()`
 * 是**硬编码中文**的整句（不能进 i18n 字典，界面也不该直接渲染）。
 *
 * 约定：这里只产出**语义 + 数据**，文案由界面按 kind 查字典（zh/en 各自解析）；
 * `sourceDsh`/`targetDsh`/`sourcePlatform`/`targetPlatform` 是给界面填入文案的**原始事实**，
 * 不是可展示文本。
 */
export type CompatibilityReason =
  | { kind: 'schemaUnsupported'; schemaVersion: number }
  | { kind: 'crossPlatform'; sourcePlatform: string; targetPlatform: string }
  | { kind: 'missingSections'; sections: SectionId[] }
  | { kind: 'sourceNewer'; sourceDsh: string; targetDsh: string }
  | { kind: 'sourceOlder'; sourceDsh: string; targetDsh: string };

/* ---------------- 导出报告（规范 §21） ---------------- */

export interface ExportReport {
  included: { section: SectionId; counts: Record<string, number> }[];
  excluded: SectionId[];
  security: {
    secretsExcluded: boolean;
    containsSecrets: boolean;
    encrypted: boolean;
    redactedHits: number;
    /** 本次导出镜像到本机 vault 的敏感文件数（文件级 vault；0 或缺失 = 未镜像） */
    vaultRefreshed?: number;
  };
  file: { name: string; sizeBytes: number };
  warnings: string[];
  diagnostics?: ReportDiagnostic[];
}

/* ---------------- ConfigAdapter 契约（m5 实现；§13.2） ---------------- */

export type Portability = 'portable' | 'deviceSpecific' | 'platformSpecific';

export interface ConfigAdapter<TSection = unknown> {
  readonly id: SectionId;
  readonly displayName: string;
  readonly defaultIncluded: boolean;
  readonly portability: Portability;
  /**
   * 可选：本分区是「文件集合」——相对路径本身就是身份，不是可配置内容。
   *
   * 导入时的前缀映射**绝不**套用到这类分区：`FileCollectionAdapter` 拿 `relativePath`
   * 当落盘路径，改写它等于把文件搬到 DSH 期望之外的位置。sessions 尤其致命——位置一旦
   * 与 `projectKeyOf(首帧 cwd)/id` 不一致，目标机**下次启动直接失败**
   * （`corrupt session log … header id and cwd identify …`，issue #45 ④ 实测）。
   */
  readonly fileCollection?: boolean;

  /**
   * 可选：本适配器**理解** `ImportContext.externalEntries`（超大条目已落盘、`files[].data` 为空）。
   *
   * 为什么是显式开关而不是约定：analyzer 无法知道适配器会不会把空 `data` 当内容写出去
   * （那等于静默丢文件）。因此只有打开它的适配器才会收到旁路表；包里有超大条目、而对应
   * 适配器没打开 ⇒ analyzer **硬失败**（`import.externalEntryUnsupported`），绝不静默降级。
   */
  readonly supportsExternalEntries?: boolean;

  /** 读取当前 DSH 该类别配置 → 导出数据（无秘密值）。
   *  实现方应尊重 `options.includeItems?.[this.id]`（条目级选择，见 adapters/units.ts）。 */
  export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<TSection>>;

  /**
   * 可选：脱敏**归属标注**（issue #136 C）—— 把 SecretScanner 的命中路径归属回具体载荷单元。
   *
   * 调用点只有一个：`sanitizeSectionData()`（`src/core/section-sanitize.ts`），纯函数语义
   * （不改入参、不读盘）；只做「标注」，绝不把值写回去（脱敏仍是扫描器的职责）。
   *
   * plugins 分区用它把 `patch[i].raw.x` 的命中写进第 i 行的 `redactedPaths`：目标机据此区分
   * 「被剥空」与「用户写空」，写回层才能精确保护本机明文（`src/core/patch-secret-guard.ts`）。
   * 未实现 = 载荷不含归属信息，写回侧走保守分支。
   */
  annotateRedactions?(sanitized: unknown, hits: SensitiveHit[]): unknown;

  /**
   * 可选：**只读预览**（`/export-preview` 用）。
   *
   * 与 `export()` 的唯一区别：文件类分区**不读文件内容、不算 SHA-256**，体积取自
   * `ctx.fs.statSize`（该门面方法未实现时退回 export 语义）。其余语义（条目级白名单、
   * 单元分组、单分区字节闸门、告警文案）必须与 `export()` **同口径** ——
   * 「预览说会带什么」与「导出真的带什么」一旦分叉，用户就会按预览勾选却拿到别的包。
   *
   * 未实现的本分区由调用方退回 `export()`（JSON 分区体积小，代价可忽略）。
   */
  preview?(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<TSection>>;

  /**
   * 可选（Phase 1）：把本分区的导出产物拆成「可单独勾选的最小单元」清单。
   *
   * 契约：
   *  - **纯函数、零 I/O** —— 输入即 export() 已产出的 ExportSection，因此预览端点可以
   *    零额外读盘地枚举（不需要第二次遍历目录/读文件）；
   *  - 与 export(includeItems) **自洽**：本方法产出的 id 就是 includeItems 接受的 id；
   *  - 未实现 = 本分区不可细分（UI 只给整体开关，传入白名单一律忽略）。
   */
  listUnits?(section: ExportSection<TSection>): ExportUnit[];

  /**
   * 可选：**预览富化** —— 给 `listUnits()` 的产物补展示名与跨分区归属（G5 附件子树）。
   *
   * 调用点只有一处：`/export-preview` 枚举完单元之后。为什么不能塞进 `listUnits()`：
   * 那个钩子的契约是**纯函数零 I/O**（id 必须与 `includeItems` 自洽，且预览要能零读盘枚举）；
   * 归属关系（附件被哪条会话用过）只有读会话日志才算得出来。
   *
   * 返回 `null` = 这一次算不出归属，调用方按原样渲染（扁平），**绝不猜**。
   * 抛错视为同款降级，不得让富化失败连带预览失败。
   */
  enrichUnits?(ctx: HostContext, units: readonly ExportUnit[]): Promise<ExportUnit[] | null>;

  /**
   * 可选：单元级「最近活跃时间」（毫秒），键 = **会话裸键**（`sessionIdKey(目录名)`）。
   *
   * 用途：导出选择器的排序时间源（`/export-preview` 在枚举单元后调用）。为什么不能只靠
   * `storages/session_projcache.json` 的 lastPromptAt：那份缓存只覆盖一部分会话（真机实测：同一项目
   * 731 个会话目录里 347 个不在缓存内），缺时间的会话会退化成按 uuid 排序、全部堆在组尾。
   * 目前只有 sessions 分区实现（数据源 = 会话日志文件 mtime）；未实现 / 时间未知 → 空 Map，
   * 调用方按「时间未知」处理，绝不猜成 0。
   *
   * @param statTimes 预览**顺带**取到的「homeDir 相对路径 → mtime」（`SectionPreview.statTimes`）。
   *   给了就应当复用它而**不再逐文件 stat**（这正是「体积与时间合并成一次 stat」的落点）；
   *   缺省 = 旧宿主 / 未实现 `fs.statInfo`，实现方自行取时间。
   */
  unitActivityTimes?(
    ctx: HostContext,
    section: ExportSection<TSection>,
    statTimes?: ReadonlyMap<string, number>,
  ): Promise<Map<string, number>>;

  /**
   * 可选：枚举本机**全部**单元 id（不是本次勾选的那部分）。
   *
   * 用途：会话删除墓碑（P1-5）——「上次推过、本机已不存在」才是「用户删了它」；只看本次
   * 勾选集合会把「这次没勾」误判成删除，把还在的对话打成墓碑。未实现 / 枚举失败 → 调用方
   * 跳过删除检测（保守方向：宁可漏报删除，绝不误标）。
   */
  listAllUnitIds?(ctx: HostContext): Promise<string[]>;

  /**
   * 可选：P3「逐条会话比对」——包内会话 vs **本机同名会话**（同名 = 同一 projectKey + 同一会话目录，
   * 两种目录命名形态都试）。只读、零写入，失败 → null（不猜：读不到就说读不到）。
   *
   * 为什么放在适配器而不是 analyzer：解日志要 zstd 帧与首帧能力，那属于会话字节工具
   * （AGENTS.md 分层纪律：core 不 import 会话字节工具）。纯比对算法在 core/session-compare.ts。
   */
  compareSessions?(
    ctx: HostContext,
    data: TSection,
    /** P3：导入旁路表（大日志落在临时文件里）；缺省 = 全部读内存（老路径） */
    externalEntries?: ReadonlyMap<string, { path: string; size: number }>,
  ): Promise<SessionCompareSummary | null>;

  /** 分析导入数据与目标 DSH 的差异 → 计划项（纯计算，零写入） */
  analyzeImport(data: TSection, ctx: ImportContext): Promise<PlanItem[]>;

  /**
   * 可选：本分区**全部计划项写完之后**的分区级收尾（issue #45 ④）。
   *
   * 为什么需要这一层：有些判定必须等整个分区写完才有意义 —— 一个会话目录含多份 generation，
   * 若在单文件 `applyItem` 里边写边搬，后续文件会被写回旧路径。返回逐条结果（ok / warning / failed），
   * 引擎按现有规则记入 `executed`：warning 非致命、failed 按 `rollbackOnError` 决定是否回滚。
   */
  finalizeApply?(ctx: ImportContext): Promise<ApplyResult[]>;

  /**
   * 可选：**全部**分区收尾完成之后的最后一次收尾（issue #45）。
   *
   * 与 finalizeApply 的区别：finalizeApply 只保证「本分区写完」，而「把会话登记进工作区」要求
   * 会话文件已写盘**且**首帧 cwd 已按映射改写/归位 —— 工作区分区在 APPLY_ORDER 里排在会话之前，
   * 所以这件事必须等所有分区收尾后再做，否则 attachSession 拿旧 cwd 校验必然失败。
   */
  finalizeImport?(ctx: ImportContext): Promise<ApplyResult[]>;

  /** 执行单个计划项（Importer 引擎按阶段调度） */
  applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult>;

  /**
   * 可选：**结构化清空本机该分区的可同步数据**（「未裁决冲突 → 删除本机」的 JSON 分区路径）。
   *
   * 与文件类分区删文件不同：JSON 分区的本机对象来自宿主门面（settings/patch/workspace/插件），
   * 没有原始文件可删。实现方必须经各自门面把「本分区导出的那些数据」重置为空/默认值，
   * 绝不直接改宿主状态文件。未实现 = 该分区不支持删除本机（调用方如实报错，不静默成功）。
   */
  clearLocal?(ctx: HostContext): Promise<ClearLocalResult>;

  /** 结构校验 */
  validate(data: TSection, msg?: MsgFunc): Promise<ValidationResult>;

  /** 可选：导入前快照（缺省用引擎通用快照） */
  snapshot?(targets: SnapshotTarget[], ctx: HostContext): Promise<SnapshotEntry[]>;

  /** 可选：针对本 adapter 的补偿动作 */
  rollback?(entries: SnapshotEntry[], ctx: HostContext): Promise<void>;
}

/* ---------------- 加密提供者（m4 用 node:crypto 实现） ---------------- */

export interface EncryptionProvider {
  encrypt(plaintext: string): Promise<{ blob: Uint8Array; info: EncryptionInfo }>;
  /** authTag 校验失败必须抛错 */
  decrypt(blob: Uint8Array, info: EncryptionInfo, password: string): Promise<string>;
}

/* ---------------- 错误类型 ---------------- */

/** 导入被确认前拒绝执行（安全阀） */
export class ImportNotConfirmedError extends Error {
  constructor(msg?: MsgFunc) {
    super((msg ?? zhMsg)('import.notConfirmed'));
    this.name = 'ImportNotConfirmedError';
  }
}

/** 导入失败：触发回滚后抛出，携带结果供 UI 展示 */
export class ImportFailedError extends Error {
  readonly result: ImportResult;
  constructor(message: string, result: ImportResult) {
    super(message);
    this.name = 'ImportFailedError';
    this.result = result;
  }
}

/** 当前计划项被用户跳过（导入中点击「跳过当前插件」中止子进程）。
 * 宿主 install 中止时抛出；引擎在 applyOne 捕获并记为 skipped + skippedByUser。 */
export class ImportUserSkippedError extends Error {
  constructor(msg?: MsgFunc) {
    super((msg ?? zhMsg)('import.userSkipped'));
    this.name = 'ImportUserSkippedError';
  }
}
