/**
 * Sync 2.0 加密 Provider 装饰器与密码派生密钥（Phase 2，守住 R-02 与凭据零泄露）。
 *
 * 设计口径（计划 §11.3 #10 / #11）：
 * 1. `encryption` 能力位由本包装层声明，底层 provider 不虚报；
 * 2. 写入远端前经 AES-256-GCM 封装为 `SealedBlob`（每对象唯一 12B nonce + AAD 路径绑定）；
 * 3. 读取远端后校验 AAD 路径并解密，任何篡改/错密钥/换位一律抛 `SealedBlobError`（fail-closed）；
 * 4. 密码仅在内存派生 32B 密钥，绝不落盘、不进日志、不进错误文案。
 *
 * BUG-14 双域红线（见 `integrity.ts` 的 `DomainHashRef`）：
 * - `write()` 的 `hash` 仍按 R-02 记**密文**字节摘要（`hashDomain: 'ciphertext'`），明文摘要
 *   显式落在 `logicalHash`；`read()` 返回明文，所以「对象身份」永远取 `logicalHash` 这一域。
 *   栈（`composeProviderStack`）会在最外层把它换回明文域，`writeGuarded` 才比得上。
 * - `list()` / `listDetailed()` 不给 `hash`：通道摘要算的是密文字节，把它放在 `hash` 上就是让
 *   下游拿密文比明文（BUG-14 的「永久冲突」）。物理摘要只走 `physicalHash`。
 * - `checkIntegrity(ref, expected)` 的 `expected` 是明文域，本层解密后自己比。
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
import { objectListCorrupt, objectListMissing } from '../providers/errors.ts';
import { detectSealedBlob } from '../providers/observe.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { isSyncTransportError } from '../../transport.ts';
import { SealedBlobError, isSealedBlobError } from './errors.ts';
import { ciphertextPrimaryRef, physicalRef } from './integrity.ts';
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
    // `unknown-key` 是密封层唯一表达「没有可用密钥材料」的成因（不存在 key-missing）。
    throw new SealedBlobError('unknown-key', 'channel sync password is empty');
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
        throw new SealedBlobError('unknown-key', `unexpected keyId: ${reqKeyId}`);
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

/** 加密层额外能力：按需解析对象身份（明文域摘要），供 remoteReader / observer 接线。 */
export interface LogicalHashReader {
  logicalHashOf(ref: RemoteObjectRef): Promise<ContentHash>;
}

/**
 * 为任意 `SyncProvider` 叠加透明的对象级加密层（并声明 `encryption` 能力位）。
 *
 * - `write(key, body, opts)`：加密成 `SealedBlob` 写入底层 provider；`hash` 记密文摘要（R-02），
 *   明文摘要放 `logicalHash`；
 * - `read(ref)`：从底层读回后验证 `SealedBlob` 形状与 AAD 路径并解密；
 * - `list` / `listDetailed`：透传对象清单，但只给物理域摘要（见文件头）；
 * - `checkIntegrity(ref, expected)`：`expected` 是明文域哈希，本层解密后比对。
 */
export function wrapEncryptedProvider(
  inner: SyncProvider,
  cipher: SnapshotCipher,
  keyId: string = CHANNEL_PASSWORD_KEY_ID,
): SyncProvider & DetailedListing & LogicalHashReader {
  const caps = new Set<ProviderCapability>(inner.capabilities);
  caps.add('encryption');
  const capabilities = Object.freeze(caps);

  const detailed = inner as Partial<DetailedListing>;

  /** 校验 AAD 绑定并解密：换位/篡改/错密钥一律 `SealedBlobError`。 */
  async function openAt(ref: RemoteObjectRef, raw: Uint8Array): Promise<Uint8Array> {
    const blob = detectSealedBlob(raw);
    if (blob === undefined) {
      throw new SealedBlobError('malformed', `expected SealedBlob for encrypted object: ${ref.key}`);
    }
    const parsedAad = blob.aad === undefined ? null : parseSealedAad(blob.aad);
    if (parsedAad === null || parsedAad.objectPath !== ref.key) {
      throw new SealedBlobError('aad-mismatch', `sealed blob AAD path mismatch for ${ref.key}`);
    }
    return await cipher.open(blob);
  }

  /**
   * 列表：通道摘要一律降级为 `physicalHash`，`hash`/`size` 留空。
   *
   * 这里**不**逐对象解密：列表要能在密钥缺失/密文损坏时照常给出对象清单（R-02），
   * 逐对象读回也会把每次观测变成全量下载。身份哈希用 `logicalHashOf()` 显式索取。
   */
  const listOutcome = async (prefix: string): Promise<ObjectListOutcome> => {
    if (typeof detailed.listDetailed === 'function') {
      const outcome = await detailed.listDetailed(prefix);
      if (outcome.kind !== 'ok') return outcome;
      return { kind: 'ok', objects: outcome.objects.map((ref) => physicalRef(ref, 'ciphertext')) };
    }
    const objects = await inner.list(prefix);
    return { kind: 'ok', objects: objects.map((ref) => physicalRef(ref, 'ciphertext')) };
  };

  async function readLogical(ref: RemoteObjectRef): Promise<Uint8Array> {
    return await openAt(ref, await inner.read(ref));
  }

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
    /** 冻结契约入口：missing / corrupt 都抛错，绝不返回 []。 */
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      const outcome = await listOutcome(prefix);
      if (outcome.kind === 'ok') return outcome.objects;
      if (outcome.kind === 'missing') throw objectListMissing(inner.id, prefix);
      throw objectListCorrupt(inner.id, prefix, `${outcome.reason}: ${outcome.detail}`);
    },
    listDetailed: listOutcome,
    read: readLogical,
    logicalHashOf: async (ref: RemoteObjectRef): Promise<ContentHash> =>
      hashBytes(await readLogical(ref)),
    async write(
      key: string,
      body: Uint8Array,
      opts?: { ifMatch?: string; ifNoneMatch?: string },
    ): Promise<RemoteObjectRef> {
      const blob = await cipher.seal(keyId, body, key);
      const sealedBytes = encodeSealedBlobBytes(blob);
      const written = await inner.write(key, sealedBytes, opts);
      const sealedHash = hashBytes(sealedBytes);
      // R-02：`hash` 记密文字节摘要；明文摘要显式另标，绝不互相顶替。
      return ciphertextPrimaryRef(
        { ...written, hash: sealedHash, size: sealedBytes.byteLength },
        { hash: hashBytes(body), size: body.byteLength },
      );
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      await inner.remove(key, opts);
    },
    async getVersion(key: string): Promise<string | undefined> {
      return await inner.getVersion(key);
    },
    /**
     * 完整性复核：`expected` 是**明文域**哈希，本层解密后自己算，绝不转交底层（那会拿明文期望比密文）。
     *
     * 四态都真的可能发生：读不到 = `missing`；解不开/不符 = `mismatch`（含篡改）；底层没有
     * `read` 能力才 `unsupported` —— 不得用 `ok` 冒充。
     */
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
      if (!inner.capabilities.has('read')) return 'unsupported';
      let raw: Uint8Array;
      try {
        raw = await inner.read(ref);
      } catch (err) {
        if (isSyncTransportError(err) && err.kind === 'notfound') return 'missing';
        throw err;
      }
      let plaintext: Uint8Array;
      try {
        plaintext = await openAt(ref, raw);
      } catch (err) {
        if (isSealedBlobError(err)) return 'mismatch';
        throw err;
      }
      return hashBytes(plaintext) === expected ? 'ok' : 'mismatch';
    },
  };
}
