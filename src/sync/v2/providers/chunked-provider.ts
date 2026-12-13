/**
 * Sync 2.0 大对象分块存储装饰器（Phase 4，突破 64 MiB 单对象上限而不破 `SyncProvider` 冻结契约）。
 *
 * 设计要点：
 * 1. `<= chunkSizeBytes`（默认 16 MiB）走直通单对象路径，零开销；
 * 2. `> chunkSizeBytes` 切分为有序内容寻址块 `chunks/<sha256>`，先写全部块、最后写轻量指针对象，
 *    绝不留下悬空指针；
 * 3. 与 `wrapEncryptedProvider` 组合时应「先分块、再加密」（`wrapChunkedProvider(wrapEncryptedProvider(inner))`），
 *    从而每块明文 ≤16 MiB，彻底避开 64 MiB `SealedBlob` 内存峰值；
 * 4. 读回时逐块强校验 `sha256` 与总 `totalHash`，任一块缺失或被篡改立刻 fail-closed 抛错。
 */
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { SyncTransportError } from '../../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';

/** 默认分块大小：16 MiB（远低于 64 MiB 单对象上限，兼顾请求数与内存峰值）。 */
export const SYNC_V2_CHUNK_SIZE_BYTES = 16 * 1024 * 1024;

/** 默认内容寻址分块目录前缀。 */
export const SYNC_V2_CHUNKS_PREFIX = 'chunks/';

export const CHUNKED_POINTER_SCHEMA = 'dcm-sync-chunked-object' as const;
export const CHUNKED_POINTER_VERSION = 1 as const;

export interface ChunkDescriptor {
  readonly key: string;
  readonly hash: ContentHash;
  readonly size: number;
}

export interface ChunkedObjectPointer {
  readonly schema: typeof CHUNKED_POINTER_SCHEMA;
  readonly schemaVersion: typeof CHUNKED_POINTER_VERSION;
  readonly totalSize: number;
  readonly totalHash: ContentHash;
  readonly chunkSize: number;
  readonly chunks: readonly ChunkDescriptor[];
}

export interface ChunkedProviderOptions {
  /** 单块字节上限；缺省 16 MiB。 */
  readonly chunkSizeBytes?: number;
  /** 分块存放前缀；缺省 `chunks/`。 */
  readonly chunksPrefix?: string;
}

/** 识别字节是否为分块指针对象（快速路径：仅当以 `{` 开头且体积 ≤ 2 MiB 时尝试解析）。 */
export function detectChunkedPointer(bytes: Uint8Array): ChunkedObjectPointer | null {
  if (bytes.byteLength === 0 || bytes.byteLength > 2 * 1024 * 1024 || bytes[0] !== 0x7b) {
    return null;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (!text.includes(CHUNKED_POINTER_SCHEMA)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const rec = parsed as Record<string, unknown>;
  if (rec['schema'] !== CHUNKED_POINTER_SCHEMA || rec['schemaVersion'] !== CHUNKED_POINTER_VERSION) {
    return null;
  }
  if (
    typeof rec['totalSize'] !== 'number'
    || typeof rec['totalHash'] !== 'string'
    || typeof rec['chunkSize'] !== 'number'
    || !Array.isArray(rec['chunks'])
  ) {
    return null;
  }
  const chunks: ChunkDescriptor[] = [];
  for (const item of rec['chunks']) {
    if (typeof item !== 'object' || item === null) return null;
    const c = item as Record<string, unknown>;
    if (typeof c['key'] !== 'string' || typeof c['hash'] !== 'string' || typeof c['size'] !== 'number') {
      return null;
    }
    chunks.push({ key: c['key'], hash: c['hash'], size: c['size'] });
  }
  return {
    schema: CHUNKED_POINTER_SCHEMA,
    schemaVersion: CHUNKED_POINTER_VERSION,
    totalSize: rec['totalSize'],
    totalHash: rec['totalHash'],
    chunkSize: rec['chunkSize'],
    chunks,
  };
}

/** 汇总所有活跃分块指针引用的 chunk key，供 GC 安全过滤（守住 R-09）。 */
export function collectReferencedChunkKeys(pointers: readonly ChunkedObjectPointer[]): Set<string> {
  const keys = new Set<string>();
  for (const ptr of pointers) {
    for (const chunk of ptr.chunks) {
      keys.add(chunk.key);
    }
  }
  return keys;
}

function normalizeChunksPrefix(raw: string): string {
  const cleaned = raw.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  return cleaned === '' ? SYNC_V2_CHUNKS_PREFIX : `${cleaned}/`;
}

/**
 * 为任意 `SyncProvider` 透明叠加 16 MiB 分块存储能力。
 */
export function wrapChunkedProvider(
  inner: SyncProvider,
  options: ChunkedProviderOptions = {},
): SyncProvider & DetailedListing {
  const chunkSizeBytes = options.chunkSizeBytes ?? SYNC_V2_CHUNK_SIZE_BYTES;
  if (!Number.isSafeInteger(chunkSizeBytes) || chunkSizeBytes <= 0) {
    throw new SyncTransportError('chunkSizeBytes must be a positive safe integer', {
      kind: 'config',
      retryable: false,
      code: 'chunk-size-invalid',
    });
  }
  const chunksPrefix = normalizeChunksPrefix(options.chunksPrefix ?? SYNC_V2_CHUNKS_PREFIX);
  const detailed = inner as Partial<DetailedListing>;

  const filterLogicalRefs = (refs: readonly RemoteObjectRef[]): RemoteObjectRef[] =>
    refs.filter((ref) => !ref.key.startsWith(chunksPrefix));

  return {
    get id(): string {
      return inner.id;
    },
    get kind(): ProviderKind {
      return inner.kind;
    },
    get capabilities(): ReadonlySet<ProviderCapability> {
      return inner.capabilities;
    },
    async connect(): Promise<void> {
      await inner.connect();
    },
    async test(): Promise<ProviderProbeResult> {
      return await inner.test();
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return filterLogicalRefs(await inner.list(prefix));
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      if (typeof detailed.listDetailed === 'function') {
        const outcome = await detailed.listDetailed(prefix);
        if (outcome.kind !== 'ok') return outcome;
        return { kind: 'ok', objects: filterLogicalRefs(outcome.objects) };
      }
      return { kind: 'ok', objects: filterLogicalRefs(await inner.list(prefix)) };
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const raw = await inner.read(ref);
      const pointer = detectChunkedPointer(raw);
      if (pointer === null) return raw;

      const merged = new Uint8Array(pointer.totalSize);
      let offset = 0;
      for (const chunk of pointer.chunks) {
        const chunkBytes = await inner.read({ key: chunk.key });
        if (chunkBytes.byteLength !== chunk.size || hashBytes(chunkBytes) !== chunk.hash) {
          throw new SyncTransportError(
            `chunk integrity mismatch for ${ref.key} (${chunk.key})`,
            { kind: 'protocol', retryable: false, code: 'chunk-corrupt' },
          );
        }
        if (offset + chunkBytes.byteLength > merged.byteLength) {
          throw new SyncTransportError(
            `chunked object size overflow for ${ref.key}`,
            { kind: 'protocol', retryable: false, code: 'chunk-corrupt' },
          );
        }
        merged.set(chunkBytes, offset);
        offset += chunkBytes.byteLength;
      }
      if (offset !== pointer.totalSize || hashBytes(merged) !== pointer.totalHash) {
        throw new SyncTransportError(
          `reassembled object hash mismatch for ${ref.key}`,
          { kind: 'protocol', retryable: false, code: 'chunk-corrupt' },
        );
      }
      return merged;
    },
    async write(
      key: string,
      body: Uint8Array,
      opts?: { ifMatch?: string; ifNoneMatch?: string },
    ): Promise<RemoteObjectRef> {
      if (body.byteLength <= chunkSizeBytes) {
        return await inner.write(key, body, opts);
      }
      const chunks: ChunkDescriptor[] = [];
      const writtenKeys = new Set<string>();
      for (let offset = 0; offset < body.byteLength; offset += chunkSizeBytes) {
        const slice = body.subarray(offset, Math.min(offset + chunkSizeBytes, body.byteLength));
        const chunkHash = hashBytes(slice);
        const hex = chunkHash.startsWith('sha256:') ? chunkHash.slice('sha256:'.length) : chunkHash;
        const chunkKey = `${chunksPrefix}${hex}`;
        // 同一对象内重复内容块只上传一次（内容寻址去重）
        if (!writtenKeys.has(chunkKey)) {
          await inner.write(chunkKey, slice);
          writtenKeys.add(chunkKey);
        }
        chunks.push({ key: chunkKey, hash: chunkHash, size: slice.byteLength });
      }
      const pointer: ChunkedObjectPointer = {
        schema: CHUNKED_POINTER_SCHEMA,
        schemaVersion: CHUNKED_POINTER_VERSION,
        totalSize: body.byteLength,
        totalHash: hashBytes(body),
        chunkSize: chunkSizeBytes,
        chunks,
      };
      const pointerBytes = new TextEncoder().encode(JSON.stringify(pointer));
      const written = await inner.write(key, pointerBytes, opts);
      return {
        ...written,
        size: body.byteLength,
        hash: pointer.totalHash,
      };
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      await inner.remove(key, opts);
    },
    async getVersion(key: string): Promise<string | undefined> {
      return await inner.getVersion(key);
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
      return await inner.checkIntegrity(ref, expected);
    },
  };
}
