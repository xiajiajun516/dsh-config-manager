/**
 * 「环境 › 空间」里同步账本 / 祖先缓存卡的纯视图模型（node 可测，零 React / node 运行时依赖）。
 *
 * 判定只在这里：什么时候能点清理、确认弹窗要报多少事务与对象、阻塞原因怎么透出。
 * 组件只负责装配与渲染，不再另算一份。
 */
import type {
  SyncV2LedgerRetentionLimits,
  SyncV2LedgerSpaceStats,
  SyncV2SpaceCleanupPreview,
} from '../../sync/v2/view-types.ts'

export interface SyncV2SpaceCleanupView {
  readonly blocked: boolean
  readonly blockedReasons: readonly string[]
  readonly freedBytes: number
  /** 会被删掉的事务文件数（淘汰 + 空事务 + 未提交 + 孤立 done）。 */
  readonly removeTxCount: number
  /** 会被删掉的对象文件数（账本 blob + base-blobs）。 */
  readonly removeObjectCount: number
  readonly overBudget: boolean
  readonly canClean: boolean
}

export interface SyncV2LedgerSpaceView extends SyncV2SpaceCleanupView {
  readonly limits: SyncV2LedgerRetentionLimits
  readonly ledgerTxs: number
  readonly ledgerObjects: number
  readonly ledgerBytes: number
  readonly baseObjects: number
  readonly baseBytes: number
  readonly totalBytes: number
  readonly overLimit: boolean
}

export function ledgerSpaceCleanupViewOf(preview: SyncV2SpaceCleanupPreview): SyncV2SpaceCleanupView {
  const removeTxCount = preview.evictTxCount
    + preview.removeEmptyTxCount
    + preview.removeUncommittedCount
    + preview.removeOrphanDoneCount
  const removeObjectCount = preview.removeBlobCount + preview.removeBaseBlobCount
  return {
    blocked: preview.blocked,
    blockedReasons: preview.blockedReasons,
    freedBytes: preview.freedBytes,
    removeTxCount,
    removeObjectCount,
    overBudget: preview.overBudget,
    canClean: !preview.blocked && preview.freedBytes > 0,
  }
}

export function ledgerSpaceViewOf(stats: SyncV2LedgerSpaceStats): SyncV2LedgerSpaceView {
  return {
    ...ledgerSpaceCleanupViewOf(stats.cleanup),
    limits: stats.limits,
    ledgerTxs: stats.ledger.committedTxCount,
    ledgerObjects: stats.ledger.blobCount,
    ledgerBytes: stats.ledger.totalBytes,
    baseObjects: stats.baseBlobs.count,
    baseBytes: stats.baseBlobs.bytes,
    totalBytes: stats.totalBytes,
    overLimit: stats.ledger.overLimit,
  }
}
