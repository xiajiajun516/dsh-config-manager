import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SyncPullReport, SyncPushReport } from '../../sync/sync-engine.ts'
import type { SectionId } from '../../schema/types.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import { copyTextToClipboard } from '../common/infra/clipboard.ts'
import { sectionLabeler } from '../common/data/section-labels.ts'
import { runStore, toSyncStoreSlice, type SyncConfirmDecisions, type SyncStoreSlice } from '../run-store.ts'
import type {
  AutosyncAutoApplyTier, AutosyncConflictPolicy, AutosyncInterval, AutosyncStatusResponse, SyncApi,
  SyncPushPayload, SyncPushPreviewView, SyncStartResponse, SyncStatusResponse,
} from './sync-api.ts'
import { isWorkdirBusyError, unlandedRoundsOf } from './sync-api.ts'
import { describeSyncV2Run, runV2SyncAndClassify, type SyncV2RunCall } from './sync-entry.ts'
import { buildPluginKeptView, type PluginKeptView } from '../../ui/plugin/kept-view.ts'
import { skipReasonKey } from './history-model.ts'
import { consumeMergeDecision } from './merge-request.ts'
import { reportPreviewFailure } from './preview-failure.ts'
import { savedConfigState } from './config-save-state.ts'
import { formPatchFromStatus, markDirty, resetDirty } from './config-dirty.ts'
import { clearedChannelFormFields, shouldDiscardSaveResult } from './config-clear-guard.ts'
import {
  channelMapOf, channelStateMap, computeGithubLoginView, defaultChannelSyncState,
  githubPollMessage, isClientChannel, pushDoneToastKey, pushReportView, readStoredChannel, sectionCountsOf,
  initialSyncSections, normalizeSessionsLimit, syncSectionOptions, writeStoredChannel, SYNC_CHANNEL_ORDER,
  failureDetailSuffix, isAutosyncUnavailable,
} from './sync-view.ts'
import type {
  ChannelSyncState, GithubLoginPhase, SyncChannel, SyncSectionOption,
} from './sync-view.ts'
import {
  buildSelectionRequest, buildSyncChannelBody, buildSyncConfigBody, buildSyncPushBody,
  channelBackfillFromStatus, channelRemoteReady, encryptToggle,
  githubPollDecision, includeSecretsToggle, isGithubFlowInFlight, resolveInitialChannel,
  needsSessionInventory, saveQueueOnFlush, saveQueueOnRequest, saveQueueOnSettled, syncChannelSkeletonPlan, toggleSectionSelection,
  validateCloudForm, DEFAULT_S3_PROVIDER,
  SYNC_CONFIG_SAVE_DEBOUNCE_MS,
} from '../../ui/sync-settings-view.ts'
import type { CloudFormIssue, SaveQueueState, SyncChannelSkeletonPlan, SyncFormSnapshot } from '../../ui/sync-settings-view.ts'
import type { SelectionSection } from '../../ui/selection-model.ts'
import type { ExportPreviewResponse } from '../api.ts'
import { useSyncPageTopState } from './use-sync-diff.ts'
import { v2PushPreviewFromDiff } from '../../ui/sync-overview.ts'
import { useSyncV2LiveProgress } from './use-sync-progress.ts'
import type { SyncActivityPhase } from './SyncActivityBar.tsx'
import { evaluateBaselineStaleness } from '../../sync/baseline/staleness.ts'
import type { BaselineStaleNotice } from './SyncChannelCard.tsx'

/** P0-②：push 前预览弹窗的视图数据（持久化切片；非敏感，刷新后可恢复确认态） */
export interface PushPreviewSlice {
  preview: SyncPushPreviewView | null
  open: boolean
}

interface SelectionPatch {
  sections?: SectionId[]
  sessionsLimit?: number
  sessionsInclude?: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  encrypt?: boolean
  includeSecrets?: boolean
  deletePlugins?: boolean
  installPlugins?: boolean
  encryptPassword?: string
  decryptPassword?: string
  clearEncryptPassword?: boolean
  clearDecryptPassword?: boolean
}

export interface SyncUiState {
  loading: boolean
  loadError: string | null
  statusInfo: SyncStatusResponse | null
  /**
   * 「工作副本忙」兜底标记（SYNC-UI-01）：某次 `/sync/status` 以 busy 错误码失败时置真。
   *
   * 为什么单独一个布尔：错误包里**不带** `workdirLock`（那是成功响应才有的只读字段），
   * 于是只能知道「忙」、不知道占用者 —— 界面据此说「工作副本正在同步中」+ 一句「会自己恢复」，
   * 而不是弹一条错误横幅让用户去点重试。取消标记的唯一途径是下一次成功响应。
   */
  workdirBusy: boolean
  channel: SyncChannel
  repoUrl: string
  gitSubdir: string
  token: string
  webdavUrl: string
  webdavUsername: string
  webdavPassword: string
  s3Provider: string
  s3Endpoint: string
  s3Region: string
  s3Bucket: string
  s3Prefix: string
  s3AccessKeyId: string
  s3PathStyle: boolean
  s3Secret: string
  gistId: string
  gistApiBaseUrl: string
  gistFilePrefix: string
  gistToken: string
  byChannel: Record<SyncChannel, ChannelSyncState>
  catalog: SyncSectionOption[]
  savingConfig: boolean
  busy: 'sync' | 'push' | 'pull' | 'rollback' | 'retry' | null
  pushReport: SyncPushReport | null
  /** issue 176：Sync v2 同步/推送本轮「保留的插件（N）+ 原因」；空清单为 null（整节不渲染）。 */
  v2PluginKept: PluginKeptView | null
  pushSectionCounts: Record<string, number>
  pushPreview: PushPreviewSlice
  pullReport: SyncPullReport | null
  confirmSession: SyncStartResponse | null
  confirmDecisions: SyncConfirmDecisions | null
  rollbackOnError: boolean
  lastRestoreId: string | null
  error: string | null
  github: GithubUiState
  githubSignedIn: boolean | null
}

interface GithubUiState {
  phase: GithubLoginPhase
  flowId: string
  userCode: string
  verificationUri: string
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
  workdirBusy: false,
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
  v2PluginKept: null,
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
    channel: resolveInitialChannel(s.channel, readStoredChannel()),
    repoUrl: s.repoUrl,
    gitSubdir: s.gitSubdir,
    token: s.token,
    webdavUrl: s.webdavUrl,
    webdavUsername: s.webdavUsername,
    webdavPassword: s.webdavPassword,
    byChannel: channelMapOf((ch) => ({ ...defaultChannelSyncState(), ...storedChannelState(s.byChannel, ch) })),
    busy: s.busy,
    savingConfig: s.savingConfig,
    pushReport: s.pushReport,
    v2PluginKept: null,
    pushPreview: s.pushPreview ?? { preview: null, open: false },
    confirmSession: s.confirmSession,
    confirmDecisions: s.confirmDecisions,
    rollbackOnError: s.rollbackOnError,
    lastRestoreId: s.lastRestoreId,
    error: s.error,
    loadError: s.loadError,
  }
}

export function formOfSyncUiState(s: SyncUiState): SyncFormSnapshot {
  return {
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
  }
}

/**
 * issue 178：把判定层的结论翻成卡片要的两行文案（`src/sync/baseline/staleness.ts` 只给事实）。
 *
 * 数据只走真实链路：`autosync.unlandedSections` / `unlandedRounds` 由宿主读 `sync-state.json`
 * 回传（`route-support.ts` 的 `readUnlandedLedger` 在同一份快照里一起取）。轮数经 `unlandedRoundsOf`
 * 还原成逐轮观测（count=c ⇒ 出现在最后 c 轮）；本函数**不**自己数轮、不补字段、不复制阈值。
 *
 * 三条纪律（与判定层同一口径）：
 *  1. `stale !== true` ⇒ `undefined`：未知与新鲜都不出提示 —— 绝不把「说不准」画成「正常」；
 *  2. 文案一律取字典键（`channel.baselineStale*`），分区名走 `sectionName`，不渲染裸 `SectionId`；
 *  3. 列表分隔符取 `common.listSeparator`，与「未落地分区」那条既有文案同一套标点。
 */
export function baselineStaleNoticeOf(
  auto: AutosyncStatusResponse | null | undefined,
  t: TranslateNS<'config-manager-sync'>,
  sectionName: (id: SectionId) => string,
): BaselineStaleNotice | undefined {
  if (auto === undefined || auto === null) return undefined
  const verdict = evaluateBaselineStaleness({
    state: { unlandedSections: auto.unlandedSections },
    // issue 178：轮数缺席 ⇒ undefined ⇒ 判定层落 unknown ⇒ 不出提示（绝不回落成「干净」）
    rounds: unlandedRoundsOf(auto.unlandedRounds, auto.unlandedSections),
  })
  if (verdict.stale !== true) return undefined
  return {
    message: t('channel.baselineStale', { n: String(verdict.sections.length) }),
    detail: t('channel.baselineStaleDetail', {
      sections: verdict.sections
        .map((section) => t('channel.baselineStaleItem', {
          section: sectionName(section.id),
          rounds: String(section.rounds),
        }))
        .join(t('common.listSeparator')),
    }),
  }
}

export function useSyncPanelController(
  api: SyncApi,
  t: TranslateNS<'config-manager-sync'>,
  cmT: TranslateNS<'config-manager'>,
) {
  const [state, setState] = useState<SyncUiState>(initFromStore)
  const uiT = api.t
  const sectionName = sectionLabeler(cmT)
  const stateRef = useRef<SyncUiState>(state)
  const mountedRef = useRef(true)
  const [channelOpen, setChannelOpen] = useState(false)
  const [saveTick, setSaveTick] = useState(0)
  const [clearTarget, setClearTarget] = useState<SyncChannel | null>(null)
  const [syncPhase, setSyncPhase] = useState<SyncActivityPhase | null>(null)
  const [forcePush, setForcePush] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'content' | 'settings'>('content')
  const [sessionInv, setSessionInv] = useState<ExportPreviewResponse['sections'][number] | undefined>(undefined)
  const [sessionInvPending, setSessionInvPending] = useState(false)
  const sessionInvFailedRef = useRef(false)
  const sessionInvInFlightRef = useRef(false)
  /** 「工作副本忙」已经排过几次后台重探（上限 3 次：不排成无限定时器）。 */
  const busyRetryRef = useRef(0)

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

  useEffect(() => {
    if (!settingsOpen || settingsTab !== 'content') return
    if (!needsSessionInventory(state.byChannel[state.channel].syncSections)) return
    void fetchSessionInventory()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen, settingsTab, state.byChannel[state.channel].syncSections])

  const openSyncSettingsFor = (channel: SyncChannel, tab: 'content' | 'settings' = 'content'): void => {
    switchChannel(channel)
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  const setSessionsInclude = (channel: SyncChannel, ids: string[]): void => {
    patchChannelOf(channel, { sessionsInclude: ids })
    void saveSelection(channel, { sessionsInclude: ids })
  }

  const setPluginDataSelection = (
    channel: SyncChannel,
    sections: SectionId[],
    pluginDataInclude: string[] | undefined,
    pluginAssetsInclude?: string[] | undefined,
  ): void => {
    patchChannelOf(channel, {
      syncSections: sections,
      ...(pluginDataInclude === undefined ? {} : { pluginDataInclude }),
      ...(pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude }),
    })
    void saveSelection(channel, {
      sections,
      ...(pluginDataInclude === undefined ? {} : { pluginDataInclude }),
      ...(pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude }),
    })
  }

  const commit = (next: SyncUiState): void => {
    stateRef.current = next
    if (mountedRef.current) setState(next)
    runStore.patch({ sync: toSyncStoreSlice(next) })
    runStore.patchSyncPasswords({ token: next.token, webdavPassword: next.webdavPassword })
  }
  const patch = (p: Partial<SyncUiState>): void => commit({ ...stateRef.current, ...p })
  /** issue 176：把 v2 一轮报告里的保留项/待确认项投影成「保留的插件」展示模型（空清单 = null）。 */
  const applyV2PluginKept = (call: SyncV2RunCall): void => {
    const view = buildPluginKeptView(
      {
        ...(call.pluginRemovalSkipped === undefined ? {} : { kept: call.pluginRemovalSkipped }),
        ...(call.pluginRemovalConflicts === undefined ? {} : { conflicts: call.pluginRemovalConflicts }),
      },
      (key, params) => t(key as Parameters<typeof t>[0], params),
    )
    patch({ v2PluginKept: view.isEmpty ? null : view })
  }
  const dismissV2PluginKept = (): void => { patch({ v2PluginKept: null }) }
  const patchChannelState = (ch: SyncChannel, p: Partial<ChannelSyncState>): void => commit({
    ...stateRef.current,
    byChannel: {
      ...stateRef.current.byChannel,
      [ch]: { ...stateRef.current.byChannel[ch], ...p },
    },
  })
  const channelStateOf = (channel: SyncChannel = state.channel): ChannelSyncState => state.byChannel[channel]
  const patchChannelOf = (channel: SyncChannel, p: Partial<ChannelSyncState>): void => patchChannelState(channel, p)
  const patchChannel = (p: Partial<ChannelSyncState>): void => patchChannelOf(state.channel, p)
  const chState: ChannelSyncState = channelStateOf()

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

  const patchGithub = (p: Partial<GithubUiState>): void => commit({
    ...stateRef.current,
    github: { ...stateRef.current.github, ...p },
  })
  const githubPollTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveQueueRef = useRef<SaveQueueState>({ inFlight: false, pending: null })
  const dirtyRef = useRef<Set<string>>(new Set())
  const epochRef = useRef(0)
  const dropPendingSave = (keepInFlight: boolean): void => {
    if (saveTimer.current !== null) { clearTimeout(saveTimer.current); saveTimer.current = null }
    saveQueueRef.current = { inFlight: keepInFlight && saveQueueRef.current.inFlight, pending: null }
  }
  const loadingSnapshotsRef = useRef<Record<SyncChannel, boolean>>(channelMapOf(() => false))

  /**
   * 首屏状态：**只取摘要**（`detail=0`）。
   *
   * 为什么不再要全量：`/sync/status` 的完整自检要跑 5 条 git 子进程（仓库实测 585 ms、
   * 端点 730 ms），而它多给出的只有 ahead / dirty / 远端快照数三项 —— 只喂 `WorkDirCard`
   * 的告警判定，不在首屏关键路径上。摘要档实测 ~170 ms，省下的一次自检由
   * `refreshWorkDirFacts()` 在后台补上，到货后原位替换 `statusInfo`。
   */
  const loadStatus = async (): Promise<void> => {
    patch({ loading: true, loadError: null })
    try {
      const info = await api.status({ workDirDetail: false })
      const savedTransport = info.transport?.type
      const savedChannel: SyncChannel = isClientChannel(savedTransport) ? savedTransport : 'git'
      const remembered: SyncChannel | null = isClientChannel(info.lastSyncChannel) ? info.lastSyncChannel : readStoredChannel()
      const catalog = info.syncSections !== undefined ? syncSectionOptions(info.syncSections, uiT) : []
      const selByCh = info.syncSelectionByChannel
      const autoByCh = info.autosyncByChannel
      const credByCh = info.syncCredentialsByChannel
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
        // 成功响应 = 锁已经释放：清掉「忙」兜底标记与重探计数
        workdirBusy: false,
        channel: remembered ?? savedChannel,
        catalog,
        byChannel: channelMapOf((ch) => ({ ...stateRef.current.byChannel[ch], ...backfill(ch) })),
        ...formPatchFromStatus(info, dirtyRef.current),
      })
      if (autoByCh === undefined) {
        void loadAutosync()
      }
      void validateGithub()
      // 摘要已落地 → 后台补工作副本三项（不阻塞首屏，也不再单独接线：挂载 / 页头刷新 /
      // 重建工作副本后都会走这里）。非 git 通道 / 未配置时该方法自己短路。
      // v1 远端快照列表不再于首屏默认拉取（仅在打开「回到某一版」或手动刷新快照时按需加载），
      // 避免与 Sync v2 日常主链路抢工作副本锁。
      void refreshWorkDirFacts()
    } catch (err) {
      // 工作副本忙 = **状态**，不是失败（SYNC-UI-01）：不落 `loadError`（那会弹错误横幅 + 重试按钮，
      // 让用户去点一个注定失败的动作），只置忙标记并**有限次**后台重探 —— 锁一释放就自己恢复。
      if (isWorkdirBusyError(err)) {
        patch({ loading: false, loadError: null, workdirBusy: true })
        const attempts = busyRetryRef.current
        if (attempts < 3) {
          busyRetryRef.current = attempts + 1
          globalThis.setTimeout(() => { void loadStatus() }, 1500 * (attempts + 1))
        }
        return
      }
      busyRetryRef.current = 0
      patch({ loading: false, loadError: err instanceof Error ? err.message : String(err) })
    }
  }

  /**
   * 后台补全工作副本细节（ahead / dirty / 远端快照数），**只替换 `statusInfo`**。
   *
   * 只替换 `statusInfo` 而不重放表单回填：这一次回来得比用户慢，重放会把用户在等待期间
   * 手动改过的地址/通道覆盖掉。失败静默 —— 摘要档已经把「配置了哪个通道」说清楚了，
   * 缺那三项只会让 `WorkDirCard` 少一条积压提示，不该因此弹错误。
   * 在飞去重：连点刷新不该把 5 条 git 子进程叠成两轮（那正是它被移出首屏关键路径的原因）。
   */
  const workDirFactsInFlight = useRef(false)
  const refreshWorkDirFacts = async (): Promise<void> => {
    const info = stateRef.current.statusInfo
    if (info?.repoUrl === undefined || info.repoUrl === '') return
    if (workDirFactsInFlight.current) return
    workDirFactsInFlight.current = true
    try {
      const full = await api.status()
      if (!mountedRef.current) return
      // 期间用户可能断开了通道：地址已空就不再回填上一次的自检结果。
      patch({ statusInfo: full })
    } catch { /* 摘要档已给出可用状态，细节失败静默 */ } finally {
      workDirFactsInFlight.current = false
    }
  }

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
      toast.error(t('toast.autosyncLoadFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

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
      const form: SyncFormSnapshot = ch === 'webdav' && urlOverride !== undefined
        ? { ...formOfSyncUiState(s), channel: 'webdav', webdavUrl: urlOverride }
        : { ...formOfSyncUiState(s), channel: ch }
      if (!channelRemoteReady(form)) return
      const v2VersionsPromise = ch !== 'gist' && typeof api.v2Versions === 'function'
        ? api.v2Versions().catch(() => null)
        : Promise.resolve(null)
      const [v2Res, v1Result] = await Promise.all([
        v2VersionsPromise,
        api.snapshotsList(buildSyncChannelBody(form))
          .then((value) => ({ ok: true as const, value }))
          .catch((error: unknown) => ({ ok: false as const, error })),
      ])
      const v2List = v2Res !== null && v2Res.available && Array.isArray(v2Res.data.versions)
        ? v2Res.data.versions
        : []
      if (!v1Result.ok && v2List.length === 0) throw v1Result.error
      const v1List = v1Result.ok ? v1Result.value.snapshots : []
      const seenIds = new Set(v2List.map((item) => item.id))
      const merged = [...v2List, ...v1List.filter((item) => !seenIds.has(item.id))]
      const unreadable = v1Result.ok ? (v1Result.value.unreadable ?? []) : []
      patchChannelState(ch, { snapshots: merged, unreadableSnapshots: unreadable })
      announceUnreadable(unreadable)
      if (announce) toast.ok(t('toast.snapshotsRefreshed'))
    } catch (err) {
      toast.error(t('toast.snapshotsLoadFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      loadingSnapshotsRef.current[ch] = false
      patchChannelState(ch, { loadingSnapshots: false })
    }
  }

  useEffect(() => {
    void (async () => {
      await loadStatus()
      if (consumeMergeDecision() > 0) void runSyncSmart(stateRef.current.channel)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * 工作副本占锁恢复轮询：SYNC-LOCK-08 B 后 `/sync/status` 在占锁时返回 200 + `workdirLock`
   * 而不再抛错；若挂载或刷新撞上短暂持锁，每 2 s 轻探一次直到锁释放，避免按钮永久停在等待态。
   */
  const waitingForWorkdirLock = (state.statusInfo?.workdirLock ?? null) !== null || state.workdirBusy
  useEffect(() => {
    if (!waitingForWorkdirLock) return
    let cancelled = false
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null
    const poll = async (): Promise<void> => {
      try {
        const next = await api.status({ workDirDetail: false })
        if (cancelled || !mountedRef.current) return
        patch({ statusInfo: next, workdirBusy: false })
        if ((next.workdirLock ?? null) === null) {
          busyRetryRef.current = 0
          void refreshWorkDirFacts()
          return
        }
      } catch {
        // 探查失败保留当前等待态，下一轮继续
      }
      if (!cancelled && mountedRef.current) {
        timer = globalThis.setTimeout(() => { void poll() }, 2000)
      }
    }
    timer = globalThis.setTimeout(() => { void poll() }, 2000)
    return () => {
      cancelled = true
      if (timer !== null) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingForWorkdirLock])

  /**
   * Phase 2（方案 A）：同步页挂载且通道已配置（非 Gist）时，后台静默探测是否需要 v1 → v2 主动迁移；
   * 命中 `needed` 时自动执行三段式迁移（本机转化 + 远端首轮对齐），完成后刷新概览与状态，失败显式报 toast。
   */
  const autoMigrationAttemptedRef = useRef(false)
  const migrationEligible = state.statusInfo?.configured === true && state.channel !== 'gist'
  useEffect(() => {
    if (!migrationEligible || autoMigrationAttemptedRef.current) return
    autoMigrationAttemptedRef.current = true
    let cancelled = false
    void (async () => {
      try {
        const probe = await api.getSyncV2Migration()
        if (cancelled || !mountedRef.current || !probe.available) return
        if (probe.data.status === 'blocked') {
          toast.error(t('toast.syncV2Unavailable', { reason: redact(probe.data.blockers.join(', ') || 'blocked') }))
          return
        }
        if (probe.data.status !== 'needed') return
        const sections = stateRef.current.byChannel[stateRef.current.channel].syncSections
        const res = await api.runSyncV2Migration(probe.data.planId, sections)
        if (cancelled || !mountedRef.current) return
        if (!res.available) {
          toast.error(t('toast.syncV2Unavailable', { reason: redact(res.detail ?? res.reason) }))
          return
        }
        if (res.data.status === 'done' && (res.data.localMigrated || res.data.remoteBootstrapped)) {
          await loadStatus()
          pageTop.reload()
        }
      } catch (err) {
        if (!cancelled && mountedRef.current) {
          toast.error(t('toast.syncV2Unavailable', { reason: redact(err instanceof Error ? err.message : String(err)) }))
        }
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [migrationEligible])

  useEffect(() => () => {
    mountedRef.current = false
    if (githubPollTimer.current !== null) clearTimeout(githubPollTimer.current)
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const pending = saveQueueRef.current.pending
    if (pending !== null) {
      void api.saveConfig(pending).catch(() => { /* 已卸载：静默 */ })
    }
    runStore.patch({ sync: toSyncStoreSlice(stateRef.current) })
    runStore.patchSyncPasswords({ token: stateRef.current.token, webdavPassword: stateRef.current.webdavPassword })
  }, [])

  const payload = (): SyncPushPayload => buildSyncChannelBody(formOfSyncUiState(state))
  const buildConfigPayload = (s: SyncUiState): SyncPushPayload | null => buildSyncConfigBody(formOfSyncUiState(s))

  const doSaveConfig = async (payloadToSave: SyncPushPayload): Promise<void> => {
    const decision = saveQueueOnRequest(saveQueueRef.current, payloadToSave)
    saveQueueRef.current = decision.state
    if (decision.action === 'queue') return
    patch({ savingConfig: true })
    const sendEpoch = epochRef.current
    let stale = false
    try {
      const saved = await api.saveConfig(payloadToSave)
      stale = shouldDiscardSaveResult(sendEpoch, epochRef.current)
      if (stale) {
        if (!saveQueueRef.current.inFlight) patch({ savingConfig: false })
      } else {
        const s = stateRef.current
        const next: SyncUiState = { ...s, ...savedConfigState(s, saved, payloadToSave) }
        commit(next)
        dirtyRef.current = resetDirty()
        setSaveTick((n) => n + 1)
        if (payloadToSave.transport === 'git' && saved.credentialConfigured) void validateGithub()
      }
    } catch (err) {
      toast.error(t('toast.configSaveFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
      patch({ savingConfig: false })
    } finally {
      if (!stale) {
        const settled = saveQueueOnSettled(saveQueueRef.current)
        saveQueueRef.current = settled.state
        if (settled.next !== null) void doSaveConfig(settled.next)
      }
    }
  }

  const scheduleConfigSave = (): void => {
    const payloadToSave = buildConfigPayload(stateRef.current)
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

  const flushConfigSave = (): void => {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const flushed = saveQueueOnFlush(saveQueueRef.current, buildConfigPayload(stateRef.current))
    saveQueueRef.current = flushed.state
    if (flushed.payload === null) return
    void doSaveConfig(flushed.payload)
  }

  const onChannelCleared = (channel: SyncChannel): void => {
    setClearTarget(null)
    dropPendingSave(false)
    epochRef.current += 1
    dirtyRef.current = resetDirty()
    if (channel === 'git' && githubPollTimer.current !== null) {
      clearTimeout(githubPollTimer.current)
      githubPollTimer.current = null
    }
    patch({
      ...(channel === 'git' ? { githubSignedIn: false, github: initialGithub } : {}),
      ...clearedChannelFormFields(channel),
    })
    patchChannelOf(channel, { snapshots: [], selectedSnapshotId: '' })
    void loadStatus()
  }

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
      void copyTextToClipboard(info.userCode).then((ok) => {
        if (ok) toast.ok(t('toast.githubCodeCopied', { code: info.userCode }))
        else toast.warn(t('toast.githubCodeCopyFailed'))
      })
      scheduleGithubPoll(info.flowId, Math.max(info.interval, 1) * 1000)
    } catch (err) {
      patchGithub({ phase: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  const scheduleGithubPoll = (flowId: string, delayMs: number): void => {
    if (githubPollTimer.current !== null) clearTimeout(githubPollTimer.current)
    githubPollTimer.current = setTimeout(() => { void runGithubPoll(flowId) }, delayMs)
  }

  const runGithubPoll = async (flowId: string): Promise<void> => {
    patchGithub({ phase: 'polling' })
    try {
      const poll = await api.githubPoll(flowId)
      const decision = githubPollDecision(poll, state.github.interval)
      if (decision.phase === 'waiting') {
        patchGithub({ phase: 'waiting' })
        scheduleGithubPoll(flowId, decision.delayMs ?? 0)
        return
      }
      const message = githubPollMessage(poll, uiT)
      if (poll.status === 'success') {
        patch({ githubSignedIn: true, github: { ...stateRef.current.github, phase: 'success', error: null } })
        toast.ok(message)
        void loadStatus()
      } else {
        patchGithub({ phase: 'error', error: message })
      }
    } catch (err) {
      patchGithub({ phase: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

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

  const validateGithub = async (force = false): Promise<void> => {
    if (force !== true && stateRef.current.githubSignedIn === true) return
    try {
      const res = await api.githubValidate()
      patch({ githubSignedIn: res.configured && res.valid })
    } catch {
      // 校验失败维持现状
    }
  }

  const openChannelDialogFor = (channel: SyncChannel): void => {
    switchChannel(channel)
    setChannelOpen(true)
    const credMissing = channel === 'git' && stateRef.current.statusInfo?.credentialConfigured !== true
    if (stateRef.current.githubSignedIn === null || credMissing) void validateGithub(credMissing)
  }

  const closeChannelDialog = (): void => {
    if (stateRef.current.savingConfig) return
    const phase = stateRef.current.github.phase
    if (phase === 'starting' || phase === 'waiting' || phase === 'polling') {
      void runGithubCancel()
    }
    dirtyRef.current = resetDirty(); setChannelOpen(false)
  }

  const onFormChange = (p: Partial<SyncUiState>): void => {
    dirtyRef.current = markDirty(dirtyRef.current, Object.keys(p))
    patch(p)
    scheduleConfigSave()
  }

  // P1-09：读 stateRef.current 与显式 channel，避免同 tick 切换通道后读到旧闭包串台。
  const buildPushPayload = (channelOverride?: SyncChannel): SyncPushPayload & { encryptPassword?: string } => {
    const s = stateRef.current
    const ch = channelOverride ?? s.channel
    return buildSyncPushBody({ ...formOfSyncUiState(s), channel: ch }, s.byChannel[ch])
  }

  const closePushPreview = (): void => { patch({ pushPreview: { preview: null, open: false } }) }
  const closePushReport = (): void => { patch({ pushReport: null }) }

  const runPushPreview = async (channelOverride?: SyncChannel): Promise<void> => {
    if (stateRef.current.busy !== null) return
    const ch = channelOverride ?? stateRef.current.channel
    if (ch !== stateRef.current.channel) switchChannel(ch)
    patch({ busy: 'push', pushReport: null })
    setSyncPhase('preview')
    try {
      await persistEncryptPassword(ch)
      // Phase 1：非 Gist 通道默认直走 Sync v2 差异预览，与顶部「同步概览」完全同源；
      // Gist 不支持 v2 对象观测，保留 v1 预览作为过渡。
      if (ch !== 'gist') {
        const chCurrent = stateRef.current.byChannel[ch]
        const diffRes = await api.previewDiff()
        if (diffRes.stage === 'answer' && diffRes.answer.available) {
          const preview = v2PushPreviewFromDiff(diffRes.answer.data, chCurrent.syncSections, {
            encrypted: chCurrent.encrypt,
            includeSecrets: chCurrent.includeSecrets,
          })
          patch({ busy: null, pushPreview: { preview, open: true } })
          return
        }
        const detail = diffRes.stage === 'request-failed'
          ? diffRes.detail
          : diffRes.stage === 'shape-mismatch'
            ? `HTTP ${String(diffRes.status)}`
            : !diffRes.answer.available
              ? (diffRes.answer.detail ?? diffRes.answer.reason)
              : ''
        patch({ busy: null })
        toast.error(t('toast.pushPreviewFailed') + t('common.labelSeparator') + redact(detail))
        return
      }
      const preview = await api.pushPreview(buildPushPayload(ch))
      patch({ busy: null, pushPreview: { preview, open: true } })
    } catch (err) {
      patch({ busy: null })
      toast.error(t('toast.pushPreviewFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      setSyncPhase(null)
    }
  }

  const runPush = async (): Promise<void> => {
    // 重入守卫：确认按钮在弹窗收起前可能被连点，第二次进入必须直接忽略，
    // 否则两次并发 /sync/v2/run 必有一次撞上 host-run 的 busy 并弹出「已有一轮在跑」。
    if (stateRef.current.busy !== null) return
    const ch = stateRef.current.channel
    const pushSectionCounts = sectionCountsOf(stateRef.current.pushPreview.preview?.sections)
    patch({ busy: 'push', pushReport: null, pushSectionCounts, pushPreview: { preview: null, open: false } })
    setSyncPhase('push')
    try {
      await persistEncryptPassword(ch)
      const chCurrent = stateRef.current.byChannel[ch]
      const sections = chCurrent.syncSections
      // Phase 1：非 Gist 通道默认直走 Sync v2 推送（不再先跑一遍 v1 快照推送）；
      // Gist 不支持 v2 对象观测，保留 v1 推送作为过渡。
      if (ch !== 'gist') {
        if (sections.length === 0) {
          toast.error(t('mode.atLeastOne'))
          return
        }
        try {
          patch({ v2PluginKept: null })
          const v2Call = await runV2SyncAndClassify(api, sections, { direction: 'push' })
          applyV2PluginKept(v2Call)
          const v2Notice = describeSyncV2Run(v2Call.summary, t)
          if (v2Notice.tone === 'ok') {
            patch({ token: '', webdavPassword: '' })
            patchChannelOf(ch, { encryptPassword: '', encryptPasswordConfirm: '' })
            toast.ok(v2Notice.text)
          } else if (v2Notice.tone === 'info') {
            toast.info(v2Notice.text)
          } else {
            toast.error(v2Notice.text)
          }
          await loadStatus()
          pageTop.reload()
        } catch (v2Err) {
          toast.error(t('toast.syncV2Unavailable', { reason: redact(v2Err instanceof Error ? v2Err.message : String(v2Err)) }))
        }
        return
      }
      const report = await api.push({ ...buildPushPayload(ch), ...(forcePush ? { force: true } : {}) })
      patch({
        pushReport: report, pushPreview: { preview: null, open: false },
        ...(report.ok ? { token: '', webdavPassword: '' } : {}),
      })
      if (report.ok) {
        patchChannelOf(ch, { encryptPassword: '', encryptPasswordConfirm: '' })
        toast.ok(t(pushDoneToastKey(report.skipped)))
        void loadSnapshots(undefined, ch)
        pageTop.reload()
      } else {
        toast.error(t('toast.pushFailed'))
      }
    } catch (err) {
      toast.error(t('toast.pushFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      setSyncPhase(null)
      patch({ busy: null })
    }
  }

  const saveSelection = async (channel: SyncChannel = stateRef.current.channel, p: SelectionPatch = {}): Promise<void> => {
    const ch = channel
    const cur = stateRef.current.byChannel[ch]
    try {
      const res = await api.saveSelection(buildSelectionRequest(ch, cur, p))
      patchChannelState(ch, {
        encryptPasswordSaved: res.encryptPasswordConfigured === true,
        decryptPasswordSaved: res.decryptPasswordConfigured === true,
        ...(res.pluginDataInclude === undefined ? {} : { pluginDataInclude: res.pluginDataInclude }),
        ...(res.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: res.pluginAssetsInclude }),
      })
    } catch (err) {
      toast.error(t('toast.selectionSaveFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    }
  }

  const toggleSyncSection = (channel: SyncChannel, id: SectionId, checked: boolean): void => {
    const cur = stateRef.current.byChannel[channel].syncSections
    const next = toggleSectionSelection(cur, id, checked)
    patchChannelOf(channel, { syncSections: next })
    void saveSelection(channel, { sections: next })
  }

  const setSessionsLimit = (channel: SyncChannel, value: number): void => {
    const next = normalizeSessionsLimit(value)
    patchChannelOf(channel, { sessionsLimit: next })
    void saveSelection(channel, { sessionsLimit: next })
  }

  const setEncrypt = (channel: SyncChannel, next: boolean): void => {
    const linked = encryptToggle(next, channelStateOf(channel))
    patchChannelOf(channel, linked.channelPatch)
    void saveSelection(channel, linked.selectionPatch)
  }

  const setPluginSwitch = (channel: SyncChannel, key: 'deletePlugins' | 'installPlugins', next: boolean): void => {
    const patch: SelectionPatch = key === 'deletePlugins' ? { deletePlugins: next } : { installPlugins: next }
    patchChannelOf(channel, patch)
    void saveSelection(channel, patch)
  }

  const setIncludeSecrets = (channel: SyncChannel, next: boolean): void => {
    const linked = includeSecretsToggle(next, channelStateOf(channel))
    patchChannelOf(channel, linked.channelPatch)
    void saveSelection(channel, linked.selectionPatch)
  }

  const persistEncryptPassword = async (channel: SyncChannel = stateRef.current.channel): Promise<void> => {
    const cs = stateRef.current.byChannel[channel]
    if (cs.encryptPassword === '' || cs.encryptPassword !== cs.encryptPasswordConfirm) return
    await saveSelection(channel, { encryptPassword: cs.encryptPassword })
  }

  const persistDecryptPassword = async (channel: SyncChannel = stateRef.current.channel): Promise<void> => {
    const cs = stateRef.current.byChannel[channel]
    if (cs.decryptPassword === '') return
    await saveSelection(channel, { decryptPassword: cs.decryptPassword })
  }

  const clearSavedDecryptPassword = (channel: SyncChannel = stateRef.current.channel): void => {
    patchChannelOf(channel, { decryptPassword: '', decryptPasswordSaved: false })
    void saveSelection(channel, { clearDecryptPassword: true })
  }

  const runSync = async (snapshotId?: string): Promise<void> => {
    if (state.confirmSession !== null) {
      try { await api.cancel(state.confirmSession.syncSessionId) } catch { /* 尽力清理 */ }
    }
    patch({ busy: 'sync', confirmSession: null, confirmDecisions: null, lastRestoreId: null })
    setSyncPhase('sync')
    try {
      await persistDecryptPassword()
      const decrypt = chState.decryptPassword !== '' ? { decryptPassword: chState.decryptPassword } : {}
      const session = await api.sync({
        ...payload(),
        ...(snapshotId !== undefined && snapshotId !== '' ? { snapshotId } : {}),
        ...decrypt,
        sessionFormatDisposition: 'guide',
      })
      if (!session.ok) {
        patch({ busy: null })
        reportPreviewFailure(session, t)
        return
      }
      patch({ busy: null, confirmSession: session, confirmDecisions: null, token: '', webdavPassword: '' })
      runStore.patch({ task: { kind: 'sync-merge', origin: 'sync' } })
      patchChannel({ decryptPassword: '' })
      void loadSnapshots()
    } catch (err) {
      patch({ busy: null })
      toast.error(t('toast.syncStartFailed') + t('common.labelSeparator') + redact(err instanceof Error ? err.message : String(err)))
    } finally {
      setSyncPhase(null)
    }
  }

  const runSyncSmart = async (channel: SyncChannel): Promise<void> => {
    // 重入守卫：与 runPush 同理，连点/重复触发不得再发一次 /sync/v2/run。
    if (stateRef.current.busy !== null) return
    // P1-08：必须在置 busy 之前切换通道，否则 switchChannel 会因 state.busy !== null 短路失效。
    switchChannel(channel)
    const targetChState = stateRef.current.byChannel[channel]
    const selectedId = targetChState.selectedSnapshotId
    // Phase 1：仅显式选了历史 v1 快照或 Gist 通道走 v1 合并；其余通道（含加密通道）默认走 Sync v2。
    const needsV1Merge = selectedId !== '' || channel === 'gist'
    if (needsV1Merge) {
      await runSync(selectedId === '' ? undefined : selectedId)
      return
    }
    patch({ busy: 'sync' })
    setSyncPhase('preview')
    try {
      await dispatchSmartSync(channel)
    } finally {
      setSyncPhase(null)
      patch({ busy: null })
    }
  }

  const retryUnlanded = async (channel: SyncChannel): Promise<void> => {
    switchChannel(channel)
    patch({ busy: 'retry' })
    setSyncPhase('retry')
    try {
      const res = await api.autosyncRun(channel)
      if (res.status === 'failed' || res.status === 'partial') toast.error(t(res.status === 'partial' ? 'channel.autosyncPartial' : 'channel.autosyncFailed') + failureDetailSuffix(res.error, t('common.labelSeparator')))
      if (res.status === 'skipped') toast.info(t(skipReasonKey(res.skipReason) ?? 'history.autosyncReasonUnknown'))
      await loadStatus()
    } catch (err) {
      const missing = isAutosyncUnavailable(err)
      toast.error(t(missing ? 'toast.autosyncRunUnavailable' : 'toast.autosyncRunFailed') + failureDetailSuffix(missing ? '' : err, t('common.labelSeparator')))
    } finally {
      setSyncPhase(null)
      patch({ busy: null })
    }
  }

  const dispatchSmartSync = async (channel: SyncChannel): Promise<void> => {
    const staleConfirm = stateRef.current.confirmSession
    if (staleConfirm !== null) {
      try { await api.cancel(staleConfirm.syncSessionId) } catch { /* 尽力清理 */ }
      patch({ confirmSession: null, confirmDecisions: null })
    }
    const sections = stateRef.current.byChannel[channel].syncSections
    if (sections.length === 0) { toast.error(t('mode.atLeastOne')); return }
    setSyncPhase('sync')
    try {
      await persistDecryptPassword(channel)
      patch({ v2PluginKept: null })
      const call = await runV2SyncAndClassify(api, sections, { direction: 'pull' })
      applyV2PluginKept(call)
      // 方案 A 平滑兼容：远端尚无 v2 清单时，自动回退到 v1 合并确认向导（有旧 v1 快照可直接拉回本机，纯空仓则引导先推送）
      if (call.summary.kind === 'remote-missing') {
        setSyncPhase(null)
        await runSync()
        return
      }
      const notice = describeSyncV2Run(call.summary, t)
      if (notice.tone === 'ok') toast.ok(notice.text)
      else if (notice.tone === 'info') toast.info(notice.text)
      else toast.error(notice.text)
      await loadStatus()
      pageTop.reload()
    } catch (err) {
      toast.error(t('toast.syncV2Unavailable', { reason: redact(err instanceof Error ? err.message : String(err)) }))
    }
  }

  const switchChannel = (ch: SyncChannel): void => {
    if (ch === state.channel || state.busy !== null) return
    patch({ channel: ch })
    dirtyRef.current = resetDirty()
    writeStoredChannel(ch)
    void api.saveUiPrefs({ lastSyncChannel: ch }).catch(() => { /* 保存失败不阻断切换 */ })
    void loadSnapshots(undefined, ch)
  }

  const toggleAutosync = async (channel: SyncChannel, enabled: boolean): Promise<void> => {
    patchChannelOf(channel, { autosyncEnabled: enabled })
    try {
      const updated = await api.autosyncUpdate({ transport: channel, enabled, interval: channelStateOf(channel).autosyncInterval })
      patchChannelOf(channel, { autosync: updated, autosyncEnabled: updated.enabled, autosyncInterval: updated.interval })
      toast.ok(t('toast.autosyncUpdated'))
    } catch (err) {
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

  const updateAutosyncOptions = async (
    channel: SyncChannel,
    optionsPatch: { realtime?: boolean; autoApplyTier?: AutosyncAutoApplyTier; conflictPolicy?: AutosyncConflictPolicy; autoApplySections?: SectionId[]; rollbackOnError?: boolean },
  ): Promise<boolean> => {
    const cs = channelStateOf(channel)
    if (optionsPatch.realtime !== undefined) patchChannelOf(channel, { autosyncRealtime: optionsPatch.realtime })
    try {
      const updated = await api.autosyncUpdate({
        transport: channel,
        enabled: cs.autosyncEnabled,
        interval: cs.autosyncInterval,
        ...optionsPatch,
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

  const remoteReadyOf = (channel: SyncChannel): boolean => channelRemoteReady({ ...formOfSyncUiState(state), channel })
  const cloudIssues: CloudFormIssue[] = validateCloudForm(formOfSyncUiState(state))
  const pushView = pushReportView(state.pushReport, uiT, state.pushSectionCounts)
  const githubView = computeGithubLoginView(
    state.github.phase, state.github.userCode, state.github.verificationUri, state.github.error, uiT,
  )
  const githubBusy = isGithubFlowInFlight(state.github.phase)

  const [channelExpanded, setChannelExpanded] = useState<Partial<Record<SyncChannel, boolean>>>({})
  const [diffOpen, setDiffOpen] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const isChannelExpanded = (c: SyncChannel): boolean => channelExpanded[c] ?? (c === state.channel)
  const toggleChannelExpanded = (c: SyncChannel): void => {
    setChannelExpanded((prev) => ({ ...prev, [c]: !(prev[c] ?? (c === state.channel)) }))
  }
  const channelContentId = (c: SyncChannel): string => 'sync-channel-' + c

  const pageTop = useSyncPageTopState(api, state.statusInfo, state.channel, state.busy === 'sync', saveTick)
  /**
   * 取消的失败必须说出来：修前那条路径把错误静默吞了（宿主 423 把请求挡掉，界面一个字都不说），
   * 用户看到的正是「点了取消没反应」。现在按失败细节给一条红条，并把按钮从「正在取消…」复位。
   */
  const liveProgress = useSyncV2LiveProgress(api, state.busy === 'sync' || state.busy === 'push', {
    onCancelError: (err) => {
      toast.error(t('toast.syncCancelFailed') + failureDetailSuffix(err, t('common.labelSeparator')))
    },
  })
  const channelSkeleton: SyncChannelSkeletonPlan | null =
    state.loading && state.statusInfo === null ? syncChannelSkeletonPlan({ form: formOfSyncUiState(state), channel: state.channel }) : null

  /**
   * issue 178：这条通道的基线过期提示（`undefined` = 未过期 / 未知，都不渲染）。
   * 只读该通道真实回传的 autosync 状态，不碰别的通道、不自行累计轮次。
   */
  const baselineStaleOf = (channel: SyncChannel = state.channel): BaselineStaleNotice | undefined =>
    baselineStaleNoticeOf(channelStateOf(channel).autosync, t, sectionName)

  return {
    state,
    uiT,
    sectionName,
    chState,
    v2PluginKept: state.v2PluginKept,
    dismissV2PluginKept,
    baselineStaleOf,
    channelStateOf,
    patchChannelOf,
    channelOpen,
    saveTick,
    clearTarget,
    setClearTarget,
    syncPhase,
    forcePush,
    setForcePush,
    settingsOpen,
    setSettingsOpen,
    settingsTab,
    sessionPickerNode,
    sessionInvPending,
    sessionInvFailed: sessionInvFailedRef.current,
    saveQueueRef,
    dropPendingSave,
    loadStatus,
    loadSnapshots,
    onChannelCleared,
    runGithubStart,
    runGithubCancel,
    openChannelDialogFor,
    closeChannelDialog,
    onFormChange,
    openSyncSettingsFor,
    closePushPreview,
    closePushReport,
    runPushPreview,
    runPush,
    toggleSyncSection,
    setSessionsLimit,
    setSessionsInclude,
    setPluginDataSelection,
    setEncrypt,
    setPluginSwitch,
    setIncludeSecrets,
    persistEncryptPassword,
    persistDecryptPassword,
    clearSavedDecryptPassword,
    runSync,
    runSyncSmart,
    retryUnlanded,
    switchChannel,
    toggleAutosync,
    updateAutosyncInterval,
    updateAutosyncOptions,
    remoteReadyOf,
    cloudIssues,
    pushView,
    githubView,
    githubBusy,
    diffOpen,
    setDiffOpen,
    restoreOpen,
    setRestoreOpen,
    isChannelExpanded,
    toggleChannelExpanded,
    channelContentId,
    pageTop,
    liveProgress,
    channelSkeleton,
  }
}

export type SyncPanelController = ReturnType<typeof useSyncPanelController>
