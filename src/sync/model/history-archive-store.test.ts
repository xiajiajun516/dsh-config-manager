/**
 * D2-A：S3 / WebDAV 历史归档包装 + 归档对象复用/裁剪 + 旧版本字节读回（内存 provider）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import type { ContentHash, ManifestV2, SyncProvider } from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { writeManifestV2 } from './manifest.ts'
import { writeHistoryArchiveVersion } from './history-archive-store.ts'
import {
  SYNC_V2_ARCHIVE_VERSION_PREFIX,
  listArchiveV2Timeline,
  readArchiveV2ObjectBytes,
  readArchiveV2VersionObjects,
} from '../timeline/remote-timeline.ts'

function sha256(bytes: Uint8Array): ContentHash {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

class MemoryProvider {
  readonly store = new Map<string, Uint8Array>()
  readonly capabilities = new Set(['read', 'write', 'list', 'delete']) as SyncProvider['capabilities']
  get id(): string { return 'memory:test' }
  async read(ref: { key: string }): Promise<Uint8Array> {
    const value = this.store.get(ref.key)
    if (value === undefined) throw Object.assign(new Error('notfound'), { kind: 'notfound' })
    return value
  }
  async write(key: string, bytes: Uint8Array): Promise<{ key: string }> {
    this.store.set(key, bytes)
    return { key }
  }
  async remove(key: string): Promise<void> { this.store.delete(key) }
  async list(prefix: string): Promise<Array<{ key: string }>> {
    return [...this.store.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key }))
  }
}

function manifestOf(generation: number, body: string): ManifestV2 {
  const bytes = new TextEncoder().encode(body)
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation,
    parentGeneration: generation > 1 ? generation - 1 : null,
    createdAt: `2026-12-1${generation}T10:00:00.000Z`,
    deviceId: 'dev-a',
    providerId: 'memory:test',
    objects: {
      'skills/a.md': { path: 'skills/a.md', hash: sha256(bytes), size: bytes.byteLength, kind: 'file' },
    },
    tombstones: {},
    sections: {
      skills: { hash: sha256(new TextEncoder().encode(`sec-${generation}`)), objectCount: 1, encrypted: false },
    } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  }
}

test('历史归档：包装清单 + 对象副本；当前对象被覆盖后旧版仍可取回；裁剪回收无主归档对象', async () => {
  const provider = new MemoryProvider()
  const asProvider = provider as unknown as SyncProvider
  const oldBytes = new TextEncoder().encode('alpha-old')
  await provider.write('skills/a.md', oldBytes)
  const m1 = manifestOf(1, 'alpha-old')
  const file1 = await writeHistoryArchiveVersion({ provider: asProvider, manifest: m1, objectKeyOf: (p) => p, maxManifests: 2 })

  const newBytes = new TextEncoder().encode('alpha-new')
  await provider.write('skills/a.md', newBytes)
  const m2 = manifestOf(2, 'alpha-new')
  const file2 = await writeHistoryArchiveVersion({ provider: asProvider, manifest: m2, objectKeyOf: (p) => p, maxManifests: 2 })
  assert.notEqual(file1, file2)

  // 当前对象已是新内容，但旧版本归档仍能取回旧字节
  const oldRead = await readArchiveV2ObjectBytes({
    provider,
    snapshotId: `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file1.slice('history/manifests/'.length)}`,
    objectPath: 'skills/a.md',
    expectedHash: sha256(oldBytes),
  })
  assert.deepEqual([...(oldRead ?? [])], [...oldBytes])

  const versions = await listArchiveV2Timeline({ provider: asProvider })
  assert.equal(versions.length, 2)
  const listed = await readArchiveV2VersionObjects({
    provider: asProvider,
    snapshotId: versions[0]!.id,
  })
  assert.equal(listed.kind, 'ok')

  // 第三版裁剪掉第一版：旧归档清单与只被它引用的归档对象一并清掉
  const newerBytes = new TextEncoder().encode('alpha-v3')
  await provider.write('skills/a.md', newerBytes)
  const m3 = manifestOf(3, 'alpha-v3')
  await writeHistoryArchiveVersion({ provider: asProvider, manifest: m3, objectKeyOf: (p) => p, maxManifests: 2 })
  const manifestKeys = [...provider.store.keys()].filter((key) => key.startsWith('history/manifests/'))
  assert.equal(manifestKeys.length, 2)
  assert.equal(manifestKeys.includes(file1), false, '旧归档清单必须被裁掉')
  const oldAgain = await readArchiveV2ObjectBytes({
    provider,
    snapshotId: `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file1.slice('history/manifests/'.length)}`,
    objectPath: 'skills/a.md',
    expectedHash: sha256(oldBytes),
  })
  assert.equal(oldAgain, null)
  const objectKeys = [...provider.store.keys()].filter((key) => key.startsWith('history/objects/'))
  assert.equal(objectKeys.length, 2, '只保留仍被保留清单引用的归档对象')
})

test('历史归档：旧格式裸 ManifestV2 仍可列出（不要求归档对象索引）', async () => {
  const provider = new MemoryProvider()
  const asProvider = provider as unknown as SyncProvider
  const legacy = manifestOf(1, 'legacy-body')
  provider.store.set('history/manifests/v2-000000001-20261210T100000-deadbeef.json', writeManifestV2(legacy))
  const versions = await listArchiveV2Timeline({ provider: asProvider })
  assert.equal(versions.length, 1)
  assert.equal(versions[0]?.generation, 1)
})
