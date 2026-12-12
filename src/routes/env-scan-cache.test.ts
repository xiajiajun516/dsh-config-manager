/**
 * 环境页两块只读体检的**缓存语义**护栏。
 *
 * 为什么需要这一层：整树遍历是本插件最贵的只读动作（本机 19.3k 文件：磁盘占用 1.4 s、
 * 覆盖面体检 3.9 s），而界面每次切回环境页都会各请求一次。缓存是「秒开」的唯一来源，
 * 所以它必须被钉住三条边界：
 *
 *  1. 连续两次请求只扫一次（界面挂载 + 切页签回来不该各扫一遍）；
 *  2. 缺省请求**先给旧值**、后台续扫（用户不等第二轮）；
 *  3. `fresh=1` / `{fresh:true}` 必须**真的重扫**（用户点了刷新就要现在的数字）。
 *
 * 断言全部走「磁盘上真的多了一个文件 → 数字会不会变」这条可观察路径，不去偷看私有状态。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { backupRoutes } from './backup.ts'
import { recoveryRoutes } from './recovery.ts'
import { routeSpecOf } from './kit.ts'
import type { WebRoute } from './kit.ts'
import { runCoverageAuditRoute, clearCoverageReportCache } from './audit.ts'
import { encodeZstdFrame, zstdAvailable } from '../utils/zstd-frame.ts'

function routeByPath(routes: WebRoute[], p: string): WebRoute {
  const found = routes.find((r) => routeSpecOf(r)?.path === p)
  assert.ok(found !== undefined, '路由缺失: ' + p)
  return found
}

function fakeRequest(url = '/'): IncomingMessage {
  return {
    method: 'GET',
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {},
  } as unknown as IncomingMessage
}

function fakeResponse(): { res: ServerResponse; status: () => number; json: () => unknown } {
  const state = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) { state.status = status; this.headersSent = true; return this },
    end(payload?: string) { state.body = payload ?? ''; return this },
  }
  return { res: res as unknown as ServerResponse, status: () => state.status, json: () => JSON.parse(state.body) as unknown }
}

/** 与生产同形状的最小 env：只填体检/清理真正读到的字段 */
function diskEnv(root: string): Record<string, unknown> {
  return {
    dataDir: root,
    exportsDir: path.join(root, 'exports'),
    snapshotsDir: path.join(root, 'snapshots'),
    tmpDir: path.join(root, 'tmp'),
    marketDir: path.join(root, 'market'),
    syncDir: path.join(root, 'sync'),
    syncRootDir: path.join(root, 'sync'),
    withMutationGate: (_op: string, handler: unknown) => handler,
  }
}

/** 造一个空 dataDir（子目录按需建） */
async function makeRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'dcm-env-cache-'))
  for (const dir of ['exports', 'snapshots', 'tmp', 'market', 'sync']) {
    await mkdir(path.join(root, dir), { recursive: true })
  }
  return root
}

test('GET /disk-usage：连续两次只扫一次；?fresh=1 必须重扫（数字跟着磁盘变）', async () => {
  const root = await makeRoot()
  try {
    const routes = backupRoutes(diskEnv(root) as never)
    const route = routeByPath(routes, '/api/dsh-config-manager/disk-usage')

    // 第一次：缓存为空 ⇒ 真扫
    const first = fakeResponse()
    await route.handler(fakeRequest(), first.res)
    assert.equal(first.status(), 200)
    const firstBytes = (first.json() as { report: { totalBytes: number } }).report.totalBytes
    assert.equal(firstBytes, 0, '空夹具的合计必须是 0')

    // 磁盘上多 4096 字节，紧接着再请求：缓存命中 ⇒ 仍是旧数字（证明没有重复扫）
    await writeFile(path.join(root, 'tmp', 'payload.bin'), Buffer.alloc(4096, 1))
    const second = fakeResponse()
    await route.handler(fakeRequest(), second.res)
    assert.equal((second.json() as { report: { totalBytes: number } }).report.totalBytes, 0,
      '新鲜期内不得重扫：数字必须还是缓存里的那份')

    // 用户点「刷新」⇒ 必须重扫，拿到新数字
    const forced = fakeResponse()
    await route.handler(fakeRequest('/api/dsh-config-manager/disk-usage?fresh=1'), forced.res)
    const forcedBytes = (forced.json() as { report: { totalBytes: number } }).report.totalBytes
    assert.equal(forcedBytes, 4096, 'fresh=1 必须真的重扫（这正是「刷新」按钮的语义）')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('GET /disk-usage：清理回执把缓存喂成清理后的真相（回执数字与下一次 GET 一致）', async () => {
  const root = await makeRoot()
  try {
    const env = diskEnv(root)
    const routes = backupRoutes(env as never)
    const readRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage')
    const cleanupRoute = routeByPath(routes, '/api/dsh-config-manager/disk-usage/cleanup')

    await writeFile(path.join(root, 'tmp', 'stale.bin'), Buffer.alloc(1024, 1))
    const before = fakeResponse()
    await readRoute.handler(fakeRequest('/api/dsh-config-manager/disk-usage?fresh=1'), before.res)
    assert.equal((before.json() as { report: { totalBytes: number } }).report.totalBytes, 1024)

    // 清理走 POST：request body 用假流喂 categories
    const cleanupRes = fakeResponse()
    const cleanupReq = {
      method: 'POST',
      url: '/',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3080' },
      async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
        yield Buffer.from(JSON.stringify({ categories: ['tmp'] }))
      },
    } as unknown as IncomingMessage
    await cleanupRoute.handler(cleanupReq, cleanupRes.res)
    assert.equal(cleanupRes.status(), 200)
    const receipt = cleanupRes.json() as { report: { totalBytes: number } }
    assert.equal(receipt.report.totalBytes, 0, '清理后的回执必须是 0 字节')

    // 紧接着的普通 GET（不带 fresh）不得回退到清理前的 1024
    const after = fakeResponse()
    await readRoute.handler(fakeRequest(), after.res)
    assert.equal((after.json() as { report: { totalBytes: number } }).report.totalBytes, 0,
      '清理完成后缓存必须已被喂成新真相，不能被旧值盖回')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** 从路由结果里取出报告（`status` 先收窄，再判业务 `ok`；两种失败都必须当场红灯） */
function reportOf(result: Awaited<ReturnType<typeof runCoverageAuditRoute>>) {
  assert.equal(result.status, 200, 'HTTP 层必须 200')
  if (result.status !== 200) throw new Error('unreachable: non-200')
  assert.ok(result.body.ok, '体检必须成功（失败体: ' + JSON.stringify(result.body) + '）')
  if (!result.body.ok) throw new Error('unreachable: ok=false')
  return result.body.report
}

test('/coverage-audit：连续两次只扫一次；fresh:true 必须重扫（条目数跟着磁盘变）', async () => {
  const home = await makeRoot()
  clearCoverageReportCache()
  try {
    const deps = { homeDir: home, otherProfiles: [] as string[] }

    const firstEntries = reportOf(await runCoverageAuditRoute(deps, { includeSessions: false })).totals.entries

    // 多一个文件：普通请求仍是缓存里的条目数（证明没有重扫）
    // 注意写到 `exports/` 而不是 `tmp/`：体检把 `tmp` 当结构性噪声整棵跳过（`skipped/tmp`），
    // 往那里放文件不会改变条目数，测不出缓存行为。
    await writeFile(path.join(home, 'exports', 'extra.bin'), Buffer.alloc(8, 1))
    const cached = reportOf(await runCoverageAuditRoute(deps, { includeSessions: false }))
    assert.equal(cached.totals.entries, firstEntries, '新鲜期内不得重扫：条目数必须还是缓存里的那份')

    // 强制重算：条目数必须 +1
    const forced = reportOf(await runCoverageAuditRoute(deps, { includeSessions: false, fresh: true }))
    assert.equal(forced.totals.entries, firstEntries + 1, 'fresh:true 必须真的重扫（卡头「重新体检」的语义）')
  } finally {
    clearCoverageReportCache()
    await rm(home, { recursive: true, force: true })
  }
})

test('/coverage-audit：翻页不重扫（同一份报告只看不同页）', async () => {
  const home = await makeRoot()
  clearCoverageReportCache()
  try {
    for (let i = 0; i < 6; i += 1) {
      await writeFile(path.join(home, i % 2 === 0 ? 'tmp' : 'exports', `f${i}.bin`), Buffer.alloc(4, 1))
    }
    const deps = { homeDir: home, otherProfiles: [] as string[] }
    const page1 = reportOf(await runCoverageAuditRoute(deps, { limit: 2, offset: 0 }))
    const page2 = reportOf(await runCoverageAuditRoute(deps, { limit: 2, offset: 2 }))
    assert.equal(page1.totals.entries, page2.totals.entries, '翻页不得改变整份口径')
    assert.notEqual(page1.entries[0]?.relPath, page2.entries[0]?.relPath, '两页必须是不同条目')
  } finally {
    clearCoverageReportCache()
    await rm(home, { recursive: true, force: true })
  }
})

test('GET /recovery/sessions：连续两次只扫一次；?fresh=1 必须重扫（新会话立即可见）', { skip: !zstdAvailable() }, async () => {
  const root = await makeRoot()
  try {
    const key = '--demo--'
    const writeSession = async (id: string): Promise<void> => {
      const dir = path.join(root, 'sessions', key, id)
      await mkdir(dir, { recursive: true })
      const header = encodeZstdFrame(Buffer.from(JSON.stringify({ version: 4, id, cwd: '/demo' }) + '\n', 'utf8'))
      await writeFile(path.join(dir, 'session.jsonl.zstd'), header)
    }
    await writeSession('session-1')

    let workspaceKeyReads = 0
    const routes = recoveryRoutes({
      dataDir: root,
      snapshotsDir: path.join(root, 'snapshots'),
      syncDir: path.join(root, 'sync'),
      profiles: {},
      host: { mutationLock: {}, safeModeIsBlocked: () => false, log: { warn: () => {} } },
      recoveryOrchestrator: {},
      makeRecoveryExecutors: () => ({}),
      tryAppendHistory: async () => undefined,
      sessionHealth: {
        homeDir: root,
        targetFormatVersion: () => 4,
        workspaceKeys: async () => { workspaceKeyReads += 1; return new Set([key]) },
        knownSessionIds: async () => new Set<string>(),
        sessionMeta: async () => ({ bySessionId: new Map(), byProjectKey: new Map(), workspaceTitleByProjectKey: new Map() }),
      },
    } as never)
    const route = routeByPath(routes, '/api/dsh-config-manager/recovery')

    // 1. 首次请求：真扫（1 条）
    const first = fakeResponse()
    await route.handler(fakeRequest('/api/dsh-config-manager/recovery/sessions'), first.res)
    assert.equal(first.status(), 200)
    assert.equal((first.json() as { summary: { total: number } }).summary.total, 1)
    assert.equal(workspaceKeyReads, 1)

    // 2. 磁盘新增第 2 条会话，紧接着普通请求：命中 SWR 缓存（仍 1 条、未重复调 workspaceKeys）
    await writeSession('session-2')
    const cached = fakeResponse()
    await route.handler(fakeRequest('/api/dsh-config-manager/recovery/sessions'), cached.res)
    assert.equal(cached.status(), 200)
    assert.equal((cached.json() as { summary: { total: number } }).summary.total, 1, '新鲜期内必须命中 SWR 缓存')
    assert.equal(workspaceKeyReads, 1, '命中缓存不得重复拉取宿主上下文')

    // 3. ?fresh=1 强刷：必须重扫，看到 2 条
    const forced = fakeResponse()
    await route.handler(fakeRequest('/api/dsh-config-manager/recovery/sessions?fresh=1'), forced.res)
    assert.equal(forced.status(), 200)
    assert.equal((forced.json() as { summary: { total: number } }).summary.total, 2, 'fresh=1 必须重扫磁盘')
    assert.equal(workspaceKeyReads, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
