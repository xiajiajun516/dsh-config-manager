/**
 * 本机读入器（`local-readers.ts`）的**真数据**测试：全部在临时目录里造真实的 v1 快照目录
 * 与 `sync-state.json`，不 mock 文件系统 —— 这一层的价值就是「盘上真有什么就读到什么」，
 * 一旦换成桩，"接线接上了"这句话就不再成立。
 *
 * 覆盖三类结论：
 * - 设备：历史快照 manifest 的设备字段 + 本机身份；活跃窗口只认窗口内的 lastSeenAt。
 * - 版本：本机快照里逐文件 hash 与对象路径拼得上才算「这一版在本机」。
 * - 未知：加密（locked）快照让「找不到」变成「不知道」，必须抛错而不是返回 false（R-04）。
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { SYNC_STATE_SCHEMA_VERSION } from '../../sync-state.ts'
import {
  SYNC_V2_DEVICE_ACTIVE_WINDOW_MS,
  createSyncV2LocalReaders,
} from './local-readers.ts'

const NOW = Date.parse('2026-12-03T00:00:00.000Z')

function sha256(content: string): string {
  return `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(value, null, 2), 'utf8')
}

interface SnapshotFixture {
  readonly id: string
  readonly createdAt: string
  readonly deviceId?: string
  readonly deviceName?: string
  /** 按 skills 分区的 home 相对路径写文件（`custom/skills/<rel>`）。 */
  readonly files?: Readonly<Record<string, string>>
  /** 造一个只有密文载荷的快照（`locked`：没有密码 ⇒ 内容未知）。 */
  readonly encrypted?: boolean
}

async function writeSnapshot(syncDir: string, fixture: SnapshotFixture): Promise<void> {
  const dir = join(syncDir, 'snapshots', fixture.id)
  const manifest: Record<string, unknown> = {
    schemaVersion: 1,
    dshVersion: '0.0.0-test',
    platform: 'linux',
    sectionIds: ['skills'],
    containsSecrets: false,
  }
  if (fixture.deviceId !== undefined) manifest['deviceId'] = fixture.deviceId
  if (fixture.deviceName !== undefined) manifest['deviceName'] = fixture.deviceName

  await writeJson(join(dir, 'manifest.json'), {
    id: fixture.id,
    createdAt: fixture.createdAt,
    manifest,
    sectionHashes: {},
  })
  for (const [rel, content] of Object.entries(fixture.files ?? {})) {
    const abs = join(dir, 'custom', 'skills', ...rel.split('/'))
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content, 'utf8')
  }
  if (fixture.encrypted === true) {
    await writeJson(join(dir, 'sections.encrypted.json'), { encrypted: { info: {}, data: 'AAAA' } })
  }
}

/** 旧版「备份快照」（`core/backup.ts` 形态，顶层 schemaVersion/snapshotId/entryCount），v2 读入器应判 `foreign` 并跳过。 */
async function writeForeignBackupSnapshot(syncDir: string, id: string): Promise<void> {
  await writeJson(join(syncDir, 'snapshots', id, 'manifest.json'), {
    schemaVersion: 1,
    snapshotId: id,
    entryCount: 1,
    blobHashes: {},
    metadataHash: 'deadbeef',
  })
}

async function makeSyncDir(t: { after(fn: () => Promise<void>): void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-local-readers-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

async function writeIdentity(syncDir: string, deviceId?: string, deviceName?: string): Promise<void> {
  const state: Record<string, unknown> = {
    schemaVersion: SYNC_STATE_SCHEMA_VERSION,
    lastSyncAt: '',
    sections: {},
    lastSnapshotId: '',
    ancestorId: '',
  }
  if (deviceId !== undefined) state['deviceId'] = deviceId
  if (deviceName !== undefined) state['deviceName'] = deviceName
  await writeJson(join(syncDir, 'sync-state.json'), state)
}

test('devices：历史快照的设备字段 + 本机身份合成记录，本机恒在线', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-a', 'workstation-a')
  await writeSnapshot(syncDir, {
    id: 'sync-1',
    createdAt: '2026-12-02T10:00:00.000Z',
    deviceId: 'dev-a',
    deviceName: 'workstation-a',
    files: { 'foo/SKILL.md': '# foo\n' },
  })
  await writeSnapshot(syncDir, {
    id: 'sync-2',
    createdAt: '2026-11-20T10:00:00.000Z',
    deviceId: 'dev-b',
    deviceName: 'laptop-b',
  })

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  assert.equal(readers.currentDeviceId(), undefined, '身份尚未读盘前不得凭空给出本机 id')

  const records = await readers.readDeviceRecords()
  assert.deepEqual(
    records.map((row) => row.deviceId).sort(),
    ['dev-a', 'dev-b'],
    '两台推过快照的设备都要在（少一台就是静默丢数据）',
  )
  const self = records.find((row) => row.deviceId === 'dev-a')
  assert.equal(self?.deviceName, 'workstation-a')
  assert.equal(self?.lastSeenAt, new Date(NOW).toISOString(), '本机此刻在跑，lastSeenAt 取现在而不是上次推送时间')
  const other = records.find((row) => row.deviceId === 'dev-b')
  assert.equal(other?.lastSeenAt, '2026-11-20T10:00:00.000Z', '别的设备的 lastSeenAt 来自它那份快照的 createdAt')
  assert.equal(readers.currentDeviceId(), 'dev-a', '读盘之后本机身份必须可同步取到（list() 靠它标 isCurrent）')
})

test('devices：活跃数只数窗口内上线过的设备，窗口边界两侧各验一次', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-self', 'self')
  // 刚好在窗口内（早 1 秒）与刚好在窗口外（早 1 秒再多一点）
  const insideEdge = new Date(NOW - SYNC_V2_DEVICE_ACTIVE_WINDOW_MS + 1000).toISOString()
  const outsideEdge = new Date(NOW - SYNC_V2_DEVICE_ACTIVE_WINDOW_MS - 1000).toISOString()
  await writeSnapshot(syncDir, { id: 'sync-in', createdAt: insideEdge, deviceId: 'dev-in', deviceName: 'in' })
  await writeSnapshot(syncDir, { id: 'sync-out', createdAt: outsideEdge, deviceId: 'dev-out', deviceName: 'out' })

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  // 本机 + 窗口内一台 = 2；窗口外的 dev-out 不计。
  assert.equal(await readers.countActiveDevices(), 2)

  // 时钟推过窗口：窗口内那台也掉出去，只剩本机（它恒算活跃）。
  const later = createSyncV2LocalReaders({
    syncDir,
    now: () => NOW + SYNC_V2_DEVICE_ACTIVE_WINDOW_MS,
  })
  assert.equal(await later.countActiveDevices(), 1)
})

test('devices：旧快照没有设备字段=记录缺失（跳过），不是「未知设备」', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-a', 'workstation-a')
  await writeSnapshot(syncDir, { id: 'sync-old', createdAt: '2026-01-01T00:00:00.000Z' })

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  const records = await readers.readDeviceRecords()
  assert.deepEqual(records.map((row) => row.deviceId), ['dev-a'], '没有设备字段的快照只贡献不了设备行，不得编一台出来')
})

test('devices：manifest 坏掉必须抛错，不得静默当成「这台从没推过」', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-a', 'workstation-a')
  const dir = join(syncDir, 'snapshots', 'sync-broken')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'manifest.json'), '{ this is not json', 'utf8')

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  await assert.rejects(readers.readDeviceRecords(), (error: Error) => {
    assert.equal((error as { code?: unknown }).code, 'device-record-invalid', '必须带结构化 code 供上层精确映射')
    assert.match(error.message, /^sync-v2-sources:device-record-invalid: /)
    assert.match(error.message, /sync-broken/)
    return true
  })
})

test('versions：本机快照里 hash 与对象路径同时对上才算这一版存在', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-a', 'workstation-a')
  const content = '# foo skill\n'
  await writeSnapshot(syncDir, {
    id: 'sync-1',
    createdAt: '2026-12-02T10:00:00.000Z',
    deviceId: 'dev-a',
    files: { 'foo/SKILL.md': content },
  })

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  assert.equal(await readers.resolveVersion('skills/foo/SKILL.md', sha256(content)), true, '真存在的版本要判 true')
  assert.equal(await readers.resolveVersion('skills/foo/SKILL.md', sha256('# other\n')), false, '内容不同的 hash 不得判存在')
  assert.equal(await readers.resolveVersion('skills/bar/SKILL.md', sha256(content)), false, '路径对不上不得判存在')
})

test('versions：加密快照让「没找到」变成「不知道」，必须抛错（R-04）', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-a', 'workstation-a')
  await writeSnapshot(syncDir, {
    id: 'sync-locked',
    createdAt: '2026-12-02T10:00:00.000Z',
    deviceId: 'dev-a',
    encrypted: true,
  })
  // 同目录里还混着旧版备份快照：跳过 foreign 不得把真正的 locked 一起吞掉
  await writeForeignBackupSnapshot(syncDir, '02140d77-3ae9-4b1b-81a2-23609e2ec9fb')

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  await assert.rejects(
    readers.resolveVersion('skills/foo/SKILL.md', sha256('# foo\n')),
    (error: Error) => {
      assert.equal((error as { code?: unknown }).code, 'version-undetermined', '不得只靠 message 前缀')
      assert.match(error.message, /^sync-v2-sources:version-undetermined: /)
      assert.match(error.message, /sync-locked: locked/)
      return true
    },
  )
})

test('versions：同目录里的旧版备份快照（foreign）不阻塞版本判定与本机字节读取', async (t) => {
  const syncDir = await makeSyncDir(t)
  await writeIdentity(syncDir, 'dev-a', 'workstation-a')
  await writeSnapshot(syncDir, {
    id: 'sync-1',
    createdAt: '2026-12-02T10:00:00.000Z',
    deviceId: 'dev-a',
    files: { 'foo/SKILL.md': '# foo skill\n' },
  })
  // 真机现场：v1 同步快照旁边混着裸 uuid 的备份快照（schemaVersion/snapshotId 形态）
  await writeForeignBackupSnapshot(syncDir, '02140d77-3ae9-4b1b-81a2-23609e2ec9fb')

  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  const missing = sha256('# remote-only content\n')
  assert.equal(
    await readers.resolveVersion('skills/foo/SKILL.md', missing),
    false,
    '不存在于任何同步快照的版本应如实判 false，而不是被 foreign 拖成 undetermined',
  )
  assert.equal(
    await readers.readObjectBytes('skills/foo/SKILL.md', missing),
    null,
    '读不到这一版本机字节时返回 null，让调用方继续走 ledger / 远端兜底',
  )
  assert.equal(
    await readers.readObjectBytes('config/settings.json', sha256('{"namespaces":{}}\n')),
    null,
    'JSON 分区同样不得被 foreign 备份快照拖成 object-bytes-undetermined',
  )
})

test('versions：坏 hash 参数当场拒，不去扫盘', async (t) => {
  const syncDir = await makeSyncDir(t)
  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  await assert.rejects(readers.resolveVersion('skills/foo/SKILL.md', 'sha256:zzzz'), (error: Error) => {
    assert.equal((error as { code?: unknown }).code, 'version-record-invalid')
    assert.match(error.message, /^sync-v2-sources:version-record-invalid: /)
    return true
  })
})

test('空目录：没有任何快照与身份时给出空设备表与 0 活跃，而不是抛错', async (t) => {
  const syncDir = await makeSyncDir(t)
  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  assert.deepEqual(await readers.readDeviceRecords(), [])
  assert.equal(await readers.countActiveDevices(), 0)
  assert.equal(await readers.resolveVersion('skills/foo/SKILL.md', sha256('x')), false, '没有快照 ⇒ 确实没有这一版')
})

test('resolveVersionEvidence：区分 proven(sourceId)/absent/undetermined(sources)，损坏快照不阻塞合法证明', async (t) => {
  const syncDir = await makeSyncDir(t)
  const content = '# foo skill\n'
  await writeSnapshot(syncDir, {
    id: 'sync-1',
    createdAt: '2026-12-02T10:00:00.000Z',
    deviceId: 'dev-a',
    files: { 'foo/SKILL.md': content },
  })
  const readers = createSyncV2LocalReaders({ syncDir, now: () => NOW })
  assert.ok(readers.resolveVersionEvidence !== undefined)
  const evidence = readers.resolveVersionEvidence
  const path = 'skills/foo/SKILL.md' as const
  const proven = await evidence(path, sha256(content))
  assert.deepEqual(proven, { kind: 'proven', sourceId: 'sync-1' })
  assert.deepEqual(await evidence(path, sha256('other')), { kind: 'absent' })

  const brokenDir = join(syncDir, 'snapshots', 'sync-broken')
  await mkdir(brokenDir, { recursive: true })
  await writeFile(join(brokenDir, 'manifest.json'), '{ broken', 'utf8')
  const stillProven = await evidence(path, sha256(content))
  assert.deepEqual(stillProven, { kind: 'proven', sourceId: 'sync-1' })
  const undetermined = await evidence(path, sha256('missing-after-corrupt'))
  assert.equal(undetermined.kind, 'undetermined')
  if (undetermined.kind === 'undetermined') {
    assert.ok(undetermined.sources.includes('sync-broken'))
  }
})
