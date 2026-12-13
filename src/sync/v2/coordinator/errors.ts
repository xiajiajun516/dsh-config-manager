/**
 * 编排层错误分类与重试边界（WS-E）。
 *
 * 为什么需要这一层：v1 把「重试」交给调用方自觉（R-08/R-10 的共同成因），
 * 结果是「网络抖动」与「凭据失效」被一视同仁地重放 8 次，而「条件写冲突」
 * 被当成可重试项反复覆盖远端。v2 把分类收敛成一次纯函数判定：
 * 只有 `transient` / `rate-limited` 允许重试；`conflict` 必须换输入（重新比对）而不是重放，
 * 未知错误一律按 `permanent` 处理 —— 宁可让用户看到失败，也不要静默重放到把数据写坏。
 *
 * 退避参数取计划 §6.4：base 1s × 2^n、max 1h、抖动 ±20%、`attempts >= 8 → dead`。
 */
import type { SyncTask } from '../contracts.ts';

/** 失败分类。分类决定「能不能用同一份输入再试一次」。 */
export type SyncFailureClass =
  | 'transient'
  | 'rate-limited'
  | 'auth'
  | 'conflict'
  | 'integrity'
  | 'unsupported'
  | 'permanent';

/** 分类结果。`kind` 保留原始错误码，便于日志定位；`message` 已截断，避免把载荷带进日志。 */
export interface ClassifiedFailure {
  class: SyncFailureClass;
  kind: string;
  message: string;
  retryable: boolean;
  statusCode?: number;
}

/** 计划 §6.4：第 8 次尝试仍失败即判 dead（留在队列里供 UI 重试，不自动删）。 */
export const MAX_ATTEMPTS = 8;

/** 退避基数。 */
export const BASE_BACKOFF_MS = 1_000;

/** 退避上限 1 小时。 */
export const MAX_BACKOFF_MS = 3_600_000;

/** 抖动比例 ±20%。 */
export const BACKOFF_JITTER_RATIO = 0.2;

const TRANSIENT_CODE_HINTS = [
  'econnreset',
  'econnrefused',
  'econnaborted',
  'etimedout',
  'esockettimedout',
  'eai_again',
  'epipe',
  'enetunreach',
  'enetdown',
  'ehostunreach',
  'und_err_socket',
  'und_err_connect_timeout',
  'und_err_headers_timeout',
  'und_err_body_timeout',
  'timeout',
  'timedout',
] as const;

const AUTH_HINTS = ['auth', 'unauthor', 'forbidden', 'credential', 'token-expired', '401', '403'] as const;
const CONFLICT_HINTS = [
  'conflict',
  'precondition',
  'if-match',
  'etag',
  'stale',
  'already-exists',
  'immutable',
  '409',
  '412',
] as const;
const INTEGRITY_HINTS = ['integrity', 'mismatch', 'corrupt', 'checksum', 'bad-hash'] as const;
const UNSUPPORTED_HINTS = ['unsupported', 'not-implemented', 'not-supported', 'capability'] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  return value as Record<string, unknown>;
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function readNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function includesAny(text: string, hints: readonly string[]): boolean {
  return hints.some((hint) => text.includes(hint));
}

function truncate(text: string, limit = 240): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

function makeFailure(
  failureClass: SyncFailureClass,
  kind: string,
  message: string,
  statusCode?: number,
): ClassifiedFailure {
  const retryable = failureClass === 'transient' || failureClass === 'rate-limited';
  const result: ClassifiedFailure = { class: failureClass, kind, message: truncate(message), retryable };
  if (statusCode !== undefined) result.statusCode = statusCode;
  return result;
}

/**
 * 把任意错误收敛成 `ClassifiedFailure`。
 *
 * 判定顺序是刻意的：先用 HTTP 状态码（最可信），再看错误 `kind`/`code` 文本。
 * 任何认不出的错误都落到 `permanent` —— 未知错误重试的期望收益低于「把它记进日志让用户看」。
 */
export function classifyError(error: unknown): ClassifiedFailure {
  const record = asRecord(error);
  const kind = record === null ? '' : (readString(record, 'kind') ?? readString(record, 'code') ?? '');
  const message =
    record === null
      ? (typeof error === 'string' ? error : String(error))
      : (readString(record, 'message') ?? (typeof error === 'string' ? error : 'unknown-error'));
  const status = record === null ? undefined : (readNumber(record, 'status') ?? readNumber(record, 'statusCode'));
  const code = record === null ? '' : (readString(record, 'code') ?? '');
  const kindText = kind.toLowerCase();
  const messageText = message.toLowerCase();

  // 用户主动取消不是瞬时超时，绝不进入重试队列（SYNC-DATA-E4）。
  if (code.toLowerCase() === 'provider-aborted' || kindText === 'provider-aborted') {
    return makeFailure('permanent', 'provider-aborted', message || 'execution cancelled');
  }

  if (status === 401 || status === 403) {
    return makeFailure('auth', kind || `http-${status}`, message || 'invalid credentials or insufficient permission', status);
  }
  if (status === 409 || status === 412) {
    return makeFailure('conflict', kind || `http-${status}`, message || 'remote changed (conditional write failed)', status);
  }
  if (status === 429) {
    return makeFailure('rate-limited', kind || 'http-429', message || 'rate limited', status);
  }
  if (status !== undefined && status >= 500) {
    return makeFailure('transient', kind || `http-${status}`, message || 'remote service temporarily unavailable', status);
  }
  if (includesAny(kindText, INTEGRITY_HINTS) || includesAny(messageText, INTEGRITY_HINTS)) {
    return makeFailure('integrity', kind || 'integrity', message || 'integrity check failed');
  }
  if (includesAny(kindText, UNSUPPORTED_HINTS)) {
    return makeFailure('unsupported', kind || 'unsupported', message || 'channel lacks capability');
  }
  if (includesAny(kindText, CONFLICT_HINTS)) {
    return makeFailure('conflict', kind || 'conflict', message || 'conditional write conflict');
  }
  if (includesAny(kindText, AUTH_HINTS)) {
    return makeFailure('auth', kind || 'auth', message || 'invalid credentials');
  }
  // 先按传输层分类字段判定。`SyncTransportError` 的 kind 是 network / timeout / server，
  // 这些字符串本身不含 ECONNRESET 之类字样，靠下面的 hints 兜不住，会被误判成 permanent
  // （任务永不重试、连 dead 都到不了）。kind 判定优先于文案匹配。
  if (kindText === 'network' || kindText === 'timeout' || kindText === 'server') {
    return makeFailure('transient', kind, message || 'network temporarily unavailable');
  }
  if (includesAny(kindText, TRANSIENT_CODE_HINTS) || includesAny(messageText, TRANSIENT_CODE_HINTS)) {
    return makeFailure('transient', kind || 'transient', message || 'network temporarily unavailable');
  }
  if (status === 404) {
    return makeFailure('permanent', kind || 'http-404', message || 'remote object not found', status);
  }
  return makeFailure('permanent', kind || 'unknown', message || 'unclassified error');
}

/** `SyncTask.error` 的形状；错误文案在进 UI 前还要过 WS-D 的 `redact()`。 */
export function toTaskError(failure: ClassifiedFailure): NonNullable<SyncTask['error']> {
  return { kind: failure.kind, message: failure.message, retryable: failure.retryable };
}

/**
 * 指数退避：`1s × 2^(failedAttempts-1)`，上限 1h，抖动 ±20%。
 *
 * `failedAttempts` 是「累计失败次数」（第一次失败传 1），不是「已重试次数」——
 * 两者差一会让首轮退避变成 2s，和计划写的 base 1s 对不上。
 * `random` 显式注入是为了让测试可复现，生产默认 `Math.random`。
 */
export function backoffDelayMs(failedAttempts: number, random: () => number = Math.random): number {
  const safe = Number.isFinite(failedAttempts) ? Math.max(1, Math.floor(failedAttempts)) : 1;
  const exponent = Math.min(safe - 1, 20);
  const raw = Math.min(BASE_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS);
  const jitter = (random() * 2 - 1) * BACKOFF_JITTER_RATIO;
  return Math.max(0, Math.round(raw * (1 + jitter)));
}

/** 一次失败后的重试裁决。 */
export interface RetryDecision {
  /** 分类是否允许重试（与 dead 分开：dead 是预算用尽，不是错误性质变了）。 */
  retryable: boolean;
  /** 是否已达 `MAX_ATTEMPTS`，必须停在 `dead` 等用户处理。 */
  dead: boolean;
  /** 本次失败后的累计失败次数。 */
  attemptsAfterFailure: number;
  /** 下一次尝试的绝对时间；不可重试或 dead 时为 undefined。 */
  nextAttemptAt?: string;
}

/**
 * 计算重试裁决。
 *
 * `attemptsSoFar` 是本次运行之前已失败的次数（首次运行传 0）。
 * 不可重试的错误不排期 —— 用同一份输入重放只会得到同一个结果。
 */
export function planRetry(
  attemptsSoFar: number,
  failure: ClassifiedFailure,
  nowMs: number,
  random: () => number = Math.random,
): RetryDecision {
  const attemptsAfterFailure = Math.max(0, Math.floor(attemptsSoFar)) + 1;
  if (!failure.retryable) {
    return { retryable: false, dead: false, attemptsAfterFailure };
  }
  if (attemptsAfterFailure >= MAX_ATTEMPTS) {
    return { retryable: true, dead: true, attemptsAfterFailure };
  }
  return {
    retryable: true,
    dead: false,
    attemptsAfterFailure,
    nextAttemptAt: new Date(nowMs + backoffDelayMs(attemptsAfterFailure, random)).toISOString(),
  };
}
