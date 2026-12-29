/**
 * T5 / S-14：意图级幂等键与合并规则（REPRO-3 转正）。
 *
 * - 键：`sync:group:provider:section:triggerClass:direction`；
 * - running 不被二次 enqueue 修改（payload/attempts/state 字节不变）；
 * - 同键 queued 可调度 ⇒ 合并；不同键永不合并；
 * - auto 不吞 paused/backoff；manual 清 barrier 且不被吞。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { PersistentTaskQueue, TASK_JOURNAL_FILE } from '../state/task-queue.ts'
import { enqueueSyncTask } from './runner.ts'

const BASE_MS = Date.parse('2026-12-04T10:00:00.000Z')

async function makeQueue() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-enqueue-'))
  const clock = { now: BASE_MS }
  const open = () => new PersistentTaskQueue({ dir, now: () => clock.now, random: () => 0.5 })
  const queue = open()
  const journalLines = async (): Promise<number> => {
    const text = await readFile(join(dir, TASK_JOURNAL_FILE), 'utf8').catch(() => '')
    return text.split('\n').filter((line) => line !== '').length
  }
  return { dir, clock, queue, open, journalLines }
}

const intent = {
  groupId: 'group-a',
  providerId: 'provider-a',
  sections: ['settings'] as const,
  trigger: 'manual' as const,
  direction: 'push' as const,
  priority: 1 as const,
}

test('意图键：包含 triggerClass 与 direction；不同触发档/方向的任务互不合并', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const auto = await enqueueSyncTask(queue, { ...intent, trigger: 'timer', priority: 1 })
    const autoTimer = await enqueueSyncTask(queue, { ...intent, trigger: 'timer', priority: 1 })
    const manual = await enqueueSyncTask(queue, { ...intent, trigger: 'manual', priority: 1 })
    const pull = await enqueueSyncTask(queue, { ...intent, trigger: 'timer', direction: 'pull', priority: 1 })
    assert.equal(auto[0]?.id, autoTimer[0]?.id, '同触发档同方向同键：合并为一条')
    assert.notEqual(auto[0]?.id, manual[0]?.id, 'auto 与 manual 不同意图键，不合并')
    assert.notEqual(auto[0]?.id, pull[0]?.id, '方向不同也是不同意图键')
    assert.equal(auto[0]?.idempotencyKey, 'sync:group-a:provider-a:settings:auto:push')
    assert.equal(manual[0]?.idempotencyKey, 'sync:group-a:provider-a:settings:manual:push')
    assert.equal(pull[0]?.idempotencyKey, 'sync:group-a:provider-a:settings:auto:pull')
    assert.equal((await queue.list()).length, 3)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('同键 queued 可调度：合并 priority=min / payload 取新，只留一条任务', async () => {
  const { dir, queue, journalLines } = await makeQueue()
  try {
    const first = await enqueueSyncTask(queue, { ...intent, priority: 2 })
    const before = await journalLines()
    const merged = await enqueueSyncTask(queue, { ...intent, priority: 0 })
    assert.equal(merged[0]?.id, first[0]?.id)
    assert.equal((await queue.list()).length, 1, '同键只留一条')
    assert.equal(merged[0]?.priority, 0, 'priority=min')
    assert.equal((await journalLines()), before + 1, '真实合并写一条 merge 账本')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('running 任务不被二次 enqueue 修改 payload/attempts/state，也不写账本（REPRO-3）', async () => {
  const { dir, queue, journalLines } = await makeQueue()
  try {
    const created = await enqueueSyncTask(queue, intent)
    const task = created[0]!
    const claimed = await queue.claim()
    assert.equal(claimed?.id, task.id)
    assert.equal(claimed?.attempts, 1)
    assert.equal(claimed?.state, 'running')
    const before = await journalLines()
    const rawBefore = JSON.stringify(await queue.peek(task.id))

    const again = await enqueueSyncTask(queue, intent)
    assert.equal(again[0]?.id, task.id, 'running 同键返回同一任务')
    assert.equal(await journalLines(), before, 'running 合并零账本写入')
    assert.equal(JSON.stringify(await queue.peek(task.id)), rawBefore, 'payload/attempts/state 字节不变')
    assert.equal((await queue.peek(task.id))?.state, 'running')
    assert.equal((await queue.peek(task.id))?.attempts, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('auto 不吞 paused：已暂停的 auto 任务保持暂停、同键 auto 入队不改标记也不新建', async () => {
  const { dir, queue, journalLines } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { ...intent, trigger: 'timer' })
    assert.ok(task !== undefined)
    await queue.setPaused(task.id, true)
    const before = await journalLines()
    const paused = await queue.peek(task.id)
    const again = await enqueueSyncTask(queue, { ...intent, trigger: 'timer' })
    assert.equal(again[0]?.id, task.id)
    assert.equal(await journalLines(), before, 'auto 不合并、不写账本')
    assert.equal((await queue.peek(task.id))?.pausedAt, paused?.pausedAt, 'pausedAt 不变')
    assert.equal((await queue.list()).length, 1, '不新建第二条')
    assert.equal(await queue.claim(), null, '暂停的 auto 任务仍不可 claim')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('auto 不吞 backoff：未到期的 auto 任务保持 nextAttemptAt 不变，不写账本', async () => {
  const { dir, queue, journalLines } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, { ...intent, trigger: 'timer' })
    assert.ok(task !== undefined)
    await queue.claim()
    await queue.fail(task.id, { kind: 'transport', message: 'boom', retryable: true })
    const failed = await queue.peek(task.id)
    assert.equal(failed?.state, 'queued')
    assert.ok(failed?.nextAttemptAt !== undefined)
    const before = await journalLines()

    const again = await enqueueSyncTask(queue, { ...intent, trigger: 'timer' })
    assert.equal(again[0]?.id, task.id)
    assert.equal(await journalLines(), before, 'auto 入队面对 backoff 不写合并账本')
    assert.equal((await queue.peek(task.id))?.nextAttemptAt, failed?.nextAttemptAt, 'nextAttemptAt 不变')
    assert.equal(await queue.claim(), null, '未到期仍不可 claim')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('REPRO-3：自动任务被暂停/退避时，手动意图不被吞掉且立即可调度', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [auto] = await enqueueSyncTask(queue, { ...intent, trigger: 'timer' })
    assert.ok(auto !== undefined)
    await queue.setPaused(auto.id, true)

    const manual = await enqueueSyncTask(queue, { ...intent, trigger: 'manual', priority: 0 })
    assert.equal(manual.length, 1)
    assert.notEqual(manual[0]?.id, auto.id, '手动意图是不同键的新任务')
    assert.equal(manual[0]?.state, 'queued')
    assert.equal(manual[0]?.idempotencyKey, 'sync:group-a:provider-a:settings:manual:push')
    assert.equal((await queue.peek(auto.id))?.pausedAt !== undefined, true, '自动任务仍保持暂停')

    const claimed = await queue.claim()
    assert.equal(claimed?.id, manual[0]?.id, '手动任务可立即被取出执行（不被 auto 的暂停吞掉）')
    assert.equal((await queue.list()).length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('manual 清 barrier：同键 manual 任务被暂停后再次手动入队 ⇒ 清除 pausedAt 并合并', async () => {
  const { dir, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, intent)
    assert.ok(task !== undefined)
    await queue.setPaused(task.id, true)
    const again = await enqueueSyncTask(queue, { ...intent, priority: 0 })
    assert.equal(again[0]?.id, task.id, '同键合并回原任务')
    assert.equal((await queue.peek(task.id))?.pausedAt, undefined, 'manual 清除 pausedAt')
    assert.equal(again[0]?.priority, 0)
    assert.equal((await queue.list()).length, 1)
    const claimed = await queue.claim()
    assert.equal(claimed?.id, task.id, '清 barrier 后可立即调度')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('manual 清 backoff 且保留 attempts 防止失败循环', async () => {
  const { dir, clock, queue } = await makeQueue()
  try {
    const [task] = await enqueueSyncTask(queue, intent)
    assert.ok(task !== undefined)
    await queue.claim()
    await queue.fail(task.id, { kind: 'transport', message: 'boom', retryable: true })
    assert.equal((await queue.peek(task.id))?.attempts, 1)
    assert.ok((await queue.peek(task.id))?.nextAttemptAt !== undefined)

    const again = await enqueueSyncTask(queue, { ...intent, trigger: 'manual' })
    assert.equal(again[0]?.id, task.id)
    assert.equal(again[0]?.nextAttemptAt, undefined, 'manual 清除 nextAttemptAt')
    assert.equal(again[0]?.attempts, 1, 'attempts 保留，防止手动重入造成失败循环')
    const claimed = await queue.claim()
    assert.equal(claimed?.id, task.id)
    assert.equal(claimed?.attempts, 2, '再次 claim 才递增 attempts')
    void clock
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('队列一致性：操作后磁盘快照与内存队列一致（新实例重读相同）', async () => {
  const { dir, queue, open } = await makeQueue()
  try {
    await enqueueSyncTask(queue, intent)
    await enqueueSyncTask(queue, { ...intent, trigger: 'timer', direction: 'bidirectional' })
    const before = await queue.list()
    const reopened = open()
    const after = await reopened.list()
    assert.deepEqual(after, before, '队列 JSON 与磁盘一致')
    assert.equal((await queue.list()).length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
