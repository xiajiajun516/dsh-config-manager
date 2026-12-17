/**
 * v2 provider 层统一错误面（WS-C）。
 *
 * 为什么单独一层：v1 的 `SyncTransportError` 只按通道分（git / webdav / s3 / gist），
 * 上层要区分「可重试」「认证」「权限」「限流」「损坏」「冲突」时必须解析 message 或
 * 自己拼 status 判断。provider 是对象级语义，错误必须机器可判定（R-03 / R-06 都要用）。
 *
 * 与冻结契约的关系：`src/sync/v2/contracts.ts` §6.2 写「能力集里没有的项必须返回
 * 'unsupported' / 抛 SyncTransportError(kind:'unsupported')」，但 v1 `transport.ts:166`
 * 的 `SyncTransportErrorKind` 联合里没有 `'unsupported'`，两个文件都不归本 WS 改。
 * 因此这里用 **code 承载能力边界**（`provider-unsupported`）+ `kind:'protocol'`，
 * 并由 `isUnsupportedCapability()` 提供稳定判定，语义不丢、类型不破。
 */
import {
  SyncTransportError,
  classifyHttpStatus,
  isSyncTransportError,
} from '../../transport.ts';
import type { ProviderCapability, SyncProvider } from '../contracts.ts';

/** 能力边界（不是故障）：调用方引用了 provider 未声明实现的能力。 */
export const PROVIDER_UNSUPPORTED_CODE = 'provider-unsupported';

/** 对象索引/目录**确认不存在**（不是空）。R-03：缺失不得当空。 */
export const OBJECT_LIST_MISSING_CODE = 'object-list-missing';

/** 对象索引/目录**存在但读不懂**（载荷损坏）。R-03：必须与 missing 分开。 */
export const OBJECT_LIST_CORRUPT_CODE = 'object-list-corrupt';

/** 端到端复核发现内容与预期 hash 不一致（R-02：hash 走密文字节，这里只比字节）。 */
export const INTEGRITY_MISMATCH_CODE = 'integrity-mismatch';

/** 条件写失败：调用方给的 expectedCurrentHash 与远端当前内容不符。 */
export const PROVIDER_CONFLICT_CODE = 'provider-conflict';

/**
 * 对象级内容冲突（两侧都改了、无幽灵祖先字节 / 合并冲突）：
 * 不是远端 CAS 写失败 —— 它表示该对象需要人裁决（已登记 conflict-store），
 * 一笔写都没发生，也不该冒充「条件写冲突」。
 */
export const CONTENT_CONFLICT_CODE = 'content-conflict';

/** 通道没有对象级版本语义，因此无法执行条件删。 */
export const PROVIDER_VERSION_UNAVAILABLE_CODE = 'provider-version-unavailable';

/**
 * provider 层对外统一故障分类。
 *
 * 与 v1 `SyncTransportErrorKind` 的关系是**收窄不是替换**：kind 仍是传输层词汇，
 * `ProviderFailure` 才是协调层要的分流键（重试 / 换凭据 / 让人决策 / 报损坏）。
 */
export type ProviderFailure =
  | 'retryable'
  | 'auth'
  | 'permission'
  | 'rate-limit'
  | 'corrupt'
  | 'conflict'
  | 'unsupported'
  | 'not-found'
  | 'fatal';

/** 构造「能力边界」错误：不重试、带稳定 code，UI 应按中性提示而非失败渲染。 */
export function unsupportedCapability(
  providerId: string,
  capability: ProviderCapability,
  detail = '',
): SyncTransportError {
  const tail = detail === '' ? '' : ` (${detail})`;
  return new SyncTransportError(
    `provider ${providerId} lacks capability ${capability}${tail}`,
    { kind: 'protocol', retryable: false, code: PROVIDER_UNSUPPORTED_CODE },
  );
}

/** 判定是否为「引用了未声明能力」这类错误（区别于真实故障）。 */
export function isUnsupportedCapability(err: unknown): boolean {
  return isSyncTransportError(err) && err.code === PROVIDER_UNSUPPORTED_CODE;
}

/** 对象索引确认不存在。 */
export function objectListMissing(providerId: string, prefix: string): SyncTransportError {
  return new SyncTransportError(
    `provider ${providerId}  object index missing: ${prefix === '' ? '<root>' : prefix}`,
    { kind: 'notfound', retryable: false, code: OBJECT_LIST_MISSING_CODE },
  );
}

/** 对象索引存在但损坏（解析失败 / 载荷不合契约）。 */
export function objectListCorrupt(
  providerId: string,
  prefix: string,
  detail: string,
): SyncTransportError {
  return new SyncTransportError(
    `provider ${providerId}  object index corrupt: ${prefix === '' ? '<root>' : prefix} —— ${detail}`,
    { kind: 'conflict', retryable: false, code: OBJECT_LIST_CORRUPT_CODE },
  );
}

/** 是否为「对象索引不存在」。 */
export function isObjectListMissing(err: unknown): boolean {
  return isSyncTransportError(err) && err.code === OBJECT_LIST_MISSING_CODE;
}

/** 是否为「对象索引损坏」。 */
export function isObjectListCorrupt(err: unknown): boolean {
  return isSyncTransportError(err) && err.code === OBJECT_LIST_CORRUPT_CODE;
}

/** 是否为「条件写 / 条件删冲突」。 */
export function isProviderConflict(err: unknown): boolean {
  return isSyncTransportError(err) && err.code === PROVIDER_CONFLICT_CODE;
}

/** 构造条件写冲突错误。 */
export function providerConflict(
  providerId: string,
  key: string,
  detail: string,
): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  conditional write conflict: ${key} —— ${detail}`, {
    kind: 'conflict',
    retryable: false,
    code: PROVIDER_CONFLICT_CODE,
    status: 412,
  });
}

/** 构造对象级内容冲突错误（需人工裁决；已登记 conflict-store，不是条件写失败）。 */
export function contentConflict(
  providerId: string,
  key: string,
  detail: string,
): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  content conflict: ${key} —— ${detail}`, {
    kind: 'conflict',
    retryable: false,
    code: CONTENT_CONFLICT_CODE,
    status: 412,
  });
}

/** 是否为对象级内容冲突（区别于条件写失败）。 */
export function isContentConflict(err: unknown): boolean {
  return isSyncTransportError(err) && err.code === CONTENT_CONFLICT_CODE;
}

/** 构造「通道无对象级版本，条件操作无法执行」错误。 */
export function versionUnavailable(providerId: string, key: string): SyncTransportError {
  return new SyncTransportError(
    `provider ${providerId} no object-level version: cannot run a conditional operation on ${key}`,
    { kind: 'protocol', retryable: false, code: PROVIDER_VERSION_UNAVAILABLE_CODE },
  );
}

/** 构造端到端复核失败。 */
export function integrityMismatch(
  providerId: string,
  key: string,
  expected: string,
  actual: string,
): SyncTransportError {
  return new SyncTransportError(
    `provider ${providerId} end-to-end verify mismatch: ${key} expected ${expected} actual ${actual}`,
    { kind: 'conflict', retryable: false, code: INTEGRITY_MISMATCH_CODE },
  );
}

/**
 * 把任意错误归一到 `ProviderFailure`。
 *
 * 顺序很重要：先看稳定 code（能力边界 / 三态 / 冲突都是我们自己造的，最精确），
 * 再看 HTTP status，最后才退回 kind。反过来会让 403 被 kind 吞成 auth。
 */
export function classifyProviderFailure(err: unknown): ProviderFailure {
  if (!isSyncTransportError(err)) return 'fatal';

  if (err.code === PROVIDER_UNSUPPORTED_CODE) return 'unsupported';
  if (err.code === OBJECT_LIST_CORRUPT_CODE) return 'corrupt';
  if (err.code === OBJECT_LIST_MISSING_CODE) return 'not-found';
  if (err.code === PROVIDER_CONFLICT_CODE) return 'conflict';
  if (err.code === CONTENT_CONFLICT_CODE) return 'conflict';
  if (err.code === INTEGRITY_MISMATCH_CODE) return 'conflict';
  if (err.code === PROVIDER_VERSION_UNAVAILABLE_CODE) return 'unsupported';

  const status = err.status;
  if (status !== undefined) {
    // 403 在对象存储里既可能是「凭据无权」也可能是「策略拒绝」——都归 permission，
    // 与 401（凭据本身不被接受）分开，因为前者换凭据无用、后者换凭据有用。
    if (status === 403) return 'permission';
    if (status === 429) return 'rate-limit';
    if (status === 409 || status === 412 || status === 423) return 'conflict';
    if (status === 404) return 'not-found';
    const classified = classifyHttpStatus(status);
    if (classified.kind === 'auth') return 'auth';
    if (classified.kind === 'notfound') return 'not-found';
    if (classified.kind === 'conflict') return 'conflict';
    if (classified.retryable) return 'retryable';
    return 'fatal';
  }

  switch (err.kind) {
    case 'network':
    case 'timeout':
    case 'server':
      return 'retryable';
    case 'auth':
      return 'auth';
    case 'notfound':
      return 'not-found';
    case 'conflict':
      return 'conflict';
    case 'protocol':
      return 'corrupt';
    case 'config':
      return 'fatal';
    default:
      return 'fatal';
  }
}

/** 该故障是否值得重试（协调层唯一判据，避免各处自己判断 status）。 */
export function isRetryableProviderFailure(err: unknown): boolean {
  return classifyProviderFailure(err) === 'retryable';
}

/**
 * 能力断言：方法开头调用，禁用声明之外的能力。
 *
 * 这是「能力诚实性」的执行点 —— 声明与实现不一致时，宁可抛能力边界错误，
 * 也不许静默成功（§6.2 硬规则末尾）。
 */
export function assertCapability(
  provider: Pick<SyncProvider, 'id' | 'capabilities'>,
  capability: ProviderCapability,
): void {
  if (!provider.capabilities.has(capability)) {
    throw unsupportedCapability(provider.id, capability);
  }
}
