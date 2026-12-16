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

import { RunRegistry } from '../../../core/run-registry.ts'
import { AutoSyncScheduler } from '../../autosync-scheduler.ts'
import type { AutosyncConfig } from '../../autosync-config.ts'
import type { AutosyncHistoryEntry } from '../../sync-history.ts'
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
    const timers: Array<{ ms: number }> = []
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
      setTimer: (_fn, ms) => {
        timers.push({ ms })
        return { unref: () => undefined } as unknown as ReturnType<typeof setTimeout>
      },
      clearTimer: () => undefined,
      runV2Round: async () => nextOutcome,
    })

    scheduler.start()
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
