/**
 * Sync 2.0 祖先版本仓（BUG-15）：`<syncDir>/v2/base-blobs/`。
 *
 * 职责：
 * - 保存每个对象最后一次双端收敛（pushed / pulled / merged / in-sync）时的内容字节，
 *   让后续双侧修改时三方合并拿得到真正的共同祖先（不再因 ledger 只存「被覆盖前字节」而永久冲突）。
 * - 通道开启加密时，磁盘上**只落密文**（`<64-hex>.sealed`，`SealedBlob` JSON，AAD 绑定 `base-blob:<hash>`），
 *   绝不把明文写盘（`docs/architecture/sync-rules.md`：「祖先副本只落密文」）。
 * - 读回必做 sha256 校验；磁盘位翻转或密文损坏抛 `SyncV2BaseBlobStoreError('base-blob-corrupt')`，
 *   绝不静默返回半截字节或假祖先。
 */
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { atomicWriteFile } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import type { ContentHash, SealedBlob, SnapshotCipher } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';

export const BASE_BLOBS_DIR_NAME = 'base-blobs' as const;
const HASH_SHAPE = /^sha256:([0-9a-f]{64})$/;
const SEALED_EXT = '.sealed';
const DEFAULT_PRUNE_MIN_AGE_MS = 10 * 60 * 1000;

export type SyncV2BaseBlobErrorCode = 'invalid-hash' | 'base-blob-corrupt';

export class SyncV2BaseBlobStoreError extends Error {
  readonly code: SyncV2BaseBlobErrorCode;

  constructor(code: SyncV2BaseBlobErrorCode, detail: string, options?: { cause?: unknown }) {
    super(`sync-v2-base-blobs:${code}: ${detail}`, options);
    this.name = 'SyncV2BaseBlobStoreError';
    this.code = code;
  }
}

export interface SyncV2BaseBlobEncryption {
  readonly cipher: SnapshotCipher;
  readonly keyId: string;
}

export interface SyncV2BaseBlobStoreOptions {
  /** 同步根目录；祖先仓落在 `<syncDir>/v2/base-blobs/`。 */
  readonly syncDir: string;
  /** 加密通道必传：祖先副本只落密文（`<hex>.sealed`），读回时解密并校验明文 sha256。 */
  readonly encryption?: SyncV2BaseBlobEncryption;
  readonly now?: () => number;
}

export interface SyncV2BaseBlobStore {
  /** 写入祖先字节并返回其 `sha256:<64-hex>`（幂等：同 hash 已存在则不重写）。 */
  put(bytes: Uint8Array, expectedHash?: ContentHash): Promise<ContentHash>;
  /** 按明文 hash 读回祖先字节并校验 sha256；不存在返回 `null`，损坏抛 `base-blob-corrupt`。 */
  get(hash: ContentHash): Promise<Uint8Array | null>;
  /** 检查该 hash 的祖先副本是否存在。 */
  has(hash: ContentHash): Promise<boolean>;
  /** 清理不在 `keepHashes` 且超过保护窗口的陈旧祖先副本，返回删除条数。 */
  prune(keepHashes: ReadonlySet<ContentHash>, options?: { readonly minAgeMs?: number }): Promise<number>;
  /** 只读占用统计（不写盘）。 */
  inspect(): Promise<SyncV2BaseBlobSpaceInfo>;
  /** 只读淘汰计划（不写盘）：将被删除的文件（含 `.sealed`）与字节数。 */
  planPrune(keepHashes: ReadonlySet<ContentHash>, options?: { readonly minAgeMs?: number }): Promise<SyncV2BaseBlobPrunePlan>;
}

export interface SyncV2BaseBlobSpaceInfo {
  readonly count: number;
  readonly bytes: number;
  readonly sealedCount: number;
}

export interface SyncV2BaseBlobPrunePlan {
  readonly totalCount: number;
  readonly totalBytes: number;
  readonly keptCount: number;
  readonly keptBytes: number;
  readonly removeFiles: readonly { readonly hash: ContentHash; readonly name: string; readonly sizeBytes: number }[];
}

function hexOfHash(hash: ContentHash): string {
  const match = HASH_SHAPE.exec(hash);
  if (match === null || match[1] === undefined) {
    throw new SyncV2BaseBlobStoreError('invalid-hash', `invalid content hash: ${hash}`);
  }
  return match[1];
}

function isSealedBlob(value: unknown): value is SealedBlob {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    rec['format'] === 'dcm-sync-sealed'
    && rec['formatVersion'] === 1
    && typeof rec['keyId'] === 'string'
    && typeof rec['keyVersion'] === 'number'
    && typeof rec['nonce'] === 'string'
    && typeof rec['ciphertext'] === 'string'
  );
}

export function createSyncV2BaseBlobStore(options: SyncV2BaseBlobStoreOptions): SyncV2BaseBlobStore {
  const rootDir = join(options.syncDir, 'v2', BASE_BLOBS_DIR_NAME);
  const encryption = options.encryption;
  const now = options.now ?? Date.now;

  const filePathOf = (hash: ContentHash): string => {
    const hex = hexOfHash(hash);
    return encryption === undefined ? join(rootDir, hex) : join(rootDir, `${hex}${SEALED_EXT}`);
  };

  interface BaseBlobEntry {
    readonly hash: ContentHash;
    readonly name: string;
    readonly hex: string;
    readonly sizeBytes: number;
    readonly mtimeMs: number;
    readonly sealed: boolean;
  }

  const listEntries = async (): Promise<BaseBlobEntry[]> => {
    let names: string[];
    try {
      names = await readdir(rootDir);
    } catch (err) {
      if (isENOENT(err)) return [];
      throw err;
    }
    const entries: BaseBlobEntry[] = [];
    for (const name of names) {
      const sealed = name.endsWith(SEALED_EXT);
      const hex = sealed ? name.slice(0, -SEALED_EXT.length) : name;
      if (!/^[0-9a-f]{64}$/.test(hex)) continue;
      try {
        const info = await stat(join(rootDir, name));
        entries.push({ hash: `sha256:${hex}`, name, hex, sizeBytes: info.size, mtimeMs: info.mtimeMs, sealed });
      } catch (err) {
        if (!isENOENT(err)) throw err;
      }
    }
    return entries;
  };

  const inspectOf = async (): Promise<SyncV2BaseBlobSpaceInfo> => {
    const entries = await listEntries();
    return {
      count: entries.length,
      bytes: entries.reduce((sum, entry) => sum + entry.sizeBytes, 0),
      sealedCount: entries.filter((entry) => entry.sealed).length,
    };
  };

  const planPruneOf = async (
    keepHashes: ReadonlySet<ContentHash>,
    pruneOptions?: { readonly minAgeMs?: number },
  ): Promise<SyncV2BaseBlobPrunePlan> => {
    const entries = await listEntries();
    const keepHex = new Set<string>();
    for (const h of keepHashes) {
      const match = HASH_SHAPE.exec(h);
      if (match !== null && match[1] !== undefined) keepHex.add(match[1]);
    }
    const minAgeMs = pruneOptions?.minAgeMs ?? DEFAULT_PRUNE_MIN_AGE_MS;
    const clock = now();
    let totalBytes = 0;
    const removeFiles: { hash: ContentHash; name: string; sizeBytes: number }[] = [];
    for (const entry of entries) {
      totalBytes += entry.sizeBytes;
      if (keepHex.has(entry.hex)) continue;
      // 0 = 不保护；大于 0 时未来 mtime（时钟回拨/异常）一律不删。
      if (minAgeMs > 0 && clock - entry.mtimeMs < minAgeMs) continue;
      removeFiles.push({ hash: entry.hash, name: entry.name, sizeBytes: entry.sizeBytes });
    }
    const removedBytes = removeFiles.reduce((sum, file) => sum + file.sizeBytes, 0);
    return {
      totalCount: entries.length,
      totalBytes,
      keptCount: entries.length - removeFiles.length,
      keptBytes: totalBytes - removedBytes,
      removeFiles,
    };
  };

  return {
    async put(bytes: Uint8Array, expectedHash?: ContentHash): Promise<ContentHash> {
      const hash = hashBytes(bytes);
      if (expectedHash !== undefined && hash !== expectedHash) {
        throw new SyncV2BaseBlobStoreError(
          'invalid-hash',
          `expected ${expectedHash} but bytes hashed to ${hash}`,
        );
      }
      const target = filePathOf(hash);
      await mkdir(rootDir, { recursive: true });
      try {
        await stat(target);
        return hash;
      } catch (err) {
        if (!isENOENT(err)) throw err;
      }
      if (encryption === undefined) {
        await atomicWriteFile(target, bytes);
      } else {
        const sealed = await encryption.cipher.seal(encryption.keyId, bytes, `base-blob:${hash}`);
        await atomicWriteFile(target, JSON.stringify(sealed));
      }
      return hash;
    },

    async get(hash: ContentHash): Promise<Uint8Array | null> {
      const target = filePathOf(hash);
      let raw: Buffer;
      try {
        raw = await readFile(target);
      } catch (err) {
        if (isENOENT(err)) return null;
        throw err;
      }

      let plaintext: Uint8Array;
      if (encryption === undefined) {
        plaintext = new Uint8Array(raw);
      } else {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString('utf8'));
        } catch (err) {
          throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `sealed blob ${hash} is not valid JSON`, {
            cause: err,
          });
        }
        if (!isSealedBlob(parsed)) {
          throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `sealed blob ${hash} has invalid shape`);
        }
        try {
          plaintext = await encryption.cipher.open(parsed);
        } catch (err) {
          throw new SyncV2BaseBlobStoreError('base-blob-corrupt', `sealed blob ${hash} failed to decrypt`, {
            cause: err,
          });
        }
      }

      const actual = hashBytes(plaintext);
      if (actual !== hash) {
        throw new SyncV2BaseBlobStoreError(
          'base-blob-corrupt',
          `base blob ${hash} checksum mismatch (got ${actual})`,
        );
      }
      return plaintext;
    },

    async has(hash: ContentHash): Promise<boolean> {
      const target = filePathOf(hash);
      try {
        await stat(target);
        return true;
      } catch (err) {
        if (isENOENT(err)) return false;
        throw err;
      }
    },

    async prune(
      keepHashes: ReadonlySet<ContentHash>,
      pruneOptions?: { readonly minAgeMs?: number },
    ): Promise<number> {
      const plan = await planPruneOf(keepHashes, pruneOptions);
      let removed = 0;
      for (const file of plan.removeFiles) {
        try {
          await unlink(join(rootDir, file.name));
          removed += 1;
        } catch (err) {
          if (!isENOENT(err)) throw err;
        }
      }
      return removed;
    },

    async inspect(): Promise<SyncV2BaseBlobSpaceInfo> {
      return await inspectOf();
    },

    async planPrune(
      keepHashes: ReadonlySet<ContentHash>,
      pruneOptions?: { readonly minAgeMs?: number },
    ): Promise<SyncV2BaseBlobPrunePlan> {
      return await planPruneOf(keepHashes, pruneOptions);
    },
  };
}
