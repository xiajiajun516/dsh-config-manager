/**
 * 密封对象（AES-256-GCM）与密文内容摘要（WS-D）。
 *
 * 权威来源：`contracts.ts` §6.6 的 `SealedBlob` / `SnapshotCipher`，brief 第 1、3、4 条。
 *
 * 四条不可让的性质：
 * 1. **每条 blob 一个 12B 随机 nonce，绝不复用。** `NonceLedger` 是进程内的第二道自检：
 *    同一个 cipher 实例连续 seal 时如果出现相同 nonce（随机源坏掉、测试注入、时钟类实现），
 *    立即抛 `nonce-reuse`，而不是等 GCM 把机密性悄悄破坏。
 * 2. **AAD 必须含 objectPath 与 formatVersion。** 构造出的 AAD 串写进 `blob.aad`，
 *    解密时按同一串做 GCM 校验；`openSealedForObject` 额外比对期望路径，防止
 *    「把 A 对象的 blob 挪到 B 路径下」的换位攻击（AAD 只证明 blob 与自身声明一致）。
 * 3. **R-02：加密对象的 ContentHash 由密文字节算。** 见 `contentHashOfCiphertext`。
 *    这是设计选择而不是实现细节：密文身份 = 对象身份，代价是「同一明文重加密即视为变更」，
 *    收益是完整性/版本判定对加密对象仍然成立（v1 加密通道 `sections={}` 让内容级安全网
 *    整体失效的根因就是「加密后没有可用摘要」）。
 * 4. **失败必须抛，不返回半截。** 任何形状/密钥/GCM 校验失败都走 `SealedBlobError`。
 *
 * 密钥字节只在本模块内作为 `Uint8Array` 流转，不出现于错误消息、不落 JSON、不进日志。
 */
import crypto from 'node:crypto';
import { SYNC_V2_MAX_OBJECT_BYTES } from '../contracts.ts';
import type { ContentHash, SealedBlob } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SealedBlobError } from './errors.ts';

/** `SealedBlob.format` 的唯一取值（契约冻结）。 */
export const SEALED_FORMAT = 'dcm-sync-sealed' as const;
/** `SealedBlob.formatVersion` 的唯一取值（契约冻结；升级必须走 captain 裁决）。 */
export const SEALED_FORMAT_VERSION = 1 as const;
/** AES-256 密钥长度。 */
export const AES_KEY_BYTES = 32;
/** GCM 推荐 nonce 长度；契约要求「每对象唯一，绝不复用」。 */
export const GCM_NONCE_BYTES = 12;
/** GCM authentication tag 长度（附在 ciphertext 末尾）。 */
export const GCM_TAG_BYTES = 16;
/** nonce 唯一性台账缺省容量：4096 条足够覆盖一次大批量提交，且内存有界。 */
export const NONCE_LEDGER_CAPACITY = 4096;

/**
 * 解密侧的密文字节上限。
 *
 * 放宽到明文上限的 2 倍：base64 本身膨胀 4/3，再留出 GCM tag 与编码余量；真正的
 * 目的是「伪造一个超大 ciphertext 也撑不爆内存」，而不是精确卡在 64 MiB。合法的
 * 64 MiB 明文解出约 64 MiB + 16B 密文，稳在界内；恶意 blob 最多让我们解码约
 * 128 MiB 就会停在 `object-too-large`。
 */
const MAX_CIPHERTEXT_BYTES = SYNC_V2_MAX_OBJECT_BYTES * 2;
/** 解码前的字符串长度预检（4/3 膨胀 + 对齐余量），避免先解 base64 再判大小。 */
const MAX_CIPHERTEXT_B64_CHARS = Math.ceil(MAX_CIPHERTEXT_BYTES / 3) * 4 + 4;

/**
 * 加密前的硬上限。
 *
 * 必须在 `cipher.update` **之前**判：一旦先加密再判，整份明文副本（以及 cipher 输出）
 * 已经分配出来了，拒绝也救不回内存峰值。detail 只放字节数与上限，便于报告定位。
 */
function assertSealInputWithinLimit(byteLength: number): void {
  if (byteLength > SYNC_V2_MAX_OBJECT_BYTES) {
    throw new SealedBlobError(
      'object-too-large',
      `bytes=${byteLength} limit=${SYNC_V2_MAX_OBJECT_BYTES}`,
    );
  }
}

/** 解密前的两道大小检查：先看 base64 字符数（不解码），再看解码后的字节数。 */
/**
 * open 侧的上限判定：先按 base64 字符数（不解码、不分配），解码后再按真实字节数。
 *
 * 导出仅供测试直接钉住两条分支；正常路径由 `parseSealedBlob` 在两处调用，
 * 测试与实现走同一个函数，不存在「测的是另一套逻辑」。
 */
export function assertCiphertextWithinLimit(b64Chars: number, decodedBytes?: number): void {
  if (b64Chars > MAX_CIPHERTEXT_B64_CHARS) {
    throw new SealedBlobError('object-too-large', `base64Chars=${b64Chars} limit=${MAX_CIPHERTEXT_B64_CHARS}`);
  }
  if (decodedBytes !== undefined && decodedBytes > MAX_CIPHERTEXT_BYTES) {
    throw new SealedBlobError('object-too-large', `bytes=${decodedBytes} limit=${MAX_CIPHERTEXT_BYTES}`);
  }
}

/**
 * AAD 的规范前缀：`dcm-sync-sealed|v=1|path=`。
 *
 * 把 format 与 formatVersion 编进 AAD 的目的是「换版本即解不开」：
 * 攻击者把 `formatVersion` 改成 2 但不动密文时，前缀比对与 GCM 校验至少有一道会失败。
 * objectPath 允许任意字符（含 `|` 与空格），前缀之后整体视为路径，不再二次切分。
 */
export const SEALED_AAD_PREFIX = `${SEALED_FORMAT}|v=${SEALED_FORMAT_VERSION}|path=` as const;

/** 构造写进 `blob.aad` 的规范 AAD 串。 */
export function buildSealedAad(objectPath?: string): string {
  return SEALED_AAD_PREFIX + (objectPath ?? '');
}

/**
 * 解析 AAD 串；形状不对返回 `null`（调用方负责抛 `malformed`）。
 *
 * 只认本实现写出的前缀，因此「外部随手塞一个 aad」不会被当成合法绑定。
 */
export function parseSealedAad(aad: string): { objectPath: string } | null {
  if (!aad.startsWith(SEALED_AAD_PREFIX)) return null;
  return { objectPath: aad.slice(SEALED_AAD_PREFIX.length) };
}

/** 密钥材料校验：长度必须正好 32B。 */
export function assertKeyMaterial(key: Uint8Array): void {
  if (!(key instanceof Uint8Array) || key.byteLength !== AES_KEY_BYTES) {
    // 只报长度，不报内容（内容可能是密钥）。
    throw new SealedBlobError('key-invalid', `AES-256 key must be ${AES_KEY_BYTES} bytes`);
  }
}

/** 严格 base64 解码：拒绝非规范输入，避免 Node 的宽容解码掩盖载荷损坏。 */
function decodeBase64Strict(raw: string, field: string): Buffer {
  if (raw === '' || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw) || raw.length % 4 !== 0) {
    throw new SealedBlobError('malformed', `${field} is not valid base64`);
  }
  const buf = Buffer.from(raw, 'base64');
  if (buf.toString('base64') !== raw) {
    throw new SealedBlobError('malformed', `${field} is not canonical base64 (case/padding altered)`);
  }
  return buf;
}

/**
 * nonce 唯一性台账（进程内、有界）。
 *
 * 为什么需要它：12B 随机 nonce 的碰撞概率极低，但「极低」不等于「不可能」；
 * 更现实的风险是随机源被替换/被 mock 后重复产出同一串。GCM 下 nonce 重用会同时
 * 泄露明文异或与认证密钥，属于必须显式失败的错误，不能靠概率兜底。
 */
export class NonceLedger {
  private readonly seen = new Map<string, true>();
  private readonly capacity: number;

  /** @param capacity 台账容量；必须是正整数（0 会退化成「不检查」，不允许）。 */
  constructor(capacity: number = NONCE_LEDGER_CAPACITY) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new SealedBlobError('key-invalid', 'nonce ledger capacity must be a positive integer');
    }
    this.capacity = capacity;
  }

  /** 登记一个 nonce；重复即抛 `nonce-reuse`。 */
  claim(nonce: Uint8Array): void {
    if (nonce.byteLength !== GCM_NONCE_BYTES) {
      throw new SealedBlobError('malformed', `nonce must be ${GCM_NONCE_BYTES} bytes`);
    }
    const key = Buffer.from(nonce).toString('base64');
    if (this.seen.has(key)) {
      throw new SealedBlobError('nonce-reuse', 'the same cipher instance reused a 12B nonce');
    }
    this.seen.set(key, true);
    if (this.seen.size > this.capacity) {
      const oldest = this.seen.keys().next();
      if (!oldest.done) this.seen.delete(oldest.value);
    }
  }
}

/** `sealWithKey` 的可注入项（测试用；生产路径由 `Keyring` 传入自己的台账）。 */
export interface SealOptions {
  /** 12B nonce 来源；缺省 `crypto.randomBytes(12)`。 */
  nonceFactory?: () => Uint8Array;
  /** nonce 唯一性台账；缺省不登记（纯函数路径，仅用于单测非唯一性行为）。 */
  ledger?: NonceLedger;
}

/**
 * 用给定密钥密封明文。
 *
 * @param key       32B AES 密钥（只在本函数内使用）
 * @param descriptor keyId + keyVersion（写进 blob，供 `open` 选钥）
 * @param plaintext 明文
 * @param objectPath AAD 绑定的对象路径（契约 `aad` 参数的语义；AAD 另含 formatVersion）
 */
export function sealWithKey(
  key: Uint8Array,
  descriptor: { keyId: string; keyVersion: number },
  plaintext: Uint8Array,
  objectPath?: string,
  options: SealOptions = {},
): SealedBlob {
  assertKeyMaterial(key);
  assertSealInputWithinLimit(plaintext.byteLength);
  if (descriptor.keyId === '') {
    throw new SealedBlobError('key-invalid', 'keyId must not be empty');
  }
  if (!Number.isSafeInteger(descriptor.keyVersion) || descriptor.keyVersion < 1) {
    throw new SealedBlobError('key-invalid', 'keyVersion must be a positive integer');
  }

  const nonce = options.nonceFactory === undefined
    ? new Uint8Array(crypto.randomBytes(GCM_NONCE_BYTES))
    : options.nonceFactory();
  if (nonce.byteLength !== GCM_NONCE_BYTES) {
    throw new SealedBlobError('malformed', `nonce must be ${GCM_NONCE_BYTES} bytes`);
  }
  options.ledger?.claim(nonce);

  const aad = buildSealedAad(objectPath);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: SEALED_FORMAT,
    formatVersion: SEALED_FORMAT_VERSION,
    keyId: descriptor.keyId,
    keyVersion: descriptor.keyVersion,
    nonce: Buffer.from(nonce).toString('base64'),
    ciphertext: Buffer.concat([body, tag]).toString('base64'),
    aad,
  };
}

/** 校验封装形状并返回解析后的密文段（不含 auth tag）。 */
function parseSealedBlob(blob: SealedBlob): { nonce: Buffer; ciphertext: Buffer; tag: Buffer; aad: string } {
  if (blob.format !== SEALED_FORMAT) {
    throw new SealedBlobError('unsupported-format', `unknown format: ${String(blob.format)}`);
  }
  if (blob.formatVersion !== SEALED_FORMAT_VERSION) {
    throw new SealedBlobError('unsupported-format', `unsupported formatVersion: ${String(blob.formatVersion)}`);
  }
  if (blob.aad === undefined) {
    // 本实现的 seal 一定写 AAD（formatVersion 必须被 GCM 认证）；缺 AAD 即不属于本实现的产出。
    throw new SealedBlobError('malformed', 'missing AAD (this implementation must bind formatVersion and objectPath)');
  }
  if (parseSealedAad(blob.aad) === null) {
    throw new SealedBlobError('malformed', 'AAD prefix is not this implementation canonical form');
  }
  // 先按字符串长度挡一次（不解码），再在解码后精确核对字节数：伪造的超大 base64 不能换取解码分配。
  assertCiphertextWithinLimit(blob.ciphertext.length);
  const nonce = decodeBase64Strict(blob.nonce, 'nonce');
  if (nonce.byteLength !== GCM_NONCE_BYTES) {
    throw new SealedBlobError('malformed', `nonce length must be ${GCM_NONCE_BYTES} bytes`);
  }
  const sealed = decodeBase64Strict(blob.ciphertext, 'ciphertext');
  assertCiphertextWithinLimit(blob.ciphertext.length, sealed.byteLength);
  if (sealed.byteLength < GCM_TAG_BYTES) {
    throw new SealedBlobError('malformed', 'ciphertext too short (missing GCM tag)');
  }
  const tag = sealed.subarray(sealed.byteLength - GCM_TAG_BYTES);
  const ciphertext = sealed.subarray(0, sealed.byteLength - GCM_TAG_BYTES);
  return { nonce, ciphertext, tag, aad: blob.aad };
}

/**
 * 用给定密钥解密。
 *
 * 校验顺序：形状 → format/version → AAD 前缀 → GCM。任何一步失败都抛，
 * 绝不返回半截明文（契约要求）。
 */
export function openWithKey(key: Uint8Array, blob: SealedBlob): Uint8Array {
  assertKeyMaterial(key);
  const parsed = parseSealedBlob(blob);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, parsed.nonce);
  decipher.setAAD(Buffer.from(parsed.aad, 'utf8'));
  decipher.setAuthTag(parsed.tag);
  try {
    const plain = Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]);
    return new Uint8Array(plain);
  } catch {
    // 不把底层错误串拼进 detail：OpenSSL 的报错在不同 Node 版本里不稳定，且可能夹带地址。
    throw new SealedBlobError('auth-failed', 'GCM verification failed: ciphertext, nonce or AAD was modified');
  }
}

/**
 * 按期望 objectPath 解密：先核对 AAD 里记录的路径，再解密。
 *
 * 这是「AAD 必须含 objectPath」真正生效的地方：只把 AAD 存进 blob 并不阻止
 * 对象级换位（A 的 blob 被放到 B 路径），必须由调用方给出「我现在读的是哪个对象」。
 */
export function openSealedForObject(key: Uint8Array, blob: SealedBlob, expectedObjectPath: string): Uint8Array {
  if (blob.aad === undefined) {
    throw new SealedBlobError('malformed', 'missing AAD');
  }
  const parsed = parseSealedAad(blob.aad);
  if (parsed === null) {
    throw new SealedBlobError('malformed', 'AAD prefix is not this implementation canonical form');
  }
  if (parsed.objectPath !== expectedObjectPath) {
    throw new SealedBlobError('aad-mismatch', 'AAD-bound objectPath does not match the expected object');
  }
  return openWithKey(key, blob);
}

/**
 * R-02：加密对象的 `ContentHash` 由**密文字节**计算。
 *
 * 输入 = base64 解码后的 `ciphertext`（含 GCM tag），不含 nonce/AAD 文本。
 * 设计选择与代价（写进报告，供协调层引用）：
 * - 同一明文每次 seal 都会得到不同 nonce ⇒ 不同密文 ⇒ **不同 hash ⇒ 视为变更**。
 *   这是刻意的：密文身份 = 对象身份，避免出现「明文相同但密文不同」的两种表示被当成同一对象；
 * - 收益：加密对象仍然是「有内容 hash 的对象」，前沿/基线/骤降检查（R-01）与
 *   `object-version` 语义照常成立，不再出现 v1 加密通道 `sections={}` 那种整体失灵；
 * - nonce/AAD 被单独篡改时 hash 可能不变，但 GCM 校验会拒绝（`openWithKey` 抛 `auth-failed`），
 *   所以 `verifySealedIntegrity` 必须做「hash + 解密」双校验，不能只比 hash。
 */
export function contentHashOfCiphertext(blob: SealedBlob): ContentHash {
  return hashBytes(decodeBase64Strict(blob.ciphertext, 'ciphertext'));
}
