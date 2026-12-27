import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FileSystemFacade, ReportDiagnostic } from '../../core/types.ts';
import { sha256Hex } from '../../utils/hashing.ts';
import { engineMsg } from '../messages.ts';

export async function isRegularFile(fsFacade: FileSystemFacade, rel: string): Promise<boolean> {
    if (fsFacade.statSize !== undefined) {
      try {
        return (await fsFacade.statSize(rel)) !== null;
      } catch {
        return false;
      }
    }
    try {
      await fsFacade.readFile(rel);
      return true;
    } catch {
      return false;
    }
  }

export async function addSqliteWalSizeEstimate(
    srcAbs: string,
    base: { data: Uint8Array; sizeBytes: number; contentHash: string },
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string }> {
    if (srcAbs === '') return base;
    try {
      const walStat = await fs.stat(`${srcAbs}-wal`);
      if (walStat.isFile() && walStat.size > 0) {
        return { ...base, sizeBytes: base.sizeBytes + walStat.size };
      }
    } catch {
      // 无 -wal 文件时保持主库体积
    }
    return base;
  }

  /** 使用 Node 内置 `node:sqlite` 对 WAL 数据库做在线一致快照（异步文件 I/O，失败时记录诊断并回退普通读取）。 */
export async function tryReadSqliteSnapshot(
    srcAbs: string,
    rel: string,
    onFallback?: (msg: string, diag: ReportDiagnostic) => void,
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string } | null> {
    if (srcAbs === '') return null;
    try {
      const st = await fs.stat(srcAbs);
      if (!st.isFile()) return null;
    } catch {
      return null;
    }
    const tmpSnap = path.join(os.tmpdir(), `dcm-sqlite-snap-${randomUUID()}.sqlite`);
    try {
      const { DatabaseSync, backup } = await import('node:sqlite');
      const srcDb = new DatabaseSync(srcAbs, { readOnly: true });
      try {
        await backup(srcDb, tmpSnap);
      } finally {
        srcDb.close();
      }
      const data = new Uint8Array(await fs.readFile(tmpSnap));
      return { data, sizeBytes: data.byteLength, contentHash: sha256Hex(data) };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const msg = engineMsg('adapter.pluginDataSqliteSnapshotFallback', { path: rel, reason });
      onFallback?.(msg, {
        code: 'consistency.sqlite-snapshot-fallback',
        severity: 'warning',
        field: 'consistency',
        detail: { path: rel, reason },
        message: msg,
      });
      return null;
    } finally {
      try {
        await fs.rm(tmpSnap, { force: true });
      } catch {
        // 清理临时文件失败不阻塞导出
      }
    }
  }

