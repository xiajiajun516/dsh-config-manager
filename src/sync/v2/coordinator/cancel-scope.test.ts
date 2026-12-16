/**
 * T4B · 取消范围矩阵（S-13 / REPRO-2）：
 * - cancel 不存在任务 → not-found，不 abort 当前 active、不写队列，当前轮最终成功；
 * - cancel queued / paused → 只改该任务状态，不影响 active 轮；
 * - cancel active → 仅该任务收到专属 AbortSignal，其他 queued 任务保持原样；
 * - 控制动作只经 queue lock，不取 GLOBAL。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { HostContext } from '../../../core/types.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import type { SyncTask } from '../contracts.ts'
import { createSyncV2LockScope } from './lock-scope.ts'
import { createSyncV2RunCoordinator } from './run-coordinator.ts'
import type { SyncV2RunCoordinator, SyncV2RunCoordinatorOptions } from './run-coordinator.ts'
import { enqueueSyncTask } from '../engine/runner.ts'
import type { RunPendingReport } from '../engine/runner.ts'
import type { SyncV2RuntimeRunOptions } from '../engine/runtime.ts'
import { TASK_JOURNAL_FILE } from '../state/task-queue.ts'

const IDLE: RunPendingReport = { claimed: 0, succeeded: 0, failed: 0, retried: 0, stopped: 'idle' }
const HOST = {} as HostContext

function fakeLock() {
  let active: MutationLockToken | null = null
  let seq = 0
  const ops: string[] = []
  const tokens = new Set<MutationLockToken>()
  const port: MutationLockPort = {
    async acquire(opts) {
      if (active !== null) return { state: 'LOCKED', token: null }
      seq += 1
      const token: MutationLockToken = {
        tokenId: `tok-${seq}`,
        managerId: 'test-manager',
        instanceId: 'test-instance',
        acquiredAt: Date.now(),
      }
      active = token
      tokens.add(token)
      ops.push(opts.op)
      return { state: 'ACQUIRED', token }
    },
    async release(token) {
      tokens.delete(token)
      if (active === token) active = null
    },
    validate(value): value is MutationLockToken {
      return tokens.has(value as MutationLockToken) && active === value
    },
  }
  return { port, ops, scope: createSyncV2LockScope(port), held: () => active !== null }
}

async function makeCoordinator(
  runOnce: (ctx: {
    readonly queue: SyncV2RunCoordinator['queue']
    readonly coordinator: SyncV2RunCoordinator
    readonly options: SyncV2RuntimeRunOptions
  }) => Promise<RunPendingReport>,
): Promise<{
  readonly coordinator: SyncV2RunCoordinator
  readonly dir: string
  readonly lock: ReturnType<typeof fakeLock>
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-cancel-scope-'))
  const lock = fakeLock()
  let coordinator: SyncV2RunCoordinator | undefined
  const runtimeFactory: NonNullable<SyncV2RunCoordinatorOptions['runtimeFactory']> = async () => ({
    async enqueue(intent): Promise<SyncTask[]> {
      return await enqueueSyncTask(coordinator!.queue, {
        groupId: 'default',
        providerId: 'p1',
        sections: intent.sections,
        ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }),
        ...(intent.direction === undefined ? {} : { direction: intent.direction }),
        ...(intent.priority === undefined ? {} : { priority: intent.priority }),
      })
    },
    async runOnce(options = {}): Promise<RunPendingReport> {
      return await runOnce({ queue: coordinator!.queue, coordinator: coordinator!, options })
    },
  })
  coordinator = createSyncV2RunCoordinator({
    syncDir: dir,
    adapters: [],
    host: HOST,
    credentials: { resolve: async () => undefined },
    lockScope: lock.scope,
    runtimeFactory,
  })
  return {
    coordinator,
    dir,
    lock,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true })
    },
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((resolveFn) => {
    resolve = resolveFn
  })
  return { promise, resolve }
}

test('REPRO-2：cancel 不存在任务 → not-found，不 abort 当前 active、不写队列，当前轮最终成功', async () => {
  const activeStarted = deferred()
  const finishActive = deferred()
  let activeSignal: AbortSignal | undefined
  let activeId = ''
  const made = await makeCoordinator(async ({ queue, options }) => {
    const task = await queue.claim()
    if (task === null) return IDLE
    activeId = task.id
    activeSignal = options.control?.onTaskActive(task)
    activeStarted.resolve()
    await finishActive.promise
    options.control?.onTaskInactive(task.id)
    if (activeSignal?.aborted === true) {
      await queue.cancel(task.id)
      return { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' }
    }
    await queue.complete(task.id)
    return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
  })
  try {
    await made.coordinator.enqueue({ sections: ['settings'], trigger: 'manual' })
    const running = made.coordinator.runOnce()
    await activeStarted.promise
    const before = await readFile(join(made.dir, 'v2', TASK_JOURNAL_FILE), 'utf8')

    const decision = await made.coordinator.requestCancel('does-not-exist')
    assert.deepEqual(decision, { kind: 'not-found', taskId: 'does-not-exist' })
    assert.equal(activeSignal?.aborted, false, '不存在的 id 绝不能 abort 当前 active 任务')
    assert.equal((await made.coordinator.queue.peek(activeId))?.state, 'running')
    assert.equal(await readFile(join(made.dir, 'v2', TASK_JOURNAL_FILE), 'utf8'), before, 'not-found 不得写队列')

    finishActive.resolve()
    const outcome = await running
    assert.equal(outcome.kind, 'ran')
    if (outcome.kind === 'ran') {
      assert.equal(outcome.report.succeeded, 1)
      assert.equal(outcome.report.failed, 0)
    }
    assert.equal((await made.coordinator.queue.peek(activeId))?.state, 'succeeded', '当前轮最终必须成功')
  } finally {
    await made.cleanup()
  }
})

test('cancel queued / paused：只改该任务状态，不影响另一 active 任务', async () => {
  const activeStarted = deferred()
  const finishActive = deferred()
  let activeSignal: AbortSignal | undefined
  let activeId = ''
  const made = await makeCoordinator(async ({ queue, options }) => {
    const task = await queue.claim()
    if (task === null) return IDLE
    activeId = task.id
    activeSignal = options.control?.onTaskActive(task)
    activeStarted.resolve()
    await finishActive.promise
    options.control?.onTaskInactive(task.id)
    await queue.complete(task.id)
    return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
  })
  try {
    const [active] = await made.coordinator.enqueue({ sections: ['settings'], trigger: 'manual', priority: 0 })
    const [queued] = await made.coordinator.enqueue({ sections: ['skills'], trigger: 'manual', priority: 1 })
    const [paused] = await made.coordinator.enqueue({ sections: ['ui'], trigger: 'manual', priority: 1 })
    assert.ok(active !== undefined && queued !== undefined && paused !== undefined)
    assert.equal((await made.coordinator.setPaused(paused.id, true)).kind, 'ok')

    const running = made.coordinator.runOnce()
    await activeStarted.promise
    assert.equal(activeId, active.id)
    const globalOpsBeforeControl = made.lock.ops.length
    const queuedDecision = await made.coordinator.requestCancel(queued.id)
    assert.deepEqual(queuedDecision, { kind: 'cancel-recorded', taskId: queued.id, state: 'cancelled' })
    const pausedDecision = await made.coordinator.requestCancel(paused.id)
    assert.deepEqual(pausedDecision, { kind: 'cancel-recorded', taskId: paused.id, state: 'cancelled' })
    assert.equal(activeSignal?.aborted, false, '取消别的 queued/paused 任务绝不能影响 active 轮')
    assert.equal((await made.coordinator.queue.peek(queued.id))?.state, 'cancelled')
    assert.equal((await made.coordinator.queue.peek(paused.id))?.state, 'cancelled')
    assert.equal((await made.coordinator.queue.peek(active.id))?.state, 'running')
    assert.equal(made.lock.ops.length, globalOpsBeforeControl, '控制动作只经 queue lock，不得取 GLOBAL')

    finishActive.resolve()
    const outcome = await running
    assert.equal(outcome.kind, 'ran')
    assert.equal((await made.coordinator.queue.peek(active.id))?.state, 'succeeded')
    assert.equal(made.lock.ops.filter((op) => op.startsWith('sync-v2-conflict') || op === 'sync-v2-run').length, 1)
    assert.deepEqual(made.lock.ops.filter((op) => op === 'sync-v2-run'), ['sync-v2-run'], '控制动作不得再次取 GLOBAL')
  } finally {
    await made.cleanup()
  }
})

test('cancel active：只中止当前 active 任务；不相关 queued 任务保持 queued 并可被下一轮成功消费', async () => {
  const activeStarted = deferred()
  const finishActive = deferred()
  let activeSignal: AbortSignal | undefined
  let activeId = ''
  const made = await makeCoordinator(async ({ queue, options }) => {
    const task = await queue.claim()
    if (task === null) return IDLE
    activeId = task.id
    activeSignal = options.control?.onTaskActive(task)
    activeStarted.resolve()
    await finishActive.promise
    options.control?.onTaskInactive(task.id)
    if (activeSignal?.aborted === true) {
      await queue.cancel(task.id)
      return { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' }
    }
    await queue.complete(task.id)
    return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
  })
  try {
    const [active] = await made.coordinator.enqueue({ sections: ['settings'], trigger: 'manual', priority: 0 })
    const [other] = await made.coordinator.enqueue({ sections: ['skills'], trigger: 'manual', priority: 1 })
    assert.ok(active !== undefined && other !== undefined)
    const firstRun = made.coordinator.runOnce()
    await activeStarted.promise
    assert.equal(activeId, active.id)

    const decision = await made.coordinator.requestCancel(active.id)
    assert.deepEqual(decision, { kind: 'abort-signalled', taskId: active.id })
    assert.equal(activeSignal?.aborted, true, '只向当前 active 任务发出明确的 AbortSignal')
    assert.equal((await made.coordinator.queue.peek(other.id))?.state, 'queued', '不相关任务不得被改成 cancelled')

    finishActive.resolve()
    const firstOutcome = await firstRun
    assert.equal(firstOutcome.kind, 'ran')
    if (firstOutcome.kind === 'ran') assert.equal(firstOutcome.report.stopped, 'aborted')
    assert.equal((await made.coordinator.queue.peek(active.id))?.state, 'cancelled')
    assert.equal((await made.coordinator.queue.peek(other.id))?.state, 'queued')

    const secondRun = await made.coordinator.runOnce()
    assert.equal(secondRun.kind, 'ran')
    if (secondRun.kind === 'ran') assert.equal(secondRun.report.succeeded, 1)
    assert.equal((await made.coordinator.queue.peek(other.id))?.state, 'succeeded')
  } finally {
    await made.cleanup()
  }
})

test('pause/resume：仅 queued 可改；running 回 invalid-state（不改状态、不 abort）', async () => {
  const activeStarted = deferred()
  const finishActive = deferred()
  let activeSignal: AbortSignal | undefined
  let activeId = ''
  const made = await makeCoordinator(async ({ queue, options }) => {
    const task = await queue.claim()
    if (task === null) return IDLE
    activeId = task.id
    activeSignal = options.control?.onTaskActive(task)
    activeStarted.resolve()
    await finishActive.promise
    options.control?.onTaskInactive(task.id)
    await queue.complete(task.id)
    return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
  })
  try {
    const [active] = await made.coordinator.enqueue({ sections: ['settings'], trigger: 'manual', priority: 0 })
    assert.ok(active !== undefined)
    const running = made.coordinator.runOnce()
    await activeStarted.promise
    assert.equal(activeId, active.id)
    const result = await made.coordinator.setPaused(active.id, true)
    assert.deepEqual(result, { kind: 'invalid-state', taskId: active.id, state: 'running' })
    assert.equal(activeSignal?.aborted, false)
    finishActive.resolve()
    await running
    assert.equal((await made.coordinator.queue.peek(active.id))?.state, 'succeeded')
  } finally {
    await made.cleanup()
  }
})
