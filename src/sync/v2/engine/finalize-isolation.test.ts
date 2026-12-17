/**
 * T5 / S-16：deferred 多任务收尾逐个 settle 隔离异常、原始错误优先、finally 无永久 running；
 * 取消/提交失败后 queue JSON 与磁盘一致。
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
import type { ObjectListOutcome } from '../providers/listing.ts'
import { SyncTransportError } from '../../transport.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import type { LocalSectionSource } from './executor.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import { PersistentTaskQueue } from '../state/task-queue.ts'
import { writeManifestV2 } from '../model/manifest.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

function digestOf(entries: Record<string, Uint8Array>) {
  const ordered = Object.entries(entries)
    .map(([path, bytes]) => ({ path, hash: hashBytes(bytes) }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  const body = ordered.map((e) => `${e.path}\u0000${e.hash}`).sort().join('\u0001')
  const hex = createHash('sha256').update(enc(`sync-v2-section:v1\u0000${body}`)).digest('hex')
  return { hash: `sha256:${hex}` as ContentHash, objectCount: ordered.length, encrypted: false }
}

function localFor(files: Record<string, string>): LocalSectionSource {
  const store = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(files)) store.set(path, enc(text))
  return {
    async scan(section: SectionId) {
      const objects: Record<string, ObjectEntry> = {}
      const raw: Record<string, Uint8Array> = {}
      for (const [path, bytes] of store) {
        if (!path.startsWith(`${section}/`)) continue
        raw[path] = bytes
        objects[path] = { path: path as ObjectPath, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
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
        sections: { [section]: digestOf(raw) } as ManifestV2['sections'],
        capabilitiesUsed: ['list', 'read'],
      }
      return {
        manifest,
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
    async removeObject(_section, path) {
      store.delete(path)
    },
  }
}

function emptyRemoteSections(): ManifestV2 {
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-default',
    providerId: 'provider-a',
    deviceId: 'device-remote',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: {},
    tombstones: {},
    sections: {
      settings: digestOf({}),
      mcp: digestOf({}),
    } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  }
}

function fakeProvider(failManifestWrite: boolean): SyncProvider & { listDetailed(prefix: string): Promise<ObjectListOutcome> } {
  const store = new Map<string, Uint8Array>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  const remote = emptyRemoteSections()
  store.set('manifest.json', writeManifestV2(remote))
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    async connect() {},
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key })) }
    },
    async list(): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = store.get(ref.key)
      if (bytes === undefined) throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      return bytes
    },
    async write(key, body) {
      if (failManifestWrite && key === 'manifest.json') {
        throw new SyncTransportError('manifest write failed (injected)', { kind: 'protocol', retryable: false })
      }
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

async function makeRuntime(
  files: Record<string, string>,
  failManifestWrite: boolean,
): Promise<{ runtime: Awaited<ReturnType<typeof makeSyncV2Runtime>>; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-finalize-'))
  const provider = fakeProvider(failManifestWrite)
  const remote = emptyRemoteSections()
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
      observe: async () => ({ status: 'ok' as const, manifest: remote }),
    }),
    local: localFor(files),
  })
  return { runtime, dir }
}

test('deferred 多任务：一个 settle 清理抛错不中断其它、原始错误为主错误、finally 无永久 running', async () => {
  const { runtime, dir } = await makeRuntime({ 'settings/a.md': 'A', 'mcp/b.md': 'B' }, true)
  try {
    const created = await runtime.enqueue({ sections: ['settings', 'mcp'], trigger: 'manual', direction: 'push' })
    assert.equal(created.length, 2)
    const target = created[0]!.id
    const originalSettle = runtime.queue.settle.bind(runtime.queue)
    let injected = 0
    runtime.queue.settle = async (taskId, outcome) => {
      if (taskId === target && injected === 0) {
        injected += 1
        throw new Error('cleanup boom (injected)')
      }
      return await originalSettle(taskId, outcome)
    }

    let mainError: unknown
    try {
      await runtime.runOnce()
      assert.fail('提交失败必须抛出主错误')
    } catch (error) {
      mainError = error
    }
    assert.ok(mainError instanceof Error)
    assert.match(mainError.message, /manifest write failed \(injected\)/, '主错误是原始提交错误，不是清理错误')

    const tasks = await runtime.queue.list()
    assert.equal(tasks.length, 2)
    assert.ok(tasks.every((task) => task.state !== 'running'), `finally 兜底后不得残留 running :: ${JSON.stringify(tasks)}`)
    assert.ok(tasks.every((task) => task.state !== 'succeeded'), '提交失败的任务绝不能被记成成功')
    const cleanupErrors = (mainError as { settleCleanupErrors?: Array<{ taskId: string }> }).settleCleanupErrors
    assert.equal(cleanupErrors?.length, 1, '清理错误作为辅助信息附着，不替代主错误')
    assert.equal(cleanupErrors?.[0]?.taskId, target)

    // queue JSON 与磁盘一致：新实例重读得到同样状态。
    const reopened = new PersistentTaskQueue({ dir: join(dir, 'v2') })
    const fromDisk = await reopened.list()
    assert.deepEqual(
      fromDisk.map((task) => [task.id, task.state, task.attempts]).sort(),
      tasks.map((task) => [task.id, task.state, task.attempts]).sort(),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('提交前取消：cancelledIds 内的 deferred 任务落 cancelled、其余不再保留 running，磁盘一致', async () => {
  const { runtime, dir } = await makeRuntime({ 'settings/a.md': 'A', 'mcp/b.md': 'B' }, false)
  try {
    const created = await runtime.enqueue({ sections: ['settings', 'mcp'], trigger: 'manual', direction: 'push' })
    assert.equal(created.length, 2)
    const target = created[0]!.id
    const originalProgress = runtime.queue.reportProgress.bind(runtime.queue)
    let injected = false
    runtime.queue.reportProgress = async (taskId, patch) => {
      await originalProgress(taskId, patch)
      if (!injected && patch.phase === 'verifying') {
        injected = true
        await runtime.queue.requestCancel(target)
      }
    }

    const report = await runtime.runOnce()
    assert.equal(report.stopped, 'aborted', '取消在提交前被消费 ⇒ 本轮 aborted')
    const tasks = await runtime.queue.list()
    assert.ok(tasks.every((task) => task.state !== 'running'), `不得残留 running :: ${JSON.stringify(tasks)}`)
    assert.ok(tasks.every((task) => task.state !== 'succeeded'), '提交前取消不得把任务记成成功')
    assert.equal(tasks.find((task) => task.id === target)?.state, 'cancelled', '被取消的任务落 cancelled')

    const reopened = new PersistentTaskQueue({ dir: join(dir, 'v2') })
    const fromDisk = await reopened.list()
    assert.deepEqual(
      fromDisk.map((task) => [task.id, task.state]).sort(),
      tasks.map((task) => [task.id, task.state]).sort(),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
