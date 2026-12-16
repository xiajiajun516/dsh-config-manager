/**
 * T2 受管测试：S-02（restore 路径围栏与版本归属）、H1/HYP-1A（未选中 pluginData 的真实存在性）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import type { IncomingMessage, ServerResponse } from 'node:http'

import type { HostContext } from '../../../core/types.ts'
import { syncV2Routes } from '../../../routes/sync-v2.ts'
import { routeSpecOf, type WebRoute } from '../../../routes/kit.ts'
import type { SyncV2EnginePort } from './port.ts'
import type { ContentHash, ObjectPath } from '../contracts.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import { createLocalObjectIndex } from './local-object-index.ts'
import { makeHostRestoreVersion, type HostRestoreFs } from './host-restore.ts'
import { makeSyncV2Engine } from './assemble.ts'

const sha = (bytes: Uint8Array): ContentHash =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`
const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

async function makeRoot(t: { after(fn: () => Promise<void>): void }): Promise<{ root: string; home: string; syncDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dcm-restore-fence-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const home = join(root, 'home')
  const syncDir = join(root, 'sync')
  await mkdir(home, { recursive: true })
  await mkdir(syncDir, { recursive: true })
  return { root, home, syncDir }
}

function homeFs(home: string): HostRestoreFs {
  return {
    readFile: async (rel) => new Uint8Array(await readFile(join(home, rel))),
    writeFile: async (rel, data) => {
      const abs = join(home, rel)
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, data)
    },
    remove: async (rel) => { await rm(join(home, rel), { force: true }) },
    exists: async (rel) => await stat(join(home, rel)).then(() => true, () => false),
  }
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
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      const key = rel === '' ? entry.name : `${rel}/${entry.name}`
      const info = await stat(abs)
      if (entry.isDirectory()) {
        out[`${key}/`] = { size: info.size, mtimeMs: info.mtimeMs }
        await walk(abs, key)
      } else {
        const bytes = new Uint8Array(await readFile(abs))
        out[key] = { size: info.size, mtimeMs: info.mtimeMs, hash: sha(bytes) }
      }
    }
  }
  await walk(root, '')
  return out
}

test('S-02：任意 ledger blob hash 不能恢复到 /tmp、内部状态与保留路径；合法目标但无归属证据也拒绝，盘面零变化', async (t) => {
  const { home, syncDir } = await makeRoot(t)
  const original = bytesOf('original-skill\n')
  await mkdir(join(home, 'skills'), { recursive: true })
  await writeFile(join(home, 'skills', 'keep.txt'), original)
  const originalHash = sha(original)

  const attacker = bytesOf('{"remote":"attacker-chosen"}\n')
  const ledger = createSyncV2Ledger({ syncDir })
  const attackerHash = await ledger.putBlob(attacker)
  const before = await treeSnapshot(home)
  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    osHomeDir: home,
    profile: 'web',
    syncDir,
  })

  const badPaths: ObjectPath[] = [
    '/tmp/x' as ObjectPath,
    'C:/tmp/x' as ObjectPath,
    'dsh-config-manager/sync-config.json' as ObjectPath,
    'dsh-config-manager/sync/snapshots/sync-1/manifest.json' as ObjectPath,
    'sync/snapshots/a.json' as ObjectPath,
    'skills/../escape.txt' as ObjectPath,
    'skills\\escape.txt' as ObjectPath,
    '' as ObjectPath,
  ]
  for (const bad of badPaths) {
    await assert.rejects(
      () => restore.restoreVersion(bad, attackerHash),
      (error: unknown) => (error as { code?: string }).code === 'version-record-invalid',
      `必须拒绝: ${JSON.stringify(bad)}`,
    )
  }

  await assert.rejects(
    () => restore.restoreVersion('skills/keep.txt', attackerHash),
    (error: unknown) => (error as { code?: string }).code === 'version-record-invalid',
    '仅有裸 blob hash 而无 (path,hash) 归属证据：不得覆盖合法路径',
  )

  const after = await treeSnapshot(home)
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), '不得生成任何额外文件')
  assert.equal(sha(new Uint8Array(await readFile(join(home, 'skills', 'keep.txt')))), originalHash)
})

test('S-02：合法快照与带 .done 的 ledger 记录可恢复，最终文件 sha256 精确等于目标 hash', async (t) => {
  const { home, syncDir } = await makeRoot(t)
  const desired = bytesOf('desired snapshot content\n')
  const desiredHash = sha(desired)
  const snapDir = join(syncDir, 'snapshots', 'sync-1')
  await mkdir(join(snapDir, 'custom', 'skills', 'legal'), { recursive: true })
  await writeFile(join(snapDir, 'custom', 'skills', 'legal', 'SKILL.md'), desired)
  await writeFile(join(snapDir, 'manifest.json'), JSON.stringify({
    id: 'sync-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    manifest: { sectionIds: ['skills'], deviceId: 'device-a' },
    sectionHashes: {},
  }), 'utf8')

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    osHomeDir: home,
    profile: 'web',
    syncDir,
  })
  const snapshotRestore = await restore.restoreVersion('skills/legal/SKILL.md', desiredHash)
  assert.equal(snapshotRestore.action, 'restored')
  const writtenSnapshot = new Uint8Array(await readFile(join(home, 'skills', 'legal', 'SKILL.md')))
  assert.equal(sha(writtenSnapshot), desiredHash)
  assert.deepEqual([...writtenSnapshot], [...desired])

  const ledgerBytes = bytesOf('desired ledger content\n')
  const ledgerHash = sha(ledgerBytes)
  const ledger = createSyncV2Ledger({ syncDir })
  await ledger.putBlob(ledgerBytes)
  await ledger.appendRecord('tx-restore-1', {
    seq: 1,
    txId: 'tx-restore-1',
    at: '2026-12-16T00:00:00.000Z',
    path: 'skills/from-ledger.txt' as ObjectPath,
    beforeHash: sha(bytesOf('old')),
    afterHash: ledgerHash,
    source: 'remote',
  })
  await ledger.commitTx('tx-restore-1')
  const ledgerRestore = await restore.restoreVersion('skills/from-ledger.txt', ledgerHash)
  assert.equal(ledgerRestore.action, 'restored')
  const writtenLedger = new Uint8Array(await readFile(join(home, 'skills', 'from-ledger.txt')))
  assert.equal(sha(writtenLedger), ledgerHash)
  assert.deepEqual([...writtenLedger], [...ledgerBytes])
})

test('S-02：证据源损坏 → undetermined 且拒绝恢复（不把读不出当不存在）；目标不生成', async (t) => {
  const { home, syncDir } = await makeRoot(t)
  const corruptDir = join(syncDir, 'snapshots', 'sync-bad')
  await mkdir(corruptDir, { recursive: true })
  await writeFile(join(corruptDir, 'manifest.json'), '{ not json', 'utf8')
  const target = bytesOf('target\n')
  const hash = sha(target)
  const ledger = createSyncV2Ledger({ syncDir })
  await ledger.putBlob(target)

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    osHomeDir: home,
    profile: 'web',
    syncDir,
  })
  const before = await treeSnapshot(home)
  await assert.rejects(
    () => restore.restoreVersion('skills/new.txt', hash),
    (error: unknown) => (error as { code?: string }).code === 'version-undetermined',
  )
  assert.equal(await stat(join(home, 'skills', 'new.txt')).then(() => true, () => false), false)
  assert.deepEqual(await treeSnapshot(home), before)
})

test('H1/HYP-1A：未选中 pluginData 的真实文件存在时，写前条件使用 canonical 本机事实，撤销删除进 moved-on', async (t) => {
  const { home, syncDir } = await makeRoot(t)
  const pluginBytes = bytesOf('plugin-data-present-on-disk')
  const pluginHash = sha(pluginBytes)
  await mkdir(join(home, '.a', 'data'), { recursive: true })
  await writeFile(join(home, '.a', 'data', 'x'), pluginBytes)

  const ledger = createSyncV2Ledger({ syncDir })
  await ledger.appendRecord('tx-delete', {
    seq: 1,
    txId: 'tx-delete',
    at: '2026-12-16T00:00:00.000Z',
    path: '.a/data/x' as ObjectPath,
    beforeHash: pluginHash,
    source: 'local',
  })
  await ledger.commitTx('tx-delete')

  const host = { homeDir: home, osHomeDir: home, profile: 'web' } as HostContext
  const localObjectIndex = createLocalObjectIndex({ host, adapters: [] })
  const narrowedReadCurrentHashes = async (): Promise<Record<ObjectPath, ContentHash>> => ({})
  const engine = makeSyncV2Engine(syncDir, {
    localObjectIndex,
    readCurrentHashes: narrowedReadCurrentHashes,
  })
  const plan = await engine.planUndo('tx-delete')
  assert.ok(plan !== null)
  assert.deepEqual(plan.skipped, [{ path: '.a/data/x', reason: 'moved-on' }])
  assert.deepEqual(plan.restores, [])
  assert.deepEqual([...new Uint8Array(await readFile(join(home, '.a', 'data', 'x')))], [...pluginBytes])
})

test('路由围栏：POST /restore 对保留/非法路径返回 400 且不调用引擎', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dcm-route-fence-'))
  try {
    const syncDir = join(base, 'sync')
    await mkdir(syncDir, { recursive: true })
    let engineCalls = 0
    const fakeEngine = {
      listTasks: async () => [],
      getTask: async () => { throw new Error('unused') },
      cancelTask: async () => undefined,
      setPaused: async () => undefined,
      dashboardCounts: async () => ({ localOnly: 0, remoteOnly: 0, conflicts: 0, failedTasks: 0, activeDevices: 0 }),
      previewDiff: async () => [],
      listDevices: async () => [],
      conflictTriple: async () => { throw new Error('unused') },
      restoreVersion: async () => {
        engineCalls += 1
        return { path: 'x', hash: `sha256:${'a'.repeat(64)}`, action: 'noop', safetyCopy: null }
      },
      planUndo: async () => null,
    } as unknown as SyncV2EnginePort
    const env = {
      syncDir,
      msg: (key: string) => key,
      withMutationGate: (_op: string, handler: unknown) => handler,
      syncV2Engine: fakeEngine,
    }
    const routes: WebRoute[] = syncV2Routes(env as never)
    const route = routes.find((entry) => routeSpecOf(entry)?.path === '/api/dsh-config-manager/sync/v2/restore')
    assert.ok(route !== undefined)
    for (const badPath of ['dsh-config-manager/sync-config.json', 'sync/snapshots/a.json', '/tmp/x']) {
      const state = { status: 0, body: '' }
      const req = {
        method: 'POST',
        url: '/api/dsh-config-manager/sync/v2/restore',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { host: '127.0.0.1:3080' },
        async *[Symbol.asyncIterator]() {
          yield Buffer.from(JSON.stringify({ path: badPath, hash: `sha256:${'a'.repeat(64)}` }), 'utf8')
        },
      } as unknown as IncomingMessage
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
      assert.equal(state.status, 400, badPath)
      assert.equal((JSON.parse(state.body) as { reason: string }).reason, 'invalid-request')
    }
    assert.equal(engineCalls, 0)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
