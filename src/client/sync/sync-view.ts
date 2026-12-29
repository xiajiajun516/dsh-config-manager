/**
 * 远程同步区块的纯渲染模型（m-sync-ui）。
 *
 * 与 src/ui/progress.ts → progress-view.ts 同模式：把「报告怎么渲染 / 按钮什么状态 /
 * 状态行写什么 / 私有仓库提示怎么展示」做成无副作用纯函数，node --test 直接测，
 * React 组件只做装配。文案直接用中文（项目源语言），组件不重复造。
 */
import type { PlanItem, PlanItemKind } from '../../core/types.ts';
import type { SectionId } from '../../schema/types.ts';
import { sectionMetaOf, type SectionRiskTier } from '../../schema/section-registry.ts';
// 渲染前脱敏（仓库铁律：UI 展示错误 / 报告原文前一律过 redact()，本文件也不例外）
import { redact } from '../../security/redaction.ts';
import type { PullChange, SyncPullReport, SyncPushPreview, SyncPushReport } from '../../sync/sync-engine.ts';
import { DEFAULT_CATEGORIES } from '../../ui/export-flow.ts';
import { formatBytes } from '../../ui/report.ts';
import { EXPORT_GROUPS, type ExportGroup } from '../../ui/types.ts';
import type {
  ApplyItemsResponse, AutosyncInterval, AutosyncStatusResponse, GithubPollResponse, SyncConfirmItem, SyncSelectionPayload,
  SyncItemAdoption, SyncPushPreviewView, SyncSectionInfo, SyncSnapshotLite, SyncStatusResponse,
} from './sync-api.ts';
// 通道枚举与自动同步默认值的唯一声明处（**零依赖**，可被浏览器半运行时 import）：前后端同源不漂移。
import {
  clampRemoteCheckMs,
  DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
  DEFAULT_AUTOSYNC_CONFLICT_POLICY,
  DEFAULT_AUTOSYNC_REALTIME,
  DEFAULT_AUTOSYNC_REMOTE_CHECK_MS,
  SYNC_CHANNELS,
  type AutosyncAutoApplyTier,
  type AutosyncConflictPolicy,
} from '../../utils/shared-constants.ts';
// zh 源目录按**值**引入：本文件的渲染模型（UiT 字典不含 syncflow.* 键）需要为「回滚未完成」
// 这类 sync 命名空间文案取词；组件可经 syncText 参数注入自己的翻译器（缺省 = zh 源）。
import { en as syncEnCatalog, zh as syncZhCatalog, type SyncKey } from './sync-locales.ts';
// 跳过原因码 → 字典键的唯一映射（与同步历史共用；绝不各自维护一份 switch）
import { skipReasonKey } from './history-model.ts';
import type { CloudConfigIssueCode } from '../../ui/sync-settings-view.ts';
import type { S3CompatProvider } from '../../sync/sync-config.ts';
import { currentUiLanguage, type UiT } from '../../ui/i18n.ts';
import { formatMinuteStamp, parseDateInput } from '../../utils/time.ts';

/* ---------------------------------------------------------------- 私有仓库提示 */

/**
 * 私有仓库强制提示文案（Settings 区块常驻警示横幅）。
 * 安全约束：同步内容为可移植配置，public 仓库会公开配置 → 必须私有；
 * token 仅用于认证，绝不写入同步文件/提交内容/日志。
 */
/**
 * http(s) 的 git 远端**必须有访问令牌才能推送**（拉取公开仓库可以匿名完成 —— 这正是
 * 「拉取成功、推送失败」这条用户报告的不对称来源）。用于在通道卡上提示「未配置令牌」；
 * 本地路径 / ssh 远端走 git 原生认证，不该提示。
 */
export function needsGitToken(repoUrl: string): boolean {
  return /^https?:\/\//i.test(repoUrl.trim());
}

export function privateRepoHint(t: UiT): string {
  return t('sync.privateRepoHint');
}

/* ---------------------------------------------------------------- 同步分区模式 */

/** 远程同步模式：默认（快速导出） / 高级（自定义导出）。 */
export type SyncMode = 'default' | 'advanced';

/** 可同步分区选项（status.syncSections 投影 + 导出目录补充分组/描述；高级模式勾选目录单选项）。 */
export interface SyncSectionOption {
  id: SectionId;
  label: string;
  /** 一句话描述（来自导出目录；未知 id 为空串） */
  description: string;
  /** 所属导出分组（General / AI / Extensions / …；未知 id 兜底 'general'） */
  group: ExportGroup;
  portability: 'portable' | 'deviceSpecific' | 'platformSpecific';
  /** 是否为推荐分区（defaultIncluded=true；默认模式全选、高级模式初始勾选） */
  defaultIncluded: boolean;
  /**
   * host 注册表派生的风险等级（原样透传；**客户端不复刻风险规则**，只用它渲染徽章）。
   * 可选：旧宿主不返回 ⇒ undefined —— 读取侧绝不按 low 处理（徽章就不出现）。
   */
  riskTier?: SectionRiskTier;
  /**
   * 能否出现在「自动应用分区」候选面（host 判定：非 manual-only 且非 high）。
   * 可选：旧宿主不返回 ⇒ undefined —— 读取侧一律 `=== true` 收窄，缺字段 = 不候选。
   */
  autoSyncEligible?: boolean;
}

/** host 目录（SyncSectionInfo[]）→ UI 勾选项（保留 id 顺序）。
 *  同步分区必为导出目录（DEFAULT_CATEGORIES）的可移植子集：分组/描述从导出目录
 *  补充（单一事实源，与「导出备份·自定义模式」的目录保持一致），未命中 id 兜底。 */
export function syncSectionOptions(info: readonly SyncSectionInfo[], t: UiT): SyncSectionOption[] {
  const meta = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c]));
  return info.map((s) => {
    const cat = meta.get(s.id);
    return {
      id: s.id,
      label: s.displayName,
      // 描述是**字典键**（英文界面零中文）：在这里按当前语言解析，渲染层直接显示
      description: cat !== undefined ? t(cat.descriptionKey) : '',
      group: cat?.group ?? 'general',
      portability: s.portability,
      defaultIncluded: s.defaultIncluded,
      // 风险等级与候选面**原样透传**（规则只在宿主，客户端不复刻；见 auto-apply-sections.ts 的文件头）
      ...(s.riskTier === undefined ? {} : { riskTier: s.riskTier }),
      ...(s.autoSyncEligible === undefined ? {} : { autoSyncEligible: s.autoSyncEligible }),
    };
  });
}

/** 高级模式勾选目录 → 按导出分组（EXPORT_GROUPS）投影：与「导出备份·自定义模式」同构，
 *  空分组省略；UI 直接渲染 groupCard。 */
export function syncSectionGroups(options: readonly SyncSectionOption[], t: UiT): {
  group: ExportGroup;
  label: string;
  note?: string;
  items: SyncSectionOption[];
}[] {
  return EXPORT_GROUPS
    .map((g) => ({
      group: g.id,
      label: g.label,
      ...(g.noteKey !== undefined ? { note: t(g.noteKey) } : {}),
      items: options.filter((o) => o.group === g.id),
    }))
    .filter((g) => g.items.length > 0);
}

/**
 * sessions（历史会话）分区同步「最新 N 个会话」的默认值。
 *
 * 与宿主半 src/sync/sync-selection.ts 的 DEFAULT_SYNC_SESSIONS_LIMIT 同值（客户端 bundle
 * 不能 import 宿主模块，故沿用 SYNC_CREDENTIAL_REF 那套「两处同值」的做法）。
 * 历史会话内容敏感，**默认只带最新 5 个**，避免一次把整棵会话树推上远端。
 */
export const DEFAULT_SYNC_SESSIONS_LIMIT = 5

/** sessionsLimit 归一化（与宿主同口径）：非整数 / 负数 → 默认值；上限 10000。 */
export function normalizeSessionsLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return DEFAULT_SYNC_SESSIONS_LIMIT
  return Math.min(value, 10000)
}

/** 推荐同步分区：可移植且默认包含（与 ExportFlow.quickSelection 同口径）。 */
export function recommendedSyncSections(info: readonly SyncSectionInfo[]): SectionId[] {
  return info.filter((s) => s.portability === 'portable' && s.defaultIncluded).map((s) => s.id);
}

/**
 * 载入时的同步分区初始值（分区弹窗「首次打开」预勾选推荐分区）。
 *
 * 三条规则，必须区分「从没配过」与「用户主动清空」：
 *  - 无持久化（缺省 undefined）或旧 default 模式 → **预勾选推荐分区**
 *    （升级后同步范围不缩水，也不用先配一遍才能用）；
 *  - advanced + 非空勾选 → 原样保留用户的选择；
 *  - advanced + **空勾选** → 保留为空（这是用户主动清空的选择，不能被悄悄填回来，
 *    由「请至少勾选一个同步分区」提示 + 禁用推送兜底）。
 */
export function initialSyncSections(
  selection: Pick<SyncSelectionPayload, 'mode' | 'sections'> | undefined,
  catalog: readonly SyncSectionInfo[],
): SectionId[] {
  if (selection === undefined || selection.mode !== 'advanced') return recommendedSyncSections(catalog)
  return [...selection.sections]
}

/* ---------------------------------------------------------------- 变更摘要 */

/** 需要人工决策的 PlanItem 类型（与 SyncEngine.pull 的 needsReview 判定一致）。
 * 注意：'Install' 不在此列 —— 插件安装随同步自动采用（product requirement）。 */
const REVIEW_KINDS: ReadonlySet<PlanItemKind> = new Set([
  'Conflict', 'MissingSecret', 'MissingDependency', 'Error',
]);

export interface PullChangeSummary {
  total: number;
  info: number;
  warning: number;
  error: number;
  /** 是否包含需要人工决策的项（冲突/密钥/依赖/安装/错误） */
  needsReview: boolean;
  items: PullChange[];
}

/** 差异摘要：按 severity 计数 + 需人工决策标记（UI 统计徽章与警示横幅的数据源） */
export function summarizePullChanges(changes: readonly PullChange[]): PullChangeSummary {
  let info = 0;
  let warning = 0;
  let error = 0;
  let needsReview = false;
  for (const c of changes) {
    if (c.severity === 'error') error += 1;
    else if (c.severity === 'warning') warning += 1;
    else info += 1;
    if (REVIEW_KINDS.has(c.kind)) needsReview = true;
  }
  return { total: changes.length, info, warning, error, needsReview, items: [...changes] };
}

/** PlanItemKind → 短标签（列表徽章） */
export function kindLabel(kind: PlanItemKind, t: UiT): string {
  switch (kind) {
    case 'Create': return t('sync.kind.create');
    case 'Update': return t('sync.kind.update');
    case 'Skip': return t('sync.kind.skip');
    case 'Conflict': return t('sync.kind.conflict');
    case 'Install': return t('sync.kind.install');
    case 'MissingSecret': return t('sync.kind.missingSecret');
    case 'MissingDependency': return t('sync.kind.missingDependency');
    case 'PathMapping': return t('sync.kind.pathMapping');
    case 'Warning': return t('sync.kind.warning');
    case 'Error': return t('sync.kind.error');
    default: return kind;
  }
}

/** severity → 短标签 */
export function severityLabel(severity: PlanItem['severity'], t: UiT): string {
  switch (severity) {
    case 'error': return t('sync.severity.error');
    case 'warning': return t('sync.severity.warning');
    default: return t('sync.severity.info');
  }
}

/* ---------------------------------------------------------------- 按钮状态 */

/**
 * 远程同步通道类型（**由 SYNC_CHANNELS 单一事实源派生**：git | webdav | s3 | gist）。
 *
 * 通道枚举的声明处 = `src/utils/shared-constants.ts`（**零依赖**：浏览器半可运行时 import，
 * 打包后就是内联字符串，不会把 node:fs / node:path 带进 client bundle —— bundle 自包含铁律）。
 * 宿主 `sync-config.ts` 只是 re-export 它，因此「加一条通道」只改声明处一处。
 *
 * 历史：本文件曾维护 `CLIENT_SYNC_CHANNELS`（已接线）+ `PENDING_CLIENT_SYNC_CHANNELS`（待接线）
 * 两份手维护清单，并靠 `UncoveredChannel` 穷尽检查防漂移；t12 把 s3 / gist 接线后两份清单都不再
 * 需要 —— 直接派生既没有漂移面，也不必再维护镜像（下一句注释曾经的理由也已随枚举搬迁而失效）。
 */
export type SyncChannel = (typeof SYNC_CHANNELS)[number];

/** 客户端通道清单（= 共享常量本身；UI 构造 Record / 遍历时取它，避免各处再写一遍数组） */
export const SYNC_CHANNEL_ORDER: readonly SyncChannel[] = SYNC_CHANNELS;

/** 通道值守卫（localStorage / 宿主原值等原始输入）。 */
export function isClientChannel(value: unknown): value is SyncChannel {
  return typeof value === 'string' && (SYNC_CHANNELS as readonly string[]).includes(value);
}

/**
 * 通道显示名 → 字典键。全量 `Record<SyncChannel, SyncKey>`：新增通道而漏配文案 = **编译期错误**
 * （而不是界面上冒出一个裸键）。
 */
export const SYNC_CHANNEL_LABEL_KEY: Record<SyncChannel, SyncKey> = {
  git: 'channel.git',
  webdav: 'channel.webdav',
  s3: 'channel.s3',
  gist: 'channel.gist',
};

/**
 * S3 兼容商 → 显示名字典键（全量 Record：宿主新增兼容商而这里漏配 = 编译期错误；
 * 兼容商清单的穷尽检查在 `src/ui/sync-settings-view.ts` 的 `S3_PROVIDERS`）。
 */
export const S3_PROVIDER_LABEL_KEY: Record<S3CompatProvider, SyncKey> = {
  s3: 'cloud.provider.s3',
  oss: 'cloud.provider.oss',
  cos: 'cloud.provider.cos',
  minio: 'cloud.provider.minio',
  kodo: 'cloud.provider.kodo',
};

/**
/**
 * 云端点密钥槽位引用名（**仅供提示文案显示**；值的读写全在宿主）。
 *
 * t88：**不再本地镜像** —— 声明处与派生实现都在零依赖的 utils/shared-constants.ts
 * （与宿主 sync-config.ts 的 cloudSecretRef() 读同一张表），本文件只 re-export，
 * 既有 import 路径（./sync-view.ts）不变；结构守卫见 sync/sync-config.test.ts 的 t88。
 */
export { cloudSecretRefName } from '../../utils/shared-constants.ts';

/**
 * 云端点校验码 → 字典键（键名与码同名，形如 `cloud.endpointRequired`）。
 *
 * 码的声明处是宿主 `sync-config.ts` 的 `CloudConfigIssueCode`（类型透传到 ui 模块）。本表是
 * **全量 Record**：宿主新增码而这里漏配文案即编译失败；宿主 400 响应里的 `body.code` 也经
 * `cloudIssueKey()` 查到同一条文案，绝不把裸码渲染给用户。
 */
/**
 * 类型化码之外的**运行期码**：路由层 `cloudCredentialWriteError` 用 `cloud.credentialsWriteFailed`
 * 表达「密钥写进 DSH 凭据失败」，但它不在宿主 `CloudConfigIssueCode` 联合里（那是配置校验码）。
 * 单独并进来，既不削弱对类型化码的穷尽检查，也不让界面渲染出裸码。
 */
type ExtraCloudIssueCode = 'cloud.credentialsWriteFailed'

export const SYNC_CLOUD_ISSUE_KEY: Record<CloudConfigIssueCode | ExtraCloudIssueCode, SyncKey> = {
  'cloud.providerUnknown': 'cloud.providerUnknown',
  'cloud.endpointRequired': 'cloud.endpointRequired',
  'cloud.endpointInvalid': 'cloud.endpointInvalid',
  'cloud.endpointUserinfo': 'cloud.endpointUserinfo',
  'cloud.regionRequired': 'cloud.regionRequired',
  'cloud.bucketRequired': 'cloud.bucketRequired',
  'cloud.bucketInvalid': 'cloud.bucketInvalid',
  'cloud.prefixInvalid': 'cloud.prefixInvalid',
  'cloud.accessKeyIdRequired': 'cloud.accessKeyIdRequired',
  'cloud.gistIdRequired': 'cloud.gistIdRequired',
  'cloud.gistIdInvalid': 'cloud.gistIdInvalid',
  'cloud.apiBaseUrlInvalid': 'cloud.apiBaseUrlInvalid',
  'cloud.secretWriterRequired': 'cloud.secretWriterRequired',
  'cloud.credentialsWriteFailed': 'cloud.credentialsWriteFailed',
};

/** 宿主错误码 → 字典键；未知码（未来版本 / 第三方宿主）→ null，调用方回退展示原始码。 */
export function cloudIssueKey(code: string): SyncKey | null {
  return Object.prototype.hasOwnProperty.call(SYNC_CLOUD_ISSUE_KEY, code)
    ? (SYNC_CLOUD_ISSUE_KEY[code as CloudConfigIssueCode | ExtraCloudIssueCode] ?? null)
    : null;
}

/* ------------------------------------------------ G-34：gist 通道不适合大分区 */

/**
 * G-34（docs/known-issues/known-gaps.md）：gist 通道**刻意不做内容寻址外置** —— 一次 GET 把全部
 * 文件内容取回、单文件内容超限会被截断、文件数还有上限，因此会话这类大分区不适合走 gist。
 *
 * 本常量 = 「gist 表单」常驻提示的字典键（组件按它取 sync 字典文案渲染 hint）。
 */
export const GIST_LARGE_SECTION_HINT_KEY: SyncKey = 'cloud.gistLargeSectionHint'

/**
 * 「通道 = gist 且勾选 sessions」时的风险提示键；不满足 → null。
 *
 * 只做判定、不渲染、**不改选择器逻辑**（不阻止勾选、不动勾选集合）—— 组件拿到非 null 时
 * 用 sync 字典渲染一条 warn Banner（复用既有 hint / Banner 机制，不新增设置项与样式）。
 */
export function gistSessionsRiskKey(channel: SyncChannel, sections: readonly SectionId[]): SyncKey | null {
  return channel === 'gist' && sections.includes('sessions') ? 'mode.gistSessionsWarn' : null
}

/**
 * 通道物理不支持的分区（Phase 1.4 / G-34）：
 * Gist 通道单文件 JSON + base64 放大无法承载 `attachments`，推送必定硬失败，
 * 因此在同步内容选择弹窗里前置拦截，不允许新勾选或被全选带入。
 */
export function isSectionUnsupportedOnChannel(
  channel: SyncChannel | undefined,
  sectionId: SectionId,
): boolean {
  return channel === 'gist' && (sectionId === 'attachments' || sectionId === 'customData')
}

/**
 * 按通道构造 `Record<SyncChannel, T>`（缺省值由 `make` 给出）。
 *
 * 为什么要有它：`{ git: …, webdav: … }` 这种手写字面量在加通道时会**静默少一项**
 * （索引到 undefined 才炸，且往往炸在很远的地方）。遍历枚举构造则天然覆盖全部通道。
 */
export function channelMapOf<T>(make: (channel: SyncChannel) => T): Record<SyncChannel, T> {
  const out = {} as Record<SyncChannel, T>
  for (const channel of SYNC_CHANNEL_ORDER) out[channel] = make(channel)
  return out
}

/* ---------------------------------------------------------------- 每通道独立状态 */

/**
 * 每个同步通道（git/webdav）各自独立的设置状态：
 * 自动同步、同步分区勾选、是否加密、远端快照互不共享。
 * 敏感字段（加密/解密密码）仅内存：成功后清空，绝不持久化/回显。
 */
export interface ChannelSyncState {
  /**
   * 同步模式（**宿主 schema 字段；UI 已无「默认/自定义」之分**）。
   *
   * 2026-09 起同步分区恒由用户在弹窗里手动勾选 → 客户端落盘恒为 'advanced'
   * （宿主语义：只同步勾选分区）。'default' 只为旧持久化载荷与宿主 schema 保留。
   */
  syncMode: SyncMode
  /** 勾选的同步分区（初始 = 推荐分区；空 = 未勾选任何分区） */
  syncSections: SectionId[]
  /** sessions 分区「最新 N 个会话」上限（持久化；缺省 5，仅勾选 sessions 时生效） */
  sessionsLimit: number
  /** 显式点名的会话单元 id（持久化；非空时优先于 sessionsLimit，空 = 「最新 N 个」模式） */
  sessionsInclude: string[]
  /** pluginData 区域白名单（`pluginData:<relPath>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  pluginDataInclude?: string[]
  /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  pluginAssetsInclude?: string[]
  /** customData 区域白名单（`customData:<区域身份>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  customDataInclude?: string[]
  /** 手动推送默认加密快照（持久化开关；密码不持久化） */
  encrypt: boolean
  /** 手动推送默认导出真实凭据值（持久化开关；必须同时 encrypt） */
  includeSecrets: boolean
  /**
   * 跟随远端删除插件（issue 132；持久化开关，缺省关）。
   * 勾上即授权手动合并与自动同步都执行 `dsh plugin remove`。
   */
  deletePlugins: boolean
  /**
   * 恢复时安装/升级插件（issue 152；持久化开关，缺省**开**）。
   * 关掉 = 应用远端时只写配置、不执行 `dsh plugin install / update`；方向与 deletePlugins 刻意相反。
   */
  installPlugins: boolean
  /** 加密密码输入框（仅内存；已保存的密码在 DSH 凭据库里，不回显） */
  encryptPassword: string
  /** 加密密码确认（仅内存） */
  encryptPasswordConfirm: string
  /** 解密密码输入框（仅内存；已保存的密码在 DSH 凭据库里，不回显） */
  decryptPassword: string
  /**
   * 加密备份密码是否已保存在本机凭据库（DSH credentials；只回布尔，值永不回传浏览器）。
   * 为 true 时输入框留空即表示「沿用已保存密码」，不再要求重新输入。
   */
  encryptPasswordSaved: boolean
  /** 解密密码是否已保存在本机凭据库（同上；用户点「删除已保存密码」才清除） */
  decryptPasswordSaved: boolean
  /** 当前选中的历史快照 id（'' = 最新） */
  selectedSnapshotId: string
  /** 该通道远端历史快照列表（「选择历史快照」下拉数据源） */
  snapshots: SyncSnapshotLite[]
  /** 「从某一版恢复对象」专用：只含 Sync v2 时间线版本（不再混入 v1 快照） */
  v2Snapshots: SyncSnapshotLite[]
  /**
   * 远端**存在但读不出来**的快照（issue #59；列表跳过是必要防御，但必须可见）。
   * 非空即代表「这个列表不完整」—— 与 `snapshots` 同一次 list 请求的结果。
   */
  unreadableSnapshots: { file: string; reason: string }[]
  /** 该通道是否正在拉取远端快照列表 */
  loadingSnapshots?: boolean
  /** 该通道自动同步状态 */
  autosync: AutosyncStatusResponse | null
  /** 该通道自动同步开关（回填自 autosync） */
  autosyncEnabled: boolean
  /** 该通道自动同步间隔（回填自 autosync） */
  autosyncInterval: AutosyncInterval
  /** 本地改动即时触发（回填自 autosync；缺省 true —— 真·自动同步的开关） */
  autosyncRealtime: boolean
}

/** 四通道的缺省状态表（`Record<SyncChannel, ChannelSyncState>`；组件 state 与快照复制共用）。 */
export function channelStateMap(): Record<SyncChannel, ChannelSyncState> {
  return channelMapOf(() => defaultChannelSyncState())
}

/** 缺省每通道状态（未配置时各字段默认值）。 */
export function defaultChannelSyncState(): ChannelSyncState {
  return {
    // 恒为 advanced：勾选集合就是同步范围（详见 ChannelSyncState.syncMode 注释）
    syncMode: 'advanced',
    syncSections: [],
    sessionsLimit: DEFAULT_SYNC_SESSIONS_LIMIT,
    sessionsInclude: [],
    encrypt: false,
    includeSecrets: false,
    deletePlugins: false,
    installPlugins: true,
    encryptPassword: '',
    encryptPasswordConfirm: '',
    decryptPassword: '',
    encryptPasswordSaved: false,
    decryptPasswordSaved: false,
    selectedSnapshotId: '',
    snapshots: [],
    v2Snapshots: [],
    unreadableSnapshots: [],
    loadingSnapshots: false,
    autosync: null,
    autosyncEnabled: false,
    autosyncInterval: '30m',
    autosyncRealtime: true,
  }
}

/* ---------------------------------------------------------------- 通道选择持久化 */

/** 记住用户最近选择的通道（localStorage key；跨会话保持在用户上次所在栏）。
 *  m-self：磁盘持久化（ui-prefs.json）为权威来源（Host 可读、随 self 分区进备份），
 *  localStorage 仅保留为 status 响应未带回填时的同步降级通道（升级前遗留数据兼容）。 */
export const SYNC_CHANNEL_STORAGE_KEY = 'dsh.configManager.syncChannel';

/** 从 localStorage 读用户记住的通道；无/非法 → null（缺省 git，交由配置回填）。
 *  浏览器环境走 globalThis.localStorage；node 测试注入 mock storage 或返回 null。 */
export function readStoredChannel(storage?: Pick<Storage, 'getItem'> | null): SyncChannel | null {
  const s = storage ?? browserStorage();
  if (s === null) return null;
  try {
    const v = s.getItem(SYNC_CHANNEL_STORAGE_KEY);
    return isClientChannel(v) ? v : null;
  } catch {
    return null; // localStorage 不可用（隐私模式等）静默降级
  }
}

/** 把用户选择的通道写入 localStorage（记住，跨进入保持）。 */
export function writeStoredChannel(channel: SyncChannel, storage?: Pick<Storage, 'setItem'> | null): void {
  const s = storage ?? browserStorage();
  if (s === null) return;
  try {
    s.setItem(SYNC_CHANNEL_STORAGE_KEY, channel);
  } catch {
    // 静默；记住失败不阻断功能
  }
}

/** 浏览器 localStorage；非浏览器（node 测试）→ null */
function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  const g = globalThis as { localStorage?: Storage } | undefined;
  return g?.localStorage ?? null;
}

/* ---------------------------------------------------------------- WebDAV 预设 */

/** 常见 Git 托管方预设：labelKey 展示名键 + 域名匹配 + url 模板 + placeholder + 可选令牌指引。 */
export interface GitHostPreset {
  id: string;
  labelKey: SyncKey;
  /** 自动识别用域名（精确匹配或子域后缀匹配） */
  hosts: readonly string[];
  /** 选中后填入 repoUrl 的模板（空串 = 不覆写 / 自定义） */
  url: string;
  /** 输入框占位示例 */
  placeholder: string;
  /** 令牌创建指引文案键（非 GitHub 托管方在令牌字段下方展示） */
  tokenHintKey?: SyncKey;
}

/** 内置 Git 托管方预设（与 WEBDAV_PRESETS 同构；第一项为自定义）。 */
export const GIT_HOST_PRESETS: readonly GitHostPreset[] = [
  {
    id: 'custom',
    labelKey: 'git.preset.custom',
    hosts: [],
    url: '',
    placeholder: 'https://git.example.com/user/private-repo.git',
  },
  {
    id: 'github',
    labelKey: 'git.preset.github',
    hosts: ['github.com'],
    url: '',
    placeholder: 'https://github.com/user/private-repo.git',
  },
  {
    id: 'gitcode',
    labelKey: 'git.preset.gitcode',
    hosts: ['gitcode.com'],
    url: 'https://gitcode.com/<owner>/<repo>.git',
    placeholder: 'https://gitcode.com/user/private-repo.git',
    tokenHintKey: 'git.tokenHint.gitcode',
  },
  {
    id: 'gitee',
    labelKey: 'git.preset.gitee',
    hosts: ['gitee.com'],
    url: 'https://gitee.com/<owner>/<repo>.git',
    placeholder: 'https://gitee.com/user/private-repo.git',
    tokenHintKey: 'git.tokenHint.gitee',
  },
  {
    id: 'gitlab',
    labelKey: 'git.preset.gitlab',
    hosts: ['gitlab.com'],
    url: 'https://gitlab.com/<owner>/<repo>.git',
    placeholder: 'https://gitlab.com/user/private-repo.git',
    tokenHintKey: 'git.tokenHint.gitlab',
  },
  {
    id: 'bitbucket',
    labelKey: 'git.preset.bitbucket',
    hosts: ['bitbucket.org'],
    url: 'https://bitbucket.org/<workspace>/<repo>.git',
    placeholder: 'https://bitbucket.org/workspace/private-repo.git',
    tokenHintKey: 'git.tokenHint.bitbucket',
  },
  {
    id: 'codeberg',
    labelKey: 'git.preset.codeberg',
    hosts: ['codeberg.org'],
    url: 'https://codeberg.org/<owner>/<repo>.git',
    placeholder: 'https://codeberg.org/user/private-repo.git',
    tokenHintKey: 'git.tokenHint.codeberg',
  },
  {
    id: 'cnb',
    labelKey: 'git.preset.cnb',
    hosts: ['cnb.cool'],
    url: 'https://cnb.cool/<owner>/<repo>.git',
    placeholder: 'https://cnb.cool/user/private-repo.git',
    tokenHintKey: 'git.tokenHint.cnb',
  },
  {
    id: 'codeup',
    labelKey: 'git.preset.codeup',
    hosts: ['codeup.aliyun.com'],
    url: 'https://codeup.aliyun.com/<org>/<repo>.git',
    placeholder: 'https://codeup.aliyun.com/org/private-repo.git',
    tokenHintKey: 'git.tokenHint.codeup',
  },
];

/** 默认 Git 托管方预设（自定义）。 */
export const GIT_CUSTOM_HOST_PRESET_ID = 'custom';

/** 按预设 id 取 Git 托管方 preset；未知 id → 自定义。 */
export function gitHostPresetById(id: string): GitHostPreset {
  return GIT_HOST_PRESETS.find((p) => p.id === id) ?? GIT_HOST_PRESETS[0]!;
}

/** 从 repoUrl 反推主机名（仅 http(s) URL；非法或本地路径 → null）。 */
function hostOfRepoUrl(url: string): string | null {
  const trimmed = url.trim();
  if (trimmed === '') return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** 从已填 repoUrl 反推托管方预设 id（用于下拉回显）。 */
export function gitHostPresetIdForUrl(url: string): string {
  const host = hostOfRepoUrl(url);
  if (host === null) return GIT_CUSTOM_HOST_PRESET_ID;
  for (const preset of GIT_HOST_PRESETS) {
    if (preset.hosts.some((h) => host === h || host.endsWith(`.${h}`))) {
      return preset.id;
    }
  }
  return GIT_CUSTOM_HOST_PRESET_ID;
}

/**
 * 该 repoUrl 是否适用 GitHub OAuth / Device Flow / 仓库选择器：
 * - 空串：尚未选仓，保留 GitHub 登录入口方便一键选仓；
 * - github.com：适用；
 * - 其他托管方或自定义域名：不适用（绝不拿它们的 PAT 去请求 api.github.com 或误报失效）。
 */
export function isGitHubRepoUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === '') return true;
  return gitHostPresetIdForUrl(trimmed) === 'github';
}

/** 常见 WebDAV 服务器预设：labelKey 展示名键 + url 模板（含 <占位> 待用户替换）。 */
export interface WebDavPreset {
  id: string;
  /** 展示名的**字典键**（sync 命名空间；与 SYNC_CHANNEL_LABEL_KEY / S3_PROVIDER_LABEL_KEY 同口径） */
  labelKey: SyncKey;
  /** url 模板；可能含 <server>/<user> 占位符，用户需替换为真实地址 */
  url: string;
  /** 是否需要用户替换占位符 */
  hasPlaceholder: boolean;
}

/** 内置常见 WebDAV 服务器（预设下拉数据源；第一项为自定义）。 */
export const WEBDAV_PRESETS: readonly WebDavPreset[] = [
  { id: 'custom', labelKey: 'webdav.preset.custom', url: '', hasPlaceholder: false },
  { id: 'jianguoyun', labelKey: 'webdav.preset.jianguoyun', url: 'https://dav.jianguoyun.com/dav/', hasPlaceholder: false },
  { id: 'nextcloud', labelKey: 'webdav.preset.nextcloud', url: 'https://<server>/remote.php/dav/files/<user>/', hasPlaceholder: true },
  { id: 'owncloud', labelKey: 'webdav.preset.owncloud', url: 'https://<server>/remote.php/dav/files/<user>/', hasPlaceholder: true },
  { id: 'seafile', labelKey: 'webdav.preset.seafile', url: 'https://<server>/seafdav/', hasPlaceholder: true },
  { id: 'synology', labelKey: 'webdav.preset.synology', url: 'https://<nas-ip>:5006/', hasPlaceholder: true },
  { id: 'box', labelKey: 'webdav.preset.box', url: 'https://dav.box.com/dav/', hasPlaceholder: false },
];

/** 默认预设（自定义）对应的 id。 */
export const WEBDAV_CUSTOM_PRESET_ID = 'custom';

/** 根据预设 id 取 preset；未知 id → 自定义（缺省）。 */
export function presetById(id: string): WebDavPreset {
  return WEBDAV_PRESETS.find((p) => p.id === id) ?? WEBDAV_PRESETS[0]!;
}

/** 从已填 url 反推最接近的预设 id（用于下拉回显；无匹配 → 自定义）。 */
export function presetIdForUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed === '') return WEBDAV_CUSTOM_PRESET_ID;
  for (const p of WEBDAV_PRESETS) {
    if (!p.hasPlaceholder && p.url !== '' && trimmed.toLowerCase().startsWith(p.url.toLowerCase())) {
      return p.id;
    }
  }
  return WEBDAV_CUSTOM_PRESET_ID;
}

export interface SyncButtons {
  canPush: boolean;
  canPull: boolean;
  pushLabel: string;
  pullLabel: string;
}

/**
 * 通道「远端是否就绪」的唯一定义在 `src/ui/sync-settings-view.ts` 的 `channelRemoteReady(form)`：
 * 四条通道各自看哪些字段（git=repoUrl、webdav=url、s3=四必填、gist=gistId）属于业务判断，
 * 且云端点还要过格式校验 —— 这里**不再保留只覆盖 git/webdav 的第二份实现**（两份必然漂移）。
 */

/**
 * 按钮可用性与文案：
 * - 任一操作进行中（busy）→ 两个按钮都禁用（防并发 push/pull）；
 * - 活动通道远端地址未就绪（remoteReady=false）→ 禁用（无从同步）；
 * - busy 时按钮文案切换为「正在推送/拉取…」（配 Spinner）。
 */
export function computeSyncButtons(busy: 'sync' | 'push' | 'pull' | 'apply' | 'rollback' | 'retry' | null, remoteReady: boolean, t: UiT): SyncButtons {
  const idle = busy === null;
  const enabled = idle && remoteReady;
  return {
    canPush: enabled,
    canPull: enabled,
    pushLabel: busy === 'push' ? t('sync.pushing') : busy === 'sync' ? t('sync.syncing') : t('sync.pushLabel'),
    pullLabel: busy === 'pull' ? t('sync.pulling') : busy === 'sync' ? t('sync.syncing') : t('sync.pullLabel'),
  };
}

/* ---------------------------------------------------------------- 状态行 */

export type SyncStatusKind = 'loading' | 'unconfigured' | 'ready' | 'error';

export interface SyncStatusSummary {
  kind: SyncStatusKind;
  text: string;
}

/** 状态行渲染模型：加载 / 未配置 / 就绪（凭据 + 上次同步 + 通道）/ 错误 */
export function computeSyncStatus(
  statusInfo: SyncStatusResponse | null,
  loading: boolean,
  error: string | null,
  t: UiT,
): SyncStatusSummary {
  if (loading) return { kind: 'loading', text: t('sync.statusLoading') };
  if (error !== null) return { kind: 'error', text: error };
  if (statusInfo === null || !statusInfo.configured) {
    return { kind: 'unconfigured', text: t('sync.statusUnconfigured') };
  }
  const isWebdav = statusInfo.transport?.type === 'webdav';
  const credOk = isWebdav
    ? (statusInfo.webdav?.passwordConfigured ?? false)
    : statusInfo.credentialConfigured;
  const cred = credOk
    ? t('sync.credConfigured')
    : t('sync.credMissing');
  const last =
    statusInfo.lastSyncAt !== undefined && statusInfo.lastSyncAt !== ''
      ? t('sync.lastSync', { time: formatDateTime(statusInfo.lastSyncAt) })
      : t('sync.neverSynced');
  const transport =
    statusInfo.transport !== undefined
      ? ` · ${statusInfo.transport.type}${statusInfo.transport.ref !== '' ? `/${statusInfo.transport.ref}` : ''}`
      : '';
  return { kind: 'ready', text: `${cred} · ${last}${transport}` };
}

/** ISO-8601 → 本地可读时间（YYYY-MM-DD HH:mm；非法输入原样返回） */
export function formatDateTime(iso: string): string {
  const d = parseDateInput(iso);
  return d === null ? iso : formatMinuteStamp(d);
}

/** 上次同步时间的展示文本（'' / undefined = 从未同步） */
export function formatLastSync(iso: string | undefined, t: UiT): string {
  if (iso === undefined || iso === '') return t('sync.neverSyncedShort');
  return formatDateTime(iso);
}

/* ---------------------------------------------------------------- 报告渲染模型 */

export interface PushReportView {
  /** 'skipped' = 内容与远端最新快照一致、本轮什么都没写（issue #140；不是失败也不是「已推送」） */
  kind: 'ok' | 'error' | 'skipped';
  headline: string;
  sections: string[];
  /**
   * 分区 id → 本次推送前只读预览给出的条数（D-12「名称 · 条数」）。
   * 报告本身不带 per-section 计数，所以这里只能由调用方在推送前从预览捕获；
   * 没预览过（或预览已过期）时是空对象 ⇒ 渲染侧只显示分区名，不猜数字。
   */
  counts: Readonly<Record<string, number>>;
  warnings: string[];
}

/**
 * 推送前预览的 sections → 「分区 id → 条数」（D-12 用）。
 * 只认预览里真实给出的 count；没有预览（undefined）或空列表 ⇒ 空对象，渲染侧不猜数字。
 */
export function sectionCountsOf(
  sections: readonly { section: string; count: number }[] | undefined,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of sections ?? []) counts[row.section] = row.count;
  return counts;
}

/**
 * push 报告 → 渲染模型（ok 头部带快照 id；失败显示引擎 message；分区与告警透传）。
 * `countsBySection` 是推送前那次预览的 sectionId → count（宿主不随报告回传计数，见上）。
 */
export function pushReportView(
  report: SyncPushReport | null,
  t: UiT,
  countsBySection: Readonly<Record<string, number>> = {},
): PushReportView | null {
  if (report === null) return null;
  // issue #158：未落地守卫拒绝是「按设计扣下」，不是通道故障 —— 独立状态位决定它走 skipped 档，
  // 不再借 `!ok` 落到 error（那会把「重新合并至干净落地即可」显示成「推送失败」）。
  if (report.skipped === 'unlanded-dropped') {
    return {
      kind: 'skipped',
      headline: report.message ?? t('sync.pushUnlandedDropped'),
      sections: report.sections,
      counts: countsBySection,
      warnings: report.warnings,
    };
  }
  if (!report.ok) {
    return { kind: 'error', headline: report.message ?? t('sync.pushFailed'), sections: report.sections, counts: countsBySection, warnings: report.warnings };
  }
  // issue #140：内容没变时引擎不新建快照，只收养远端指针 —— 文案必须说实话，
  // 显示「已推送 xx」会让用户以为远端多了一份快照。
  if (report.skipped === 'unchanged') {
    return {
      kind: 'skipped',
      headline: t('sync.pushSkipped', { id: report.adoptedSnapshotId ?? report.snapshotId }),
      sections: report.sections,
      counts: countsBySection,
      warnings: report.warnings,
    };
  }
  // issue 146：目标分区全被未裁决冲突扣下 ⇒ 一个分区都没推（不是「已推送」）。
  if (report.skipped === 'all-conflicted') {
    return {
      kind: 'skipped',
      headline: t('sync.pushAllConflicted'),
      sections: report.sections,
      counts: countsBySection,
      warnings: report.warnings,
    };
  }
  // issue 152：全被「上一轮没落地」扣下 ⇒ 同样一个分区都没推；成因不是冲突，文案分开（别让用户去裁决冲突）。
  if (report.skipped === 'all-unlanded') {
    return {
      kind: 'skipped',
      headline: t('sync.pushAllUnlanded'),
      sections: report.sections,
      counts: countsBySection,
      warnings: report.warnings,
    };
  }
  return {
    kind: 'ok',
    headline: t('sync.pushOk', { id: report.snapshotId }),
    sections: report.sections,
    counts: countsBySection,
    warnings: report.warnings,
  };
}

/* ------------------------------------------------ P0-② push 前只读预览渲染模型 */

/**
 * 体积可见阈值（字节）—— 单分区 / 合计。
 *
 * 权威常量在 `src/adapters/attachments.ts`（`ATTACHMENT_WARN_UNIT_BYTES` / `ATTACHMENT_WARN_TOTAL_BYTES`），
 * 但那个模块必带 node fs ⇒ 客户端只能镜像数值。漂移由
 * `sync-push-preview-size.test.ts` 直接 import adapter 常量逐值比对钉住（改了忘同步 = 测试红）。
 * 语义与 T4 的导出侧告警一致：**只告警不阻断**（大附件照推，用户自己决定要不要先清理）。
 */
export const PUSH_PREVIEW_WARN_UNIT_BYTES = 100 * 1024 * 1024;
export const PUSH_PREVIEW_WARN_TOTAL_BYTES = 500 * 1024 * 1024;

/** 推送预览的分区行（体积口径 = 引擎算的**白名单载荷**字节，不是全库）。 */
export interface PushPreviewRow {
  /** 分区 id 来自宿主 SyncPushPreviewSection.section（SectionId）——写 string 会让渲染侧被迫转型 */
  section: SectionId;
  count: number;
  changed: boolean;
  /**
   * 本轮**沿用远端最新快照的原样副本**（引擎 `preserved:true`，计划 §11.3 / ADV-15）。
   *
   * 这一行不是本轮导出的字节 ⇒ 体积一律不报（`sizeBytes`/`sizeText` 为空），`changed` 恒 false
   * （旧宿主就算给了 `changed:true` 也不采信：那描述的是远端旧副本，不是本机这一轮改了什么）。
   * 只在为 true 时出键：普通行没有这个字段，既有「行对象精确相等」的断言才不会被无谓打破。
   */
  preserved?: boolean;
  /** 载荷字节；`null` = 宿主没给（老宿主 / 该分区算不出）—— **不是 0** */
  sizeBytes: number | null;
  /**
   * 人类可读体积；`sizeBytes` 为 `null` 时为 ''（界面什么都不显示）。
   *
   * 空载荷是 **0 而不是「未知」**：引擎对每个分区恒给 `sizeBytes`（`sizes[id] ?? 0`），
   * 所以「空分区」必须显示 `0 B`，「缺字段」才不显示 —— 两者不能混成一句「未知」。
   */
  sizeText: string;
}

export interface PushPreviewView {
  ok: boolean;
  /** 将推送的分区行（含计数 + 是否相对基线有变化 + 载荷体积） */
  rows: PushPreviewRow[];
  /** 变更分区数（要展示「新增/更新 N 个分区」） */
  changedCount: number;
  /** 远端现有快照数：`undefined` = 未知（引擎读不出远端时删键），0 = 确知为空（首次推送） */
  remoteSnapshotCount?: number;
  /**
   * 本轮一个分区都推不了时的成因：`'conflicted'` = 有分区待冲突裁决（issue #146）；
   * `'unlanded'` = 这些分区上一轮没完整落地、本机状态已知不完整（issue #152，force 不解除）。
   * `null` = 正常预览。此分支下 remoteSnapshotCount 恒为 0（引擎早退，没去列远端）——
   * **不能**把它当「首次基线」渲染。
   */
  heldReason: 'conflicted' | 'unlanded' | null;
  /** 加密快照提示（基线不可比） */
  encryptedHint: string;
  /** issue #38：本次推送将带上真实凭据值的提示（未带凭据时为空串） */
  credentialsHint: string;
  /**
   * 引擎随预览回传的告警（分区导出失败、本地源插件未打包导致该分区无法与基线比对等）；
   * 为空串 = 无告警（不占版面）。ok 预览也需要显示它：否则「某分区导出失败已跳过」只存在于
   * 响应体里，用户看到的分区数会静静变少。
   */
  hint: string;
  /**
   * 显式窄化把远端最新快照里的分区挤出了本轮载荷（引擎 `droppedRemoteSections`，计划 §11.3 / ADV-16）：
   * 非空串 = 这些分区这次不会出现在远端**最新**快照里（历史快照仍在）；空串 = 没有这件事（不占版面）。
   *
   * 与 `hint` 分开：`hint` 是引擎随响应回的原文（裸分区 id、与其它告警同串），这里是客户端按结构化字段 +
   * 分区显示名单独生成的**提示**（不是错误：推送照样进行，只是远端的「最新版」少几块）。
   */
  remoteDropHint: string;
  /**
   * 体积超阈值的可见告警（单分区 > 100 MiB / 合计 > 500 MiB；空数组 = 无告警）。
   *
   * 与 `hint` 分开：`hint` 是引擎随响应回的原文（分区导出失败、issue #91 未打包），
   * 这里是客户端按字节数自己判的 —— 混进同一串会让「哪句是引擎说的」不成立。
   */
  sizeWarn: string[];
  headline: string;
  error: string | null;
}

/**
 * 「确认推送」能不能点：全被未裁决冲突扣下时这一下推不动任何东西（引擎回 `skipped:'all-conflicted'`）；
 * 用户显式勾 force（就算一样也新建）时扣下语义整体不生效，按钮必须放行。
 */
export function pushPreviewBlocked(preview: Pick<SyncPushPreview, 'skipped'> | null, force: boolean): boolean {
  // issue 152：`all-unlanded` 是引擎侧恒扣下 —— force 只覆盖「就算一样也新建」，不覆盖「本机状态不完整」。
  // （issue #158 的守卫拒绝是另一档：它确实有 force 出口，见下一行。）
  if (preview?.skipped === 'all-unlanded') return true;
  // issue #158：未落地守卫拒绝时 force **确实**能出口（用户明确覆盖远端）—— 与 all-conflicted 同一条放行规则。
  if (preview?.skipped === 'unlanded-dropped') return !force;
  return preview?.skipped === 'all-conflicted' && !force;
}

/**
 * 预览行状态徽章的文案键：沿用 > 有改动 > 无改动。
 *
 * 沿用行必须单独一句（而不是「无改动」）：它描述的不是「本机这一轮没改」，而是「这一行不是本轮导出的
 * 字节，快照里用的是远端那份」—— 用「无改动」会把来源吞掉，用户会以为远端那份是本机这次传上去的。
 */
export function pushRowStatusKey(
  row: Pick<PushPreviewRow, 'changed' | 'preserved'>,
): 'syncflow.pushChanged' | 'syncflow.pushUnchanged' | 'syncflow.pushPreserved' {
  if (row.preserved === true) return 'syncflow.pushPreserved';
  return row.changed ? 'syncflow.pushChanged' : 'syncflow.pushUnchanged';
}

/** 推送终局回执的文案键（140/146/152：零推送必须说清成因，不能一律报「已推送」）。 */
export function pushDoneToastKey(
  skipped: SyncPushReport['skipped'],
): 'toast.pushSkipped' | 'toast.pushAllConflicted' | 'toast.pushAllUnlanded' | 'toast.pushUnlandedDropped' | 'toast.pushDone' {
  switch (skipped) {
    // 引擎只在「零推送」时才写 skipped；undefined = 真推了新快照
    case undefined: return 'toast.pushDone';
    case 'unchanged': return 'toast.pushSkipped';
    case 'all-conflicted': return 'toast.pushAllConflicted';
    case 'all-unlanded': return 'toast.pushAllUnlanded';
    // issue #158：走的是「失败」通道（ok:false）但成因是按设计扣下 —— 回执必须说清成因，不能落「已推送」。
    case 'unlanded-dropped': return 'toast.pushUnlandedDropped';
    default: {
      // 审计 AUD-D1-5：不再往「推送完成」兜底。类型层由上面的穷尽 switch 钉死（这里 skipped 已收窄成
      // never），走到这里只可能是「宿主比本客户端新」返回了不认识的跳过码：此时宁可说「这次没推新的」，
      // 也不报成功；也不抛错 —— 一次真实完成的推送不该因为文案分档未知就变成 JS 异常、连回执都丢掉。
      const unknown: never = skipped;
      void unknown;
      return 'toast.pushSkipped';
    }
  }
}

/**
 * 体积告警（只读模型，**绝不阻断**推送）。
 *
 * 口径限制（issue #91）：非文件类分区的预览产物不打包，引擎给的 `sizeBytes` 只是文件类分区
 * 的真实字节 + 其余分区的近似值 ⇒ 文案统一按「预览未打包 / 实际可能更大」措辞，
 * **不承诺精确包体积**（同理不写「包体积」这种会被读成整包大小的词）。
 *
 * 合计只在「所有分区都报了字节」时判定：老宿主缺一两个分区的字节时合计只是下限，
 * 拿它跟阈值比会把「至少超了」说成「合计超了」—— 宁可不报，也不报错。
 *
 * 沿用远端副本的行（`preserved`）不是本轮入包的字节：既不参与单分区判定，也不参与「都报了字节」的
 * 前提（它按 0 计），否则一个沿用行就能把整条合计告警压掉。
 */
function pushSizeWarnings(rows: readonly PushPreviewRow[], t: UiT): string[] {
  const warns: string[] = [];
  const carried = rows.filter((row) => row.preserved !== true);
  for (const row of carried) {
    if (row.sizeBytes !== null && row.sizeBytes > PUSH_PREVIEW_WARN_UNIT_BYTES) {
      warns.push(t('sync.pushPreviewSizeUnit', {
        section: row.section,
        size: formatBytes(row.sizeBytes),
        limit: formatBytes(PUSH_PREVIEW_WARN_UNIT_BYTES),
      }));
    }
  }
  if (carried.every((row) => row.sizeBytes !== null)) {
    const total = carried.reduce((n, row) => n + (row.sizeBytes ?? 0), 0);
    if (total > PUSH_PREVIEW_WARN_TOTAL_BYTES) {
      warns.push(t('sync.pushPreviewSizeTotal', {
        total: formatBytes(total),
        limit: formatBytes(PUSH_PREVIEW_WARN_TOTAL_BYTES),
      }));
    }
  }
  return warns;
}

/** `pushPreviewView` 的可选注入（都可不传：缺省 = 裸 id + 当前语言的 sync 字典，与 `applyItemsReportView` 同口径）。 */
export interface PushPreviewOptions {
  /** 分区 id → 用户看到的显示名（窄化告警要念得出「设置」，而不是 `settings`） */
  sectionName?: (id: SectionId) => string;
  /** sync 命名空间取词器（组件注入自己的 t；缺省 = 按当前语言取 sync 目录） */
  syncText?: SyncTextFn;
}

/**
 * 「这些分区这次不进远端最新快照」的提示（ADV-16 / 计划 §11.3）。
 *
 * 为什么单开一句而不并进 `hint`：`hint` 是引擎原文（裸分区 id，和导出失败等告警挤在一串里）；这一条
 * 由结构化字段 `droppedRemoteSections` 生成 —— 分区名可读，且语气是「提示」不是「错误」（推送照常进行）。
 */
function pushDroppedRemoteHint(
  dropped: readonly SectionId[] | undefined,
  syncText: SyncTextFn,
  sectionName: (id: SectionId) => string,
): string {
  if (dropped === undefined || dropped.length === 0) return '';
  // 显示名缺失就回落裸 id：宁可难看，也不能让「这次会丢分区」这条事实整条消失
  const names = dropped.map((id) => sectionName(id) || String(id));
  return syncText('syncflow.pushDroppedRemote', { sections: names.join(syncText('syncflow.listSeparator')) });
}

/** push 预览 → 渲染模型（P0-②）：列分区 + 变更计数 + 远端基线提示（count 可缺 = 未知，别折成 0）。 */
export function pushPreviewView(
  preview: SyncPushPreviewView | null,
  t: UiT,
  options: PushPreviewOptions = {},
): PushPreviewView | null {
  if (preview === null) return null;
  if (!preview.ok) {
    const dropped = preview.skipped === 'unlanded-dropped';
    return {
      ok: false, rows: [], changedCount: 0, remoteSnapshotCount: preview.remoteSnapshotCount,
      // issue #158：被扣下的是未落地分区（不是冲突）—— 处置方向仍是「重新合并至干净落地」，别让人去翻裁决项
      heldReason: dropped ? 'unlanded' : null,
      encryptedHint: '', credentialsHint: '', hint: '', remoteDropHint: '', sizeWarn: [], headline: '',
      error: preview.message ?? (dropped ? t('sync.pushUnlandedDropped') : t('sync.pushFailed')),
    };
  }
  if (preview.skipped === 'all-conflicted') {
    // issue #146：全被冲突扣下不是错误（与 push 同口径 ok:true）—— 说「没得推」而不是「将推送 0 个分区」
    // 这两个早退分支引擎不会带 droppedRemoteSections（没有推送计划可窄化）⇒ 提示恒为空
    return {
      ok: true, rows: [], changedCount: 0, remoteSnapshotCount: preview.remoteSnapshotCount,
      heldReason: 'conflicted',
      encryptedHint: '', credentialsHint: '', hint: preview.message ?? '', remoteDropHint: '', sizeWarn: [],
      headline: t('sync.pushAllConflicted'), error: null,
    };
  }
  if (preview.skipped === 'all-unlanded') {
    // issue 152：同上无分区可推，但成因是「上一轮没落地」——必须与冲突分开说，否则用户会去翻不存在的冲突
    return {
      ok: true, rows: [], changedCount: 0, remoteSnapshotCount: preview.remoteSnapshotCount,
      heldReason: 'unlanded',
      encryptedHint: '', credentialsHint: '', hint: preview.message ?? '', remoteDropHint: '', sizeWarn: [],
      headline: t('sync.pushAllUnlanded'), error: null,
    };
  }
  const syncText = options.syncText ?? defaultSyncText;
  const sectionName = options.sectionName ?? ((id: SectionId) => String(id));
  const rows: PushPreviewRow[] = preview.sections.map((s) => {
    const preserved = s.preserved === true;
    // 缺字段 = 未知（null），不是 0：把「宿主没给」折成「0 B」等于替它编了个体积。
    // 沿用行（preserved）不是本轮导出的字节：引擎那 0 是占位，报「0 B」会被读成「这一行是空的」。
    const sizeBytes = !preserved && typeof s.sizeBytes === 'number' && Number.isFinite(s.sizeBytes) && s.sizeBytes >= 0
      ? s.sizeBytes
      : null;
    return {
      section: s.section,
      count: s.count,
      // 沿用行恒不算本轮改动：它描述的是远端旧副本，旧宿主给了 changed:true 也不采信
      changed: preserved ? false : s.changed,
      ...(preserved ? { preserved: true } : {}),
      sizeBytes,
      sizeText: sizeBytes === null ? '' : formatBytes(sizeBytes),
    };
  });
  // 变更数按渲染行算：与「行上那个徽章」同一份数据（沿用行已在上面被钉成 changed:false）
  const changedCount = rows.filter((row) => row.changed).length;
  const conflictHint = typeof preview.conflictCount === 'number' && preview.conflictCount > 0
    ? t('sync.pushPreviewConflicts', { n: String(preview.conflictCount) })
    : '';
  const hint = [preview.message ?? '', conflictHint].filter((part) => part !== '').join('\n');
  return {
    ok: true,
    rows,
    changedCount,
    remoteSnapshotCount: preview.remoteSnapshotCount,
    heldReason: null,
    encryptedHint: preview.encrypted ? t('sync.pushPreviewEncrypted') : '',
    credentialsHint: preview.credentialsIncluded ? t('sync.pushPreviewCredentials') : '',
    hint,
    remoteDropHint: pushDroppedRemoteHint(preview.droppedRemoteSections, syncText, sectionName),
    sizeWarn: pushSizeWarnings(rows, t),
    headline: t('sync.pushPreviewHeadline', {
      total: String(preview.sections.length),
      changed: String(changedCount),
    }),
    error: null,
  };
}

/**
 * 本轮载荷的**项数合计**（预览卡上的「约 N 项」）。
 *
 * 为什么可以相加：`count` 是引擎逐分区给的真实条目数，求和只是把它合起来
 * （与 dashboard 的 `attention = conflicts + failedTasks` 同一口径：只做加法，不估算）。
 *
 * 为什么排除沿用行：`preserved` 的分区**不是本轮导出的字节**，是远端最新快照的原样副本 ——
 * 引擎那里的 `count` 是占位。算进来就会把「本轮要传多少」说大（ADV-15 的同一条）。
 * 为什么说「项」不说「文件」：`count` 的语义是分区内的条目数，宿主没保证它是文件数。
 */
export function pushPreviewItemTotal(rows: readonly PushPreviewRow[]): number {
  return rows.reduce((sum, row) => sum + (row.preserved === true ? 0 : row.count), 0)
}

export interface PullReportView {  kind: 'ok' | 'empty' | 'error';
  headline: string;
  summary: PullChangeSummary | null;
  /** 只读预览提示（ok 时非空：明确「预览不执行导入」） */
  previewHint: string;
}

/** pull 报告 → 渲染模型（差异预览；empty = 无变更；error = 拉取失败） */
export function pullReportView(report: SyncPullReport | null, t: UiT): PullReportView | null {
  if (report === null) return null;
  if (!report.ok) {
    return { kind: 'error', headline: report.message ?? t('sync.pullFailed'), summary: null, previewHint: '' };
  }
  if (report.changes.length === 0) {
    return { kind: 'empty', headline: report.message ?? t('sync.pullEmpty'), summary: null, previewHint: '' };
  }
  return {
    kind: 'ok',
    headline: t('sync.pullOk', { id: report.snapshotId, count: String(report.changes.length) }),
    summary: summarizePullChanges(report.changes),
    previewHint: t('sync.previewHint'),
  };
}

/* ---------------------------------------------------------------- GitHub 登录视图模型 */

export type GithubLoginPhase = 'idle' | 'starting' | 'waiting' | 'polling' | 'success' | 'error';

export interface GithubLoginView {
  phase: GithubLoginPhase;
  /** 一次性用户码（waiting/polling 展示，用户到 GitHub 授权页输入） */
  userCode: string;
  /** GitHub 授权页 URL */
  verificationUri: string;
  /** 状态行文案（中文，项目源语言；与 computeSyncStatus 同策略，不依赖 locale 注入） */
  statusText: string;
  /** 主按钮文案：发起 / 重新登录 */
  startLabel: string;
  /** 是否可发起/重试登录 */
  canStart: boolean;
  /** 流程进行中是否展示「取消」按钮 */
  canCancel: boolean;
  /** 是否展示设备码 + 授权链接区块 */
  showCode: boolean;
  /** 错误消息（phase=error；来自轮询终止态或请求失败） */
  error: string | null;
}

/**
 * GitHub 登录区块渲染模型（纯函数，node 可测）：
 * - idle → 可发起；starting → 请求设备码中；waiting → 展示设备码等待用户在浏览器授权；
 * - polling → 轮询 GitHub 中（仍展示代码区块）；success → 完成；error → 可重试。
 */
export function computeGithubLoginView(
  phase: GithubLoginPhase,
  userCode: string,
  verificationUri: string,
  error: string | null,
  t: UiT,
): GithubLoginView {
  const inFlight = phase === 'starting' || phase === 'waiting' || phase === 'polling';
  let statusText: string;
  switch (phase) {
    case 'starting':
      statusText = t('sync.github.starting');
      break;
    case 'waiting':
      statusText = userCode === ''
        ? t('sync.github.waitingNoCode')
        : t('sync.github.waiting', { code: userCode });
      break;
    case 'polling':
      statusText = t('sync.github.polling');
      break;
    case 'success':
      statusText = t('sync.github.success');
      break;
    case 'error':
      statusText = error ?? t('sync.github.failed');
      break;
    default:
      statusText = t('sync.github.defaultStatus');
  }
  return {
    phase,
    userCode,
    verificationUri,
    statusText,
    startLabel: phase === 'error' ? t('sync.github.relogin') : t('sync.github.login'),
    canStart: phase === 'idle' || phase === 'error',
    canCancel: inFlight,
    showCode: phase === 'waiting' || phase === 'polling',
    error,
  };
}

/** 轮询终止态 → 用户可读消息（pending 不是终止态，返回空串；成功/拒绝/过期/错误给出明确文案） */
export function githubPollMessage(poll: GithubPollResponse, t: UiT): string {
  switch (poll.status) {
    case 'success':
      return t('sync.github.pollSuccess');
    case 'denied':
      return t('sync.github.pollDenied');
    case 'expired':
      return t('sync.github.pollExpired');
    case 'error':
      return t('sync.github.pollError', { detail: poll.message ?? poll.errorCode ?? t('sync.github.unknownError') });
    default:
      return '';
  }
}

/* ---------------------------------------------------------------- 一键同步差异确认（方案 A） */

/** 需要人工决策的 PlanItemKind（与 Host /sync/sync 的 needsReview 判定对齐）。
 * 注意：'Install'（安装插件）不在其中 —— 插件安装默认自动采用（defaultAdopt=true）、
 * 不逐项展示、无需手动选择（product requirement）。 */
const CONFIRM_REVIEW_KINDS: ReadonlySet<PlanItemKind> = new Set([
  'Conflict', 'MissingSecret', 'MissingDependency', 'Error', 'PathMapping',
  // issue #35：Warning 也进确认列表 —— 它承载「本次同步会剔除哪些无法满足的
  // patchedDependencies 声明」这类改变配置语义的信息，不能默默自动采用。
  // 与宿主 REVIEW_KINDS 必须保持一致（两处同源，勿单改一处）。
  'Warning',
]);

/**
 * 是否需要人工决策（是否进入差异确认列表）。
 * 非决策项（Create / Update / Skip 等）默认自动采用（defaultAdopt=true），
 * 不逐项展示但 apply-items 时照常导入；Warning 例外 —— 见 CONFIRM_REVIEW_KINDS。
 */
export function isReviewItem(kind: PlanItemKind): boolean {
  return CONFIRM_REVIEW_KINDS.has(kind);
}

/**
 * issue #35：会**改变工具链行为**的项 —— pnpm-workspace.yaml 本次移除了无法满足的
 * patchedDependencies 声明时（宿主会带上 detail）。这类项此前默认自动采用且不展示，
 * 用户即使已知风险也无法否决；现在进确认列表（可取消），默认仍采用（sanitize 结果更安全，
 * 默认不采用会静默丢掉 allowBuilds / 冷静期配置）。
 * 注意：与宿主 src/index.ts 的同名判定必须保持一致（两侧刻意重复，避免跨端 import）。
 */
export function isToolchainChangeItem(item: { itemId: string; detail?: string | undefined }): boolean {
  return item.itemId === 'plugins:pnpm-workspace' && item.detail !== undefined && item.detail !== '';
}

/**
 * 「这一项是否需要人工决策（是否进确认列表）」的唯一判定 —— reviewItems / isBulkDecidable /
 * confirmListSummary 共用同一份，避免三处各写一遍 kind 规则而漂移。
 * 统计（summarizeConfirmItems）仍基于全量 items，不受影响。
 * issue #35：除 kind 命中外，**改变工具链行为**的项（pnpm-workspace 剔除声明）也进列表。
 */
function isListedItem(it: Pick<SyncConfirmItem, 'itemId' | 'kind' | 'detail'>): boolean {
  return CONFIRM_REVIEW_KINDS.has(it.kind) || isToolchainChangeItem(it);
}

/** 仅保留需人工决策的项（差异确认列表只渲染这些）。 */
export function reviewItems(items: readonly SyncConfirmItem[]): SyncConfirmItem[] {
  return items.filter((it) => isListedItem(it));
}

/**
 * 确认列表的可见性摘要：需要人工决策（逐项列出）的项数 vs 按默认方式自动采用的项数。
 *
 * 为什么必须单独给这两个数字（用户报告）：摘要徽章统计的是**全量**差异（如「共 57 项差异」），
 * 而列表只渲染需人工决策的项（常常只有 1 行）—— 中间那些项去哪了完全看不见。
 * 界面据此补一句「列表逐项确认 N 项；其余 M 项按默认方式自动采用」。
 */
export interface ConfirmListSummary {
  /** 逐项列出、由用户确认的项数（= reviewItems 的长度）。 */
  reviewCount: number;
  /** 不在列表里、按默认方式自动采用的项数。 */
  autoCount: number;
}

export function confirmListSummary(items: readonly SyncConfirmItem[]): ConfirmListSummary {
  let reviewCount = 0;
  for (const it of items) if (isListedItem(it)) reviewCount += 1;
  return { reviewCount, autoCount: items.length - reviewCount };
}

/** 冲突解决方式：与导入恢复向导（ConflictList）完全一致的两项（保留当前 / 使用导入）。
 *  - keepLocal = keepCurrent（保留本地现有值，不写入）；
 *  - useRemote = useImported（采用远端快照值，写入本地）。
 */
export type SyncConflictResolution = 'keepLocal' | 'useRemote';

/** 单条批量决策：adopt +（仅 Conflict 项需要）解决方式。 */
export interface BulkDecision {
  itemId: string;
  adopt: boolean;
  /** 仅 Conflict 项：批量决策必须连带给出解决方式，否则 buildAdoptions 抛错。 */
  resolution?: SyncConflictResolution;
}

/** 旧名保留（宿主 core 另有同名类型；本模块内的引用点不必逐个改名）。 */
export type ConflictDecision = BulkDecision;

/**
 * 批量决策覆盖的项 = **确认列表里的全部项**（与 reviewItems 同口径），但排除 Error：
 * Error 是硬失败项（执行侧恒记 failed，可能触发整体回滚），不能让一个批量按钮替用户做决定。
 *
 * 用户报告「导入密钥时无法一键勾选，需要逐个勾『缺密钥』」：此前批量按钮只作用于 Conflict，
 * 列表里 N 条凭据迁移项（MissingSecret）只能手动逐条点。
 */
export function isBulkDecidable(item: Pick<SyncConfirmItem, 'itemId' | 'kind' | 'detail'>): boolean {
  if (item.kind === 'Error') return false;
  return isListedItem(item);
}

/** 是否存在可批量决策项 —— 批量按钮禁用判据与触发条件同源（避免两处规则漂移）。 */
export function hasBulkDecidable(items: readonly SyncConfirmItem[]): boolean {
  return items.some((it) => isBulkDecidable(it));
}

/**
 * 「全部保留当前配置」：全部可批量决策项 → adopt=false；
 * Conflict 项附带 resolution=keepLocal（不连带给解决方式会被 buildAdoptions 拒绝）。
 */
export function keepLocalAll(items: readonly SyncConfirmItem[]): BulkDecision[] {
  return items
    .filter((it) => isBulkDecidable(it))
    .map((it) => (it.kind === 'Conflict'
      ? { itemId: it.itemId, resolution: 'keepLocal' as const, adopt: false }
      : { itemId: it.itemId, adopt: false }));
}

/**
 * 「全部使用备份配置」：全部可批量决策项 → adopt=true；
 * Conflict 项附带 resolution=useRemote。无值的 MissingSecret 项即便被采纳也只是记 skipped
 * （执行侧 planItemWritesTarget 判定），不会误写。
 */
export function useRemoteAll(items: readonly SyncConfirmItem[]): BulkDecision[] {
  return items
    .filter((it) => isBulkDecidable(it))
    .map((it) => (it.kind === 'Conflict'
      ? { itemId: it.itemId, resolution: 'useRemote' as const, adopt: true }
      : { itemId: it.itemId, adopt: true }));
}

export interface SyncConfirmSummary {
  total: number;
  info: number;
  warning: number;
  error: number;
  /** 默认/当前采用数（adopt=true 的项数）。 */
  adopted: number;
  /** 是否包含任何需人工决策项。 */
  needsReview: boolean;
}

/** 差异确认列表摘要（按 severity 计数 + 采用数 + needsReview 徽章数据源）。 */
export function summarizeConfirmItems(items: readonly SyncConfirmItem[]): SyncConfirmSummary {
  let info = 0;
  let warning = 0;
  let error = 0;
  let adopted = 0;
  let needsReview = false;
  for (const it of items) {
    if (it.severity === 'error') error += 1;
    else if (it.severity === 'warning') warning += 1;
    else info += 1;
    if (it.adopt) adopted += 1;
    if (CONFIRM_REVIEW_KINDS.has(it.kind)) needsReview = true;
  }
  return { total: items.length, info, warning, error, adopted, needsReview };
}

/**
 * 收集用户逐项决策 → apply-items 请求体 adoptions[]。
 * 仅包含 adopt=true 的项；Conflict 项 adopt=true 且未给 resolution → 抛错（强制先解决）。
 * 与导入恢复向导一致：只提供「保留当前 / 使用导入」两项，跳过 = 取消勾选（adopt=false）。
 */
export function buildAdoptions(
  items: readonly SyncConfirmItem[],
  adopted: ReadonlyMap<string, boolean>,
  resolutions: ReadonlyMap<string, SyncConflictResolution>,
  t: UiT,
): SyncItemAdoption[] {
  const out: SyncItemAdoption[] = [];
  for (const it of items) {
    if (adopted.get(it.itemId) !== true) continue; // adopt=false / 未列出 → 跳过
    const adoption: SyncItemAdoption = { itemId: it.itemId, adopt: true };
    if (it.kind === 'Conflict') {
      const resolution = resolutions.get(it.itemId);
      if (resolution === undefined) {
        throw new Error(t('sync.conflictUnresolved', { id: it.itemId }));
      }
      adoption.resolution = resolution;
    }
    out.push(adoption);
  }
  return out;
}

/**
 * 'partial' = 整体**没有回滚**、也没有硬失败，但有项未生效（warning）。
 *
 * 为什么必须与 'ok' 分开（issue #56）：插件安装失败是刻意的非致命 warning，
 * `ok` 因此仍为 true；用户看到「已导入 N 个分区」就以为全部成功，
 * 而排在插件之后的步骤（凭据写入）根本没执行 —— 真机表现就是「模型列表同步过来了、密钥没进来」。
 */
export type ApplyItemsViewKind = 'ok' | 'partial' | 'failed' | 'rolledBack' | 'rollbackIncomplete';

/** sync 命名空间的取词器（缺省 = 该字典的 zh 源；组件可注入自己的 t 以本地化）。 */
export type SyncTextFn = (key: SyncKey, params?: Record<string, unknown>) => string
// **活**取词器（不是 zh 快照）：sync 命名空间的 zh/en 目录都在手边，按当前语言取词 ——
// 否则英文界面上「回滚未完成」这类只住在 sync 字典的文案会原样透出中文。
const defaultSyncText: SyncTextFn = (key, params) => {
  const raw = (currentUiLanguage() === 'zh' ? syncZhCatalog : syncEnCatalog)[key]
  if (params === undefined) return raw
  // 与字典的 {param} 口径一致（缺参原样保留，便于排查）
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => {
    const value = params[name]
    return value === undefined ? m : String(value)
  })
}

export interface ApplyItemsView {
  kind: ApplyItemsViewKind;
  headline: string;
  sections: string[];
  warnings: string[];
  /** 未生效项（kind='partial' 时非空）：逐条展示「哪一步没写进去」；category/sectionId 供分类汇总（issue #154） */
  ineffective: { itemId: string; adapter: string; message?: string; category?: string; sectionId?: string }[];
  restoreId: string;
  needsRestart: boolean;
  /**
   * 整体回滚是否**完整**（诚实性，2026-10）：`rolledBack=true` 只说明触发了整体回滚，
   * 不代表每一项都补偿成功（凭据原本存在 → DSH 不可回读，无法自动恢复）。
   * false 时 kind='rollbackIncomplete' —— **绝不**渲染成「已整体回滚」。
   * 旧宿主不返回 → 字段缺席（按旧的「已整体回滚」处理，不误报）。
   */
  rollbackFull?: boolean;
}

/** apply-items 执行结果 → 渲染模型（ok / partial / failed / 整体回滚 / 回滚未完成）。 */
export function applyItemsReportView(
  report: ApplyItemsResponse | null,
  t: UiT,
  syncText: SyncTextFn = defaultSyncText,
): ApplyItemsView | null {
  if (report === null) return null;
  const failedOnly = report.failed.length > 0 && !report.ok;
  // 旧宿主不返回 ineffective → 空数组（按「无未生效项」处理，绝不据此误报部分成功）
  const ineffective = report.ineffective ?? [];
  const kind: ApplyItemsViewKind = !report.ok && report.rollbackFull === false
    // 回滚**未完成**优先于「已整体回滚」：半回滚态的配置可能停在中间状态，必须单独成态
    ? 'rollbackIncomplete'
    : !report.ok && report.rolledBack
      ? 'rolledBack'
      : failedOnly
        ? 'failed'
        : ineffective.length > 0
          ? 'partial'
          : 'ok';
  const headline = kind === 'ok'
    ? t('sync.importDone', { n: String(report.applied.length) })
    : kind === 'partial'
      // 不用「失败」措辞：这次同步**大部分成功**，只是有 N 项没生效 —— 措辞必须与事实同强度
      ? t('sync.importPartial', { n: String(ineffective.length) })
      // 回滚未完成：UiT 字典没有这个键（'sync.importFailed' 的文案断言「已整体回滚」），
      // 取 sync 字典的专用文案 —— 措辞与事实同强度，绝不把半回滚说成已回滚
      : kind === 'rollbackIncomplete'
        ? syncText('syncflow.importRollbackIncomplete')
        : t('sync.importFailed');
  return {
    kind,
    headline,
    sections: report.applied,
    warnings: report.warnings,
    ineffective,
    restoreId: report.restoreId,
    needsRestart: report.needsRestart,
    ...(report.rollbackFull !== undefined ? { rollbackFull: report.rollbackFull } : {}),
  };
}

/* ---------------------------------------------------------------- 自动同步（方案 A） */

/** AutosyncInterval → ms。 */
export function autosyncIntervalMs(interval: AutosyncInterval): number {
  switch (interval) {
    case '5m': return 5 * 60 * 1000;
    case '15m': return 15 * 60 * 1000;
    case '60m': return 60 * 60 * 1000;
    case '6h': return 6 * 60 * 60 * 1000;
    case '12h': return 12 * 60 * 60 * 1000;
    case '24h': return 24 * 60 * 60 * 1000;
    default: return 30 * 60 * 1000;
  }
}

/** 距下次自动同步剩余 ms（已到期 → 0）。elapsedMs 为 host 计算的「距上次执行已过 ms」。 */
export function computeAutosyncCountdown(elapsedMs: number, intervalMs: number): number {
  if (elapsedMs < 0) return -1; // 从未运行
  return Math.max(0, intervalMs - elapsedMs);
}

/**
 * 剩余时长 → 可读文案（向上取整，避免出现「0 分钟」；≤0 视为 1 分钟兜底）。
 * 例：4 分钟 →「4 分钟」；90 分钟 →「2 小时」；30 小时 →「2 天」。
 */
export function formatIntervalDuration(ms: number, t: UiT): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  if (totalMinutes < 60) return t('sync.duration.min', { n: totalMinutes });
  const totalHours = Math.ceil(totalMinutes / 60);
  if (totalHours < 24) return t('sync.duration.hour', { n: totalHours });
  const totalDays = Math.ceil(totalHours / 24);
  return t('sync.duration.day', { n: totalDays });
}

/**
 * 自动同步状态行的「本轮跳过原因」明细（issue #79）。
 *
 * 为什么单独成行而不是塞进状态徽章：跳过原因可能带数量（远端另有 N 个分区待确认），
 * 徽章会挤成两行；且用户最需要的信息正是「为什么没同步」——改造前它只进 info 级日志
 * （默认日志级别 warn），界面完全看不到。
 *
 * 未知码回退宿主原串（与同步历史同口径，不吞信息，也绝不渲染裸回调码当文案）。
 */
export function autosyncSkipDetail(
  status: AutosyncStatusResponse,
  syncText: SyncTextFn = defaultSyncText,
): string | null {
  const reason = status.lastRunSkipReason
  if (reason === undefined || reason === '') return null
  const key = skipReasonKey(reason)
  // 未知码：给可读兜底，**绝不**把裸码渲染成文案（历史行保留原串以便排查，状态行只要可读）
  const label = key === null ? syncText('history.autosyncReasonUnknown') : syncText(key)
  // 冲突：补一句「远端另有 N 个分区待确认」（数量来自宿主的结构化字段，不是从文案里抠）
  if (reason === 'conflict' && status.lastRunSkipCount !== undefined && status.lastRunSkipCount > 0) {
    return syncText('autosync.skipReasonConflictCount', { reason: label, n: String(status.lastRunSkipCount) })
  }
  return label
}

/**
 * 卡片该不该渲染「上一轮失败原因」（issue #105）。
 *
 * 此前卡片只看 lastRunMessage 非空就渲染，而该字段语义历史上是混用的：既可能是本轮错误原文，
 * 也可能残留十天前那次失败、或被「连续失败通知」文案占用 —— 于是认证早已修好、同步也成功过，
 * 卡片上仍挂着"认证失败"，用户据此去查一个不存在的故障。
 *
 * 渲染权只认一个判据：**本轮状态是 failed**。success/skipped/partial 一律不渲染旧错误。
 * （宿主侧同一判据 = autosync-config.lastRunFailureMessage，此处是渲染层守门，双保险。）
 */
export function autosyncFailureMessage(
  status: Pick<AutosyncStatusResponse, 'lastRunStatus' | 'lastRunMessage'>,
): string | null {
  if (status.lastRunStatus !== 'failed') return null
  const message = status.lastRunMessage
  return message === undefined || message === '' ? null : message
}

/**
 * 未落地分区展开区的「本轮原因」（AC-1）。与 autosyncFailureMessage 同一道渲染层守门，但把 partial 也放进来：
 * 宿主 lastRunFailureMessage 在 `partial && consecutiveFailures > 0` 时同样回传原因，而 unlanded 行正需要它。
 * 语义是**本轮**原因，不是每个分区的专属原因；原文可能含远端地址内嵌凭据，渲染前必须过 redact()。
 */
export function unlandedReasonText(statusInfo: SyncStatusResponse | null, channel: SyncChannel): string | null {
  const autosync = statusInfo?.autosyncByChannel?.[channel]
  if (autosync === undefined) return null
  if (autosync.lastRunStatus !== 'failed' && autosync.lastRunStatus !== 'partial') return null
  const message = autosync.lastRunMessage
  return message === undefined || message === '' ? null : redact(message)
}

/**
 * 自动同步一轮失败时，UI 该不该把它当成「宿主没装调度器」（503 `autosync-unavailable`）。
 * 走结构判定而不是 import `ConfigManagerApiError`：本文件是纯渲染模型，不依赖 HTTP 实现。
 */
export function isAutosyncUnavailable(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'autosync-unavailable'
}

/**
 * 错误明细后缀：`''` 或「分隔符 + 脱敏原文」。
 * 裸原因码（`^[a-z][a-z0-9._-]*$`，如 `autosync-unavailable`）**不渲染**：界面只回字典文案，
 * 绝不把裸枚举铺给用户；有自然语言原文时才附在标题后面，且先过 redact()。
 */
export function failureDetailSuffix(raw: unknown, separator: string): string {
  const rawText = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : ''
  const text = rawText.trim()
  if (text === '' || /^[a-z][a-z0-9._-]*$/.test(text)) return ''
  return separator + redact(text)
}
/** 自动同步状态行的可读文案（未运行 / 仅检查无变化 / 上次真实同步状态 / 连续失败计数）。 */
export function autosyncStatusText(status: AutosyncStatusResponse, t: UiT): string {
  // P0-2：最近一次「真实同步结论」可能早于最近一次 upToDate 检查时间 —— 状态徽章只引用
  // 真实结论时间 lastSyncAt（旧配置缺省回落 lastRunAt），绝不把后续空轮时间当成成功/失败时间。
  if (status.lastRunStatus !== undefined) {
    const statusText = status.lastRunStatus === 'success'
      ? t('sync.autosyncSuccess')
      : status.lastRunStatus === 'skipped'
        ? t('sync.autosyncSkipped')
        : status.lastRunStatus === 'partial'
          ? t('sync.autosyncPartial')
          : t('sync.autosyncFailed');
    const conclusionAt = status.lastSyncAt !== undefined && status.lastSyncAt !== ''
      ? status.lastSyncAt
      : status.lastRunAt;
    const base = conclusionAt !== undefined && conclusionAt !== ''
      ? ` · ${t('sync.autosyncLastRun', { time: formatDateTime(conclusionAt) })}`
      : '';
    const fail = status.consecutiveFailures > 0 ? ` · ${t('sync.autosyncFailCount', { n: String(status.consecutiveFailures) })}` : '';
    return `${statusText}${base}${fail}`;
  }
  // 从未产生真实同步变化，但已跑过 upToDate 检查：如实报「已检查（无变化）」，不写「成功」也不写「从未运行」。
  if (status.lastRunAt !== undefined && status.lastRunAt !== '') {
    return t('sync.autosyncCheckedUpToDate', { time: formatDateTime(status.lastRunAt) });
  }
  return t('sync.autosyncNever');
}

/**
 * 若最近一次检查时间（lastRunAt）晚于最近一次真实同步结论时间（lastSyncAt），
 * 返回可单独展示的检查时间提示；否则返回 null（不重复刷同一个时间戳）。
 */
export function autosyncLastCheckText(
  status: Pick<AutosyncStatusResponse, 'lastRunAt' | 'lastSyncAt' | 'lastRunStatus'>,
  t: UiT,
): string | null {
  if (status.lastRunStatus === undefined) return null;
  if (status.lastRunAt === undefined || status.lastRunAt === '') return null;
  if (status.lastSyncAt === undefined || status.lastSyncAt === '' || status.lastRunAt === status.lastSyncAt) {
    return null;
  }
  return t('sync.autosyncCheckedAt', { time: formatDateTime(status.lastRunAt) });
}

/** E3：界面展示的自动同步策略默认值直接复用跨端唯一常量，禁止写死第二份。 */
export function autosyncEffectiveOptions(
  autosync: Pick<
    AutosyncStatusResponse,
    'realtime' | 'autoApplyTier' | 'conflictPolicy' | 'autoApplySections' | 'rollbackOnError'
  > | null | undefined,
): {
  realtime: boolean;
  autoApplyTier: AutosyncAutoApplyTier;
  conflictPolicy: AutosyncConflictPolicy;
  /**
   * 自动应用分区白名单：`undefined` = 从未设置（宿主仍按 autoApplyTier 分流，绝不当成 `[]`）；
   * `[]` = 用户显式选择一个都不自动应用。两种语义必须区分（见 sync/auto-apply-sections.ts）。
   */
  autoApplySections: SectionId[] | undefined;
  /** 应用失败是否整体回滚（缺省 true = 既有行为，宿主侧同一缺省） */
  rollbackOnError: boolean;
} {
  return {
    realtime: autosync?.realtime ?? DEFAULT_AUTOSYNC_REALTIME,
    autoApplyTier: autosync?.autoApplyTier ?? DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
    conflictPolicy: autosync?.conflictPolicy ?? DEFAULT_AUTOSYNC_CONFLICT_POLICY,
    autoApplySections: autosync?.autoApplySections,
    rollbackOnError: autosync?.rollbackOnError ?? true,
  };
}

/** 「自动应用分区」选择器里某一行的三态。 */
export type AutoApplyOptionState = 'selectable' | 'disabled' | 'hidden';

/**
 * 某分区在「自动应用分区」选择器里的状态（**picker 的过滤规则只在这里**，红队 F-19：
 * 组件里内联 `.filter(...)` 会让 A6 测不到过滤规则，也会让「哪些能自动」出现第二份判据）。
 *
 * - `autoSyncEligible !== true` ⇒ `'hidden'`：host 判定为 manual-only / high 风险，或旧宿主没给
 *   该字段 —— 缺字段一律当「不候选」，绝不因为「不知道」而放行；
 * - 未在「同步内容」勾选集合 ⇒ `'disabled'`：这个分区根本不会随同步走动，先勾内容才有意义；
 * - 否则 `'selectable'`。
 */
export function autoApplyOptionState(
  option: Pick<SyncSectionOption, 'id' | 'autoSyncEligible'>,
  selectedSyncSections: readonly SectionId[],
): AutoApplyOptionState {
  if (option.autoSyncEligible !== true) return 'hidden';
  return selectedSyncSections.includes(option.id) ? 'selectable' : 'disabled';
}

/**
 * 选择器要渲染的那些行（= 非 hidden，保留 catalog 顺序）。
 * 组件里**不得**另写一份过滤条件（红队 F-19）：过滤规则只经 `autoApplyOptionState`，
 * 这样 A6 一条断言就能证明「哪些分区会出现在候选面」。
 */
export function autoApplyVisibleOptions(
  options: readonly SyncSectionOption[],
  selectedSyncSections: readonly SectionId[],
): SyncSectionOption[] {
  return options.filter((o) => autoApplyOptionState(o, selectedSyncSections) !== 'hidden');
}

/**
 * 白名单里有、但**当前不可见/不生效**的分区（审计 AC2-2：旧宿主不给 `riskTier`，或分区是 high /
 * manual-only 时，这些 id 在 picker 里一行都渲染不出来 —— 用户既看不见也取消不掉）。
 *
 * 判定与 picker 用的是同一个 `autoApplyOptionState`；catalog 里根本没有该 id（宿主版本差异）也一并算
 * 「不在候选面」。**只读展示**：保存时照旧把 draft 原样回存，剔除是宿主 `normalizeAutoApplySections`
 * 的职责，客户端不得自行改写白名单。
 */
export function autoApplyHiddenPicked(
  options: readonly SyncSectionOption[],
  selectedSyncSections: readonly SectionId[],
  autoApplySections: readonly SectionId[] | undefined,
): SectionId[] {
  if (autoApplySections === undefined) return [];
  return autoApplySections.filter((id) => {
    const option = options.find((o) => o.id === id);
    return option === undefined || autoApplyOptionState(option, selectedSyncSections) === 'hidden';
  });
}

/** 选择器里可被「全选」勾上的分区（= 非 hidden 且已在同步内容勾选，保留 catalog 顺序）。 */
export function autoApplySelectableIds(
  options: readonly SyncSectionOption[],
  selectedSyncSections: readonly SectionId[],
): SectionId[] {
  return options
    .filter((o) => autoApplyOptionState(o, selectedSyncSections) === 'selectable')
    .map((o) => o.id);
}

/**
 * 风险等级序号 —— **本文件内联**，绝不 `import` `src/sync/risk.ts`。
 *
 * 跨端铁律：client 运行时 import 宿主模块会把整条依赖链（fs / 子进程 / 适配器）打进
 * bundle，插件加载直接失败。这里只需要「比大小」的三档序号；**哪个分区是几档**仍只有
 * 宿主注册表一处来源，客户端只读 `riskTier` 的透传值。
 */
const RISK_TIER_RANK: Readonly<Record<SectionRiskTier, number>> = { low: 0, medium: 1, high: 2 };

/** `autoApplyTier` 阈值序号（与宿主 `tierWithinAutoApply` 同口径：`rank(分区) <= rank(阈值)`） */
const AUTO_APPLY_TIER_RANK: Readonly<Record<AutosyncAutoApplyTier, number>> = { low: 0, medium: 1 };

/**
 * 「下一次自动应用真正会生效」的分区集合 —— 摘要、picker 草稿、壳层展示都只经这一处算。
 *
 * - 白名单已存在（含 `[]`）：宿主 `classifyMergePlan` 里名单**压过**等级阈值 ⇒ 生效集合 =
 *   名单 ∩ `selectable`。名单里已被「同步内容」取消的分区永不进本轮计划，不算生效；但这里
 *   **既不剔除也不改写名单** —— 取消某个分区不该顺手清空白名单，那是越界的写。
 * - 白名单 `undefined`（从未设置）：宿主仍按 `autoApplyTier` 分流 ⇒ 必须**按 tier 现算**。
 *   `autoApplyTier:'low'` 的存量配置若被界面报成「全都能自动」，用户既看不出差异（tier 下拉
 *   已删）也改不回去。`riskTier` 缺失（旧宿主）⇒ 不猜，按「不会自动」处理。
 */
export function autoApplyEffectiveIds(
  options: readonly SyncSectionOption[],
  selectedSyncSections: readonly SectionId[],
  autoApplySections: readonly SectionId[] | undefined,
  autoApplyTier: AutosyncAutoApplyTier,
): SectionId[] {
  const selectable = options.filter((o) => autoApplyOptionState(o, selectedSyncSections) === 'selectable');
  if (autoApplySections !== undefined) {
    return selectable.filter((o) => autoApplySections.includes(o.id)).map((o) => o.id);
  }
  return selectable
    .filter((o) => o.riskTier !== undefined && RISK_TIER_RANK[o.riskTier] <= AUTO_APPLY_TIER_RANK[autoApplyTier])
    .map((o) => o.id);
}

/**
 * 「N / M 个分区」摘要。
 *
 * N = `autoApplyEffectiveIds` 的长度（真正会生效的）；M = `selectable` 个数 —— 分母只数
 * 「会出现且勾得上」的行。`disabled`（未在同步内容启用）既不进分子也不进分母，否则会报出
 * 「9 / 10」而第 10 个永远不会生效。
 *
 * `t` 是 sync 命名空间的取词器（缺省 = 当前语言的 zh/en 字典）—— 与本文件既有的
 * `applyItemsReportView(report, t, syncText)` 一致：跨端纯函数只碰 sync 字典，不碰 ui 字典。
 */
export function autoApplyScopeSummary(
  options: readonly SyncSectionOption[],
  selected: readonly SectionId[],
  autoApplySections: readonly SectionId[] | undefined,
  autoApplyTier: AutosyncAutoApplyTier,
  t: SyncTextFn = defaultSyncText,
): string {
  const total = options.filter((o) => autoApplyOptionState(o, selected) === 'selectable').length;
  const effective = autoApplyEffectiveIds(options, selected, autoApplySections, autoApplyTier).length;
  return t('autosync.autoApplySummary', { n: String(effective), total: String(total) });
}

/**
 * H 项：AutosyncCard 实际「下一次检查/同步」周期（ms）。
 *
 * `realtime=true` 时调度器每 `clampRemoteCheckMs(remoteCheckMs)`（默认 5m）轮询远端，
 * 与 `interval`（默认 30m）并行 —— 下一次真正会跑检查的时间取两者较小值；仅看 `interval`
 * 会在 realtime 下显示「约 30 分钟后」但实际 5 分钟后已运行。
 */
export function effectiveAutosyncCycleMs(
  autosync: Pick<AutosyncStatusResponse, 'interval' | 'realtime' | 'remoteCheckMs'>,
): number {
  const fallbackMs = autosyncIntervalMs(autosync.interval);
  const realtime = autosync.realtime ?? DEFAULT_AUTOSYNC_REALTIME;
  if (!realtime) return fallbackMs;
  const pollMs = clampRemoteCheckMs(autosync.remoteCheckMs ?? DEFAULT_AUTOSYNC_REMOTE_CHECK_MS);
  return Math.min(fallbackMs, pollMs);
}

/**
 * K 项：某分区是否为「仅手动同步」档（syncOptIn === 'manual'，如 sessions / workspaces）。
 * 注册表来自零依赖 schema/section-registry.ts，客户端与宿主同源，避免选完以为会自动同步。
 */
export function isManualOnlySyncSection(id: SectionId): boolean {
  return sectionMetaOf(id)?.syncOptIn === 'manual';
}

/** K 项：从用户已勾选分区中筛出「不会随后台自动同步」的仅手动分区。 */
export function manualSyncOnlySectionIds(sections: readonly SectionId[]): SectionId[] {
  return sections.filter((id) => isManualOnlySyncSection(id));
}

export interface ChannelAutosyncBadge {
  kind: 'ok' | 'warn' | 'error';
  key: SyncKey;
  params?: Record<string, string>;
}

export interface ChannelAutosyncView {
  badges: ChannelAutosyncBadge[];
  showMergeAction: boolean;
  showAutosyncAction: boolean;
}

/** 从 statusInfo 中解析当前激活通道名（兼容 runtime string 与旧类型 `{ type }`）。 */
function activeTransportOf(statusInfo: SyncStatusResponse | null): string | undefined {
  if (statusInfo === null) return undefined;
  const raw = statusInfo.transport as unknown;
  if (typeof raw === 'string') return raw;
  if (raw !== null && typeof raw === 'object' && typeof (raw as { type?: unknown }).type === 'string') {
    return (raw as { type: string }).type;
  }
  return statusInfo.lastTransport?.type;
}

/**
 * H 项：同步页通道卡片的自动同步与待裁决投影（纯函数，单测可测）。
 * 只认当前通道的 `autosyncByChannel[channel]` 与激活通道上的 `pendingMerge`。
 */
export function channelAutosyncBadgeView(
  channel: SyncChannel,
  statusInfo: SyncStatusResponse | null,
): ChannelAutosyncView {
  const badges: ChannelAutosyncBadge[] = [];
  const autosync = statusInfo?.autosyncByChannel?.[channel];
  const activeChannel = activeTransportOf(statusInfo);
  const pendingCount = activeChannel === channel ? (statusInfo?.pendingMerge?.sections.length ?? 0) : 0;
  let showAutosyncAction = false;
  if (autosync?.enabled === true) {
    if (autosync.lastRunStatus === 'failed') {
      badges.push({ kind: 'error', key: 'channel.autosyncFailed' });
      showAutosyncAction = true;
    } else if (pendingCount === 0 && autosync.lastRunStatus === 'partial') {
      badges.push({ kind: 'warn', key: 'channel.autosyncPartial' });
    } else if (pendingCount === 0 && autosync.lastRunStatus === 'skipped' && autosync.lastRunSkipReason !== undefined && autosync.lastRunSkipReason !== 'upToDate') {
      badges.push({ kind: 'warn', key: 'channel.autosyncSkipped' });
    } else {
      badges.push({ kind: 'ok', key: 'channel.autosyncOn' });
    }
  }
  if (pendingCount > 0) {
    badges.push({ kind: 'warn', key: 'channel.pendingMerge', params: { n: String(pendingCount) } });
  }
  return {
    badges,
    showMergeAction: pendingCount > 0,
    showAutosyncAction,
  };
}

/**
 * F 项：开启加密备份时返回显式提醒字典键（界面不得让自动同步悄悄失效）；关闭返回 null。
 * 源码依据：`autosync-scheduler.ts` 在远端出现加密快照时短路返回 `skipped('encrypted')` 且从不加密推送。
 */
export function encryptAutosyncNoticeKey(encrypt: boolean | undefined): 'mode.encryptAutosyncNotice' | null {
  return encrypt === true ? 'mode.encryptAutosyncNotice' : null;
}
