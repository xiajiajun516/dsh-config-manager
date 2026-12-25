/**
 * WS-G：Sync 2.0 数据面 7 条端点的**真实 handler** 单测。
 *
 * 三条硬要求（缺一条就该变红）：
 *  ① 引擎未就绪时必须是 `available: false` + 原因码，**不得**出现空数组 / 0 / 0% 冒充数据；
 *  ② 状态类端点必须真的读盘（`tasks.json` 的字节数与 mtime 来自真实文件，不是常量）；
 *  ③ 引擎接上（端口形状完整）时，7 条端点都要走通 available 分支并吐投影后的结构。
 *
 * 与生产同一份产物：只经 kit 的 `endpoint()` 包装（围栏 / 方法判定 / 顶层异常出口都照旧），
 * 请求与响应是同目录既有先例（`sync.test.ts`、`tests/route/sync-download-route.test.ts`）的轻量替身。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createInMemoryGitHub, memProviderFactory } from '../../tests/helpers/in-memory-git.ts'
const memGit = createInMemoryGitHub()
const memFactory = memProviderFactory(memGit)
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import {
  SYNC_V2_ROUTE_PATHS,
  reasonFromError,
  resolveSyncV2Engine,
  resolveSyncV2RunHost,
  syncV2Routes,
} from './sync-v2.ts'
import { routeSpecOf } from './kit.ts'
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import { SyncV2NotFoundError } from '../ui/sync-v2/availability.ts'
import { SYNC_V2_DIFF_CLASSES } from '../sync/v2/view-types.ts'
import type { SyncV2EnginePort } from './sync-v2.ts'
import type { SyncTask } from '../sync/v2/contracts.ts'
import { createSyncV2Engine } from '../sync/v2/engine/port.ts'
import { createSyncV2DiffSource } from '../sync/v2/engine/diff-source.ts'
import { RunRegistry, trackOperation } from '../core/run-registry.ts'
import { createSyncV2ConflictStore } from '../sync/v2/state/conflict-store.ts'
import { createSyncV2Ledger } from '../sync/v2/state/ledger.ts'
import { SyncTransportError } from '../sync/transport.ts'
import { writeSyncConfig } from '../sync/sync-config.ts'
import { currentSyncChannel } from '../sync/sync-config.ts'
import { createBaselineStore } from '../sync/v2/engine/baseline-store.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../sync/v2/contracts.ts'
import type { RemoteObjectRef, SyncProvider } from '../sync/v2/contracts.ts'
import type { ProviderSpec } from '../sync/v2/providers/provider-factory.ts'

/* ------------------------------------------------------------------ 工具 */

interface GateCall {
  op: string
  journaled: boolean | undefined
}

interface Harness {
  syncDir: string
  gates: GateCall[]
  env: RoutesEnv
  cleanup: () => Promise<void>
}

/** env 替身：`withMutationGate` 与生产同形（返回 handler，由调用方以 (req,res) 调用并记一笔）。 */
async function makeHarness(engine?: SyncV2EnginePort, run?: unknown, opts: { gateBlocked?: boolean; runs?: RunRegistry } = {}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-sync-v2-'))
  const syncDir = join(root, 'sync')
  await mkdir(syncDir, { recursive: true })
  const gates: GateCall[] = []
  const env = {
    syncDir,
    msg: (key: string) => key,
    withMutationGate: (op: string, handler: unknown, options?: { journaled?: boolean }) => {
      gates.push({ op, journaled: options?.journaled })
      // gateBlocked：模拟生产里的非阻塞锁 —— 另一轮正持着 GLOBAL 环境锁时门立刻拒绝（423）。
      if (opts.gateBlocked === true) {
        return async () => { throw new Error('mutation-locked') }
      }
      return handler
    },
    ...(engine === undefined ? {} : { syncV2Engine: engine }),
    ...(run === undefined ? {} : { syncV2Run: run }),
    ...(opts.runs === undefined ? {} : { runs: opts.runs }),
  }
  return { syncDir, gates, env: env as never, cleanup: () => rm(root, { recursive: true, force: true }) }
}

function routeByPath(routes: WebRoute[], path: string): WebRoute {
  const found = routes.find((route) => routeSpecOf(route)?.path === path)
  assert.ok(found !== undefined, '路由缺失: ' + path)
  return found
}

function fakeRequest(options: { method?: string; body?: string; url?: string } = {}): IncomingMessage {
  const req = {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (options.body !== undefined) yield Buffer.from(options.body, 'utf8')
    },
  }
  return req as unknown as IncomingMessage
}

interface CapturedResponse {
  res: ServerResponse
  status: () => number
  json: () => Record<string, unknown>
  raw: () => string
}

function fakeResponse(): CapturedResponse {
  const state = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status
      this.headersSent = true
      return this
    },
    end(payload?: string) {
      state.body = payload ?? ''
      return this
    },
  }
  return {
    res: res as unknown as ServerResponse,
    status: () => state.status,
    json: () => JSON.parse(state.body) as Record<string, unknown>,
    raw: () => state.body,
  }
}

/** 一次调用：返回状态码 + 已解析响应体。 */
async function call(route: WebRoute, request: IncomingMessage): Promise<{ status: number; body: Record<string, unknown>; raw: string }> {
  const captured = fakeResponse()
  await route.handler(request, captured.res)
  return { status: captured.status(), body: captured.json(), raw: captured.raw() }
}

function task(overrides: Partial<SyncTask> = {}): SyncTask {
  return {
    id: 't-1',
    kind: 'sync',
    groupId: 'g-1',
    priority: 0,
    idempotencyKey: 'key-1',
    state: 'queued',
    attempts: 0,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    // payload 是 `unknown`（可能含大对象/二进制）—— 投影必须把它挡在响应之外
    payload: { huge: 'x'.repeat(128) },
    ...overrides,
  }
}

/** 形状完整的端口替身（每个方法都可单独覆盖）。 */
function fakeEngine(overrides: Partial<SyncV2EnginePort> = {}): SyncV2EnginePort {
  const base: SyncV2EnginePort = {
    listTasks: async () => [],
    getTask: async (id: string) => {
      throw new SyncV2NotFoundError('task-not-found: ' + id)
    },
    cancelTask: async () => undefined,
    setPaused: async () => undefined,
    dashboardCounts: async () => ({ localOnly: 0, remoteOnly: 0, conflicts: 0, failedTasks: 0, activeDevices: 0 }),
    previewDiff: async () => [],
    listDevices: async () => [],
    conflictTriple: async (path: string) => {
      throw new SyncV2NotFoundError('no-conflict: ' + path)
    },
    restoreVersion: async (path: string, hash: string) => ({ path, hash, action: 'restored', safetyCopy: null }),
    planUndo: async (txId: string) => ({ txId, restores: [], deletions: [], skipped: [] }),
  }
  return { ...base, ...overrides }
}

const PATH_TASKS = '/api/dsh-config-manager/sync/v2/tasks'
const PATH_DASHBOARD = '/api/dsh-config-manager/sync/v2/dashboard'
const PATH_DIFF = '/api/dsh-config-manager/sync/v2/diff'
const PATH_DEVICES = '/api/dsh-config-manager/sync/v2/devices'
const PATH_RESTORE = '/api/dsh-config-manager/sync/v2/restore'
const PATH_CONFLICT = '/api/dsh-config-manager/sync/v2/conflict'
const PATH_UNDO = '/api/dsh-config-manager/sync/v2/undo'
const PATH_RUN = '/api/dsh-config-manager/sync/v2/run'
const PATH_SNAPSHOT_OBJECTS = '/api/dsh-config-manager/sync/v2/snapshot-objects'
const PATH_VERSIONS = '/api/dsh-config-manager/sync/v2/versions'
const PATH_LEDGER = '/api/dsh-config-manager/sync/v2/ledger'
const PATH_NAMESPACE = '/api/dsh-config-manager/sync/v2/namespace'

const HASH = 'sha256:' + 'a'.repeat(64)

/* ------------------------------------------------------------ 声明与端口 */

test('14 条 exact 路由的 path/methods 与 SYNC_V2_ROUTE_PATHS 逐条对位', () => {
  const routes = syncV2Routes({} as never)
  assert.equal(routes.length, 14)
  assert.deepEqual(routes.map((route) => routeSpecOf(route)?.path), [...SYNC_V2_ROUTE_PATHS])
  for (const route of routes) {
    const spec = routeSpecOf(route)
    assert.ok(spec !== undefined, '必须经 kit 的 endpoint() 声明')
    assert.equal(spec.kind, 'exact')
  }
  for (const path of [PATH_TASKS, PATH_LEDGER, PATH_NAMESPACE, '/api/dsh-config-manager/sync/v2/restore-copies']) {
    assert.deepEqual(routeSpecOf(routeByPath(routes, path))?.methods, ['GET', 'POST'])
  }
  for (const path of [PATH_DASHBOARD, PATH_DEVICES, PATH_SNAPSHOT_OBJECTS, PATH_VERSIONS]) {
    assert.deepEqual(routeSpecOf(routeByPath(routes, path))?.methods, ['GET'])
  }
  for (const path of [PATH_DIFF, PATH_RESTORE, PATH_CONFLICT, PATH_UNDO, PATH_RUN]) {
    assert.deepEqual(routeSpecOf(routeByPath(routes, path))?.methods, ['POST'])
  }
})

test('resolveSyncV2Engine：本构建恒 undefined；形状不全的端口一律当未接线', () => {
  assert.equal(resolveSyncV2Engine({} as never), undefined)
  // 半个端口比没有端口更危险（读数会被当成真的）→ 缺一个方法即整体不认
  const partial = { listTasks: async () => [] } as unknown as SyncV2EnginePort
  assert.equal(resolveSyncV2Engine({ syncV2Engine: partial } as never), undefined)
  const full = fakeEngine()
  assert.equal(resolveSyncV2Engine({ syncV2Engine: full } as never), full)
})

test('reasonFromError：超时消息 → timeout（可重试）；其余 errno/异常 → state-unreadable', () => {
  assert.equal(reasonFromError(new Error('sync-v2-state-probe-timeout')), 'timeout')
  assert.equal(reasonFromError(new Error('sync-v2-data-read-timeout')), 'timeout')
  assert.equal(reasonFromError(new Error('sync-v2-provider-read-timeout')), 'timeout')
  const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
  assert.equal(reasonFromError(denied), 'state-unreadable')
  assert.equal(reasonFromError('not-an-error'), 'state-unreadable')
})

/* ---------------------------------------------------- 1. 任务：unavailable */

test('GET /tasks（引擎未就绪）：501 + engine-not-implemented，且真的探到了盘面', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 501)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'engine-not-implemented')
    // 「没有」不得写成空数组：响应体里连 data 字段都不该有
    assert.equal('data' in answer.body, false)
    const state = answer.body['state'] as { stateDir: string; tasks: { present: boolean }; journal: { present: boolean } }
    assert.equal(state.stateDir, join(harness.syncDir, 'v2'))
    assert.equal(state.tasks.present, false)
    assert.equal(state.journal.present, false)
  } finally {
    await harness.cleanup()
  }
})

test('GET /tasks：状态文件存在时字节数与 mtime 来自真实文件（真读，不是常量）', async () => {
  const harness = await makeHarness()
  try {
    const stateDir = join(harness.syncDir, 'v2')
    await mkdir(stateDir, { recursive: true })
    const tasksPayload = '{"schema":"dsh-sync-tasks","tasks":[]}'
    await writeFile(join(stateDir, 'tasks.json'), tasksPayload, 'utf8')
    await writeFile(join(stateDir, 'tasks.journal.jsonl'), '{"seq":1}\n{"seq":2}\n', 'utf8')

    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 501)
    const state = answer.body['state'] as {
      tasks: { present: boolean; bytes: number | null; mtimeMs: number | null }
      journal: { present: boolean; bytes: number | null }
    }
    assert.equal(state.tasks.present, true)
    assert.equal(state.tasks.bytes, Buffer.byteLength(tasksPayload, 'utf8'))
    assert.equal(typeof state.tasks.mtimeMs, 'number')
    assert.equal(state.journal.present, true)
    assert.equal(state.journal.bytes, Buffer.byteLength('{"seq":1}\n{"seq":2}\n', 'utf8'))
  } finally {
    await harness.cleanup()
  }
})

/* ------------------------------------------------------ 1. 任务：available */

test('GET /tasks（引擎就绪）：投影行、payload 不外传、partially_completed 单列', async () => {
  const engine = fakeEngine({
    listTasks: async () => [
      task({ id: 't-old', createdAt: '2026-12-01T00:00:00.000Z', state: 'failed', attempts: 3, nextAttemptAt: '2026-12-02T12:00:00.000Z', error: { kind: 'transport', message: 'timeout', retryable: true } }),
      task({ id: 't-new', createdAt: '2026-12-02T00:00:00.000Z', state: 'running', phase: 'merging', progress: { done: 3, total: 4 } }),
      task({ id: 't-partial', createdAt: '2026-12-02T00:00:00.000Z', state: 'succeeded', phase: 'partially_completed', progress: { done: 2, total: 5 } }),
    ],
  })
  const harness = await makeHarness(engine)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 200)
    assert.equal(answer.body['available'], true)
    const rows = answer.body['data'] as Array<Record<string, unknown>>
    assert.deepEqual(rows.map((row) => row['id']), ['t-new', 't-partial', 't-old'])
    assert.equal(answer.raw.includes('huge'), false, 'payload 绝不出口')

    const partial = rows.find((row) => row['id'] === 't-partial')
    assert.ok(partial !== undefined)
    assert.equal(partial['partial'], true, 'R-08：partially_completed 单独成档')
    assert.equal(partial['terminal'], true)
    assert.deepEqual(partial['progress'], { done: 2, total: 5, ratio: 0.4 })

    const running = rows.find((row) => row['id'] === 't-new')
    assert.equal(running?.['canCancel'], true)
    assert.equal(running?.['partial'], false)

    const failed = rows.find((row) => row['id'] === 't-old')
    assert.equal(failed?.['nextAttemptAt'], '2026-12-02T12:00:00.000Z')
    assert.equal(failed?.['canCancel'], false, '终态不再可取消')
    assert.deepEqual(failed?.['error'], { kind: 'transport', message: 'timeout', retryable: true })
  } finally {
    await harness.cleanup()
  }
})

test('GET /tasks?id=：端口说没有 → 404 not-found（不是空对象）', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest({ url: '/?id=t-missing' }))
    assert.equal(answer.status, 404)
    assert.equal(answer.body['reason'], 'not-found')
    assert.equal('data' in answer.body, false)
  } finally {
    await harness.cleanup()
  }
})

test('GET /tasks?state=：未知状态 400 invalid-request', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest({ url: '/?state=bogus' }))
    assert.equal(answer.status, 400)
    assert.equal(answer.body['reason'], 'invalid-request')
    assert.equal(answer.body['detail'], 'unknown task state: bogus')
  } finally {
    await harness.cleanup()
  }
})

/* ------------------------------------------------------- 1. 任务：控制动作 */

test('POST /tasks：非法 action 400，且控制动作不过写入门（不占锁、不写审计条目）', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'explode', id: 't-1' }) }))
    assert.equal(answer.status, 400)
    assert.equal(answer.body['reason'], 'invalid-request')
    assert.deepEqual(harness.gates, [])
  } finally {
    await harness.cleanup()
  }
})

test('POST /tasks：cancel 落端口；没有引擎时 501，两种情况都不过写入门', async () => {
  const cancelled: string[] = []
  const withEngine = await makeHarness(fakeEngine({ cancelTask: async (id: string) => { cancelled.push(id) } }))
  try {
    const route = routeByPath(syncV2Routes(withEngine.env), PATH_TASKS)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'cancel', id: 't-9' }) }))
    assert.equal(answer.status, 200)
    assert.deepEqual(answer.body['data'], { id: 't-9', action: 'cancel' })
    assert.deepEqual(cancelled, ['t-9'])
    assert.deepEqual(withEngine.gates, [], '取消不写门（run 持锁期间也要能取消）')
  } finally {
    await withEngine.cleanup()
  }

  const withoutEngine = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(withoutEngine.env), PATH_TASKS)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'pause', id: 't-9' }) }))
    assert.equal(answer.status, 501)
    assert.deepEqual(withoutEngine.gates, [], '无引擎也不需要门')
  } finally {
    await withoutEngine.cleanup()
  }
})

/**
 * 回归（2026-12-12 用户实测「点取消没反应」）：
 * `/sync/v2/run` 在整个一轮期间持有 GLOBAL 环境锁，而写门取锁是**非阻塞**的 ——
 * 取消一旦过门就必然 423，「取消」被它自己要取消的那一轮挡死。
 */
test('POST /tasks：写门被占（423 场景）时取消仍然成功，且走精准 requestCancel 不无条件 abort 整轮', async () => {
  const cancelled: string[] = []
  const requested: string[] = []
  let aborted = false
  const run = {
    enqueue: async () => [],
    runOnce: async () => ({ kind: 'busy' as const }),
    requestCancel: async (id: string) => {
      requested.push(id)
      return { kind: 'abort-signalled' as const, taskId: id }
    },
    abort: () => { aborted = true },
    isRunning: () => true,
  }
  const harness = await makeHarness(fakeEngine({ cancelTask: async (id: string) => { cancelled.push(id) } }), run, { gateBlocked: true })
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'cancel', id: 't-7' }) }))
    assert.equal(answer.status, 200, '门被占不该把取消挡回去')
    assert.deepEqual(requested, ['t-7'], '取消必须交给协调器的精准 requestCancel')
    assert.deepEqual(cancelled, [], '有协调器时不得回退到无区别的 engine.cancelTask')
    assert.equal(aborted, false, '取消不得无条件 abort 整轮')
    const data = answer.body['data'] as { decision?: { kind?: string }; action?: string }
    assert.equal(data.action, 'cancel')
    assert.equal(data.decision?.kind, 'abort-signalled')
    assert.deepEqual(harness.gates, [])
  } finally {
    await harness.cleanup()
  }
})

test('POST /tasks（T4B）：协调器 requestCancel not-found → 404 且不 abort/不落 engine；决策字段兼容透出', async () => {
  const cancelled: string[] = []
  let aborted = false
  const requested: string[] = []
  const run = {
    enqueue: async () => [],
    runOnce: async () => ({ kind: 'busy' as const }),
    requestCancel: async (id: string) => {
      requested.push(id)
      return id === 'missing' ? { kind: 'not-found' as const, taskId: id } : { kind: 'abort-signalled' as const, taskId: id }
    },
    abort: () => { aborted = true },
  }
  const harness = await makeHarness(fakeEngine({ cancelTask: async (id) => { cancelled.push(id) } }), run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const missing = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'cancel', id: 'missing' }) }))
    assert.equal(missing.status, 404)
    assert.equal(missing.body['reason'], 'not-found')
    assert.equal(aborted, false, 'not-found 不得 abort 当前轮')
    assert.equal(cancelled.length, 0)

    const hit = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'cancel', id: 't-3' }) }))
    assert.equal(hit.status, 200)
    assert.deepEqual(requested, ['missing', 't-3'])
    assert.deepEqual({ ...(hit.body['data'] as Record<string, unknown>) }, {
      id: 't-3',
      action: 'cancel',
      decision: { kind: 'abort-signalled', taskId: 't-3' },
    })
    assert.equal(aborted, false)
    assert.deepEqual(harness.gates, [])
  } finally {
    await harness.cleanup()
  }
})

test('POST /tasks（T4B）：协调器 setPaused 非 queued → 409 task-state；queued 成功返回 ok', async () => {
  let enginePausedCalls = 0
  const run = {
    enqueue: async () => [],
    runOnce: async () => ({ kind: 'busy' as const }),
    setPaused: async (id: string, paused: boolean) => id === 't-running'
      ? { kind: 'invalid-state' as const, taskId: id, state: 'running' as const }
      : { kind: 'ok' as const, taskId: id, state: 'queued' as const, paused },
  }
  const harness = await makeHarness(fakeEngine({ setPaused: async () => { enginePausedCalls += 1 } }), run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const invalid = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'pause', id: 't-running' }) }))
    assert.equal(invalid.status, 409)
    assert.equal(invalid.body['reason'], 'invalid-request')
    assert.equal(invalid.body['detail'], 'task-state')
    const ok = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'pause', id: 't-queued' }) }))
    assert.equal(ok.status, 200)
    assert.deepEqual((ok.body['data'] as Record<string, unknown>)['control'], {
      kind: 'ok',
      taskId: 't-queued',
      state: 'queued',
      paused: true,
    })
    assert.equal(enginePausedCalls, 0, '有协调器时不得回退 engine.setPaused')
  } finally {
    await harness.cleanup()
  }
})

/* --------------------------------------------------------- 2. Dashboard */

test('GET /dashboard（引擎未就绪）：501，且不带半张表', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DASHBOARD)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 501)
    assert.equal(answer.body['reason'], 'engine-not-implemented')
    assert.equal('data' in answer.body, false)
  } finally {
    await harness.cleanup()
  }
})

test('GET /dashboard（引擎就绪）：attention = 冲突 + 失败，busy 由五项相加判定', async () => {
  const harness = await makeHarness(fakeEngine({
    dashboardCounts: async () => ({ localOnly: 4, remoteOnly: 0, conflicts: 2, failedTasks: 1, activeDevices: 3 }),
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DASHBOARD)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 200)
    assert.deepEqual(answer.body['data'], {
      localOnly: 4, remoteOnly: 0, conflicts: 2, failedTasks: 1, activeDevices: 3, attention: 3, busy: true,
    })
  } finally {
    await harness.cleanup()
  }
})

test('GET /dashboard：引擎抛错 → 503 state-unreadable（绝不降级成 0）', async () => {
  const harness = await makeHarness(fakeEngine({
    dashboardCounts: async () => { throw new Error('sqlite: disk I/O error') },
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DASHBOARD)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 503)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.equal(answer.body['detail'], 'sqlite: disk I/O error')
    assert.equal('data' in answer.body, false)
  } finally {
    await harness.cleanup()
  }
})

/* ---------------------------------------------------------------- 3. 差异 */

test('POST /diff：未就绪 501；就绪时六类计数恒在', async () => {
  const offline = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(offline.env), PATH_DIFF)
    const answer = await call(route, fakeRequest({ method: 'POST', body: '{}' }))
    assert.equal(answer.status, 501)
    assert.equal(answer.body['reason'], 'engine-not-implemented')
  } finally {
    await offline.cleanup()
  }

  const online = await makeHarness(fakeEngine({
    previewDiff: async () => [
      { path: 'b.json', class: 'conflict' },
      { path: 'a.json', class: 'local-only' },
    ],
  }))
  try {
    const route = routeByPath(syncV2Routes(online.env), PATH_DIFF)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ groupId: 'g-1' }) }))
    assert.equal(answer.status, 200)
    const data = answer.body['data'] as { total: number; byClass: Record<string, number>; entries: unknown[] }
    assert.equal(data.total, 2)
    assert.deepEqual(data.byClass, { 'local-only': 1, 'remote-only': 0, both: 0, new: 0, conflict: 1, unknown: 0 })
    // 六键恒出现是语义，不是「缺键当 0」：键集必须与唯一权威 SYNC_V2_DIFF_CLASSES 逐个对上，
    // 少一个键即失败（`unknown` 缺了就是「不知道」被抹成不存在 —— 那是撒谎，不是默认值）。
    assert.deepEqual(Object.keys(data.byClass).sort(), [...SYNC_V2_DIFF_CLASSES].sort())
    assert.deepEqual((data.entries as Array<{ path: string }>).map((entry) => entry.path), ['a.json', 'b.json'])
  } finally {
    await online.cleanup()
  }

  // `unknown` 单列成桶：既不被 `conflicts` 吞掉，也不消失（R-04：「不知道」≠「有冲突」≠「无差异」）。
  const withUnknown = await makeHarness(fakeEngine({
    previewDiff: async () => [
      { path: 'c.json', class: 'unknown' },
      { path: 'd.json', class: 'conflict' },
    ],
  }))
  try {
    const route = routeByPath(syncV2Routes(withUnknown.env), PATH_DIFF)
    const answer = await call(route, fakeRequest({ method: 'POST', body: '{}' }))
    assert.equal(answer.status, 200)
    const data = answer.body['data'] as { total: number; byClass: Record<string, number> }
    assert.equal(data.total, 2)
    assert.equal(data.byClass['unknown'], 1)
    assert.equal(data.byClass['conflict'], 1)
    assert.equal(data.byClass['local-only'], 0)
    assert.equal(data.byClass['remote-only'], 0)
  } finally {
    await withUnknown.cleanup()
  }
})

test('POST /diff：preferCache 命中缓存不调引擎且带 cacheAgeMs；fresh 结果写缓存并按指纹失效', async () => {
  let calls = 0
  const harness = await makeHarness(fakeEngine({
    previewDiff: async () => {
      calls += 1
      return [{ path: 'a.json', class: 'local-only' }]
    },
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DIFF)
    const fresh = await call(route, fakeRequest({ method: 'POST', body: '{}' }))
    assert.equal(fresh.status, 200)
    assert.equal(calls, 1)
    const freshData = fresh.body['data'] as { cacheAgeMs?: number }
    assert.equal(freshData.cacheAgeMs, undefined, 'fresh 结果不带缓存年龄')

    const cached = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ preferCache: true }) }))
    assert.equal(cached.status, 200)
    assert.equal(calls, 1, '缓存命中必须不调引擎（否则还是慢路径）')
    const cachedData = cached.body['data'] as { cacheAgeMs?: number; entries: Array<{ path: string }> }
    assert.equal(typeof cachedData.cacheAgeMs, 'number')
    assert.deepEqual(cachedData.entries.map((entry) => entry.path), ['a.json'])

    // 分区选择变化 ⇒ 指纹不符 ⇒ 不能拿旧快照，走 fresh 并重写缓存。
    await writeFile(join(harness.syncDir, 'sync-selection.json'), '{"schemaVersion":2,"channels":{}}', 'utf8')
    const changed = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ preferCache: true }) }))
    assert.equal(changed.status, 200)
    assert.equal(calls, 2)
    assert.equal((changed.body['data'] as { cacheAgeMs?: number }).cacheAgeMs, undefined)

    const invalid = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ preferCache: 'yes' }) }))
    assert.equal(invalid.status, 400)
    assert.equal(invalid.body['reason'], 'invalid-request')
  } finally {
    await harness.cleanup()
  }
})

test('POST /diff：groupId 类型错 400', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DIFF)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ groupId: 42 }) }))
    assert.equal(answer.status, 400)
    assert.equal(answer.body['reason'], 'invalid-request')
  } finally {
    await harness.cleanup()
  }
})

/* ---------------------------------------------------------------- 4. 设备 */

test('GET /devices：未就绪 501；就绪时当前设备优先、lastSeenAt 未知垫底', async () => {
  const offline = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(offline.env), PATH_DEVICES)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 501)
    assert.equal(answer.body['reason'], 'engine-not-implemented')
  } finally {
    await offline.cleanup()
  }

  const online = await makeHarness(fakeEngine({
    listDevices: async () => [
      { deviceId: 'd-unknown', deviceName: 'linux', lastSeenAt: null, isCurrent: false },
      { deviceId: 'd-old', deviceName: 'mac', lastSeenAt: '2026-11-01T00:00:00.000Z', isCurrent: false },
      { deviceId: 'd-now', deviceName: 'win', lastSeenAt: '2026-12-01T00:00:00.000Z', isCurrent: true },
    ],
  }))
  try {
    const route = routeByPath(syncV2Routes(online.env), PATH_DEVICES)
    const answer = await call(route, fakeRequest())
    assert.equal(answer.status, 200)
    const data = answer.body['data'] as { total: number; current: string | null; devices: Array<{ deviceId: string }> }
    assert.equal(data.total, 3)
    assert.equal(data.current, 'd-now')
    assert.deepEqual(data.devices.map((device) => device.deviceId), ['d-now', 'd-old', 'd-unknown'])
  } finally {
    await online.cleanup()
  }
})

/* ---------------------------------------------------------------- 5. 恢复 */

test('POST /restore：缺 hash 400 且不开写门；就绪时安全副本 null 照给', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RESTORE)
    const bad = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ path: 'profile.yml' }) }))
    assert.equal(bad.status, 400)
    assert.equal(bad.body['reason'], 'invalid-request')
    // 写门总是先过（本次确实是写请求），但非法参数不应落任何东西
    assert.deepEqual(harness.gates, [{ op: 'sync-v2-restore', journaled: true }])

    const ok = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ path: 'profile.yml', hash: HASH }) }))
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.body['data'], { path: 'profile.yml', hash: HASH, action: 'restored', safetyCopy: null })
  } finally {
    await harness.cleanup()
  }
})

test('POST /restore：路径形状不合（绝对路径 / ..）一律 400', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RESTORE)
    for (const badPath of ['/etc/passwd', '../escape', 'a/../b', 'a//b', '']) {
      const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ path: badPath, hash: HASH }) }))
      assert.equal(answer.status, 400, '应被拒: ' + JSON.stringify(badPath))
      assert.equal(answer.body['reason'], 'invalid-request')
    }
  } finally {
    await harness.cleanup()
  }
})

test('POST /restore：未就绪 501，写门不记审计条目', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RESTORE)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ path: 'profile.yml', hash: HASH }) }))
    assert.equal(answer.status, 501)
    assert.equal(answer.body['reason'], 'engine-not-implemented')
    assert.deepEqual(harness.gates, [{ op: 'sync-v2-restore', journaled: false }])
  } finally {
    await harness.cleanup()
  }
})

/* ---------------------------------------------------------------- 6. 冲突 */

test('POST /conflict：缺 path 400；就绪时给三方原文可见性', async () => {
  const offline = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(offline.env), PATH_CONFLICT)
    const bad = await call(route, fakeRequest({ method: 'POST', body: '{}' }))
    assert.equal(bad.status, 400)
    const unavailableAnswer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ path: 'a.json' }) }))
    assert.equal(unavailableAnswer.status, 501)
    assert.equal(unavailableAnswer.body['reason'], 'engine-not-implemented')
  } finally {
    await offline.cleanup()
  }

  const online = await makeHarness(fakeEngine({
    conflictTriple: async (path: string) => ({
      path,
      reason: 'both-modified-same-region',
      ancestor: { hash: HASH, text: '{"a":1}\n' },
      local: { hash: HASH, text: '{"a":2}\n' },
      remote: { hash: null, text: null },
    }),
  }))
  try {
    const route = routeByPath(syncV2Routes(online.env), PATH_CONFLICT)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ path: 'a.json' }) }))
    assert.equal(answer.status, 200)
    const data = answer.body['data'] as { sidesWithText: string[]; lineDiffReady: boolean; reason: string }
    assert.deepEqual(data.sidesWithText, ['ancestor', 'local'])
    assert.equal(data.lineDiffReady, false, '缺 remote 原文 → 不能假装能渲染行级冲突')
    assert.equal(data.reason, 'both-modified-same-region')
  } finally {
    await online.cleanup()
  }
})

/* ---------------------------------------------------------------- 7. 撤销 */

test('POST /undo：txId 必填；就绪时原文只给字节数（Uint8Array 不出口）', async () => {
  const offline = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(offline.env), PATH_UNDO)
    const bad = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ txId: '  ' }) }))
    assert.equal(bad.status, 400)
    const missing = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ txId: 'tx-1' }) }))
    assert.equal(missing.status, 501)
  } finally {
    await offline.cleanup()
  }

  const online = await makeHarness(fakeEngine({
    planUndo: async (txId: string) => ({
      txId,
      restores: [{ path: 'a.json', expectedCurrentHash: HASH, bytes: new Uint8Array([1, 2, 3, 4]) }],
      deletions: [{ path: 'b.json', expectedCurrentHash: HASH }],
      skipped: [{ path: 'c.json', reason: 'moved-on' }],
    }),
  }))
  try {
    const route = routeByPath(syncV2Routes(online.env), PATH_UNDO)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ txId: 'tx-1' }) }))
    assert.equal(answer.status, 200)
    const data = answer.body['data'] as {
      restores: Array<{ path: string; bytes: number | null }>
      counts: { restore: number; delete: number; skipped: number }
    }
    assert.equal(data.restores[0]?.bytes, 4)
    assert.equal(answer.raw.includes('"0":1'), false, 'Uint8Array 绝不能变成 {"0":…} 出网')
    assert.deepEqual(data.counts, { restore: 1, delete: 1, skipped: 1 })
  } finally {
    await online.cleanup()
  }
})

/* ---------------------------------------------- 3b. 差异源真接线（Wave 8） */

/**
 * 这一条是「`/diff` 由 503 转可读」的拐点：注入真差异源（本机扫描 + 远端观测 + 基线三段
 * 全注入，不碰网络也不碰磁盘），端点必须走通 available 分支并把六类计数吐出来。
 * 桩 `previewDiff` 的用例在上一组，它们证明的是路由投影；这一条证明的是「引擎真的能算」。
 */
test('POST /diff：真差异源接上后不再 503（假远端 ok + 假本地一同一异 → total 2 / both 1 / conflict 1）', async () => {
  const h = (seed: number): string => 'sha256:' + seed.toString(16).padStart(64, '0')
  const manifest = (hashes: Record<string, string>) => ({
    schema: 'dsh-sync-manifest',
    schemaVersion: 2,
    groupId: 'g-1',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-local',
    providerId: 'provider-git',
    objects: Object.fromEntries(
      Object.entries(hashes).map(([path, hash]) => [path, { path, hash, size: 4, kind: 'file' as const }]),
    ),
    sections: {},
    tombstones: {},
    capabilitiesUsed: ['list', 'read'],
  })

  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    diff: createSyncV2DiffSource({
      scanLocal: async () => ({
        manifest: manifest({ 'a.md': h(1), 'b.md': h(2) }) as never,
        unreadable: [],
        stats: { objects: 2, bytes: 8 },
      }),
      observeRemote: async () => ({
        status: 'ok',
        manifest: manifest({ 'a.md': h(1), 'b.md': h(3) }) as never,
        objects: [
          { key: 'a.md', hash: h(1) },
          { key: 'b.md', hash: h(3) },
        ],
      }),
      encrypted: () => false,
      baseline: { read: async () => null },
    }),
  })

  const harness = await makeHarness(engine as unknown as SyncV2EnginePort)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DIFF)
    const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ groupId: 'g-1' }) }))
    assert.equal(answer.status, 200, answer.raw)
    const data = answer.body['data'] as { total: number; byClass: Record<string, number>; entries: Array<{ path: string; class: string }> }
    assert.equal(data.total, 2)
    assert.deepEqual(data.byClass, { 'local-only': 0, 'remote-only': 0, both: 1, new: 0, conflict: 1, unknown: 0 })
    assert.deepEqual(Object.keys(data.byClass).sort(), [...SYNC_V2_DIFF_CLASSES].sort())
    assert.deepEqual(data.entries, [
      { path: 'a.md', class: 'both' },
      { path: 'b.md', class: 'conflict' },
    ])
  } finally {
    await harness.cleanup()
  }
})

/* ------------------------------------------- 8. 入队 / 跑一轮（D3 接线） */

test('resolveSyncV2RunHost：缺 enqueue 或 runOnce 一律当未接线（半个入口更危险）', () => {
  assert.equal(resolveSyncV2RunHost({} as never), undefined)
  const half = { enqueue: async () => [] }
  assert.equal(resolveSyncV2RunHost({ syncV2Run: half } as never), undefined, '只入队不消费会让任务永远停在排队中')
  const full = { enqueue: async () => [], runOnce: async () => ({ kind: 'busy' as const }) }
  assert.equal(resolveSyncV2RunHost({ syncV2Run: full } as never), full)
})

test('POST /run：宿主未接线 → 501 engine-not-implemented，且 detail 点出未接线', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    const answer = await call(
      route,
      fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'enqueue', sections: ['settings'] }) }),
    )
    assert.equal(answer.status, 501)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'engine-not-implemented')
    assert.equal(answer.body['detail'], 'sync-v2-run-host-not-wired')
  } finally {
    await harness.cleanup()
  }
})

test('POST /run：sections 缺省 / 空 / 非字符串一律 400（绝不猜「全部」），且不入队', async () => {
  let enqueued = 0
  const run = {
    enqueue: async () => {
      enqueued += 1
      return []
    },
    runOnce: async () => ({ kind: 'busy' as const }),
  }
  const harness = await makeHarness(undefined, run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    const bodies = [
      { action: 'run' },
      { action: 'run', sections: [] },
      { action: 'run', sections: [''] },
      { action: 'run', sections: [42] },
      { action: 'enqueue', sections: ['settings'], maxTasks: 0 },
      { action: 'noop', sections: ['settings'] },
    ]
    for (const body of bodies) {
      const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify(body) }))
      assert.equal(answer.status, 400, '应拒: ' + JSON.stringify(body) + ' → ' + answer.raw)
      assert.equal(answer.body['reason'], 'invalid-request')
    }
    assert.equal(enqueued, 0, '参数不合法时一个任务都不许入队')
  } finally {
    await harness.cleanup()
  }
})

test('POST /run：enqueue 只入队；run 再消费一轮，busy 原样带出（并发不是错误）', async () => {
  const seen: Array<{ sections: readonly string[]; trigger?: string }> = []
  let rounds = 0
  const run = {
    enqueue: async (intent: { readonly sections: readonly string[]; readonly trigger?: 'manual' | 'timer' }) => {
      seen.push({ sections: intent.sections, ...(intent.trigger === undefined ? {} : { trigger: intent.trigger }) })
      return intent.sections.map((section, index) => ({ id: `${section}-${index}` }))
    },
    runOnce: async (options?: { readonly maxTasks?: number }) => {
      rounds += 1
      assert.equal(options?.maxTasks, 3, 'maxTasks 必须原样传给运行时')
      return { kind: 'busy' as const }
    },
  }
  const harness = await makeHarness(undefined, run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)

    const onlyEnqueue = await call(
      route,
      fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'enqueue', sections: ['settings', 'skills'] }) }),
    )
    assert.equal(onlyEnqueue.status, 200, onlyEnqueue.raw)
    assert.deepEqual(onlyEnqueue.body['data'], {
      enqueued: ['settings-0', 'skills-1'],
      busy: false,
      report: null,
    })
    assert.equal(rounds, 0, 'enqueue 不得顺手跑一轮')

    const ran = await call(
      route,
      fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'run', sections: ['settings'], maxTasks: 3 }) }),
    )
    assert.equal(ran.status, 200, ran.raw)
    assert.deepEqual(ran.body['data'], { enqueued: ['settings-0'], busy: true, report: null })
    assert.equal(rounds, 1)
    assert.deepEqual(seen.map((item) => [...item.sections]), [['settings', 'skills'], ['settings']])
    // 用户点出来的那一轮必须自报 manual：payload 缺 trigger 会被引擎当自动档，手动专属分区被剥。
    assert.deepEqual(seen.map((item) => item.trigger), ['manual', 'manual'])
  } finally {
    await harness.cleanup()
  }
})

test('POST /run：有失败任务时 handler 内落 failed 并写失败分区与 open 冲突数，trackOperation 不得覆写成 done', async () => {
  const runs = new RunRegistry()
  const report = {
    claimed: 2,
    succeeded: 1,
    failed: 1,
    retried: 0,
    stopped: 'limit' as const,
    failedSections: ['skills'],
  }
  const run = {
    enqueue: async (intent: { readonly sections: readonly string[] }) =>
      intent.sections.map((section, index) => ({ id: `${section}-${index}` })),
    runOnce: async () => ({ kind: 'ran' as const, report }),
  }
  const harness = await makeHarness(undefined, run, { runs })
  try {
    const store = createSyncV2ConflictStore({ syncDir: harness.syncDir })
    for (const path of ['skills/a.md', 'skills/b.md']) {
      await store.record({
        path,
        reason: 'delete-vs-modify',
        detectedAt: '2026-12-17T20:00:00.000Z',
        sectionId: 'skills',
        ancestor: { hash: 'sha256:' + 'a'.repeat(64), modifiedAt: null },
        local: { hash: null, modifiedAt: null },
        remote: { hash: 'sha256:' + 'b'.repeat(64), modifiedAt: null },
      })
    }
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    const answer = await trackOperation(runs, 'sync-v2-run', async () =>
      await call(route, fakeRequest({
        method: 'POST',
        body: JSON.stringify({ action: 'run', sections: ['settings', 'skills'] }),
      })))
    assert.equal(answer.status, 200)
    const settled = runs.listRecent().find((entry) => entry.op === 'sync-v2-run')
    assert.ok(settled !== undefined)
    assert.equal(settled.status, 'failed', '有失败任务时卡片必须不是已完成')
    assert.equal(settled.error, 'sync-v2-run-failed')
    assert.deepEqual(settled.result, {
      syncOutcome: { failedSections: ['skills'], conflictCount: 2 },
    })
  } finally {
    await harness.cleanup()
  }
})

test('POST /run：运行时抛 channel-unconfigured → 503，detail 是原因码而不是英文长句', async () => {
  const { SyncTransportError } = await import('../sync/transport.ts')
  const run = {
    enqueue: async () => {
      throw new SyncTransportError('no sync channel configured', {
        kind: 'config',
        retryable: false,
        code: 'channel-unconfigured',
      })
    },
    runOnce: async () => ({ kind: 'busy' as const }),
  }
  const harness = await makeHarness(undefined, run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    const answer = await call(
      route,
      fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'enqueue', sections: ['settings'] }) }),
    )
    assert.equal(answer.status, 503)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.equal(answer.body['detail'], 'channel-unconfigured', 'UI 要按原因码分支，detail 不能是自由文本')
  } finally {
    await harness.cleanup()
  }
})

/* ------------------------------------------- GET /snapshot-objects（恢复的数据源） */

/**
 * 在 harness 的 `<syncDir>/snapshots/<id>/` 下造一份最小 v1 快照。
 *
 * 布局照 v1 `layout.ts`：文件类分区按注册表 `filePrefix`（skills = `custom/skills/`）、
 * JSON 分区按 `zipPath`（settings = `config/settings.json`）。**不**用 `env.snapshotsDir`：
 * harness 没给，端点会按 `<syncDir>/snapshots` 推导 —— 正好把那条推导也验了。
 */
async function writeRouteSnapshot(
  syncDir: string,
  snapshotId: string,
  options: { encrypted?: boolean; manifest?: string } = {},
): Promise<void> {
  const dir = join(syncDir, 'snapshots', snapshotId)
  await mkdir(join(dir, 'custom', 'skills'), { recursive: true })
  await mkdir(join(dir, 'config'), { recursive: true })
  await writeFile(join(dir, 'custom', 'skills', 'a.md'), 'alpha', 'utf8')
  await writeFile(join(dir, 'config', 'settings.json'), '{"a":1}', 'utf8')
  const manifest = options.manifest ?? JSON.stringify({
    id: snapshotId,
    createdAt: '2026-12-08T10:00:00.000Z',
    manifest: { sectionIds: ['skills', 'settings'] },
    sectionHashes: {},
  })
  await writeFile(join(dir, 'manifest.json'), manifest, 'utf8')
  if (options.encrypted === true) {
    await writeFile(
      join(dir, 'sections.encrypted.json'),
      JSON.stringify({ encrypted: { info: { format: 'aes-256-gcm' }, data: 'AAAA' } }),
      'utf8',
    )
  }
}

test('GET /snapshot-objects：缺 snapshotId → 400 invalid-request（不猜「最近那份」）', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(route, fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS }))
    assert.equal(answer.status, 400)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'invalid-request')
  } finally {
    await harness.cleanup()
  }
})

test('GET /snapshot-objects：快照不存在 → 404 + 机器码 snapshot-not-found（不是空数组）', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-nope' }),
    )
    assert.equal(answer.status, 404)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'not-found')
    assert.match(String(answer.body['detail']), /^snapshot-not-found(:|$)/)
    assert.equal(answer.body['data'], undefined, '说出不的时候不得带 data（否则界面会当空清单渲染）')
  } finally {
    await harness.cleanup()
  }
})

test('GET /snapshot-objects：加密快照 → 503 + snapshot-encrypted-locked（绝不假装里面没有对象）', async () => {
  const harness = await makeHarness()
  try {
    await writeRouteSnapshot(harness.syncDir, 'sync-locked', { encrypted: true })
    const route = routeByPath(syncV2Routes(harness.env), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-locked' }),
    )
    assert.equal(answer.status, 503)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.match(String(answer.body['detail']), /^snapshot-encrypted-locked(:|$)/)
  } finally {
    await harness.cleanup()
  }
})

test('GET /snapshot-objects：真盘快照 → 200 available + path→sha256 清单；不经写门（只读）', async () => {
  const harness = await makeHarness()
  try {
    await writeRouteSnapshot(harness.syncDir, 'sync-ok')
    const route = routeByPath(syncV2Routes(harness.env), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-ok' }),
    )
    assert.equal(answer.status, 200, answer.raw)
    assert.equal(answer.body['available'], true)
    const data = answer.body['data'] as {
      snapshotId: string
      objects: Array<{ path: string; hash: string; size: number | null }>
      nonObjectSections: string[]
      skipped: Record<string, number>
    }
    assert.equal(data.snapshotId, 'sync-ok')
    assert.equal(data.objects.length, 2, JSON.stringify(data.objects))
    assert.deepEqual(
      data.objects.map((entry) => entry.path),
      ['config/settings.json', 'skills/a.md'],
    )
    for (const entry of data.objects) {
      assert.match(entry.hash, /^sha256:[0-9a-f]{64}$/)
    }
    // 明文 JSON 分区（settings）现已直接进 objects 供逐项勾选恢复
    assert.deepEqual(data.nonObjectSections, [])
    assert.deepEqual(data.skipped, { redacted: 0, excluded: 0, other: 0 })
    // 只读端点不占写门：日志/锁都不该被它碰
    assert.deepEqual(harness.gates, [], 'snapshot-objects 是只读端点，不得经过写入门')
  } finally {
    await harness.cleanup()
  }
})

test('GET /snapshot-objects：manifest 损坏 → 503 + snapshot-manifest-corrupt（有成因可查）', async () => {
  const harness = await makeHarness()
  try {
    await writeRouteSnapshot(harness.syncDir, 'sync-broken', { manifest: '{"id": ' })
    const route = routeByPath(syncV2Routes(harness.env), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-broken' }),
    )
    assert.equal(answer.status, 503)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.match(String(answer.body['detail']), /^snapshot-manifest-corrupt: /)
  } finally {
    await harness.cleanup()
  }
})

test('GET /snapshot-objects：id 带分隔符 → 400 + snapshot-id-invalid（不给 ../ 逃逸机会）', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=' + encodeURIComponent('../sync') }),
    )
    assert.equal(answer.status, 400)
    assert.equal(answer.body['reason'], 'invalid-request')
    assert.equal(answer.body['detail'], 'snapshot-id-invalid: snapshotId must be a single directory name')
  } finally {
    await harness.cleanup()
  }
})

test('BUG-23c：POST /restore 校验 expectedCurrentHash 并将前置条件不满足翻成 HTTP 409', async () => {
  let seenExpected: { readonly current: string | null } | undefined
  const harness = await makeHarness(fakeEngine({
    restoreVersion: async (_path, _hash, expected) => {
      seenExpected = expected
      throw Object.assign(new Error('sync-v2-engine:restore-precondition-failed: changed'), {
        code: 'restore-precondition-failed',
      })
    },
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RESTORE)
    // 非法 expectedCurrentHash → 400
    const bad = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({ path: 'a.json', hash: HASH, expectedCurrentHash: 'not-a-hash' }),
      }),
    )
    assert.equal(bad.status, 400)

    // 合法 expectedCurrentHash 但前置条件不满足 → 409
    const conflict = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({ path: 'a.json', hash: HASH, expectedCurrentHash: HASH }),
      }),
    )
    assert.deepEqual(seenExpected, { current: HASH })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.body['available'], false)
    assert.equal(conflict.body['detail'], 'precondition-failed')
  } finally {
    await harness.cleanup()
  }
})

test('BUG-11：POST /conflict 支持 list（只读不过门）与 resolve（三段式过门 + 409 plan-changed）', async () => {
  const seenCalls: Array<{ path: string; choice: string; planId: string }> = []
  const harness = await makeHarness(fakeEngine({
    listConflicts: async () => [
      {
        path: 'settings/a.md',
        reason: 'both-modified-same-region',
        detectedAt: '2026-12-13T00:00:00.000Z',
        planId: 'conflict-1111111122222222',
        ancestorHash: HASH,
        localHash: HASH,
        remoteHash: HASH,
      },
    ],
    resolveConflict: async (input) => {
      seenCalls.push(input)
      if (input.planId === 'conflict-stale') {
        throw Object.assign(new Error('sync-v2-engine:conflict-plan-changed'), { code: 'conflict-plan-changed' })
      }
      return {
        path: input.path,
        choice: input.choice,
        planId: input.planId,
        resolvedAt: '2026-12-13T00:01:00.000Z',
      }
    },
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_CONFLICT)

    // list 只读、不过写入门
    const listed = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'list' }) }))
    assert.equal(listed.status, 200, listed.raw)
    const listData = listed.body['data'] as { conflicts: Array<{ path: string; planId: string }> }
    assert.equal(listData.conflicts.length, 1)
    assert.equal(listData.conflicts[0]?.planId, 'conflict-1111111122222222')
    assert.deepEqual(harness.gates, [], 'conflict list 是只读动作，不得占写门')

    // resolve 缺 planId / 非法 choice → 400
    const badChoice = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({ action: 'resolve', path: 'settings/a.md', choice: 'magic', planId: 'conflict-1' }),
      }),
    )
    assert.equal(badChoice.status, 400)

    // resolve 过期 planId → 409 plan-changed（必过写入门）
    const stale = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({
          action: 'resolve',
          path: 'settings/a.md',
          choice: 'keep-local',
          planId: 'conflict-stale',
        }),
      }),
    )
    assert.equal(stale.status, 409)
    assert.equal(stale.body['detail'], 'plan-changed')

    // resolve 正常提交 → 200
    const ok = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({
          action: 'resolve',
          path: 'settings/a.md',
          choice: 'keep-local',
          planId: 'conflict-1111111122222222',
        }),
      }),
    )
    assert.equal(ok.status, 200, ok.raw)
    assert.equal(seenCalls.length, 2)
    assert.deepEqual(
      harness.gates,
      [
        { op: 'sync-v2-conflict-resolve', journaled: true },
        { op: 'sync-v2-conflict-resolve', journaled: true },
      ],
      'conflict resolve 必须经过写入门',
    )
  } finally {
    await harness.cleanup()
  }
})

test('POST /conflict resolve：冲突记录已不存在 → 404 not-found + detail conflict-not-found（可刷新列表，不裸 404）', async () => {
  const harness = await makeHarness(fakeEngine({
    resolveConflict: async (input) => {
      throw new SyncV2NotFoundError(`sync-v2-conflict:not-found: ${input.path}`)
    },
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_CONFLICT)
    const answer = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({
          action: 'resolve',
          path: 'settings/a.md',
          choice: 'use-remote',
          planId: 'conflict-1',
        }),
      }),
    )
    assert.equal(answer.status, 404)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'not-found')
    assert.equal(answer.body['detail'], 'conflict-not-found')
  } finally {
    await harness.cleanup()
  }
})

test('POST /conflict resolve：底层安全失败码沿 detail 链回传，路径不进响应', async () => {
  const harness = await makeHarness(fakeEngine({
    resolveConflict: async () => {
      throw Object.assign(
        new Error('sync-v2-engine:conflict-source-failed: resolve: restore-write-failed: C:\\secret\\settings.json'),
        {
          code: 'conflict-source-failed',
          detail: 'resolve: restore-write-failed: C:\\secret\\settings.json',
        },
      )
    },
  }))
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_CONFLICT)
    const answer = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({ action: 'resolve', path: 'settings/a.json', choice: 'delete', planId: 'conflict-1' }),
      }),
    )
    assert.equal(answer.status, 503)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.equal(answer.body['detail'], 'conflict-source-failed: resolve: restore-write-failed')
    assert.doesNotMatch(answer.raw, /secret/)
  } finally {
    await harness.cleanup()
  }
})

test('POST /undo list/detail/diff：分页筛选参数透传、只读动作不占写门', async () => {
  let seenList: unknown = null
  const listed = {
    txId: 'tx-1',
    at: '2026-12-14T00:00:00.000Z',
    sectionId: 'skills' as const,
    objectCount: 2,
    sourceCounts: { local: 0, remote: 1, merge: 1, delete: 0 },
    paths: ['skills/a.md', 'skills/b.md'],
  }
  const engine = fakeEngine({
    listUndoTxs: async (request) => {
      seenList = request
      return { txs: [listed], nextCursor: '123:tx-1' }
    },
    undoDetail: async (txId) => ({
      txId,
      at: listed.at,
      sectionId: 'skills',
      objectCount: 1,
      entries: [{ path: 'skills/a.md', source: 'remote', action: 'overwrite', beforeHash: HASH, afterHash: HASH, undo: { kind: 'restore' } }],
    }),
    undoDiff: async (txId, path) => ({ path, available: false, reason: 'binary' }),
  })
  const harness = await makeHarness(engine)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_UNDO)
    const answer = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({
        action: 'list', limit: 5, cursor: '123:tx-0', query: ' skills ', source: 'remote', sectionId: 'skills',
        since: '2026-12-14T00:00:00.000Z',
      }),
    }))
    assert.equal(answer.status, 200)
    assert.deepEqual(seenList, {
      limit: 5, cursor: '123:tx-0', query: 'skills', source: 'remote', sectionId: 'skills', since: '2026-12-14T00:00:00.000Z',
    })
    const data = answer.body['data'] as { txs: unknown[]; nextCursor: string }
    assert.deepEqual(data.txs, [listed])
    assert.equal(data.nextCursor, '123:tx-1')

    const badCursor = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'list', cursor: 'nope' }) }))
    assert.equal(badCursor.status, 400)

    const detail = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'detail', txId: 'tx-1' }) }))
    assert.equal(detail.status, 200)
    assert.equal((detail.body['data'] as { entries: unknown[] }).entries.length, 1)

    const diff = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'diff', txId: 'tx-1', path: 'skills/a.md' }) }))
    assert.equal(diff.status, 200)
    assert.deepEqual(diff.body['data'], { path: 'skills/a.md', available: false, reason: 'binary' })

    const badPath = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'diff', txId: 'tx-1', path: '../escape' }) }))
    assert.equal(badPath.status, 400)
    assert.equal(harness.gates.length, 0, 'list/detail/diff 都是只读，不占写门')
  } finally {
    await harness.cleanup()
  }
})

test('POST /conflict resolve-batch：校验上限/重复/删除选择，过写门并回传逐项结果', async () => {
  let seen: unknown = null
  const engine = fakeEngine({
    resolveConflicts: async (input) => {
      seen = input
      return {
        choice: input.choice,
        requestedAt: '2026-12-18T00:00:00.000Z',
        applied: [{ path: 'skills/a.md', planId: 'conflict-a' }],
        failed: [{ path: 'skills/b.md', reason: 'plan-changed' }],
      }
    },
  })
  const harness = await makeHarness(engine)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_CONFLICT)
    const ok = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({
        action: 'resolve-batch',
        choice: 'use-remote',
        items: [{ path: 'skills/a.md', planId: 'conflict-a' }, { path: 'skills/b.md', planId: 'conflict-b' }],
      }),
    }))
    assert.equal(ok.status, 200)
    assert.deepEqual(seen, {
      items: [{ path: 'skills/a.md', planId: 'conflict-a' }, { path: 'skills/b.md', planId: 'conflict-b' }],
      choice: 'use-remote',
    })
    const data = ok.body['data'] as { applied: unknown[]; failed: unknown[] }
    assert.equal(data.applied.length, 1)
    assert.equal(data.failed.length, 1)
    assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-conflict-resolve-batch'])

    const deleteChoice = await call(route, fakeRequest({
      method: 'POST', body: JSON.stringify({ action: 'resolve-batch', choice: 'delete', items: [{ path: 'skills/a.md', planId: 'x' }] }),
    }))
    assert.equal(deleteChoice.status, 400)
    const duplicate = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({
        action: 'resolve-batch', choice: 'use-remote',
        items: [{ path: 'skills/a.md', planId: 'a' }, { path: 'skills/a.md', planId: 'b' }],
      }),
    }))
    assert.equal(duplicate.status, 400)
    const empty = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'resolve-batch', choice: 'use-remote', items: [] }) }))
    assert.equal(empty.status, 400)
    const tooMany = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({
        action: 'resolve-batch', choice: 'use-remote',
        items: Array.from({ length: 2001 }, (_, i) => ({ path: `skills/f${i}.md`, planId: `conflict-${i}` })),
      }),
    }))
    assert.equal(tooMany.status, 400)
  } finally {
    await harness.cleanup()
  }
})

test('GET/POST /sync/v2/ledger：统计、预览、过期 planId 409 与按 planId 执行清理', async () => {
  const harness = await makeHarness()
  try {
    const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
    const root = join(harness.syncDir, 'v2')
    const ledger = createSyncV2Ledger({ syncDir: harness.syncDir })
    const ghost = await ledger.putBlob(enc('ghost-before'))
    const ghostPath = join(root, 'ledger', 'blobs', ghost.slice('sha256:'.length))
    const old = Date.now() - 20 * 60 * 1000
    await utimes(ghostPath, old / 1000, old / 1000)
    await writeFile(join(root, 'ledger', 'tx-crash.jsonl'), '{}\n')
    await mkdir(join(root, 'base-blobs'), { recursive: true })
    const oldBaseHex = 'a'.repeat(64)
    await writeFile(join(root, 'base-blobs', oldBaseHex), enc('old-ancestor'))
    await utimes(join(root, 'base-blobs', oldBaseHex), old / 1000, old / 1000)

    const route = routeByPath(syncV2Routes(harness.env), PATH_LEDGER)
    const get = await call(route, fakeRequest({ method: 'GET' }))
    assert.equal(get.status, 200)
    assert.equal(get.body['available'], true)
    const space = get.body['data'] as {
      limits: { maxTxCount: number; maxBytes: number }
      ledger: { uncommittedTxCount: number; blobCount: number }
      baseBlobs: { count: number }
      cleanup: {
        planId: string
        blocked: boolean
        removeUncommittedCount: number
        removeBlobCount: number
        removeBaseBlobCount: number
      }
    }
    assert.equal(space.limits.maxTxCount, 100)
    assert.equal(space.limits.maxBytes, 256 * 1024 * 1024)
    assert.equal(space.ledger.uncommittedTxCount, 1)
    assert.equal(space.baseBlobs.count, 1)
    assert.equal(space.cleanup.blocked, false)
    assert.equal(space.cleanup.removeUncommittedCount, 1)
    assert.equal(space.cleanup.removeBlobCount, 1)
    assert.equal(space.cleanup.removeBaseBlobCount, 1)
    assert.match(space.cleanup.planId, /^sha256:[0-9a-f]{64}$/)
    assert.equal(harness.gates.length, 0, 'GET 只读不占写门')

    const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'preview' }) }))
    assert.equal(preview.status, 200)
    const previewData = preview.body['data'] as { planId: string }
    assert.equal(previewData.planId, space.cleanup.planId, '盘面未变时 planId 稳定')
    assert.equal(harness.gates.length, 0, 'preview 只读不占写门')

    const stale = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'apply', planId: 'sha256:deadbeef' }),
    }))
    assert.equal(stale.status, 409)
    assert.equal(stale.body['detail'], 'plan-changed')
    assert.equal(await readFile(join(root, 'ledger', 'tx-crash.jsonl'), 'utf8'), '{}\n', 'plan-changed 时零删除')
    assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-ledger-cleanup'])

    const applied = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'apply', planId: previewData.planId }),
    }))
    assert.equal(applied.status, 200)
    assert.equal(applied.body['available'], true)
    const result = applied.body['data'] as {
      removeUncommittedCount: number
      removeBlobCount: number
      removeBaseBlobCount: number
      freedBytes: number
    }
    assert.equal(result.removeUncommittedCount, 1)
    assert.equal(result.removeBlobCount, 1)
    assert.equal(result.removeBaseBlobCount, 1)
    assert.ok(result.freedBytes > 0)
    await assert.rejects(() => readFile(join(root, 'ledger', 'tx-crash.jsonl')))
    await assert.rejects(() => readFile(ghostPath))
    await assert.rejects(() => readFile(join(root, 'base-blobs', oldBaseHex)))

    const missing = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'apply' }) }))
    assert.equal(missing.status, 400)
    const badAction = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'nuke' }) }))
    assert.equal(badAction.status, 400)
  } finally {
    await harness.cleanup()
  }
})

test('POST /sync/v2/ledger wipe-preview/wipe-apply：独立 planId、写门 op、整块删除且不碰其它 v2 状态', async () => {
  const harness = await makeHarness()
  try {
    const root = join(harness.syncDir, 'v2')
    await mkdir(join(root, 'ledger', 'blobs'), { recursive: true })
    await mkdir(join(root, 'base-blobs'), { recursive: true })
    await mkdir(join(root, 'restore-tx', 'tok'), { recursive: true })
    await writeFile(join(root, 'ledger', 'tx-1.jsonl'), '{}\n')
    await writeFile(join(root, 'ledger', 'blobs', 'a'.repeat(64)), 'ledger-blob')
    await writeFile(join(root, 'base-blobs', 'b'.repeat(64)), 'base-blob')
    const otherState = '{"state":"keep"}'
    await writeFile(join(root, 'tasks.json'), otherState)
    await writeFile(join(root, 'conflicts.json'), otherState)
    await writeFile(join(root, 'diff-overview-cache.json'), otherState)
    await writeFile(join(root, 'restore-tx', 'tok', 'meta.json'), otherState)

    const route = routeByPath(syncV2Routes(harness.env), PATH_LEDGER)
    const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'wipe-preview' }) }))
    assert.equal(preview.status, 200)
    assert.equal(preview.body['available'], true)
    const previewData = preview.body['data'] as { planId: string; totalBytes: number }
    assert.match(previewData.planId, /^sha256:[0-9a-f]{64}$/)
    assert.equal(
      previewData.totalBytes,
      Buffer.byteLength('{}\n') + Buffer.byteLength('ledger-blob') + Buffer.byteLength('base-blob'),
    )
    assert.equal(harness.gates.length, 0, 'wipe-preview 只读，不占写门')
    assert.equal(await readFile(join(root, 'ledger', 'tx-1.jsonl'), 'utf8'), '{}\n', 'wipe-preview 零写入')

    const missingPlan = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'wipe-apply' }) }))
    assert.equal(missingPlan.status, 400)
    assert.equal(missingPlan.body['reason'], 'invalid-request')
    const badAction = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'wipe' }) }))
    assert.equal(badAction.status, 400)
    assert.equal(badAction.body['reason'], 'invalid-request')
    assert.equal(harness.gates.length, 0, '参数错误不进写门')

    const cleanup = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'preview' }) }))
    assert.equal(cleanup.status, 200)
    const cleanupPlanId = (cleanup.body['data'] as { planId: string }).planId
    const cross = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'wipe-apply', planId: cleanupPlanId }),
    }))
    assert.equal(cross.status, 409)
    assert.equal(cross.body['reason'], 'invalid-request')
    assert.equal(cross.body['detail'], 'plan-changed')
    assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-ledger-wipe'])
    assert.equal(await readFile(join(root, 'ledger', 'tx-1.jsonl'), 'utf8'), '{}\n', 'plan-changed 零删除')

    const applied = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'wipe-apply', planId: previewData.planId }),
    }))
    assert.equal(applied.status, 200)
    assert.equal(applied.body['available'], true)
    assert.deepEqual(applied.body['data'], { freedBytes: previewData.totalBytes })
    assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-ledger-wipe', 'sync-v2-ledger-wipe'])
    assert.deepEqual(await readdir(join(root, 'ledger')), [])
    assert.deepEqual(await readdir(join(root, 'base-blobs')), [])
    assert.equal(await readFile(join(root, 'tasks.json'), 'utf8'), otherState)
    assert.equal(await readFile(join(root, 'conflicts.json'), 'utf8'), otherState)
    assert.equal(await readFile(join(root, 'diff-overview-cache.json'), 'utf8'), otherState)
    assert.equal(await readFile(join(root, 'restore-tx', 'tok', 'meta.json'), 'utf8'), otherState)

    const get = await call(route, fakeRequest({ method: 'GET' }))
    assert.equal(get.status, 200)
    const stats = get.body['data'] as { totalBytes: number; ledger: { totalBytes: number }; baseBlobs: { bytes: number } }
    assert.equal(stats.totalBytes, 0)
    assert.equal(stats.ledger.totalBytes, 0)
    assert.equal(stats.baseBlobs.bytes, 0)
    assert.equal(harness.gates.length, 2, 'GET 不是写操作，不占写门')
  } finally {
    await harness.cleanup()
  }
})

test('POST /sync/v2/ledger：wipe 目标不安全/不可读 → 409 cleanup-blocked 且零删除', async () => {
  const harness = await makeHarness()
  try {
    const root = join(harness.syncDir, 'v2')
    await mkdir(join(root, 'base-blobs'), { recursive: true })
    await writeFile(join(root, 'ledger'), 'not-a-directory')
    await writeFile(join(root, 'base-blobs', 'c'.repeat(64)), 'base-keep')

    const route = routeByPath(syncV2Routes(harness.env), PATH_LEDGER)
    const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'wipe-preview' }) }))
    assert.equal(preview.status, 409)
    assert.equal(preview.body['reason'], 'state-unreadable')
    assert.equal(preview.body['detail'], 'cleanup-blocked')

    const applied = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'wipe-apply', planId: `sha256:${'0'.repeat(64)}` }),
    }))
    assert.equal(applied.status, 409)
    assert.equal(applied.body['reason'], 'state-unreadable')
    assert.equal(applied.body['detail'], 'cleanup-blocked')
    assert.equal(await readFile(join(root, 'ledger'), 'utf8'), 'not-a-directory')
    assert.equal(await readFile(join(root, 'base-blobs', 'c'.repeat(64)), 'utf8'), 'base-keep')
    assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-ledger-wipe'])
  } finally {
    await harness.cleanup()
  }
})

test('POST /sync/v2/ledger：任一 baseline 读不出时预览 blocked 且 apply 409 cleanup-blocked、零删除', async () => {
  const harness = await makeHarness()
  try {
    const root = join(harness.syncDir, 'v2')
    await mkdir(join(root, 'baseline'), { recursive: true })
    await writeFile(join(root, 'baseline', 'bad.json'), '{broken')
    await mkdir(join(root, 'base-blobs'), { recursive: true })
    const oldBaseHex = 'b'.repeat(64)
    await writeFile(join(root, 'base-blobs', oldBaseHex), 'old')
    const old = Date.now() - 20 * 60 * 1000
    await utimes(join(root, 'base-blobs', oldBaseHex), old / 1000, old / 1000)

    const route = routeByPath(syncV2Routes(harness.env), PATH_LEDGER)
    const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'preview' }) }))
    assert.equal(preview.status, 200)
    const data = preview.body['data'] as {
      planId: string
      blocked: boolean
      blockedReasons: string[]
      baseBlobBlocked: boolean
      removeBaseBlobCount: number
    }
    assert.equal(data.blocked, true)
    assert.equal(data.baseBlobBlocked, true)
    assert.deepEqual(data.blockedReasons, ['baseline-unreadable'])
    assert.equal(data.removeBaseBlobCount, 0)

    const applied = await call(route, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'apply', planId: data.planId }),
    }))
    assert.equal(applied.status, 409)
    assert.equal(applied.body['detail'], 'cleanup-blocked')
    assert.equal(await readFile(join(root, 'base-blobs', oldBaseHex), 'utf8'), 'old', 'blocked 时零删除')
  } finally {
    await harness.cleanup()
  }
})

test('GET/POST /sync/v2/namespace：legacy 视图、preview/apply 写门、plan-changed 与 runtime 失效', async () => {
  const harness = await makeHarness()
  try {
    const root = await mkdtemp(join(tmpdir(), 'dsh-cm-ns-route-'))
    try {
      const bare = join(root, 'remote.git')
      const seed = join(root, 'seed')
      const git = (cwd: string, args: string[]): string => memGit.gitSync(cwd, args)
      git(root, ['init', '--bare', bare])
      git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
      git(root, ['init', '-b', 'main', seed])
      git(seed, ['config', 'user.name', 'T'])
      git(seed, ['config', 'user.email', 't@e'])
      git(seed, ['remote', 'add', 'origin', bare])
      await mkdir(join(seed, 'snapshots'), { recursive: true })
      await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":1}\n')
      git(seed, ['add', '.'])
      git(seed, ['commit', '-m', 'main'])
      git(seed, ['push', 'origin', 'main'])
      const legacy = join(root, 'legacy')
      git(root, ['init', '-b', 'dsh-sync-v2', legacy])
      git(legacy, ['config', 'user.name', 'T'])
      git(legacy, ['config', 'user.email', 't@e'])
      git(legacy, ['remote', 'add', 'origin', bare])
      await mkdir(join(legacy, 'objects'), { recursive: true })
      await writeFile(join(legacy, 'objects', 'manifest.json'), '{"legacy":1}\n')
      git(legacy, ['add', '.'])
      git(legacy, ['commit', '-m', 'legacy'])
      git(legacy, ['push', 'origin', 'dsh-sync-v2'])
      await writeFile(join(harness.syncDir, 'sync-config.json'), JSON.stringify({
        schemaVersion: 5, transport: 'git', git: { repoUrl: bare },
      }), 'utf8')
      const invalidations: string[] = []
      const runHost = {
        enqueue: async () => [],
        runOnce: async () => ({ kind: 'busy' }),
        invalidateRuntime: (reason: string) => { invalidations.push(reason) },
      }
      const env = { ...(harness.env as Record<string, unknown>), syncV2Run: runHost, gitExec: memGit.exec, providerFactory: memFactory } as never
      const route = routeByPath(syncV2Routes(env), '/api/dsh-config-manager/sync/v2/namespace')

      const view = await call(route, fakeRequest({ method: 'GET' }))
      assert.equal(view.status, 200)
      assert.equal((view.body['data'] as { views: Array<{ mode: string }> }).views[0]?.mode, 'legacy')
      assert.equal(harness.gates.length, 0)

      const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview' }) }))
      assert.equal(preview.status, 200)
      const previewData = preview.body['data'] as { planId: string; status: string }
      assert.equal(previewData.status, 'ready')
      assert.equal(harness.gates.length, 0, 'preview 不过写门')

      const stale = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-apply', planId: 'sha256:deadbeef' }) }))
      assert.equal(stale.status, 409)
      assert.equal(stale.body['detail'], 'plan-changed')
      assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-namespace-migrate'])

      const applied = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-apply', planId: previewData.planId }) }))
      assert.equal(applied.status, 200)
      assert.equal((applied.body['data'] as { migrated: boolean }).migrated, true)
      assert.deepEqual(invalidations, ['namespace-migrated'])

      const badAction = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'nope' }) }))
      assert.equal(badAction.status, 400)
      const missingPlan = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-apply' }) }))
      assert.equal(missingPlan.status, 400)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  } finally {
    await harness.cleanup()
  }
})

test('issue #223：/diff 与 /run 把显式 channel 带入通道上下文/请求；非法 channel 400', async () => {
  const seen: Array<string | undefined> = []
  const harness = await makeHarness(fakeEngine({
    previewDiff: async () => {
      seen.push(currentSyncChannel())
      return []
    },
  }))
  try {
    const diffRoute = routeByPath(syncV2Routes(harness.env), '/api/dsh-config-manager/sync/v2/diff')
    const ok = await call(diffRoute, fakeRequest({ method: 'POST', body: JSON.stringify({ channel: 'webdav' }) }))
    assert.equal(ok.status, 200, ok.raw)
    assert.deepEqual(seen, ['webdav'], 'diff 在显式通道上下文内执行')
    const bad = await call(diffRoute, fakeRequest({ method: 'POST', body: JSON.stringify({ channel: 'nope' }) }))
    assert.equal(bad.status, 400)
    assert.equal(bad.body['reason'], 'invalid-request')
  } finally {
    await harness.cleanup()
  }

  const h2 = await makeHarness()
  try {
    const intents: Array<Record<string, unknown>> = []
    const runs: Array<Record<string, unknown>> = []
    const runHost = {
      enqueue: async (intent: Record<string, unknown>) => {
        intents.push(intent)
        return [task({ id: 't-channel' })]
      },
      runOnce: async (options: Record<string, unknown>) => {
        runs.push(options)
        return { kind: 'ran' as const, report: { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' as const } }
      },
      isRunning: () => false,
      waitForIdle: async () => undefined,
    }
    const env = { ...(h2.env as Record<string, unknown>), syncV2Run: runHost } as never
    const runRoute = routeByPath(syncV2Routes(env), '/api/dsh-config-manager/sync/v2/run')
    const ok = await call(runRoute, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'run', sections: ['settings'], direction: 'push', channel: 's3' }),
    }))
    assert.equal(ok.status, 200, ok.raw)
    assert.equal(intents[0]?.['channel'], 's3', 'enqueue 透传目标通道')
    assert.equal(runs[0]?.['channel'], 's3', 'runOnce 透传目标通道')
    const bad = await call(runRoute, fakeRequest({
      method: 'POST',
      body: JSON.stringify({ action: 'run', sections: ['settings'], channel: 42 }),
    }))
    assert.equal(bad.status, 400)
    assert.equal(intents.length, 1, '非法 channel 不得入队')
  } finally {
    await h2.cleanup()
  }
})

test('B2：/sync/v2/namespace GET 探测失败隔离为 mode:error；preview 仍走 failure 信封，均不回显路径/stderr', async () => {
  const harness = await makeHarness()
  try {
    const missing = join(harness.syncDir, 'does-not-exist', 'remote.git')
    await writeFile(join(harness.syncDir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'git', git: { repoUrl: missing },
    }), 'utf8')
    const route = routeByPath(syncV2Routes(harness.env), '/api/dsh-config-manager/sync/v2/namespace')
    const getRes = await call(route, fakeRequest({ method: 'GET' }))
    assert.equal(getRes.status, 200)
    const data = getRes.body['data'] as { views: Array<{ channel: string; mode: string; reason?: string; active: unknown; target: unknown; legacy: unknown }> }
    assert.equal(data.views.length, 1)
    assert.equal(data.views[0]?.channel, 'git')
    assert.equal(data.views[0]?.mode, 'error')
    assert.equal(data.views[0]?.reason, 'probe-failed')
    assert.equal(data.views[0]?.active, null)
    assert.equal(data.views[0]?.target, null)
    assert.equal(data.views[0]?.legacy, null)
    assert.equal(getRes.raw.includes(missing), false, '不得回显绝对路径')
    assert.equal(getRes.raw.includes('fatal:'), false, '不得回显原始 git stderr')
    assert.equal(getRes.body['error'], undefined, '不得回 500 {error: 原始消息}')

    const previewRes = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview' }) }))
    assert.equal(previewRes.body['available'], false, 'preview 失败必须走既有 failure 信封')
    assert.equal(typeof previewRes.body['reason'], 'string')
    assert.equal(previewRes.body['error'], undefined, '不得回 500 {error: 原始消息}')
    assert.equal(previewRes.raw.includes(missing), false, '不得回显绝对路径')
    assert.equal(previewRes.raw.includes('fatal:'), false, '不得回显原始 git stderr')
  } finally {
    await harness.cleanup()
  }
})

test('T3：/sync/v2/namespace 支持 WebDAV 迁移（写门、旧位置保留、runtime 失效）', async () => {
  const harness = await makeHarness()
  try {
    const store = new Map<string, Map<string, Uint8Array>>()
    const factory = (spec: ProviderSpec): SyncProvider => {
      const loc = spec.kind === 'webdav' ? (spec.baseUrl ?? '') : 'other'
      const bucket = () => {
        let b = store.get(loc)
        if (b === undefined) { b = new Map(); store.set(loc, b) }
        return b
      }
      return {
        id: `fake:${loc}`,
        kind: spec.kind,
        capabilities: new Set(['list', 'read', 'write', 'delete']),
        async connect() {},
        async list() { return [...(store.get(loc) ?? new Map()).entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) },
        async listDetailed() {
          if (!store.has(loc)) return { kind: 'missing' }
          return { kind: 'ok', objects: [...bucket().entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) }
        },
        async read(ref: RemoteObjectRef) {
          const bytes = store.get(loc)?.get(ref.key)
          if (bytes === undefined) throw new SyncTransportError('missing', { kind: 'notfound', retryable: false })
          return bytes
        },
        async write(key: string, bytes: Uint8Array, opts?: { ifNoneMatch?: string }) {
          const b = bucket()
          if (opts?.ifNoneMatch === '*' && b.has(key)) throw new SyncTransportError('conflict', { kind: 'conflict', retryable: false })
          b.set(key, bytes)
          return { key, size: bytes.byteLength }
        },
        async remove() {},
        async getVersion() { return undefined },
        async checkIntegrity() { return 'ok' },
      } as unknown as SyncProvider
    }
    const legacyBase = 'https://dav.example.com/dav/v2'
    const unifiedBase = 'https://dav.example.com/dav/dsh-config-manager/objects'
    store.set(legacyBase, new Map([
      ['manifest.json', new TextEncoder().encode('{"m":1}\n')],
      ['settings.json', new TextEncoder().encode('{"s":1}\n')],
    ]))
    await writeFile(join(harness.syncDir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' },
    }), 'utf8')
    const invalidations: string[] = []
    const runHost = {
      enqueue: async () => [],
      runOnce: async () => ({ kind: 'busy' }),
      invalidateRuntime: (reason: string) => { invalidations.push(reason) },
    }
    const env = { ...(harness.env as Record<string, unknown>), syncV2Run: runHost, providerFactory: factory } as never
    const route = routeByPath(syncV2Routes(env), '/api/dsh-config-manager/sync/v2/namespace')
    const view = await call(route, fakeRequest({ method: 'GET' }))
    assert.equal(view.status, 200)
    const views = (view.body['data'] as { views: Array<{ channel: string; mode: string }> }).views
    assert.equal(views.length, 1)
    assert.equal(views[0]?.channel, 'webdav')
    assert.equal(views[0]?.mode, 'legacy')
    const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview' }) }))
    assert.equal(preview.status, 200)
    const previewData = preview.body['data'] as { planId: string; status: string }
    assert.equal(previewData.status, 'ready')
    const applied = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-apply', planId: previewData.planId }) }))
    assert.equal(applied.status, 200)
    assert.equal((applied.body['data'] as { migrated: boolean }).migrated, true)
    assert.deepEqual(invalidations, ['namespace-migrated'])
    assert.ok(store.get(unifiedBase)?.has('manifest.json'))
    assert.ok(store.get(legacyBase)?.has('manifest.json'))
    assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-namespace-migrate'])
  } finally {
    await harness.cleanup()
  }
})

test('多通道：GET 列已配置通道；POST 按 channel 预览/迁移非活动通道并校验 channel 错误码', async () => {
  const harness = await makeHarness()
  try {
    const root = await mkdtemp(join(tmpdir(), 'dsh-cm-ns-multi-route-'))
    try {
      const bare = join(root, 'remote.git')
      const seed = join(root, 'seed')
      const git = (cwd: string, args: string[]): string => memGit.gitSync(cwd, args)
      git(root, ['init', '--bare', bare])
      git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
      git(root, ['init', '-b', 'main', seed])
      git(seed, ['config', 'user.name', 'T'])
      git(seed, ['config', 'user.email', 't@e'])
      git(seed, ['remote', 'add', 'origin', bare])
      await mkdir(join(seed, 'snapshots'), { recursive: true })
      await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":1}\n')
      git(seed, ['add', '.'])
      git(seed, ['commit', '-m', 'main'])
      git(seed, ['push', 'origin', 'main'])

      const store = new Map<string, Map<string, Uint8Array>>()
      const bucket = (loc: string): Map<string, Uint8Array> => {
        let b = store.get(loc)
        if (b === undefined) { b = new Map(); store.set(loc, b) }
        return b
      }
      const legacyBase = 'https://dav.example.com/dav/v2'
      const unifiedBase = 'https://dav.example.com/dav/dsh-config-manager/objects'
      bucket(legacyBase).set('manifest.json', new TextEncoder().encode('{"m":1}\n'))
      bucket(legacyBase).set('settings.json', new TextEncoder().encode('{"s":1}\n'))
      const factory = (spec: ProviderSpec): SyncProvider => {
        const loc = spec.kind === 'webdav' ? (spec.baseUrl ?? '') : 'other'
        return {
          id: `fake:${loc}`,
          kind: spec.kind,
          capabilities: new Set(['list', 'read', 'write', 'delete']),
          async connect() {},
          async list() { return [...(store.get(loc) ?? new Map()).entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) },
          async listDetailed() {
            if (!store.has(loc)) return { kind: 'missing' }
            return { kind: 'ok', objects: [...bucket(loc).entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) }
          },
          async read(ref: RemoteObjectRef) {
            const bytes = store.get(loc)?.get(ref.key)
            if (bytes === undefined) throw new SyncTransportError('missing', { kind: 'notfound', retryable: false })
            return bytes
          },
          async write(key: string, bytes: Uint8Array, opts?: { ifNoneMatch?: string }) {
            const b = bucket(loc)
            if (opts?.ifNoneMatch === '*' && b.has(key)) throw new SyncTransportError('conflict', { kind: 'conflict', retryable: false })
            b.set(key, bytes)
            return { key, size: bytes.byteLength }
          },
          async remove() {},
          async getVersion() { return undefined },
          async checkIntegrity() { return 'ok' },
        } as unknown as SyncProvider
      }
      await writeFile(join(harness.syncDir, 'sync-config.json'), JSON.stringify({
        schemaVersion: 5, transport: 'git',
        git: { repoUrl: bare },
        webdav: { url: 'https://dav.example.com/dav' },
      }), 'utf8')
      const invalidations: string[] = []
      const runHost = {
        enqueue: async () => [],
        runOnce: async () => ({ kind: 'busy' }),
        invalidateRuntime: (reason: string) => { invalidations.push(reason) },
      }
      const env = { ...(harness.env as Record<string, unknown>), syncV2Run: runHost, gitExec: memGit.exec, providerFactory: (spec: ProviderSpec) => spec.kind === 'git' ? memFactory(spec) : factory(spec) } as never
      const route = routeByPath(syncV2Routes(env), '/api/dsh-config-manager/sync/v2/namespace')

      const getRes = await call(route, fakeRequest({ method: 'GET' }))
      assert.equal(getRes.status, 200)
      const views = (getRes.body['data'] as { views: Array<{ channel: string; mode: string; legacy?: { canMigrate: boolean } | null }> }).views
      assert.deepEqual(views.map((v) => v.channel), ['git', 'webdav'])
      assert.equal(views[0]?.mode, 'unified')
      assert.equal(views[1]?.mode, 'legacy')
      assert.equal(views[1]?.legacy?.canMigrate, true)

      // 非活动通道 WebDAV：preview 只读、apply 过写门并失效 runtime
      const preview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview', channel: 'webdav' }) }))
      assert.equal(preview.status, 200)
      const previewData = preview.body['data'] as { planId: string; channel: string; status: string }
      assert.equal(previewData.channel, 'webdav')
      assert.equal(previewData.status, 'ready')
      assert.equal(harness.gates.length, 0)
      const applied = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-apply', planId: previewData.planId, channel: 'webdav' }) }))
      assert.equal(applied.status, 200)
      assert.equal((applied.body['data'] as { migrated: boolean; channel: string }).migrated, true)
      assert.equal((applied.body['data'] as { channel: string }).channel, 'webdav')
      assert.deepEqual(invalidations, ['namespace-migrated'])
      assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-namespace-migrate'])
      assert.ok(bucket(unifiedBase).has('manifest.json'))
      assert.ok(bucket(legacyBase).has('manifest.json'))
      // 迁移后重新解析走新位置（unified），不再停留在 legacy
      const afterGet = await call(route, fakeRequest({ method: 'GET' }))
      assert.equal(afterGet.status, 200)
      const afterViews = (afterGet.body['data'] as { views: Array<{ channel: string; mode: string }> }).views
      assert.deepEqual(afterViews.map((v) => v.channel), ['git', 'webdav'])
      assert.equal(afterViews[1]?.mode, 'unified')

      // 非活动通道 Git 使用自己的配置（此仓库无旧带 v2 分支 → legacy-missing）
      const gitPreview = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview', channel: 'git' }) }))
      assert.equal(gitPreview.status, 200)
      const gitPreviewData = gitPreview.body['data'] as { planId: string; channel: string; status: string; blockedReason?: string }
      assert.equal(gitPreviewData.channel, 'git')
      assert.equal(gitPreviewData.status, 'blocked')
      assert.equal(gitPreviewData.blockedReason, 'legacy-missing')
      // planId 绑通道：拿 git 的 planId 去 apply webdav → 409 plan-changed
      const mismatch = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-apply', planId: gitPreviewData.planId, channel: 'webdav' }) }))
      assert.equal(mismatch.status, 409)
      assert.equal(mismatch.body['detail'], 'plan-changed')
      assert.equal(harness.gates.length, 2, 'plan-changed 仍在写门内比对')

      // 未配置通道 → 400 channel-unconfigured；非法 channel（空串）→ 400 invalid-request
      const unconfigured = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview', channel: 's3' }) }))
      assert.equal(unconfigured.status, 400)
      assert.equal(unconfigured.body['reason'], 'invalid-request')
      assert.equal(unconfigured.body['detail'], 'channel-unconfigured')
      const badChannel = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview', channel: '' }) }))
      assert.equal(badChannel.status, 400)
      assert.equal(badChannel.body['reason'], 'invalid-request')

      // 配置 Gist 后显式 gist → 400 channel-unsupported
      await writeSyncConfig(harness.syncDir, { schemaVersion: 2, transport: 'gist', gist: { gistId: 'aa5a315d61ae9438b18d' } })
      const gist = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'migrate-preview', channel: 'gist' }) }))
      assert.equal(gist.status, 400)
      assert.equal(gist.body['reason'], 'invalid-request')
      assert.equal(gist.body['detail'], 'channel-unsupported')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  } finally {
    await harness.cleanup()
  }
})

test('baseline 归属：diff unowned+未初始化返回 baseline-unowned；reset 写门/plan-changed/归档/runtime 失效', async () => {
  const harness = await makeHarness()
  try {
    const root = await mkdtemp(join(tmpdir(), 'dsh-cm-ns-baseline-route-'))
    try {
      const bare = join(root, 'remote.git')
      const seed = join(root, 'seed')
      const git = (cwd: string, args: string[]): string => memGit.gitSync(cwd, args)
      git(root, ['init', '--bare', bare])
      git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
      git(root, ['init', '-b', 'main', seed])
      git(seed, ['config', 'user.name', 'T'])
      git(seed, ['config', 'user.email', 't@e'])
      git(seed, ['remote', 'add', 'origin', bare])
      await mkdir(join(seed, 'snapshots'), { recursive: true })
      await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":1}\n')
      git(seed, ['add', '.'])
      git(seed, ['commit', '-m', 'main'])
      git(seed, ['push', 'origin', 'main'])
      await writeFile(join(harness.syncDir, 'sync-config.json'), JSON.stringify({
        schemaVersion: 5, transport: 'git', git: { repoUrl: bare },
      }), 'utf8')
      const hash = `sha256:${'a'.repeat(64)}`
      await createBaselineStore({ syncDir: harness.syncDir }).write('default', {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: 'default',
        generation: 1,
        parentGeneration: null,
        createdAt: '2026-12-03T00:00:00.000Z',
        deviceId: 'device-a',
        providerId: 'provider-a',
        objects: { 'a.md': { path: 'a.md', hash, size: 8, kind: 'file' } },
        sections: {},
        tombstones: {},
        capabilitiesUsed: ['list', 'read'],
      } as never)
      const invalidations: string[] = []
      const runHost = {
        enqueue: async () => [],
        runOnce: async () => ({ kind: 'busy' }),
        invalidateRuntime: (reason: string) => { invalidations.push(reason) },
      }
      const env = { ...(harness.env as Record<string, unknown>), syncV2Run: runHost, gitExec: memGit.exec, providerFactory: memFactory } as never
      const routes = syncV2Routes(env)
      const nsRoute = routeByPath(routes, '/api/dsh-config-manager/sync/v2/namespace')
      const diffRoute = routeByPath(routes, '/api/dsh-config-manager/sync/v2/diff')

      const diff = await call(diffRoute, fakeRequest({ method: 'POST', body: JSON.stringify({}) }))
      assert.equal(diff.status, 409)
      assert.equal(diff.body['available'], false)
      assert.equal(diff.body['reason'], 'baseline-unowned')
      assert.equal(diff.body['detail'], 'origin-unknown')

      const preview = await call(nsRoute, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'baseline-reset-preview', channel: 'git' }) }))
      assert.equal(preview.status, 200)
      const previewData = preview.body['data'] as { status: string; planId?: string; channel: string }
      assert.equal(previewData.channel, 'git')
      assert.equal(previewData.status, 'ready')
      assert.equal(typeof previewData.planId, 'string')

      const stale = await call(nsRoute, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'baseline-reset-apply', planId: 'sha256:deadbeef', channel: 'git' }) }))
      assert.equal(stale.status, 409)
      assert.equal(stale.body['detail'], 'plan-changed')

      const applied = await call(nsRoute, fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'baseline-reset-apply', planId: previewData.planId, channel: 'git' }) }))
      assert.equal(applied.status, 200)
      assert.deepEqual(applied.body['data'], { channel: 'git', status: 'reset', reset: true })
      assert.deepEqual(invalidations, ['baseline-reset'])
      assert.deepEqual(harness.gates.map((g) => g.op), ['sync-v2-baseline-reset', 'sync-v2-baseline-reset'])
      const archived = await readdir(join(harness.syncDir, 'v2', 'baseline', 'archive'))
      assert.equal(archived.filter((name) => name.startsWith('default.') && !name.startsWith('default.compat.')).length, 1)
      const mainTree = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n')
      assert.equal(mainTree.includes('objects/manifest.json'), false)

      const after = await call(nsRoute, fakeRequest({ method: 'GET' }))
      const views = (after.body['data'] as { views: Array<{ baseline: string; initialized: boolean }> }).views
      assert.equal(views[0]?.baseline, 'none')
      assert.equal(views[0]?.initialized, false)

      // unowned + 远端已有 v2 清单：不返回 baseline-unowned，按无 baseline 继续（无引擎时为既有 engine-not-implemented）
      await createBaselineStore({ syncDir: harness.syncDir }).write('default', {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: 'default',
        generation: 1,
        parentGeneration: null,
        createdAt: '2026-12-03T00:00:00.000Z',
        deviceId: 'device-a',
        providerId: 'provider-a',
        objects: { 'a.md': { path: 'a.md', hash, size: 8, kind: 'file' } },
        sections: {},
        tombstones: {},
        capabilitiesUsed: ['list', 'read'],
      } as never)
      await mkdir(join(seed, 'objects'), { recursive: true })
      await writeFile(join(seed, 'objects', 'manifest.json'), '{"v2":1}\n')
      git(seed, ['add', '.'])
      git(seed, ['commit', '-m', 'v2'])
      git(seed, ['push', 'origin', 'main'])
      const diffWithV2 = await call(diffRoute, fakeRequest({ method: 'POST', body: JSON.stringify({}) }))
      assert.notEqual(diffWithV2.body['reason'], 'baseline-unowned')
      assert.notEqual(diffWithV2.body['detail'], 'origin-unknown')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  } finally {
    await harness.cleanup()
  }
})
