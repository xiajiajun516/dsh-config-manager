/**
 * 差异源单测（Wave 8）：分类表逐行钉住 + observe/preview 的接线行为。
 *
 * 表见 `diff-source.ts` 文件头。每条测试名直接对应该表的一行，改语义必然改红。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { ContentHash, ManifestV2, ObjectEntry, ObjectPath, RemoteObjectRef } from '../contracts.ts'
import type { DomainHashRef } from '../security/integrity.ts'
import { hashOf } from '../coordinator/test-fixtures.ts'
import type { RemoteObservation } from '../providers/observe.ts'
import { SyncV2SourceError } from './sources.ts'
import type { LocalScanResult } from './scan.ts'
import { classifyRemoteDiff, createSyncV2DiffSource } from './diff-source.ts'
import { SyncV2ObservationError } from './port.ts'

function entry(path: string, seed: number): ObjectEntry {
  return { path, hash: hashOf(seed), size: 8, kind: 'file' }
}

function manifestOf(objects: readonly ObjectEntry[]): ManifestV2 {
  const map: Record<string, ObjectEntry> = {}
  for (const item of objects) map[item.path] = item
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'provider-a',
    objects: map,
    sections: {},
    tombstones: {},
    capabilitiesUsed: ['list', 'read'],
  } as ManifestV2
}

function refs(objects: readonly ObjectEntry[]): RemoteObjectRef[] {
  return objects.map((item) => ({ key: item.path, hash: item.hash, size: item.size }))
}

function obsOk(objects: readonly ObjectEntry[]): RemoteObservation {
  return { status: 'ok', manifest: manifestOf(objects), objects: refs(objects) }
}

function obsCorrupt(objects: readonly ObjectEntry[]): RemoteObservation {
  return { status: 'corrupt', objects: refs(objects), reason: 'sealed-unreadable' }
}

function obsMissing(objects: readonly ObjectEntry[] = []): RemoteObservation {
  return objects.length === 0 ? { status: 'missing', objects: [], reason: 'not-found' } : { status: 'missing', objects: refs(objects), reason: 'not-found' }
}

function scanOf(objects: readonly ObjectEntry[], unreadable: readonly ObjectPath[] = []): LocalScanResult {
  return { manifest: manifestOf(objects), unreadable, stats: { objects: objects.length, bytes: objects.length * 8 } }
}

function classesOf(entries: readonly { path: string; class: string }[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const item of entries) out[item.path] = item.class
  return out
}

test('status ok：同 hash → both；仅本机 → local-only；仅远端 → remote-only', () => {
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 1), entry('b.md', 2)],
    unreadable: [],
    remote: obsOk([entry('a.md', 1), entry('c.md', 3)]),
    baseline: null,
  })
  assert.deepEqual(entries, [
    { path: 'a.md', class: 'both' },
    { path: 'b.md', class: 'local-only' },
    { path: 'c.md', class: 'remote-only' },
  ])
})

test('status ok：两侧都改 → conflict；本地未动（等于基线）→ both', () => {
  const baseline = manifestOf([entry('a.md', 1), entry('b.md', 2)])
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 9), entry('b.md', 2)],
    unreadable: [],
    remote: obsOk([entry('a.md', 5), entry('b.md', 7)]),
    baseline,
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'conflict', 'b.md': 'both' })
})

test('status corrupt + objects 有：objects 照用逐对象比，两侧都改 → conflict（不降级 unknown）', () => {
  const baseline = manifestOf([entry('a.md', 1), entry('b.md', 2)])
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 9), entry('b.md', 2), entry('only-local.md', 4)],
    unreadable: [],
    remote: obsCorrupt([entry('a.md', 5), entry('b.md', 2)]),
    baseline,
  })
  assert.deepEqual(classesOf(entries), {
    'a.md': 'conflict',
    'b.md': 'both',
    'only-local.md': 'local-only',
  })
})

test('status missing + objects 空：本机对象全部 local-only（合法的首次同步）', () => {
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 1), entry('b.md', 2)],
    unreadable: [],
    remote: obsMissing(),
    baseline: null,
  })
  assert.deepEqual(entries, [
    { path: 'a.md', class: 'local-only' },
    { path: 'b.md', class: 'local-only' },
  ])
})

test('status missing + objects 非空：全部 unknown，一条 local-only 都没有', () => {
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 1), entry('b.md', 2)],
    unreadable: [],
    remote: obsMissing([entry('a.md', 1), entry('z.md', 9)]),
    baseline: null,
  })
  assert.deepEqual(entries, [
    { path: 'a.md', class: 'unknown' },
    { path: 'b.md', class: 'unknown' },
    { path: 'z.md', class: 'unknown' },
  ])
  assert.equal(entries.some((item) => item.class === 'local-only'), false)
})

test('本机 unreadable：这些路径一律 unknown（远端也有也一样）', () => {
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 1)],
    unreadable: ['a.md', 'gone.md'],
    remote: obsOk([entry('a.md', 1)]),
    baseline: null,
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'unknown', 'gone.md': 'unknown' })
})

test('status corrupt + objects 空：远端无法枚举，本机对象全部 unknown（不猜 local-only）', () => {
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 1), entry('b.md', 2)],
    unreadable: [],
    remote: obsCorrupt([] as readonly ObjectEntry[]),
    baseline: null,
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'unknown', 'b.md': 'unknown' })
})

test('远端 ref 缺 hash → unknown（不猜成相同也不猜成不同）', () => {
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 1)],
    unreadable: [],
    remote: { status: 'ok', manifest: manifestOf([entry('a.md', 1)]), objects: [{ key: 'a.md' }] },
    baseline: null,
  })
  assert.deepEqual(entries, [{ path: 'a.md', class: 'unknown' }])
})

test('确定性：同样输入两次分类结果逐字节相同，且按 path 字典序', () => {
  const inputs = {
    local: [entry('b.md', 2), entry('a.md', 1)],
    unreadable: [] as readonly ObjectPath[],
    remote: obsOk([entry('c.md', 3), entry('a.md', 4)]),
    baseline: null,
  }
  const first = JSON.stringify(classifyRemoteDiff(inputs))
  const second = JSON.stringify(classifyRemoteDiff(inputs))
  assert.equal(first, second)
  assert.deepEqual(
    (JSON.parse(first) as { path: string }[]).map((item) => item.path),
    ['a.md', 'b.md', 'c.md'],
  )
})

test('preview 未 observe：伪造/未知句柄被拒，绝不自读远端', async () => {
  let scanned = 0
  const source = createSyncV2DiffSource({
    scanLocal: async () => {
      scanned += 1
      return scanOf([])
    },
    observeRemote: async () => obsOk([]),
    encrypted: () => false,
    baseline: { read: async () => null },
  })
  const forged = {
    id: 'forged-but-well-formed',
    kind: 'diff-preview',
    groupId: null,
    providerId: 'diff',
    providerIdentity: 'diff',
    observedAt: '2026-12-03T00:00:00.000Z',
    pin: { kind: 'provider-version', version: 'diff-preview' },
    remote: { status: 'ok', manifest: manifestOf([]) },
    singleUse: true,
    baseline: null,
    encrypted: false,
  } as const
  await assert.rejects(
    () => source.preview(forged),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
  )
  await assert.rejects(
    () => source.preview(null as never),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-invalid',
  )
  assert.equal(scanned, 0)
})

test('observe → preview：复用同一份观测，且 view 三件齐全', async () => {
  let scans = 0
  let observations = 0
  const source = createSyncV2DiffSource({
    scanLocal: async () => {
      scans += 1
      return scanOf([entry('a.md', 1), entry('b.md', 2)])
    },
    observeRemote: async () => {
      observations += 1
      return obsOk([entry('a.md', 1), entry('c.md', 3)])
    },
    encrypted: () => false,
    baseline: { read: async () => null },
  })

  const view = await source.observe('g-1')
  assert.equal(view.baseline, null)
  assert.equal(view.remote.status, 'ok')
  assert.equal(view.encrypted, false)
  assert.equal(view.maxDropRatio, undefined)
  assert.equal(view.kind, 'diff-preview')
  assert.equal(view.singleUse, true)
  assert.equal(view.groupId, 'g-1')

  const entries = await source.preview(view)
  assert.deepEqual(entries, [
    { path: 'a.md', class: 'both' },
    { path: 'b.md', class: 'local-only' },
    { path: 'c.md', class: 'remote-only' },
  ])
  assert.equal(scans, 1)
  assert.equal(observations, 1)
  // 一次性消费：同一句柄第二次 preview 必须被拒（不重算、不读缓存）。
  await assert.rejects(
    () => source.preview(view),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
  )
})

test('hash 形状坏：抛 diff-undetermined，不静默当成不同', () => {
  assert.throws(
    () =>
      classifyRemoteDiff({
        local: [{ path: 'a.md', hash: 'not-a-hash' as ContentHash, size: 1, kind: 'file' }],
        unreadable: [],
        remote: obsOk([]),
        baseline: null,
      }),
    (error: unknown) => error instanceof SyncV2SourceError && error.code === 'diff-undetermined',
  )
})

/**
 * 性能护栏：三份来源必须**并发**取。
 *
 * 串行时一次 observe 的耗时 = 本机扫描 + 远端观测 + 基线读，三者相加；
 * 并发后 = 三者里最慢的那个。这条测试用 40ms × 3 的假延迟量出让出量：
 * 断言总耗时明显低于「相加」（90ms），即证明不是顺序 await。
 */
test('observe：本机扫描 / 远端观测 / 基线 三份来源并发取（耗时≈最慢的一份，不是相加）', async () => {
  const delay = async <T>(ms: number, value: T): Promise<T> => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    return value
  }
  const source = createSyncV2DiffSource({
    scanLocal: async () => await delay(40, scanOf([entry('a.md', 1)])),
    observeRemote: async () => await delay(40, obsOk([entry('a.md', 1)])),
    encrypted: () => false,
    baseline: { read: async () => await delay(40, null) },
  })

  const started = Date.now()
  await source.observe('g-perf')
  const elapsed = Date.now() - started

  assert.ok(elapsed < 90, `三份来源串行需要 ~120ms，实际 ${elapsed}ms ⇒ 说明仍有一处顺序 await`)
})

test('BUG-18a：仅本机单侧修改（远端仍等于基线）⇒ both，绝不误报 conflict', () => {
  const baseline = manifestOf([entry('a.md', 1), entry('b.md', 2)])
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 9), entry('b.md', 2)],
    unreadable: [],
    remote: obsOk([entry('a.md', 1), entry('b.md', 7)]),
    baseline,
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'both', 'b.md': 'both' })
})

test('BUG-18b：远端物理域 ref（chunked/ciphertext）优先取 manifest 明文逻辑 hash，绝不拿物理摘要比明文', () => {
  const plainA = entry('a.md', 1)
  const physA: RemoteObjectRef & DomainHashRef = {
    key: 'a.md',
    hash: hashOf(99), // 物理域（密文/分块指针）摘要，与明文 hashOf(1) 不同
    physicalHash: hashOf(99),
    hashDomain: 'chunked',
    size: 128,
  }
  const entries = classifyRemoteDiff({
    local: [plainA],
    unreadable: [],
    remote: { status: 'ok', manifest: manifestOf([plainA]), objects: [physA] },
    baseline: manifestOf([plainA]),
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'both' })

  // 物理域 ref 且 manifest 中无对应逻辑 hash ⇒ unknown，绝不拿物理摘要判 conflict
  const unknownEntries = classifyRemoteDiff({
    local: [plainA],
    unreadable: [],
    remote: { status: 'corrupt', objects: [physA], reason: 'sealed-unreadable' },
    baseline: manifestOf([plainA]),
  })
  assert.deepEqual(classesOf(unknownEntries), { 'a.md': 'unknown' })
})

test('BUG-18c：基线存在时一删一改（delete-vs-modify）⇒ conflict，而非 local-only/remote-only', () => {
  const baseline = manifestOf([entry('a.md', 1), entry('b.md', 2)])
  // a.md：本机改(9)、远端删；b.md：本机删、远端改(7)
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 9)],
    unreadable: [],
    remote: obsOk([entry('b.md', 7)]),
    baseline,
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'conflict', 'b.md': 'conflict' })
})

test('BUG-18d：status corrupt 时即使单侧等于基线也不采信基线（仍报 conflict）', () => {
  const baseline = manifestOf([entry('a.md', 1)])
  const entries = classifyRemoteDiff({
    local: [entry('a.md', 9)],
    unreadable: [],
    remote: obsCorrupt([entry('a.md', 1)]),
    baseline,
  })
  assert.deepEqual(classesOf(entries), { 'a.md': 'conflict' })
})
