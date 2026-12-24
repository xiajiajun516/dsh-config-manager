/**
 * T5 / S-07：AUDIT-noop 转正 —— 双向无变化轮必须零写。
 *
 * 真实临时目录 + 真实文件系统：远端对象/manifest 存在磁盘上，断言字节 / mtime / hash，
 * baseline 文件字节 / mtime，generation 不变，批次 flush 不被调用（Git 无新 commit）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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
import type { ObjectListOutcome } from '../providers/listing.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { baselineOriginFor, createBaselineStore, originBaselinePath } from './baseline-store.ts'
const TEST_ORIGIN = baselineOriginFor({ channel: 'git', repoUrl: '', branch: 'auto', objectsRoot: 'objects' })
import type { LocalSectionSource } from './executor.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import { writeManifestV2 } from '../model/manifest.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

function sectionDigestOf(entries: Record<string, Uint8Array>) {
  const ordered = Object.entries(entries)
    .map(([path, bytes]) => ({ path, hash: hashBytes(bytes) }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  const body = ordered.map((entry) => `${entry.path}\u0000${entry.hash}`).sort().join('\u0001')
  const hex = createHash('sha256').update(enc(`sync-v2-section:v1\u0000${body}`)).digest('hex')
  return { hash: `sha256:${hex}` as ContentHash, objectCount: ordered.length, encrypted: false }
}

function snapshotOf(files: Record<string, string>): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  const raw: Record<string, Uint8Array> = {}
  for (const [path, text] of Object.entries(files)) {
    const bytes = enc(text)
    raw[path] = bytes
    objects[path] = { path: path as ObjectPath, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-default',
    providerId: 'provider-a',
    deviceId: 'device-a',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 3,
    parentGeneration: 2,
    objects,
    tombstones: {},
    sections: { settings: sectionDigestOf(raw) } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  }
}

function localSource(files: Record<string, string>): LocalSectionSource {
  const store = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(files)) store.set(path, enc(text))
  return {
    async scan(_section: SectionId) {
      const objects: Record<string, ObjectEntry> = {}
      const raw: Record<string, Uint8Array> = {}
      for (const [path, bytes] of store) {
        raw[path] = bytes
        objects[path] = { path: path as ObjectPath, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
      }
      return {
        manifest: {
          ...snapshotOf({}),
          objects,
          sections: { settings: sectionDigestOf(raw) } as ManifestV2['sections'],
        },
        async read(path: ObjectPath): Promise<Uint8Array> {
          const bytes = store.get(path)
          if (bytes === undefined) throw new Error(`missing local ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section: SectionId, path: ObjectPath, body: Uint8Array, expectedHash: ContentHash | null): Promise<void> {
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) throw new Error(`local changed: ${path}`)
      store.set(path, body)
    },
    async removeObject(_section: SectionId, path: ObjectPath, expectedHash: ContentHash): Promise<void> {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) throw new Error(`local changed: ${path}`)
      store.delete(path)
    },
  }
}

interface FsProvider extends SyncProvider {
  readonly stats: {
    readonly writes: () => number
    readonly removes: () => number
    readonly flushCalls: () => number
    readonly commits: () => number
  }
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

function fsProvider(root: string): FsProvider {
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write', 'delete'])
  const counts = { writes: 0, removes: 0, flushCalls: 0, commits: 0 }
  let batch: Map<string, Uint8Array | null> | null = null
  const pathOf = (key: string): string => join(root, ...key.split('/'))
  const listFiles = async (): Promise<string[]> => {
    const { readdir } = await import('node:fs/promises')
    const out: string[] = []
    const walk = async (dir: string, prefix: string): Promise<void> => {
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
        if (entry.isDirectory()) await walk(join(dir, entry.name), rel)
        else out.push(rel)
      }
    }
    await walk(root, '')
    return out
  }
  const apply = async (key: string, body: Uint8Array | null): Promise<void> => {
    const target = pathOf(key)
    if (body === null) {
      await rm(target, { force: true })
      return
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, body)
  }
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    stats: {
      writes: () => counts.writes,
      removes: () => counts.removes,
      flushCalls: () => counts.flushCalls,
      commits: () => counts.commits,
    },
    async connect() {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      const keys = await listFiles()
      return { kind: 'ok', objects: keys.map((key) => ({ key })) }
    },
    async list(): Promise<RemoteObjectRef[]> {
      return (await listFiles()).map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      return new Uint8Array(await readFile(pathOf(ref.key)))
    },
    async write(key, body) {
      counts.writes += 1
      if (batch !== null) batch.set(key, new Uint8Array(body))
      else await apply(key, body)
      return { key }
    },
    async remove(key) {
      counts.removes += 1
      if (batch !== null) batch.set(key, null)
      else await apply(key, null)
    },
    async getVersion() {
      return undefined
    },
    async checkIntegrity() {
      return 'ok'
    },
    async beginBatch() {
      batch = new Map()
    },
    async flushBatch() {
      counts.flushCalls += 1
      if (batch === null) return
      const staged = batch
      batch = null
      if (staged.size === 0) return
      for (const [key, body] of staged) await apply(key, body)
      counts.commits += 1
    },
    async abortBatch() {
      batch = null
    },
  } as FsProvider & {
    beginBatch(): Promise<void>
    flushBatch(): Promise<void>
    abortBatch(): Promise<void>
  }
}

test('AUDIT-noop：双向无变化轮零远端写/零 flush/零 manifest 与 baseline 写，generation 不变', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-noop-'))
  const remoteRoot = join(dir, 'remote')
  await mkdir(remoteRoot, { recursive: true })
  try {
    const files = { 'settings/a.json': '{"a":1}', 'settings/b.txt': 'hello' }
    const baseline = snapshotOf(files)
    const remoteManifest = snapshotOf(files)
    const provider = fsProvider(remoteRoot)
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
      local: localSource(files),
    })

    const baselineStore = createBaselineStore({ syncDir: dir, origin: TEST_ORIGIN })
    await baselineStore.write('default', baseline)
    await mkdir(join(remoteRoot, 'settings'), { recursive: true })
    for (const [path, text] of Object.entries(files)) {
      await writeFile(join(remoteRoot, ...path.split('/')), enc(text))
    }
    await writeFile(join(remoteRoot, 'manifest.json'), writeManifestV2(remoteManifest))

    const manifestPath = join(remoteRoot, 'manifest.json')
    const baselinePath = originBaselinePath(dir, 'default', TEST_ORIGIN)
    const snap = async (file: string) => ({
      bytes: await readFile(file),
      mtimeMs: (await stat(file)).mtimeMs,
      hash: createHash('sha256').update(await readFile(file)).digest('hex'),
    })
    const beforeManifest = await snap(manifestPath)
    const beforeBaseline = await snap(baselinePath)
    const beforeWrites = provider.stats.writes()
    const beforeRemoves = provider.stats.removes()
    const beforeFlushes = provider.stats.flushCalls()
    const beforeCommits = provider.stats.commits()
    // 让 mtime 可区分：静止一小段（文件系统时间粒度）。
    await new Promise((resolve) => setTimeout(resolve, 25))

    await runtime.enqueue({ sections: ['settings'], direction: 'bidirectional', trigger: 'manual' })
    const report = await runtime.runOnce()

    assert.equal(
      report.succeeded,
      1,
      `无变化轮任务应 succeeded :: ${JSON.stringify(report)} tasks=${JSON.stringify(await runtime.queue.list())}`,
    )
    assert.equal(report.failed, 0)
    assert.equal(report.changed, false, '无变化轮必须明确报告 changed:false（自动轮据此映射 v1 空轮 upToDate）')
    const tasks = await runtime.queue.list()
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.state, 'succeeded')

    const afterManifest = await snap(manifestPath)
    assert.deepEqual(afterManifest.bytes, beforeManifest.bytes, 'manifest 字节不变')
    assert.equal(afterManifest.mtimeMs, beforeManifest.mtimeMs, 'manifest mtime 不变（零写盘）')
    assert.equal(afterManifest.hash, beforeManifest.hash, 'manifest hash 不变')

    const saved = await runtime.baseline()
    assert.ok(saved !== null)
    assert.equal(saved.generation, baseline.generation, '本地 baseline generation 不变')
    assert.equal(saved.createdAt, baseline.createdAt, 'baseline createdAt 不变')
    const afterBaseline = await snap(baselinePath)
    assert.deepEqual(afterBaseline.bytes, beforeBaseline.bytes, 'baseline 文件字节不变')
    assert.equal(afterBaseline.mtimeMs, beforeBaseline.mtimeMs, 'baseline 文件 mtime 不变（零写盘）')

    assert.equal(provider.stats.writes(), beforeWrites, '远端对象/manifest 零写')
    assert.equal(provider.stats.removes(), beforeRemoves, '远端零删除')
    assert.equal(provider.stats.flushCalls(), beforeFlushes, '零 flushBatch（无新 commit）')
    assert.equal(provider.stats.commits(), beforeCommits, 'Git/batch 无新提交')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
