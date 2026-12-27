/**
 * T3 冲突裁决 durable intent 状态机：S-01 三种 choice 的最终事实、S-24/H4 检测后本机变化、
 * 远端变化不覆盖、resolve 零用户写入，以及 `/conflict` 路由 404/409/兼容字段。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test, { describe } from 'node:test'

import type {
  ContentHash,
  ManifestV2,
  ObjectEntry,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import { SyncTransportError } from '../../transport.ts'
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { readManifestV2, writeManifestV2 } from '../model/manifest.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import type { SyncV2Runtime } from './runtime.ts'
import type { DetailedLister, LocalSectionSource } from './executor.ts'
import { baselineOriginFor, createBaselineStore, originBaselinePath } from './baseline-store.ts'
const TEST_ORIGIN = baselineOriginFor({ channel: 'git', repoUrl: '', branch: 'auto', objectsRoot: 'objects' })
import { createSyncV2ConflictStore, type StoredConflictRecord } from '../state/conflict-store.ts'
import { createSyncV2ConflictResolver } from '../state/conflict-resolution.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import type { LocalObjectObservation } from '../repair-contracts.ts'
import { syncV2Routes } from '../../../routes/sync-v2.ts'
import { routeSpecOf } from '../../../routes/kit.ts'
import type { WebRoute } from '../../../routes/kit.ts'
import { createSyncV2Engine } from './port.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const PATH = 'skills/a.md'

interface SharedRemote {
  readonly store: Map<string, Uint8Array>
  readonly versions: Map<string, number>
}

function makeSharedRemote(): SharedRemote {
  return { store: new Map(), versions: new Map() }
}

interface ProviderHooks {
  readonly capabilities?: readonly ProviderCapability[]
  readonly beforeWrite?: (key: string, body: Uint8Array, call: number, opts?: { ifMatch?: string; ifNoneMatch?: string }) => void
  readonly afterWrite?: (key: string, body: Uint8Array, call: number) => void
  readonly beforeRemove?: (key: string, call: number) => void
  readonly afterRemove?: (key: string, call: number) => void
  readonly afterList?: () => void
}

type FakeProvider = SyncProvider & DetailedLister & {
  readonly writeCalls: Map<string, number>
  readonly removeCalls: Map<string, number>
  readonly listCalls: () => number
}

function makeProvider(remote: SharedRemote, hooks: ProviderHooks = {}): FakeProvider {
  const caps = new Set<ProviderCapability>(hooks.capabilities ?? ['list', 'read', 'write', 'delete'])
  if (caps.has('conditional-write')) caps.add('object-version')
  const writeCalls = new Map<string, number>()
  const removeCalls = new Map<string, number>()
  let lists = 0
  const conflict = (message: string): SyncTransportError =>
    new SyncTransportError(message, { kind: 'conflict', retryable: false, code: 'provider-conflict' })
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities: caps,
    writeCalls,
    removeCalls,
    listCalls: () => lists,
    async connect(): Promise<void> {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities: caps }
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return [...remote.store.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({ key }))
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      lists += 1
      hooks.afterList?.()
      return {
        kind: 'ok',
        objects: [...remote.store.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({
            key,
            size: remote.store.get(key)?.byteLength ?? 0,
            ...(caps.has('object-version') ? { version: `v${remote.versions.get(key) ?? 0}` } : {}),
          })),
      }
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = remote.store.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }): Promise<RemoteObjectRef> {
      const call = (writeCalls.get(key) ?? 0) + 1
      writeCalls.set(key, call)
      hooks.beforeWrite?.(key, body, call, opts)
      if (caps.has('conditional-write')) {
        const currentVersion = `v${remote.versions.get(key) ?? 0}`
        if (opts?.ifNoneMatch === '*' && remote.store.has(key)) throw conflict(`create conflict: ${key}`)
        if (opts?.ifMatch !== undefined && opts.ifMatch !== currentVersion) {
          throw conflict(`ifMatch failed for ${key}: expected ${opts.ifMatch} actual ${currentVersion}`)
        }
      }
      remote.store.set(key, body)
      remote.versions.set(key, (remote.versions.get(key) ?? 0) + 1)
      hooks.afterWrite?.(key, body, call)
      return { key }
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      const call = (removeCalls.get(key) ?? 0) + 1
      removeCalls.set(key, call)
      hooks.beforeRemove?.(key, call)
      if (caps.has('conditional-write')) {
        const currentVersion = `v${remote.versions.get(key) ?? 0}`
        if (opts?.ifMatch !== undefined && opts.ifMatch !== currentVersion) {
          throw conflict(`remove ifMatch failed for ${key}: expected ${opts.ifMatch} actual ${currentVersion}`)
        }
      }
      remote.store.delete(key)
      remote.versions.set(key, (remote.versions.get(key) ?? 0) + 1)
      hooks.afterRemove?.(key, call)
    },
    async getVersion(key: string): Promise<string | undefined> {
      if (!caps.has('object-version')) return undefined
      if (!remote.store.has(key)) return undefined
      return `v${remote.versions.get(key) ?? 0}`
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

interface LocalDevice {
  readonly syncDir: string
  readonly source: LocalSectionSource
  readonly store: Map<string, Uint8Array>
  readonly writeCalls: Map<string, number>
  readonly removeCalls: Map<string, number>
}

function makeLocalDevice(
  syncDir: string,
  initial: Record<string, Uint8Array>,
  hooks: { readonly beforeRemove?: (path: string) => void } = {},
): LocalDevice {
  const store = new Map<string, Uint8Array>()
  for (const [path, bytes] of Object.entries(initial)) store.set(path, bytes)
  const writeCalls = new Map<string, number>()
  const removeCalls = new Map<string, number>()
  const source: LocalSectionSource = {
    async scan() {
      const objects: Record<string, ObjectEntry> = {}
      for (const [path, bytes] of store) {
        objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
      }
      const manifest: ManifestV2 = {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: 'local',
        providerId: 'local',
        deviceId: 'device-local',
        createdAt: '2026-12-04T00:00:00.000Z',
        generation: 1,
        parentGeneration: null,
        objects,
        tombstones: {},
        sections: {} as ManifestV2['sections'],
        capabilitiesUsed: ['list', 'read'],
      }
      return {
        manifest,
        async read(path) {
          const bytes = store.get(path)
          if (bytes === undefined) throw new Error(`missing local object: ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section, path, body, expectedHash) {
      writeCalls.set(path, (writeCalls.get(path) ?? 0) + 1)
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) {
        throw new SyncTransportError(`local object changed before write: ${path}`, {
          kind: 'conflict',
          retryable: false,
          code: 'provider-conflict',
        })
      }
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash) {
      removeCalls.set(path, (removeCalls.get(path) ?? 0) + 1)
      hooks.beforeRemove?.(path)
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) {
        throw new SyncTransportError(`local object changed before delete: ${path}`, {
          kind: 'conflict',
          retryable: false,
          code: 'provider-conflict',
        })
      }
      store.delete(path)
    },
  }
  return { syncDir, source, store, writeCalls, removeCalls }
}

function objectEntry(path: string, bytes: Uint8Array): ObjectEntry {
  return { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
}

function manifestOf(
  files: Readonly<Record<string, Uint8Array>>,
  overrides: Partial<ManifestV2> = {},
): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  for (const [path, bytes] of Object.entries(files)) objects[path] = objectEntry(path, bytes)
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    providerId: 'provider-a',
    deviceId: 'remote-device',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
    ...overrides,
  }
}

function indexOfDevice(device: LocalDevice): { query(path: string): Promise<LocalObjectObservation> } {
  return {
    async query(path: string): Promise<LocalObjectObservation> {
      const bytes = device.store.get(path)
      if (bytes === undefined) {
        return { kind: 'not-found', path: path as never, sectionId: 'skills' as SectionId }
      }
      return {
        kind: 'found',
        path: path as never,
        sectionId: 'skills' as SectionId,
        storage: 'file',
        hash: hashBytes(bytes),
        size: bytes.byteLength,
      }
    },
  }
}

function observeRemoteFrom(remote: SharedRemote) {
  return async (path: string): Promise<
    { kind: 'found'; hash: string } | { kind: 'absent' } | { kind: 'undetermined'; reason?: string }
  > => {
    const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
    if (parsed.kind === 'missing') return { kind: 'absent' }
    if (parsed.kind !== 'ok') return { kind: 'undetermined', reason: parsed.reason }
    const entry = parsed.manifest.objects[path]
    return entry === undefined ? { kind: 'absent' } : { kind: 'found', hash: entry.hash }
  }
}

function remoteObserver(remote: SharedRemote): CapabilityAwareObserver {
  return {
    capabilities: () => ['list', 'read', 'write', 'delete'],
    async observe() {
      const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
      if (parsed.kind === 'missing') return { status: 'missing' as const }
      if (parsed.kind !== 'ok') return { status: 'corrupt' as const, reason: 'unparsable' as const }
      return { status: 'ok' as const, manifest: parsed.manifest }
    },
  }
}

async function makeRuntime(
  device: LocalDevice,
  remote: SharedRemote,
  hooks: ProviderHooks = {},
): Promise<SyncV2Runtime> {
  return await makeSyncV2Runtime({
    syncDir: device.syncDir,
    adapters: [] as readonly ConfigAdapter<unknown>[],
    host: {} as HostContext,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: device.syncDir,
    providerFactory: () => makeProvider(remote, hooks),
    observerFactory: () => remoteObserver(remote),
    local: device.source,
  })
}

async function seedConflictScenario(options: {
  readonly path?: string
  readonly ancestor: string
  readonly local: string
  readonly remoteHash: string
}): Promise<{
  readonly dir: string
  readonly remote: SharedRemote
  readonly device: LocalDevice
  readonly runtime: SyncV2Runtime
  readonly conflictStore: ReturnType<typeof createSyncV2ConflictStore>
  readonly resolver: ReturnType<typeof createSyncV2ConflictResolver>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-sm-'))
  const path = options.path ?? PATH
  const ancestorBytes = enc(options.ancestor)
  const localBytes = enc(options.local)
  const remoteBytes = enc(options.remoteHash)
  const remote = makeSharedRemote()
  remote.store.set('skills/a.md', remoteBytes)
  remote.store.set('manifest.json', writeManifestV2(manifestOf({ [path]: remoteBytes })))
  const device = makeLocalDevice(dir, { [path]: localBytes })
  await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write(
    'default',
    manifestOf({ [path]: ancestorBytes }, { deviceId: 'device-local' }),
  )
  const runtime = await makeRuntime(device, remote)
  // Round 1：检测到双方修改冲突
  await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
  const report = await runtime.runOnce()
  assert.equal(report.claimed, 1, '第一轮应消费冲突检测任务')
  const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
  const stored = await conflictStore.get(path)
  assert.equal(stored?.state, 'open', '第一轮后应落一条 open 冲突记录')
  assert.notEqual(stored?.local?.hash, stored?.remote?.hash)
  const resolver = createSyncV2ConflictResolver({
    conflictStore,
    localObjectIndex: indexOfDevice(device),
    observeRemote: observeRemoteFrom(remote),
  })
  return { dir, remote, device, runtime, conflictStore, resolver }
}

async function treeHash(root: string, excludeRel: string): Promise<string> {
  const parts: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      const rel = relative(root, full).replaceAll('\\', '/')
      if (rel === excludeRel) continue
      if (entry.isDirectory()) {
        await walk(full)
      } else {
        parts.push(`${rel}:${hashBytes(new Uint8Array(await readFile(full)))}`)
      }
    }
  }
  await walk(root)
  return parts.sort().join('\n')
}

async function factsOf(device: LocalDevice, remote: SharedRemote): Promise<{
  readonly local: string
  readonly remote: string
  readonly manifest: string
  readonly baseline: string
}> {
  const local = [...device.store.entries()]
    .map(([path, bytes]) => `${path}:${hashBytes(bytes)}`)
    .sort()
    .join('\n')
  const remoteFacts = [...remote.store.entries()]
    .map(([key, bytes]) => `${key}:${hashBytes(bytes)}`)
    .sort()
    .join('\n')
  const manifestBytes = remote.store.get('manifest.json')
  const baselineBytes = await readFile(originBaselinePath(device.syncDir, 'default', TEST_ORIGIN)).catch(() => null)
  return {
    local,
    remote: remoteFacts,
    manifest: manifestBytes === undefined ? '' : hashBytes(manifestBytes),
    baseline: baselineBytes === null ? '' : hashBytes(new Uint8Array(baselineBytes)),
  }
}

function remoteManifestOf(remote: SharedRemote): ManifestV2 {
  const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
  assert.equal(parsed.kind, 'ok', '远端 manifest 必须可读')
  return parsed.manifest
}

describe('conflict-state-machine', { concurrency: 6 }, () => {
test('S-01 keep-local：resolve 只写 pending；下一轮本机/远端/manifest/baseline 一致并清冲突', async () => {
  const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
  try {
    const [item] = await s.resolver.list()
    assert.ok(item !== undefined)
    const before = await factsOf(s.device, s.remote)
    const conflictBefore = await readFile(join(s.dir, 'v2', 'conflicts.json'), 'utf8')
    const resolveResult = await s.resolver.resolve({ path: PATH, choice: 'keep-local', planId: item.planId })
    assert.equal(resolveResult.state, 'pending')
    assert.equal(resolveResult.conflictId, item.conflictId)
    const afterResolve = await factsOf(s.device, s.remote)
    assert.deepEqual(afterResolve, before, 'resolve 不得写用户文件/远端对象/manifest/baseline')
    assert.notEqual(await readFile(join(s.dir, 'v2', 'conflicts.json'), 'utf8'), conflictBefore)
    assert.equal((await s.conflictStore.get(PATH))?.state, 'resolved-pending')

    await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await s.runtime.runOnce()
    assert.equal(report.succeeded, 1, '下一轮应消费 pending 并成功收敛')
    const L = hashBytes(enc('local-L'))
    assert.equal(hashBytes(s.device.store.get(PATH)!), L, '本机字节保持 L')
    assert.equal(hashBytes(s.remote.store.get('skills/a.md')!), L, '远端对象字节=L')
    const manifest = remoteManifestOf(s.remote)
    assert.equal(manifest.objects[PATH]?.hash, L, '远端 manifest objects[path]=L')
    const baseline = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH]?.hash, L, 'baseline 推进到共同值 L')
    assert.equal(await s.conflictStore.get(PATH), null, '冲突记录已清除')
  } finally {
    await rm(s.dir, { recursive: true, force: true })
  }
})

test('S-01 use-remote：下一轮本机=R，远端/manifest/baseline 一致，冲突清除', async () => {
  const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
  try {
    const [item] = await s.resolver.list()
    const before = await factsOf(s.device, s.remote)
    await s.resolver.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId })
    assert.deepEqual(await factsOf(s.device, s.remote), before, 'resolve 不写本机/远端')

    await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await s.runtime.runOnce()
    assert.equal(report.succeeded, 1)
    const R = hashBytes(enc('remote-R'))
    assert.equal(hashBytes(s.device.store.get(PATH)!), R, '本机被恢复为 R')
    assert.equal(hashBytes(s.remote.store.get('skills/a.md')!), R, '远端保持 R')
    const manifest = remoteManifestOf(s.remote)
    assert.equal(manifest.objects[PATH]?.hash, R)
    const baseline = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH]?.hash, R)
    assert.equal(await s.conflictStore.get(PATH), null)
  } finally {
    await rm(s.dir, { recursive: true, force: true })
  }
})

test('S-01 delete：下一轮两侧都不存在，manifest 落墓碑、baseline 移除、冲突清除', async () => {
  const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
  try {
    const [item] = await s.resolver.list()
    const before = await factsOf(s.device, s.remote)
    await s.resolver.resolve({ path: PATH, choice: 'delete', planId: item!.planId })
    assert.deepEqual(await factsOf(s.device, s.remote), before)

    await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await s.runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.equal(s.device.store.has(PATH), false, '本机对象被删除')
    assert.equal(s.remote.store.has('skills/a.md'), false, '远端对象被删除')
    const manifest = remoteManifestOf(s.remote)
    assert.equal(manifest.objects[PATH], undefined)
    assert.ok(manifest.tombstones[PATH] !== undefined, '远端 manifest 落墓碑')
    const baseline = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH], undefined)
    assert.equal(await s.conflictStore.get(PATH), null)
  } finally {
    await rm(s.dir, { recursive: true, force: true })
  }
})

test('S-24/H4：检测后本机被改/删除，use-remote 与删除分支的 resolve 旧 planId 拒绝（409 语义）；keep-local 允许非空更新', async () => {
  for (const mutation of ['modified', 'deleted'] as const) {
    const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
    try {
      const [item] = await s.resolver.list()
      const localBeforeContent = mutation === 'modified' ? 'local-L2' : undefined
      if (mutation === 'modified') s.device.store.set(PATH, enc('local-L2'))
      else s.device.store.delete(PATH)
      const before = await factsOf(s.device, s.remote)
      const conflictBeforeBytes = await readFile(join(s.dir, 'v2', 'conflicts.json'), 'utf8')
      await assert.rejects(
        () => s.resolver.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId }),
        (err: unknown) => (err as { code?: unknown }).code === 'conflict-plan-changed',
      )
      assert.deepEqual(await factsOf(s.device, s.remote), before, '拒绝路径无额外写入')
      assert.equal(await readFile(join(s.dir, 'v2', 'conflicts.json'), 'utf8'), conflictBeforeBytes)
      const still = await s.conflictStore.get(PATH)
      assert.equal(still?.state, 'open', '冲突记录不得被静默清除')
      assert.equal(still?.intent, undefined)
      assert.equal(s.device.store.get(PATH) === undefined ? undefined : new TextDecoder().decode(s.device.store.get(PATH)), localBeforeContent)
    } finally {
      await rm(s.dir, { recursive: true, force: true })
    }
  }

  // keep-local：本机被删除（存在性反转）仍拒绝；本机仍非空（L -> L2）且远端未变时允许刷新并写入 pending
  const sDel = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
  try {
    const [item] = await sDel.resolver.list()
    sDel.device.store.delete(PATH)
    await assert.rejects(
      () => sDel.resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId }),
      (err: unknown) => (err as { code?: unknown }).code === 'conflict-plan-changed',
    )
  } finally {
    await rm(sDel.dir, { recursive: true, force: true })
  }

  const sMod = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
  try {
    const [item] = await sMod.resolver.list()
    sMod.device.store.set(PATH, enc('local-L2'))
    const res = await sMod.resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId })
    assert.equal(res.state, 'pending')
    const stored = await sMod.conflictStore.get(PATH)
    assert.equal(stored?.intent?.recordedTriple.local?.hash, hashBytes(enc('local-L2')))
  } finally {
    await rm(sMod.dir, { recursive: true, force: true })
  }
})

test('S-24/场景 C：pending 后本机再次变化 → use-remote 重开 open 不覆盖新文件；keep-local（远端未变）以最新本机 L2 推送收敛', async () => {
  // 1) use-remote：本机变化必须重开，绝不拿旧 R 覆盖用户新编辑 L2
  {
    const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
    try {
      const [item] = await s.resolver.list()
      await s.resolver.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId })
      s.device.store.set(PATH, enc('local-L2'))
      const before = await factsOf(s.device, s.remote)
      const objectWritesBefore = s.remote.store.get('skills/a.md')
      const baselineBefore = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
      const localWritesBefore = s.device.writeCalls.get(PATH) ?? 0

      await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
      const report = await s.runtime.runOnce()
      assert.notEqual(report.succeeded, 1, 'use-remote: 受保护侧变化不得判成功')
      assert.deepEqual(await factsOf(s.device, s.remote), before, 'use-remote: 不得覆盖本机新文件或远端')
      assert.deepEqual(s.remote.store.get('skills/a.md'), objectWritesBefore)
      assert.equal(s.device.writeCalls.get(PATH) ?? 0, localWritesBefore, 'use-remote: 不得写本机对象')
      const baselineAfter = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
      assert.deepEqual(baselineAfter, baselineBefore, 'use-remote: 失败轮不推进基线')

      const reopened = await s.conflictStore.get(PATH)
      assert.equal(reopened?.state, 'open', 'use-remote: 冲突必须以 open 重开')
      assert.equal(reopened?.intent, undefined, 'use-remote: 旧 intent 不被继承')
      assert.equal(reopened?.superseded?.choice, 'use-remote')
      assert.equal(reopened?.superseded?.cause, 'state-changed')
      assert.equal(reopened?.local?.hash, hashBytes(enc('local-L2')))
      assert.equal(reopened?.remote?.hash, hashBytes(enc('remote-R')))
    } finally {
      await rm(s.dir, { recursive: true, force: true })
    }
  }

  // 2) keep-local（issue #247）：远端未变且本机仍非空（L -> L2）→ 以当前本机 L2 推送远端并收敛
  {
    const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
    try {
      const [item] = await s.resolver.list()
      await s.resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId })
      s.device.store.set(PATH, enc('local-L2'))

      await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
      const report = await s.runtime.runOnce()
      assert.equal(report.succeeded, 1, 'keep-local: 远端未变时应以当前本机 L2 成功收敛')
      assert.equal(new TextDecoder().decode(s.remote.store.get('skills/a.md')), 'local-L2')
      assert.equal(await s.conflictStore.get(PATH), null, 'keep-local: 收敛后清除冲突记录')
      const baselineAfter = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
      assert.equal(baselineAfter?.objects[PATH]?.hash, hashBytes(enc('local-L2')))
    } finally {
      await rm(s.dir, { recursive: true, force: true })
    }
  }
})

test('远端在检测后变化：resolve 拒绝；pending 后远端变化 → 重开不覆盖新远端（use-remote/keep-local）', async () => {
  for (const choice of ['use-remote', 'keep-local'] as const) {
    const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
    try {
      // 1) 检测后、resolve 前远端变化：resolve 复核远端事实 → conflict-plan-changed
      const remoteR2 = enc('remote-R2')
      s.remote.store.set('skills/a.md', remoteR2)
      s.remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteR2 })))
      await assert.rejects(
        async () => {
          const [item] = await s.resolver.list()
          await s.resolver.resolve({ path: PATH, choice, planId: item!.planId })
        },
        (err: unknown) => (err as { code?: unknown }).code === 'conflict-plan-changed',
      )
      const stillOpen = await s.conflictStore.get(PATH)
      assert.equal(stillOpen?.state, 'open')
      assert.equal(stillOpen?.intent, undefined)

      // 恢复冲突三元组，重新检测以拿到一致记录，再 resolve 成 pending
      const remoteR = enc('remote-R')
      s.remote.store.set('skills/a.md', remoteR)
      s.remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteR })))
      await s.conflictStore.resolve(PATH)
      await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
      await s.runtime.runOnce()
      const [item2] = await s.resolver.list()
      assert.ok(item2 !== undefined, '应重新检测到 open 冲突')
      await s.resolver.resolve({ path: PATH, choice, planId: item2.planId })

      // 2) pending 后远端被其他设备改成 R2 → 本轮不得覆盖
      s.remote.store.set('skills/a.md', enc('remote-R2'))
      const localBefore = s.device.store.get(PATH)!
      const beforeRemote = s.remote.store.get('skills/a.md')!
      await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
      const report = await s.runtime.runOnce()
      assert.notEqual(report.succeeded, 1)
      assert.deepEqual(s.device.store.get(PATH), localBefore, `${choice}: 本机不被覆盖`)
      assert.deepEqual(s.remote.store.get('skills/a.md'), beforeRemote, `${choice}: 新远端不被覆盖`)
      const reopened = await s.conflictStore.get(PATH)
      assert.equal(reopened?.state, 'open')
      assert.equal(reopened?.superseded?.cause, 'state-changed')
      assert.equal(reopened?.remote?.hash, hashBytes(enc('remote-R2')))
    } finally {
      await rm(s.dir, { recursive: true, force: true })
    }
  }
})

test('resolve 失败路径零用户写入（目录树/远端/基线快照一致）', async () => {
  const s = await seedConflictScenario({ ancestor: 'base', local: 'local-L', remoteHash: 'remote-R' })
  try {
    const [item] = await s.resolver.list()
    const beforeTree = await treeHash(s.dir, 'v2/conflicts.json')
    const beforeFacts = await factsOf(s.device, s.remote)
    await assert.rejects(
      () => s.resolver.resolve({ path: PATH, choice: 'use-remote', planId: 'conflict-0000000000000000' }),
      (err: unknown) => (err as { code?: unknown }).code === 'conflict-plan-changed',
    )
    assert.equal(await treeHash(s.dir, 'v2/conflicts.json'), beforeTree)
    assert.deepEqual(await factsOf(s.device, s.remote), beforeFacts)
    assert.equal((await s.conflictStore.get(PATH))?.state, 'open')
    assert.ok(item !== undefined)
  } finally {
    await rm(s.dir, { recursive: true, force: true })
  }
})

/* ------------------------------------------------ /conflict 路由兼容与 404/409 */
function routeByPath(routes: WebRoute[], path: string): WebRoute {
  const found = routes.find((route) => routeSpecOf(route)?.path === path)
  assert.ok(found !== undefined, 'route missing: ' + path)
  return found
}

function fakeRequest(body: string): import('node:http').IncomingMessage {
  const req = {
    method: 'POST',
    url: '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      yield Buffer.from(body, 'utf8')
    },
  }
  return req as unknown as import('node:http').IncomingMessage
}

function fakeResponse(): {
  res: import('node:http').ServerResponse
  status: () => number
  json: () => Record<string, unknown>
  raw: () => string
} {
  const state = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status
      this.headersSent = true
      return this
    },
    end(payload?: string) {
      state.body = payload ?? ''
      return this
    },
  }
  return {
    res: res as unknown as import('node:http').ServerResponse,
    status: () => state.status,
    json: () => JSON.parse(state.body) as Record<string, unknown>,
    raw: () => state.body,
  }
}

test('POST /conflict：resolve 响应保留兼容字段并新增 state/conflictId；404/409 映射不变', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-route-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir })
    const hash = (text: string): ContentHash => hashBytes(enc(text))
    await store.record({
      path: PATH,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: hash('base'), modifiedAt: null },
      local: { hash: hash('local-L'), modifiedAt: null },
      remote: { hash: hash('remote-R'), modifiedAt: null },
    })
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: {
        query: async () => ({
          kind: 'found',
          path: PATH,
          sectionId: 'skills' as SectionId,
          storage: 'file',
          hash: hash('local-L'),
          size: 7,
        }),
      },
      observeRemote: async () => ({ kind: 'found', hash: hash('remote-R') }),
    })
    const engine = createSyncV2Engine({
      queue: { list: async () => [], cancel: async () => undefined },
      listConflicts: () => resolver.list(),
      resolveConflict: (input) => resolver.resolve(input),
    })
    const gates: string[] = []
    const env = {
      syncDir: dir,
      msg: (key: string) => key,
      withMutationGate: (op: string, handler: unknown) => {
        gates.push(op)
        return handler
      },
      syncV2Engine: engine,
    } as never
    const route = routeByPath(syncV2Routes(env), '/api/dsh-config-manager/sync/v2/conflict')
    const call = async (body: unknown) => {
      const captured = fakeResponse()
      await route.handler(fakeRequest(JSON.stringify(body)), captured.res)
      return { status: captured.status(), body: captured.json() }
    }

    const [item] = await resolver.list()
    const ok = await call({ action: 'resolve', path: PATH, choice: 'keep-local', planId: item!.planId })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    const data = ok.body['data'] as Record<string, unknown>
    assert.equal(data['path'], PATH)
    assert.equal(data['choice'], 'keep-local')
    assert.equal(data['planId'], item!.planId)
    assert.equal(typeof data['resolvedAt'], 'string')
    assert.equal(data['state'], 'pending')
    assert.equal(data['conflictId'], item!.conflictId)
    assert.deepEqual(gates, ['sync-v2-conflict-resolve'])

    // 不存在路径 → 404
    const missing = await call({
      action: 'resolve',
      path: 'skills/missing.md',
      choice: 'delete',
      planId: 'conflict-0000000000000000',
    })
    assert.equal(missing.status, 404)

    // 记录三元组变化（planId 失配）→ 409 plan-changed
    await store.record({
      path: PATH,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:05:00.000Z',
      ancestor: { hash: hash('base'), modifiedAt: null },
      local: { hash: hash('local-L'), modifiedAt: null },
      remote: { hash: hash('remote-R2'), modifiedAt: null },
    })
    const stale = await call({ action: 'resolve', path: PATH, choice: 'keep-local', planId: item!.planId })
    assert.equal(stale.status, 409)
    assert.equal(stale.body['detail'], 'plan-changed')

    // 本机事实变化（同一记录、旧 planId 但盘面不符）→ 409
    await store.record({
      path: PATH,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:06:00.000Z',
      ancestor: { hash: hash('base'), modifiedAt: null },
      local: { hash: hash('local-changed'), modifiedAt: null },
      remote: { hash: hash('remote-R2'), modifiedAt: null },
    })
    const [item2] = await resolver.list()
    const changed = await call({ action: 'resolve', path: PATH, choice: 'keep-local', planId: item2!.planId })
    assert.equal(changed.status, 409, 'local index mismatch must map to 409')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/* ------------------------------------------------ ADR-014 共享根分区归属 */

function ownedManifest(path: string, bytes: Uint8Array, owner: SectionId): ManifestV2 {
  const base = manifestOf({ [path]: bytes })
  const entry = { ...base.objects[path]!, sectionId: owner }
  return { ...base, objects: { [path]: entry } }
}

interface SharedRootLocal {
  readonly source: LocalSectionSource
  readonly files: Map<SectionId, Map<string, Uint8Array>>
  readonly writeCalls: Map<string, number>
  readonly removeCalls: Map<string, number>
}

function makeSharedRootLocal(
  initial: Partial<Record<SectionId, Record<string, Uint8Array>>>,
): SharedRootLocal {
  const files = new Map<SectionId, Map<string, Uint8Array>>()
  for (const [section, entries] of Object.entries(initial)) {
    if (entries === undefined) continue
    const map = new Map<string, Uint8Array>()
    for (const [path, bytes] of Object.entries(entries)) map.set(path, bytes)
    files.set(section as SectionId, map)
  }
  const writeCalls = new Map<string, number>()
  const removeCalls = new Map<string, number>()
  const mapOf = (section: SectionId): Map<string, Uint8Array> => {
    let map = files.get(section)
    if (map === undefined) {
      map = new Map()
      files.set(section, map)
    }
    return map
  }
  const source: LocalSectionSource = {
    async scan(section) {
      const map = mapOf(section)
      const objects: Record<string, ObjectEntry> = {}
      for (const [path, bytes] of map) {
        objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
      }
      const manifest: ManifestV2 = {
        ...manifestOf({}),
        objects,
        groupId: 'local',
        providerId: 'local',
        deviceId: 'device-local',
      }
      return {
        manifest,
        async read(path) {
          const bytes = map.get(path)
          if (bytes === undefined) throw new Error(`missing local object: ${path}`)
          return bytes
        },
      }
    },
    async writeObject(section, path, body, expectedHash) {
      writeCalls.set(`${section}:${path}`, (writeCalls.get(`${section}:${path}`) ?? 0) + 1)
      const map = mapOf(section)
      const current = map.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) {
        throw new SyncTransportError(`local object changed before write: ${path}`, {
          kind: 'conflict',
          retryable: false,
          code: 'provider-conflict',
        })
      }
      map.set(path, body)
    },
    async removeObject(section, path, expectedHash) {
      removeCalls.set(`${section}:${path}`, (removeCalls.get(`${section}:${path}`) ?? 0) + 1)
      const map = mapOf(section)
      const current = map.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) {
        throw new SyncTransportError(`local object changed before delete: ${path}`, {
          kind: 'conflict',
          retryable: false,
          code: 'provider-conflict',
        })
      }
      map.delete(path)
    },
  }
  return { source, files, writeCalls, removeCalls }
}

test('ADR-014 共享根归属：非属主 root Section 不消费/不清理/不 supersede；属主收敛最终事实', async () => {
  const pairs = [
    { owner: 'pluginAssets' as const, nonOwner: 'pluginData' as const },
    { owner: 'customData' as const, nonOwner: 'pluginFiles' as const },
  ]
  for (const pair of pairs) {
    for (const mode of ['open', 'keep-local', 'use-remote', 'delete'] as const) {
      const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-shared-owner-'))
      try {
        const sharedPath = 'notes/shared.txt'
        const Lbytes = enc('local-L')
        const Rbytes = enc('remote-R')
        const ancestorBytes = enc('base')
        const remote = makeSharedRemote()
        remote.store.set(sharedPath, Rbytes)
        remote.store.set('manifest.json', writeManifestV2(ownedManifest(sharedPath, Rbytes, pair.owner)))
        const local = makeSharedRootLocal({ [pair.owner]: { [sharedPath]: Lbytes } })
        await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write(
          'default',
          ownedManifest(sharedPath, ancestorBytes, pair.owner),
        )
        let remoteWriteKeys: string[] = []
        let remoteRemoveKeys: string[] = []
        const runtime = await makeRuntime(
          {
            syncDir: dir,
            source: local.source,
            store: new Map(),
            writeCalls: local.writeCalls,
            removeCalls: local.removeCalls,
          },
          remote,
          {
            beforeWrite: (key) => {
              remoteWriteKeys.push(key)
            },
            beforeRemove: (key) => {
              remoteRemoveKeys.push(key)
            },
          },
        )

        // Round 1：属主任务检测到冲突，上报必须带 item.sectionId
        await runtime.enqueue({ sections: [pair.owner], direction: 'bidirectional' })
        const round1 = await runtime.runOnce()
        assert.notEqual(round1.succeeded, 1, `${pair.owner}/${mode}: 冲突轮不得成功`)
        const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
        const opened = await conflictStore.get(sharedPath)
        assert.equal(opened?.state, 'open')
        assert.equal(opened?.sectionId, pair.owner, 'record/onConflict 必须持久化属主 sectionId')
        assert.equal(opened?.local?.hash, hashBytes(Lbytes))
        assert.equal(opened?.remote?.hash, hashBytes(Rbytes))
        if (mode !== 'open') {
          const pending = await conflictStore.setPending(
            sharedPath,
            {
              choice: mode,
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
        }
        const conflictBefore = await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8')
        const manifestBefore = remote.store.get('manifest.json')!
        const remoteObjectBefore = remote.store.get(sharedPath)!
        remoteWriteKeys = []
        remoteRemoveKeys = []

        // 1) 非属主单独执行（pull，避免普通 manifest 收尾干扰）：零写删、零记录变化
        await runtime.enqueue({ sections: [pair.nonOwner], direction: 'pull' })
        await runtime.runOnce()
        assert.equal(local.writeCalls.size, 0, `${pair.nonOwner}/${mode}: 非属主不得写本机`)
        assert.equal(local.removeCalls.size, 0, `${pair.nonOwner}/${mode}: 非属主不得删本机`)
        assert.deepEqual(remoteWriteKeys, [], `${pair.nonOwner}/${mode}: 非属主不得调用 provider.write`)
        assert.deepEqual(remoteRemoveKeys, [], `${pair.nonOwner}/${mode}: 非属主不得调用 provider.remove`)
        assert.equal(local.files.get(pair.nonOwner)?.size ?? 0, 0, '非属主本机文件集合不得变化')
        assert.equal(await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8'), conflictBefore, '非属主不得清记录/supersede/改写')
        assert.equal(remote.store.get(sharedPath)?.byteLength, remoteObjectBefore.byteLength)
        assert.equal(hashBytes(remote.store.get(sharedPath)!), hashBytes(remoteObjectBefore))
        assert.equal(hashBytes(remote.store.get('manifest.json')!), hashBytes(manifestBefore))
        const afterNonOwner = await conflictStore.get(sharedPath)
        assert.equal(afterNonOwner?.sectionId, pair.owner)
        if (mode === 'open') {
          assert.equal(afterNonOwner?.state, 'open')
          assert.equal(afterNonOwner?.superseded, undefined)
        } else {
          assert.equal(afterNonOwner?.state, 'resolved-pending')
          assert.equal(afterNonOwner?.intent?.choice, mode)
          assert.equal(afterNonOwner?.superseded, undefined, '非属主不得把 pending 记为 superseded')
        }

        // 2) 同轮多 root Section：非属主 + 属主一起跑；属主正常消费并达成最终事实
        remoteWriteKeys = []
        remoteRemoveKeys = []
        await runtime.enqueue({ sections: [pair.nonOwner, pair.owner], direction: 'pull' })
        const round2 = await runtime.runOnce({ maxTasks: 2 })
        const L = hashBytes(Lbytes)
        const R = hashBytes(Rbytes)
        if (mode === 'open') {
          assert.notEqual(round2.failed, 0, 'owner 仍应报冲突（open 未被误清）')
          const still = await conflictStore.get(sharedPath)
          assert.equal(still?.state, 'open')
          assert.equal(still?.sectionId, pair.owner)
          assert.equal(still?.superseded, undefined)
          assert.equal(hashBytes(local.files.get(pair.owner)!.get(sharedPath)!), L)
          assert.equal(hashBytes(remote.store.get(sharedPath)!), R)
          assert.equal(remoteWriteKeys.includes(sharedPath), false, 'open 冲突不得写远端对象')
          assert.equal(remoteRemoveKeys.includes(sharedPath), false, 'open 冲突不得删远端对象')
        } else {
          assert.equal(round2.failed, 0, `${pair.owner}/${mode}: 属主应正常收敛`)
          assert.equal(await conflictStore.get(sharedPath), null, `${pair.owner}/${mode}: 冲突记录应清除`)
          const manifest = remoteManifestOf(remote)
          const baseline = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
          if (mode === 'keep-local') {
            assert.equal(hashBytes(local.files.get(pair.owner)!.get(sharedPath)!), L)
            assert.equal(hashBytes(remote.store.get(sharedPath)!), L)
            assert.equal(manifest.objects[sharedPath]?.hash, L)
            assert.equal(manifest.objects[sharedPath]?.sectionId, pair.owner)
            assert.equal(baseline?.objects[sharedPath]?.hash, L)
            assert.equal(baseline?.objects[sharedPath]?.sectionId, pair.owner)
            assert.equal(remoteWriteKeys.filter((key) => key === sharedPath).length, 1)
            assert.equal(remoteRemoveKeys.filter((key) => key === sharedPath).length, 0)
          } else if (mode === 'use-remote') {
            assert.equal(hashBytes(local.files.get(pair.owner)!.get(sharedPath)!), R)
            assert.equal(hashBytes(remote.store.get(sharedPath)!), R)
            assert.equal(manifest.objects[sharedPath]?.hash, R)
            assert.equal(baseline?.objects[sharedPath]?.hash, R)
            assert.equal(remoteWriteKeys.includes(sharedPath), false)
            assert.equal(remoteRemoveKeys.includes(sharedPath), false)
          } else {
            assert.equal(local.files.get(pair.owner)!.has(sharedPath), false)
            assert.equal(remote.store.has(sharedPath), false)
            assert.equal(manifest.objects[sharedPath], undefined)
            assert.ok(manifest.tombstones[sharedPath] !== undefined)
            assert.equal(baseline?.objects[sharedPath], undefined)
            assert.equal(remoteRemoveKeys.filter((key) => key === sharedPath).length, 1)
            assert.equal(remoteWriteKeys.includes(sharedPath), false)
          }
          assert.equal(local.writeCalls.has(`${pair.nonOwner}:${sharedPath}`), false, '非属主本机写入必须为 0')
          assert.equal(local.removeCalls.has(`${pair.nonOwner}:${sharedPath}`), false, '非属主本机删除必须为 0')
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  }
})

interface SingleSideScenario {
  readonly dir: string
  readonly remote: SharedRemote
  readonly device: LocalDevice
  readonly runtime: SyncV2Runtime
  readonly conflictStore: ReturnType<typeof createSyncV2ConflictStore>
  readonly removedRemoteKeys: readonly string[]
}

async function seedSingleSidePendingScenario(options: {
  readonly local: string | null
  readonly remoteHash: string | null
  readonly choice: 'keep-local' | 'use-remote' | 'delete'
  readonly capabilities?: readonly ProviderCapability[]
  readonly omitLocalRemove?: boolean
}): Promise<SingleSideScenario> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-single-side-'))
  const remote = makeSharedRemote()
  // remote 侧对象被删时，保留几个同基线对象，避免触发 R-01「远端对象骤降」安全门
  // （这不是本用例要验证的对象；只负责把远端对象数量维持在基线降幅阈值内）。
  const fillerPaths = options.remoteHash === null
    ? ['skills/keep-1.md', 'skills/keep-2.md', 'skills/keep-3.md']
    : []
  const fillerBytes = enc('keep')
  const remoteFiles: Record<string, Uint8Array> = {}
  if (options.remoteHash !== null) remoteFiles[PATH] = enc(options.remoteHash)
  for (const filler of fillerPaths) remoteFiles[filler] = fillerBytes
  remote.store.set('manifest.json', writeManifestV2(manifestOf(remoteFiles)))
  if (options.remoteHash !== null) remote.store.set(PATH, enc(options.remoteHash))
  for (const filler of fillerPaths) remote.store.set(filler, fillerBytes)
  const localFiles: Record<string, Uint8Array> = {}
  if (options.local !== null) localFiles[PATH] = enc(options.local)
  for (const filler of fillerPaths) localFiles[filler] = fillerBytes
  const device = makeLocalDevice(dir, localFiles)
  const baselineFiles: Record<string, Uint8Array> = { [PATH]: enc('base') }
  for (const filler of fillerPaths) baselineFiles[filler] = fillerBytes
  await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write(
    'default',
    manifestOf(baselineFiles, { deviceId: 'device-local' }),
  )
  const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
  const ancestorHash = hashBytes(enc('base'))
  const record: StoredConflictRecord = {
    path: PATH,
    reason: 'delete-vs-modify',
    detectedAt: '2026-12-18T00:00:00.000Z',
    sectionId: 'skills' as SectionId,
    ancestor: { hash: ancestorHash, modifiedAt: null },
    ...(options.local === null ? {} : { local: { hash: hashBytes(enc(options.local)), modifiedAt: null } }),
    ...(options.remoteHash === null ? {} : { remote: { hash: hashBytes(enc(options.remoteHash)), modifiedAt: null } }),
  }
  await conflictStore.record(record)
  const stored = (await conflictStore.get(PATH))!
  const pending = await conflictStore.setPending(
    PATH,
    {
      choice: options.choice,
      planId: stored.conflictId,
      conflictId: stored.conflictId,
      recordedTriple: {
        reason: stored.reason,
        ancestor: stored.ancestor,
        local: stored.local,
        remote: stored.remote,
      },
      requestedAt: '2026-12-18T00:00:01.000Z',
    },
    { planId: stored.conflictId },
  )
  assert.equal(pending.kind, 'ok')
  const runtimeDevice = options.omitLocalRemove === true
    ? { ...device, source: { ...device.source, removeObject: undefined } }
    : device
  const removedRemoteKeys: string[] = []
  const runtime = await makeRuntime(
    runtimeDevice,
    remote,
    {
      ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
      beforeRemove: (key) => { removedRemoteKeys.push(key) },
    },
  )
  return { dir, remote, device, runtime, conflictStore, removedRemoteKeys }
}

test('S-01 keep-local（本机已删除、远端有修改）：下一轮删除远端并清冲突', async () => {
  const s = await seedSingleSidePendingScenario({ local: null, remoteHash: 'remote-R', choice: 'keep-local' })
  try {
    assert.equal(s.device.store.has(PATH), false)
    assert.ok(s.remote.store.has(PATH))
    await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await s.runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.equal(s.remote.store.has(PATH), false, '远端对象被删除')
    assert.equal(s.device.store.has(PATH), false, '本机保持已删除')
    const manifest = remoteManifestOf(s.remote)
    assert.equal(manifest.objects[PATH], undefined)
    assert.ok(manifest.tombstones[PATH] !== undefined, '远端 manifest 落墓碑')
    const baseline = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH], undefined)
    assert.equal(await s.conflictStore.get(PATH), null)
    assert.equal(s.device.removeCalls.size, 0, '本机无内容可删，不应调用本地删除')
    assert.equal(s.removedRemoteKeys.filter((key) => key === PATH).length, 1)
    assert.deepEqual(await createSyncV2Ledger({ syncDir: s.dir }).listCommittedTxEntries(), [], '远端删除不产生本机变更账本')
  } finally {
    await rm(s.dir, { recursive: true, force: true })
  }
})

test('S-01 use-remote（远端已删除、本机有修改）：下一轮删除本机并清冲突', async () => {
  const s = await seedSingleSidePendingScenario({ local: 'local-L', remoteHash: null, choice: 'use-remote' })
  try {
    assert.equal(s.remote.store.has(PATH), false)
    assert.ok(s.device.store.has(PATH))
    await s.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await s.runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.equal(s.device.store.has(PATH), false, '本机对象被删除')
    assert.equal(s.remote.store.has(PATH), false, '远端保持已删除')
    const manifest = remoteManifestOf(s.remote)
    assert.equal(manifest.objects[PATH], undefined)
    assert.ok(manifest.tombstones[PATH] !== undefined, '远端 manifest 落墓碑')
    const baseline = await createBaselineStore({ syncDir: s.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH], undefined)
    assert.equal(await s.conflictStore.get(PATH), null)
    assert.equal(s.device.removeCalls.get(PATH), 1)
    assert.equal(s.device.writeCalls.size, 0, '走删除路径，不应写本机')
    const ledger = createSyncV2Ledger({ syncDir: s.dir })
    const txs = await ledger.listCommittedTxEntries()
    assert.equal(txs.length, 1, '本机删除应进入已提交账本')
    const records = (await ledger.readRecords(txs[0]!.txId)) ?? []
    const change = records.find((record) => record.path === PATH)
    assert.equal(change?.source, 'delete')
    assert.equal(change?.beforeHash, hashBytes(enc('local-L')))
    assert.equal(change?.afterHash, undefined)
    assert.equal(change?.sectionId, 'skills')
  } finally {
    await rm(s.dir, { recursive: true, force: true })
  }
})

test('单侧缺席 pending：apply 前出现新内容会 reopen，不误删', async () => {
  const localCase = await seedSingleSidePendingScenario({ local: null, remoteHash: 'remote-R', choice: 'keep-local' })
  try {
    localCase.device.store.set(PATH, enc('local-new'))
    await localCase.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await localCase.runtime.runOnce()
    assert.notEqual(report.succeeded, 1)
    assert.ok(localCase.remote.store.has(PATH), '远端不得被误删')
    assert.ok(localCase.device.store.has(PATH), '本机新文件保留')
    const reopened = await localCase.conflictStore.get(PATH)
    assert.equal(reopened?.state, 'open')
    assert.equal(reopened?.intent, undefined)
  } finally {
    await rm(localCase.dir, { recursive: true, force: true })
  }

  const remoteCase = await seedSingleSidePendingScenario({ local: 'local-L', remoteHash: null, choice: 'use-remote' })
  try {
    remoteCase.remote.store.set(PATH, enc('remote-new'))
    const driftManifest = remoteManifestOf(remoteCase.remote)
    driftManifest.objects[PATH] = objectEntry(PATH, enc('remote-new'))
    remoteCase.remote.store.set('manifest.json', writeManifestV2(driftManifest))
    await remoteCase.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await remoteCase.runtime.runOnce()
    assert.notEqual(report.succeeded, 1)
    assert.ok(remoteCase.device.store.has(PATH), '本机不得被误删')
    assert.ok(remoteCase.remote.store.has(PATH), '远端新内容保留')
    const reopened = await remoteCase.conflictStore.get(PATH)
    assert.equal(reopened?.state, 'open')
    assert.equal(reopened?.intent, undefined)
  } finally {
    await rm(remoteCase.dir, { recursive: true, force: true })
  }
})

test('单侧缺席 pending：缺少远端 delete / 本地删除能力时失败且保持待重试', async () => {
  const noRemoteDelete = await seedSingleSidePendingScenario({
    local: null,
    remoteHash: 'remote-R',
    choice: 'keep-local',
    capabilities: ['list', 'read', 'write'],
  })
  try {
    await noRemoteDelete.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await noRemoteDelete.runtime.runOnce()
    assert.notEqual(report.succeeded, 1, '缺 provider delete 能力不得假成功')
    assert.ok(noRemoteDelete.remote.store.has(PATH), '远端对象仍在')
    assert.equal((await noRemoteDelete.conflictStore.get(PATH))?.state, 'resolved-pending')
    assert.equal(noRemoteDelete.removedRemoteKeys.length, 0)
  } finally {
    await rm(noRemoteDelete.dir, { recursive: true, force: true })
  }

  const noLocalDelete = await seedSingleSidePendingScenario({
    local: 'local-L',
    remoteHash: null,
    choice: 'use-remote',
    omitLocalRemove: true,
  })
  try {
    await noLocalDelete.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await noLocalDelete.runtime.runOnce()
    assert.notEqual(report.succeeded, 1, '缺本地 removeObject 能力不得假成功')
    assert.ok(noLocalDelete.device.store.has(PATH), '本机对象仍在')
    assert.equal((await noLocalDelete.conflictStore.get(PATH))?.state, 'resolved-pending')
  } finally {
    await rm(noLocalDelete.dir, { recursive: true, force: true })
  }
})
})
