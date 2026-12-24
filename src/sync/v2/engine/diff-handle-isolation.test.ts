/**
 * T7/S-29/H2：一次性 ObservationHandle 隔离并发 observe/preview + 有界 TTL/LRU 句柄表。
 *
 * 证明四件事（缺一条即漏掉一类真实缺陷）：
 *  ① 并发两个同 groupId 观测 A/B：各拿自己的句柄，preview 结果互不串台（B 看不到 A 的对象）；
 *  ② 安全门与 preview 消费的是同一个句柄对象（端口不再按 groupId 二次查缓存）；
 *  ③ 已使用 / 伪造 / 过期 / groupId 不匹配的句柄都被明确拒绝（不重算、不回退缓存）；
 *  ④ 大量 groupId / 连续观测后句柄表条数受上界约束并淘汰旧条目（有界内存）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { ManifestV2, ObjectEntry, SyncProvider } from '../contracts.ts'
import type { RemoteObservation } from '../providers/observe.ts'
import { hashOf } from '../coordinator/test-fixtures.ts'
import { SyncTransportError, SyncObservationError } from '../../transport.ts'
import { createSyncV2DiffSource } from './diff-source.ts'
import {
  BoundedObservationHandleTable,
  SyncV2EngineError,
  SyncV2ObservationError,
  createSyncV2Engine,
} from './port.ts'
import type { SyncV2DiffObservation, SyncV2DiffSource } from './port.ts'
import { createLazyHostDiffSource } from './host-diff.ts'
import type { HostCredentialPort } from './host-diff.ts'
import type { LocalScanResult } from './scan.ts'
import type { ObservationHandle as FrozenObservationHandle, ProviderReadPin as FrozenProviderReadPin } from '../repair-contracts.ts'

/* ------------------------------------------------------------------ 夹具 */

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

function obsOk(objects: readonly ObjectEntry[]): RemoteObservation {
  return {
    status: 'ok',
    manifest: manifestOf(objects),
    objects: objects.map((item) => ({ key: item.path, hash: item.hash, size: item.size })),
  }
}

function scanOf(objects: readonly ObjectEntry[]): LocalScanResult {
  return { manifest: manifestOf(objects), unreadable: [], stats: { objects: objects.length, bytes: objects.length * 8 } }
}

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function classesOf(entries: readonly { path: string; class: string }[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const item of entries) out[item.path] = item.class
  return out
}

function validShapeHandle(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'forged-handle-0001',
    kind: 'diff-preview',
    groupId: null,
    providerId: 'test',
    providerIdentity: 'test',
    observedAt: '2026-12-03T00:00:00.000Z',
    pin: { kind: 'provider-version', version: 'test' },
    remote: { status: 'ok', manifest: manifestOf([]) },
    singleUse: true,
    baseline: null,
    encrypted: false,
    ...overrides,
  }
}

const emptyQueue = { list: async () => [], cancel: async () => undefined }

/* ------------------------------------------------- ① 并发同 groupId 不串台 */

test('HYP-2：并发同 groupId 的 A/B 观测各持句柄，preview 结果互不串台', async () => {
  let seq = 0
  const scans: Array<ReturnType<typeof deferred>> = []
  const remotes: Array<ReturnType<typeof deferred>> = []
  const source = createSyncV2DiffSource({
    scanLocal: async () => {
      const index = (seq += 1)
      const gate = deferred()
      scans[index] = gate
      await gate.promise
      return scanOf([entry(`local-${index}.md`, index)])
    },
    observeRemote: async () => {
      const index = seq
      const gate = deferred()
      remotes[index] = gate
      await gate.promise
      return obsOk([entry(`remote-${index}.md`, index + 100)])
    },
    encrypted: () => false,
    baseline: { read: async () => null },
  })

  const pendingA = source.observe('group-same')
  const pendingB = source.observe('group-same')

  // B 先完成观测（模拟「后发请求先到」），A 仍停在观测中。
  remotes[2]?.resolve()
  scans[2]?.resolve()
  const handleB = await pendingB
  remotes[1]?.resolve()
  scans[1]?.resolve()
  const handleA = await pendingA

  assert.notEqual(handleA.id, handleB.id, '每次 observe 必须 mint 独立句柄（不是按 groupId 复用）')
  assert.equal(handleA.groupId, 'group-same')
  assert.equal(handleB.groupId, 'group-same')
  assert.equal(handleA.kind, 'diff-preview')
  assert.equal(handleA.singleUse, true)

  // 反序并发 preview：B 先，A 后；若按 groupId 查缓存，A 会拿到 B 的观测（或反之）。
  const [entriesB, entriesA] = await Promise.all([source.preview(handleB), source.preview(handleA)])
  const classesA = classesOf(entriesA)
  const classesB = classesOf(entriesB)

  assert.deepEqual(classesA, { 'local-1.md': 'local-only', 'remote-1.md': 'remote-only' })
  assert.deepEqual(classesB, { 'local-2.md': 'local-only', 'remote-2.md': 'remote-only' })
  assert.equal('local-2.md' in classesA || 'remote-2.md' in classesA, false, 'A 的 preview 不得含 B 的对象')
  assert.equal('local-1.md' in classesB || 'remote-1.md' in classesB, false, 'B 的 preview 不得含 A 的对象')
})

test('HYP-2 端口层：并发 previewDiff(同 groupId) 各自结果成组、互不交叉', async () => {
  let seq = 0
  const source = createSyncV2DiffSource({
    scanLocal: async () => {
      const index = (seq += 1)
      const gate = deferred()
      setTimeout(gate.resolve, index % 2 === 0 ? 10 : 20)
      await gate.promise
      return scanOf([entry(`local-${index}.md`, index)])
    },
    observeRemote: async () => {
      const index = seq
      const gate = deferred()
      setTimeout(gate.resolve, index % 2 === 0 ? 20 : 10)
      await gate.promise
      return obsOk([entry(`remote-${index}.md`, index + 100)])
    },
    encrypted: () => false,
    baseline: { read: async () => null },
  })
  const engine = createSyncV2Engine({ queue: emptyQueue, diff: source })

  const results = await Promise.all(
    Array.from({ length: 6 }, () => engine.previewDiff('group-same')),
  )
  const indices = results.map((entries) => {
    const paths = entries.map((row) => row.path).sort()
    const local = paths.find((path) => path.startsWith('local-'))
    const remote = paths.find((path) => path.startsWith('remote-'))
    assert.ok(local !== undefined && remote !== undefined, JSON.stringify(paths))
    const localIndex = local.slice('local-'.length, -'.md'.length)
    const remoteIndex = remote.slice('remote-'.length, -'.md'.length)
    assert.equal(localIndex, remoteIndex, '同一次结果的 local/remote 必须来自同一次观测')
    assert.equal(paths.length, 2, '不得混入其它请求的观测对象: ' + JSON.stringify(paths))
    return localIndex
  })
  assert.equal(new Set(indices).size, 6, '6 个并发请求必须各自得到一次独立观测的结果')
})

/* ------------------------------------------- ② 安全门与 preview 同一 handle */

test('安全门与 preview 使用同一个 handle 对象（不按 groupId 二次查找）', async () => {
  const inner = createSyncV2DiffSource({
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    observeRemote: async () => obsOk([entry('a.md', 1)]),
    encrypted: () => false,
    baseline: { read: async () => null },
  })
  const observed: unknown[] = []
  const previewed: unknown[] = []
  const spy: SyncV2DiffSource = {
    async observe(groupId) {
      const observation = await inner.observe(groupId)
      observed.push(observation)
      return observation
    },
    async preview(handle) {
      previewed.push(handle)
      return await inner.preview(handle)
    },
  }
  const engine = createSyncV2Engine({ queue: emptyQueue, diff: spy })
  const entries = await engine.previewDiff('group-one')
  assert.equal(observed.length, 1)
  assert.equal(previewed.length, 1)
  assert.equal(previewed[0], observed[0], '安全门评估的 view 与 preview 消费的句柄必须是同一个对象')
  assert.deepEqual(entries, [{ path: 'a.md', class: 'both' }])
})

test('安全门拒绝时 preview 不被调用；同一句柄若被直接重放也已被消费语义约束', async () => {
  let previewCalls = 0
  const inner = createSyncV2DiffSource({
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    observeRemote: async () => obsOk([entry('a.md', 1)]),
    encrypted: () => false,
    baseline: { read: async () => null },
  })
  const spy: SyncV2DiffSource = {
    observe: async (groupId) => await inner.observe(groupId),
    async preview(handle) {
      previewCalls += 1
      return await inner.preview(handle)
    },
  }
  // 远端 missing + 基线非空 ⇒ 安全门 remote-vanished 拒绝；preview 不得运行。
  const baseline = manifestOf([entry('a.md', 1)])
  const refusing = createSyncV2DiffSource({
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    observeRemote: async () => ({ status: 'missing', objects: [], reason: 'not-found' }),
    encrypted: () => false,
    baseline: { read: async () => baseline },
  })
  const engine = createSyncV2Engine({
    queue: emptyQueue,
    diff: {
      observe: async (groupId) => await refusing.observe(groupId),
      preview: async (handle) => {
        previewCalls += 1
        return await refusing.preview(handle)
      },
    },
  })
  const error = await engine.previewDiff('group-one').then(
    () => null,
    (caught: unknown) => caught,
  )
  assert.ok(error instanceof SyncV2EngineError)
  assert.equal(error.code, 'remote-vanished')
  assert.equal(previewCalls, 0, '安全门拒绝后 preview 一次都不许调')
  // spy 仍可正常完成一轮，说明拒绝路径没有污染句柄表。
  const engine2 = createSyncV2Engine({ queue: emptyQueue, diff: spy })
  assert.deepEqual(await engine2.previewDiff('group-one'), [{ path: 'a.md', class: 'both' }])
})

/* ------------------------------------ ③ 已用 / 伪造 / 过期 / group 不匹配 */

test('已使用 / 伪造 / 形状非法 / groupId 不匹配的句柄都被明确拒绝', async () => {
  let observations = 0
  const source = createSyncV2DiffSource({
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    observeRemote: async () => {
      observations += 1
      return obsOk([entry('a.md', 1)])
    },
    encrypted: () => false,
    baseline: { read: async () => null },
  })
  const handle = await source.observe('group-one')
  assert.equal(observations, 1)
  assert.deepEqual(await source.preview(handle), [{ path: 'a.md', class: 'both' }])
  assert.equal(observations, 1, 'preview 复用观测快照，不重读远端')

  // 重复使用（已消费）→ observation-expired
  await assert.rejects(
    () => source.preview(handle),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
  )
  // 伪造的合法形状句柄（未 mint）→ observation-expired
  await assert.rejects(
    () => source.preview(validShapeHandle() as never),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
  )
  // 形状非法（null / 空对象 / kind 错 / 非一次性）→ observation-invalid
  for (const bad of [null, {}, validShapeHandle({ kind: 'sync-round' }), validShapeHandle({ singleUse: false })]) {
    await assert.rejects(
      () => source.preview(bad as never),
      (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-invalid',
      '应拒非法句柄: ' + JSON.stringify(bad),
    )
  }
  // groupId 不匹配 → observation-invalid，且不消费原句柄
  const second = await source.observe('group-two')
  const mismatched = { ...second, groupId: 'group-other' }
  await assert.rejects(
    () => source.preview(mismatched),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-invalid',
  )
  assert.deepEqual(await source.preview(second), [{ path: 'a.md', class: 'both' }])
})

test('过期句柄被拒（TTL 由注入时钟判定）；过期分钟后再用也不行', async () => {
  let now = 1_000
  const source = createSyncV2DiffSource({
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    observeRemote: async () => obsOk([entry('a.md', 1)]),
    encrypted: () => false,
    baseline: { read: async () => null },
    observationBounds: { ttlMs: 100, now: () => now },
  })
  const handle = await source.observe('group-one')
  assert.equal(handle.observedAt, new Date(1_000).toISOString())
  now = 1_050
  // TTL 内仍可用
  assert.deepEqual(await source.preview(handle), [{ path: 'a.md', class: 'both' }])

  const expiring = await source.observe('group-one')
  now = 1_150 // observedAt=1050，ttl=100 ⇒ 1150 到点
  await assert.rejects(
    () => source.preview(expiring),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
  )
})

/* ------------------------------------------- ④ 大量 groupId 后条数有界 */

test('有界 TTL/LRU 句柄表：maxEntries 淘汰最旧、get 命中提升 LRU、TTL 过期清理', () => {
  let now = 0
  const table = new BoundedObservationHandleTable<number>({ maxEntries: 3, ttlMs: 100, now: () => now })
  table.put('handle-0000', 1)
  table.put('handle-0001', 2)
  table.put('handle-0002', 3)
  assert.equal(table.size(), 3)
  assert.equal(table.get('handle-0000'), 1, '命中同时刷新 LRU 顺序')
  table.put('handle-0003', 4)
  assert.equal(table.size(), 3, '条数绝不能超过 maxEntries')
  assert.equal(table.get('handle-0001'), undefined, '最久未使用的条目被淘汰')
  assert.equal(table.get('handle-0000'), 1)
  assert.equal(table.get('handle-0002'), 3)
  assert.equal(table.get('handle-0003'), 4)

  now = 100
  assert.equal(table.size(), 0, 'TTL 到点后条目被清理')
  assert.equal(table.get('handle-0000'), undefined)
})

test('连续大量不同 groupId 请求后旧句柄被淘汰、新句柄仍可用（内存有界）', async () => {
  const source = createSyncV2DiffSource({
    scanLocal: async (groupId) => scanOf([entry(`${groupId ?? 'active'}.md`, 1)]),
    observeRemote: async () => obsOk([]),
    encrypted: () => false,
    baseline: { read: async () => null },
    observationBounds: { maxEntries: 4, ttlMs: 60_000, now: () => 0 },
  })
  const handles: SyncV2DiffObservation[] = []
  for (let index = 0; index < 20; index += 1) {
    handles.push(await source.observe(`group-${index}`))
  }
  // 最早 16 个已被淘汰，只剩最后 4 个
  for (let index = 0; index < 16; index += 1) {
    await assert.rejects(
      () => source.preview(handles[index]!),
      (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
      `旧句柄 group-${index} 必须已被淘汰`,
    )
  }
  for (let index = 16; index < 20; index += 1) {
    const entries = await source.preview(handles[index]!)
    assert.deepEqual(entries, [{ path: `group-${index}.md`, class: 'local-only' }])
  }
})

/* ---------------------------------------------- 懒源（host-diff lazy 包装） */

function fakeWebdavProvider(options: {
  readonly listDetailed: () => Promise<unknown>
  readonly connect?: () => Promise<void>
}): SyncProvider {
  return {
    id: 'fake',
    kind: 'webdav',
    capabilities: new Set(['list', 'read', 'write', 'delete']),
    connect: options.connect ?? (async () => undefined),
    test: async () => ({ ok: true, message: 'ok', capabilities: new Set(['list', 'read']) }),
    list: async () => [],
    listDetailed: options.listDetailed,
    read: async () => {
      // 远端无清单（missing）：与 e2e fakeProvider 同款，保证分类出 local-only 而不是 corrupt。
      throw new SyncTransportError('remote manifest missing', { kind: 'notfound', retryable: false })
    },
    write: async (key: string) => ({ key }),
    remove: async () => undefined,
    getVersion: async () => undefined,
    checkIntegrity: async () => 'ok',
  } as unknown as SyncProvider
}

function credentials(): HostCredentialPort {
  return {
    async resolve(ref) {
      return ref === 'DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD' ? { value: 'pw-test' } : undefined
    },
  }
}

function webdavConfig() {
  return {
    schemaVersion: 2,
    transport: 'webdav' as const,
    webdav: { url: 'https://dav.example.com/dsh', username: 'u' },
  }
}

test('lazy host 源：按 handleId 一次性消费；有界淘汰旧句柄（替代无界 lastByGroup）', async () => {
  const source = createLazyHostDiffSource({
    syncDir: 'C:/unused-sync-dir',
    credentials: credentials(),
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    readConfig: async () => webdavConfig() as never,
    providerFactory: () => fakeWebdavProvider({ listDetailed: async () => ({ kind: 'ok', objects: [] }) }),
    observationBounds: { maxEntries: 2, ttlMs: 60_000, now: () => 1_000 },
  })

  const first = await source.observe('group-1')
  assert.equal(first.kind, 'diff-preview')
  assert.equal(first.singleUse, true)
  assert.equal(first.providerId, 'webdav')
  assert.match(first.providerIdentity, /^webdav:https:\/\/dav\.example\.com\/dsh\/dsh-config-manager\/objects:unified:plaintext$/)
  assert.equal(first.pin.kind, 'provider-version')
  // 冻结契约结构兼容（编译器可赋值断言，防 port.ts 内镜像类型与 repair-contracts 漂移）
  const frozenHandle: FrozenObservationHandle = first
  const frozenPin: FrozenProviderReadPin = first.pin
  assert.equal(frozenHandle.singleUse, true)
  assert.equal(frozenPin.kind, 'provider-version')
  assert.equal(first.observedAt, new Date(1_000).toISOString())
  assert.equal(JSON.stringify(first).includes('pw-test'), false, '句柄不得夹带凭据值')

  const entries = await source.preview(first)
  assert.deepEqual(entries, [{ path: 'a.md', class: 'local-only' }])
  await assert.rejects(
    () => source.preview(first),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
    '同一句柄第二次 preview 必须被拒',
  )

  const h2 = await source.observe('group-2')
  const h3 = await source.observe('group-3')
  const h4 = await source.observe('group-4')
  // maxEntries=2：h2/h3/h4 依次写入后，最旧的 h2 被淘汰（不再是无界 lastByGroup）。
  await assert.rejects(
    () => source.preview(h2),
    (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
    '超出上界的最旧句柄必须被淘汰（不再是无界 Map）',
  )
  assert.deepEqual(await source.preview(h3), [{ path: 'a.md', class: 'local-only' }])
  assert.deepEqual(await source.preview(h4), [{ path: 'a.md', class: 'local-only' }])
})

test('lazy host 源：B-20 保留 provider.connect() 与 SyncObservationError 结构化分类透出', async () => {
  let connects = 0
  const okSource = createLazyHostDiffSource({
    syncDir: 'C:/unused-sync-dir',
    credentials: credentials(),
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    readConfig: async () => webdavConfig() as never,
    providerFactory: () =>
      fakeWebdavProvider({
        connect: async () => {
          connects += 1
        },
        listDetailed: async () => ({ kind: 'ok', objects: [] }),
      }),
  })
  const handle = await okSource.observe(null)
  assert.ok(connects >= 1, 'observe 必须先 await provider.connect()（自动命名空间探测也会 connect 候选 provider）')
  assert.ok(['ok', 'missing', 'corrupt'].includes(handle.remote.status))
  await okSource.preview(handle)

  const failing = createLazyHostDiffSource({
    syncDir: 'C:/unused-sync-dir',
    credentials: credentials(),
    scanLocal: async () => scanOf([entry('a.md', 1)]),
    readConfig: async () => webdavConfig() as never,
    providerFactory: () =>
      fakeWebdavProvider({
        listDetailed: async () => {
          throw new SyncTransportError('upstream 401 token=sk-secret-401', {
            kind: 'auth',
            retryable: false,
            status: 401,
            code: 'auth-token-rejected',
          })
        },
      }),
  })
  await assert.rejects(
    () => failing.observe(null),
    (error: unknown) => {
      // 不得被重新 catch 成 remote-observe-failed / SyncV2SourceError
      assert.ok(error instanceof SyncObservationError, '必须透出 SyncObservationError 结构化分类')
      assert.equal(error.observation.kind, 'auth')
      assert.equal(error.observation.code, 'auth-token-rejected')
      assert.equal(error.observation.retryable, false)
      assert.equal(String((error as Error).message).includes('sk-secret-401'), false)
      return true
    },
  )
})
