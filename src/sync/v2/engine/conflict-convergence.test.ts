/**
 * T3 / S-17：双方都不存在分支必须调用 onPathConverged 收口冲突；只有真实收敛才清记录；
 * 清理过程不产生任何用户文件/远端写入。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test from 'node:test'

import type {
  ManifestV2,
  ObjectEntry,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { SyncTransportError } from '../../transport.ts'
import { createSectionExecutor } from './executor.ts'
import type { DetailedLister, LocalSectionSource, SectionExecutorOptions } from './executor.ts'
import type { SectionExecutionContext } from '../coordinator/sync-group.ts'
import type { SectionPlanItem } from '../coordinator/types.ts'
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import type { StoredConflictRecordV2 } from '../state/conflict-store.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const PATH = 'skills/a.md'
const ITEM: SectionPlanItem = { sectionId: 'skills', providerId: 'provider-a' }
const CONTEXT: SectionExecutionContext = {
  groupId: 'default',
  mode: 'independent',
  direction: 'bidirectional',
  trigger: 'manual',
}

function manifestWith(path: string, bytes: Uint8Array): ManifestV2 {
  const entry: ObjectEntry = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    providerId: 'provider-a',
    deviceId: 'device-local',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: { [path]: entry },
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  }
}

interface StubProvider extends SyncProvider, DetailedLister {
  readonly writes: number
  readonly removes: number
}

function stubProvider(remoteStore: Map<string, Uint8Array>): StubProvider {
  const caps: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write', 'delete'])
  let writes = 0
  let removes = 0
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities: caps,
    get writes() {
      return writes
    },
    get removes() {
      return removes
    },
    async connect(): Promise<void> {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities: caps }
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return [...remoteStore.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key }))
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      return {
        kind: 'ok',
        objects: [...remoteStore.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key, size: remoteStore.get(key)?.byteLength ?? 0 })),
      }
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = remoteStore.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      writes += 1
      remoteStore.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
      removes += 1
      remoteStore.delete(key)
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

function emptyLocal(conflictState: { list(): Promise<readonly StoredConflictRecordV2[]> }): {
  readonly source: LocalSectionSource
  readonly localWrites: number
  readonly localRemoves: number
} {
  let localWrites = 0
  let localRemoves = 0
  const objects: Record<string, ObjectEntry> = {}
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-local',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
  const source: LocalSectionSource = {
    conflictState,
    async scan() {
      return {
        manifest,
        async read(path) {
          throw new Error(`missing local object: ${path}`)
        },
      }
    },
    async writeObject() {
      localWrites += 1
    },
    async removeObject() {
      localRemoves += 1
    },
  }
  return {
    source,
    get localWrites() {
      return localWrites
    },
    get localRemoves() {
      return localRemoves
    },
  }
}

async function treeHash(root: string, excludeRel: string): Promise<string> {
  const parts: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      const rel = relative(root, full).replaceAll('\\', '/')
      if (rel === excludeRel) continue
      if (entry.isDirectory()) await walk(full)
      else parts.push(`${rel}:${hashBytes(new Uint8Array(await readFile(full)))}`)
    }
  }
  await walk(root)
  return parts.sort().join('\n')
}

function conflictOptions(
  store: ReturnType<typeof createSyncV2ConflictStore>,
  local: LocalSectionSource,
  baseline: ManifestV2,
  extra: Partial<SectionExecutorOptions> = {},
): { options: SectionExecutorOptions; counters: { conflicts: number; convergences: number } } {
  const counters = { conflicts: 0, convergences: 0 }
  const options: SectionExecutorOptions = {
    providers: [],
    local,
    getBaseline: async () => baseline,
    onConflict: async (record) => {
      counters.conflicts += 1
      await store.record(record)
    },
    onPathConverged: async (path, evidence) => {
      counters.convergences += 1
      await store.convergePath(path, evidence)
    },
    ...extra,
  }
  return { options, counters }
}

test('S-17：双方都不存在时 executor 调用 onPathConverged 收口并清除 conflict store（无额外写入）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-s17-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir })
    await store.record({
      path: PATH,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: hashBytes(enc('base')), modifiedAt: null },
      local: { hash: hashBytes(enc('local')), modifiedAt: null },
      remote: { hash: hashBytes(enc('remote')), modifiedAt: null },
    })
    const treeBefore = await treeHash(dir, 'v2/conflicts.json')
    const remoteStore = new Map<string, Uint8Array>()
    const provider = stubProvider(remoteStore)
    const local = emptyLocal({ list: () => store.list() })
    const baseline = manifestWith(PATH, enc('base'))
    const { options, counters } = conflictOptions(store, local.source, baseline, { providers: [provider] })
    const executor = createSectionExecutor(options)

    const result = await executor.execute(ITEM, CONTEXT)
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    assert.equal(counters.convergences, 1, '双方都不存在分支必须调用 onPathConverged')
    assert.equal(counters.conflicts, 0)
    assert.equal(await store.get(PATH), null, '最终 conflict store 移除该 path')
    assert.deepEqual(result.landedObjects?.map((r) => [r.path, r.action, r.localHash, r.remoteHash]), [
      [PATH, 'in-sync', null, null],
    ])
    assert.equal(provider.writes, 0, '不得有远端写')
    assert.equal(provider.removes, 0, '不得有远端删')
    assert.equal(local.localWrites, 0, '不得有本机写')
    assert.equal(local.localRemoves, 0, '不得有本机删')
    assert.equal(await treeHash(dir, 'v2/conflicts.json'), treeBefore, '除冲突库外 syncDir 无多余文件写入')
    assert.equal(remoteStore.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('S-17：pending delete 双方都不存在时直接收敛清记录，不写任何一侧', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-s17-pending-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir })
    const record = {
      path: PATH,
      reason: 'both-modified-same-region' as const,
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: hashBytes(enc('base')), modifiedAt: null },
      local: { hash: hashBytes(enc('local')), modifiedAt: null },
      remote: { hash: hashBytes(enc('remote')), modifiedAt: null },
    }
    const stored = await store.record(record)
    const pending = await store.setPending(
      PATH,
      {
        choice: 'delete',
        planId: stored.conflictId,
        conflictId: stored.conflictId,
        recordedTriple: {
          reason: record.reason,
          ancestor: record.ancestor,
          local: record.local,
          remote: record.remote,
        },
        requestedAt: '2026-12-13T00:01:00.000Z',
      },
      { planId: stored.conflictId },
    )
    assert.equal(pending.kind, 'ok')
    const remoteStore = new Map<string, Uint8Array>()
    const provider = stubProvider(remoteStore)
    const local = emptyLocal({ list: () => store.list() })
    // baseline 不再包含该 path —— 路径仍必须由 pending 冲突记录带入评估集
    const baseline: ManifestV2 = { ...manifestWith(PATH, enc('base')), objects: {} }
    const { options, counters } = conflictOptions(store, local.source, baseline, { providers: [provider] })
    const executor = createSectionExecutor(options)

    const result = await executor.execute(ITEM, CONTEXT)
    assert.equal(result.status, 'succeeded')
    assert.equal(counters.convergences, 1)
    assert.equal(await store.get(PATH), null, 'pending delete 双方不存在 → 记录清除')
    assert.equal(provider.writes + provider.removes + local.localWrites + local.localRemoves, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('onPathConverged 仅在真实收敛时清记录：open 非收敛证据保留，pending 目标未达保留', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-evidence-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir })
    const base = {
      path: PATH,
      reason: 'both-modified-same-region' as const,
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: hashBytes(enc('base')), modifiedAt: null },
      local: { hash: hashBytes(enc('local')), modifiedAt: null },
      remote: { hash: hashBytes(enc('remote')), modifiedAt: null },
    }
    const stored = await store.record(base)
    await store.setPending(
      PATH,
      {
        choice: 'keep-local',
        planId: stored.conflictId,
        conflictId: stored.conflictId,
        recordedTriple: {
          reason: base.reason,
          ancestor: base.ancestor,
          local: base.local,
          remote: base.remote,
        },
        requestedAt: '2026-12-13T00:01:00.000Z',
      },
      { planId: stored.conflictId },
    )
    // 证据只说明一侧已删（非目标终态）→ 必须保留 pending
    await store.convergePath(PATH, { localHash: null, remoteHash: base.remote.hash, reason: 'partial' })
    assert.equal((await store.get(PATH))?.state, 'resolved-pending')
    // 目标终态达成（local=remote=L）→ 清除
    await store.convergePath(PATH, { localHash: base.local.hash, remoteHash: base.local.hash, reason: 'done' })
    assert.equal(await store.get(PATH), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ADR-014：缺 sectionId 的旧记录在共享根歧义路径上 fail-closed（任何 root Section 都不清/不 supersede/不写删）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-legacy-ambiguous-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir })
    const sharedPath = 'notes/shared.txt'
    const L = hashBytes(enc('local'))
    const R = hashBytes(enc('remote'))
    const rootSections = ['pluginData', 'pluginFiles', 'pluginAssets', 'customData'] as const

    // 1) open 冲突 + 双方都不存在（S-17）：所有 root Section 都不得清理
    await store.record({
      path: sharedPath,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: hashBytes(enc('base')), modifiedAt: null },
      local: { hash: L, modifiedAt: null },
      remote: { hash: R, modifiedAt: null },
    })
    for (const section of rootSections) {
      const remoteStore = new Map<string, Uint8Array>()
      const provider = stubProvider(remoteStore)
      const local = emptyLocal({ list: () => store.list() })
      const { options, counters } = conflictOptions(store, local.source, manifestWith(sharedPath, enc('base')), {
        providers: [provider],
      })
      const executor = createSectionExecutor(options)
      const result = await executor.execute({ sectionId: section, providerId: 'provider-a' }, {
        ...CONTEXT,
        direction: 'bidirectional',
      })
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      assert.equal(counters.convergences, 0, `${section}: 非属主/歧义旧记录不得调用 onPathConverged`)
      assert.equal(provider.writes + provider.removes, 0, `${section}: 不得写/删远端`)
      assert.equal(local.localWrites + local.localRemoves, 0, `${section}: 不得写/删本机`)
      assert.equal(remoteStore.size, 0)
      const still = await store.get(sharedPath)
      assert.equal(still?.state, 'open', `${section}: S-17 旧记录不得被误清`)
    }
    assert.equal((await store.get(sharedPath))?.sectionId, undefined)

    // 2) pending legacy 记录（无 sectionId）在歧义路径上：任何 root Section 都不能执行/重开/清记录
    const existing = (await store.get(sharedPath))!
    const pending = await store.setPending(
      sharedPath,
      {
        choice: 'delete',
        planId: existing.conflictId,
        conflictId: existing.conflictId,
        recordedTriple: {
          reason: existing.reason,
          ancestor: existing.ancestor,
          local: existing.local,
          remote: existing.remote,
        },
        requestedAt: '2026-12-13T00:01:00.000Z',
      },
      { planId: existing.conflictId },
    )
    assert.equal(pending.kind, 'ok')
    const pendingBefore = await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8')
    for (const section of rootSections) {
      const remoteStore = new Map<string, Uint8Array>()
      const provider = stubProvider(remoteStore)
      const local = emptyLocal({ list: () => store.list() })
      const { options, counters } = conflictOptions(store, local.source, manifestWith(sharedPath, enc('base')), {
        providers: [provider],
      })
      const executor = createSectionExecutor(options)
      const result = await executor.execute({ sectionId: section, providerId: 'provider-a' }, {
        ...CONTEXT,
        direction: 'bidirectional',
      })
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      assert.equal(counters.convergences, 0, `${section}: 不得对歧义旧 pending 调收敛`)
      assert.equal(provider.writes + provider.removes, 0, `${section}: 不得执行 pending delete 的远端删除`)
      assert.equal(local.localWrites + local.localRemoves, 0)
      assert.equal(
        await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8'),
        pendingBefore,
        `${section}: 记录字节不得变化（不 supersede/不清）`,
      )
    }

    // 3) 同样 fail-closed 覆盖 pending keep-local / use-remote（不得写本机/清记录/重开 supersede）
    for (const choice of ['keep-local', 'use-remote'] as const) {
      const current = (await store.get(sharedPath))!
      const switched = await store.setPending(
        sharedPath,
        {
          choice,
          planId: current.conflictId,
          conflictId: current.conflictId,
          recordedTriple: {
            reason: current.reason,
            ancestor: current.ancestor,
            local: current.local,
            remote: current.remote,
          },
          requestedAt: '2026-12-13T00:02:00.000Z',
        },
        { planId: current.conflictId },
      )
      assert.equal(switched.kind, 'ok')
      const snapshot = await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8')
      for (const section of rootSections) {
        const remoteStore = new Map<string, Uint8Array>()
        const provider = stubProvider(remoteStore)
        const local = emptyLocal({ list: () => store.list() })
        const { options, counters } = conflictOptions(store, local.source, manifestWith(sharedPath, enc('base')), {
          providers: [provider],
        })
        const executor = createSectionExecutor(options)
        const result = await executor.execute({ sectionId: section, providerId: 'provider-a' }, {
          ...CONTEXT,
          direction: 'bidirectional',
        })
        assert.equal(result.status, 'succeeded', JSON.stringify(result))
        assert.equal(counters.convergences, 0)
        assert.equal(provider.writes + provider.removes + local.localWrites + local.localRemoves, 0)
        assert.equal(await readFile(join(dir, 'v2', 'conflicts.json'), 'utf8'), snapshot)
        assert.equal((await store.get(sharedPath))?.intent?.choice, choice)
        assert.equal(
          (await store.get(sharedPath))?.superseded?.choice,
          choice === 'keep-local' ? 'delete' : 'keep-local',
          '上次换 choice 的 superseded 审计保留且不被再次改写',
        )
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ADR-014：旧记录缺 sectionId 但有明确对象归属证据时，仅属主可消费并清理', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-legacy-evidence-'))
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir })
    const sharedPath = 'notes/shared.txt'
    const L = hashBytes(enc('local'))
    const R = hashBytes(enc('remote'))
    await store.record({
      path: sharedPath,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: hashBytes(enc('base')), modifiedAt: null },
      local: { hash: L, modifiedAt: null },
      remote: { hash: R, modifiedAt: null },
    })
    // 基线对象条目带显式 sectionId=pluginAssets（明确归属证据）
    const base = manifestWith(sharedPath, enc('base'))
    const baseline: ManifestV2 = {
      ...base,
      objects: {
        [sharedPath]: { ...base.objects[sharedPath]!, sectionId: 'pluginAssets' },
      },
    }

    // 非属主 pluginData：写删为 0，记录保留
    {
      const remoteStore = new Map<string, Uint8Array>()
      const provider = stubProvider(remoteStore)
      const local = emptyLocal({ list: () => store.list() })
      const { options, counters } = conflictOptions(store, local.source, baseline, { providers: [provider] })
      const executor = createSectionExecutor(options)
      const result = await executor.execute({ sectionId: 'pluginData', providerId: 'provider-a' }, CONTEXT)
      assert.equal(result.status, 'succeeded')
      assert.equal(counters.convergences, 0)
      assert.equal(provider.writes + provider.removes + local.localWrites + local.localRemoves, 0)
      assert.equal((await store.get(sharedPath))?.state, 'open')
    }

    // 属主 pluginAssets：按对象证据消费（双方不存在 → 收敛清记录）
    {
      const remoteStore = new Map<string, Uint8Array>()
      const provider = stubProvider(remoteStore)
      const local = emptyLocal({ list: () => store.list() })
      const { options, counters } = conflictOptions(store, local.source, baseline, { providers: [provider] })
      const executor = createSectionExecutor(options)
      const result = await executor.execute({ sectionId: 'pluginAssets', providerId: 'provider-a' }, CONTEXT)
      assert.equal(result.status, 'succeeded')
      assert.equal(counters.convergences, 1, '有明确归属证据的旧记录仍可由属主消费')
      assert.equal(await store.get(sharedPath), null, '属主执行后记录清除')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
