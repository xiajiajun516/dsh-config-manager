/**
 * 装配点（`assemble.ts`）的接线测试：只验一件事 —— **接上的源能出真数据，没接的源如实报缺**。
 *
 * 这里刻意在临时 `syncDir` 里造真实的 v1 快照与 `sync-state.json`，然后走 `makeSyncV2Engine()`
 * 这条生产路径（宿主组合根调的就是它）：若哪天有人把 `devices`/`versions` 的注入删掉，
 * 这几个用例会立刻从「有数据」退回 `capability-missing`，不会静默变成空列表。
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { SYNC_STATE_SCHEMA_VERSION } from '../../sync-state.ts'
import { makeSyncV2Engine } from './assemble.ts'
import type { ContentHash, ObjectPath } from '../contracts.ts'

const SKILL_CONTENT = '# foo skill\n'
const SKILL_PATH = 'skills/foo/SKILL.md' as ObjectPath
const SKILL_HASH = `sha256:${createHash('sha256').update(SKILL_CONTENT, 'utf8').digest('hex')}` as ContentHash

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(value, null, 2), 'utf8')
}

async function makeSyncDir(t: { after(fn: () => Promise<void>): void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-assemble-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

/** 造一份「本机推过、带一个 skills 文件」的 v1 快照 + 本机身份。 */
async function seedDisk(syncDir: string): Promise<void> {
  await writeJson(join(syncDir, 'sync-state.json'), {
    schemaVersion: SYNC_STATE_SCHEMA_VERSION,
    lastSyncAt: '2026-12-02T10:00:00.000Z',
    sections: {},
    lastSnapshotId: 'sync-1',
    ancestorId: 'sync-1',
    deviceId: 'dev-local',
    deviceName: 'workstation',
  })
  const dir = join(syncDir, 'snapshots', 'sync-1')
  await writeJson(join(dir, 'manifest.json'), {
    id: 'sync-1',
    createdAt: '2026-12-02T10:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '0.0.0-test',
      platform: 'linux',
      sectionIds: ['skills'],
      containsSecrets: false,
      deviceId: 'dev-local',
      deviceName: 'workstation',
    },
    sectionHashes: {},
  })
  const file = join(dir, 'custom', 'skills', 'foo', 'SKILL.md')
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, SKILL_CONTENT, 'utf8')
}

test('devices 已接线：走生产装配路径能列出本机设备并标 isCurrent', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)
  const engine = makeSyncV2Engine(syncDir)

  const devices = await engine.listDevices()
  assert.equal(devices.length, 1)
  assert.equal(devices[0]?.deviceId, 'dev-local')
  assert.equal(devices[0]?.deviceName, 'workstation')
  assert.equal(devices[0]?.isCurrent, true, '本机身份靠惰性取值接上，缺了它这里会变 false')
})

test('versions 已接线（resolve 面）：本机存在的版本判 true，不存在的判 not-found', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)
  const engine = makeSyncV2Engine(syncDir)

  // resolve=true 之后才轮到写路径：写门没接 ⇒ 按 F9 报 version-restore-unavailable，不是「能力不存在」。
  await assert.rejects(engine.restoreVersion(SKILL_PATH, SKILL_HASH), (error: Error & { code?: string }) => {
    assert.equal(error.code, 'restore-aborted', '写路径错误按端口口径包成 restore-aborted')
    assert.match(error.message, /version-restore-unavailable/)
    return true
  })

  const missing = `sha256:${'0'.repeat(64)}` as ContentHash
  await assert.rejects(engine.restoreVersion(SKILL_PATH, missing), (error: Error) => {
    // not-found 走的是端口自己的消息前缀（该错误类不带 `code` 字段），断言消息而不是码。
    assert.match(error.message, /^sync-v2-engine:version-not-found: /, '本机确实没有这一版 ⇒ not-found（不是 restore-aborted）')
    return true
  })
})

test('未接线的源如实报缺：diff / undo 仍是 capability-missing；conflicts 已接线、无 pending 走 not-found', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)
  const engine = makeSyncV2Engine(syncDir)

  await assert.rejects(engine.previewDiff(null), (error: Error & { code?: string }) => {
    assert.equal(error.code, 'capability-missing')
    assert.match(error.message, /diff/)
    return true
  })
  // conflicts 已接本机读入器：该路径没有 pendingMerge ⇒ 「确知没有」⇒ not-found（404），
  // 不再是 capability-missing（那表示「这个能力根本不存在」），也不是 503 读不出。
  await assert.rejects(engine.conflictTriple(SKILL_PATH), (error: Error) => {
    assert.equal(error.name, 'SyncV2NotFoundError')
    return true
  })
  await assert.rejects(engine.planUndo('tx-1'), (error: Error & { code?: string }) => {
    assert.equal(error.code, 'capability-missing')
    assert.match(error.message, /undo/)
    return true
  })
  // 仪表盘依赖 diff：它必须整体报缺，不得只把差异数当 0 交出去。
  await assert.rejects(engine.dashboardCounts(), (error: Error & { code?: string }) => {
    assert.equal(error.code, 'capability-missing')
    assert.match(error.message, /diff/)
    return true
  })
})

test('装配是惰性单例：同一 syncDir 两次调用是同一个引擎实例', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)
  assert.equal(makeSyncV2Engine(syncDir), makeSyncV2Engine(syncDir))
})
