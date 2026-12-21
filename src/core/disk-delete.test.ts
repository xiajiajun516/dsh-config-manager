/**
 * 统一「占用与删除」页宿主侧删除核心：预览（只读）→ 锁内重算比对 → 逐区整块删除。
 *
 * 用真实临时目录 + node:fs 验证盘面，断言只走可观察行为：
 *  - 14 区目录映射与体检同源；preview 字节/文件数与 scanDiskUsage 一致且零写入；
 *  - apply 绑定 planId（区集合 + 盘面摘要），不符零删除；成功删空内容并保留空根；
 *  - 符号链接/越界一律不跟随、区外哨兵不动；部分失败不中断其它区、如实返回错误码；
 *  - 运行态（其它活跃 run、sync 队列、未决 journal、SAFE MODE、locks 自持）逐项拒绝。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  DISK_DELETE_AREAS,
  applyDiskDelete,
  diskDeleteRootOf,
  normalizeDiskDeleteAreas,
  previewDiskDelete,
  removeDiskTreeContents,
  type DiskDeleteAreaId,
  type DiskDeleteApplyOptions,
} from './disk-delete.ts'
import { DISK_USAGE_AREAS, LEGACY_DATA_DIRS, scanDiskUsage, snapshotDiskUsageTree, type DiskUsageDirs } from './disk-usage.ts'

const POLICY = {
  exportsRetentionMs: 7 * 24 * 60 * 60 * 1000,
  marketRetentionMs: 7 * 24 * 60 * 60 * 1000,
  tmpRetentionMs: 24 * 60 * 60 * 1000,
  exportsExemptPrefix: 'dsh-config-auto-',
}

interface Fixture {
  root: string
  dirs: DiskUsageDirs
  cleanup: () => Promise<void>
  write: (rel: string, bytes?: number) => Promise<string>
  read: (rel: string) => Promise<string>
  exists: (rel: string) => Promise<boolean>
  link: (target: string, linkPath: string) => Promise<void>
}

async function makeFixture(): Promise<Fixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-disk-delete-'))
  const dirs: DiskUsageDirs = {
    dataDir: root,
    exportsDir: path.join(root, 'exports'),
    snapshotsDir: path.join(root, 'snapshots'),
    syncDir: path.join(root, 'sync'),
    marketCacheDir: path.join(root, 'market', 'cache'),
    marketWorkDir: path.join(root, 'market', 'work'),
    tmpDir: path.join(root, 'tmp'),
    logsDir: path.join(root, 'logs'),
    bootStateDir: path.join(root, 'boot-state'),
    migrationHistoryDir: path.join(root, 'migration-history'),
    transactionsDir: path.join(root, 'transactions'),
    locksDir: path.join(root, 'locks'),
    vaultDir: path.join(root, 'vault'),
  }
  for (const dir of [
    dirs.exportsDir,
    dirs.snapshotsDir,
    dirs.syncDir,
    dirs.marketCacheDir,
    dirs.marketWorkDir,
    dirs.tmpDir,
    dirs.logsDir,
    dirs.bootStateDir,
    dirs.migrationHistoryDir,
    dirs.transactionsDir,
    dirs.locksDir,
    dirs.vaultDir,
    path.join(root, 'rollback-points'),
    path.join(root, 'checkpoints'),
  ]) {
    await fs.mkdir(dir, { recursive: true })
  }
  const write = async (rel: string, bytes = 8): Promise<string> => {
    const target = path.join(root, rel)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, Buffer.alloc(bytes, 7))
    return target
  }
  const read = (rel: string): Promise<string> => fs.readFile(path.join(root, rel), 'utf8')
  const exists = async (rel: string): Promise<boolean> => {
    try {
      await fs.lstat(path.join(root, rel))
      return true
    } catch {
      return false
    }
  }
  const link = async (target: string, linkPath: string): Promise<void> => {
    await fs.symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
  }
  return { root, dirs, cleanup: () => fs.rm(root, { recursive: true, force: true }), write, read, exists, link }
}

/** 在每个区（13 + legacy）各放一个文件，用于核对 preview 与 disk-usage 同源 */
async function seedAllAreas(f: Fixture): Promise<Record<DiskDeleteAreaId, number>> {
  const sizes: Partial<Record<DiskDeleteAreaId, number>> = {}
  for (const area of DISK_DELETE_AREAS) {
    const bytes = 10 + DISK_DELETE_AREAS.indexOf(area)
    const dir = diskDeleteRootOf(f.dirs, area)
    const nested = path.join(dir, 'nested', 'file.bin')
    await fs.mkdir(path.dirname(nested), { recursive: true })
    await fs.writeFile(nested, Buffer.alloc(bytes, 3))
    sizes[area] = bytes
  }
  return sizes as Record<DiskDeleteAreaId, number>
}

test('14 区常量与目录映射：前 13 区逐字等于体检区，legacy-checkpoints = checkpoints', () => {
  assert.deepEqual(
    [...DISK_DELETE_AREAS],
    [...DISK_USAGE_AREAS, ...LEGACY_DATA_DIRS.map((item) => item.id)],
  )
  assert.equal(DISK_DELETE_AREAS.length, 14)
  assert.equal(DISK_DELETE_AREAS[13], 'legacy-checkpoints')
  const dirs = {
    dataDir: '/data',
    exportsDir: '/data/exports',
    snapshotsDir: '/data/snapshots',
    syncDir: '/data/sync',
    marketCacheDir: '/data/market/cache',
    marketWorkDir: '/data/market/work',
    tmpDir: '/data/tmp',
    logsDir: '/data/logs',
    bootStateDir: '/data/boot-state',
    migrationHistoryDir: '/data/migration-history',
    transactionsDir: '/data/transactions',
    locksDir: '/data/locks',
    vaultDir: '/data/vault',
  }
  assert.deepEqual(normalizeDiskDeleteAreas(['tmp', 'exports', 'tmp']), ['exports', 'tmp'], '去重并按固定区顺序规范化')
  const expected: Record<DiskDeleteAreaId, string> = {
    exports: dirs.exportsDir,
    snapshots: dirs.snapshotsDir,
    sync: dirs.syncDir,
    marketCache: dirs.marketCacheDir,
    marketWork: dirs.marketWorkDir,
    tmp: dirs.tmpDir,
    logs: dirs.logsDir,
    bootState: dirs.bootStateDir,
    migrationHistory: dirs.migrationHistoryDir,
    transactions: dirs.transactionsDir,
    locks: dirs.locksDir,
    vault: dirs.vaultDir,
    'rollback-points': path.join(dirs.dataDir, 'rollback-points'),
    'legacy-checkpoints': path.join(dirs.dataDir, 'checkpoints'),
  }
  for (const area of DISK_DELETE_AREAS) {
    assert.equal(diskDeleteRootOf(dirs, area), expected[area], '映射错误: ' + area)
  }
})

test('preview：只读零写入；字节/文件数与 scanDiskUsage（含 legacy）一致；planId 确定性且绑定区集合', async () => {
  const f = await makeFixture()
  try {
    const sizes = await seedAllAreas(f)
    const target = await f.write('tmp/extra.bin', 5)
    const report = await scanDiskUsage({ dirs: f.dirs, policy: POLICY })
    const statBefore = await fs.stat(target)
    const contentBefore = await f.read('tmp/extra.bin')

    const preview = await previewDiskDelete({ dirs: f.dirs, areas: [...DISK_DELETE_AREAS] })
    assert.match(preview.planId, /^sha256:[a-zA-Z0-9,-]+:[0-9a-f]{64}$/, 'planId 为确定性 sha256 自描述格式')
    assert.equal(preview.items.length, 14)
    assert.deepEqual(preview.items.map((item) => item.id), [...DISK_DELETE_AREAS], 'items 按固定顺序')
    let total = 0
    for (const item of preview.items) {
      const expected = item.id === 'legacy-checkpoints'
        ? report.legacy?.find((entry) => entry.id === 'legacy-checkpoints')
        : report.areas[item.id as Exclude<DiskDeleteAreaId, 'legacy-checkpoints'>]
      assert.ok(expected !== undefined, '缺少体检项: ' + item.id)
      assert.equal(item.bytes, expected.sizeBytes, '字节数应与体检一致: ' + item.id)
      assert.equal(item.fileCount, expected.fileCount, '文件数应与体检一致: ' + item.id)
      total += expected.sizeBytes
    }
    assert.equal(preview.totalBytes, total)
    assert.equal(preview.items.find((i) => i.id === 'tmp')?.bytes, sizes.tmp + 5)
    assert.equal(preview.items.find((i) => i.id === 'legacy-checkpoints')?.bytes, sizes['legacy-checkpoints'])

    // 只读：文件字节/mtime 不变，无新文件
    const statAfter = await fs.stat(target)
    assert.equal(statAfter.size, statBefore.size)
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs)
    assert.equal(await f.read('tmp/extra.bin'), contentBefore)

    const again = await previewDiskDelete({ dirs: f.dirs, areas: [...DISK_DELETE_AREAS].reverse() })
    assert.equal(again.planId, preview.planId, '区顺序不同但集合相同 → 同一 planId')
    assert.equal(again.totalBytes, preview.totalBytes)

    const subset = await previewDiskDelete({ dirs: f.dirs, areas: ['tmp'] })
    assert.notEqual(subset.planId, preview.planId, '区集合不同 → planId 不同')
  } finally {
    await f.cleanup()
  }
})

test('snapshotDiskUsageTree：不跟随区内链接，字节/文件数与体检一致', async () => {
  const f = await makeFixture()
  try {
    await f.write('tmp/real.bin', 12)
    const outside = path.join(f.root, 'outside-sentinel')
    await fs.mkdir(outside, { recursive: true })
    await fs.writeFile(path.join(outside, 'big.bin'), Buffer.alloc(100, 1))
    await f.link(outside, path.join(f.dirs.tmpDir, 'linked'))
    const snap = await snapshotDiskUsageTree(f.dirs.tmpDir)
    assert.equal(snap.sizeBytes, 12)
    assert.equal(snap.fileCount, 1)
    assert.equal(snap.rootKind, 'dir')
    const report = await scanDiskUsage({ dirs: f.dirs, policy: POLICY })
    assert.equal(report.areas.tmp.sizeBytes, snap.sizeBytes)
    assert.equal(report.areas.tmp.fileCount, snap.fileCount)
  } finally {
    await f.cleanup()
  }
})

test('apply 成功：按固定顺序删空 14 区内容并保留空根；不动 sync-profiles 与区外文件；freedBytes 如实', async () => {
  const f = await makeFixture()
  try {
    const sizes = await seedAllAreas(f)
    await f.write('sync/backup-schedule.json', 20)
    await f.write('sync/sync-config.json', 30)
    await f.write('sync-profiles/web/keep.json', 40)
    await f.write('outside.txt', 50)
    const selected = DISK_DELETE_AREAS.filter((area) => area !== 'locks')
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: selected })
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.equal(outcome.kind, 'done')
    if (outcome.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(outcome.items.map((item) => item.id), [...selected])
    for (const item of outcome.items) {
      assert.equal(item.status, 'deleted', '应删除: ' + item.id)
      const expected = item.id === 'sync' ? sizes[item.id] + 20 + 30 : sizes[item.id]
      assert.equal(item.freedBytes, expected, '释放量应为该区内容字节: ' + item.id)
    }
    const expectedFreed = selected.reduce((sum, area) => sum + sizes[area], 0) + 20 + 30
    assert.equal(outcome.freedBytes, expectedFreed)
    for (const area of selected) {
      const root = diskDeleteRootOf(f.dirs, area)
      const st = await fs.lstat(root)
      assert.equal(st.isDirectory(), true, '区根必须保留为空目录: ' + area)
      assert.deepEqual(await fs.readdir(root), [], '区根应为空: ' + area)
    }
    assert.equal(await f.exists('locks/nested/file.bin'), true, '未选中的 locks 区不动')
    assert.equal(await f.exists('sync-profiles/web/keep.json'), true, 'sync-profiles 是兄弟目录，绝不可连带删')
    assert.equal(await f.exists('outside.txt'), true, '区外文件必须保留')
  } finally {
    await f.cleanup()
  }
})

test('apply：缺失的区根不创建（保持缺失），选择它也只是零字节 no-op', async () => {
  const f = await makeFixture()
  try {
    const missingRoot = path.join(f.root, 'vault')
    await fs.rm(missingRoot, { recursive: true, force: true })
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['vault'] })
    assert.equal(preview.items[0]?.bytes, 0)
    assert.equal(preview.items[0]?.fileCount, 0)
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.equal(outcome.kind, 'done')
    if (outcome.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(outcome.items, [{ id: 'vault', status: 'deleted', freedBytes: 0 }])
    assert.equal(await f.exists('vault'), false, '缺失根不因删除而创建')
  } finally {
    await f.cleanup()
  }
})

test('plan-changed：preview 后任一选中区盘面变化 / 伪造 planId → 零删除', async () => {
  const f = await makeFixture()
  try {
    await f.write('tmp/a.bin', 10)
    await f.write('exports/b.zip', 20)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['exports', 'tmp'] })
    await f.write('tmp/new.bin', 5)

    const changed = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.deepEqual(changed, { kind: 'plan-changed' })
    assert.equal(await f.exists('tmp/a.bin'), true)
    assert.equal(await f.exists('tmp/new.bin'), true)
    assert.equal(await f.exists('exports/b.zip'), true, '盘面变化必须零删除（含其它选中区）')

    const bogus = await applyDiskDelete({ dirs: f.dirs, planId: 'not-a-real-plan' })
    assert.deepEqual(bogus, { kind: 'plan-changed' })
    assert.equal(await f.exists('tmp/a.bin'), true)

    const fresh = await previewDiskDelete({ dirs: f.dirs, areas: ['exports', 'tmp'] })
    const ok = await applyDiskDelete({ dirs: f.dirs, planId: fresh.planId })
    assert.equal(ok.kind, 'done')
  } finally {
    await f.cleanup()
  }
})

test('planId 绑定 mtime：仅修改文件 mtime 也让旧 planId 失效', async () => {
  const f = await makeFixture()
  try {
    const file = await f.write('tmp/same-size.bin', 10)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['tmp'] })
    const future = new Date(Date.now() + 60_000)
    await fs.utimes(file, future, future)
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.deepEqual(outcome, { kind: 'plan-changed' })
    assert.equal(await f.exists('tmp/same-size.bin'), true)
  } finally {
    await f.cleanup()
  }
})

test('区根为符号链接/junction → unsafe-target；区内链接只删链接本身，外部哨兵仍在', async () => {
  const f = await makeFixture()
  try {
    const outside = path.join(f.root, 'outside-sentinel')
    await fs.mkdir(outside, { recursive: true })
    const sentinel = path.join(outside, 'sentinel.txt')
    await fs.writeFile(sentinel, Buffer.alloc(64, 9))

    // 1) 区根被链接替换
    await fs.rm(f.dirs.tmpDir, { recursive: true, force: true })
    await f.link(outside, f.dirs.tmpDir)
    const previewLinkRoot = await previewDiskDelete({ dirs: f.dirs, areas: ['tmp'] })
    assert.equal(previewLinkRoot.items[0]?.bytes, 0, '链接根不展开统计')
    const linkOutcome = await applyDiskDelete({ dirs: f.dirs, planId: previewLinkRoot.planId })
    assert.equal(linkOutcome.kind, 'done')
    if (linkOutcome.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(linkOutcome.items, [{ id: 'tmp', status: 'failed', freedBytes: 0, errorCode: 'unsafe-target' }])
    assert.equal((await fs.stat(sentinel)).size, 64, '链接根目标不得被删')
    assert.equal((await fs.lstat(f.dirs.tmpDir)).isSymbolicLink(), true)

    // 2) 区内链接指向外部哨兵目录
    await fs.rm(f.dirs.tmpDir, { recursive: true, force: true })
    await fs.mkdir(f.dirs.tmpDir)
    await f.write('tmp/real.bin', 10)
    await f.link(outside, path.join(f.dirs.tmpDir, 'linked'))
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['tmp'] })
    assert.equal(preview.items[0]?.bytes, 10, '区内链接目标不计入字节')
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.equal(outcome.kind, 'done')
    if (outcome.kind !== 'done') throw new Error('unreachable')
    assert.equal(outcome.items[0]?.status, 'deleted')
    assert.equal(outcome.items[0]?.freedBytes, 10)
    assert.equal(await f.exists('tmp/real.bin'), false)
    assert.equal(await existsPath(path.join(f.dirs.tmpDir, 'linked')), false, '链接本身应被删掉')
    assert.equal((await fs.stat(sentinel)).size, 64, '链接指向的外部哨兵必须仍在')
  } finally {
    await f.cleanup()
  }
})

test('preview 后区根被链接替换 → 盘面指纹变化按 plan-changed 409 语义处理，零删除', async () => {
  const f = await makeFixture()
  try {
    await f.write('exports/a.zip', 12)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['exports'] })
    const outside = path.join(f.root, 'outside-replaced')
    await fs.mkdir(outside, { recursive: true })
    const sentinel = path.join(outside, 'sentinel.txt')
    await fs.writeFile(sentinel, Buffer.alloc(16, 2))
    await fs.rm(f.dirs.exportsDir, { recursive: true, force: true })
    await f.link(outside, f.dirs.exportsDir)
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.deepEqual(outcome, { kind: 'plan-changed' }, '根形态变化属于盘面变化，先按 planId 不符拒绝')
    assert.equal((await fs.stat(sentinel)).size, 16)
    assert.equal((await fs.lstat(f.dirs.exportsDir)).isSymbolicLink(), true)
  } finally {
    await f.cleanup()
  }
})

test('安全根检查优先于运行态判定：根不安全先返回 unsafe-target（locks 与其它活跃 run 场景）', async () => {
  const f = await makeFixture()
  try {
    const outside = path.join(f.root, 'outside-priority')
    await fs.mkdir(outside, { recursive: true })
    const sentinel = path.join(outside, 'sentinel.txt')
    await fs.writeFile(sentinel, Buffer.alloc(8, 3))
    await f.write('exports/a.zip', 7)
    // tmp 区根被链接替换；exports 正常
    await fs.rm(f.dirs.tmpDir, { recursive: true, force: true })
    await f.link(outside, f.dirs.tmpDir)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['exports', 'tmp'] })
    const out = await applyDiskDelete({
      dirs: f.dirs,
      planId: preview.planId,
      runtime: { otherRunActive: true },
    })
    assert.equal(out.kind, 'done')
    if (out.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(out.items, [
      { id: 'exports', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      { id: 'tmp', status: 'failed', freedBytes: 0, errorCode: 'unsafe-target' },
    ])
    assert.equal((await fs.stat(sentinel)).size, 8)
    assert.equal(await f.exists('exports/a.zip'), true)

    // locks 区根为链接：安全根检查优先 → unsafe-target（仍零删除）
    const f2 = await makeFixture()
    try {
      await fs.rm(f2.dirs.locksDir, { recursive: true, force: true })
      await f2.link(outside, f2.dirs.locksDir)
      const p2 = await previewDiskDelete({ dirs: f2.dirs, areas: ['locks'] })
      const out2 = await applyDiskDelete({ dirs: f2.dirs, planId: p2.planId })
      assert.equal(out2.kind, 'done')
      if (out2.kind !== 'done') throw new Error('unreachable')
      assert.deepEqual(out2.items, [
        { id: 'locks', status: 'failed', freedBytes: 0, errorCode: 'unsafe-target' },
      ])
      assert.equal((await fs.stat(sentinel)).size, 8)
    } finally {
      await f2.cleanup()
    }
  } finally {
    await f.cleanup()
  }
})

test('realpath 越界（父目录被链接到 dataDir 外）→ unsafe-target 零删除', async () => {
  const f = await makeFixture()
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-disk-delete-outside-'))
  try {
    await fs.mkdir(path.join(outside, 'cache'), { recursive: true })
    const sentinel = path.join(outside, 'cache', 'sentinel.bin')
    await fs.writeFile(sentinel, Buffer.alloc(32, 4))
    await fs.rm(path.join(f.root, 'market'), { recursive: true, force: true })
    await f.link(outside, path.join(f.root, 'market'))
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['marketCache'] })
    assert.equal(preview.items[0]?.bytes, 32, '预览仍按实际盘面统计')
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.equal(outcome.kind, 'done')
    if (outcome.kind !== 'done') throw new Error('unreachable')
    assert.equal(outcome.items[0]?.status, 'failed')
    assert.equal(outcome.items[0]?.errorCode, 'unsafe-target')
    assert.equal(outcome.items[0]?.freedBytes, 0)
    assert.equal((await fs.stat(sentinel)).size, 32, 'realpath 越界的外部哨兵必须保留')
  } finally {
    await fs.rm(outside, { recursive: true, force: true })
    await f.cleanup()
  }
})

test('部分失败：一区失败不中断其它区、已成功项不回滚；locked / write-failed 映射与逐项 freedBytes 如实', async () => {
  const f = await makeFixture()
  try {
    await f.write('exports/a.zip', 11)
    await f.write('tmp/b.bin', 7)
    await f.write('snapshots/s1/data.json', 13)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['exports', 'snapshots', 'tmp'] })
    const injected: DiskDeleteApplyOptions['removeContents'] = async (root) => {
      if (root === f.dirs.tmpDir) {
        throw Object.assign(new Error('busy'), { code: 'EBUSY', freedBytes: 3 })
      }
      if (root === f.dirs.exportsDir) {
        throw Object.assign(new Error('io'), { code: 'EIO' })
      }
      return removeDiskTreeContents(root)
    }
    const outcome = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId, removeContents: injected })
    assert.equal(outcome.kind, 'done')
    if (outcome.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(outcome.items, [
      { id: 'exports', status: 'failed', freedBytes: 0, errorCode: 'write-failed' },
      { id: 'snapshots', status: 'deleted', freedBytes: 13 },
      { id: 'tmp', status: 'failed', freedBytes: 3, errorCode: 'locked' },
    ])
    assert.equal(outcome.freedBytes, 3 + 13)
    assert.equal(await f.exists('exports/a.zip'), true, '失败区未删内容保留')
    assert.equal(await f.exists('tmp/b.bin'), true)
    assert.equal(await f.exists('snapshots/s1/data.json'), false, '其它区照常删除且不回滚')
  } finally {
    await f.cleanup()
  }
})

test('运行态拒绝：其它活跃 run → 全部 operation-running；sync 队列/轮次 → 仅 sync 失败；探测异常 fail-closed', async () => {
  const f = await makeFixture()
  try {
    await f.write('sync/sync-config.json', 9)
    await f.write('tmp/a.bin', 5)
    await f.write('exports/a.zip', 6)

    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['exports', 'sync', 'tmp'] })
    const blocked = await applyDiskDelete({
      dirs: f.dirs,
      planId: preview.planId,
      runtime: { otherRunActive: true },
    })
    assert.equal(blocked.kind, 'done')
    if (blocked.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(
      blocked.items.map((item) => [item.id, item.status, item.errorCode]),
      [
        ['exports', 'failed', 'operation-running'],
        ['sync', 'failed', 'operation-running'],
        ['tmp', 'failed', 'operation-running'],
      ],
    )
    assert.equal(await f.exists('tmp/a.bin'), true)
    assert.equal(await f.exists('sync/sync-config.json'), true)

    const syncBusy = await applyDiskDelete({
      dirs: f.dirs,
      planId: preview.planId,
      runtime: { otherRunActive: false, syncBusy: async () => true },
    })
    assert.equal(syncBusy.kind, 'done')
    if (syncBusy.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(syncBusy.items, [
      { id: 'exports', status: 'deleted', freedBytes: 6 },
      { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      { id: 'tmp', status: 'deleted', freedBytes: 5 },
    ])
    assert.equal(await f.exists('sync/sync-config.json'), true, 'sync 运行中不得删除 sync 区')
    assert.equal(await f.exists('tmp/a.bin'), false)
    assert.equal(await f.exists('exports/a.zip'), false)

    // 探测抛错 → 仅 sync 失败 write-failed（fail-closed，不删 sync）
    await f.write('sync/sync-config.json', 9)
    const preview2 = await previewDiskDelete({ dirs: f.dirs, areas: ['sync', 'tmp'] })
    const probeError = await applyDiskDelete({
      dirs: f.dirs,
      planId: preview2.planId,
      runtime: { syncBusy: async () => { throw new Error('probe failed') } },
    })
    assert.equal(probeError.kind, 'done')
    if (probeError.kind !== 'done') throw new Error('unreachable')
    assert.equal(probeError.items[0]?.id, 'sync')
    assert.equal(probeError.items[0]?.status, 'failed')
    assert.equal(probeError.items[0]?.errorCode, 'write-failed')
    assert.equal(probeError.items[1]?.status, 'deleted')
    assert.equal(await f.exists('sync/sync-config.json'), true)
  } finally {
    await f.cleanup()
  }
})

test('transactions：存在未决 active journal 或 SAFE MODE 标记 → operation-running 且零删除；清空后其它区不受影响', async () => {
  const f = await makeFixture()
  try {
    await f.write('transactions/active/11111111-1111-4111-8111-111111111111.json', 16)
    await f.write('tmp/a.bin', 5)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['tmp', 'transactions'] })
    const activeBlock = await applyDiskDelete({ dirs: f.dirs, planId: preview.planId })
    assert.equal(activeBlock.kind, 'done')
    if (activeBlock.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(activeBlock.items, [
      { id: 'tmp', status: 'deleted', freedBytes: 5 },
      { id: 'transactions', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ])
    assert.equal(await f.exists('transactions/active/11111111-1111-4111-8111-111111111111.json'), true)

    // 清掉 active journal，但留 SAFE MODE 标记：仍拒绝
    await fs.rm(path.join(f.dirs.transactionsDir, 'active'), { recursive: true, force: true })
    await fs.writeFile(path.join(f.dirs.transactionsDir, 'safe-mode'), 'blocked')
    const previewSafe = await previewDiskDelete({ dirs: f.dirs, areas: ['transactions'] })
    const safeBlock = await applyDiskDelete({ dirs: f.dirs, planId: previewSafe.planId })
    assert.equal(safeBlock.kind, 'done')
    if (safeBlock.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(safeBlock.items, [
      { id: 'transactions', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ])
    assert.equal(await f.exists('transactions/safe-mode'), true)

    // 去掉标记后可删（只剩 completed 历史等）
    await fs.rm(path.join(f.dirs.transactionsDir, 'safe-mode'))
    await f.write('transactions/completed/22222222-2222-4222-8222-222222222222.json', 12)
    const previewOk = await previewDiskDelete({ dirs: f.dirs, areas: ['transactions'] })
    const ok = await applyDiskDelete({ dirs: f.dirs, planId: previewOk.planId })
    assert.equal(ok.kind, 'done')
    if (ok.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(ok.items, [{ id: 'transactions', status: 'deleted', freedBytes: 12 }])
    assert.deepEqual(await fs.readdir(f.dirs.transactionsDir), [])
  } finally {
    await f.cleanup()
  }
})

test('locks：当前持有者锁文件不破坏 planId 一致性；整区恒 operation-running 零删除（含陈旧残留）', async () => {
  const f = await makeFixture()
  try {
    // 预览时 locks 只有陈旧残留（没有 environment.lock，不会挡写门）
    await f.write('locks/environment.heartbeat.deadbeef', 24)
    await f.write('tmp/a.bin', 3)
    const preview = await previewDiskDelete({ dirs: f.dirs, areas: ['locks', 'tmp'] })
    await f.write('locks/environment.lock', 40)
    await f.write('locks/environment.heartbeat.own-instance', 30)
    await f.write('locks/.dshcm.environment.heartbeat.own-instance.123.abc.tmp', 12)
    const outcome = await applyDiskDelete({
      dirs: f.dirs,
      planId: preview.planId,
      ownLockInstanceId: 'own-instance',
    })
    assert.equal(outcome.kind, 'done')
    if (outcome.kind !== 'done') throw new Error('unreachable')
    assert.deepEqual(outcome.items, [
      { id: 'tmp', status: 'deleted', freedBytes: 3 },
      { id: 'locks', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ])
    assert.equal(await f.exists('locks/environment.lock'), true, '当前持有者的锁绝不可删')
    assert.equal(await f.exists('locks/environment.heartbeat.own-instance'), true)
    assert.equal(await f.exists('locks/environment.heartbeat.deadbeef'), true, 'locks 整区不做半删')
    assert.equal(await f.exists('tmp/a.bin'), false)

    // 预览时 locks 为空 + 无目录，apply 时只有自己的锁文件 → planId 仍一致（不因取锁误报 plan-changed）
    const f2 = await makeFixture()
    try {
      await fs.rm(f2.dirs.locksDir, { recursive: true, force: true })
      const freshPreview = await previewDiskDelete({ dirs: f2.dirs, areas: ['locks'] })
      await f2.write('locks/environment.lock', 40)
      await f2.write('locks/environment.heartbeat.own-instance', 30)
      const res = await applyDiskDelete({
        dirs: f2.dirs,
        planId: freshPreview.planId,
        ownLockInstanceId: 'own-instance',
      })
      assert.equal(res.kind, 'done', '取锁制造的文件必须从 locks 计划摘要中排除')
      if (res.kind !== 'done') throw new Error('unreachable')
      assert.deepEqual(res.items, [
        { id: 'locks', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
      ])
    } finally {
      await f2.cleanup()
    }
  } finally {
    await f.cleanup()
  }
})

async function existsPath(target: string): Promise<boolean> {
  try {
    await fs.lstat(target)
    return true
  } catch {
    return false
  }
}
