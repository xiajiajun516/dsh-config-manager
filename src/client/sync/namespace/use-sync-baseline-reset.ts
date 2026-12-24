/**
 * 统一同步命名空间：「重新开始（仅重置本机旧 v2 基线）」的 React 装配层。
 *
 * 状态机在纯模块 `src/ui/sync-namespace/reset-flow.ts`（与迁移流程独立，不复用迁移 planId/文案）。
 * 成功/关闭后由调用方刷新 namespace 与 status；apply 失败不关闭成成功态；plan-changed 自动重新 preview，
 * 旧 planId 被作废（rechecking 阶段 preview=null），关闭后作废在途令牌并清空 busy，迟到响应丢弃。
 */
import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { redact } from '../../../security/redaction.ts'
import { toast } from '../../common/feedback/toast-store.ts'
import {
  SYNC_BASELINE_RESET_IDLE,
  reduceSyncBaselineReset,
  resetBlockedTextKey,
  resetCanClose,
  resetCanConfirm,
  type SyncBaselineResetDialog,
  type SyncBaselineResetEvent,
  type SyncBaselineResetState,
} from '../../../ui/sync-namespace/reset-flow.ts'
import {
  namespaceErrorDetail,
  namespaceMigrationErrorKind,
  type SyncNamespaceBaselineResetPreview,
  type SyncNamespaceChannel,
} from '../../../ui/sync-namespace/model.ts'
import type { SyncApi } from '../sync-api.ts'

export type SyncBaselineResetDialogState = SyncBaselineResetDialog

export interface SyncBaselineResetFocusTargets {
  to: HTMLElement | null
  fallback: HTMLElement | null
}

export interface SyncBaselineResetController extends SyncBaselineResetState {
  dialogFocus: SyncBaselineResetFocusTargets
  startReset: (channel: SyncNamespaceChannel) => void
  confirmReset: () => void
  closeDialog: () => void
}

type PreviewOutcome = { ok: true; preview: SyncNamespaceBaselineResetPreview } | { ok: false; reason: string }

export function useSyncBaselineReset(
  api: SyncApi,
  t: TranslateNS<'config-manager-sync'>,
  onAfterReset: () => void,
): SyncBaselineResetController {
  const [state, setState] = useState<SyncBaselineResetState>(SYNC_BASELINE_RESET_IDLE)
  const stateRef = useRef(state)
  const focusRef = useRef<SyncBaselineResetFocusTargets>({ to: null, fallback: null })
  const mountedRef = useRef(true)
  /** 重置操作令牌：每次 startReset / 关闭弹窗 / 成功收尾都会 +1；迟到响应据此丢弃。 */
  const opSeqRef = useRef(0)
  const afterResetRef = useRef(onAfterReset)
  afterResetRef.current = onAfterReset

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const dispatch = (event: SyncBaselineResetEvent): SyncBaselineResetState => {
    const next = reduceSyncBaselineReset(stateRef.current, event)
    stateRef.current = next
    if (mountedRef.current) setState(next)
    return next
  }

  const tokenAlive = (token: number): boolean => mountedRef.current && token === opSeqRef.current

  const previewOnce = async (channel: SyncNamespaceChannel): Promise<PreviewOutcome> => {
    try {
      const answer = await api.previewSyncV2BaselineReset(channel)
      if (!answer.available) {
        const kind = namespaceMigrationErrorKind(answer)
        const reason = kind === 'unsupported' || kind === 'unconfigured'
          ? t(resetBlockedTextKey(null))
          : redact(answer.detail ?? answer.reason)
        return { ok: false, reason }
      }
      return { ok: true, preview: answer.data }
    } catch (err) {
      return { ok: false, reason: redact(namespaceErrorDetail(err)) || t(resetBlockedTextKey(null)) }
    }
  }

  const startReset = (channel: SyncNamespaceChannel): void => {
    const current = stateRef.current
    if (current.checkingChannel !== null || current.applyingChannel !== null || current.dialog !== null) return
    const active = typeof document === 'undefined' ? null : document.activeElement
    const fallback = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-ns-card]')
    focusRef.current = {
      to: active instanceof HTMLElement && active !== document.body ? active : null,
      fallback,
    }
    const token = ++opSeqRef.current
    dispatch({ type: 'preview-started', channel })
    void (async () => {
      const outcome = await previewOnce(channel)
      if (!tokenAlive(token)) return
      if (!outcome.ok) {
        dispatch({ type: 'preview-aborted' })
        toast.error(t('syncV2.namespace.resetFailed', { reason: outcome.reason }))
        return
      }
      const preview = outcome.preview
      if (preview.status === 'blocked') {
        dispatch({ type: 'preview-ready', preview })
        return
      }
      dispatch({ type: 'preview-ready', preview })
    })()
  }

  const closeDialog = (): void => {
    const current = stateRef.current
    if (current.dialog === null || !resetCanClose(current.dialog)) return
    // 允许在 rechecking 期间关闭：作废在途令牌（迟到响应被忽略）并清空 busy。
    opSeqRef.current += 1
    dispatch({ type: 'close-dialog' })
  }

  const finishReset = (): void => {
    opSeqRef.current += 1
    dispatch({ type: 'done' })
    toast.ok(t('syncV2.namespace.resetSuccess'))
    afterResetRef.current()
  }

  const confirmReset = (): void => {
    const dialog = stateRef.current.dialog
    if (dialog === null || !resetCanConfirm(dialog) || dialog.preview === null || dialog.preview.planId === undefined) return
    const preview = dialog.preview
    const planId = preview.planId
    if (planId === undefined || planId === '') return
    const token = opSeqRef.current
    dispatch({ type: 'confirm' })
    void (async () => {
      let answer: Awaited<ReturnType<SyncApi['applySyncV2BaselineReset']>>
      try {
        answer = await api.applySyncV2BaselineReset(planId, dialog.channel)
      } catch (err) {
        if (!tokenAlive(token)) return
        await handleApplyFailure(dialog.channel, err, token)
        return
      }
      if (!tokenAlive(token)) return
      if (answer.available) {
        finishReset()
        return
      }
      await handleApplyFailure(dialog.channel, answer, token)
    })()
  }

  const handleApplyFailure = async (
    channel: SyncNamespaceChannel,
    error: unknown,
    token: number,
  ): Promise<void> => {
    if (namespaceMigrationErrorKind(error) === 'plan-changed') {
      dispatch({
        type: 'apply-plan-changed',
        notice: { kind: 'warn', text: t('syncV2.namespace.resetPlanChanged') },
      })
      const outcome = await previewOnce(channel)
      if (!tokenAlive(token)) return
      if (!outcome.ok) {
        toast.error(t('syncV2.namespace.resetFailed', { reason: outcome.reason }))
        dispatch({
          type: 'recheck-failed',
          notice: { kind: 'error', text: t('syncV2.namespace.resetFailed', { reason: outcome.reason }) },
        })
        return
      }
      dispatch({
        type: 'recheck-ready',
        preview: outcome.preview,
        notice: { kind: 'warn', text: t('syncV2.namespace.resetPlanChanged') },
      })
      return
    }
    const detail = redact(namespaceErrorDetail(error)).trim()
    const reason = detail === '' ? t(resetBlockedTextKey(null)) : detail
    dispatch({
      type: 'apply-other-failed',
      notice: { kind: 'error', text: t('syncV2.namespace.resetFailed', { reason }) },
    })
  }

  return {
    ...state,
    dialogFocus: focusRef.current,
    startReset,
    confirmReset,
    closeDialog,
  }
}
