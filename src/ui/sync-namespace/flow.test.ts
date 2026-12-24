/**
 * 迁移弹窗流程状态机测试（可执行行为测试，node:test）。
 *
 * 覆盖界面审查 FAIL 的竞态：409 plan-changed 自动重检期间禁止旧 planId 提交、关闭后不残留 busy
 * 且迟到响应不覆盖；重检失败不保留旧 preview 可提交；409 migration-blocked 刷新期间同样清理；
 * 以及成功/普通失败/重检成功用新 planId 等既有路径。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SYNC_NAMESPACE_MIGRATE_IDLE,
  flowBusyTextKey,
  flowCanClose,
  flowCanConfirm,
  flowIsBusy,
  reduceSyncNamespaceMigrate as reduce,
  type SyncNamespaceMigrateEvent,
  type SyncNamespaceMigrateState,
} from './flow.ts'
import type { SyncNamespaceChannel, SyncNamespaceMigrationPreview } from './model.ts'

function preview(
  channel: SyncNamespaceChannel = 'webdav',
  planId = 'sha256:wd-1',
  over: Partial<SyncNamespaceMigrationPreview> = {},
): SyncNamespaceMigrationPreview {
  return {
    planId,
    channel,
    from: { kind: 'webdav-collection', label: 'dav/v2', path: 'dsh-config-manager/v2' },
    to: { kind: 'webdav-collection', label: 'dav/objects', path: 'dsh-config-manager/objects' },
    status: 'ready',
    objects: 187,
    bytes: 6 * 1024 * 1024,
    ...over,
  }
}

function run(state: SyncNamespaceMigrateState, events: readonly SyncNamespaceMigrateEvent[]): SyncNamespaceMigrateState {
  let current = state
  for (const event of events) current = reduce(current, event)
  return current
}

function openConfirm(): SyncNamespaceMigrateState {
  return run(SYNC_NAMESPACE_MIGRATE_IDLE, [
    { type: 'preview-started', channel: 'webdav' },
    { type: 'preview-ready', preview: preview() },
  ])
}

test('FLOW-01 首次 preview → 确认 → apply 进行中：回执前不可重复确认、不可关闭', () => {
  let state = run(SYNC_NAMESPACE_MIGRATE_IDLE, [{ type: 'preview-started', channel: 'webdav' }])
  assert.equal(state.checkingChannel, 'webdav')
  assert.equal(flowCanConfirm(state.dialog), false, 'preview 未回来不能确认')

  state = reduce(state, { type: 'preview-ready', preview: preview() })
  assert.equal(state.checkingChannel, null)
  assert.equal(state.dialog?.phase, 'confirm')
  assert.equal(state.dialog?.preview?.planId, 'sha256:wd-1')
  assert.equal(flowCanConfirm(state.dialog), true)
  assert.equal(flowCanClose(state.dialog), true)

  state = reduce(state, { type: 'confirm' })
  assert.equal(state.dialog?.phase, 'applying')
  assert.equal(state.applyingChannel, 'webdav')
  assert.equal(flowCanConfirm(state.dialog), false, 'applying 时不得再次提交')
  assert.equal(flowCanClose(state.dialog), false, 'applying 时禁闭')
  assert.equal(flowIsBusy(state.dialog), true)
  assert.equal(flowBusyTextKey(state.dialog), 'syncV2.namespace.migrating')

  const again = reduce(state, { type: 'confirm' })
  assert.equal(again, state, '重复 confirm 事件被忽略')
  assert.equal(reduce(state, { type: 'close-dialog' }), state, 'applying 中 close 被忽略')
})

test('FLOW-02 409 plan-changed → rechecking：旧 preview 作废、禁止确认/旧 planId 提交、可关闭并显示重检文案', () => {
  let state = reduce(openConfirm(), { type: 'confirm' })
  state = reduce(state, { type: 'apply-plan-changed', notice: { kind: 'warn', text: '状态已变化' } })
  assert.equal(state.dialog?.phase, 'rechecking')
  assert.equal(state.dialog?.preview, null, '旧 preview 必须立即作废，不能保留旧 planId')
  assert.equal(state.dialog?.notice?.kind, 'warn')
  assert.equal(state.applyingChannel, 'webdav', '重检期间行保持 busy')
  assert.equal(flowCanConfirm(state.dialog), false, '重检期间不可确认')
  assert.equal(flowCanClose(state.dialog), true, '允许取消/关闭（由调用方作废在途令牌）')
  assert.equal(flowIsBusy(state.dialog), true)
  assert.equal(flowBusyTextKey(state.dialog), 'syncV2.namespace.rechecking')

  // 关键：重检期间再点「开始迁移」不会进入 applying（旧 planId 不可能被提交）
  assert.equal(reduce(state, { type: 'confirm' }), state)
  assert.equal(state.dialog?.preview, null)

  // 重检返回新 preview → 才能用新 planId 确认
  state = reduce(state, { type: 'recheck-ready', preview: preview('webdav', 'sha256:wd-2', { objects: 236, bytes: 8.5 * 1024 * 1024 }), notice: { kind: 'warn', text: '状态已变化' } })
  assert.equal(state.dialog?.phase, 'confirm')
  assert.equal(state.dialog?.preview?.planId, 'sha256:wd-2')
  assert.equal(state.applyingChannel, null)
  assert.equal(state.dialog?.notice?.kind, 'warn')
  assert.equal(flowCanConfirm(state.dialog), true)
  const applying = reduce(state, { type: 'confirm' })
  assert.equal(applying.dialog?.phase, 'applying')
  assert.equal(applying.dialog?.preview?.planId, 'sha256:wd-2', '确认时持有的是新 planId')
})

test('FLOW-03 重检中关闭弹窗：busy 立即清空，迟到响应（ready/blocked/failed）全部被忽略且不复活弹窗', () => {
  let state = reduce(openConfirm(), { type: 'confirm' })
  state = reduce(state, { type: 'apply-plan-changed', notice: { kind: 'warn', text: '状态已变化' } })
  assert.equal(state.dialog?.phase, 'rechecking')

  const closed = reduce(state, { type: 'close-dialog' })
  assert.deepEqual(closed, SYNC_NAMESPACE_MIGRATE_IDLE)
  assert.equal(closed.checkingChannel, null)
  assert.equal(closed.applyingChannel, null, '关闭后 applyingChannel 必须清空（不再永久 busy）')
  assert.equal(closed.dialog, null)

  const lateEvents: SyncNamespaceMigrateEvent[] = [
    { type: 'recheck-ready', preview: preview('webdav', 'sha256:wd-2'), notice: { kind: 'warn', text: 'x' } },
    { type: 'recheck-blocked', preview: preview('webdav', 'sha256:wd-3', { status: 'blocked' }), notice: { kind: 'error', text: 'x' } },
    { type: 'recheck-failed', notice: { kind: 'error', text: 'x' } },
    { type: 'refresh-blocked', notice: { kind: 'error', text: 'x' } },
    { type: 'apply-other-failed', notice: { kind: 'error', text: 'x' } },
  ]
  for (const late of lateEvents) {
    const after = reduce(closed, late)
    assert.deepEqual(after, SYNC_NAMESPACE_MIGRATE_IDLE, `关闭后迟到事件 ${late.type} 不得覆盖状态`)
  }
})

test('FLOW-04 重检失败（preview 报错/不可用）：不得保留旧 preview 可确认；进入 blocked 错误态只留关闭', () => {
  let state = reduce(openConfirm(), { type: 'confirm' })
  state = reduce(state, { type: 'apply-plan-changed', notice: { kind: 'warn', text: '状态已变化' } })
  state = reduce(state, { type: 'recheck-failed', notice: { kind: 'error', text: '无法准备迁移：boom' } })
  assert.equal(state.dialog?.phase, 'blocked')
  assert.equal(state.dialog?.preview, null, '重检失败后旧 preview 不可再用')
  assert.equal(state.dialog?.notice?.kind, 'error')
  assert.equal(state.applyingChannel, null)
  assert.equal(flowCanConfirm(state.dialog), false)
  assert.equal(reduce(state, { type: 'confirm' }), state, 'blocked 态不可确认')
  assert.equal(flowCanClose(state.dialog), true, '只留关闭')
  assert.deepEqual(reduce(state, { type: 'close-dialog' }), SYNC_NAMESPACE_MIGRATE_IDLE)
})

test('FLOW-05 重检返回 blocked：进入 blocked 态（带 blocked preview、不可确认、只留关闭）', () => {
  let state = reduce(openConfirm(), { type: 'confirm' })
  state = reduce(state, { type: 'apply-plan-changed', notice: { kind: 'warn', text: '状态已变化' } })
  state = reduce(state, {
    type: 'recheck-blocked',
    preview: preview('webdav', 'sha256:wd-b', { status: 'blocked', blockedReason: 'target-has-other-data', objects: null, bytes: null }),
    notice: { kind: 'error', text: '迁移未完成：目标位置已有其他数据' },
  })
  assert.equal(state.dialog?.phase, 'blocked')
  assert.equal(state.dialog?.preview?.status, 'blocked')
  assert.equal(state.dialog?.notice?.kind, 'error')
  assert.equal(state.applyingChannel, null)
  assert.equal(flowCanConfirm(state.dialog), false)
  assert.equal(flowCanClose(state.dialog), true)
})

test('FLOW-06 409 migration-blocked：刷新期间（refreshing）不可确认、busy 保留；刷新完成置 blocked 并清 busy；期间关闭清理且迟到结果忽略', () => {
  // 正常返回 blocked
  let state = reduce(reduce(openConfirm(), { type: 'confirm' }), { type: 'apply-blocked' })
  assert.equal(state.dialog?.phase, 'refreshing')
  assert.equal(state.applyingChannel, 'webdav', '刷新 blocked 原因期间保持 busy')
  assert.equal(flowCanConfirm(state.dialog), false)
  assert.equal(flowIsBusy(state.dialog), true)
  assert.equal(flowBusyTextKey(state.dialog), 'syncV2.namespace.checking')
  assert.equal(reduce(state, { type: 'confirm' }), state)
  state = reduce(state, { type: 'refresh-blocked', notice: { kind: 'error', text: '迁移未完成：目标位置已有其他数据' } })
  assert.equal(state.dialog?.phase, 'blocked')
  assert.equal(state.dialog?.notice?.kind, 'error')
  assert.equal(state.applyingChannel, null)
  assert.equal(flowCanConfirm(state.dialog), false)
  assert.equal(flowCanClose(state.dialog), true)

  // 刷新期间关闭：busy 清空，迟到 refresh-blocked 不复活弹窗
  const refreshing = reduce(reduce(openConfirm(), { type: 'confirm' }), { type: 'apply-blocked' })
  const closed = reduce(refreshing, { type: 'close-dialog' })
  assert.deepEqual(closed, SYNC_NAMESPACE_MIGRATE_IDLE)
  assert.deepEqual(reduce(closed, { type: 'refresh-blocked', notice: { kind: 'error', text: 'x' } }), SYNC_NAMESPACE_MIGRATE_IDLE)
})

test('FLOW-07 apply 普通失败：保留当前 preview 可重试，busy 清空，错误提示留在弹窗', () => {
  let state = reduce(openConfirm(), { type: 'confirm' })
  state = reduce(state, { type: 'apply-other-failed', notice: { kind: 'error', text: '迁移未完成：boom' } })
  assert.equal(state.dialog?.phase, 'confirm')
  assert.equal(state.dialog?.preview?.planId, 'sha256:wd-1')
  assert.equal(state.dialog?.notice?.kind, 'error')
  assert.equal(state.applyingChannel, null)
  assert.equal(flowCanConfirm(state.dialog), true, '普通失败后可用同一（仍当前的）planId 重试')
  assert.equal(flowCanClose(state.dialog), true)
  const retried = reduce(state, { type: 'confirm' })
  assert.equal(retried.dialog?.phase, 'applying')
  assert.equal(retried.dialog?.notice, null, '开始新一次尝试时清掉旧错误提示')
})

test('FLOW-08 preview 失败/中止清 checking；成功/已统一（done）整体复位；错序事件不生效', () => {
  const state = reduce(SYNC_NAMESPACE_MIGRATE_IDLE, { type: 'preview-started', channel: 'git' })
  assert.equal(state.checkingChannel, 'git')
  assert.equal(reduce(state, { type: 'preview-aborted' }).checkingChannel, null)
  assert.equal(reduce(state, { type: 'confirm' }), state, 'preview 中 confirm 无效')
  assert.equal(reduce(state, { type: 'apply-plan-changed', notice: { kind: 'warn', text: 'x' } }), state, '非 applying 的 plan-changed 事件无效')

  const opened = openConfirm()
  assert.equal(reduce(opened, { type: 'preview-started', channel: 'git' }), opened, '已有弹窗时不得再开新 preview')
  const applying = reduce(opened, { type: 'confirm' })
  assert.deepEqual(reduce(applying, { type: 'done' }), SYNC_NAMESPACE_MIGRATE_IDLE)
  assert.equal(reduce(opened, { type: 'recheck-ready', preview: preview('webdav', 'sha256:late'), notice: { kind: 'warn', text: 'x' } }), opened, '非 rechecking 的 recheck-ready 无效')
})
