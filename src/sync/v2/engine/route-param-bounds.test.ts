/**
 * T7/S-31：路由参数严格校验与只读路径零写盘。
 *
 * 覆盖：`/versions` limit 严格整数 + 上界；`/run` maxTasks 上界/非法 400；sections 重复/空/非法
 * 一律 400（/run 与 /migration）；`/diff` groupId 非法类型/空白/超长/控制字符被拒且不触发扫描；
 * 只读 GET/POST 路径前后目录树与 mtime 不变；成功响应字段保持兼容。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { syncV2Routes } from '../../../routes/sync-v2.ts'
import { routeSpecOf } from '../../../routes/kit.ts'
import type { WebRoute } from '../../../routes/kit.ts'
import type { RoutesEnv } from '../../../routes/context.ts'
import { SyncV2NotFoundError } from '../../../ui/sync-v2/availability.ts'
import { SYNC_V2_DIFF_CLASSES } from '../view-types.ts'
import { createSyncV2Engine } from './port.ts'
import type { SyncV2EnginePort } from './port.ts'
import { createSyncV2DiffSource } from './diff-source.ts'
import { makeManifest } from '../coordinator/test-fixtures.ts'

/* ------------------------------------------------------------------ 工具 */

const PATH_TASKS = '/api/dsh-config-manager/sync/v2/tasks'
const PATH_DASHBOARD = '/api/dsh-config-manager/sync/v2/dashboard'
const PATH_DIFF = '/api/dsh-config-manager/sync/v2/diff'
const PATH_DEVICES = '/api/dsh-config-manager/sync/v2/devices'
const PATH_CONFLICT = '/api/dsh-config-manager/sync/v2/conflict'
const PATH_UNDO = '/api/dsh-config-manager/sync/v2/undo'
const PATH_RUN = '/api/dsh-config-manager/sync/v2/run'
const PATH_SNAPSHOT_OBJECTS = '/api/dsh-config-manager/sync/v2/snapshot-objects'
const PATH_MIGRATION = '/api/dsh-config-manager/sync/v2/migration'
const PATH_VERSIONS = '/api/dsh-config-manager/sync/v2/versions'

interface Harness {
  root: string
  syncDir: string
  env: RoutesEnv
  cleanup: () => Promise<void>
}

async function makeHarness(engine?: SyncV2EnginePort, run?: unknown): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-route-bounds-'))
  const syncDir = join(root, 'sync')
  await mkdir(syncDir, { recursive: true })
  const env = {
    syncDir,
    msg: (key: string) => key,
    withMutationGate: (_op: string, handler: unknown) => handler,
    ...(engine === undefined ? {} : { syncV2Engine: engine }),
    ...(run === undefined ? {} : { syncV2Run: run }),
  }
  return { root, syncDir, env: env as never, cleanup: () => rm(root, { recursive: true, force: true }) }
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

async function call(
  route: WebRoute,
  request: IncomingMessage,
): Promise<{ status: number; body: Record<string, unknown>; raw: string }> {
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
  await route.handler(request, res as unknown as ServerResponse)
  return { status: state.status, body: JSON.parse(state.body) as Record<string, unknown>, raw: state.body }
}

function fakeEngine(overrides: Partial<SyncV2EnginePort> = {}): SyncV2EnginePort {
  const base: SyncV2EnginePort = {
    listTasks: async () => [],
    getTask: async () => {
      throw new SyncV2NotFoundError('task-not-found: x')
    },
    cancelTask: async () => undefined,
    setPaused: async () => undefined,
    dashboardCounts: async () => ({ localOnly: 0, remoteOnly: 0, conflicts: 0, failedTasks: 0, activeDevices: 0 }),
    previewDiff: async () => [],
    listDevices: async () => [],
    conflictTriple: async () => {
      throw new SyncV2NotFoundError('conflict-not-found: x')
    },
    restoreVersion: async (path, hash) => ({ path, hash, action: 'restored', safetyCopy: null }),
    planUndo: async () => ({ txId: 'tx', restores: [], deletions: [], skipped: [] }),
  }
  return { ...base, ...overrides }
}

function assertInvalidEnvelope(answer: { status: number; body: Record<string, unknown> }, label: string): void {
  assert.equal(answer.status, 400, `${label} 应返回 400（${JSON.stringify(answer.body)}）`)
  assert.equal(answer.body['available'], false, label)
  assert.equal(answer.body['reason'], 'invalid-request', label)
  assert.equal('data' in answer.body, false, `${label} 的 400 不得带 data`)
}

async function treeSnapshot(dir: string): Promise<Record<string, { size: number; mtimeMs: number }>> {
  const out: Record<string, { size: number; mtimeMs: number }> = {}
  async function walk(current: string, prefix: string): Promise<void> {
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const abs = join(current, entry.name)
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(abs, rel)
      } else {
        const info = await stat(abs)
        out[rel] = { size: info.size, mtimeMs: Math.round(info.mtimeMs) }
      }
    }
  }
  await walk(dir, '')
  return out
}

async function writeRouteSnapshot(syncDir: string, snapshotId: string): Promise<void> {
  const dir = join(syncDir, 'snapshots', snapshotId)
  await mkdir(join(dir, 'custom', 'skills'), { recursive: true })
  await mkdir(join(dir, 'config'), { recursive: true })
  await writeFile(join(dir, 'custom', 'skills', 'a.md'), 'alpha', 'utf8')
  await writeFile(join(dir, 'config', 'settings.json'), '{"a":1}', 'utf8')
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id: snapshotId,
      createdAt: '2026-12-08T10:00:00.000Z',
      manifest: { sectionIds: ['skills', 'settings'] },
      sectionHashes: {},
    }),
    'utf8',
  )
}

/* ------------------------------------------------------------- /versions */

test('/versions：limit 严格整数且有上界（abc/0/9999/101/1.5/10abc/-1/1e2/01 全部 400）', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_VERSIONS)
    const bad = ['abc', '0', '9999', '101', '1.5', '10abc', '-1', '1e2', '01', '1.0', ' 10', '']
    for (const limit of bad) {
      const answer = await call(
        route,
        fakeRequest({ method: 'GET', url: PATH_VERSIONS + '?limit=' + encodeURIComponent(limit) }),
      )
      assertInvalidEnvelope(answer, `limit=${JSON.stringify(limit)}`)
      assert.match(String(answer.body['detail']), /integer/, 'detail 说明整数范围')
    }
    // fetch 只接受缺省/0/1
    for (const fetchValue of ['2', 'true', 'no']) {
      const answer = await call(
        route,
        fakeRequest({ method: 'GET', url: PATH_VERSIONS + '?fetch=' + fetchValue }),
      )
      assertInvalidEnvelope(answer, `fetch=${fetchValue}`)
    }
  } finally {
    await harness.cleanup()
  }
})

test('/versions：合法 limit（1/100/缺省）与 fetch=0/1 不被参数门拒绝', async () => {
  const harness = await makeHarness()
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_VERSIONS)
    for (const url of [
      PATH_VERSIONS,
      PATH_VERSIONS + '?limit=1',
      PATH_VERSIONS + '?limit=100',
      PATH_VERSIONS + '?limit=10&fetch=0',
      PATH_VERSIONS + '?limit=100&fetch=1',
    ]) {
      const answer = await call(route, fakeRequest({ method: 'GET', url }))
      assert.notEqual(answer.status, 400, `${url} 合法参数不得 400`)
      assert.notEqual(answer.body['reason'], 'invalid-request', url)
      // 未配置通道时保持既有 501 engine-not-implemented 语义（响应字段不变）。
      assert.equal(answer.status, 501)
    }
  } finally {
    await harness.cleanup()
  }
})

/* ------------------------------------------------------------------ /run */

test('/run：maxTasks 上界 1..64，非法/越界值 400 且不入队、不跑轮', async () => {
  let enqueued = 0
  let rounds = 0
  const run = {
    enqueue: async () => {
      enqueued += 1
      return []
    },
    runOnce: async () => {
      rounds += 1
      return { kind: 'busy' as const }
    },
  }
  const harness = await makeHarness(undefined, run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    for (const maxTasks of [0, -1, 1.5, 65, 1e9, '3', 'many', null, true]) {
      const answer = await call(
        route,
        fakeRequest({
          method: 'POST',
          body: JSON.stringify({ action: 'run', sections: ['settings'], maxTasks }),
        }),
      )
      assertInvalidEnvelope(answer, `maxTasks=${JSON.stringify(maxTasks)}`)
    }
    assert.equal(enqueued, 0, '非法 maxTasks 时一个任务都不许入队')
    assert.equal(rounds, 0, '非法 maxTasks 时不得开跑')
  } finally {
    await harness.cleanup()
  }
})

test('/run：maxTasks 边界合法值 1 与 64 原样传给运行时', async () => {
  const seen: Array<number | undefined> = []
  const run = {
    enqueue: async (intent: { readonly sections: readonly string[] }) =>
      intent.sections.map((section, index) => ({ id: `${section}-${index}` })),
    runOnce: async (options?: { readonly maxTasks?: number }) => {
      seen.push(options?.maxTasks)
      return { kind: 'busy' as const }
    },
  }
  const harness = await makeHarness(undefined, run)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    for (const maxTasks of [1, 64]) {
      const answer = await call(
        route,
        fakeRequest({
          method: 'POST',
          body: JSON.stringify({ action: 'run', sections: ['settings'], maxTasks }),
        }),
      )
      assert.equal(answer.status, 200, answer.raw)
    }
    assert.deepEqual(seen, [1, 64])
  } finally {
    await harness.cleanup()
  }
})

test('/run 与 /migration：sections 重复/空白/非法被 400 拒绝，且不入队', async () => {
  let enqueued = 0
  const run = {
    enqueue: async () => {
      enqueued += 1
      return []
    },
    runOnce: async () => ({ kind: 'busy' as const }),
  }
  const harness = await makeHarness(fakeEngine(), run)
  try {
    const runRoute = routeByPath(syncV2Routes(harness.env), PATH_RUN)
    const badRunSections = [
      ['settings', 'settings'],
      ['settings', ' settings '],
      ['skills', 'settings', 'skills'],
      ['   '],
      ['pluginFiles'],
      ['not-a-section'],
    ]
    for (const sections of badRunSections) {
      const answer = await call(
        runRoute,
        fakeRequest({ method: 'POST', body: JSON.stringify({ action: 'enqueue', sections }) }),
      )
      assertInvalidEnvelope(answer, `/run sections=${JSON.stringify(sections)}`)
    }
    assert.equal(enqueued, 0, '非法 sections 时一个任务都不许入队')

    const migrationRoute = routeByPath(syncV2Routes(harness.env), PATH_MIGRATION)
    for (const sections of [
      ['settings', 'settings'],
      ['settings', ' settings '],
      [''],
      ['not-a-section'],
      ['pluginFiles'],
    ]) {
      const answer = await call(
        migrationRoute,
        fakeRequest({
          method: 'POST',
          body: JSON.stringify({ action: 'run', planId: 'migration-plan-1', sections }),
        }),
      )
      assertInvalidEnvelope(answer, `/migration sections=${JSON.stringify(sections)}`)
    }
    const longPlan = await call(
      migrationRoute,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({ action: 'run', planId: 'p'.repeat(257), sections: ['settings'] }),
      }),
    )
    assertInvalidEnvelope(longPlan, 'migration planId 超长')
  } finally {
    await harness.cleanup()
  }
})

/* ----------------------------------------------------------------- /diff */

function countingDiff() {
  let scans = 0
  let observations = 0
  const source = createSyncV2DiffSource({
    scanLocal: async () => {
      scans += 1
      return {
        manifest: makeManifest({ objects: 2 }),
        unreadable: [],
        stats: { objects: 2, bytes: 16 },
      }
    },
    observeRemote: async () => {
      observations += 1
      return { status: 'ok', manifest: makeManifest({ objects: 0 }), objects: [] }
    },
    encrypted: () => false,
    baseline: { read: async () => null },
  })
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    diff: source,
  }) as unknown as SyncV2EnginePort
  return { engine, counts: () => ({ scans, observations }) }
}

test('/diff：groupId 非法类型/空白/超长/控制字符被 400 拒绝且不触发扫描', async () => {
  const { engine, counts } = countingDiff()
  const harness = await makeHarness(engine)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DIFF)
    const bodies: unknown[] = [
      { groupId: '   ' },
      { groupId: '' },
      { groupId: '\t\n' },
      { groupId: 42 },
      { groupId: true },
      { groupId: [] },
      { groupId: {} },
      { groupId: 'g'.repeat(201) },
      { groupId: 'g\u0000h' },
      { groupId: 'g\nh' },
    ]
    for (const body of bodies) {
      const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify(body) }))
      assertInvalidEnvelope(answer, `groupId body=${JSON.stringify(body)}`)
    }
    assert.deepEqual(counts(), { scans: 0, observations: 0 }, '非法 groupId 不得触发本机扫描/远端观测')
  } finally {
    await harness.cleanup()
  }
})

test('/diff：合法 groupId 仍走完整链路且成功响应字段向后兼容', async () => {
  const { engine, counts } = countingDiff()
  const harness = await makeHarness(engine)
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_DIFF)
    for (const body of [{}, { groupId: null }, { groupId: '  g-1  ' }]) {
      const answer = await call(route, fakeRequest({ method: 'POST', body: JSON.stringify(body) }))
      assert.equal(answer.status, 200, answer.raw)
      assert.equal(answer.body['available'], true)
      const data = answer.body['data'] as {
        total: number
        byClass: Record<string, number>
        entries: Array<{ path: string; class: string }>
      }
      assert.equal(data.total, 2)
      assert.deepEqual(Object.keys(data.byClass).sort(), [...SYNC_V2_DIFF_CLASSES].sort())
      assert.equal(data.entries.length, 2)
    }
    assert.deepEqual(counts(), { scans: 3, observations: 3 })
  } finally {
    await harness.cleanup()
  }
})

/* ------------------------------------------------------- 只读路径零写盘 */

test('只读 GET/POST 路径不写盘：前后目录树与 mtime 完全一致', async () => {
  const harness = await makeHarness(fakeEngine({ listUndoTxs: async () => ({ txs: [], nextCursor: null }), listConflicts: async () => [] }))
  try {
    await writeRouteSnapshot(harness.syncDir, 'snap-ok')
    const before = await treeSnapshot(harness.root)
    const routes = syncV2Routes(harness.env)
    const calls: Array<{ path: string; method: string; body?: string; url?: string }> = [
      { path: PATH_TASKS, method: 'GET', url: PATH_TASKS },
      { path: PATH_DASHBOARD, method: 'GET', url: PATH_DASHBOARD },
      { path: PATH_DEVICES, method: 'GET', url: PATH_DEVICES },
      { path: PATH_CONFLICT, method: 'POST', body: JSON.stringify({ action: 'list' }) },
      { path: PATH_UNDO, method: 'POST', body: JSON.stringify({ action: 'list' }) },
      {
        path: PATH_SNAPSHOT_OBJECTS,
        method: 'GET',
        url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=snap-ok',
      },
      { path: PATH_VERSIONS, method: 'GET', url: PATH_VERSIONS },
      { path: PATH_MIGRATION, method: 'GET', url: PATH_MIGRATION },
      { path: PATH_DIFF, method: 'POST', body: JSON.stringify({ groupId: '   ' }) },
    ]
    for (const item of calls) {
      const route = routeByPath(routes, item.path)
      const answer = await call(
        route,
        fakeRequest({
          method: item.method,
          ...(item.body === undefined ? {} : { body: item.body }),
          ...(item.url === undefined ? {} : { url: item.url }),
        }),
      )
      assert.ok(answer.status > 0, `${item.method} ${item.path} 必须有响应`)
    }
    // /diff 失败路径（引擎抛错）也不得写缓存
    const failingEnv = {
      ...harness.env,
      syncV2Engine: fakeEngine({
        previewDiff: async () => {
          throw new Error('simulated remote failure')
        },
      }),
    } as unknown as RoutesEnv
    const failing = await call(
      routeByPath(syncV2Routes(failingEnv), PATH_DIFF),
      fakeRequest({ method: 'POST', body: '{}' }),
    )
    assert.equal(failing.status, 503)

    assert.deepEqual(await treeSnapshot(harness.root), before, '只读路径前后目录树/文件大小/mtime 必须完全一致')
  } finally {
    await harness.cleanup()
  }
})

test('POST /diff 成功路径只写既有文档化的 diff 概览缓存，不触碰其它文件', async () => {
  const harness = await makeHarness(fakeEngine({
    previewDiff: async () => [{ path: 'a.json', class: 'local-only' }],
  }))
  try {
    await writeRouteSnapshot(harness.syncDir, 'snap-ok')
    const before = await treeSnapshot(harness.root)
    const route = routeByPath(syncV2Routes(harness.env), PATH_DIFF)
    const answer = await call(route, fakeRequest({ method: 'POST', body: '{}' }))
    assert.equal(answer.status, 200, answer.raw)
    const after = await treeSnapshot(harness.root)
    const added = Object.keys(after).filter((key) => !(key in before))
    // 既有文档化行为（sync.md / sync-v2-api-v1.md）：fresh 结果写 `<syncDir>/v2/diff-overview-cache.json`。
    assert.deepEqual(added, ['sync/v2/diff-overview-cache.json'])
    for (const key of Object.keys(before)) {
      assert.deepEqual(after[key], before[key], `${key} 不得被只读请求改动`)
    }
  } finally {
    await harness.cleanup()
  }
})

test('错误详情回显调用方输入时脱敏：非法 state 含路径不回显原文', async () => {
  const harness = await makeHarness(fakeEngine())
  try {
    const route = routeByPath(syncV2Routes(harness.env), PATH_TASKS)
    const leaked = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_TASKS + '?state=' + encodeURIComponent('C:\\secret\\tasks') }),
    )
    assert.equal(leaked.status, 400)
    assert.equal(leaked.body['detail'], 'unknown task state: <invalid>')
    assert.equal(leaked.raw.includes('secret'), false)
    // 既有安全回显保持（bogus 是短 ASCII token）
    const safe = await call(route, fakeRequest({ method: 'GET', url: PATH_TASKS + '?state=bogus' }))
    assert.equal(safe.status, 400)
    assert.equal(safe.body['detail'], 'unknown task state: bogus')
  } finally {
    await harness.cleanup()
  }
})
