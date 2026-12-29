/**
 * Sync 2.0 账本与祖先缓存整块删除（manual wipe）测试。
 *
 * 覆盖：只读预览零写入、planId 独立域与盘面绑定、写门后的整块删除范围、
 * 符号链接/非法目标零删除、空状态幂等、保留策略 cleanup 不受影响、wipe 后
 * VersionCatalog/undo/restore 的诚实语义。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from './contracts.ts'
import type { ContentHash, ObjectPath } from './contracts.ts'
import { hashBytes } from './core/handlers/conflict.ts'
import { makeSyncV2Engine } from './engine/assemble.ts'
import { BASELINE_SCHEMA } from './engine/baseline-store.ts'
import { makeHostRestoreVersion } from './engine/host-restore.ts'
import type { HostRestoreFs } from './engine/host-restore.ts'
import { createSyncV2VersionCatalog } from './engine/version-catalog.ts'
import { createSyncV2Ledger } from './state/ledger.ts'
import {
  SyncV2SpaceCleanupError,
  applySyncV2LedgerCleanup,
  applySyncV2LedgerWipe,
  previewSyncV2LedgerCleanup,
  previewSyncV2LedgerWipe,
  readSyncV2LedgerSpace,
} from './space-maintenance.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

async function writeAt(root: string, rel: string, body: string | Uint8Array): Promise<void> {
  const abs = join(root, ...rel.split('/'))
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, body)
}

/** 目录树快照（相对路径 → 文件内容 sha256 / `dir` 标记），用于断言零写入。 */
async function treeSnapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const walk = async (dir: string, rel: string): Promise<void> => {
    let names: string[]
    try {
      names = await readdir(dir)
    } catch (err) {
      if ((err as { code?: string }).code === 'ENOENT') return
      throw err
    }
    names.sort()
    for (const name of names) {
      const abs = join(dir, name)
      const relPath = rel === '' ? name : `${rel}/${name}`
      const info = await lstat(abs)
      if (info.isSymbolicLink()) {
        out[relPath] = 'symlink'
      } else if (info.isDirectory()) {
        out[`${relPath}/`] = 'dir'
        await walk(abs, relPath)
      } else if (info.isFile()) {
        out[relPath] = createHash('sha256').update(await readFile(abs)).digest('hex')
      } else {
        out[relPath] = 'other'
      }
    }
  }
  await walk(root, '')
  return out
}

async function makeDirLink(target: string, link: string): Promise<void> {
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

async function removeDirLink(link: string): Promise<void> {
  try {
    await unlink(link)
  } catch {
    await rm(link, { force: true })
  }
}

/** 标准夹具：两个待删目录 + 一组绝不能被动到的其它 v2/sync 文件。 */
async function makeWipeFixture(prefix: string): Promise<{
  syncDir: string
  ledgerDir: string
  baseDir: string
  expectedTotalBytes: number
  otherFiles: Record<string, Uint8Array>
}> {
  const syncDir = await mkdtemp(join(tmpdir(), prefix))
  const ledgerDir = join(syncDir, 'v2', 'ledger')
  const baseDir = join(syncDir, 'v2', 'base-blobs')
  const aHex = 'a'.repeat(64)
  const bHex = 'b'.repeat(64)
  const parts: Array<[string, string]> = [
    [`v2/ledger/blobs/${aHex}`, 'alpha'],
    ['v2/ledger/tx-1.jsonl', '{"seq":0,"txId":"tx-1"}\n'],
    ['v2/ledger/tx-1.done', ''],
    ['v2/ledger/retention.json', '{"schema":"dcm-sync-ledger-retention-v1"}'],
    ['v2/ledger/extra-unknown.bin', 'xyz'],
    [`v2/base-blobs/${bHex}`, 'ancestor'],
    [`v2/base-blobs/${bHex}.sealed`, 'sealed-json'],
  ]
  let expectedTotalBytes = 0
  for (const [rel, body] of parts) {
    await writeAt(syncDir, rel, body)
    expectedTotalBytes += Buffer.byteLength(body, 'utf8')
  }
  await mkdir(join(ledgerDir, 'empty', 'nested'), { recursive: true })
  const baselineBody = JSON.stringify({
    schema: BASELINE_SCHEMA,
    groupId: 'default',
    savedAt: 0,
    manifest: {
      schema: MANIFEST_V2_SCHEMA,
      schemaVersion: MANIFEST_V2_VERSION,
      groupId: 'default',
      generation: 1,
      parentGeneration: null,
      createdAt: '2026-12-21T00:00:00.000Z',
      deviceId: 'dev-1',
      providerId: 'git',
      objects: {},
      tombstones: {},
      sections: {},
      capabilitiesUsed: [],
    },
  })
  const otherFiles: Record<string, Uint8Array> = {
    'v2/baseline/default.json': enc(baselineBody),
    'v2/tasks.json': enc('{"tasks":[]}'),
    'v2/conflicts.json': enc('{"conflicts":[]}'),
    'v2/restore-tx/tok/meta.json': enc('{"token":"tok"}'),
    'v2/diff-overview-cache.json': enc('{"entries":[]}'),
    'sync-state.json': enc('{"schemaVersion":3}'),
  }
  for (const [rel, bytes] of Object.entries(otherFiles)) {
    await writeAt(syncDir, rel, bytes)
  }
  return { syncDir, ledgerDir, baseDir, expectedTotalBytes, otherFiles }
}

test('wipe-preview：只读零写入，totalBytes = ledger + base-blobs 全部待删文件字节，planId 稳定', async () => {
  const fixture = await makeWipeFixture('dcm-wipe-preview-')
  const { syncDir, ledgerDir, baseDir, expectedTotalBytes } = fixture
  try {
    const ledgerBefore = await treeSnapshot(ledgerDir)
    const baseBefore = await treeSnapshot(baseDir)
    const preview = await previewSyncV2LedgerWipe({ syncDir })
    assert.match(preview.planId, /^sha256:[0-9a-f]{64}$/, 'planId 形状与 cleanup 一致但域独立')
    assert.equal(preview.totalBytes, expectedTotalBytes, 'totalBytes 含未识别文件，等于实际待删字节')
    assert.deepEqual(await treeSnapshot(ledgerDir), ledgerBefore, 'preview 对 ledger 零写入')
    assert.deepEqual(await treeSnapshot(baseDir), baseBefore, 'preview 对 base-blobs 零写入')
    const again = await previewSyncV2LedgerWipe({ syncDir })
    assert.equal(again.planId, preview.planId, '盘面未变时 planId 稳定')
    assert.equal(again.totalBytes, preview.totalBytes)
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('wipe-apply：整块清空 ledger 与 base-blobs，其它 v2/sync 文件逐字节不变，统计归零', async () => {
  const fixture = await makeWipeFixture('dcm-wipe-apply-')
  const { syncDir, ledgerDir, baseDir, expectedTotalBytes, otherFiles } = fixture
  try {
    const preview = await previewSyncV2LedgerWipe({ syncDir })
    const result = await applySyncV2LedgerWipe({ syncDir, planId: preview.planId })
    assert.deepEqual(result, { freedBytes: expectedTotalBytes }, 'freedBytes 等于预览的待删字节')

    assert.deepEqual(await readdir(ledgerDir), [], 'ledger 内容清空（根目录可保留为空）')
    assert.deepEqual(await readdir(baseDir), [], 'base-blobs 内容清空（根目录可保留为空）')
    for (const [rel, bytes] of Object.entries(otherFiles)) {
      const actual = await readFile(join(syncDir, ...rel.split('/')))
      assert.equal(actual.equals(Buffer.from(bytes)), true, `其它文件不得被动到：${rel}`)
    }

    const stats = await readSyncV2LedgerSpace({ syncDir })
    assert.equal(stats.totalBytes, 0, 'wipe 后 GET 统计归零')
    assert.equal(stats.ledger.totalBytes, 0)
    assert.equal(stats.ledger.committedTxCount, 0)
    assert.equal(stats.ledger.blobCount, 0)
    assert.equal(stats.baseBlobs.count, 0)
    assert.equal(stats.baseBlobs.bytes, 0)
    assert.equal(stats.cleanup.blocked, false, '其余 v2 状态完好，cleanup 计划仍可用')

    const ledger = createSyncV2Ledger({ syncDir })
    assert.equal((await ledger.inspectSpace()).totalBytes, 0)
    assert.deepEqual(await ledger.listCommittedTxIds(), [])

    const after = await previewSyncV2LedgerWipe({ syncDir })
    assert.equal(after.totalBytes, 0)
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: preview.planId }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'plan-changed',
      '旧 planId 在盘面变化（已清空）后必须失效',
    )
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('planId 绑定盘面且与保留策略 cleanup 独立域：变化/过期/跨模式均 plan-changed 零删除', async () => {
  const fixture = await makeWipeFixture('dcm-wipe-planid-')
  const { syncDir, ledgerDir, baseDir } = fixture
  try {
    const first = await previewSyncV2LedgerWipe({ syncDir })
    await writeAt(syncDir, 'v2/ledger/blobs/cccc', 'new-blob')
    const second = await previewSyncV2LedgerWipe({ syncDir })
    assert.notEqual(second.planId, first.planId, '盘面新增文件后 planId 必须变化')

    const before = await treeSnapshot(syncDir)
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: first.planId }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'plan-changed',
    )
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: 'sha256:deadbeef' }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'plan-changed',
    )
    assert.deepEqual(await treeSnapshot(syncDir), before, 'plan-changed 时整棵 syncDir 零删除')

    const cleanupPreview = await previewSyncV2LedgerCleanup({ syncDir })
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: cleanupPreview.planId }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'plan-changed',
      'cleanup 的 planId 不得被 wipe 接受',
    )
    await assert.rejects(
      () => applySyncV2LedgerCleanup({ syncDir, planId: second.planId }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'plan-changed',
      'wipe 的 planId 不得被 cleanup 接受',
    )
    assert.deepEqual(await treeSnapshot(syncDir), before, '跨模式误用也零删除')
    assert.deepEqual(await readdir(ledgerDir), ['blobs', 'empty', 'extra-unknown.bin', 'retention.json', 'tx-1.done', 'tx-1.jsonl'])
    assert.deepEqual(await readdir(baseDir), [`${'b'.repeat(64)}`, `${'b'.repeat(64)}.sealed`])
  } finally {
    await rm(syncDir, { recursive: true, force: true })
  }
})

test('空/不存在的 ledger 与 base-blobs：预览 0 字节、应用幂等成功且不创建目录', async () => {
  const missing = await mkdtemp(join(tmpdir(), 'dcm-wipe-missing-'))
  try {
    const preview = await previewSyncV2LedgerWipe({ syncDir: missing })
    assert.equal(preview.totalBytes, 0)
    assert.deepEqual(await applySyncV2LedgerWipe({ syncDir: missing, planId: preview.planId }), { freedBytes: 0 })
    assert.equal(existsSync(join(missing, 'v2')), false, '没有任何内容时不应凭空创建 v2 目录')
  } finally {
    await rm(missing, { recursive: true, force: true })
  }

  const empty = await mkdtemp(join(tmpdir(), 'dcm-wipe-empty-'))
  try {
    await mkdir(join(empty, 'v2', 'ledger'), { recursive: true })
    await mkdir(join(empty, 'v2', 'base-blobs'), { recursive: true })
    const preview = await previewSyncV2LedgerWipe({ syncDir: empty })
    assert.equal(preview.totalBytes, 0)
    assert.deepEqual(await applySyncV2LedgerWipe({ syncDir: empty, planId: preview.planId }), { freedBytes: 0 })
    assert.deepEqual(await applySyncV2LedgerWipe({ syncDir: empty, planId: preview.planId }), { freedBytes: 0 })
    assert.deepEqual(await readdir(join(empty, 'v2', 'ledger')), [])
    assert.deepEqual(await readdir(join(empty, 'v2', 'base-blobs')), [])
  } finally {
    await rm(empty, { recursive: true, force: true })
  }
})

test('符号链接目标不跟随：一个目标为符号链接时另一目标也零删除并报 cleanup-blocked', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-wipe-symlink-target-'))
  const outside = join(root, 'outside')
  const syncDir = join(root, 'sync')
  const link = join(syncDir, 'v2', 'ledger')
  try {
    await writeAt(outside, 'keep.txt', 'outside-content')
    await writeAt(syncDir, 'v2/base-blobs/dddd', 'base-content')
    await mkdir(dirname(link), { recursive: true })
    await makeDirLink(outside, link)

    const previewError = await previewSyncV2LedgerWipe({ syncDir }).then(() => null, (e: unknown) => e)
    assert.ok(
      previewError instanceof SyncV2SpaceCleanupError && previewError.code === 'cleanup-blocked',
      `预览必须报 cleanup-blocked，实际：${String(previewError)}`,
    )
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: `sha256:${'0'.repeat(64)}` }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'cleanup-blocked',
    )
    assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'outside-content', '绝不跟随符号链接删除目标')
    assert.equal(await readFile(join(syncDir, 'v2', 'base-blobs', 'dddd'), 'utf8'), 'base-content', '另一目标也零删除')
  } finally {
    await removeDirLink(link)
    await rm(root, { recursive: true, force: true })
  }
})

test('目标目录内的符号链接条目：不跟随、整次 wipe cleanup-blocked 且所有内容零删除', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-wipe-symlink-entry-'))
  const outside = join(root, 'outside')
  const syncDir = join(root, 'sync')
  const link = join(syncDir, 'v2', 'ledger', 'escape')
  try {
    await writeAt(outside, 'keep.txt', 'outside-content')
    await writeAt(syncDir, 'v2/ledger/tx-1.jsonl', '{}\n')
    await writeAt(syncDir, 'v2/ledger/blobs/eeee', 'blob-content')
    await writeAt(syncDir, 'v2/base-blobs/ffff', 'base-content')
    await makeDirLink(outside, link)

    await assert.rejects(
      () => previewSyncV2LedgerWipe({ syncDir }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'cleanup-blocked',
    )
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: `sha256:${'0'.repeat(64)}` }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'cleanup-blocked',
    )
    assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'outside-content', '链接目标零删除')
    assert.equal(await readFile(join(syncDir, 'v2', 'ledger', 'tx-1.jsonl'), 'utf8'), '{}\n', '同目标内正常文件零删除')
    assert.equal(await readFile(join(syncDir, 'v2', 'ledger', 'blobs', 'eeee'), 'utf8'), 'blob-content')
    assert.equal(await readFile(join(syncDir, 'v2', 'base-blobs', 'ffff'), 'utf8'), 'base-content', '另一目标零删除')
  } finally {
    await removeDirLink(link)
    await rm(root, { recursive: true, force: true })
  }
})

test('目标不是目录（ledger 为普通文件 / v2 为普通文件）：cleanup-blocked 且零删除', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-wipe-not-dir-'))
  try {
    const syncDir = join(root, 'sync1')
    await writeAt(syncDir, 'v2/ledger', 'i-am-a-file')
    await writeAt(syncDir, 'v2/base-blobs/abcd', 'base-content')
    await assert.rejects(
      () => previewSyncV2LedgerWipe({ syncDir }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'cleanup-blocked',
    )
    await assert.rejects(
      () => applySyncV2LedgerWipe({ syncDir, planId: `sha256:${'0'.repeat(64)}` }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'cleanup-blocked',
    )
    assert.equal(await readFile(join(syncDir, 'v2', 'ledger'), 'utf8'), 'i-am-a-file')
    assert.equal(await readFile(join(syncDir, 'v2', 'base-blobs', 'abcd'), 'utf8'), 'base-content')

    const syncDir2 = join(root, 'sync2')
    await writeAt(syncDir2, 'v2', 'v2-is-a-file')
    await assert.rejects(
      () => previewSyncV2LedgerWipe({ syncDir: syncDir2 }),
      (error: unknown) => error instanceof SyncV2SpaceCleanupError && error.code === 'cleanup-blocked',
    )
    assert.equal(await readFile(join(syncDir2, 'v2'), 'utf8'), 'v2-is-a-file')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('wipe 后语义：VersionCatalog absent、undo 账本清空、restore 结构化拒绝，不假装可恢复', async () => {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-wipe-after-'))
  const home = await mkdtemp(join(tmpdir(), 'dcm-wipe-home-'))
  try {
    const path = 'skills/a.txt' as ObjectPath
    const oldBytes = enc('old-version\n')
    const newBytes = enc('new-version\n')
    const oldHash = hashBytes(oldBytes) as ContentHash
    const newHash = hashBytes(newBytes) as ContentHash

    const ledger = createSyncV2Ledger({ syncDir })
    await ledger.putBlob(oldBytes)
    await ledger.putBlob(newBytes)
    await ledger.appendRecord('tx-wipe-1', {
      seq: 0,
      txId: 'tx-wipe-1',
      at: '2026-12-21T10:00:00.000Z',
      path,
      beforeHash: oldHash,
      afterHash: newHash,
      source: 'remote',
    })
    await ledger.commitTx('tx-wipe-1')
    // 祖先缓存也有内容（base-blobs store 自建目录）
    await writeAt(syncDir, `v2/base-blobs/${oldHash.slice('sha256:'.length)}`, oldBytes)

    const remoteMissing = { sourceId: 'test-empty-remote', readTree: async () => ({ kind: 'missing' as const }) }
    const beforeCatalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: remoteMissing })
    const before = await beforeCatalog.resolve(path, oldHash)
    assert.equal(before.kind, 'proven', '夹具：旧版本仅由账本提供归属证据')
    const engineBefore = makeSyncV2Engine(syncDir)
    const undoBefore = await engineBefore.listUndoTxs?.({})
    assert.equal(undoBefore?.txs.length, 1, '夹具：撤销列表里有一条事务')

    const preview = await previewSyncV2LedgerWipe({ syncDir })
    const applied = await applySyncV2LedgerWipe({ syncDir, planId: preview.planId })
    assert.equal(applied.freedBytes, preview.totalBytes)

    const afterCatalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: remoteMissing })
    const after = await afterCatalog.resolve(path, oldHash)
    assert.equal(after.kind, 'absent', '无账本/无 blob 后归属证据诚实消失（不判 proven/undetermined）')

    const engineAfter = makeSyncV2Engine(syncDir)
    const undoAfter = await engineAfter.listUndoTxs?.({})
    assert.deepEqual(undoAfter?.txs ?? [], [], '撤销列表清空')
    const ledgerAfter = createSyncV2Ledger({ syncDir })
    assert.deepEqual(await ledgerAfter.listCommittedTxIds(), [], '账本事务列表清空')
    assert.equal(await ledgerAfter.readRecords('tx-wipe-1'), null, '旧事务不可再读取/撤销')

    const restoreFs: HostRestoreFs = {
      readFile: async () => new Uint8Array(),
      writeFile: async () => {},
      remove: async () => {},
      exists: async () => false,
    }
    const restore = makeHostRestoreVersion({
      fs: restoreFs,
      homeDir: home,
      profile: 'web',
      syncDir,
      remoteCommitTree: remoteMissing,
    })
    await assert.rejects(
      () => restore.restoreVersion(path, oldHash),
      (error: unknown) => (error as { code?: unknown }).code === 'version-record-invalid'
        || (error as { code?: unknown }).code === 'version-not-retained',
      'wipe 后恢复旧版本必须结构化拒绝（version-record-invalid / version-not-retained）',
    )
  } finally {
    await rm(syncDir, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})
