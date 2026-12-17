/**
 * T7/S-30：`/snapshot-objects` 与错误出口脱敏。
 *
 * 注入含绝对路径 / 内部异常文本的失败现场，扫描响应**全文**：不得出现临时目录绝对路径、
 * 盘符/反斜杠路径、堆栈、内部错误原文或凭据；`detail` 只能是机器码 / 已脱敏短摘要。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ContentHash, UndoPlan } from '../contracts.ts'

import { syncV2Routes } from '../../../routes/sync-v2.ts'
import { routeSpecOf } from '../../../routes/kit.ts'
import type { WebRoute } from '../../../routes/kit.ts'
import { listSnapshotObjects } from './snapshot-objects.ts'
import {
  createSyncV2Engine,
  isSafeFailureSummary,
  sanitizeFailureSummary,
} from './port.ts'
import type { SyncV2EnginePort } from './port.ts'
import { computeUndoPlanId } from '../view-types.ts'

const HASH = 'sha256:' + 'a'.repeat(64)

const PATH_SNAPSHOT_OBJECTS = '/api/dsh-config-manager/sync/v2/snapshot-objects'
const PATH_DIFF = '/api/dsh-config-manager/sync/v2/diff'
const PATH_DASHBOARD = '/api/dsh-config-manager/sync/v2/dashboard'
const PATH_RUN = '/api/dsh-config-manager/sync/v2/run'
const PATH_UNDO = '/api/dsh-config-manager/sync/v2/undo'

/* ------------------------------------------------------------------ 工具 */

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

function envOf(overrides: Record<string, unknown>): never {
  return {
    syncDir: 'C:/placeholder',
    msg: (key: string) => key,
    withMutationGate: (_op: string, handler: unknown) => handler,
    ...overrides,
  } as never
}

function fakeEngine(overrides: Partial<SyncV2EnginePort> = {}): SyncV2EnginePort {
  const base: SyncV2EnginePort = {
    listTasks: async () => [],
    getTask: async () => {
      throw new Error('unused')
    },
    cancelTask: async () => undefined,
    setPaused: async () => undefined,
    dashboardCounts: async () => ({ localOnly: 0, remoteOnly: 0, conflicts: 0, failedTasks: 0, activeDevices: 0 }),
    previewDiff: async () => [],
    listDevices: async () => [],
    conflictTriple: async () => {
      throw new Error('unused')
    },
    restoreVersion: async (path, hash) => ({ path, hash, action: 'restored', safetyCopy: null }),
    planUndo: async () => ({ txId: 'tx', restores: [], deletions: [], skipped: [] }),
  }
  return { ...base, ...overrides }
}

/** 响应全文不得含这些敏感片段。 */
function assertRedacted(raw: string, forbidden: readonly string[]): void {
  for (const needle of forbidden) {
    assert.equal(raw.includes(needle), false, `响应泄露敏感片段 ${JSON.stringify(needle)}: ${raw}`)
  }
  // 绝对路径/盘符/UNC/堆栈的通用指纹
  assert.equal(/[A-Za-z]:[\\/]/.test(raw), false, '响应不得含盘符绝对路径: ' + raw)
  assert.equal(raw.includes('\\\\'), false, '响应不得含 UNC 路径: ' + raw)
  assert.equal(/\n\s+at\s/.test(raw), false, '响应不得含堆栈: ' + raw)
}

/* --------------------------------------------------------- 快照读取器出口 */

test('listSnapshotObjects：sync-root-missing 不带 syncDir 绝对路径', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-snapshot-redact-'))
  try {
    const missing = join(root, 'no-such-sync')
    const read = await listSnapshotObjects({ syncDir: missing, snapshotId: 'sync-x' })
    assert.equal(read.kind, 'error')
    if (read.kind === 'error') {
      assert.equal(read.code, 'sync-root-missing')
      assert.equal((read.detail ?? '').includes(missing), false)
      assert.equal((read.detail ?? '').includes(root), false)
      assert.equal(/[A-Za-z]:[\\/]/.test(read.detail ?? ''), false)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('listSnapshotObjects：损坏 manifest 的 detail 只给安全摘要（无绝对路径/内部异常文本）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-snapshot-redact-'))
  try {
    const syncDir = join(root, 'sync')
    const dir = join(syncDir, 'snapshots', 'sync-broken')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'manifest.json'), '{"id": ', 'utf8')
    const read = await listSnapshotObjects({ syncDir, snapshotId: 'sync-broken' })
    assert.equal(read.kind, 'error')
    if (read.kind === 'error') {
      assert.equal(read.code, 'snapshot-manifest-corrupt')
      assert.equal(read.detail, 'manifest-invalid')
      assert.equal((read.detail ?? '').includes(root), false)
      assert.equal((read.detail ?? '').includes('Unexpected'), false)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/* ------------------------------------------------------------ 路由层扫描 */

test('GET /snapshot-objects：同步根缺失时响应全文不含临时目录绝对路径', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-snapshot-redact-'))
  try {
    const missingSyncDir = join(root, 'missing-sync')
    const route = routeByPath(
      syncV2Routes(envOf({ syncDir: missingSyncDir })),
      PATH_SNAPSHOT_OBJECTS,
    )
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-x' }),
    )
    assert.equal(answer.status, 404)
    assert.equal(answer.body['available'], false)
    assert.equal(answer.body['reason'], 'not-found')
    assert.equal(answer.body['detail'], 'sync-root-missing', 'detail 只能是机器码，不带绝对路径')
    assertRedacted(answer.raw, [root, missingSyncDir, 'missing-sync'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('GET /snapshot-objects：manifest 损坏 → 机器码+安全摘要，不含绝对路径/内部异常原文', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-snapshot-redact-'))
  try {
    const syncDir = join(root, 'sync')
    const dir = join(syncDir, 'snapshots', 'sync-broken')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'manifest.json'), '{"id": not-json', 'utf8')
    const route = routeByPath(syncV2Routes(envOf({ syncDir })), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-broken' }),
    )
    assert.equal(answer.status, 503)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.equal(answer.body['detail'], 'snapshot-manifest-corrupt: manifest-invalid')
    assertRedacted(answer.raw, [root, syncDir, 'Unexpected', 'JSON', 'SyntaxError'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('GET /snapshot-objects：盘面不可读抛出含路径的 errno → detail 只回机器码', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-snapshot-redact-'))
  try {
    const syncDir = join(root, 'sync')
    // `manifest.json` 是目录 ⇒ readFile 抛 EISDIR（其 errno/detail 属底层异常文本）。
    await mkdir(join(syncDir, 'snapshots', 'sync-x', 'manifest.json'), { recursive: true })
    const route = routeByPath(syncV2Routes(envOf({ syncDir })), PATH_SNAPSHOT_OBJECTS)
    const answer = await call(
      route,
      fakeRequest({ method: 'GET', url: PATH_SNAPSHOT_OBJECTS + '?snapshotId=sync-x' }),
    )
    assert.equal(answer.status, 503)
    assert.equal(answer.body['reason'], 'state-unreadable')
    assert.equal(answer.body['detail'], 'snapshot-unreadable: EISDIR')
    assertRedacted(answer.raw, [root, syncDir, 'snapshots', 'illegal operation'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('错误出口：端口抛出含绝对路径/内部异常原文的错误时响应全文已脱敏', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-snapshot-redact-'))
  const secretPath = join(root, 'secret-settings.json')
  try {
    // 1) 引擎内部抛裸异常（含盘符路径 + 内部错误原文）
    const rawEnoent = new Error(`EACCES: permission denied, open '${secretPath}' token=sk-secret-123`)
    const dashboardRoute = routeByPath(
      syncV2Routes(envOf({ syncDir: join(root, 'sync'), syncV2Engine: fakeEngine({ dashboardCounts: async () => { throw rawEnoent } }) })),
      PATH_DASHBOARD,
    )
    const dashboard = await call(dashboardRoute, fakeRequest({ method: 'GET', url: PATH_DASHBOARD }))
    assert.equal(dashboard.status, 503)
    assert.equal(dashboard.body['reason'], 'state-unreadable')
    // 注意：`/dashboard` 信封里的 `state.stateDir` 是既有契约明示的盘面事实（绝对路径），
    // 不属于 `detail`；这里只扫描错误出口本身（detail / 异常原文 / 凭据）不泄露。
    assert.equal(dashboard.raw.includes(secretPath), false)
    assert.equal(dashboard.raw.includes('token=sk-secret-123'), false)
    assert.equal(dashboard.raw.includes('permission denied'), false)
    assert.equal(dashboard.raw.includes('EACCES'), false)
    if (dashboard.body['detail'] !== undefined) {
      assert.equal(String(dashboard.body['detail']).includes(root), false)
    }

    // 2) 引擎结构化错误：detail 尾链里夹带绝对路径 → 只保留安全机器码段
    const leaky = Object.assign(
      new Error(`sync-v2-engine:diff-source-failed: observe: ENOENT: open ${secretPath}`),
      {
        code: 'diff-source-failed',
        detail: `observe: ENOENT: C:\\secret\\settings.json: ${secretPath}`,
      },
    )
    const diffRoute = routeByPath(
      syncV2Routes(envOf({ syncDir: join(root, 'sync'), syncV2Engine: fakeEngine({ previewDiff: async () => { throw leaky } }) })),
      PATH_DIFF,
    )
    const diff = await call(diffRoute, fakeRequest({ method: 'POST', url: PATH_DIFF, body: '{}' }))
    assert.equal(diff.status, 503)
    assert.equal(diff.body['reason'], 'state-unreadable')
    assert.equal(typeof diff.body['detail'], 'string')
    assert.match(String(diff.body['detail']), /^diff-source-failed:/)
    assertRedacted(diff.raw, [root, secretPath, 'secret-settings.json', 'C:\\secret'])

    // 3) /run 宿主抛含路径错误：detail 只回机器码/无原文
    const runRoute = routeByPath(
      syncV2Routes(envOf({
        syncDir: join(root, 'sync'),
        syncV2Run: {
          enqueue: async () => {
            throw Object.assign(new Error(`EACCES: open ${secretPath}`), { code: `C:\\secret\\bad` })
          },
          runOnce: async () => ({ kind: 'busy' }),
        },
      })),
      PATH_RUN,
    )
    const run = await call(
      runRoute,
      fakeRequest({ method: 'POST', url: PATH_RUN, body: JSON.stringify({ action: 'enqueue', sections: ['settings'] }) }),
    )
    assert.equal(run.status, 503)
    assert.equal(run.body['reason'], 'state-unreadable')
    assert.equal(run.body['detail'], undefined, '不安全的 code/原文一律不回 detail')
    assert.equal(run.raw.includes(secretPath), false)
    assert.equal(run.raw.includes('secret-settings.json'), false)
    assert.equal(run.raw.includes('C:\\\\secret\\\\bad'), false)
    assert.equal(run.raw.includes('EACCES'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/* ------------------------------------------- #W160 M1：严格失败摘要形状门 */

test('#W160 M1：严格形状门拒绝任意位置的路径样式，合法兼容样例不回归', () => {
  const unsafe = [
    'failed open(/tmp/secret-abs-path)',
    'open (/tmp/secret-abs-path)',
    'path:/tmp/secret-abs-path',
    '(C:/secret)',
    'file:///tmp/secret-abs-path',
    'see /tmp/secret-abs-path',
    'C:\\secret\\file',
    '..\\secret',
    'a..b',
    'token=abc',
    'say "hi"',
    "quote 'x'",
    'line1\nline2',
    'line1\tline2',
    'nul\u0000byte',
    '/tmp',
    '~/secret',
    'x'.repeat(121),
  ]
  for (const text of unsafe) {
    assert.equal(isSafeFailureSummary(text), false, '应拒绝: ' + JSON.stringify(text))
    assert.equal(sanitizeFailureSummary(text), 'error', '应回落 error: ' + JSON.stringify(text))
  }
  const safe = [
    'sqlite: disk I/O error',
    'I/O',
    'channel-unconfigured',
    'resolve: restore-write-failed',
    'sync-v2-engine:version-not-found: a.txt',
    'EACCES',
    'error',
  ]
  for (const text of safe) {
    assert.equal(isSafeFailureSummary(text), true, '应放行: ' + JSON.stringify(text))
    assert.equal(sanitizeFailureSummary(text), text)
  }
  assert.equal(sanitizeFailureSummary(42), 'error')
  assert.equal(sanitizeFailureSummary(undefined), 'error')
})

test('#W160 M1：真实 createSyncV2Engine.applyUndo 的 failed[].reason 不含路径/原文/凭据/嵌套 cause', async () => {
  const errors: readonly unknown[] = [
    new Error('failed open(/tmp/secret-abs-path)'),
    new Error('open (/tmp/secret-abs-path)'),
    new Error('path:/tmp/secret-abs-path'),
    new Error('(C:/secret)'),
    new Error('file:///tmp/secret-abs-path'),
    new Error('line1\nline2 /tmp/secret-abs-path'),
    Object.assign(new Error('restore failed'), { code: 'bad code /tmp/secret-abs-path' }),
    new Error('restore failed', { cause: new Error('open(/tmp/secret-abs-path) token=sk-secret') }),
    Object.assign(new Error("failed open('/tmp/secret-abs-path')"), { code: 'EACCES' }),
  ]
  const plan: UndoPlan = {
    txId: 'tx-bad',
    restores: errors.map((_, index) => ({
      path: `a${index}.txt`,
      expectedCurrentHash: HASH as ContentHash,
      bytes: new TextEncoder().encode('x'),
    })),
    deletions: [{ path: 'gone.txt', expectedCurrentHash: HASH as ContentHash }],
    skipped: [],
  }
  let restoreCalls = 0
  const engine = createSyncV2Engine({
    queue: { list: async () => [], cancel: async () => undefined },
    undo: { plan: async () => plan },
    versions: {
      resolve: async () => true,
      restore: async () => {
        const error = errors[restoreCalls]
        restoreCalls += 1
        throw error
      },
    },
    removeLocalObject: async () => {
      throw new Error('failed open(/tmp/secret-abs-path)')
    },
  })
  const result = await engine.applyUndo!('tx-bad', computeUndoPlanId(plan))
  const reasons = result.failed.map((entry) => entry.reason)
  assert.deepEqual(reasons, [
    'error',
    'error',
    'error',
    'error',
    'error',
    'error',
    'restore failed',
    'restore failed',
    'EACCES',
    'error',
  ])
  for (const reason of reasons) {
    assert.equal(isSafeFailureSummary(reason), true, 'failed.reason 必须是安全摘要: ' + reason)
  }
  const serialized = JSON.stringify(result)
  for (const forbidden of ['secret', '/tmp', 'C:', 'sk-', '\\', '\n', 'failed open']) {
    assert.equal(serialized.includes(forbidden), false, `结果不得含 ${JSON.stringify(forbidden)}: ${serialized}`)
  }
})

test('#W160 M1：POST /undo apply（真实引擎）响应全文不含绝对路径/原文/凭据/堆栈', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-undo-redact-'))
  try {
    const plan: UndoPlan = {
      txId: 'tx-bad',
      restores: [
        {
          path: 'settings/a.json',
          expectedCurrentHash: HASH as ContentHash,
          bytes: new TextEncoder().encode('x'),
        },
      ],
      deletions: [],
      skipped: [],
    }
    const engine = createSyncV2Engine({
      queue: { list: async () => [], cancel: async () => undefined },
      undo: { plan: async () => plan },
      versions: {
        resolve: async () => true,
        restore: async () => {
          throw new Error('failed open(/tmp/secret-abs-path) token=sk-secret-123\n    at stack C:/secret')
        },
      },
    })
    const route = routeByPath(
      syncV2Routes(envOf({ syncDir: join(root, 'sync'), syncV2Engine: engine })),
      PATH_UNDO,
    )
    const answer = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({
          action: 'apply',
          txId: 'tx-bad',
          planId: computeUndoPlanId(plan),
        }),
      }),
    )
    assert.equal(answer.status, 200, answer.raw)
    const data = answer.body['data'] as {
      txId: string
      planId: string
      restored: unknown[]
      deleted: string[]
      skipped: unknown[]
      failed: Array<{ path: string; reason: string }>
    }
    assert.equal(data.txId, 'tx-bad')
    assert.equal(data.failed.length, 1)
    assert.equal(data.failed[0]?.reason, 'error')
    assert.ok(Array.isArray(data.restored) && Array.isArray(data.deleted) && Array.isArray(data.skipped))
    for (const forbidden of ['/tmp', 'secret', 'sk-secret', 'C:/', 'at stack', 'failed open', 'token=']) {
      assert.equal(answer.raw.includes(forbidden), false, `响应泄露 ${JSON.stringify(forbidden)}: ${answer.raw}`)
    }
    assert.match(answer.raw, /sqlite|"reason":"error"/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('#W160 M1：POST /undo apply 出口对注入的 failed[].reason 再做同一形状门', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-undo-redact-'))
  try {
    const injected = [
      'failed open(/tmp/secret-abs-path)',
      'open (/tmp/secret-abs-path)',
      'path:/tmp/secret-abs-path',
      '(C:/secret)',
      'file:///tmp/secret-abs-path',
      'line1\ntoken=sk-secret-123',
      "quoted 'x'",
      'back\\slash',
      'long-' + 'x'.repeat(130),
      'sqlite: disk I/O error',
    ]
    const engine = fakeEngine({
      applyUndo: async () => ({
        txId: 'tx-fake',
        planId: 'plan-1',
        restored: [],
        deleted: [],
        skipped: [],
        failed: injected.map((reason, index) => ({ path: `a${index}.json`, reason })),
      }),
    })
    const route = routeByPath(
      syncV2Routes(envOf({ syncDir: join(root, 'sync'), syncV2Engine: engine })),
      PATH_UNDO,
    )
    const answer = await call(
      route,
      fakeRequest({
        method: 'POST',
        body: JSON.stringify({ action: 'apply', txId: 'tx-fake', planId: 'plan-1' }),
      }),
    )
    assert.equal(answer.status, 200, answer.raw)
    const data = answer.body['data'] as { failed: Array<{ path: string; reason: string }> }
    assert.deepEqual(
      data.failed.map((entry) => entry.reason),
      [...Array(9).fill('error'), 'sqlite: disk I/O error'],
    )
    for (const forbidden of [
      'secret-abs-path',
      '/tmp',
      'C:/',
      'file://',
      'sk-secret',
      'token=',
      'line1',
      'quoted',
      'back\\slash',
      'long-',
    ]) {
      assert.equal(answer.raw.includes(forbidden), false, `响应泄露 ${JSON.stringify(forbidden)}: ${answer.raw}`)
    }
    assert.ok(answer.raw.includes('sqlite: disk I/O error'), '合法兼容样例必须原样保留')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('#W160 M1：安全门外的旧 message 兜底也不得把 open(/tmp/x) 透传到 /diff 或 /dashboard', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-undo-redact-'))
  try {
    const bypass = new Error('failed open(/tmp/secret-abs-path) token=sk-secret-123')
    const env = envOf({
      syncDir: join(root, 'sync'),
      syncV2Engine: fakeEngine({
        previewDiff: async () => {
          throw bypass
        },
        dashboardCounts: async () => {
          throw bypass
        },
      }),
    })
    const routes = syncV2Routes(env)
    const diff = await call(
      routeByPath(routes, PATH_DIFF),
      fakeRequest({ method: 'POST', body: '{}' }),
    )
    assert.equal(diff.status, 503)
    assert.equal(diff.body['detail'], undefined, '绕过 token 首字符判据的路径样式必须被严格门丢弃')
    // 只断言注入的秘密路径片段不透出；Linux 上状态探针的 stateDir 本身就在 /tmp 下。
    assert.equal(diff.raw.includes('secret-abs-path'), false)
    assert.equal(diff.raw.includes('open('), false)
    assert.equal(diff.raw.includes('sk-secret'), false)

    const dashboard = await call(
      routeByPath(routes, PATH_DASHBOARD),
      fakeRequest({ method: 'GET', url: PATH_DASHBOARD }),
    )
    assert.equal(dashboard.status, 503)
    assert.equal(dashboard.body['detail'], undefined)
    assert.equal(dashboard.raw.includes('secret-abs-path'), false)
    assert.equal(dashboard.raw.includes('open('), false)
    assert.equal(dashboard.raw.includes('sk-secret'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
