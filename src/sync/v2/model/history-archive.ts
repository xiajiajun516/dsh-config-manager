/**
 * S3 / WebDAV 历史归档清单格式（D2-A）。
 *
 * 新格式（包装对象）同时带清单与**归档对象索引**：`objects[path].archiveKey` 指向 provider 栈里
 * 保存的该版本对象字节（随机键、经同一加密/分块栈写入，按明文 hash 去重复用）。
 * 旧文件是裸 `ManifestV2` —— 读取端继续兼容（只可列出，旧版本对象字节不一定可取回）。
 */
import type { ManifestV2, ObjectPath } from '../contracts.ts';
import { readManifestV2 } from './manifest.ts';

export const SYNC_V2_HISTORY_ARCHIVE_SCHEMA = 'dcm-sync-v2-history-manifest' as const;
export const SYNC_V2_HISTORY_ARCHIVE_VERSION = 1 as const;
export const SYNC_V2_HISTORY_OBJECTS_PREFIX = 'history/objects/' as const;

export interface HistoryArchiveObjectEntry {
  readonly archiveKey: string;
}

export interface HistoryArchiveEnvelope {
  readonly schema: typeof SYNC_V2_HISTORY_ARCHIVE_SCHEMA;
  readonly schemaVersion: typeof SYNC_V2_HISTORY_ARCHIVE_VERSION;
  readonly manifest: ManifestV2;
  readonly objects: Readonly<Record<string, HistoryArchiveObjectEntry>>;
}

export interface DecodedHistoryArchive {
  readonly manifest: ManifestV2;
  /** 归档对象索引（旧格式为空表）。 */
  readonly archiveKeys: ReadonlyMap<ObjectPath, string>;
  readonly legacy: boolean;
}

export type HistoryArchiveDecode =
  | { readonly kind: 'ok'; readonly archive: DecodedHistoryArchive }
  | { readonly kind: 'corrupt'; readonly reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function encodeHistoryArchive(manifest: ManifestV2, archiveKeys: ReadonlyMap<ObjectPath, string>): Uint8Array {
  const objects: Record<string, HistoryArchiveObjectEntry> = {};
  for (const path of [...archiveKeys.keys()].sort()) {
    objects[path] = { archiveKey: archiveKeys.get(path)! };
  }
  const envelope: HistoryArchiveEnvelope = {
    schema: SYNC_V2_HISTORY_ARCHIVE_SCHEMA,
    schemaVersion: SYNC_V2_HISTORY_ARCHIVE_VERSION,
    manifest,
    objects,
  };
  return new TextEncoder().encode(JSON.stringify(envelope));
}

/** 解码归档清单字节：支持新包装格式与旧裸 ManifestV2；形状不符一律 corrupt，不猜。 */
export function decodeHistoryArchive(bytes: Uint8Array): HistoryArchiveDecode {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { kind: 'corrupt', reason: 'not-json' };
  }
  if (isPlainObject(parsed) && parsed['schema'] === SYNC_V2_HISTORY_ARCHIVE_SCHEMA) {
    if (parsed['schemaVersion'] !== SYNC_V2_HISTORY_ARCHIVE_VERSION) {
      return { kind: 'corrupt', reason: 'schema-version-unsupported' };
    }
    const manifestRead = readManifestV2(JSON.stringify(parsed['manifest'] ?? null));
    if (manifestRead.kind !== 'ok') {
      return { kind: 'corrupt', reason: manifestRead.kind === 'corrupt' ? manifestRead.reason : 'manifest-missing' };
    }
    const rawObjects = parsed['objects'];
    if (!isPlainObject(rawObjects)) return { kind: 'corrupt', reason: 'objects-index-invalid' };
    const archiveKeys = new Map<ObjectPath, string>();
    for (const [path, value] of Object.entries(rawObjects)) {
      if (!isPlainObject(value)) return { kind: 'corrupt', reason: 'objects-index-invalid' };
      const key = value['archiveKey'];
      if (typeof key !== 'string' || !key.startsWith(SYNC_V2_HISTORY_OBJECTS_PREFIX)) {
        return { kind: 'corrupt', reason: 'objects-index-invalid' };
      }
      archiveKeys.set(path as ObjectPath, key);
    }
    return { kind: 'ok', archive: { manifest: manifestRead.manifest, archiveKeys, legacy: false } };
  }
  const legacy = readManifestV2(bytes);
  if (legacy.kind !== 'ok') {
    return { kind: 'corrupt', reason: legacy.kind === 'corrupt' ? legacy.reason : 'manifest-missing' };
  }
  return { kind: 'ok', archive: { manifest: legacy.manifest, archiveKeys: new Map(), legacy: true } };
}
