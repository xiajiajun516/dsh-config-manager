/**
 * 五个数据源适配的验收（WS-A/C · Wave 4）。
 *
 * 判据口径（brief 硬要求）：
 * - 每个源至少一条「真数据」用例：注入真实形状的记录（真 manifest / 真账本 / 真设备记录），
 *   断言的是投影结果，不是「函数被调用过」；
 * - 每个源至少一条「缺源如实报缺」用例：读入器缺失 ⇒ 该源**不出现** ⇒ 端口报
 *   `capability-missing`，绝不出现 `available:true` 配空数组；
 * - 未知绝不并进「无差异」（R-04）：远端三态 `missing` / `corrupt` 与坏 hash 都必须抛。
 *
 * 端到端用例故意经 `createSyncV2Engine`：源与端口的咬合（谁先过安全门、缺源翻成什么码）
 * 只有把两者接起来才证得了。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { ChangeRecord, ManifestV2, ObjectEntry } from '../contracts.ts'
import type { RemoteObservation } from '../coordinator/safety-gate.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { hashOf } from '../coordinator/test-fixtures.ts'
import type { SyncV2TaskQueueSource } from './port.ts'
import { SyncV2EngineError, SyncV2ObservationError, createSyncV2Engine } from './port.ts'
import { SyncV2SourceError, createSyncV2Sources } from './sources.ts'
import type { SyncV2SourcesInput } from './sources.ts'
import type { LocalObjectIndex } from '../repair-contracts.ts'

/* -------------------------------------------------------------- 夹具 */

function entry(path: string, seed: number): ObjectEntry {
  return { path, hash: hashOf(seed), size: seed + 1, kind: 'file' }
}

function manifestWith(objects: readonly ObjectEntry[]): ManifestV2 {
  const record: Record<string, ObjectEntry> = {}
  for (const item of objects) record[item.path] = item
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 4,
    parentGeneration: 3,
    createdAt: '2026-12-02T00:00:00.000Z',
    deviceId: 'device-local',
    providerId: 'provider-a',
    objects: record,
    tombstones: {},
    // 分区摘要有 19 个必填键；本文件的断言只用 objects，故显式留空并标注来源。
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: [],
  }
}

/** 端口必需的队列面：这些用例不含队列语义，只保证端口能构造出来。 */
const queue: SyncV2TaskQueueSource = {
  async list() {
    return []
  },
  async cancel() {
    return
  },
}

const REMOTE_OK = (manifest: ManifestV2): RemoteObservation => ({ status: 'ok', manifest })

function expectSourceErrorCode(error: unknown, code: string): void {
  assert.ok(error instanceof SyncV2SourceError, '应抛 SyncV2SourceError，实际: ' + String(error))
  assert.equal(error.code, code)
}

/* -------------------------------------------------------------- 差异 */

test('diff：真实三方清单把五类差异各给一条', async () => {
  const local = [entry('a/same.json', 1), entry('a/local-only.json', 2), entry('a/both-changed.json', 3), entry('a/new-local.json', 4)]
  const remoteObjects = [entry('a/same.json', 1), entry('a/remote-only.json', 5), entry('a/both-changed.json', 6), entry('a/new-remote.json', 7)]
  const baselineObjects = [
    entry('a/same.json', 1),
    entry('a/both-changed.json', 9),
    entry('a/deleted-both.json', 8),
    // local-only / remote-only 的口径是「另一侧删掉了、这一侧没再改」⇒ 基线里必须有它们。
    entry('a/local-only.json', 2),
    entry('a/remote-only.json', 5),
  ]

  const sources = createSyncV2Sources({
    readBaseline: async () => ({ baseline: manifestWith(baselineObjects), local }),
    observeRemote: async () => ({ remote: REMOTE_OK(manifestWith(remoteObjects)), encrypted: false }),
  })
  assert.ok(sources.diff !== undefined, '读入器齐全时必须产出 diff 源')

  const view = await sources.diff.observe(null)
  assert.equal(view.encrypted, false, 'observe 必须直通加密标记')
  assert.equal(view.remote.status, 'ok')

  const entries = await sources.diff.preview(view)
  const byPath = new Map(entries.map((row) => [row.path, row.class]))
  assert.equal(byPath.get('a/same.json'), 'both', '两侧同 hash 且基线有 = both')
  assert.equal(byPath.get('a/local-only.json'), 'local-only', '只有本机有且未改 = local-only')
  assert.equal(byPath.get('a/remote-only.json'), 'remote-only', '只有远端有且未改 = remote-only')
  assert.equal(byPath.get('a/new-local.json'), 'new', '基线没有而本机有 = new')
  assert.equal(byPath.get('a/new-remote.json'), 'new', '基线没有而远端有 = new')
  assert.equal(byPath.get('a/both-changed.json'), 'conflict', '双方相对基线都改过 = conflict')
  assert.equal(byPath.has('a/deleted-both.json'), false, '两侧都没了 = 没有可执行差异，不出条目')
})

test('diff：单侧改动算 both（可收敛），双方都改才算 conflict', async () => {
  const baseline = [entry('x.json', 1), entry('y.json', 2)]
  const local = [entry('x.json', 1), entry('y.json', 3)]
  const remote = [entry('x.json', 4), entry('y.json', 2)]

  const sources = createSyncV2Sources({
    readBaseline: async () => ({ baseline: manifestWith(baseline), local }),
    observeRemote: async () => ({ remote: REMOTE_OK(manifestWith(remote)), encrypted: false }),
  })
  // F4：preview 必须先 observe（cache-miss 不得自读远端绕过安全门）。
  const observation = await sources.diff!.observe(null)
  const entries = await sources.diff!.preview(observation)
  const byPath = new Map(entries.map((row) => [row.path, row.class]))
  assert.equal(byPath.get('x.json'), 'both', '只有远端改过：不是冲突，必须能自动收敛')
  assert.equal(byPath.get('y.json'), 'both', '只有本机改过：同上')
})

test('diff：远端缺失不并进「无差异」，坏 hash 与重复路径点名抛', async () => {
  const local = [entry('a.json', 1)]
  const missing = createSyncV2Sources({
    readBaseline: async () => ({ baseline: null, local }),
    observeRemote: async () => ({ remote: { status: 'missing' }, encrypted: false }),
  })
  const missingHandle = await missing.diff!.observe(null)
  await assert.rejects(
    () => missing.diff!.preview(missingHandle),
    (error: unknown) => {
      expectSourceErrorCode(error, 'diff-undetermined')
      return true
    },
    '远端 missing + 空本地必须抛，不得返回空数组',
  )

  const badHash = createSyncV2Sources({
    readBaseline: async () => ({ baseline: null, local }),
    observeRemote: async () => ({
      remote: REMOTE_OK(manifestWith([{ path: 'a.json', hash: 'not-a-hash', size: 1, kind: 'file' }])),
      encrypted: false,
    }),
  })
  const badHashHandle = await badHash.diff!.observe(null)
  await assert.rejects(
    () => badHash.diff!.preview(badHashHandle),
    (error: unknown) => {
      expectSourceErrorCode(error, 'diff-undetermined')
      assert.match((error as SyncV2SourceError).message, /remote:a\.json/, '错误必须点名是哪一侧、哪个路径')
      return true
    },
  )

  const duplicated = createSyncV2Sources({
    readBaseline: async () => ({ baseline: null, local: [entry('a.json', 1), entry('a.json', 2)] }),
    observeRemote: async () => ({ remote: REMOTE_OK(manifestWith([])), encrypted: false }),
  })
  const duplicatedHandle = await duplicated.diff!.observe(null)
  await assert.rejects(
    () => duplicated.diff!.preview(duplicatedHandle),
    (error: unknown) => {
      expectSourceErrorCode(error, 'diff-duplicate-path')
      return true
    },
  )
})

test('diff（F4）：cache-miss 的 preview 必须先 observe，绝不自读远端', async () => {
  let reads = 0
  const sources = createSyncV2Sources({
    readBaseline: async () => {
      reads += 1
      return { baseline: null, local: [entry('a.json', 1)] }
    },
    observeRemote: async () => {
      reads += 1
      return { remote: REMOTE_OK(manifestWith([])), encrypted: false }
    },
  })
  const unknownHandle = {
    id: 'never-observed-handle',
    kind: 'diff-preview',
    groupId: null,
    providerId: 'diff',
    providerIdentity: 'diff:sources',
    observedAt: '2026-12-03T00:00:00.000Z',
    pin: { kind: 'provider-version', version: 'diff-preview' },
    remote: { status: 'ok', manifest: manifestWith([]) },
    singleUse: true,
    baseline: null,
    encrypted: false,
  } as const
  await assert.rejects(
    () => sources.diff!.preview(unknownHandle),
    (error: unknown) => {
      assert.ok(error instanceof SyncV2ObservationError, '未 observe 的句柄必须被明确拒绝')
      assert.equal(error.code, 'observation-expired')
      return true
    },
    'F4：绕过 observe 的 preview 必须拒，而不是自己读一遍远端（那会跳过安全门）',
  )
  assert.equal(reads, 0, 'F4：被拒的 preview 一次读入器都不许调')
})

test('diff（F8）：manifest.objects 坏形状报带码错误，不静默当成没有对象', async () => {
  const broken = manifestWith([]) as ManifestV2 & { objects: unknown }
  Object.defineProperty(broken, 'objects', { value: ['not-a-map'], enumerable: true })
  const sources = createSyncV2Sources({
    readBaseline: async () => ({ baseline: null, local: [entry('a.json', 1)] }),
    observeRemote: async () => ({ remote: REMOTE_OK(broken as ManifestV2), encrypted: false }),
  })
  const handle = await sources.diff!.observe(null)
  await assert.rejects(
    () => sources.diff!.preview(handle),
    (error: unknown) => {
      expectSourceErrorCode(error, 'diff-undetermined')
      assert.match((error as SyncV2SourceError).message, /objects/, '错误必须说清坏的是 objects')
      return true
    },
    'F8：objects 为数组时不得 Object.values 出一堆垃圾算成「远端有对象」',
  )

  const absent = manifestWith([])
  Object.defineProperty(absent, 'objects', { value: undefined, enumerable: true })
  const missingMap = createSyncV2Sources({
    readBaseline: async () => ({ baseline: null, local: [] }),
    observeRemote: async () => ({ remote: REMOTE_OK(absent), encrypted: false }),
  })
  const missingMapHandle = await missingMap.diff!.observe(null)
  await assert.rejects(
    () => missingMap.diff!.preview(missingMapHandle),
    (error: unknown) => {
      expectSourceErrorCode(error, 'diff-undetermined')
      return true
    },
    'F8：objects 缺失必须是带码错误，不是 TypeError',
  )
})

test('diff：远端 corrupt 由安全门先拒，端到端不会走到差异计算', async () => {
  const engine = createSyncV2Engine({
    queue,
    diff: {
      async observe(groupId) {
        return {
          id: 'sources-corrupt-handle',
          kind: 'diff-preview' as const,
          groupId,
          providerId: 'test',
          providerIdentity: 'test',
          observedAt: new Date(0).toISOString(),
          pin: { kind: 'provider-version' as const, version: 'test' },
          remote: { status: 'corrupt' as const, reason: 'manifest-unreadable' },
          singleUse: true,
          baseline: manifestWith([entry('a.json', 1)]),
          encrypted: false,
        }
      },
      async preview() {
        throw new Error('preview must not run when the safety gate refuses')
      },
    },
  })
  await assert.rejects(
    () => engine.previewDiff(null),
    (error: unknown) => {
      assert.ok(error instanceof SyncV2EngineError, '安全门拒绝必须是引擎结构化错误')
      assert.equal(error.code, 'remote-manifest-corrupt', 'R-03：corrupt 必须有自己的码，不并进 missing')
      return true
    },
  )
})

/* -------------------------------------------------------------- 设备 */

test('devices：真实记录排序、缺名保留空串、坏时间降 null', async () => {
  const sources = createSyncV2Sources({
    readDeviceRecords: async () => [
      { deviceId: 'dev-old', deviceName: 'Old', lastSeenAt: '2026-11-01T00:00:00.000Z' },
      { deviceId: 'dev-unknown', deviceName: null, lastSeenAt: null },
      { deviceId: 'dev-current', deviceName: '  Me  ', lastSeenAt: '2026-11-20T00:00:00.000Z' },
      { deviceId: 'dev-bad-time', deviceName: '', lastSeenAt: 'not-a-time' },
    ],
    countActiveDevices: async () => 2,
    localDeviceId: 'dev-current',
  })

  const rows = await sources.devices!.list()
  assert.deepEqual(
    rows.map((row) => row.deviceId),
    ['dev-current', 'dev-old', 'dev-bad-time', 'dev-unknown'],
    '当前设备优先、lastSeenAt 倒序、不知道的垫底（同为不知道时按 deviceId 升序，顺序可复现）',
  )
  const current = rows[0]!
  assert.equal(current.isCurrent, true)
  assert.equal(current.deviceName, 'Me', '名字去首尾空白（空名由 UI 标 nameMissing）')
  assert.equal(rows[1]!.lastSeenAt, '2026-11-01T00:00:00.000Z', '可读时间戳原样上报')
  assert.equal(rows[2]!.lastSeenAt, null, '读不出来的时间戳降成 null，不能变成「刚见过」')
  assert.equal(rows[2]!.deviceName, '', '名字为空保留空串，绝不编一个')
  assert.equal(rows[3]!.lastSeenAt, null, '没报 lastSeenAt 同样是 null，不填 epoch')
  assert.equal(rows[3]!.deviceName, '', '没报名字保留空串，绝不编一个')
  assert.equal(await sources.devices!.activeCount(), 2)
})

test('devices：activeCount 非法返回值报 device-record-invalid', async () => {
  const sources = createSyncV2Sources({
    readDeviceRecords: async () => [],
    countActiveDevices: async () => -1,
  })
  await assert.rejects(
    () => sources.devices!.activeCount(),
    (error: unknown) => {
      expectSourceErrorCode(error, 'device-record-invalid')
      return true
    },
  )
})

test('devices：本机身份可惰性取值（装配期同步拿不到，list() 时才解析）', async () => {
  // 装配点（`assemble.ts`）是同步函数，身份却存在 `sync-state.json` 里要异步读盘。
  // 这里模拟真实时序：取值函数在 list() 之前返回 undefined，读盘完成后才给出 id。
  let resolved: string | undefined
  const sources = createSyncV2Sources({
    readDeviceRecords: async () => {
      resolved = 'dev-current'
      return [{ deviceId: 'dev-current', deviceName: 'Me', lastSeenAt: null }]
    },
    countActiveDevices: async () => 1,
    localDeviceId: () => resolved,
  })

  assert.equal(resolved, undefined, '取值函数在 list() 之前还不知道本机 id')
  const rows = await sources.devices!.list()
  assert.equal(rows[0]!.deviceId, 'dev-current')
  assert.equal(rows[0]!.isCurrent, true, 'isCurrent 必须在 list() 里按当时的身份判定，不能是装配期的快照')
})

/* -------------------------------------------------------------- 冲突 */

test('conflicts：真实待裁决事实原样投影，契约外 reason 抛错', async () => {
  const facts = {
    path: 'settings/app.json',
    reason: 'delete-vs-modify',
    ancestor: { hash: hashOf(1), text: '{"a":1}' },
    local: { hash: hashOf(2), text: '{"a":2}' },
    remote: { hash: null, text: null },
  } as const
  const sources = createSyncV2Sources({ readConflict: async () => facts })
  const triple = await sources.conflicts!.get('settings/app.json')
  assert.deepEqual(triple, facts, '三值 + reason 必须原样给到界面')
  assert.equal(triple!.remote.hash, null, '拿不到的一侧就是 null，不猜「两边一样」')

  const invalid = createSyncV2Sources({
    readConflict: async () => ({ ...facts, reason: 'unresolved-pending-merge' as never }),
  })
  await assert.rejects(
    () => invalid.conflicts!.get('settings/app.json'),
    (error: unknown) => {
      expectSourceErrorCode(error, 'conflict-record-invalid')
      return true
    },
  )
})

test('conflicts：null 表示没有未裁决冲突，端口如实报 not-found', async () => {
  const engine = createSyncV2Engine({ queue, conflicts: createSyncV2Sources({ readConflict: async () => null }).conflicts! })
  await assert.rejects(() => engine.conflictTriple('settings/app.json'), (error: unknown) => {
    assert.equal((error as { name?: string }).name, 'SyncV2NotFoundError', '不存在与「读不出」必须是两种错')
    return true
  })
})

/* -------------------------------------------------------------- 版本 */

test('versions：restore 走同一道 mutation gate，resolve 只读不过门', async () => {
  const calls: string[] = []
  const sources = createSyncV2Sources({
    resolveVersion: async () => true,
    restoreVersion: async (path, hash) => {
      calls.push('restore:' + path + '@' + hash)
      return { path, hash, action: 'restored', safetyCopy: { token: 'copy-1', createdAt: '2026-12-02T00:00:00.000Z', existed: true } }
    },
    withMutationGate: async (operation, run) => {
      calls.push('gate:' + operation)
      return run()
    },
  })
  const engine = createSyncV2Engine({ queue, versions: sources.versions! })
  const result = await engine.restoreVersion('settings/app.json', hashOf(7))
  assert.equal(result.action, 'restored')
  assert.equal(result.safetyCopy?.token, 'copy-1', '安全副本凭证必须透出')
  assert.deepEqual(calls, ['gate:sync-v2-restore-version', 'restore:settings/app.json@' + hashOf(7)], '写路径必须先过门')
})

test('versions：resolve 为 false 报 not-found，restore 返回别的版本即抛', async () => {
  const unknown = createSyncV2Engine({
    queue,
    versions: createSyncV2Sources({
      resolveVersion: async () => false,
      restoreVersion: async (path, hash) => ({ path, hash, action: 'noop', safetyCopy: null }),
      withMutationGate: async (_op, run) => run(),
    }).versions!,
  })
  await assert.rejects(() => unknown.restoreVersion('a.json', hashOf(1)), (error: unknown) => {
    assert.equal((error as { name?: string }).name, 'SyncV2NotFoundError')
    return true
  })

  const mismatched = createSyncV2Sources({
    resolveVersion: async () => true,
    restoreVersion: async () => ({ path: 'other.json', hash: hashOf(2), action: 'restored', safetyCopy: null }),
    withMutationGate: async (_op, run) => run(),
  })
  await assert.rejects(
    () => mismatched.versions!.restore('a.json', hashOf(1)),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-record-invalid')
      return true
    },
    '恢复到别的版本比失败更坏，必须抛',
  )
})

test('versions（F1）：restore 带写前条件，当前 hash 不符即拒写，绝不静默覆盖', async () => {
  const writes: string[] = []
  const sources = createSyncV2Sources({
    resolveVersion: async () => true,
    restoreVersion: async (path, hash) => {
      writes.push(path + '@' + hash)
      return { path, hash, action: 'restored', safetyCopy: null }
    },
    withMutationGate: async (_op, run) => run(),
    readCurrentHashes: async () => ({ 'a.json': hashOf(2) }),
  })

  const ok = await sources.versions!.restore('a.json', hashOf(1), { current: hashOf(2) })
  assert.equal(ok.action, 'restored', '条件成立时正常恢复')

  await assert.rejects(
    () => sources.versions!.restore('a.json', hashOf(1), { current: hashOf(3) }),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-precondition-failed')
      return true
    },
    'F1：预览之后本机又改过（hash 不符）⇒ 拒写，不覆盖别人的改动',
  )
  await assert.rejects(
    () => sources.versions!.restore('a.json', hashOf(1), { current: null }),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-precondition-failed')
      return true
    },
    'F1：null = 要求当前不存在（撤销删除时重建），存在即拒',
  )
  assert.deepEqual(writes, ['a.json@' + hashOf(1)], 'F1：只有条件成立那一次真的落到 restoreVersion')

  const blind = createSyncV2Sources({
    resolveVersion: async () => true,
    restoreVersion: async (path, hash) => ({ path, hash, action: 'restored', safetyCopy: null }),
    withMutationGate: async (_op, run) => run(),
    // 没有当前 hash 读入器 ⇒ 验不了条件
  })
  await assert.rejects(
    () => blind.versions!.restore('a.json', hashOf(1), { current: null }),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-precondition-failed')
      assert.match((error as SyncV2SourceError).message, /no current-hash reader/)
      return true
    },
    'F1：验不了条件也必须拒写（fail-closed），不是「当作条件通过」',
  )
})

/* -------------------------------------------------------------- 撤销 */

function record(seq: number, path: string, before: number | null, after: number | null): ChangeRecord {
  return {
    seq,
    txId: 'tx-1',
    at: '2026-12-02T00:00:00.000Z',
    path,
    ...(before === null ? {} : { beforeHash: hashOf(before) }),
    ...(after === null ? {} : { afterHash: hashOf(after) }),
    source: 'local',
  }
}

const bytesOf = (seed: number): Uint8Array => new Uint8Array([seed, seed, seed])

test('undo：真实账本 → restores 带字节、新建走 deletions、moved-on 进 skipped', async () => {
  const records = [record(1, 'a/modified.json', 1, 2), record(2, 'a/created.json', null, 3), record(3, 'a/removed.json', 4, null), record(4, 'a/moved-on.json', 5, 6)]
  const sources = createSyncV2Sources({
    readChangeRecords: async (txId) => (txId === 'tx-1' ? records : []),
    readCurrentHashes: async () => ({
      'a/modified.json': hashOf(2),
      'a/created.json': hashOf(3),
      // a/removed.json 的内容已不在本机 ⇒ 重建缺少字节，只能 skipped not-recreatable
      'a/moved-on.json': hashOf(99),
    }),
    readObjectBytes: async (path, hash) => (path === 'a/modified.json' ? bytesOf(1) : null),
  })

  const plan = await sources.undo!.plan('tx-1')
  assert.ok(plan !== null, '有记录就必须给出计划')
  assert.deepEqual(plan!.deletions, [{ path: 'a/created.json', expectedCurrentHash: hashOf(3) }], '该 tx 新建的对象，撤销 = 删除')
  assert.deepEqual(
    plan!.restores.map((row) => [row.path, row.expectedCurrentHash, [...(row.bytes ?? [])]]),
    [['a/modified.json', hashOf(2), [1, 1, 1]]],
    '恢复必须带目标字节，且 expectedCurrentHash 是当时写后的 hash',
  )
  assert.deepEqual(
    plan!.skipped,
    [
      { path: 'a/moved-on.json', reason: 'moved-on' },
      // F2：删除型事务现在走 if-none-exists 重建路径；这一版内容已不在本地 ⇒ 撤不了。
      // 用 not-recreatable，不拿 missing（那会被读成「文件丢了」）。
      { path: 'a/removed.json', reason: 'not-recreatable' },
    ],
    '被后续改动过的进 moved-on，重建不出内容的进 not-recreatable（按 path 升序）',
  )
})

test('undo（F2）：删除型事务可重建 —— expectedCurrentHash 为 null，内容在就给可执行 restore', async () => {
  const sources = createSyncV2Sources({
    readChangeRecords: async () => [record(1, 'a/removed.json', 4, null)],
    readCurrentHashes: async () => ({}),
    readObjectBytes: async (path, hash) => (hash === hashOf(4) ? bytesOf(4) : null),
  })
  const plan = await sources.undo!.plan('tx-1')
  assert.deepEqual(plan!.skipped, [], '内容可读就该撤得了，不得进 skipped')
  assert.deepEqual(
    plan!.restores.map((row) => [row.path, row.expectedCurrentHash, [...(row.bytes ?? [])]]),
    [['a/removed.json', null, [4, 4, 4]]],
    'F2：重建的写前条件是 if-none-exists（null），绝不拿编出来的 hash 无条件写',
  )

  const raced = createSyncV2Sources({
    readChangeRecords: async () => [record(1, 'a/removed.json', 4, null)],
    // 预览之后该位置又长出别的内容 ⇒ 条件不成立，不覆盖。
    readCurrentHashes: async () => ({ 'a/removed.json': hashOf(9) }),
    readObjectBytes: async () => bytesOf(4),
  })
  const racedPlan = await raced.undo!.plan('tx-1')
  assert.deepEqual(racedPlan!.restores, [], '当前已存在别的对象时不许重建')
  assert.deepEqual(racedPlan!.skipped, [{ path: 'a/removed.json', reason: 'moved-on' }])
})

test('undo：同一路径多次写取最早 before / 最晚 after', async () => {
  const sources = createSyncV2Sources({
    readChangeRecords: async () => [record(10, 'a.json', 1, 2), record(11, 'a.json', 2, 3), record(12, 'a.json', 3, 4)],
    readCurrentHashes: async () => ({ 'a.json': hashOf(4) }),
    readObjectBytes: async () => bytesOf(1),
  })
  const plan = await sources.undo!.plan('tx-1')
  assert.equal(plan!.restores.length, 1, '同一路径只撤销一次')
  assert.equal(plan!.restores[0]!.expectedCurrentHash, hashOf(4), '校验用的是该 tx 最后一次写入的 hash')
  assert.deepEqual([...(plan!.restores[0]!.bytes ?? [])], [1, 1, 1], '恢复目标是该 tx 之前的版本（最早一条的 before）')
})

test('undo（F3）：坏 record 只让它自己进 skipped conflict，同 tx 其它路径照常可撤', async () => {
  const broken = createSyncV2Sources({
    readChangeRecords: async () => [
      { seq: 1, txId: 'tx-1', at: '2026-12-02T00:00:00.000Z', path: 'a.json', source: 'local' },
      record(2, 'b.json', 1, 2),
    ],
    readCurrentHashes: async () => ({ 'b.json': hashOf(2) }),
    readObjectBytes: async () => bytesOf(1),
  })
  const plan = await broken.undo!.plan('tx-1')
  assert.deepEqual(
    plan!.skipped,
    [{ path: 'a.json', reason: 'conflict' }],
    'F3：坏 record 是「这一条说不清」，不是整本账本报废（更不是 missing）',
  )
  assert.deepEqual(
    plan!.restores.map((row) => row.path),
    ['b.json'],
    'F3：一条坏记录不得连带吞掉同 tx 里可撤销的路径',
  )

  const engine = createSyncV2Engine({
    queue,
    undo: createSyncV2Sources({
      readChangeRecords: async () => [],
      readCurrentHashes: async () => ({}),
      readObjectBytes: async () => null,
    }).undo!,
  })
  await assert.rejects(() => engine.planUndo('tx-none'), (error: unknown) => {
    assert.equal((error as { name?: string }).name, 'SyncV2NotFoundError')
    return true
  })
})

/* -------------------------------------------------------------- 装配：缺源如实报缺 */

test('装配：空输入不产出任何源，端口逐个报 capability-missing', async () => {
  const bundle = createSyncV2Sources({})
  assert.deepEqual(Object.keys(bundle), [], '一个读入器都没有时 bundle 必须空的，不是「五个空源」')

  const engine = createSyncV2Engine({ queue, ...bundle })
  const expectsMissing: ReadonlyArray<[string, () => Promise<unknown>]> = [
    ['diff', () => engine.previewDiff(null)],
    ['devices', () => engine.listDevices()],
    ['conflicts', () => engine.conflictTriple('a.json')],
    ['versions', () => engine.restoreVersion('a.json', hashOf(1))],
    ['undo', () => engine.planUndo('tx-1')],
  ]
  for (const [name, run] of expectsMissing) {
    await assert.rejects(run, (error: unknown) => {
      assert.ok(error instanceof SyncV2EngineError, name + '：缺源必须是引擎结构化错误')
      assert.equal(error.code, 'capability-missing', name + '：缺源码必须是 capability-missing')
      assert.match(error.message, new RegExp(name), name + '：错误必须点名缺的是哪个源')
      return true
    })
  }
})

test('装配：只给 resolveVersion 时 versions 源仍在（F9：读侧不被写门拦），restore 报 version-restore-unavailable', async () => {
  const bundle = createSyncV2Sources({
    readDeviceRecords: async () => [],
    countActiveDevices: async () => 0,
    // 只给 resolveVersion、不给 restoreVersion / 门：读得到就得能读，写不得开无门通道。
    resolveVersion: async () => true,
  })
  assert.deepEqual(Object.keys(bundle).sort(), ['devices', 'versions'], 'F9：resolve 独立于写门')

  const engine = createSyncV2Engine({ queue, ...bundle })
  assert.deepEqual(await engine.listDevices(), [], '有源的可以正常读（空是真实计数）')
  await assert.rejects(() => engine.restoreVersion('a.json', hashOf(1)), (error: unknown) => {
    // 源在，但写能力不在：不是 capability-missing（那是「整个源没有」）。端口把源错误包成
    // `restore-aborted`，具体的 `version-restore-unavailable` 必须留在消息里可诊断。
    assert.ok(error instanceof SyncV2EngineError, '端口必须给结构化错误')
    assert.equal(error.code, 'restore-aborted')
    assert.match(error.message, /version-restore-unavailable/, '具体原因不得被吞掉')
    return true
  })
})

test('装配：五个源齐全时 bundle 键与端口要求一致（不多不少）', () => {
  const input: SyncV2SourcesInput = {
    readBaseline: async () => ({ baseline: null, local: [] }),
    observeRemote: async () => ({ remote: { status: 'missing' }, encrypted: false }),
    readDeviceRecords: async () => [],
    countActiveDevices: async () => 0,
    readConflict: async () => null,
    resolveVersion: async () => false,
    restoreVersion: async () => ({ path: 'a.json', hash: hashOf(1), action: 'noop', safetyCopy: null }),
    withMutationGate: async (_op, run) => run(),
    readChangeRecords: async () => [],
    readCurrentHashes: async () => ({}),
    readObjectBytes: async () => null,
  }
  assert.deepEqual(Object.keys(createSyncV2Sources(input)).sort(), ['conflicts', 'devices', 'diff', 'undo', 'versions'])
})

test('versions（H1）：写前条件走 localObjectIndex canonical 事实，不再相信被 selection 收窄的 readCurrentHashes', async () => {
  const queries: string[] = []
  const index: LocalObjectIndex = {
    async query(path) {
      queries.push(path)
      if (path === 'a.json') {
        return {
          kind: 'found',
          path: path as never,
          sectionId: 'pluginData',
          storage: 'file',
          hash: hashOf(2),
          size: 3,
        }
      }
      return { kind: 'not-found', path: path as never, sectionId: 'pluginData' }
    },
  }
  const writes: string[] = []
  const sources = createSyncV2Sources({
    resolveVersion: async () => true,
    restoreVersion: async (path, hash) => {
      writes.push(path + '@' + hash)
      return { path, hash, action: 'restored', safetyCopy: null }
    },
    withMutationGate: async (_op, run) => await run(),
    // 模拟被收窄扫描：把真实存在的 a.json 报成不存在。
    readCurrentHashes: async () => ({}),
    localObjectIndex: index,
  })
  const ok = await sources.versions!.restore('a.json', hashOf(1), { current: hashOf(2) })
  assert.equal(ok.action, 'restored')
  await assert.rejects(
    () => sources.versions!.restore('a.json', hashOf(1), { current: null }),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-precondition-failed')
      return true
    },
    'canonical 事实是 found(hash2)，要求不存在即拒绝',
  )
  assert.deepEqual(writes, ['a.json@' + hashOf(1)])

  const unreadable = createSyncV2Sources({
    resolveVersion: async () => true,
    restoreVersion: async (path, hash) => ({ path, hash, action: 'restored', safetyCopy: null }),
    withMutationGate: async (_op, run) => await run(),
    localObjectIndex: {
      async query(path) {
        return {
          kind: 'inaccessible',
          path: path as never,
          sectionId: 'skills',
          reason: 'permission',
          code: 'EACCES',
        }
      },
    },
  })
  await assert.rejects(
    () => unreadable.versions!.restore('a.json', hashOf(1), { current: null }),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-precondition-failed')
      return true
    },
    '读不出绝不能当作不存在而通过 if-none-exists',
  )
  assert.ok(queries.includes('a.json'))
})

test('undo（H1）：当前 hash 从 localObjectIndex 读取；读不出时整份计划 fail-closed', async () => {
  const deleted = record(1, 'a/removed.json', 4, null)
  const fromIndex = createSyncV2Sources({
    readChangeRecords: async () => [deleted],
    localObjectIndex: {
      async query(path) {
        return {
          kind: 'found',
          path: path as never,
          sectionId: 'pluginData',
          storage: 'file',
          hash: hashOf(99),
          size: 3,
        }
      },
    },
    readObjectBytes: async () => bytesOf(4),
  })
  const plan = await fromIndex.undo!.plan('tx-1')
  assert.deepEqual(plan!.restores, [])
  assert.deepEqual(plan!.skipped, [{ path: 'a/removed.json', reason: 'moved-on' }])

  const unreadable = createSyncV2Sources({
    readChangeRecords: async () => [deleted],
    localObjectIndex: {
      async query(path) {
        return { kind: 'scan-failed', sectionId: 'pluginData', reason: 'adapter-down' }
      },
    },
    readObjectBytes: async () => bytesOf(4),
  })
  await assert.rejects(
    () => unreadable.undo!.plan('tx-1'),
    (error: unknown) => {
      expectSourceErrorCode(error, 'version-undetermined')
      return true
    },
    '读不出不得进入 moved-on/recreate',
  )
})
