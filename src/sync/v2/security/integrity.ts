/**
 * 加密对象的完整性复核：hash + 解密双校验（WS-D，brief 第 4 条 / R-02）。
 *
 * 为什么必须是「双校验」而不是只比 hash：
 * - `contentHashOfCiphertext` 只覆盖密文字节（R-02 的字面要求），nonce / AAD 被单独
 *   改动时 hash 可能不变；
 * - 只解密不 hash 又会让「密文被替换成另一条合法密文」在版本比较里无声通过。
 *   两个都做，才满足「篡改密文必须显式 corrupt，不得静默降级」。
 *
 * `IntegrityVerdict` 四态来自冻结契约（`ok / mismatch / missing / unsupported`）：
 * - `missing`：调用方明确给出 `null` / `undefined`（对象确实不存在）；
 * - `mismatch`：存在但完整性不成立（hash 不符、GCM 拒绝、密钥缺失、封装损坏）。
 *   这就是「corrupt」的契约内表达 —— 不把损坏折成 missing；
 * - `unsupported`：本模块不返回（我们总能校验）。它属于 provider 能力面
 *   （`SyncProvider.checkIntegrity` 没有校验能力时用），不要在这里借用。
 */
import type {
  ContentHash,
  IntegrityVerdict,
  RemoteObjectRef,
  SealedBlob,
  SnapshotCipher,
} from '../contracts.ts';
import { SyncTransportError } from '../../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import type { SealedErrorCode } from './errors.ts';
import { SealedBlobError, isSealedBlobError } from './errors.ts';
import { contentHashOfCiphertext, parseSealedAad } from './sealed-blob.ts';

/* ------------------------------------------------------------ 双域哈希 */

/**
 * 哈希只有两个域：**明文域**（对象身份）与**密文域**（远端存储的字节）。
 *
 * 这不是命名洁癖 —— `executor.ts` 拿 `ref.hash` 当「远端当前状态」，而 `writeGuarded` 的
 * 期望值来自 `read()` 回来的字节摘要。一旦 `ref.hash` 是密文摘要、`read()` 返回明文，
 * 每次比较都失败：BUG-14 里「永远冲突」就是这么来的（R4-01）。
 */
export type HashDomain = 'plaintext' | 'ciphertext';

/**
 * 引用上的域标记：`ciphertext` = 密文摘要，`chunked` = 分块指针字节摘要（物理域的一种）。
 * 两者都不是对象身份，只是「远端那坨字节变了没有」的旁证。
 */
export type RefHashDomain = HashDomain | 'chunked';

/** 带域标记的摘要值：域是值的一部分，跨域比较永远不判 ok。 */
export interface DomainHash {
  readonly domain: HashDomain;
  readonly hash: ContentHash;
}

/**
 * 双域对象引用（BUG-14 / R4-01 / INV-09）。
 *
 * - `hash`：`hashDomain` 所声明域里的摘要。**只有 `hashDomain === 'plaintext'` 时它才是对象身份。**
 * - `logicalHash`：明文域摘要，拿到就一定等于 `read()` 回来字节的摘要。
 * - `physicalHash`：物理域摘要（密文 / 指针 JSON），只用于 R-02 观测与排障。
 */
export interface DomainHashRef extends RemoteObjectRef {
  readonly hashDomain?: RefHashDomain;
  readonly logicalHash?: ContentHash;
  readonly physicalHash?: ContentHash;
}

/** 明文域摘要值。 */
export function plaintextHash(hash: ContentHash): DomainHash {
  return { domain: 'plaintext', hash };
}

/** 密文域摘要值。 */
export function ciphertextHash(hash: ContentHash): DomainHash {
  return { domain: 'ciphertext', hash };
}

/** 直接对字节算明文域摘要（对象身份的唯一算法）。 */
export function plaintextHashOfBytes(bytes: Uint8Array): DomainHash {
  return plaintextHash(hashBytes(bytes));
}

/**
 * 按域比较两个摘要：先看域，再看值。
 *
 * 跨域即使字符串碰巧相等也不判 ok —— 「碰巧相等」是不可依赖的巧合，靠它放行等于没有校验。
 */
export function compareDomainHash(expected: DomainHash, actual: DomainHash): SealedIntegrityResult {
  if (expected.domain !== actual.domain) {
    return { verdict: 'mismatch', reason: 'hash-domain-mismatch' };
  }
  if (expected.hash !== actual.hash) return { verdict: 'mismatch', reason: 'hash-mismatch' };
  return { verdict: 'ok' };
}

/** 要求两侧同域；跨域是调用方的实现错误（bug），用传输层的稳定 code 暴露而不是静默比较。 */
export function assertSameHashDomain(expected: DomainHash, actual: DomainHash, label: string): void {
  if (expected.domain === actual.domain) return;
  throw new SyncTransportError(
    `hash domain mismatch for ${label}: expected ${expected.domain}, got ${actual.domain}`,
    { kind: 'protocol', retryable: false, code: 'hash-domain-mismatch' },
  );
}

/**
 * 构造「只含物理域」的引用（列表用）：`hash`/`size` 一律不填，物理摘要走 `physicalHash`。
 *
 * 幂等：已降级的引用再降一次不会把 `hash` 复活，也优先复用已有的 `physicalHash`。
 */
export function physicalRef(
  ref: RemoteObjectRef,
  hashDomain: Exclude<RefHashDomain, 'plaintext'>,
): DomainHashRef {
  const annotated = ref as DomainHashRef;
  const physical = annotated.physicalHash ?? annotated.hash;
  const out: {
    key: string;
    version?: string;
    hashDomain: RefHashDomain;
    physicalHash?: ContentHash;
  } = { key: ref.key, hashDomain };
  if (ref.version !== undefined) out.version = ref.version;
  if (physical !== undefined) out.physicalHash = physical;
  return out;
}

/**
 * 构造「`hash` 是密文摘要、明文摘要另标」的引用（加密层写回值，R-02 要求 `hash` 记密文）。
 */
export function ciphertextPrimaryRef(
  ref: RemoteObjectRef,
  logical: { hash: ContentHash; size?: number },
): DomainHashRef {
  const base = physicalRef(ref, 'ciphertext');
  return {
    ...base,
    logicalHash: logical.hash,
    ...(logical.size === undefined ? {} : { size: logical.size }),
  };
}

/**
 * 构造「`hash` 就是明文摘要」的引用（明文通道、分块层写回值）。
 *
 * `hashDomain` 仍记录物理侧是什么（分块写回标 `chunked`），因为 `physicalHash` 描述的是
 * 指针字节；读者只要认 `hash` 就永远在明文域。
 */
export function plaintextPrimaryRef(
  ref: RemoteObjectRef,
  logical: { hash: ContentHash; size?: number; hashDomain?: RefHashDomain },
): DomainHashRef {
  const base = physicalRef(ref, logical.hashDomain === 'ciphertext' ? 'ciphertext' : 'chunked');
  return {
    ...base,
    hashDomain: logical.hashDomain ?? 'plaintext',
    hash: logical.hash,
    logicalHash: logical.hash,
    ...(logical.size === undefined ? {} : { size: logical.size }),
  };
}

/* ------------------------------------------------------------ 完整性复核 */

/** 完整性失败的可解释成因（进 UI 诊断与日志，不参与冻结契约）。 */
export type SealedIntegrityReason =
  | 'hash-mismatch'
  | 'hash-domain-mismatch'
  | 'auth-failed'
  | 'unknown-key'
  | 'malformed'
  | 'aad-mismatch'
  | 'unsupported-format';

/** 复核结果：`verdict` 是契约态，`reason` 只在非 ok 时出现。 */
export interface SealedIntegrityResult {
  verdict: IntegrityVerdict;
  reason?: SealedIntegrityReason;
}

/** `SealedErrorCode` → 完整性成因（不认识的内部错误归到 malformed，绝不吞成 ok）。 */
function toReason(code: SealedErrorCode): SealedIntegrityReason {
  switch (code) {
    case 'hash-mismatch':
      return 'hash-mismatch';
    case 'auth-failed':
      return 'auth-failed';
    case 'unknown-key':
      return 'unknown-key';
    case 'aad-mismatch':
      return 'aad-mismatch';
    case 'unsupported-format':
      return 'unsupported-format';
    case 'object-too-large':
      // 完整性复核遇到超限对象：它不能被按现有方式校验，归 malformed（非 ok），
      // 不能因为「太大」就当作通过。
      return 'malformed';
    default:
      return 'malformed';
  }
}

/** 成因 → 抛错时使用的 code。 */
const REASON_TO_CODE: Readonly<Record<SealedIntegrityReason, SealedErrorCode>> = {
  'hash-mismatch': 'hash-mismatch',
  // 跨域不是「密文坏了」，但对外必须是显式失败；密封层没有 domain 码，归到 hash-mismatch，
  // 成因仍从 `reason` 完整保留（报告与日志读的是 reason）。
  'hash-domain-mismatch': 'hash-mismatch',
  'auth-failed': 'auth-failed',
  'unknown-key': 'unknown-key',
  malformed: 'malformed',
  'aad-mismatch': 'aad-mismatch',
  'unsupported-format': 'unsupported-format',
};

/**
 * 复核一条密文对象。
 *
 * @param cipher   只用 `open`（`Keyring` / `SnapshotCipher` 均可）
 * @param blob     `null` / `undefined` = 调用方确认对象不存在
 * @param expected 期望的密文内容 hash（R-02：由密文字节算）
 * @param objectPath 可选：给出后额外核对 AAD 绑定的对象路径（换位防护）
 */
export async function verifySealedIntegrity(
  cipher: Pick<SnapshotCipher, 'open'>,
  blob: SealedBlob | null | undefined,
  expected: ContentHash,
  objectPath?: string,
): Promise<SealedIntegrityResult> {
  if (blob === null || blob === undefined) return { verdict: 'missing' };

  let actual: ContentHash;
  try {
    actual = contentHashOfCiphertext(blob);
  } catch (err) {
    if (isSealedBlobError(err)) return { verdict: 'mismatch', reason: toReason(err.code) };
    throw err;
  }
  if (actual !== expected) return { verdict: 'mismatch', reason: 'hash-mismatch' };

  if (objectPath !== undefined) {
    const parsed = blob.aad === undefined ? null : parseSealedAad(blob.aad);
    if (parsed === null) return { verdict: 'mismatch', reason: 'malformed' };
    if (parsed.objectPath !== objectPath) return { verdict: 'mismatch', reason: 'aad-mismatch' };
  }

  try {
    await cipher.open(blob);
    return { verdict: 'ok' };
  } catch (err) {
    if (isSealedBlobError(err)) return { verdict: 'mismatch', reason: toReason(err.code) };
    // 非密封层异常（实现 bug / IO 错误）不得被折成 mismatch —— 那是假状态。
    throw err;
  }
}

/**
 * 复核并要求通过：非 `ok` 一律抛（显式 corrupt）。
 *
 * 调用方在「必须安全」的路径（提交前 verifying、撤销前校验）使用它，
 * 而不是自己 `if (verdict !== 'ok')` 拼分支 —— 后者容易漏掉 missing 与其他成因。
 */
export function assertSealedIntegrity(result: SealedIntegrityResult): void {
  if (result.verdict === 'ok') return;
  if (result.verdict === 'missing') {
    throw new SealedBlobError('missing-blob', 'object missing, cannot verify integrity');
  }
  const reason = result.reason ?? 'malformed';
  throw new SealedBlobError(REASON_TO_CODE[reason], `integrity verification failed: ${reason}`);
}
