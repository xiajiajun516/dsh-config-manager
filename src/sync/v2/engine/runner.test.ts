/**
 * 队列的生产者 / 消费者（D2）。
 *
 * 判据对应功能队长的五条：入队可读、一轮消费、暂停不被 claim、可重试错误回到退避、
 * 不可重试错误落终态。队列用真磁盘 + 注入时钟（退避边界可精确断言），引擎是结构替身
 * （只实现 `runSync`）—— 这里要证的是**记账口径**，不是端口本身。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { SyncRunResult } from '../coordinator/sync-group.ts'
import type { SyncRunInput } from '../coordinator/sync-group.ts'
import { PersistentTaskQueue } from '../state/task-queue.ts'
import type { SyncTask } from '../contracts.ts'
import { enqueueSyncTask, runPending, sectionOfTask } from './runner.ts'
import type { SyncRunnerEngine } from './runner.ts'
import { SyncTransportError } from '../../transport.ts'

const BASE_MS = Date.parse('2026-12-04T10:00:00.000Z')

interface Harness {
  readonly dir: string
  readonly clock: { now: number }
  readonly queue: PersistentTaskQueue
}

async function makeQueue(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runner-'))
  const clock = { now: BASE_MS }
  const queue = new PersistentTaskQueue({ dir, now: () => clock.now, random: () => 0.5 })
  return { dir, clock, queue }
}

function succeedResult(groupId: string): SyncRunResult {
  return {
    groupId,
    mode: 'independent',
    trigger: 'manual',
    direction: 'push',
    phase: 'completed',
    verdict: 'PASS',
    outcomes: [],
    landed: [],
    notLanded: [],
    baselineAdvance: [],
    baselineComplete: true,
    landedObjects: [],
    retries: [],
    diagnostics: [],
  }
}

/** 只实现 `runSync`：请求原样记录，行为由 `behaviour` 决定。 */
function stubEngine(behaviour: (request: SyncRunInput & { groupId: string; runKey: string }) => Promise<SyncRunResult>): {
  engine: SyncRunnerEngine
  requests: (SyncRunInput & { groupId: string; runKey: string })[]
} {
  const requests: (SyncRunInput & { groupId: string; runKey: string })[] = []
  return {
    requests,
    engine: {
      async runSync(request) {
        requests.push(request)
        return behaviour(request)
      },
    },
  }
}

/** 把队列任务翻成编排入参：一条任务 = 一个分区。 */
function buildRequest(task: SyncTask): SyncRunInput & { groupId: string; runKey: string } {
  const sectionId = sectionOfTask(task)
  if (sectionId === null) throw new Error(`task has no sectionId: ${task.id}`)
  return {
    groupId: task.groupId,
    runKey: task.id,
    trigger: 'manual',
    direction: 'push',
    baseline: null,
    remote: { status: 'missing' },
    plan: [{ sectionId, providerId: task.providerId ?? 'provider-a' }],
  }
}

test('a) 入队后 queue.list() 能读到，state=queued，且一任务只带一个分区', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const created = await enqueueSyncTask(queue, {
      groupId: 'group-a',
      providerId: 'provider-a',
      sections: ['settings', 'ui', 'mcp'],
    })
    assert.equal(created.length, 3, '一个分区一条任务')

    const listed = await queue.list()
    assert.equal(listed.length, 3)
    assert.ok(listed.every((task) => task.state === 'queued'))
    assert.deepEqual(
      listed.map((task) => sectionOfTask(task)).sort(),
      ['mcp', 'settings', 'ui'],
      '每条任务都能还原出自己的分区',
    )
    const keys = listed.map((task) => task.idempotencyKey)
    assert.equal(new Set(keys).size, 3, '幂等键按「通道 + 分区」唯一')

    // 重复入同一条意图：队列按 idempotencyKey 合并，不会翻倍。
    const again = await enqueueSyncTask(queue, {
      groupId: 'group-a',
      providerId: 'provider-a',
      sections: ['settings'],
    })
    assert.equal(again.length, 1)
    assert.equal((await queue.list()).length, 3, '同 key 仍 queued 时合并，不重复排任务')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T5：同分区 manual/auto 意图是不同幂等键 ⇒ 一轮可消费两条；重复同键不翻倍', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const manual = await enqueueSyncTask(queue, {
      groupId: 'group-a',
      providerId: 'provider-a',
      sections: ['settings'],
      trigger: 'manual',
      direction: 'push',
    })
    const auto = await enqueueSyncTask(queue, {
      groupId: 'group-a',
      providerId: 'provider-a',
      sections: ['settings'],
      trigger: 'timer',
      direction: 'push',
    })
    assert.notEqual(manual[0]?.id, auto[0]?.id, '不同 triggerClass 不合并')
    assert.equal((await queue.list()).length, 2)
    const autoAgain = await enqueueSyncTask(queue, {
      groupId: 'group-a',
      providerId: 'provider-a',
      sections: ['settings'],
      trigger: 'timer',
      direction: 'push',
    })
    assert.equal(autoAgain[0]?.id, auto[0]?.id)
    assert.equal((await queue.list()).length, 2)

    const { engine } = stubEngine(async (request) => succeedResult(request.groupId))
    const report = await runPending(queue, engine, {
      maxTasks: 2,
      buildRequest: (task) => ({ ...buildRequest(task), trigger: 'timer' }),
    })
    assert.equal(report.claimed, 2)
    assert.equal(report.succeeded, 2, '两条不同意图任务都被消费并幂等完整落定')
    assert.ok((await queue.list()).every((task) => task.state === 'succeeded'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('b) runPending 一轮把任务消费掉：succeeded、队列不再有排队任务、每次 runSync 拿到对应分区', async () => {
  const { dir, queue } = await makeQueue()
  try {
    await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings', 'ui'] })
    const { engine, requests } = stubEngine(async (request) => succeedResult(request.groupId))

    const report = await runPending(queue, engine, { buildRequest })
    assert.deepEqual(report, { claimed: 2, succeeded: 2, failed: 0, retried: 0, stopped: 'idle' })
    assert.equal(requests.length, 2)
    assert.deepEqual(
      requests.map((request) => request.plan[0]?.sectionId).sort(),
      ['settings', 'ui'],
      '每次 runSync 的 plan 就是这条任务的分区',
    )

    const remaining = await queue.list({ state: 'queued' })
    assert.equal(remaining.length, 0, '队列被抽空')
    const done = await queue.list()
    assert.ok(done.every((task) => task.state === 'succeeded'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('c) 暂停的任务不被 claim；resume 后下一轮能跑到', async () => {
  const { dir, clock, queue } = await makeQueue()
  try {
    const created = await enqueueSyncTask(queue, {
      groupId: 'group-a',
      providerId: 'provider-a',
      sections: ['settings', 'ui'],
    })
    const paused = created.find((task) => sectionOfTask(task) === 'settings')
    assert.ok(paused !== undefined)
    await queue.setPaused(paused.id, true)

    const { engine, requests } = stubEngine(async (request) => succeedResult(request.groupId))
    const first = await runPending(queue, engine, { buildRequest })
    assert.equal(first.claimed, 1, '暂停的那条不参与本轮')
    assert.deepEqual(requests.map((request) => request.plan[0]?.sectionId), ['ui'])
    assert.equal((await queue.get(paused.id))?.state, 'queued', '暂停项仍在队列里等恢复')

    clock.now += 1_000
    await queue.setPaused(paused.id, false)
    const second = await runPending(queue, engine, { buildRequest })
    assert.equal(second.claimed, 1, '恢复后下一轮取到它')
    assert.equal((await queue.get(paused.id))?.state, 'succeeded')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('d) runSync 抛可重试错误 ⇒ 任务回到 queued + nextAttemptAt 在未来，不是 dead', async () => {
  const { dir, clock, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings'] })
    assert.ok(task !== undefined)
    const { engine } = stubEngine(async () => {
      throw new SyncTransportError('provider request failed: https://x —— Error: read ECONNRESET', {
        kind: 'network',
        retryable: true,
      })
    })

    const report = await runPending(queue, engine, { buildRequest })
    assert.deepEqual(report, { claimed: 1, succeeded: 0, failed: 0, retried: 1, stopped: 'idle' })

    const after = await queue.get(task.id)
    assert.equal(after?.state, 'queued', '可重试失败回队列等退避，不落 failed/dead')
    assert.equal(after?.error?.retryable, true)
    assert.ok(after?.nextAttemptAt !== undefined, '必须排下一次尝试时刻')
    assert.ok(Date.parse(after.nextAttemptAt) > clock.now, '下次尝试必须在未来')
    assert.equal(after?.attempts, 1)

    // 未到点不得被取到：下一轮 claim 直接空转。
    const early = await runPending(queue, engine, { buildRequest })
    assert.equal(early.claimed, 0, '退避窗口内不重试')

    // 到点后可再跑一次。
    clock.now = Date.parse(after.nextAttemptAt) + 1
    const retried = await runPending(queue, engine, { buildRequest })
    assert.equal(retried.claimed, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('e) 不可重试错误 ⇒ 任务落终态、不进重试预算', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings'] })
    assert.ok(task !== undefined)
    const { engine } = stubEngine(async () => {
      // 403 = 凭据/权限：换同一份输入重放没有意义（`classifyError` 判 auth）。
      throw new SyncTransportError('provider request failed: https://x —— HTTP 403', {
        kind: 'auth',
        retryable: false,
        status: 403,
      })
    })

    const report = await runPending(queue, engine, { buildRequest })
    assert.deepEqual(report, { claimed: 1, succeeded: 0, failed: 1, retried: 0, stopped: 'idle' })

    const after = await queue.get(task.id)
    // 队列语义：`retryable === false` ⇒ `failed`（终态）；`dead` 只留给「可重试但预算用尽」。
    assert.equal(after?.state, 'failed', '不可重试错误落 failed 终态，不再排期')
    assert.equal(after?.error?.retryable, false)
    assert.equal(after?.nextAttemptAt, undefined, '不排下一次')

    const again = await runPending(queue, engine, { buildRequest })
    assert.equal(again.claimed, 0, '终态任务不会被再次 claim')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('中止与上限：abort 后不再 claim 新任务；maxTasks 到顶即停', async () => {
  const { dir, queue } = await makeQueue()
  try {
    await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings', 'ui', 'mcp'] })
    const { engine } = stubEngine(async (request) => succeedResult(request.groupId))

    const limited = await runPending(queue, engine, { buildRequest, maxTasks: 2 })
    assert.deepEqual(limited, { claimed: 2, succeeded: 2, failed: 0, retried: 0, stopped: 'limit' })

    const controller = new AbortController()
    controller.abort()
    const aborted = await runPending(queue, engine, { buildRequest, signal: controller.signal })
    assert.deepEqual(aborted, { claimed: 0, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' })
    assert.equal((await queue.list({ state: 'queued' })).length, 1, '剩下的任务原样留在队列里')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/**
 * 回归（2026-12-12）：「在飞期间被取消」必须是一次干净收尾。
 *
 * 队列在取消时立刻把任务落成 `cancelled`，之后 runner 再 `complete` / `fail` 会按契约抛
 * `task-state`。修前那个异常整轮穿出去 —— 宿主 500、界面把「用户按了取消」显示成同步失败。
 */
test('取消在飞的任务：不抛错，也不把它记成成功或失败', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings'] })
    assert.ok(task !== undefined)
    const { engine } = stubEngine(async (request) => {
      // 模拟宿主侧 `cancelTask`：在这一条正跑的时候把它取消。
      await queue.cancel(task.id)
      return succeedResult(request.groupId)
    })

    const report = await runPending(queue, engine, { buildRequest })
    assert.deepEqual(report, { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'idle' })
    assert.equal((await queue.get(task.id))?.state, 'cancelled', '终态是 cancelled，不被后到的 complete 覆盖')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('取消在飞的任务：跑成失败也不抛错（fail 同样会撞 task-state）', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings'] })
    assert.ok(task !== undefined)
    const { engine } = stubEngine(async () => {
      await queue.cancel(task.id)
      throw new SyncTransportError('provider request failed', { kind: 'network', retryable: true })
    })

    const report = await runPending(queue, engine, { buildRequest })
    assert.deepEqual(report, { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'idle' })
    assert.equal((await queue.get(task.id))?.state, 'cancelled')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/**
 * 中止信号打进执行器后，本轮会以「执行途中抛错」的形式收尾。
 * 那不是失败：任务要落 `cancelled`，报告里 failed 必须是 0 —— 否则界面先弹「同步失败」、
 * 紧接着再弹「已取消」。
 */
test('中止在飞的任务：落 cancelled 而不是 failed，报告里 failed=0', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings'] })
    assert.ok(task !== undefined)
    const controller = new AbortController()
    const { engine } = stubEngine(async () => {
      controller.abort()
      throw new SyncTransportError('execution cancelled before settings/ui.json', {
        kind: 'timeout',
        retryable: false,
        code: 'provider-aborted',
      })
    })

    const report = await runPending(queue, engine, { buildRequest, signal: controller.signal })
    assert.deepEqual(report, { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' })
    assert.equal((await queue.get(task.id))?.state, 'cancelled')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('中止在飞的任务：中止被报成 verdict 失败时也落 cancelled（两种形状同一口径）', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { groupId: 'group-a', providerId: 'provider-a', sections: ['settings'] })
    assert.ok(task !== undefined)
    const controller = new AbortController()
    const { engine } = stubEngine(async (request) => {
      controller.abort()
      return {
        ...succeedResult(request.groupId),
        verdict: 'FAIL',
        outcomes: [{
          sectionId: 'settings',
          providerId: 'provider-a',
          status: 'failed',
          failure: { kind: 'provider-aborted', message: 'execution cancelled', retryable: false },
        }],
      } as SyncRunResult
    })

    const report = await runPending(queue, engine, { buildRequest, signal: controller.signal })
    assert.deepEqual(report, { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' })
    assert.equal((await queue.get(task.id))?.state, 'cancelled')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
