import assert from 'node:assert/strict'
import test from 'node:test'

import { ledgerSpaceCleanupViewOf, ledgerSpaceViewOf } from './ledger-space-view.ts'
import type { SyncV2LedgerSpaceStats, SyncV2SpaceCleanupPreview } from '../../sync/v2/view-types.ts'

const preview = (over: Partial<SyncV2SpaceCleanupPreview> = {}): SyncV2SpaceCleanupPreview => ({
  planId: 'sha256:abc',
  blocked: false,
  blockedReasons: [],
  baseBlobBlocked: false,
  evictTxCount: 2,
  removeEmptyTxCount: 1,
  removeUncommittedCount: 3,
  removeOrphanDoneCount: 1,
  removeBlobCount: 4,
  removeTmpCount: 2,
  removeBaseBlobCount: 5,
  freedBytes: 1024,
  retainedBytes: 2048,
  overBudget: false,
  ...over,
})

test('账本空间清理视图：聚合事务/对象计数，只有未阻塞且确有可释放字节才可清理', () => {
  const view = ledgerSpaceCleanupViewOf(preview())
  assert.equal(view.removeTxCount, 7, '淘汰 + 空事务 + 未提交 + 孤立 done')
  assert.equal(view.removeObjectCount, 9, '账本 blob + base-blobs')
  assert.equal(view.freedBytes, 1024)
  assert.equal(view.canClean, true)

  assert.equal(ledgerSpaceCleanupViewOf(preview({ freedBytes: 0 })).canClean, false)
  assert.equal(ledgerSpaceCleanupViewOf(preview({ blocked: true, blockedReasons: ['baseline-unreadable'] })).canClean, false)
  assert.equal(ledgerSpaceCleanupViewOf(preview({ overBudget: true })).overBudget, true)
})

test('账本空间卡片视图：透传上限、当前占用与 overLimit', () => {
  const stats: SyncV2LedgerSpaceStats = {
    limits: { maxTxCount: 100, maxBytes: 256 * 1024 * 1024, maxAgeMs: null, minBlobAgeMs: 600_000 },
    ledger: {
      committedTxCount: 12,
      uncommittedTxCount: 0,
      orphanDoneCount: 0,
      emptyCommittedTxCount: 0,
      blobCount: 20,
      recordBytes: 100,
      blobBytes: 400,
      tempBytes: 0,
      uncommittedBytes: 0,
      totalBytes: 500,
      liveBlobBytes: 400,
      oldestCommittedAtMs: 1,
      overLimit: true,
      evictedAny: false,
      evictedTxCount: 0,
      evictedBlobCount: 0,
      lastEvictedAt: null,
    },
    baseBlobs: { count: 3, bytes: 300, sealedCount: 0, baselineOk: true, unreadableGroups: [] },
    totalBytes: 800,
    cleanup: preview({ freedBytes: 0, blocked: true, blockedReasons: ['ledger-unreadable'] }),
  }
  const view = ledgerSpaceViewOf(stats)
  assert.equal(view.ledgerTxs, 12)
  assert.equal(view.ledgerObjects, 20)
  assert.equal(view.ledgerBytes, 500)
  assert.equal(view.baseObjects, 3)
  assert.equal(view.baseBytes, 300)
  assert.equal(view.totalBytes, 800)
  assert.equal(view.overLimit, true)
  assert.equal(view.blocked, true)
  assert.deepEqual(view.blockedReasons, ['ledger-unreadable'])
  assert.equal(view.canClean, false)
})
