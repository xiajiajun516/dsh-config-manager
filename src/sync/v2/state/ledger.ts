/**
 * Sync 2.0 撤销账本三件套（计划 §16.3–§16.4 · A10）。
 *
 * 目录布局：`<syncDir>/v2/ledger/`
 * - `blobs/<64-hex>`：内容寻址对象库，留存变更前字节；
 * - `<txId>.jsonl`：单事务追加式 `ChangeRecord` 流；
 * - `<txId>.done`：事务提交完成标记。
 *
 * 五条硬口径（计划 §16.4，不许改动）：
 * 1. **先写对象字节，后 append 记录，最后写 `.done`**；
 * 2. **尾行半截 JSON 丢弃**（append-only 唯一可预期的崩溃残缺）；中间行损坏必须抛错；
 * 3. **`.done` 缺失 ⇒ 整 tx 不返回**（返回 `null`，绝不做部分撤销）；
 * 4. `txId` 严格受形（`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`），防路径逃逸；
 * 5. 对象库读出字节必做 sha256 校验，磁盘位翻转绝不静默写回本机。
 */
import { appendFile, mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { atomicWriteFile } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { ChangeRecord, ContentHash, ObjectPath } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import type { StateWriteLockGuard } from './state-lock.ts';
import {
  DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
  LEDGER_RETENTION_SCHEMA,
  RETENTION_WATERMARK_NAME,
  assertLedgerRetentionPolicy,
  isLedgerTempName,
  parseRetentionWatermark,
  planLedgerRetention,
  type LedgerRetentionBlobInput,
  type LedgerRetentionInput,
  type LedgerRetentionTmpInput,
  type LedgerRetentionTxInput,
  type SyncV2LedgerCleanupPlan,
  type SyncV2LedgerRetentionPolicy,
  type SyncV2LedgerRetentionView,
  type SyncV2LedgerRetentionWatermark,
  type SyncV2LedgerSpaceInfo,
} from './ledger-retention.ts';

export type {
  SyncV2LedgerCleanupPlan,
  SyncV2LedgerRetentionPolicy,
  SyncV2LedgerRetentionView,
  SyncV2LedgerRetentionWatermark,
  SyncV2LedgerSpaceInfo,
} from './ledger-retention.ts';

export const LEDGER_DIR_NAME = 'ledger' as const;
export const LEDGER_BLOBS_DIR_NAME = 'blobs' as const;
export const LEDGER_TX_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const HASH_SHAPE = /^sha256:([0-9a-f]{64})$/;

export type SyncV2LedgerErrorCode =
  | 'invalid-tx-id'
  | 'invalid-hash'
  | 'ledger-corrupt'
  | 'ledger-blob-corrupt'
  | 'plan-changed';

export class SyncV2LedgerError extends Error {
  readonly code: SyncV2LedgerErrorCode;

  constructor(code: SyncV2LedgerErrorCode, detail: string, options?: { cause?: unknown }) {
    super(`sync-v2-ledger:${code}: ${detail}`, options);
    this.name = 'SyncV2LedgerError';
    this.code = code;
  }
}

export interface SyncV2LedgerOptions {
  /** 同步根目录；账本落在 `<syncDir>/v2/ledger/`。 */
  readonly syncDir: string;
  /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
  readonly writeLock?: StateWriteLockGuard;
  /** 时间源（测试注入；缺省 `Date.now`）。 */
  readonly now?: () => number;
  /** 测试注入：GC 删除单个文件（缺省 `fs.unlink`），用于验证删除序列断点。 */
  readonly removeFile?: (path: string) => Promise<void>;
}

export interface SyncV2LedgerGcReport {
  readonly planId: string;
  readonly blocked: boolean;
  readonly unreadableTxIds: readonly string[];
  readonly evictedTxCount: number;
  readonly removedEmptyTxCount: number;
  readonly removedUncommittedCount: number;
  readonly removedOrphanDoneCount: number;
  readonly removedBlobCount: number;
  readonly removedBlobBytes: number;
  readonly removedTmpCount: number;
  readonly freedBytes: number;
  readonly retainedBytes: number;
  readonly overBudget: boolean;
  readonly retention: SyncV2LedgerRetentionWatermark;
}

export interface SyncV2Ledger {
  /** 把字节写入对象库并返回其 `sha256:<64-hex>`（幂等：同 hash 已存在则不重写）。 */
  putBlob(bytes: Uint8Array): Promise<ContentHash>;
  /** 按 hash 读回字节并校验 sha256；不存在返回 `null`，字节损坏抛 `ledger-blob-corrupt`。 */
  readBlob(hash: ContentHash): Promise<Uint8Array | null>;
  /** 追加一条变更记录到 `<txId>.jsonl`（调用方须先 putBlob 再 append）。 */
  appendRecord(txId: string, record: ChangeRecord): Promise<void>;
  /** 写入 `<txId>.done` 完成标记（事务从此对 `readRecords` 可见）。 */
  commitTx(txId: string): Promise<void>;
  /** 读取已提交事务的全部记录；缺 `.done` 返回 `null`（绝不做部分撤销）。 */
  readRecords(txId: string): Promise<readonly ChangeRecord[] | null>;
  /** 列出所有已提交（带 `.done`）的事务 id（按修改时间降序）。 */
  listCommittedTxIds(): Promise<readonly string[]>;
  /** 同 `listCommittedTxIds`，同时给出 `.done` 的 mtime（供账本列表 cursor 排序）。 */
  listCommittedTxEntries(): Promise<readonly { txId: string; doneMtimeMs: number }[]>;
  /** 只读空间统计（不写盘）：账本占用、保留上限、淘汰水位。 */
  inspectSpace(policy?: SyncV2LedgerRetentionPolicy): Promise<SyncV2LedgerSpaceInfo>;
  /** 只读清理计划（不写盘）：保留/淘汰集合与可释放字节，带 planId。 */
  planCleanup(policy?: SyncV2LedgerRetentionPolicy): Promise<SyncV2LedgerCleanupPlan>;
  /** 只读水位视图（不扫描账本/对象）：是否发生过保留期淘汰，供 VersionCatalog 区分 absent 语义。 */
  readRetention(): Promise<SyncV2LedgerRetentionView>;
  /**
   * 执行一次保留 + 可达性回收。**调用方必须已持有同步 GLOBAL 排他锁**（否则会把
   * 另一个进程正在写的事务当成崩溃残留）；可选 `expectedPlanId` 用于手动清理的
   * 三段式比对（盘面变化抛 `plan-changed`，零删除）。
   */
  collectGarbage(
    policy?: SyncV2LedgerRetentionPolicy,
    options?: { readonly expectedPlanId?: string },
  ): Promise<SyncV2LedgerGcReport>;
}

function assertTxId(txId: string): string {
  if (!LEDGER_TX_ID_PATTERN.test(txId)) {
    throw new SyncV2LedgerError(
      'invalid-tx-id',
      `txId ${JSON.stringify(txId)} does not match ${LEDGER_TX_ID_PATTERN.source}`,
    );
  }
  return txId;
}

function hexOfHash(hash: ContentHash): string {
  const match = HASH_SHAPE.exec(hash);
  if (match === null || match[1] === undefined) {
    throw new SyncV2LedgerError('invalid-hash', `invalid content hash: ${hash}`);
  }
  return match[1];
}

function parseChangeRecord(raw: unknown, where: string): ChangeRecord {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: record is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const seq = rec['seq'];
  const txId = rec['txId'];
  const at = rec['at'];
  const path = rec['path'];
  const source = rec['source'];
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid seq`);
  }
  if (typeof txId !== 'string' || !LEDGER_TX_ID_PATTERN.test(txId)) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid txId`);
  }
  if (typeof at !== 'string' || at.trim() === '') {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid at`);
  }
  if (typeof path !== 'string' || path.trim() === '') {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid path`);
  }
  if (source !== 'local' && source !== 'remote' && source !== 'merge' && source !== 'delete') {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid source`);
  }
  const beforeHash = rec['beforeHash'];
  const afterHash = rec['afterHash'];
  const sectionId = rec['sectionId'];
  if (beforeHash !== undefined && (typeof beforeHash !== 'string' || !HASH_SHAPE.test(beforeHash))) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid beforeHash`);
  }
  if (afterHash !== undefined && (typeof afterHash !== 'string' || !HASH_SHAPE.test(afterHash))) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid afterHash`);
  }
  if (sectionId !== undefined && (typeof sectionId !== 'string' || sectionId.trim() === '')) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid sectionId`);
  }
  return {
    seq,
    txId,
    at,
    path: path as ObjectPath,
    ...(beforeHash === undefined ? {} : { beforeHash }),
    ...(afterHash === undefined ? {} : { afterHash }),
    source,
    ...(sectionId === undefined ? {} : { sectionId: sectionId as SectionId }),
  };
}

export function createSyncV2Ledger(options: SyncV2LedgerOptions): SyncV2Ledger {
  const rootDir = join(options.syncDir, 'v2', LEDGER_DIR_NAME);
  const blobsDir = join(rootDir, LEDGER_BLOBS_DIR_NAME);
  const watermarkPath = join(rootDir, RETENTION_WATERMARK_NAME);
  const now = options.now ?? Date.now;
  const removeFile = options.removeFile ?? (async (target: string) => { await unlink(target); });

  const blobPathOf = (hash: ContentHash): string => join(blobsDir, hexOfHash(hash));
  const jsonlPathOf = (txId: string): string => join(rootDir, `${assertTxId(txId)}.jsonl`);
  const donePathOf = (txId: string): string => join(rootDir, `${assertTxId(txId)}.done`);
  const withWriteLock = async <T>(fn: () => Promise<T>): Promise<T> =>
    options.writeLock === undefined ? await fn() : await options.writeLock(fn);

  const statOptional = async (target: string) => {
    try {
      return await stat(target);
    } catch (err) {
      if (isENOENT(err)) return null;
      throw err;
    }
  };
  const readdirOptional = async (dir: string): Promise<string[]> => {
    try {
      return await readdir(dir);
    } catch (err) {
      if (isENOENT(err)) return [];
      throw err;
    }
  };

  const readWatermarkFile = async (): Promise<{
    readonly exists: boolean;
    readonly watermark: SyncV2LedgerRetentionWatermark | null;
    readonly corrupt: boolean;
  }> => {
    try {
      const raw = await readFile(watermarkPath, 'utf8');
      try {
        const watermark = parseRetentionWatermark(JSON.parse(raw) as unknown);
        return { exists: true, watermark, corrupt: watermark === null };
      } catch {
        return { exists: true, watermark: null, corrupt: true };
      }
    } catch (err) {
      if (isENOENT(err)) return { exists: false, watermark: null, corrupt: false };
      throw err;
    }
  };

  interface LoadedRetentionState {
    readonly input: LedgerRetentionInput;
    readonly watermarkExists: boolean;
    readonly watermark: SyncV2LedgerRetentionWatermark | null;
    readonly watermarkCorrupt: boolean;
    readonly committedTxCount: number;
    readonly recordBytes: number;
    readonly blobBytes: number;
    readonly tempBytes: number;
    readonly uncommittedBytes: number;
    readonly liveBlobBytes: number;
    readonly oldestCommittedAtMs: number | null;
  }

  const loadRetentionState = async (): Promise<LoadedRetentionState> => {
    const rootNames = await readdirOptional(rootDir);
    const doneMtimeMs = new Map<string, number>();
    const jsonlBytes = new Map<string, number>();
    const tmpFiles: LedgerRetentionTmpInput[] = [];
    for (const name of rootNames) {
      if (name.endsWith('.done')) {
        const txId = name.slice(0, -'.done'.length);
        if (!LEDGER_TX_ID_PATTERN.test(txId)) continue;
        const info = await statOptional(join(rootDir, name));
        if (info !== null) doneMtimeMs.set(txId, info.mtimeMs);
      } else if (name.endsWith('.jsonl')) {
        const txId = name.slice(0, -'.jsonl'.length);
        if (!LEDGER_TX_ID_PATTERN.test(txId)) continue;
        const info = await statOptional(join(rootDir, name));
        if (info !== null) jsonlBytes.set(txId, info.size);
      } else if (isLedgerTempName(name)) {
        const info = await statOptional(join(rootDir, name));
        if (info !== null) tmpFiles.push({ dir: 'root', name, sizeBytes: info.size, mtimeMs: info.mtimeMs });
      }
    }
    const blobNames = await readdirOptional(blobsDir);
    const blobs: LedgerRetentionBlobInput[] = [];
    for (const name of blobNames) {
      if (/^[0-9a-f]{64}$/.test(name)) {
        const info = await statOptional(join(blobsDir, name));
        if (info === null) continue;
        blobs.push({ hash: `sha256:${name}`, sizeBytes: info.size, mtimeMs: info.mtimeMs });
      } else if (isLedgerTempName(name)) {
        const info = await statOptional(join(blobsDir, name));
        if (info !== null) tmpFiles.push({ dir: 'blobs', name, sizeBytes: info.size, mtimeMs: info.mtimeMs });
      }
    }
    const committedIds = [...doneMtimeMs.keys()].filter((id) => jsonlBytes.has(id)).sort();
    const uncommitted = [...jsonlBytes.keys()]
      .filter((id) => !doneMtimeMs.has(id))
      .sort()
      .map((txId) => ({ txId, bytes: jsonlBytes.get(txId) ?? 0 }));
    const orphanDoneTxIds = [...doneMtimeMs.keys()].filter((id) => !jsonlBytes.has(id)).sort();
    const txs: LedgerRetentionTxInput[] = [];
    const emptyTxIds: string[] = [];
    let emptyTxBytes = 0;
    for (const txId of committedIds) {
      const done = doneMtimeMs.get(txId) ?? 0;
      const recordBytes = jsonlBytes.get(txId) ?? 0;
      let records: readonly ChangeRecord[] | null;
      try {
        records = await ledger.readRecords(txId);
      } catch {
        txs.push({ txId, doneMtimeMs: done, recordBytes, hashes: null });
        continue;
      }
      if (records === null) continue;
      if (records.length === 0) {
        emptyTxIds.push(txId);
        emptyTxBytes += recordBytes;
        continue;
      }
      const hashes = new Set<ContentHash>();
      for (const record of records) {
        if (record.beforeHash !== undefined) hashes.add(record.beforeHash);
        if (record.afterHash !== undefined) hashes.add(record.afterHash);
      }
      txs.push({ txId, doneMtimeMs: done, recordBytes, hashes: [...hashes] });
    }
    const { exists: watermarkExists, watermark, corrupt: watermarkCorrupt } = await readWatermarkFile();
    const recordBytes = txs.reduce((sum, tx) => sum + tx.recordBytes, 0) + emptyTxBytes;
    const blobBytes = blobs.reduce((sum, blob) => sum + blob.sizeBytes, 0);
    const tempBytes = tmpFiles.reduce((sum, tmp) => sum + tmp.sizeBytes, 0);
    const uncommittedBytes = uncommitted.reduce((sum, item) => sum + item.bytes, 0);
    const hasUnknownRefs = txs.some((tx) => tx.hashes === null);
    const liveHashes = new Set<ContentHash>();
    if (!hasUnknownRefs) {
      for (const tx of txs) for (const hash of tx.hashes ?? []) liveHashes.add(hash);
    }
    let liveBlobBytes = 0;
    for (const blob of blobs) {
      if (hasUnknownRefs || liveHashes.has(blob.hash)) liveBlobBytes += blob.sizeBytes;
    }
    const committedMtimes = [
      ...txs.map((tx) => tx.doneMtimeMs),
      ...emptyTxIds.map((txId) => doneMtimeMs.get(txId) ?? 0),
    ];
    const oldestCommittedAtMs = committedMtimes.length === 0 ? null : Math.min(...committedMtimes);
    return {
      input: {
        txs,
        emptyTxIds,
        emptyTxBytes,
        uncommitted,
        orphanDoneTxIds,
        blobs,
        tmpFiles,
        nowMs: now(),
      },
      watermarkExists,
      watermark,
      watermarkCorrupt,
      committedTxCount: txs.length + emptyTxIds.length,
      recordBytes,
      blobBytes,
      tempBytes,
      uncommittedBytes,
      liveBlobBytes,
      oldestCommittedAtMs,
    };
  };

  const watermarkOf = (state: LoadedRetentionState): SyncV2LedgerRetentionView => ({
    evictedAny: state.watermarkCorrupt || (state.watermark?.evictedTxCount ?? 0) > 0,
    evictedTxCount: state.watermark?.evictedTxCount ?? 0,
    evictedBlobCount: state.watermark?.evictedBlobCount ?? 0,
    lastEvictedAt: state.watermark?.lastEvictedAt ?? null,
    corrupt: state.watermarkCorrupt,
  });

  const baseWatermarkOf = (state: LoadedRetentionState): SyncV2LedgerRetentionWatermark => ({
    schema: LEDGER_RETENTION_SCHEMA,
    evictedTxCount: state.watermark?.evictedTxCount ?? (state.watermarkCorrupt ? 1 : 0),
    evictedBlobCount: state.watermark?.evictedBlobCount ?? (state.watermarkCorrupt ? 1 : 0),
    lastEvictedAt: state.watermark?.lastEvictedAt ?? null,
  });

  const ledger: SyncV2Ledger = {
    async putBlob(bytes: Uint8Array): Promise<ContentHash> {
      return await withWriteLock(async () => {
        const hash = hashBytes(bytes);
        const target = blobPathOf(hash);
        await mkdir(blobsDir, { recursive: true });
        try {
          await stat(target);
          return hash;
        } catch (err) {
          if (!isENOENT(err)) throw err;
        }
        await atomicWriteFile(target, bytes);
        return hash;
      });
    },

    async readBlob(hash: ContentHash): Promise<Uint8Array | null> {
      const target = blobPathOf(hash);
      let raw: Buffer;
      try {
        raw = await readFile(target);
      } catch (err) {
        if (isENOENT(err)) return null;
        throw err;
      }
      const bytes = new Uint8Array(raw);
      const actual = hashBytes(bytes);
      if (actual !== hash) {
        throw new SyncV2LedgerError('ledger-blob-corrupt', `blob ${hash} checksum mismatch (got ${actual})`);
      }
      return bytes;
    },

    async appendRecord(txId: string, record: ChangeRecord): Promise<void> {
      await withWriteLock(async () => {
        const target = jsonlPathOf(txId);
        const validated = parseChangeRecord(record, `${txId}:append`);
        if (validated.txId !== txId) {
          throw new SyncV2LedgerError('invalid-tx-id', `record txId ${validated.txId} does not match ${txId}`);
        }
        await mkdir(rootDir, { recursive: true });
        await appendFile(target, `${JSON.stringify(validated)}\n`, 'utf8');
      });
    },

    async commitTx(txId: string): Promise<void> {
      await withWriteLock(async () => {
        const target = donePathOf(txId);
        await mkdir(rootDir, { recursive: true });
        await atomicWriteFile(target, '');
      });
    },

    async readRecords(txId: string): Promise<readonly ChangeRecord[] | null> {
      const donePath = donePathOf(txId);
      try {
        await stat(donePath);
      } catch (err) {
        if (isENOENT(err)) return null;
        throw err;
      }
      const jsonlPath = jsonlPathOf(txId);
      let raw: string;
      try {
        raw = await readFile(jsonlPath, 'utf8');
      } catch (err) {
        if (isENOENT(err)) return [];
        throw err;
      }
      const rawLines = raw.split('\n');
      // 去掉末尾纯空行
      while (rawLines.length > 0 && rawLines[rawLines.length - 1]!.trim() === '') {
        rawLines.pop();
      }
      const records: ChangeRecord[] = [];
      for (let idx = 0; idx < rawLines.length; idx += 1) {
        const line = rawLines[idx]!;
        if (line.trim() === '') continue;
        const isLast = idx === rawLines.length - 1;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch (err) {
          // 尾行半截 JSON 丢弃（append-only 唯一可预期残缺）；中间行坏 JSON 必须抛错
          if (isLast) break;
          throw new SyncV2LedgerError('ledger-corrupt', `${txId}:${idx + 1}: invalid JSON`, { cause: err });
        }
        records.push(parseChangeRecord(parsed, `${txId}:${idx + 1}`));
      }
      records.sort((a, b) => a.seq - b.seq);
      return records;
    },

    async listCommittedTxEntries(): Promise<readonly { txId: string; doneMtimeMs: number }[]> {
      let names: string[];
      try {
        names = await readdir(rootDir);
      } catch (err) {
        if (isENOENT(err)) return [];
        throw err;
      }
      const entries: { id: string; mtimeMs: number }[] = [];
      for (const name of names) {
        if (!name.endsWith('.done')) continue;
        const id = name.slice(0, -'.done'.length);
        if (!LEDGER_TX_ID_PATTERN.test(id)) continue;
        try {
          const info = await stat(join(rootDir, name));
          entries.push({ id, mtimeMs: info.mtimeMs });
        } catch {
          // 并发删掉的忽略
        }
      }
      entries.sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : a.id < b.id ? -1 : 1));
      return entries.map((e) => ({ txId: e.id, doneMtimeMs: e.mtimeMs }));
    },

    async listCommittedTxIds(): Promise<readonly string[]> {
      return (await ledger.listCommittedTxEntries()).map((entry) => entry.txId);
    },

    async inspectSpace(
      policy: SyncV2LedgerRetentionPolicy = DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
    ): Promise<SyncV2LedgerSpaceInfo> {
      assertLedgerRetentionPolicy(policy);
      const state = await loadRetentionState();
      const overLimit = state.committedTxCount > policy.maxTxCount
        || state.recordBytes + state.liveBlobBytes > policy.maxBytes;
      return {
        policy,
        committedTxCount: state.committedTxCount,
        uncommittedTxCount: state.input.uncommitted.length,
        orphanDoneCount: state.input.orphanDoneTxIds.length,
        emptyCommittedTxCount: state.input.emptyTxIds.length,
        blobCount: state.input.blobs.length,
        recordBytes: state.recordBytes,
        blobBytes: state.blobBytes,
        tempBytes: state.tempBytes,
        uncommittedBytes: state.uncommittedBytes,
        totalBytes: state.recordBytes + state.blobBytes + state.tempBytes + state.uncommittedBytes,
        liveBlobBytes: state.liveBlobBytes,
        oldestCommittedAtMs: state.oldestCommittedAtMs,
        overLimit,
        retention: watermarkOf(state),
      };
    },

    async planCleanup(
      policy: SyncV2LedgerRetentionPolicy = DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
    ): Promise<SyncV2LedgerCleanupPlan> {
      assertLedgerRetentionPolicy(policy);
      const state = await loadRetentionState();
      return planLedgerRetention(state.input, policy);
    },

    async readRetention(): Promise<SyncV2LedgerRetentionView> {
      const { watermark, corrupt } = await readWatermarkFile();
      return {
        evictedAny: corrupt || (watermark?.evictedTxCount ?? 0) > 0,
        evictedTxCount: watermark?.evictedTxCount ?? 0,
        evictedBlobCount: watermark?.evictedBlobCount ?? 0,
        lastEvictedAt: watermark?.lastEvictedAt ?? null,
        corrupt,
      };
    },

    async collectGarbage(
      policy: SyncV2LedgerRetentionPolicy = DEFAULT_SYNC_V2_LEDGER_RETENTION_POLICY,
      gcOptions?: { readonly expectedPlanId?: string },
    ): Promise<SyncV2LedgerGcReport> {
      assertLedgerRetentionPolicy(policy);
      return await withWriteLock(async () => {
        const state = await loadRetentionState();
        const plan = planLedgerRetention(state.input, policy);
        if (gcOptions?.expectedPlanId !== undefined && plan.planId !== gcOptions.expectedPlanId) {
          throw new SyncV2LedgerError(
            'plan-changed',
            `ledger cleanup plan changed (expected ${gcOptions.expectedPlanId}, got ${plan.planId})`,
          );
        }
        const previous = baseWatermarkOf(state);
        const nowIso = new Date(now()).toISOString();
        if (plan.blocked) {
          return {
            planId: plan.planId,
            blocked: true,
            unreadableTxIds: plan.unreadableTxIds,
            evictedTxCount: 0,
            removedEmptyTxCount: 0,
            removedUncommittedCount: 0,
            removedOrphanDoneCount: 0,
            removedBlobCount: 0,
            removedBlobBytes: 0,
            removedTmpCount: 0,
            freedBytes: 0,
            retainedBytes: plan.retainedBytes,
            overBudget: plan.overBudget,
            retention: previous,
          };
        }
        const remove = async (target: string): Promise<void> => {
          try {
            await removeFile(target);
          } catch (err) {
            if (!isENOENT(err)) throw err;
          }
        };
        // 删除顺序固定：.done → .jsonl → tmp → 不可达 blob。崩溃只留垃圾，不留悬空引用。
        for (const txId of [...plan.evictTxIds, ...plan.removeEmptyTxIds]) {
          await remove(donePathOf(txId));
          await remove(jsonlPathOf(txId));
        }
        for (const txId of plan.removeOrphanDoneTxIds) await remove(donePathOf(txId));
        for (const txId of plan.removeUncommittedTxIds) await remove(jsonlPathOf(txId));
        for (const tmp of plan.removeTmpFiles) {
          await remove(join(tmp.dir === 'root' ? rootDir : blobsDir, tmp.name));
        }
        const blobBytesByHash = new Map(state.input.blobs.map((blob) => [blob.hash, blob.sizeBytes]));
        let removedBlobBytes = 0;
        for (const hash of plan.removeBlobHashes) {
          removedBlobBytes += blobBytesByHash.get(hash) ?? 0;
          await remove(blobPathOf(hash));
        }
        const nextWatermark: SyncV2LedgerRetentionWatermark = {
          schema: LEDGER_RETENTION_SCHEMA,
          evictedTxCount: previous.evictedTxCount + plan.evictTxIds.length,
          evictedBlobCount: previous.evictedBlobCount + plan.removeBlobHashes.length,
          lastEvictedAt: plan.evictTxIds.length > 0 ? nowIso : previous.lastEvictedAt,
        };
        const removedAny = plan.evictTxIds.length
          + plan.removeEmptyTxIds.length
          + plan.removeUncommittedTxIds.length
          + plan.removeOrphanDoneTxIds.length
          + plan.removeTmpFiles.length
          + plan.removeBlobHashes.length > 0;
        if (removedAny || state.watermarkExists || state.watermarkCorrupt) {
          await atomicWriteFile(watermarkPath, JSON.stringify(nextWatermark));
        }
        return {
          planId: plan.planId,
          blocked: false,
          unreadableTxIds: [],
          evictedTxCount: plan.evictTxIds.length,
          removedEmptyTxCount: plan.removeEmptyTxIds.length,
          removedUncommittedCount: plan.removeUncommittedTxIds.length,
          removedOrphanDoneCount: plan.removeOrphanDoneTxIds.length,
          removedBlobCount: plan.removeBlobHashes.length,
          removedBlobBytes,
          removedTmpCount: plan.removeTmpFiles.length,
          freedBytes: plan.freedBytes,
          retainedBytes: plan.retainedBytes,
          overBudget: plan.overBudget,
          retention: nextWatermark,
        };
      });
    },
  };
  return ledger;
}
