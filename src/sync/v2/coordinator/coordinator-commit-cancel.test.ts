/**
 * T4B · commit boundary 与真实 runtime 取消语义：
 * - commit 前取消（本地 active 信号）→ abort-signalled、任务 cancelled、不写 manifest、不推进 baseline；
 * - commit 后取消 → too-late、任务 succeeded、无 AbortSignal、不误记未执行；
 * - 提交失败 + commit 后取消 → too-late 不影响原错误路径，队列无残留 running / JSON 一致；
 * - 协调器 control.onEnterCommit 同步置位，cancel 与之互斥。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import { SyncTransportError } from '../../transport.ts'
import type {
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
  SyncTask,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { createSyncV2LockScope } from './lock-scope.ts'
import { createSyncV2RunCoordinator } from './run-coordinator.ts'
import type { SyncV2RunCoordinator, SyncV2RunCoordinatorOptions } from './run-coordinator.ts'
import type { SyncV2RuntimeIntent, SyncV2RuntimeRunOptions } from '../engine/runtime.ts'
import { enqueueSyncTask } from '../engine/runner.ts'
import type { RunPendingReport } from '../engine/runner.ts'
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import { writeManifestV2 } from '../model/manifest.ts'
import { createBaselineStore } from '../engine/baseline-store.ts'
import type { LocalSectionSource } from '../engine/executor.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { TASK_SNAPSHOT_FILE } from '../state/task-queue.ts'

const IDLE: RunPendingReport = { claimed: 0, succeeded: 0, failed: 0, retried: 0, stopped: 'idle' }
const HOST = {} as HostContext
const MANIFEST_KEY = 'manifest.json'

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
  return { port, ops, scope: createSyncV2LockScope(port) }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((resolveFn) => {
    resolve = resolveFn
  })
  return { promise, resolve }
}

test('commit boundary：commit 前取消 → abort-signalled/cancelled；onEnterCommit 后取消 → too-late/succeeded', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-commit-boundary-'))
  const lock = fakeLock()
  let coordinator: SyncV2RunCoordinator | undefined
  let activeId = ''
  let activeSignal: AbortSignal | undefined
  const signalOf = (): AbortSignal | undefined => activeSignal
  const taskStarted = deferred()
  const enterCommitGate = deferred()
  const commitEntered = deferred()
  const finishTask = deferred()
  let currentRun = 0
  const runtimeFactory: NonNullable<SyncV2RunCoordinatorOptions['runtimeFactory']> = async () => ({
    enqueue: async (intent: SyncV2RuntimeIntent): Promise<SyncTask[]> => {
      return await enqueueSyncTask(coordinator!.queue, {
        groupId: 'default',
        providerId: 'p1',
        sections: intent.sections,
        ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }),
        ...(intent.direction === undefined ? {} : { direction: intent.direction }),
      })
    },
    async runOnce(options: SyncV2RuntimeRunOptions = {}): Promise<RunPendingReport> {
      const task = await coordinator!.queue.claim()
      if (task === null) return IDLE
      currentRun += 1
      activeId = task.id
      activeSignal = options.control?.onTaskActive(task)
      taskStarted.resolve()
      if (currentRun === 2) {
        await enterCommitGate.promise
        options.control?.onEnterCommit()
        commitEntered.resolve()
      }
      await finishTask.promise
      options.control?.onTaskInactive(task.id)
      if (activeSignal?.aborted === true) {
        await coordinator!.queue.cancel(task.id)
        return { claimed: 1, succeeded: 0, failed: 0, retried: 0, stopped: 'aborted' }
      }
      await coordinator!.queue.complete(task.id)
      return { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }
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
  try {
    // 第一轮：commit 前取消。
    const [first] = await coordinator.enqueue({ sections: ['settings'], trigger: 'manual' })
    assert.ok(first !== undefined)
    const firstRun = coordinator.runOnce()
    await taskStarted.promise
    const beforeDecision = await coordinator.requestCancel(activeId)
    assert.deepEqual(beforeDecision, { kind: 'abort-signalled', taskId: activeId })
    assert.equal(activeSignal?.aborted, true)
    finishTask.resolve()
    const firstOutcome = await firstRun
    assert.equal(firstOutcome.kind, 'ran')
    assert.equal((await coordinator.queue.peek(first.id))?.state, 'cancelled')

    // 第二轮：onEnterCommit 同步置位后取消 → too-late；任务完成 succeeded。
    activeSignal = undefined
    const startedAgain = deferred()
    // 重新挂起第二轮等待点：用当前 taskStarted 已经 resolve，改为轮询 activeId 变化。
    const secondStarted = (async () => {
      for (let i = 0; i < 200 && activeId === first.id; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      startedAgain.resolve()
    })()
    const [second] = await coordinator.enqueue({ sections: ['skills'], trigger: 'manual' })
    assert.ok(second !== undefined)
    const secondRun = coordinator.runOnce()
    await secondStarted
    assert.notEqual(activeId, first.id)
    enterCommitGate.resolve()
    await commitEntered.promise
    const lateDecision = await coordinator.requestCancel(activeId)
    assert.deepEqual(lateDecision, { kind: 'too-late', taskId: activeId, phase: 'committing' })
    assert.equal(signalOf()?.aborted, false, 'commit boundary 后不得再发 AbortSignal')
    finishTask.resolve()
    const secondOutcome = await secondRun
    assert.equal(secondOutcome.kind, 'ran')
    assert.equal((await coordinator.queue.peek(second.id))?.state, 'succeeded')
    assert.equal((await coordinator.queue.peek(second.id))?.cancelRequestedAt, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/* ---------------------------------------------- 真实 runtime 提交边界测试夹具 */

const BODY = new TextEncoder().encode('{"a":1}')
const BODY_HASH = hashBytes(BODY)

function localSource(): LocalSectionSource {
  const entry: ObjectEntry = { path: 'settings/a.json', hash: BODY_HASH, size: BODY.byteLength, kind: 'file' }
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-a',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: { [entry.path]: entry },
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
  return {
    async scan(_section: SectionId) {
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          if (path !== entry.path) throw new Error(`unexpected path ${path}`)
          return BODY
        },
      }
    },
  }
}

function emptyRemoteManifest(): ManifestV2 {
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-default',
    providerId: 'provider-a',
    deviceId: 'device-remote',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: {},
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
}

interface HookProvider extends SyncProvider {
  readonly seed: (key: string, body: Uint8Array) => void
  readonly peek: (key: string) => Uint8Array | undefined
  readonly writesOf: (key: string) => number
  readonly listDetailed: (prefix: string) => Promise<ObjectListOutcome>
}

function fakeProvider(onWrite: (key: string) => Promise<void>): HookProvider {
  const store = new Map<string, Uint8Array>()
  const writes = new Map<string, number>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    seed(key, body) {
      store.set(key, body)
    },
    peek(key) {
      return store.get(key)
    },
    writesOf(key) {
      return writes.get(key) ?? 0
    },
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key })) }
    },
    async list(): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref): Promise<Uint8Array> {
      const bytes = store.get(ref.key)
      if (bytes === undefined) throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      return bytes
    },
    async write(key, body): Promise<RemoteObjectRef> {
      await onWrite(key)
      writes.set(key, (writes.get(key) ?? 0) + 1)
      store.set(key, body)
      return { key }
    },
    async remove(key): Promise<void> {
      store.delete(key)
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

function observerOf(manifest: ManifestV2): CapabilityAwareObserver {
  return {
    capabilities: () => ['list', 'read'],
    observe: async () => ({ status: 'ok', manifest }),
  }
}

test('真实 runtime：active 任务在对象前进取消 → abort-signalled、任务 cancelled、不写 manifest、不推进 baseline', async () => {
  let coordinatorRef: SyncV2RunCoordinator | undefined
  let taskId = ''
  const decisions: unknown[] = []
  let sent = false
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-real-precommit-'))
  const observed = emptyRemoteManifest()
  const provider = fakeProvider(async (key) => {
    if (key !== MANIFEST_KEY && !sent) {
      sent = true
      const decision = await coordinatorRef!.requestCancel(taskId)
      decisions.push(decision)
    }
  })
  provider.seed(MANIFEST_KEY, writeManifestV2(observed))
  const lock = fakeLock()
  const { makeSyncV2Runtime } = await import('../engine/runtime.ts')
  const coordinator = createSyncV2RunCoordinator({
    syncDir: dir,
    adapters: [],
    host: HOST,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => observerOf(observed),
    local: localSource(),
    lockScope: lock.scope,
    taskCancelPollMs: 10,
    runtimeFactory: async (runtimeOptions) => await makeSyncV2Runtime(runtimeOptions),
  })
  coordinatorRef = coordinator
  try {
    const [task] = await coordinator.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    assert.ok(task !== undefined)
    taskId = task.id
    const outcome = await coordinator.runOnce({ trigger: 'manual' })
    assert.deepEqual(decisions, [{ kind: 'abort-signalled', taskId }])
    assert.equal(outcome.kind, 'ran')
    if (outcome.kind === 'ran') assert.equal(outcome.report.stopped, 'aborted')
    assert.equal((await coordinator.queue.peek(taskId))?.state, 'cancelled')
    assert.equal(provider.writesOf(MANIFEST_KEY), 0, 'commit 前取消绝不能写远端 manifest')
    assert.deepEqual(provider.peek(MANIFEST_KEY), writeManifestV2(observed))
    assert.equal(await createBaselineStore({ syncDir: dir }).read('default'), null, '取消前不推进 baseline')
    assert.equal((await coordinator.queue.list({ state: 'running' })).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('真实 runtime：进入 commit 后取消 → too-late，manifest 与 baseline 完成，任务 succeeded、无残留 running', async () => {
  let coordinatorRef: SyncV2RunCoordinator | undefined
  let taskId = ''
  const decisions: unknown[] = []
  let sent = false
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-real-postcommit-'))
  const observed = emptyRemoteManifest()
  const provider = fakeProvider(async (key) => {
    if (key === MANIFEST_KEY && !sent) {
      sent = true
      const decision = await coordinatorRef!.requestCancel(taskId)
      decisions.push(decision)
    }
  })
  provider.seed(MANIFEST_KEY, writeManifestV2(observed))
  const lock = fakeLock()
  const { makeSyncV2Runtime } = await import('../engine/runtime.ts')
  const coordinator = createSyncV2RunCoordinator({
    syncDir: dir,
    adapters: [],
    host: HOST,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => observerOf(observed),
    local: localSource(),
    lockScope: lock.scope,
    taskCancelPollMs: 10,
    runtimeFactory: async (runtimeOptions) => await makeSyncV2Runtime(runtimeOptions),
  })
  coordinatorRef = coordinator
  try {
    const [task] = await coordinator.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    assert.ok(task !== undefined)
    taskId = task.id
    const outcome = await coordinator.runOnce({ trigger: 'manual' })
    assert.deepEqual(decisions, [{ kind: 'too-late', taskId, phase: 'committing' }])
    assert.equal(outcome.kind, 'ran')
    if (outcome.kind === 'ran') assert.equal(outcome.report.succeeded, 1)
    assert.equal((await coordinator.queue.peek(taskId))?.state, 'succeeded')
    assert.equal(provider.writesOf(MANIFEST_KEY), 1, 'commit 块必须完成 manifest 写入')
    assert.notDeepEqual(provider.peek(MANIFEST_KEY), writeManifestV2(observed))
    assert.notEqual(await createBaselineStore({ syncDir: dir }).read('default'), null, '提交成功后写 baseline')
    assert.equal((await coordinator.queue.list({ state: 'running' })).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('提交失败 + commit 后取消：原错误保留、任务落非 running、队列 JSON 与内存一致无损坏', async () => {
  let coordinatorRef: SyncV2RunCoordinator | undefined
  let taskId = ''
  const decisions: unknown[] = []
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-real-commit-fail-'))
  const observed = emptyRemoteManifest()
  const provider = fakeProvider(async (key) => {
    if (key === MANIFEST_KEY) {
      decisions.push(await coordinatorRef!.requestCancel(taskId))
      throw new SyncTransportError('push failed', { kind: 'network', retryable: true, code: 'push-failed' })
    }
  })
  provider.seed(MANIFEST_KEY, writeManifestV2(observed))
  const lock = fakeLock()
  const { makeSyncV2Runtime } = await import('../engine/runtime.ts')
  const coordinator = createSyncV2RunCoordinator({
    syncDir: dir,
    adapters: [],
    host: HOST,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => observerOf(observed),
    local: localSource(),
    lockScope: lock.scope,
    taskCancelPollMs: 10,
    runtimeFactory: async (runtimeOptions) => await makeSyncV2Runtime(runtimeOptions),
  })
  coordinatorRef = coordinator
  try {
    const [task] = await coordinator.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    assert.ok(task !== undefined)
    taskId = task.id
    await assert.rejects(() => coordinator.runOnce({ trigger: 'manual' }), /push failed/)
    assert.deepEqual(decisions, [{ kind: 'too-late', taskId, phase: 'committing' }])
    const finalTask = await coordinator.queue.peek(taskId)
    if (finalTask === null) throw new Error('task must exist after commit failure')
    assert.notEqual(finalTask.state, 'running')
    assert.notEqual(finalTask.state, 'succeeded')
    assert.equal((await coordinator.queue.list({ state: 'running' })).length, 0)
    assert.deepEqual(provider.peek(MANIFEST_KEY), writeManifestV2(observed), '提交失败不得留下被覆盖的 manifest')
    assert.equal(await createBaselineStore({ syncDir: dir }).read('default'), null)
    const snapshot = JSON.parse(await readFile(join(dir, 'v2', TASK_SNAPSHOT_FILE), 'utf8')) as {
      tasks: Array<{ id: string; state: string }>
    }
    const diskTask = snapshot.tasks.find((row) => row.id === taskId)
    assert.equal(diskTask?.state, finalTask.state, '队列快照与队列对外状态一致，无损坏')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
