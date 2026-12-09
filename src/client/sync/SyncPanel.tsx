/**
 * 同步页（UI v2 §8）。
 *
 * 与 v1 的结构差异只有一条，但它决定了整页的容量：**两个通道卡恒显示**，
 * 不再「选一个通道再看它的设置」。理由（§8 定案）：`autosync` 与 `sync-selection`
 * 本来就**按通道独立**，做成「当前通道」会让用户以为两个通道共用一份选择；
 * 而且配完 Git 回来后发现 WebDAV 的卡消失了，只会被当成 bug。
 * 未配置的通道走**矮态**（≈56px，只有名称 + 未配置徽章 + [配置]），
 * 所以 56 + 176 之后日志仍有 300px 以上，不必做手动折叠。
 *
 * v1 的三处搬移（同一次落地）：
 *  - 同步分区从**页面级一段**移进通道卡（它本就是该通道的设置）；
 *  - 加密 / 解密两张卡收进**通道配置弹窗**（页面高度才装得下两张卡 + 日志）；
 *  - 远端快照行移到**产物库**，本页只留操作日志（SyncLogList）。
 *
 * 其余（通道配置弹窗、GitHub 设备流、一键同步差异确认、回滚、拉取报告）全部保留：
 * - **同步通道卡**：配置状态 + 凭据徽章 + 事实行 + 自动同步行 + 同步内容行 + 动作行；点「配置」
 *   → 弹出**通道配置弹窗**（弹窗体系与市场操作弹窗一致，DESIGN.md §8.12：
 *   dialogMask + dialogCard dialogWide + dialogHeaderRow + dialogClose +
 *   dialogBodyScroll，零新增样式）；
 * - **通道配置弹窗**：通道子 tab（GitHub（git）/ WebDAV）切换，两个通道的
 *   配置表单、自动同步、同步模式、是否加密、远端快照**各自独立**；关闭弹窗
 *   = 放弃本次操作（GitHub 登录流程进行中则一并取消，§8.12 约定）；
 * - GitHub 子 tab：repoUrl（必填）+ 认证 token（可选，写入 DSH credentials 的提示）
 *   + **GitHub OAuth device flow 登录**（登录块跟随 git 通道配置放在弹窗内：
 *   未登录/失效时显示；git 可执行文件固定使用系统 PATH 中的 git）；
 * - WebDAV 子 tab：url + username + password（密码写入 DSH credentials）+ 常见服务器预设；
 * - 私有仓库强制提示横幅（仅 git 子 tab 常驻）；
 * - 推送按钮 → SyncPushReport；拉取按钮 → SyncPullReport.changes 差异摘要；
 * - 一键同步主按钮：拉取 → 差异确认任务面板（SyncMergeTask / SyncConfirmView 逐项确认）→ 确认导入
 *   （apply-items）→ 执行结果 + 一键回滚（restoreId）；「选择历史快照」下拉；
 * - 自动同步设置（按通道）：总开关 + 间隔下拉 + 状态（上次运行 / 下次倒计时）；
 * - 状态行：凭据配置 + 上次同步时间 + 通道（来自 GET /sync/status，组件挂载时加载）。
 *
 * 全部渲染模型来自 ./sync-view.ts 纯函数（node 单测覆盖），组件只做装配；
 * 状态组件内自持（useState），同时经 toSyncStoreSlice() 镜像进模块级 runStore：
 * 模块级单例保证「切 tab 不丢」，sessionStorage 白名单保证「刷新恢复」；
 * token/webdav 密码/加密与解密密码仅内存（state），成功后清空（已写入 DSH
 * credentials），持久化白名单硬性剔除（含 byChannel 内密码类字段），刷新后
 * 清空、需要时重新输入。
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SyncPullReport, SyncPushReport } from '../../sync/sync-engine.ts'
import type { SectionId } from '../../schema/types.ts'
import { Badge, Banner, Button, Card, Checkbox, Spinner } from '../common/ui.tsx'
import { ErrorBanner } from '../common/ErrorBanner.tsx'
import { Select } from '../common/Select.tsx'
import { RefreshIcon } from '../common/Icon.tsx'
import { toast } from '../common/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import { Modal } from '../common/Modal.tsx'
import { copyTextToClipboard } from '../common/clipboard.ts'
import { sectionLabeler } from '../common/section-labels.ts'
import { runStore, toSyncStoreSlice, type SyncConfirmDecisions, type SyncStoreSlice } from '../run-store.ts'
import type {
  AutosyncAutoApplyTier, AutosyncConflictPolicy, AutosyncInterval, SyncApi,
  SyncPushPayload, SyncPushPreviewView, SyncStartResponse, SyncStatusResponse,
} from './sync-api.ts'
import { describeSyncV2Run, runV2SyncAndClassify } from './sync-entry.ts'
import { skipReasonKey } from './history-model.ts'
import { consumeMergeDecision } from './merge-request.ts'
import { reportPreviewFailure } from './preview-failure.ts'
import { savedConfigState } from './config-save-state.ts'
import { formPatchFromStatus, markDirty, resetDirty } from './config-dirty.ts'
import { clearedChannelFormFields, prepareClear, shouldDiscardSaveResult } from './config-clear-guard.ts'
import {
  channelMapOf, channelStateMap, computeGithubLoginView, computeSyncButtons, defaultChannelSyncState,
  githubPollMessage, isClientChannel, pushDoneToastKey, pushPreviewBlocked, pushReportView, readStoredChannel, sectionCountsOf,
  gistSessionsRiskKey,
  initialSyncSections, normalizeSessionsLimit, syncSectionOptions, writeStoredChannel, SYNC_CHANNEL_ORDER,
  failureDetailSuffix, isAutosyncUnavailable,
} from './sync-view.ts'
import type {
  ChannelSyncState, GithubLoginPhase, SyncChannel, SyncSectionOption,
} from './sync-view.ts'
// t42：可测纯逻辑下沉到 src/ui（框架无关、node 可测）；本组件只做装配。
import {
  buildSelectionRequest, buildSyncChannelBody, buildSyncConfigBody, buildSyncPushBody,
  channelBackfillFromStatus, channelRemoteReady, computeEncryptInvalid, encryptToggle,
  githubPollDecision, hasSelectedSections, includeSecretsToggle, isGithubFlowInFlight, pickSyncPrimary, resolveInitialChannel,
  needsSessionInventory, saveQueueOnFlush, saveQueueOnRequest, saveQueueOnSettled, syncChannelSkeletonPlan, toggleSectionSelection,
  validateCloudForm, DEFAULT_S3_PROVIDER,
  SYNC_CONFIG_SAVE_DEBOUNCE_MS,
} from '../../ui/sync-settings-view.ts'
import type { CloudFormIssue, SaveQueueState, SyncChannelSkeletonPlan, SyncFormSnapshot } from '../../ui/sync-settings-view.ts'
// t42 物理拆分：渲染段各自成文件（本领域目录平铺，不新增子目录），主文件只做装配
import { SyncChannelEntryCard } from './SyncChannelEntryCard.tsx'
import { SyncChannelSection } from './SyncChannelSection.tsx'
import { AddChannelCard } from './AddChannelCard.tsx'
import { ChannelConfigDialog } from './ChannelConfigDialog.tsx'
import { ChannelClearConfirmDialog } from './ChannelClearConfirmDialog.tsx'
import { SyncSettingsDialog } from './SyncSettingsDialog.tsx'
import type { SelectionSection } from '../../ui/selection-model.ts'
import type { ExportPreviewResponse } from '../api.ts'
import { WorkDirCard } from './WorkDirCard.tsx'
import { Collapse } from '../common/Motion.tsx'
import { SyncLogList } from './SyncLogList.tsx'
import { UnreadableSnapshotsBanner } from './UnreadableSnapshotsBanner.tsx'
import { SyncProbeRow } from './SyncProbeRow.tsx'
import { PushPreviewCard } from './PushPreviewCard.tsx'
import { PushReportSections } from './PushReportSections.tsx'
import { SyncActivityBar } from './SyncActivityBar.tsx'
import { deviceLabel } from './remote-device-view.ts'
import { SyncV2Section } from './v2/SyncV2Section.tsx'
import { SyncDiffDialog } from './SyncDiffDialog.tsx'
import { SyncRestoreDialog } from './SyncRestoreDialog.tsx'
import { SyncPageTop } from './SyncPageTop.tsx'
import { useSyncLogScroll, useSyncPageTopState } from './use-sync-diff.ts'
import css from '../config-manager.module.css'

export interface SyncPanelProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /**
   * config-manager 命名空间的翻译器：仅用于**分区显示名**（section-labels 的 sectionLabeler）。
   * 分区名只经 common/section-labels.ts 的单一映射，禁止在本文件里另建一套（术语漂移）。
   */
  cmT: TranslateNS<'config-manager'>
}

/** P0-②：push 前预览弹窗的视图数据（持久化切片；非敏感，刷新后可恢复确认态） */
export interface PushPreviewSlice {
  /** 预览结果（null = 尚未取到；`remoteSnapshotCount` 可缺 = 远端快照数未知） */
  preview: SyncPushPreviewView | null
  /** 弹窗是否打开（预览完成后自动打开；确认/关闭后关闭） */
  open: boolean
}

/**
 * 分区选择保存的部分更新：未给出的字段沿用当前通道的既有值（saveSelection 内部合并）。
 * 密码字段单独成组 —— 它们是**唯一**会写进本机凭据库（DSH credentials）的载荷。
 */
interface SelectionPatch {
  sections?: SectionId[]
  sessionsLimit?: number
  /** 会话点名清单（空数组 = 回到「最新 N 个」模式） */
  sessionsInclude?: string[]
  encrypt?: boolean
  includeSecrets?: boolean
  /** 跟随远端删除插件（issue 132；破坏性，缺省关） */
  deletePlugins?: boolean
  /** 恢复时安装/升级插件（issue 152；缺省开，关掉 = 只写配置、不碰插件环境） */
  installPlugins?: boolean
  /** 非空 = 写入本机凭据库（长期复用） */
  encryptPassword?: string
  decryptPassword?: string
  /** 主动删除已保存的密码（优先级高于同字段的写入） */
  clearEncryptPassword?: boolean
  clearDecryptPassword?: boolean
}

interface SyncUiState {
  loading: boolean
  loadError: string | null
  statusInfo: SyncStatusResponse | null
  /** 当前激活通道子 tab（git 默认；webdav 切换显示 WebDAV 表单） */
  channel: SyncChannel
  /** git 通道表单 */
  repoUrl: string
  /** 仓库内子目录前缀（空 = 仓库根；issue 131） */
  gitSubdir: string
  /** 仅内存：成功后清空（已写入 DSH credentials），绝不持久化 */
  token: string
  /** webdav 通道表单 */
  webdavUrl: string
  webdavUsername: string
  /** 仅内存：成功后清空（已写入 DSH credentials），绝不持久化/回显 */
  webdavPassword: string
  /* ---- s3 通道表单（S3 兼容系五家） ---- */
  s3Provider: string
  s3Endpoint: string
  s3Region: string
  s3Bucket: string
  s3Prefix: string
  s3AccessKeyId: string
  s3PathStyle: boolean
  /** 仅内存：成功后清空（已写入 DSH credentials 的 cloudSecretRef 槽位） */
  s3Secret: string
  /* ---- gist 通道表单 ---- */
  gistId: string
  gistApiBaseUrl: string
  gistFilePrefix: string
  /** 仅内存：成功后清空（已写入 DSH credentials 的 gist token 槽位） */
  gistToken: string
  /** 每条通道各自独立的设置状态（自动同步 / 同步模式 / 加密 / 快照）；四通道由枚举构造 */
  byChannel: Record<SyncChannel, ChannelSyncState>
  /** 可同步分区目录（status.syncSections 回填；高级模式勾选列表数据源；两通道共用目录） */
  catalog: SyncSectionOption[]
  /** 通道配置保存中（「保存配置」按钮 spinner；自动保存同用） */
  savingConfig: boolean
  busy: 'sync' | 'push' | 'pull' | 'rollback' | 'retry' | null
  pushReport: SyncPushReport | null
  /** D-12：推送前从只读预览派生的 sectionId → 条数（预览缺失时为空 ⇒ 结果弹窗只显示分区名）。 */
  pushSectionCounts: Record<string, number>
  /** P0-②：push 前只读预览弹窗（preview 结果 + 打开状态；非敏感，切 tab/刷新不丢） */
  pushPreview: PushPreviewSlice
  /**
   * 拉取报告（**仅作 run-store 切片的镜像字段**保留）：拉取的 UI 路径已整体移除，
   * 此字段只为满足 SyncStoreSlice 的结构契约（彻底删除需同步改 run-store.ts）。
   */
  pullReport: SyncPullReport | null
  /** 一键同步差异确认会话（POST /sync/sync 结果；非空时开 `sync-merge` 任务面板） */
  confirmSession: SyncStartResponse | null
  /** 一键同步差异确认的逐项决策（adopted/resolution；与 confirmSession 生命周期绑定，切 tab/刷新不丢） */
  confirmDecisions: SyncConfirmDecisions | null
  /** 失败是否整体回滚（缺省 true = 既有行为；非敏感，随切片持久化） */
  rollbackOnError: boolean
  /** 最近一次一键同步执行结果（回滚入口） */
  lastRestoreId: string | null
  /**
   * 动作失败文案（R-20 后**不再作为展示通道**，仅为满足 SyncStoreSlice 的结构契约保留；
   * 失败反馈一律走 Toast，页面没有对应渲染点）。
   */
  error: string | null
  /** GitHub OAuth device flow 状态（flowId/userCode 仅内存，token 只存宿主） */
  github: GithubUiState
  /**
   * GitHub token 是否有效（「已登录」判定：token 存在且 GitHub API 接受）。
   * null = 尚未校验（不显示登录块，避免已登录用户看到闪烁）；true = 已登录
   * （隐藏 GitHub 登录块）；false = 未配置或已失效（显示登录块）。
   * 仅内存瞬态（不进 store 切片）：切 tab/刷新后重新校验，保证新鲜。
   */
  githubSignedIn: boolean | null
}

interface GithubUiState {
  phase: GithubLoginPhase
  flowId: string
  userCode: string
  verificationUri: string
  /** GitHub 建议轮询间隔秒数（pending 重排时兜底用） */
  interval: number
  error: string | null
}

const initialGithub: GithubUiState = {
  phase: 'idle', flowId: '', userCode: '', verificationUri: '', interval: 5, error: null,
}

const initial: SyncUiState = {
  loading: true,
  loadError: null,
  statusInfo: null,
  // 用户最近选择的通道优先（localStorage 记住）；无则缺省 git，由 loadStatus 按配置回填
  channel: readStoredChannel() ?? 'git',
  repoUrl: '',
  gitSubdir: '',
  token: '',
  webdavUrl: '',
  webdavUsername: '',
  webdavPassword: '',
  s3Provider: DEFAULT_S3_PROVIDER,
  s3Endpoint: '',
  s3Region: '',
  s3Bucket: '',
  s3Prefix: '',
  s3AccessKeyId: '',
  s3PathStyle: false,
  s3Secret: '',
  gistId: '',
  gistApiBaseUrl: '',
  gistFilePrefix: '',
  gistToken: '',
  byChannel: channelStateMap(),
  catalog: [],
  savingConfig: false,
  busy: null,
  pushReport: null,
  pushSectionCounts: {},
  pullReport: null,
  pushPreview: { preview: null, open: false },
  confirmSession: null,
  confirmDecisions: null,
  rollbackOnError: true,
  lastRestoreId: null,
  error: null,
  github: initialGithub,
  githubSignedIn: null,
}

/**
 * 从 runStore 恢复上次的同步 UI 状态（切 tab 回 / 刷新后挂载）。
 * 敏感字段（token/webdav 密码/加密与解密密码）只在内存切片里保留：切 tab 保留；
 * 刷新后已被持久化白名单清空（applyPersisted 强制归零）→ 需要时重新输入。
 * busy/savingConfig 为瞬态：切 tab 由模块级单例保留（切回仍显示进行中）；
 * 刷新后白名单剔除 → 回复空闲。
 */
/**
 * 从 store 切片取某通道的持久化状态。
 * 切片类型只声明 git / webdav（run-store 的持久化白名单），其余通道返回 undefined = 用缺省，
 * 由 /sync/status 回填 —— 这里**不做** `as any`，用 Partial 显式表达「可能没有」。
 */
function storedChannelState(
  byChannel: SyncStoreSlice['byChannel'],
  channel: SyncChannel,
): Partial<ChannelSyncState> | undefined {
  return (byChannel as Partial<Record<SyncChannel, Partial<ChannelSyncState>>>)[channel]
}

function initFromStore(): SyncUiState {
  const s: SyncStoreSlice = runStore.getSnapshot().sync
  return {
    ...initial,
    // 通道：store 切片缺省为 'git'，无法区分「持久化过 git」与「从未持久化」；
    // 无明确记录（== 'git'）时回退 localStorage 记住的选择（initial.channel），
    // 避免升级后把用户此前记住的 webdav 通道冲掉
    channel: resolveInitialChannel(s.channel, readStoredChannel()),
    repoUrl: s.repoUrl,
    gitSubdir: s.gitSubdir,
    token: s.token,
    webdavUrl: s.webdavUrl,
    webdavUsername: s.webdavUsername,
    webdavPassword: s.webdavPassword,
    // 持久化切片（run-store）当前只覆盖 git / webdav（run-store.ts 不在本任务 inScope）；
    // 云端点两条通道由 /sync/status 的 s3 / gist 非密视图在 loadStatus 里回填 —— 宿主是它们的事实源。
    byChannel: channelMapOf((ch) => ({ ...defaultChannelSyncState(), ...storedChannelState(s.byChannel, ch) })),
    busy: s.busy,
    savingConfig: s.savingConfig,
    pushReport: s.pushReport,
      pushPreview: s.pushPreview ?? { preview: null, open: false },
    confirmSession: s.confirmSession,
    confirmDecisions: s.confirmDecisions,
    rollbackOnError: s.rollbackOnError,
    lastRestoreId: s.lastRestoreId,
    error: s.error,
    loadError: s.loadError,
  }
}

export function SyncPanel({ api, t, cmT }: SyncPanelProps) {
  const [state, setState] = useState<SyncUiState>(initFromStore)
  const uiT = api.t // 客户端展示层翻译器（zh/en，见 ui/i18n.ts）
  /** 分区显示名（section-labels 的单一映射；与导出选择器显示同一个中文名，见 §7「分区显示名」） */
  const sectionName = sectionLabeler(cmT)
  /** 最新 state 镜像（commit/自动保存 flush 读取，避免闭包过期值） */
  const stateRef = useRef<SyncUiState>(state)
  /** 挂载守卫：卸载后不再 setState（store 镜像仍执行，异步结果照常落库） */
  const mountedRef = useRef(true)
  /** 通道配置弹窗开关（瞬态 UI：切 tab/刷新不持久化，弹窗不自动重开；DESIGN.md §8.12 约定） */
  const [channelOpen, setChannelOpen] = useState(false)
  /** 静默自动保存的成功计数（不进 SyncUiState 契约）：>0 时弹窗内闪一次「已保存」徽章 ——
   *  四通道共用的输入防抖自动保存此前成功后完全静默，用户无从判断存没存上。 */
  const [saveTick, setSaveTick] = useState(0)
  /** 待确认断开的通道（null = 未打开确认弹窗）——用户要求：配置过的通道必须能删掉 */
  const [clearTarget, setClearTarget] = useState<SyncChannel | null>(null)
  /** 一键同步阶段（null = 空闲）：'preview' 拉远端快照预览、'sync' 差异确认/导入；只驱动文案 */
  const [syncPhase, setSyncPhase] = useState<'preview' | 'sync' | null>(null)
  /** v2 任务卡的刷新信号：主按钮跑完一轮后 +1，让 Sync 2.0 区块重取任务（不新增轮询）。 */
  const [v2Refresh, setV2Refresh] = useState(0)
  /** issue 140：确认弹窗里的「强制推送」（内容没变也新建快照）。只影响这一次推送，不持久化。 */
  const [forcePush, setForcePush] = useState(false)
  /**
   * 同步设置弹窗开关（2026-11-14 用户要求：同步分区 / 加密与密钥导出 / 解密密码三块收进
   * 一个弹窗，页面只剩一行摘要）。瞬态 UI：改动在弹窗内即时生效并持久化，关闭即完成。
   */
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'content' | 'settings'>('content')
  /**
   * P0-3：会话单元清单（逐会话勾选的数据源）。
   *
   * 惰性拉取（只有勾了 sessions 且打开分区弹窗才读）—— 真机会话库上千条，无条件读会白白
   * 拖慢设置页。清单来自 /export-preview 的 sessions 分区（与导出页同一份 listUnits 口径）。
   * 读取失败/为空 → 记住失败态，回到「最新 N 个」这条既有能力，绝不把弹窗卡在加载中。
   */
  const [sessionInv, setSessionInv] = useState<ExportPreviewResponse['sections'][number] | undefined>(undefined)
  const [sessionInvPending, setSessionInvPending] = useState(false)
  const sessionInvFailedRef = useRef(false)
  const sessionInvInFlightRef = useRef(false)

  /** 按需拉取会话清单（已取到 / 在途 / 已失败 → 不重复请求）。 */
  const fetchSessionInventory = async (): Promise<void> => {
    if (sessionInv !== undefined || sessionInvInFlightRef.current || sessionInvFailedRef.current) return
    sessionInvInFlightRef.current = true
    setSessionInvPending(true)
    try {
      const result = await api.exportPreview(['sessions'])
      const node = result.sections.find((s) => s.section === 'sessions')
      if (node === undefined) sessionInvFailedRef.current = true
      else setSessionInv(node)
    } catch {
      sessionInvFailedRef.current = true
    } finally {
      sessionInvInFlightRef.current = false
      setSessionInvPending(false)
    }
  }

  /** 勾选会话分区 + 打开弹窗时补一次清单（清单未到货则先显示加载态）。 */
  useEffect(() => {
    if (!settingsOpen) return
    if (!needsSessionInventory(state.byChannel[state.channel].syncSections)) return
    void fetchSessionInventory()
    // 只在「弹窗打开」与「是否勾了会话」变化时触发；fetchSessionInventory 自身幂等
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen, state.byChannel[state.channel].syncSections])

  /**
   * 打开同步设置弹窗：同样先切到该通道 —— 弹窗内的勾选/会话点名/加密与密码都写进**该通道**的切片。
   * （§8 的关键修正：这些设置属于通道，不是全局一节。）
   */
  const openSyncSettingsFor = (channel: SyncChannel, tab: 'content' | 'settings' = 'content'): void => {
    switchChannel(channel)
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  /** 会话点名清单（持久化；空数组 = 回到「最新 N 个」模式）。 */
  const setSessionsInclude = (channel: SyncChannel, ids: string[]): void => {
    patchChannelOf(channel, { sessionsInclude: ids })
    void saveSelection(channel, { sessionsInclude: ids })
  }

  /**
   * 统一提交入口：更新 stateRef → 挂载时 setState → **总是**镜像进 runStore。
   * 关键：镜像不依赖 effect flush —— 异步操作（push/pull/sync）完成回调在组件
   * 已卸载（切走 tab）时也能把结果写进 store，切回 tab 时 initFromStore 恢复。
   */
  const commit = (next: SyncUiState): void => {
    stateRef.current = next
    if (mountedRef.current) setState(next)
    runStore.patch({ sync: toSyncStoreSlice(next) })
    // issue #60：持久化白名单把密码字段写成空串（安全不变量，保留），所以每次 patch 之后
    // 都要把**在途的密码输入**写回内存切片 —— 否则远端快照到货、授权轮询结束这类无关 patch
    // 会把用户正在输入的 webdav 密码/token 清空（输入几个字符就消失、粘贴也消失）。
    // 只写内存，绝不触发持久化（密码不进 sessionStorage/磁盘/日志）。
    runStore.patchSyncPasswords({ token: next.token, webdavPassword: next.webdavPassword })
  }
  const patch = (p: Partial<SyncUiState>): void => commit({ ...stateRef.current, ...p })
  /** 更新指定通道的 byChannel 状态（子 tab 切换后 loadSnapshots 等场景用）。 */
  const patchChannelState = (ch: SyncChannel, p: Partial<ChannelSyncState>): void => commit({
    ...stateRef.current,
    byChannel: {
      ...stateRef.current.byChannel,
      [ch]: { ...stateRef.current.byChannel[ch], ...p },
    },
  })
  /**
   * 按通道打分片（UI v2 §8：两个通道卡**恒显示**，各自独立操作）。
   *
   * v1 是「单一激活通道」—— 所有 handler 隐式读 `state.channel`。参数化之后：
   * `channel` 缺省仍取激活通道（弹窗与页面级判断沿用），而**通道卡内一律显式传自己的通道**。
   * 这样两张卡各自跑自己的自动同步 / 分区选择 / 快照列表，不再互相串。
   */
  const channelStateOf = (channel: SyncChannel = state.channel): ChannelSyncState => state.byChannel[channel]
  const patchChannelOf = (channel: SyncChannel, p: Partial<ChannelSyncState>): void => patchChannelState(channel, p)
  /** 更新**激活**通道的 byChannel 状态（弹窗路径）。 */
  const patchChannel = (p: Partial<ChannelSyncState>): void => patchChannelOf(state.channel, p)
  /** 激活通道的设置状态（弹窗 / 页面级判断用；通道卡内请用 channelStateOf(ch)）。 */
  const chState: ChannelSyncState = channelStateOf()
  /**
   * P0-3：交给会话选择器的分区节点（未取到清单 → undefined，弹窗显示加载/失败态）。
   * units 直接复用 /export-preview 的 items（与导出页同构，宿主已按最新活动时间倒序）。
   */
  const sessionPickerNode: SelectionSection | undefined = sessionInv === undefined
    ? undefined
    : {
        section: 'sessions',
        count: sessionInv.count,
        sizeBytes: sessionInv.sizeBytes,
        units: sessionInv.items,
        portability: 'deviceSpecific',
        sensitive: true,
      }
  /** GitHub 流程态（不进 store 切片；commit 的镜像写幂等无害）。 */
  const patchGithub = (p: Partial<GithubUiState>): void => commit({
    ...stateRef.current,
    github: { ...stateRef.current.github, ...p },
  })
  /** GitHub 轮询定时器（卸载/取消时清理，防止泄漏与跨流程串扰） */
  const githubPollTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 通道配置自动保存：防抖 timer（关闭设置页前 flush，不丢输入） */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 保存防重入状态机的纯数据（在途标记 + 待发改动；t42 起由 ui/sync-settings-view.ts 决策） */
  const saveQueueRef = useRef<SaveQueueState>({ inFlight: false, pending: null })
  /** P9-4/P9-5 时序守卫：用户改过但未落盘的表单字段 / 断开世代号 */
  const dirtyRef = useRef<Set<string>>(new Set()); const epochRef = useRef(0)
  /** 丢掉该通道还没发出去的输入（防抖 timer + 排队载荷）。keepInFlight=true 供断开前等待用（清掉 inFlight 会让等待立刻放行）。 */
  const dropPendingSave = (keepInFlight: boolean): void => {
    if (saveTimer.current !== null) { clearTimeout(saveTimer.current); saveTimer.current = null }
    saveQueueRef.current = { inFlight: keepInFlight && saveQueueRef.current.inFlight, pending: null }
  }
  /** 正在拉取远端快照列表（按通道独立防抖/防并发） */
  const loadingSnapshotsRef = useRef<Record<SyncChannel, boolean>>(channelMapOf(() => false))

  /** 挂载时读取同步状态（配置回填 + 上次同步时间 + 凭据状态 + 两通道 autosync/selection） */
  const loadStatus = async (): Promise<void> => {
    patch({ loading: true, loadError: null })
    try {
      const info = await api.status()
      // 通道回填：优先磁盘持久化的选择（status.lastSyncChannel，ui-prefs.json）；未记录过则
      // 回退 localStorage 记忆（升级前遗留）→ 最后按配置（sync-config.transport）
      // 宿主 transport 是四通道枚举（isClientChannel 收窄；未知/缺省回落 git）
      const savedTransport = info.transport?.type
      const savedChannel: SyncChannel = isClientChannel(savedTransport) ? savedTransport : 'git'
      // 宿主 ui-prefs 可能记录**客户端尚未接线**的云端通道（s3/gist）：UI 只认已接线通道，
  // 未接线的值一律按「无记录」处理并回落 localStorage 记忆 —— 不把未接线通道混进 UI 状态机。
  const remembered: SyncChannel | null = isClientChannel(info.lastSyncChannel) ? info.lastSyncChannel : readStoredChannel()
      // 可同步分区目录回填（host adapters 唯一事实源；仅 portable；两通道共用）
      const catalog = info.syncSections !== undefined ? syncSectionOptions(info.syncSections, uiT) : []
      // 每通道回填：优先该通道的持久化配置（syncSelectionByChannel / autosyncByChannel）；
      // 无持久化 → 默认模式 + 推荐分区
      const selByCh = info.syncSelectionByChannel
      const autoByCh = info.autosyncByChannel
      const credByCh = info.syncCredentialsByChannel
      // t42：字段回填（缺省值 / 凭据布尔 / 模式恒 advanced）下沉到 ui/sync-settings-view.ts；
      // 「推荐分区」与「sessions 上限归一化」两条规则仍住在 sync-view.ts，这里算好传进去。
      const backfill = (ch: SyncChannel): Partial<ChannelSyncState> => {
        const sel = selByCh?.[ch]
        return channelBackfillFromStatus({
          selection: sel,
          autosync: autoByCh?.[ch],
          credentials: credByCh?.[ch],
          persistedSections: initialSyncSections(sel, info.syncSections ?? []),
          sessionsLimit: normalizeSessionsLimit(sel?.sessionsLimit),
        })
      }
      patch({
        loading: false,
        statusInfo: info,
        channel: remembered ?? savedChannel,
        catalog,
        byChannel: channelMapOf((ch) => ({ ...stateRef.current.byChannel[ch], ...backfill(ch) })),
        ...formPatchFromStatus(info, dirtyRef.current),
      })
      // 独立拉取 autosync（若 status 未带按通道状态则补一次）
      if (autoByCh === undefined) {
        void loadAutosync()
      }
      // 当前激活通道已配置且远端地址就绪时，自动拉取远端快照填充下拉（无需先点一键同步）；
      // 直接传 info 的地址（state.patch 尚未生效），避免竞态
      const activeCh = remembered ?? savedChannel
      // 就绪判定统一走 channelRemoteReady（git/webdav = 地址非空；s3/gist = 表单校验通过）。
      // patch 已同步更新 stateRef，故 loadSnapshots 内部读到的是刚回填的表单值。
      if (info.configured && channelRemoteReady({ ...formOf(stateRef.current), channel: activeCh })) {
        void loadSnapshots(undefined, activeCh)
      }
      // 校验 GitHub token 有效性：已登录（有效）→ 隐藏 GitHub 登录块；未配置/失效 → 显示
      void validateGithub()
    } catch (err) {
      patch({ loading: false, loadError: err instanceof Error ? err.message : String(err) })
    }
  }

  /** 读取全部通道的自动同步状态（GET /sync/autosync 返回 { git, webdav }）。 */
  const loadAutosync = async (): Promise<void> => {
    try {
      const all = await api.autosyncStatusAll()
      for (const ch of SYNC_CHANNEL_ORDER) {
        const st = all[ch]
        if (st !== undefined) {
          patchChannelState(ch, {
            autosync: st, autosyncEnabled: st.enabled, autosyncInterval: st.interval,
            autosyncRealtime: st.realtime ?? true,
          })
        }
      }
    } catch (err) {
      // R-20：读取自动同步状态失败（此前写入页面最底部的共享 error Banner，常滚出视野）
      toast.error(t('toast.autosyncLoadFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  /**
   * 读取指定通道的远端历史快照列表（「选择历史快照」下拉数据源）。
   * urlOverride / channelOverride：挂载时地址刚从 status 回填、state.patch 尚未生效，
   * 直接传 info 的地址与通道避免竞态读旧值；缺省读当前 state。
   * 无远端地址时静默跳过（不发无效请求，下拉留空）。
   * announce：仅用户主动点「刷新快照」时为 true —— 成功给出回执，避免用户
   * 在「远端确实没有快照」与「刷新没生效」之间无从判断（M-18）。 */
  /**
   * issue #59：远端**有但读不出来**的快照必须可见 —— `list()` 跳过坏快照是防御，但静默跳过会让
   * 「push 报成功 + 列表为空」无从自查。列表接口现已回传条数与文件名，这里给一次即时回执。
   */
  const announceUnreadable = (unreadable: { file: string; reason: string }[] | undefined): void => {
    if (unreadable !== undefined && unreadable.length > 0) {
      toast.error(t('toast.snapshotsUnreadable', { n: String(unreadable.length) }))
    }
  }

  const loadSnapshots = async (urlOverride?: string, channelOverride?: SyncChannel, announce = false): Promise<void> => {
    const ch = channelOverride ?? stateRef.current.channel
    if (loadingSnapshotsRef.current[ch]) return
    loadingSnapshotsRef.current[ch] = true
    patchChannelState(ch, { loadingSnapshots: true })
    try {
      const s = stateRef.current
      // 四通道统一：判据（channelRemoteReady）与载荷组装（buildSyncChannelBody）都在 ui 层。
      // urlOverride 只对 webdav 有意义（预设下拉在 state 回填前就要用新地址去列远端快照）。
      const form: SyncFormSnapshot = ch === 'webdav' && urlOverride !== undefined
        ? { ...formOf(s), channel: 'webdav', webdavUrl: urlOverride }
        : { ...formOf(s), channel: ch }
      if (!channelRemoteReady(form)) return
      const res = await api.snapshotsList(buildSyncChannelBody(form))
      patchChannelState(ch, { snapshots: res.snapshots, unreadableSnapshots: res.unreadable ?? [] })
      announceUnreadable(res.unreadable)
      // M-18：用户主动点「刷新快照」成功后的回执（自动拉取/切换通道时不打扰）
      if (announce) toast.ok(t('toast.snapshotsRefreshed'))
    } catch (err) {
      // M-18/M-21：拉取远端快照失败原先完全静默（下拉留空），用户无法区分
      // 「远端确实没有快照」与「读取失败」。不阻断主流程，仅以 Toast 如实告知。
      toast.error(t('toast.snapshotsLoadFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      loadingSnapshotsRef.current[ch] = false
      patchChannelState(ch, { loadingSnapshots: false })
    }
  }

  useEffect(() => {
    void (async () => {
      await loadStatus()
      // P2（2026-11-14 真机事故）：首页「待裁决」活动行用一次性信号把用户送到这里
      // （merge-request.ts；取走即清空）。首页只知道「有事要裁决」，怎么把裁决视图
      // 拉起来只有这里知道 —— 一键同步 → /sync/sync → sync-merge 任务面板（差异确认向导）。
      if (consumeMergeDecision() > 0) void runSyncSmart(stateRef.current.channel)
    })()
    // api 为注入单例（注册时创建），生命周期内稳定；仅挂载时加载一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 卸载时置挂载守卫 + 清理轮询定时器 + 补发未落盘的通道配置改动 + 最后镜像一次状态
   *  （组件销毁后不得再 setState/发请求；store 镜像为纯内存/白名单写，安全）。
   *  异步操作完成回调仍会走 commit 写 store（见 commit 注释），结果不丢。 */
  useEffect(() => () => {
    mountedRef.current = false
    if (githubPollTimer.current !== null) clearTimeout(githubPollTimer.current)
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    // 关闭设置页前若还有未保存的改动：立即补发（host 侧落盘；此路径只发请求不 setState）
    const pending = saveQueueRef.current.pending
    if (pending !== null) {
      void api.saveConfig(pending).catch(() => { /* 已卸载：静默，不打扰用户 */ })
    }
    // 最后镜像一次（防止「最后一次改动后立即切 tab」时 commit 之前的瞬态丢失）
    runStore.patch({ sync: toSyncStoreSlice(stateRef.current) })
  }, [])

  /** 组件 state → 纯逻辑模块的入参（只取该模块用到的字段）。 */
  const formOf = (s: SyncUiState): SyncFormSnapshot => ({
    channel: s.channel,
    repoUrl: s.repoUrl,
    gitSubdir: s.gitSubdir,
    token: s.token,
    webdavUrl: s.webdavUrl,
    webdavUsername: s.webdavUsername,
    webdavPassword: s.webdavPassword,
    s3Provider: s.s3Provider,
    s3Endpoint: s.s3Endpoint,
    s3Region: s.s3Region,
    s3Bucket: s.s3Bucket,
    s3Prefix: s.s3Prefix,
    s3AccessKeyId: s.s3AccessKeyId,
    s3PathStyle: s.s3PathStyle,
    s3Secret: s.s3Secret,
    gistId: s.gistId,
    gistApiBaseUrl: s.gistApiBaseUrl,
    gistFilePrefix: s.gistFilePrefix,
    gistToken: s.gistToken,
  })

  /** 表单快照 → 请求体（t42 起组装逻辑在 ui/sync-settings-view.ts，组件只装配） */
  const payload = (): SyncPushPayload => buildSyncChannelBody(formOf(state))

  /* ------------------------------------------------ 通道配置持久化（全自动保存：防抖 + 卸载补发） */

  /** 按给定 state 构建「保存配置」请求体；当前通道远端地址未就绪（webdav url / git repoUrl 为空）
   *  → 返回 null（无可保存内容，自动保存跳过）。password/token 仅非空携带（空 = 沿用已保存凭据）。 */
  const buildConfigPayload = (s: SyncUiState): SyncPushPayload | null => buildSyncConfigBody(formOf(s))

  /** 实际发送保存请求：成功清空已入库的 password/token 并刷新凭据徽章；失败保留表单值以便重试。
   *  防重入：保存中又排入新改动 → 完成后补发。成功只闪「已保存」徽章（弹窗标题行），失败必须提示。 */
  const doSaveConfig = async (payloadToSave: SyncPushPayload): Promise<void> => {
    // t42：防重入状态机（在途 → 记下最新待发改动并返回 'queue'）在 ui/sync-settings-view.ts
    const decision = saveQueueOnRequest(saveQueueRef.current, payloadToSave)
    saveQueueRef.current = decision.state
    if (decision.action === 'queue') return
    patch({ savingConfig: true })
    const sendEpoch = epochRef.current // P9-5：期间用户断开通道 ⇒ 这次回执描述的配置已不存在（见下）
    let stale = false
    try {
      const saved = await api.saveConfig(payloadToSave)
      stale = shouldDiscardSaveResult(sendEpoch, epochRef.current)
      if (stale) {
        // 回执作废：一个字段都不写回（清空的地址/凭据不能复活）；断开前已等在途保存落定 ⇒ 宿主不会晚到写，故不做自愈 clear（反方实测：会把随后保存成功的新配置连凭据一起删掉）。
        if (!saveQueueRef.current.inFlight) patch({ savingConfig: false })
      } else {
        // 基于 stateRef 计算（同步权威）后 commit 落库：即使保存完成时组件已卸载（切走 tab），
        // savingConfig 复位与凭据清空仍镜像进 store，切回后一致
        const s = stateRef.current
        // 凭据清空 + 徽章合并的自包含演算下沉到 ./config-save-state.ts（本文件有行数棘轮）
        const next: SyncUiState = { ...s, ...savedConfigState(s, saved, payloadToSave) }
        commit(next)
        dirtyRef.current = resetDirty() // 宿主回执即权威：落盘字段不再算「用户输入中」
        // M-17：成功只闪「已保存」徽章（防抖保存不弹 toast，否则每次停顿都刷屏）；计数 +1 让连续保存各闪一次
        setSaveTick((n) => n + 1)
        // 手动填入的 git token 保存成功 → 校验有效性（有效则隐藏 GitHub 登录块）。
        // 只有 git 通道用 SYNC_CREDENTIAL_REF：云端点通道的密钥走各自的槽位，与 GitHub 登录无关。
        if (payloadToSave.transport === 'git' && saved.credentialConfigured) void validateGithub()
      }
    } catch (err) {
      // R-20：保存失败**始终**提示 —— 用户的改动没有落盘，静默等于骗人
      toast.error(t('toast.configSaveFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
      patch({ savingConfig: false })
    } finally {
      // 保存期间又排入的新改动 → 立即补发（保底，不丢输入）。
      // 回执作废时队列已由 onChannelCleared 重置、此刻可能有**新的**保存正飞 —— 再写 inFlight 会让防重入失效。
      if (!stale) {
        const settled = saveQueueOnSettled(saveQueueRef.current)
        saveQueueRef.current = settled.state
        if (settled.next !== null) void doSaveConfig(settled.next)
      }
    }
  }

  /** 表单改动 → 防抖 600ms 自动保存（取最新 state；地址未就绪时跳过）。 */
  const scheduleConfigSave = (): void => {
    const payloadToSave = buildConfigPayload(stateRef.current)
    // 待发改动也会被 null 覆盖（地址被清空 → 不保存），与原实现一致
    saveQueueRef.current = { ...saveQueueRef.current, pending: payloadToSave }
    if (saveTimer.current !== null) clearTimeout(saveTimer.current)
    if (payloadToSave === null) {
      saveTimer.current = null
      return
    }
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      flushConfigSave()
    }, SYNC_CONFIG_SAVE_DEBOUNCE_MS)
  }

  /** 立即保存（防抖到点 / 卸载补发共用）：优先待发改动，否则按当前表单值。 */
  const flushConfigSave = (): void => {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    // t42：flush 取哪个载荷（优先待发改动，否则按当前表单值重建）由纯函数决策
    const flushed = saveQueueOnFlush(saveQueueRef.current, buildConfigPayload(stateRef.current))
    saveQueueRef.current = flushed.state
    if (flushed.payload === null) return // 地址还没填全：无可保存内容（表单会校验并内联报错）
    void doSaveConfig(flushed.payload)
  }

  /* ------------------------------------------------ 断开通道配置（用户要求：配置过必须能删掉） */

  /** 断开成功后收尾：清表单残留 + 撤销在途自动保存 + 重拉 status；在途请求取消不掉 → 递增世代让回执作废。 */
  const onChannelCleared = (channel: SyncChannel): void => {
    setClearTarget(null)
    dropPendingSave(false); epochRef.current += 1
    dirtyRef.current = resetDirty()
    // 断开 git = 删掉 SYNC_CREDENTIAL_REF（与手动 token 同槽位）→ 登录态必然失效：不复位 githubSignedIn 会恒隐藏
    // 登录块（用户以为还能重新登录，真机报告）；进行中的轮询一并停掉。
    if (channel === 'git' && githubPollTimer.current !== null) { clearTimeout(githubPollTimer.current); githubPollTimer.current = null }
    patch({
      ...(channel === 'git' ? { githubSignedIn: false, github: initialGithub } : {}),
      ...clearedChannelFormFields(channel),
    })
    patchChannelOf(channel, { snapshots: [], selectedSnapshotId: '' })
    void loadStatus()
  }

  /* ------------------------------------------------ GitHub OAuth device flow */

  /** 发起 GitHub 登录：取设备码 → 展示一次性用户码 + 授权页 → 开始轮询 */
  const runGithubStart = async (): Promise<void> => {
    patchGithub({ phase: 'starting', error: null })
    try {
      const info = await api.githubStart()
      patchGithub({
        phase: 'waiting',
        flowId: info.flowId,
        userCode: info.userCode,
        verificationUri: info.verificationUri,
        interval: info.interval,
      })
      // 一次性代码要手抄到浏览器，抄错就得重来 —— 发起登录即自动复制；
      // 失败必须如实提示（用户否则会以为代码已在剪贴板里），但绝不打断登录流程。
      void copyTextToClipboard(info.userCode).then((ok) => {
        if (ok) toast.ok(t('toast.githubCodeCopied', { code: info.userCode }))
        else toast.warn(t('toast.githubCodeCopyFailed'))
      })
      scheduleGithubPoll(info.flowId, Math.max(info.interval, 1) * 1000)
    } catch (err) {
      patchGithub({ phase: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  /** 排定一次 GitHub 轮询（先清旧定时器，避免重复轮询） */
  const scheduleGithubPoll = (flowId: string, delayMs: number): void => {
    if (githubPollTimer.current !== null) clearTimeout(githubPollTimer.current)
    githubPollTimer.current = setTimeout(() => { void runGithubPoll(flowId) }, delayMs)
  }

  /** 轮询 GitHub 授权结果：pending 继续等；success 刷新凭据状态；终止态展示结果 */
  const runGithubPoll = async (flowId: string): Promise<void> => {
    patchGithub({ phase: 'polling' })
    try {
      const poll = await api.githubPoll(flowId)
      // t42：下一步决策（pending 的自适应延迟 / interval 兜底 / 终止态）在 ui/sync-settings-view.ts
      const decision = githubPollDecision(poll, state.github.interval)
      if (decision.phase === 'waiting') {
        patchGithub({ phase: 'waiting' })
        scheduleGithubPoll(flowId, decision.delayMs ?? 0)
        return
      }
      const message = githubPollMessage(poll, uiT)
      if (poll.status === 'success') {
        // token 已由宿主写入 DSH credentials：标记已登录（隐藏登录块）+ 刷新状态/凭据徽章
        patch({ githubSignedIn: true, github: { ...stateRef.current.github, phase: 'success', error: null } })
        // 登录成功必须当场可见（用户反馈：成功后界面无任何提示，只能靠猜）；文案复用 githubPollMessage 的 success 分支
        toast.ok(message)
        void loadStatus()
      } else {
        patchGithub({ phase: 'error', error: message })
      }
    } catch (err) {
      patchGithub({ phase: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  /** 取消登录：停轮询 + 通知宿主丢弃设备码登记 + 复位 UI */
  const runGithubCancel = async (): Promise<void> => {
    if (githubPollTimer.current !== null) {
      clearTimeout(githubPollTimer.current)
      githubPollTimer.current = null
    }
    const flowId = state.github.flowId
    patchGithub(initialGithub)
    if (flowId !== '') {
      try { await api.githubCancel(flowId) } catch { /* 取消失败无需打扰用户 */ }
    }
  }

  /**
   * 校验 GitHub token 是否有效（「已登录」判定 → 决定登录块显隐）。
   * 挂载 / 登录成功 / 保存凭据后调用；已确认登录（githubSignedIn===true）时跳过
   * （避免反复网络调用）。401 → 未登录：显示登录块并提示重新登录；网络等其余
   * 错误 → 保持现状（不误判登出，已登录用户不被打扰；下次进入页面会再校验）。
   */
  const validateGithub = async (force = false): Promise<void> => {
    if (force !== true && stateRef.current.githubSignedIn === true) return
    try {
      const res = await api.githubValidate()
      patch({ githubSignedIn: res.configured && res.valid })
    } catch {
      // 校验失败（网络/限流等）：不可知 → 维持现状（null 隐藏 / 既有值不变）
    }
  }

  /* ------------------------------------------------ 通道配置弹窗（弹窗驱动，DESIGN.md §8.12 同体系） */

  /**
   * 打开通道配置弹窗：先切到**该通道**（弹窗作用于激活通道），
   * 再补一次登录态校验（决定 Git 子 tab 登录块显隐）。
   */
  const openChannelDialogFor = (channel: SyncChannel): void => {
    switchChannel(channel)
    setChannelOpen(true)
    // 凭据槽位空着就不该信任内存里的「已登录」（断开过配置 / 在 DSH 凭据管理里删过 token）
    const credMissing = channel === 'git' && stateRef.current.statusInfo?.credentialConfigured !== true
    if (stateRef.current.githubSignedIn === null || credMissing) void validateGithub(credMissing)
  }

  /**
   * 关闭通道配置弹窗 = 放弃本次操作（§8.12 约定）：GitHub 登录流程进行中则取消
   * （停轮询 + 通知宿主丢弃设备码登记），保存中（savingConfig）时禁止关闭。
   */
  const closeChannelDialog = (): void => {
    if (stateRef.current.savingConfig) return
    const phase = stateRef.current.github.phase
    if (phase === 'starting' || phase === 'waiting' || phase === 'polling') {
      void runGithubCancel()
    }
    dirtyRef.current = resetDirty(); setChannelOpen(false)
  }

  /**
   * 组装 push/preview 的公共载荷（分区选择 + 加密选项；密码仅内存）。
   * t42：组装逻辑下沉到 ui/sync-settings-view.ts 的 buildSyncPushBody（node 单测覆盖
   * 「sessions 必须显式放行」「includeSecrets ⇒ encrypt」两条安全默认）。
   */
  const buildPushPayload = (): SyncPushPayload & { encryptPassword?: string } =>
    buildSyncPushBody(formOf(state), chState)

  /** P0-②：push 前只读预览（弹窗确认流程第一步）——不写远端，只展示「将推送什么」。 */
  const runPushPreview = async (): Promise<void> => {
    patch({ busy: 'push', pushReport: null })
    try {
      // 预览前先把加密密码落库（用户不必手动保存；失败只提示，不阻断预览）
      await persistEncryptPassword()
      const preview = await api.pushPreview(buildPushPayload())
      patch({ busy: null, pushPreview: { preview, open: true } })
    } catch (err) {
      // R-20：预览失败（此前写共享 error Banner，渲染在页面最底部而按钮在中部）
      patch({ busy: null })
      toast.error(t('toast.pushPreviewFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  /** P0-②：确认弹窗里点「确认推送」→ 真正推送（复用既有 push 语义）。 */
  const runPush = async (): Promise<void> => {
    // D-12：条数只能取这次推送前的预览（成功分支会把 pushPreview 清空），必须在 await 之前抓。
    const pushSectionCounts = sectionCountsOf(stateRef.current.pushPreview.preview?.sections)
    patch({ busy: 'push', pushReport: null, pushSectionCounts })
    try {
      // 推送前先把加密密码落库（下次推送不必重输）
      await persistEncryptPassword()
      // issue 140：force 只在这一次请求里生效（勾选框默认关 = 内容没变就跳过）
      const report = await api.push({ ...buildPushPayload(), ...(forcePush ? { force: true } : {}) })
      // 成功即清空 token/webdavPassword/加密密码输入框；失败保留以便重试
      patch({
        busy: null, pushReport: report, pushPreview: { preview: null, open: false },
        ...(report.ok
          ? { token: '', webdavPassword: '' }
          : {}),
      })
      if (report.ok) {
        // 输入框清空，但「已保存」标记保留 —— 密码在本机凭据库里，下次留空即用
        patchChannel({ encryptPassword: '', encryptPasswordConfirm: '' })
        // M-19：推送终局回执（弹窗关掉后不留痕迹）；M-19/140/146/152 的写法都在 pushDoneToastKey 里
        toast.ok(t(pushDoneToastKey(report.skipped)))
        void loadSnapshots()
      } else {
        // 失败保留结果弹窗（K-15，含告警明细）；同时给出不依赖弹窗的回执
        toast.error(t('toast.pushFailed'))
      }
    } catch (err) {
      patch({ busy: null })
      toast.error(t('toast.pushFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  /* ------------------------------------------------ 同步模式（默认/自定义） */

  /**
   * 保存**指定通道**的分区选择 + 加密选项到 Host（持久化；自动同步与手动 push 共用）。
   *
   * 同时是**同步密码的唯一落库入口**：带 encryptPassword / decryptPassword 时写入本机
   * 凭据库（DSH credentials，值永不进 sync-selection.json / 日志 / 响应）；带 clear* 时
   * 主动删除（用户取消勾选加密、或点「删除已保存密码」）。
   * 失败只提示不阻断本地 UI（选择已即时生效；下次改动会重新落盘）。
   */
  const saveSelection = async (channel: SyncChannel = stateRef.current.channel, p: SelectionPatch = {}): Promise<void> => {
    const ch = channel
    const cur = stateRef.current.byChannel[ch]
    try {
      // t42：请求体组装（恒 advanced / 未给出字段沿用当前值 / 空密码不携带）下沉到 ui/sync-settings-view.ts
      const res = await api.saveSelection(buildSelectionRequest(ch, cur, p))
      // 回填「已保存」布尔（Host 只回状态，永不回值）
      patchChannelState(ch, {
        encryptPasswordSaved: res.encryptPasswordConfigured === true,
        decryptPasswordSaved: res.decryptPasswordConfigured === true,
      })
    } catch (err) {
      // R-20/M-22：同步设置持久化失败（此前写共享 error Banner，与刚点的按钮相距整屏）
      toast.error(t('toast.selectionSaveFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  /**
   * 同步分区勾选开关（增删该通道的勾选并立即持久化）。
   * **分区按通道独立**（§8 的关键修正）：所以它必须跟着通道走，不能做成页面级一节。
   */
  const toggleSyncSection = (channel: SyncChannel, id: SectionId, checked: boolean): void => {
    const cur = stateRef.current.byChannel[channel].syncSections
    const next = toggleSectionSelection(cur, id, checked)
    patchChannelOf(channel, { syncSections: next })
    void saveSelection(channel, { sections: next })
  }

  /** 历史会话（sessions）「最新 N 个」上限（弹窗内数字输入；即时持久化；按通道独立）。 */
  const setSessionsLimit = (channel: SyncChannel, value: number): void => {
    const next = normalizeSessionsLimit(value)
    patchChannelOf(channel, { sessionsLimit: next })
    void saveSelection(channel, { sessionsLimit: next })
  }

  /**
   * 当前通道加密备份开关（持久化）。取消时：一并取消导出密钥 + **删除已保存的加密密码**
   * （用户要求：手动取消勾选即清除保存的密码），并清空输入框（密钥必须加密，安全底线）。
   */
  const setEncrypt = (channel: SyncChannel, next: boolean): void => {
    // t42：联动规则（关加密 ⇒ 取消导出密钥 + 清空输入 + 删已保存密码）在 ui/sync-settings-view.ts
    const linked = encryptToggle(next, channelStateOf(channel))
    patchChannelOf(channel, linked.channelPatch)
    void saveSelection(channel, linked.selectionPatch)
  }

  /**
   * 插件环境两个开关（132 跟随删除 / 152 安装升级；方向相反、各自缺省，补丁与落盘必须同源）。
   * 132 的授权语义与 152 的「只写配置」语义都在宿主执行期，这里只负责把值存下去。
   */
  const setPluginSwitch = (channel: SyncChannel, key: 'deletePlugins' | 'installPlugins', next: boolean): void => {
    const patch: SelectionPatch = key === 'deletePlugins' ? { deletePlugins: next } : { installPlugins: next }
    patchChannelOf(channel, patch)
    void saveSelection(channel, patch)
  }

  /** 当前通道导出密钥开关（持久化）。勾选时自动联动选中加密（密钥绝不明文进同步通道）。 */
  const setIncludeSecrets = (channel: SyncChannel, next: boolean): void => {
    // t42：勾「导出密钥」自动打开加密（密钥绝不明文上行）——规则在 ui/sync-settings-view.ts
    const linked = includeSecretsToggle(next, channelStateOf(channel))
    patchChannelOf(channel, linked.channelPatch)
    void saveSelection(channel, linked.selectionPatch)
  }

  /**
   * 加密密码落库（输入框失焦 / 推送前触发）。两个输入框都有值且一致才写 ——
   * 半截密码绝不入库（否则下次会拿一个错误密码去加密备份）。
   */
  const persistEncryptPassword = async (channel: SyncChannel = stateRef.current.channel): Promise<void> => {
    const cs = stateRef.current.byChannel[channel]
    if (cs.encryptPassword === '' || cs.encryptPassword !== cs.encryptPasswordConfirm) return
    await saveSelection(channel, { encryptPassword: cs.encryptPassword })
  }

  /** 解密密码落库（输入框失焦 / 拉取前触发）。空串不写（删除请用「删除已保存密码」）。 */
  const persistDecryptPassword = async (channel: SyncChannel = stateRef.current.channel): Promise<void> => {
    const cs = stateRef.current.byChannel[channel]
    if (cs.decryptPassword === '') return
    await saveSelection(channel, { decryptPassword: cs.decryptPassword })
  }

  /** 删除已保存的解密密码（用户主动删除；输入框内容一并清空）。 */
  const clearSavedDecryptPassword = (channel: SyncChannel = stateRef.current.channel): void => {
    patchChannelOf(channel, { decryptPassword: '', decryptPasswordSaved: false })
    void saveSelection(channel, { clearDecryptPassword: true })
  }

  /* ------------------------------------------------ 一键同步（方案 A） */

  /**
   * 一键同步：拉取 → 差异确认会话（先取消旧会话，再发起新会话）。
   * snapshotId 缺省 = 用远端最新快照（快照行选过才传具体 id）。
   */
  const runSync = async (snapshotId?: string): Promise<void> => {
    // 清理旧的差异确认会话（避免残留临时 ZIP / 同 key 冲突）
    if (state.confirmSession !== null) {
      try { await api.cancel(state.confirmSession.syncSessionId) } catch { /* 尽力清理 */ }
    }
    patch({ busy: 'sync', confirmSession: null, confirmDecisions: null, lastRestoreId: null })
    try {
      // 解密密码（可选）：先落库再同步；留空时 Host 用本机凭据库里已保存的密码
      await persistDecryptPassword()
      const decrypt =
        chState.decryptPassword !== '' ? { decryptPassword: chState.decryptPassword } : {}
      const session = await api.sync({
        ...payload(),
        ...(snapshotId !== undefined && snapshotId !== '' ? { snapshotId } : {}),
        ...decrypt,
        // T1：预览阶段显式 `guide`（差异确认弹窗还没来得及出现，不能用缺省 abort 把用户挡在门外）；
        // 该分区的格式告警仍由分析与差异项如实呈现。阻断语义留在 apply 阶段。
        sessionFormatDisposition: 'guide',
      })
      if (!session.ok) {
        // R-20：启动失败（宿主回报 message，无异常抛出）；issue 116 的 remote-empty → 引导「先推送」，见 preview-failure.ts
        patch({ busy: null })
        reportPreviewFailure(session, t)
        return
      }
      patch({ busy: null, confirmSession: session, confirmDecisions: null, token: '', webdavPassword: '' })
      // 差异确认走**任务面板**（2026-11-30：用户要求「和导出页面一样」—— 弹窗是深色卡片 + 双击滚动，
      // 页面级由 TaskShell 承载、整页滚动）。这里只开面板，数据已在上面的 patch 里就位。
      runStore.patch({ task: { kind: 'sync-merge', origin: 'sync' } })
      patchChannel({ decryptPassword: '' })
      void loadSnapshots()
    } catch (err) {
      patch({ busy: null })
      toast.error(t('toast.syncStartFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  /**
   * 方案 A 的入口分派：有基线先做**一次**只读合并预览 —— 有变更直接开裁决视图（复用该次结果）；
   * 全部 skip 提示「已是最新」；无基准 / 请求失败 / ok=false 一律回退老导入确认路径（fail-safe）。
   */
  const runSyncSmart = async (channel: SyncChannel): Promise<void> => {
    // 视觉反馈从**点击那一刻**开始：预览要拉远端快照（整条链最慢的一步），
    // 此前只有回退分支 runSync() 才设 busy ⇒ 点击后数秒界面毫无动静（用户以为没响应）。
    // 这里全程占用 busy（顺带挡住并发的 push/切换），并用 syncPhase 区分阶段文案。
    patch({ busy: 'sync' })
    setSyncPhase('preview')
    try {
      await dispatchSmartSync(channel)
    } finally {
      setSyncPhase(null)
      patch({ busy: null })
    }
  }

  /** AC-4：未落地重试 = 宿主真跑一轮自动同步（`rollbackOnError` 语义分区级落地；手动合并确认复用了也没用）。
   * 失败与跳过都必须可见（静默会让重试看着像生效）；进行态独立（`busy:'retry'`），不借「一键同步」的转圈。 */
  const retryUnlanded = async (channel: SyncChannel): Promise<void> => {
    patch({ busy: 'retry' })
    try {
      const res = await api.autosyncRun(channel)
      if (res.status === 'failed' || res.status === 'partial') toast.error(t(res.status === 'partial' ? 'channel.autosyncPartial' : 'channel.autosyncFailed') + failureDetailSuffix(res.error, t('common.labelSeparator')))
      if (res.status === 'skipped') toast.info(t(skipReasonKey(res.skipReason) ?? 'history.autosyncReasonUnknown'))
      await loadStatus()
    } catch (err) {
      const missing = isAutosyncUnavailable(err)
      toast.error(t(missing ? 'toast.autosyncRunUnavailable' : 'toast.autosyncRunFailed') + failureDetailSuffix(missing ? '' : err, t('common.labelSeparator')))
    } finally {
      patch({ busy: null })
    }
  }

  /**
   * 一键同步的实际分派（busy/阶段标志由 runSyncSmart 统一持有）。
   *
   * 2026-12-05 起主按钮走 **v2 任务**（用户明确要求）：一次 `POST /sync/v2/run` 把该通道
   * 已选分区排成任务并跑一轮。v1 的「预览 → 逐项裁决 → 合并」不再参与主按钮；
   * 差异确认与 `runSync()` 仍留给其它入口，**没有删除**。
   *
   * 代价（必须让用户看见）：v2 没有逐项勾选这一步，遇到冲突是**整轮拒绝**或**整分区不落地**。
   * 所以每种回执各自说人话（未接线 / 已有一轮在跑 / 被拒 / 部分落地），绝不套用「同步成功」。
   */
  const dispatchSmartSync = async (channel: SyncChannel): Promise<void> => {
    switchChannel(channel)
    // 先清在途的差异确认会话（否则它持有的临时 ZIP 一直留在宿主 syncSessions 里）。
    // 主按钮已不走合并路径，这里仍清一次：用户可能刚点过「从远端合并到本机」。
    const staleConfirm = stateRef.current.confirmSession
    if (staleConfirm !== null) { try { await api.cancel(staleConfirm.syncSessionId) } catch { /* 尽力清理 */ } patch({ confirmSession: null, confirmDecisions: null }) }

    // 不猜「全部」：没勾分区就停在这里，一个请求都不发（宿主侧对这一条同样回 400）。
    const sections = channelStateOf(channel).syncSections
    if (sections.length === 0) { toast.error(t('mode.atLeastOne')); return }

    setSyncPhase('sync')
    try {
      const call = await runV2SyncAndClassify(api, sections)
      const notice = describeSyncV2Run(call.summary, t)
      if (notice.tone === 'ok') toast.ok(notice.text)
      else if (notice.tone === 'info') toast.info(notice.text)
      else toast.error(notice.text)
      // v1 状态与 v2 任务卡都刷：用户在任一处看不到「刚发生了什么」，就等于没发生。
      await loadStatus()
      setV2Refresh((tick) => tick + 1)
    } catch (err) {
      toast.error(t('toast.syncV2Unavailable', { reason: redact(err instanceof Error ? err.message : String(err)) }))
    }
  }

  /* ------------------------------------------------ 通道子 tab 切换 */

  /** 切换通道子 tab：记录偏好 + 拉取目标通道远端快照。busy 时禁用切换（防并发操作）。 */
  const switchChannel = (ch: SyncChannel): void => {
    if (ch === state.channel || state.busy !== null) return
    patch({ channel: ch })
    dirtyRef.current = resetDirty() // 旧通道的 dirty 不得永久屏蔽新通道的同名键
    writeStoredChannel(ch) // 同步写 localStorage 立即生效（status 未带回填时的兜底）
    // 异步持久化到磁盘（ui-prefs.json，随 self 分区进导出备份）；失败静默降级
    void api.saveUiPrefs({ lastSyncChannel: ch }).catch(() => { /* 保存失败不阻断切换 */ })
    void loadSnapshots(undefined, ch)
  }

  /* ------------------------------------------------ 自动同步（按通道） */

  const toggleAutosync = async (channel: SyncChannel, enabled: boolean): Promise<void> => {
    patchChannelOf(channel, { autosyncEnabled: enabled })
    try {
      const updated = await api.autosyncUpdate({ transport: channel, enabled, interval: channelStateOf(channel).autosyncInterval })
      patchChannelOf(channel, { autosync: updated, autosyncEnabled: updated.enabled, autosyncInterval: updated.interval })
      // M-20：乐观更新已生效，补一条终局回执确认宿主已受理
      toast.ok(t('toast.autosyncUpdated'))
    } catch (err) {
      // R-20/M-20：失败必须提示 —— 界面是乐观更新，用户会以为开关已生效
      toast.error(t('toast.autosyncUpdateFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  const updateAutosyncInterval = async (channel: SyncChannel, interval: AutosyncInterval): Promise<void> => {
    patchChannelOf(channel, { autosyncInterval: interval })
    try {
      const updated = await api.autosyncUpdate({ transport: channel, enabled: channelStateOf(channel).autosyncEnabled, interval })
      patchChannelOf(channel, { autosync: updated, autosyncEnabled: updated.enabled, autosyncInterval: updated.interval })
      toast.ok(t('toast.autosyncUpdated'))
    } catch (err) {
      toast.error(t('toast.autosyncUpdateFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  /** 更新自动同步策略项（只传要改的字段；enabled+interval 显式带上是宿主 read-modify-write 的前提）。返 `true` = 已写盘。 */
  const updateAutosyncOptions = async (
    channel: SyncChannel,
    patch: { realtime?: boolean; autoApplyTier?: AutosyncAutoApplyTier; conflictPolicy?: AutosyncConflictPolicy; autoApplySections?: SectionId[]; rollbackOnError?: boolean },
  ): Promise<boolean> => {
    const cs = channelStateOf(channel)
    if (patch.realtime !== undefined) patchChannelOf(channel, { autosyncRealtime: patch.realtime })
    try {
      const updated = await api.autosyncUpdate({
        transport: channel,
        enabled: cs.autosyncEnabled,
        interval: cs.autosyncInterval,
        ...patch,
      })
      patchChannelOf(channel, {
        autosync: updated,
        autosyncEnabled: updated.enabled,
        autosyncInterval: updated.interval,
        autosyncRealtime: updated.realtime ?? true,
      })
      toast.ok(t('toast.autosyncUpdated'))
      return true
    } catch (err) {
      toast.error(t('toast.autosyncUpdateFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
      return false
    }
  }

  /** 远端是否就绪（四通道统一判据在 ui 层：git/webdav=地址非空，s3/gist=表单校验通过）。 */
  const remoteReadyOf = (channel: SyncChannel): boolean => channelRemoteReady({ ...formOf(state), channel })
  /** 云端点表单的校验问题（对话框内联提示用；git/webdav 恒为空表）。 */
  const cloudIssues: CloudFormIssue[] = validateCloudForm(formOf(state))
  const pushView = pushReportView(state.pushReport, uiT, state.pushSectionCounts)
  const githubView = computeGithubLoginView(
    state.github.phase, state.github.userCode, state.github.verificationUri, state.github.error, uiT,
  )
  /** GitHub 流程进行中（请求设备码 / 等待授权 / 轮询）：禁用 push/pull，避免无凭据操作 */
  const githubBusy = isGithubFlowInFlight(state.github.phase)

  /** 勾选为空 → 禁止推送（勾选集合就是同步范围）；加密推送校验见 ui/sync-settings-view.computeEncryptInvalid（密码只进内存 / 凭据库）。 */

  /** 单个通道卡（UI v2 §8：未配置走矮态单行 ≈56px）。⚠️ 必须是**渲染函数**而不是内联组件：内联组件每次渲染都是新标识，
   *  React 整棵子树重挂 —— 真机上「选择历史快照」下拉（onOpen → loadSnapshots → 父重渲染）当场被关掉、选不中。 */
  /** v3 §2.2-3：通道详情折叠态，缺省 = 活跃通道展开；纯瞬态查看状态，不持久化（四卡全开远超 564×720 画布）。 */
  const [channelExpanded, setChannelExpanded] = useState<Partial<Record<SyncChannel, boolean>>>({})
  /**
   * 差异预览（SY-10）。放**页面级**而不是卡内：`v2/diff` 比的是「当前生效通道」
   * （`sync-config.json` 的 `transport` 单一），卡内按钮会让用户以为在看那张卡自己的差异
   * ——`groupId` 在 v2 尚无注册表，`scanLocal` 一律按当前通道忽略它。
   */
  const [diffOpen, setDiffOpen] = useState(false)
  /**
   * 「回到某一版」（SY-12 对象级恢复）。与差异预览同理放页面级：恢复的候选对象来自
   * **某一份历史快照**（`snapshot-objects` 真读盘），与「哪个通道」无关，与「哪一份快照」有关。
   */
  const [restoreOpen, setRestoreOpen] = useState(false)
  const isChannelExpanded = (c: SyncChannel): boolean => channelExpanded[c] ?? (c === state.channel)
  const toggleChannelExpanded = (c: SyncChannel): void => {
    setChannelExpanded((prev) => ({ ...prev, [c]: !(prev[c] ?? (c === state.channel)) }))
  }
  /** 折叠体 id（与入口卡的 aria-controls 配对；Collapse 的 id 恒有值） */
  const channelContentId = (c: SyncChannel): string => 'sync-channel-' + c

  /** 概览带（SY-01）：派生量全在 `useSyncPageTopState` 里（只喂当前通道，别的通道拿 undefined）。 */
  const pageTop = useSyncPageTopState(api, state.statusInfo, state.channel, state.busy === 'sync')
  const logScroll = useSyncLogScroll()

  const renderChannelCard = (channel: SyncChannel): ReactNode => {
    // 2026-11-14：只渲染**已配置**的通道卡（判据只有 remoteReadyOf 一处），其余进 AddChannelCard
    if (!remoteReadyOf(channel)) return null
    const cs = channelStateOf(channel)
    const ready = remoteReadyOf(channel)
    const busy = state.busy !== null
    return (
      <>
        <SyncChannelEntryCard
          t={t} channel={channel} statusInfo={state.statusInfo} remoteReady={ready}
          repoUrl={state.repoUrl} webdavUrl={state.webdavUrl} s3Endpoint={state.s3Endpoint} gistId={state.gistId}
          onOpen={() => { openChannelDialogFor(channel) }}
          onClear={() => { setClearTarget(channel) }}
          onRunSync={() => { void runSyncSmart(channel) }}
          onRetryUnlanded={() => { void retryUnlanded(channel) }}
          busy={busy}
          onOpenAutosync={() => { openSyncSettingsFor(channel, 'settings') }}
          onOpenSettings={() => { openSyncSettingsFor(channel) }}
          pendingCount={pageTop.pendingOf(channel)}
          unlanded={{ show: channel === state.channel, sectionName, retrying: state.busy === 'retry' }}
          expanded={ready ? isChannelExpanded(channel) : undefined}
          contentId={ready ? channelContentId(channel) : undefined}
          onToggleExpanded={ready ? () => { toggleChannelExpanded(channel) } : undefined}
        />
        <Collapse open={ready && isChannelExpanded(channel)} id={channelContentId(channel)} className={css.syncChannelBody}>
        {ready && (
          <Card>
            {/* 摘要行（2026-11-14 用户要求：分区 / 加密 / 解密三块收进「同步设置」弹窗，
                卡内只留一行）。留下的是 push 之前**必须看见**的两个判断依据：选了多少分区、
                加密开没开 —— 不需要的说明文字一律不进这一行。设置仍按通道独立（§8），
                点按钮前先 switchChannel，弹窗里的改动写进该通道的切片。 */}
            <div className={css.sectionPickerRow}>
              <span className={css.groupLabel}>{t('mode.title')}</span>
              <span className={css.categoryDesc}>
                {state.loadError !== null ? t('load.failed')
                  : state.catalog.length === 0 ? t('common.loading')
                    : t('mode.selectedCount', { n: String(cs.syncSections.length), total: String(state.catalog.length) })}
              </span>
              <Badge kind={cs.encrypt ? 'ok' : 'info'}>{cs.encrypt ? t('mode.encryptOn') : t('mode.encryptOff')}</Badge>
              {/* 这一行只剩「设置」入口：只读自检回到它服务的快照行（低频诊断与受控控件同排）。 */}
              <Button className={css.pickerBtn} onClick={() => { openSyncSettingsFor(channel) }} disabled={busy}>
                {t('mode.settingsOpen')}
              </Button>
            </div>
            {cs.syncSections.length === 0 && <Banner kind="warn">{t('mode.atLeastOne')}</Banner>}
            {gistSessionsRiskKey(channel, cs.syncSections) !== null && <Banner kind="warn">{t(gistSessionsRiskKey(channel, cs.syncSections)!)}</Banner>}
            {/* 动作行（方案 A）：用户只面对两个方向，合并裁决并入下行（有基线走三方裁决、无基线走导入确认），
                按已确证远端事实只让一个落在 primary（issue 115：并排两个都亮看不出按哪个）。
                2026-11-01：两枚改为平分整行宽（flex 1 1 0）—— 三个宽度各异的文字按钮并排时右边缘参差、
                每个都像主行动；只读自检因此退到下方工具组（与「刷新快照」同款 28px 图标按钮，title 给全名）。 */}
            <div className={css.actionRow} data-split>
              <Button
                className={css.splitBtn}
                variant={pickSyncPrimary(state.statusInfo, channel) === 'sync' ? 'primary' : 'ghost'}
                disabled={busy}
                loading={state.busy === 'sync'}
                onClick={() => { void runSyncSmart(channel) }}
              >
                {state.busy === 'sync'
                  ? (syncPhase === 'preview' ? t('syncflow.checkingRemote') : t('syncflow.syncing'))
                  : t('syncflow.button')}
              </Button>
              <Button className={css.splitBtn} variant={pickSyncPrimary(state.statusInfo, channel) === 'push' ? 'primary' : 'ghost'} disabled={!computeSyncButtons(state.busy, ready, uiT).canPush || githubBusy || !hasSelectedSections(cs) || computeEncryptInvalid(cs)} onClick={() => { switchChannel(channel); void runPushPreview() }}>
                {computeSyncButtons(state.busy, ready, uiT).pushLabel}
              </Button>
            </div>
            {/* 同步在途的活动条：按钮 Spinner 只在按钮上，这条横条让「正在拉远端快照」在整张卡上可见 */}
            {syncPhase !== null && <SyncActivityBar phase={syncPhase} t={t} />}
            {/* 选择历史快照（该通道的远端快照；缺省 = 最新）。
                支持点击/展开即刷新，另有主动刷新按钮 —— 两个入口都保留（v1 行为不变）。 */}
            <div className={css.snapshotPickerRow}>
              <label className={css.field} style={{ flex: '1 1 auto', minWidth: 0 }}>
                <span className={css.fieldLabel}>{t('syncflow.selectSnapshot')}</span>
                <Select
                  value={cs.selectedSnapshotId}
                  disabled={busy}
                  ariaLabel={t('syncflow.selectSnapshot')}
                  onOpen={() => { void loadSnapshots(undefined, channel) }}
                  onChange={(next) => {
                    patchChannelOf(channel, { selectedSnapshotId: next })
                    switchChannel(channel)
                    void runSync(next === '' ? undefined : next)
                  }}
                  options={[
                    { value: '', label: t('syncflow.latestSnapshot') },
                    ...cs.snapshots.map((s) => ({
                      value: s.id,
                      label: s.id
                        + t('syncflow.snapshotOption', { date: s.createdAt.slice(0, 10), count: String(s.sectionCount) })
                        // ⑥ 设备身份：只有快照确实带 deviceName 时才追加（旧快照不显示占位空串）
                        + (deviceLabel(s, (device) => t('syncflow.snapshotDevice', { device })) ?? ''),
                    })),
                  ]}
                />
              </label>
              {/* 工具组（2026-11-01）：刷新与只读自检都是低频诊断动作、都只服务这一行，收成两枚 28px 图标
                  按钮（与下拉同高、同组右对齐）。此前刷新是带图标的宽文字按钮，把下拉压到约 380px。 */}
              <span className={css.pickerAction}>
                <button type="button" className={css.iconBtn} onClick={() => { void loadSnapshots(undefined, channel, true) }}
                  disabled={busy} aria-label={t('syncflow.refreshSnapshots')} title={t('syncflow.refreshSnapshots')}
                  aria-busy={cs.loadingSnapshots === true || undefined}>
                  {cs.loadingSnapshots === true ? <Spinner /> : <RefreshIcon size={16} />}
                </button>
                <SyncProbeRow t={t} api={api} presentation="icon" remoteReady={ready} busy={busy}
                  body={buildSyncChannelBody({ ...formOf(state), channel })} />
              </span>
              {/* 空态 = 选快照这一行的状态，跟控件同排（徽章），不另占一行：
                  此前它是 picker 下方单独一行的 hint，把下面整块内容整体顶低 4+10px。 */}
              {cs.snapshots.length === 0 && cs.loadingSnapshots !== true && (
                <span className={css.pickerAction}>
                  <Badge kind="info">{t('syncflow.noSnapshots')}</Badge>
                </span>
              )}
            </div>
          </Card>
        )}
        {/* v3（P-IA-7 / §2.2-6）的教训保留：加密与解密**属于这一条通道**。
            2026-11-14 起它们搬进「同步设置」弹窗（入口是上方摘要行的按钮），打开前先 switchChannel，
            弹窗内每个 handler 都写该通道的切片 —— 仍然不会出现「四个通道共用一份加密设置」。 */}
        {/* issue #79：工作副本（git 专属；确认弹窗/宿主调用/回执全在 WorkDirCard.tsx） */}
        {ready && channel === 'git' && <WorkDirCard t={t} api={api} workDir={state.statusInfo?.workDir} busy={busy} onChanged={() => { void loadStatus() }} />}
        {/* issue #59：远端快照列表不完整时的常驻告知（push 报成功但列表为空时，这里是唯一线索）。
            v3：跟着**它所属的通道**走（此前挂页面级 = 显示的是隐式当前通道的列表）。 */}
        {ready && <UnreadableSnapshotsBanner items={cs.unreadableSnapshots} t={t} />}
        </Collapse>
      </>
    )
  }

  const channelSkeleton: SyncChannelSkeletonPlan | null = state.loading && state.statusInfo === null ? syncChannelSkeletonPlan({ form: formOf(state), channel: state.channel }) : null
  /* ------------------------------------------------ 渲染 */
  return (
    <div className={css.viewBody}>
      {/* SY-01 顶部：页头 + 两个入口 + 概览带（文案与四格口径全在 `ui/sync-overview.ts`）。 */}
      <SyncPageTop
        t={t} headline={pageTop.headline} overview={pageTop.overview} alerts={pageTop.alerts}
        onResolveConflict={() => { void runSyncSmart(state.channel) }} onShowLog={logScroll.request}
        onRefresh={() => { void loadStatus(); pageTop.reload() }}
        refreshing={state.loading || pageTop.refreshing}
        onOpenDiff={() => { setDiffOpen(true) }}
        onOpenRestore={() => { setRestoreOpen(true); void loadSnapshots(undefined, state.channel) }}
        configured={state.statusInfo?.configured === true}
      />

          {/* M-16：页面级加载失败就地提示（此前 loadError 只写不读，宿主不可达时整页显示「未配置」假象）。
              ErrorBanner 必须常驻到重试成功 —— 它是**页面是否可用**的前提，不能交给会自动消失的 Toast。 */}
          {state.loadError !== null && (
            <ErrorBanner
              error={t('load.failed') + t('common.labelSeparator') + redact(state.loadError)}
              onRetry={() => { void loadStatus() }}
              retrying={state.loading}
              t={api.t}
            />
          )}

          {/* 2026-11-14 用户要求：页面只留**已配置**的通道卡，其余通道收进末尾那张「添加通道」卡
              （点开选通道 → 进配置弹窗）。此前四张恒显示、理由是「配完 Git 找不到 WebDAV 会被当成
              bug」；那条理由现在由 AddChannelCard 承接 —— 只要还有未配置通道，它就常驻页面末尾。
              2026-11-19：首屏（首次加载、未拿到 status）交给 SyncChannelSection 铺真实尺寸骨架。 */}
          <SyncChannelSection skeleton={channelSkeleton} label={t('common.loading')}>
            {renderChannelCard('git')}
            {renderChannelCard('webdav')}
            {renderChannelCard('s3')}
            {renderChannelCard('gist')}
            <AddChannelCard t={t} channels={SYNC_CHANNEL_ORDER.filter((c) => !remoteReadyOf(c))} onPick={openChannelDialogFor} />
          </SyncChannelSection>
          {/* 通道配置弹窗（渲染段拆到 ChannelConfigDialog，t42）：只配置**打开它的那条通道**，弹窗内不提供切换 */}
          <ChannelConfigDialog
            open={channelOpen}
            api={api}
            t={t}
            uiT={uiT}
            form={formOf(state)}
            cloudIssues={cloudIssues}
            busy={state.busy !== null}
            savingConfig={state.savingConfig}
            statusInfo={state.statusInfo}
            githubSignedIn={state.githubSignedIn}
            saveTick={saveTick}
            githubView={githubView}
            onClose={closeChannelDialog}
            onFormChange={(p) => { dirtyRef.current = markDirty(dirtyRef.current, Object.keys(p)); patch(p); scheduleConfigSave() }}
            onGithubStart={() => { void runGithubStart() }}
            onGithubCancel={() => { void runGithubCancel() }}
          />
          {/* 断开通道配置的二次确认：**独立于配置弹窗**（不在弹窗里嵌套弹窗 —— Radix 遮罩层
              嵌套会让内层点不动，见 Modal.tsx 的说明）。确认成功后由 onChannelCleared 统一收尾。 */}
          {clearTarget !== null && (
            <ChannelClearConfirmDialog
              open channel={clearTarget} api={api} t={t}
              beforeClear={() => prepareClear({ cancelPendingSave: () => dropPendingSave(true), isBusy: () => saveQueueRef.current.inFlight, busyMessage: t('channel.clearBusy') })}
              onCancel={() => { setClearTarget(null) }}
              onCleared={() => { onChannelCleared(clearTarget) }}
            />
          )}

          {/* v3：页面级的「同步分区」卡已删除 —— 同一张卡此前在**每个已配置通道卡内**
             与页面级各渲染一次（重复表达），且页面级那张绑定的是隐式的「当前通道」。
             分区选择现在只存在于它所属的通道卡内（§2.2-6、不变量 §3-19）。 */}

          {/* 同步设置弹窗（渲染段拆到 SyncSettingsDialog / SyncSecuritySection）。
              2026-11-14 用户要求：分区 / 自动同步 / 加密与密钥导出 / 解密密码四块收进这一个弹窗，
              页面只留一行摘要。内含三个页签：「同步内容」（分区 + 会话点名）/「自动同步」
              （整块复用 AutosyncCard）/「加密与密码」；通道卡只保留快照行与两枚方向按钮。 */}
          <SyncSettingsDialog
            open={settingsOpen} initialTab={settingsTab}
            t={t} cmT={cmT} uiT={uiT} sectionName={sectionName}
            catalog={state.catalog}
            sections={chState.syncSections}
            sessionsLimit={chState.sessionsLimit}
            sessionsInclude={chState.sessionsInclude}
            deletePlugins={chState.deletePlugins}
            installPlugins={chState.installPlugins}
            sessionNode={sessionPickerNode}
            sessionPending={sessionInvPending}
            sessionFailed={sessionInvFailedRef.current}
            onToggleSection={(id, checked) => { toggleSyncSection(state.channel, id, checked) }}
            onSessionsLimit={(value) => { setSessionsLimit(state.channel, value) }}
            onSessionsInclude={(ids) => { setSessionsInclude(state.channel, ids) }}
            onTogglePluginSwitch={(key, next) => { setPluginSwitch(state.channel, key, next) }}
            busy={state.busy !== null}
            onToggleAutosync={(enabled) => { void toggleAutosync(state.channel, enabled) }}
            onUpdateAutosyncInterval={(interval) => { void updateAutosyncInterval(state.channel, interval) }}
            onUpdateAutosyncOptions={(patchOptions) => updateAutosyncOptions(state.channel, patchOptions)}
            settings={chState}
            {...(state.statusInfo?.pendingMerge === undefined ? {} : { pendingMerge: state.statusInfo.pendingMerge })}
            onToggleEncrypt={(next) => { setEncrypt(state.channel, next) }}
            onToggleIncludeSecrets={(next) => { setIncludeSecrets(state.channel, next) }}
            onPatchSettings={(patchSettings) => { patchChannelOf(state.channel, patchSettings) }}
            onPersistEncryptPassword={() => { void persistEncryptPassword(state.channel) }}
            onPersistDecryptPassword={() => { void persistDecryptPassword(state.channel) }}
            onClearSavedPassword={() => { clearSavedDecryptPassword(state.channel) }}
            onClose={() => { setSettingsOpen(false) }}
          />
          {/* v3：页面级的加密/解密/快照列表卡已移入各自的通道卡（见 renderChannelCard）。 */}
          {/* 同步记录（只留操作日志）。2026-11-14 用户要求删掉原先那条「在产物库查看远端快照」
              指路按钮：远端快照本来就在产物库的来源页签里，页面不必另递一只手指过去。 */}
          <SyncLogList api={api} t={t} sectionName={(id) => sectionName(id as SectionId)} scrollSignal={logScroll.signal} />

          {/* P0-②：push 前只读预览确认弹窗（「将推送什么」→ 确认后才真正上传；Radix Modal） */}
          <Modal
            open={state.pushPreview.open}
            onClose={() => { patch({ pushPreview: { preview: null, open: false } }) }}
            title={t('syncflow.pushPreviewTitle')}
            wide
            busy={state.busy === 'push'}
          >
            <Modal.Header
              title={t('syncflow.pushPreviewTitle')}
              closeLabel={t('common.close')}
              onClose={() => { patch({ pushPreview: { preview: null, open: false } }) }}
              closeDisabled={state.busy === 'push'}
            />
            <Modal.Body scroll>
              <PushPreviewCard preview={state.pushPreview.preview} t={t} uiT={uiT} sectionName={sectionName} />
              {/* issue 140：内容没变时缺省不新建快照（远端不再堆重复快照）。要「就算一样也新建」
                  必须在这里显式勾选 —— 与 agent 侧的 force 是同一个开关，只是给了等价入口。 */}
              <Checkbox
                checked={forcePush}
                onChange={setForcePush}
                disabled={state.busy === 'push'}
                label={t('syncflow.pushForce')}
              />
            </Modal.Body>
            <Modal.Footer>
              <Button
                variant="ghost"
                disabled={state.busy === 'push'}
                onClick={() => { patch({ pushPreview: { preview: null, open: false } }) }}
              >
                {t('syncflow.cancel')}
              </Button>
              <Button
                variant="primary"
                loading={state.busy === 'push'}
                disabled={state.busy === 'push' || pushPreviewBlocked(state.pushPreview.preview, forcePush)}
                onClick={() => { void runPush() }}
              >
                {t('syncflow.pushConfirm')}
              </Button>
            </Modal.Footer>
          </Modal>

          {/* 推送结果弹窗（Radix Modal） */}
          <Modal
            open={state.pushReport !== null && pushView !== null}
            onClose={() => { patch({ pushReport: null }) }}
            title={t('push.title')}
            cardStyle={{ width: 'min(640px, 100%)', maxHeight: '85vh' }}
          >
            <Modal.Header
              title={t('push.title')}
              closeLabel={t('common.close')}
              onClose={() => { patch({ pushReport: null }) }}
            />
            <Modal.Body scroll style={{ maxHeight: '70vh' }}>
              {pushView !== null && (<>
                <Banner kind={pushView.kind === 'ok' ? 'ok' : pushView.kind === 'skipped' ? 'info' : 'error'}>{pushView.headline}</Banner>
                {pushView.sections.length > 0 && (
                  <PushReportSections sections={pushView.sections} counts={pushView.counts}
                    sectionName={(id) => sectionName(id as SectionId)} label={t('sections.title')} />
                )}
                {pushView.warnings.length > 0 && (
                  <div>
                    <span className={css.fieldLabel}>{t('warnings.title')}</span>
                    <ul className={css.warnList}>
                      {pushView.warnings.map((w, i) => <li key={i}>{redact(w)}</li>)}
                    </ul>
                  </div>
                )}
              </>)}
            </Modal.Body>
            <Modal.Footer>
              <Button variant="primary" onClick={() => { patch({ pushReport: null }) }}>
                {t('common.close')}
              </Button>
            </Modal.Footer>
          </Modal>
          {/* 一键同步差异确认**不再是弹窗**（2026-11-30）：改由 `SyncMergeTask` 在任务面板里承载
              （`task.kind = 'sync-merge'`，见 ConfigManagerSection）。这里只负责在 /sync/sync 成功后开面板。 */}

          {/* Sync 2.0（实验）：任务进度 / 概览 / 设备三块。缺省收起 —— 今天 6/10 条 v2 端点回
              「读不出」（缺数据源），摊开会是一屏读不出；展开才取数、手动刷新，无轮询。
              页落位不变：仍是 sync 页内的一个区块，不新增页面（DESIGN.md 四页约束）。 */}
          <SyncV2Section api={api} t={t} refreshSignal={v2Refresh} />

          {/* SY-10：差异预览（只读；六类对象差异，`unknown` 单独成组） */}
          <SyncDiffDialog open={diffOpen} api={api} t={t} onClose={() => { setDiffOpen(false) }} />

          {/* SY-12：回到某一版（对象级恢复；串行写、逐项结果、失败不回滚已成功项） */}
          <SyncRestoreDialog
            open={restoreOpen} api={api} t={t} snapshots={chState.snapshots}
            onClose={() => { setRestoreOpen(false) }}
          />
    </div>
  )
}
