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
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import { makeSyncV2Engine } from './assemble.ts'
import { SyncV2EngineError } from './port.ts'
import type { PinnedRemoteCommitTreeSource } from './version-catalog.ts'
import { computeUndoPlanId } from '../view-types.ts'
import type { ContentHash, ObjectPath } from '../contracts.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts'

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

test('versions 已接线（resolve 面）：本机存在的版本 proven；远端固定 pin 源未接入时无其它证据为 undetermined（不是 not-found）', async (t) => {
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
  await assert.rejects(engine.restoreVersion(SKILL_PATH, missing), (error: Error & { code?: string }) => {
    // T2：真实固定 pin 源接入前，装配处显式注入 unavailable 源；无其它证据时是
    // undetermined（restore-source-failed），不得把「该源未接入」静默当成「这版不存在」。
    assert.equal(error.code, 'restore-source-failed')
    assert.match(error.message, /version-undetermined/)
    assert.doesNotMatch(error.message, /version-not-found/)
    return true
  })
})

test('未接线的源如实报缺：diff 仍是 capability-missing；conflicts 与 undo 已接线、无记录走 not-found', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)
  const engine = makeSyncV2Engine(syncDir)

  await assert.rejects(engine.previewDiff(null), (error: Error & { code?: string }) => {
    assert.equal(error.code, 'capability-missing')
    assert.match(error.message, /diff/)
    return true
  })
  // conflicts 已接本机读入器 + v2 conflict-store：该路径无冲突 ⇒ 「确知没有」⇒ not-found（404）
  await assert.rejects(engine.conflictTriple(SKILL_PATH), (error: Error) => {
    assert.equal(error.name, 'SyncV2NotFoundError')
    return true
  })
  // undo 已接 v2 账本三件套：不存在或未提交(.done)的 tx ⇒ not-found（404）
  await assert.rejects(engine.planUndo('tx-1'), (error: Error) => {
    assert.equal(error.name, 'SyncV2NotFoundError')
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

test('undo 与对象级冲突端到端接线：已提交账本产出 UndoPlan，冲突记录产出三侧 hash', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)

  const ledger = createSyncV2Ledger({ syncDir })
  const prevBytes = new TextEncoder().encode('# old skill\n')
  const prevHash = await ledger.putBlob(prevBytes)
  await ledger.appendRecord('tx-e2e-1', {
    seq: 1,
    txId: 'tx-e2e-1',
    at: '2026-12-12T10:00:00.000Z',
    path: SKILL_PATH,
    beforeHash: prevHash,
    afterHash: SKILL_HASH,
    source: 'remote',
  })
  await ledger.commitTx('tx-e2e-1')

  const conflicts = createSyncV2ConflictStore({ syncDir })
  await conflicts.record({
    path: SKILL_PATH,
    reason: 'both-modified-same-region',
    detectedAt: '2026-12-12T10:01:00.000Z',
    ancestor: { hash: prevHash, modifiedAt: null },
    local: { hash: SKILL_HASH, modifiedAt: null },
    remote: { hash: prevHash, modifiedAt: null },
  })

  const engine = makeSyncV2Engine(syncDir)
  const plan = await engine.planUndo('tx-e2e-1')
  assert.equal(plan.txId, 'tx-e2e-1')
  assert.equal(plan.restores.length, 1)
  assert.equal(plan.restores[0]?.path, SKILL_PATH)
  assert.equal(plan.restores[0]?.expectedCurrentHash, SKILL_HASH)
  assert.equal(new TextDecoder().decode(plan.restores[0]?.bytes), '# old skill\n')

  const triple = await engine.conflictTriple(SKILL_PATH)
  assert.equal(triple.path, SKILL_PATH)
  assert.equal(triple.reason, 'both-modified-same-region')
  assert.equal(triple.ancestor?.hash, prevHash)
  assert.equal(triple.local?.hash, SKILL_HASH)
})

test('applyUndo 三段式端到端：planId 匹配时执行恢复，过期 planId 抛 undo-plan-changed', async (t) => {
  const syncDir = await makeSyncDir(t)
  await seedDisk(syncDir)

  const ledger = createSyncV2Ledger({ syncDir })
  const prevBytes = new TextEncoder().encode('# old skill\n')
  const prevHash = await ledger.putBlob(prevBytes)
  await ledger.appendRecord('tx-apply-1', {
    seq: 1,
    txId: 'tx-apply-1',
    at: '2026-12-12T10:00:00.000Z',
    path: SKILL_PATH,
    beforeHash: prevHash,
    afterHash: SKILL_HASH,
    source: 'remote',
  })
  await ledger.commitTx('tx-apply-1')

  const restoredCalls: Array<{ path: string; hash: string }> = []
  const engine = makeSyncV2Engine(syncDir, {
    restoreVersion: async (path, hash) => {
      restoredCalls.push({ path, hash })
      return { path, hash, action: 'restored', safetyCopy: { token: 'pre-restore/t1', createdAt: '2026-12-12T10:02:00.000Z', existed: true } }
    },
    withMutationGate: async (_op, run) => await run(),
  })

  const plan = await engine.planUndo('tx-apply-1')
  const planId = computeUndoPlanId(plan)

  await assert.rejects(
    () => engine.applyUndo!('tx-apply-1', 'undo-deadbeefdeadbeef'),
    (error: unknown) => error instanceof SyncV2EngineError && error.code === 'undo-plan-changed',
  )
  assert.equal(restoredCalls.length, 0)

  const applied = await engine.applyUndo!('tx-apply-1', planId)
  assert.equal(applied.txId, 'tx-apply-1')
  assert.equal(applied.planId, planId)
  assert.equal(applied.restored.length, 1)
  assert.equal(applied.failed.length, 0)
  assert.deepEqual(restoredCalls, [{ path: SKILL_PATH, hash: prevHash }])
})

test('S-02 装配面：裸 ledger blob（无 .done 记录）不再让版本判定为存在', async (t) => {
  const syncDir = await makeSyncDir(t)
  const ledger = createSyncV2Ledger({ syncDir })
  const bareBytes = new TextEncoder().encode('# bare blob\n')
  const bareHash = await ledger.putBlob(bareBytes)
  // 固定 pin 源显式完整（树存在但无匹配）⇒ 四源齐全仍无归属证据才可判 absent（not-found）。
  const completeRemote: PinnedRemoteCommitTreeSource = {
    sourceId: 'remote-pin-complete',
    readTree: async () => ({ kind: 'missing' }),
  }
  const engine = makeSyncV2Engine(syncDir, { remoteCommitTree: completeRemote })
  await assert.rejects(
    () => engine.restoreVersion(SKILL_PATH, bareHash),
    (error: unknown) => error instanceof Error && error.name === 'SyncV2NotFoundError',
    '只有 blob 存在、没有带 .done 的 path↔hash 记录 ⇒ 不是可恢复版本',
  )

  await ledger.appendRecord('tx-owned-1', {
    seq: 1,
    txId: 'tx-owned-1',
    at: '2026-12-16T00:00:00.000Z',
    path: SKILL_PATH,
    afterHash: bareHash,
    source: 'remote',
  })
  await ledger.commitTx('tx-owned-1')
  await assert.rejects(
    () => engine.restoreVersion(SKILL_PATH, bareHash),
    (error: unknown) => {
      const typed = error as { code?: string; message?: string }
      assert.equal(typed.code, 'restore-aborted')
      assert.match(typed.message ?? '', /version-restore-unavailable/)
      return true
    },
    '归属证据成立后才进入写路径（测试装配未注入 restoreVersion 时如实报缺）',
  )
})

test('B-16：不走路由直接 engine.resolveConflict 仍持 GLOBAL（resolver withLock + store writeLock 同链复用）', async (t) => {
  const syncDir = await makeSyncDir(t)
  const conflicts = createSyncV2ConflictStore({ syncDir })
  await conflicts.record({
    path: SKILL_PATH,
    reason: 'both-modified-same-region',
    detectedAt: '2026-12-12T10:01:00.000Z',
    ancestor: { hash: SKILL_HASH, modifiedAt: null },
    local: { hash: SKILL_HASH, modifiedAt: null },
    remote: { hash: SKILL_HASH, modifiedAt: null },
  })

  let active: MutationLockToken | null = null
  let seq = 0
  let acquires = 0
  const ops: string[] = []
  const tokens = new Set<MutationLockToken>()
  let heldDuringLocalQuery = false
  const port: MutationLockPort = {
    async acquire(opts) {
      if (active !== null) return { state: 'LOCKED', token: null }
      acquires += 1
      seq += 1
      const token: MutationLockToken = {
        tokenId: `tok-${seq}`,
        managerId: 'test-manager',
        instanceId: 'test-instance',
        acquiredAt: Date.now(),
      }
      active = token
      tokens.add(token)
      ops.push(opts.op)
      return { state: 'ACQUIRED', token }
    },
    async release(token) {
      tokens.delete(token)
      if (active === token) active = null
    },
    validate(value): value is MutationLockToken {
      return tokens.has(value as MutationLockToken) && active === value
    },
  }
  const lockScope = createSyncV2LockScope(port)
  const engine = makeSyncV2Engine(syncDir, {
    lockScope,
    localObjectIndex: {
      async query(path) {
        heldDuringLocalQuery = active !== null
        return { kind: 'found', path, sectionId: 'skills', storage: 'file', hash: SKILL_HASH, size: 1 }
      },
    },
  })
  const summaries = await engine.listConflicts!()
  const planId = summaries[0]!.planId
  const resolved = await engine.resolveConflict!({ path: SKILL_PATH, choice: 'keep-local', planId })
  assert.equal(resolved.state, 'pending')
  assert.equal(heldDuringLocalQuery, true, '直接 resolve 必须在 GLOBAL 锁内做本机事实复核')
  assert.deepEqual(ops, ['sync-v2-conflict-resolve'], 'resolver withLock 取一次 GLOBAL，store writeLock 同链复用')
  assert.equal(acquires, 1)
  assert.equal(active, null, 'resolve 结束后必须释放 GLOBAL')
})
