/**
 * T5 / S-18：section digest 必须由「写前扫描条目 + 本轮 landed 投影」得到，
 * 不得直接拿写前缓存摘要当最终值；pull / merge 之后摘要与基线必须等于按最终文件重算的结果。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type {
  ContentHash,
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { LandedObjectRecord } from '../coordinator/types.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { createSyncV2BaseBlobStore } from '../state/base-blob-store.ts'
import { baselineOriginFor, createBaselineStore } from './baseline-store.ts'
const TEST_ORIGIN = baselineOriginFor({ channel: 'git', repoUrl: '', branch: 'auto', objectsRoot: 'objects' })
import { hashBytes } from '../core/handlers/conflict.ts'
import { projectSectionDigest } from './landed-baseline.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import { writeManifestV2 } from '../model/manifest.ts'
import type { LocalSectionSource } from './executor.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

function sectionDigestOf(entries: Record<string, Uint8Array>, encrypted = false) {
  const ordered = Object.entries(entries)
    .map(([path, bytes]) => ({ path, hash: hashBytes(bytes) }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  const body = ordered.map((entry) => `${entry.path}\u0000${entry.hash}`).sort().join('\u0001')
  const hex = createHash('sha256').update(enc(`sync-v2-section:v1\u0000${body}`)).digest('hex')
  return {
    hash: `sha256:${hex}` as ContentHash,
    objectCount: ordered.length,
    encrypted,
  }
}

function ledgerRecord(partial: Partial<LandedObjectRecord> & Pick<LandedObjectRecord, 'path' | 'action' | 'localHash' | 'remoteHash'>): LandedObjectRecord {
  return { ...partial, sectionId: 'settings' }
}

test('projectSectionDigest：按最终 localHash 替换/删除，结果等于按最终条目重算', () => {
  const a = enc('a')
  const bOld = enc('b-old')
  const bNew = enc('b-new')
  const c = enc('c')
  const scanEntries: Record<string, ObjectEntry> = {
    'settings/a.json': { path: 'settings/a.json' as ObjectPath, hash: hashBytes(a), size: a.byteLength, kind: 'file' },
    'settings/b.json': { path: 'settings/b.json' as ObjectPath, hash: hashBytes(bOld), size: bOld.byteLength, kind: 'file' },
    'settings/c.json': { path: 'settings/c.json' as ObjectPath, hash: hashBytes(c), size: c.byteLength, kind: 'file' },
  }
  const landed: LandedObjectRecord[] = [
    ledgerRecord({ path: 'settings/a.json' as ObjectPath, action: 'removed-local', localHash: null, remoteHash: null }),
    ledgerRecord({ path: 'settings/b.json' as ObjectPath, action: 'pulled', localHash: hashBytes(bNew), remoteHash: hashBytes(bNew), size: bNew.byteLength, kind: 'file' }),
    ledgerRecord({ path: 'settings/c.json' as ObjectPath, action: 'skipped', localHash: hashBytes(c), remoteHash: null }),
  ]
  const projected = projectSectionDigest(scanEntries, landed, false)
  assert.deepEqual(projected, sectionDigestOf({ 'settings/b.json': bNew, 'settings/c.json': c }))
  assert.equal(projected.objectCount, 2)
})

test('projectSectionDigest：不与写前摘要相等（确实用的是投影而不是旧值）', () => {
  const oldBytes = enc('old')
  const newBytes = enc('new')
  const entries: Record<string, ObjectEntry> = {
    'settings/x.json': { path: 'settings/x.json' as ObjectPath, hash: hashBytes(oldBytes), size: oldBytes.byteLength, kind: 'file' },
  }
  const before = sectionDigestOf({ 'settings/x.json': oldBytes })
  const projected = projectSectionDigest(
    entries,
    [
      ledgerRecord({
        path: 'settings/x.json' as ObjectPath,
        action: 'merged',
        localHash: hashBytes(newBytes),
        remoteHash: hashBytes(newBytes),
        size: newBytes.byteLength,
        kind: 'file',
      }),
    ],
    false,
  )
  assert.notEqual(projected.hash, before.hash)
  assert.deepEqual(projected, sectionDigestOf({ 'settings/x.json': newBytes }))
})

interface FakeProvider extends SyncProvider {
  readonly writes: () => number
  seed(key: string, body: Uint8Array): void
  peek(key: string): Uint8Array | undefined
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
    seed(key, body) {
      store.set(key, body)
    },
    peek(key) {
      return store.get(key)
    },
    async connect() {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key })) }
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = store.get(ref.key)
      if (bytes === undefined) throw new Error(`not found: ${ref.key}`)
      return bytes
    },
    async write(key, body) {
      writes += 1
      store.set(key, body)
      return { key }
    },
    async remove(key) {
      store.delete(key)
    },
    async getVersion() {
      return undefined
    },
    async checkIntegrity() {
      return 'ok'
    },
  }
}

/** 真分区语义的本机替身：scan 自带 manifest.sections 摘要，写入会更新 store 与摘要。 */
function localWithDigests(initial: Record<string, string>): {
  readonly source: LocalSectionSource
  readonly store: Map<string, Uint8Array>
  scanCount: () => number
} {
  const store = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(initial)) store.set(path, enc(text))
  let scans = 0
  const snapshot = (): { entries: Record<string, ObjectEntry>; digest: ReturnType<typeof sectionDigestOf>; manifest: ManifestV2 } => {
    const entries: Record<string, ObjectEntry> = {}
    const bytesMap: Record<string, Uint8Array> = {}
    for (const [path, bytes] of store) {
      bytesMap[path] = bytes
      entries[path] = { path: path as ObjectPath, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
    }
    const digest = sectionDigestOf(bytesMap)
    const manifest: ManifestV2 = {
      schema: MANIFEST_V2_SCHEMA,
      schemaVersion: MANIFEST_V2_VERSION,
      groupId: 'local',
      providerId: 'local',
      deviceId: 'device-a',
      createdAt: '2026-12-04T00:00:00.000Z',
      generation: 1,
      parentGeneration: null,
      objects: entries,
      tombstones: {},
      sections: { settings: digest } as ManifestV2['sections'],
      capabilitiesUsed: ['list', 'read'],
    }
    return { entries, digest, manifest }
  }
  const source: LocalSectionSource = {
    async scan(_section: SectionId) {
      scans += 1
      const snap = snapshot()
      return {
        manifest: snap.manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          const bytes = store.get(path)
          if (bytes === undefined) throw new Error(`missing local ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section, path, body, expectedHash) {
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) throw new Error(`local changed: ${path}`)
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash) {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) throw new Error(`local changed: ${path}`)
      store.delete(path)
    },
  }
  return { source, store, scanCount: () => scans }
}

function snapshotOf(files: Record<string, string>, overrides: Partial<ManifestV2> = {}): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  const bytesMap: Record<string, Uint8Array> = {}
  for (const [path, text] of Object.entries(files)) {
    const bytes = enc(text)
    bytesMap[path] = bytes
    objects[path] = { path: path as ObjectPath, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-default',
    providerId: 'provider-a',
    deviceId: 'device-remote',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: { settings: sectionDigestOf(bytesMap) } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
    ...overrides,
  }
}

async function makeRuntime(
  local: LocalSectionSource,
  remoteManifest: ManifestV2,
): Promise<{ runtime: Awaited<ReturnType<typeof makeSyncV2Runtime>>; dir: string; provider: FakeProvider }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-digest-'))
  const provider = fakeProvider()
  const runtime = await makeSyncV2Runtime({
    syncDir: dir,
    adapters: [] as ConfigAdapter<unknown>[],
    host: {} as HostContext,
    credentials: { resolve: async () => undefined },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    observerFactory: () => ({
      capabilities: () => ['list', 'read'],
      observe: async () => ({ status: 'ok' as const, manifest: remoteManifest }),
    }),
    local,
  })
  provider.seed('manifest.json', writeManifestV2(remoteManifest))
  return { runtime, dir, provider }
}

test('S-18 pull：单侧 pull 后 final digest 与按最终文件重算一致，且 manifestRequired=false 零远端写', async () => {
  const oldText = '{"v":"old"}'
  const newText = '{"v":"new"}'
  const local = localWithDigests({ 'settings/a.json': oldText })
  const baseline = snapshotOf({ 'settings/a.json': oldText })
  const remote = snapshotOf({ 'settings/a.json': newText })
  const { runtime, dir, provider } = await makeRuntime(local.source, remote)
  try {
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', baseline)
    provider.seed('settings/a.json', enc(newText))
    await runtime.enqueue({ sections: ['settings'], direction: 'pull', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1)

    const expected = sectionDigestOf({ 'settings/a.json': enc(newText) })
    const saved = await runtime.baseline()
    assert.ok(saved !== null)
    assert.equal(saved.objects['settings/a.json']?.hash, hashBytes(enc(newText)), '基线对象对齐最终远端值')
    assert.deepEqual(saved.sections.settings, expected, '基线摘要 = 按最终文件重算')
    assert.notEqual(saved.sections.settings.hash, baseline.sections.settings.hash, '不是写前旧摘要')
    assert.equal(provider.writes(), 0, 'pull 不写远端对象/manifest')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('S-18 merge：双向合并写入后 digest/baseline 与最终对象一致', async () => {
  const baseText = '{"a":1}'
  const localText = '{"a":1,"local":2}'
  const remoteText = '{"a":1,"remote":3}'
  const local = localWithDigests({ 'settings/a.json': localText })
  const baseline = snapshotOf({ 'settings/a.json': baseText })
  const remote = snapshotOf({ 'settings/a.json': remoteText })
  const { runtime, dir, provider } = await makeRuntime(local.source, remote)
  try {
    await createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN }).write('default', baseline)
    await createSyncV2BaseBlobStore({ syncDir: dir }).put(enc(baseText), hashBytes(enc(baseText)))
    provider.seed('settings/a.json', enc(remoteText))
    await runtime.enqueue({ sections: ['settings'], direction: 'bidirectional', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, `双向合并应成功 :: ${JSON.stringify(report)}`)

    const finalLocal = local.store.get('settings/a.json')
    assert.ok(finalLocal !== undefined)
    const finalHash = hashBytes(finalLocal)
    const expectedDigest = sectionDigestOf({ 'settings/a.json': finalLocal })

    const saved = await runtime.baseline()
    assert.ok(saved !== null)
    assert.equal(saved.objects['settings/a.json']?.hash, finalHash, '基线对象 = 最终合并结果')
    assert.deepEqual(saved.sections.settings, expectedDigest, '基线摘要 = 按最终对象重算')

    const remoteManifestRaw = provider.peek('manifest.json')
    assert.ok(remoteManifestRaw !== undefined)
    const parsed = JSON.parse(new TextDecoder().decode(remoteManifestRaw)) as ManifestV2
    assert.equal(parsed.objects['settings/a.json']?.hash, finalHash, '远端清单引用最终合并结果')
    assert.deepEqual(parsed.sections.settings, expectedDigest, '远端清单摘要 = 按最终对象重算')
    assert.deepEqual(hashBytes(provider.peek('settings/a.json')!), finalHash, '远端对象字节 = 最终合并结果')
    assert.equal(local.scanCount(), 1, '投影正确时不额外重扫分区')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
