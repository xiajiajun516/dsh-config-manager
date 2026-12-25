/**
 * `SectionExecutor` 生产实现的三条端到端判据（D 类 MVP，计划 §10 A6/B1/B7 的落地面）。
 *
 * a) 真 git：`init --bare` + 两个工作副本 —— A 推上去之后，B 从远端读回**同 hash 的字节**；
 * b) 半写失败：第二个对象写失败 ⇒ 整轮不是 PASS、`landed` 为空、基线不推进；
 * c) 条件写被抢先改：写入前远端已被别人改过 ⇒ 报 conflict，且 provider 的 `write` 调用 **0 次**。
 *
 * 这里刻意用真 git 跑 a（`defaultGitExec` 与 provider 都是既有实现），b/c 用结构化替身：
 * 它们要证的是**判定**（失败与冲突如何记账），替身能精确制造「写失败」「读到的内容变了」。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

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
import { createSectionExecutor, makeAdapterSectionSource, resolveObjectConcurrency, sectionIdOfEntry } from './executor.ts'
import type { LocalSectionSnapshot } from './executor.ts'
import type { SectionExecutionContext } from '../coordinator/sync-group.ts'
import { advanceLocalBaseline } from './landed-baseline.ts'
import type { LocalSectionSource } from './executor.ts'
import type { SectionTaggedObjectEntry } from './executor.ts'
import type { DetailedLister } from './executor.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { createSyncGroup } from '../coordinator/sync-group.ts'
import type { SectionPlanItem } from '../coordinator/types.ts'
import { GitProvider } from '../providers/git-provider.ts'
import { createInMemoryGitHub } from '../../../../tests/helpers/in-memory-git.ts'
const memGit = createInMemoryGitHub()
import { hashBytes } from '../core/handlers/conflict.ts'
import { mergeObject } from '../core/merge.ts'
import { SyncTransportError } from '../../transport.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { HostContext } from '../../../core/types.ts'

const ITEM: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-a' }
const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

/** 一份合法清单：`read` 从给定文件表取字节（与清单 hash 同源，避免测出假绿）。 */
function localOf(files: Record<string, string>): LocalSectionSource {
  const objects: Record<string, ObjectEntry> = {}
  const bytes = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(files)) {
    const body = enc(text)
    bytes.set(path, body)
    objects[path] = { path, hash: hashBytes(body), size: body.byteLength, kind: 'file' }
  }
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-a',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
  return {
    async scan(_section: SectionId) {
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          const hit = bytes.get(path)
          if (hit === undefined) throw new Error(`missing local object: ${path}`)
          return hit
        },
      }
    },
  }
}

interface StubOptions {
  /** 远端初始对象。 */
  readonly store?: Map<string, Uint8Array>
  /** 第 N 次 write 抛网络错（1 起）。 */
  readonly failWriteAt?: number
  /** 从第 2 次 read 起返回这份字节（模拟「读完之后被别人改」）。 */
  readonly mutateAfterFirstRead?: Uint8Array
  /** `listDetailed` 对这些 key 报出的 size（模拟通道自带大小与本地字节长度不一致）。 */
  readonly refSizes?: Record<string, number>
}

interface StubProvider extends SyncProvider, DetailedLister {
  readonly writeCalls: () => number
  readonly readCalls: () => number
}

function stubProvider(options: StubOptions = {}): StubProvider {
  const store = options.store ?? new Map<string, Uint8Array>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  let reads = 0
  let writes = 0
  return {
    id: 'provider-a',
    kind: 'rest',
    capabilities,
    writeCalls: () => writes,
    readCalls: () => reads,
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return {
        kind: 'ok',
        objects: [...store.keys()].map((key) => ({
          key,
          size: options.refSizes?.[key] ?? store.get(key)?.byteLength ?? 0,
        })),
      }
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      reads += 1
      if (options.mutateAfterFirstRead !== undefined && reads > 1) return options.mutateAfterFirstRead
      const bytes = store.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      writes += 1
      if (options.failWriteAt === writes) {
        // 与 provider 真实形态一致：`http.ts` 把 socket 错误包成 kind:'network'，文案里带原因。
        throw new SyncTransportError('provider request failed: https://x —— Error: read ECONNRESET', {
          kind: 'network',
          retryable: true,
        })
      }
      store.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
      store.delete(key)
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

function groupOf(provider: SyncProvider, local: LocalSectionSource) {
  const executor = createSectionExecutor({ providers: [provider], local })
  return createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [provider],
    executor,
  })
}

const FIRST_PUSH = { status: 'missing' as const }

test('a) 真 git：A 推送后 B 从裸仓读回同 hash 的同字节', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-v2-executor-'))
  const bare = join(root, 'remote.git')
  const workA = join(root, 'work-a')
  const mirror = join(root, 'work-b')
  const git = async (cwd: string, args: readonly string[]): Promise<void> => {
    await memGit.exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  }
  try {
    await mkdir(workA, { recursive: true })
    await git(root, ['init', '--bare', '-q', bare])
    await git(workA, ['init', '-q'])
    await git(workA, ['commit', '-q', '--allow-empty', '-m', 'init'])
    await git(workA, ['remote', 'add', 'origin', bare])
    await git(workA, ['push', '-q', '-u', 'origin', 'HEAD'])

    const files = { 'settings/f1.json': '{"a":1}', 'settings/f2.json': '{"b":2}' }
    const providerA = new GitProvider({ workdir: workA, remote: 'origin', id: 'provider-a', exec: memGit.exec, execBytes: memGit.execBytes })
    const result = await groupOf(providerA, localOf(files)).run({
      trigger: 'manual',
      direction: 'push',
      baseline: null,
      remote: FIRST_PUSH,
      plan: [ITEM],
    })
    assert.equal(result.verdict, 'PASS', `推上去应当 PASS，实际 ${result.verdict}：${result.outcomes[0]?.failure?.message ?? ''}`)
    assert.deepEqual(result.baselineAdvance.map((item) => item.providerId), ['provider-a'])

    // B：从裸仓 clone 一份工作副本，按对象键读回字节并与 A 的本机字节逐字比对。
    await git(root, ['clone', '-q', bare, mirror])
    const providerB = new GitProvider({ workdir: mirror, remote: 'origin', id: 'provider-b', exec: memGit.exec, execBytes: memGit.execBytes })
    await providerB.connect()
    for (const [path, text] of Object.entries(files)) {
      const bytes = await providerB.read({ key: path })
      assert.deepEqual([...bytes], [...enc(text)], `${path}：远端字节必须与本机一致`)
      assert.equal(hashBytes(bytes), hashBytes(enc(text)), `${path}：hash 必须一致`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('b) 半写失败：第二个对象写失败 ⇒ 整轮不是 PASS、landed 与基线都为空', async () => {
  const provider = stubProvider({ failWriteAt: 2 })
  const result = await groupOf(provider, localOf({ 'settings/f1.json': '{"a":1}', 'settings/f2.json': '{"b":2}' })).run({
    trigger: 'manual',
    direction: 'push',
    baseline: null,
    remote: FIRST_PUSH,
    plan: [ITEM],
  })

  assert.notEqual(result.verdict, 'PASS', '有一个对象没写上去，整轮不得判 PASS')
  assert.deepEqual(result.landed, [], '分区级失败 ⇒ 不落地（成功的那半也不进 landed）')
  assert.deepEqual(result.baselineAdvance, [], '失败轮不得推进基线')
  assert.equal(result.baselineComplete, false)
  assert.equal(result.outcomes[0]?.status, 'failed')
  assert.equal(result.outcomes[0]?.failure?.retryable, true, '网络错继承可重试标记，供下一轮重跑')
})

test('c) 条件写被抢先改：报 conflict 且 provider 的 write 调用 0 次', async () => {
  const remoteOld = enc('{"remote":"old"}')
  const remoteNew = enc('{"remote":"changed-by-peer"}')
  const provider = stubProvider({
    store: new Map([['settings/a.json', remoteOld]]),
    mutateAfterFirstRead: remoteNew,
  })

  const result = await groupOf(provider, localOf({ 'settings/a.json': '{"local":"new"}' })).run({
    trigger: 'manual',
    direction: 'push',
    baseline: null,
    remote: FIRST_PUSH,
    plan: [ITEM],
  })

  assert.equal(result.verdict, 'CONFLICT', `抢先改必须判冲突，实际 ${result.verdict}`)
  assert.equal(provider.writeCalls(), 0, '条件不成立时一次都不许写')
  assert.deepEqual(result.baselineAdvance, [])
  assert.equal(result.outcomes[0]?.failure?.class, 'conflict')
})

function writableLocalOf(initial: Record<string, string>): {
  readonly source: LocalSectionSource
  readonly store: Map<string, Uint8Array>
} {
  const store = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(initial)) {
    store.set(path, enc(text))
  }
  const source: LocalSectionSource = {
    async scan(_section: SectionId) {
      const objects: Record<string, ObjectEntry> = {}
      for (const [path, body] of store.entries()) {
        objects[path] = { path, hash: hashBytes(body), size: body.byteLength, kind: 'file' }
      }
      const manifest: ManifestV2 = {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: 'local',
        providerId: 'local',
        deviceId: 'device-a',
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
        async read(path: ObjectPath): Promise<Uint8Array> {
          const hit = store.get(path)
          if (hit === undefined) throw new Error(`missing local object: ${path}`)
          return hit
        },
      }
    },
    async writeObject(_section, path, body, expectedHash) {
      const current = store.get(path)
      const currentHash = current === undefined ? null : hashBytes(current)
      if (currentHash !== expectedHash) {
        throw new SyncTransportError(`local conflict on ${path}`, { kind: 'conflict', retryable: false })
      }
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash) {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) {
        throw new SyncTransportError(`local delete conflict on ${path}`, { kind: 'conflict', retryable: false })
      }
      store.delete(path)
    },
  }
  return { source, store }
}

function manifestFor(files: Record<string, string>): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  for (const [path, text] of Object.entries(files)) {
    const body = enc(text)
    objects[path] = { path, hash: hashBytes(body), size: body.byteLength, kind: 'file' }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    providerId: 'provider-a',
    deviceId: 'device-a',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
}

test('d) pull：远端新增与远端单侧改动落盘到本机，保留本机独占文件', async () => {
  const remoteStore = new Map<string, Uint8Array>([
    ['skills/remote-new.md', enc('# remote new')],
    ['skills/shared.md', enc('# remote updated')],
  ])
  const provider = stubProvider({ store: remoteStore })
  const local = writableLocalOf({
    'skills/shared.md': '# base',
    'skills/local-only.md': '# keep me',
  })
  const baseline = manifestFor({ 'skills/shared.md': '# base' })
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: { status: 'ok', manifest: manifestFor({ 'skills/remote-new.md': '# remote new', 'skills/shared.md': '# remote updated' }) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(result.verdict, 'PASS')
  assert.equal(new TextDecoder().decode(local.store.get('skills/remote-new.md')), '# remote new')
  assert.equal(new TextDecoder().decode(local.store.get('skills/shared.md')), '# remote updated')
  assert.equal(new TextDecoder().decode(local.store.get('skills/local-only.md')), '# keep me')
})

test('e) bidirectional 三方合并：双方改 JSON 不同键自动合并并同步到两侧', async () => {
  const baseText = '{\n  "a": 1,\n  "b": 2\n}\n'
  const localText = '{\n  "a": 10,\n  "b": 2\n}\n'
  const remoteText = '{\n  "a": 1,\n  "b": 20\n}\n'
  const remoteStore = new Map<string, Uint8Array>([['config/settings.json', enc(remoteText)]])
  const provider = stubProvider({ store: remoteStore })
  const local = writableLocalOf({ 'config/settings.json': localText })
  const baseline = manifestFor({ 'config/settings.json': baseText })
  const baseHash = hashBytes(enc(baseText))

  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
    readBaseBytes: async (path, hash) => (path === 'config/settings.json' && hash === baseHash ? enc(baseText) : null),
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'bidirectional',
    baseline,
    remote: { status: 'ok', manifest: manifestFor({ 'config/settings.json': remoteText }) },
    plan: [{ sectionId: 'settings', providerId: 'provider-a' }],
  })
  assert.equal(result.verdict, 'PASS')
  const mergedLocal = JSON.parse(new TextDecoder().decode(local.store.get('config/settings.json'))) as Record<string, number>
  const mergedRemote = JSON.parse(new TextDecoder().decode(remoteStore.get('config/settings.json'))) as Record<string, number>
  assert.deepEqual(mergedLocal, { a: 10, b: 20 })
  assert.deepEqual(mergedRemote, { a: 10, b: 20 })
})

test('f) pull 无共同基线且两侧内容不同：按 R-07 报 CONFLICT，绝不静默覆盖本机', async () => {
  const remoteStore = new Map<string, Uint8Array>([['skills/a.md', enc('remote')]])
  const provider = stubProvider({ store: remoteStore })
  const local = writableLocalOf({ 'skills/a.md': 'local' })
  const executor = createSectionExecutor({ providers: [provider], local: local.source })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline: null,
    remote: { status: 'ok', manifest: manifestFor({ 'skills/a.md': 'remote' }) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(result.verdict, 'CONFLICT')
  assert.equal(new TextDecoder().decode(local.store.get('skills/a.md')), 'local', '冲突时绝不覆盖本机')
})

test('g) pull 跟随远端删除：本机未动时删除本机文件；本机改过时报 delete-vs-modify 冲突', async () => {
  const kept = {
    'skills/k1.md': '1',
    'skills/k2.md': '2',
    'skills/k3.md': '3',
    'skills/k4.md': '4',
  }
  const remoteStore = new Map<string, Uint8Array>(Object.entries(kept).map(([k, v]) => [k, enc(v)]))
  const provider = stubProvider({ store: remoteStore })
  const localClean = writableLocalOf({ ...kept, 'skills/old.md': 'v1' })
  const baseline = manifestFor({ ...kept, 'skills/old.md': 'v1' })
  const remoteManifest = manifestFor(kept)
  const execClean = createSectionExecutor({
    providers: [provider],
    local: localClean.source,
    getBaseline: async () => baseline,
    // BUG-04：跟随远端删除必须有**已提交墓碑**（裸「缺失」不再算删除意图）。
    remoteTombstones: { tombstones: { 'skills/old.md': { generation: 2 } }, minTombstoneGeneration: null },
  })
  const groupClean = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor: execClean })
  const resClean = await groupClean.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: { status: 'ok', manifest: remoteManifest },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(resClean.verdict, 'PASS')
  assert.equal(localClean.store.has('skills/old.md'), false)

  const localDirty = writableLocalOf({ ...kept, 'skills/old.md': 'local-edited' })
  const execDirty = createSectionExecutor({
    providers: [provider],
    local: localDirty.source,
    getBaseline: async () => baseline,
    remoteTombstones: { tombstones: { 'skills/old.md': { generation: 2 } }, minTombstoneGeneration: null },
  })
  const groupDirty = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor: execDirty })
  const resDirty = await groupDirty.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: { status: 'ok', manifest: remoteManifest },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(resDirty.verdict, 'CONFLICT')
  assert.equal(new TextDecoder().decode(localDirty.store.get('skills/old.md')), 'local-edited')
})

test('h) 双侧皆无的基线对象必须进评估集：清僵尸条目，下一轮不再被报到（INV-03）', async () => {
  // 基数取 6（掉 1 个 = 17%），避开安全门 30% 骤降阈值，让用例只证「僵尸条目」这一件事。
  const kept = {
    'skills/k1.md': '1',
    'skills/k2.md': '2',
    'skills/k3.md': '3',
    'skills/k4.md': '4',
    'skills/k5.md': '5',
  }
  const remoteStore = new Map<string, Uint8Array>(Object.entries(kept).map(([key, value]) => [key, enc(value)]))
  const provider = stubProvider({ store: remoteStore })
  // 本机也只剩 k1/k2：`skills/gone.md` 两侧都没了，但基线里还留着它。
  const local = writableLocalOf(kept)
  const baseline = manifestFor({ ...kept, 'skills/gone.md': 'v1' })

  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: { status: 'ok', manifest: manifestFor(kept) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(result.verdict, 'PASS')

  const records = result.landedObjects ?? []
  const gone = records.find((record) => record.path === 'skills/gone.md')
  assert.ok(gone, '基线里有、两侧都无的对象必须出现在落地记录里（否则条目永久占位）')
  assert.equal(gone.localHash, null)
  assert.equal(gone.remoteHash, null)

  // 按落地记录推进基线 ⇒ 僵尸条目被清掉、落一条墓碑。
  const next = advanceLocalBaseline({
    groupId: 'group-a',
    previous: baseline,
    landed: records,
    deviceId: 'device-a',
    providerId: 'provider-a',
    capabilitiesUsed: ['list', 'read'],
    at: '2026-12-13T00:00:00.000Z',
  })
  assert.deepEqual(Object.keys(next.objects).sort(), Object.keys(kept).sort())
  assert.equal(next.tombstones['skills/gone.md']?.generation, next.generation)

  // 再跑一轮：该路径已经不在任何落地记录里，不会被误判成单侧新增/删除。
  const executorAfter = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => next,
  })
  const groupAfter = createSyncGroup({
    groupId: 'group-a',
    mode: 'independent',
    providers: [provider],
    executor: executorAfter,
  })
  const resultAfter = await groupAfter.run({
    trigger: 'manual',
    direction: 'pull',
    baseline: next,
    remote: { status: 'ok', manifest: manifestFor(kept) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(resultAfter.verdict, 'PASS')
  assert.deepEqual(
    (resultAfter.landedObjects ?? []).filter((record) => record.path === 'skills/gone.md'),
    [],
    '已清掉的僵尸条目不得在后一轮再次出现',
  )
})

test('i) 同分区 1 干净 + 1 冲突：已落地对象的记录不得随失败丢弃（DD-03）', async () => {
  const remoteStore = new Map<string, Uint8Array>([
    ['skills/a.md', enc('A0')],
    ['skills/b.md', enc('B2')],
  ])
  const provider = stubProvider({ store: remoteStore })
  // a.md：本机单侧改（远端仍等于基线）⇒ 走 pushed；b.md：两侧都改且无祖先字节 ⇒ 冲突。
  const local = writableLocalOf({ 'skills/a.md': 'A1', 'skills/b.md': 'B1' })
  const baseline = manifestFor({ 'skills/a.md': 'A0', 'skills/b.md': 'B0' })

  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'bidirectional',
    baseline,
    remote: { status: 'ok', manifest: manifestFor({ 'skills/a.md': 'A0', 'skills/b.md': 'B2' }) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })

  assert.equal(result.verdict, 'CONFLICT')
  assert.deepEqual(result.landed, [], '执行单元整体失败，不计入 landed')

  const clean = (result.landedObjects ?? []).find((record) => record.path === 'skills/a.md')
  assert.ok(clean, 'a.md 已经推成功，它的落地记录不得因为 b.md 冲突被整批丢掉')
  assert.equal(clean.action, 'pushed')
  assert.equal(clean.remoteHash, hashBytes(enc('A1')))
  assert.equal(clean.localHash, hashBytes(enc('A1')))
})

test('i2) pull 对象级冲突不阻断同分区其余对象：每个冲突逐条登记，其余对象照常落地', async () => {
  const remoteStore = new Map<string, Uint8Array>([
    ['skills/a.md', enc('A2')],
    ['skills/b.md', enc('B2')],
    ['skills/c.md', enc('C2')],
  ])
  const provider = stubProvider({ store: remoteStore })
  const local = writableLocalOf({ 'skills/a.md': 'A1', 'skills/b.md': 'B0', 'skills/c.md': 'C1' })
  const baseline = manifestFor({ 'skills/a.md': 'A0', 'skills/b.md': 'B0', 'skills/c.md': 'C0' })
  const conflicts: Array<{ path: string; reason: string }> = []
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
    onConflict: async (record) => {
      conflicts.push({ path: record.path, reason: record.reason })
    },
    concurrency: 2,
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: {
      status: 'ok',
      manifest: manifestFor({ 'skills/a.md': 'A2', 'skills/b.md': 'B2', 'skills/c.md': 'C2' }),
    },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })

  assert.equal(result.verdict, 'CONFLICT')
  assert.deepEqual(
    conflicts.map((entry) => entry.path).sort(),
    ['skills/a.md', 'skills/c.md'],
    '同分区每个对象级冲突都要逐条登记，不能只登记第一个',
  )
  assert.equal(new TextDecoder().decode(local.store.get('skills/b.md')), 'B2', '无冲突对象照常从远端合并')
  assert.equal(new TextDecoder().decode(local.store.get('skills/a.md')), 'A1', '冲突对象不得被覆盖')
  assert.equal(new TextDecoder().decode(local.store.get('skills/c.md')), 'C1', '冲突对象不得被覆盖')
  assert.deepEqual(result.landed, [], '有未裁决冲突的分区整体不算已落地')
  const landed = result.landedObjects.find((record) => record.path === 'skills/b.md')
  assert.equal(landed?.action, 'pulled')
  assert.equal(result.outcomes[0]?.failure?.class, 'conflict')
  assert.equal(result.outcomes[0]?.failure?.kind, 'conflict')
})

test('j) 方向不允许而跳过的本机对象也要留 skipped 记录（C6-B）', async () => {
  const remoteStore = new Map<string, Uint8Array>([['skills/r.md', enc('remote')]])
  const provider = stubProvider({ store: remoteStore })
  // pull + 无基线：本机独占文件既不会被拉也不会被推 —— 属于「合法跳过」，但必须留痕。
  const local = writableLocalOf({ 'skills/local-only.md': 'keep' })
  const group = groupOf(provider, local.source)
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline: null,
    remote: { status: 'ok', manifest: manifestFor({ 'skills/r.md': 'remote' }) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(result.verdict, 'PASS')

  const skippedRecord = (result.landedObjects ?? []).find((record) => record.path === 'skills/local-only.md')
  assert.ok(skippedRecord, '跳过的对象也要留记录，否则分不清「对象不存在」与「执行器漏报」')
  assert.equal(skippedRecord.action, 'skipped')
  assert.equal(skippedRecord.remoteHash, null)
  assert.equal(skippedRecord.localHash, hashBytes(enc('keep')))
  assert.equal(new TextDecoder().decode(local.store.get('skills/local-only.md')), 'keep', '跳过不得改动本机')
})

test('k) pulled 记录的尺寸取自远端 listing，不是本地字节长度（C6-D）', async () => {
  // listing 报 999：模拟通道自带大小与本地读回的字节长度不一致。
  const remoteStore = new Map<string, Uint8Array>([['skills/a.md', enc('remote')]])
  const provider = stubProvider({ store: remoteStore, refSizes: { 'skills/a.md': 999 } })
  const local = writableLocalOf({})
  const group = groupOf(provider, local.source)
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline: null,
    remote: { status: 'ok', manifest: manifestFor({ 'skills/a.md': 'remote' }) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })
  assert.equal(result.verdict, 'PASS')

  const pulled = (result.landedObjects ?? []).find((record) => record.path === 'skills/a.md')
  assert.ok(pulled, '远端单侧新增必须留 pulled 记录')
  assert.equal(pulled.action, 'pulled')
  assert.equal(pulled.size, 999, '尺寸取远端 listing 的真值，不拿本地字节长度冒充')
  assert.equal(pulled.kind, 'file', 'writeObject 落盘的就是普通文件，这里的 kind 不是猜的')
})

test('l) BUG-14：listing 报来的物理域摘要不得被当成对象身份（必须读回明文自算）', async () => {
  // 形态来自 `ciphertextPrimaryRef` / `physicalRef`：`hash` 是密文（或分块指针）摘要，
  // 真正的对象身份是明文摘要。拿 `hash` 当身份的比较**永远**不会相等 ⇒ 两边明明一致，
  // 也会被判成「远端改过、本机没改」，pull 就会把本机好文件覆盖掉。
  const path = 'skills/a.md'
  const body = 'identical-on-both-sides'
  const remoteStore = new Map<string, Uint8Array>([[path, enc(body)]])
  const inner = stubProvider({ store: remoteStore })
  const physicalHash = hashBytes(enc('<ciphertext-or-pointer-bytes>'))
  const provider: StubProvider = {
    ...inner,
    async listDetailed(): Promise<ObjectListOutcome> {
      return {
        kind: 'ok',
        objects: [
          {
            key: path,
            hash: physicalHash,
            hashDomain: 'ciphertext',
            physicalHash,
          },
        ] as unknown as RemoteObjectRef[],
      }
    },
  }
  const local = writableLocalOf({ [path]: body })
  const baseline = manifestFor({ [path]: body })
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'bidirectional',
    baseline,
    remote: { status: 'ok', manifest: manifestFor({ [path]: body }) },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })

  assert.equal(result.verdict, 'PASS')
  const landed = (result.landedObjects ?? []).find((record) => record.path === path)
  assert.ok(landed, '收敛的对象也要留记录')
  assert.equal(landed.action, 'in-sync', '两侧明文相同 ⇒ 判 in-sync，不是「远端改过」')
  assert.equal(landed.remoteHash, hashBytes(enc(body)), '记录里的远端身份必须是明文域摘要')
  assert.equal(inner.writeCalls(), 0, '内容已一致 ⇒ 一次远端都不写')
  assert.equal(new TextDecoder().decode(local.store.get(path)), body, '本机字节不得被覆盖')
})

/* ------------------------------------------------------------ BUG-04 收尾：聚合删除分支的可达性锚点 */

test('t) BUG-04：两侧都在、且都与基线不同 ⇒ mergeObject 绝不产出 deleted（聚合删除分支的前提）', async () => {
  // 为什么钉这条：执行器的「聚合删除」分支（removeLocal + removeGuarded）只有在
  // `mergeObject` 返回 `deleted` 时才跑。`deleted` 的三个产出点（`core/merge.ts:105/115/128`）
  // 都要求**某一侧缺字节**或「留下的一侧等于 base」，而执行器调它时 local/remote 都是
  // 读出来的实体字节，且上游 `localOk.hash === baselineHash` / `remoteInfo.hash === baselineHash`
  // 两个分支已把「某一侧等于 base」全部截走 ⇒ 今天该分支不可达。
  // 一旦 merge 语义被放宽（例如允许内容为空即删除），这条锚点会先红，提醒把守卫补上。
  const base = enc('{"a":1}\n')
  const local = enc('{"a":2}\n') // 与 base 不同
  const remote = enc('{"a":3}\n') // 与 base 不同
  const bothPresent = await mergeObject({ path: 'config/settings.json', base, local, remote })
  assert.notEqual(bothPresent.outcome.kind, 'deleted', '两侧都在时不得解析成删除')

  const textBase = enc('line\n')
  const textLocal = enc('line-local\n')
  const textRemote = enc('line-remote\n')
  const textMerge = await mergeObject({ path: 'skills/a.md', base: textBase, local: textLocal, remote: textRemote })
  assert.notEqual(textMerge.outcome.kind, 'deleted', '文本侧同样不得解析成删除')
})

test('q) BUG-04：远端对象缺失但 tombstones 为空 ⇒ 本机文件保留并报冲突（PROBE-10 反向断言）', async () => {
  // 基数取 4、只少 1 条（25%），避开安全门 30% 骤降阈值 —— 本用例只证「墓碑守卫」这一件事。
  const kept = { 'skills/a.md': '1', 'skills/b.md': '2', 'skills/c.md': '3', 'skills/gone.md': 'keep-me' }
  const remoteStore = new Map<string, Uint8Array>(
    Object.entries(kept)
      .filter(([path]) => path !== 'skills/gone.md')
      .map(([path, text]) => [path, enc(text)]),
  )
  const provider = stubProvider({ store: remoteStore })
  const local = writableLocalOf(kept)
  const baseline = manifestFor(kept)
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
    // 远端清单里没有这条墓碑：缺失 = 「不知道」，不是「删了」。
    remoteTombstones: { tombstones: {}, minTombstoneGeneration: null },
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: {
      status: 'ok',
      manifest: manifestFor(Object.fromEntries(Object.entries(kept).filter(([path]) => path !== 'skills/gone.md'))),
    },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })

  assert.equal(result.verdict, 'CONFLICT')
  assert.equal(local.store.has('skills/gone.md'), true, '无墓碑的缺失必须保本机文件')
  assert.equal(new TextDecoder().decode(local.store.get('skills/gone.md')), 'keep-me')
})

test('r) BUG-04：墓碑水位高于本机基线代次 ⇒ 判「历史被截断」，拒绝复活/删除', async () => {
  const kept = { 'skills/a.md': '1', 'skills/b.md': '2', 'skills/c.md': '3', 'skills/gone.md': 'stale' }
  const provider = stubProvider({ store: new Map() })
  const local = writableLocalOf(kept)
  const baseline = manifestFor(kept) // generation 1
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
    // 即便给了墓碑，水位也证明「比你更新的墓碑可能已被淘汰」⇒ 不能拿「没有墓碑」当没删过。
    remoteTombstones: { tombstones: { 'skills/gone.md': { generation: 2 } }, minTombstoneGeneration: 9 },
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: {
      status: 'ok',
      manifest: manifestFor({ 'skills/a.md': '1', 'skills/b.md': '2', 'skills/c.md': '3' }),
    },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })

  assert.equal(result.verdict, 'CONFLICT')
  assert.equal(local.store.has('skills/gone.md'), true, '截断的墓碑历史不得导致本机删除')
})

test('s) BUG-04：不给墓碑事实（旧调用方）⇒ 一律保守拒绝，零删除', async () => {
  const kept = { 'skills/a.md': '1', 'skills/b.md': '2', 'skills/c.md': '3', 'skills/gone.md': 'x' }
  const provider = stubProvider({ store: new Map() })
  const local = writableLocalOf(kept)
  const baseline = manifestFor(kept)
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [provider], executor })
  const result = await group.run({
    trigger: 'manual',
    direction: 'pull',
    baseline,
    remote: {
      status: 'ok',
      manifest: manifestFor({ 'skills/a.md': '1', 'skills/b.md': '2', 'skills/c.md': '3' }),
    },
    plan: [{ sectionId: 'skills', providerId: 'provider-a' }],
  })

  assert.equal(result.verdict, 'CONFLICT')
  assert.equal(local.store.has('skills/gone.md'), true)
})

/** 记录型门面：根固定，写入按「根内相对路径」记账（不碰真盘）。 */
function recordingFs(root: string): {
  readonly fs: unknown
  readonly written: Map<string, Uint8Array>
  readonly removed: string[]
} {
  const files = new Map<string, Uint8Array>()
  const written = new Map<string, Uint8Array>()
  const removed: string[] = []
  const abs = (rel: string): string => `${root}/${rel}`
  const fs = {
    async readFile(rel: string): Promise<Uint8Array> {
      const hit = files.get(abs(rel))
      if (hit === undefined) throw Object.assign(new Error(`ENOENT: ${rel}`), { code: 'ENOENT' })
      return hit
    },
    async exists(rel: string): Promise<boolean> {
      return files.has(abs(rel))
    },
    async writeFile(rel: string, data: Uint8Array): Promise<void> {
      files.set(abs(rel), data)
      written.set(rel, data)
    },
    async remove(rel: string): Promise<void> {
      files.delete(abs(rel))
      removed.push(rel)
    },
  }
  return { fs, written, removed }
}

test('n) BUG-17：pluginData 是 osHome 根 ⇒ 落到 ~ 的门面，不落 $DSH_HOME', async () => {
  const dshHome = 'C:/fake/dsh-home'
  const osHome = 'C:/fake/user-home'
  const dsh = recordingFs(dshHome)
  const home = recordingFs(osHome)
  const host = { homeDir: dshHome, osHomeDir: osHome, fs: dsh.fs, homeFs: home.fs } as unknown as HostContext
  const source = makeAdapterSectionSource({ adapters: [], host })

  await source.writeObject!('pluginData', '.mnemon/data/x.db', enc('db'), null)

  assert.deepEqual([...home.written.keys()], ['.mnemon/data/x.db'], 'osHome 分区必须落在系统 home 门面')
  assert.equal(dsh.written.size, 0, '写进 $DSH_HOME 会落在错误位置，并让 self 的可比内容哈希对不上')
})

test('o) BUG-17：保留内部路径（v2 状态 / 快照 / 锁）拒绝写与删，self 的合法配置仍放行', async () => {
  const dshHome = 'C:/fake/dsh-home'
  const dsh = recordingFs(dshHome)
  const host = {
    homeDir: dshHome,
    osHomeDir: 'C:/fake/user-home',
    fs: dsh.fs,
    homeFs: recordingFs('C:/fake/user-home').fs,
  } as unknown as HostContext
  const source = makeAdapterSectionSource({ adapters: [], host })
  const body = enc('{}')

  await assert.rejects(
    () => source.writeObject!('self', 'dsh-config-manager/sync/v2/baseline/x.json', body, null),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'LOCAL_TARGET_REJECTED')
      assert.match((error as Error).message, /reserved internal path/)
      return true
    },
    'v2 自己的状态目录不得被镜像对象写进来',
  )
  await assert.rejects(
    () => source.removeObject!('self', 'dsh-config-manager/snapshots/x.bin', hashBytes(enc('x'))),
    /reserved internal path/,
  )
  assert.equal(dsh.written.size, 0, '被拒的写一个字节都不落盘')
  assert.deepEqual(dsh.removed, [], '被拒的删一次都不执行')

  // 反向自检：不能因为加了围栏就把 self 的合法对象一起拦掉。
  await source.writeObject!('self', 'dsh-config-manager/sync/sync-selection.json', body, null)
  assert.ok(dsh.written.has('dsh-config-manager/sync/sync-selection.json'))
})

test('p) BUG-17：base 目录被换成 junction ⇒ 写被拒，绝不跟着逃出根', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dcm-bug17-home-'))
  const outside = await mkdtemp(join(tmpdir(), 'dcm-bug17-outside-'))
  try {
    // Windows 上目录 junction 不需要管理员权限；POSIX 上就是普通目录链接。
    await symlink(outside, join(home, 'skills'), 'junction')

    const diskFs = {
      async readFile(rel: string): Promise<Uint8Array> {
        return new Uint8Array(await readFile(join(home, rel)))
      },
      async exists(rel: string): Promise<boolean> {
        try {
          await stat(join(home, rel))
          return true
        } catch {
          return false
        }
      },
      async writeFile(rel: string, data: Uint8Array): Promise<void> {
        await writeFile(join(home, rel), data)
      },
      async remove(rel: string): Promise<void> {
        await rm(join(home, rel), { force: true })
      },
    }
    const host = { homeDir: home, osHomeDir: home, fs: diskFs, homeFs: diskFs } as unknown as HostContext
    const source = makeAdapterSectionSource({ adapters: [], host })

    await assert.rejects(
      () => source.writeObject!('skills', 'skills/a.md', enc('pwn'), null),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'LOCAL_TARGET_REJECTED')
        assert.match((error as Error).message, /unsafe target/)
        return true
      },
      '祖先目录是 junction ⇒ 真实落点在根外，必须拒绝',
    )
    await assert.rejects(
      async () => {
        await stat(join(outside, 'a.md'))
      },
      '根外一个字节都不许出现',
    )
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('m) BUG-06：四个同根分区按 sectionId 归属，不串台', async () => {
  const path = 'shared/thing.json'
  const body = enc('v1')
  const plain: ObjectEntry = { path, hash: hashBytes(body), size: body.byteLength, kind: 'file' }
  // 同一份同名对象，在四个同根分区里各带自己的 `sectionId`。路径完全一样，只有这个字段能区分。
  const tagged = (sectionId: SectionId): SectionTaggedObjectEntry => ({ ...plain, sectionId })
  for (const sectionId of ['pluginData', 'pluginFiles', 'pluginAssets', 'customData'] as const) {
    assert.equal(sectionIdOfEntry(tagged(sectionId)), sectionId, `显式归属必须原样读出：${sectionId}`)
  }
  assert.equal(sectionIdOfEntry(plain), null, '旧清单没有该字段 ⇒ null，由调用方回退路径前缀')

  // 基线把该对象标成 pluginData；远端也有同名对象。
  const baseline: ManifestV2 = { ...manifestFor({}), objects: { [path]: tagged('pluginData') } }
  const remoteManifest = manifestFor({ [path]: 'v1' })

  const runPull = async (sectionId: SectionId) => {
    const local = writableLocalOf({})
    const provider = stubProvider({ store: new Map([[path, body]]) })
    const executor = createSectionExecutor({
      providers: [provider],
      local: local.source,
      getBaseline: async () => baseline,
    })
    const group = createSyncGroup({
      groupId: 'group-a',
      mode: 'independent',
      providers: [provider],
      executor,
    })
    const result = await group.run({
      trigger: 'manual',
      direction: 'pull',
      baseline,
      remote: { status: 'ok', manifest: remoteManifest },
      plan: [{ sectionId, providerId: 'provider-a' }],
    })
    return { result, local }
  }

  // ① extras 的执行单元：对象属于 pluginData，一个字都不许吞 —— 否则「本机没有 = 本机删了」会删掉别人分区。
  const extras = await runPull('customData')
  assert.equal(extras.result.verdict, 'PASS')
  assert.deepEqual(
    (extras.result.landedObjects ?? []).filter((record) => record.path === path),
    [],
    'extras 不得把 pluginData 的对象当自己的',
  )
  assert.equal(extras.local.store.has(path), false, '更不许把它拉进本机 extras')

  // ② pluginData 自己的执行单元：必须把自己的对象纳入评估集（同一个路径前缀，只看 sectionId）。
  // 注意不在这里断言「拉回本机」：本机空 + 基线有 + 远端未改 = BUG-04 意义上的「本机删除」，
  // 无墓碑时按零删除拒绝，那是另一条不变量（`e)`/`g)` 已覆盖），与本条要证的归属无关。
  const data = await runPull('pluginData')
  assert.equal(data.result.verdict, 'PASS')
  assert.ok(
    (data.result.landedObjects ?? []).some((record) => record.path === path),
    'pluginData 自己的对象必须被认领',
  )
  assert.equal(
    (extras.result.landedObjects ?? []).some((record) => record.path === path),
    false,
    '同一个路径在 extras 下必须自始至终不出现（这正是串台的反面）',
  )
})

/* -------------------------------------------------- SYNC-FAST：对象级并发与「省往返」 */

/*
 * 钉住四条口径，任何一条退回串行 / 多余往返都会在这里红：
 *   1. `concurrency > 1` 时同时在飞的对象数不超过上限（并发是真的，但不是无界）；
 *   2. 缺省（未给 `concurrency`）仍是严格串行 —— 执行器的确定性契约不变；
 *   3. 失败口径确定：多个对象失败时报**路径序号最小**那一个，与完成时序无关；
 *   4. 落库回调用一条链串起来（账本/冲突库是「读—改—写」，并发会丢更新）。
 * 顺带钉住「一次对象搬运 = 一次往返」：创建与更新都不再有预读。
 */

const FAST_SECTION = 'pluginData' as const
const fastUtf8 = new TextEncoder()
const fastDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const fastPathOf = (i: number): string => `${FAST_SECTION}/obj-${String(i).padStart(3, '0')}.json`
const fastBodyOf = (i: number): Uint8Array => fastUtf8.encode(`{"n":${i}}`)

interface FastProbe {
  /** 同时在飞的最大对象数。 */
  maxInFlight: number
  /** 每个对象的写次数（应当恒为 1）。 */
  writes: number
  reads: number
  /** 回调并发峰值（必须恒为 1）。 */
  maxCallbackInFlight: number
}

interface FastHarness {
  readonly executor: ReturnType<typeof createSectionExecutor>
  readonly probe: FastProbe
}

interface FastHarnessOptions {
  readonly objects: number
  readonly concurrency?: number
  readonly direction?: 'push' | 'pull'
  /** 这些路径的写会抛 conflict。 */
  readonly failOn?: readonly string[]
  /** 是否把远端摆成「已有同内容对象」（用于测更新路径与拉取路径）。 */
  readonly remoteSeeded?: boolean
  readonly baselineHash?: (i: number) => ContentHash
  readonly onLocalChange?: (event: { path: string }) => Promise<void>
}

function fastBuildManifest(files: ReadonlyMap<string, Uint8Array>): ManifestV2 {
  const objects: Record<string, unknown> = {}
  for (const [path, bytes] of files) {
    objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 1,
    parentGeneration: 0,
    createdAt: '2026-12-14T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'probe',
    objects,
    tombstones: {},
    sections: { [FAST_SECTION]: { hash: hashBytes(fastUtf8.encode('s')), objectCount: files.size, encrypted: false } },
    capabilitiesUsed: [],
  } as unknown as ManifestV2
}

function makeFastHarness(options: FastHarnessOptions): FastHarness {
  const direction = options.direction ?? 'push'
  const probe: FastProbe = { maxInFlight: 0, writes: 0, reads: 0, maxCallbackInFlight: 0 }
  const failedWriteKeys = [...(options.failOn ?? [])]
  let inFlight = 0
  let callbackInFlight = 0

  const remote = new Map<string, { bytes: Uint8Array; version: string }>()
  if (options.remoteSeeded === true) {
    for (let i = 0; i < options.objects; i += 1) {
      remote.set(fastPathOf(i), { bytes: fastBodyOf(i), version: `v${i}` })
    }
  }

  const capabilities: ReadonlySet<ProviderCapability> = new Set<ProviderCapability>([
    'read', 'write', 'delete', 'list', 'conditional-write', 'object-version',
  ])

  const refOf = (key: string): RemoteObjectRef => {
    const entry = remote.get(key)
    return {
      key,
      size: entry?.bytes.byteLength ?? 0,
      hash: entry === undefined ? `sha256:${'0'.repeat(64)}` : hashBytes(entry.bytes),
      version: entry?.version,
    } as RemoteObjectRef
  }

  const provider: SyncProvider & DetailedLister = {
    id: 'probe',
    kind: 's3',
    capabilities,
    async connect(): Promise<void> {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'probe', capabilities }
    },
    async list(): Promise<RemoteObjectRef[]> {
      return [...remote.keys()].map(refOf)
    },
    async listDetailed(): Promise<ObjectListOutcome> {
      if (remote.size === 0) return { kind: 'missing' }
      return { kind: 'ok', objects: [...remote.keys()].map(refOf) }
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      probe.reads += 1
      const entry = remote.get(ref.key)
      if (entry === undefined) {
        throw new SyncTransportError(`missing ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return entry.bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      inFlight += 1
      probe.maxInFlight = Math.max(probe.maxInFlight, inFlight)
      await fastDelay(2)
      inFlight -= 1
      if (failedWriteKeys.includes(key)) {
        throw new SyncTransportError(`write refused: ${key}`, { kind: 'conflict', retryable: false, code: 'probe-conflict' })
      }
      probe.writes += 1
      remote.set(key, { bytes: body, version: `w${probe.writes}` })
      return refOf(key)
    },
    async remove(): Promise<void> {},
    async getVersion(key: string): Promise<string | undefined> {
      return remote.get(key)?.version
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }

  const files = new Map<string, Uint8Array>()
  if (direction === 'push') {
    for (let i = 0; i < options.objects; i += 1) {
      files.set(fastPathOf(i), options.remoteSeeded === true ? fastUtf8.encode(`{"n":${i},"v":2}`) : fastBodyOf(i))
    }
  }
  const local: LocalSectionSource = {
    async scan(): Promise<LocalSectionSnapshot> {
      return {
        manifest: fastBuildManifest(files),
        async read(path) {
          const bytes = files.get(path)
          if (bytes === undefined) throw new Error(`no local ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section, path, body) {
      files.set(path, body)
    },
    async removeObject(_section, path) {
      files.delete(path)
    },
  }

  const baselineHash = options.baselineHash
  const baseline = baselineHash === undefined
    ? null
    : (() => {
        const objects: Record<string, unknown> = {}
        for (let i = 0; i < options.objects; i += 1) {
          objects[fastPathOf(i)] = { path: fastPathOf(i), hash: baselineHash(i), size: 1, kind: 'file' }
        }
        return { ...fastBuildManifest(new Map()), objects } as unknown as ManifestV2
      })()

  const executor = createSectionExecutor({
    providers: [provider],
    local,
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    ...(baseline === null ? {} : { getBaseline: async () => baseline }),
    onLocalChange: async (event) => {
      callbackInFlight += 1
      probe.maxCallbackInFlight = Math.max(probe.maxCallbackInFlight, callbackInFlight)
      await fastDelay(1)
      callbackInFlight -= 1
      await options.onLocalChange?.({ path: event.path })
    },
    onBaseBlob: async () => {
      callbackInFlight += 1
      probe.maxCallbackInFlight = Math.max(probe.maxCallbackInFlight, callbackInFlight)
      await fastDelay(1)
      callbackInFlight -= 1
    },
  })

  return { executor, probe }
}

const fastContext = (direction: 'push' | 'pull'): SectionExecutionContext => ({
  groupId: 'group-a',
  mode: 'independent',
  direction,
  trigger: 'manual',
})

test('SYNC-FAST-10 并发上限真的生效：同时在飞的对象数不超过 concurrency', async () => {
  const harness = makeFastHarness({ objects: 40, concurrency: 5 })
  const result = await harness.executor.execute({ sectionId: FAST_SECTION, providerId: 'probe' }, fastContext('push'))
  assert.equal(result.status, 'succeeded')
  assert.equal(harness.probe.writes, 40, '40 个对象各写一次')
  assert.equal(harness.probe.reads, 0, '创建不再预读（列举已证明不存在）')
  assert.equal(harness.probe.maxInFlight, 5, '最大在飞数必须正好是上限，不能退化成串行也不能无界')
  assert.equal(result.landedObjects?.length, 40)
})

test('SYNC-FAST-11 缺省仍是串行：不给 concurrency 时最大在飞数恒为 1', async () => {
  const harness = makeFastHarness({ objects: 8 })
  await harness.executor.execute({ sectionId: FAST_SECTION, providerId: 'probe' }, fastContext('push'))
  assert.equal(harness.probe.maxInFlight, 1, '执行器缺省必须保持串行的确定性口径')
})

test('SYNC-FAST-12 更新路径一次往返：列举带内容身份 + 版本 ⇒ 零读出、一次 ifMatch 写', async () => {
  const harness = makeFastHarness({
    objects: 12,
    concurrency: 4,
    remoteSeeded: true,
    baselineHash: (i) => hashBytes(fastBodyOf(i)),
  })
  const result = await harness.executor.execute({ sectionId: FAST_SECTION, providerId: 'probe' }, fastContext('push'))
  assert.equal(result.status, 'succeeded')
  assert.equal(harness.probe.reads, 0, '版本已由列举给出，不再读全文/取版本')
  assert.equal(harness.probe.writes, 12)
})

test('SYNC-FAST-13 失败口径确定：多对象失败时报路径序号最小那一个，与完成时序无关', async () => {
  const harness = makeFastHarness({
    objects: 12,
    concurrency: 8,
    failOn: [fastPathOf(3), fastPathOf(9)],
  })
  const result = await harness.executor.execute({ sectionId: FAST_SECTION, providerId: 'probe' }, fastContext('push'))
  assert.equal(result.status, 'failed')
  const error = result.status === 'failed' ? result.error : undefined
  assert.ok(error instanceof Error)
  assert.match(error.message, new RegExp(fastPathOf(3), 'u'), '必须是序号更小的那个失败')
})

test('SYNC-FAST-14 落库回调串行：账本/冲突库的读—改—写不会并发进入', async () => {
  const seen: string[] = []
  const harness = makeFastHarness({
    objects: 10,
    concurrency: 6,
    direction: 'pull',
    remoteSeeded: true,
    onLocalChange: async (event) => {
      seen.push(event.path)
      await fastDelay(1)
    },
  })
  const result = await harness.executor.execute({ sectionId: FAST_SECTION, providerId: 'probe' }, fastContext('pull'))
  assert.equal(result.status, 'succeeded')
  assert.equal(harness.probe.maxCallbackInFlight, 1, '回调必须排队执行')
  assert.equal(seen.length > 0, true)
})

test('SYNC-FAST-15 resolveObjectConcurrency：夹到 [1, total]，非法值退回 1', () => {
  assert.equal(resolveObjectConcurrency(undefined, 10), 1)
  assert.equal(resolveObjectConcurrency(8, 10), 8)
  assert.equal(resolveObjectConcurrency(8, 3), 3)
  assert.equal(resolveObjectConcurrency(0, 10), 1)
  assert.equal(resolveObjectConcurrency(-5, 10), 1)
  assert.equal(resolveObjectConcurrency(Number.NaN, 10), 1)
  assert.equal(resolveObjectConcurrency(3, 0), 1)
})

test('T3/S-17：双方都不存在分支调用 onPathConverged 并带收敛证据，不产生任何写入', async () => {
  const provider = stubProvider()
  const converged: Array<{ path: string; localHash: string | null; remoteHash: string | null; reason?: string }> = []
  const executor = createSectionExecutor({
    providers: [provider],
    local: localOf({}),
    getBaseline: async () => manifestFor({ 'skills/gone.md': 'base' }),
    onPathConverged: async (path, evidence) => {
      converged.push({
        path,
        localHash: evidence?.localHash ?? null,
        remoteHash: evidence?.remoteHash ?? null,
        ...(evidence?.reason === undefined ? {} : { reason: evidence.reason }),
      })
    },
  })
  const result = await executor.execute(
    { sectionId: 'skills', providerId: 'provider-a' },
    { groupId: 'group-a', mode: 'independent', direction: 'push', trigger: 'manual' },
  )
  assert.equal(result.status, 'succeeded')
  assert.deepEqual(converged, [
    { path: 'skills/gone.md', localHash: null, remoteHash: null, reason: 'both-absent' },
  ])
  assert.equal(provider.writeCalls(), 0, '双方都不存在不得触发远端写')
  assert.deepEqual(result.landedObjects, [
    {
      path: 'skills/gone.md',
      action: 'in-sync',
      localHash: null,
      remoteHash: null,
      sectionId: 'skills',
    },
  ])
})

test('h) 执行轮复用同轮清单哈希：in-sync 对象不再逐对象回读远端 blob，缺哈希才回退读取', async () => {
  const texts = {
    'skills/a.md': '# a',
    'skills/b.md': '# b',
    'skills/c.md': '# c',
  }
  const remoteStore = new Map<string, Uint8Array>(Object.entries(texts).map(([path, text]) => [path, enc(text)]))
  const local = writableLocalOf(texts)
  const baseline = manifestFor(texts)
  const remoteManifest = manifestFor(texts)

  const provider = stubProvider({ store: remoteStore })
  const executor = createSectionExecutor({
    providers: [provider],
    local: local.source,
    getBaseline: async () => baseline,
    remoteManifest: () => remoteManifest,
  })
  const result = await executor.execute(
    { sectionId: 'skills', providerId: 'provider-a' },
    { groupId: 'group-a', mode: 'independent', direction: 'bidirectional', trigger: 'manual' },
  )
  assert.equal(result.status, 'succeeded')
  assert.equal(provider.readCalls(), 0, '清单已给出明文域哈希的 in-sync 对象不得再 provider.read')
  assert.equal(provider.writeCalls(), 0)

  // 对照：没有同轮清单哈希时保留回退读取（旧行为），确保测试真的钉住哈希复用而不是碰巧没走读路径。
  const legacyProvider = stubProvider({ store: remoteStore })
  const legacyExecutor = createSectionExecutor({
    providers: [legacyProvider],
    local: local.source,
    getBaseline: async () => baseline,
  })
  const legacy = await legacyExecutor.execute(
    { sectionId: 'skills', providerId: 'provider-a' },
    { groupId: 'group-a', mode: 'independent', direction: 'bidirectional', trigger: 'manual' },
  )
  assert.equal(legacy.status, 'succeeded')
  assert.equal(legacyProvider.readCalls(), 3, '缺清单哈希时必须维持旧回退行为')

  // 清单缺某个 key：只有该对象回退读取，其余命中复用。
  const partialManifest = manifestFor(texts)
  delete partialManifest.objects['skills/b.md']
  const partialProvider = stubProvider({ store: remoteStore })
  const partialExecutor = createSectionExecutor({
    providers: [partialProvider],
    local: local.source,
    getBaseline: async () => baseline,
    remoteManifest: () => partialManifest,
  })
  const partial = await partialExecutor.execute(
    { sectionId: 'skills', providerId: 'provider-a' },
    { groupId: 'group-a', mode: 'independent', direction: 'bidirectional', trigger: 'manual' },
  )
  assert.equal(partial.status, 'succeeded')
  assert.equal(partialProvider.readCalls(), 1, '仅缺哈希的那一条回退读取')
})
