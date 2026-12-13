/**
 * Sync 2.0 对象级冲突事实存储（F-3）：`<syncDir>/v2/conflicts.json`。
 *
 * 职责：
 * - 执行器遇到对象级冲突（`ancestor-missing` / `both-modified-same-region` / `delete-vs-modify` /
 *   `unparseable` / `binary-conflict`）时，把真实 `(ancestor, local, remote)` 三侧摘要落盘；
 * - 同一路径后续收敛成功时，显式清除该条冲突；
 * - 供 `POST /sync/v2/conflict` 读取真实对象级三方事实，不再只停留在 v1 分区级 `pendingMerge`。
 *
 * 损坏语义：ENOENT = 确知无冲突（空表）；JSON 损坏或 schema 不符必须抛带码错误（R-03）。
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { atomicWriteFile } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import type { ContentHash, MergeConflictReason, ObjectPath } from '../contracts.ts';
import type { StateWriteLockGuard } from './state-lock.ts';

export const CONFLICTS_FILE_NAME = 'conflicts.json' as const;
export const CONFLICTS_SCHEMA = 'dcm-sync-v2-conflicts-v1' as const;

export interface ConflictSideRecord {
  readonly hash: ContentHash | null;
  readonly modifiedAt: string | null;
}

export interface StoredConflictRecord {
  readonly path: ObjectPath;
  readonly reason: MergeConflictReason;
  readonly detectedAt: string;
  readonly ancestor?: ConflictSideRecord;
  readonly local?: ConflictSideRecord;
  readonly remote?: ConflictSideRecord;
}

interface StoredConflictsFile {
  readonly schema: typeof CONFLICTS_SCHEMA;
  readonly updatedAt: string;
  readonly conflicts: Readonly<Record<ObjectPath, StoredConflictRecord>>;
}

export class SyncV2ConflictStoreError extends Error {
  readonly code: 'conflicts-corrupt';

  constructor(detail: string, options?: { cause?: unknown }) {
    super(`sync-v2-conflicts:conflicts-corrupt: ${detail}`, options);
    this.name = 'SyncV2ConflictStoreError';
    this.code = 'conflicts-corrupt';
  }
}

export interface SyncV2ConflictStoreOptions {
  readonly syncDir: string;
  readonly now?: () => number;
  /** BUG-20：跨进程状态写锁守卫（复用 `src/utils/env-lock.ts`）。 */
  readonly writeLock?: StateWriteLockGuard;
}

export interface SyncV2ConflictStore {
  get(path: ObjectPath): Promise<StoredConflictRecord | null>;
  list(): Promise<readonly StoredConflictRecord[]>;
  record(entry: StoredConflictRecord): Promise<void>;
  resolve(path: ObjectPath): Promise<void>;
}

const VALID_REASONS = new Set<string>([
  'both-modified-same-region',
  'delete-vs-modify',
  'both-renamed-differently',
  'type-changed',
  'unparseable',
  'binary-conflict',
]);

function parseSide(raw: unknown, where: string): ConflictSideRecord | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const rec = raw as Record<string, unknown>;
  const hash = rec['hash'];
  const modifiedAt = rec['modifiedAt'];
  if (hash !== null && typeof hash !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.hash must be string or null`);
  }
  if (modifiedAt !== null && typeof modifiedAt !== 'string') {
    throw new SyncV2ConflictStoreError(`${where}.modifiedAt must be string or null`);
  }
  return { hash, modifiedAt };
}

function parseConflictsFile(raw: string, where: string): Record<ObjectPath, StoredConflictRecord> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new SyncV2ConflictStoreError(`${where} is not valid JSON`, { cause: err });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SyncV2ConflictStoreError(`${where} is not an object`);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj['schema'] !== CONFLICTS_SCHEMA) {
    throw new SyncV2ConflictStoreError(`${where} schema mismatch`);
  }
  const mapRaw = obj['conflicts'];
  if (typeof mapRaw !== 'object' || mapRaw === null || Array.isArray(mapRaw)) {
    throw new SyncV2ConflictStoreError(`${where}.conflicts must be an object`);
  }
  const out: Record<ObjectPath, StoredConflictRecord> = {};
  for (const [key, value] of Object.entries(mapRaw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new SyncV2ConflictStoreError(`${where}.conflicts[${key}] must be an object`);
    }
    const rec = value as Record<string, unknown>;
    const reason = rec['reason'];
    const detectedAt = rec['detectedAt'];
    if (typeof reason !== 'string' || !VALID_REASONS.has(reason)) {
      throw new SyncV2ConflictStoreError(`${where}.conflicts[${key}].reason invalid`);
    }
    if (typeof detectedAt !== 'string') {
      throw new SyncV2ConflictStoreError(`${where}.conflicts[${key}].detectedAt invalid`);
    }
    const ancestor = parseSide(rec['ancestor'], `${where}.conflicts[${key}].ancestor`);
    const local = parseSide(rec['local'], `${where}.conflicts[${key}].local`);
    const remote = parseSide(rec['remote'], `${where}.conflicts[${key}].remote`);
    out[key] = {
      path: key,
      reason: reason as MergeConflictReason,
      detectedAt,
      ...(ancestor === undefined ? {} : { ancestor }),
      ...(local === undefined ? {} : { local }),
      ...(remote === undefined ? {} : { remote }),
    };
  }
  return out;
}

export function createSyncV2ConflictStore(options: SyncV2ConflictStoreOptions): SyncV2ConflictStore {
  const filePath = join(options.syncDir, 'v2', CONFLICTS_FILE_NAME);
  const now = options.now ?? Date.now;
  // P2-03 + BUG-20：进程内串行写链 + 跨进程环境锁，避免并发 record/resolve 丢失更新。
  let writeChain: Promise<void> = Promise.resolve();
  const serialize = <T>(fn: () => Promise<T>): Promise<T> => {
    const guarded = options.writeLock === undefined ? fn : () => options.writeLock!(fn);
    const next = writeChain.then(guarded, guarded);
    writeChain = next.then(() => undefined, () => undefined);
    return next;
  };

  async function readAll(): Promise<Record<ObjectPath, StoredConflictRecord>> {
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (err) {
      if (isENOENT(err)) return {};
      throw err;
    }
    return parseConflictsFile(raw, filePath);
  }

  async function writeAll(conflicts: Record<ObjectPath, StoredConflictRecord>): Promise<void> {
    await mkdir(dirname(filePath), { recursive: true });
    const payload: StoredConflictsFile = {
      schema: CONFLICTS_SCHEMA,
      updatedAt: new Date(now()).toISOString(),
      conflicts,
    };
    await atomicWriteFile(filePath, `${JSON.stringify(payload, null, 2)}\n`);
  }

  return {
    async get(path: ObjectPath): Promise<StoredConflictRecord | null> {
      const all = await readAll();
      return all[path] ?? null;
    },

    async list(): Promise<readonly StoredConflictRecord[]> {
      const all = await readAll();
      return Object.values(all).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },

    async record(entry: StoredConflictRecord): Promise<void> {
      await serialize(async () => {
        const all = await readAll();
        all[entry.path] = entry;
        await writeAll(all);
      });
    },

    async resolve(path: ObjectPath): Promise<void> {
      await serialize(async () => {
        const all = await readAll();
        if (all[path] === undefined) return;
        delete all[path];
        await writeAll(all);
      });
    },
  };
}
