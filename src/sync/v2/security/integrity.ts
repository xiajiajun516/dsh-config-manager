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
import type { ContentHash, IntegrityVerdict, SealedBlob, SnapshotCipher } from '../contracts.ts';
import type { SealedErrorCode } from './errors.ts';
import { SealedBlobError, isSealedBlobError } from './errors.ts';
import { contentHashOfCiphertext, parseSealedAad } from './sealed-blob.ts';

/** 完整性失败的可解释成因（进 UI 诊断与日志，不参与冻结契约）。 */
export type SealedIntegrityReason =
  | 'hash-mismatch'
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
