/**
 * 方案 A 入口编排单测（node:test，零依赖）：只发**一次**预览请求 + fail-safe 回退。
 * 重点不是「happy path」，而是三条**绝不挡老路径**的判据：无基准、请求抛错、宿主 ok=false。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { describeSyncV2Run, resolveSmartSync, runV2SyncAndClassify } from './sync-entry.ts'
import type { SyncV2RunSummary, SyncV2RunTone } from './sync-entry.ts'
import type { MergePreviewResponse, SyncApi, SyncV2RunReport, SyncV2RunResponse } from './sync-api.ts'
import type { SyncV2Result } from '../../ui/sync-v2/availability.ts'
import type { SyncV2TaskRow } from '../../ui/sync-v2/read-models.ts'
import type { TranslateNS } from '../client-types.ts'

/** 假 api：只记录 mergePreview 的调用次数（其余成员本测试用不到）。 */
function fakeApi(result: MergePreviewResponse | Error): { api: SyncApi; calls: () => number } {
  let calls = 0
  const api = {
    mergePreview: async (): Promise<MergePreviewResponse> => {
      calls += 1
      if (result instanceof Error) throw result
      return result
    },
  } as unknown as SyncApi
  return { api, calls: () => calls }
}

function preview(overrides: Partial<MergePreviewResponse> = {}): MergePreviewResponse {
  return {
    ok: true,
    snapshotId: 'snap-1',
    hasAncestor: true,
    sections: [{ id: 'settings', decision: 'conflict', conflictCount: 1, conflicts: [] }],
    summary: { auto: 0, review: 1, conflicts: 1, skipped: 0 },
    ...overrides,
  }
}

const deps = (api: SyncApi, hasBaseline: unknown, decryptPassword?: string) => ({
  api,
  hasBaseline,
  channelPayload: () => ({}),
  ...(decryptPassword === undefined ? {} : { decryptPassword }),
})

test('sync-entry: 无基准（含未知/缺省）→ fallback，且**零请求**（行为与方案 A 之前逐字一致）', async () => {
  for (const hasBaseline of [undefined, false, null, 'true', 1]) {
    const { api, calls } = fakeApi(preview())
    const out = await resolveSmartSync(deps(api, hasBaseline))
    assert.deepEqual(out, { kind: 'fallback' }, 'hasBaseline=' + String(hasBaseline))
    assert.equal(calls(), 0, '无基准时不得发预览请求')
  }
})

test('sync-entry: 有基准 + 有变更 → merge，且**只请求一次**并原样复用该 preview', async () => {
  const seeded = preview()
  const { api, calls } = fakeApi(seeded)
  const out = await resolveSmartSync(deps(api, true))
  assert.equal(out.kind, 'merge')
  assert.equal(calls(), 1, '预览只取一次（视图不得二次请求）')
  assert.equal(out.kind === 'merge' ? out.preview : null, seeded, '复用同一次结果（同一引用）')
})

test('sync-entry: 有基准 + 全 skip → upToDate（提示已是最新，不写任何东西）', async () => {
  const { api, calls } = fakeApi(preview({ sections: [{ id: 'settings', decision: 'skip', conflictCount: 0, conflicts: [] }] }))
  assert.deepEqual(await resolveSmartSync(deps(api, true)), { kind: 'upToDate' })
  assert.equal(calls(), 1)
})

test('sync-entry: 预览请求抛错 → fallback + 错误文本（新入口绝不挡住老路径）', async () => {
  const { api, calls } = fakeApi(new Error('network down'))
  const out = await resolveSmartSync(deps(api, true))
  assert.equal(out.kind, 'fallback')
  assert.equal(out.kind === 'fallback' ? out.error : null, 'network down')
  assert.equal(calls(), 1)
})

test('sync-entry: 宿主 ok=false → fallback + 宿主 message（如实带出原因，不回退成静默）', async () => {
  const { api } = fakeApi(preview({ ok: false, sections: [], message: '远端没有快照' }))
  const out = await resolveSmartSync(deps(api, true))
  assert.deepEqual(out, { kind: 'fallback', error: '远端没有快照' })
})

test('sync-entry: 远端无快照（reason=remote-empty）→ fallback 但**不带 error**（引导交给 /sync/sync，不许先红后蓝）', async () => {
  const { api } = fakeApi(preview({ ok: false, sections: [], message: '远端无快照', reason: 'remote-empty' }))
  const out = await resolveSmartSync(deps(api, true))
  assert.deepEqual(out, { kind: 'fallback' }, '首次同步不是故障：不出现「预览失败」红字')
})

/* ------------------------------------------- 一键同步切 v2：结果归类 */

/** 假 api：记录 runSyncV2 / getSyncV2Tasks 各被调用几次。 */
function fakeRunApi(
  run: SyncV2Result<SyncV2RunResponse> | Error,
  tasks?: SyncV2Result<SyncV2TaskRow[]>,
): { api: SyncApi; runCalls: () => number; taskCalls: () => number } {
  let runs = 0
  let taskReads = 0
  const api = {
    runSyncV2: async (): Promise<SyncV2Result<SyncV2RunResponse>> => {
      runs += 1
      if (run instanceof Error) throw run
      return run
    },
    getSyncV2Tasks: async (): Promise<SyncV2Result<SyncV2TaskRow[]>> => {
      taskReads += 1
      if (tasks === undefined) throw new Error('tasks endpoint unreachable')
      return tasks
    },
  } as unknown as SyncApi
  return { api, runCalls: () => runs, taskCalls: () => taskReads }
}

function ranReport(overrides: Partial<SyncV2RunReport> = {}): SyncV2RunReport {
  return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle', ...overrides }
}

function ranAnswer(
  overrides: Partial<SyncV2RunResponse> = {},
): SyncV2Result<SyncV2RunResponse> {
  return { available: true, data: { enqueued: ['task-1'], busy: false, report: ranReport(), ...overrides } }
}

/** 只填归类用得到的两个字段（id + error.kind），其余字段本测试不关心。 */
function taskRow(id: string, kind?: string): SyncV2TaskRow {
  return { id, error: kind === undefined ? null : { kind, message: 'x', retryable: false } } as unknown as SyncV2TaskRow
}

const SECTIONS = ['settings'] as const

test('v2 归类：sections 为空 → empty-sections，且**一个请求都不发**（不猜「全部」）', async () => {
  const { api, runCalls, taskCalls } = fakeRunApi(ranAnswer())
  const call = await runV2SyncAndClassify(api, [])
  assert.deepEqual(call.summary, { kind: 'empty-sections' })
  assert.deepEqual(call.enqueued, [])
  assert.equal(runCalls(), 0, '空分区不得发 /run')
  assert.equal(taskCalls(), 0)
})

test('v2 归类：501 engine-not-implemented → not-wired（明说未接线，不假装在跑）', async () => {
  const { api, taskCalls } = fakeRunApi({ available: false, reason: 'engine-not-implemented' })
  const call = await runV2SyncAndClassify(api, [...SECTIONS])
  assert.deepEqual(call.summary, { kind: 'not-wired' })
  assert.equal(taskCalls(), 0, '未接线时不必再读任务卡')
})

test('v2 归类：其它 unavailable → unavailable + 原因码与 detail 原样带出', async () => {
  const { api } = fakeRunApi({ available: false, reason: 'state-unreadable', detail: 'channel-unconfigured' })
  assert.deepEqual(await runV2SyncAndClassify(api, [...SECTIONS]), {
    summary: { kind: 'unavailable', reason: 'state-unreadable', detail: 'channel-unconfigured' },
    enqueued: [],
  })
})

test('describeSyncV2Run：unavailable 的 reason 经 unavailableReasonKey 映射，不直出裸机器码', () => {
  const seenParams: Array<{ key: string; params?: Record<string, string> }> = []
  const t = ((key: string, params?: Record<string, string>) => {
    seenParams.push({ key, ...(params === undefined ? {} : { params }) })
    if (key === 'toast.syncV2Unavailable') return `MSG:${params?.['reason'] ?? ''}`
    return `LOCALIZED(${key}${params?.['code'] ? `:${params['code']}` : ''})`
  }) as unknown as TranslateNS<'config-manager-sync'>
  const out = describeSyncV2Run({ kind: 'unavailable', reason: 'state-unreadable', detail: 'EACCES' }, t)
  assert.equal(out.tone, 'error')
  assert.equal(out.text, 'MSG:LOCALIZED(v2.unavailable.reason.stateUnreadablePermission:EACCES)')
})

test('v2 归类：busy → busy（正常结果，不读任务、不重试）', async () => {
  const { api, taskCalls } = fakeRunApi(ranAnswer({ busy: true, report: null }))
  const call = await runV2SyncAndClassify(api, [...SECTIONS])
  assert.deepEqual(call.summary, { kind: 'busy' })
  assert.equal(taskCalls(), 0, 'busy 表示本轮没跑，没有报告可读')
})

test('v2 归类：全成功 → succeeded + 计数（绝不把 0 说成成功）', async () => {
  const { api } = fakeRunApi(ranAnswer({ report: ranReport({ claimed: 2, succeeded: 2 }) }), {
    available: true,
    data: [taskRow('task-1')],
  })
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'succeeded', succeeded: 2 })
})

test('v2 归类：verdict-conflict → rejected（整轮被拒、零写入），不当成「失败」糊过去', async () => {
  const { api } = fakeRunApi(ranAnswer({ report: ranReport({ succeeded: 0, failed: 1 }) }), {
    available: true,
    data: [taskRow('task-1', 'verdict-conflict')],
  })
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'rejected', failed: 1 })
})

test('v2 归类：对象级 conflict → conflict（分区未落地，但不能说零写入）', async () => {
  const { api } = fakeRunApi(ranAnswer({ report: ranReport({ succeeded: 0, failed: 1 }) }), {
    available: true,
    data: [taskRow('task-1', 'conflict')],
  })
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'conflict', failed: 1 })
})

test('v2 归类：读不到任务卡 → 降级 failed（拿不到证据就不许断言「整轮被拒」）', async () => {
  const { api } = fakeRunApi(ranAnswer({ report: ranReport({ succeeded: 0, failed: 1 }) }))
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, {
    kind: 'failed',
    succeeded: 0,
    failed: 1,
    retried: 0,
  })
})

test('v2 归类：用户取消（stopped=aborted）→ cancelled，不报成功也不报失败', async () => {
  const { api, taskCalls } = fakeRunApi(
    ranAnswer({ report: ranReport({ claimed: 2, succeeded: 1, failed: 0, stopped: 'aborted' }) }),
    { available: true, data: [taskRow('task-1')] },
  )
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'cancelled', succeeded: 1 })
  assert.equal(taskCalls(), 1, '取消的结论仍要读一次任务卡（分清冲突/取消不能靠猜）')
})

test('v2 归类：取消前已经有真失败 → 仍按失败报（一句「已取消」不许盖掉失败）', async () => {
  const { api } = fakeRunApi(
    ranAnswer({ report: ranReport({ claimed: 2, succeeded: 0, failed: 1, stopped: 'aborted' }) }),
    { available: true, data: [taskRow('task-1', 'conflict')] },
  )
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'conflict', failed: 1 })
})

test('v2 归类：取消 + 远端还没有 v2 清单 → 仍是 cancelled（不许顺手拉起 v1 合并向导）', async () => {
  const { api } = fakeRunApi(
    ranAnswer({ report: ranReport({ claimed: 1, succeeded: 0, stopped: 'aborted', remoteMissing: true }) }),
    { available: true, data: [taskRow('task-1')] },
  )
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'cancelled', succeeded: 0 })
})

test('v2 归类：有成功又有失败 → partial；只有可重试失败 → failed 但带 retried', async () => {
  const partial = fakeRunApi(ranAnswer({ report: ranReport({ claimed: 3, succeeded: 2, failed: 1 }) }), {
    available: true,
    data: [taskRow('task-1', 'network')],
  })
  assert.deepEqual((await runV2SyncAndClassify(partial.api, [...SECTIONS])).summary, {
    kind: 'partial',
    succeeded: 2,
    failed: 1,
    retried: 0,
  })

  const retrying = fakeRunApi(ranAnswer({ report: ranReport({ claimed: 1, succeeded: 0, failed: 0, retried: 1 }) }), {
    available: true,
    data: [taskRow('task-1', 'network')],
  })
  assert.deepEqual((await runV2SyncAndClassify(retrying.api, [...SECTIONS])).summary, {
    kind: 'failed',
    succeeded: 0,
    failed: 0,
    retried: 1,
  })
})

test('v2 归类：claim 0（队列里没任务）→ idle，不与成功混为一谈', async () => {
  const { api } = fakeRunApi(ranAnswer({ report: ranReport({ claimed: 0, succeeded: 0 }) }), {
    available: true,
    data: [],
  })
  assert.deepEqual((await runV2SyncAndClassify(api, [...SECTIONS])).summary, { kind: 'idle' })
})

test('v2 归类：/run 抛传输错 → 直接向上抛（由调用方说「宿主没回话」）', async () => {
  const { api } = fakeRunApi(new Error('socket hang up'))
  await assert.rejects(() => runV2SyncAndClassify(api, [...SECTIONS]), /socket hang up/)
})

test('describeSyncV2Run：每种结论 → 各自文案键，且只有 succeeded 是绿', () => {
  const t = ((key: string) => key) as unknown as TranslateNS<'config-manager-sync'>
  const cases: Array<[SyncV2RunSummary, SyncV2RunTone, string]> = [
    [{ kind: 'empty-sections' }, 'error', 'mode.atLeastOne'],
    [{ kind: 'not-wired' }, 'error', 'toast.syncV2NotWired'],
    [{ kind: 'unavailable', reason: 'state-unreadable' }, 'error', 'toast.syncV2Unavailable'],
    [{ kind: 'busy' }, 'info', 'toast.syncV2Busy'],
    [{ kind: 'idle' }, 'info', 'toast.syncV2Idle'],
    [{ kind: 'rejected', failed: 1 }, 'error', 'toast.syncV2Rejected'],
    [{ kind: 'conflict', failed: 1 }, 'error', 'toast.syncV2Conflict'],
    [{ kind: 'failed', succeeded: 0, failed: 1, retried: 0 }, 'error', 'toast.syncV2Failed'],
    [{ kind: 'partial', succeeded: 1, failed: 1, retried: 0 }, 'error', 'toast.syncV2Partial'],
    [{ kind: 'succeeded', succeeded: 2 }, 'ok', 'toast.syncV2Succeeded'],
  ]
  for (const [summary, tone, key] of cases) {
    const notice = describeSyncV2Run(summary, t)
    assert.equal(notice.tone, tone, summary.kind + ' 的语气')
    assert.equal(notice.text, key, summary.kind + ' 的文案键')
  }
  const greens = cases.filter(([summary]) => describeSyncV2Run(summary, t).tone === 'ok')
  assert.deepEqual(greens.map(([summary]) => summary.kind), ['succeeded'], '只有全成功可以显示成绿色')
})

test('v2 #176：报告里的插件保留项与版本冲突随归类结果带出，空清单不回传字段', async () => {
  const skipped = [{ name: 'dsh-config-manager', reason: 'self' }, { name: 'gone', reason: 'switch-off', ancestorVersion: '1.0.0', localVersion: '1.0.0' }]
  const conflicts = [{ name: 'dsh-any-background', ancestorVersion: '0.5.1', localVersion: '0.5.3' }]
  const { api } = fakeRunApi(
    ranAnswer({ report: ranReport({ pluginRemovalSkipped: skipped, pluginRemovalConflicts: conflicts }) }),
    { available: true, data: [taskRow('task-1')] },
  )
  const call = await runV2SyncAndClassify(api, [...SECTIONS])
  assert.deepEqual(call.pluginRemovalSkipped, skipped)
  assert.deepEqual(call.pluginRemovalConflicts, conflicts)
  assert.deepEqual(call.summary, { kind: 'succeeded', succeeded: 1 })

  const { api: emptyApi } = fakeRunApi(ranAnswer(), { available: true, data: [taskRow('task-1')] })
  const emptyCall = await runV2SyncAndClassify(emptyApi, [...SECTIONS])
  assert.equal('pluginRemovalSkipped' in emptyCall, false)
  assert.equal('pluginRemovalConflicts' in emptyCall, false)
})

test('v2 #176：busy（report=null）不产生保留项字段', async () => {
  const { api } = fakeRunApi(ranAnswer({ busy: true, report: null }))
  const call = await runV2SyncAndClassify(api, [...SECTIONS])
  assert.equal('pluginRemovalSkipped' in call, false)
  assert.equal('pluginRemovalConflicts' in call, false)
})
