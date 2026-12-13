/**
 * SYNC-LOCK-07：外部操作失败的**分档**（issue #174 只读导出 / #169 可重试外部失败）。
 *
 * 为什么值得单测：一次「导出包太大」（ZIP 条目超限，普通 Error，不带 external-failure 标记）
 * 曾经会把整库写入升进 durable SAFE MODE 并留下一条必须人工 dismiss 的 active incident ——
 * 用户以为环境坏了，其实只是备份包太大。分档之后这两类都不再阻断，也不再留 active。
 *
 * 手法：真实 `Phase3Recovery` + 真实 `JournalStore`（临时目录），只把 `fn` 换成必抛的假函数。
 * SAFE MODE 同时核对**内存标志**与**durable 标记**——只查内存会漏掉「重启后又挡回来」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fssync from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { Phase3Recovery } from '../../src/core/phase3-host.ts'
import { JournalStore, createJournalEntry } from '../../src/core/journal.ts'
import { markRetryableExternalFailure } from '../../src/core/external-failure.ts'
import type { MutationLockContext } from '../../src/utils/env-lock.ts'

const LOCK_CTX: MutationLockContext = {
  token: { tokenId: 'token-1', managerId: 'manager-1', instanceId: 'owner-test', acquiredAt: 0 },
}

/** backup-scheduler 的真实 intent 形状（`{adapter:'backup', ref:'exports', kind:'Backup'}`）。 */
const BACKUP_INTENT = { adapter: 'backup', ref: 'exports', kind: 'Backup' } as const
const SYNC_INTENT = { adapter: 'autosync', ref: 'remote', kind: 'Push' } as const

interface Tiers {
  /** 内存阻断标志（`isBlocked()`） */
  readonly safeMode: boolean
  /** durable 标记（跨重启口径） */
  readonly durable: boolean
  /** active/ 里还剩几条 */
  readonly activeCount: number
}

function mkHost(t: test.TestContext): Phase3Recovery {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'slt-'))
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }))
  return new Phase3Recovery({ dataDir: dir, packageVersion: '0.0.0-test', environmentFingerprint: 'fp' })
}

/** 跑一次必然失败的外部操作，回收「有没有升 SAFE MODE / 有没有留 active」。 */
async function runFailing(
  host: Phase3Recovery,
  opts: { operationType: string; intent: { adapter: string; ref: string; kind: string }; fail: unknown },
): Promise<Tiers> {
  let threw = false
  try {
    await host.runExternalIntent({
      operationType: opts.operationType,
      lockCtx: LOCK_CTX,
      intent: opts.intent,
      fn: async () => { throw opts.fail },
    })
  } catch {
    threw = true
  }
  assert.equal(threw, true, '失败必须抛出（调用方要靠它走自己的兜底）')
  return {
    safeMode: host.isBlocked(),
    durable: await host.store.readSafeMode(),
    activeCount: (await host.store.scanActive()).length,
  }
}

/* -------------------------------------------------- 分档矩阵 */

test('SYNC-LOCK-07-01 分档矩阵：只有「可能半写本机盘面」的失败才升 SAFE MODE 并留 active', async (t) => {
  const zipTooLarge = new Error('ZIP 条目数超过上限（12000 > 8000）')

  const cases: ReadonlyArray<{
    label: string
    operationType: string
    intent: { adapter: string; ref: string; kind: string }
    fail: unknown
    expectSafeMode: boolean
    expectActive: number
  }> = [
    {
      label: 'backup-schedule + intent Backup + ZIP 条目超限（无标记）',
      operationType: 'backup-schedule',
      intent: BACKUP_INTENT,
      fail: zipTooLarge,
      expectSafeMode: false,
      expectActive: 0,
    },
    {
      label: 'backup-manual + intent Backup + ZIP 条目超限（无标记）',
      operationType: 'backup-manual',
      intent: BACKUP_INTENT,
      fail: new Error('ZIP 条目数超过上限（12000 > 8000）'),
      expectSafeMode: false,
      expectActive: 0,
    },
    {
      label: 'autosync-push + network 标记失败',
      operationType: 'autosync-push',
      intent: SYNC_INTENT,
      fail: markRetryableExternalFailure(new Error('fetch failed'), 'network'),
      expectSafeMode: false,
      expectActive: 0,
    },
    {
      label: 'autosync-push + 普通未知 Error',
      operationType: 'autosync-push',
      intent: SYNC_INTENT,
      fail: new Error('boom'),
      expectSafeMode: true,
      expectActive: 1,
    },
    {
      label: 'import + 普通 Error',
      operationType: 'import',
      intent: { adapter: 'settings', ref: 'ns', kind: 'Apply' },
      fail: new Error('boom'),
      expectSafeMode: true,
      expectActive: 1,
    },
    {
      label: 'restore + 普通 Error',
      operationType: 'restore',
      intent: { adapter: 'settings', ref: 'ns', kind: 'Apply' },
      fail: new Error('boom'),
      expectSafeMode: true,
      expectActive: 1,
    },
    {
      label: 'reinstall + 普通 Error',
      operationType: 'reinstall',
      intent: { adapter: 'plugin', ref: 'pkg', kind: 'Install' },
      fail: new Error('boom'),
      expectSafeMode: true,
      expectActive: 1,
    },
    {
      // autosync-apply 会真的改本机配置：即使错误带 timeout 标记**也不移出 active/**（它可能半写），
      // 但**不升 SAFE MODE** —— `isNonBlockingExternalFailure` 的判据只看错误标记，不看 operationType
      // （issue #169：网络抖动不该锁死全库）。这一行的作用是「别把 #169 的豁免扩大化到移档」，
      // 同时钉住「标记失败仍然留档、仍要人看」。
      label: 'autosync-apply + timeout 标记失败（不升 SAFE MODE，但必须留 active）',
      operationType: 'autosync-apply',
      intent: SYNC_INTENT,
      fail: markRetryableExternalFailure(new Error('request timeout'), 'timeout'),
      expectSafeMode: false,
      expectActive: 1,
    },
  ]

  for (const item of cases) {
    const host = mkHost(t)
    const got = await runFailing(host, item)
    assert.equal(got.safeMode, item.expectSafeMode, `${item.label}：SAFE MODE 判定错`)
    assert.equal(got.durable, item.expectSafeMode, `${item.label}：durable 标记与内存标志不一致`)
    assert.equal(got.activeCount, item.expectActive, `${item.label}：active/ 留档判定错`)
  }
})

/* -------------------------------------------------- A1 单独确认：只读导出不看错误文本 */

test('SYNC-LOCK-07-02 只读导出判据只看 intent：同一类错误换个 operationType 就阻断', async (t) => {
  const err = () => new Error('ZIP 条目数超过上限')

  // intent 是 Backup → 不阻断。
  const asExport = await runFailing(mkHost(t), {
    operationType: 'backup-schedule', intent: BACKUP_INTENT, fail: err(),
  })
  assert.equal(asExport.safeMode, false)

  // 同一类错误，但 intent 不是 Backup → 照旧 fail-closed。
  const asOther = await runFailing(mkHost(t), {
    operationType: 'backup-schedule', intent: { adapter: 'settings', ref: 'ns', kind: 'Apply' }, fail: err(),
  })
  assert.equal(asOther.safeMode, true, 'intent 不是 backup/Backup 时不许被豁免')
  assert.equal(asOther.activeCount, 1)
})

/* -------------------------------------------------- A3 自动结案 */

/** 造一条「外部步骤结论未知」的 NEEDS_ATTENTION active 记录。 */
async function seedAttentionRecord(
  store: JournalStore,
  opts: { operationId: string; operationType: string },
): Promise<void> {
  const entry = createJournalEntry(
    opts.operationType,
    {
      operationId: opts.operationId,
      ownerInstanceId: 'owner-old',
      lockId: 'owner-old',
      packageVersion: '0.0.0-test',
      environmentFingerprint: 'fp',
    },
    new Date().toISOString(),
  )
  const seeded = {
    ...entry,
    state: 'NEEDS_ATTENTION' as const,
    error: 'seeded attention',
    steps: {
      ext: {
        adapter: 'backup', ref: 'exports', kind: 'Backup',
        external: true, beforeFp: null, afterFp: null,
        status: 'attention' as const, appliedAt: null,
      },
    },
  }
  await store.create(seeded)
}

test('SYNC-LOCK-07-03 A3：一次成功的 backup-manual 会结案旧的 backup-schedule incident，但不动 import', async (t) => {
  const host = mkHost(t)
  const store = host.store

  await seedAttentionRecord(store, { operationId: '00000000-0000-4000-8000-00000000b001', operationType: 'backup-schedule' })
  await seedAttentionRecord(store, { operationId: '00000000-0000-4000-8000-00000000b002', operationType: 'import' })
  assert.equal((await store.scanActive()).length, 2, '前置：两条都该在 active/')

  const { operationId } = await host.runExternalIntent({
    operationType: 'backup-manual',
    lockCtx: LOCK_CTX,
    intent: BACKUP_INTENT,
    fn: async () => 'ok',
  })
  assert.ok(operationId.length > 0)

  const remaining = await store.scanActive()
  assert.deepEqual(
    remaining,
    ['00000000-0000-4000-8000-00000000b002'],
    '只该结案 backup-schedule 那条；import 的必须留（它可能真的半写）',
  )
  assert.equal(await store.loadActive('00000000-0000-4000-8000-00000000b001'), null, '备份旧记录已移出 active')
})

test('SYNC-LOCK-07-04 A3 边界：非豁免 operationType 成功时不去扫（不替别家结案）', async (t) => {
  const host = mkHost(t)
  const store = host.store
  await seedAttentionRecord(store, { operationId: '00000000-0000-4000-8000-00000000b011', operationType: 'backup-schedule' })

  await host.runExternalIntent({
    operationType: 'import',
    lockCtx: LOCK_CTX,
    intent: { adapter: 'settings', ref: 'ns', kind: 'Apply' },
    fn: async () => 'ok',
  })

  assert.deepEqual(
    await store.scanActive(),
    ['00000000-0000-4000-8000-00000000b011'],
    '一次 import 成功不该顺手清掉备份 incident',
  )
})

test('SYNC-LOCK-07-05 A3 边界：ext.status 不是 attention 的 NEEDS_ATTENTION 记录不结案', async (t) => {
  const host = mkHost(t)
  const store = host.store
  const operationId = '00000000-0000-4000-8000-00000000b021'
  const entry = createJournalEntry(
    'backup-schedule',
    { operationId, ownerInstanceId: 'o', lockId: 'o', packageVersion: '0.0.0-test', environmentFingerprint: 'fp' },
    new Date().toISOString(),
  )
  // 外部步骤是 planned（「还没开始」）—— 与 attention（「结论未知」）不是一回事，不许被结案。
  await store.create({
    ...entry,
    state: 'NEEDS_ATTENTION' as const,
    steps: {
      ext: {
        adapter: 'backup', ref: 'exports', kind: 'Backup',
        external: true, beforeFp: null, afterFp: null, status: 'planned' as const, appliedAt: null,
      },
    },
  })

  await host.runExternalIntent({
    operationType: 'backup-schedule', lockCtx: LOCK_CTX, intent: BACKUP_INTENT, fn: async () => 'ok',
  })
  assert.deepEqual(await store.scanActive(), [operationId], 'planned 形状不算「可结案」')
})
