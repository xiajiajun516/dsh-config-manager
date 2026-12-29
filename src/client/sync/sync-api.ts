/**
 * 远程同步浏览器半 —— `/api/dsh-config-manager/sync/*` 的类型化 fetch 封装。
 *
 * 端点常量与请求封装都是**单一来源**：路由常量见 `common/routes.ts`，
 * `readJson` / `getJson` / `postJson`（统一超时 + 取消 + 错误映射）见 `common/http.ts` ——
 * 本文件不再自定义副本（W4 收敛）。
 *
 * 端点契约（Host 半 src/index.ts 的 makeRoutes 按此实现）：
 * ```
 * GET  /api/dsh-config-manager/sync/status → SyncStatusResponse （配置/凭据/上次同步）
 * POST /api/dsh-config-manager/sync/push    → SyncPushReport    （body: { repoUrl, token?, snapshotId? }）
 * POST /api/dsh-config-manager/sync/pull    → SyncPullReport    （body: { repoUrl, token?, strategy?, snapshotId? }）
 * POST /api/dsh-config-manager/sync/github/start   → GithubDeviceFlowStartResponse（GitHub OAuth 设备码）
 * POST /api/dsh-config-manager/sync/github/poll    → GithubPollResponse（凭 flowId 轮询；成功时 token 已由 Host 写入 credentials）
 * POST /api/dsh-config-manager/sync/github/cancel  → { ok: true }
 * POST /api/dsh-config-manager/sync/github/validate → GithubValidateResponse（token 是否已配置且有效）
 * GET  /api/dsh-config-manager/sync/github/repositories → GithubRepositoriesResponse（选择已有仓库；只读）
 * POST /api/dsh-config-manager/sync/github/repositories → GithubCreateRepositoryResponse（新建仓库；**宿主强制 private**）
 * ```
 *
 * 安全约束：
 *  - token 只存在于请求体内（同源 loopback，与导入 secretInputs 同策略），由 Host 写入
 *    DSH credentials（credentialRef），绝不落同步文件/日志/URL；响应永不回传 token；
 *  - GitHub device flow：浏览器只持有 flowId（随机 id）+ user_code + 授权页 URL；
 *    device_code 与 access token 只存在于宿主（内存 / DSH credentials），永不回传；
 *  - 错误消息由 Host 侧已脱敏（GitTransport 统一 [REDACTED]），UI 侧再经 ErrorBanner redact 兜底；
 *  - 本文件不 import 任何 node 模块（纯浏览器 bundle；sync-engine 仅作 type-only 引用）。
 */
import type { SyncPullReport, SyncPushPreview, SyncPushReport } from '../../sync/sync-engine.ts';
import type { SyncTransportType as HostSyncTransportType } from '../../sync/sync-config.ts';
// 云端点通道的**回传视图**（只带 secretStored 布尔，绝无密钥值）：类型直接取宿主声明处，
// type-only 引用打包时被擦除，不会把 sync-config.ts 的 node:fs 带进浏览器产物。
import type { CloudGistChannelView, CloudS3ChannelView } from '../../sync/sync-config.ts';
import type { PathMapping, PlanItemKind, SessionFormatDisposition } from '../../core/types.ts';
import type { SectionId } from '../../schema/types.ts';
// 风险等级只在类型位置出现（type-only ⇒ 打包时擦除，不会把注册表实现带进浏览器产物）
import type { SectionRiskTier } from '../../schema/section-registry.ts';
import type { ConsultReport } from '../../core/migration-consult.ts';
import { ConfigManagerApiError, getJson, getJsonAnswer, LONG_REQUEST_TIMEOUT_MS, postJson, postJsonAnswer, type JsonAnswer, type RequestOptions } from '../common/infra/http.ts';
import { redact } from '../../security/redaction.ts';
import { CONFIG_MANAGER_API, SYNC_API, SYNC_V2_API } from '../common/infra/routes.ts';
// 唯一解析口径（SYNC-LOCK-02）：宿主错误应答 → 可判别形状。
// **直接指 ui 层**（SYNC-BUSY-03）：该模块是纯函数、零 node 运行时依赖；此前经由
// `routes/sync-v2-error-map.ts` 值导入，把一整片服务端模块（23 个）拖进了浏览器包。
import { describeHostError, type HostErrorView } from '../../ui/sync-v2/host-error.ts';
// sync 域字典（SYNC-LOCK-03）：只用来判断「这个键是否真的存在」，不拿来做语言探测。
// 运行时它早就在包里了（`client/index.ts` 为了注册 SYNC_NS 已经 import 同一份 zh/en）。
import { zh as syncZh, type SyncKey } from './sync-locales.ts';
import type { SyncV2Result, SyncV2UnavailableReason } from '../../ui/sync-v2/availability.ts';
import type {
  SyncNamespaceChannel,
  SyncNamespaceBaselineResetPreview,
  SyncNamespaceBaselineResetResult,
  SyncNamespaceMigrationPreview,
  SyncNamespaceMigrationResult,
} from '../../ui/sync-namespace/model.ts';
import type {
  SyncV2ConflictView,
  SyncV2DashboardView,
  SyncV2DevicesView,
  SyncV2DiffView,
  SyncV2RestoreResult,
  SyncV2TaskRow,
  SyncV2UndoListPage,
  SyncV2UndoListRequest,
  SyncV2UndoView,
} from '../../ui/sync-v2/read-models.ts'
// 快照对象清单的形状在零依赖的 `src/sync/v2/view-types.ts`（与 `restore` 的入参同一份契约）；
// type-only 引用打包时被擦除，不会把引擎实现带进浏览器产物。
import type {
  SyncV2ConflictBatchChoice,
  SyncV2ConflictBatchItem,
  SyncV2ConflictBatchResult,
  SyncV2ConflictResolutionChoice,
  SyncV2ConflictResolveResult,
  SyncV2ConflictSummary,
  SyncV2LedgerSpaceStats,
  SyncV2RestoreBatchResult,
  SyncV2RestoreCopy,
  SyncV2RestoreCopyApplyResult,
  SyncV2SnapshotObjects,
  SyncV2SpaceCleanupApplyResult,
  SyncV2SpaceCleanupPreview,
  SyncV2UndoApplyResult,
  SyncV2UndoDetail,
  SyncV2UndoDiff,
  SyncV2UndoTxSummary,
} from '../../sync/v2/view-types.ts';
export type {
  SyncV2ConflictBatchChoice,
  SyncV2ConflictBatchItem,
  SyncV2ConflictBatchResult,
  SyncV2ConflictResolutionChoice,
  SyncV2ConflictResolveResult,
  SyncV2ConflictSummary,
  SyncV2LedgerSpaceStats,
  SyncV2RestoreBatchResult,
  SyncV2RestoreCopy,
  SyncV2RestoreCopyApplyResult,
  SyncV2SpaceCleanupApplyResult,
  SyncV2SpaceCleanupPreview,
  SyncV2UndoApplyResult,
  SyncV2UndoDetail,
  SyncV2UndoDiff,
  SyncV2UndoTxSummary,
};
import type { SyncV2TaskAction } from '../../ui/sync-v2/task-actions.ts';
import type { ExportPreviewResponse } from '../api.ts';
import type { UiT } from '../../ui/i18n.ts';
import { repoCreateBody } from '../../ui/sync-repository-picker.ts';
import type { SyncLedgerWipeApplyResult, SyncLedgerWipePreview } from '../../ui/environment/space-delete-view.ts';

/** 同步端点常量：**唯一来源** = `common/routes.ts`（W4 单点化），此处重导出保持既有导入面。 */
export { SYNC_API };

/** DSH credentials 中的同步 token 引用名（Host 半同值；仅供提示文案使用，值由 Host 读写） */
export const SYNC_CREDENTIAL_REF = 'DSH_CONFIG_MANAGER_SYNC_TOKEN';

/** WebDAV 通道密码在 DSH credentials 中的引用名（Host 半同值；仅供提示文案使用，值由 Host 读写） */
export const SYNC_WEBDAV_CREDENTIAL_REF = 'DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD';

/**
 * 远程同步通道类型：git（默认）或 webdav。
 * **唯一来源** = 宿主 src/sync/sync-config.ts 的 SYNC_CHANNELS（此处仅 type-only 别名：
 * 客户端 bundle 必须自包含，type-only 引用会被完全擦除，不会把宿主的 node:fs 带进浏览器产物）。
 */
export type SyncTransportType = HostSyncTransportType;

/**
 * 推送预览的**客户端视图**：`remoteSnapshotCount` 允许缺省。
 *
 * 引擎在「同步状态读不出」时返回结构化失败，并**故意**用
 * `Reflect.deleteProperty(preview, 'remoteSnapshotCount')` 删掉这个键
 * （`src/sync/push-skip.ts` 的 previewPush 失败分支）—— 那一刻它无法知道远端有几份快照。
 * 宿主侧 `SyncPushPreview` 仍声明必填 `number`（引擎契约不动），所以诚实性只在消费端表达：
 * `undefined` = **未知**，`0` = 确知为空（首次推送），正数 = 确知有几份。
 * 缺键绝不能被读成 0 —— 否则「未知」又被渲染成「远端暂无快照：本次将创建首个同步基线」。
 *
 * 计划 §11.3 的沿用 / 窄化两个字段不在这里复制声明，而是随引擎 `extends` 原样带过来（口径只有一份）：
 *  - `sections[i].preserved?: boolean`（`SyncPushPreviewSection extends PreservedFlagField`）：
 *    该行不是本轮导出的字节，而是沿用远端最新快照的原样副本 ⇒ 无本轮体积、且不算本轮改动；
 *  - `droppedRemoteSections?: SectionId[]`（`extends DroppedRemoteSectionsField`）：显式窄化把这些
 *    分区挤出了本轮载荷 ⇒ 它们这次不会出现在远端**最新**快照里（历史快照仍在）。
 */
export type SyncPushPreviewView = Omit<SyncPushPreview, 'remoteSnapshotCount' | 'sections'> & {
  remoteSnapshotCount?: number;
  conflictCount?: number;
  sections: SyncPushPreviewSectionView[];
};

/**
 * 预览分区行（镜像 `SyncPushPreview['sections'][number]`，计划 §11.3 的两个字段随引擎 `extends` 而来）：
 *  - `preserved?: boolean`：这一行不是本轮导出的字节，而是**沿用远端最新快照的原样副本**
 *    ⇒ 没有本轮体积可报，也不许被渲染成本轮改动（`changed` 恒 false）；
 *  - 其余（`section` / `count` / `changed` / `sizeBytes`）与引擎逐字一致。
 */
export type SyncPushPreviewSectionView = SyncPushPreview['sections'][number];

// 推送/拉取报告：客户端内部统一从本文件取（run-store 换 import 源即可，不新增 import 行）。
export type { SyncPullReport, SyncPushReport };

/** GET /sync/status 响应：配置/凭据/上次同步的只读事实（无任何 secret 值） */
/**
 * 工作副本锁的占用者（`GET /sync/status` 的只读字段，宿主 #W220 提供）。
 *
 * 为什么值得单独成类型：这一支在界面上的形状是**状态**（「正在同步 / 已排队」），不是错误 ——
 * 用户不需要「重试」按钮，只需要知道有人在用、用完会自己恢复。
 * `pid` 只作排障线索，**不进文案**（文案只吃 `profile` 与秒数，见 `describeWorkdirBusy`）。
 */
export interface WorkdirLockInfo {
  pid: number;
  profile: string;
  op: string;
  startedAtMs: number;
  waitedMs: number;
}

/** 工作副本「忙」的三档文案键（互不相同：holding = 正在跑，waiting = 已排队，unknown = 只知道在忙）。 */
export type SyncBusyKey = 'sync.busy.holding' | 'sync.busy.waiting' | 'sync.busy.unknown';

/**
 * 文案参数：**只允许** `profile` 与 `seconds`。
 *
 * 纪律：`pid` / `op` / `startedAtMs` 是排障字段，不进用户可见文本（把 pid 抄进文案既无意义又泄露进程号）；
 * 需要看它们时看日志。
 */
export interface SyncBusyParams {
  profile?: string;
  seconds?: string;
}

export interface SyncBusyDescription {
  key: SyncBusyKey;
  params: SyncBusyParams;
}

/**
 * 工作副本锁 → 「忙」的文案键与参数（纯函数，不读时钟、不碰 DOM）。
 *
 * - `waitedMs === 0` → `holding`：本轮正持有锁（另一实例正在写，或上一轮还没结束）；
 * - `waitedMs > 0` → `waiting`：已经在排队等锁，把等待秒数说清楚（用户据此判断要不要等）；
 * - `null` / 缺省 → `unknown`：旧宿主不返回锁信息时只说「同步进行中」，**不猜**「持有 / 排队」。
 *
 * `profile` 缺空时用 `—` 占位（与 `formatSyncStatusTimestamp` 的缺省占位一致），避免界面露出 `{profile}`。
 */
export function describeWorkdirBusy(lock: WorkdirLockInfo | null | undefined): SyncBusyDescription {
  if (lock === null || lock === undefined || typeof lock !== 'object') {
    return { key: 'sync.busy.unknown', params: {} };
  }
  const rawProfile = typeof lock.profile === 'string' ? lock.profile.trim() : '';
  const profile = rawProfile === '' ? '—' : rawProfile;
  const rawWaited = typeof lock.waitedMs === 'number' && Number.isFinite(lock.waitedMs) ? lock.waitedMs : 0;
  if (rawWaited <= 0) return { key: 'sync.busy.holding', params: { profile } };
  // 0.4s 显示成「0s」会让用户以为没在等；向上取整到至少 1 秒
  const seconds = String(Math.max(1, Math.round(rawWaited / 1000)));
  return { key: 'sync.busy.waiting', params: { profile, seconds } };
}

/**
 * 状态响应 → 「忙」的描述；`null` = 没人在占用（也包含旧宿主不返回该字段）。
 *
 * 接线用：`SyncActivityBar` / `use-sync-progress` 用它区分「忙（状态）」与「失败（错误）」，
 * 于是工作副本忙不再走错误横幅 + 重试按钮。
 */
export function workdirBusyFromStatus(
  status: Pick<SyncStatusResponse, 'workdirLock'> | null | undefined,
): SyncBusyDescription | null {
  if (status === null || status === undefined) return null;
  const lock = status.workdirLock ?? null;
  return lock === null ? null : describeWorkdirBusy(lock);
}

/**
 * 这次同步落在哪个作用域（`GET /sync/status` 的只读字段，宿主 #W224 提供）。
 *
 * 为什么客户端要显示它：两个不同 profile 若都兜底到同一个 `<home>/sync`，用户会以为「分档了」——
 * 实际两条通道写的是同一份数据。把 profile 与 syncDir 摊开，才不会误判。
 */
export interface SyncScopeInfo {
  profile: string;
  syncDir: string;
  /**
   * 档案名的**来源**（宿主 #W224 提供；旧宿主不返回 → undefined）。
   *
   * - `config` / `profileContext` / `env` = 宿主真的拿到了档案名（谁给的）；
   * - `default` = **谁都没提供**，宿主兜底成默认档案 `web`。
   *
   * 客户端拿不到来源时就只能猜路径 —— 那正是本字段存在的理由（见 `describeSyncScope`）。
   */
  source?: 'config' | 'profileContext' | 'env' | 'default';
}

/** 作用域行两档（有 scope / 宿主没给）。 */
export type SyncScopeKey = 'sync.scope.current' | 'sync.scope.unknown';

export interface SyncScopeDescription {
  key: SyncScopeKey;
  /** 文案参数：**只允许 profile**（syncDir 是路径，可能含用户名，不拼进文案）。 */
  params: { profile?: string };
  /**
   * 是否要额外给一句「用的是默认档案」的提示。
   *
   * 判据（**只认来源**）：`source === 'default'` —— 宿主明确说「谁都没提供档案名，兜底 web」。
   *
   * 为什么不再猜路径（SYNC-DIAG-07）：旧判据是「`profile === 'web'` 且 `syncDir` 以 `sync` 结尾」，
   * 它把两种相反的情况混成一类 —— 宿主**确实**提供了 `web`（`source: 'config'`）而目录叫
   * `<home>/my-sync` 时也会弹「宿主没有提供档案名」，纯属误报。客户端没有来源就不可能判准，
   * 所以现在：**source 缺失一律保守为 false**（宁可少说一句，不可误报），也不设「不确定」第三档。
   */
  fallbackHint: boolean;
}

/**
 * 作用域 → 文案键与参数（纯函数）。
 *
 * - 有 scope → `sync.scope.current` + profile 原文；
 * - `null` / 缺省 / 脏值 → `sync.scope.unknown`（旧宿主不返回该字段时**不猜**档案名）；
 * - `fallbackHint` 只看 `source === 'default'`（来源判定，不猜路径；缺失即 false）。
 */
export function describeSyncScope(scope: SyncScopeInfo | null | undefined): SyncScopeDescription {
  if (scope === null || scope === undefined || typeof scope !== 'object') {
    return { key: 'sync.scope.unknown', params: {}, fallbackHint: false };
  }
  const rawProfile = typeof scope.profile === 'string' ? scope.profile.trim() : '';
  const profile = rawProfile === '' ? '—' : rawProfile;
  // 只认来源：`default` = 宿主明确兜底；source 缺失（旧宿主）保守为 false，不拿路径猜。
  const fallbackHint = scope.source === 'default';
  return { key: 'sync.scope.current', params: { profile }, fallbackHint };
}

/**
 * 同步页顶部「状态行」的一条（忙 / 作用域 / 兜底提示）。
 *
 * 为什么要一个纯函数产出**行列表**：这两类信息都是「状态」而不是错误，界面要做到
 * 「有就说、没有就一行都不占」。把「哪几行该出现」放在纯函数里，渲染层只负责画，
 * 于是这几条判定可以在 node:test 里逐条断言，不用起浏览器。
 */
export interface SyncStatusNotice {
  /** 稳定标识（渲染层写成 `data-sync-notice`，测试与排障都按它定位，不靠中文全文）。 */
  readonly id: 'busy' | 'busyHint' | 'scopeFallback';
  /** 级别：忙与兜底提示都是 warn（提醒）。 */
  readonly severity: 'warn' | 'info';
  readonly key: SyncKey;
  readonly params: Record<string, string>;
}

/** 非空字符串才算「有值」（空白串按缺失处理）。 */
function nonEmptyText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * `GET /sync/status` → 顶部状态行列表（纯函数，无 React、不读时钟）。
 *
 * 2026-12-13 用户真机反馈后的两条修正（SYNC-UI-02）：
 * - **常驻的「当前同步作用域」那行删掉**：它是状态噪音，用户不需要；`sync.scope.current/unknown`
 *   两个键仍留在字典里（别的界面可能用），但这里不再产出 `scope` notice。
 * - **只有「另一个实例」才警示**：占用者就是当前档案自己（同 profile 多窗口 / 上一轮没结束）属于
 *   正常等待，不该弹横幅。判据 = `workdirLock.profile` 与 `status.scope.profile` **都存在且不等**。
 *   任一方缺失（旧宿主没返回 scope / 锁信息里档案名为空）→ 无法证明是「另一个实例」→ **不产出**
 *   （宁可不说，也不误报）。
 *
 * `options.workdirBusy`（某次请求以 busy 错误码失败时的降级标记）没有锁信息、比不出档案，
 * 因此只在「当前档案名已知」时才说一句中性的「工作副本正在同步中」；按钮等待态由
 * `workdirWaitActive()` 另行提供，避免静默。
 */
export function syncStatusNotices(
  status: Pick<SyncStatusResponse, 'workdirLock' | 'scope'> | null | undefined,
  options: { readonly workdirBusy?: boolean } = {},
): SyncStatusNotice[] {
  // `status` 没到时连当前档案名都没有：不提前占位，也不在不知道时瞎说
  if (status === null || status === undefined) return [];
  const notices: SyncStatusNotice[] = [];
  const lock = status.workdirLock ?? null;
  const selfProfile = nonEmptyText(status.scope?.profile);
  const lockProfile = lock === null ? null : nonEmptyText(lock.profile);
  const anotherInstance = lock !== null && lockProfile !== null && selfProfile !== null && lockProfile !== selfProfile;
  const errorBusy = options.workdirBusy === true && selfProfile !== null;
  const busyDescription = anotherInstance ? describeWorkdirBusy(lock) : errorBusy ? describeWorkdirBusy(null) : null;
  if (busyDescription !== null) {
    notices.push({ id: 'busy', severity: 'warn', key: busyDescription.key, params: { ...busyDescription.params } });
    notices.push({ id: 'busyHint', severity: 'warn', key: 'sync.busy.hint', params: {} });
  }
  const scope = describeSyncScope(status.scope ?? null);
  if (scope.fallbackHint) {
    notices.push({ id: 'scopeFallback', severity: 'warn', key: 'sync.scope.fallbackHint', params: {} });
  }
  return notices;
}

/**
 * 是否该把写动作按钮置成「排队等占用」态（SYNC-UI-02 C）。
 *
 * 与 `syncStatusNotices` 的分工：横幅只在**跨档案**时出现（噪声控制），但按钮必须诚实 ——
 * 只要工作副本被任何一方锁着（含本档案自己的另一窗口 / 错误码降级），现在点下去都会失败，
 * 所以按钮进入等待态（disabled + `aria-busy` + 「同步中…（等占用结束）」）。
 */
export function workdirWaitActive(
  status: Pick<SyncStatusResponse, 'workdirLock'> | null | undefined,
  options: { readonly workdirBusy?: boolean } = {},
): boolean {
  if (options.workdirBusy === true) return true;
  return (status?.workdirLock ?? null) !== null;
}

/**
 * issue #178：把「连续未落地轮数」还原成判定层直接吃的逐轮观测。
 *
 * 映射只有一条规则（多说一条就是第二套口径）：**轮数 c 的分区出现在最后 c 轮里**。于是最近一轮
 * 恒含全部计数分区，往前每退一轮少一批 —— 判定层的「尾部连续段」数的正是这个。
 * 阈值不在这里复制：过期与否仍由 `evaluateBaselineStaleness` 判。
 *
 * 一律返回 `undefined`（= 未知）的情形：计数表缺席 / 空表 / 全是坏值。**不返回 `[]`** ——
 * 空数组在判定层是「没有历史」，但调用方容易顺手当「干净」，那就又变成谎报「新鲜」。
 *
 * 只信 `unlandedSections` 里仍在场的 id：轮数表比集合旧的每一对都是崩溃窗口的残留，拿它数
 * 只会虚增轮数。宁可少报「说不准」，也不虚报「基线过期」（后者会让用户去查一个不存在的故障）。
 */
export function unlandedRoundsOf(
  counts: Record<string, number> | null | undefined,
  sections: readonly SectionId[] | null | undefined,
): { unlandedSections: SectionId[] }[] | undefined {
  if (counts === null || counts === undefined || typeof counts !== 'object') return undefined;
  const live = new Set<string>(sections ?? []);
  const valid: [SectionId, number][] = [];
  for (const [id, rounds] of Object.entries(counts)) {
    if (!live.has(id)) continue;
    if (typeof rounds !== 'number' || !Number.isInteger(rounds) || rounds < 1) continue;
    valid.push([id as SectionId, rounds]);
  }
  if (valid.length === 0) return undefined;
  const max = Math.max(...valid.map(([, rounds]) => rounds));
  const out: { unlandedSections: SectionId[] }[] = [];
  // 从最旧的一轮（还剩 max 轮）到最近一轮（还剩 1 轮）：升序 = 判定层要求的「按时间升序」
  for (let remaining = max; remaining >= 1; remaining--) {
    out.push({
      unlandedSections: valid
        .filter(([, rounds]) => rounds >= remaining)
        .map(([id]) => id)
        .sort() as SectionId[],
    });
  }
  return out;
}

/**
 * `/sync/status` 的 `configIssues[]` 条目（与宿主 `SyncConfigIssue` 同形，type-only 本地镜像）。
 *
 * `message` 可能包含被安全校验拒绝的原始地址/路径（宿主既有行为），**界面只把该数组当作启用信号，
 * 不得渲染 message**；行内容一律来自 `GET /sync/v2/namespace` 的 `mode:'error'` 视图。
 */
export interface SyncConfigIssueView {
  readonly code: string
  readonly channel: string
  readonly message: string
}

export interface SyncStatusResponse {
  ok: boolean;
  /**
   * 方案 A：是否存在同步基线（本地祖先指针；宿主只回布尔，绝不回快照 id）。
   * **缺省 undefined = 未知 → 一律按「无基准」处理**，走老导入确认路径（fail-safe）。
   */
  hasBaseline?: boolean;
  /** 是否已保存过仓库/通道配置（sync-config.json；任一通道配置过即为 true） */
  configured: boolean;
  /**
   * 已落盘但被读取侧安全校验丢弃/无法读取的通道配置成因（宿主字段恒在；旧宿主缺省）。
   * 单通道被拒时 `configured` 会是 false，但这里非空 —— 数据位置卡仍需启用并呈现 namespace 的
   * `config-invalid` 错误行，不能静默当成「未配置」。
   */
  configIssues?: readonly SyncConfigIssueView[];
  /** git 通道：已配置的仓库地址（不含 token，可回显；与当前通道无关，配置过即返回） */
  repoUrl?: string;
  /** git 通道：仓库内子目录前缀（'' / 缺省 = 仓库根；issue 131，供表单回填） */
  subdir?: string;
  /** git 通道：已配置的仓库分支（缺省/空 = 自动使用远端默认分支） */
  branch?: string;
  /** git 通道：DSH credentials 中是否已存在 token（describe 只报状态，值永不返回） */
  credentialConfigured: boolean;
  credentialWritable: boolean;
  /** webdav 通道：配置状态（url 可回显，username 非敏感；password 值永不返回；
   *  与当前通道无关，配置过即返回，供 git ↔ webdav 切换时回填表单） */
  webdav?: WebDavStatusResponse;
  /**
   * 云端点通道 s3 的非密配置视图（**只有 secretStored 布尔，绝无 AccessKey Secret 值**）。
   * 配置过即返回（与当前活动通道无关），供表单在各通道间切换时回填。
   */
  s3?: CloudS3ChannelView;
  /** 云端点通道 gist 的非密配置视图（**只有 secretStored 布尔，绝无 token 值**）。 */
  gist?: CloudGistChannelView;
  /** 已保存的云端点 provider 清单（只有名字；切换 provider 时回填用） */
  cloudSavedProviders?: string[];
  /** sync-state.lastSyncAt；'' = 从未同步 */
  lastSyncAt?: string;
  /** sync-state.sections 条目数 */
  sectionCount: number;
  transport?: { type: string; ref: string };
  /** 当前 sync-state 记录的上次同步传输通道（与 host GET /sync/status 对齐） */
  lastTransport?: { type: string; ref: string };
  /** 上次选择的同步通道（磁盘 ui-prefs.json；UI 回填优先于此，localStorage 仅兜底） */
  lastSyncChannel?: SyncTransportType;
  /** 可同步分区目录（「高级/自定义导出」勾选列表；host adapters 唯一事实源，只含 portable） */
  syncSections?: SyncSectionInfo[];
  /** 当前分区选择（当前激活通道；UI 回填用，自动同步与手动 push 共用） */
  syncSelection?: SyncSelectionPayload;
  /** 全部通道的分区选择（git/webdav 各自独立；UI 按当前 tab 取对应通道） */
  syncSelectionByChannel?: Record<SyncTransportType, SyncSelectionPayload>;
  /** 全部通道的「同步密码是否已保存」状态（只回布尔，密码值永不回传浏览器） */
  syncCredentialsByChannel?: Record<SyncTransportType, SyncPasswordState>;
  /** 自动同步当前状态（当前激活通道；供 UI 顶部开关回填；§3.9） */
  autosync?: AutosyncStatusResponse;
  /** 全部通道的自动同步状态（git/webdav 各自独立；UI 按当前 tab 取对应通道） */
  autosyncByChannel?: Record<SyncTransportType, AutosyncStatusResponse>;
  /**
   * P2（2026-11-14 真机事故）：等人裁决的冲突分区。
   * 自动同步撞上「远端已推进 + 分区冲突」时，宿主把冲突分区落进 sync-state.pendingMerge；
   * 有值 = 同步并没有坏，只是有人在等你确认那几个分区（首页「待裁决」行据此跳同步页）。
   * **永不携带远端快照 id**（与 hasBaseline 同一纪律）；since = 这件事第一次挂住的时刻。
   */
  pendingMerge?: { sections: string[]; since: string };
  /**
   * issue #79：git 工作副本与配置地址的关系（host 只读自检）。
   *  - `{ facts }` = 自检成功（origin 是否已跟随 repoUrl）
   *  - `{ error }` = 自检读不出来（git 不可用 / 工作副本异常）——**如实回传**，不伪装成「不存在」
   */
  workDir?: { facts: SyncWorkDirFacts } | { error: string };
  /**
   * 工作副本锁的占用者（只读；#W220 起宿主在自检撞上锁时回这个字段，而不是把「忙」混成 `error`）。
   *
   * **缺省 / null 一律按「没有锁在挡着」处理**：旧宿主不返回该字段时不得误报「忙」，
   * 界面据此把「忙」渲染成状态（`describeWorkdirBusy`），而不是错误横幅 + 重试按钮。
   */
  workdirLock?: WorkdirLockInfo | null;
  /**
   * 本次同步的作用域（只读；#W224 起宿主回 `{ profile, syncDir }`）。
   *
   * **缺省 / null 一律按「宿主未返回」处理**：旧宿主不返回该字段时界面说「作用域未知」，
   * 不得把空档案名说成某个具体 profile。`fallbackHint` 见 `describeSyncScope`。
   */
  scope?: SyncScopeInfo | null;
}

/** git 工作副本自检事实（与宿主 GitWorkDirFacts 同形；无任何敏感值）。 */
export interface SyncWorkDirFacts {
  /** 工作副本路径 */
  path: string;
  /** `.git` 是否存在 */
  exists: boolean;
  /** 当前 origin（读不出 → null） */
  origin: string | null;
  /** 单独配置的 push URL（未单独配置 → null） */
  pushUrl: string | null;
  /** fetch / push 地址是否都已跟随 repoUrl */
  match: boolean;
  /** 未上行的本地提交数（仅 detail 自检时给出，否则 null） */
  ahead: number | null;
  /** 工作树是否有未提交改动（仅 detail 自检时给出，否则 null） */
  dirty: boolean | null;
  /** 远端分支上的快照数（仅 detail 自检时给出，否则 null；issue #104 建议 3） */
  remoteSnapshots: number | null;
  /**
   * 未上行的本地提交清单（F-2，2026-12-11；最多 5 条）：
   *  - `ahead > 0` 且读得到 → 数组（可能被截断，差额由 `ahead - length` 得）；
   *  - `ahead === 0` → `[]`（确知为空）；
   *  - 读不出 / 非 detail 自检 → null（**不是**「没有」）。
   */
  commits: { sha: string; subject: string }[] | null;
}

/** 同步密码的保存状态（只回布尔；密码值永不回传浏览器）。 */
export interface SyncPasswordState {
  /** 加密备份密码是否已保存到本机凭据库（DSH credentials） */
  encryptPasswordConfigured: boolean;
  /** 解密密码是否已保存到本机凭据库 */
  decryptPasswordConfigured: boolean;
}

/** 同步分区选择（POST /sync/selection 请求体 + status.syncSelection 响应；持久化于 Host）。
 *  git/webdav 通道各自独立（transport 缺省 git）。 */
export interface SyncSelectionPayload {
  /** 目标通道（git/webdav 各自独立的模式与勾选；缺省 git） */
  transport?: SyncTransportType;
  mode: 'default' | 'advanced';
  /** 高级模式勾选分区；default 模式可为空数组 */
  sections: SectionId[];
  /** sessions（历史会话）分区同步「最新 N 个会话」上限；缺省 5 */
  sessionsLimit?: number;
  /**
   * 显式点名的会话单元 id（非空时优先于 sessionsLimit；空数组 = 回到「最新 N 个」模式）。
   * 与导出选择器的单元 id 同一命名空间（sessions:<projectKey>/<sessionId>）。
   */
  sessionsInclude?: string[];
  /** pluginData 区域白名单（`pluginData:<relPath>`；undefined = 未播种；[] = 不带任何区域） */
  pluginDataInclude?: string[];
  /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；undefined = 未播种；[] = 不带任何区域） */
  pluginAssetsInclude?: string[];
  customDataInclude?: string[];
  /** 手动推送默认加密快照（开关持久化；密码存 DSH credentials，见下） */
  encrypt?: boolean;
  /** 手动推送默认导出真实凭据值（必须同时 encrypt） */
  includeSecrets?: boolean;
  /**
   * 加密备份密码（可选）：非空 → 写入本机凭据库（DSH credentials）后长期复用。
   * 只走请求体内存传输，绝不写入同步文件 / 日志 / 响应。
   */
  encryptPassword?: string;
  /** 解密密码（可选）：非空 → 写入本机凭据库，拉取加密快照时自动使用 */
  decryptPassword?: string;
  /** 主动删除已保存的加密密码（用户取消勾选「加密备份」时） */
  clearEncryptPassword?: boolean;
  /** 主动删除已保存的解密密码（用户点「删除已保存密码」时） */
  clearDecryptPassword?: boolean;
  /** 响应/状态回填：密码是否已保存在本机凭据库（只回布尔，绝不回值） */
  encryptPasswordConfigured?: boolean;
  decryptPasswordConfigured?: boolean;
  /**
   * 响应回显（ADV-4，2026-11）：两个插件开关**实际落盘**的取值，与请求同名同义。
   * `POST /sync/selection` 只接受 boolean，非 boolean 一律 400（`invalid-install-plugins` /
   * `invalid-delete-plugins`）；缺字段按各自缺省（`installPlugins` 开、`deletePlugins` 关）。
   * 旧宿主不返回本字段 → undefined（界面按同一套缺省渲染）。
   */
  installPlugins?: boolean;
  deletePlugins?: boolean;
}

/** webdav 通道状态字段（无任何 secret 值；password 只报 passwordConfigured 布尔） */
export interface WebDavStatusResponse {
  /** 上次使用的服务器地址（可回显；不含 userinfo） */
  url?: string;
  /** 上次使用的用户名（非敏感，可回显；供表单回填） */
  username?: string;
  /** 是否已填过用户名（布尔；便于 UI 提示徽章） */
  usernameConfigured: boolean;
  /** DSH credentials 中是否已存在密码（值永不返回） */
  passwordConfigured: boolean;
}

/** POST /sync/config 响应：保存成功后的轻量凭据状态（无 secret 值；UI 直接合并刷新徽章）。 */
export interface SyncConfigSaveResponse {
  ok: boolean;
  configured: boolean;
  transport: SyncTransportType;
  /** git 通道：token 是否已配置（值永不返回） */
  credentialConfigured: boolean;
  /** webdav 通道：username/password 是否已配置（值永不返回；git 通道为 undefined） */
  webdav?: {
    usernameConfigured: boolean;
    passwordConfigured: boolean;
  };
  /** 云端点通道保存后的非密视图（只带 secretStored 布尔，绝无密钥值） */
  s3?: CloudS3ChannelView;
  gist?: CloudGistChannelView;
}

/** POST /sync/config 且 clear:true 的响应：断开一条通道配置后的轻量事实（无任何 secret 值）。 */
export interface SyncChannelClearResponse {
  ok: boolean;
  /** 被断开的通道 */
  cleared: SyncTransportType;
  /** 该通道之前是否有配置（false = 本来就没配；幂等成功，不算失败） */
  removed: boolean;
  /** 断开后是否**还有**别的通道配置（false = 已无任何通道，页面应显示「未配置」） */
  configured: boolean;
  /** 断开后的活动通道（被删的是活动通道时已自动切到剩下的那条） */
  transport: SyncTransportType;
}

/** 可同步分区条目（status.syncSections 项）。只含 portable —— 与 SyncEngine 同步通道一致。 */
export interface SyncSectionInfo {
  id: SectionId;
  /** 展示名（host adapter displayName） */
  displayName: string;
  portability: 'portable' | 'deviceSpecific' | 'platformSpecific';
  defaultIncluded: boolean;
  /**
   * 风险等级（host 注册表派生）。可选：旧宿主不返回该字段 ⇒ undefined，
   * 读取侧必须 `?? 'high'` 或先判存在，绝不按 low 处理。
   */
  riskTier?: SectionRiskTier;
  /**
   * 能否出现在「自动应用分区」候选面（host 判定：非 manual-only 且非 high）。
   * 可选：旧宿主不返回 ⇒ undefined，读取侧用 `=== true` 收窄（缺字段 = 不候选）。
   */
  autoSyncEligible?: boolean;
}

/** push 请求体（token 可选：非空则 Host 先写入 DSH credentials 再使用）。
 *  扁平形状与 Host parseSyncBody 一致：git 携带 repoUrl/token；
 *  webdav 携带 url/username/password（顶层，不嵌套 webdav 对象）。
 *  git 可执行文件固定使用系统 PATH 中的 git，不再接受自定义路径。
 *  sections 可选（高级/自定义导出模式）：只推送勾选分区；缺省 = 默认模式全部推荐分区。
 *  encrypt/encryptPassword/includeSecrets：加密快照（含可选密钥导出；密码仅内存传输，绝不落盘）。 */
export interface SyncPushPayload {
  /** 通道类型；缺省 'git' */
  transport?: SyncTransportType;
  repoUrl?: string;
  /** git 通道：仓库分支（保存配置时携带；空串不落字段 = 自动） */
  branch?: string;
  token?: string;
  /** webdav 通道字段（transport='webdav' 时使用；扁平顶层） */
  url?: string;
  username?: string;
  password?: string;
  /** 仅同步指定分区（缺省 = 全部 portable 推荐分区；即「默认/快速导出」vs「自定义导出」） */
  sections?: SectionId[];
  /** pluginData 区域白名单（与 sync-selection.json 同形，仅勾选 pluginData 时携带） */
  pluginDataInclude?: string[];
  /** pluginAssets 区域白名单（与 sync-selection.json 同形，仅勾选 pluginAssets 时携带） */
  pluginAssetsInclude?: string[];
  customDataInclude?: string[];
  /**
   * sessions（历史会话）分区选项。**只有显式提供它**，sessions 才被允许进入同步通道；
   * limit = 只带「最新 N 个会话」（缺省 5；0 = 不带）。未提供 → 会话分区按普通
   * 非 portable 分区跳过并告警（安全默认：内容敏感的会话绝不悄悄随同步上行）。
   *
   * include（显式点名的会话单元 id，形如 sessions:<projectKey>/<sessionId>）非空时
   * **优先于 limit** —— 用户点名的对话必须赢（宿主侧见 SyncEngineOptions 的说明）。
   */
  sessions?: { limit?: number; include?: string[] };
  /** 加密快照（sections 载荷整体加密；开启时必须提供 encryptPassword） */
  encrypt?: boolean;
  /** 加密密码（仅本次请求体内存传输，Host 绝不落盘/落日志；encrypt=true 时必填） */
  encryptPassword?: string;
  /** 导出真实凭据值（必须同时 encrypt=true，否则 Host 拒绝：密钥绝不明文进同步通道） */
  includeSecrets?: boolean;
  /**
   * issue #140：强制推送 —— 内容与远端最新快照一致时**也**新建快照。
   * 缺省 false = 内容没变就跳过（不 upload、不建目录，报告 skipped:'unchanged'）。
   */
  force?: boolean;
  /* ---------------- 云端点通道（s3 / gist）字段：与宿主 parseSyncBody 的扁平形状一致 ---------------- */
  /** s3：具体兼容商（s3 / oss / cos / minio / kodo） */
  provider?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  /** 对象键前缀（缺省 = 根前缀） */
  prefix?: string;
  /** AccessKey ID（标识符，可回显；不是密钥） */
  accessKeyId?: string;
  /** path-style 寻址（缺省跟随兼容商变体） */
  pathStyle?: boolean;
  /** 显式覆盖签名方言（高级覆盖；宿主忽略非法值） */
  dialectId?: 'aws4' | 'oss4';
  /** gist：目标 gist id */
  gistId?: string;
  /** gist：GitHub API 根（缺省 https://api.github.com） */
  apiBaseUrl?: string;
  /** gist：文件名前缀（缺省 dsh-sync） */
  filePrefix?: string;
  /**
   * 云端点密钥（s3 的 AccessKey Secret / gist 的 token）：**只写**。
   * 仅请求体内存传输；宿主写入 DSH credentials 槽位（cloudSecretRef）后即丢弃。
   * 响应、配置文件与日志里永远只有 `secretStored` 布尔。
   */
  secret?: string;
}

/** pull 请求体（strategy 缺省 merge：冲突保留待决策；snapshotId 缺省 = 最新；
 *  decryptPassword 可选：拉取加密快照时提供，仅内存传输）。 */
export interface SyncPullPayload extends SyncPushPayload {
  strategy?: 'merge' | 'replace' | 'skipExisting';
  snapshotId?: string;
  /** 解密密码（拉取/一键同步遇到加密快照时提供；仅内存传输，绝不落盘） */
  decryptPassword?: string;
}

/* ---------------------------------------------------------------- 连通性自检（cloud-sync 借鉴项 ②） */

/**
 * POST /sync/probe 结果。
 *
 * **失败也是正常返回**（HTTP 200 + \`ok:false\`）：测试连接是**预期会失败**的诊断动作，
 * 用 5xx 表达会被界面当成基础设施崩溃。\`message\` / \`hint\` 由通道层本地化并脱敏后原样带回。
 */
export interface SyncProbeSuccess {
  ok: true
  transport: string
  /** 结论（可直接展示的成功文案） */
  message: string
  /** 附加提醒（例如「该 S3 兼容端点应把 region 填成 xxx」），有值时界面按 warn 级展示 */
  hint?: string
  /** 远端已有快照数（取得时回传） */
  snapshotCount?: number
  /** 自检过程中**自动创建**的远端目录（webdav 幂等 MKCOL；界面须逐条说明，绝不静默写远端） */
  createdCollections?: string[]
}

/** 自检失败（诊断动作的预期结果，不是异常） */
export interface SyncProbeFailure {
  ok: false
  error: string
  /**
   * **能力边界标记**：该通道不提供连通性自检（传输层未实现 probe）。
   *
   * 与故障**严格区分**：true = 这个通道没有这项能力（中性提示，同步功能不受影响）；
   * 缺省/undefined = 真的没连通（按故障展示）。界面据此选 info 而不是「操作失败」。
   */
  unsupported?: boolean
}

export type SyncProbeResult = SyncProbeSuccess | SyncProbeFailure

/* ---------------------------------------------------------------- 一键同步（方案 A） */

/** GET /sync/snapshots-list 响应：远端历史快照列表（按 createdAt 倒序）。 */
export interface SyncSnapshotsListResponse {
  ok: boolean;
  /** 按 createdAt 倒序（最新在前） */
  snapshots: SyncSnapshotLite[];
  /** 当前本地祖先指针（sync-state.lastSnapshotId），用于高亮当前基线 */
  currentSnapshotId?: string;
  /**
   * 远端**存在但读不出来**的快照（issue #59）。
   *
   * 为什么必须回传：列表跳过坏文件是必要防御，但静默跳过会让「推送成功 + 列表为空」
   * 变成自相矛盾且无从自查的状态。有值即代表「远端列表不完整」，界面须如实告知。
   */
  unreadable?: { file: string; reason: string }[];
}

/** 远端快照摘要（「选择历史快照」下拉项）。 */
export interface SyncSnapshotLite {
  id: string;
  createdAt: string;
  sectionCount: number;
  platform: string;
  dshVersion: string;
  /**
   * cloud-sync 借鉴项 ⑥：推送方设备身份（宿主从快照 manifest 读出）。
   * **旧快照没有这两个字段** —— 界面必须据此不显示设备行，绝不把 undefined 渲染成文案、
   * 也不显示空串占位。
   */
  deviceName?: string;
  /** 稳定设备 id（换主机名/改机器名都不变；用于认出「同一台设备」）。 */
  deviceId?: string;
}

/** POST /sync/sync 请求体（一键同步第一步：拉取 → 差异确认会话）。 */
export interface SyncStartPayload extends SyncPushPayload {
  /** 缺省 = 最新快照；传入则对该历史快照拉取 */
  snapshotId?: string;
  /**
   * 会话格式处置（T1）。**一键同步显式传 `guide`**：差异确认弹窗是本流程唯一的决策界面，
   * 而预览发生在它出现之前 —— 用缺省 abort 会让用户什么都看不到就被拒。真正的阻断语义
   * 由 apply-items 上同名字段承担（此刻已有决策界面），服务端两处都会校验。
   */
  sessionFormatDisposition?: SessionFormatDisposition;
}

/** POST /sync/sync 响应：差异确认会话（items 供 UI 逐项确认）。 */
export interface SyncStartResponse {
  ok: boolean;
  /** 差异确认会话 id：后续 apply-items / cancel 引用 */
  syncSessionId: string;
  /** 被拉取的远端快照 id */
  snapshotId: string;
  items: SyncConfirmItem[];
  /** 是否包含任何需人工决策项 */
  needsReview: boolean;
  compatibility: 'excellent' | 'good' | 'partial' | 'unsupported';
  message?: string;
  /**
   * 预览失败的**结构化原因**（issue #116）：`'remote-empty'` = 远端还没有任何快照 —— 首次同步的正常起点，
   * UI 据此引导「先推送」而不是报「同步失败」。没有 reason 的失败按 message 原样展示。
   */
  reason?: 'remote-empty';
}

/** 单条可确认的差异项（由 ImportPlan.item 投影 + 冲突详情）。 */
export interface SyncConfirmItem {
  itemId: string;
  adapter: SectionId;
  kind: PlanItemKind;
  description: string;
  /** 变更详情（如插件「当前 1.1 vs 导入 1.6」），与导入恢复向导展示一致 */
  detail?: string;
  severity: 'info' | 'warning' | 'error';
  /** 默认采纳方向；Conflict/MissingSecret 等人工项默认 false */
  defaultAdopt: boolean;
  /** 用户最终决策（缺省 = defaultAdopt） */
  adopt: boolean;
  /** 冲突项内联解决所需详情（仅 Conflict 项非空） */
  conflict?: SyncConflictDetail;
  /** 该项若采用将写入的目标摘要 */
  target?: { adapter: SectionId; ref: string };
}

/** 冲突项内联解决详情（来源 MergeConflict + 可读 diff）。 */
export interface SyncConflictDetail {
  path: string;
  kind: 'key' | 'file' | 'section';
  local?: unknown;
  remote?: unknown;
  ancestor?: unknown;
  diff?: string;
}

/** POST /sync/apply-items 请求体（一键同步第二步：按逐项决策执行导入）。 */
export interface ApplyItemsPayload {
  syncSessionId: string;
  /** 每项的最终采纳决策（未列出项视为 adopt=false） */
  adoptions: SyncItemAdoption[];
  /**
   * 会话格式处置（T1）。一键同步当前恒传 `guide`（确认页尚无三选一控件；服务端已按
   * `abort`/`skip`/`guide` 三态校验）。缺省（不传）由宿主按插件配置项 → abort 决定。
   */
  sessionFormatDisposition?: SessionFormatDisposition;
  /**
   * 任一项失败时是否整体回滚（需求 2；缺省 true = 旧宿主行为）。
   * false ⇒ 分区级部分落地：干净落地的分区照常上行，`applied` 只含它们、其余进 `unlandedSections`。
   */
  rollbackOnError?: boolean;
}

/** 单条采纳决策。 */
export interface SyncItemAdoption {
  itemId: string;
  adopt: boolean;
  /** 冲突项解决方案（仅当该项是 Conflict 且 adopt=true 时必须）。
   *  与导入恢复向导一致：keepLocal=保留当前 / useRemote=使用导入；跳过 = adopt=false。 */
  resolution?: 'useRemote' | 'keepLocal';
}

/**
 * `/sync/apply-items` 回传的「引擎跳过项」两形（ADV-3，2026-11）。
 *
 * - 旧宿主 = `string[]`（直接是 itemId）；
 * - 新宿主 = 与 `/sync/apply-merge` 的 `SkippedApplyItem` 同形的对象数组。
 *
 * 现实是：`applyMergePlan` 已回对象数组，`applyItems` 仍是历史字符串形（宿主侧统一留作后续 ——
 * `src/sync/sync-engine.ts` 正卡在体量棘轮上限）。客户端不赌形状，统一在
 * `src/client/sync/apply-skipped.ts` 的 `normalizeApplySkipped()` 归一。
 */
export type ApplySkippedWire =
  | string
  | {
      itemId: string;
      /** 展示串（如 `'plugin'`）；客户端归一不使用（展示 key 不在提示行里） */
      adapter?: string;
      /** 真正所属分区 id（如 `'plugins'`）；可缺 —— 缺了客户端**不补默认值** */
      sectionId?: string;
    };

/** POST /sync/apply-items 响应。 */
export interface ApplyItemsResponse {
  ok: boolean;
  applied: string[];
  /**
   * 引擎本轮没写入的项（含 no-op）。两形兼容见 `ApplySkippedWire`；
   * 旧宿主失败分支不回该字段 → 可选，缺省按「无跳过项」处理。
   */
  skipped?: ApplySkippedWire[];
  needsRestart: boolean;
  warnings: string[];
  /**
   * issue #176：本轮**保留**了哪些插件、为什么（应用结果里「保留的插件（N）」这一节吃它）。
   * 缺省 = 这一轮没跑插件判据（旧宿主同样不回该字段）⇒ 整节不出现，不渲染成「保留 0 个」。
   */
  pluginRemovalSkipped?: { name: string; reason: string; ancestorVersion?: string; localVersion?: string }[];
  /** issue #176：远端删了、本机改过版本 ⇒ 待人工确认的那些（与 kept 同源同轮） */
  pluginRemovalConflicts?: { name: string; ancestorVersion: string; localVersion: string }[];
  /** 应用前快照 id（UI 一键回滚用） */
  restoreId: string;
  /** 任一失败是否整体回滚 */
  rolledBack: boolean;
  /**
   * 需求 2：`rollbackOnError:false` 且本轮**真的写了又失败** —— `applied` 只含干净落地的分区，其余在
   * `unlandedSections` 里、本轮不推基线。缺省 undefined = 整体回滚语义（旧宿主 / 未关回滚）。
   */
  partial?: boolean;
  /** 未落地分区（只有 partial 时出现；与 `applied` 互补） */
  unlandedSections?: string[];
  failed: { itemId: string; message?: string }[];
  /**
   * 未生效项（issue #56）：`status='warning'` 的计划项 —— 非致命但确实没写进去
   * （典型：插件安装失败，而排在它后面的步骤因此不会执行）。
   * `ok` 不会因它变 false，所以界面必须单独拿这个字段把「部分成功」讲出来。
   * 旧宿主不返回 → undefined（按「无未生效项」处理，不误报）。
   */
  ineffective?: {
    itemId: string;
    adapter: string;
    message?: string;
    /** 失败类别（issue #154）：`'plugin-install'` / `'plugin-update'` / `'plugin-remove'`；缺省 = 适配器没给 */
    category?: string;
    /** 该项真正所属的分区 id（插件项恒为 `'plugins'`；`adapter` 只是展示字符串） */
    sectionId?: string;
  }[];
  /**
   * 「整体回滚是否完整」（诚实性，2026-10）。`rolledBack=true` 只说「触发了整体回滚」，
   * 不代表每一项都补偿成功（典型：原本已存在的凭据值 DSH 不可回读 → 无法自动恢复）。
   * 此时引擎把失败项并入 `warnings`，并置 `rollbackFull=false`；界面据此**不得**
   * 显示成「已整体回滚」，必须列出未恢复项。
   * 旧宿主不返回 → undefined（按旧的「已整体回滚」文案处理，不误报）。
   */
  rollbackFull?: boolean;
  result: unknown;
}

/** POST /sync/rollback 响应：一键回滚的诚实结果（full=false 时 failed 列出未回滚项）。 */
export interface SyncRollbackResponse {
  ok: boolean;
  /** 是否**每一项**都补偿成功（false = 部分回滚，配置可能停留在中间状态） */
  full: boolean;
  /**
   * 未回滚项（full=false 时非空）。`reason` = 为什么没能恢复；`manualHint` = 人工怎么补
   * （如「请重新补录该凭据」）。旧宿主不返回 → undefined（按「无未回滚项」处理）。
   */
  failed?: SyncRollbackFailedItem[];
  /** 同步历史写入失败（回滚本身已完成；仅提示） */
  historyWriteError?: string;
}

/** 单条未回滚项。 */
export interface SyncRollbackFailedItem {
  /** 形如 `<adapter>:<ref>` */
  item: string;
  reason: string;
  manualHint?: string;
}

/* ---------------------------------------------------------------- 远程合并裁决（T-ui-merge） */

/**
 * 合并冲突成因（对齐宿主 src/sync/merge.ts 的 MergeConflictReason）。
 * 未在本联合里的字符串照样可能从宿主回传 —— 界面侧一律经 merge-view.ts 的
 * mergeReasonKey() 映射，未知值按 both-modified 措辞，**绝不渲染裸枚举**。
 */
export type MergeConflictReason =
  | 'both-modified'
  | 'modify-delete'
  | 'delete-modify'
  | 'no-ancestor'
  | 'binary'
  | 'format'
  | 'array'
  | 'section';

/** 分区级合并决策（'conflict' = 双侧改动重叠，必须由用户裁决）。 */
export type MergeSectionDecision = 'useRemote' | 'keepLocal' | 'merge' | 'skip' | 'conflict';

/** 单条冲突的三列预览（已由宿主脱敏/序列化，界面负责截断）。 */
export interface MergePreviewConflict {
  /** 冲突位置：JSON 分区是 top-level key；FilesSection 是 relativePath。 */
  path: string;
  kind: 'key' | 'file';
  reason?: MergeConflictReason;
  localPreview: string;
  remotePreview: string;
  ancestorPreview: string;
}

/**
 * 伴随分区（内容寻址分区，当前只有附件）的对象计数 —— **可选前向字段**。
 *
 * 为什么不复用 `autoMerged`：那个数是「自动合并并入的变更点个数」，附件要报的是
 * 「这次会往本机写几个对象」，两者口径不同，混用等于编数字。而且写进去的对象分成两路：
 * 随所选会话带入的（`selected`）与并集从对端带进来、本机会话并不引用的（`union`）——
 * 计划 D7 要求这两句分开报，且 `union` 为 0 时不出现。
 *
 * 每个字段缺省 = 未知：界面此时只说状态、不编数字（见 `merge-view.ts` 的 `companionCountsOf`）。
 */
export interface MergePreviewCompanionCounts {
  /** 随所选会话写入的对象数（本机会话白名单内的引用） */
  selected: number;
  /** 并集带入的对端对象数（不被本机会话引用） */
  union: number;
  /** 被剔除 / 未入包的对象数（可选；缺省时界面不报这一句） */
  dropped?: number;
  /** 载荷体积（字节，可选） */
  sizeBytes?: number;
}

/** 单个分区的合并预览。 */
export interface MergePreviewSection {
  id: SectionId;
  decision: MergeSectionDecision;
  /** 自动合并并入的变更点数量（仅自动合并成功时有意义） */
  autoMerged?: number;
  conflictCount: number;
  conflicts: MergePreviewConflict[];
  /** 伴随分区的对象计数（宿主当前不回传 ⇒ 缺省；界面只说状态，不编数字） */
  companionCounts?: MergePreviewCompanionCounts;
}

/** 预览摘要（可自动应用 / 待裁决 / 冲突条目 / 无变化）。 */
export interface MergePreviewSummary {
  auto: number;
  review: number;
  conflicts: number;
  skipped: number;
}

/** POST /sync/merge-preview 请求体（只读；密码仅内存传输，绝不落盘/落日志）。 */
export interface MergePreviewPayload {
  /** 远端快照 id；缺省 = 最新 */
  snapshotId?: string;
  /** 解密密码（仅当远端快照加密时使用；缺省 = 已保存的 DECRYPT 凭据） */
  decryptPassword?: string;
  /** 跨机路径映射（与一键同步同一口径） */
  pathMappings?: PathMapping[];
}

/** POST /sync/merge-preview 响应（只读三方合并结果）。 */
export interface MergePreviewResponse {
  ok: boolean;
  snapshotId: string;
  /** 是否存在共同基准快照（false = 退化为两方比较，双侧不一致一律按冲突） */
  hasAncestor: boolean;
  sections: MergePreviewSection[];
  summary: MergePreviewSummary;
  /** 失败/降级原因（仅在 ok=false 等场景出现） */
  message?: string;
  /** 失败的结构化原因（issue 116）：`'remote-empty'` = 远端还没有任何快照 —— 首次同步的正常起点，不是故障。 */
  reason?: 'remote-empty';
}

/** 单条裁决动作。 */
export type MergeResolutionActionWire = 'keepLocal' | 'useRemote' | 'useMerged' | 'skip';

/** 单条裁决：id = 分区 id（分区级）或 `分区id::冲突路径`（冲突级，见 merge-view.ts）。 */
export interface MergeResolution {
  id: string;
  action: MergeResolutionActionWire;
}

/**
 * POST /sync/apply-merge 请求 / 响应形状（写动作；过 mutation gate）。
 *
 * 客户端方法 `SyncApi.applyMerge` 已随死代码清理删除（全仓零调用），**宿主端点仍在**
 * （`src/routes/sync.ts` 的 apply-merge）。类型保留：`tests/sync-merge/contract.test.ts`
 * 用它们钉住宿主字段形状，删类型等于连这份契约守卫一起删掉。
 * knip 会把这两个 interface 列为 unused export —— 是为契约保留，不是遗漏。
 */

/** POST /sync/apply-merge 响应（字段与 /sync/apply-items 同风格 + pendingConflicts）。 */
export interface MergeApplyResponse {
  ok: boolean;
  applied: string[];
  /**
   * 引擎跳过项（审计 AUD-D1-1）：宿主 `/sync/apply-merge` **整份透传** `ApplyReport`，
   * 而 `ApplyReport.skipped` 是 `SkippedApplyItem[]`（对象）。此前这里声明成 `string[]`，
   * 归一用只留字符串的筛选 ⇒ 对象被静默滤成空数组，「跳过 N 项」恒为 0。
   * 形状与宿主 `SkippedApplyItem` 对齐：`itemId` + `adapter` 必有，`sectionId` 可缺（旧宿主/适配器没给）。
   */
  skipped?: { itemId: string; adapter: string; sectionId?: string }[];
  needsRestart?: boolean;
  warnings: string[];
  /** 执行前快照 id（界面一键回滚用） */
  restoreId?: string;
  /** 任一失败是否整体回滚 */
  rolledBack?: boolean;
  /** 整体回滚是否完整（false = 有项未恢复，见 warnings；缺省 = 旧宿主未回传） */
  rollbackFull?: boolean;
  /** 执行后仍待裁决的分区（下次同步仍会出现） */
  pendingConflicts: SectionId[];
  failed?: { itemId: string; message?: string }[];
  /** 未生效项（issue #154：带 category/sectionId，上层据此做分类汇总而不是「N 条同质告警」） */
  ineffective?: {
    itemId: string;
    adapter: string;
    message?: string;
    category?: string;
    sectionId?: string;
  }[];
  historyWriteError?: string;
}

/* ---------------------------------------------------------------- 自动同步 */

/** 统一间隔类型。 */
export type AutosyncInterval = '5m' | '15m' | '30m' | '60m' | '6h' | '12h' | '24h';

/** 最近一次自动同步执行状态。 */
export type AutosyncRunStatus = 'success' | 'skipped' | 'failed' | 'partial';

/** 自动应用的最高风险等级（low = 只自动落低风险分区；medium = plugins/mcp 也自动落盘）。 */
export type AutosyncAutoApplyTier = 'low' | 'medium';

/** 双侧都改（真冲突）时的策略（ask = 保留冲突待人工裁决；local = 保留本机并推上去）。 */
export type AutosyncConflictPolicy = 'ask' | 'local';

/** GET/POST /sync/autosync 响应：自动同步状态。 */
export interface AutosyncStatusResponse {
  enabled: boolean;
  interval: AutosyncInterval;
  /** 真·自动同步：本地改动即时触发（缺省 true；host 读取层已补缺省） */
  realtime?: boolean;
  /** realtime 下的远端轮询间隔（ms；缺省 60000） */
  remoteCheckMs?: number;
  /** 自动应用的最高风险等级（缺省 medium：plugins/mcp 也自动落盘） */
  autoApplyTier?: AutosyncAutoApplyTier;
  /** 双侧都改时的策略（缺省 local：保留本机并推上去） */
  conflictPolicy?: AutosyncConflictPolicy;
  /**
   * 自动应用分区白名单：缺省 undefined = 仍按 `autoApplyTier` 的等级分流（旧行为）；
   * `[]` = 一个都不自动应用（两者语义不同，别把空数组当缺省）。
   */
  autoApplySections?: SectionId[];
  /** 自动应用失败是否整体回滚（缺省 true = 既有行为） */
  rollbackOnError?: boolean;
  /** 尚未落地到本机的分区（host 读 sync-state.json；读不到 = 空数组） */
  unlandedSections?: SectionId[];
  /**
   * issue #178：各分区**连续未落地轮数**（host 读 `sync-state.json` 的 `unlandedRounds`）。
   *
   * **缺省 = 未知**（老 state / 状态读不到）：面板必须按「说不准」处理，绝不回落成 0 ——
   * 0 会被读成「本轮干净」，也就是「跟随远端删除可信」这句谎话。
   */
  unlandedRounds?: Record<string, number>;
  lastRunAt?: string;
  lastCheckStatus?: 'upToDate' | AutosyncRunStatus;
  lastSyncAt?: string;
  lastRunStatus?: AutosyncRunStatus;
  lastRunMessage?: string;
  /**
   * issue #79：本轮跳过的**结构化原因码**（界面按码取字典，绝不渲染裸枚举）。
   * 取值与同步历史的 skipReason 同一套：conflict / mutation-locked / encrypted /
   * unconfigured / upToDate / unchanged。
   */
  lastRunSkipReason?: string;
  /** 跳过涉及的分区数（当前仅 conflict：远端另有 N 个分区待确认） */
  lastRunSkipCount?: number;
  consecutiveFailures: number;
  /** 距上次自动同步已过 ms（host 计算，供 UI 倒计时/立即触发判断） */
  elapsedMs: number;
  lastRunHistoryId?: string;
  /** 连续失败后的下次允许后台重试时刻（ISO-8601 UTC） */
  lastRunNextRetryAt?: string;
}

/**
 * POST /sync/autosync/run 响应：**这一轮的结论**（与宿主 runOnce 的返回值同形）。
 *
 * 客户端**自己声明**这份最小视图，绝不 import 宿主 `src/sync/autosync-scheduler.ts`：
 * 那个模块拖着 node:fs / 子进程 / 定时器，一旦被浏览器 bundle 摸到就炸（跨端铁律）。
 * 字段名与宿主 `AutosyncRunResult` 逐字对齐，只省掉界面用不到的诊断字段。
 */
export interface AutosyncRunResult {
  status: AutosyncRunStatus;
  direction: 'pull' | 'push' | 'both' | 'none';
  /** skipped 的结构化原因码：'disabled' = 通道未开启、'running' = 已有轮在跑，其余见字典 */
  skipReason?: string;
  pushedSnapshotId?: string;
  pulledSnapshotId?: string;
  /** 本轮同步历史条目 id（空串 = 没产生条目，例如 disabled 跳过） */
  historyId: string;
  /** 本轮结束后的连续失败计数（0 = 健康） */
  consecutiveFailures: number;
  /** 失败/部分失败的原因原文（宿主已脱敏） */
  error?: string;
}

/** POST /sync/autosync 请求体（transport 指定目标通道；git/webdav 各自独立）。 */
export interface AutosyncUpdatePayload {
  /** 目标通道（git/webdav 各自独立的开关/间隔/状态；缺省 git） */
  transport?: SyncTransportType;
  enabled: boolean;
  interval?: AutosyncInterval;
  startupMinIntervalMs?: number;
  /** 本地改动即时触发（缺省 true） */
  realtime?: boolean;
  /** realtime 下的远端轮询间隔（ms；宿主 clamp 到 15s–1h） */
  remoteCheckMs?: number;
  /** 自动应用等级（缺省 medium） */
  autoApplyTier?: AutosyncAutoApplyTier;
  /** 自动应用分区白名单（缺省省略 = 仍按 autoApplyTier 分流；`[]` = 一个都不自动） */
  autoApplySections?: SectionId[];
  /** 自动应用失败是否整体回滚（缺省 true） */
  rollbackOnError?: boolean;
  /** 冲突策略（缺省 local） */
  conflictPolicy?: AutosyncConflictPolicy;
}

/* ---------------------------------------------------------------- 同步历史 */

/** 自动同步执行记录（§3.7 AutosyncHistoryEntry）。 */
export interface AutosyncHistoryEntry {
  /** 触发该次运行的同步通道（git / webdav；旧记录缺省 undefined） */
  transport?: SyncTransportType;
  direction: 'pull' | 'push' | 'both';
  status: 'success' | 'skipped' | 'failed' | 'partial';
  /** 跳过原因（冲突项 / 缺失依赖 / Install / 错误 / 无远端 / 网络） */
  skipReason?: string;
  /** 被跳过的冲突分区 id（冲突跳过时列出） */
  conflictedSections?: string[];
  /** 本次自动合并实际写入的分区 */
  appliedSections?: string[];
  /** 本次 push 产生的快照 id */
  pushedSnapshotId?: string;
  /** 本次 pull 来源快照 id */
  pulledSnapshotId?: string;
  error?: string;
  /** 本轮下行的用户可见告警（被保住的脱敏叶子 / 被扣下的叶级冲突） */
  warnings?: string[];
  /** 被保留待裁决的叶级冲突所在分区 */
  heldSections?: string[];
  /** SYN-05：冲突策略被强制降级为 ask */
  forced?: boolean;
  /** SEC-03：配置因安全白名单被拒绝时的原因 */
  configIssue?: string;
  notifiedAt?: string;
  /** 本次触发时的连续失败计数 */
  failureCountAtRun: number;
  createdAt: string;
}

/** 同步历史条目（Host 端返回；kind='autosync' 时 autosync 非空）。 */
export interface SyncHistoryEntry {
  id: string;
  createdAt: string;
  kind: 'push' | 'pull' | 'apply' | 'autosync' | 'rollback';
  sectionCount?: number;
  reviewCount?: number;
  /** 快照类条目的触发通道（git / webdav；旧快照缺省 undefined） */
  transport?: string;
  autosync?: AutosyncHistoryEntry;
}

/** GET /sync/history 响应：{ entries }。 */
export interface SyncHistoryResponse {
  entries: SyncHistoryEntry[];
}

/* ---------------------------------------------------------------- GitHub OAuth device flow */

/** POST /sync/github/start 响应：UI 展示用（device_code 只存宿主，绝不回传） */
export interface GithubDeviceFlowStartResponse {
  /** 随机 flowId：后续 poll/cancel 凭它引用宿主侧登记的 device_code */
  flowId: string;
  /** 一次性用户码（用户在 GitHub 授权页输入） */
  userCode: string;
  /** GitHub 授权页 URL（用户浏览器打开） */
  verificationUri: string;
  /** 设备码过期秒数 */
  expiresIn: number;
  /** GitHub 建议轮询间隔秒数 */
  interval: number;
}

/** POST /sync/github/poll 响应状态 */
export type GithubPollStatus = 'pending' | 'success' | 'denied' | 'expired' | 'error';

/** POST /sync/github/poll 响应：成功时 token 已由 Host 写入 DSH credentials（值永不回传） */
export interface GithubPollResponse {
  status: GithubPollStatus;
  /** pending：下次轮询前应等待的毫秒数 */
  pollDelayMs?: number;
  /** 终止态错误码（GitHub error code） */
  errorCode?: string;
  /** 终止态可展示消息（来自 GitHub error_description / 宿主文案，不含秘密） */
  message?: string;
  /** success 时恒 true（凭据已配置）；便于 UI 直接刷新状态 */
  credentialConfigured?: boolean;
}

/** POST /sync/github/validate 响应：token 是否已配置 + 是否有效（GET /user；
 *  401 → 无效）。只回布尔 + 登录名（非敏感），token 值永不回传浏览器。 */
export interface GithubValidateResponse {
  ok: boolean;
  /** token 是否存在于 DSH credentials */
  configured: boolean;
  /** token 是否有效（GitHub GET /user 成功；configured=false 时恒 false） */
  valid: boolean;
  /** GitHub 登录名（valid=true 时；非敏感展示位） */
  login?: string;
}

/** 仓库列表条目（宿主 `GitHubRepoSummary` 的投影；token 等秘密永不在此出现）。 */
export interface GithubRepositorySummary {
  /** owner/name */
  fullName: string;
  /** 仓库主页（展示用） */
  htmlUrl: string;
  /** 提交值：clone URL（https 形态，不含凭据） */
  cloneUrl: string;
  defaultBranch: string;
  private: boolean;
  fork: boolean;
  /** 最近一次 push（ISO 8601；空仓库 → 空串） */
  pushedAt: string;
  /** 最近一次更新（ISO 8601；缺字段 → 空串） */
  updatedAt: string;
}

/** GET /sync/github/repositories 响应：当前 GitHub 用户可见的仓库（按最近更新排序）。 */
export interface GithubRepositoriesResponse {
  ok: boolean;
  repos: GithubRepositorySummary[];
}

/** POST /sync/github/repositories 响应：新建的仓库。
 *  **恒定私有** —— 宿主强制 private:true，客户端无法请求公开仓库。 */
export interface GithubCreateRepositoryResponse {
  ok: boolean;
  repo: GithubRepositorySummary;
}

/** 同步请求选项（长操作 15 分钟；超时文案沿用 `error.syncTimeout`，分钟插值）。 */
const SYNC_OPTS: RequestOptions = { timeoutMs: LONG_REQUEST_TIMEOUT_MS, timeoutKey: 'error.syncTimeout' };

/**
 * 写入门家族的出口指引键（**白名单**，不是映射表）。
 *
 * `code → hint` 的映射只有一份，在 `routes/sync-v2-error-map.ts` 的描述符表里；
 * 这里只把它的 `hintKey`（string）收窄成 `t()` 能接受的键联合类型，并挡住
 * 「模块加了新键但文案还没落地」的情况（否则 `t()` 会渲染空串）。
 */
const REJECTION_HINT_KEYS = ['error.mutationLockedHint', 'error.transactionRecoveryHint'] as const
type RejectionHintKey = typeof REJECTION_HINT_KEYS[number]

function asRejectionHintKey(value: string | null): RejectionHintKey | null {
  if (value === null) return null
  return (REJECTION_HINT_KEYS as readonly string[]).includes(value) ? value as RejectionHintKey : null
}

/**
 * 这个键**是否真的在 sync 字典里**。
 *
 * 为什么不拿翻译结果判断：`makeUiT` 缺键会回退成键名本身（`ui/i18n.ts:1252`），而 `syncT` 是
 * DSH 命名空间翻译器，缺键时的回退策略不归我们控制（可能回退 en、可能回退键名、可能抛）。
 * 用「渲染出来像不像一个键」当判据，就是拿状态标签当数据 —— 中英文案哪天写成一样会静默误判。
 * 判据只认字典本身。后来者别改成字符串比较。
 */
function isSyncKey(value: string | null): value is SyncKey {
  return value !== null && Object.hasOwn(syncZh, value);
}

/**
 * 出口指引取词。**顺序是契约**（SYNC-LOCK-03），改动即改变用户看到的话：
 *
 *  1. `suggestedActionKey` —— 映射层的唯一意图来源。前提：`syncT` 已注入 **且** 键确实存在。
 *     这条把「SAFE MODE」和「等一会就好」真的分开（两档各有自己的文案）。
 *  2. 回退 `hintKey` 白名单 —— **过渡期的降级通道**：`SyncApi` 没拿到 sync 翻译器时
 *     （测试、老装配点）仍给一句可用的出口指引，而不是裸键或空。
 *  3. 都没有 → 空串，调用方只显示宿主给的 reason。
 *
 * 返回空串的判空只决定「拼不拼这一段」，与「键是否存在」是两回事，不许混用。
 */
function hostActionText(view: HostErrorView, t: UiT, syncT: ((key: SyncKey) => string) | undefined): string {
  const actionKey = view.suggestedActionKey;
  if (syncT !== undefined && isSyncKey(actionKey)) return syncT(actionKey).trim();
  const hintKey = asRejectionHintKey(view.hintKey);
  return hintKey === null ? '' : t(hintKey);
}

/**
 * 数据面「说不出」的拒绝：在通用 API 错误上附带**机器原因**与诊断碎片。
 *
 * 为什么要子类：`ConfigManagerApiError`（`client/common/infra/http.ts`）只有 `status` / `code`，
 * 而数据面 503 的 body 里根本没有 `code` —— 它给的是 `{available:false, reason, detail?}`。
 * 把 reason 丢掉，界面就只剩「服务器错误」，`unavailableReasonKey(reason, detail)` 无从下手。
 *
 * `message` 只是 `Error` 构造要求：**界面必须用 `unavailableReasonKey(reason, detail)` 渲染文案**，
 * 不要读这里的 message（那是机器码占位，不是人话）。
 */
export class SyncV2UnavailableError extends ConfigManagerApiError {
  readonly unavailableReason: SyncV2UnavailableReason
  readonly detail?: string

  constructor(status: number | undefined, unavailableReason: SyncV2UnavailableReason, detail?: string) {
    super(unavailableReason, status)
    this.name = 'SyncV2UnavailableError'
    this.unavailableReason = unavailableReason
    if (detail !== undefined) this.detail = detail
  }
}

/**
 * 这个错误是不是「工作副本忙」（而不是一次失败）？
 *
 * 判据只看 `code`：同时含 `workdir` 与 `busy|lock`（例如 `workdir-busy` / `workdir-locked`）。
 * 为什么不用 HTTP 状态判：忙在服务端可能以 409 / 423 表达（#W220 定），而 423 同时也是环境锁与
 * SAFE MODE 的门 —— 只按状态码归类会把三道完全不同的门合并成同一句「失败」。
 * 命中后调用方**不要**弹通用失败 + 重试：改读 `status.workdirLock` 用 `describeWorkdirBusy` 说「忙」。
 */
export function isWorkdirBusyError(error: unknown): error is ConfigManagerApiError {
  if (!(error instanceof ConfigManagerApiError)) return false;
  const code = (error.code ?? '').toLowerCase();
  if (code === '') return false;
  return code.includes('workdir') && (code.includes('busy') || code.includes('lock'));
}

/**
 * 结构化拒绝 → 带**原因与出口**的错误（永远经 `redact`，凭据值不上行）。
 *
 * 解析交给 `routes/sync-v2-error-map.ts` 的 `describeHostError()`：分类判据只在那里维护一份，
 * 客户端不再自己拼「什么算宿主错误包」的条件（此前两处各拼一次，必然漂移）。
 *
 * 分流规则：
 *  - `kind === 'unknown'` —— HTML 兜底页 / 纯文本 / 空 body / 2xx 陌生形状 / 423 无业务包
 *    → **不是**业务拒绝，返回 null 让调用方判 `httpInvalidJson`（反代页不能说成「另一个写操作在跑」）；
 *  - 带 `unavailableReason`（数据面 `{available:false, reason}`）→ 抛 `SyncV2UnavailableError`，
 *    原因与 detail 原样上行，由界面按 `unavailableReasonKey` 说话（这里不拼人话文案）；
 *  - 其余 → 原因逐字取宿主文案（它已按锁分类本地化过，客户端再猜只会更差），再补出口指引。
 */
function hostRejectionError(
  t: UiT,
  answer: JsonAnswer<unknown>,
  syncT?: (key: SyncKey) => string,
): ConfigManagerApiError | null {
  const view = describeHostError({ httpStatus: answer.status, body: answer.body });
  if (view.kind === 'unknown') return null;
  if (view.unavailableReason !== undefined) {
    return new SyncV2UnavailableError(answer.status, view.unavailableReason, view.detail);
  }
  if (view.serverMessage === null) return null;
  const reason = redact(view.serverMessage);
  const action = hostActionText(view, t, syncT);
  return new ConfigManagerApiError(
    action === '' ? reason : reason + ' ' + action,
    answer.status,
    view.code ?? undefined,
  );
}

/**
 * 把「状态码 + 应答体」收成 `SyncV2Result`（Sync 2.0 数据面专用）。
 *
 * 形状判据只有一条：`available` 必须是布尔 —— 判别联合的其余部分由服务端与界面双方的类型钉住。
 * 形状不符说明这不是数据面的答案（反代兜底页、老宿主、路径被别人占了），此时**不猜**：
 * 抛带状态码的错误，让装配层如实报错，而不是把陌生 JSON 冒充成「读不出」。
 *
 * **结构化拒绝优先于形状不符**（2026-12-12 真机，用户实测）：首次进同步页点「从远端合并到本机」，
 * `/sync/v2/run` 被写入门以 `423 {error, code:'mutation-locked'}` 挡回（宿主日志
 * `mutation lock blocked: op=sync-v2-run reason=locked detail=owner op=…`）；修前这里只认
 * `available` 布尔，于是**有原因、有机器码**的应答被降级成 `error.httpInvalidJson`
 * 「HTTP 423: 无效的 JSON 响应」—— 真因（锁被谁占 / 保护中）当场丢失，用户只能反复点。
 * 现在非 2xx 且体是宿主错误包 → 按码说原因；**非 JSON 兜底页与陌生 JSON 仍判 httpInvalidJson**
 * （真·反代/网关页不是业务拒绝，不能被说成「另一个写操作在跑」）。
 */
function syncV2Answer<R>(
  answer: JsonAnswer<unknown>,
  t: UiT,
  syncT?: (key: SyncKey) => string,
): SyncV2Result<R> {
  const body = answer.body;
  if (typeof body === 'object' && body !== null && typeof (body as { available?: unknown }).available === 'boolean') {
    return body as SyncV2Result<R>;
  }
  // 只有「非 2xx + 可读的宿主错误包」才算结构化拒绝：2xx 里的 `{error}` 是陌生形状，走下面的兜底。
  const rejection = answer.status >= 400 ? hostRejectionError(t, answer, syncT) : null;
  if (rejection !== null) throw rejection;
  throw new ConfigManagerApiError(t('error.httpInvalidJson', { status: String(answer.status) }), answer.status);
}

/**
 * `POST /sync/v2/run` 回的执行报告（v2 任务队列的一轮消费）。
 *
 * 只声明界面要用来判断「这一轮到底怎么了」的五个计数/终态，不把引擎内部结构搬进客户端：
 * `failed` 与 `retried` 的区别是「落终态」还是「排队等退避」，用户看到的处置完全不同。
 */
export interface SyncV2PluginRemovalReport {
  readonly name: string
  readonly version: string
  readonly reinstallTarget: string
  readonly ok: boolean
  readonly message?: string
}

/** issue #176：本轮保留的插件与原因（与 v1 `ApplyItemsResponse.pluginRemovalSkipped` 同形）。 */
export interface SyncV2PluginRemovalSkipped {
  readonly name: string
  readonly reason: string
  readonly ancestorVersion?: string
  readonly localVersion?: string
}

/** issue #176：远端已删、本机改过版本 ⇒ 待人工确认的插件。 */
export interface SyncV2PluginRemovalConflict {
  readonly name: string
  readonly ancestorVersion: string
  readonly localVersion: string
}

export interface SyncV2RunReport {
  readonly claimed: number
  readonly succeeded: number
  readonly failed: number
  readonly retried: number
  readonly stopped: 'idle' | 'limit' | 'aborted'
  readonly remoteMissing?: boolean
  /** issue #176 / #178：v2 同步轮里跟随远端删除插件的执行结果、保留项与版本冲突。 */
  readonly pluginRemovals?: readonly SyncV2PluginRemovalReport[]
  readonly pluginRemovalSkipped?: readonly SyncV2PluginRemovalSkipped[]
  readonly pluginRemovalConflicts?: readonly SyncV2PluginRemovalConflict[]
}

/**
 * `POST /sync/v2/run` 的应答数据。
 *
 * `busy` 是**正常结果**（同一时刻只许一轮），不是错误码：调用方据此说「已有一轮在跑」，
 * 而不是重试。`report` 在 `busy` / 仅入队时为 null —— 没有报告就是没有报告，不补零。
 */
export interface SyncV2RunResponse {
  readonly enqueued: readonly string[]
  readonly busy: boolean
  readonly report: SyncV2RunReport | null
}

/**
 * `previewDiff()` 的返回：**三段互斥**，对应失败真正发生的那一层。
 *
 * 为什么不用一个 `Result` 包住异常：同步域里「没拿到应答」「拿到的不是数据面答案」「数据面说读不出」
 * 的下一步处置完全不同（重试网络 / 升级宿主 / 看原因码），压成一句话用户无从下手。
 */
export type SyncDiffFetch =
  | { readonly stage: 'answer'; readonly answer: SyncV2Result<SyncV2DiffView> }
  | { readonly stage: 'request-failed'; readonly detail: string }
  | { readonly stage: 'shape-mismatch'; readonly status: number }

/** 远程同步浏览器半数据入口（备份与迁移页第 4 个 tab 的注入业务面） */
export class SyncApi {  readonly t: UiT
  /**
   * sync 命名空间的翻译器（SYNC-LOCK-03）。**可选**：未注入时 `suggestedActionKey` 取不到，
   * 出口指引回退到 `hintKey` 白名单（与接线前行为一致；不抛、不渲染裸键）。
   *
   * 为什么不在这里自己构造：`sync.lock.*` / `sync.error.*Hint` 注册在 `SYNC_NS`
   * （`client/index.ts` 的 `ctx.locale.register`），只有 `ctx.locale.bind(SYNC_NS)` 能按当前
   * 语言取到；用 ui 字典反推语言是拿状态标签当数据，已明确否决。
   */
  readonly syncT?: (key: SyncKey) => string
  constructor(t: UiT, syncT?: (key: SyncKey) => string) {
    this.t = t
    this.syncT = syncT
  }

  /** 读取同步状态（配置 / 凭据 / 上次同步时间 / 分区数 / 工作副本自检）。
   *
   * 两个与请求计时无关、只为调用场景服务的开关：
   *  - `timeoutMs`：首页只拿它填一个指标段，等不起同步族默认的 15 分钟档；
   *  - `workDirDetail`：只要「工作副本是否跟随地址」时传 false —— 宿主跳过 ahead / dirty /
   *    remoteSnapshots 那 5 条 git 子进程（Windows 每次约 80 ms，实测端点 730 ms → 170 ms）。
   *    同步页的 WorkDirCard 需要全量，保持缺省（true）。关掉时那三项由宿主如实回 null，
   *    界面显示「未知」，不会被当成 0。 */
  async status(opts: RequestOptions & { workDirDetail?: boolean } = {}): Promise<SyncStatusResponse> {
    const { workDirDetail, ...rest } = opts
    const path = workDirDetail === false ? SYNC_API.status + '?detail=0' : SYNC_API.status
    return getJson<SyncStatusResponse>(path, this.t, { ...SYNC_OPTS, ...rest });
  }

  /* ------------------------------------------------ Sync 2.0 数据面（只读） */

  /**
   * Sync 2.0：任务队列列表（**只读**）。`state` 缺省 = 全部状态。
   *
   * 返回的是判别联合 `SyncV2Result`，`available:false` 是**正常答案**（路由用 501/503 表达「我说不出」），
   * 因此这里**不把非 2xx 抛成异常** —— 原因码 `reason` 必须原样到界面，否则「读不出」会被渲染成
   * 一条红色错误。真正抛异常的只有：网络失败、超时、应答不是 JSON、应答体连 `available` 都不是。
   */
  async getSyncV2Tasks(state?: string): Promise<SyncV2Result<SyncV2TaskRow[]>> {
    const path = state === undefined
      ? SYNC_V2_API.tasks
      : SYNC_V2_API.tasks + '?state=' + encodeURIComponent(state);
    return syncV2Answer<SyncV2TaskRow[]>(await getJsonAnswer<unknown>(path, this.t, SYNC_OPTS), this.t, this.syncT);
  }

  /** Sync 2.0：概览计数（本机独有 / 远端独有 / 冲突 / 失败任务 / 活跃设备）。缺数据源 → `available:false`。 */
  async getSyncV2Dashboard(): Promise<SyncV2Result<SyncV2DashboardView>> {
    return syncV2Answer<SyncV2DashboardView>(
      await getJsonAnswer<unknown>(SYNC_V2_API.dashboard, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * Sync 2.0：设备表（本机优先；`current` 由引擎指明，客户端不拿主机名猜）。缺数据源 → `available:false`。
   */
  async getSyncV2Devices(): Promise<SyncV2Result<SyncV2DevicesView>> {
    return syncV2Answer<SyncV2DevicesView>(
      await getJsonAnswer<unknown>(SYNC_V2_API.devices, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * Sync 2.0：**差异预览**（六类对象差异，只读）。
   *
   * 为什么返回值比另外三个读端点多一层：这一屏要回答「**哪一步**没说成话」，而失败发生在
   * 三个互不相同的地方，混成一个布尔就没法给用户可执行的下一步 ——
   * - `request-failed`：连应答都没拿到（网络 / 超时 / 应答不是 JSON / 网关兜底页）；
   * - `shape-mismatch`：拿到了应答，但它不是数据面的信封（反代页 / 老宿主 / 路径被占）——
   *   这一档**不许**冒充「读不出」，否则界面会把陌生 JSON 说成「引擎未实现」；
   * - `answer`：真正的数据面答案（`available:false` 是**正常答案**，原因码原样往上传）。
   *
   * 三段由**控制流**分开（每一段各自 try/catch），不靠字符串匹配错误消息。
   * `groupId` 不传：v2 尚无 group 注册表，`scanLocal` / `observeRemote` 一律按「当前生效通道」语义忽略它
   * （见 `src/sync/v2/engine/section-scan.ts` 文件头）。
   */
  async previewDiff(channel?: HostSyncTransportType): Promise<SyncDiffFetch> {
    return await this.requestPreviewDiff(channel === undefined ? {} : { channel });
  }

  /**
   * 概览首屏专用：允许服务端先返回上一次成功的差异快照（响应 `data.cacheAgeMs` 存在 ⇒ stale）。
   * 只用于「先画出来 + 马上重验」的预览场景；真正要看差异 / 推前核对的入口仍走 `previewDiff()`。
   */
  async previewDiffCached(channel?: HostSyncTransportType): Promise<SyncDiffFetch> {
    return await this.requestPreviewDiff({ preferCache: true, ...(channel === undefined ? {} : { channel }) });
  }

  private async requestPreviewDiff(body: Record<string, unknown>): Promise<SyncDiffFetch> {
    let raw: JsonAnswer<unknown>;
    try {
      raw = await postJsonAnswer<unknown>(SYNC_V2_API.diff, body, this.t, SYNC_OPTS);
    } catch (error) {
      return { stage: 'request-failed', detail: error instanceof Error ? error.message : String(error) };
    }
    try {
      // 与其余 9 处同口径注入 `syncT`（SYNC-LOCK-04）：差异预览撞 SAFE MODE 时也要给出分档建议。
      return { stage: 'answer', answer: syncV2Answer<SyncV2DiffView>(raw, this.t, this.syncT) };
    } catch (error) {
      // 宿主结构化拒绝（423 写入门家族、400 invalid JSON body、405 method not allowed 等）不是「形状不对」：
      // 只要是 4xx/5xx 的业务错误对象（`syncV2Answer` 已过滤非对象与 2xx），就归入 request-failed。
      if (error instanceof ConfigManagerApiError && error.status !== undefined && error.status >= 400) {
        return { stage: 'request-failed', detail: error.message };
      }
      return { stage: 'shape-mismatch', status: raw.status };
    }
  }

  /**
   * Sync 2.0：一份历史快照里的**对象清单**（`GET ?snapshotId=` → `path` / `hash` / `size`）。
   *
   * 这是「挑对象逐个恢复」的唯一数据源：`restoreObject` 的入参就是 `(path, hash)`，
   * 没有这份清单就没法知道一份快照里有什么、能恢复什么。
   * 读不出时 `available:false`：`nonObjectSections` 非空还意味「objects 不是全部内容」，
   * 界面不许把空清单说成「这份快照没有东西」。
   */
  async snapshotObjects(snapshotId: string, channel?: HostSyncTransportType): Promise<SyncV2Result<SyncV2SnapshotObjects>> {
    const path = SYNC_V2_API.snapshotObjects + '?snapshotId=' + encodeURIComponent(snapshotId)
      + (channel === undefined ? '' : '&channel=' + encodeURIComponent(channel));
    return syncV2Answer<SyncV2SnapshotObjects>(await getJsonAnswer<unknown>(path, this.t, SYNC_OPTS), this.t, this.syncT);
  }

  /** Sync 2.0：列出当前通道的远端多版本时间线（`GET /sync/v2/versions`），供「回到某一版」使用。 */
  async v2Versions(opts: { limit?: number; fetch?: boolean; channel?: HostSyncTransportType } = {}): Promise<SyncV2Result<{ versions: SyncSnapshotLite[] }>> {
    const params = new URLSearchParams();
    if (opts.limit !== undefined) params.set('limit', String(opts.limit));
    if (opts.fetch === false) params.set('fetch', '0');
    if (opts.channel !== undefined) params.set('channel', opts.channel);
    const query = params.toString();
    const path = query === '' ? SYNC_V2_API.versions : `${SYNC_V2_API.versions}?${query}`;
    return syncV2Answer<{ versions: SyncSnapshotLite[] }>(await getJsonAnswer<unknown>(path, this.t, SYNC_OPTS), this.t, this.syncT);
  }

  /**
   * Sync 2.0：恢复**单个对象**到指定版本（写路径，过宿主写入门）。
   *
   * 为什么一次只一个：宿主端口的入参就是 `(path, hash)`，没有批量端点。批量语义由调用方
   * **串行**套（`ui/sync-restore.ts` 的 `runRestoreSerially`）—— 逐项结果各自回来，
   * 已成功的项**不因后面的失败而回滚**（每项都是独立的一次写 + 它自己的安全副本）。
   *
   * 返回 `available:true` 时 `action` 区分 `restored`（真写了盘）与 `noop`（目标内容已经是这一版，
   * 没写盘 → 也就没有安全副本）。失败是 `available:false` + 原因码，不是异常。
   */
  async restoreObject(path: string, hash: string, channel?: HostSyncTransportType): Promise<SyncV2Result<SyncV2RestoreResult>> {
    return syncV2Answer<SyncV2RestoreResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.restore, { path, hash, ...(channel === undefined ? {} : { channel }) }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * D6-B：按所选版本批量恢复（一次写门；整批证据校验失败 → 404 零写入；逐项结果）。
   * 客户端确认后只发这一次请求，进度由运行中心按 operation run 展示。
   */
  async restoreBatch(
    snapshotId: string,
    items: readonly { path: string; hash: string; expectedCurrentHash?: string | null }[],
    channel?: HostSyncTransportType,
  ): Promise<SyncV2Result<SyncV2RestoreBatchResult>> {
    return syncV2Answer<SyncV2RestoreBatchResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.restoreBatch, { snapshotId, items, ...(channel === undefined ? {} : { channel }) }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** D3-A：列出保留中的恢复前安全副本（只元数据 + 退回 planId）。 */
  async listRestoreCopies(): Promise<SyncV2Result<{ copies: SyncV2RestoreCopy[] }>> {
    return syncV2Answer<{ copies: SyncV2RestoreCopy[] }>(
      await getJsonAnswer<unknown>(SYNC_V2_API.restoreCopies, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** D3-A：按 planId 退回一份安全副本（写门；盘面变化 → 409 plan-changed）。 */
  async applyRestoreCopy(token: string, planId: string): Promise<SyncV2Result<SyncV2RestoreCopyApplyResult>> {
    return syncV2Answer<SyncV2RestoreCopyApplyResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.restoreCopies, { action: 'apply', token, planId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：读取单条对象路径的三侧冲突摘要（`POST /sync/v2/conflict`，只读）。 */
  async getSyncV2Conflict(path: string): Promise<SyncV2Result<SyncV2ConflictView>> {
    return syncV2Answer<SyncV2ConflictView>(
      await postJsonAnswer<unknown>(SYNC_V2_API.conflict, { path }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：列出所有未裁决的对象级冲突（`POST /sync/v2/conflict { action: 'list' }`，只读）。 */
  async listSyncV2Conflicts(): Promise<SyncV2Result<{ conflicts: SyncV2ConflictSummary[] }>> {
    return syncV2Answer<{ conflicts: SyncV2ConflictSummary[] }>(
      await postJsonAnswer<unknown>(SYNC_V2_API.conflict, { action: 'list' }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：三段式对象级冲突裁决（`POST /sync/v2/conflict { action: 'resolve', path, choice, planId }`，过写门）。 */
  async resolveSyncV2Conflict(
    path: string,
    choice: SyncV2ConflictResolutionChoice,
    planId: string,
  ): Promise<SyncV2Result<SyncV2ConflictResolveResult>> {
    return syncV2Answer<SyncV2ConflictResolveResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.conflict, { action: 'resolve', path, choice, planId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：批量对象级冲突裁决（`POST /sync/v2/conflict { action: 'resolve-batch', items, choice }`，过写门；不提供 delete）。 */
  async resolveSyncV2ConflictBatch(
    items: readonly SyncV2ConflictBatchItem[],
    choice: SyncV2ConflictBatchChoice,
  ): Promise<SyncV2Result<SyncV2ConflictBatchResult>> {
    return syncV2Answer<SyncV2ConflictBatchResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.conflict, { action: 'resolve-batch', items, choice }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：列出已提交（含 `.done`）的可撤销同步事务摘要（`POST /sync/v2/undo { action: 'list' }`，只读，cursor 分页 + 筛选）。 */
  async listSyncV2UndoTxs(request: SyncV2UndoListRequest = {}): Promise<SyncV2Result<SyncV2UndoListPage>> {
    const body = { action: 'list', ...request };
    return syncV2Answer<SyncV2UndoListPage>(
      await postJsonAnswer<unknown>(SYNC_V2_API.undo, body, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：账本只读详情（逐路径当时动作 + 当前撤销判定；`POST /sync/v2/undo { action: 'detail' }`）。 */
  async getSyncV2UndoDetail(txId: string): Promise<SyncV2Result<SyncV2UndoDetail>> {
    return syncV2Answer<SyncV2UndoDetail>(
      await postJsonAnswer<unknown>(SYNC_V2_API.undo, { action: 'detail', txId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：账本只读差异（只接受该事务记录过的路径；`POST /sync/v2/undo { action: 'diff' }`）。 */
  async getSyncV2UndoDiff(txId: string, path: string): Promise<SyncV2Result<SyncV2UndoDiff>> {
    return syncV2Answer<SyncV2UndoDiff>(
      await postJsonAnswer<unknown>(SYNC_V2_API.undo, { action: 'diff', txId, path }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：生成指定事务的精确撤销计划（`POST /sync/v2/undo`，只算不做，产出 `planId`）。 */
  async planSyncV2Undo(txId: string): Promise<SyncV2Result<SyncV2UndoView>> {
    return syncV2Answer<SyncV2UndoView>(
      await postJsonAnswer<unknown>(SYNC_V2_API.undo, { txId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：三段式精确撤销执行（`POST /sync/v2/undo { action: 'apply', txId, planId }`，过写门）。 */
  async applySyncV2Undo(txId: string, planId: string): Promise<SyncV2Result<SyncV2UndoApplyResult>> {
    return syncV2Answer<SyncV2UndoApplyResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.undo, { action: 'apply', txId, planId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：账本与 base-blobs 的占用 + 当前清理计划摘要（`GET /sync/v2/ledger`，只读）。 */
  async getSyncV2LedgerSpace(): Promise<SyncV2Result<SyncV2LedgerSpaceStats>> {
    return syncV2Answer<SyncV2LedgerSpaceStats>(
      await getJsonAnswer<unknown>(SYNC_V2_API.ledger, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * 统一同步命名空间：读取数据位置视图（`GET /sync/v2/namespace`，只读）。
   *
   * 返回体目前是单个 `SyncV2NamespaceView`，同步队随后会改为 `{ views: SyncV2NamespaceView[] }`；
   * 这里不假设形状，由 `parseSyncNamespaceViews` 同时兼容两者。
   */
  async getSyncV2Namespace(): Promise<SyncV2Result<unknown>> {
    return syncV2Answer<unknown>(
      await getJsonAnswer<unknown>(SYNC_V2_API.namespace, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** 统一同步命名空间：迁移预览（`POST { action: 'migrate-preview', channel? }`，只读，产出 planId）。 */
  async previewSyncV2NamespaceMigration(channel?: SyncNamespaceChannel): Promise<SyncV2Result<SyncNamespaceMigrationPreview>> {
    const body = channel === undefined
      ? { action: 'migrate-preview' }
      : { action: 'migrate-preview', channel };
    return syncV2Answer<SyncNamespaceMigrationPreview>(
      await postJsonAnswer<unknown>(SYNC_V2_API.namespace, body, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** 统一同步命名空间：执行迁移（`POST { action: 'migrate-apply', planId, channel? }`，过写门）。 */
  async applySyncV2NamespaceMigration(planId: string, channel?: SyncNamespaceChannel): Promise<SyncV2Result<SyncNamespaceMigrationResult>> {
    const body = channel === undefined
      ? { action: 'migrate-apply', planId }
      : { action: 'migrate-apply', planId, channel };
    return syncV2Answer<SyncNamespaceMigrationResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.namespace, body, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** 统一同步命名空间：重置本机旧 v2 基线预览（`POST { action: 'baseline-reset-preview', channel? }`，只读）。 */
  async previewSyncV2BaselineReset(channel?: SyncNamespaceChannel): Promise<SyncV2Result<SyncNamespaceBaselineResetPreview>> {
    const body = channel === undefined
      ? { action: 'baseline-reset-preview' }
      : { action: 'baseline-reset-preview', channel };
    return syncV2Answer<SyncNamespaceBaselineResetPreview>(
      await postJsonAnswer<unknown>(SYNC_V2_API.namespace, body, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** 统一同步命名空间：执行重置本机旧 v2 基线（`POST { action: 'baseline-reset-apply', planId, channel? }`，过写门；远端零写入）。 */
  async applySyncV2BaselineReset(planId: string, channel?: SyncNamespaceChannel): Promise<SyncV2Result<SyncNamespaceBaselineResetResult>> {
    const body = channel === undefined
      ? { action: 'baseline-reset-apply', planId }
      : { action: 'baseline-reset-apply', planId, channel };
    return syncV2Answer<SyncNamespaceBaselineResetResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.namespace, body, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：手动清理预览（`POST /sync/v2/ledger { action: 'preview' }`，只读，产出 planId）。 */
  async previewSyncV2LedgerCleanup(): Promise<SyncV2Result<SyncV2SpaceCleanupPreview>> {
    return syncV2Answer<SyncV2SpaceCleanupPreview>(
      await postJsonAnswer<unknown>(SYNC_V2_API.ledger, { action: 'preview' }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：三段式手动清理执行（`POST /sync/v2/ledger { action: 'apply', planId }`，过写门）。 */
  async applySyncV2LedgerCleanup(planId: string): Promise<SyncV2Result<SyncV2SpaceCleanupApplyResult>> {
    return syncV2Answer<SyncV2SpaceCleanupApplyResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.ledger, { action: 'apply', planId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：统一「占用与删除」页的账本整块 wipe 预览（`POST /sync/v2/ledger { action: 'wipe-preview' }`，只读）。 */
  async previewSyncV2LedgerWipe(): Promise<SyncV2Result<SyncLedgerWipePreview>> {
    return syncV2Answer<SyncLedgerWipePreview>(
      await postJsonAnswer<unknown>(SYNC_V2_API.ledger, { action: 'wipe-preview' }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /** Sync 2.0：统一「占用与删除」页的账本整块 wipe 执行（`POST /sync/v2/ledger { action: 'wipe-apply', planId }`，过写门）。 */
  async applySyncV2LedgerWipe(planId: string): Promise<SyncV2Result<SyncLedgerWipeApplyResult>> {
    return syncV2Answer<SyncLedgerWipeApplyResult>(
      await postJsonAnswer<unknown>(SYNC_V2_API.ledger, { action: 'wipe-apply', planId }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * Sync 2.0：单个任务的写动作（取消 / 暂停 / 恢复）。
   *
   * 走 `POST /sync/v2/tasks`（与列表 GET **同一条 path**，宿主在 handler 内按 method 分发），
   * 体形状 `{ action, id }` 与 `src/routes/sync-v2.ts` 的 POST 分支逐字一致。
   *
   * 拒绝也是数据面答案，所以用 `postJsonAnswer` 而不是 `postJson`：
   * - 任务不存在 → 404 `not-found`；
   * - 队列状态不允许（例如对 `running` 任务暂停）→ 503 `state-unreadable`，`detail` 带队列错误码。
   * 两种都原样交回调用方按 `reason` 说人话，**不**包装成 `{ok:true}`，也不抛成整页红条。
   */
  async postSyncV2TaskAction(
    action: SyncV2TaskAction,
    id: string,
  ): Promise<SyncV2Result<{ id: string; action: SyncV2TaskAction }>> {
    return syncV2Answer<{ id: string; action: SyncV2TaskAction }>(
      await postJsonAnswer<unknown>(SYNC_V2_API.tasks, { action, id }, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * Sync 2.0：**跑一轮同步**（一键同步的 v2 执行路径）。
   *
   * 与只读端点同一口径：`available:false` 是正常答案（501 `engine-not-implemented` = 宿主没接运行入口，
   * 503 = 未配置通道 / 参数被拒），原因码原样交回调用方说人话；只有网络失败、超时、
   * 应答连 `available` 都不是才抛。
   *
   * **`sections` 为空不发请求**：由调用方（`runV2SyncAndClassify`）先拦，宿主侧也会 400 ——
   * 两侧都不猜「全部」，因为猜了就是替用户决定动哪些分区。
   */
  async runSyncV2(
    sections: readonly SectionId[],
    options?: { readonly direction?: 'pull' | 'push' | 'bidirectional'; readonly channel?: HostSyncTransportType },
  ): Promise<SyncV2Result<SyncV2RunResponse>> {
    const payload = {
      action: 'run',
      sections,
      ...(options?.direction === undefined ? {} : { direction: options.direction }),
      ...(options?.channel === undefined ? {} : { channel: options.channel }),
    };
    return syncV2Answer<SyncV2RunResponse>(
      await postJsonAnswer<unknown>(SYNC_V2_API.run, payload, this.t, SYNC_OPTS),
      this.t,
      this.syncT,
    );
  }

  /**
   * 重建 git 工作副本（issue #79 的自救入口）。
   *
   * - `relink`：只把 origin / push URL 重指向当前配置地址（非破坏性，不碰工作树与本地提交）；
   * - `adopt`：把当前地址的远端历史合并进工作副本（issue #104：换仓库 / 远端历史被重写后两条历史
   *   不相交，pull --ff-only 永远失败）。不改写本地提交、可 `git revert`，冲突由 host 自动 `merge --abort`；
   * - `reclone`：删除工作副本后重新 clone（**丢弃未上行的本地提交**）→ 必须带 `confirm: true`。
   *
   * 写动作：host 侧过 mutation gate（SAFE MODE / 环境锁）。
   */
  async workdirReset(payload: { mode: 'relink' | 'adopt' | 'reclone'; confirm?: boolean }): Promise<{ ok: boolean; mode: string; workDir: { facts: SyncWorkDirFacts } }> {
    return postJson<{ ok: boolean; mode: string; workDir: { facts: SyncWorkDirFacts } }>(SYNC_API.workdirReset, payload, this.t, SYNC_OPTS);
  }

  /**
   * cloud-sync 借鉴项 ②：连通性自检（**只读**）。
   *
   * 失败回 \`ok:false\` 而非抛错 —— 调用方必须按 \`result.ok\` 分流，把失败当**结论**展示，
   * 不要落进 catch（否则「连不上」会被渲染成崩溃）。
   */
  async probe(payload: SyncPushPayload): Promise<SyncProbeResult> {
    return postJson<SyncProbeResult>(SYNC_API.probe, payload, this.t, SYNC_OPTS);
  }

  /**
   * 分区条目清单（复用 /export-preview；**只读**，不写任何内容）。
   *
   * 用途：同步页的「逐会话勾选」需要单元清单（sessions 的每个会话目录 + 其所属工作区），
   * 而清单的权威来源就是导出预览那条路由（adapter.listUnits()）。类型用 type-only 引入 ——
   * 不会把 api.ts 的运行时依赖带进 bundle，也不会与之形成运行时循环。
   */
  async exportPreview(only?: SectionId[]): Promise<ExportPreviewResponse> {
    return postJson<ExportPreviewResponse>(CONFIG_MANAGER_API.exportPreview, { only }, this.t, SYNC_OPTS);
  }

  /** 推送：导出 portable 分区 → 提交到私有 Git 仓库 → 更新 sync-state */
  async push(payload: SyncPushPayload): Promise<SyncPushReport> {
    return postJson<SyncPushReport>(SYNC_API.push, payload, this.t, SYNC_OPTS);
  }

  /**
   * P0-②：push 前只读预览（「将推送什么」，零写入远端）——body.preview=true 触发。
   *
   * 返回 `SyncPushPreviewView`（不是 engine 的 `SyncPushPreview`）：远端状态读不出时引擎会删掉
   * `remoteSnapshotCount`，缺键必须保成 `undefined`（= 未知），不能被当成 0。
   */
  async pushPreview(payload: SyncPushPayload): Promise<SyncPushPreviewView> {
    return postJson<SyncPushPreviewView>(SYNC_API.push, { ...payload, preview: true }, this.t, SYNC_OPTS);
  }

  /**
   * 「拉取即导入」：把远端快照**落地成本机 ZIP**，返回它的路径。
   * 拿到路径后交给导入向导 —— 与从备份文件导入**同一条路径**（可解锁、可选内容、可回滚），
   * 而不是另造一套"直接写配置"的通道。
   * 与 pull 的区别：pull 只回差异预览（临时 ZIP 用完即删）；本方法真的留下一个文件。
   */
  async download(payload: SyncPullPayload & { name?: string }): Promise<{ ok: boolean; zipPath: string; snapshotId: string }> {
    return postJson<{ ok: boolean; zipPath: string; snapshotId: string }>(SYNC_API.download, payload, this.t, SYNC_OPTS);
  }

  /**
   * 删除**远端**的一份快照（产物库「远端快照 → 删除」，不可恢复）。
   *
   * 只动远端：本机配置与同步基线都不变（宿主 `SyncEngine.deleteSnapshot`）；
   * 远端不存在时同样返回成功（transport 契约：不存在视为成功）。
   */
  async deleteSnapshot(payload: SyncPushPayload & { snapshotId: string }): Promise<{ ok: boolean; snapshotId: string }> {
    return postJson<{ ok: boolean; snapshotId: string }>(SYNC_API.snapshotDelete, payload, this.t, SYNC_OPTS);
  }

  /** GitHub OAuth device flow：发起登录，返回一次性用户码 + 授权页 URL + flowId */
  async githubStart(): Promise<GithubDeviceFlowStartResponse> {
    return postJson<GithubDeviceFlowStartResponse>(SYNC_API.githubStart, {}, this.t, SYNC_OPTS);
  }

  /** GitHub OAuth device flow：凭 flowId 轮询授权结果（成功时 token 已由 Host 写入 credentials） */
  async githubPoll(flowId: string): Promise<GithubPollResponse> {
    return postJson<GithubPollResponse>(SYNC_API.githubPoll, { flowId }, this.t, SYNC_OPTS);
  }

  /** GitHub OAuth device flow：取消（丢弃宿主侧登记，零副作用） */
  async githubCancel(flowId: string): Promise<{ ok: boolean }> {
    return postJson<{ ok: boolean }>(SYNC_API.githubCancel, { flowId }, this.t, SYNC_OPTS);
  }

  /** GitHub token 有效性校验（判定「是否已登录」：token 存在且 GitHub API 接受；
   *  401 → valid:false 引导重新登录；非 401 错误向上抛，UI 兜底不误判登出） */
  async githubValidate(): Promise<GithubValidateResponse> {
    return postJson<GithubValidateResponse>(SYNC_API.githubValidate, {}, this.t, SYNC_OPTS);
  }

  /** 列出当前 GitHub 用户可见的仓库（供「选择已有仓库」下拉；只读，不改任何状态）。
   *  未登录 / token 失效 → 401，由调用方按「先登录」引导处理。 */
  async githubListRepositories(): Promise<GithubRepositoriesResponse> {
    return getJson<GithubRepositoriesResponse>(SYNC_API.githubRepositories, this.t, SYNC_OPTS);
  }

  /** 新建仓库并返回其信息（供「新建仓库」表单；**宿主强制私有**，
   *  描述为空则不传该字段）。名称非法 / 已存在 → 422，由调用方展示原因。 */
  async githubCreateRepository(name: string, description = ''): Promise<GithubCreateRepositoryResponse> {
    return postJson<GithubCreateRepositoryResponse>(
      SYNC_API.githubRepositories,
      repoCreateBody(name, description),
      this.t,
      SYNC_OPTS,
    );
  }

  /** 列出指定 Git 托管方下当前用户的私有仓库（github / gitcode / gitee / gitlab）。 */
  async gitListRepositories(host: string): Promise<GithubRepositoriesResponse> {
    const query = `?host=${encodeURIComponent(host)}`;
    return getJson<GithubRepositoriesResponse>(`${SYNC_API.gitRepositories}${query}`, this.t, SYNC_OPTS);
  }

  /** 在指定 Git 托管方下创建私有仓库（宿主强制私有）。 */
  async gitCreateRepository(host: string, name: string, description = ''): Promise<GithubCreateRepositoryResponse> {
    return postJson<GithubCreateRepositoryResponse>(
      SYNC_API.gitRepositories,
      { ...repoCreateBody(name, description), host },
      this.t,
      SYNC_OPTS,
    );
  }

  /** 同步历史：列出本地祖先快照 + 自动同步执行记录（按 createdAt 倒序合并）。 */
  async history(): Promise<SyncHistoryResponse> {
    return getJson<SyncHistoryResponse>(SYNC_API.history, this.t, SYNC_OPTS);
  }

  /** 远端历史快照列表（供「选择历史快照」下拉）。 */
  async snapshotsList(payload: SyncPushPayload): Promise<SyncSnapshotsListResponse> {
    return postJson<SyncSnapshotsListResponse>(SYNC_API.snapshotsList, payload, this.t, SYNC_OPTS);
  }

  /** 一键同步第一步：拉取 → 差异确认会话（items 逐项确认，暂不导入）。 */
  async sync(payload: SyncStartPayload): Promise<SyncStartResponse> {
    return postJson<SyncStartResponse>(SYNC_API.sync, payload, this.t, SYNC_OPTS);
  }

  /** 一键同步第二步：按用户对差异项的逐项决策执行导入。 */
  async applyItems(payload: ApplyItemsPayload): Promise<ApplyItemsResponse> {
    return postJson<ApplyItemsResponse>(SYNC_API.applyItems, payload, this.t, SYNC_OPTS);
  }

  /** 取消/清理差异确认会话（丢弃临时 ZIP，零副作用）。 */
  async cancel(syncSessionId: string): Promise<{ ok: boolean }> {
    return postJson<{ ok: boolean }>(SYNC_API.cancel, { syncSessionId }, this.t, SYNC_OPTS);
  }

  /** 自动同步状态（GET /sync/autosync 返回全部通道的 { git, webdav }，各自独立）。 */
  async autosyncStatusAll(): Promise<Record<SyncTransportType, AutosyncStatusResponse>> {
    return getJson<Record<SyncTransportType, AutosyncStatusResponse>>(SYNC_API.autosync, this.t, SYNC_OPTS);
  }

  /** 自动同步状态（指定通道；从全部通道状态中取）。 */
  async autosyncStatus(transport: SyncTransportType = 'git'): Promise<AutosyncStatusResponse> {
    const all = await this.autosyncStatusAll();
    return all[transport];
  }

  /** 自动同步配置更新（POST /sync/autosync；payload.transport 指定目标通道）。 */
  async autosyncUpdate(payload: AutosyncUpdatePayload): Promise<AutosyncStatusResponse> {
    return postJson<AutosyncStatusResponse>(SYNC_API.autosync, payload, this.t, SYNC_OPTS);
  }

  /**
   * 立即运行一轮自动同步（POST /sync/autosync/run）：unlanded / 失败分区的重试入口。
   *
   * 与定时轮**同一份实现**（宿主 `scheduler.runOnce`），因此保留该通道的 `rollbackOnError`
   * 语义 —— 关掉回滚后部分落地的分区，走这条路能把剩下的部分补齐，且不需要人工重走一遍
   * 「合并 → 逐项确认」。手动一键同步（`runSyncSmart` → `applyItems`）也能关掉整体回滚（确认屏
   * 的开关，缺省仍开），但它要人工确认、且只对那一份子计划生效；无人值守的补跑用这条。
   *
   * 超时 300 s 是刻意的：**服务端同步等待一整轮**（内部单轮上限 120 s，还会按 pendingTriggers
   * 串行补跑 —— 一条请求可能等于 N 轮），所以上限必须高于单轮；套同步族的 8 s 快速失败档只会
   * 得到一堆「超时但实际成功」的假失败。**超时只代表本次请求没等到回执**：宿主可能仍在写盘，
   * 再点一次会得到 skipped/running —— 那是「还在跑」，不是「坏了」。
   * **不改 SYNC_OPTS**：只读查询仍靠那份短档。
   *
   * `status: 'skipped'` 不是失败：`skipReason: 'disabled'` = 通道未开启、`'running'` = 已有轮在跑，
   * 调用方按结论展示即可（宿主把这两种都当合法结论回 200）。
   */
  async autosyncRun(transport: SyncTransportType = 'git'): Promise<AutosyncRunResult> {
    return postJson<AutosyncRunResult>(SYNC_API.autosyncRun, { transport }, this.t, { ...SYNC_OPTS, timeoutMs: 300_000 });
  }

  /** 保存同步分区选择（POST /sync/selection）：模式 + 勾选分区持久化到 Host。
   *  自动同步调度器与手动 push 共用此配置（刷新/重启后仍然生效）。 */
  async saveSelection(payload: SyncSelectionPayload): Promise<SyncSelectionPayload> {
    return postJson<SyncSelectionPayload>(SYNC_API.selection, payload, this.t, SYNC_OPTS);
  }

  /** 保存同步通道配置（POST /sync/config）：url/username/password（git: repoUrl/token）持久化。
   *  password/token 经 Host 写入 DSH credentials（值永不回传）；返回凭据布尔供 UI 刷新徽章。 */
  async saveConfig(payload: SyncPushPayload): Promise<SyncConfigSaveResponse> {
    return postJson<SyncConfigSaveResponse>(SYNC_API.config, payload, this.t, SYNC_OPTS);
  }

  /** 断开同步通道配置（POST /sync/config 带 clear:true）：删除该通道的配置、凭据（token / 口令 /
   *  加密·解密密码）与自动同步开关。用户要求：配置过的通道必须能删掉，否则一条打不通的通道
   *  会永久占位，产物库远端源与自动同步只能一直报读取失败。**只解除本机绑定**，远端数据不动。 */
  async clearChannel(channel: SyncTransportType): Promise<SyncChannelClearResponse> {
    return postJson<SyncChannelClearResponse>(SYNC_API.config, { transport: channel, clear: true }, this.t, SYNC_OPTS)
  }

  /** 保存插件 UI 偏好（POST /sync/ui-prefs）：当前为上次选择的同步通道（ui-prefs.json，
   *  随 self 分区进导出备份）。纯偏好无 secret；失败由调用方静默降级（localStorage 兜底）。 */
  async saveUiPrefs(payload: { lastSyncChannel?: SyncTransportType }): Promise<{ ok: boolean; lastSyncChannel?: SyncTransportType }> {
    return postJson<{ ok: boolean; lastSyncChannel?: SyncTransportType }>(SYNC_API.uiPrefs, payload, this.t, SYNC_OPTS);
  }

  /** 一键回滚：按 restoreId 调用 backup→rollback（full=false 时 failed 列出未回滚项与人工提示） */
  async rollback(payload: { restoreId: string }): Promise<SyncRollbackResponse> {
    return postJson<SyncRollbackResponse>(SYNC_API.rollback, payload, this.t, SYNC_OPTS);
  }

  /**
   * T-ui-merge：远程合并**只读**预览（三方合并 + 冲突清单 + 摘要），零写入。
   *
   * 与 /sync/sync 的区别：这里不做导入计划、不登记同步会话，只回答「远端与本地差在哪、
   * 哪些分区需要我裁决」；密码只在请求体内传输（宿主绝不回传/落日志）。
   */
  async mergePreview(payload: MergePreviewPayload = {}): Promise<MergePreviewResponse> {
    return postJson<MergePreviewResponse>(SYNC_API.mergePreview, payload, this.t, SYNC_OPTS);
  }

  /** Phase 7 迁移前咨询（只读健康评分 + 建议）：对远端快照生成咨询报告。 */
  async consult(input: SyncPushPayload & { type: 'remote-snapshot'; id: string; snapshotId?: string }): Promise<ConsultReport> {
    return postJson<ConsultReport>(CONFIG_MANAGER_API.consult, input, this.t, SYNC_OPTS);
  }
}
