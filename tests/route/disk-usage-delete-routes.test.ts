/**
 * POST /api/dsh-config-manager/disk-usage/delete：统一「占用与删除」页宿主侧路由契约。
 *
 * 验证：
 *  - 400 校验、preview 只读且与 GET /disk-usage 同源、不触发写门；
 *  - apply 经 withMutationGate('disk-usage-delete', ..., { journaled: false })，plan-changed 409 零删除；
 *  - 成功后 fresh report + 缓存 seed；失败项逐项返回；旧 cleanup 行为不被改动；
 *  - 运行态：本次 operation run 不误判自己、其它活跃 run 拒绝、sync 队列/轮次拒绝、
 *    locks / 未决 transactions 拒绝。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { backupRoutes, clearDiskUsageCache } from '../../src/routes/backup.ts'
import { routeSpecOf, type WebRoute } from '../../src/routes/kit.ts'
import { RunRegistry, trackOperation } from '../../src/core/run-registry.ts'
import { EnvironmentLockManager, runWithMutationLock } from '../../src/utils/env-lock.ts'

interface Harness {
  root: string
  dirs: {
    exportsDir: string
    snapshotsDir: string
    tmpDir: string
    marketDir: string
    syncDir: string
  }
  env: Record<string, unknown>
  write: (rel: string, bytes?: number) => Promise<void>
  exists: (rel: string) => Promise<boolean>
  gateCalls: Array<{ op: string; opts: unknown }>
  setBlocked: (blocked: boolean) => void
  cleanup: () => Promise<void>
}

interface EnvOptions {
  runs?: RunRegistry
  syncV2Engine?: unknown
  syncV2Run?: unknown
  omitSyncEngine?: boolean
  omitSyncRun?: boolean
  lockInstanceId?: string
  withRuns?: boolean
}

async function makeHarness(opts: EnvOptions = {}): Promise<Harness> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-disk-delete-route-'))
  const exportsDir = path.join(root, 'exports')
  const snapshotsDir = path.join(root, 'snapshots')
  const tmpDir = path.join(root, 'tmp')
  const marketDir = path.join(root, 'market')
  const syncDir = path.join(root, 'sync')
  const dirs = { exportsDir, snapshotsDir, tmpDir, marketDir, syncDir }
  for (const dir of [
    exportsDir, snapshotsDir, tmpDir, syncDir,
    path.join(marketDir, 'cache'), path.join(marketDir, 'work'),
    path.join(root, 'logs'), path.join(root, 'boot-state'), path.join(root, 'migration-history'),
    path.join(root, 'transactions'), path.join(root, 'locks'), path.join(root, 'vault'),
    path.join(root, 'rollback-points'), path.join(root, 'checkpoints'),
  ]) {
    await fs.mkdir(dir, { recursive: true })
  }
  const gateCalls: Array<{ op: string; opts: unknown }> = []
  let blocked = false
  const runs = opts.runs ?? (opts.withRuns === false ? undefined : new RunRegistry())
  const withMutationGate = (op: string, handler: Function, gateOpts?: unknown) =>
    async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      gateCalls.push({ op, opts: gateOpts })
      if (blocked) {
        res.writeHead(423, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: 'blocked by test gate', code: 'mutation-locked' }))
        return
      }
      const lockCtx = opts.lockInstanceId === undefined
        ? undefined
        : { token: { tokenId: 't', managerId: 'm', instanceId: opts.lockInstanceId, acquiredAt: 0 } }
      if (runs !== undefined) {
        await trackOperation(runs, op, async () => {
          await handler(req, res, lockCtx)
        })
      } else {
        await handler(req, res, lockCtx)
      }
    }
  const env: Record<string, unknown> = {
    dataDir: root,
    exportsDir,
    snapshotsDir,
    tmpDir,
    marketDir,
    syncDir,
    syncRootDir: syncDir,
    withMutationGate,
    runs,
  }
  if (opts.omitSyncEngine !== true) {
    env.syncV2Engine = opts.syncV2Engine ?? { listTasks: async () => [] }
  }
  if (opts.omitSyncRun !== true) {
    env.syncV2Run = opts.syncV2Run ?? { isRunning: () => false }
  }
  const write = async (rel: string, bytes = 8): Promise<void> => {
    const target = path.join(root, rel)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, Buffer.alloc(bytes, 5))
  }
  const exists = async (rel: string): Promise<boolean> => {
    try {
      await fs.lstat(path.join(root, rel))
      return true
    } catch {
      return false
    }
  }
  return {
    root,
    dirs,
    env,
    write,
    exists,
    gateCalls,
    setBlocked: (value) => { blocked = value },
    cleanup: async () => {
      clearDiskUsageCache()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}

function routeByPath(routes: WebRoute[], p: string): WebRoute {
  const found = routes.find((r) => routeSpecOf(r)?.path === p)
  assert.ok(found !== undefined, '路由缺失: ' + p)
  return found
}

function fakeRequest(body?: string): IncomingMessage {
  return {
    method: 'POST',
    url: '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (body !== undefined) yield Buffer.from(body, 'utf8')
    },
  } as unknown as IncomingMessage
}

function fakeResponse(): { res: ServerResponse; status: () => number; json: () => Record<string, unknown> } {
  const state = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) { state.status = status; this.headersSent = true; return this },
    end(payload?: string) { state.body = payload ?? ''; return this },
  }
  return {
    res: res as unknown as ServerResponse,
    status: () => state.status,
    json: () => JSON.parse(state.body) as Record<string, unknown>,
  }
}

async function post(route: WebRoute, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = fakeResponse()
  await route.handler(fakeRequest(JSON.stringify(body)), res.res)
  return { status: res.status(), json: res.json() }
}

async function previewOf(route: WebRoute, areas: string[]): Promise<{
  ok: boolean
  planId: string
  totalBytes: number
  items: Array<{ id: string; bytes: number; fileCount: number }>
}> {
  const out = await post(route, { action: 'preview', areas })
  assert.equal(out.status, 200, 'preview 应 200: ' + JSON.stringify(out.json))
  return out.json as never
}

async function applyOf(route: WebRoute, planId: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return post(route, { action: 'apply', planId })
}

test('参数校验：非法 JSON / 未知 action / 未知区 / 空数组 / 缺 planId → 400 零写入且不进写门', async () => {
  const h = await makeHarness()
  try {
    await h.write('tmp/keep.bin', 9)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const badBodies: string[] = [
      '{oops',
      '[]',
      'null',
      '{}',
      '{"action":"nope","areas":["tmp"]}',
      '{"action":"preview"}',
      '{"action":"preview","areas":[]}',
      '{"action":"preview","areas":"tmp"}',
      '{"action":"preview","areas":["tmp","nope"]}',
      '{"action":"preview","areas":[1]}',
      '{"action":"apply"}',
      '{"action":"apply","planId":""}',
      '{"action":"apply","planId":42}',
    ]
    for (const raw of badBodies) {
      const res = fakeResponse()
      await route.handler(fakeRequest(raw), res.res)
      assert.equal(res.status(), 400, '应 400: ' + raw)
      const body = res.json()
      assert.equal(typeof body['error'], 'string', '错误体应为 {error}: ' + raw)
    }
    assert.equal(h.gateCalls.length, 0, '400 校验必须在写门之外，不占锁')
    assert.equal(await h.exists('tmp/keep.bin'), true, '非法请求零写入')
  } finally {
    await h.cleanup()
  }
})

test('preview：只读零写入、不过写门；items 与 GET /disk-usage 同源；planId 可重复', async () => {
  const h = await makeHarness()
  try {
    await h.write('tmp/a.bin', 10)
    await h.write('exports/a.zip', 20)
    await h.write('checkpoints/old.bin', 30)
    await h.write('sync/sync-config.json', 40)
    await h.write('sync-profiles/web/keep.json', 50)
    const routes = backupRoutes(h.env as never)
    const deleteRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage/delete')
    const diskRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage')

    const preview = await previewOf(deleteRoute, ['tmp', 'exports', 'sync', 'legacy-checkpoints'])
    assert.equal(preview.ok, true)
    assert.equal(typeof preview.planId, 'string')
    assert.deepEqual(preview.items.map((item) => item.id), ['exports', 'sync', 'tmp', 'legacy-checkpoints'])
    assert.equal(preview.totalBytes, 10 + 20 + 40 + 30)
    assert.equal(preview.items.find((item) => item.id === 'legacy-checkpoints')?.bytes, 30)
    assert.equal(h.gateCalls.length, 0, 'preview 不得调用写门')

    // GET /disk-usage 同源：tmp/exports/sync 与报告一致；legacy 在 legacy[] 中
    const res = fakeResponse()
    const req = {
      method: 'GET',
      url: '/?fresh=1',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080' },
      async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {},
    } as unknown as IncomingMessage
    await diskRoute.handler(req, res.res)
    assert.equal(res.status(), 200)
    const report = (res.json() as { report: { areas: Record<string, { sizeBytes: number }>; legacy: Array<{ id: string; sizeBytes: number }> } }).report
    assert.equal(preview.items.find((item) => item.id === 'tmp')?.bytes, report.areas['tmp']?.sizeBytes)
    assert.equal(preview.items.find((item) => item.id === 'exports')?.bytes, report.areas['exports']?.sizeBytes)
    assert.equal(preview.items.find((item) => item.id === 'sync')?.bytes, report.areas['sync']?.sizeBytes)
    assert.equal(preview.items.find((item) => item.id === 'legacy-checkpoints')?.bytes, report.legacy[0]?.sizeBytes)

    const second = await previewOf(deleteRoute, ['legacy-checkpoints', 'sync', 'exports', 'tmp'])
    assert.equal(second.planId, preview.planId)
    // 只读：文件仍在
    assert.equal(await h.exists('tmp/a.bin'), true)
    assert.equal(await h.exists('checkpoints/old.bin'), true)
    assert.equal(await h.exists('sync/sync-config.json'), true)
  } finally {
    await h.cleanup()
  }
})

test('apply 成功：过写门且 journaled:false；删各区内容、fresh report、缓存 seed、sync-profiles 不动', async () => {
  const h = await makeHarness()
  try {
    await h.write('tmp/a.bin', 10)
    await h.write('exports/a.zip', 20)
    await h.write('checkpoints/old.bin', 30)
    await h.write('sync/backup-schedule.json', 6)
    await h.write('sync/sync-config.json', 12)
    await h.write('sync-profiles/web/keep.json', 50)
    await h.write('rollback-points/index.json', 14)
    const routes = backupRoutes(h.env as never)
    const deleteRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage/delete')
    const readRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage')

    // 先让 GET 缓存热起来（旧数字）
    const warmRes = fakeResponse()
    await readRoute.handler({
      method: 'GET', url: '/', socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {},
    } as unknown as IncomingMessage, warmRes.res)
    assert.equal(
      (warmRes.json() as { report: { totalBytes: number } }).report.totalBytes,
      10 + 20 + 6 + 12 + 14,
      '体检统计 13 区，不含 legacy 与 sync-profiles',
    )

    const preview = await previewOf(deleteRoute, ['tmp', 'exports', 'sync', 'legacy-checkpoints', 'rollback-points'])
    const applied = await applyOf(deleteRoute, preview.planId)
    assert.equal(applied.status, 200, JSON.stringify(applied.json))
    assert.equal(applied.json['ok'], true)
    assert.equal(applied.json['freedBytes'], 10 + 20 + 30 + 6 + 12 + 14)
    const items = applied.json['items'] as Array<{ id: string; status: string; freedBytes: number }>
    assert.deepEqual(items, [
      { id: 'exports', status: 'deleted', freedBytes: 20 },
      { id: 'sync', status: 'deleted', freedBytes: 18 },
      { id: 'tmp', status: 'deleted', freedBytes: 10 },
      { id: 'rollback-points', status: 'deleted', freedBytes: 14 },
      { id: 'legacy-checkpoints', status: 'deleted', freedBytes: 30 },
    ])
    const report = applied.json['report'] as {
      totalBytes: number
      areas: Record<string, { sizeBytes: number; unreadable: boolean }>
      legacy: Array<{ id: string; sizeBytes: number; unreadable: boolean }>
    }
    assert.equal(report.areas['tmp']?.sizeBytes, 0)
    assert.equal(report.areas['tmp']?.unreadable, false, '保留空根 → 0 B 而非未统计')
    assert.equal(report.areas['exports']?.sizeBytes, 0)
    assert.equal(report.areas['exports']?.unreadable, false)
    assert.equal(report.areas['sync']?.sizeBytes, 0)
    assert.equal(report.areas['rollback-points']?.sizeBytes, 0)
    assert.equal(report.legacy.find((item) => item.id === 'legacy-checkpoints')?.sizeBytes, 0)
    assert.equal(report.legacy.find((item) => item.id === 'legacy-checkpoints')?.unreadable, false)
    assert.equal(report.totalBytes, 0, '其余区已空；sync-profiles 不在体检区内')

    assert.equal(h.gateCalls.length, 1, 'apply 恰好经一次写门')
    assert.equal(h.gateCalls[0]?.op, 'disk-usage-delete')
    assert.deepEqual(h.gateCalls[0]?.opts, { journaled: false }, '必须 journaled:false，避免删自己的 journal')

    assert.equal(await h.exists('tmp/a.bin'), false)
    assert.equal(await h.exists('exports/a.zip'), false)
    assert.equal(await h.exists('checkpoints/old.bin'), false)
    assert.equal(await h.exists('sync/backup-schedule.json'), false)
    assert.equal(await h.exists('sync/sync-config.json'), false)
    assert.equal(await h.exists('rollback-points/index.json'), false)
    assert.equal(await h.exists('sync-profiles/web/keep.json'), true, 'sync-profiles 绝不可连带删')
    assert.equal((await fs.lstat(path.join(h.dirs.tmpDir))).isDirectory(), true, '区根保留为空目录')
    assert.equal((await fs.lstat(path.join(h.root, 'checkpoints'))).isDirectory(), true)
    assert.deepEqual(await fs.readdir(path.join(h.root, 'checkpoints')), [])

    // 紧接着的普通 GET（不带 fresh）必须命中刚 seed 的新报告，不能回退旧数字
    const afterRes = fakeResponse()
    await readRoute.handler({
      method: 'GET', url: '/', socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {},
    } as unknown as IncomingMessage, afterRes.res)
    const cached = (afterRes.json() as { report: { totalBytes: number; areas: Record<string, { sizeBytes: number }> } }).report
    assert.equal(cached.totalBytes, 0)
    assert.equal(cached.areas['tmp']?.sizeBytes, 0)
  } finally {
    await h.cleanup()
  }
})

test('plan-changed：preview 后盘面变化 / 伪 planId → 409 {error:"plan-changed"} 零删除；写门已进但无删除', async () => {
  const h = await makeHarness()
  try {
    await h.write('tmp/a.bin', 10)
    await h.write('exports/a.zip', 20)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const preview = await previewOf(route, ['tmp', 'exports'])
    await h.write('tmp/new.bin', 4)
    const changed = await applyOf(route, preview.planId)
    assert.equal(changed.status, 409)
    assert.deepEqual(changed.json, { error: 'plan-changed' })
    assert.equal(await h.exists('tmp/a.bin'), true)
    assert.equal(await h.exists('tmp/new.bin'), true)
    assert.equal(await h.exists('exports/a.zip'), true)

    const bogus = await applyOf(route, 'bogus-plan-id')
    assert.equal(bogus.status, 409)
    assert.deepEqual(bogus.json, { error: 'plan-changed' })
    assert.equal(await h.exists('tmp/a.bin'), true)
  } finally {
    await h.cleanup()
  }
})

test('写门被挡（423）时零删除，preview 仍可用', async () => {
  const h = await makeHarness()
  try {
    await h.write('tmp/a.bin', 10)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const preview = await previewOf(route, ['tmp'])
    h.setBlocked(true)
    const blocked = await applyOf(route, preview.planId)
    assert.equal(blocked.status, 423)
    assert.equal(await h.exists('tmp/a.bin'), true, '写门被挡不得执行删除')
    const previewAgain = await previewOf(route, ['tmp'])
    assert.equal(previewAgain.totalBytes, 10, 'preview 不受写门影响')
  } finally {
    await h.cleanup()
  }
})

test('运行态：本次 operation run 不误判自己；其它活跃 run → 逐项 operation-running 零删除', async () => {
  const runs = new RunRegistry()
  const h = await makeHarness({ runs })
  try {
    await h.write('tmp/a.bin', 10)
    await h.write('exports/a.zip', 20)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')

    // 只有本次操作自己的 run（gate 内 trackOperation 注册）→ 正常删除
    const p1 = await previewOf(route, ['tmp'])
    const ok = await applyOf(route, p1.planId)
    assert.equal(ok.status, 200)
    assert.equal((ok.json['items'] as Array<{ status: string }>)[0]?.status, 'deleted')
    assert.equal(await h.exists('tmp/a.bin'), false)
    assert.equal(runs.listActive().length, 0, 'gate 的 operation run 已收尾')

    // 其它活跃 run 存在 → 全部失败 operation-running，不删任何内容
    const other = runs.register('export')
    await h.write('tmp/other.bin', 4)
    const p2 = await previewOf(route, ['tmp', 'exports'])
    const blocked = await applyOf(route, p2.planId)
    assert.equal(blocked.status, 200)
    const items = blocked.json['items'] as Array<{ id: string; status: string; errorCode?: string; freedBytes: number }>
    assert.deepEqual(items, [
      { id: 'exports', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      { id: 'tmp', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ])
    assert.equal(await h.exists('exports/a.zip'), true)
    assert.equal(await h.exists('tmp/other.bin'), true)
    assert.equal(runs.get(other.runId)?.status, 'running')
  } finally {
    await h.cleanup()
  }
})

test('sync 运行态：v2 队列有 queued/running 或 run host isRunning → 仅 sync 失败 operation-running', async () => {
  const h = await makeHarness({
    syncV2Engine: {
      listTasks: async () => [{ id: 't1', state: 'queued' }, { id: 't2', state: 'succeeded' }],
    },
    syncV2Run: { enqueue: async () => [], runOnce: async () => ({ kind: 'busy' }), isRunning: () => false },
  })
  try {
    await h.write('sync/sync-config.json', 9)
    await h.write('tmp/a.bin', 5)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const preview = await previewOf(route, ['tmp', 'sync'])
    const out = await applyOf(route, preview.planId)
    assert.equal(out.status, 200)
    assert.deepEqual(out.json['items'], [
      { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      { id: 'tmp', status: 'deleted', freedBytes: 5 },
    ])
    assert.equal(await h.exists('sync/sync-config.json'), true)
    assert.equal(await h.exists('tmp/a.bin'), false)

    // 队列为空但 run host isRunning → 仍拒绝 sync
    const h2 = await makeHarness({
      syncV2Engine: { listTasks: async () => [] },
      syncV2Run: { enqueue: async () => [], runOnce: async () => ({ kind: 'busy' }), isRunning: () => true },
    })
    try {
      await h2.write('sync/sync-config.json', 9)
      const route2 = routeByPath(backupRoutes(h2.env as never), '/api/dsh-config-manager/disk-usage/delete')
      const p = await previewOf(route2, ['sync'])
      const res = await applyOf(route2, p.planId)
      assert.deepEqual(res.json['items'], [
        { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      ])
      assert.equal(await h2.exists('sync/sync-config.json'), true)
    } finally {
      await h2.cleanup()
    }
  } finally {
    await h.cleanup()
  }
})

test('locks 与 transactions：路由层也恒拒绝并保留现场；tmp 照常删除', async () => {
  const h = await makeHarness({ lockInstanceId: 'own-instance' })
  try {
    await h.write('locks/environment.heartbeat.deadbeef', 14)
    await h.write('transactions/active/11111111-1111-4111-8111-111111111111.json', 18)
    await h.write('tmp/a.bin', 5)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')
    // 预览时只有陈旧残留；随后模拟写门取锁创建当前持有者文件
    const preview = await previewOf(route, ['tmp', 'locks', 'transactions'])
    await h.write('locks/environment.lock', 20)
    await h.write('locks/environment.heartbeat.own-instance', 16)
    const out = await applyOf(route, preview.planId)
    assert.equal(out.status, 200, JSON.stringify(out.json))
    assert.deepEqual(out.json['items'], [
      { id: 'tmp', status: 'deleted', freedBytes: 5 },
      { id: 'transactions', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      { id: 'locks', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ])
    assert.equal(await h.exists('locks/environment.lock'), true)
    assert.equal(await h.exists('locks/environment.heartbeat.own-instance'), true)
    assert.equal(await h.exists('locks/environment.heartbeat.deadbeef'), true)
    assert.equal(await h.exists('transactions/active/11111111-1111-4111-8111-111111111111.json'), true)
    assert.equal(await h.exists('tmp/a.bin'), false)
  } finally {
    await h.cleanup()
  }
})

test('真实 EnvironmentLockManager：写门取锁写入的 locks 文件不影响 planId，locks 项拒绝且锁正常释放', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-disk-delete-reallock-'))
  const lockMgr = new EnvironmentLockManager({
    locksDir: path.join(root, 'locks'),
    heartbeatIntervalMs: 60_000,
    op: 'host',
    target: 'disk-usage-delete',
  })
  try {
    const exportsDir = path.join(root, 'exports')
    const snapshotsDir = path.join(root, 'snapshots')
    const tmpDir = path.join(root, 'tmp')
    const marketDir = path.join(root, 'market')
    const syncDir = path.join(root, 'sync')
    for (const dir of [exportsDir, snapshotsDir, tmpDir, syncDir]) {
      await fs.mkdir(dir, { recursive: true })
    }
    await fs.writeFile(path.join(tmpDir, 'a.bin'), Buffer.alloc(7, 1))
    const withMutationGate = (op: string, handler: Function) =>
      async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
        await runWithMutationLock(lockMgr, { op, isBlocked: () => false }, async (lockCtx) => {
          await handler(req, res, lockCtx ?? undefined)
        })
      }
    const route = routeByPath(backupRoutes({
      dataDir: root,
      exportsDir,
      snapshotsDir,
      tmpDir,
      marketDir,
      syncDir,
      syncRootDir: syncDir,
      withMutationGate,
    } as never), '/api/dsh-config-manager/disk-usage/delete')

    // 预览时 locks 目录尚不存在（或为空）；apply 真实取锁会写入 environment.lock + heartbeat
    const preview = await previewOf(route, ['locks', 'tmp'])
    const out = await applyOf(route, preview.planId)
    assert.equal(out.status, 200, JSON.stringify(out.json))
    assert.deepEqual(out.json['items'], [
      { id: 'tmp', status: 'deleted', freedBytes: 7 },
      { id: 'locks', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ])
    assert.equal(await fs.lstat(path.join(root, 'locks', 'environment.lock')).then(() => true, () => false), false,
      'gate 释放后 environment.lock 应已清理（说明本次删除没有破坏锁协议）')
    assert.equal(lockMgr.isHolding, false)
  } finally {
    await lockMgr.stopHeartbeatAndDrain()
    clearDiskUsageCache()
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('真实 EnvironmentLockManager：apply 只选 tmp 时 report.locks 已排除本次锁文件，缓存与释放后 GET 一致为 0', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-disk-delete-report-lock-'))
  const lockMgr = new EnvironmentLockManager({
    locksDir: path.join(root, 'locks'),
    heartbeatIntervalMs: 60_000,
    op: 'host',
    target: 'disk-usage-delete-report',
  })
  try {
    const exportsDir = path.join(root, 'exports')
    const snapshotsDir = path.join(root, 'snapshots')
    const tmpDir = path.join(root, 'tmp')
    const marketDir = path.join(root, 'market')
    const syncDir = path.join(root, 'sync')
    for (const dir of [exportsDir, snapshotsDir, tmpDir, syncDir]) {
      await fs.mkdir(dir, { recursive: true })
    }
    await fs.writeFile(path.join(tmpDir, 'a.bin'), Buffer.alloc(9, 1))
    const withMutationGate = (op: string, handler: Function) =>
      async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
        await runWithMutationLock(lockMgr, { op, isBlocked: () => false }, async (lockCtx) => {
          await handler(req, res, lockCtx ?? undefined)
        })
      }
    const routes = backupRoutes({
      dataDir: root,
      exportsDir,
      snapshotsDir,
      tmpDir,
      marketDir,
      syncDir,
      syncRootDir: syncDir,
      withMutationGate,
    } as never)
    const deleteRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage/delete')
    const readRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage')

    const preview = await previewOf(deleteRoute, ['tmp'])
    const applied = await applyOf(deleteRoute, preview.planId)
    assert.equal(applied.status, 200, JSON.stringify(applied.json))
    const report = applied.json['report'] as {
      areas: Record<string, { sizeBytes: number; fileCount: number; unreadable: boolean }>
    }
    assert.equal(report.areas['locks']?.sizeBytes, 0, 'apply report 不得包含本次持有者锁文件字节')
    assert.equal(report.areas['locks']?.fileCount, 0, 'apply report 不得包含本次持有者锁文件数')
    assert.equal(report.areas['locks']?.unreadable, false, '锁目录在写门内真实存在 → 不是未统计')
    assert.equal(report.areas['tmp']?.sizeBytes, 0)
    assert.equal(report.areas['tmp']?.unreadable, false)

    // gate 已释放：磁盘上的锁文件确实不存在（locks 目录为空）
    const lockFileExists = await fs.lstat(path.join(root, 'locks', 'environment.lock'))
      .then(() => true, () => false)
    assert.equal(lockFileExists, false)
    assert.equal(lockMgr.isHolding, false)

    // 紧接着普通 GET（命中 seed 的缓存）也必须返回 locks 0
    const res = fakeResponse()
    await readRoute.handler({
      method: 'GET', url: '/', socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080' }, async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {},
    } as unknown as IncomingMessage, res.res)
    assert.equal(res.status(), 200)
    const cached = (res.json() as { report: { areas: Record<string, { sizeBytes: number; fileCount: number }> } }).report
    assert.equal(cached.areas['locks']?.sizeBytes, 0)
    assert.equal(cached.areas['locks']?.fileCount, 0)
  } finally {
    await lockMgr.stopHeartbeatAndDrain()
    clearDiskUsageCache()
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('sync 探测 fail-closed：引擎缺失/任务列表非数组/run host 缺 isRunning → 仅 sync write-failed；未选 sync 不误伤', async () => {
  const h = await makeHarness({ omitSyncEngine: true, omitSyncRun: true })
  try {
    await h.write('sync/sync-config.json', 9)
    await h.write('tmp/a.bin', 5)
    const route = routeByPath(backupRoutes(h.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const preview = await previewOf(route, ['tmp', 'sync'])
    const out = await applyOf(route, preview.planId)
    assert.equal(out.status, 200, JSON.stringify(out.json))
    assert.deepEqual(out.json['items'], [
      { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'write-failed' },
      { id: 'tmp', status: 'deleted', freedBytes: 5 },
    ])
    assert.equal(await h.exists('sync/sync-config.json'), true, '引擎缺失时不得删 sync（fail-closed）')
    assert.equal(await h.exists('tmp/a.bin'), false)

    // 未选 sync 时，缺 sync 端口不得误伤其它区
    await h.write('tmp/only.bin', 4)
    const onlyTmp = await previewOf(route, ['tmp'])
    const ok = await applyOf(route, onlyTmp.planId)
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.json['items'], [{ id: 'tmp', status: 'deleted', freedBytes: 4 }])
    assert.equal(await h.exists('tmp/only.bin'), false)
  } finally {
    await h.cleanup()
  }

  const h2 = await makeHarness({ syncV2Engine: { listTasks: async () => 'not-an-array' } })
  try {
    await h2.write('sync/sync-config.json', 9)
    const route = routeByPath(backupRoutes(h2.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const preview = await previewOf(route, ['sync'])
    const out = await applyOf(route, preview.planId)
    assert.equal(out.status, 200)
    assert.deepEqual(out.json['items'], [
      { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'write-failed' },
    ])
    assert.equal(await h2.exists('sync/sync-config.json'), true)
  } finally {
    await h2.cleanup()
  }

  const h3 = await makeHarness({
    syncV2Run: { enqueue: async () => [], runOnce: async () => ({ kind: 'busy' }) },
  })
  try {
    await h3.write('sync/sync-config.json', 9)
    const route = routeByPath(backupRoutes(h3.env as never), '/api/dsh-config-manager/disk-usage/delete')
    const preview = await previewOf(route, ['sync'])
    const out = await applyOf(route, preview.planId)
    assert.equal(out.status, 200)
    assert.deepEqual(out.json['items'], [
      { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'write-failed' },
    ])
    assert.equal(await h3.exists('sync/sync-config.json'), true)
  } finally {
    await h3.cleanup()
  }
})
