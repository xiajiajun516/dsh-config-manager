/**
 * 统一同步命名空间 · 界面纯逻辑（零 React / 零 DOM，node 可测）。
 *
 * 口径来自 `docs/plans/2026-12-22-sync-git-shared-branch/implementation_plan.md` §6 与
 * `docs/plans/2026-12-22-sync-cloud-unified-namespace/implementation_plan.md` §6（用户方案 1：
 * 单通道紧凑单行；多通道按 Git → WebDAV → S3 → Gist 每行一个已配置通道，各自状态/blocked 原因/迁移入口）。
 *
 * 这里只做：解析（兼容旧单 view 与新 `{views:[…]}`）、排序/过滤、行展示模型（文案键）、
 * blocked 机器码映射、计数格式、迁移错误归类、Git 分支校验（与后端 `normalizeGitBranch` 同规则）。
 * 网络、Toast、弹窗状态由 React 壳（`use-sync-namespace.ts`）装配。
 */
import { SYNC_CHANNELS } from '../../utils/shared-constants.ts'

export type SyncNamespaceChannel = 'git' | 'webdav' | 's3' | 'gist'
export type SyncNamespaceMode = 'unified' | 'legacy' | 'unsupported' | 'error'

/** 已配置通道的固定展示顺序（未配置通道不显示）；复用唯一事实源 `SYNC_CHANNELS`，不另立镜像。 */
export const SYNC_NAMESPACE_CHANNEL_ORDER: readonly SyncNamespaceChannel[] = SYNC_CHANNELS

export interface SyncNamespaceLocation {
  readonly kind: 'git-branch' | 'webdav-collection' | 's3-prefix'
  readonly label: string
  readonly branch?: string
  readonly path?: string
}

export interface SyncNamespaceLegacy {
  readonly present: boolean
  readonly location: SyncNamespaceLocation
  readonly canMigrate: boolean
  readonly reason?: string
}

export interface SyncNamespaceView {
  readonly channel: SyncNamespaceChannel
  readonly mode: SyncNamespaceMode
  readonly reason?: string
  /** 当前远端位置是否存在 v2 清单（旧响应缺省按 true：不误报未初始化） */
  readonly initialized: boolean
  /** 当前 origin 的本机 baseline 状态（旧响应缺省按 'none'：不误报 unowned） */
  readonly baseline: SyncNamespaceBaselineState
  readonly active: SyncNamespaceLocation | null
  readonly target: SyncNamespaceLocation | null
  readonly configuredBranch: string | null
  readonly legacy: SyncNamespaceLegacy | null
}

export type SyncNamespaceBaselineState = 'matched' | 'none' | 'unowned'

/** `POST /sync/v2/namespace` baseline-reset-preview 的载荷。 */
export interface SyncNamespaceBaselineResetPreview {
  readonly channel: SyncNamespaceChannel
  readonly status: 'ready' | 'blocked'
  readonly blockedReason?: string
  readonly planId?: string
}

/** `POST /sync/v2/namespace` baseline-reset-apply 的载荷。 */
export interface SyncNamespaceBaselineResetResult {
  readonly channel: SyncNamespaceChannel
  readonly status: 'reset'
  readonly reset: true
}

export interface SyncNamespaceMigrationPreview {
  readonly planId: string
  readonly channel: SyncNamespaceChannel
  readonly from: SyncNamespaceLocation
  readonly to: SyncNamespaceLocation
  readonly status: 'ready' | 'already-unified' | 'blocked'
  readonly blockedReason?: string
  readonly objects: number | null
  readonly bytes: number | null
}

export interface SyncNamespaceMigrationResult {
  readonly channel: SyncNamespaceChannel
  readonly from: SyncNamespaceLocation
  readonly to: SyncNamespaceLocation
  readonly migrated: boolean
  readonly status: 'migrated' | 'already-unified'
  readonly objects: number | null
  readonly bytes: number | null
  readonly legacyKept: true
}

/** 界面用到的同步命名空间文案键（全部在 `src/client/sync/sync-locales.ts` 的 zh/en 成对登记）。 */
export type SyncNamespaceTextKey =
  | 'channel.git' | 'channel.webdav' | 'channel.s3' | 'channel.gist'
  | 'syncV2.namespace.unknown'
  | 'syncV2.namespace.mode.unified' | 'syncV2.namespace.mode.legacy'
  | 'syncV2.namespace.mode.unsupported' | 'syncV2.namespace.mode.error'
  | 'syncV2.namespace.mode.unifiedUninitialized'
  | 'syncV2.namespace.baselineUnownedHint' | 'syncV2.namespace.baselineUnownedHintTitle'
  | 'syncV2.namespace.resetBaseline' | 'syncV2.namespace.resetTitle'
  | 'syncV2.namespace.resetIntro' | 'syncV2.namespace.resetConfirm'
  | 'syncV2.namespace.resetSuccess' | 'syncV2.namespace.resetTitleBlocked'
  | 'syncV2.namespace.resetApplying' | 'syncV2.namespace.resetRechecking'
  | 'syncV2.namespace.resetPlanChanged' | 'syncV2.namespace.resetFailed'
  | 'syncV2.namespace.resetBlocked.noLegacyBaseline'
  | 'syncV2.namespace.resetBlocked.remoteHasV2'
  | 'syncV2.namespace.resetBlocked.baselineCorrupt'
  | 'syncV2.namespace.resetBlocked.generic'
  | 'syncV2.namespace.branch.auto' | 'syncV2.namespace.branch.explicit'
  | 'syncV2.namespace.branch.autoTitle' | 'syncV2.namespace.branch.explicitTitle'
  | 'syncV2.namespace.loc.git' | 'syncV2.namespace.loc.gitNoPath'
  | 'syncV2.namespace.loc.webdav' | 'syncV2.namespace.loc.s3'
  | 'syncV2.namespace.legacyNoticeShort' | 'syncV2.namespace.legacyNotice'
  | 'syncV2.namespace.legacyLeftover' | 'syncV2.namespace.legacyLeftoverTitle'
  | 'syncV2.namespace.unsupportedNotice' | 'syncV2.namespace.rowReadFailed'
  | 'syncV2.namespace.error.configInvalid' | 'syncV2.namespace.error.configInvalidTitle'
  | 'syncV2.namespace.rechecking'
  | 'syncV2.namespace.migrate' | 'syncV2.namespace.migrateCloud'
  | 'syncV2.namespace.objectsCount' | 'syncV2.namespace.objectsUnknown'
  | 'syncV2.namespace.bytesUnknown'
  | 'syncV2.namespace.blocked.branchExplicit' | 'syncV2.namespace.blocked.branchExplicitShort'
  | 'syncV2.namespace.blocked.defaultBranchUnknown' | 'syncV2.namespace.blocked.defaultBranchUnknownShort'
  | 'syncV2.namespace.blocked.targetHasDifferentV2' | 'syncV2.namespace.blocked.targetHasDifferentV2Short'
  | 'syncV2.namespace.blocked.targetHasOtherData' | 'syncV2.namespace.blocked.targetHasOtherDataShort'
  | 'syncV2.namespace.blocked.legacyMissing' | 'syncV2.namespace.blocked.legacyMissingShort'
  | 'syncV2.namespace.blocked.channelUnsupported' | 'syncV2.namespace.blocked.channelUnsupportedShort'
  | 'syncV2.namespace.blocked.channelUnconfigured' | 'syncV2.namespace.blocked.channelUnconfiguredShort'
  | 'syncV2.namespace.blocked.generic' | 'syncV2.namespace.blocked.genericShort'

export type SyncNamespaceText = (key: SyncNamespaceTextKey, params?: Record<string, string>) => string

export const CHANNEL_SHORT_NAMES: Record<SyncNamespaceChannel, string> = {
  git: 'Git',
  webdav: 'WebDAV',
  s3: 'S3',
  gist: 'Gist',
}

export const CHANNEL_NAME_KEYS: Record<SyncNamespaceChannel, SyncNamespaceTextKey> = {
  git: 'channel.git',
  webdav: 'channel.webdav',
  s3: 'channel.s3',
  gist: 'channel.gist',
}

export function namespaceChannelShort(channel: SyncNamespaceChannel): string {
  return CHANNEL_SHORT_NAMES[channel]
}

export function namespaceChannelNameKey(channel: SyncNamespaceChannel): SyncNamespaceTextKey {
  return CHANNEL_NAME_KEYS[channel]
}

/** 数据位置卡的启用判定来源（`/sync/status` 的最小子集；结构类型，旧宿主缺省安全）。 */
export interface NamespaceCardStatusLike {
  configured?: boolean
  configIssues?: readonly unknown[] | null
}

/**
 * 数据位置卡是否应启用（读取 namespace 并渲染）：
 *  - `configured === true`：有已保存且可读的通道配置；
 *  - 或 `configIssues` 非空：存在已配置但读取/校验失败的通道（单通道被 SEC-01 拒绝时宿主返回
 *    `configured:false` + `configIssues:[…]`，namespace 会给出 `mode:'error'`/`reason:'config-invalid'` 行，
 *    不能整卡静默消失）。
 *
 * 只读取 `configIssues.length` 是否非零，绝不消费条目的 message 字段（可能含被拒 URL/路径）。
 */
export function namespaceCardEnabled(status: NamespaceCardStatusLike | null | undefined): boolean {
  if (status === null || status === undefined) return false
  if (status.configured === true) return true
  return Array.isArray(status.configIssues) && status.configIssues.length > 0
}

/**
 * 成功同步后的显式刷新 token 判定：仅当 `enabled` 且 `refreshNonce` 相对上一次确实变化时，
 * 才应发起一次新的 namespace 读取。不看 `refreshSignal` 上升沿、也不看是否有请求在途
 * （调用方的 `loadSeqRef` 负责丢弃迟到响应）。
 */
export function namespaceNonceChanged(
  previous: number | undefined,
  next: number | undefined,
  enabled: boolean,
): boolean {
  if (!enabled) return false
  if (next === undefined) return false
  return previous !== next
}

/* ------------------------------------------------------------ 解析 / 归一 */

const CHANNELS: readonly SyncNamespaceChannel[] = SYNC_CHANNELS
const LOCATION_KINDS = ['git-branch', 'webdav-collection', 's3-prefix'] as const
const MODES = ['unified', 'legacy', 'unsupported', 'error'] as const
const BASELINE_STATES = ['matched', 'none', 'unowned'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseLocation(raw: unknown): SyncNamespaceLocation | null {
  if (!isRecord(raw)) return null
  const kind = raw['kind']
  if (typeof kind !== 'string' || !(LOCATION_KINDS as readonly string[]).includes(kind)) return null
  const label = raw['label']
  if (typeof label !== 'string' || label.trim() === '') return null
  const branch = raw['branch']
  const path = raw['path']
  return {
    kind: kind as SyncNamespaceLocation['kind'],
    label,
    ...(typeof branch === 'string' && branch !== '' ? { branch } : {}),
    ...(typeof path === 'string' && path !== '' ? { path } : {}),
  }
}

function parseLegacy(raw: unknown): SyncNamespaceLegacy | null {
  if (!isRecord(raw)) return null
  const location = parseLocation(raw['location'])
  if (location === null || typeof raw['present'] !== 'boolean') return null
  const reason = raw['reason']
  return {
    present: raw['present'],
    location,
    canMigrate: raw['canMigrate'] === true,
    ...(typeof reason === 'string' && reason !== '' ? { reason } : {}),
  }
}

function normalizeView(raw: unknown): SyncNamespaceView | null {
  if (!isRecord(raw)) return null
  const channel = raw['channel']
  if (typeof channel !== 'string' || !(CHANNELS as readonly string[]).includes(channel)) return null
  const rawMode = raw['mode']
  const knownMode = typeof rawMode === 'string' && (MODES as readonly string[]).includes(rawMode)
  const rawReason = raw['reason']
  const reason = typeof rawReason === 'string' && rawReason.trim() !== '' ? rawReason.trim() : undefined
  const configuredBranch = raw['configuredBranch']
  const rawInitialized = raw['initialized']
  // 旧宿主缺 initialized 时按 true（不把已初始化误报成「尚无 v2 数据」）。
  const initialized = typeof rawInitialized === 'boolean' ? rawInitialized : true
  const rawBaseline = raw['baseline']
  // 旧宿主缺 baseline 时按 'none'（不误报「本机有旧 v2 基线」）。
  const baseline: SyncNamespaceBaselineState = typeof rawBaseline === 'string'
    && (BASELINE_STATES as readonly string[]).includes(rawBaseline)
    ? rawBaseline as SyncNamespaceBaselineState
    : 'none'
  return {
    channel: channel as SyncNamespaceChannel,
    // 未知 mode 按读取失败兜底（不冒充「统一」也不冒充「未配置」）。
    mode: knownMode ? rawMode as SyncNamespaceMode : 'error',
    ...(knownMode ? (reason === undefined ? {} : { reason }) : { reason: 'invalid-mode' }),
    initialized,
    baseline,
    active: parseLocation(raw['active']),
    target: parseLocation(raw['target']),
    configuredBranch: typeof configuredBranch === 'string' ? configuredBranch : null,
    legacy: parseLegacy(raw['legacy']),
  }
}

function candidatesOf(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (!isRecord(payload)) return []
  if ('views' in payload) {
    const views = payload['views']
    if (Array.isArray(views)) return views
    if (isRecord(views)) return Object.values(views)
    return []
  }
  if (typeof payload['channel'] === 'string') return [payload]
  // 宽松兜底：无 `views` 包装的「通道 → view」映射（仅当至少看起来像 view 时）。
  const values = Object.values(payload)
  return values.some((value) => isRecord(value) && typeof value['channel'] === 'string') ? values : []
}

/**
 * 解析 `GET /sync/v2/namespace` 的 `data`：
 *  - 新形状 `{ views: SyncV2NamespaceView[] }`（或映射）；
 *  - 旧形状：单个 `SyncV2NamespaceView`（带 `channel` 的载荷）；
 *  - 裸数组（宽松兼容）。
 * 结果按 Git → WebDAV → S3 → Gist 排序、同通道去重（保留首项）；
 * `channel-unconfigured` 不展示（数据位置卡只呈现已配置通道）；空/缺 views 返回 `[]` 不崩。
 */
export function parseSyncNamespaceViews(payload: unknown): SyncNamespaceView[] {
  const byChannel = new Map<SyncNamespaceChannel, SyncNamespaceView>()
  for (const candidate of candidatesOf(payload)) {
    const view = normalizeView(candidate)
    if (view === null) continue
    if (view.reason === 'channel-unconfigured') continue
    if (!byChannel.has(view.channel)) byChannel.set(view.channel, view)
  }
  return SYNC_NAMESPACE_CHANNEL_ORDER
    .map((channel) => byChannel.get(channel))
    .filter((view): view is SyncNamespaceView => view !== undefined)
}

/* ------------------------------------------------------------ blocked / 文案键 */

export interface SyncNamespaceBlockedKeys {
  full: SyncNamespaceTextKey
  short: SyncNamespaceTextKey
}

const BLOCKED_KEYS: Record<string, SyncNamespaceBlockedKeys> = {
  'branch-explicit': {
    full: 'syncV2.namespace.blocked.branchExplicit',
    short: 'syncV2.namespace.blocked.branchExplicitShort',
  },
  'default-branch-unknown': {
    full: 'syncV2.namespace.blocked.defaultBranchUnknown',
    short: 'syncV2.namespace.blocked.defaultBranchUnknownShort',
  },
  'target-has-different-v2': {
    full: 'syncV2.namespace.blocked.targetHasDifferentV2',
    short: 'syncV2.namespace.blocked.targetHasDifferentV2Short',
  },
  'target-has-other-data': {
    full: 'syncV2.namespace.blocked.targetHasOtherData',
    short: 'syncV2.namespace.blocked.targetHasOtherDataShort',
  },
  'legacy-missing': {
    full: 'syncV2.namespace.blocked.legacyMissing',
    short: 'syncV2.namespace.blocked.legacyMissingShort',
  },
  'channel-unsupported': {
    full: 'syncV2.namespace.blocked.channelUnsupported',
    short: 'syncV2.namespace.blocked.channelUnsupportedShort',
  },
  'channel-unconfigured': {
    full: 'syncV2.namespace.blocked.channelUnconfigured',
    short: 'syncV2.namespace.blocked.channelUnconfiguredShort',
  },
}

/** 机器码 → 文案；未知码/缺省给通用文案（绝不渲染裸码）。 */
export function namespaceBlockedText(
  code: string | null | undefined,
  t: SyncNamespaceText,
  variant: 'full' | 'short' = 'full',
): string {
  const keys = code === undefined || code === null ? undefined : BLOCKED_KEYS[code]
  if (keys !== undefined) return t(keys[variant])
  return t(variant === 'short' ? 'syncV2.namespace.blocked.genericShort' : 'syncV2.namespace.blocked.generic')
}

export interface SyncNamespaceLocationText {
  text: string
  title: string
}

/** 位置摘要：Git `分支 <branch> · <path>`；WebDAV `路径 <path>`；S3 `前缀 <path>`（通用按 kind/label/path）。 */
export function namespaceLocationText(
  location: SyncNamespaceLocation | null,
  channel: SyncNamespaceChannel,
  t: SyncNamespaceText,
): SyncNamespaceLocationText {
  if (location === null) {
    const unknown = t('syncV2.namespace.unknown')
    return { text: unknown, title: unknown }
  }
  if (channel === 'git' || location.kind === 'git-branch') {
    const branch = location.branch ?? location.label
    const path = location.path ?? ''
    const text = path === ''
      ? t('syncV2.namespace.loc.gitNoPath', { branch })
      : t('syncV2.namespace.loc.git', { branch, path })
    return { text, title: text }
  }
  const path = location.path ?? location.label
  const text = channel === 's3' || location.kind === 's3-prefix'
    ? t('syncV2.namespace.loc.s3', { path })
    : t('syncV2.namespace.loc.webdav', { path })
  return { text, title: text }
}

/* ------------------------------------------------------------ 行展示模型 */

export type SyncNamespaceRowAction =
  | { kind: 'migrate'; labelKey: SyncNamespaceTextKey; title: string }
  | { kind: 'blocked'; labelKey: SyncNamespaceTextKey; title: string }
  | { kind: 'reset-baseline'; labelKey: SyncNamespaceTextKey; title: string }
  | { kind: 'none' }

export interface SyncNamespaceRowModel {
  channel: SyncNamespaceChannel
  channelShort: string
  channelNameKey: SyncNamespaceTextKey
  mode: SyncNamespaceMode
  tone: 'normal' | 'warn' | 'error'
  badgeKey: SyncNamespaceTextKey
  badgeKind: 'ok' | 'warn' | 'neutral' | 'error'
  location: string
  locationTitle: string
  branchChip: 'auto' | 'explicit' | null
  branchChipKey: SyncNamespaceTextKey | null
  branchChipTitleKey: SyncNamespaceTextKey | null
  hint: string | null
  hintTitle: string | null
  action: SyncNamespaceRowAction
}

const MODE_BADGE: Record<SyncNamespaceMode, { key: SyncNamespaceTextKey; kind: SyncNamespaceRowModel['badgeKind'] }> = {
  unified: { key: 'syncV2.namespace.mode.unified', kind: 'ok' },
  legacy: { key: 'syncV2.namespace.mode.legacy', kind: 'warn' },
  unsupported: { key: 'syncV2.namespace.mode.unsupported', kind: 'neutral' },
  error: { key: 'syncV2.namespace.mode.error', kind: 'error' },
}

/** 单行展示模型：纯函数，调用方只渲染。 */
export function namespaceRowModel(view: SyncNamespaceView, t: SyncNamespaceText): SyncNamespaceRowModel {
  const channel = view.channel
  const badge = MODE_BADGE[view.mode]
  const legacy = view.legacy
  const activeLocation = view.active ?? (view.mode === 'legacy' ? legacy?.location ?? null : null)
  const loc = namespaceLocationText(activeLocation, channel, t)
  const migrateLabelKey: SyncNamespaceTextKey = channel === 'git'
    ? 'syncV2.namespace.migrate'
    : 'syncV2.namespace.migrateCloud'

  let branchChip: SyncNamespaceRowModel['branchChip'] = null
  let branchChipKey: SyncNamespaceRowModel['branchChipKey'] = null
  let branchChipTitleKey: SyncNamespaceRowModel['branchChipTitleKey'] = null
  if (channel === 'git' && view.mode === 'unified' && view.active !== null) {
    const explicit = view.configuredBranch !== null && view.configuredBranch.trim() !== ''
    branchChip = explicit ? 'explicit' : 'auto'
    branchChipKey = explicit ? 'syncV2.namespace.branch.explicit' : 'syncV2.namespace.branch.auto'
    branchChipTitleKey = explicit ? 'syncV2.namespace.branch.explicitTitle' : 'syncV2.namespace.branch.autoTitle'
  }

  let hint: string | null = null
  let hintTitle: string | null = null
  let action: SyncNamespaceRowAction = { kind: 'none' }
  let tone: SyncNamespaceRowModel['tone'] = 'normal'

  if (view.mode === 'legacy') {
    tone = 'warn'
    if (legacy?.canMigrate === true) {
      hint = t('syncV2.namespace.legacyNoticeShort')
      hintTitle = t('syncV2.namespace.legacyNotice')
      action = { kind: 'migrate', labelKey: migrateLabelKey, title: hintTitle }
    } else {
      hint = namespaceBlockedText(legacy?.reason, t, 'short')
      hintTitle = namespaceBlockedText(legacy?.reason, t, 'full')
      action = { kind: 'blocked', labelKey: migrateLabelKey, title: hintTitle }
    }
  } else if (view.mode === 'unified') {
    if (view.initialized === false && view.baseline === 'unowned') {
      // 远端尚无 v2 清单 + 本机存在无主旧 v2 基线：给出显式「重新开始…」入口（只重置本机旧基线，远端不动）。
      tone = 'warn'
      hint = t('syncV2.namespace.baselineUnownedHint')
      hintTitle = t('syncV2.namespace.baselineUnownedHintTitle')
      action = { kind: 'reset-baseline', labelKey: 'syncV2.namespace.resetBaseline', title: hintTitle }
    } else if (view.initialized === false) {
      hint = t('syncV2.namespace.mode.unifiedUninitialized')
      hintTitle = hint
    } else if (legacy?.present === true && legacy.reason !== 'already-unified') {
      tone = 'warn'
      hint = t('syncV2.namespace.legacyLeftover')
      hintTitle = t('syncV2.namespace.legacyLeftoverTitle')
    }
    if (view.initialized !== false && legacy?.canMigrate === true) {
      hint ??= t('syncV2.namespace.legacyNoticeShort')
      hintTitle ??= t('syncV2.namespace.legacyNotice')
      action = { kind: 'migrate', labelKey: migrateLabelKey, title: hintTitle }
    }
  } else if (view.mode === 'unsupported') {
    hint = t('syncV2.namespace.unsupportedNotice')
    hintTitle = hint
  } else {
    tone = 'error'
    if (view.reason === 'config-invalid') {
      // 同步队多通道 API：已配置但配置读取/校验失败的通道返回 mode:'error' reason:'config-invalid'（不得静默消失）。
      hint = t('syncV2.namespace.error.configInvalid')
      hintTitle = t('syncV2.namespace.error.configInvalidTitle')
    } else {
      hint = t('syncV2.namespace.rowReadFailed')
      hintTitle = hint
    }
  }

  return {
    channel,
    channelShort: namespaceChannelShort(channel),
    channelNameKey: namespaceChannelNameKey(channel),
    mode: view.mode,
    tone,
    badgeKey: view.mode === 'unified' && view.initialized === false
      ? 'syncV2.namespace.mode.unifiedUninitialized'
      : badge.key,
    badgeKind: badge.kind,
    location: loc.text,
    locationTitle: loc.title,
    branchChip,
    branchChipKey,
    branchChipTitleKey,
    hint,
    hintTitle,
    action,
  }
}

/* ------------------------------------------------------------ 计数 / 错误 */

/** `内容` 行的对象数/字节：null = 未知（0 是有效值）；两者都未知只显示「未知」。 */
export function namespaceCountsText(
  objects: number | null | undefined,
  bytes: number | null | undefined,
  t: SyncNamespaceText,
  formatBytes: (bytes: number) => string,
): string {
  const hasObjects = typeof objects === 'number' && Number.isFinite(objects)
  const hasBytes = typeof bytes === 'number' && Number.isFinite(bytes)
  if (!hasObjects && !hasBytes) return t('syncV2.namespace.unknown')
  const objectsText = hasObjects ? t('syncV2.namespace.objectsCount', { objects: String(objects) }) : t('syncV2.namespace.objectsUnknown')
  const bytesText = hasBytes ? formatBytes(bytes) : t('syncV2.namespace.bytesUnknown')
  return `${objectsText} · ${bytesText}`
}

export type SyncNamespaceMigrationErrorKind = 'plan-changed' | 'blocked' | 'unsupported' | 'unconfigured' | 'other'

/**
 * 迁移请求错误归类：同时接受 `SyncV2Result` 的 unavailable 分支 `{available:false, reason, detail}` 与
 * 抛出的 `ConfigManagerApiError`（`status` / `message`）。未知形态归 `other`，由调用方 redact 后展示。
 */
export function namespaceMigrationErrorKind(error: unknown): SyncNamespaceMigrationErrorKind {
  if (error === null || error === undefined) return 'other'
  const rec = typeof error === 'object' ? error as Record<string, unknown> : null
  const detail = rec !== null && typeof rec['detail'] === 'string' ? rec['detail'] : ''
  const message = rec !== null && typeof rec['message'] === 'string'
    ? rec['message']
    : typeof error === 'string'
      ? error
      : ''
  if (detail === 'plan-changed' || /plan-changed/i.test(message)) return 'plan-changed'
  if (detail === 'migration-blocked') return 'blocked'
  if (detail === 'channel-unsupported') return 'unsupported'
  if (detail === 'channel-unconfigured') return 'unconfigured'
  return 'other'
}

/** 错误里可展示的诊断片段（调用方必须再经 redact）。 */
export function namespaceErrorDetail(error: unknown): string {
  if (error === null || error === undefined) return ''
  if (typeof error === 'string') return error
  if (typeof error === 'object') {
    const rec = error as Record<string, unknown>
    for (const key of ['detail', 'message', 'reason'] as const) {
      if (typeof rec[key] === 'string' && rec[key] !== '') return rec[key] as string
    }
  }
  return String(error)
}

/* ------------------------------------------------------------ Git 分支校验 */

export type GitBranchInputCheck = { ok: true; value: string } | { ok: false; reason: 'gitBranchInvalid' }

/**
 * Git 分支名校验（与后端 `src/sync/sync-config.ts` 的 `normalizeGitBranch` 逐条同规则）：
 * trim 后空 = 自动；≤200 字符；不以 `-` 开头、不为 `@`；不含空白/控制字符/`..`/`@{`/`~^:?*[\\`；
 * 每段非空、非 `.`/`..`、不以 `.` 开头、不以 `.` 或 `.lock` 结尾；末尾不为 `/` 或 `.`。
 */
export function validateGitBranchInput(raw: unknown): GitBranchInputCheck {
  if (raw === undefined || raw === null) return { ok: true, value: '' }
  if (typeof raw !== 'string') return { ok: false, reason: 'gitBranchInvalid' }
  const p = raw.trim()
  if (p === '') return { ok: true, value: '' }
  if (p.length > 200 || p.startsWith('-') || p === '@') return { ok: false, reason: 'gitBranchInvalid' }
  if (/[\s\u0000-\u001f\u007f]/.test(p) || p.includes('..') || p.includes('@{')) return { ok: false, reason: 'gitBranchInvalid' }
  if (/[~^:?*[\\]/.test(p)) return { ok: false, reason: 'gitBranchInvalid' }
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') return { ok: false, reason: 'gitBranchInvalid' }
    if (seg.startsWith('.') || seg.endsWith('.') || seg.endsWith('.lock')) return { ok: false, reason: 'gitBranchInvalid' }
  }
  if (p.endsWith('/') || p.endsWith('.')) return { ok: false, reason: 'gitBranchInvalid' }
  return { ok: true, value: p }
}
