/**
 * Sync 2.0 撤销账本的保留策略与清理规划（纯函数层）。
 *
 * 口径（2026-12-18 用户确认）：
 * - 保留 = 按 `.done` mtime 倒序（同 mtime 按 txId 升序）的「最新前缀」；
 * - 上限 = 100 条已提交事务 + 256 MiB（保留事务引用的去重 blob 字节 + 记录文件字节）；
 * - 年龄上限可选，默认关闭；最新一条事务永远保留（即使单独超预算）；
 * - blob 存活 = 保留事务记录里出现的 beforeHash ∪ afterHash；其余按可达性回收；
 * - 缺 `.done` 的 `.jsonl`、缺 `.jsonl` 的 `.done`、空事务、崩溃临时文件都是无主垃圾；
 * - 任一已提交事务记录读坏 ⇒ 整轮 blocking：不删任何东西，不猜引用集合。
 *
 * 本模块不碰磁盘：读盘/删盘/水位由 `ledger.ts` 负责，判定与 planId 在这里，便于单测。
 */
import { createHash } from 'node:crypto';

import type { ContentHash } from '../contracts.ts';

export const LEDGER_RETENTION_SCHEMA = 'dcm-sync-ledger-retention-v1' as const;
export const LEDGER_CLEANUP_PLAN_SCHEMA = 'dcm-sync-ledger-cleanup-plan-v1' as const;
export const RETENTION_WATERMARK_NAME = 'retention.json' as const;
export const SYNC_V2_LEDGER_DEFAULT_MAX_TX_COUNT = 100;
export const SYNC_V2_LEDGER_DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
export const SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS = 10 * 60 * 1000;

export interface SyncV2LedgerRetentionPolicy {
  /** 最多保留多少条已提交事务（最后一条不计上限，永远保留）。 */
  readonly maxTxCount: number;
  /** 保留记录文件 + 去重后存活 blob 的字节上限。 */
  readonly maxBytes: number;
  /** 可选年龄上限（毫秒）；缺省不按年龄淘汰。 */
  readonly maxAgeMs?: number;
  /** 不可达 blob / 崩溃临时文件的保护窗口（毫秒）；0 = 不保护。缺省 10 分钟。 */
  readonly minBlobAgeMs?: number;
}

export const DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY: SyncV2LedgerRetentionPolicy = Object.freeze({
  maxTxCount: SYNC_V2_LEDGER_DEFAULT_MAX_TX_COUNT,
  maxBytes: SYNC_V2_LEDGER_DEFAULT_MAX_BYTES,
  minBlobAgeMs: SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS,
});

export interface SyncV2LedgerRetentionWatermark {
  readonly schema: typeof LEDGER_RETENTION_SCHEMA;
  readonly evictedTxCount: number;
  readonly evictedBlobCount: number;
  readonly lastEvictedAt: string | null;
}

export interface SyncV2LedgerRetentionView {
  readonly evictedAny: boolean;
  readonly evictedTxCount: number;
  readonly evictedBlobCount: number;
  readonly lastEvictedAt: string | null;
  /** retention.json 存在但不是合法水位（保守视为「发生过淘汰」）。 */
  readonly corrupt: boolean;
}

export interface SyncV2LedgerSpaceInfo {
  readonly policy: SyncV2LedgerRetentionPolicy;
  readonly committedTxCount: number;
  readonly uncommittedTxCount: number;
  readonly orphanDoneCount: number;
  readonly emptyCommittedTxCount: number;
  readonly blobCount: number;
  readonly recordBytes: number;
  readonly blobBytes: number;
  readonly tempBytes: number;
  readonly uncommittedBytes: number;
  readonly totalBytes: number;
  /** 被任一已提交事务引用（或任一条读坏、引用未知时取全部）的 blob 字节。 */
  readonly liveBlobBytes: number;
  readonly oldestCommittedAtMs: number | null;
  /** 按当前策略是否已超出数量或字节上限（不判断清理后是否仍超）。 */
  readonly overLimit: boolean;
  readonly retention: SyncV2LedgerRetentionView;
}

/** 已提交事务的读入事实；`hashes === null` 表示 `.jsonl` 读不出（记录损坏等）。 */
export interface LedgerRetentionTxInput {
  readonly txId: string;
  readonly doneMtimeMs: number;
  readonly recordBytes: number;
  readonly hashes: readonly ContentHash[] | null;
}

export interface LedgerRetentionBlobInput {
  readonly hash: ContentHash;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

export interface LedgerRetentionTmpInput {
  readonly dir: 'root' | 'blobs';
  readonly name: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

export interface LedgerRetentionUncommittedInput {
  readonly txId: string;
  readonly bytes: number;
}

export interface LedgerRetentionInput {
  readonly txs: readonly LedgerRetentionTxInput[];
  readonly emptyTxIds: readonly string[];
  readonly emptyTxBytes: number;
  readonly uncommitted: readonly LedgerRetentionUncommittedInput[];
  readonly orphanDoneTxIds: readonly string[];
  readonly blobs: readonly LedgerRetentionBlobInput[];
  readonly tmpFiles: readonly LedgerRetentionTmpInput[];
  readonly nowMs: number;
}

export interface SyncV2LedgerCleanupPlan {
  readonly planId: string;
  /** 有已提交事务记录读坏时为 true：计划里没有任何删除动作。 */
  readonly blocked: boolean;
  readonly unreadableTxIds: readonly string[];
  readonly keepTxIds: readonly string[];
  readonly evictTxIds: readonly string[];
  readonly removeEmptyTxIds: readonly string[];
  readonly removeUncommittedTxIds: readonly string[];
  readonly removeOrphanDoneTxIds: readonly string[];
  readonly removeBlobHashes: readonly ContentHash[];
  readonly removeTmpFiles: readonly { readonly dir: 'root' | 'blobs'; readonly name: string }[];
  readonly retainedRecordBytes: number;
  readonly retainedBlobBytes: number;
  readonly retainedBytes: number;
  readonly freedBytes: number;
  readonly overBudget: boolean;
  readonly policy: SyncV2LedgerRetentionPolicy;
}

export function assertLedgerRetentionPolicy(policy: SyncV2LedgerRetentionPolicy): void {
  if (!Number.isInteger(policy.maxTxCount) || policy.maxTxCount < 1) {
    throw new RangeError(`ledger retention: maxTxCount must be an integer >= 1 (got ${String(policy.maxTxCount)})`);
  }
  if (!Number.isFinite(policy.maxBytes) || policy.maxBytes <= 0) {
    throw new RangeError(`ledger retention: maxBytes must be a positive number (got ${String(policy.maxBytes)})`);
  }
  if (policy.maxAgeMs !== undefined && (!Number.isFinite(policy.maxAgeMs) || policy.maxAgeMs <= 0)) {
    throw new RangeError(`ledger retention: maxAgeMs must be a positive number when present (got ${String(policy.maxAgeMs)})`);
  }
  if (policy.minBlobAgeMs !== undefined && (!Number.isFinite(policy.minBlobAgeMs) || policy.minBlobAgeMs < 0)) {
    throw new RangeError(
      `ledger retention: minBlobAgeMs must be a non-negative number when present (got ${String(policy.minBlobAgeMs)})`,
    );
  }
}

function newestFirst(a: LedgerRetentionTxInput, b: LedgerRetentionTxInput): number {
  if (b.doneMtimeMs !== a.doneMtimeMs) return b.doneMtimeMs - a.doneMtimeMs;
  return a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0;
}

function sortedStrings(values: readonly string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function pastGrace(nowMs: number, mtimeMs: number, minAgeMs: number): boolean {
  // 0 = 不保护；大于 0 时未来 mtime（时钟回拨/异常）一律不删。
  return minAgeMs <= 0 || nowMs - mtimeMs >= minAgeMs;
}

export function planLedgerRetention(
  input: LedgerRetentionInput,
  policy: SyncV2LedgerRetentionPolicy,
): SyncV2LedgerCleanupPlan {
  assertLedgerRetentionPolicy(policy);
  const minBlobAgeMs = policy.minBlobAgeMs ?? SYNC_V2_LEDGER_DEFAULT_MIN_BLOB_AGE_MS;
  const unreadableTxIds = sortedStrings(
    input.txs.filter((tx) => tx.hashes === null).map((tx) => tx.txId),
  );
  const blocked = unreadableTxIds.length > 0;
  const blobByHash = new Map(input.blobs.map((blob) => [blob.hash, blob]));
  const allBlobBytes = input.blobs.reduce((sum, blob) => sum + blob.sizeBytes, 0);
  const allRecordBytes = input.txs.reduce((sum, tx) => sum + tx.recordBytes, 0) + input.emptyTxBytes;

  const buildPlan = (parts: {
    keepTxIds: readonly string[];
    evictTxIds: readonly string[];
    removeEmptyTxIds: readonly string[];
    removeUncommittedTxIds: readonly string[];
    removeOrphanDoneTxIds: readonly string[];
    removeBlobHashes: readonly ContentHash[];
    removeTmpFiles: readonly { dir: 'root' | 'blobs'; name: string }[];
    retainedRecordBytes: number;
    retainedBlobBytes: number;
    freedBytes: number;
    overBudget: boolean;
  }): SyncV2LedgerCleanupPlan => {
    const keepTxIds = sortedStrings(parts.keepTxIds);
    const evictTxIds = sortedStrings(parts.evictTxIds);
    const removeEmptyTxIds = sortedStrings(parts.removeEmptyTxIds);
    const removeUncommittedTxIds = sortedStrings(parts.removeUncommittedTxIds);
    const removeOrphanDoneTxIds = sortedStrings(parts.removeOrphanDoneTxIds);
    const removeBlobHashes = [...parts.removeBlobHashes].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const removeTmpFiles = [...parts.removeTmpFiles].sort((a, b) => {
      if (a.dir !== b.dir) return a.dir < b.dir ? -1 : 1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    const retainedBytes = parts.retainedRecordBytes + parts.retainedBlobBytes;
    const canonical = JSON.stringify({
      schema: LEDGER_CLEANUP_PLAN_SCHEMA,
      policy: {
        maxTxCount: policy.maxTxCount,
        maxBytes: policy.maxBytes,
        maxAgeMs: policy.maxAgeMs ?? null,
        minBlobAgeMs,
      },
      blocked,
      unreadableTxIds,
      keepTxIds,
      evictTxIds,
      removeEmptyTxIds,
      removeUncommittedTxIds,
      removeOrphanDoneTxIds,
      removeBlobHashes,
      removeTmpFiles,
      retainedRecordBytes: parts.retainedRecordBytes,
      retainedBlobBytes: parts.retainedBlobBytes,
      retainedBytes,
      freedBytes: parts.freedBytes,
      overBudget: parts.overBudget,
    });
    const planId = `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
    return {
      planId,
      blocked,
      unreadableTxIds,
      keepTxIds,
      evictTxIds,
      removeEmptyTxIds,
      removeUncommittedTxIds,
      removeOrphanDoneTxIds,
      removeBlobHashes,
      removeTmpFiles,
      retainedRecordBytes: parts.retainedRecordBytes,
      retainedBlobBytes: parts.retainedBlobBytes,
      retainedBytes,
      freedBytes: parts.freedBytes,
      overBudget: parts.overBudget,
      policy,
    };
  };

  if (blocked) {
    // 引用集合读不出：不删任何东西（连无主垃圾也不删），等故障显性暴露后下轮重算。
    const retainedRecordBytes = allRecordBytes;
    const retainedBlobBytes = allBlobBytes;
    return buildPlan({
      keepTxIds: [...input.txs.map((tx) => tx.txId), ...input.emptyTxIds],
      evictTxIds: [],
      removeEmptyTxIds: [],
      removeUncommittedTxIds: [],
      removeOrphanDoneTxIds: [],
      removeBlobHashes: [],
      removeTmpFiles: [],
      retainedRecordBytes,
      retainedBlobBytes,
      freedBytes: 0,
      overBudget: retainedRecordBytes + retainedBlobBytes > policy.maxBytes,
    });
  }

  const ordered = [...input.txs].sort(newestFirst);
  const kept: LedgerRetentionTxInput[] = [];
  const live = new Set<ContentHash>();
  let retainedRecordBytes = 0;
  let retainedBlobBytes = 0;
  let overBudget = false;
  for (let index = 0; index < ordered.length; index += 1) {
    const tx = ordered[index]!;
    const isNewest = index === 0;
    if (!isNewest) {
      if (kept.length >= policy.maxTxCount) break;
      if (policy.maxAgeMs !== undefined && input.nowMs - tx.doneMtimeMs > policy.maxAgeMs) break;
    }
    const hashes = tx.hashes ?? [];
    const freshHashes = [...new Set(hashes)].filter((hash) => !live.has(hash));
    let nextBlobBytes = retainedBlobBytes;
    for (const hash of freshHashes) {
      const blob = blobByHash.get(hash);
      if (blob !== undefined) nextBlobBytes += blob.sizeBytes;
    }
    const nextRecordBytes = retainedRecordBytes + tx.recordBytes;
    if (!isNewest && nextRecordBytes + nextBlobBytes > policy.maxBytes) break;
    kept.push(tx);
    retainedRecordBytes = nextRecordBytes;
    retainedBlobBytes = nextBlobBytes;
    for (const hash of hashes) live.add(hash);
    if (isNewest && nextRecordBytes + nextBlobBytes > policy.maxBytes) overBudget = true;
  }
  const keptSet = new Set(kept.map((tx) => tx.txId));
  const evictTxIds = ordered.filter((tx) => !keptSet.has(tx.txId)).map((tx) => tx.txId);
  const removeBlobHashes: ContentHash[] = [];
  let freedBlobBytes = 0;
  for (const blob of input.blobs) {
    if (live.has(blob.hash)) continue;
    if (!pastGrace(input.nowMs, blob.mtimeMs, minBlobAgeMs)) continue;
    removeBlobHashes.push(blob.hash);
    freedBlobBytes += blob.sizeBytes;
  }
  const removeTmpFiles: { dir: 'root' | 'blobs'; name: string }[] = [];
  let freedTmpBytes = 0;
  for (const tmp of input.tmpFiles) {
    if (!pastGrace(input.nowMs, tmp.mtimeMs, minBlobAgeMs)) continue;
    removeTmpFiles.push({ dir: tmp.dir, name: tmp.name });
    freedTmpBytes += tmp.sizeBytes;
  }
  const evictedRecordBytes = ordered
    .filter((tx) => !keptSet.has(tx.txId))
    .reduce((sum, tx) => sum + tx.recordBytes, 0);
  const uncommittedBytes = input.uncommitted.reduce((sum, item) => sum + item.bytes, 0);
  const freedBytes = evictedRecordBytes + input.emptyTxBytes + uncommittedBytes + freedBlobBytes + freedTmpBytes;
  return buildPlan({
    keepTxIds: kept.map((tx) => tx.txId),
    evictTxIds,
    removeEmptyTxIds: input.emptyTxIds,
    removeUncommittedTxIds: input.uncommitted.map((item) => item.txId),
    removeOrphanDoneTxIds: input.orphanDoneTxIds,
    removeBlobHashes,
    removeTmpFiles,
    retainedRecordBytes,
    retainedBlobBytes,
    freedBytes,
    overBudget,
  });
}

export function parseRetentionWatermark(raw: unknown): SyncV2LedgerRetentionWatermark | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec['schema'] !== LEDGER_RETENTION_SCHEMA) return null;
  const evictedTxCount = rec['evictedTxCount'];
  const evictedBlobCount = rec['evictedBlobCount'];
  const lastEvictedAt = rec['lastEvictedAt'];
  if (typeof evictedTxCount !== 'number' || !Number.isInteger(evictedTxCount) || evictedTxCount < 0) return null;
  if (typeof evictedBlobCount !== 'number' || !Number.isInteger(evictedBlobCount) || evictedBlobCount < 0) return null;
  if (lastEvictedAt !== null && typeof lastEvictedAt !== 'string') return null;
  return {
    schema: LEDGER_RETENTION_SCHEMA,
    evictedTxCount,
    evictedBlobCount,
    lastEvictedAt,
  };
}

export function isLedgerTempName(name: string): boolean {
  return name.startsWith('.dshcm.') && name.endsWith('.tmp');
}
