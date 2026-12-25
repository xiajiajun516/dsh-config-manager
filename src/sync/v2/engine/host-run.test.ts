/**
 * 宿主运行入口（D3 接线）的三条判据。
 *
 * 这一层只做三件事：**惰性单例**、**并发防重**、**错误如实透传**。三条各一条用例，
 * 都用注入的假运行时，不起网络、不读写真配置。
 *
 * 为什么「并发只跑一轮」是要钉的判据：一轮会真读写用户配置，两轮并发跑同一分区时，
 * 后到那轮的条件写断言基于同一份旧观测 ⇒ 必然写出「基于过期前提」的结果。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import type { HostContext } from '../../../core/types.ts'
import type { SyncTask } from '../contracts.ts'
import { SyncTransportError } from '../../transport.ts'
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import type { SyncV2LockScope } from '../repair-contracts.ts'
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts'
import { getSyncV2Queue } from './queue-registry.ts'
import { createSyncV2RunHost } from './host-run.ts'
import { resolveHostProviderSpec } from './host-diff.ts'
import { AutoSyncScheduler } from '../../autosync-scheduler.ts'
import type { SyncV2RunRuntime } from './host-run.ts'
import type { SyncV2RuntimeIntent } from './runtime.ts'
import type { RunPendingReport } from './runner.ts'
import { currentSyncChannel } from '../../sync-config.ts'

/**
 * 注入假运行时时用不到宿主上下文（真实现里由 `makeAdapterSectionSource` 消费），
 * 但不能留空：`SyncV2RuntimeOptions.host` 是必填 —— 用一个空壳而不是 `as any`。
 */
const STUB_HOST = {} as HostContext

const REPORT: RunPendingReport = { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' }

/** 只实现本层用到的两个方法的假运行时。 */
function fakeRuntime(over: Partial<SyncV2RunRuntime> = {}): SyncV2RunRuntime {
  return {
    async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
      return intent.sections.map((sectionId, index) => ({ id: `task-${index}-${sectionId}` }) as SyncTask)
    },
    async runOnce(): Promise<RunPendingReport> {
      return REPORT
    },
    ...over,
  }
}

function testLock() {
  let active: MutationLockToken | null = null
  let busy = false
  let seq = 0
  let acquires = 0
  let releases = 0
  const tokens = new Set<MutationLockToken>()
  const ops: string[] = []
  const port: MutationLockPort & { readonly isHolding: boolean } = {
    get isHolding() {
      return active !== null
    },
    async acquire(opts) {
      acquires += 1
      if (busy || active !== null) return { state: 'LOCKED', token: null }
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
      releases += 1
      tokens.delete(token)
      if (active === token) active = null
    },
    validate(value): value is MutationLockToken {
      return tokens.has(value as MutationLockToken) && active === value
    },
  }
  return {
    port,
    ops,
    scope: createSyncV2LockScope(port),
    held: () => active !== null,
    counts: () => ({ acquires, releases }),
    setBusy: (value: boolean) => {
      busy = value
    },
  }
}

function baseOptions(syncDir: string) {
  const lock = testLock()
  return {
    syncDir,
    adapters: [],
    host: STUB_HOST,
    credentials: { resolve: async () => undefined },
    lockScope: lock.scope,
  }
}

test('惰性：多次 enqueue / runOnce 只建一次运行时；空分区在建模之前就被拒', async () => {
  let builds = 0
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-lazy-unused')),
    runtimeFactory: async () => {
      builds += 1
      return fakeRuntime()
    },
  })

  // 空分区：必须在**建模之前**拒绝（否则会先读配置、再白建一个运行时）。
  await assert.rejects(() => host.enqueue({ sections: [] }), (error: unknown) => {
    assert.ok(error instanceof SyncTransportError)
    assert.equal(error.code, 'sections-required')
    return true
  })
  assert.equal(builds, 0, '参数不合法时不得建运行时')

  const first = await host.enqueue({ sections: ['settings'] })
  const second = await host.enqueue({ sections: ['skills'] })
  const outcome = await host.runOnce()

  assert.equal(builds, 1, '运行时只建一次')
  assert.deepEqual(first.map((task) => task.id), ['task-0-settings'])
  assert.deepEqual(second.map((task) => task.id), ['task-0-skills'])
  assert.deepEqual(outcome, { kind: 'ran', report: REPORT })
})

test('并发：同一时刻只跑一轮，第二次回 busy（不排队、不并跑）', async () => {
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let entered: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  let runs = 0

  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-busy-unused')),
    runtimeFactory: async () =>
      fakeRuntime({
        async runOnce(): Promise<RunPendingReport> {
          runs += 1
          entered?.()
          await gate
          return REPORT
        },
      }),
  })

  const firstRun = host.runOnce()
  await started
  assert.equal(host.isRunning(), true, '第一轮在跑时 isRunning 必须为真')

  const second = await host.runOnce()
  assert.deepEqual(second, { kind: 'busy' }, '并发调用回 busy，而不是再开一轮')
  assert.equal(runs, 1, '第二轮不得进入运行时')

  release?.()
  assert.deepEqual(await firstRun, { kind: 'ran', report: REPORT })
  assert.equal(host.isRunning(), false, '跑完之后必须复位，否则后续轮永远 busy')
  assert.equal(runs, 1)
})

test('通道未配置：enqueue 抛 channel-unconfigured，且队列里一条任务都不落', async () => {
  const syncDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-host-unconfigured-'))
  try {
    // 不给 runtimeFactory：走真 `makeSyncV2Runtime`。空目录 ⇒ 没有 sync-config.json ⇒ 未配置。
    const host = createSyncV2RunHost(baseOptions(syncDir))

    await assert.rejects(() => host.enqueue({ sections: ['settings'] }), (error: unknown) => {
      assert.ok(error instanceof SyncTransportError, '必须是带原因码的传输错，不是普通 Error')
      assert.equal(error.code, 'channel-unconfigured')
      assert.equal(error.retryable, false, '配置缺失不可重试：重试一万次也还是没配')
      return true
    })

    const tasks = await getSyncV2Queue(syncDir).list()
    assert.deepEqual(tasks, [], '建模失败必须发生在入队之前，队列里不得留下注定失败的任务')
  } finally {
    await fs.rm(syncDir, { recursive: true, force: true })
  }
})

test('触发档透传：enqueue 的 trigger 原样交给运行时（本层不自己猜档位）', async () => {
  const seen: Array<{ sections: readonly string[]; trigger?: string }> = []
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-trigger-unused')),
    runtimeFactory: async () =>
      fakeRuntime({
        async enqueue(intent: SyncV2RuntimeIntent): Promise<SyncTask[]> {
          seen.push({ sections: intent.sections, ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }) })
          return intent.sections.map((sectionId, index) => ({ id: `task-${index}-${sectionId}` }) as SyncTask)
        },
      }),
  })

  await host.enqueue({ sections: ['sessions'], trigger: 'manual' })
  await host.enqueue({ sections: ['settings'] })

  assert.deepEqual(seen, [
    { sections: ['sessions'], trigger: 'manual' },
    { sections: ['settings'] },
  ], '显式档位原样下传；没给就保持未设置（由引擎按缺省口径判）')
})

test('BUG-13：v2 激活时触发 onV2Active 停用 v1 调度器，git spec 带 isolatedBranch=true，存在 v2 基线时 v1 AutoSyncScheduler 自抑', async () => {
  let stoppedV1 = 0
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-bug13')),
    onV2Active: () => {
      stoppedV1 += 1
    },
    runtimeFactory: async () => fakeRuntime(),
  })
  const out = await host.runOnce()
  assert.equal(out.kind, 'ran')
  assert.equal(stoppedV1, 1, 'v2 runOnce 必须回调 onV2Active 停用 v1 调度器')

  // git provider spec 必带 isolatedBranch: true
  const syncDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-bug13-'))
  try {
    const spec = await resolveHostProviderSpec({
      syncDir,
      credentials: { resolve: async () => undefined },
      gitWorkdir: path.join(syncDir, 'v2', 'work'),
      readConfig: async () => ({
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl: 'https://example.com/repo.git' },
      }),
    })
    assert.ok(spec !== null && spec.kind === 'git')
    assert.equal(spec.isolatedBranch, true, 'v2 git 通道必须启用 isolatedBranch 防止污染 v1 分支')
    assert.equal(spec.workdir, path.join(syncDir, 'v2', 'work'))

    // 存在 v2/baseline/*.json 时，v1 AutoSyncScheduler.start() 必须自停不排定时器
    await fs.mkdir(path.join(syncDir, 'v2', 'baseline'), { recursive: true })
    await fs.writeFile(path.join(syncDir, 'v2', 'baseline', 'default.json'), '{}', 'utf8')
    let timerScheduled = 0
    const scheduler = new AutoSyncScheduler({
      syncDir,
      msg: (k) => k,
      host: {
        log: { level: 'info', debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      },
      runs: { register: () => undefined, isRunning: () => false } as never,
      makeSyncEngine: () => {
        throw new Error('v1 sync engine must not be constructed when v2 baseline exists')
      },
      setTimer: () => {
        timerScheduled += 1
        return 1 as unknown as ReturnType<typeof setTimeout>
      },
      clearTimer: () => {},
    })
    scheduler.start()
    assert.equal(timerScheduled, 0, 'v2 基线已存在时 v1 AutoSyncScheduler 不得排任何定时器')
  } finally {
    await fs.rm(syncDir, { recursive: true, force: true })
  }
})

test('T4A：runOnce 整轮持有 GLOBAL，结束后 finally 释放；外层同链已持则复用不二次 acquire', async () => {
  const lock = testLock()
  let heldDuringRun = false
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-lock-unused')),
    lockScope: lock.scope,
    runtimeFactory: async () =>
      fakeRuntime({
        async runOnce(): Promise<RunPendingReport> {
          heldDuringRun = lock.held()
          return REPORT
        },
      }),
  })

  assert.deepEqual(await host.runOnce(), { kind: 'ran', report: REPORT })
  assert.equal(heldDuringRun, true, 'runOnce 执行期间必须持有 GLOBAL')
  assert.deepEqual(lock.ops, ['sync-v2-run'])
  assert.deepEqual(lock.counts(), { acquires: 1, releases: 1 })

  // 同链外层（模拟路由 withMutationGate 已持 GLOBAL）绑定后复用，不再 acquire
  const outer = testLock()
  const nestedHost = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-lock-nested-unused')),
    lockScope: outer.scope,
    runtimeFactory: async () => fakeRuntime(),
  })
  const nested = await outer.scope.runExclusive('sync-v2-manual-route', async () => await nestedHost.runOnce())
  assert.equal(nested.kind, 'ran')
  assert.deepEqual(outer.ops, ['sync-v2-manual-route'], '外层已持 GLOBAL 时整轮复用同一 token')
  assert.deepEqual(outer.counts(), { acquires: 1, releases: 1 })
})

test('T4A：GLOBAL 忙时 runOnce 抛出 EnvironmentLockUnavailableError（不伪装 busy），running 复位后可重跑', async () => {
  const lock = testLock()
  const scope: SyncV2LockScope = lock.scope
  let builds = 0
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-lock-busy-unused')),
    lockScope: scope,
    runtimeFactory: async () => {
      builds += 1
      return fakeRuntime()
    },
  })

  let entered: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  let leave: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    leave = resolve
  })
  const holder = scope.runExclusive('other-global-holder', async () => {
    entered?.()
    await gate
  })
  await started
  await assert.rejects(
    () => host.runOnce(),
    (error: unknown) => error instanceof EnvironmentLockUnavailableError && error.reason === 'locked',
    'GLOBAL 被占用必须按锁忙错误抛出，交给 host-autosync 映射 skipped/mutation-locked',
  )
  assert.equal(builds, 0, '拿不到 GLOBAL 不得创建运行时/写队列或配置')
  assert.equal(host.isRunning(), false, '锁忙失败也必须 finally 复位 single-flight')

  leave?.()
  await holder
  assert.equal((await host.runOnce()).kind, 'ran')
  assert.equal(builds, 1)
})

test('T4B autoRoundHost：自动轮 enqueue+runOnce 收进同一次 GLOBAL 作用域，消除两次取锁窗口', async () => {
  const lock = testLock()
  const events: string[] = []
  let enqueueHeld = false
  let runHeld = false
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-authoround-unused')),
    lockScope: lock.scope,
    runtimeFactory: async () =>
      fakeRuntime({
        async enqueue(): Promise<SyncTask[]> {
          enqueueHeld = lock.held()
          events.push('enqueue')
          return []
        },
        async runOnce(): Promise<RunPendingReport> {
          runHeld = lock.held()
          events.push('run')
          return REPORT
        },
      }),
  })
  assert.deepEqual(await host.autoRoundHost.enqueue({ sections: ['settings'], trigger: 'timer' }), [], '自动轮入队暂存到同一次 GLOBAL 内执行')
  const outcome = await host.autoRoundHost.runOnce({ maxTasks: 2 })
  assert.deepEqual(outcome, { kind: 'ran', report: REPORT })
  assert.deepEqual(events, ['enqueue', 'run'])
  assert.equal(enqueueHeld, true, 'enqueue 必须在 GLOBAL 内')
  assert.equal(runHeld, true, 'runOnce 在同一个 GLOBAL 内')
  assert.deepEqual(lock.ops, ['sync-v2-run'], '整个自动轮只取一次 GLOBAL')
  assert.deepEqual(lock.counts(), { acquires: 1, releases: 1 })
})

test('T4B autoRoundHost：GLOBAL 忙时 enqueue 零写入、映射 EnvironmentLockUnavailableError 交 host-autosync 跳过', async () => {
  const lock = testLock()
  let entered: (() => void) | undefined
  const started = new Promise<void>((resolve) => { entered = resolve })
  let leave: (() => void) | undefined
  const gate = new Promise<void>((resolve) => { leave = resolve })
  let builds = 0
  let enqueued = 0
  let ran = 0
  const host = createSyncV2RunHost({
    ...baseOptions(path.join(os.tmpdir(), 'dsh-v2-host-authoround-locked-unused')),
    lockScope: lock.scope,
    runtimeFactory: async () => {
      builds += 1
      return fakeRuntime({
        async enqueue(): Promise<SyncTask[]> {
          enqueued += 1
          return []
        },
        async runOnce(): Promise<RunPendingReport> {
          ran += 1
          return REPORT
        },
      })
    },
  })
  const holder = lock.scope.runExclusive('other-holder', async () => {
    entered?.()
    await gate
  })
  await started
  await host.autoRoundHost.enqueue({ sections: ['settings'], trigger: 'timer' })
  await assert.rejects(
    () => host.autoRoundHost.runOnce({ maxTasks: 2 }),
    (error: unknown) => error instanceof EnvironmentLockUnavailableError && error.reason === 'locked',
  )
  assert.equal(enqueued, 0, 'GLOBAL 忙时自动轮不得入队/写队列')
  assert.equal(ran, 0)
  assert.equal(builds, 0, '拿不到 GLOBAL 不得创建运行时')
  leave?.()
  await holder
})

test('T6/H3：凭据指纹变化经协调器失效重建（runtimeFactory 注入路径），不变则复用', async () => {
  const credentials = new Map<string, string>()
  const lock = testLock()
  let builds = 0
  const host = createSyncV2RunHost({
    syncDir: path.join(os.tmpdir(), 'dsh-v2-host-cred-fingerprint-unused'),
    adapters: [],
    host: STUB_HOST,
    credentials: {
      async resolve(ref: string) {
        const value = credentials.get(ref)
        return value === undefined ? undefined : { value }
      },
    },
    readConfig: async () => ({ transport: 'git' }) as never,
    lockScope: lock.scope,
    runtimeFactory: async () => {
      builds += 1
      return fakeRuntime()
    },
  })
  const encRef = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_GIT'
  await host.runOnce()
  assert.equal(builds, 1, '首次使用经协调器创建 runtime')

  credentials.set(encRef, 'password-A')
  await host.runOnce()
  assert.equal(builds, 2, '同槽位 无→有 必须失效重建')
  await host.runOnce()
  assert.equal(builds, 2, '凭据未变必须复用')

  credentials.set(encRef, 'password-B')
  await host.runOnce()
  assert.equal(builds, 3, '同槽位 A→B 必须失效重建')

  credentials.delete(encRef)
  await host.runOnce()
  assert.equal(builds, 4, '同槽位 有→无 必须失效重建')
})

test('issue #223：host 按显式 channel 建 runtime 并保持通道上下文；同通道复用、跨通道隔离', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-host-channel-'))
  try {
    const seen: Array<{ readonly stage: string; readonly channel: string | undefined }> = []
    let builds = 0
    const host = createSyncV2RunHost({
      ...baseOptions(dir),
      runtimeFactory: async () => {
        builds += 1
        seen.push({ stage: 'factory', channel: currentSyncChannel() })
        return fakeRuntime({
          async enqueue() {
            seen.push({ stage: 'enqueue', channel: currentSyncChannel() })
            return [{ id: 'task-1' } as SyncTask]
          },
          async runOnce() {
            seen.push({ stage: 'runOnce', channel: currentSyncChannel() })
            return REPORT
          },
        })
      },
    })
    await host.enqueue({ sections: ['settings'], channel: 'webdav' })
    assert.equal((await host.runOnce({ channel: 'webdav' })).kind, 'ran')
    await host.enqueue({ sections: ['settings'], channel: 'git' })
    assert.equal((await host.runOnce({ channel: 'git' })).kind, 'ran')
    assert.equal(builds, 2, '不同通道各建一份 runtime')
    assert.deepEqual(seen.map((entry) => entry.channel), [
      'webdav', 'webdav', 'webdav',
      'git', 'git', 'git',
    ], '工厂、入队、执行都在请求的通道上下文内')
    await host.enqueue({ sections: ['settings'], channel: 'webdav' })
    assert.equal(builds, 2, '同通道复用缓存 runtime')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
