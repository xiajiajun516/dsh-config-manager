/**
 * 「重新开始（仅重置本机旧 v2 基线）」弹窗流程纯 reducer 行为测试。
 * 覆盖：preview ready→确认→apply；blocked 只留关闭且不可确认；plan-changed 旧 preview 作废不可重复提交；
 * 重检期间关闭后迟到事件无效；重检失败/重检 blocked；apply 其它失败保留 preview 可重试；blocked 码映射。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SYNC_BASELINE_RESET_IDLE,
  reduceSyncBaselineReset,
  resetBlockedTextKey,
  resetCanClose,
  resetCanConfirm,
  resetIsBusy,
  type SyncBaselineResetState,
} from './reset-flow.ts'
import type { SyncNamespaceBaselineResetPreview } from './model.ts'

const ready = (planId = 'sha256:r-1'): SyncNamespaceBaselineResetPreview => ({ channel: 'git', status: 'ready', planId })
const blockedPreview = (blockedReason: string): SyncNamespaceBaselineResetPreview => ({ channel: 'git', status: 'blocked', blockedReason })

test('RFLOW-01 preview ready → confirm → applying（不可确认、不可关闭）→ done', () => {
  let s: SyncBaselineResetState = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'git' })
  assert.equal(s.checkingChannel, 'git')
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: ready() })
  assert.equal(s.dialog?.phase, 'confirm')
  assert.equal(resetCanConfirm(s.dialog), true)
  assert.equal(s.dialog?.preview?.planId, 'sha256:r-1')
  s = reduceSyncBaselineReset(s, { type: 'confirm' })
  assert.equal(s.dialog?.phase, 'applying')
  assert.equal(s.applyingChannel, 'git')
  assert.equal(resetCanConfirm(s.dialog), false)
  assert.equal(resetCanClose(s.dialog), false)
  assert.equal(resetIsBusy(s.dialog), true)
  // 重复 confirm 被忽略
  assert.equal(reduceSyncBaselineReset(s, { type: 'confirm' }), s)
  s = reduceSyncBaselineReset(s, { type: 'done' })
  assert.deepEqual(s, SYNC_BASELINE_RESET_IDLE)
})

test('RFLOW-02 preview.status=blocked：直接 blocked，不可确认、只留关闭', () => {
  let s = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'webdav' })
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: blockedPreview('remote-has-v2') })
  assert.equal(s.checkingChannel, null)
  assert.equal(s.dialog?.phase, 'blocked')
  assert.equal(s.dialog?.preview, null)
  assert.equal(s.dialog?.blockedReason, 'remote-has-v2')
  assert.equal(resetCanConfirm(s.dialog), false)
  assert.equal(resetCanClose(s.dialog), true)
  // blocked 态 confirm 事件无效
  assert.equal(reduceSyncBaselineReset(s, { type: 'confirm' }), s)
})

test('RFLOW-03 409 plan-changed：旧 preview 立即作废、不可用旧 planId 提交；recheck-ready 带新 planId 回 confirm', () => {
  let s = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'git' })
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: ready('sha256:old') })
  s = reduceSyncBaselineReset(s, { type: 'confirm' })
  s = reduceSyncBaselineReset(s, { type: 'apply-plan-changed', notice: { kind: 'warn', text: 'changed' } })
  assert.equal(s.dialog?.phase, 'rechecking')
  assert.equal(s.dialog?.preview, null)
  assert.equal(s.applyingChannel, 'git')
  assert.equal(resetCanConfirm(s.dialog), false)
  assert.equal(resetCanClose(s.dialog), true)
  // 重检中无法再次用旧 planId 提交
  assert.equal(reduceSyncBaselineReset(s, { type: 'confirm' }), s)
  s = reduceSyncBaselineReset(s, { type: 'recheck-ready', preview: ready('sha256:new'), notice: { kind: 'warn', text: 'changed' } })
  assert.equal(s.dialog?.phase, 'confirm')
  assert.equal(s.dialog?.preview?.planId, 'sha256:new')
  assert.equal(s.applyingChannel, null)
  assert.equal(resetCanConfirm(s.dialog), true)
})

test('RFLOW-04 重检中关闭：清空 checking/applying/dialog，迟到 ready/failed 事件全部忽略', () => {
  let s = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'git' })
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: ready() })
  s = reduceSyncBaselineReset(s, { type: 'confirm' })
  s = reduceSyncBaselineReset(s, { type: 'apply-plan-changed', notice: { kind: 'warn', text: 'changed' } })
  s = reduceSyncBaselineReset(s, { type: 'close-dialog' })
  assert.deepEqual(s, SYNC_BASELINE_RESET_IDLE)
  assert.equal(reduceSyncBaselineReset(s, { type: 'recheck-ready', preview: ready('sha256:late'), notice: { kind: 'warn', text: 'late' } }), s)
  assert.equal(reduceSyncBaselineReset(s, { type: 'recheck-failed', notice: { kind: 'error', text: 'late' } }), s)
  assert.equal(reduceSyncBaselineReset(s, { type: 'recheck-ready', preview: blockedPreview('no-legacy-baseline'), notice: { kind: 'warn', text: 'late' } }), s)
})

test('RFLOW-05 重检失败：blocked + preview:null（不可提交），清 busy', () => {
  let s = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'git' })
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: ready() })
  s = reduceSyncBaselineReset(s, { type: 'confirm' })
  s = reduceSyncBaselineReset(s, { type: 'apply-plan-changed', notice: { kind: 'warn', text: 'changed' } })
  s = reduceSyncBaselineReset(s, { type: 'recheck-failed', notice: { kind: 'error', text: 'failed' } })
  assert.equal(s.dialog?.phase, 'blocked')
  assert.equal(s.dialog?.preview, null)
  assert.equal(s.applyingChannel, null)
  assert.equal(resetCanConfirm(s.dialog), false)
  assert.equal(reduceSyncBaselineReset(s, { type: 'confirm' }), s)
})

test('RFLOW-06 重检返回 blocked：blocked + 原因，保留提示，preview 不可提交', () => {
  let s = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'git' })
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: ready() })
  s = reduceSyncBaselineReset(s, { type: 'confirm' })
  s = reduceSyncBaselineReset(s, { type: 'apply-plan-changed', notice: { kind: 'warn', text: 'changed' } })
  s = reduceSyncBaselineReset(s, { type: 'recheck-ready', preview: blockedPreview('baseline-corrupt'), notice: { kind: 'warn', text: 'changed' } })
  assert.equal(s.dialog?.phase, 'blocked')
  assert.equal(s.dialog?.preview, null)
  assert.equal(s.dialog?.blockedReason, 'baseline-corrupt')
  assert.equal(s.applyingChannel, null)
})

test('RFLOW-07 apply 其它失败：保留当前 preview 可重试、清 busy、显示提示', () => {
  let s = reduceSyncBaselineReset(SYNC_BASELINE_RESET_IDLE, { type: 'preview-started', channel: 'git' })
  s = reduceSyncBaselineReset(s, { type: 'preview-ready', preview: ready() })
  s = reduceSyncBaselineReset(s, { type: 'confirm' })
  s = reduceSyncBaselineReset(s, { type: 'apply-other-failed', notice: { kind: 'error', text: 'failed' } })
  assert.equal(s.dialog?.phase, 'confirm')
  assert.equal(s.dialog?.preview?.planId, 'sha256:r-1')
  assert.equal(s.applyingChannel, null)
  assert.equal(resetCanConfirm(s.dialog), true)
  assert.equal(s.dialog?.notice?.text, 'failed')
})

test('RFLOW-08 blocked 机器码 → 文案键；未知码/缺省落通用，不渲染裸码', () => {
  assert.equal(resetBlockedTextKey('no-legacy-baseline'), 'syncV2.namespace.resetBlocked.noLegacyBaseline')
  assert.equal(resetBlockedTextKey('remote-has-v2'), 'syncV2.namespace.resetBlocked.remoteHasV2')
  assert.equal(resetBlockedTextKey('baseline-corrupt'), 'syncV2.namespace.resetBlocked.baselineCorrupt')
  assert.equal(resetBlockedTextKey('weird-raw-code'), 'syncV2.namespace.resetBlocked.generic')
  assert.equal(resetBlockedTextKey(null), 'syncV2.namespace.resetBlocked.generic')
})
