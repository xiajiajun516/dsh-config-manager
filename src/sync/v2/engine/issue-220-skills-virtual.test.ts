/**
 * issue #220 回归：Sync v2 skills 物理收窄、旧虚拟技能条目处理、push-only 误标与本地前置条件失败归类。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { SkillsAdapter } from '../../../adapters/skills.ts'
import { makeContext } from '../../../adapters/test-helpers.ts'
import type { SectionId } from '../../../schema/types.ts'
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
import { createSyncGroup } from '../coordinator/sync-group.ts'
import type { SectionPlanItem } from '../coordinator/types.ts'
import type { StoredConflictRecord } from '../state/conflict-store.ts'
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import type { DetailedLister, LocalSectionSource } from './executor.ts'
import { createSectionExecutor, makeAdapterSectionSource } from './executor.ts'
import type { ConflictConvergenceEvidence } from '../state/conflict-store.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { makeSectionScanLocal } from './section-scan.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const VIRTUAL_PATH: ObjectPath = 'skills/official-document-formatting/SKILL.md'
const PHYSICAL_PATH: ObjectPath = 'skills/physical/SKILL.md'
const ITEM: SectionPlanItem = { sectionId: 'skills' as SectionId, providerId: 'provider-a' }

function makeVirtualSkillHost(): ReturnType<typeof makeContext> {
  const host = makeContext('win32', '/home/me')
  host.skills = {
    list: async () => [
      { name: 'official-document-formatting', description: 'virtual only from ~/.agents', source: 'user-dsh' },
    ],
    get: async () => ({
      name: 'official-document-formatting',
      description: 'virtual only from ~/.agents',
      content: 'virtual body from skill service',
    }),
  }
  return host
}

function manifestOf(files: Record<string, string | Uint8Array>): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  for (const [path, value] of Object.entries(files)) {
    const bytes = typeof value === 'string' ? enc(value) : value
    objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    providerId: 'provider-a',
    deviceId: 'device-a',
    createdAt: '2026-12-21T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  }
}

interface MemoryProvider extends SyncProvider, DetailedLister {
  readonly store: Map<string, Uint8Array>
}

function memoryProvider(initial: Record<string, string | Uint8Array>): MemoryProvider {
  const store = new Map<string, Uint8Array>()
  for (const [key, value] of Object.entries(initial)) store.set(key, typeof value === 'string' ? enc(value) : value)
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write', 'delete'])
  return {
    id: 'provider-a',
    kind: 'rest',
    capabilities,
    store,
    async connect() { return },
    async test(): Promise<ProviderProbeResult> { return { ok: true, message: 'ok', capabilities } },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return {
        kind: 'ok',
        objects: [...store.keys()].map((key) => ({ key, size: store.get(key)?.byteLength ?? 0 })),
      }
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = store.get(ref.key)
      if (bytes === undefined) throw new Error(`missing remote object: ${ref.key}`)
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      store.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
      store.delete(key)
    },
    async getVersion(): Promise<string | undefined> { return undefined },
    async checkIntegrity(): Promise<'ok'> { return 'ok' },
  }
}

interface RunOptions {
  readonly provider: SyncProvider
  readonly local: LocalSectionSource
  readonly baseline: ManifestV2 | null
  readonly remoteManifest: ManifestV2
  readonly direction?: 'push' | 'pull' | 'bidirectional'
  readonly onConflict?: (record: StoredConflictRecord) => Promise<void> | void
  readonly onPathConverged?: (path: ObjectPath, evidence?: ConflictConvergenceEvidence) => Promise<void> | void
}

async function runSkillsSync(options: RunOptions) {
  const executor = createSectionExecutor({
    providers: [options.provider],
    local: options.local,
    getBaseline: async () => options.baseline,
    ...(options.onConflict === undefined
      ? {}
      : { onConflict: async (record: StoredConflictRecord) => { await options.onConflict?.(record) } }),
    ...(options.onPathConverged === undefined
      ? {}
      : {
          onPathConverged: async (path: ObjectPath, evidence?: ConflictConvergenceEvidence) => {
            await options.onPathConverged?.(path, evidence)
          },
        }),
  })
  const group = createSyncGroup({ groupId: 'group-a', mode: 'independent', providers: [options.provider], executor })
  return await group.run({
    trigger: 'manual',
    direction: options.direction ?? 'bidirectional',
    baseline: options.baseline,
    remote: { status: 'ok', manifest: options.remoteManifest },
    plan: [ITEM],
  })
}

/* ------------------------------------------------------------ 扫描收窄 */

test('issue #220：v2 扫描（makeSectionScanLocal）只扫 $DSH_HOME/skills 物理文件，不含服务侧虚拟技能', async () => {
  const host = makeVirtualSkillHost()
  await host.fs.writeFile(PHYSICAL_PATH, enc('physical skill body'))
  const scan = makeSectionScanLocal({ adapters: [new SkillsAdapter()], host })
  const result = await scan(null)
  assert.deepEqual(Object.keys(result.manifest.objects), [PHYSICAL_PATH])
  assert.equal(result.manifest.objects[VIRTUAL_PATH], undefined, '虚拟技能不得进入 v2 扫描清单')
})

/* ------------------------------------------------------------ 旧远端/旧 baseline */

test('issue #220：旧远端虚拟技能（baseline 缺失/旧 hash、远端未改/已改）→ 物化实体副本、不删远端、不写 both-modified', async () => {
  const remoteUpdated = enc('remote updated virtual skill body')
  const remoteUnchanged = enc('remote unchanged virtual skill body')
  const oldVirtual = enc('old virtual body recorded in baseline')
  const scenarios: Array<{ name: string; baseline: ManifestV2 | null; remote: Uint8Array }> = [
    { name: 'baseline 缺失 + 远端有', baseline: null, remote: remoteUpdated },
    { name: 'baseline 含旧 hash + 远端已改', baseline: manifestOf({ [VIRTUAL_PATH]: oldVirtual }), remote: remoteUpdated },
    { name: 'baseline 含旧 hash + 远端未改', baseline: manifestOf({ [VIRTUAL_PATH]: remoteUnchanged }), remote: remoteUnchanged },
  ]
  for (const scenario of scenarios) {
    const host = makeVirtualSkillHost()
    const provider = memoryProvider({ [VIRTUAL_PATH]: scenario.remote })
    const conflicts: StoredConflictRecord[] = []
    const converged: ObjectPath[] = []
    const result = await runSkillsSync({
      provider,
      local: makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host }),
      baseline: scenario.baseline,
      remoteManifest: manifestOf({ [VIRTUAL_PATH]: scenario.remote }),
      onConflict: (record) => { conflicts.push(record) },
      onPathConverged: (path) => { converged.push(path) },
    })
    assert.equal(result.verdict, 'PASS', `${scenario.name}：应成功物化而非失败/冲突`)
    assert.deepEqual(conflicts, [], `${scenario.name}：不得写 both-modified-same-region 或任何冲突记录`)
    assert.deepEqual(await host.fs.readFile(VIRTUAL_PATH), scenario.remote, `${scenario.name}：远端字节物化为实体副本`)
    assert.deepEqual(provider.store.get(VIRTUAL_PATH), scenario.remote, `${scenario.name}：不得自动删除/覆盖远端条目`)
    assert.ok(converged.includes(VIRTUAL_PATH), `${scenario.name}：应走收敛收口`)
  }
})

test('issue #220：物化为实体副本后第二轮按普通物理技能 in-sync，不再循环失败', async () => {
  const host = makeVirtualSkillHost()
  const remoteBody = enc('remote updated virtual skill body')
  const provider = memoryProvider({ [VIRTUAL_PATH]: remoteBody })
  const baseline = manifestOf({ [VIRTUAL_PATH]: enc('old virtual body') })
  const remoteManifest = manifestOf({ [VIRTUAL_PATH]: remoteBody })
  const conflicts: StoredConflictRecord[] = []
  const first = await runSkillsSync({
    provider,
    local: makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host }),
    baseline,
    remoteManifest,
    onConflict: (record) => { conflicts.push(record) },
  })
  assert.equal(first.verdict, 'PASS')
  // 第二轮：实体文件已在磁盘，扫描应看到它并与远端一致
  const secondLocal = makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host })
  const scanned = await secondLocal.scan('skills')
  assert.deepEqual(Object.keys(scanned.manifest.objects), [VIRTUAL_PATH])
  const second = await runSkillsSync({
    provider,
    local: secondLocal,
    baseline: manifestOf({ [VIRTUAL_PATH]: remoteBody }),
    remoteManifest,
    onConflict: (record) => { conflicts.push(record) },
  })
  assert.equal(second.verdict, 'PASS')
  assert.deepEqual(conflicts, [])
  assert.deepEqual(provider.store.get(VIRTUAL_PATH), remoteBody)
})

test('issue #220：push 方向遇旧虚拟技能条目 → 跳过而非删除远端/报冲突', async () => {
  const host = makeVirtualSkillHost()
  const oldBody = enc('old virtual body')
  const provider = memoryProvider({ [VIRTUAL_PATH]: oldBody })
  const conflicts: StoredConflictRecord[] = []
  const result = await runSkillsSync({
    provider,
    local: makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host }),
    baseline: manifestOf({ [VIRTUAL_PATH]: oldBody }),
    remoteManifest: manifestOf({ [VIRTUAL_PATH]: oldBody }),
    direction: 'push',
    onConflict: (record) => { conflicts.push(record) },
  })
  assert.equal(result.verdict, 'PASS', 'push 无本地内容可推时应跳过，不失败')
  assert.deepEqual(conflicts, [])
  assert.deepEqual(provider.store.get(VIRTUAL_PATH), oldBody, '不得自动删除远端旧虚拟技能条目')
})

/* ------------------------------------------------------------ push-only 不误报双侧冲突 */

test('issue #220：push-only 本地未改、远端已变 → 不写 both-modified-same-region、不覆盖远端；双侧都改仍冲突', async () => {
  // 场景 1：本机物理技能未改（== baseline），远端已改 → 跳过而非冲突
  const host = makeContext('win32', '/home/me')
  await host.fs.writeFile(PHYSICAL_PATH, enc('base body'))
  const provider = memoryProvider({ [PHYSICAL_PATH]: 'remote changed body' })
  const conflicts: StoredConflictRecord[] = []
  const skipped = await runSkillsSync({
    provider,
    local: makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host }),
    baseline: manifestOf({ [PHYSICAL_PATH]: 'base body' }),
    remoteManifest: manifestOf({ [PHYSICAL_PATH]: 'remote changed body' }),
    direction: 'push',
    onConflict: (record) => { conflicts.push(record) },
  })
  assert.equal(skipped.verdict, 'PASS')
  assert.deepEqual(conflicts, [], '本机未改 + 远端已变不是 both-modified-same-region')
  assert.deepEqual(provider.store.get(PHYSICAL_PATH), enc('remote changed body'), 'push 不得覆盖远端较新内容')

  // 场景 2：本机与远端都偏离 baseline → 仍按 both-modified-same-region 冲突
  const host2 = makeContext('win32', '/home/me')
  await host2.fs.writeFile(PHYSICAL_PATH, enc('local changed body'))
  const provider2 = memoryProvider({ [PHYSICAL_PATH]: 'remote changed body' })
  const conflicts2: StoredConflictRecord[] = []
  const conflicted = await runSkillsSync({
    provider: provider2,
    local: makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host: host2 }),
    baseline: manifestOf({ [PHYSICAL_PATH]: 'base body' }),
    remoteManifest: manifestOf({ [PHYSICAL_PATH]: 'remote changed body' }),
    direction: 'push',
    onConflict: (record) => { conflicts2.push(record) },
  })
  assert.equal(conflicted.verdict, 'CONFLICT')
  assert.equal(conflicts2[0]?.reason, 'both-modified-same-region')
  assert.equal(conflicts2[0]?.ancestor?.hash, manifestOf({ [PHYSICAL_PATH]: 'base body' }).objects[PHYSICAL_PATH]?.hash)
  assert.deepEqual(provider2.store.get(PHYSICAL_PATH), enc('remote changed body'))
})

/* ------------------------------------------------------------ 本地前置条件失败 */

test('issue #220：本地写前条件失败（扫描后缺失/外部改动、ancestor==local）→ 结构化 local-changed-during-sync，不写冲突记录', async () => {
  for (const variant of ['missing', 'modified'] as const) {
    const host = makeContext('win32', '/home/me')
    await host.fs.writeFile(PHYSICAL_PATH, enc('base body'))
    const provider = memoryProvider({ [PHYSICAL_PATH]: 'remote changed body' })
    const baseLocal = makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host })
    let mutated = false
    const local: LocalSectionSource = {
      ...baseLocal,
      async scan(section) {
        const snapshot = await baseLocal.scan(section)
        if (!mutated) {
          mutated = true
          if (variant === 'missing') await host.fs.remove(PHYSICAL_PATH)
          else await host.fs.writeFile(PHYSICAL_PATH, enc('external edit'))
        }
        return snapshot
      },
    }
    const conflicts: StoredConflictRecord[] = []
    const result = await runSkillsSync({
      provider,
      local,
      baseline: manifestOf({ [PHYSICAL_PATH]: 'base body' }),
      remoteManifest: manifestOf({ [PHYSICAL_PATH]: 'remote changed body' }),
      onConflict: (record) => { conflicts.push(record) },
    })
    assert.notEqual(result.verdict, 'PASS', `${variant}：本地条件失败不得静默成功`)
    const failure = result.outcomes[0]?.failure
    assert.ok(failure !== undefined, `${variant}：必须如实上报失败`)
    assert.equal(failure.class, 'permanent', `${variant}：本地扫描后状态变化不是远端 conflict/可重试瞬时错误`)
    assert.equal(failure.kind, 'protocol', `${variant}：任务错误 kind 应为 protocol（非 conflict）`)
    assert.equal(failure.retryable, false)
    assert.match(failure.message, /local-changed-during-sync/, `${variant}：错误消息应带真实结构化错误码`)
    assert.equal(
      failure.message.includes('conditional write conflict'),
      false,
      `${variant}：不得再显示 provider local conditional write conflict`,
    )
    assert.deepEqual(conflicts, [], `${variant}：不得写 both-modified-same-region 冲突记录`)
    if (variant === 'missing') {
      await assert.rejects(() => host.fs.readFile(PHYSICAL_PATH))
      assert.deepEqual(provider.store.get(PHYSICAL_PATH), enc('remote changed body'))
    } else {
      assert.deepEqual(await host.fs.readFile(PHYSICAL_PATH), enc('external edit'), '外部改动不得被覆盖')
    }
  }
})

test('issue #220：makeAdapterSectionSource 写/删前条件失败使用结构化 local-changed-during-sync（非 provider-conflict/412）', async () => {
  const host = makeContext('win32', '/home/me')
  await host.fs.writeFile(PHYSICAL_PATH, enc('base body'))
  const local = makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host })
  const wrong = `sha256:${'0'.repeat(64)}`
  await assert.rejects(
    () => local.writeObject!('skills', PHYSICAL_PATH, enc('new body'), wrong),
    (error: unknown) => {
      const err = error as { code?: unknown; kind?: unknown; retryable?: unknown; status?: unknown; message?: unknown }
      assert.equal(err.code, 'local-changed-during-sync')
      assert.equal(err.kind, 'protocol')
      assert.equal(err.retryable, false)
      assert.equal(err.status, undefined)
      assert.match(String(err.message), /local-changed-during-sync/)
      return true
    },
  )
  await assert.rejects(
    () => local.removeObject!('skills', PHYSICAL_PATH, wrong),
    (error: unknown) => {
      const err = error as { code?: unknown; kind?: unknown; retryable?: unknown; status?: unknown }
      assert.equal(err.code, 'local-changed-during-sync')
      assert.equal(err.kind, 'protocol')
      assert.equal(err.retryable, false)
      assert.equal(err.status, undefined)
      return true
    },
  )
  assert.deepEqual(await host.fs.readFile(PHYSICAL_PATH), enc('base body'), '失败时不得改写/删除本机文件')
})

/* ------------------------------------------------------------ 旧错误冲突记录清除 */

test('issue #220：旧 both-modified-same-region 错标记录在物化收敛时被 conflict-store 清除', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-issue-220-conflict-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir })
    const oldBody = enc('old virtual body')
    const remoteBody = enc('remote updated virtual skill body')
    await store.record({
      path: VIRTUAL_PATH,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-20T00:00:00.000Z',
      sectionId: 'skills',
      ancestor: { hash: hashBytes(oldBody), modifiedAt: null },
      local: { hash: hashBytes(oldBody), modifiedAt: null },
      remote: { hash: hashBytes(remoteBody), modifiedAt: null },
    })
    assert.equal((await store.get(VIRTUAL_PATH))?.reason, 'both-modified-same-region')

    const host = makeVirtualSkillHost()
    const provider = memoryProvider({ [VIRTUAL_PATH]: remoteBody })
    const baseLocal = makeAdapterSectionSource({ adapters: [new SkillsAdapter()], host })
    const local: LocalSectionSource = {
      ...baseLocal,
      conflictState: { list: async () => await store.list() },
    }
    const conflicts: StoredConflictRecord[] = []
    const result = await runSkillsSync({
      provider,
      local,
      baseline: manifestOf({ [VIRTUAL_PATH]: oldBody }),
      remoteManifest: manifestOf({ [VIRTUAL_PATH]: remoteBody }),
      onConflict: (record) => { conflicts.push(record) },
      onPathConverged: async (path, evidence) => { await store.convergePath(path, evidence) },
    })
    assert.equal(result.verdict, 'PASS')
    assert.deepEqual(conflicts, [], '不应再写入 any conflict 记录')
    assert.equal(await store.get(VIRTUAL_PATH), null, '旧错误冲突记录应被收敛清除，工作台/摘要不再显示 both-modified-same-region')
    assert.deepEqual(await host.fs.readFile(VIRTUAL_PATH), remoteBody)
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})
