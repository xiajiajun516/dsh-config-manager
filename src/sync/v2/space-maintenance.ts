/**
 * 同步账本 + 祖先版本仓（base-blobs）的空间统计与手动清理。
 *
 * 这是 `GET/POST /sync/v2/ledger` 的后端本体：只汇总两个 store 的只读事实与同一份
 * 保留策略的计划，不另立策略。自动回收走 `runtime.ts` 的轮首/轮末；这里给「环境 › 空间」
 * 的手动清理入口用：预览产出 `planId`，执行必须带同一个 `planId` 并在 GLOBAL 锁内重算比对
 * （调用方经 `withMutationGate` 持锁）。
 *
 * 口径：任一已提交账本事务读坏、或任一 baseline 读不出 ⇒ `blocked`，整次手动清理零删除，
 * 原因写进 `blockedReasons`；绝不猜引用集合去删 blob。
 */
import { createHash } from 'node:crypto'
import { lstat, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { isENOENT } from '../../utils/guards.ts'
import { collectBaselineKeepHashes, type BaselineKeepHashes } from './engine/baseline-store.ts'
import {
  createSyncV2BaseBlobStore,
  type SyncV2BaseBlobPrunePlan,
  type SyncV2BaseBlobSpaceInfo,
  type SyncV2BaseBlobStore,
} from './state/base-blob-store.ts'
import {
  createSyncV2Ledger,
  SyncV2LedgerError,
  type SyncV2Ledger,
} from './state/ledger.ts'
import {
  DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
  SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS,
  type SyncV2LedgerCleanupPlan,
  type SyncV2LedgerRetentionPolicy,
} from './state/ledger-retention.ts'
import type {
  SyncV2LedgerRetentionLimits,
  SyncV2LedgerSpaceStats,
  SyncV2LedgerWipeApplyResult,
  SyncV2LedgerWipePreview,
  SyncV2SpaceCleanupApplyResult,
  SyncV2SpaceCleanupPreview,
} from './view-types.ts'

export interface SyncV2SpaceMaintenanceOptions {
  readonly syncDir: string
  readonly policy?: SyncV2LedgerRetentionPolicy
  readonly now?: () => number
}

export type SyncV2SpaceCleanupErrorCode = 'plan-changed' | 'cleanup-blocked'

export class SyncV2SpaceCleanupError extends Error {
  readonly code: SyncV2SpaceCleanupErrorCode

  constructor(code: SyncV2SpaceCleanupErrorCode, detail: string) {
    super(`sync-v2-space-cleanup:${code}: ${detail}`)
    this.name = 'SyncV2SpaceCleanupError'
    this.code = code
  }
}

interface SpacePlanBundle {
  readonly policy: SyncV2LedgerRetentionPolicy
  readonly ledger: SyncV2Ledger
  readonly ledgerPlan: SyncV2LedgerCleanupPlan
  readonly baseStore: SyncV2BaseBlobStore
  readonly baseInfo: SyncV2BaseBlobSpaceInfo
  readonly baselines: BaselineKeepHashes
  readonly basePlan: SyncV2BaseBlobPrunePlan | null
  readonly baseFreedBytes: number
  readonly planId: string
  readonly blocked: boolean
  readonly blockedReasons: readonly string[]
  readonly preview: SyncV2SpaceCleanupPreview
}

function effectiveMinBlobAgeMs(policy: SyncV2LedgerRetentionPolicy): number {
  return policy.minBlobAgeMs ?? SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS
}

function limitsOf(policy: SyncV2LedgerRetentionPolicy): SyncV2LedgerRetentionLimits {
  return {
    maxTxCount: policy.maxTxCount,
    maxBytes: policy.maxBytes,
    maxAgeMs: policy.maxAgeMs ?? null,
    minBlobAgeMs: effectiveMinBlobAgeMs(policy),
  }
}

async function buildSpacePlan(options: SyncV2SpaceMaintenanceOptions): Promise<SpacePlanBundle> {
  const policy = options.policy ?? DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY
  const minBlobAgeMs = effectiveMinBlobAgeMs(policy)
  const ledger = createSyncV2Ledger({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const ledgerPlan = await ledger.planCleanup(policy)
  const baseStore = createSyncV2BaseBlobStore({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const baseInfo = await baseStore.inspect()
  const baselines = await collectBaselineKeepHashes(options.syncDir)
  const baseBlobBlocked = !baselines.ok
  const basePlan = baseBlobBlocked
    ? null
    : await baseStore.planPrune(baselines.keepHashes, { minAgeMs: minBlobAgeMs })
  const blocked = ledgerPlan.blocked || baseBlobBlocked
  const blockedReasons: string[] = []
  if (ledgerPlan.blocked) blockedReasons.push('ledger-unreadable')
  if (baseBlobBlocked) blockedReasons.push('baseline-unreadable')

  const baseRemoveFiles = basePlan?.removeFiles ?? []
  const baseFreedBytes = baseRemoveFiles.reduce((sum, file) => sum + file.sizeBytes, 0)
  const blockedReasonsForId = [...blockedReasons].sort()
  const canonical = JSON.stringify({
    schema: 'dcm-sync-space-cleanup-v1',
    policy: {
      maxTxCount: policy.maxTxCount,
      maxBytes: policy.maxBytes,
      maxAgeMs: policy.maxAgeMs ?? null,
      minBlobAgeMs,
    },
    ledgerPlanId: ledgerPlan.planId,
    baseBlobBlocked,
    unreadableGroups: [...baselines.unreadableGroups].sort(),
    baseRemoveFiles: [...baseRemoveFiles]
      .map((file) => ({ name: file.name, sizeBytes: file.sizeBytes }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    blocked,
    blockedReasons: blockedReasonsForId,
    retainedBytes: ledgerPlan.retainedBytes + (basePlan?.keptBytes ?? baseInfo.bytes),
  })
  const planId = `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`
  const preview: SyncV2SpaceCleanupPreview = {
    planId,
    blocked,
    blockedReasons,
    baseBlobBlocked,
    evictTxCount: blocked ? 0 : ledgerPlan.evictTxIds.length,
    removeEmptyTxCount: blocked ? 0 : ledgerPlan.removeEmptyTxIds.length,
    removeUncommittedCount: blocked ? 0 : ledgerPlan.removeUncommittedTxIds.length,
    removeOrphanDoneCount: blocked ? 0 : ledgerPlan.removeOrphanDoneTxIds.length,
    removeBlobCount: blocked ? 0 : ledgerPlan.removeBlobHashes.length,
    removeTmpCount: blocked ? 0 : ledgerPlan.removeTmpFiles.length,
    removeBaseBlobCount: blocked ? 0 : baseRemoveFiles.length,
    freedBytes: blocked ? 0 : ledgerPlan.freedBytes + baseFreedBytes,
    retainedBytes: ledgerPlan.retainedBytes + (basePlan?.keptBytes ?? baseInfo.bytes),
    overBudget: ledgerPlan.overBudget,
  }
  return {
    policy,
    ledger,
    ledgerPlan,
    baseStore,
    baseInfo,
    baselines,
    basePlan,
    baseFreedBytes,
    planId,
    blocked,
    blockedReasons,
    preview,
  }
}

/** 只读：当前占用 + 这一轮策略将释放/会保留多少（不写盘）。 */
export async function readSyncV2LedgerSpace(options: SyncV2SpaceMaintenanceOptions): Promise<SyncV2LedgerSpaceStats> {
  const bundle = await buildSpacePlan(options)
  const policy = bundle.policy
  const ledgerInfo = await bundle.ledger.inspectSpace(policy)
  const baseInfo = bundle.baseInfo
  return {
    limits: limitsOf(policy),
    ledger: {
      committedTxCount: ledgerInfo.committedTxCount,
      uncommittedTxCount: ledgerInfo.uncommittedTxCount,
      orphanDoneCount: ledgerInfo.orphanDoneCount,
      emptyCommittedTxCount: ledgerInfo.emptyCommittedTxCount,
      blobCount: ledgerInfo.blobCount,
      recordBytes: ledgerInfo.recordBytes,
      blobBytes: ledgerInfo.blobBytes,
      tempBytes: ledgerInfo.tempBytes,
      uncommittedBytes: ledgerInfo.uncommittedBytes,
      totalBytes: ledgerInfo.totalBytes,
      liveBlobBytes: ledgerInfo.liveBlobBytes,
      oldestCommittedAtMs: ledgerInfo.oldestCommittedAtMs,
      overLimit: ledgerInfo.overLimit,
      evictedAny: ledgerInfo.retention.evictedAny,
      evictedTxCount: ledgerInfo.retention.evictedTxCount,
      evictedBlobCount: ledgerInfo.retention.evictedBlobCount,
      lastEvictedAt: ledgerInfo.retention.lastEvictedAt,
    },
    baseBlobs: {
      count: baseInfo.count,
      bytes: baseInfo.bytes,
      sealedCount: baseInfo.sealedCount,
      baselineOk: bundle.baselines.ok,
      unreadableGroups: bundle.baselines.unreadableGroups,
    },
    totalBytes: ledgerInfo.totalBytes + baseInfo.bytes,
    cleanup: bundle.preview,
  }
}

/** 只读：手动清理预览（带 planId；不写盘）。 */
export async function previewSyncV2LedgerCleanup(
  options: SyncV2SpaceMaintenanceOptions,
): Promise<SyncV2SpaceCleanupPreview> {
  return (await buildSpacePlan(options)).preview
}

/**
 * 执行手动清理。调用方必须已持有同步 GLOBAL 写门（`withMutationGate`）。
 * `planId` 与当前盘面重算结果不一致 ⇒ `SyncV2SpaceCleanupError('plan-changed')`，零删除。
 */
export async function applySyncV2LedgerCleanup(
  options: SyncV2SpaceMaintenanceOptions & { readonly planId: string },
): Promise<SyncV2SpaceCleanupApplyResult> {
  const bundle = await buildSpacePlan(options)
  if (bundle.planId !== options.planId) {
    throw new SyncV2SpaceCleanupError('plan-changed', `expected ${options.planId}, got ${bundle.planId}`)
  }
  if (bundle.blocked) {
    throw new SyncV2SpaceCleanupError('cleanup-blocked', bundle.blockedReasons.join(','))
  }
  let ledgerReport: Awaited<ReturnType<SyncV2Ledger['collectGarbage']>>
  try {
    ledgerReport = await bundle.ledger.collectGarbage(bundle.policy, {
      expectedPlanId: bundle.ledgerPlan.planId,
    })
  } catch (error) {
    if (error instanceof SyncV2LedgerError && error.code === 'plan-changed') {
      throw new SyncV2SpaceCleanupError('plan-changed', error.message)
    }
    throw error
  }
  let removedBaseCount = 0
  if (bundle.basePlan !== null) {
    removedBaseCount = await bundle.baseStore.prune(bundle.baselines.keepHashes, {
      minAgeMs: effectiveMinBlobAgeMs(bundle.policy),
    })
  }
  const retention = {
    evictedAny: ledgerReport.retention.evictedTxCount > 0,
    evictedTxCount: ledgerReport.retention.evictedTxCount,
    evictedBlobCount: ledgerReport.retention.evictedBlobCount,
    lastEvictedAt: ledgerReport.retention.lastEvictedAt,
  }
  return {
    planId: bundle.planId,
    evictedTxCount: ledgerReport.evictedTxCount,
    removeEmptyTxCount: ledgerReport.removedEmptyTxCount,
    removeUncommittedCount: ledgerReport.removedUncommittedCount,
    removeOrphanDoneCount: ledgerReport.removedOrphanDoneCount,
    removeBlobCount: ledgerReport.removedBlobCount,
    removeTmpCount: ledgerReport.removedTmpCount,
    removeBaseBlobCount: removedBaseCount,
    freedBytes: ledgerReport.freedBytes + bundle.baseFreedBytes,
    retainedBytes: bundle.preview.retainedBytes,
    retention,
  }
}

/* ════════════════════════════════════════════════════════════════
 * 整块删除（manual wipe）：与按保留策略的 cleanup 独立路径/独立 planId 域
 * ════════════════════════════════════════════════════════════════ */

/** wipe planId 的用途标签：与保留策略 cleanup 的 planId 域隔离，互不误认。 */
const WIPE_PLAN_SCHEMA = 'dcm-sync-space-wipe-v1' as const

/** 仅允许删除的两个白名单根（相对 `<syncDir>/v2`）。 */
const WIPE_ROOTS = [
  { id: 'ledger', name: 'ledger' },
  { id: 'base-blobs', name: 'base-blobs' },
] as const

type WipeRootId = (typeof WIPE_ROOTS)[number]['id']

interface WipeEntry {
  readonly root: WipeRootId
  readonly rel: string
  readonly abs: string
  readonly kind: 'file' | 'dir'
  readonly size: number
  readonly mtimeMs: number
}

interface WipeScanPlan {
  readonly entries: readonly WipeEntry[]
  readonly totalBytes: number
  readonly planId: string
}

function blockedWipe(reason: string): SyncV2SpaceCleanupError {
  return new SyncV2SpaceCleanupError('cleanup-blocked', reason)
}

function errorCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code
  }
  return 'unknown'
}

function planOfWipeEntries(entries: readonly WipeEntry[]): WipeScanPlan {
  const totalBytes = entries.reduce((sum, entry) => sum + (entry.kind === 'file' ? entry.size : 0), 0)
  const canonical = JSON.stringify({
    schema: WIPE_PLAN_SCHEMA,
    roots: WIPE_ROOTS.map((root) => root.id).sort(),
    entries: entries.map((entry) => ({
      root: entry.root,
      path: entry.rel,
      kind: entry.kind,
      size: entry.size,
      mtimeMs: entry.mtimeMs,
    })),
  })
  return {
    entries,
    totalBytes,
    planId: `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`,
  }
}

/**
 * 扫描两个白名单目录（只读）：递归 `lstat`，符号链接/非普通文件/不可读一律阻塞。
 * 先完成全部校验再允许删除，避免删到一半才发现不安全目标。
 */
async function scanWipeTargets(syncDir: string): Promise<WipeScanPlan> {
  const v2Dir = join(syncDir, 'v2')
  let v2Info: Awaited<ReturnType<typeof lstat>>
  try {
    v2Info = await lstat(v2Dir)
  } catch (error) {
    if (isENOENT(error)) return planOfWipeEntries([])
    throw blockedWipe(`v2-unreadable:${errorCodeOf(error)}`)
  }
  if (v2Info.isSymbolicLink()) throw blockedWipe('v2-symlink')
  if (!v2Info.isDirectory()) throw blockedWipe('v2-not-directory')

  const entries: WipeEntry[] = []
  for (const root of WIPE_ROOTS) {
    const rootDir = join(v2Dir, root.name)
    let rootInfo: Awaited<ReturnType<typeof lstat>>
    try {
      rootInfo = await lstat(rootDir)
    } catch (error) {
      if (isENOENT(error)) continue
      throw blockedWipe(`target-unreadable:${root.id}:${errorCodeOf(error)}`)
    }
    if (rootInfo.isSymbolicLink()) throw blockedWipe(`target-symlink:${root.id}`)
    if (!rootInfo.isDirectory()) throw blockedWipe(`target-not-directory:${root.id}`)

    const walk = async (absDir: string, relDir: string): Promise<void> => {
      let names: string[]
      try {
        names = await readdir(absDir)
      } catch (error) {
        throw blockedWipe(`unreadable:${root.id}:${relDir}:${errorCodeOf(error)}`)
      }
      names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      for (const name of names) {
        const abs = join(absDir, name)
        const rel = relDir === '' ? name : `${relDir}/${name}`
        let info: Awaited<ReturnType<typeof lstat>>
        try {
          info = await lstat(abs)
        } catch (error) {
          if (isENOENT(error)) continue
          throw blockedWipe(`entry-unreadable:${root.id}:${rel}:${errorCodeOf(error)}`)
        }
        if (info.isSymbolicLink()) throw blockedWipe(`entry-symlink:${root.id}:${rel}`)
        if (info.isDirectory()) {
          entries.push({ root: root.id, rel, abs, kind: 'dir', size: 0, mtimeMs: info.mtimeMs })
          await walk(abs, rel)
          continue
        }
        if (!info.isFile()) throw blockedWipe(`entry-unsupported:${root.id}:${rel}`)
        entries.push({ root: root.id, rel, abs, kind: 'file', size: info.size, mtimeMs: info.mtimeMs })
      }
    }
    await walk(rootDir, '')
  }
  entries.sort((a, b) => {
    if (a.root !== b.root) return a.root < b.root ? -1 : 1
    return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0
  })
  return planOfWipeEntries(entries)
}

/** 只读：整块 wipe 预览（零写入；带独立 planId 与待删字节）。 */
export async function previewSyncV2LedgerWipe(
  options: SyncV2SpaceMaintenanceOptions,
): Promise<SyncV2LedgerWipePreview> {
  const plan = await scanWipeTargets(options.syncDir)
  return { planId: plan.planId, totalBytes: plan.totalBytes }
}

/**
 * 执行整块 wipe（调用方须已持 GLOBAL 写门）。门内重新扫描并比对 planId：
 * 不符 → `plan-changed`（零删除）；阻塞/不安全 → `cleanup-blocked`（零删除）。
 * 删除顺序固定：先逐项 lstat 复核并 unlink 文件，再按深度倒序 rmdir 空目录；
 * 两个根目录本身保留为空，后续 store 首次写入自动重建。
 */
export async function applySyncV2LedgerWipe(
  options: SyncV2SpaceMaintenanceOptions & { readonly planId: string },
): Promise<SyncV2LedgerWipeApplyResult> {
  const plan = await scanWipeTargets(options.syncDir)
  if (plan.planId !== options.planId) {
    throw new SyncV2SpaceCleanupError('plan-changed', `expected ${options.planId}, got ${plan.planId}`)
  }
  const files = plan.entries.filter((entry) => entry.kind === 'file')
  const dirs = plan.entries
    .filter((entry) => entry.kind === 'dir')
    .sort((a, b) => {
      const depthDelta = b.rel.split('/').length - a.rel.split('/').length
      if (depthDelta !== 0) return depthDelta
      if (a.root !== b.root) return a.root < b.root ? -1 : 1
      return a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0
    })
  let freedBytes = 0
  for (const entry of files) {
    let info: Awaited<ReturnType<typeof lstat>> | null
    try {
      info = await lstat(entry.abs)
    } catch (error) {
      if (isENOENT(error)) continue
      throw error
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      throw blockedWipe(`unsafe-target:${entry.root}:${entry.rel}`)
    }
    try {
      await unlink(entry.abs)
    } catch (error) {
      if (isENOENT(error)) continue
      throw error
    }
    freedBytes += info.size
  }
  for (const entry of dirs) {
    let info: Awaited<ReturnType<typeof lstat>> | null
    try {
      info = await lstat(entry.abs)
    } catch (error) {
      if (isENOENT(error)) continue
      throw error
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw blockedWipe(`unsafe-target:${entry.root}:${entry.rel}`)
    }
    await rmdir(entry.abs)
  }
  return { freedBytes }
}
