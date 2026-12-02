/**
 * 安全面报告/日志的统一脱敏出口（WS-D，brief 第 5 条）。
 *
 * 唯一的判定口径在 `src/utils/logger.ts` 的 `redact` / `redactValue`：
 * 它们把字段名级（security 名单）与值形状级（`sk-` / `Bearer` / AKIA / PEM / URL query）
 * 两层掩码组合在一起，v1 宿主日志已经在用同一条链 —— v2 不另造名单。
 *
 * 为什么还要包一层：避免调用方各自决定「错误用 message、报告用 JSON.stringify」，
 * 出现某一条路径漏过脱敏。所有面向日志/报告/UI 的产物都必须经本文件。
 *
 * 边界：
 * - `SealedBlob` 的 `ciphertext` 本身不是秘密（已是密文），但报告只给长度与 hash，
 *   不复制载荷 —— 报告是给人看的，不需要密文原文；
 * - `nonce` / `aad` 可能被外部塞入敏感串，报告里对 `aad` 过脱敏；
 * - 密钥材料永远不进入本文件的任何输入（`KeyringState` 只含描述符）。
 */
import type { SealedBlob } from '../contracts.ts';
import { redact as redactText, redactValue as redactObject } from '../../../utils/logger.ts';
import type { SealedBlobError } from './errors.ts';
import { isSealedBlobError } from './errors.ts';
import type { KeyringState } from './keyring.ts';
import { contentHashOfCiphertext } from './sealed-blob.ts';

/** 文本脱敏（错误消息、日志行）。 */
export function redactSecurityText(text: string, extra: readonly string[] = []): string {
  return redactText(text, extra);
}

/** 对象脱敏（报告、日志 meta）。 */
export function redactSecurityValue(value: unknown, extra: readonly string[] = []): unknown {
  return redactObject(value, extra);
}

/** 脱敏后的错误形状：只保留可安全外泄的字段。 */
export interface RedactedSecurityError {
  name: string;
  code?: string;
  message: string;
}

/** 错误 → 可安全渲染的三元组；`code` 只在密封层错误上出现。 */
export function redactSecurityError(error: unknown, extra: readonly string[] = []): RedactedSecurityError {
  if (error instanceof Error) {
    const redacted: RedactedSecurityError = {
      name: error.name,
      message: redactSecurityText(error.message, extra),
    };
    if (isSealedBlobError(error)) redacted.code = (error as SealedBlobError).code;
    return redacted;
  }
  return { name: 'UnknownError', message: redactSecurityText(String(error), extra) };
}

/** 密封对象的安全报告形状：不含密文原文与任何秘密。 */
export interface SealedBlobReport {
  format: string;
  formatVersion: number;
  keyId: string;
  keyVersion: number;
  nonceBytes: number;
  ciphertextBytes: number;
  /** 密文字节摘要（R-02）；封装非法时为 null。 */
  contentHash: string | null;
  /** AAD 已脱敏；没有 AAD 时为 null。 */
  aad: string | null;
}

/**
 * 密封对象 → 可进日志/报告/UI 的视图。
 *
 * 不复制 `ciphertext` 原文：完整性诊断只需要长度与 hash；把载荷塞进日志既无必要，
 * 也会让「日志体积」与「误传明文」的风险成倍上升。
 */
export function sealedBlobReport(blob: SealedBlob, extra: readonly string[] = []): SealedBlobReport {
  let contentHash: string | null = null;
  try {
    contentHash = contentHashOfCiphertext(blob);
  } catch {
    contentHash = null;
  }
  let nonceBytes = -1;
  try {
    nonceBytes = Buffer.from(blob.nonce, 'base64').byteLength;
  } catch {
    nonceBytes = -1;
  }
  let ciphertextBytes = -1;
  try {
    ciphertextBytes = Buffer.from(blob.ciphertext, 'base64').byteLength;
  } catch {
    ciphertextBytes = -1;
  }
  return {
    format: blob.format,
    formatVersion: blob.formatVersion,
    keyId: blob.keyId,
    keyVersion: blob.keyVersion,
    nonceBytes,
    ciphertextBytes,
    contentHash,
    aad: blob.aad === undefined ? null : redactSecurityText(blob.aad, extra),
  };
}

/**
 * 密钥环状态的报告视图：只含描述符，天然可外泄。
 *
 * 仍然返回副本，避免调用方拿到内部对象的引用后意外改写。
 */
export function keyringStateReport(state: KeyringState): KeyringState {
  return {
    active: { keyId: state.active.keyId, keyVersion: state.active.keyVersion },
    keys: state.keys.map(({ keyId, keyVersion }) => ({ keyId, keyVersion })),
  };
}
