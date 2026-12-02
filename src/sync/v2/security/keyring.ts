/**
 * 密钥环：keyVersion、轮换与 DSH credentials 槽位接入（WS-D，brief 第 2 条）。
 *
 * 三条硬性质：
 * 1. **新写入只用 active key；旧 key 保留可解。** `rotate()` 只移动 active 指针，
 *    不删除旧版本 —— 否则历史快照立刻变成不可读。
 * 2. **密钥只走 DSH credentials 槽位。** 本模块只定义 `KeyMaterialSource`
 *    （`resolveKey(ref)`）与槽位命名 `keySlotRef()`；宿主侧把 `ctx.credentials.resolve`
 *    适配成这个接口即可。`Keyring` 绝不把材料写进 `sync-*.json`、响应或日志：
 *    `stateForPersistence()` 只含 keyId / keyVersion，`toJSON` 不实现。
 * 3. **缺材料必须显式失败。** 找不到槽位值、长度不对、版本重复，一律抛
 *    `SealedBlobError`，绝不退回「默认密钥」或跳过加密。
 *
 * 与冻结契约的关系：`Keyring implements SnapshotCipher`（`contracts.ts` §6.6）。
 * `seal(keyId, ...)` 的 `keyId` 必须是当前 active 的 keyId —— 契约给了参数，
 * 本实现把它用作「调用方声明的写入密钥」，声明与 active 不一致就是错误，
 * 而不是静默改用 active（那会让审计日志里的 keyId 与实际使用的密钥不一致）。
 */
import crypto from 'node:crypto';
import type { SealedBlob, SnapshotCipher } from '../contracts.ts';
import { SealedBlobError } from './errors.ts';
import {
  AES_KEY_BYTES,
  NonceLedger,
  openSealedForObject,
  openWithKey,
  sealWithKey,
} from './sealed-blob.ts';

/** 密钥描述符（可安全落盘/进报告：不含材料）。 */
export interface KeyDescriptor {
  keyId: string;
  keyVersion: number;
}

/** 密钥材料来源：只有「按槽位名读原始值」一件事，宿主侧接 DSH credentials。 */
export interface KeyMaterialSource {
  /**
   * 读取槽位原始值；槽位不存在返回 `undefined`。
   *
   * 实现方应直接调用宿主 `credentials.resolve(ref)`：值只在内存中停留，
   * 不得缓存到日志、磁盘或响应。本模块只消费返回值，不负责写槽位。
   */
  resolveKey(ref: string): Promise<string | undefined>;
}

/** 可持久化的密钥环状态（**只含描述符，绝不含材料**）。 */
export interface KeyringState {
  active: KeyDescriptor;
  keys: KeyDescriptor[];
}

/** 缺省 keyId（首次初始化时使用）。 */
export const DEFAULT_KEY_ID = 'DEFAULT' as const;

/** DSH credentials 槽位名前缀（POSIX env-var 形态，满足 `CredentialRef` 品牌要求）。 */
export const KEY_SLOT_PREFIX = 'DSH_CONFIG_MANAGER_SYNC_KEY' as const;

/**
 * 归一 keyId：大写、非字母数字压成 `_`、去首尾下划线。
 *
 * 为什么归一：槽位名必须是 `/^[A-Z_][A-Z0-9_]*$/`；同时把 `k1` / `K1` 视为同一个 key，
 * 避免大小写差异造出两个「同名不同槽」的版本链。
 */
export function normalizeKeyId(raw: string): string {
  const id = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (id === '' || id.length > 64) {
    throw new SealedBlobError('key-invalid', 'normalized keyId must be 1..64 chars of [A-Z0-9_]');
  }
  return id;
}

/** 某版本的 DSH credentials 槽位名，形如 `DSH_CONFIG_MANAGER_SYNC_KEY_DEFAULT_V1`。 */
export function keySlotRef(keyId: string, keyVersion: number): string {
  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
    throw new SealedBlobError('key-invalid', 'keyVersion must be a positive integer');
  }
  return `${KEY_SLOT_PREFIX}_${normalizeKeyId(keyId)}_V${keyVersion}`;
}

/** 生成一个新的 32B 密钥材料（首次初始化 / 轮换用）。 */
export function generateKeyMaterial(): Uint8Array {
  return new Uint8Array(crypto.randomBytes(AES_KEY_BYTES));
}

/**
 * 把密钥材料编码成可写入 credentials 槽位的字符串（小写 hex）。
 *
 * **返回值是秘密**：只允许直接交给 `credentials.set(ref, value)`，
 * 不得进入 `sync-*.json`、日志、错误、报告或浏览器响应。
 */
export function encodeKeyMaterialForStorage(material: Uint8Array): string {
  if (!(material instanceof Uint8Array) || material.byteLength !== AES_KEY_BYTES) {
    throw new SealedBlobError('key-invalid', `key material must be ${AES_KEY_BYTES} bytes`);
  }
  return Buffer.from(material).toString('hex');
}

/**
 * 解析槽位原始值 → 32B 密钥材料。
 *
 * 支持三种写法（都要求解码后正好 32B）：
 * - 64 个 hex 字符（`encodeKeyMaterialForStorage` 的产物）；
 * - `hex:` 前缀；
 * - `base64:` 前缀（32B → 44 字符）。
 */
export function decodeKeyMaterial(raw: string): Uint8Array {
  const value = raw.trim();
  let bytes: Buffer;
  if (value.startsWith('hex:')) {
    const body = value.slice(4);
    if (!/^[0-9a-fA-F]{64}$/.test(body)) {
      throw new SealedBlobError('key-invalid', 'hex: key material must be 64 hex chars');
    }
    bytes = Buffer.from(body, 'hex');
  } else if (value.startsWith('base64:')) {
    bytes = decodeBase64Key(value.slice(7));
  } else if (/^[0-9a-fA-F]{64}$/.test(value)) {
    bytes = Buffer.from(value, 'hex');
  } else {
    bytes = decodeBase64Key(value);
  }
  if (bytes.byteLength !== AES_KEY_BYTES) {
    throw new SealedBlobError('key-invalid', `key material length must be ${AES_KEY_BYTES} bytes`);
  }
  return new Uint8Array(bytes);
}

/** base64 分支：严格解码 32B（44 字符，允许缺失 padding 的 43 字符形式）。 */
function decodeBase64Key(raw: string): Buffer {
  const body = raw.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) {
    throw new SealedBlobError('key-invalid', 'key material is not valid base64');
  }
  const padded = body.length % 4 === 0 ? body : body + '='.repeat(4 - (body.length % 4));
  const bytes = Buffer.from(padded, 'base64');
  if (bytes.toString('base64') !== padded) {
    throw new SealedBlobError('key-invalid', 'key material is not canonical base64');
  }
  return bytes;
}

/** 内部登记的密钥（材料只在本对象里）。 */
interface LoadedKey extends KeyDescriptor {
  material: Uint8Array;
}

/** 同一（keyId, keyVersion）的映射键。 */
function keyKey(keyId: string, keyVersion: number): string {
  return `${keyId}#${keyVersion}`;
}

/**
 * 密钥环。通过 `Keyring.create()` 异步加载（材料来自 `KeyMaterialSource`）。
 */
export class Keyring implements SnapshotCipher {
  private readonly source: KeyMaterialSource;
  private readonly ledger: NonceLedger;
  private readonly keys = new Map<string, LoadedKey>();
  private active: KeyDescriptor;

  private constructor(source: KeyMaterialSource, ledger: NonceLedger, active: KeyDescriptor) {
    this.source = source;
    this.ledger = ledger;
    this.active = active;
  }

  /**
   * 从描述符清单加载密钥环。
   *
   * @param descriptors 持久化状态里的密钥列表（顺序即「最近登记在最后」）
   * @param options.active 显式 active；缺省取列表最后一条
   * @param options.nonceLedger 注入 nonce 台账（测试用）
   */
  static async create(
    source: KeyMaterialSource,
    descriptors: readonly KeyDescriptor[],
    options: { active?: KeyDescriptor; nonceLedger?: NonceLedger } = {},
  ): Promise<Keyring> {
    if (descriptors.length === 0) {
      throw new SealedBlobError('no-active-key', 'keyring empty: no key version initialized');
    }
    const last = descriptors[descriptors.length - 1];
    if (last === undefined) {
      throw new SealedBlobError('no-active-key', 'keyring empty: no key version initialized');
    }
    const activeInput = options.active ?? last;
    const activeId = normalizeKeyId(activeInput.keyId);

    const ring = new Keyring(source, options.nonceLedger ?? new NonceLedger(), {
      keyId: activeId,
      keyVersion: activeInput.keyVersion,
    });
    for (const descriptor of descriptors) {
      await ring.register(descriptor, undefined);
    }
    if (ring.keys.get(keyKey(ring.active.keyId, ring.active.keyVersion)) === undefined) {
      throw new SealedBlobError('unknown-key', 'active key not present in loaded key list');
    }
    return ring;
  }

  /** 当前 active 密钥描述符（不含材料）。 */
  get activeKey(): KeyDescriptor {
    return { keyId: this.active.keyId, keyVersion: this.active.keyVersion };
  }

  /** 已登记的密钥描述符（按 keyId / version 排序；不含材料）。 */
  listKeys(): KeyDescriptor[] {
    return [...this.keys.values()]
      .map(({ keyId, keyVersion }) => ({ keyId, keyVersion }))
      .sort((a, b) => (a.keyId === b.keyId ? a.keyVersion - b.keyVersion : a.keyId.localeCompare(b.keyId)));
  }

  /** 可安全落盘/进报告的状态：只有描述符。 */
  stateForPersistence(): KeyringState {
    return { active: this.activeKey, keys: this.listKeys() };
  }

  /**
   * 轮换到新版本：登记材料（显式给出或从槽位读）并把 active 指向它。
   * 旧版本保留在环里，旧密文继续可解。
   */
  async rotate(next: { keyId: string; keyVersion: number; material?: Uint8Array }): Promise<void> {
    await this.register(next, next.material);
    this.active = {
      keyId: normalizeKeyId(next.keyId),
      keyVersion: next.keyVersion,
    };
  }

  /**
   * 登记一个密钥版本（内部/轮换共用）。
   *
   * 材料优先级：显式 `material` > 槽位 `resolveKey()`。两者都没有 → `unknown-key`。
   */
  private async register(descriptor: KeyDescriptor, material: Uint8Array | undefined): Promise<void> {
    const keyId = normalizeKeyId(descriptor.keyId);
    if (!Number.isSafeInteger(descriptor.keyVersion) || descriptor.keyVersion < 1) {
      throw new SealedBlobError('key-invalid', 'keyVersion must be a positive integer');
    }
    const slot = keySlotRef(keyId, descriptor.keyVersion);
    let bytes: Uint8Array;
    if (material !== undefined) {
      if (material.byteLength !== AES_KEY_BYTES) {
        throw new SealedBlobError('key-invalid', `slot ${slot} key material must be ${AES_KEY_BYTES} bytes`);
      }
      bytes = new Uint8Array(material);
    } else {
      const raw = await this.source.resolveKey(slot);
      if (raw === undefined || raw.trim() === '') {
        throw new SealedBlobError('unknown-key', `slot ${slot} has no key material`);
      }
      bytes = decodeKeyMaterial(raw);
    }
    const id = keyKey(keyId, descriptor.keyVersion);
    if (this.keys.has(id)) {
      throw new SealedBlobError('key-duplicate', `key ${keyId} v${descriptor.keyVersion} already registered`);
    }
    this.keys.set(id, { keyId, keyVersion: descriptor.keyVersion, material: bytes });
  }

  /** 用 active 密钥密封；`keyId` 必须与 active 一致（见文件头第 3 条）。 */
  async seal(keyId: string, plaintext: Uint8Array, aad?: string): Promise<SealedBlob> {
    const active = this.active;
    const requested = normalizeKeyId(keyId);
    if (requested !== active.keyId) {
      throw new SealedBlobError(
        'unknown-key',
        `seal requested keyId ${requested} is not the active key ${active.keyId} (rotate first)`,
      );
    }
    const entry = this.keys.get(keyKey(active.keyId, active.keyVersion));
    if (entry === undefined) {
      throw new SealedBlobError('no-active-key', 'active key is no longer in the ring');
    }
    return sealWithKey(entry.material, active, plaintext, aad, { ledger: this.ledger });
  }

  /** 用 blob 声明的 keyId + keyVersion 解密；找不到即抛，绝不换版本重试。 */
  async open(blob: SealedBlob): Promise<Uint8Array> {
    const keyId = normalizeKeyId(blob.keyId);
    const entry = this.keys.get(keyKey(keyId, blob.keyVersion));
    if (entry === undefined) {
      throw new SealedBlobError('unknown-key', `no key ${keyId} v${blob.keyVersion} (possibly removed by rotation)`);
    }
    return openWithKey(entry.material, blob);
  }

  /** 按期望 objectPath 解密（AAD 换位防护），见 `openSealedForObject`。 */
  async openForObject(blob: SealedBlob, objectPath: string): Promise<Uint8Array> {
    const keyId = normalizeKeyId(blob.keyId);
    const entry = this.keys.get(keyKey(keyId, blob.keyVersion));
    if (entry === undefined) {
      throw new SealedBlobError('unknown-key', `no key ${keyId} v${blob.keyVersion} (possibly removed by rotation)`);
    }
    return openSealedForObject(entry.material, blob, objectPath);
  }
}
