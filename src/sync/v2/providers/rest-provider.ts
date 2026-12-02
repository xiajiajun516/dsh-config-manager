/**
 * 通用 REST provider（WS-C）。
 *
 * 用途：给「用户自建/自托管的极简对象 HTTP 端点」接同步，而不必先支持 WebDAV / S3 方言。
 *
 * ## 端点的最小契约（本文件就是这份契约的唯一实现与文档）
 *
 * - `GET  {listUrl}` → `200` + JSON：`{ "objects": [{ "key": "...", "size"?: n, "version"?: "...", "hash"?: "sha256:..." }] }`
 *   或 `{ "keys": ["..."] }`。请求里会带 `?prefix=<逻辑前缀>`（listUrl 已含 `?` 时用 `&`）。
 * - `GET  {baseUrl}/{key}` → 对象字节
 * - `PUT  {baseUrl}/{key}` → 写入；可选 `If-Match` / `If-None-Match`
 * - `DELETE {baseUrl}/{key}` → 删除；可选 `If-Match`
 * - `HEAD {baseUrl}/{key}` → 版本头（缺省 `ETag`，可用 `versionHeader` 改）
 *
 * ## 能力如何声明（不许虚报）
 *
 * - `list` 仅当配置了 `listUrl`（没有列表端点却声明 list，就是假能力）；
 * - `conditional-write` 仅当 `conditionalWrite: true`（端点必须真的实现了 If-Match 语义，
 *   配置项是「我知道我的端点支持」的显式声明，不是我们替它保证）；
 * - `object-version` 恒声明 —— 只要端点回 `ETag` 就成立；不回时 `getVersion` 返回 `undefined`，
 *   上层按「拿不到版本令牌」处理（write-guard 会转降级并如实告警）。
 *
 * ## 与 v1 的关系
 *
 * v1 没有 REST 通道，也没有可复用的对象级客户端；本文件只做到「薄适配」：
 * 请求层复用 `defaultProviderHttp`（`src/utils/proxy.ts` 的 requestOnce，带 AbortSignal 与超时），
 * 错误分类复用 `classifyHttpStatus`，哈希复用 `hashBytes`，不重写协议栈。
 */
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { isSyncTransportError, SyncTransportError } from '../../transport.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import { objectListCorrupt, objectListMissing, providerConflict, unsupportedCapability } from './errors.ts';
import { buildQuery, encodeKeyPath, headerValue, httpFailure, isSuccessStatus } from './http.ts';
import { stripEtagQuotes } from './xml.ts';
import { isDefiniteMissingStatus, listCorrupt, listOk } from './listing.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';

/** REST 端点的对象列表载荷（两种形态都接受）。 */
interface RestListPayload {
  objects?: unknown;
  keys?: unknown;
}

/** 构造选项。 */
export interface RestProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
  /** 对象 URL 前缀（不含尾斜杠亦可；`{baseUrl}/{key}` 拼接） */
  baseUrl: string;
  /** 列表端点；缺省则 list 能力不声明 */
  listUrl?: string;
  /** 端点是否真的实现 If-Match 语义（显式声明，不替端点保证） */
  conditionalWrite?: boolean;
  /** 额外请求头（如自定义认证） */
  headers?: Record<string, string>;
  /** 版本头名（缺省 ETag） */
  versionHeader?: string;
  /** 可选凭据：拿到则作为 Bearer 头 */
  credentials?: { getToken(): Promise<string | undefined> };
  id?: string;
}

/** 通用 REST provider。 */
export class RestProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
  readonly kind: ProviderKind = 'rest';
  private readonly baseUrl: string;
  private readonly listUrl: string | undefined;
  private readonly extraHeaders: Record<string, string>;
  private readonly versionHeader: string;
  private readonly credentials: { getToken(): Promise<string | undefined> } | undefined;
  private token: string | undefined;

  constructor(options: RestProviderOptions) {
    const capabilities: ProviderCapability[] = ['read', 'write', 'delete', 'object-version'];
    const baseUrl = normalizeRestBaseUrl(options.baseUrl);
    if (options.listUrl !== undefined && options.listUrl.trim() !== '') capabilities.push('list');
    if (options.conditionalWrite === true) capabilities.push('conditional-write');

    super(capabilities, { ...options, id: options.id ?? `rest:${baseUrl}` });
    this.baseUrl = baseUrl;
    this.listUrl = options.listUrl === undefined || options.listUrl.trim() === ''
      ? undefined
      : options.listUrl.trim();
    this.extraHeaders = { ...(options.headers ?? {}) };
    this.versionHeader = options.versionHeader ?? 'etag';
    this.credentials = options.credentials;
  }

  /** 建立会话：可选预取 token。 */
  async connect(): Promise<void> {
    if (this.credentials === undefined) return;
    const token = await this.credentials.getToken();
    this.token = token !== undefined && token.trim() !== '' ? token : undefined;
  }

  /**
   * 自检：有列表端点就打列表端点；否则 `HEAD` 集合根。
   * 405 视为「端点可达但 HEAD 不被允许」，不算失败（如实写进 message）。
   */
  async test(): Promise<ProviderProbeResult> {
    const target = this.listUrl ?? this.baseUrl;
    try {
      const res = await this.req(this.listUrl === undefined ? 'HEAD' : 'GET', target, {
        headers: this.headers(),
      });
      if (isSuccessStatus(res.status)) {
        return { ok: true, message: `REST endpoint reachable: ${target}`, capabilities: this.capabilities };
      }
      if (res.status === 405) {
        return {
          ok: true,
          message: `REST endpoint reachable: ${target} (HEAD not allowed; list capability unknown)`,
          capabilities: this.capabilities,
        };
      }
      if (isDefiniteMissingStatus(res.status)) {
        return {
          ok: false,
          message: `REST endpoint not found: ${target}`,
          hint: 'check baseUrl / listUrl, or whether the endpoint needs a path prefix',
          capabilities: this.capabilities,
        };
      }
      return {
        ok: false,
        message: `REST self-check failed: HTTP ${res.status}`,
        capabilities: this.capabilities,
      };
    } catch (err) {
      return {
        ok: false,
        message: `REST self-check failed: ${describeError(err)}`,
        capabilities: this.capabilities,
      };
    }
  }

  /** 三态列表（需要 listUrl；没配就按「不支持」处理，不是返回空数组）。 */
  async listDetailed(prefix: string): Promise<ObjectListOutcome> {
    if (!this.capabilities.has('list') || this.listUrl === undefined) {
      throw unsupportedCapability(this.id, 'list', 'listUrl is not configured');
    }
    const url = this.listUrlWithPrefix(prefix);
    const res = await this.req('GET', url, { headers: this.headers() });
    if (isDefiniteMissingStatus(res.status)) return { kind: 'missing' };
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `list ${prefix}`, res);

    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(res.body));
    } catch (err) {
      return listCorrupt('malformed-json', err instanceof Error ? err.message : String(err));
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return listCorrupt('payload-not-object', 'list response is not a JSON object');
    }

    const payload = parsed as RestListPayload;
    const entries = Array.isArray(payload.objects)
      ? payload.objects
      : Array.isArray(payload.keys)
        ? payload.keys
        : undefined;
    if (entries === undefined) {
      return listCorrupt('objects-missing', 'list response has neither an objects nor a keys array');
    }

    const objects: RemoteObjectRef[] = [];
    for (const raw of entries) {
      const ref = normalizeListEntry(raw);
      if (typeof ref === 'string') return listCorrupt('entry-invalid', ref);
      objects.push(ref);
    }
    return listOk(objects);
  }

  /** 冻结契约入口。 */
  async list(prefix: string): Promise<RemoteObjectRef[]> {
    const outcome = await this.listDetailed(prefix);
    if (outcome.kind === 'ok') return outcome.objects;
    if (outcome.kind === 'missing') throw objectListMissing(this.id, prefix);
    throw objectListCorrupt(this.id, prefix, `${outcome.reason}: ${outcome.detail}`);
  }

  /** 读对象。 */
  async read(ref: RemoteObjectRef): Promise<Uint8Array> {
    const res = await this.req('GET', this.objectUrl(ref.key), { headers: this.headers() });
    if (isDefiniteMissingStatus(res.status)) {
      throw new SyncTransportError(`provider ${this.id}  object not found: ${ref.key}`, {
        kind: 'notfound',
        retryable: false,
      });
    }
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `read ${ref.key}`, res);
    return res.body;
  }

  /** 写对象：条件头只在端点声明支持时才发。 */
  async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    const headers = this.headers();
    if (this.capabilities.has('conditional-write')) {
      if (opts?.ifMatch !== undefined) headers['if-match'] = quoteEtags(opts.ifMatch);
      if (opts?.ifNoneMatch !== undefined) headers['if-none-match'] = opts.ifNoneMatch;
    }
    // 端点不支持条件写时忽略条件头（并发保护交给 write-guard 的降级路径）。
    const res = await this.req('PUT', this.objectUrl(key), { headers, body });
    if (res.status === 412 || res.status === 409 || res.status === 423) {
      throw providerConflict(this.id, key, `conditional write failed (HTTP ${res.status})`);
    }
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `write ${key}`, res);

    const ref: RemoteObjectRef = { key, size: body.byteLength };
    const version = this.versionOf(res.headers);
    if (version !== undefined) ref.version = version;
    return ref;
  }

  /** 删对象：条件删不支持时拒绝（删除不可逆，不收假的 ifMatch）。 */
  async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
    if (opts?.ifMatch !== undefined && !this.capabilities.has('conditional-write')) {
      throw unsupportedCapability(this.id, 'conditional-write', `refusing an unconditional delete: ${key}`);
    }
    const headers = this.headers();
    if (opts?.ifMatch !== undefined) headers['if-match'] = quoteEtags(opts.ifMatch);
    const res = await this.req('DELETE', this.objectUrl(key), { headers });
    if (res.status === 412 || res.status === 409 || res.status === 423) {
      throw providerConflict(this.id, key, `conditional delete failed (HTTP ${res.status})`);
    }
    if (isDefiniteMissingStatus(res.status)) return; // 已不存在：幂等
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `delete ${key}`, res);
  }

  /** 版本：HEAD 的版本头。 */
  async getVersion(key: string): Promise<string | undefined> {
    const res = await this.req('HEAD', this.objectUrl(key), { headers: this.headers() });
    if (isDefiniteMissingStatus(res.status)) return undefined;
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `read version of ${key}`, res);
    const version = this.versionOf(res.headers);
    return version;
  }

  /**
   * 版本令牌归一：去掉 ETag 的 `W/` 与引号。
   *
   * 存下来的是**不带引号**的令牌（与 s3 / webdav 一致），发条件头时由 `quoteEtags()` 重新加引号；
   * 否则同一个版本在「读出来」和「写回去」两个方向会不一致，看起来像每次都变。
   */
  private versionOf(headers: Record<string, string>): string | undefined {
    const raw = headerValue(headers, this.versionHeader);
    if (raw === undefined) return undefined;
    const token = stripEtagQuotes(raw);
    return token === '' ? undefined : token;
  }

  /** 端到端复核（R-02）。 */
  async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
    let bytes: Uint8Array;
    try {
      bytes = await this.read(ref);
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') return 'missing';
      throw err;
    }
    return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
  }

  /** 对象 URL。 */
  private objectUrl(key: string): string {
    return `${this.baseUrl}/${encodeKeyPath(key)}`;
  }

  /** 列表 URL（追加 prefix 查询参数）。 */
  private listUrlWithPrefix(prefix: string): string {
    const base = this.listUrl ?? '';
    if (prefix === '') return base;
    const query = buildQuery([['prefix', prefix]]);
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}${query}`;
  }

  /** 请求头（认证 + 自定义 + JSON 接受）。 */
  private headers(): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/json', ...this.extraHeaders };
    if (this.token !== undefined) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }
}

/** 归一 baseUrl：必须是 http(s)，去掉尾斜杠。 */
function normalizeRestBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SyncTransportError(`invalid REST baseUrl: ${raw}`, {
      kind: 'config',
      retryable: false,
      code: 'rest-base-url-invalid',
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SyncTransportError(`REST baseUrl supports only http/https: ${raw}`, {
      kind: 'config',
      retryable: false,
      code: 'rest-base-url-invalid',
    });
  }
  return trimmed.replace(/\/+$/, '');
}

/** 列表条目归一：字符串 = 错误说明。 */
function normalizeListEntry(raw: unknown): RemoteObjectRef | string {
  if (typeof raw === 'string') {
    return raw === '' ? 'list entry is an empty string' : { key: raw };
  }
  if (typeof raw !== 'object' || raw === null) return 'list entry is neither an object nor a string';
  const entry = raw as Record<string, unknown>;
  const key = entry.key;
  if (typeof key !== 'string' || key === '') return 'list entry has no key';
  const ref: RemoteObjectRef = { key };
  if (typeof entry.size === 'number') ref.size = entry.size;
  if (typeof entry.version === 'string' && entry.version !== '') ref.version = entry.version;
  if (typeof entry.hash === 'string' && entry.hash !== '') ref.hash = entry.hash as ContentHash;
  return ref;
}

/** ETag 归一：'*' 不加引号，其余按强 ETag 处理。 */
function quoteEtags(value: string): string {
  if (value === '*') return value;
  if (value.startsWith('"') || value.startsWith('W/')) return value;
  return `"${value}"`;
}

/** 错误文案归一。 */
function describeError(err: unknown): string {
  if (isSyncTransportError(err)) return `${err.message} (${err.kind})`;
  return err instanceof Error ? err.message : String(err);
}
