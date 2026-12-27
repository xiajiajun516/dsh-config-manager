/**
 * 概览带与页头状态的纯模型断言（SY-01 主屏）。
 *
 * 这一屏最贵的错误是**把读不出说成没差异**：用户据页头那一句决定要不要按推送。
 * 所以 `O-04` 是整份文件里最重要的一条 —— 它钉的是「读不出时不许落进已是最新」。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { syncHeadline, syncOverviewOf, syncPageAlerts, v2PushPreviewFromDiff } from './sync-overview.ts'
import type { SyncOverview } from './sync-overview.ts'
import type { SyncV2DiffClass, SyncV2DiffView } from './sync-v2/read-models.ts'
import { available, unavailable } from './sync-v2/availability.ts'

/** 造一份差异视图（六类恒在，与 `projectDiff` 同形）。 */
function diffView(counts: Partial<Record<SyncV2DiffClass, number>> = {}): SyncV2DiffView {
  const byClass: Record<SyncV2DiffClass, number> = {
    'local-only': 0, 'remote-only': 0, both: 0, new: 0, conflict: 0, unknown: 0, ...counts,
  }
  const total = Object.values(byClass).reduce((sum, n) => sum + n, 0)
  return { total, byClass, entries: [] }
}

const ready = (view: SyncV2DiffView) => syncOverviewOf({ stage: 'ready', answer: available(view) }, true)

test('O-01 未配置时不发请求也不出四格（disabled，不是四个 0）', () => {
  // 有数据也不出：没有可比对象时那四格数字没有任何来源
  const overview = syncOverviewOf({ stage: 'ready', answer: available(diffView({ 'local-only': 5 })) }, false)
  assert.equal(overview.kind, 'disabled')
  // 反向自检：enabled 为真时不许再出 disabled
  assert.notEqual(ready(diffView({ 'local-only': 5 })).kind, 'disabled')
})

test('O-02 四格只出四类，顺序固定，both / new 不出格', () => {
  const overview = ready(diffView({ 'local-only': 3, 'remote-only': 2, conflict: 1, unknown: 4, both: 7, new: 0 }))
  assert.equal(overview.kind, 'ready')
  if (overview.kind !== 'ready') return
  assert.deepEqual(overview.tiles.map((tile) => tile.id), ['local-only', 'remote-only', 'conflict', 'unknown'])
  assert.deepEqual(overview.tiles.map((tile) => tile.count), [3, 2, 1, 4])
  // total 用宿主给的（含 both），不重算六类之和
  assert.equal(overview.total, 17)
})

test('O-03 待推数只等于 local-only：冲突与无法判定都不并进来', () => {
  const overview = ready(diffView({ 'local-only': 5, conflict: 3, unknown: 2 }))
  assert.equal(overview.kind, 'ready')
  if (overview.kind !== 'ready') return
  assert.equal(overview.pending, 5, '待推数被冲突/无法判定污染了')
  // 反向自检：把三者相加会得到 10，必须不等于 pending
  assert.notEqual(overview.pending, 10)
})

test('O-04 读不出时页头绝不说「已是最新」（本屏最贵的一句假话）', () => {
  const overview = syncOverviewOf({ stage: 'ready', answer: unavailable('state-unreadable', { detail: 'EACCES' }) }, true)
  assert.equal(overview.kind, 'unavailable')
  const headline = syncHeadline({ busy: false, overview, lastSyncAt: '2026-12-09T00:00:00Z' })
  assert.notEqual(headline.kind, 'upToDate')
  assert.equal(headline.kind, 'unavailable')
  // detail 原样透传（渲染层再过 redact）
  if (overview.kind === 'unavailable') assert.equal(overview.detail, 'EACCES')
})

test('O-05 引擎查过且 total 为 0 才算已是最新', () => {
  const empty = ready(diffView())
  assert.equal(syncHeadline({ busy: false, overview: empty }).kind, 'upToDate')
  // total 非 0 但不是 local-only（只有 both）：不是「已是最新」，退回上次同步时间
  const onlyBoth = ready(diffView({ both: 4 }))
  const headline = syncHeadline({ busy: false, overview: onlyBoth, lastSyncAt: '2026-12-09T00:00:00Z' })
  assert.equal(headline.kind, 'lastSync')
})

test('O-05b 缓存命中先画四格，但 stale 结果不得说「已是最新」或「N 个待推」', () => {
  const cachedPending = ready({ ...diffView({ 'local-only': 3 }), cacheAgeMs: 500 })
  assert.equal(cachedPending.kind, 'ready')
  if (cachedPending.kind !== 'ready') return
  assert.equal(cachedPending.stale, true)
  const pendingHeadline = syncHeadline({ busy: false, overview: cachedPending, lastSyncAt: '2026-12-09T00:00:00Z' })
  assert.equal(pendingHeadline.kind, 'lastSync', 'stale 的 3 个待推不能立刻当成已验证结论')

  const cachedEmpty = ready({ ...diffView(), cacheAgeMs: 500 })
  assert.notEqual(
    syncHeadline({ busy: false, overview: cachedEmpty, lastSyncAt: '2026-12-09T00:00:00Z' }).kind,
    'upToDate',
    'stale 的 0 不能冒充「已是最新」',
  )
  const fresh = ready(diffView())
  assert.equal(fresh.kind, 'ready')
  if (fresh.kind === 'ready') assert.equal(fresh.stale, undefined, 'fresh 结果不带 stale')
})

test('O-06 页头优先级：在飞 > 上次失败 > 待推', () => {
  const pending = ready(diffView({ 'local-only': 6 }))
  assert.deepEqual(syncHeadline({ busy: true, lastRunStatus: 'failed', overview: pending }), { kind: 'busy' })
  assert.deepEqual(syncHeadline({ busy: false, lastRunStatus: 'failed', overview: pending }), { kind: 'failed' })
  assert.deepEqual(syncHeadline({ busy: false, lastRunStatus: 'ok', overview: pending }), { kind: 'pending', n: 6 })
})

test('O-07 请求失败与形状不符各自成支，不冒充「读不出」', () => {
  const request = syncOverviewOf({ stage: 'request-failed', detail: 'ECONNRESET' }, true)
  assert.equal(request.kind, 'request-failed')
  if (request.kind === 'request-failed') assert.equal(request.detail, 'ECONNRESET')

  const shape = syncOverviewOf({ stage: 'shape-mismatch', status: 200 }, true)
  assert.equal(shape.kind, 'shape-mismatch')
  if (shape.kind === 'shape-mismatch') assert.equal(shape.status, 200)
  // 两者都不是「引擎说读不出」（那一支带原因码）
  assert.notEqual(request.kind, 'unavailable')
  assert.notEqual(shape.kind, 'unavailable')
})

test('O-08 首屏（idle / loading）出 loading，不留一句「已是最新」', () => {
  const overview: SyncOverview = syncOverviewOf({ stage: 'idle' }, true)
  assert.equal(overview.kind, 'loading')
  assert.equal(syncHeadline({ busy: false, overview }).kind, 'idle')
})

/* ------------------------------------------------------------ 提示条（SY-08） */

test('A-01 没有冲突也没有失败 → 一条都不出', () => {
  assert.deepEqual(syncPageAlerts({ pendingMerge: null, lastFailure: null }), [])
})

test('A-02 待裁决分区 > 0 → 出一条 conflict，带分区数与起始时刻', () => {
  const alerts = syncPageAlerts({ pendingMerge: { sections: 3, since: '2026-12-09T00:00:00Z' }, lastFailure: null })
  assert.deepEqual(alerts, [{ kind: 'conflict', n: 3, since: '2026-12-09T00:00:00Z' }])
})

test('A-03 分区数为 0 不出冲突条（0 = 没事，不是「0 项待处理」）', () => {
  assert.deepEqual(syncPageAlerts({ pendingMerge: { sections: 0, since: '2026-12-09T00:00:00Z' }, lastFailure: null }), [])
  // 反向自检：>= 0 的写法会给 0 也画一条
  assert.notEqual(syncPageAlerts({ pendingMerge: { sections: 1, since: 'x' }, lastFailure: null }).length, 0)
})

test('A-04 失败原因为空串不出失败条（没有原因的「失败」只会让人去猜）', () => {
  assert.deepEqual(syncPageAlerts({ pendingMerge: null, lastFailure: '   ' }), [])
  const withReason = syncPageAlerts({ pendingMerge: null, lastFailure: 'remote rejected (403)' })
  assert.deepEqual(withReason, [{ kind: 'failure', reason: 'remote rejected (403)' }])
})

test('A-05 两条同时存在时冲突在前（先给能处理的，再给发生了什么）', () => {
  const alerts = syncPageAlerts({
    pendingMerge: { sections: 2, since: '2026-12-09T00:00:00Z' },
    lastFailure: 'timeout',
  })
  assert.deepEqual(alerts.map((alert) => alert.kind), ['conflict', 'failure'])
})

test('P1 v2PushPreviewFromDiff：与顶部概览同源，正确归类待推与已同步分区且不伪造 v1 快照数', () => {
  const diff: SyncV2DiffView = {
    total: 5,
    byClass: { 'local-only': 3, 'remote-only': 0, both: 1, new: 0, conflict: 1, unknown: 0 },
    entries: [
      { path: 'config/settings.json', class: 'both' },
      { path: 'skills/a/SKILL.md', class: 'local-only' },
      { path: 'skills/b/SKILL.md', class: 'local-only' },
      { path: 'AGENTS.md', class: 'local-only' },
      { path: 'config/prompts.json', class: 'conflict' },
    ],
  }
  const preview = v2PushPreviewFromDiff(
    diff,
    ['settings', 'skills', 'agentInstructions', 'prompts'],
    { encrypted: false },
  )
  assert.equal(preview.ok, true)
  assert.equal('remoteSnapshotCount' in preview, false, 'v2 预览不伪造 v1 快照份数')
  assert.equal(preview.credentialsIncluded, false, 'v2 推送不搬运凭据，预览不得显示「含凭据」')
  assert.equal(preview.conflictCount, 1)
  assert.deepEqual(preview.sections, [
    { section: 'settings', count: 1, changed: false },
    { section: 'skills', count: 2, changed: true },
    { section: 'agentInstructions', count: 1, changed: true },
    { section: 'prompts', count: 0, changed: false },
  ])
})

test('P1 v2PushPreviewFromDiff：存在冲突时记录分区冲突数与总冲突数', () => {
  const diff: SyncV2DiffView = {
    total: 2,
    byClass: { 'local-only': 0, 'remote-only': 0, both: 0, new: 0, conflict: 2, unknown: 0 },
    entries: [
      { path: 'config/settings.json', class: 'conflict' },
      { path: 'plugins/plugins.json', class: 'conflict' },
    ],
  }
  const preview = v2PushPreviewFromDiff(diff, ['settings', 'plugins'], { encrypted: false })
  assert.equal(preview.conflictCount, 2)
  assert.deepEqual(preview.sections, [
    { section: 'settings', count: 0, changed: false, conflicts: 1 },
    { section: 'plugins', count: 0, changed: false, conflicts: 1 },
  ])
})
test('A-06 fresh clean 抑制旧自动同步失败：页面横幅与 failed 标题都不显示；busy 仍优先', () => {
  const clean = ready(diffView())
  const failed = 'sync-v2 failed: 10 failed, 0 retried'
  assert.deepEqual(syncHeadline({ busy: false, lastRunStatus: 'failed', overview: clean }), { kind: 'upToDate' })
  assert.deepEqual(syncPageAlerts({ pendingMerge: null, lastFailure: failed, overview: clean }), [])
  // 冲突条与失败无关，仍显示；只是失败条被抑制
  assert.deepEqual(
    syncPageAlerts({ pendingMerge: { sections: 2, since: 'x' }, lastFailure: failed, overview: clean }).map((a) => a.kind),
    ['conflict'],
  )
  assert.deepEqual(syncHeadline({ busy: true, lastRunStatus: 'failed', overview: clean }), { kind: 'busy' })
})

test('A-07 非 fresh clean 保留失败展示：stale/pending/有差异/unavailable/request-failed/shape-mismatch/disabled/idle', () => {
  const failed = 'sync-v2 failed: 10 failed, 0 retried'
  const freshEmpty = ready(diffView())
  const staleEmpty: SyncOverview = freshEmpty.kind === 'ready' ? { ...freshEmpty, stale: true } : freshEmpty
  const cases: Array<{ name: string; overview: SyncOverview }> = [
    { name: 'stale empty', overview: staleEmpty },
    { name: 'pending>0', overview: ready(diffView({ 'local-only': 1 })) },
    { name: 'remote-only>0 (pending=0, total>0)', overview: ready(diffView({ 'remote-only': 1 })) },
    { name: 'unavailable', overview: syncOverviewOf({ stage: 'ready', answer: unavailable('state-unreadable', { detail: 'EACCES' }) }, true) },
    { name: 'request-failed', overview: syncOverviewOf({ stage: 'request-failed', detail: 'ECONNRESET' }, true) },
    { name: 'shape-mismatch', overview: syncOverviewOf({ stage: 'shape-mismatch', status: 200 }, true) },
    { name: 'disabled', overview: syncOverviewOf({ stage: 'ready', answer: available(diffView()) }, false) },
    { name: 'idle', overview: syncOverviewOf({ stage: 'idle' }, true) },
  ]
  for (const c of cases) {
    assert.equal(syncHeadline({ busy: false, lastRunStatus: 'failed', overview: c.overview }).kind, 'failed', c.name)
    assert.deepEqual(syncPageAlerts({ pendingMerge: null, lastFailure: failed, overview: c.overview }), [{ kind: 'failure', reason: failed }], c.name)
  }
})

test('A-08 自动同步 success/skipped：没有 lastFailure 时不显示失败条/失败标题（旧调用不传 overview 语义不变）', () => {
  const pending = ready(diffView({ 'local-only': 2 }))
  assert.deepEqual(syncPageAlerts({ pendingMerge: null, lastFailure: null, overview: pending }), [])
  assert.equal(syncHeadline({ busy: false, lastRunStatus: 'ok', overview: pending }).kind, 'pending')
  assert.equal(syncHeadline({ busy: false, lastRunStatus: 'skipped', overview: pending }).kind, 'pending')
  // 旧调用（不传 overview）仍保留失败条
  assert.deepEqual(
    syncPageAlerts({ pendingMerge: null, lastFailure: 'remote rejected (403)' }),
    [{ kind: 'failure', reason: 'remote rejected (403)' }],
  )
  // 旧调用里 failed + fresh clean 组合（无 overview 事实）不被当成 clean 抑制
  assert.deepEqual(
    syncPageAlerts({ pendingMerge: null, lastFailure: 'x', overview: ready(diffView({ conflict: 1 })) }),
    [{ kind: 'failure', reason: 'x' }],
  )
})
