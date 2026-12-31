/**
 * Issue #281 回归测试：sync-v2 冲突裁决远端 hash 口径统一。
 *
 * 根因：冲突检测/登记（executor.resolveRemoteInfo）、pending 消费（applyPendingConflict）与
 * write-guard 均读远端对象真实字节算 sha256（R），而装配点的 observeConflictRemote /
 * observeConflictRemoteSnapshot 此前调 hostDiff.observe(null) 读 manifest.json 声明值（M）。
 * 漂移后 currentRemoteHash !== stored.remote.hash 恒真，三种裁决全部 409 plan-changed 死循环。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  MANIFEST_V2_SCHEMA,
  MANIFEST_V2_VERSION,
  SyncTransportError,
  syncScopeOrDefault,
  writeSyncConfig,
} from '../../src/sync/index.ts'
import type {
  ContentHash,
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../../src/sync/index.ts'
import { readManifestV2, writeManifestV2 } from '../../src/sync/model/index.ts'
import { composeProviderStack, createPasswordSnapshotCipher } from '../../src/sync/security/index.ts'
import type { DetailedLister, HostCredentialPort, LocalSectionSource } from '../../src/sync/engine/index.ts'
import {
  baselineOriginFor,
  createBaselineStore,
  makeSyncV2Engine,
  makeSyncV2Runtime,
} from '../../src/sync/engine/index.ts'
import type { ObjectListOutcome } from '../../src/sync/providers/index.ts'
import { createSyncV2ConflictStore } from '../../src/sync/state/index.ts'
import type { SectionId } from '../../src/schema/types.ts'
import type { HostContext } from '../../src/core/types.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const hashBytes = (bytes: Uint8Array): ContentHash =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}` as ContentHash

const CHANNEL_PASSWORD_KEY_ID = 'CHANNEL_PASSWORD'
const PLUGINS_PATH = 'plugins/plugins.json' as ObjectPath
const SKILLS_A = 'skills/a.md' as ObjectPath
const SKILLS_B = 'skills/b.md' as ObjectPath

const WEBDAV_URL = 'https://dav.example.com/root'
const WEBDAV_BASE = 'https://dav.example.com/root/dsh-config-manager/objects'
const WEBDAV_ORIGIN = baselineOriginFor({ channel: 'webdav', baseUrl: WEBDAV_BASE })

interface MemRemote {
  readonly store: Map<string, Uint8Array>
  readonly versions: Map<string, number>
  connectCalls: number
  listDetailedCalls: number
  writeCalls: number
  manifestWrites: number
  factoryCalls: number
}

function makeMemRemote(): MemRemote {
  return {
    store: new Map(),
    versions: new Map(),
    connectCalls: 0,
    listDetailedCalls: 0,
    writeCalls: 0,
    manifestWrites: 0,
    factoryCalls: 0,
  }
}

function makeWebDavFakeProvider(
  remote: MemRemote,
  caps: readonly ProviderCapability[] = ['list', 'read', 'write', 'delete', 'conditional-write', 'object-version'],
): SyncProvider & DetailedLister {
  const capSet = new Set<ProviderCapability>(caps)
  return {
    id: `webdav:${WEBDAV_BASE}`,
    kind: 'webdav',
    capabilities: capSet,
    async connect(): Promise<void> {
      remote.connectCalls += 1
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities: capSet }
    },
    async list(): Promise<RemoteObjectRef[]> {
      const outcome = await this.listDetailed('')
      if (outcome.kind === 'ok') return outcome.objects
      throw new SyncTransportError('missing', { kind: 'notfound', retryable: false })
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      remote.listDetailedCalls += 1
      const objects: RemoteObjectRef[] = []
      for (const [key, bytes] of remote.store.entries()) {
        if (prefix !== '' && !key.startsWith(prefix)) continue
        const ver = remote.versions.get(key) ?? 1
        objects.push({ key, size: bytes.byteLength, version: `v${ver}` })
      }
      return { kind: 'ok', objects }
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const found = remote.store.get(ref.key)
      if (found === undefined) {
        throw new SyncTransportError(`missing ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return found
    },
    async write(key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }): Promise<RemoteObjectRef> {
      const existing = remote.store.has(key)
      const currentVer = `v${remote.versions.get(key) ?? 1}`
      if (opts?.ifNoneMatch === '*' && existing) {
        throw new SyncTransportError('exists', { kind: 'conflict', retryable: false, code: 'provider-conflict' })
      }
      if (opts?.ifMatch !== undefined && (!existing || opts.ifMatch !== currentVer)) {
        throw new SyncTransportError('version mismatch', { kind: 'conflict', retryable: false, code: 'provider-conflict' })
      }
      remote.writeCalls += 1
      if (key === 'manifest.json') remote.manifestWrites += 1
      const nextVer = (remote.versions.get(key) ?? 0) + 1
      remote.store.set(key, body)
      remote.versions.set(key, nextVer)
      return { key, size: body.byteLength, version: `v${nextVer}` }
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      const currentVer = `v${remote.versions.get(key) ?? 1}`
      if (opts?.ifMatch !== undefined && (!remote.store.has(key) || opts.ifMatch !== currentVer)) {
        throw new SyncTransportError('version mismatch', { kind: 'conflict', retryable: false, code: 'provider-conflict' })
      }
      remote.writeCalls += 1
      remote.store.delete(key)
      remote.versions.delete(key)
    },
    async getVersion(key: string): Promise<string | undefined> {
      if (!remote.store.has(key)) return undefined
      return `v${remote.versions.get(key) ?? 1}`
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      const found = remote.store.get(ref.key)
      if (found === undefined) return 'missing'
      return hashBytes(found) === expected ? 'ok' : 'mismatch'
    },
  }
}

function manifestOf(objects: Readonly<Record<string, Uint8Array>>, generation = 24): ManifestV2 {
  const entries: Record<ObjectPath, ObjectEntry> = {}
  for (const [path, bytes] of Object.entries(objects)) {
    entries[path as ObjectPath] = {
      path: path as ObjectPath,
      hash: hashBytes(bytes),
      size: bytes.byteLength,
      kind: 'file',
    }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation,
    parentGeneration: generation > 0 ? generation - 1 : null,
    createdAt: '2026-12-30T12:00:00.000Z',
    deviceId: 'remote-dev',
    providerId: `webdav:${WEBDAV_BASE}`,
    objects: entries,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete', 'conditional-write', 'object-version'],
  }
}

function makeCredentials(syncDir: string, options: { encrypt?: string; decrypt?: string } = {}): HostCredentialPort {
  const scope = syncScopeOrDefault(syncDir)
  const map = new Map<string, string>()
  map.set(scope.webdavPasswordRef, 'dav-secret')
  if (options.encrypt !== undefined) map.set(scope.passwordRef('ENCRYPT', 'webdav'), options.encrypt)
  if (options.decrypt !== undefined) map.set(scope.passwordRef('DECRYPT', 'webdav'), options.decrypt)
  return {
    async resolve(ref: string) {
      const value = map.get(ref)
      return value === undefined ? undefined : { value }
    },
  }
}

function makeLocalIndex(store: ReadonlyMap<ObjectPath, Uint8Array>) {
  const sectionOf = (path: string): SectionId => (path.startsWith('plugins/') ? 'plugins' : 'skills')
  return {
    async query(path: string) {
      const sectionId = sectionOf(path)
      const bytes = store.get(path)
      if (bytes === undefined) return { kind: 'not-found' as const, path, sectionId }
      return {
        kind: 'found' as const,
        path,
        sectionId,
        storage: (sectionId === 'plugins' ? 'json-section' : 'file') as 'file' | 'json-section',
        hash: hashBytes(bytes),
        size: bytes.byteLength,
      }
    },
  }
}

function makeLocalSource(store: Map<ObjectPath, Uint8Array>): LocalSectionSource {
  const sectionOf = (path: ObjectPath): SectionId =>
    path.startsWith('plugins/') ? 'plugins' : 'skills'
  return {
    async scan(section: SectionId) {
      const objects: Record<ObjectPath, ObjectEntry> = {}
      for (const [path, bytes] of store.entries()) {
        if (sectionOf(path) !== section) continue
        objects[path] = {
          path,
          hash: hashBytes(bytes),
          size: bytes.byteLength,
          kind: 'file',
          sectionId: section,
        }
      }
      return {
        manifest: {
          schema: MANIFEST_V2_SCHEMA,
          schemaVersion: MANIFEST_V2_VERSION,
          groupId: 'local',
          generation: 1,
          parentGeneration: null,
          createdAt: '2026-12-30T12:00:00.000Z',
          deviceId: 'local-dev',
          providerId: 'local',
          objects,
          tombstones: {},
          sections: {
            [section]: { hash: hashBytes(enc(section)), objectCount: Object.keys(objects).length, encrypted: false },
          } as ManifestV2['sections'],
          capabilitiesUsed: ['list', 'read'],
        },
        read: async (path: ObjectPath) => {
          const found = store.get(path)
          if (found === undefined) throw new Error(`missing local ${path}`)
          return found
        },
      }
    },
    async writeObject(_section: SectionId, path: ObjectPath, body: Uint8Array) {
      store.set(path, body)
    },
    async removeObject(_section: SectionId, path: ObjectPath) {
      store.delete(path)
    },
  }
}

async function setupSyncDir(t: { after(fn: () => Promise<void>): void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-issue-281-'))
  await mkdir(dir, { recursive: true })
  await writeSyncConfig(dir, {
    schemaVersion: 2,
    transport: 'webdav',
    webdav: { url: WEBDAV_URL, username: 'alice' },
  })
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

function makeFakeHost(homeDir: string): HostContext {
  return {
    homeDir,
    fs: {
      exists: async () => false,
      readFile: async () => new Uint8Array(),
      writeFile: async () => {},
      remove: async () => {},
      listDir: async () => [],
      stat: async () => ({ isFile: () => false, isDirectory: () => false, size: 0, mtimeMs: 0 }),
    },
  } as unknown as HostContext
}

test('Issue #281 AC1/AC5：manifest 声明 M ≠ 实际对象 R 时三种裁决与批量裁决均成功，且零调用 scanLocal/listDetailed', async (t) => {
  const localL = enc('{"plugins": ["local"]}')
  const remoteR = enc('{"plugins": ["actual-45"]}')
  const manifestM = enc('{"plugins": ["stale-46"]}')

  for (const choice of ['keep-local', 'use-remote', 'delete'] as const) {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    remote.store.set(PLUGINS_PATH, remoteR)
    remote.versions.set(PLUGINS_PATH, 2)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: manifestM })))
    remote.versions.set('manifest.json', 24)

    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    let scanLocalCalls = 0
    const conflictStore = createSyncV2ConflictStore({ syncDir })
    await conflictStore.record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(remoteR), modifiedAt: null },
    })

    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      scanLocal: async () => {
        scanLocalCalls += 1
        throw new Error('scanLocal must not be called by conflict resolve')
      },
      providerFactory: () => {
        remote.factoryCalls += 1
        return makeWebDavFakeProvider(remote)
      },
    })

    const [item] = await engine.listConflicts!()
    assert.ok(item !== undefined)
    const resolved = await engine.resolveConflict!({ path: PLUGINS_PATH, choice, planId: item.planId })
    assert.equal(resolved.state, 'pending', `${choice} should commit resolved-pending even when manifest M != object R`)
    assert.equal(scanLocalCalls, 0, `${choice}: must not call scanLocal`)
    assert.equal(remote.listDetailedCalls, 0, `${choice}: must not call listDetailed`)
  }

  // resolve-batch：两条漂移对象，整批只开/连一次 provider 栈
  const syncDir = await setupSyncDir(t)
  const remote = makeMemRemote()
  const actualA = enc('actual-a')
  const actualB = enc('actual-b')
  remote.store.set(SKILLS_A, actualA)
  remote.store.set(SKILLS_B, actualB)
  remote.store.set('manifest.json', writeManifestV2(manifestOf({ [SKILLS_A]: enc('stale-a'), [SKILLS_B]: enc('stale-b') })))
  const localStore = new Map<ObjectPath, Uint8Array>([
    [SKILLS_A, enc('local-a')],
    [SKILLS_B, enc('local-b')],
  ])
  const conflictStore = createSyncV2ConflictStore({ syncDir })
  for (const p of [SKILLS_A, SKILLS_B]) {
    await conflictStore.record({
      path: p,
      sectionId: 'skills',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localStore.get(p)!), modifiedAt: null },
      remote: { hash: hashBytes(remote.store.get(p)!), modifiedAt: null },
    })
  }
  const engine = makeSyncV2Engine(syncDir, {
    credentials: makeCredentials(syncDir),
    localObjectIndex: makeLocalIndex(localStore),
    scanLocal: async () => {
      throw new Error('scanLocal must not be called by resolve-batch')
    },
    providerFactory: () => {
      remote.factoryCalls += 1
      return makeWebDavFakeProvider(remote)
    },
  })
  const listed = await engine.listConflicts!()
  const batch = await engine.resolveConflicts!({
    choice: 'keep-local',
    items: listed.map((i) => ({ path: i.path, planId: i.planId })),
  })
  assert.equal(batch.applied.length, 2)
  assert.equal(batch.failed.length, 0)
  assert.equal(remote.listDetailedCalls, 0, 'resolve-batch must not call listDetailed')
  assert.equal(remote.connectCalls, 3, 'resolve-batch opens one stack (2 cloud probe connects + 1 stack connect), independent of item count')
})

test('Issue #281 AC1：孤儿对象（M=null, R≠null）与幽灵条目（M≠null, R=null）均可裁决；真实对象变为 R2 仍报 plan-changed', async (t) => {
  // 1) 孤儿对象：manifest 无条目，远端真实存在
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const actualR = enc('orphan-actual')
    const localL = enc('local-l')
    remote.store.set(PLUGINS_PATH, actualR)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({})))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(actualR), modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    const res = await engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId })
    assert.equal(res.state, 'pending')
  }

  // 2) 幽灵条目：manifest 仍声明 M，真实对象已删除（404）
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const localL = enc('local-l')
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: enc('phantom-m') })))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: null, modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    const res = await engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'keep-local', planId: item!.planId })
    assert.equal(res.state, 'pending')
  }

  // 3) 真实对象检测后被改为 R2（即使 manifest 仍是旧 M 或旧 R）→ resolve 与 resolve-batch 仍拒 409 plan-changed
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const actualR = enc('actual-r')
    const actualR2 = enc('actual-r2')
    const localL = enc('local-l')
    remote.store.set(PLUGINS_PATH, actualR2)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: actualR })))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(actualR), modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await assert.rejects(
      () => engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId }),
      (err: unknown) => (err as { code?: unknown }).code === 'conflict-plan-changed',
    )
    const batch = await engine.resolveConflicts!({
      choice: 'use-remote',
      items: [{ path: PLUGINS_PATH, planId: item!.planId }],
    })
    assert.equal(batch.applied.length, 0)
    assert.deepEqual(batch.failed, [{ path: PLUGINS_PATH, reason: 'plan-changed' }])
  }
})

test('Issue #281 AC4：加密通道解密校验明文 hash；无密码遇密文、密文损坏、缺块均 fail-closed 返回 undetermined', async (t) => {
  const plainR = enc('secret-remote-plaintext')
  const localL = enc('local-plain')
  const pass = 'test-pass-281'

  const expectUnavailable = (reasonRe: RegExp) => (err: unknown): boolean => {
    const outer = err as { code?: string; cause?: { code?: string; message?: string } }
    return outer.code === 'conflict-source-failed'
      && outer.cause?.code === 'conflict-resolve-unavailable'
      && reasonRe.test(outer.cause?.message ?? '')
  }

  // 1) 有密码：解密校验明文域 hash R 成功
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const scope = syncScopeOrDefault(syncDir)
    const cipher = createPasswordSnapshotCipher(pass, `webdav:${scope.profile}`, CHANNEL_PASSWORD_KEY_ID)
    const encStack = composeProviderStack(makeWebDavFakeProvider(remote), {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: true,
    })
    await encStack.provider.write(PLUGINS_PATH, plainR)
    await encStack.provider.write('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: enc('stale-m') })))

    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(plainR), modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir, { encrypt: pass }),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    const res = await engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId })
    assert.equal(res.state, 'pending')
  }

  // 2) 无密码遇远端 SealedBlob：fail-closed undetermined (sealed-unreadable)，非 plan-changed
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const scope = syncScopeOrDefault(syncDir)
    const cipher = createPasswordSnapshotCipher(pass, `webdav:${scope.profile}`, CHANNEL_PASSWORD_KEY_ID)
    const encStack = composeProviderStack(makeWebDavFakeProvider(remote), {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: true,
    })
    await encStack.provider.write(PLUGINS_PATH, plainR)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: plainR })))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(plainR), modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await assert.rejects(
      () => engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId }),
      expectUnavailable(/sealed-unreadable/),
    )
  }

  // 3) 错密码/密文损坏：fail-closed undetermined (sealed-unreadable)
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const scope = syncScopeOrDefault(syncDir)
    const cipher = createPasswordSnapshotCipher(pass, `webdav:${scope.profile}`, CHANNEL_PASSWORD_KEY_ID)
    const encStack = composeProviderStack(makeWebDavFakeProvider(remote), {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: true,
    })
    await encStack.provider.write(PLUGINS_PATH, plainR)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: plainR })))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(plainR), modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir, { encrypt: 'wrong-password' }),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await assert.rejects(
      () => engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId }),
      expectUnavailable(/sealed-unreadable/),
    )
  }

  // 4) 分块对象缺块：fail-closed undetermined (chunk-corrupt)，绝不误判为 absent
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const inner = makeWebDavFakeProvider(remote)
    const stack = composeProviderStack(inner, { chunking: { chunkSizeBytes: 512 } })
    const big = new Uint8Array(1200).fill(0x42)
    await stack.provider.write(PLUGINS_PATH, big)
    const pointer = JSON.parse(dec(remote.store.get(PLUGINS_PATH)!)) as { chunks: Array<{ key: string }> }
    remote.store.delete(pointer.chunks[0]!.key)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: big })))

    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    await createSyncV2ConflictStore({ syncDir }).record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: null, modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await assert.rejects(
      () => engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'keep-local', planId: item!.planId }),
      expectUnavailable(/chunk-corrupt/),
    )
  }
})

test('Issue #281 AC5：显式注入 options.observeConflictRemote 时 resolve-batch 不得绕过它走 hostDiff', async (t) => {
  const syncDir = await setupSyncDir(t)
  const remote = makeMemRemote()
  const actualR = enc('actual-r')
  const localL = enc('local-l')
  remote.store.set(PLUGINS_PATH, actualR)
  remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: actualR })))
  const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
  await createSyncV2ConflictStore({ syncDir }).record({
    path: PLUGINS_PATH,
    sectionId: 'plugins',
    reason: 'both-modified-same-region',
    detectedAt: '2026-12-30T12:23:47.000Z',
    local: { hash: hashBytes(localL), modifiedAt: null },
    remote: { hash: hashBytes(actualR), modifiedAt: null },
  })
  const injectedCalls: string[] = []
  const engine = makeSyncV2Engine(syncDir, {
    credentials: makeCredentials(syncDir),
    localObjectIndex: makeLocalIndex(localStore),
    scanLocal: async () => {
      throw new Error('scanLocal must not be called when observeConflictRemote is injected')
    },
    observeConflictRemote: async (path) => {
      injectedCalls.push(path)
      return { kind: 'found', hash: hashBytes(enc('override-r2')) }
    },
    providerFactory: () => {
      throw new Error('providerFactory must not be called when observeConflictRemote is injected')
    },
  })
  const [item] = await engine.listConflicts!()
  const batch = await engine.resolveConflicts!({
    choice: 'keep-local',
    items: [{ path: PLUGINS_PATH, planId: item!.planId }],
  })
  assert.deepEqual(injectedCalls, [PLUGINS_PATH])
  assert.equal(batch.applied.length, 0)
  assert.deepEqual(batch.failed, [{ path: PLUGINS_PATH, reason: 'plan-changed' }])
})

test('Issue #281 AC2/AC3：漂移下 keep-local / use-remote / delete 双向单轮收敛并自愈 manifest；纯 pull 与 decrypt-only 零远端写', async (t) => {
  const localL = enc('local-v1')
  const remoteR = enc('remote-actual-45')
  const manifestM = enc('manifest-stale-46')

  // 1) bidirectional: keep-local / use-remote / delete
  for (const choice of ['keep-local', 'use-remote', 'delete'] as const) {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    remote.store.set(PLUGINS_PATH, remoteR)
    remote.versions.set(PLUGINS_PATH, 2)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: manifestM })))
    remote.versions.set('manifest.json', 24)
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])

    const conflictStore = createSyncV2ConflictStore({ syncDir })
    await conflictStore.record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(remoteR), modifiedAt: null },
    })

    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await engine.resolveConflict!({ path: PLUGINS_PATH, choice, planId: item!.planId })

    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: makeFakeHost(syncDir),
      credentials: makeCredentials(syncDir),
      local: makeLocalSource(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    await runtime.enqueue({ sections: ['plugins'], direction: 'bidirectional', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, `${choice}: should succeed in one bidirectional round`)
    assert.equal(await conflictStore.get(PLUGINS_PATH), null, `${choice}: conflict should be cleared`)

    const parsed = readManifestV2(remote.store.get('manifest.json')!)
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind !== 'ok') return
    const baseline = await createBaselineStore({ syncDir, origin: WEBDAV_ORIGIN }).read('default')

    if (choice === 'keep-local') {
      assert.equal(dec(remote.store.get(PLUGINS_PATH)!), dec(localL))
      assert.equal(parsed.manifest.objects[PLUGINS_PATH]?.hash, hashBytes(localL))
      assert.equal(baseline?.objects[PLUGINS_PATH]?.hash, hashBytes(localL))
    } else if (choice === 'use-remote') {
      assert.equal(dec(localStore.get(PLUGINS_PATH)!), dec(remoteR))
      assert.equal(parsed.manifest.objects[PLUGINS_PATH]?.hash, hashBytes(remoteR), 'use-remote must heal drifted manifest in same bidirectional round')
      assert.equal(baseline?.objects[PLUGINS_PATH]?.hash, hashBytes(remoteR))
    } else {
      assert.equal(localStore.has(PLUGINS_PATH), false)
      assert.equal(remote.store.has(PLUGINS_PATH), false)
      assert.equal(parsed.manifest.objects[PLUGINS_PATH], undefined)
      assert.ok(parsed.manifest.tombstones[PLUGINS_PATH] !== undefined)
      assert.equal(baseline?.objects[PLUGINS_PATH], undefined)
    }
  }

  // 2) 纯 pull 轮在漂移下零远端写入（仍更新本机并清冲突）
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    remote.store.set(PLUGINS_PATH, remoteR)
    remote.store.set('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: manifestM })))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    const conflictStore = createSyncV2ConflictStore({ syncDir })
    await conflictStore.record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(remoteR), modifiedAt: null },
    })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: makeCredentials(syncDir),
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId })

    const writesBefore = remote.writeCalls
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: makeFakeHost(syncDir),
      credentials: makeCredentials(syncDir),
      local: makeLocalSource(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    await runtime.enqueue({ sections: ['plugins'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.equal(dec(localStore.get(PLUGINS_PATH)!), dec(remoteR))
    assert.equal(await conflictStore.get(PLUGINS_PATH), null)
    assert.equal(remote.writeCalls, writesBefore, 'pure pull round must perform zero remote writes even when manifest drifted')
  }

  // 3) decrypt-only 通道 pull 轮在漂移下零远端写入
  {
    const syncDir = await setupSyncDir(t)
    const remote = makeMemRemote()
    const pass = 'decrypt-only-pass-281'
    const scope = syncScopeOrDefault(syncDir)
    const cipher = createPasswordSnapshotCipher(pass, `webdav:${scope.profile}`, CHANNEL_PASSWORD_KEY_ID)
    const encStack = composeProviderStack(makeWebDavFakeProvider(remote), {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: true,
    })
    await encStack.provider.write(PLUGINS_PATH, remoteR)
    await encStack.provider.write('manifest.json', writeManifestV2(manifestOf({ [PLUGINS_PATH]: manifestM })))
    const localStore = new Map<ObjectPath, Uint8Array>([[PLUGINS_PATH, localL]])
    const conflictStore = createSyncV2ConflictStore({ syncDir })
    await conflictStore.record({
      path: PLUGINS_PATH,
      sectionId: 'plugins',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-30T12:23:47.000Z',
      local: { hash: hashBytes(localL), modifiedAt: null },
      remote: { hash: hashBytes(remoteR), modifiedAt: null },
    })
    const creds = makeCredentials(syncDir, { decrypt: pass })
    const engine = makeSyncV2Engine(syncDir, {
      credentials: creds,
      localObjectIndex: makeLocalIndex(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    const [item] = await engine.listConflicts!()
    await engine.resolveConflict!({ path: PLUGINS_PATH, choice: 'use-remote', planId: item!.planId })

    const writesBefore = remote.writeCalls
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: makeFakeHost(syncDir),
      credentials: creds,
      local: makeLocalSource(localStore),
      providerFactory: () => makeWebDavFakeProvider(remote),
    })
    await runtime.enqueue({ sections: ['plugins'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1)
    assert.equal(dec(localStore.get(PLUGINS_PATH)!), dec(remoteR))
    assert.equal(remote.writeCalls, writesBefore, 'decrypt-only pull round must perform zero remote writes')
  }
})
