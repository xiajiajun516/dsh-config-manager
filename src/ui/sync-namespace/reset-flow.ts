/**
 * 统一同步命名空间 · 「重新开始（仅重置本机旧 v2 基线）」弹窗流程状态机（纯函数，node 可测）。
 *
 * 与迁移流程 `flow.ts` 完全独立：不复用迁移 planId、迁移弹窗状态或迁移文案。
 * 阶段：`confirm`（preview ready 才可确认）→ `applying`（apply 在途禁闭）→ 成功 done；
 * 409 plan-changed → `rechecking`（旧 preview 立即作废，不可再提交旧 planId）→ 新 preview 回 confirm
 * 或 blocked；preview/apply 其它失败 → blocked 或回 confirm（保留当前 preview 可重试）。
 * `rechecking` 允许关闭（调用方作废在途令牌并清 busy，迟到响应丢弃）。
 */
import type { SyncNamespaceBaselineResetPreview, SyncNamespaceChannel, SyncNamespaceTextKey } from './model.ts'

export type SyncBaselineResetPhase = 'confirm' | 'applying' | 'rechecking' | 'blocked'

export interface SyncBaselineResetNotice {
  kind: 'warn' | 'error'
  text: string
}

export interface SyncBaselineResetDialog {
  channel: SyncNamespaceChannel
  /** `rechecking` / 失败的 `blocked` 期间为 null：旧 preview 已作废 */
  preview: SyncNamespaceBaselineResetPreview | null
  phase: SyncBaselineResetPhase
  blockedReason: string | null
  notice: SyncBaselineResetNotice | null
}

export interface SyncBaselineResetState {
  checkingChannel: SyncNamespaceChannel | null
  applyingChannel: SyncNamespaceChannel | null
  dialog: SyncBaselineResetDialog | null
}

export const SYNC_BASELINE_RESET_IDLE: SyncBaselineResetState = {
  checkingChannel: null,
  applyingChannel: null,
  dialog: null,
}

export type SyncBaselineResetEvent =
  | { type: 'preview-started'; channel: SyncNamespaceChannel }
  | { type: 'preview-aborted' }
  | { type: 'preview-ready'; preview: SyncNamespaceBaselineResetPreview }
  | { type: 'preview-blocked'; channel: SyncNamespaceChannel; blockedReason: string | null }
  | { type: 'confirm' }
  | { type: 'apply-plan-changed'; notice: SyncBaselineResetNotice }
  | { type: 'apply-other-failed'; notice: SyncBaselineResetNotice }
  | { type: 'recheck-ready'; preview: SyncNamespaceBaselineResetPreview; notice: SyncBaselineResetNotice }
  | { type: 'recheck-failed'; notice: SyncBaselineResetNotice }
  | { type: 'close-dialog' }
  | { type: 'done' }

export function resetCanConfirm(dialog: SyncBaselineResetDialog | null): boolean {
  return dialog !== null
    && dialog.phase === 'confirm'
    && dialog.preview !== null
    && dialog.preview.status === 'ready'
    && typeof dialog.preview.planId === 'string'
    && dialog.preview.planId !== ''
}

export function resetCanClose(dialog: SyncBaselineResetDialog | null): boolean {
  return dialog === null || dialog.phase !== 'applying'
}

export function resetIsBusy(dialog: SyncBaselineResetDialog | null): boolean {
  if (dialog === null) return false
  return dialog.phase === 'applying' || dialog.phase === 'rechecking'
}

/** blocked 机器码 → 文案键（未知码通用文案，绝不渲染裸码）。 */
export function resetBlockedTextKey(code: string | null | undefined): SyncNamespaceTextKey {
  switch (code) {
    case 'no-legacy-baseline': return 'syncV2.namespace.resetBlocked.noLegacyBaseline'
    case 'remote-has-v2': return 'syncV2.namespace.resetBlocked.remoteHasV2'
    case 'baseline-corrupt': return 'syncV2.namespace.resetBlocked.baselineCorrupt'
    default: return 'syncV2.namespace.resetBlocked.generic'
  }
}

export function reduceSyncBaselineReset(
  state: SyncBaselineResetState,
  event: SyncBaselineResetEvent,
): SyncBaselineResetState {
  switch (event.type) {
    case 'preview-started':
      if (state.checkingChannel !== null || state.applyingChannel !== null || state.dialog !== null) return state
      return { ...state, checkingChannel: event.channel }
    case 'preview-aborted':
      return state.checkingChannel === null ? state : { ...state, checkingChannel: null }
    case 'preview-ready': {
      if (state.checkingChannel === null) return state
      const preview = event.preview
      if (preview.status === 'blocked') {
        return {
          checkingChannel: null,
          applyingChannel: null,
          dialog: { channel: preview.channel, preview: null, phase: 'blocked', blockedReason: preview.blockedReason ?? null, notice: null },
        }
      }
      return {
        checkingChannel: null,
        applyingChannel: null,
        dialog: { channel: preview.channel, preview, phase: 'confirm', blockedReason: null, notice: null },
      }
    }
    case 'preview-blocked':
      if (state.checkingChannel === null) return state
      return {
        checkingChannel: null,
        applyingChannel: null,
        dialog: { channel: event.channel, preview: null, phase: 'blocked', blockedReason: event.blockedReason, notice: null },
      }
    case 'confirm': {
      const dialog = state.dialog
      if (dialog === null || !resetCanConfirm(dialog)) return state
      return { ...state, applyingChannel: dialog.channel, dialog: { ...dialog, phase: 'applying', notice: null } }
    }
    case 'apply-plan-changed': {
      const dialog = state.dialog
      if (dialog === null || dialog.phase !== 'applying') return state
      return { ...state, dialog: { ...dialog, phase: 'rechecking', preview: null, notice: event.notice } }
    }
    case 'apply-other-failed': {
      const dialog = state.dialog
      if (dialog === null || dialog.phase !== 'applying') return state
      return { ...state, applyingChannel: null, dialog: { ...dialog, phase: 'confirm', notice: event.notice } }
    }
    case 'recheck-ready': {
      const dialog = state.dialog
      if (dialog === null || dialog.phase !== 'rechecking') return state
      if (event.preview.status === 'blocked') {
        return {
          ...state,
          applyingChannel: null,
          dialog: {
            ...dialog,
            preview: null,
            phase: 'blocked',
            blockedReason: event.preview.blockedReason ?? null,
            notice: event.notice,
          },
        }
      }
      return {
        ...state,
        applyingChannel: null,
        dialog: { ...dialog, preview: event.preview, phase: 'confirm', blockedReason: null, notice: event.notice },
      }
    }
    case 'recheck-failed': {
      const dialog = state.dialog
      if (dialog === null || dialog.phase !== 'rechecking') return state
      return {
        ...state,
        applyingChannel: null,
        dialog: { ...dialog, preview: null, phase: 'blocked', blockedReason: null, notice: event.notice },
      }
    }
    case 'close-dialog': {
      const dialog = state.dialog
      if (dialog === null || !resetCanClose(dialog)) return state
      return { ...SYNC_BASELINE_RESET_IDLE }
    }
    case 'done':
      return { ...SYNC_BASELINE_RESET_IDLE }
    default:
      return state
  }
}
