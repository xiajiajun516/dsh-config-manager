/**
 * Sync 2.0 大对象分块存储装饰器（Phase 4，突破 64 MiB 单对象上限而不破 `SyncProvider` 冻结契约）。
 *
 * 设计要点：
 * 1. `<= chunkSizeBytes`（默认 16 MiB）走直通单对象路径，零开销；
 * 2. `> chunkSizeBytes` 切分为有序块、先写全部块、最后写轻量指针对象，绝不留下悬空指针；
 * 3. 层序由 `composeProviderStack()` 唯一决定：**分块在加密之外**（先分块、再逐块加密）。
 *    内存峰值只有 `chunkSizeBytes`；反过来「先封整对象再切块」会把整个对象读进内存做 GCM 封装，
 *    必然撞 `SYNC_V2_MAX_OBJECT_BYTES`，Phase 4 就没有意义了；
 * 4. 读回时逐块强校验哈希与总 `totalHash`，任一块缺失、被篡改或指针越界立刻 fail-closed。
 *
 * BUG-14 三条红线：
 * - **块名不得泄露明文**：旧实现是 `chunks/<plaintext_sha256>`，等于把明文块指纹写在远端键名上
 *   （可对已知内容做比对确认）。现在块名是与内容无关的 128 位随机十六进制；
 * - **块命名空间按密钥域隔离**：`chunkKeyPrefix` = `chunksPrefix` + 密钥域段，跨档案/跨通道的块
 *   永不落同一批 key，密钥轮换也不会覆盖他方分块；
 * - **块名不得逃逸命名空间**：指针是远端数据，`chunk.key` 必须落在**本域**前缀内且形状合法，
 *   否则一个被篡改的指针就能把读引到别的档案、甚至任意对象上。
 *
 * 列表只给物理域（`hashDomain: 'chunked'`、`physicalHash` = 指针字节摘要）：通道摘要算的是
 * 指针 JSON，不是对象身份；身份哈希由栈投影或调用方 `read()` 得到。
 */
import crypto from 'node:crypto';
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { SyncTransportError, isSyncTransportError } from '../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { physicalRef, plaintextPrimaryRef } from '../security/integrity.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
import { objectListCorrupt, objectListMissing } from './errors.ts';

/** 默认分块大小：16 MiB（远低于 64 MiB 单对象上限，兼顾请求数与内存峰值）。 */
export const SYNC_V2_CHUNK_SIZE_BYTES = 16 * 1024 * 1024;

/** 分块命名空间根（按密钥域隔离的前缀都挂在它下面）。 */
export const SYNC_V2_CHUNKS_PREFIX = 'chunks/';

/**
 * 分块对象的逻辑体积上限：超过就拒绝，绝不去分配一个等于远端声明的巨型缓冲。
 *
 * 必须显著大于 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB）—— 分块存在的理由就是突破单对象上限。
 */
export const SYNC_V2_MAX_CHUNKED_OBJECT_BYTES = 2 * 1024 * 1024 * 1024;

export const CHUNKED_POINTER_SCHEMA = 'dcm-sync-chunked-object' as const;
export const CHUNKED_POINTER_VERSION = 1 as const;

/** 指针里最多允许的块数（防「声明一百万块」这种放大攻击）。 */
const MAX_CHUNKS_PER_OBJECT = 1_000_000;

/** 块名形状：不透明十六进制摘要（128 位），不含路径分隔、不含 `.`。 */
const CHUNK_NAME_PATTERN = /^[0-9a-f]{32}$/;

/** 内容摘要形状：与 `hashBytes()` 的输出一致，不接受任意字符串。 */
const CONTENT_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** 生成不透明块名：128 位随机十六进制，与明文内容无关。 */
function newChunkName(): string {
  return crypto.randomBytes(16).toString('hex');
}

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
  /** 分块命名空间根；缺省 `chunks/`。按域隔离的段挂在它下面。 */
  readonly chunksPrefix?: string;
  /** 密钥域（档案/通道身份）；缺省 `default`。同域才可能命中同一批块键。 */
  readonly keyDomain?: { readonly id: string };
  /** 逻辑对象体积上限；缺省 `SYNC_V2_MAX_CHUNKED_OBJECT_BYTES`。 */
  readonly maxObjectBytes?: number;
}

/** 分块层额外暴露的命名空间事实（供调用点过滤 `chunks/*` 与断言隔离）。 */
export interface ChunkedNamespace {
  /** 命名空间根，如 `chunks/`。 */
  readonly chunksPrefix: string;
  /** 本密钥域实际写入前缀，如 `chunks/profile-a-<sha256>/`（永远以 `chunksPrefix` 开头）。 */
  readonly chunkKeyPrefix: string;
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

function pointerInvalid(detail: string): SyncTransportError {
  return new SyncTransportError(`chunked pointer rejected: ${detail}`, {
    kind: 'protocol',
    retryable: false,
    code: 'chunk-pointer-invalid',
  });
}

/** 块名必须落在**本域**前缀内，且剩余部分是合法的不透明名（无路径分隔、无 `.`/`..`）。 */
function isChunkKeyInDomain(key: string, chunkKeyPrefix: string): boolean {
  if (typeof key !== 'string' || key === '') return false;
  if (key.includes('\\') || key.includes('..')) return false;
  if (!key.startsWith(chunkKeyPrefix)) return false;
  return CHUNK_NAME_PATTERN.test(key.slice(chunkKeyPrefix.length));
}

/**
 * 块名是否落在给定域的任一允许前缀下（新前缀 + 旧格式只读前缀）。
 *
 * 旧格式指针里的 `chunk.key` 仍是 `chunks/<旧域段>/<32hex>`；迁移后读取必须继续接受
 * 本密钥域自己的旧前缀，但写入永远只用新前缀。
 */
function isChunkKeyInAllowedDomains(
  key: string,
  limits: ChunkedPointerLimits,
): boolean {
  if (isChunkKeyInDomain(key, limits.chunkKeyPrefix)) return true;
  for (const legacyPrefix of limits.legacyChunkKeyPrefixes ?? []) {
    if (isChunkKeyInDomain(key, legacyPrefix)) return true;
  }
  return false;
}

export interface ChunkedPointerLimits {
  /** 本密钥域的写入前缀；块名必须落在它里面（跨域即拒）。 */
  readonly chunkKeyPrefix: string;
  /** 迁移前旧格式域前缀（只读兼容）；新写入从不使用。 */
  readonly legacyChunkKeyPrefixes?: readonly string[];
  readonly maxObjectBytes: number;
}

/**
 * 校验分块指针的结构、上限与块名边界；任一不合法即 fail-closed（`chunk-pointer-invalid`）。
 *
 * 指针来自远端，是**不可信输入**：声明 8 EiB 的 `totalSize` 能让读路径 OOM，
 * 塞一个 `../manifest.json` 或别家档案的 `chunk.key` 能把任意对象当块读。
 */
export function assertValidChunkedPointer(
  pointer: ChunkedObjectPointer,
  limits: ChunkedPointerLimits,
): void {
  const { totalSize, chunkSize, chunks } = pointer;
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) {
    throw pointerInvalid(`totalSize=${String(totalSize)} is not a positive safe integer`);
  }
  if (totalSize > limits.maxObjectBytes) {
    throw pointerInvalid(`totalSize=${totalSize} exceeds limit=${limits.maxObjectBytes}`);
  }
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
    throw pointerInvalid(`chunkSize=${String(chunkSize)} is not a positive safe integer`);
  }
  if (!CONTENT_HASH_PATTERN.test(pointer.totalHash)) {
    throw pointerInvalid('totalHash is not a sha256 content hash');
  }
  if (chunks.length > MAX_CHUNKS_PER_OBJECT) {
    throw pointerInvalid(`chunk count=${chunks.length} exceeds limit=${MAX_CHUNKS_PER_OBJECT}`);
  }
  if (chunks.length === 0) throw pointerInvalid('pointer declares no chunks');

  let sum = 0;
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index]!;
    if (!isChunkKeyInAllowedDomains(chunk.key, limits)) {
      throw pointerInvalid(`chunk key escapes this key domain: ${chunk.key}`);
    }
    if (!CONTENT_HASH_PATTERN.test(chunk.hash)) {
      throw pointerInvalid(`chunk hash is not a sha256 content hash: ${chunk.key}`);
    }
    if (!Number.isSafeInteger(chunk.size) || chunk.size <= 0 || chunk.size > chunkSize) {
      throw pointerInvalid(`chunk size=${String(chunk.size)} out of range: ${chunk.key}`);
    }
    if (index < chunks.length - 1 && chunk.size !== chunkSize) {
      throw pointerInvalid(`non-final chunk is not full sized: ${chunk.key}`);
    }
    sum += chunk.size;
    if (sum > totalSize) {
      throw pointerInvalid(`declared chunk sizes exceed totalSize=${totalSize}`);
    }
  }
  if (sum !== totalSize) {
    throw pointerInvalid(`declared chunk sizes sum=${sum} != totalSize=${totalSize}`);
  }
}

function normalizeChunksPrefix(raw: string): string {
  const cleaned = raw.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (cleaned === '') return SYNC_V2_CHUNKS_PREFIX;
  if (cleaned.includes('\\') || cleaned.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new SyncTransportError(`chunksPrefix is not a safe relative path: ${raw}`, {
      kind: 'config',
      retryable: false,
      code: 'chunks-prefix-invalid',
    });
  }
  return `${cleaned}/`;
}

/**
 * 把密钥域 id 落成安全路径段：可读短标签 + **完整 id 的定长 sha256**。
 *
 * S-22：旧实现只保留清洗后的前 64 字符，两个仅在前缀之后不同的超长
 * `provider.id#digest` 会映射到同一块域并互相覆盖。新段包含完整 id 的 64 位十六进制
 * 摘要，稳定、定长、对完整输入敏感；标签只负责可读性（最多 32 字符）。
 */
function domainSegment(raw: string): string {
  const label = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 32);
  const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  return label === '' ? `h-${digest}` : `${label}-${digest}`;
}

/** 迁移前旧格式域段（只用于构造只读兼容前缀；写入永不使用）。 */
function legacyDomainSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);
  return cleaned === '' ? 'default' : cleaned;
}

function positiveSafeInt(raw: number, label: string, code: string): number {
  if (!Number.isSafeInteger(raw) || raw <= 0) {
    throw new SyncTransportError(`${label} must be a positive safe integer`, {
      kind: 'config',
      retryable: false,
      code,
    });
  }
  return raw;
}

/**
 * 为任意 `SyncProvider` 透明叠加分块存储能力。
 *
 * 列表只给物理域摘要（同 `wrapEncryptedProvider`）：分块对象的通道摘要算的是指针 JSON，
 * 不是逻辑对象身份，所以 `hash`/`size` 留空、摘要走 `physicalHash`。
 */
export function wrapChunkedProvider(
  inner: SyncProvider,
  options: ChunkedProviderOptions = {},
): SyncProvider & DetailedListing & ChunkedNamespace {
  const chunkSizeBytes = positiveSafeInt(
    options.chunkSizeBytes ?? SYNC_V2_CHUNK_SIZE_BYTES,
    'chunkSizeBytes',
    'chunk-size-invalid',
  );
  const maxObjectBytes = positiveSafeInt(
    options.maxObjectBytes ?? SYNC_V2_MAX_CHUNKED_OBJECT_BYTES,
    'maxObjectBytes',
    'max-object-bytes-invalid',
  );
  if (maxObjectBytes < chunkSizeBytes) {
    throw new SyncTransportError('maxObjectBytes must be >= chunkSizeBytes', {
      kind: 'config',
      retryable: false,
      code: 'max-object-bytes-invalid',
    });
  }
  const chunksPrefix = normalizeChunksPrefix(options.chunksPrefix ?? SYNC_V2_CHUNKS_PREFIX);
  const keyDomainId = options.keyDomain?.id ?? 'default';
  const chunkKeyPrefix = `${chunksPrefix}${domainSegment(keyDomainId)}/`;
  const legacyChunkKeyPrefix = `${chunksPrefix}${legacyDomainSegment(keyDomainId)}/`;
  const legacyChunkKeyPrefixes =
    legacyChunkKeyPrefix === chunkKeyPrefix ? [] : [legacyChunkKeyPrefix];
  const detailed = inner as Partial<DetailedListing>;

  /** 逻辑对象清单：`chunks/*` 一律不进清单（本域与其他域的历史块都过滤）。 */
  const filterLogicalRefs = (refs: readonly RemoteObjectRef[]): RemoteObjectRef[] =>
    refs.filter((ref) => !ref.key.startsWith(chunksPrefix));

  const listOutcome = async (prefix: string): Promise<ObjectListOutcome> => {
    if (typeof detailed.listDetailed === 'function') {
      const outcome = await detailed.listDetailed(prefix);
      if (outcome.kind !== 'ok') return outcome;
      return {
        kind: 'ok',
        objects: filterLogicalRefs(outcome.objects).map((ref) => physicalRef(ref, 'chunked')),
      };
    }
    const objects = await inner.list(prefix);
    return {
      kind: 'ok',
      objects: filterLogicalRefs(objects).map((ref) => physicalRef(ref, 'chunked')),
    };
  };

  /** 读逻辑对象：指针则逐块校验拼回明文；块名边界与体积上限在读任何块之前就判完。 */
  async function readLogical(ref: RemoteObjectRef): Promise<Uint8Array> {
    const raw = await inner.read(ref);
    const pointer = detectChunkedPointer(raw);
    if (pointer === null) {
      // 自称是指针却读不懂：绝不能把指针 JSON 当对象内容返回（那是一次静默数据损坏）。
      if (raw.byteLength <= 2 * 1024 * 1024 && raw[0] === 0x7b) {
        let text = '';
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
        } catch {
          text = '';
        }
        if (text.includes(CHUNKED_POINTER_SCHEMA)) {
          throw pointerInvalid(`unparsable pointer for ${ref.key}`);
        }
      }
      return raw;
    }

    assertValidChunkedPointer(pointer, {
      chunkKeyPrefix,
      legacyChunkKeyPrefixes,
      maxObjectBytes,
    });

    const merged = new Uint8Array(pointer.totalSize);
    let offset = 0;
    for (const chunk of pointer.chunks) {
      let chunkBytes: Uint8Array;
      try {
        chunkBytes = await inner.read({ key: chunk.key });
      } catch (err) {
        if (isSyncTransportError(err) && err.kind === 'notfound') {
          throw new SyncTransportError(
            `missing chunk for ${ref.key} (${chunk.key})`,
            { kind: 'protocol', retryable: false, code: 'chunk-corrupt' },
          );
        }
        throw err;
      }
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
  }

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
    chunksPrefix,
    chunkKeyPrefix,
    async connect(): Promise<void> {
      await inner.connect();
    },
    async test(): Promise<ProviderProbeResult> {
      return await inner.test();
    },
    /** 冻结契约入口：missing / corrupt 都抛错，绝不返回 []。 */
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      const outcome = await listOutcome(prefix);
      if (outcome.kind === 'ok') return outcome.objects;
      if (outcome.kind === 'missing') throw objectListMissing(inner.id, prefix);
      throw objectListCorrupt(inner.id, prefix, `${outcome.reason}: ${outcome.detail}`);
    },
    listDetailed: listOutcome,
    read: readLogical,
    async write(
      key: string,
      body: Uint8Array,
      opts?: { ifMatch?: string; ifNoneMatch?: string },
    ): Promise<RemoteObjectRef> {
      if (body.byteLength > maxObjectBytes) {
        throw new SyncTransportError(
          `object exceeds chunked size limit: ${key} bytes=${body.byteLength}`,
          { kind: 'protocol', retryable: false, code: 'chunk-object-too-large' },
        );
      }
      if (body.byteLength <= chunkSizeBytes) {
        return await inner.write(key, body, opts);
      }

      const chunks: ChunkDescriptor[] = [];
      const keyByHash = new Map<ContentHash, string>();
      for (let offset = 0; offset < body.byteLength; offset += chunkSizeBytes) {
        const slice = body.subarray(offset, Math.min(offset + chunkSizeBytes, body.byteLength));
        const chunkHash = hashBytes(slice);
        // 同一对象内重复内容块只上传一次（本次写入内的去重；块名本身与内容无关）
        let chunkKey = keyByHash.get(chunkHash);
        if (chunkKey === undefined) {
          chunkKey = `${chunkKeyPrefix}${newChunkName()}`;
          await inner.write(chunkKey, slice);
          keyByHash.set(chunkHash, chunkKey);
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
      // 块全部落地后才写指针（绝不留下悬空指针）；逻辑域给明文总分摘要，指针字节进物理域。
      return plaintextPrimaryRef(
        { ...written, hash: hashBytes(pointerBytes), size: pointerBytes.byteLength },
        { hash: pointer.totalHash, size: body.byteLength, hashDomain: 'chunked' },
      );
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      await inner.remove(key, opts);
    },
    async getVersion(key: string): Promise<string | undefined> {
      return await inner.getVersion(key);
    },
    /**
     * 完整性复核：`expected` 是逻辑明文域哈希，本层拼回明文后自己算，不转交底层比指针字节。
     *
     * 拼块过程中任一块损坏都会抛 `chunk-corrupt` —— 那正是 `mismatch`，不是异常上抛。
     */
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
      if (!inner.capabilities.has('read')) return 'unsupported';
      try {
        const bytes = await readLogical(ref);
        return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
      } catch (err) {
        if (isSyncTransportError(err)) {
          if (err.kind === 'notfound') return 'missing';
          if (err.code === 'chunk-corrupt' || err.code === 'chunk-pointer-invalid') return 'mismatch';
        }
        throw err;
      }
    },
  };
}
