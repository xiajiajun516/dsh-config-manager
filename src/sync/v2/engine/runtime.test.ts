/**
 * 宿主运行时工厂（D3）的三条判据。
 *
 * 用法说明（队长要的两选一）：**真 engine + 假 provider/observer/local** —— 走的是
 * `port.runSync → groups → executor` 这条真实装配链，只有「通道、观测、本机面」是替身。
 * 因此这里能证明的是「装配正确、记账正确」，不能证明「真通道能连通」（那是 NOT VERIFIED）。
 *
 * 最要紧的一条是 c)：`remote` 必须来自观测。观测失败时任务必须失败/重试，
 * **不许**变成 `{status:'missing'}` —— 那等于告诉编排层「远端是空的」，正是 R-01 的入口。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type {
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { HostContext } from '../../../core/types.ts'
import { SyncTransportError } from '../../transport.ts'
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import type { SyncV2RuntimeOptions } from './runtime.ts'
import type { LocalSectionSource } from './executor.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import type { SectionId } from '../../../schema/types.ts'

const BODY = new TextEncoder().encode('{"a":1}')
const BODY_HASH = hashBytes(BODY)

/** 本机面：一个分区一个文件（路径固定 `settings/a.json`，够驱动一次写入）。 */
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

interface FakeProvider extends SyncProvider {
  readonly writes: () => number
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

function fakeProvider(): FakeProvider {
  const store = new Map<string, Uint8Array>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  let writes = 0
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    writes: () => writes,
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key })) }
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = store.get(ref.key)
      if (bytes === undefined) throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      writes += 1
      store.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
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

function fakeObserver(observe: () => Promise<Awaited<ReturnType<CapabilityAwareObserver['observe']>>>): CapabilityAwareObserver {
  return {
    capabilities: () => ['list', 'read'],
    observe,
  }
}

interface Harness {
  readonly dir: string
  readonly provider: FakeProvider
}

async function makeHarness(
  observer: CapabilityAwareObserver,
  overrides: Partial<SyncV2RuntimeOptions> = {},
): Promise<{ runtime: Awaited<ReturnType<typeof makeSyncV2Runtime>>; harness: Harness }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-'))
  const provider = fakeProvider()
  const runtime = await makeSyncV2Runtime({
    syncDir: dir,
    adapters: [],
    host: {} as HostContext,
    credentials: { resolve: async () => undefined },
    // git 通道只需要 transport 字段（specOf 对 git 只读它 + gitWorkdir），其余配置项不参与。
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => observer,
    local: localSource(),
    ...overrides,
  })
  return { runtime, harness: { dir, provider } }
}

test('a) enqueue 后 queue.list() 有任务（queued），且 providerId 与运行时一致', async () => {
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'ok', manifest: emptyRemoteManifest() })))
  try {
    const created = await runtime.enqueue({ sections: ['settings', 'ui'] })
    assert.equal(created.length, 2, '一个分区一条任务')

    const listed = await runtime.queue.list()
    assert.equal(listed.length, 2)
    assert.ok(listed.every((task) => task.state === 'queued'))
    assert.ok(listed.every((task) => task.providerId === runtime.providerId), '任务挂在运行时的通道上')
    assert.ok(listed.every((task) => task.groupId === 'default'), '缺省同步组名与 baseline 默认组一致')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('b) runOnce 消费任务：变 succeeded、队列不再有排队项、provider 真被写过', async () => {
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'ok', manifest: emptyRemoteManifest() })))
  try {
    await runtime.enqueue({ sections: ['settings'] })
    const report = await runtime.runOnce()
    assert.deepEqual(report, { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' })

    const tasks = await runtime.queue.list()
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.state, 'succeeded')
    assert.equal((await runtime.queue.list({ state: 'queued' })).length, 0)
    assert.equal(harness.provider.writes(), 2, '真 engine 走到了 executor 写对象 + 收尾写回远端 manifest.json')
    const savedBaseline = await runtime.baseline()
    assert.ok(savedBaseline !== null, 'PASS 后必须推进并持久化本机基线')
    assert.equal(savedBaseline.generation, 2)
    assert.equal(savedBaseline.parentGeneration, 1)
    assert.ok(savedBaseline.objects['settings/a.json'] !== undefined)
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('c1) buildRequest 的 remote 来自观测（ok + 同一份 manifest），不是凭空造的 missing', async () => {
  const manifest = emptyRemoteManifest()
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'ok', manifest })))
  try {
    const [task] = await runtime.enqueue({ sections: ['settings'] })
    assert.ok(task !== undefined)
    const request = await runtime.buildRequestFor(task)
    assert.equal(request.remote.status, 'ok', '必须带着观测结论进编排，而不是 missing')
    if (request.remote.status === 'ok') {
      assert.equal(request.remote.manifest, manifest, '同一份观测对象，不复制、不重造')
    }
    assert.equal(request.runKey, task.id, 'runKey 用任务 id，做在飞去重')
    assert.equal(request.plan.length, 1)
    assert.equal(request.plan[0]?.sectionId, 'settings')
    assert.equal(await runtime.baseline(), null, '没建过基线 ⇒ null（首次推送），不是伪造的空清单')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('c2) 观测失败 ⇒ 任务失败/重试，绝不退化成「远端没有内容」，且一个字节都不写', async () => {
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => {
      throw new SyncTransportError('provider request failed: https://x —— Error: read ECONNRESET', {
        kind: 'network',
        retryable: true,
      })
    }),
  )
  try {
    const [task] = await runtime.enqueue({ sections: ['settings'] })
    assert.ok(task !== undefined)

    // buildRequest 本身就必须抛：观测拿不到时没有「合法的 remote」可交。
    await assert.rejects(() => runtime.buildRequestFor(task), /ECONNRESET/)

    const report = await runtime.runOnce()
    assert.equal(report.retried, 1, '可重试观测失败 ⇒ 交回队列退避')
    assert.equal(report.succeeded, 0)

    const after = await runtime.queue.get(task.id)
    assert.equal(after?.state, 'queued', '回队列等下一次，不落 succeeded')
    assert.ok(after?.nextAttemptAt !== undefined)
    assert.equal(after?.error?.retryable, true)
    assert.equal(harness.provider.writes(), 0, '观测没拿到就写，等于盲写：必须 0 次')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('未配置通道 ⇒ 装配期就抛，不猜默认通道', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-empty-'))
  try {
    await assert.rejects(
      () =>
        makeSyncV2Runtime({
          syncDir: dir,
          adapters: [],
          host: {} as HostContext,
          credentials: { resolve: async () => undefined },
          readConfig: async () => null,
        }),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError)
        assert.equal(error.code, 'channel-unconfigured')
        return true
      },
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('d) 同步版 groups（index 用）：首轮 run 才装配，之后复用同一组实例', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-lazy-'))
  const provider = fakeProvider()
  const { makeLazySyncV2Groups } = await import('./runtime.ts')
  try {
    const groups = makeLazySyncV2Groups({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => fakeObserver(async () => ({ status: 'ok', manifest: emptyRemoteManifest() })),
      local: localSource(),
    })
    const first = groups('default')
    assert.ok(first !== undefined)
    const request = {
      groupId: 'default',
      runKey: 'run-1',
      trigger: 'manual' as const,
      direction: 'push' as const,
      baseline: null,
      remote: { status: 'ok' as const, manifest: emptyRemoteManifest() },
      plan: [{ sectionId: 'settings' as const, providerId: 'provider-a' }],
    }
    const result = await first.run(request)
    assert.equal(result.verdict, 'PASS')
    assert.equal(provider.writes(), 1, '惰性装配后走到真 executor')

    const second = groups('default')
    assert.notEqual(second, first, '首轮之后换成真组实例')
    assert.equal(groups('default'), second, '后续调用命中缓存，不再新建')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('e) 多分区 pull 且远端 missing：全部 PASS 不触发 remote-vanished，且不写假基线', async () => {
  const writableLocal: LocalSectionSource = {
    ...localSource(),
    writeObject: async () => undefined,
  }
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'missing' })),
    { local: writableLocal },
  )
  try {
    await runtime.enqueue({ sections: ['settings', 'ui'], direction: 'pull' })
    const report = await runtime.runOnce()
    assert.deepEqual(report, { claimed: 2, succeeded: 2, failed: 0, retried: 0, stopped: 'idle', remoteMissing: true })
    assert.equal(harness.provider.writes(), 0, 'pull 绝不写远端')
    assert.equal(await runtime.baseline(), null, '远端 missing 时 pull 不得写本机基线')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('f) 多分区首次 push 且远端 missing：全部 PASS 不互绊安全门，收尾写 manifest 并推进基线', async () => {
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'missing' })))
  try {
    await runtime.enqueue({ sections: ['settings', 'ui'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.deepEqual(report, { claimed: 2, succeeded: 2, failed: 0, retried: 0, stopped: 'idle' })
    const baseline = await runtime.baseline()
    assert.ok(baseline !== null, '首推全部落地后必须推进基线')
    assert.ok(baseline.objects['settings/a.json'] !== undefined)
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})
