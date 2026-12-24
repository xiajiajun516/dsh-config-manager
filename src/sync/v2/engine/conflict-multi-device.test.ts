/**
 * T3 场景 D：两设备 / 两 store 并发提交同 conflictId 不同 choice —— 仅一方生效，
 * 另一方下一轮 supersede 重开 open（不显示已解决），最终文件/远端/manifest 一致。
 * 使用带 conditional-write + object-version 的假 provider（真实 CAS 断言）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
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
import type { SyncV2Runtime } from './runtime.ts'
import type { DetailedLister, LocalSectionSource } from './executor.ts'
import { baselineOriginFor, createBaselineStore } from './baseline-store.ts'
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
  readonly beforeWrite?: (key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }) => void
}

type ConditionalProvider = SyncProvider & DetailedLister & {
  readonly writeCalls: Map<string, number>
}

function makeConditionalProvider(remote: SharedRemote, hooks: ProviderHooks = {}): ConditionalProvider {
  const caps = new Set<ProviderCapability>(['list', 'read', 'write', 'delete', 'conditional-write', 'object-version'])
  const writeCalls = new Map<string, number>()
  const versionOf = (key: string): string => `v${remote.versions.get(key) ?? 0}`
  const conflict = (message: string): SyncTransportError =>
    new SyncTransportError(message, { kind: 'conflict', retryable: false, code: 'provider-conflict', status: 412 })
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities: caps,
    writeCalls,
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
          .map((key) => ({ key, size: remote.store.get(key)?.byteLength ?? 0, version: versionOf(key) })),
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
      if (opts?.ifNoneMatch === '*' && remote.store.has(key)) throw conflict(`create conflict: ${key}`)
      if (opts?.ifMatch !== undefined && opts.ifMatch !== versionOf(key)) {
        throw conflict(`ifMatch failed for ${key}: expected ${opts.ifMatch} actual ${versionOf(key)}`)
      }
      remote.store.set(key, body)
      remote.versions.set(key, (remote.versions.get(key) ?? 0) + 1)
      return { key, version: versionOf(key) }
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      if (opts?.ifMatch !== undefined && opts.ifMatch !== versionOf(key)) {
        throw conflict(`remove ifMatch failed for ${key}`)
      }
      remote.store.delete(key)
      remote.versions.set(key, (remote.versions.get(key) ?? 0) + 1)
    },
    async getVersion(key: string): Promise<string | undefined> {
      if (!remote.store.has(key)) return undefined
      return versionOf(key)
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

interface DeviceContext {
  readonly dir: string
  readonly store: Map<string, Uint8Array>
  readonly source: LocalSectionSource
  readonly runtime: SyncV2Runtime
  readonly conflictStore: ReturnType<typeof createSyncV2ConflictStore>
  readonly resolver: ReturnType<typeof createSyncV2ConflictResolver>
}

function localSource(store: Map<string, Uint8Array>): LocalSectionSource {
  return {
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
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) {
        throw new SyncTransportError(`local object changed: ${path}`, {
          kind: 'conflict',
          retryable: false,
          code: 'provider-conflict',
        })
      }
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash) {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) {
        throw new SyncTransportError(`local object changed: ${path}`, {
          kind: 'conflict',
          retryable: false,
          code: 'provider-conflict',
        })
      }
      store.delete(path)
    },
  }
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
    capabilitiesUsed: ['list', 'read', 'write', 'delete', 'conditional-write', 'object-version'],
    ...overrides,
  }
}

function observerOf(remote: SharedRemote): CapabilityAwareObserver {
  return {
    capabilities: () => ['list', 'read', 'write', 'delete', 'conditional-write', 'object-version'],
    async observe() {
      const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
      if (parsed.kind === 'missing') return { status: 'missing' as const }
      if (parsed.kind !== 'ok') return { status: 'corrupt' as const, reason: 'unparsable' as const }
      return { status: 'ok' as const, manifest: parsed.manifest }
    },
  }
}

async function makeDevice(
  dir: string,
  remote: SharedRemote,
  initial: Uint8Array,
  hooks: ProviderHooks = {},
): Promise<DeviceContext> {
  const store = new Map<string, Uint8Array>([[PATH, initial]])
  const source = localSource(store)
  const localIndex = {
    async query(path: string): Promise<LocalObjectObservation> {
      const bytes = store.get(path)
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
  const provider = makeConditionalProvider(remote, hooks)
  const runtime = await makeSyncV2Runtime({
    syncDir: dir,
    adapters: [] as readonly ConfigAdapter<unknown>[],
    host: {} as HostContext,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => observerOf(remote),
    local: source,
  })
  const conflictStore = createSyncV2ConflictStore({ syncDir: dir })
  const resolver = createSyncV2ConflictResolver({
    conflictStore,
    localObjectIndex: localIndex,
    observeRemote: async (path) => {
      const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
      if (parsed.kind === 'missing') return { kind: 'absent' }
      if (parsed.kind !== 'ok') return { kind: 'undetermined' }
      const entry = parsed.manifest.objects[path]
      return entry === undefined ? { kind: 'absent' } : { kind: 'found', hash: entry.hash }
    },
  })
  return { dir, store, source, runtime, conflictStore, resolver }
}

/** 两设备共享同一假远端，各自基线/本机 L 完全相同 → 冲突三元组与 conflictId 相同。 */
async function setupTwoDevices(): Promise<{
  readonly remote: SharedRemote
  readonly deviceA: DeviceContext
  readonly deviceB: DeviceContext
  readonly cleanup: () => Promise<void>
}> {
  const root = await mkdtemp(join(tmpdir(), 'dcm-conflict-multi-'))
  const remote: SharedRemote = { store: new Map(), versions: new Map() }
  const ancestor = enc('base')
  const localBytes = enc('local-L')
  const remoteBytes = enc('remote-R')
  remote.store.set(PATH, remoteBytes)
  remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
  remote.versions.set(PATH, 1)
  remote.versions.set('manifest.json', 1)
  const dirA = join(root, 'device-a')
  const dirB = join(root, 'device-b')
  const deviceA = await makeDevice(dirA, remote, localBytes)
  const deviceB = await makeDevice(dirB, remote, localBytes)
  for (const device of [deviceA, deviceB]) {
    await createBaselineStore({ syncDir: device.dir, origin: TEST_ORIGIN }).write(
      'default',
      manifestOf({ [PATH]: ancestor }, { deviceId: 'device-local' }),
    )
    await device.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    await device.runtime.runOnce()
    const rec = await device.conflictStore.get(PATH)
    assert.equal(rec?.state, 'open', '两设备各自检测到 open 冲突')
  }
  return {
    remote,
    deviceA,
    deviceB,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('场景 D：同 conflictId 不同 choice 仅一方生效；另一方重开 open 且最终事实一致', async () => {
  const { remote, deviceA, deviceB, cleanup } = await setupTwoDevices()
  try {
    const recA = (await deviceA.conflictStore.get(PATH))!
    const recB = (await deviceB.conflictStore.get(PATH))!
    assert.equal(recA.conflictId, recB.conflictId, '两设备同三元组必须推导出同 conflictId')

    // A 选 keep-local，B 选 delete（不同 choice）
    await deviceA.resolver.resolve({ path: PATH, choice: 'keep-local', planId: recA.conflictId })
    await deviceB.resolver.resolve({ path: PATH, choice: 'delete', planId: recB.conflictId })
    assert.equal((await deviceA.conflictStore.get(PATH))?.intent?.choice, 'keep-local')
    assert.equal((await deviceB.conflictStore.get(PATH))?.intent?.choice, 'delete')

    // A 先提交：条件写 / manifest CAS 生效
    await deviceA.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const reportA = await deviceA.runtime.runOnce()
    assert.equal(reportA.succeeded, 1)
    const L = hashBytes(enc('local-L'))
    assert.equal(hashBytes(remote.store.get(PATH)!), L, 'A 的 keep-local 生效：远端=L')
    assert.equal(await deviceA.conflictStore.get(PATH), null, 'A 的冲突已解决')

    // B 后提交 delete：fresh 观测发现远端已变 → supersede 重开，不得删除对方已提交内容
    await deviceB.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const reportB = await deviceB.runtime.runOnce()
    assert.equal(reportB.succeeded, 0, 'B 的旧意图不得当成成功')
    assert.equal(hashBytes(remote.store.get(PATH)!), L, 'B 不得删除/覆盖 A 已提交的远端')
    assert.equal(hashBytes(deviceB.store.get(PATH)!), L, 'B 本机文件未被旧裁决改动')
    const reopened = await deviceB.conflictStore.get(PATH)
    assert.equal(reopened?.state, 'open', 'B 必须重开 open，不许显示已解决')
    assert.equal(reopened?.intent, undefined, 'B 不得继承旧 intent')
    assert.equal(reopened?.superseded?.choice, 'delete')
    assert.equal(reopened?.superseded?.cause, 'state-changed')

    // B 下一轮普通收敛：本地 L 与远端 L 一致，清 open 并推进基线
    await deviceB.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const reportB2 = await deviceB.runtime.runOnce()
    assert.equal(reportB2.succeeded, 1)
    assert.equal(await deviceB.conflictStore.get(PATH), null)
    const baselineB = await createBaselineStore({ syncDir: deviceB.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baselineB?.objects[PATH]?.hash, L, 'B 基线与最终事实一致')

    // 最终：两设备本机、远端对象、manifest、baseline 一致
    assert.equal(hashBytes(deviceA.store.get(PATH)!), L)
    assert.equal(hashBytes(deviceB.store.get(PATH)!), L)
    assert.equal(hashBytes(remote.store.get(PATH)!), L)
    const parsed = readManifestV2(remote.store.get('manifest.json') ?? null)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(parsed.manifest.objects[PATH]?.hash, L, 'manifest objects[path]=L')
      assert.equal(parsed.manifest.tombstones[PATH], undefined, '不产生墓碑（未被 delete 生效）')
    }
    const baselineA = await createBaselineStore({ syncDir: deviceA.dir, origin: TEST_ORIGIN }).read('default')
    assert.equal(baselineA?.objects[PATH]?.hash, L)
  } finally {
    await cleanup()
  }
})

test('场景 D（竞态）：写前校验后远端被对端推进 → 条件写 412/409 拒绝，不覆盖新远端', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-conflict-multi-race-'))
  try {
    const remote: SharedRemote = { store: new Map(), versions: new Map() }
    const ancestor = enc('base')
    const localBytes = enc('local-L')
    const remoteBytes = enc('remote-R')
    remote.store.set(PATH, remoteBytes)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PATH]: remoteBytes })))
    remote.versions.set(PATH, 1)
    remote.versions.set('manifest.json', 1)
    const dirA = join(root, 'device-a')
    const dirB = join(root, 'device-b')
    const deviceA = await makeDevice(dirA, remote, localBytes)
    let raced = false
    const deviceB = await makeDevice(dirB, remote, localBytes, {
      beforeWrite: (key, body, opts) => {
        // B 的 keep-local 条件写即将发生时，A 抢先写入 L2 并推进版本（模拟竞态窗口）
        if (!raced && key === PATH && opts?.ifMatch !== undefined) {
          raced = true
          const peerBytes = enc('peer-committed')
          remote.store.set(PATH, peerBytes)
          remote.versions.set(PATH, (remote.versions.get(PATH) ?? 0) + 1)
          // B 随后若无条件写就会覆盖 peer；条件写必须被拒
          void body
        }
      },
    })
    for (const device of [deviceA, deviceB]) {
      await createBaselineStore({ syncDir: device.dir, origin: TEST_ORIGIN }).write(
        'default',
        manifestOf({ [PATH]: ancestor }, { deviceId: 'device-local' }),
      )
      await device.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
      await device.runtime.runOnce()
    }
    const recB = (await deviceB.conflictStore.get(PATH))!
    await deviceB.resolver.resolve({ path: PATH, choice: 'keep-local', planId: recB.conflictId })
    await deviceB.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report = await deviceB.runtime.runOnce()
    assert.equal(report.succeeded, 0, '条件写被拒不得判成功')
    assert.equal(raced, true, '竞态注入点必须触发')
    assert.equal(hashBytes(remote.store.get(PATH)!), hashBytes(enc('peer-committed')), '不得覆盖对端新提交')
    assert.equal(hashBytes(deviceB.store.get(PATH)!), hashBytes(localBytes))
    const pending = await deviceB.conflictStore.get(PATH)
    assert.equal(pending?.state, 'resolved-pending', '失败轮保持 pending，记录不静默清除')

    // 下一轮重观测：远端已变为 peer-committed → supersede 重开，仍不覆盖远端
    await deviceB.runtime.enqueue({ sections: ['skills'], direction: 'bidirectional' })
    const report2 = await deviceB.runtime.runOnce()
    assert.equal(report2.succeeded, 0)
    assert.equal(hashBytes(remote.store.get(PATH)!), hashBytes(enc('peer-committed')))
    const reopened = await deviceB.conflictStore.get(PATH)
    assert.equal(reopened?.state, 'open')
    assert.equal(reopened?.superseded?.cause, 'state-changed')
    assert.equal(reopened?.remote?.hash, hashBytes(enc('peer-committed')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
