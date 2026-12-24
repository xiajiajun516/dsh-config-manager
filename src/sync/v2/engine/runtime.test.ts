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
import { execFile, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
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
import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import { SyncTransportError } from '../../transport.ts'
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { readManifestV2, writeManifestV2 } from '../model/manifest.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import type { SyncV2RuntimeOptions } from './runtime.ts'
import { DEGRADED_WRITE_NOTICE } from '../providers/write-guard.ts'
import { baselineOriginFor, createBaselineStore } from './baseline-store.ts'
const TEST_ORIGIN = baselineOriginFor({ channel: 'git', repoUrl: '', branch: 'auto', objectsRoot: 'objects' })
import { createSyncV2Ledger } from '../state/ledger.ts'
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts'
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts'
import type { LocalSectionSource } from './executor.ts'
import { sectionIdOfEntry } from './executor.ts'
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

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

/** 一份清单：给定文件表 ⇒ 同 hash 的 objects（本机/远端/基线三面都用它对齐）。 */
function snapshotOf(files: Record<string, string>, overrides: Partial<ManifestV2> = {}): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  for (const [path, text] of Object.entries(files)) {
    const bytes = enc(text)
    objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
  return { ...emptyRemoteManifest(), objects, ...overrides }
}

/**
 * 可写本机面（pull 会写它、跟随删除会删它）。
 *
 * CAS 语义与生产 `makeAdapterSectionSource` 一致：摘要不符就抛 `local-changed-during-sync`，
 * 绝不静默覆盖 —— 否则「本机改动是否被吞」根本测不出来。
 */
function mutableLocalSource(initial: Record<string, string>): {
  readonly source: LocalSectionSource
  readonly store: Map<string, Uint8Array>
} {
  const store = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(initial)) store.set(path, enc(text))

  const localChanged = (path: string): never => {
    throw new SyncTransportError(`local object changed during sync: ${path}`, {
      kind: 'protocol',
      retryable: false,
      code: 'local-changed-during-sync',
    })
  }

  const source: LocalSectionSource = {
    async scan(_section: SectionId) {
      const objects: Record<string, ObjectEntry> = {}
      for (const [path, bytes] of store) {
        objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
      }
      return {
        manifest: snapshotOf({}, { objects, groupId: 'local', providerId: 'local', deviceId: 'device-a' }),
        async read(path: ObjectPath): Promise<Uint8Array> {
          const bytes = store.get(path)
          if (bytes === undefined) throw new Error(`missing local object: ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section, path, body, expectedHash): Promise<void> {
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) localChanged(path)
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash): Promise<void> {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) localChanged(path)
      store.delete(path)
    },
  }
  return { source, store }
}

interface FakeProvider extends SyncProvider {
  readonly writes: () => number
  /** 直接摆一份远端现状（不计入 `writes`，用来把 fixture 摆成「观测为 ok ⇔ 清单真在」。 */
  seed(key: string, body: Uint8Array): void
  /** 读回远端现状（只给断言用，不计入任何计数）。 */
  peek(key: string): Uint8Array | undefined
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

function fakeProvider(hooks: { readonly afterWrite?: (key: string) => void } = {}): FakeProvider {
  const store = new Map<string, Uint8Array>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  let writes = 0
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    writes: () => writes,
    seed(key: string, body: Uint8Array): void {
      store.set(key, body)
    },
    peek(key: string): Uint8Array | undefined {
      return store.get(key)
    },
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
      hooks.afterWrite?.(key)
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
    // BUG-07：观测为 ok 就必须真有那份清单 —— 收尾的 CAS 期望值来自观测那一刻的捕获，
    // 远端没有清单时那是「create」，不该假装是「hash 匹配」。
    harness.provider.seed('manifest.json', writeManifestV2(emptyRemoteManifest()))
    await runtime.enqueue({ sections: ['settings'] })
    const report = await runtime.runOnce()
    assert.deepEqual(report, {
      claimed: 1,
      succeeded: 1,
      failed: 0,
      retried: 0,
      stopped: 'idle',
      changed: true,
      notices: [DEGRADED_WRITE_NOTICE],
    })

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
    assert.deepEqual(report, { claimed: 2, succeeded: 2, failed: 0, retried: 0, stopped: 'idle', remoteMissing: true, changed: false })
    assert.equal(harness.provider.writes(), 0, 'pull 绝不写远端')
    assert.equal(await runtime.baseline(), null, '远端 missing 时 pull 不得写本机基线')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('i) BUG-07：收尾 CAS 用执行前捕获的 hash，执行期间远端被推进 ⇒ 冲突而非静默覆盖', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-toctou-'))
  const observed = emptyRemoteManifest()
  // 执行期间「另一台设备」推进了远端清单。
  const concurrent: ManifestV2 = {
    ...emptyRemoteManifest(),
    generation: 9,
    parentGeneration: 8,
    createdAt: '2026-12-05T00:00:00.000Z',
  }
  let hooked: FakeProvider | undefined
  hooked = fakeProvider({
    afterWrite: (key) => {
      if (key === 'manifest.json') return
      // 只在「写对象」之后动手：那一刻观测早已完成、收尾还没开始。
      hooked?.seed('manifest.json', writeManifestV2(concurrent))
    },
  })
  const provider = hooked
  try {
    provider.seed('manifest.json', writeManifestV2(observed))
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => fakeObserver(async () => ({ status: 'ok', manifest: observed })),
      local: localSource(),
    })
    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    await assert.rejects(
      () => runtime.runOnce(),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError, `必须是带码的传输错误，实际 ${String(error)}`)
        assert.equal(
          error.kind,
          'conflict',
          '执行前的期望值对不上 ⇒ 必须报冲突；若这里成功，说明收尾又重读了一次远端（TOCTOU 未灭）',
        )
        return true
      },
    )
    // 远端清单仍是别人推进的那份：一个字节都没被覆盖。
    assert.deepEqual(
      provider.peek('manifest.json'),
      writeManifestV2(concurrent),
      '并发推进的远端清单不得被静默覆盖',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('j) BUG-08：CAS 冲突一次后重观测重算成功（attempts=2），新清单建在新观测上', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-cas-'))
  const observedA = emptyRemoteManifest()
  const concurrentB: ManifestV2 = {
    ...emptyRemoteManifest(),
    generation: 9,
    parentGeneration: 8,
    createdAt: '2026-12-05T00:00:00.000Z',
  }
  let hooked: FakeProvider | undefined
  hooked = fakeProvider({
    afterWrite: (key) => {
      if (key === 'manifest.json') return
      // 执行期间另一台设备推进远端：收尾第一次 CAS 必然对不上。
      hooked?.seed('manifest.json', writeManifestV2(concurrentB))
    },
  })
  const provider = hooked
  const readRemote = (): Awaited<ReturnType<CapabilityAwareObserver['observe']>> => {
    const bytes = provider.peek('manifest.json')
    if (bytes === undefined) return { status: 'missing' }
    const parsed = readManifestV2(bytes)
    return parsed.kind === 'ok' ? { status: 'ok', manifest: parsed.manifest } : { status: 'corrupt', reason: 'unparsable' }
  }
  try {
    provider.seed('manifest.json', writeManifestV2(observedA))
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => fakeObserver(async () => readRemote()),
      local: localSource(),
    })
    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.equal(report.manifestCasAttempts, 2, '一次冲突后必须重观测重算再试，且把尝试次数报出来')

    const finalBytes = provider.peek('manifest.json')
    assert.ok(finalBytes !== undefined)
    const parsedFinal = readManifestV2(finalBytes)
    assert.equal(parsedFinal.kind, 'ok')
    if (parsedFinal.kind === 'ok') {
      assert.equal(
        parsedFinal.manifest.parentGeneration,
        9,
        '新清单必须建在**重观测**到的远端代次上（用旧观测重算会把别人的提交抹掉）',
      )
      assert.ok(
        parsedFinal.manifest.objects['settings/a.json'] !== undefined,
        '同一批 committed 必须原样进新清单',
      )
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('k) BUG-08：连续 3 次 CAS 冲突 ⇒ 抛 CONFLICT，远端/基线/队列三者都不许被写成成功', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-cas-fail-'))
  const base = fakeProvider()
  let bump = 0
  // 每次读清单都先换一份新的：CAS 永远对不上，逼出「三次仍冲突」这条分支。
  const provider: FakeProvider = {
    ...base,
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      if (ref.key === 'manifest.json') {
        bump += 1
        base.seed(
          'manifest.json',
          writeManifestV2({
            ...emptyRemoteManifest(),
            generation: 10 + bump,
            parentGeneration: 9 + bump,
            createdAt: '2026-12-06T00:00:00.000Z',
          }),
        )
      }
      return await base.read(ref)
    },
  }
  const readRemote = (): Awaited<ReturnType<CapabilityAwareObserver['observe']>> => {
    const bytes = provider.peek('manifest.json')
    if (bytes === undefined) return { status: 'missing' }
    const parsed = readManifestV2(bytes)
    return parsed.kind === 'ok' ? { status: 'ok', manifest: parsed.manifest } : { status: 'corrupt', reason: 'unparsable' }
  }
  try {
    provider.seed('manifest.json', writeManifestV2(emptyRemoteManifest()))
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => fakeObserver(async () => readRemote()),
      local: localSource(),
    })
    const [task] = await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    assert.ok(task !== undefined)

    await assert.rejects(
      () => runtime.runOnce(),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError)
        assert.equal(error.kind, 'conflict', '三次仍冲突必须如实报冲突')
        return true
      },
    )

    assert.equal(provider.writes(), 1, '只写过对象；清单三次都没写成功，不许留下第四次无条件写')
    assert.equal(await runtime.baseline(), null, '远端没接受 ⇒ 本机基线不许推进（否则下一轮按「远端未改」误判）')
    const after = await runtime.queue.get(task.id)
    assert.notEqual(after?.state, 'succeeded', '清单没提交成功，任务不许记成成功')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('n) BUG-06 端到端：push 写出的远端清单自带 sectionId，读回后归属仍正确', async () => {
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'missing' })))
  try {
    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    assert.equal((await runtime.runOnce()).succeeded, 1)

    const bytes = harness.provider.peek('manifest.json')
    assert.ok(bytes !== undefined, '首推必须写出远端清单')
    const parsed = readManifestV2(bytes)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind !== 'ok') return

    const entry = parsed.manifest.objects['settings/a.json']
    assert.ok(entry !== undefined)
    assert.equal(
      entry.sectionId,
      'settings',
      '远端清单必须自带归属：对端读回来才不用靠路径前缀猜（四面同根会串台）',
    )
    assert.equal(sectionIdOfEntry(entry), 'settings', '清单往返之后归属仍然正确')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('f) 多分区首次 push 且远端 missing：全部 PASS 不互绊安全门，收尾写 manifest 并推进基线', async () => {
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'missing' })))
  try {
    await runtime.enqueue({ sections: ['settings', 'ui'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.deepEqual(report, {
      claimed: 2,
      succeeded: 2,
      failed: 0,
      retried: 0,
      stopped: 'idle',
      changed: true,
      notices: [DEGRADED_WRITE_NOTICE],
    })
    const baseline = await runtime.baseline()
    assert.ok(baseline !== null, '首推全部落地后必须推进基线')
    assert.ok(baseline.objects['settings/a.json'] !== undefined)
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('g) 加密通道：SyncRunInput.encrypted 透传，manifest.sections[id].encrypted 为 true（BUG-12）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-enc-'))
  const provider = fakeProvider()
  // 真适配器：让 `makeAdapterSectionSource` 走真实分区扫描（分区摘要才会被写进基线）。
  const adapter = {
    id: 'skills',
    displayName: 'Skills',
    defaultIncluded: true,
    portability: 'portable',
    async export() {
      return {
        sectionId: 'skills',
        data: { files: [] },
        files: [{ relativePath: 'a.md', data: BODY }],
        counts: { files: 1 },
        warnings: [],
      }
    },
  } as unknown as ConfigAdapter<unknown>
  try {
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [adapter],
      host: {} as HostContext,
      // 加密通道的判据是「加密密码槽位有值」；密码只在内存派生密钥，不落盘、不回显。
      credentials: {
        resolve: async (ref: string) => (ref.includes('ENCRYPT') ? { value: 'secret-pass' } : undefined),
      },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => fakeObserver(async () => ({ status: 'missing' })),
    })
    const [task] = await runtime.enqueue({ sections: ['skills'], direction: 'push' })
    assert.ok(task !== undefined)
    const request = await runtime.buildRequestFor(task)
    assert.equal(request.encrypted, true, 'SyncRunInput.encrypted 必须来自通道加密态，不得缺省成 false')

    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, '加密通道首推必须正常落地')
    const baseline = await runtime.baseline()
    assert.ok(baseline !== null)
    assert.equal(
      baseline.sections.skills?.encrypted,
      true,
      'BUG-12：加密通道的分区摘要必须说 encrypted: true（否则撤销账本按明文分区记账）',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('h) 观测吃同一个 provider 栈：不再自建裸 provider（BUG-14）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-observer-'))
  const provider = fakeProvider()
  let factoryCalls = 0
  try {
    // 远端真相：清单 + 一个逻辑对象 + 一个分块物理块（裸 provider 会把块当逻辑对象）。
    await provider.write('manifest.json', writeManifestV2(emptyRemoteManifest()))
    await provider.write('settings/a.json', BODY)
    await provider.write('chunks/aa', new Uint8Array([1, 2, 3]))

    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => {
        factoryCalls += 1
        return provider
      },
      // 故意不给 observerFactory：走 `observerFor` 的真实分支。
    })
    const observation = await runtime.observe()
    assert.equal(
      observation.status,
      'ok',
      '观测必须落在注入的 provider 栈上；旧实现会另 new 一个 GitProvider 直接抛（工作副本不是 git 仓库）',
    )
    assert.equal(factoryCalls, 1, 'provider 栈只装配一次，观测不再自建第二个 provider')
    if (observation.status === 'ok') {
      assert.equal(observation.manifest.groupId, 'group-default', '清单读的是同一份远端对象')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('l) PROBE-03 反向断言：连续两次 pull 后，未推送的本机新建与本地编辑 100% 完好', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
    'settings/d.md': 'D0',
  }
  // 本机：a.md 被本地改过（未推送），另有一个本地新建（未推送）。
  const local = mutableLocalSource({
    ...shared,
    'settings/a.md': 'A1-local-edit',
    'settings/local-new.md': 'LOCAL-NEW',
  })
  const baseline = snapshotOf(shared)
  const remoteManifest = snapshotOf(shared)

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: local.source },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))
    // 远端真的持有这些对象字节：不摆进去，「远端没有」就会被读成「远端删了」，测的就不是 PROBE-03 了。
    for (const [path, text] of Object.entries(shared)) harness.provider.seed(path, enc(text))

    for (let round = 0; round < 2; round += 1) {
      await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
      const report = await runtime.runOnce()
      const tasks = await runtime.queue.list()
      const detail = JSON.stringify({ report, tasks })
      assert.equal(report.failed, 0, `第 ${round + 1} 轮 pull 不得失败 :: ${detail}`)
      assert.equal(report.succeeded, 1, `第 ${round + 1} 轮 pull 必须跑完一条任务 :: ${detail}`)

      // 每一轮之后、以及第二轮之后都要完好 —— 这正是 PROBE-03 在旧实现上被删掉/回滚的时点。
      assert.equal(
        new TextDecoder().decode(local.store.get('settings/local-new.md')),
        'LOCAL-NEW',
        `第 ${round + 1} 轮 pull 不得删除未推送的本机新建文件`,
      )
      assert.equal(
        new TextDecoder().decode(local.store.get('settings/a.md')),
        'A1-local-edit',
        `第 ${round + 1} 轮 pull 不得把本地编辑回滚成远端旧版`,
      )
    }

    // 基线也不许把这些未推送内容记成「双端一致」（BUG-02 的根因就在这一步）。
    const after = await runtime.baseline()
    assert.ok(after !== null)
    assert.equal(after.objects['settings/local-new.md'], undefined, '未推送的本机新建绝不进基线')
    assert.equal(after.objects['settings/a.md']?.hash, hashBytes(enc('A0')), '本地编辑不覆盖基线条目')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('o) BUG-04：已提交墓碑 + 本机未改 ⇒ 允许跟随远端删除本机文件', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
    'settings/d.md': 'D0',
  }
  const kept = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
  }
  const local = mutableLocalSource(shared)
  const baseline = snapshotOf(shared)
  // 远端：d.md 已删，并留下**已提交墓碑**（generation 1 ≤ 基线 1）；4→3 只掉 25%，不触发安全门。
  const remoteManifest = snapshotOf(kept, {
    tombstones: { 'settings/d.md': { at: '2026-12-04T00:00:00.000Z', deviceId: 'device-remote', generation: 1 } },
  })

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: local.source },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    for (const [path, text] of Object.entries(kept)) harness.provider.seed(path, enc(text))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 0, `有墓碑的删除不该失败 :: ${JSON.stringify(report)}`)
    assert.equal(local.store.has('settings/d.md'), false, '有效墓碑 + 本机未改 ⇒ 才允许删本机')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('p) BUG-04：远端缺失但**没有墓碑** ⇒ 报冲突且本机零删除', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
    'settings/d.md': 'D0',
  }
  const kept = { 'settings/a.md': 'A0', 'settings/b.md': 'B0', 'settings/c.md': 'C0' }
  const local = mutableLocalSource(shared)
  const baseline = snapshotOf(shared)
  // 远端 d.md 消失但 tombstones 为空：这是观测事故，不是删除意图。
  const remoteManifest = snapshotOf(kept)

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: local.source },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    for (const [path, text] of Object.entries(kept)) harness.provider.seed(path, enc(text))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 1, `无墓碑的缺失必须报冲突 :: ${JSON.stringify(report)}`)
    assert.equal(
      new TextDecoder().decode(local.store.get('settings/d.md')),
      'D0',
      '无墓碑 ⇒ 一个字节都不许删（PROBE-10 反向断言）',
    )
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('q) BUG-04：水位截断（baseline.generation < minTombstoneGeneration）⇒ 报冲突零删除', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
    'settings/d.md': 'D0',
  }
  const kept = { 'settings/a.md': 'A0', 'settings/b.md': 'B0', 'settings/c.md': 'C0' }
  const local = mutableLocalSource(shared)
  const baseline = snapshotOf(shared)
  // 远端水位 5 > 基线代次 1：墓碑历史被截断，「没有墓碑」也可能只是被淘汰了。
  const remoteManifest = snapshotOf(kept, { minTombstoneGeneration: 5 })

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: local.source },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    for (const [path, text] of Object.entries(kept)) harness.provider.seed(path, enc(text))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 1, `水位截断必须报冲突 :: ${JSON.stringify(report)}`)
    assert.equal(new TextDecoder().decode(local.store.get('settings/d.md')), 'D0', '截断时不许静默删除')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('m) pull 保留的本机编辑，下一轮必须走「单侧本机改 → push」，不得再进三方合并（永不收敛）', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
    'settings/d.md': 'D0',
  }
  const local = mutableLocalSource({ ...shared, 'settings/a.md': 'A1-local-edit' })
  const baseline = snapshotOf(shared)
  const remoteManifest = snapshotOf(shared)

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: local.source },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))
    // 同上：远端必须真的持有这些对象字节，否则「远端没有」会被读成「远端删了」。
    for (const [path, text] of Object.entries(shared)) harness.provider.seed(path, enc(text))

    // 第一轮 pull：本机单侧改、远端未动 ⇒ 保留本机，基线不推进。
    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    assert.equal((await runtime.runOnce()).succeeded, 1)
    assert.equal(new TextDecoder().decode(local.store.get('settings/a.md')), 'A1-local-edit')

    // 第二轮 bidirectional：相对基线只有本机改了 ⇒ 必须 push 上去。
    // 若基线被「扫本机现状」污染（旧 BUG-02），这里会判成 in-sync，远端永远收不到这次编辑。
    await runtime.enqueue({ sections: ['settings'], direction: 'bidirectional', trigger: 'manual' })
    assert.equal((await runtime.runOnce()).succeeded, 1)
    assert.equal(
      new TextDecoder().decode(harness.provider.peek('settings/a.md')),
      'A1-local-edit',
      '本机单侧改动必须在下一轮推上去，而不是被当成「双方都已一致」永远留在本机',
    )
    const after = await runtime.baseline()
    assert.equal(after?.objects['settings/a.md']?.hash, hashBytes(enc('A1-local-edit')), '推成功后基线才推进到新 hash')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('r) BUG-10：单分区 pull 部分落地后遇冲突失败 ⇒ 撤销账本仍落 .done，已落地对象可撤销', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
  }
  const local = mutableLocalSource({
    ...shared,
    'settings/b.md': 'B-local',
  })
  const baseline = snapshotOf(shared)
  const remoteManifest = snapshotOf({
    'settings/a.md': 'A1-remote',
    'settings/b.md': 'B-remote',
    'settings/c.md': 'C0',
  })

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: local.source },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    harness.provider.seed('settings/a.md', enc('A1-remote'))
    harness.provider.seed('settings/b.md', enc('B-remote'))
    harness.provider.seed('settings/c.md', enc('C0'))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 1, `b.md 冲突应导致本分区失败 :: ${JSON.stringify(report)}`)
    assert.equal(new TextDecoder().decode(local.store.get('settings/a.md')), 'A1-remote', 'a.md 在冲突前已落地本机')

    const ledger = createSyncV2Ledger({ syncDir: harness.dir })
    const txIds = await ledger.listCommittedTxIds()
    assert.equal(txIds.length, 1, '失败前已改写本机的事务必须落 .done，否则无法撤销')
    const records = await ledger.readRecords(txIds[0]!)
    assert.ok(records !== null && records.length === 1, '已提交账本应包含 1 条已落地变更')
    assert.equal(records[0]!.path, 'settings/a.md')
    assert.equal(records[0]!.beforeHash, hashBytes(enc('A0')))
    assert.equal(records[0]!.afterHash, hashBytes(enc('A1-remote')))
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('s) BUG-10：任务被 AbortSignal 中止在已落地对象之后 ⇒ 撤销账本仍落 .done', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'settings/c.md': 'C0',
  }
  const local = mutableLocalSource(shared)
  const controller = new AbortController()
  const baseWrite = local.source.writeObject!.bind(local.source)
  const abortingLocal: LocalSectionSource = {
    ...local.source,
    async writeObject(section, path, bytes, expectedHash) {
      await baseWrite(section, path, bytes, expectedHash)
      if (path === 'settings/a.md') controller.abort()
    },
  }
  const baseline = snapshotOf(shared)
  const remoteManifest = snapshotOf({
    'settings/a.md': 'A1-remote',
    'settings/b.md': 'B1-remote',
    'settings/c.md': 'C0',
  })

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: abortingLocal },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    harness.provider.seed('settings/a.md', enc('A1-remote'))
    harness.provider.seed('settings/b.md', enc('B1-remote'))
    harness.provider.seed('settings/c.md', enc('C0'))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce({ signal: controller.signal })
    assert.equal(report.succeeded, 0, '中止任务不计成功')
    assert.equal(new TextDecoder().decode(local.store.get('settings/a.md')), 'A1-remote', '中止前 a.md 已落地')

    const ledger = createSyncV2Ledger({ syncDir: harness.dir })
    const txIds = await ledger.listCommittedTxIds()
    assert.equal(txIds.length, 1, '取消前已改写本机的事务必须落 .done')
    const records = await ledger.readRecords(txIds[0]!)
    // 对象级并发（`DEFAULT_OBJECT_CONCURRENCY`）下，取消时刻「已在飞」的对象会照常落地 ——
    // 这条用例的判据是「取消不吞账本」（下面三条），不是「只有 1 个对象落地」。
    assert.ok(records !== null && records.length >= 1)
    assert.ok(records.some((record) => record.path === 'settings/a.md'), '中止前已落地的 a.md 必须在账本里')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('t) BUG-10：多任务队列中前一条部分落地后失败、后一条继续跑 ⇒ 前一条账本独立落 .done', async () => {
  const shared = {
    'settings/a.md': 'A0',
    'settings/b.md': 'B0',
    'skills/p.md': 'P0',
  }
  const local = mutableLocalSource({
    ...shared,
    'settings/b.md': 'B-local',
  })
  const scopedLocal: LocalSectionSource = {
    ...local.source,
    async scan(section: SectionId) {
      const full = await local.source.scan(section)
      const prefix = `${section}/`
      const objects: Record<string, ObjectEntry> = {}
      for (const [p, entry] of Object.entries(full.manifest.objects)) {
        if (p.startsWith(prefix)) objects[p] = { ...entry, sectionId: section }
      }
      return { manifest: { ...full.manifest, objects }, read: full.read }
    },
  }
  const tagSection = (m: ManifestV2): ManifestV2 => {
    const objects: Record<string, ObjectEntry> = {}
    for (const [p, entry] of Object.entries(m.objects)) {
      const sid = p.startsWith('skills/') ? ('skills' as SectionId) : ('settings' as SectionId)
      objects[p] = { ...entry, sectionId: sid }
    }
    return { ...m, objects }
  }
  const baseline = tagSection(snapshotOf(shared))
  const remoteManifest = tagSection(snapshotOf({
    'settings/a.md': 'A1-remote',
    'settings/b.md': 'B-remote',
    'skills/p.md': 'P1-remote',
  }))

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    { local: scopedLocal },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)

  try {
    harness.provider.seed('settings/a.md', enc('A1-remote'))
    harness.provider.seed('settings/b.md', enc('B-remote'))
    harness.provider.seed('skills/p.md', enc('P1-remote'))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    await runtime.enqueue({ sections: ['settings', 'skills'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 1)
    assert.equal(report.succeeded, 1)

    const ledger = createSyncV2Ledger({ syncDir: harness.dir })
    const txIds = await ledger.listCommittedTxIds()
    assert.equal(txIds.length, 2, '失败任务与成功任务各自应有独立 .done 事务')
    const allPaths: string[] = []
    for (const id of txIds) {
      const recs = await ledger.readRecords(id)
      assert.ok(recs !== null)
      for (const r of recs) allPaths.push(r.path)
    }
    allPaths.sort()
    assert.deepEqual(allPaths, ['settings/a.md', 'skills/p.md'])
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('u) BUG-15：push 落地祖先字节进 v2/base-blobs ⇒ 后续双侧非重叠改动自动三方合并收敛', async () => {
  const baseText = 'line1\nline2\nline3\nline4\n'
  const local = mutableLocalSource({ 'settings/notes.md': baseText })
  let remoteManifest: ManifestV2 | null = null

  const { runtime, harness } = await makeHarness(
    fakeObserver(async () =>
      remoteManifest === null ? { status: 'missing' } : { status: 'ok', manifest: remoteManifest },
    ),
    { local: local.source },
  )

  try {
    // 第 1 轮：push 建立共同祖先（不经过 pull，ledger 里没有任何 beforeBytes）
    await runtime.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    const r1 = await runtime.runOnce()
    assert.equal(r1.succeeded, 1, `首次 push 应成功 :: ${JSON.stringify(r1)}`)
    const pushedManifestRaw = harness.provider.peek('manifest.json')
    assert.ok(pushedManifestRaw !== undefined)
    const parsedPush = readManifestV2(pushedManifestRaw)
    assert.equal(parsedPush.kind, 'ok')
    remoteManifest = parsedPush.manifest

    // 双侧各自改不同行：本机改第 1 行，远端改第 4 行
    const localEdit = 'line1-local\nline2\nline3\nline4\n'
    const remoteEdit = 'line1\nline2\nline3\nline4-remote\n'
    local.store.set('settings/notes.md', enc(localEdit))
    harness.provider.seed('settings/notes.md', enc(remoteEdit))
    remoteManifest = snapshotOf(
      { 'settings/notes.md': remoteEdit },
      { generation: remoteManifest.generation + 1, parentGeneration: remoteManifest.generation },
    )
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))

    // 第 2 轮：bidirectional 必须从 v2/base-blobs 取回共同祖先，完成三方合并并推回远端
    await runtime.enqueue({ sections: ['settings'], direction: 'bidirectional', trigger: 'manual' })
    const r2 = await runtime.runOnce()
    assert.equal(r2.succeeded, 1, `有祖先仓时双侧非重叠改动应自动三方合并 :: ${JSON.stringify(r2)}`)
    const expectedMerged = 'line1-local\nline2\nline3\nline4-remote\n'
    assert.equal(new TextDecoder().decode(local.store.get('settings/notes.md')), expectedMerged)
    assert.equal(new TextDecoder().decode(harness.provider.peek('settings/notes.md')), expectedMerged)
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('v) BUG-21：无 conditional-write 通道触发降级写 ⇒ runOnce 报告必须透出 notices，绝不静默吞掉', async () => {
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'missing' })),
  )
  // 默认 fakeProvider 无 conditional-write，必然触发 writeGuarded 降级
  try {
    await runtime.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.ok(
      Array.isArray(report.notices) && report.notices.length >= 1,
      `降级提示必须透出到 report.notices :: ${JSON.stringify(report)}`,
    )
    assert.match(report.notices[0]!, /concurrent/iu, '降级文案必须如实说明不防并发')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

/* ─────────── ISSUE #186：无密码 + 远端已有密文 ⇒ fail-closed ─────────── */

/**
 * 造一份「远端清单已经加密」的真实现场：`manifest.json` 是 SealedBlob 信封。
 *
 * 为什么不用假的 `{status:'corrupt'}` 桩：无密码时真实观测链会把密文清单收口成
 * `corrupt/sealed-unreadable`，这正是本 issue 要判的指纹。造真信封才能证明「装配 → 观测 →
 * 判定 → 拒绝」整条链，而不是只证明我写了一个 if。
 */
function sealedManifestBytes(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      format: 'dcm-sync-sealed',
      formatVersion: 1,
      keyId: 'CHANNEL_PASSWORD',
      keyVersion: 1,
      nonce: Buffer.alloc(12, 7).toString('base64'),
      ciphertext: Buffer.alloc(64, 9).toString('base64'),
      aad: 'dcm-sync-sealed|v=1|path=manifest.json',
    }),
  )
}

test('w) ISSUE-186：无密码 + 远端已是密文 ⇒ 拒绝且零远端写入，码可判别', async () => {
  // 不注入 observerFactory：走真实观测链，密文清单才会被降级成 sealed-unreadable。
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'missing' })), {
    observerFactory: undefined,
  })
  let manifestReads = 0
  const readOriginal = harness.provider.read.bind(harness.provider)
  harness.provider.read = async (ref) => {
    if (ref.key === 'manifest.json') manifestReads += 1
    return await readOriginal(ref)
  }
  try {
    harness.provider.seed('manifest.json', sealedManifestBytes())
    const [task] = await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    assert.ok(task !== undefined)
    // ① 断言可判别的拒绝原因：不能压成「未配置加密」后带着 encrypted:false 进编排。
    await assert.rejects(
      () => runtime.buildRequestFor(task),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError, '必须是带码的传输层错误，不许是普通失败')
        assert.equal(error.code, 'remote-ciphertext-without-password')
        assert.equal(error.retryable, false, '把密码配回来之前重试没有意义，必须不可重试')
        return true
      },
    )
    assert.equal(manifestReads, 1, '判定只能复用本次观测：多读一次就是判定偷偷打了一趟远端')
    // ② 真跑一轮：任务失败、远端一个字节都没写（拒绝发生在任何远端写入之前）。
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 0, `无密码 + 远端密文绝不许成功 :: ${JSON.stringify(report)}`)
    assert.equal(report.failed, 1)
    assert.equal(harness.provider.writes(), 0, '拒绝必须在任何远端写入之前发生（零远端写入）')
    const tasks = await runtime.queue.list()
    assert.equal(tasks[0]?.state, 'failed')
    assert.match(
      tasks[0]?.error?.message ?? '',
      /remote-ciphertext-without-password/,
      '任务失败原因必须留下可判别的码，不许退化成笼统的损坏/未配置',
    )
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('x) ISSUE-186：无密码 + 远端无密文 ⇒ 仍允许明文同步（正常场景不被误拦）', async () => {
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'missing' })))
  try {
    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, `远端没有密文时明文通道必须照常工作 :: ${JSON.stringify(report)}`)
    assert.ok(harness.provider.writes() > 0, '明文通道必须真的把对象写出去')
    assert.deepEqual(
      harness.provider.peek('settings/a.json'),
      BODY,
      '明文通道写出的字节必须与明文逐字节一致（没有被误加一层密）',
    )
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('y) ISSUE-186：加密判定零额外远端读取（读次数 = 观测自己那一次）', async () => {
  // 真实观测链：远端没有清单 ⇒ 明文通道；判定不得为了「看远端有没有密文」再读一趟。
  const { runtime, harness } = await makeHarness(fakeObserver(async () => ({ status: 'missing' })), {
    observerFactory: undefined,
  })
  let manifestReads = 0
  const readOriginal = harness.provider.read.bind(harness.provider)
  harness.provider.read = async (ref) => {
    if (ref.key === 'manifest.json') manifestReads += 1
    return await readOriginal(ref)
  }
  try {
    const [task] = await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    assert.ok(task !== undefined)
    const request = await runtime.buildRequestFor(task)
    assert.equal(request.encrypted, false, '远端无密文 + 无密码 = 明文通道')
    assert.equal(
      manifestReads,
      1,
      '一次 buildRequest 只许有一次清单读（观测自己那次）；多于 1 就说明加密判定另打了一趟远端',
    )
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('T3：runtime onConflict/onPathConverged 接入冲突状态机：v2 记录 → pending → 下一轮收敛', async () => {
  const initialManifest = snapshotOf(
    { 'skills/a.md': 'remote-R' },
    { groupId: 'default', providerId: 'provider-a' },
  )
  const observer = fakeObserver(async () => ({ status: 'ok', manifest: initialManifest }))
  const local = mutableLocalSource({ 'skills/a.md': 'local-L' })
  const { runtime, harness } = await makeHarness(observer, { local: local.source })
  try {
    harness.provider.seed('manifest.json', writeManifestV2(initialManifest))
    harness.provider.seed('skills/a.md', enc('remote-R'))
    await createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN }).write(
      'default',
      snapshotOf({ 'skills/a.md': 'base' }, { groupId: 'default', providerId: 'provider-a', deviceId: 'device-local' }),
    )

    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report1 = await runtime.runOnce()
    assert.equal(report1.succeeded, 0, '第一轮检测到冲突不得判成功')

    const conflictStore = createSyncV2ConflictStore({ syncDir: harness.dir })
    const opened = await conflictStore.get('skills/a.md')
    assert.equal(opened?.schemaVersion, 2)
    assert.equal(opened?.state, 'open')
    const rawFile = JSON.parse(
      await readFile(join(harness.dir, 'v2', 'conflicts.json'), 'utf8'),
    ) as { schema: string }
    assert.equal(rawFile.schema, 'dcm-sync-v2-conflicts-v2', 'runtime onConflict 必须写 v2 冲突库')

    const pending = await conflictStore.setPending(
      'skills/a.md',
      {
        choice: 'keep-local',
        planId: opened!.conflictId,
        conflictId: opened!.conflictId,
        recordedTriple: {
          reason: opened!.reason,
          ancestor: opened!.ancestor,
          local: opened!.local,
          remote: opened!.remote,
        },
        requestedAt: '2026-12-13T00:01:00.000Z',
      },
      { planId: opened!.conflictId },
    )
    assert.equal(pending.kind, 'ok')

    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await runtime.runOnce()
    assert.equal(report2.succeeded, 1, `pending 下一轮应收敛 :: ${JSON.stringify(report2)}`)
    const L = hashBytes(enc('local-L'))
    assert.equal(hashBytes(local.store.get('skills/a.md')!), L)
    assert.equal(hashBytes(harness.provider.peek('skills/a.md')!), L)
    const parsed = readManifestV2(harness.provider.peek('manifest.json') ?? null)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(parsed.manifest.objects['skills/a.md']?.hash, L)
    }
    const baseline = await runtime.baseline()
    assert.equal(baseline?.objects['skills/a.md']?.hash, L)
    assert.equal(await conflictStore.get('skills/a.md'), null, 'onPathConverged 已清除 pending 记录')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('T5：每轮每 group 只 mint 一次 ObservationHandle，同轮多任务共享 pin/manifestHash', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-handle-'))
  const baseProvider = fakeProvider()
  let pinAcquires = 0
  let pin: { kind: 'git-commit'; oid: string } | undefined
  const provider = Object.assign(baseProvider, {
    get defaultReadPin() {
      return pin
    },
    async openRemotePin() {
      pinAcquires += 1
      pin = { kind: 'git-commit', oid: 'a'.repeat(40) }
      return pin
    },
  })
  let observes = 0
  const observer = fakeObserver(async () => {
    observes += 1
    return { status: 'ok', manifest: emptyRemoteManifest() }
  })
  const runtime = await makeSyncV2Runtime({
    syncDir: dir,
    adapters: [],
    host: {} as HostContext,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => observer,
    local: localSource(),
  })
  try {
    provider.seed('manifest.json', writeManifestV2(emptyRemoteManifest()))
    // 同一 group 的两条不同意图任务（manual + auto），一轮内都被消费。
    await runtime.enqueue({ sections: ['settings'], trigger: 'manual', direction: 'push' })
    await runtime.enqueue({ sections: ['settings'], trigger: 'timer', direction: 'push' })
    const report = await runtime.runOnce({ maxTasks: 2 })
    assert.equal(report.claimed, 2)
    assert.equal(report.succeeded, 2)
    assert.equal(observes, 1, '同轮同 group 只观测一次（manifestHash 只取一次）')
    assert.equal(pinAcquires, 1, '同轮同 group 只建立一次 pin（显式传入 handle.pin）')
    assert.equal(pin?.kind, 'git-commit')
    const tasks = await runtime.queue.list()
    assert.ok(tasks.every((task) => task.state === 'succeeded'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/* ------------------------------------------------------------------ */
/* M3：Git batch CAS 重试不得 openRemotePin 清掉未 flush 的暂存对象      */
/* ------------------------------------------------------------------ */

function m3Git(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout, stderr) => {
        if (err !== null) {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr)}`))
          return
        }
        resolve(String(stdout))
      },
    )
  })
}

function m3GitOut(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim()
}

function m3GitBuf(args: string[], cwd: string): Buffer {
  return execFileSync('git', args, {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }) as Buffer
}

class ConflictOnceManifestGitProvider extends GitProvider {
  injectConflict = true
  conflicts = 0
  pinAcquires = 0

  override async openRemotePin(): Promise<Awaited<ReturnType<GitProvider['openRemotePin']>>> {
    this.pinAcquires += 1
    return await super.openRemotePin()
  }

  override async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    if (key === 'manifest.json' && this.injectConflict) {
      this.injectConflict = false
      this.conflicts += 1
      throw new SyncTransportError('injected manifest CAS conflict', {
        kind: 'conflict',
        retryable: false,
        code: 'injected-manifest-conflict',
      })
    }
    return await super.write(key, body, opts)
  }
}

test('M3：真实裸仓+真实 GitProvider batch CAS 冲突重试成功（不调用 openRemotePin 清暂存对象，远端树含全部对象与清单）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-git-batch-cas-'))
  try {
    const bare = join(root, 'remote.git')
    await m3Git(['init', '--bare', '-q', bare], root)
    const syncDir = join(root, 'sync')
    const workdir = join(syncDir, 'v2', 'work')
    const provider = new ConflictOnceManifestGitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:m3-batch-cas',
    })
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: bare } }),
      gitWorkdir: workdir,
      providerFactory: () => provider,
      local: localSource(),
    })

    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 0, `CAS 冲突重试必须成功 :: ${JSON.stringify(report)}`)
    assert.equal(report.succeeded, 1)
    assert.equal(report.manifestCasAttempts, 2, '一次冲突后重观测重算再试')
    assert.equal(provider.conflicts, 1, '注入的清单 CAS 冲突确实发生一次')
    assert.equal(provider.pinAcquires, 1, '重试路径不得再次 openRemotePin（其 reconcile 会 reset/clean 清掉 batch 暂存对象）')

    // 最终远端树：对象与清单都在，对象字节 hash 与清单一致，无缺失引用。
    const tree = m3GitOut(
      ['--git-dir', bare, 'ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH],
      root,
    ).split('\n').filter(Boolean).sort()
    assert.ok(tree.includes('objects/settings/a.json'), `远端树缺对象 :: ${tree.join(',')}`)
    assert.ok(tree.includes('objects/manifest.json'), `远端树缺清单 :: ${tree.join(',')}`)
    const manifestBytes = m3GitBuf(
      ['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/manifest.json`],
      root,
    )
    const parsed = readManifestV2(manifestBytes)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      const entry = parsed.manifest.objects['settings/a.json']
      assert.ok(entry !== undefined, '远端清单必须引用已暂存对象')
      const objectBytes = m3GitBuf(
        ['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/settings/a.json`],
        root,
      )
      assert.equal(hashBytes(objectBytes), entry.hash, '远端对象字节 hash 必须与清单一致')
      assert.equal(hashBytes(objectBytes), BODY_HASH, '推送对象字节必须是本机对象原字节')
      for (const path of Object.keys(parsed.manifest.objects)) {
        assert.ok(
          tree.includes(`objects/${path}`),
          `清单引用的对象缺失：${path}`,
        )
      }
    }
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})

test('runtime 轮首回收：崩溃残留与超限旧账本被清，base-blobs 按基线根集合回收', async () => {
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: emptyRemoteManifest() })),
    {
      ledgerRetention: { maxTxCount: 1, maxBytes: 256 * 1024 * 1024, minBlobAgeMs: 0 },
      baseBlobMinAgeMs: 0,
    },
  )
  try {
    harness.provider.seed('manifest.json', writeManifestV2(emptyRemoteManifest()))
    const root = join(harness.dir, 'v2')
    const ledger = createSyncV2Ledger({ syncDir: harness.dir })
    const seed = async (txId: string, before: string, mtimeMs: number): Promise<string> => {
      const beforeHash = await ledger.putBlob(enc(before))
      await ledger.appendRecord(txId, {
        seq: 1,
        txId,
        at: new Date(mtimeMs).toISOString(),
        path: `skills/${txId}.md`,
        beforeHash,
        afterHash: hashBytes(enc(`${txId}-after`)),
        source: 'remote',
      })
      await ledger.commitTx(txId)
      const done = join(root, 'ledger', `${txId}.done`)
      const seconds = mtimeMs / 1000
      await utimes(done, seconds, seconds)
      return beforeHash
    }
    const olderBlob = await seed('tx-older', 'older-before', Date.now() - 200_000)
    const newerBlob = await seed('tx-newer', 'newer-before', Date.now() - 100_000)
    const crashBlob = await ledger.putBlob(enc('crash-before'))
    await writeFile(
      join(root, 'ledger', 'tx-crash.jsonl'),
      `${JSON.stringify({
        seq: 1,
        txId: 'tx-crash',
        at: '2026-12-18T00:00:00.000Z',
        path: 'skills/crash.md',
        beforeHash: crashBlob,
        afterHash: hashBytes(enc('crash-after')),
        source: 'remote',
      })}\n`,
    )
    const oldBaseHex = hashBytes(enc('old-ancestor')).slice('sha256:'.length)
    await mkdir(join(root, 'base-blobs'), { recursive: true })
    await writeFile(join(root, 'base-blobs', oldBaseHex), enc('old-ancestor'))

    await runtime.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, JSON.stringify(report))

    assert.equal((await ledger.listCommittedTxIds()).length, 1, '轮首/轮末回收后只留 1 条最新事务')
    assert.equal(await ledger.readRecords('tx-older'), null)
    assert.notEqual(await ledger.readRecords('tx-newer'), null)
    assert.equal(await ledger.readBlob(olderBlob), null, '被淘汰事务独占的 blob 应回收')
    assert.notEqual(await ledger.readBlob(newerBlob), null, '保留事务引用的 blob 必须存活')
    assert.equal(await ledger.readBlob(crashBlob), null)
    await assert.rejects(() => readFile(join(root, 'ledger', 'tx-crash.jsonl')))
    await assert.rejects(() => readFile(join(root, 'base-blobs', oldBaseHex)))
    const liveBaseHex = hashBytes(BODY).slice('sha256:'.length)
    const liveBase = await readFile(join(root, 'base-blobs', liveBaseHex))
    assert.equal(hashBytes(new Uint8Array(liveBase)), hashBytes(BODY), '本轮收敛写入的祖先字节必须被当前基线保住')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('runtime 轮末回收：一轮内两条事务时按上限保留 1 条', async () => {
  const shared = { 'settings/a.md': 'A0', 'skills/p.md': 'P0' }
  const local = mutableLocalSource(shared)
  const scopedLocal: LocalSectionSource = {
    ...local.source,
    async scan(section: SectionId) {
      const full = await local.source.scan(section)
      const prefix = `${section}/`
      const objects: Record<string, ObjectEntry> = {}
      for (const [p, entry] of Object.entries(full.manifest.objects)) {
        if (p.startsWith(prefix)) objects[p] = { ...entry, sectionId: section }
      }
      return { manifest: { ...full.manifest, objects }, read: full.read }
    },
  }
  const tagSection = (m: ManifestV2): ManifestV2 => {
    const objects: Record<string, ObjectEntry> = {}
    for (const [p, entry] of Object.entries(m.objects)) {
      const sid = p.startsWith('skills/') ? ('skills' as SectionId) : ('settings' as SectionId)
      objects[p] = { ...entry, sectionId: sid }
    }
    return { ...m, objects }
  }
  const baseline = tagSection(snapshotOf(shared))
  const remoteManifest = tagSection(snapshotOf({ 'settings/a.md': 'A1-remote', 'skills/p.md': 'P1-remote' }))
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: remoteManifest })),
    {
      local: scopedLocal,
      ledgerRetention: { maxTxCount: 1, maxBytes: 256 * 1024 * 1024, minBlobAgeMs: 0 },
    },
  )
  const store = createBaselineStore({ syncDir: harness.dir, origin: TEST_ORIGIN })
  await store.write('default', baseline)
  try {
    harness.provider.seed('settings/a.md', enc('A1-remote'))
    harness.provider.seed('skills/p.md', enc('P1-remote'))
    harness.provider.seed('manifest.json', writeManifestV2(remoteManifest))
    await runtime.enqueue({ sections: ['settings', 'skills'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 2, JSON.stringify(report))
    const ledger = createSyncV2Ledger({ syncDir: harness.dir })
    assert.equal((await ledger.listCommittedTxIds()).length, 1, '轮末 GC 必须把本轮两条事务压回上限 1')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('runtime base-blobs 回收：任一 baseline 读不出则跳过清理', async () => {
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: emptyRemoteManifest() })),
    { baseBlobMinAgeMs: 0 },
  )
  try {
    harness.provider.seed('manifest.json', writeManifestV2(emptyRemoteManifest()))
    const root = join(harness.dir, 'v2')
    await mkdir(join(root, 'baseline'), { recursive: true })
    await writeFile(join(root, 'baseline', 'zz-bad.json'), '{broken')
    await mkdir(join(root, 'base-blobs'), { recursive: true })
    const oldHex = hashBytes(enc('stale-ancestor')).slice('sha256:'.length)
    await writeFile(join(root, 'base-blobs', oldHex), enc('stale-ancestor'))

    await runtime.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, JSON.stringify(report))
    const kept = await readFile(join(root, 'base-blobs', oldHex))
    assert.equal(new TextDecoder().decode(kept), 'stale-ancestor', 'baseline 读不出时不得清 base-blobs')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('T11：明文通道 push 不触发完整性门（provider.checkIntegrity 零调用）且正常提交', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-plaintext-no-gate-'))
  const base = fakeProvider()
  let integrityCalls = 0
  const provider: FakeProvider = {
    ...base,
    async checkIntegrity() {
      integrityCalls += 1
      return 'ok'
    },
  }
  try {
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => fakeObserver(async () => ({ status: 'missing' })),
      local: localSource(),
    })
    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 0, JSON.stringify(report))
    assert.equal(report.succeeded, 1)
    assert.equal(integrityCalls, 0, '明文通道不得调用 provider.checkIntegrity（无加密门误触发）')
    assert.ok(provider.peek('manifest.json') !== undefined, '明文 push 必须正常写出远端 manifest')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T6：仅 DECRYPT 槽位时 buildRequest 放行 pull、拒绝 push/bidirectional，且零远端写入', async () => {
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'ok', manifest: emptyRemoteManifest() })),
    {
      credentials: {
        resolve: async (ref: string) => (ref.includes('DECRYPT') ? { value: 'decrypt-only-pass' } : undefined),
      },
    },
  )
  try {
    const [pullTask] = await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    assert.ok(pullTask !== undefined)
    const request = await runtime.buildRequestFor(pullTask)
    assert.equal(
      request.encrypted,
      false,
      '仅 DECRYPT + 远端无加密分区（undetermined，非 encrypted）：传入安全门的 encrypted 必须为 false',
    )
    assert.equal(request.direction, 'pull')

    for (const direction of ['push', 'bidirectional'] as const) {
      const [queued] = await runtime.enqueue({ sections: ['settings'], direction, trigger: 'manual' })
      assert.ok(queued !== undefined)
      await assert.rejects(
        () => runtime.buildRequestFor(queued),
        (error: unknown) => {
          assert.ok(error instanceof SyncTransportError)
          assert.equal(error.code, 'decrypt-only-write-forbidden')
          assert.equal(error.retryable, false)
          return true
        },
      )
    }
    assert.equal(harness.provider.writes(), 0, '拒绝发生在执行前，零远端写入')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('T6/F1：仅 DECRYPT + remoteMissing 仍拒绝写方向，pull 传 encrypted=false（不因缺远端放宽）', async () => {
  const { runtime, harness } = await makeHarness(
    fakeObserver(async () => ({ status: 'missing' })),
    {
      credentials: {
        resolve: async (ref: string) => (ref.includes('DECRYPT') ? { value: 'decrypt-only-pass' } : undefined),
      },
    },
  )
  try {
    const [pushTask] = await runtime.enqueue({ sections: ['settings'], direction: 'push', trigger: 'manual' })
    assert.ok(pushTask !== undefined)
    await assert.rejects(
      () => runtime.buildRequestFor(pushTask),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError)
        assert.equal(error.code, 'decrypt-only-write-forbidden')
        assert.equal(error.retryable, false)
        return true
      },
    )
    const [pullTask] = await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    assert.ok(pullTask !== undefined)
    const request = await runtime.buildRequestFor(pullTask)
    assert.equal(request.encrypted, false, '仅 DECRYPT + 无远端事实（undetermined）pull 传 encrypted=false')
    assert.equal(harness.provider.writes(), 0, '检查 buildRequest 阶段必须零远端写入')
  } finally {
    await rm(harness.dir, { recursive: true, force: true })
  }
})

test('M1/M3 补充：真实裸仓+真实 GitProvider 双向无变化轮零 Git 提交、远端字节不变、报告 changed:false', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-v2-runtime-git-noop-'))
  try {
    const bare = join(root, 'remote.git')
    await m3Git(['init', '--bare', '-q', bare], root)
    const manifest = snapshotOf({ 'settings/a.json': '{"a":1}' })
    const manifestBytes = writeManifestV2(manifest)
    const seed = join(root, 'seed')
    await m3Git(['init', '-q', '-b', GIT_V2_DEFAULT_BRANCH, seed], root)
    await m3Git(['config', 'user.email', 't@t'], seed)
    await m3Git(['config', 'user.name', 't'], seed)
    await mkdir(join(seed, 'objects', 'settings'), { recursive: true })
    await writeFile(join(seed, 'objects', 'settings', 'a.json'), BODY)
    await writeFile(join(seed, 'objects', 'manifest.json'), manifestBytes)
    await m3Git(['add', '-A'], seed)
    await m3Git(['commit', '-q', '-m', 'seed noop fixture'], seed)
    await m3Git(['push', '-q', bare, `HEAD:refs/heads/${GIT_V2_DEFAULT_BRANCH}`], seed)

    const syncDir = join(root, 'sync')
    const workdir = join(syncDir, 'v2', 'work')
    await createBaselineStore({
      syncDir,
      origin: baselineOriginFor({ channel: 'git', repoUrl: bare, branch: 'auto', objectsRoot: 'objects' }),
    }).write('default', manifest)
    const provider = new GitProvider({
      workdir,
      repoUrl: bare,
      branch: GIT_V2_DEFAULT_BRANCH,
      isolatedBranch: true,
      id: 'git:m1-noop',
    })
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: bare } }),
      gitWorkdir: workdir,
      providerFactory: () => provider,
      local: mutableLocalSource({ 'settings/a.json': '{"a":1}' }).source,
    })
    const commitsBefore = m3GitOut(['--git-dir', bare, 'rev-list', '--count', GIT_V2_DEFAULT_BRANCH], root)
    const manifestBefore = m3GitBuf(
      ['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/manifest.json`],
      root,
    )

    await runtime.enqueue({ sections: ['settings'], direction: 'bidirectional', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(
      report.failed,
      0,
      JSON.stringify({ report, tasks: await runtime.queue.list() }),
    )
    assert.equal(report.succeeded, 1)
    assert.equal(report.changed, false, '无变化轮必须明确报告 changed:false')
    assert.equal(
      m3GitOut(['--git-dir', bare, 'rev-list', '--count', GIT_V2_DEFAULT_BRANCH], root),
      commitsBefore,
      '无变化轮不得产生新 Git 提交',
    )
    assert.deepEqual(
      m3GitBuf(['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/manifest.json`], root),
      manifestBefore,
      '远端 manifest 字节不变',
    )
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})
