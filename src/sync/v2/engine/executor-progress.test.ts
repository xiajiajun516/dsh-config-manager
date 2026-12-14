/**
 * D4 逐对象进度（`SectionProgressEvent`）与任务队列回写的四条例用 + 分区身份。
 *
 * 口径（用户已定，与交接文档冲突时以代码为准）：失败对象**计入** `done` 并先留一行 `✗`，
 * 之后本轮不再有事件；失败用**返回值**（`status: 'failed'` + `landedObjects`）表达，不抛错
 * （`54c54e54` / DD-03：抛错会让已落地对象失去基线推进资格）。即「第 2 个对象失败」的真实
 * 序列是 `done=1` 成功 → `done=2` 带 `✗`，**不是** `done=1,2,3`。
 *
 * 四条：
 * a) 第 2 个对象写失败：事件恰好 2 条，第 3 个对象零事件，返回 `status: 'failed'` 且保留已落地对象；
 * b) 全部成功：最后一条事件 `done === total`（进度条能到 100%）；
 * c) 日志超过 `TASK_LOG_MAX_LINES`：只留最新 100 行，最旧的被丢（走任务队列的截断）；
 * d) in-sync 跳过的对象也计入 `done`，否则「远端已全齐」时进度永远停在 0。
 *
 * 另钉一条契约：`progress.sectionId` 必须能从队列回读出来（分区身份不丢），这是界面画分区 badge 的前提。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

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
import type { SectionExecutionContext, SectionExecution, SyncRunInput, SyncRunResult } from '../coordinator/sync-group.ts'
import type { SectionPlanItem } from '../coordinator/types.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { PersistentTaskQueue, TASK_LOG_MAX_LINES } from '../state/task-queue.ts'
import { SyncTransportError } from '../../transport.ts'
import { createSectionExecutor } from './executor.ts'
import type { DetailedLister, LocalSectionSource, SectionProgressEvent } from './executor.ts'
import { runPending } from './runner.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

const ITEM: SectionPlanItem = { sectionId: 'settings', providerId: 'provider-p' }
const CONTEXT: SectionExecutionContext = { groupId: 'group-p', mode: 'independent', direction: 'push', trigger: 'manual' }

/** 一份合法清单：`read` 从给定文件表取字节（与清单 hash 同源，避免测出假绿）。 */
function localOf(files: Record<string, string>): LocalSectionSource {
  const objects: Record<string, ObjectEntry> = {}
  const bytes = new Map<string, Uint8Array>()
  for (const [filePath, text] of Object.entries(files)) {
    const body = enc(text)
    bytes.set(filePath, body)
    objects[filePath] = { path: filePath, hash: hashBytes(body), size: body.byteLength, kind: 'file' }
  }
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-p',
    createdAt: '2026-12-05T00:00:00.000Z',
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
        async read(objectPath: ObjectPath): Promise<Uint8Array> {
          const hit = bytes.get(objectPath)
          if (hit === undefined) throw new Error(`missing local object: ${objectPath}`)
          return hit
        },
      }
    },
  }
}

interface StubOptions {
  /** 远端初始对象（列出时不带 hash ⇒ 执行器读回自算，才能测出 in-sync）。 */
  readonly store?: Map<string, Uint8Array>
  /** 第 N 次 write 抛网络错（1 起）。 */
  readonly failWriteAt?: number
}

interface StubProvider extends SyncProvider, DetailedLister {
  readonly writeCalls: () => number
}

function stubProvider(options: StubOptions = {}): StubProvider {
  const store = options.store ?? new Map<string, Uint8Array>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  let writes = 0
  return {
    id: 'provider-p',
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
      const bytes = store.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      writes += 1
      if (options.failWriteAt === writes) {
        // 与 provider 真实形态一致：`http.ts` 把 socket 错误包成 kind:'network'。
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

/** 跑一轮执行并收集全部进度事件（抛错也收集：失败那一条事件必须在抛之前发出）。 */
async function collect(
  provider: SyncProvider,
  files: Record<string, string>,
): Promise<{ events: SectionProgressEvent[]; error: unknown; result: SectionExecution | undefined }> {
  const events: SectionProgressEvent[] = []
  const executor = createSectionExecutor({
    providers: [provider],
    local: localOf(files),
    onProgress: (event) => events.push(event),
  })
  try {
    const result = await executor.execute(ITEM, CONTEXT)
    return { events, error: undefined, result }
  } catch (error) {
    return { events, error, result: undefined }
  }
}

test('a) 第 2 个对象失败：done=1 成功 → done=2 带 ✗，返回 status=failed 且保留已落地对象，第 3 个对象零事件', async () => {
  const provider = stubProvider({ failWriteAt: 2 })
  const { events, error, result } = await collect(provider, {
    'settings/f1.json': '{"a":1}',
    'settings/f2.json': '{"b":2}',
    'settings/f3.json': '{"c":3}',
  })

  // 契约（54c54e54 / DD-03）：失败用**返回值**表达，不再抛。
  // 抛错会让「已落地对象」失去基线推进资格（BUG-10 形态），所以这里钉死返回值形状。
  assert.equal(error, undefined, '失败不得再抛错，否则已落地对象永远进不了基线')
  assert.ok(result !== undefined, 'execute() 必须返回结果对象')
  assert.ok(result.status === 'failed', '第 2 个对象写失败必须整轮判失败')
  assert.ok(result.error instanceof SyncTransportError, '底层错误必须原样带出，不得折成通用失败')
  assert.equal(result.error.kind, 'network', 'network 类错误不得被改写类别')

  // 原断言完全没有的一段：已落地对象必须留下来，失败对象不得被记成落地。
  assert.deepEqual(
    result.landedObjects?.map((record) => record.path),
    ['settings/f1.json'],
    '只有第 1 个对象算落地；失败对象记成落地会让基线推进到远端没有的对象',
  )
  assert.equal(result.landedObjects?.[0]?.action, 'pushed', '落地动作必须是 pushed')
  assert.equal(
    result.landedObjects?.[0]?.remoteHash,
    result.landedObjects?.[0]?.localHash,
    '双侧收敛后 localHash 必须等于 remoteHash，否则基线推进判据失效',
  )

  assert.equal(events.length, 2, `失败后不得再发事件，实际 ${events.length} 条`)

  const [first, second] = events
  assert.equal(first?.done, 1)
  assert.equal(first?.total, 3)
  assert.equal(first?.sectionId, 'settings', '每条事件都要带分区身份')
  assert.equal(first?.line, '\u2713 settings/f1.json', '成功行格式与 ui/import-log.ts 逐字一致')

  assert.equal(second?.done, 2, '失败对象也计入 done（它是「处理过」的）')
  assert.equal(second?.line, '\u2717 settings/f2.json \u2014 network', '先留 ✗ 行再抛，用户要看到卡在哪个对象')

  assert.equal(
    events.some((event) => event.line?.includes('f3.json') === true),
    false,
    '抛错之后第 3 个对象不得再产生事件（交接文档写的 done=1,2,3 与实现不符）',
  )
  assert.equal(provider.writeCalls(), 2, '只尝试过两次写入')
})

test('b) 全部成功：最后一条事件 done === total', async () => {
  const files = {
    'settings/a.json': '{"a":1}',
    'settings/b.json': '{"b":2}',
    'settings/c.json': '{"c":3}',
  }
  const { events, error, result } = await collect(stubProvider(), files)
  assert.equal(error, undefined, '全成功不该抛错')
  assert.equal(result?.status, 'succeeded', '全成功必须返回 succeeded')
  assert.equal(events.length, 3)
  const last = events[events.length - 1]
  assert.equal(last?.done, 3)
  assert.equal(last?.total, 3)
  assert.equal(last?.done, last?.total, '最后一条必须 done === total，否则进度条永远到不了 100%')
})

test('d) in-sync 跳过的对象也计入 done', async () => {
  const inSync = { 'settings/f1.json': '{"a":1}', 'settings/f2.json': '{"b":2}' }
  const store = new Map<string, Uint8Array>(Object.entries(inSync).map(([key, text]) => [key, enc(text)]))
  // 远端已齐的两个 + 本机多出的一个：`total` 仍是 3，两个跳过必须各 +1。
  const provider = stubProvider({ store })
  const { events, error, result } = await collect(provider, { ...inSync, 'settings/f3.json': '{"c":3}' })

  assert.equal(error, undefined)
  assert.equal(result?.status, 'succeeded')
  assert.equal(events.length, 3, '跳过与写入各发一条事件')
  const skipped = events.filter((event) => event.line?.startsWith('\u2013 ') === true)
  assert.equal(skipped.length, 2, '两个 in-sync 对象各留一行 – path')
  assert.deepEqual(
    skipped.map((event) => event.done),
    [1, 2],
    '跳过也推进 done（否则远端全齐时进度停在 0）',
  )
  assert.equal(events[2]?.done, 3)
  assert.equal(events[2]?.total, 3)
  assert.equal(provider.writeCalls(), 1, 'in-sync 的对象不得重复写')
})

test('c) 日志超过 TASK_LOG_MAX_LINES：只留最新 100 行，最旧的被丢', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-progress-'))
  try {
    const open = (): PersistentTaskQueue => new PersistentTaskQueue({ dir, now: () => Date.parse('2026-12-05T00:00:00.000Z') })
    const queue = open()
    const enqueued = await queue.enqueue({ kind: 'sync', groupId: 'g1', priority: 1, idempotencyKey: 'k-progress', payload: {} })
    const claimed = await queue.claim()
    assert.equal(claimed?.id, enqueued.id)

    // 按 runner 的真实形状分批报（每批 25 行），累计 125 行。
    for (let batch = 0; batch < 5; batch += 1) {
      const lines = Array.from({ length: 25 }, (_unused, index) => `l${batch * 25 + index + 1}`)
      await queue.reportProgress(enqueued.id, { progress: { done: batch + 1, total: 5, sectionId: 'settings' }, log: lines })
    }

    const after = await queue.get(enqueued.id)
    assert.equal(after?.log?.length, TASK_LOG_MAX_LINES, `日志只留 ${TASK_LOG_MAX_LINES} 行`)
    assert.equal(after?.log?.[0], 'l26', '丢的是最旧的 25 行')
    assert.equal(after?.log?.[TASK_LOG_MAX_LINES - 1], 'l125', '最新的行必须还在')
    assert.deepEqual(after?.progress, { done: 5, total: 5, sectionId: 'settings' }, '分区身份必须能回读')

    // 进度观测走账本（未到快照节流点），重开实例必须能从 journal 回放出来。
    const reopened = open()
    const replayed = await reopened.get(enqueued.id)
    assert.equal(replayed?.log?.length, TASK_LOG_MAX_LINES, '重放后日志窗口仍然只有 100 行')
    assert.deepEqual(replayed?.progress, { done: 5, total: 5, sectionId: 'settings' })

    // 终态任务不再接受进度：complete 之后的写入必须被静默忽略（不是抛错）。
    await queue.complete(enqueued.id)
    await queue.reportProgress(enqueued.id, { progress: { done: 99, total: 99 }, log: ['after-complete'] })
    const settled = await queue.get(enqueued.id)
    assert.deepEqual(settled?.progress, { done: 5, total: 5, sectionId: 'settings' }, '落终态后进度不得被改写')
    assert.equal(settled?.log?.includes('after-complete'), false, '落终态后不得再追加日志')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('e) runner 把事件里的 sectionId 一起写回任务进度（不拿 payload 的分区顶替）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-runner-progress-'))
  try {
    const queue = new PersistentTaskQueue({ dir, now: () => Date.parse('2026-12-05T00:00:00.000Z') })
    const enqueued = await queue.enqueue({
      kind: 'sync',
      groupId: 'g1',
      priority: 1,
      idempotencyKey: 'k-runner-progress',
      payload: { sectionId: 'settings', trigger: 'manual' },
    })

    let report: ((event: SectionProgressEvent) => void) | undefined
    const result: SyncRunResult = {
      groupId: 'g1',
      mode: 'independent',
      trigger: 'manual',
      direction: 'push',
      phase: 'completed',
      verdict: 'PASS',
      outcomes: [{ sectionId: 'skills', providerId: 'provider-p', status: 'succeeded' }],
      landed: [{ sectionId: 'skills', providerId: 'provider-p' }],
      notLanded: [],      baselineAdvance: [{ sectionId: 'skills', providerId: 'provider-p' }],
      baselineComplete: true,
      landedObjects: [],
      retries: [],
      diagnostics: [],
    }
    const engine = {
      async runSync(_request: SyncRunInput & { readonly groupId: string; readonly runKey: string }): Promise<SyncRunResult> {
        // 事件带的分区与 payload 的不同：写回必须取事件的值，才证明分区身份没在中途被丢掉。
        report?.({ sectionId: 'skills', done: 2, total: 5, line: '\u2713 x' })
        return result
      },
    }

    const runReport = await runPending(queue, engine, {
      maxTasks: 1,
      buildRequest: () => ({
        groupId: 'g1',
        runKey: enqueued.id,
        trigger: 'manual',
        direction: 'push',
        baseline: null,
        remote: { status: 'missing' },
        plan: [{ sectionId: 'settings', providerId: 'provider-p' }],
      }),
      attachProgress: (_task, callback) => {
        report = callback
        return () => {
          report = undefined
        }
      },
    })

    assert.equal(runReport.stopped, 'limit')
    assert.equal(runReport.succeeded, 1)
    const settled = await queue.get(enqueued.id)
    assert.deepEqual(settled?.progress, { done: 2, total: 5, sectionId: 'skills' }, 'sectionId 必须来自事件')
    assert.deepEqual(settled?.log, ['\u2713 x'], '日志行按原样写回')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('f) 小分区（<25 对象）首条立即刷盘、达到时间节流阈值再次刷盘，任务运行中即可读到中间进度', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-runner-throttle-'))
  try {
    const queue = new PersistentTaskQueue({ dir, now: () => Date.parse('2026-12-05T00:00:00.000Z') })
    const enqueued = await queue.enqueue({
      kind: 'sync',
      groupId: 'g1',
      priority: 1,
      idempotencyKey: 'k-runner-throttle',
      payload: { sectionId: 'settings', trigger: 'manual' },
    })

    let report: ((event: SectionProgressEvent) => void) | undefined
    let nowMs = 10_000
    const midSnapshots: Array<number | undefined> = []
    const result: SyncRunResult = {
      groupId: 'g1',
      mode: 'independent',
      trigger: 'manual',
      direction: 'push',
      phase: 'completed',
      verdict: 'PASS',
      outcomes: [{ sectionId: 'settings', providerId: 'provider-p', status: 'succeeded' }],
      landed: [{ sectionId: 'settings', providerId: 'provider-p' }],
      notLanded: [],
      baselineAdvance: [{ sectionId: 'settings', providerId: 'provider-p' }],
      baselineComplete: true,
      landedObjects: [],
      retries: [],
      diagnostics: [],
    }
    const engine = {
      async runSync(): Promise<SyncRunResult> {
        // 第 1 条：首次事件立即刷盘（即使只有 1 条 < 25）
        report?.({ sectionId: 'settings', done: 1, total: 3, line: '\u2713 a' })
        await new Promise((resolve) => setTimeout(resolve, 20))
        midSnapshots.push((await queue.get(enqueued.id))?.progress?.done)
        // 第 2 条：未达 400 ms 节流点，不刷盘
        nowMs += 100
        report?.({ sectionId: 'settings', done: 2, total: 3, line: '\u2713 b' })
        await new Promise((resolve) => setTimeout(resolve, 20))
        midSnapshots.push((await queue.get(enqueued.id))?.progress?.done)
        // 第 3 条：跨过 400 ms 节流点，再次刷盘
        nowMs += 350
        report?.({ sectionId: 'settings', done: 3, total: 3, line: '\u2713 c' })
        await new Promise((resolve) => setTimeout(resolve, 20))
        midSnapshots.push((await queue.get(enqueued.id))?.progress?.done)
        return result
      },
    }

    await runPending(queue, engine, {
      maxTasks: 1,
      progressFlushIntervalMs: 400,
      now: () => nowMs,
      buildRequest: () => ({
        groupId: 'g1',
        runKey: enqueued.id,
        trigger: 'manual',
        direction: 'push',
        baseline: null,
        remote: { status: 'missing' },
        plan: [{ sectionId: 'settings', providerId: 'provider-p' }],
      }),
      attachProgress: (_task, callback) => {
        report = callback
        return () => {
          report = undefined
        }
      },
    })

    assert.deepEqual(midSnapshots, [1, 1, 3], '首条立即刷盘、节流窗口内合并、跨窗口后再次刷盘')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('g) reportProgress 支持写入 phase（verifying / committing）并经 journal 回放，终态后忽略', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-phase-progress-'))
  try {
    const open = (): PersistentTaskQueue => new PersistentTaskQueue({ dir, now: () => Date.parse('2026-12-14T00:00:00.000Z') })
    const queue = open()
    const enqueued = await queue.enqueue({ kind: 'sync', groupId: 'g1', priority: 1, idempotencyKey: 'k-phase', payload: {} })
    await queue.claim()

    await queue.reportProgress(enqueued.id, { progress: { done: 2074, total: 2074, sectionId: 'sessions' }, phase: 'verifying' })
    assert.equal((await queue.get(enqueued.id))?.phase, 'verifying')

    await queue.reportProgress(enqueued.id, { phase: 'committing' })
    assert.equal((await queue.get(enqueued.id))?.phase, 'committing')
    assert.deepEqual((await queue.get(enqueued.id))?.progress, { done: 2074, total: 2074, sectionId: 'sessions' }, '仅更新 phase 时保留原 progress')

    const replayed = await open().get(enqueued.id)
    assert.equal(replayed?.phase, 'committing', 'journal 回放后 phase 必须保留')

    await queue.complete(enqueued.id)
    await queue.reportProgress(enqueued.id, { phase: 'verifying' })
    assert.equal((await queue.get(enqueued.id))?.phase, 'committing', '终态后不再接受 phase 变更')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('h) 高频进度事件单飞合并：2074 条事件只触发有界次数的 reportProgress 且不漏最终进度', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-runner-coalesce-'))
  try {
    const queue = new PersistentTaskQueue({ dir, now: () => Date.parse('2026-12-14T00:00:00.000Z') })
    const enqueued = await queue.enqueue({
      kind: 'sync',
      groupId: 'g1',
      priority: 1,
      idempotencyKey: 'k-runner-coalesce',
      payload: { sectionId: 'skills', trigger: 'manual' },
    })

    const calls: Array<{ readonly progress?: { done: number; total: number; sectionId?: string }; readonly log?: readonly string[] }> = []
    const wrappedQueue = Object.create(queue) as PersistentTaskQueue
    wrappedQueue.reportProgress = async (id, patch) => {
      calls.push({
        ...(patch.progress === undefined ? {} : { progress: patch.progress }),
        ...(patch.log === undefined ? {} : { log: [...patch.log] }),
      })
      await new Promise((resolve) => setTimeout(resolve, 10))
      await queue.reportProgress(id, patch)
    }

    let report: ((event: SectionProgressEvent) => void) | undefined
    const total = 2074
    const result: SyncRunResult = {
      groupId: 'g1',
      mode: 'independent',
      trigger: 'manual',
      direction: 'pull',
      phase: 'completed',
      verdict: 'PASS',
      outcomes: [{ sectionId: 'skills', providerId: 'provider-p', status: 'succeeded' }],
      landed: [{ sectionId: 'skills', providerId: 'provider-p' }],
      notLanded: [],
      baselineAdvance: [{ sectionId: 'skills', providerId: 'provider-p' }],
      baselineComplete: true,
      landedObjects: [],
      retries: [],
      diagnostics: [],
    }
    const engine = {
      async runSync(): Promise<SyncRunResult> {
        for (let i = 1; i <= 1000; i += 1) {
          report?.({ sectionId: 'skills', done: i, total, line: `\u2013 skills/item-${i}` })
        }
        await new Promise((resolve) => setTimeout(resolve, 15))
        for (let i = 1001; i <= total; i += 1) {
          report?.({ sectionId: 'skills', done: i, total, line: `\u2013 skills/item-${i}` })
        }
        return result
      },
    }

    const runReport = await runPending(wrappedQueue, engine, {
      maxTasks: 1,
      buildRequest: () => ({
        groupId: 'g1',
        runKey: enqueued.id,
        trigger: 'manual',
        direction: 'pull',
        baseline: null,
        remote: { status: 'missing' },
        plan: [{ sectionId: 'skills', providerId: 'provider-p' }],
      }),
      attachProgress: (_task, callback) => {
        report = callback
        return () => {
          report = undefined
        }
      },
    })

    assert.equal(runReport.succeeded, 1)
    assert.ok(calls.length >= 2 && calls.length <= 6, `2074 条并发事件应被单飞合并为少数几次落盘，实际 ${calls.length} 次`)
    for (const call of calls) {
      assert.ok(
        call.progress !== undefined || (call.log !== undefined && call.log.length > 0),
        '禁止出现无新进度且无新日志的空刷盘',
      )
    }
    const settled = await queue.get(enqueued.id)
    assert.deepEqual(settled?.progress, { done: total, total, sectionId: 'skills' })
    assert.equal(settled?.log?.at(-1), `\u2013 skills/item-${total}`)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('i) 在飞 reportProgress 瞬时失败不打断任务完成，且收尾 drainFlush 会把最终进度补齐', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-runner-flush-err-'))
  try {
    const queue = new PersistentTaskQueue({ dir, now: () => Date.parse('2026-12-14T00:00:00.000Z') })
    const enqueued = await queue.enqueue({
      kind: 'sync',
      groupId: 'g1',
      priority: 1,
      idempotencyKey: 'k-runner-flush-err',
      payload: { sectionId: 'skills', trigger: 'manual' },
    })

    let attempt = 0
    const wrappedQueue = Object.create(queue) as PersistentTaskQueue
    wrappedQueue.reportProgress = async (id, patch) => {
      attempt += 1
      if (attempt === 1) throw new Error('simulated transient lock rejection')
      await queue.reportProgress(id, patch)
    }

    let report: ((event: SectionProgressEvent) => void) | undefined
    const result: SyncRunResult = {
      groupId: 'g1',
      mode: 'independent',
      trigger: 'manual',
      direction: 'push',
      phase: 'completed',
      verdict: 'PASS',
      outcomes: [{ sectionId: 'skills', providerId: 'provider-p', status: 'succeeded' }],
      landed: [{ sectionId: 'skills', providerId: 'provider-p' }],
      notLanded: [],
      baselineAdvance: [{ sectionId: 'skills', providerId: 'provider-p' }],
      baselineComplete: true,
      landedObjects: [],
      retries: [],
      diagnostics: [],
    }
    const engine = {
      async runSync(): Promise<SyncRunResult> {
        for (let i = 1; i <= 30; i += 1) {
          report?.({ sectionId: 'skills', done: i, total: 30, line: `\u2713 s-${i}` })
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
        return result
      },
    }

    const runReport = await runPending(wrappedQueue, engine, {
      maxTasks: 1,
      buildRequest: () => ({
        groupId: 'g1',
        runKey: enqueued.id,
        trigger: 'manual',
        direction: 'push',
        baseline: null,
        remote: { status: 'missing' },
        plan: [{ sectionId: 'skills', providerId: 'provider-p' }],
      }),
      attachProgress: (_task, callback) => {
        report = callback
        return () => {
          report = undefined
        }
      },
    })

    assert.equal(runReport.succeeded, 1)
    assert.ok(attempt >= 2, '首刷失败后收尾应补刷成功')
    const settled = await queue.get(enqueued.id)
    assert.deepEqual(settled?.progress, { done: 30, total: 30, sectionId: 'skills' })
    assert.equal(settled?.log?.at(-1), '\u2713 s-30')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
