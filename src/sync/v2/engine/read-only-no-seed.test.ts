/**
 * T2 受管测试：S-28（只读扫描/路由不播种不落盘；显式 selection 写才播种）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../../../core/types.ts'
import { syncV2Routes } from '../../../routes/sync-v2.ts'
import { syncRoutes } from '../../../routes/sync.ts'
import { routeSpecOf, type WebRoute } from '../../../routes/kit.ts'
import { defaultSyncSelection, readSyncSelection, SYNC_SELECTION_SCHEMA_VERSION } from '../../sync-selection.ts'
import type { SyncSelection } from '../../sync-selection.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { ManifestV2 } from '../contracts.ts'
import { createSyncV2Engine } from './port.ts'
import type { SyncV2DiffSource } from './port.ts'
import { makeSectionScanLocal } from './section-scan.ts'
import { makeScanScope, readScanScope } from './scan-scope.ts'

const HOST = {} as HostContext
const NOW = () => 1_764_000_000_000
const EMPTY_MANIFEST: ManifestV2 = {
  schema: MANIFEST_V2_SCHEMA,
  schemaVersion: MANIFEST_V2_VERSION,
  groupId: 'group-a',
  generation: 1,
  parentGeneration: null,
  createdAt: '2026-12-16T00:00:00.000Z',
  deviceId: 'device-a',
  providerId: 'provider-a',
  objects: {},
  sections: {},
  tombstones: {},
  capabilitiesUsed: ['list', 'read'],
} as ManifestV2

function advanced(extra: Partial<SyncSelection> = {}): SyncSelection {
  return {
    ...defaultSyncSelection(),
    schemaVersion: SYNC_SELECTION_SCHEMA_VERSION,
    mode: 'advanced',
    sections: ['skills', 'pluginData'],
    ...extra,
  }
}

function adapter(id: 'skills' | 'pluginData', files: Readonly<Record<string, number>>): ConfigAdapter<unknown> {
  const entries = Object.entries(files).map(([relativePath, size]) => ({
    relativePath,
    data: new Uint8Array(size),
  }))
  return {
    id,
    displayName: id,
    defaultIncluded: false,
    portability: 'deviceSpecific',
    fileCollection: true,
    export: async (_ctx: HostContext, options: ExportOptions): Promise<ExportSection<unknown>> => {
      const allow = options.includeItems?.[id]
      const picked = allow === undefined
        ? entries
        : entries.filter((entry) => allow.some((unit) => entry.relativePath.startsWith(unit.slice(`${id}:`.length))))
      return {
        sectionId: id,
        data: { version: 1, files: [] },
        files: picked,
        counts: { files: picked.length },
        warnings: [],
      }
    },
  } as unknown as ConfigAdapter<unknown>
}

async function treeSnapshot(root: string): Promise<Record<string, { size: number; mtimeMs: number; hash?: string }>> {
  const out: Record<string, { size: number; mtimeMs: number; hash?: string }> = {}
  const walk = async (dir: string, rel: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      const key = rel === '' ? entry.name : `${rel}/${entry.name}`
      const info = await stat(abs)
      if (entry.isDirectory()) {
        out[`${key}/`] = { size: info.size, mtimeMs: info.mtimeMs }
        await walk(abs, key)
      } else {
        const bytes = new Uint8Array(await readFile(abs))
        out[key] = {
          size: info.size,
          mtimeMs: info.mtimeMs,
          hash: createHash('sha256').update(bytes).digest('hex'),
        }
      }
    }
  }
  await walk(root, '')
  return out
}

function fakeRequest(method: string, url: string, body?: unknown): IncomingMessage {
  const text = body === undefined ? undefined : JSON.stringify(body)
  return {
    method,
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator]() {
      if (text !== undefined) yield Buffer.from(text, 'utf8')
    },
  } as unknown as IncomingMessage
}

async function callRoute(
  route: WebRoute,
  req: IncomingMessage,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const state = { status: 0, body: '' }
  const res: Record<string, unknown> = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status
      res.headersSent = true
      return res
    },
    end(payload?: string) {
      state.body = payload ?? ''
      return res
    },
  }
  await route.handler(req, res as unknown as ServerResponse)
  return { status: state.status, body: state.body === '' ? {} : JSON.parse(state.body) as Record<string, unknown> }
}

function routeByPath(routes: WebRoute[], path: string): WebRoute {
  const found = routes.find((route) => routeSpecOf(route)?.path === path)
  assert.ok(found !== undefined, `缺路由: ${path}`)
  return found
}

test('S-28：首启只读 readScanScope / 只读扫描不写 sync-selection.json，目录树+mtime 不变', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'dcm-readonly-seed-'))
  t.after(async () => { await rm(base, { recursive: true, force: true }) })
  const syncDir = join(base, 'sync')
  const syncRootDir = join(base, 'root-sync')
  await mkdir(syncDir, { recursive: true })
  await mkdir(syncRootDir, { recursive: true })
  const sel = advanced()

  const before = await treeSnapshot(base)
  const scope = await readScanScope({
    syncDir,
    syncRootDir,
    selection: () => sel,
  })
  assert.equal(scope.sections.includes('pluginData'), true)
  assert.deepEqual(scope.includeItems['pluginData'], [])
  const scan = makeSectionScanLocal({
    adapters: [adapter('skills', { 'alpha/SKILL.md': 3 }), adapter('pluginData', { '.a/data/x': 4 })],
    host: HOST,
    scope: async () => scope,
    now: NOW,
  })
  await scan(null)
  assert.deepEqual(await treeSnapshot(base), before, '只读扫描前后目录树与 mtime 不得变化')
  assert.equal(await stat(join(syncDir, 'sync-selection.json')).then(() => true, () => false), false)
})

test('S-28：已有 sync-selection.json 时只读扫描保持其字节与 mtime 不变', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'dcm-readonly-seed2-'))
  t.after(async () => { await rm(base, { recursive: true, force: true }) })
  const syncDir = join(base, 'sync')
  const syncRootDir = join(base, 'root-sync')
  await mkdir(syncDir, { recursive: true })
  await mkdir(syncRootDir, { recursive: true })
  const selectionPath = join(syncDir, 'sync-selection.json')
  await writeFile(selectionPath, '{"schemaVersion":2,"channels":{"git":{"mode":"advanced","sections":["pluginData"]}}}\n', 'utf8')
  const before = await treeSnapshot(base)
  const scope = await makeScanScope({
    syncDir,
    syncRootDir,
    selection: () => advanced(),
  })()
  assert.equal(scope.sections.includes('pluginData'), true)
  assert.deepEqual(await treeSnapshot(base), before)
})

test('S-28：只读路由 GET /dashboard 与 POST /diff 触发的扫描不写 sync-selection.json（零新增写盘）', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'dcm-readonly-route-'))
  t.after(async () => { await rm(base, { recursive: true, force: true }) })
  const syncDir = join(base, 'sync')
  const syncRootDir = join(base, 'root-sync')
  await mkdir(syncDir, { recursive: true })
  await mkdir(syncRootDir, { recursive: true })
  const sel = advanced()
  const scope = makeScanScope({
    syncDir,
    syncRootDir,
    selection: () => sel,
  })
  const scanLocal = makeSectionScanLocal({
    adapters: [adapter('skills', { 'alpha/SKILL.md': 3 }), adapter('pluginData', { '.a/data/x': 4 })],
    host: HOST,
    scope,
    now: NOW,
  })
  const queue = { list: async () => [], cancel: async () => undefined }
  const devices = { list: async () => [], activeCount: async () => 0 }
  const successDiff: SyncV2DiffSource = {
    async observe(groupId) {
      await scanLocal(null)
      return {
        id: 'read-only-no-seed-handle',
        kind: 'diff-preview',
        groupId,
        providerId: 'test',
        providerIdentity: 'test',
        observedAt: new Date(0).toISOString(),
        pin: { kind: 'provider-version', version: 'test' },
        remote: { status: 'ok', manifest: EMPTY_MANIFEST },
        singleUse: true,
        baseline: null,
        encrypted: false,
      }
    },
    async preview() {
      return []
    },
  }
  const failingDiff: SyncV2DiffSource = {
    async observe() {
      await scanLocal(null)
      throw new Error('simulated remote unreadable')
    },
    async preview() {
      return []
    },
  }
  const env = (diff: SyncV2DiffSource) => ({
    syncDir,
    msg: (key: string) => key,
    withMutationGate: (_op: string, handler: unknown) => handler,
    syncV2Engine: createSyncV2Engine({ queue, diff, devices }),
  })

  const before = await treeSnapshot(base)
  const dashboardRoute = routeByPath(syncV2Routes(env(successDiff) as never), '/api/dsh-config-manager/sync/v2/dashboard')
  const dashboard = await callRoute(dashboardRoute, fakeRequest('GET', '/api/dsh-config-manager/sync/v2/dashboard'))
  assert.equal(dashboard.status, 200)
  const diffRoute = routeByPath(syncV2Routes(env(failingDiff) as never), '/api/dsh-config-manager/sync/v2/diff')
  const diff = await callRoute(
    diffRoute,
    fakeRequest('POST', '/api/dsh-config-manager/sync/v2/diff', {}),
  )
  assert.equal(diff.status, 503, '失败路径不写 diff cache；扫描已真实执行')
  assert.deepEqual(await treeSnapshot(base), before, '只读路由前后目录树+mtime 不得变化')
  assert.equal(await stat(join(syncDir, 'sync-selection.json')).then(() => true, () => false), false)
  assert.equal(await stat(join(syncDir, 'v2', 'diff-overview-cache.json')).then(() => true, () => false), false)
})

test('S-28：显式 selection 写（POST /sync/selection）仍会从备份播种并落盘', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-explicit-seed-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  const syncDir = join(dir, 'sync')
  const syncRootDir = join(dir, 'root')
  await mkdir(syncDir, { recursive: true })
  await mkdir(syncRootDir, { recursive: true })
  await mkdir(dirname(join(syncRootDir, 'backup-schedule.json')), { recursive: true })
  await writeFile(join(syncRootDir, 'backup-schedule.json'), JSON.stringify({
    schemaVersion: 1,
    sections: ['pluginData'],
    includeItems: { pluginData: ['pluginData:.a/data', '.bad-entry'] },
  }), 'utf8')

  const selectionCache: Record<string, unknown> = {}
  const env = {
    syncDir,
    syncRootDir,
    host: HOST,
    msg: (key: string) => key,
    credentials: {
      describe: async () => ({ configured: false }),
      set: async () => undefined,
      unset: async () => undefined,
    },
    selectionCache,
    syncSectionCatalog: [{ id: 'pluginData' }],
    knownSyncSectionIds: new Set(['pluginData']),
    syncPasswordConfigured: async () => false,
    withMutationGate: (_op: string, handler: unknown) => handler,
  }
  const route = routeByPath(syncRoutes(env as never), '/api/dsh-config-manager/sync/selection')
  const response = await callRoute(route, fakeRequest('POST', '/api/dsh-config-manager/sync/selection', {
    transport: 'git',
    mode: 'advanced',
    sections: ['pluginData'],
  }))
  assert.equal(response.status, 200, JSON.stringify(response.body))
  const persisted = await readSyncSelection(syncDir, 'git')
  assert.deepEqual(persisted.pluginDataInclude, ['pluginData:.a/data'], '显式写 selection 才播种并落盘（只复制合法键形）')
})
