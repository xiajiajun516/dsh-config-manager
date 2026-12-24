/**
 * T3 场景 A（删除部分成功补做，两个失败方向）与场景 B（写后崩溃重跑收敛、manifest 未提交收口），
 * 以及失败路径写前后快照（远端对象/manifest/baseline/冲突库无额外写入）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type {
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
import type { DetailedLister, LocalSectionSource } from './executor.ts'
import { baselineOriginFor, createBaselineStore, originBaselinePath } from './baseline-store.ts'
const TEST_ORIGIN = baselineOriginFor({ channel: 'git', repoUrl: '', branch: 'auto', objectsRoot: 'objects' })
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import { createSyncV2ConflictResolver } from '../state/conflict-resolution.ts'
import type { LocalObjectObservation } from '../repair-contracts.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const PATH = 'skills/a.md'

interface SharedRemote {
  readonly store: Map<string, Uint8Array>
  readonly versions: Map<string, number>
}

interface ProviderHooks {
  readonly capabilities?: readonly ProviderCapability[]
  readonly beforeWrite?: (key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }) => void
  readonly afterWrite?: (key: string, body: Uint8Array) => void
  readonly beforeRemove?: (key: string) => void
}

type FakeProvider = SyncProvider & DetailedLister & {
  readonly writeCalls: Map<string, number>
  readonly removeCalls: Map<string, number>
}

function makeProvider(remote: SharedRemote, hooks: ProviderHooks = {}): FakeProvider {
  const caps = new Set<ProviderCapability>(hooks.capabilities ?? ['list', 'read', 'write', 'delete'])
  if (caps.has('conditional-write')) caps.add('object-version')
  const writeCalls = new Map<string, number>()
  const removeCalls = new Map<string, number>()
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities: caps,
    writeCalls,
    removeCalls,
    async connect(): Promise<void> {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities: caps }
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return [...remote.store.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key }))
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      return {
        kind: 'ok',
        objects: [...remote.store.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key, size: remote.store.get(key)?.byteLength ?? 0 })),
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
      writeCalls.set(key, (writeCalls.get(key) ?? 0) + 1)
      hooks.beforeWrite?.(key, body, opts)
      const currentVersion = `v${remote.versions.get(key) ?? 0}`
      if (caps.has('conditional-write')) {
        if (opts?.ifNoneMatch === '*' && remote.store.has(key)) {
          throw new SyncTransportError(`create conflict: ${key}`, { kind: 'conflict', retryable: false, code: 'provider-conflict' })
        }
        if (opts?.ifMatch !== undefined && opts.ifMatch !== currentVersion) {
          throw new SyncTransportError(`ifMatch failed: ${key}`, { kind: 'conflict', retryable: false, code: 'provider-conflict' })
        }
      }
      remote.store.set(key, body)
      remote.versions.set(key, (remote.versions.get(key) ?? 0) + 1)
      hooks.afterWrite?.(key, body)
      return { key }
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      removeCalls.set(key, (removeCalls.get(key) ?? 0) + 1)
      hooks.beforeRemove?.(key)
      if (caps.has('conditional-write') && opts?.ifMatch !== undefined) {
        if (opts.ifMatch !== `v${remote.versions.get(key) ?? 0}`) {
          throw new SyncTransportError(`remove ifMatch failed: ${key}`, { kind: 'conflict', retryable: false, code: 'provider-conflict' })
        }
      }
      remote.store.delete(key)
      remote.versions.set(key, (remote.versions.get(key) ?? 0) + 1)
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
  hooks: { readonly beforeRemove?: (path: string) => void; readonly afterWrite?: (path: string) => void } = {},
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
      hooks.afterWrite?.(path)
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

function manifestOf(files: Readonly<Record<string, Uint8Array>>, overrides: Partial<ManifestV2> = {}): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  for (const [path, bytes] of Object.entries(files)) {
    objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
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

function injectedFailure(message: string): SyncTransportError {
  return new SyncTransportError(message, { kind: 'client', retryable: false, code: 'injected-io-failure' })
}

test('场景 A1：delete 本机删除成功、远端删除失败 → 保持 pending；第二轮只补远端并收敛', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-a1-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  let failRemoteDelete = false
  let localFailDelete = false
  try {
    const ancestor = enc('base')
    const localBytes = enc('local-L')
    const remoteBytes = enc('remote-R')
    remote.store.set(PATH, remoteBytes)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
    const device = makeLocalDevice(
      dir,
      { [PATH]: localBytes },
      {
        beforeRemove: () => {
          if (localFailDelete) throw injectedFailure('injected local delete failure')
        },
      },
    )
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', manifestOf({ [PATH]: ancestor }))
    const providerHooks: ProviderHooks = {
      beforeRemove: (key) => {
        if (failRemoteDelete && key === PATH) throw injectedFailure('injected remote delete failure')
      },
    }
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [] as readonly ConfigAdapter<unknown>[],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => makeProvider(remote, providerHooks),
      observerFactory: () => remoteObserver(remote),
      local: device.source,
    })
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await runtime.runOnce()
    const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
    const resolver = createSyncV2ConflictResolver({
      conflictStore,
      localObjectIndex: {
        async query(path: string): Promise<LocalObjectObservation> {
          const bytes = device.store.get(path)
          return bytes === undefined
            ? { kind: 'not-found', path: path as never, sectionId: 'skills' as SectionId }
            : {
                kind: 'found',
                path: path as never,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: hashBytes(bytes),
                size: bytes.byteLength,
              }
        },
      },
      observeRemote: async (path) => {
        const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
        if (parsed.kind !== 'ok') return { kind: 'undetermined' }
        const entry = parsed.manifest.objects[path]
        return entry === undefined ? { kind: 'absent' } : { kind: 'found', hash: entry.hash }
      },
    })
    const [item] = await resolver.list()
    await resolver.resolve({ path: PATH, choice: 'delete', planId: item!.planId })
    const manifestBytesBefore = remote.store.get('manifest.json')!
    const baselineBefore = await readFile(originBaselinePath(dir, 'default', TEST_ORIGIN), 'utf8')

    // 第一轮：本机删除成功、远端删除失败
    failRemoteDelete = true
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report1 = await runtime.runOnce()
    assert.equal(report1.succeeded, 0, '半成功不得判成功')
    assert.equal(device.store.has(PATH), false, '本机侧已删除')
    assert.deepEqual(remote.store.get(PATH), remoteBytes, '远端对象保持 R（删除失败）')
    assert.deepEqual(remote.store.get('manifest.json'), manifestBytesBefore, '失败轮不得写远端 manifest')
    assert.equal(await readFile(originBaselinePath(dir, 'default', TEST_ORIGIN), 'utf8'), baselineBefore, '失败轮不推进基线')
    const pendingAfter1 = await conflictStore.get(PATH)
    assert.equal(pendingAfter1?.state, 'resolved-pending', '半成功必须保持 pending')
    assert.equal(pendingAfter1?.intent?.choice, 'delete')

    // 第二轮：远端删除补做并收敛
    failRemoteDelete = false
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await runtime.runOnce()
    assert.equal(report2.succeeded, 1)
    assert.equal(device.store.has(PATH), false)
    assert.equal(remote.store.has(PATH), false, '远端对象最终被删除')
    const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(parsed.manifest.objects[PATH], undefined)
      assert.ok(parsed.manifest.tombstones[PATH] !== undefined, '最终 manifest 落墓碑')
    }
    const baseline = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH], undefined, 'baseline 移除该路径')
    assert.equal(await conflictStore.get(PATH), null, '最终冲突记录清除')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('场景 A2：delete 本机删除失败、远端删除成功 → 保持 pending；第二轮只补本机并收敛', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-a2-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  let localFailDelete = false
  try {
    const ancestor = enc('base')
    const localBytes = enc('local-L')
    const remoteBytes = enc('remote-R')
    remote.store.set(PATH, remoteBytes)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
    const device = makeLocalDevice(
      dir,
      { [PATH]: localBytes },
      {
        beforeRemove: () => {
          if (localFailDelete) throw injectedFailure('injected local delete failure')
        },
      },
    )
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', manifestOf({ [PATH]: ancestor }))
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [] as readonly ConfigAdapter<unknown>[],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => makeProvider(remote),
      observerFactory: () => remoteObserver(remote),
      local: device.source,
    })
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await runtime.runOnce()
    const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
    const resolver = createSyncV2ConflictResolver({
      conflictStore,
      localObjectIndex: {
        async query(path: string): Promise<LocalObjectObservation> {
          const bytes = device.store.get(path)
          return bytes === undefined
            ? { kind: 'not-found', path: path as never, sectionId: 'skills' as SectionId }
            : {
                kind: 'found',
                path: path as never,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: hashBytes(bytes),
                size: bytes.byteLength,
              }
        },
      },
    })
    const [item] = await resolver.list()
    await resolver.resolve({ path: PATH, choice: 'delete', planId: item!.planId })
    const manifestBytesBefore = remote.store.get('manifest.json')!
    const baselineBefore = await readFile(originBaselinePath(dir, 'default', TEST_ORIGIN), 'utf8')

    localFailDelete = true
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report1 = await runtime.runOnce()
    assert.equal(report1.succeeded, 0)
    assert.deepEqual(device.store.get(PATH), localBytes, '本机删除失败，文件保留 L')
    assert.equal(remote.store.has(PATH), false, '远端侧已删除')
    assert.deepEqual(remote.store.get('manifest.json'), manifestBytesBefore, '失败轮不得写远端 manifest')
    assert.equal(await readFile(originBaselinePath(dir, 'default', TEST_ORIGIN), 'utf8'), baselineBefore)
    assert.equal((await conflictStore.get(PATH))?.state, 'resolved-pending')

    localFailDelete = false
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await runtime.runOnce()
    assert.equal(report2.succeeded, 1)
    assert.equal(device.store.has(PATH), false)
    assert.equal(remote.store.has(PATH), false)
    const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(parsed.manifest.objects[PATH], undefined)
      assert.ok(parsed.manifest.tombstones[PATH] !== undefined)
    }
    const baseline = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH], undefined)
    assert.equal(await conflictStore.get(PATH), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('场景 B1：远端写成功但状态未落（写后崩溃）→ 重跑不重复覆盖且收敛（对象只写一次）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-b1-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  let crashAfterRemoteWrite = false
  try {
    const ancestor = enc('base')
    const localBytes = enc('local-L')
    const remoteBytes = enc('remote-R')
    remote.store.set(PATH, remoteBytes)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
    const device = makeLocalDevice(dir, { [PATH]: localBytes })
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', manifestOf({ [PATH]: ancestor }))
    const provider = makeProvider(remote, {
      afterWrite: (key) => {
        if (crashAfterRemoteWrite && key === PATH) throw injectedFailure('injected crash after remote write')
      },
    })
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [] as readonly ConfigAdapter<unknown>[],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => remoteObserver(remote),
      local: device.source,
    })
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await runtime.runOnce()
    const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
    const resolver = createSyncV2ConflictResolver({
      conflictStore,
      localObjectIndex: {
        async query(path: string): Promise<LocalObjectObservation> {
          const bytes = device.store.get(path)
          return bytes === undefined
            ? { kind: 'not-found', path: path as never, sectionId: 'skills' as SectionId }
            : {
                kind: 'found',
                path: path as never,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: hashBytes(bytes),
                size: bytes.byteLength,
              }
        },
      },
    })
    const [item] = await resolver.list()
    await resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId })

    crashAfterRemoteWrite = true
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report1 = await runtime.runOnce()
    assert.equal(report1.succeeded, 0, '写后崩溃轮不得判成功')
    assert.deepEqual(remote.store.get(PATH), localBytes, '远端字节已写成 L（写入成功、状态未落）')
    assert.equal((await conflictStore.get(PATH))?.state, 'resolved-pending', 'pending 意图仍在')
    assert.deepEqual(remote.store.get('manifest.json'), writeManifestV2(manifestOf({ [PATH]: remoteBytes })), 'manifest 未提交')

    crashAfterRemoteWrite = false
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await runtime.runOnce()
    assert.equal(report2.succeeded, 1)
    assert.equal(provider.writeCalls.get(PATH), 1, '重跑不得重复写对象字节')
    assert.equal(provider.writeCalls.get('manifest.json'), 1, '重跑只补提交 manifest')
    const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(parsed.manifest.objects[PATH]?.hash, hashBytes(localBytes), 'manifest objects[path]=L')
    }
    const baseline = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH]?.hash, hashBytes(localBytes), 'baseline 推进到 L')
    assert.equal(await conflictStore.get(PATH), null, '冲突记录清除')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('场景 B2：pending 已收口但 manifest CAS 未提交（崩溃）→ 下一轮按正常路径收口清单与基线', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-b2-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  let crashManifestWrite = false
  try {
    const ancestor = enc('base')
    const localBytes = enc('local-L')
    const remoteBytes = enc('remote-R')
    remote.store.set(PATH, remoteBytes)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
    const device = makeLocalDevice(dir, { [PATH]: localBytes })
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', manifestOf({ [PATH]: ancestor }))
    const provider = makeProvider(remote, {
      beforeWrite: (key) => {
        if (crashManifestWrite && key === 'manifest.json') throw injectedFailure('injected manifest CAS crash')
      },
    })
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [] as readonly ConfigAdapter<unknown>[],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => remoteObserver(remote),
      local: device.source,
    })
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await runtime.runOnce()
    const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
    const resolver = createSyncV2ConflictResolver({
      conflictStore,
      localObjectIndex: {
        async query(path: string): Promise<LocalObjectObservation> {
          const bytes = device.store.get(path)
          return bytes === undefined
            ? { kind: 'not-found', path: path as never, sectionId: 'skills' as SectionId }
            : {
                kind: 'found',
                path: path as never,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: hashBytes(bytes),
                size: bytes.byteLength,
              }
        },
      },
    })
    const [item] = await resolver.list()
    await resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId })

    crashManifestWrite = true
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await assert.rejects(() => runtime.runOnce())
    assert.deepEqual(remote.store.get(PATH), localBytes, '远端对象字节已=L')
    assert.equal(await conflictStore.get(PATH), null, 'pending 已在写对象后收口')
    const parsedAfterCrash = readManifestV2(remote.store.get('manifest.json') ?? null)
    assert.equal(parsedAfterCrash.kind, 'ok')
    if (parsedAfterCrash.kind === 'ok') {
      assert.equal(parsedAfterCrash.manifest.objects[PATH]?.hash, hashBytes(remoteBytes), 'manifest 仍是旧值（CAS 未提交）')
    }
    const baselineAfterCrash = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baselineAfterCrash?.objects[PATH]?.hash, hashBytes(ancestor), 'baseline 未推进')

    crashManifestWrite = false
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await runtime.runOnce()
    assert.equal(report2.succeeded, 1)
    assert.equal(provider.writeCalls.get(PATH), 1, '对象字节不得重复写')
    const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(parsed.manifest.objects[PATH]?.hash, hashBytes(localBytes), '下一轮正常路径提交 manifest')
      assert.ok(parsed.manifest.generation >= 2)
    }
    const baseline = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH]?.hash, hashBytes(localBytes), 'baseline 推进到 L')
    assert.equal(await conflictStore.get(PATH), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('场景 B3：use-remote 本机写成功后崩溃 → 重跑幂等收敛，不重复写本机', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-b3-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  let crashAfterLocalWrite = false
  try {
    const ancestor = enc('base')
    const localBytes = enc('local-L')
    const remoteBytes = enc('remote-R')
    remote.store.set(PATH, remoteBytes)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
    const device = makeLocalDevice(
      dir,
      { [PATH]: localBytes },
      {
        afterWrite: (path) => {
          if (crashAfterLocalWrite && path === PATH) throw injectedFailure('injected crash after local write')
        },
      },
    )
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', manifestOf({ [PATH]: ancestor }))
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [] as readonly ConfigAdapter<unknown>[],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => makeProvider(remote),
      observerFactory: () => remoteObserver(remote),
      local: device.source,
    })
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await runtime.runOnce()
    const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
    const resolver = createSyncV2ConflictResolver({
      conflictStore,
      localObjectIndex: {
        async query(path: string): Promise<LocalObjectObservation> {
          const bytes = device.store.get(path)
          return bytes === undefined
            ? { kind: 'not-found', path: path as never, sectionId: 'skills' as SectionId }
            : {
                kind: 'found',
                path: path as never,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: hashBytes(bytes),
                size: bytes.byteLength,
              }
        },
      },
    })
    const [item] = await resolver.list()
    await resolver.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId })

    crashAfterLocalWrite = true
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report1 = await runtime.runOnce()
    assert.equal(report1.succeeded, 0)
    assert.deepEqual(device.store.get(PATH), remoteBytes, '本机已写成 R（写后崩溃）')
    assert.equal((await conflictStore.get(PATH))?.state, 'resolved-pending')

    crashAfterLocalWrite = false
    await runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await runtime.runOnce()
    assert.equal(report2.succeeded, 1)
    assert.equal(device.writeCalls.get(PATH), 1, '重跑不得重复写本机')
    assert.deepEqual(device.store.get(PATH), remoteBytes)
    const baseline = await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baseline?.objects[PATH]?.hash, hashBytes(remoteBytes))
    assert.equal(await conflictStore.get(PATH), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('B2：unowned + 远端无 v2 清单时 runtime 执行门拒绝（零远端写入、不动旧基线、不写 origin 基线）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-b2-unowned-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  try {
    const legacyManifest = manifestOf({ [PATH]: enc('ancestor') })
    await createBaselineStore({ syncDir: dir }).write('default', legacyManifest)
    const legacyBefore = await readFile(join(dir, 'v2', 'baseline', 'default.json'))
    const device = makeLocalDevice(dir, { [PATH]: enc('local-new') })
    const provider = makeProvider(remote)
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [] as readonly ConfigAdapter<unknown>[],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => remoteObserver(remote),
      local: device.source,
    })
    await runtime.enqueue({ sections: ['skills'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 0, 'unowned 守卫必须拒绝执行，不得成功推送')
    assert.ok(report.failed > 0)
    assert.equal(remote.store.has('manifest.json'), false, '不得写远端清单')
    assert.equal(remote.store.size, 0, '零远端写入')
    for (const count of provider.writeCalls.values()) assert.equal(count, 0)
    assert.deepEqual(await readFile(join(dir, 'v2', 'baseline', 'default.json')), legacyBefore, '旧 v1 基线字节不变')
    const names = await readdir(join(dir, 'v2', 'baseline')).catch(() => [] as string[])
    assert.equal(names.some((n) => n.startsWith('default.') && /^[0-9a-f]{32}\.json$/.test(n.slice('default.'.length))), false, '不得写 origin 基线')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
