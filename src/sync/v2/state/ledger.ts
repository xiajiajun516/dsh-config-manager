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
import { appendFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { atomicWriteFile } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import type { ChangeRecord, ContentHash, ObjectPath } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import type { StateWriteLockGuard } from './state-lock.ts';

export const LEDGER_DIR_NAME = 'ledger' as const;
export const LEDGER_BLOBS_DIR_NAME = 'blobs' as const;
export const LEDGER_TX_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const HASH_SHAPE = /^sha256:([0-9a-f]{64})$/;

export type SyncV2LedgerErrorCode =
  | 'invalid-tx-id'
  | 'invalid-hash'
  | 'ledger-corrupt'
  | 'ledger-blob-corrupt';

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
  if (beforeHash !== undefined && (typeof beforeHash !== 'string' || !HASH_SHAPE.test(beforeHash))) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid beforeHash`);
  }
  if (afterHash !== undefined && (typeof afterHash !== 'string' || !HASH_SHAPE.test(afterHash))) {
    throw new SyncV2LedgerError('ledger-corrupt', `${where}: invalid afterHash`);
  }
  return {
    seq,
    txId,
    at,
    path: path as ObjectPath,
    ...(beforeHash === undefined ? {} : { beforeHash }),
    ...(afterHash === undefined ? {} : { afterHash }),
    source,
  };
}

export function createSyncV2Ledger(options: SyncV2LedgerOptions): SyncV2Ledger {
  const rootDir = join(options.syncDir, 'v2', LEDGER_DIR_NAME);
  const blobsDir = join(rootDir, LEDGER_BLOBS_DIR_NAME);

  const blobPathOf = (hash: ContentHash): string => join(blobsDir, hexOfHash(hash));
  const jsonlPathOf = (txId: string): string => join(rootDir, `${assertTxId(txId)}.jsonl`);
  const donePathOf = (txId: string): string => join(rootDir, `${assertTxId(txId)}.done`);
  const withWriteLock = async <T>(fn: () => Promise<T>): Promise<T> =>
    options.writeLock === undefined ? await fn() : await options.writeLock(fn);

  return {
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

    async listCommittedTxIds(): Promise<readonly string[]> {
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
      return entries.map((e) => e.id);
    },
  };
}
