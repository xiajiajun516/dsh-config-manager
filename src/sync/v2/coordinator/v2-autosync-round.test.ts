/**
 * T5 / S-15：v2 自动轮统一走 scheduler 收尾，不再提前 return 绕过 scheduler。
 *
 * 断言 history 条目、consecutiveFailures、lastRunStatus/skipReason、lastRunNextRetryAt 与
 * v1 同一口径（partial 也计失败、mutation-locked 不记失败并清连续失败、成功清空失败）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { RunRegistry, appendCurrentOperationLog, isHiddenAutosyncRun, updateCurrentOperation } from '../../../core/run-registry.ts'
import { AutoSyncScheduler, STARTUP_TRIGGER_DELAY_MS } from '../../autosync-scheduler.ts'
import type { AutosyncConfig } from '../../autosync-config.ts'
import type { AutosyncHistoryEntry } from '../../sync-history.ts'
import type { SyncConfig } from '../../sync-config.ts'
import { autosyncUnifiedHistoryInput } from '../../../core/migration-history.ts'
import { makeHostV2AutosyncRunner } from './host-autosync.ts'
import type { AutosyncV2RoundOutcome } from './host-autosync.ts'

const NOW = new Date('2026-12-04T10:00:00.000Z')

test('v2 自动轮失败/partial/成功/锁忙：history、连续失败、skipReason 与重试定时与 v1 口径一致', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dsh-v2-autosync-round-'))
  try {
    let cfg: AutosyncConfig = {
      enabled: true,
      interval: '30m',
      startupMinIntervalMs: 300_000,
      realtime: true,
      remoteCheckMs: 60_000,
      consecutiveFailures: 2,
      lastSuccessAt: NOW.toISOString(),
      lastRunSkipReason: 'conflict',
      lastRunSkipCount: 4,
    }
    const history: AutosyncHistoryEntry[] = []
    const timers: Array<{ fn: () => void; ms: number }> = []
    let nextOutcome: AutosyncV2RoundOutcome = { status: 'success' }
    const warnings: string[] = []

    const scheduler = new AutoSyncScheduler({
      syncDir,
      now: () => NOW,
      host: {
        log: {
          level: 'info',
          debug: () => undefined,
          info: () => undefined,
          warn: (msg: string) => { warnings.push(msg) },
          error: () => undefined,
        },
      },
      makeSyncEngine: () => {
        throw new Error('v1 engine must not be called when runV2Round is injected')
      },
      msg: (key) => key,
      runs: new RunRegistry(),
      readConfig: async () => cfg,
      writeConfig: async (_ch, next) => { cfg = next },
      appendHistoryFn: async (entry) => { history.push(entry) },
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return { unref: () => undefined } as unknown as ReturnType<typeof setTimeout>
      },
      clearTimer: () => undefined,
      runV2Round: async () => nextOutcome,
    })

    scheduler.start()
    const startupTimer = timers.find((t) => t.ms === STARTUP_TRIGGER_DELAY_MS)
    assert.ok(startupTimer !== undefined, 'issue #227：启动轮延迟 2 分钟触发')
    startupTimer.fn()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(history.length, 0, 'startup 因 lastSuccessAt 足够新而跳过，不消费脚本 outcome')

    // 1) mutation-locked：不视为失败，清连续失败，保留 dirty 重试触发（设置锁重试定时器）。
    const timersBeforeLock = timers.length
    nextOutcome = { status: 'skipped', skipReason: 'mutation-locked', idle: true }
    const locked = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(locked.status, 'skipped')
    assert.equal(locked.skipReason, 'mutation-locked')
    assert.equal(locked.consecutiveFailures, 0, 'mutation-locked 清连续失败计数')
    assert.equal(cfg.consecutiveFailures, 0)
    assert.equal(cfg.lastRunStatus, 'skipped')
    assert.equal(cfg.lastRunSkipReason, 'mutation-locked')
    assert.equal(cfg.lastRunMessage, '', 'v1 口径：失败原文为空串，skipReason 单独落 lastRunSkipReason')
    assert.equal(cfg.lastRunNextRetryAt, undefined, '锁忙不是失败，不写失败退避时间')
    assert.ok(timers.length > timersBeforeLock, 'mutation-locked 保留 dirty 重试定时触发')
    assert.equal(history.at(-1)?.status, 'skipped')
    assert.equal(history.at(-1)?.skipReason, 'mutation-locked')
    assert.equal(history.at(-1)?.failureCountAtRun, 0)

    // 2) partial：按失败口径累计连续失败并进入退避（lastRunNextRetryAt + 重试定时）。
    cfg = { ...cfg, consecutiveFailures: 1 }
    const timersBeforePartial = timers.length
    nextOutcome = { status: 'partial', error: 'sync-v2 partial: 1 ok, 1 failed' }
    const partial1 = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(partial1.status, 'partial')
    assert.equal(partial1.consecutiveFailures, 2, 'partial 也计失败（1 ⇒ 2）')
    assert.equal(cfg.lastRunStatus, 'partial')
    assert.equal(cfg.consecutiveFailures, 2)
    assert.equal(cfg.lastRunSkipReason, undefined, 'v2 轮次清掉 v1 遗留 skipReason')
    assert.equal(cfg.lastRunSkipCount, undefined, 'v2 轮次清掉 v1 遗留 skipCount')
    assert.ok(cfg.lastRunNextRetryAt !== undefined, 'partial 写入重试时间')
    assert.ok(timers.length > timersBeforePartial, 'partial 失败信号触发重试定时')
    assert.equal(history.at(-1)?.status, 'partial')
    assert.equal(history.at(-1)?.failureCountAtRun, 2)
    const firstRetryAt = cfg.lastRunNextRetryAt

    // 3) 连续第二次失败：计数继续增长，退避时间按同一 computeNextRetry 口径后移。
    const timersBeforePartial2 = timers.length
    nextOutcome = { status: 'partial', error: 'sync-v2 partial: 1 ok, 1 failed (second)' }
    const partial2 = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(partial2.consecutiveFailures, 3)
    assert.equal(cfg.consecutiveFailures, 3)
    assert.ok(cfg.lastRunNextRetryAt !== undefined)
    assert.notEqual(cfg.lastRunNextRetryAt, firstRetryAt, '退避时间随失败次数变化')
    assert.ok(Date.parse(cfg.lastRunNextRetryAt!) > Date.parse(firstRetryAt!))
    assert.ok(timers.length > timersBeforePartial2)
    assert.equal(history.at(-1)?.failureCountAtRun, 3)
    assert.ok(warnings.length >= 1, '连续失败达到阈值走同一 maybeNotify 口径')

    // 4) failed：计数递增并落 failureCountAtRun。
    nextOutcome = { status: 'failed', error: 'sync-v2 failed: 0 failed, 2 retried' }
    const failed = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(failed.status, 'failed')
    assert.equal(failed.consecutiveFailures, 4)
    assert.equal(cfg.consecutiveFailures, 4)
    assert.equal(cfg.lastRunStatus, 'failed')
    assert.ok(cfg.lastRunNextRetryAt !== undefined)
    assert.equal(history.at(-1)?.status, 'failed')
    assert.equal(history.at(-1)?.failureCountAtRun, 4)
    assert.equal(history.at(-1)?.error, 'sync-v2 failed: 0 failed, 2 retried')

    // 5) success：清连续失败与重试时间，写 lastSuccessAt。
    const timersBeforeSuccess = timers.length
    nextOutcome = { status: 'success' }
    const success = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(success.status, 'success')
    assert.equal(success.consecutiveFailures, 0)
    assert.equal(cfg.consecutiveFailures, 0)
    assert.equal(cfg.lastRunStatus, 'success')
    assert.equal(cfg.lastSuccessAt, NOW.toISOString())
    assert.equal(cfg.lastRunSkipReason, undefined)
    assert.equal(cfg.lastRunNextRetryAt, undefined, '成功清除重试时间')
    assert.equal(history.at(-1)?.status, 'success')
    assert.equal(timers.length, timersBeforeSuccess, '成功不排失败重试定时')
    // history 通过 scheduler.appendHistory 写入（带 transport）。
    assert.ok(history.every((entry) => entry.transport === 'git'))

    scheduler.stop()
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('M1：真实 host-autosync→AutoSyncScheduler：无变化轮等价 v1 空轮（upToDate），不写统一历史、不刷新 lastSuccessAt、失败后保留计数/退避/状态', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dsh-v2-autosync-noop-'))
  try {
    const T0 = '2026-12-04T09:00:00.000Z'
    let clock = Date.parse('2026-12-04T10:01:00.000Z')
    let cfg: AutosyncConfig = {
      enabled: true,
      interval: '30m',
      startupMinIntervalMs: 300_000,
      realtime: true,
      remoteCheckMs: 60_000,
      consecutiveFailures: 0,
      lastSuccessAt: T0,
      lastRunStatus: 'success',
      lastSyncAt: T0,
      lastRunAt: T0,
    }
    const syncConfig: SyncConfig = {
      schemaVersion: 2,
      transport: 'git',
      git: { repoUrl: 'https://example.invalid/acme/sync.git' },
    }
    const history: AutosyncHistoryEntry[] = []
    const unified: Array<ReturnType<typeof autosyncUnifiedHistoryInput>> = []
    let scripted: Array<{
      readonly claimed: number
      readonly succeeded: number
      readonly failed: number
      readonly retried: number
      readonly stopped: 'idle'
      readonly changed?: boolean
    }> = []

    const hostRunner = makeHostV2AutosyncRunner({
      syncDir,
      selectedSections: () => ['settings'],
      readConfig: async () => syncConfig,
      runHost: {
        async enqueue() {
          return []
        },
        async runOnce() {
          const report = scripted.shift()
          if (report === undefined) throw new Error('no scripted runPending report')
          return { kind: 'ran' as const, report }
        },
      },
    })
    const scheduler = new AutoSyncScheduler({
      syncDir,
      now: () => new Date(clock),
      host: {
        log: {
          level: 'info',
          debug: () => undefined,
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
        },
      },
      makeSyncEngine: () => {
        throw new Error('v1 engine must not be called for v2 rounds')
      },
      msg: (key) => key,
      runs: new RunRegistry(),
      readConfig: async () => cfg,
      writeConfig: async (_ch, next) => {
        cfg = next
      },
      appendHistoryFn: async (entry) => {
        history.push(entry)
        unified.push(autosyncUnifiedHistoryInput(entry, (key) => key))
      },
      setTimer: () => ({ unref: () => undefined }) as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => undefined,
      runV2Round: hostRunner,
    })

    const noChange = {
      claimed: 1,
      succeeded: 1,
      failed: 0,
      retried: 0,
      stopped: 'idle' as const,
      changed: false,
    }

    // 1) 连续无变化轮：success/upToDate；只刷新 lastRunAt/lastCheckStatus；
    //    不进统一历史、不刷新 lastSuccessAt。
    scripted = [noChange]
    const first = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(first.status, 'success')
    assert.equal(first.skipReason, 'upToDate')
    assert.equal(cfg.lastSuccessAt, T0, '无变化轮不得刷新 lastSuccessAt')
    assert.equal(cfg.lastRunAt, new Date(clock).toISOString())
    assert.equal(cfg.lastCheckStatus, 'upToDate')
    assert.equal(cfg.lastRunStatus, 'success')
    assert.equal(history.at(-1)?.status, 'success')
    assert.equal(history.at(-1)?.skipReason, 'upToDate')
    assert.equal(unified.at(-1), null, 'upToDate 是空轮：不写统一历史')
    assert.equal(unified.filter((entry) => entry !== null).length, 0)

    clock = Date.parse('2026-12-04T10:02:00.000Z')
    scripted = [noChange]
    const second = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(second.status, 'success')
    assert.equal(second.skipReason, 'upToDate')
    assert.equal(cfg.lastSuccessAt, T0, '连续空轮仍不刷新 lastSuccessAt')
    assert.equal(cfg.lastRunAt, new Date(clock).toISOString())
    assert.equal(cfg.lastCheckStatus, 'upToDate')
    assert.equal(unified.filter((entry) => entry !== null).length, 0, '连续空轮不写统一历史')
    assert.equal(history.length, 2, 'sync-history 仍逐轮记录 success/upToDate')

    // 2) 先真实失败（失败计数+退避+状态），随后无变化轮不得洗白这些字段。
    clock = Date.parse('2026-12-04T10:03:00.000Z')
    scripted = [{
      claimed: 1,
      succeeded: 0,
      failed: 1,
      retried: 0,
      stopped: 'idle',
      changed: true,
    }]
    const failed = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(failed.status, 'failed')
    assert.equal(cfg.consecutiveFailures, 1)
    assert.equal(cfg.lastRunStatus, 'failed')
    assert.ok(cfg.lastRunMessage?.includes('sync-v2 failed') === true)
    assert.ok(cfg.lastRunNextRetryAt !== undefined, '失败必须写退避时间')
    const retryAt = cfg.lastRunNextRetryAt
    const failureMessage = cfg.lastRunMessage
    const failedUnifiedCount = unified.filter((entry) => entry !== null).length
    assert.equal(failedUnifiedCount, 1, '真实失败必须进统一历史')

    clock = Date.parse('2026-12-04T10:04:00.000Z')
    scripted = [noChange]
    const afterFailure = await scheduler.runOnce('git', { reason: 'timer' })
    assert.equal(afterFailure.status, 'success')
    assert.equal(afterFailure.skipReason, 'upToDate')
    assert.equal(afterFailure.consecutiveFailures, 1, '无变化轮返回的连续失败计数保持真实值')
    assert.equal(cfg.consecutiveFailures, 1, '失败后无变化轮不得清零连续失败计数')
    assert.equal(cfg.lastRunStatus, 'failed', '失败后无变化轮不得覆写 lastRunStatus')
    assert.equal(cfg.lastRunMessage, failureMessage, '失败后无变化轮不得清空上次错误')
    assert.equal(cfg.lastRunNextRetryAt, retryAt, '失败后无变化轮不得删除/改写退避时间')
    assert.equal(cfg.lastSuccessAt, T0, '失败后无变化轮不得刷新 lastSuccessAt')
    assert.equal(cfg.lastRunAt, new Date(clock).toISOString())
    assert.equal(cfg.lastCheckStatus, 'upToDate')
    assert.equal(unified.filter((entry) => entry !== null).length, failedUnifiedCount, '无变化轮不写统一历史')
    const lastHistory = history.at(-1)
    assert.equal(lastHistory?.status, 'success')
    assert.equal(lastHistory?.skipReason, 'upToDate')
    assert.equal(lastHistory?.failureCountAtRun, 1, '空轮历史携带保留的失败计数')
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('活动页同步可见性：运行中后台轮可见且带真实进度；终态按 worked 保留，用户触发空转保留', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dsh-v2-autosync-visible-'))
  try {
    const runs = new RunRegistry()
    let roundRunId = ''
    let nextOutcome: AutosyncV2RoundOutcome = { status: 'success' }
    const cfg: AutosyncConfig = {
      enabled: true,
      interval: '30m',
      startupMinIntervalMs: 300_000,
      realtime: true,
      remoteCheckMs: 60_000,
      consecutiveFailures: 0,
      lastSuccessAt: NOW.toISOString(),
    }
    const scheduler = new AutoSyncScheduler({
      syncDir,
      now: () => NOW,
      host: {
        log: {
          level: 'info',
          debug: () => undefined,
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
        },
      },
      makeSyncEngine: () => {
        throw new Error('v1 engine must not be called for v2 rounds')
      },
      msg: (key) => key,
      runs,
      readConfig: async () => cfg,
      writeConfig: async () => undefined,
      appendHistoryFn: async () => undefined,
      setTimer: () => ({ unref: () => undefined }) as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => undefined,
      runV2Round: async () => {
        // 真实链路里进度回调要等一轮入队 / 执行之后才触发：跨 await 后上下文仍须有效。
        await new Promise((resolve) => setTimeout(resolve, 1))
        const active = runs.listActive().find((run) => run.kind === 'autosync')
        assert.ok(active !== undefined, '运行中的 autosync run 必须存在')
        roundRunId = active.runId
        assert.equal(isHiddenAutosyncRun(active), false, '运行中的后台轮不得被隐藏')
        updateCurrentOperation(runs, { section: 'skills', item: 3, itemTotal: 10, detail: 'skills/a' })
        appendCurrentOperationLog(runs, '– skills/a')
        const mid = runs.get(active.runId)!
        assert.equal(mid.section, 'skills')
        assert.equal(mid.item, 3)
        assert.equal(mid.itemTotal, 10)
        assert.equal(mid.detail, 'skills/a')
        assert.deepEqual(mid.log, ['– skills/a'])
        return nextOutcome
      },
    })

    // 1) 后台 timer 真改动（success 无 skipReason）→ 终态保留
    nextOutcome = { status: 'success' }
    await scheduler.runOnce('git', { reason: 'timer' })
    let last = runs.get(roundRunId)!
    assert.equal(last.status, 'done')
    assert.equal((last.result as { worked?: unknown }).worked, true)
    assert.equal(isHiddenAutosyncRun(last), false, '有真实改动的后台轮终态保留')
    const snapshotItem = last.item
    updateCurrentOperation(runs, { item: 9, itemTotal: 10 })
    assert.equal(runs.get(last.runId)!.item, snapshotItem, '离开上下文后的进度不得串写旧 run')

    // 2) 后台 timer 空转 upToDate → 隐藏
    nextOutcome = { status: 'success', skipReason: 'upToDate', idle: true }
    await scheduler.runOnce('git', { reason: 'timer' })
    last = runs.get(roundRunId)!
    assert.equal((last.result as { worked?: unknown }).worked, undefined)
    assert.equal(isHiddenAutosyncRun(last), true, '纯轮询空转终态不占活动页')

    // 3) 后台 timer 失败 → 落 failed（卡片不显示已完成）且保留，失败分区透出
    nextOutcome = { status: 'failed', error: 'sync-v2 failed: 1 failed, 0 retried', failedSections: ['skills'] }
    await scheduler.runOnce('git', { reason: 'remote-poll' })
    last = runs.get(roundRunId)!
    assert.equal(last.status, 'failed', '失败轮必须落 failed 而不是 done')
    assert.deepEqual(
      (last.result as { syncOutcome?: { failedSections?: string[] } }).syncOutcome?.failedSections,
      ['skills'],
      '失败分区必须写进 result.syncOutcome',
    )
    assert.equal(isHiddenAutosyncRun(last), false, '后台失败轮必须保留')

    // 4) 用户触发（manual）空转 → 保留
    nextOutcome = { status: 'success', skipReason: 'upToDate', idle: true }
    await scheduler.runOnce('git', { reason: 'manual' })
    last = runs.get(roundRunId)!
    assert.equal((last.result as { worked?: unknown }).worked, undefined)
    assert.equal(isHiddenAutosyncRun(last), false, '用户手动发起的空转轮也保留')
    scheduler.stop()
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})
