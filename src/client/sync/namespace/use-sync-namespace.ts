/**
 * 统一同步命名空间：数据位置读取 + 每行迁移流程的 React 装配层。
 *
 * 迁移弹窗的 phase 状态机在纯模块 `src/ui/sync-namespace/flow.ts`（node 可测的 reducer）：
 *  - `confirm` → `applying`（apply 在途，禁闭）→ 成功/`plan-changed` 进入 `rechecking`（旧 preview 作废）
 *    或 `migration-blocked` 进入 `refreshing`（刷新取 blocked 原因）→ `blocked`（只留关闭）；
 *  - `rechecking` / `refreshing` 允许用户关闭：关闭时作废在途操作令牌、清空 busy，迟到响应被忽略；
 *  - 任何 phase 都只有拿到「当前有效 preview」且处于 `confirm` 才允许发 migrate-apply（旧 planId 不可能被重试）。
 *
 * 成功后刷新 namespace 与 status（不乐观改写状态）。
 */
import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { redact } from '../../../security/redaction.ts'
import { toast } from '../../common/feedback/toast-store.ts'
import {
  SYNC_NAMESPACE_MIGRATE_IDLE,
  flowCanClose,
  flowCanConfirm,
  reduceSyncNamespaceMigrate,
  type SyncNamespaceFlowDialog,
  type SyncNamespaceMigrateEvent,
  type SyncNamespaceMigrateState,
} from '../../../ui/sync-namespace/flow.ts'
import {
  namespaceBlockedText,
  namespaceErrorDetail,
  namespaceMigrationErrorKind,
  namespaceNonceChanged,
  parseSyncNamespaceViews,
  type SyncNamespaceChannel,
  type SyncNamespaceMigrationPreview,
  type SyncNamespaceView,
} from '../../../ui/sync-namespace/model.ts'
import type { SyncApi } from '../sync-api.ts'

export type SyncNamespaceDialogState = SyncNamespaceFlowDialog

export interface SyncNamespaceFocusTargets {
  to: HTMLElement | null
  fallback: HTMLElement | null
}

export interface SyncNamespaceLoadState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  views: readonly SyncNamespaceView[]
  /** 读取失败时的脱敏诊断（不含路径/凭据）；展示为主文案的补充 */
  errorDetail: string | null
}

export interface SyncNamespaceController extends SyncNamespaceLoadState, SyncNamespaceMigrateState {
  dialogFocus: SyncNamespaceFocusTargets
  refresh: () => void
  startMigrate: (channel: SyncNamespaceChannel) => void
  confirmMigrate: () => void
  closeDialog: () => void
}

export interface UseSyncNamespaceOptions {
  /** 是否已有已配置通道（statusInfo.configured）；未配置时不请求、不渲染 */
  enabled: boolean
  /** 变化时重新读取（配置保存成功 saveTick 等） */
  reloadKey: string
  /** 页面刷新信号：仅在 false → true 的上升沿重新读取（避免加载态来回切换时重复请求） */
  refreshSignal?: boolean
  /** 成功推送/拉取后由 controller 递增的显式刷新 token：变化时一定重新读取（不依赖上升沿、不被在途跳过） */
  refreshNonce?: number
  /** 迁移成功/已统一后刷新页面状态（loadStatus + 概览刷新） */
  onAfterMigrate: () => void
}

type PreviewOutcome = { ok: true; preview: SyncNamespaceMigrationPreview } | { ok: false; reason: string }

export function useSyncNamespace(
  api: SyncApi,
  t: TranslateNS<'config-manager-sync'>,
  options: UseSyncNamespaceOptions,
): SyncNamespaceController {
  const { enabled, reloadKey, refreshSignal = false, refreshNonce, onAfterMigrate } = options
  const [loadState, setLoadState] = useState<SyncNamespaceLoadState>({ status: 'idle', views: [], errorDetail: null })
  const loadRef = useRef(loadState)
  const [migrate, setMigrate] = useState<SyncNamespaceMigrateState>(SYNC_NAMESPACE_MIGRATE_IDLE)
  const migrateRef = useRef(migrate)
  const focusRef = useRef<SyncNamespaceFocusTargets>({ to: null, fallback: null })
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const loadInFlightRef = useRef(0)
  /** 迁移操作令牌：每次 startMigrate / 关闭弹窗 / 成功收尾都会 +1；迟到响应据此丢弃。 */
  const opSeqRef = useRef(0)
  const afterMigrateRef = useRef(onAfterMigrate)
  afterMigrateRef.current = onAfterMigrate
  /** 迁移成功后触发按钮已消失：等弹窗关闭后再把焦点交回数据位置卡（父 effect 晚于子弹窗 effect）。 */
  const pendingFallbackFocusRef = useRef<HTMLElement | null>(null)

  const patchLoad = (p: Partial<SyncNamespaceLoadState>): void => {
    const next = { ...loadRef.current, ...p }
    loadRef.current = next
    if (mountedRef.current) setLoadState(next)
  }

  const dispatchMigrate = (event: SyncNamespaceMigrateEvent): SyncNamespaceMigrateState => {
    const next = reduceSyncNamespaceMigrate(migrateRef.current, event)
    migrateRef.current = next
    if (mountedRef.current) setMigrate(next)
    return next
  }

  const tokenAlive = (token: number): boolean => mountedRef.current && token === opSeqRef.current

  const load = async (silent: boolean): Promise<readonly SyncNamespaceView[] | null> => {
    if (!enabled) {
      loadSeqRef.current += 1
      opSeqRef.current += 1
      dispatchMigrate({ type: 'done' })
      patchLoad({ status: 'idle', views: [], errorDetail: null })
      return null
    }
    const seq = ++loadSeqRef.current
    loadInFlightRef.current += 1
    if (!silent) {
      patchLoad({ status: loadRef.current.status === 'ready' ? 'ready' : 'loading', errorDetail: null })
    }
    try {
      const answer = await api.getSyncV2Namespace()
      if (!mountedRef.current || seq !== loadSeqRef.current) return null
      if (!answer.available) {
        patchLoad({ status: 'error', views: [], errorDetail: redact(answer.detail ?? answer.reason) })
        return null
      }
      const views = parseSyncNamespaceViews(answer.data)
      patchLoad({ status: 'ready', views, errorDetail: null })
      return views
    } catch (err) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return null
      patchLoad({ status: 'error', views: [], errorDetail: redact(namespaceErrorDetail(err)) })
      return null
    } finally {
      loadInFlightRef.current -= 1
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    void load(false)
    return () => { loadSeqRef.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reloadKey, api])

  // 页面刷新（概览刷新 / 重试）只认上升沿：一次刷新最多重读一次 namespace；
  // 若迁移成功收尾已发起刷新（在途），跳过这次重复请求。
  const lastRefreshSignalRef = useRef(false)
  useEffect(() => {
    const previous = lastRefreshSignalRef.current
    lastRefreshSignalRef.current = refreshSignal
    if (!previous && refreshSignal && enabled && loadInFlightRef.current === 0) {
      void load(loadRef.current.status === 'ready')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal, enabled])

  // 成功推送/拉取后的显式刷新：token 变化即发起读取，即使上一次请求仍在途（loadSeqRef 让旧响应作废）。
  const lastNonceRef = useRef<number | undefined>(refreshNonce)
  useEffect(() => {
    const previous = lastNonceRef.current
    lastNonceRef.current = refreshNonce
    if (!namespaceNonceChanged(previous, refreshNonce, enabled)) return
    void load(loadRef.current.status === 'ready')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce, enabled])

  // 成功后关闭弹窗 → 把焦点交回仍在 DOM 的数据位置卡（触发按钮已随行状态刷新消失）。
  useEffect(() => {
    if (migrate.dialog !== null) return
    const fallback = pendingFallbackFocusRef.current
    if (fallback === null) return
    pendingFallbackFocusRef.current = null
    const raf = requestAnimationFrame(() => {
      if (fallback.isConnected) fallback.focus({ preventScroll: true })
    })
    return () => { cancelAnimationFrame(raf) }
  }, [migrate.dialog])

  const refresh = (): void => { void load(loadRef.current.status === 'ready') }

  const previewOnce = async (channel: SyncNamespaceChannel): Promise<PreviewOutcome> => {
    try {
      const answer = await api.previewSyncV2NamespaceMigration(channel)
      if (!answer.available) {
        const kind = namespaceMigrationErrorKind(answer)
        const reason = kind === 'unsupported' || kind === 'unconfigured'
          ? namespaceBlockedText(kind === 'unsupported' ? 'channel-unsupported' : 'channel-unconfigured', t)
          : redact(answer.detail ?? answer.reason)
        return { ok: false, reason }
      }
      return { ok: true, preview: answer.data }
    } catch (err) {
      const reason = redact(namespaceErrorDetail(err)) || t('syncV2.namespace.blocked.generic')
      return { ok: false, reason }
    }
  }

  const finishUnified = (channel: SyncNamespaceChannel, already: boolean): void => {
    pendingFallbackFocusRef.current = focusRef.current.fallback
    opSeqRef.current += 1
    dispatchMigrate({ type: 'done' })
    if (already) toast.info(t('syncV2.namespace.alreadyUnified'))
    else toast.ok(t(channel === 'git' ? 'syncV2.namespace.migrated' : 'syncV2.namespace.migratedCloud'))
    void load(true)
    afterMigrateRef.current()
  }

  const startMigrate = (channel: SyncNamespaceChannel): void => {
    const current = migrateRef.current
    if (current.checkingChannel !== null || current.applyingChannel !== null || current.dialog !== null) return
    const active = typeof document === 'undefined' ? null : document.activeElement
    const fallback = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-ns-card]')
    focusRef.current = {
      to: active instanceof HTMLElement && active !== document.body ? active : null,
      fallback,
    }
    pendingFallbackFocusRef.current = null
    const token = ++opSeqRef.current
    dispatchMigrate({ type: 'preview-started', channel })
    void (async () => {
      const outcome = await previewOnce(channel)
      if (!tokenAlive(token)) return
      if (!outcome.ok) {
        dispatchMigrate({ type: 'preview-aborted' })
        toast.error(t('syncV2.namespace.previewFailed', { reason: outcome.reason }))
        void load(true)
        return
      }
      const preview = outcome.preview
      if (preview.status === 'already-unified') {
        dispatchMigrate({ type: 'preview-aborted' })
        finishUnified(channel, true)
        return
      }
      if (preview.status === 'blocked') {
        dispatchMigrate({ type: 'preview-aborted' })
        toast.error(t('syncV2.namespace.migrateBlocked', { reason: namespaceBlockedText(preview.blockedReason, t) }))
        void load(true)
        return
      }
      dispatchMigrate({ type: 'preview-ready', preview })
    })()
  }

  const closeDialog = (): void => {
    const current = migrateRef.current
    if (current.dialog === null || !flowCanClose(current.dialog)) return
    // 允许在 rechecking / refreshing 期间关闭：作废在途令牌（迟到响应被忽略）并清空 busy。
    opSeqRef.current += 1
    dispatchMigrate({ type: 'close-dialog' })
  }

  const handleApplyFailure = async (
    channel: SyncNamespaceChannel,
    error: unknown,
    token: number,
  ): Promise<void> => {
    const kind = namespaceMigrationErrorKind(error)
    if (kind === 'plan-changed') {
      // 不静默用旧 planId 重试：进入 rechecking（旧 preview 作废，不可确认/不可再次提交），自动重新 preview。
      dispatchMigrate({
        type: 'apply-plan-changed',
        notice: { kind: 'warn', text: t('syncV2.namespace.planChanged') },
      })
      const outcome = await previewOnce(channel)
      if (!tokenAlive(token)) return
      if (!outcome.ok) {
        // 重检失败：不保留旧 preview 允许提交；进入 blocked 错误态（只留关闭）并刷新数据位置。
        toast.error(t('syncV2.namespace.previewFailed', { reason: outcome.reason }))
        dispatchMigrate({
          type: 'recheck-failed',
          notice: { kind: 'error', text: t('syncV2.namespace.previewFailed', { reason: outcome.reason }) },
        })
        void load(true)
        return
      }
      const preview = outcome.preview
      if (preview.status === 'already-unified') {
        finishUnified(channel, true)
        return
      }
      if (preview.status === 'blocked') {
        dispatchMigrate({
          type: 'recheck-blocked',
          preview,
          notice: { kind: 'error', text: t('syncV2.namespace.migrationFailed', { reason: namespaceBlockedText(preview.blockedReason, t) }) },
        })
        void load(true)
        return
      }
      dispatchMigrate({
        type: 'recheck-ready',
        preview,
        notice: { kind: 'warn', text: t('syncV2.namespace.planChanged') },
      })
      return
    }
    if (kind === 'blocked') {
      dispatchMigrate({ type: 'apply-blocked' })
      const views = await load(true)
      if (!tokenAlive(token)) return
      const view = views?.find((item) => item.channel === channel)
      const reason = namespaceBlockedText(view?.legacy?.reason, t)
      dispatchMigrate({
        type: 'refresh-blocked',
        notice: { kind: 'error', text: t('syncV2.namespace.migrationFailed', { reason }) },
      })
      return
    }
    const detail = redact(namespaceErrorDetail(error)).trim()
    const reason = detail === '' ? t('syncV2.namespace.blocked.generic') : detail
    dispatchMigrate({
      type: 'apply-other-failed',
      notice: { kind: 'error', text: t('syncV2.namespace.migrateFailed', { reason }) },
    })
  }

  const confirmMigrate = (): void => {
    const dialog = migrateRef.current.dialog
    if (dialog === null || !flowCanConfirm(dialog) || dialog.preview === null) return
    const preview = dialog.preview
    const token = opSeqRef.current
    dispatchMigrate({ type: 'confirm' })
    void (async () => {
      let answer: Awaited<ReturnType<SyncApi['applySyncV2NamespaceMigration']>>
      try {
        answer = await api.applySyncV2NamespaceMigration(preview.planId, dialog.channel)
      } catch (err) {
        if (!tokenAlive(token)) return
        await handleApplyFailure(dialog.channel, err, token)
        return
      }
      if (!tokenAlive(token)) return
      if (answer.available) {
        finishUnified(dialog.channel, answer.data.status === 'already-unified' || !answer.data.migrated)
        return
      }
      await handleApplyFailure(dialog.channel, answer, token)
    })()
  }

  return {
    ...loadState,
    ...migrate,
    dialogFocus: focusRef.current,
    refresh,
    startMigrate,
    confirmMigrate,
    closeDialog,
  }
}
