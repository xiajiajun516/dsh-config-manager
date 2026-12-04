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
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type {
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { createSectionExecutor } from './executor.ts'
import type { LocalSectionSource } from './executor.ts'
import type { DetailedLister } from './executor.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { createSyncGroup } from '../coordinator/sync-group.ts'
import type { SectionPlanItem } from '../coordinator/types.ts'
import { GitProvider } from '../providers/git-provider.ts'
import { defaultGitExec } from '../../git/git-transport.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { SyncTransportError } from '../../transport.ts'
import type { SectionId } from '../../../schema/types.ts'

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
}

interface StubProvider extends SyncProvider, DetailedLister {
  readonly writeCalls: () => number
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
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key, size: store.get(key)?.byteLength ?? 0 })) }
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
    await defaultGitExec('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
  }
  try {
    await mkdir(workA, { recursive: true })
    await git(root, ['init', '--bare', '-q', bare])
    await git(workA, ['init', '-q'])
    await git(workA, ['commit', '-q', '--allow-empty', '-m', 'init'])
    await git(workA, ['remote', 'add', 'origin', bare])
    await git(workA, ['push', '-q', '-u', 'origin', 'HEAD'])

    const files = { 'settings/f1.json': '{"a":1}', 'settings/f2.json': '{"b":2}' }
    const providerA = new GitProvider({ workdir: workA, remote: 'origin', id: 'provider-a' })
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
    const providerB = new GitProvider({ workdir: mirror, remote: 'origin', id: 'provider-b' })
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
