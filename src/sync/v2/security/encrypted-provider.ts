/**
 * Sync 2.0 加密 Provider 装饰器与密码派生密钥（Phase 2，守住 R-02 与凭据零泄露）。
 *
 * 设计口径（计划 §11.3 #10 / #11）：
 * 1. `encryption` 能力位由本包装层声明，底层 provider 不虚报；
 * 2. 写入远端前经 AES-256-GCM 封装为 `SealedBlob`（每对象唯一 12B nonce + AAD 路径绑定）；
 * 3. 读取远端后校验 AAD 路径并解密，任何篡改/错密钥/换位一律抛 `SealedBlobError`（fail-closed）；
 * 4. 密码仅在内存派生 32B 密钥，绝不落盘、不进日志、不进错误文案。
 */
import crypto from 'node:crypto';
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SealedBlob,
  SnapshotCipher,
  SyncProvider,
} from '../contracts.ts';
import type { DetailedListing, ObjectListOutcome } from '../providers/listing.ts';
import { detectSealedBlob } from '../providers/observe.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SealedBlobError } from './errors.ts';
import {
  AES_KEY_BYTES,
  NonceLedger,
  openWithKey,
  parseSealedAad,
  sealWithKey,
} from './sealed-blob.ts';

/** 密码派生域前缀（固定版本，确保跨设备同一密码派生同一把 AES-256 密钥）。 */
const KEY_DERIVATION_SALT_PREFIX = 'dcm-sync-v2-scrypt-v1:';

/** 默认密码派生密钥 id（用于单密码通道的 keyId 标识）。 */
export const CHANNEL_PASSWORD_KEY_ID = 'CHANNEL_PASSWORD' as const;

/**
 * 从通道同步密码确定性派生 32 字节 AES-256 密钥（scrypt）。
 * 密钥字节仅在调用方闭包内流转，绝不持久化。
 */
export function deriveChannelAesKey(password: string, scopeLabel: string): Uint8Array {
  if (typeof password !== 'string' || password === '') {
    throw new SealedBlobError('key-missing', 'channel sync password is empty');
  }
  const salt = `${KEY_DERIVATION_SALT_PREFIX}${scopeLabel}`;
  const derived = crypto.scryptSync(password, salt, AES_KEY_BYTES, { N: 16384, r: 8, p: 1 });
  return new Uint8Array(derived.buffer, derived.byteOffset, derived.byteLength);
}

/**
 * 基于同步密码构造 `SnapshotCipher`（带进程内 NonceLedger 防重用）。
 */
export function createPasswordSnapshotCipher(
  password: string,
  scopeLabel: string,
  keyId: string = CHANNEL_PASSWORD_KEY_ID,
): SnapshotCipher {
  const key = deriveChannelAesKey(password, scopeLabel);
  const ledger = new NonceLedger();
  return {
    async seal(reqKeyId: string, plaintext: Uint8Array, aad?: string): Promise<SealedBlob> {
      if (reqKeyId !== keyId) {
        throw new SealedBlobError('key-missing', `unexpected keyId: ${reqKeyId}`);
      }
      return sealWithKey(
        key,
        { keyId, keyVersion: 1 },
        plaintext,
        aad,
        { ledger },
      );
    },
    async open(blob: SealedBlob): Promise<Uint8Array> {
      return openWithKey(key, blob);
    },
  };
}

/** 将 `SealedBlob` 编码为稳定 UTF-8 字节写往远端。 */
export function encodeSealedBlobBytes(blob: SealedBlob): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(blob));
}

/**
 * 为任意 `SyncProvider` 叠加透明的对象级加密层（并声明 `encryption` 能力位）。
 *
 * - `write(key, body, opts)`：加密成 `SealedBlob` 写入底层 provider；
 * - `read(ref)`：从底层读回后验证 `SealedBlob` 形状与 AAD 路径并解密；
 * - `list` / `listDetailed`：透传底层对象列表（保留 R-02 远端骤降与完整性观测）。
 */
export function wrapEncryptedProvider(
  inner: SyncProvider,
  cipher: SnapshotCipher,
  keyId: string = CHANNEL_PASSWORD_KEY_ID,
): SyncProvider & DetailedListing {
  const caps = new Set<ProviderCapability>(inner.capabilities);
  caps.add('encryption');
  const capabilities = Object.freeze(caps);

  const detailed = inner as Partial<DetailedListing>;

  return {
    get id(): string {
      return inner.id;
    },
    get kind(): ProviderKind {
      return inner.kind;
    },
    capabilities,
    async connect(): Promise<void> {
      await inner.connect();
    },
    async test(): Promise<ProviderProbeResult> {
      const res = await inner.test();
      const mergedCaps = new Set<ProviderCapability>(res.capabilities);
      mergedCaps.add('encryption');
      return { ...res, capabilities: Object.freeze(mergedCaps) };
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return await inner.list(prefix);
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      if (typeof detailed.listDetailed === 'function') {
        return await detailed.listDetailed(prefix);
      }
      const objects = await inner.list(prefix);
      return { kind: 'ok', objects };
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const raw = await inner.read(ref);
      const blob = detectSealedBlob(raw);
      if (blob === undefined) {
        throw new SealedBlobError('malformed', `expected SealedBlob for encrypted object: ${ref.key}`);
      }
      const parsedAad = blob.aad === undefined ? null : parseSealedAad(blob.aad);
      if (parsedAad === null || parsedAad.objectPath !== ref.key) {
        throw new SealedBlobError('aad-mismatch', `sealed blob AAD path mismatch for ${ref.key}`);
      }
      return await cipher.open(blob);
    },
    async write(
      key: string,
      body: Uint8Array,
      opts?: { ifMatch?: string; ifNoneMatch?: string },
    ): Promise<RemoteObjectRef> {
      const blob = await cipher.seal(keyId, body, key);
      const sealedBytes = encodeSealedBlobBytes(blob);
      const written = await inner.write(key, sealedBytes, opts);
      // R-02：远端对象 hash 记录密文字节摘要
      return {
        ...written,
        size: sealedBytes.byteLength,
        hash: hashBytes(sealedBytes),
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
