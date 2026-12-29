/**
 * provider 层 HTTP 通道（webdav / s3 / gist / github-rest / rest 共用）。
 *
 * 为什么在这一层重写而不是继续组合 v1 通道：v1 的 webdav/s3/gist 通道把
 * `defaultRequest` 声明为模块私有 const，**没有导出**（见各 transport 文件），
 * 所以 v2 无法直接拿到它们的请求层。能复用的最底层真实网络原语是
 * `src/utils/proxy.ts` 的 `requestOnce()` —— 它支持 `timeoutMs` 与 `AbortSignal`，
 * 正是「有界 + 可取消」需要的两个能力。本文件只做三件 v1 没暴露的事：
 *   1. 统一句柄（`ProviderHttpFn`）+ 统一错误映射（超时/取消 → 传输层错误）；
 *   2. 有界重定向跟随（GitHub raw / gist raw_url 会 302 到 CDN，requestOnce 不跟随）；
 *   3. 大小写不敏感的响应头读取（ETag 在不同实现里大小写不一致）。
 */
import { requestOnce } from '../../../utils/proxy.ts';
import { errorMessage } from '../../../utils/guards.ts';
import {
  DEFAULT_SYNC_TIMEOUT_MS,
  SyncTransportError,
  classifyHttpStatus,
  classifyNetworkErrorText,
  isSyncTransportError,
} from '../../transport.ts';

/** 调用方主动取消（AbortSignal 触发）。与「超时」分开，因为不该自动重试。 */
export const PROVIDER_ABORTED_CODE = 'provider-aborted';

/** base64 文本非法（S-26）：严格校验失败，绝不返回部分解码结果。 */
export const BASE64_INVALID_CODE = 'base64-invalid';

/** 单次请求句柄。 */
export interface ProviderHttpRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: Uint8Array;
  /** 调用方取消通道（冻结契约的 9 个方法没有 signal 参数，故由 provider 实例持有）。 */
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** 单次响应；`url` 是**跟随重定向之后**的最终地址。 */
export interface ProviderHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  url: string;
}

/** provider 层唯一网络句柄类型（测试注入假实现即可脱离网络）。 */
export type ProviderHttpFn = (req: ProviderHttpRequest) => Promise<ProviderHttpResponse>;

/** 重定向跟随上限；超限报协议错误（v1 webdav 同样口径）。 */
const MAX_REDIRECTS = 3;

/** 该状态是否属于 2xx。 */
export function isSuccessStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

/** 是否是可跟随的重定向状态。 */
function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/** 只读安全方法（允许 301/302/303 重定向与跨域跟随；跨域时剥离凭据头）。 */
function isSafeReadMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

/**
 * 跨域重定向时允许原样转发的请求头白名单（S-27）。
 *
 * 只列与认证无关、且对只读请求有意义的头：`Authorization` / `Cookie` /
 * `Proxy-Authorization` 以及调用方自定义的 `X-Auth` / `X-API-Key` 等全部不在白名单内，
 * 一律剔除——黑名单永远漏掉下一个自定义鉴权头。
 */
const CROSS_ORIGIN_FORWARD_HEADERS = new Set([
  'accept',
  'accept-language',
  'accept-encoding',
  'range',
  'if-none-match',
  'if-modified-since',
  'if-range',
  'cache-control',
  'pragma',
]);

/** 跨域重定向：仅保留白名单头，其余（含所有敏感鉴权头）全部删除。 */
function retainOnlyCrossOriginSafeHeaders(headers: Record<string, string>): void {
  for (const key of Object.keys(headers)) {
    if (!CROSS_ORIGIN_FORWARD_HEADERS.has(key.toLowerCase())) {
      delete headers[key];
    }
  }
}

/** 底层单次请求原语签名（便于单测注入，生产固定走 `requestOnce`）。 */
export type ProviderHttpTransport = typeof requestOnce;

/** 大小写不敏感地取响应头（不同服务端 ETag 写法不同）。 */
export function headerValue(
  headers: Record<string, string>,
  name: string,
): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === want) return v;
  }
  return undefined;
}

/** 把 Headers 对象摊平成普通记录（同名多值用 ', ' 连接，Set-Cookie 之类这里不关心）。 */
function flattenHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const existing = out[key];
    out[key] = existing === undefined ? value : `${existing}, ${value}`;
  });
  return out;
}

/** 归一底层异常：取消 / 超时 / 网络各自分类，不把 message 直接抛给上层。 */
function toTransportError(err: unknown, url: string, signal?: AbortSignal): SyncTransportError {
  if (err instanceof SyncTransportError) return err;
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  if (signal?.aborted === true) {
    return new SyncTransportError(`provider request cancelled: ${url}`, {
      kind: 'timeout',
      retryable: false,
      code: PROVIDER_ABORTED_CODE,
      cause: err,
    });
  }
  const classified = classifyNetworkErrorText(text);
  return new SyncTransportError(`provider request failed: ${url} —— ${text}`, {
    kind: classified.kind,
    retryable: classified.retryable,
    cause: err,
  });
}

/**
 * 构造 provider HTTP 函数（BUG-24）：
 *
 * - 只读请求（GET / HEAD）：允许跟随 301/302/303/307/308（最多 `MAX_REDIRECTS` 跳）；
 *   若跨域（origin 变化），只保留白名单头（剔除 `Authorization` / `Cookie` /
 *   `Proxy-Authorization` 及调用方自定义敏感鉴权头），防止令牌泄露到 CDN。
 * - 写/非幂等请求（PUT / POST / PATCH / DELETE / MKCOL 等）：
 *   - 301/302/303：**绝不静默降级成 GET**（降级成 GET 返回 200 会造出「零写入的假成功」），直接报 `write-redirect-refused`；
 *   - 307/308：仅允许**同源**跟随并原样保留 method / body / headers；跨域一律报 `write-redirect-cross-origin`。
 */
export function createProviderHttp(transport: ProviderHttpTransport = requestOnce): ProviderHttpFn {
  return async (req) => {
    let url = req.url;
    const method = req.method.toUpperCase();
    const body = req.body;
    const timeoutMs = req.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    const headers: Record<string, string> = { ...(req.headers ?? {}) };

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let res;
      try {
        res = await transport({
          method,
          url,
          headers,
          body: body === undefined ? undefined : Buffer.from(body),
          timeoutMs,
          signal: req.signal,
        });
      } catch (err) {
        throw toTransportError(err, url, req.signal);
      }

      const flat = flattenHeaders(res.headers);
      const location = headerValue(flat, 'location');
      if (isRedirectStatus(res.status) && location !== undefined) {
        if (hop === MAX_REDIRECTS) {
          throw new SyncTransportError(`provider request exceeded ${MAX_REDIRECTS} redirects: ${req.url}`, {
            kind: 'protocol',
            retryable: false,
            status: res.status,
          });
        }
        const prevOrigin = new URL(url).origin;
        const nextUrl = new URL(location, url);
        const sameOrigin = nextUrl.origin === prevOrigin;

        if (!isSafeReadMethod(method)) {
          if (res.status !== 307 && res.status !== 308) {
            throw new SyncTransportError(
              `refusing ${res.status} redirect on ${method} request (would lose method/body): ${req.url}`,
              {
                kind: 'protocol',
                retryable: false,
                status: res.status,
                code: 'write-redirect-refused',
              },
            );
          }
          if (!sameOrigin) {
            throw new SyncTransportError(
              `refusing cross-origin ${res.status} redirect on ${method} request: ${req.url}`,
              {
                kind: 'protocol',
                retryable: false,
                status: res.status,
                code: 'write-redirect-cross-origin',
              },
            );
          }
        } else if (!sameOrigin) {
          retainOnlyCrossOriginSafeHeaders(headers);
        }

        url = nextUrl.toString();
        continue;
      }

      return {
        status: res.status,
        headers: flat,
        body: new Uint8Array(res.body),
        url,
      };
    }

    // 循环体里必定 return 或 throw，这里只是让类型收窄成立。
    throw new SyncTransportError(`provider request incomplete: ${req.url}`, {
      kind: 'unknown',
      retryable: false,
    });
  };
}

export const defaultProviderHttp: ProviderHttpFn = createProviderHttp(requestOnce);

/** 解析 `Retry-After` 响应头（秒整数或 HTTP 日期），返回非负毫秒数；无效返回 undefined。 */
export function parseRetryAfterMs(headers: Record<string, string>, nowMs = Date.now()): number | undefined {
  const raw = headerValue(headers, 'retry-after')?.trim();
  if (raw === undefined || raw === '') return undefined;
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : undefined;
  }
  const dateMs = Date.parse(raw);
  if (Number.isNaN(dateMs)) return undefined;
  return Math.max(0, dateMs - nowMs);
}

/**
 * 非 2xx 响应 → 传输层错误（分类复用 v1 `classifyHttpStatus`）。
 *
 * BUG-26：显式识别 HTTP 429 与 GitHub 403 限流（`X-RateLimit-Remaining: 0` 或带 `Retry-After`），
 * 归类为可重试 `rate-limited`，避免把限流误判为不可重试鉴权失败而永久杀掉同步任务。
 *
 * 刻意**不带响应体片段**：对象存储的错误体可能回显请求细节，落进日志就等于绕过脱敏。
 */
export function httpFailure(
  providerId: string,
  what: string,
  res: ProviderHttpResponse,
): SyncTransportError {
  const retryAfterMs = parseRetryAfterMs(res.headers);
  const rateLimitRemaining = headerValue(res.headers, 'x-ratelimit-remaining')?.trim();
  const isRateLimited =
    res.status === 429
    || (res.status === 403 && (rateLimitRemaining === '0' || retryAfterMs !== undefined));
  if (isRateLimited) {
    const suffix = retryAfterMs === undefined ? '' : ` (retry-after=${Math.ceil(retryAfterMs / 1000)}s)`;
    return new SyncTransportError(
      `provider ${providerId} ${what} rate-limited: HTTP ${res.status}${suffix}`,
      { kind: 'network', retryable: true, status: res.status, code: 'rate-limited' },
    );
  }
  const classified = classifyHttpStatus(res.status);
  return new SyncTransportError(
    `provider ${providerId} ${what} failed: HTTP ${res.status}`,
    { kind: classified.kind, retryable: classified.retryable, status: res.status },
  );
}

/** 把 Uint8Array 解成 UTF-8 文本（BOM 不处理，调用方按需 trim）。 */
export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/** 把 UTF-8 文本编成字节。 */
export function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** base64 编码（gist 的 content 字段要求 base64，S3/GitHub contents 同样）。 */
export function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/** 标准 base64 形状：长度 4 的倍数，仅 `A-Za-z0-9+/`，pad 只能出现在结尾且最多两个。 */
const BASE64_STANDARD_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * 严格 base64 解码（S-26）。
 *
 * `Buffer.from(text, 'base64')` 默认宽容：忽略空白与非法字符、容忍缺 pad，遇到坏数据会
 * 静默解出部分字节。这里先按标准字母表与 pad 形状校验，失败立即抛结构化协议错误。
 */
export function fromBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0 || !BASE64_STANDARD_PATTERN.test(text)) {
    throw new SyncTransportError('base64 content is not canonical standard base64', {
      kind: 'protocol',
      retryable: false,
      code: BASE64_INVALID_CODE,
    });
  }
  return new Uint8Array(Buffer.from(text, 'base64'));
}

/** 组装 query（值一律 uri 编码；S3 签名要求与 canonical query 同序，故保持插入顺序）。 */
export function buildQuery(params: readonly (readonly [string, string])[]): string {
  if (params.length === 0) return '';
  return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

/** 拼接路径段并逐段 uri 编码（key 里可能含空格与中文）。 */
export function encodeKeyPath(key: string): string {
  return key
    .split('/')
    .filter((seg) => seg !== '')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * 回填 ETag 到条件头时补回引号。
 *
 * 为什么需要：`getVersion()` 对外返回的是**裸值**（比较方便、日志干净），
 * 但 HTTP 的 `If-Match` 语法要求 entity-tag 带引号；`*` 表示任意值，也同样不能加引号。
 */
export function quoteEtag(value: string): string {
  const v = value.trim();
  if (v === '*') return v;
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v;
  return `"${v}"`;
}

/** 对象不存在的统一 notfound 错误（webdav / s3 / gist / github-rest 共用）。 */
export function objectMissing(providerId: string, key: string): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  object not found: ${key}`, {
    kind: 'notfound',
    retryable: false,
  });
}

/** provider 层统一错误描述（附加 SyncTransportError 的 kind）。 */
export function describeProviderError(err: unknown): string {
  if (isSyncTransportError(err)) return `${err.message} (${err.kind})`;
  return errorMessage(err);
}
