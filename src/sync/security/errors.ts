/**
 * 密封对象与密钥层的统一错误面（WS-D）。
 *
 * 为什么单独一层：`SnapshotCipher.open` 的契约只写「校验失败必须抛，不返回半截」
 * （`contracts.ts` §6.6），没有规定错误的机器可判定形状。上层要做三件事：
 *   1. 完整性复核（`IntegrityVerdict`）时把「密文被改」「密钥缺失」「封装形状坏了」
 *      分流成不同的可见结论（R-02 要求加密对象的完整性检查不得被跳过）；
 *   2. 报告与日志只允许出现可安全外泄的字段（keyId / keyVersion / code），
 *      密钥字节与明文一律不进 message（AGENTS.md「凭据值与密码绝不回读/落盘/落日志」）；
 *   3. 篡改必须**显式**暴露（brief 第 4 条：不得静默降级），因此不用 `false` 之类的
 *      返回值表达失败，一律抛本文件的错误类。
 *
 * 与冻结契约的关系：不新增/修改 `contracts.ts` 的联合成员；`code` 是本 WS 的实现内约定，
 * 只通过 `isSealedBlobError()` 暴露稳定判定。
 */

/** 密封/密钥层的机器可判定成因。 */
export type SealedErrorCode =
  /** 12B nonce 重复使用（加密侧自检，见 `NonceLedger`）。 */
  | 'nonce-reuse'
  /** 封装形状不合法：字段缺失、base64 非法、长度不对。 */
  | 'malformed'
  /** `format` / `formatVersion` 不是本实现认识的版本。 */
  | 'unsupported-format'
  /** AAD 里记录的 objectPath 与调用方期望的对象不一致。 */
  | 'aad-mismatch'
  /** 找不到该 keyId + keyVersion 的密钥材料（**不得**退回其他版本）。 */
  | 'unknown-key'
  /** AES-256-GCM 校验失败：密文、nonce 或 AAD 任一被改。 */
  | 'auth-failed'
  /** 密文字节摘要与期望 hash 不符。 */
  | 'hash-mismatch'
  /** 密钥材料长度/编码不合法。 */
  | 'key-invalid'
  /** 同一 keyId + keyVersion 被登记两次。 */
  | 'key-duplicate'
  /** 密钥环里没有任何可用密钥（尚未初始化）。 */
  | 'no-active-key'
  /** 完整性复核时对象确实不存在（区别于「存在但坏」）。 */
  | 'missing-blob'
  /**
   * 对象超过 `SYNC_V2_MAX_OBJECT_BYTES`。
   *
   * 独立的成因而不是折进 `malformed`：这条拒绝是**策略**（v2 无流式入口，超限必须
   * fail-closed，避免整读把宿主拖进 OOM），不是「封装坏了」，报告与 UI 需要区分。
   */
  | 'object-too-large';

/**
 * 密封/密钥层错误。
 *
 * `detail` 只允许写「可安全外泄」的诊断：字段名、长度、keyId、版本号、错误分类。
 * 任何密钥字节、明文片段、密码都不得进入这里（报告渲染前仍会过 `redact` 兜底）。
 */
export class SealedBlobError extends Error {
  readonly code: SealedErrorCode;
  readonly detail: string;

  constructor(code: SealedErrorCode, detail: string) {
    super(`sealed blob error (${code}): ${detail}`);
    this.name = 'SealedBlobError';
    this.code = code;
    this.detail = detail;
  }
}

/** 判定是否为密封层错误（跨模块只认这个函数，不直接比 `instanceof` 以外的字符串）。 */
export function isSealedBlobError(err: unknown): err is SealedBlobError {
  return err instanceof SealedBlobError;
}
