/**
 * WebDAV provider（WS-C）。
 *
 * 与 v1 的关系：`src/sync/webdav-transport.ts` 是**快照级**（list/upload/download/delete 一次
 * 搬整包），没有对象级语义，也没有条件写 / 版本读取；本文件因此按对象级协议重写，
 * 但复用了 v1 的三样东西：统一错误类与 HTTP 状态分类（`transport.ts`）、底层请求原语
 * （`utils/proxy.ts` 的 `requestOnce`，v1 通道的 `defaultRequest` 未导出）、以及「缺省
 * 120s 超时」口径。
 *
 * 能力口径（必须与实现一一对应）：
 *  - list / read / write / delete：PROPFIND / GET / PUT / DELETE；
 *  - conditional-write：`If-Match` / `If-None-Match: *`（RFC 4918 + RFC 7232，WebDAV 服务端普遍支持）；
 *  - object-version：`getetag`（PROPFIND 拿）+ HEAD 的 `ETag`；
 *  - **不声明** encryption / atomic-batch / range-read / resumable（本文件没有对应实现，虚报即假成功）。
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
import { SyncTransportError, isSyncTransportError } from '../../transport.ts';
import { BaseHttpProvider } from './base-http-provider.ts';
import type { BaseHttpProviderOptions } from './base-http-provider.ts';
import {
  objectListCorrupt,
  objectListMissing,
  providerConflict,
  unsupportedCapability,
} from './errors.ts';
import {
  encodeKeyPath,
  encodeText,
  headerValue,
  httpFailure,
  isSuccessStatus,
  quoteEtag,
} from './http.ts';
import { listOk, isDefiniteMissingStatus } from './listing.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
import { parseDavResponses, stripEtagQuotes } from './xml.ts';

/** 凭据读取口（v1 口径：只回读密码值，不回写、不落盘）。 */
export interface WebDavCredentials {
  getPassword(): Promise<string | undefined>;
}

/** 构造选项。 */
export interface WebDavProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
  /** 基地址（同步根集合），例如 https://dav.example.com/dsh/ */
  baseUrl: string;
  /** Basic 认证用户名 */
  username?: string;
  /** Basic 认证密码来源 */
  credentials?: WebDavCredentials;
  /** 实例标识缺省值：webdav:<baseUrl> */
  id?: string;
}

const CAPABILITIES: readonly ProviderCapability[] = [
  'list',
  'read',
  'write',
  'delete',
  'conditional-write',
  'object-version',
];

/** PROPFIND 请求体：只要目录标记、大小与 ETag，避免服务端返回无关属性。 */
const PROPFIND_BODY = encodeText(
  '<?xml version="1.0" encoding="utf-8"?>'
    + '<d:propfind xmlns:d="DAV:"><d:prop>'
    + '<d:resourcetype/><d:getcontentlength/><d:getetag/>'
    + '</d:prop></d:propfind>',
);

/** WebDAV provider。 */
export class WebDavProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
  readonly kind: ProviderKind = 'webdav';
  private readonly baseUrl: string;
  private readonly username: string | undefined;
  private readonly credentials: WebDavCredentials | undefined;
  private password: string | undefined;

  constructor(options: WebDavProviderOptions) {
    super(CAPABILITIES, { ...options, id: options.id ?? `webdav:${options.baseUrl}` });
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.username = options.username;
    this.credentials = options.credentials;
  }

  /**
   * 建立会话：校验基地址、预取凭据。
   *
   * 不做网络往返 —— 连通性由 `test()` 负责；`connect()` 只保证后续每个请求都带得上认证头。
   * 这是刻意的：v1 在 connect 里做 MKCOL 建根，一旦基地址填错就变成「连不上且没提示」。
   */
  async connect(): Promise<void> {
    if (this.username !== undefined && this.credentials !== undefined) {
      const value = await this.credentials.getPassword();
      if (value === undefined || value === '') {
        throw unsupportedCapability(this.id, 'read', 'Basic auth has no password; this channel has no credential');
      }
      this.password = value;
    }
  }

  /** 连通性自检：PROPFIND Depth:0 打根集合。 */
  async test(): Promise<ProviderProbeResult> {
    try {
      const res = await this.req('PROPFIND', this.baseUrl, {
        headers: { ...this.authHeaders(), Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' },
        body: PROPFIND_BODY,
      });
      if (res.status === 207 || isSuccessStatus(res.status)) {
        return { ok: true, message: `WebDAV usable: ${this.baseUrl}`, capabilities: this.capabilities };
      }
      if (res.status === 401) {
        return {
          ok: false,
          message: 'WebDAV auth failed (401)',
          hint: 'check the username and password/app password',
          capabilities: this.capabilities,
        };
      }
      if (res.status === 403) {
        return {
          ok: false,
          message: 'WebDAV cannot access the collection (403)',
          hint: 'check that the account can read and write the sync root',
          capabilities: this.capabilities,
        };
      }
      return {
        ok: false,
        message: `WebDAV self-check failed: HTTP ${res.status}`,
        capabilities: this.capabilities,
      };
    } catch (err) {
      return {
        ok: false,
        message: `WebDAV self-check failed: ${describeError(err)}`,
        capabilities: this.capabilities,
      };
    }
  }

  /**
   * 三态列表：missing 只在根集合 404/410 时给出；解析不出结构必须报 corrupt。
   *
   * P0-05：WebDAV `Depth: 1` 只返回直接子项；Sync v2 对象普遍位于子目录
   * （如 `config/settings.json`、`skills/...`），因此对子集合按广度优先递归 PROPFIND，
   * 带目录数/深度上限与 visited 去重防环。
   */
  async listDetailed(prefix: string): Promise<ObjectListOutcome> {
    const MAX_COLLECTIONS = 256;
    const MAX_DEPTH = 16;
    const rootUrl = this.collectionUrl(prefix);
    const queue: Array<{ url: string; depth: number; isRoot: boolean }> = [
      { url: rootUrl, depth: 0, isRoot: true },
    ];
    const visited = new Set<string>([pathOfUrl(rootUrl)]);
    const objects: RemoteObjectRef[] = [];

    while (queue.length > 0) {
      if (visited.size > MAX_COLLECTIONS) {
        return {
          kind: 'corrupt',
          reason: 'too-many-collections',
          detail: `PROPFIND exceeded ${MAX_COLLECTIONS} collections`,
        };
      }
      const current = queue.shift()!;
      const res = await this.req('PROPFIND', current.url, {
        headers: {
          ...this.authHeaders(),
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: PROPFIND_BODY,
      });

      if (isDefiniteMissingStatus(res.status)) {
        if (current.isRoot) return { kind: 'missing' };
        continue;
      }
      if (res.status !== 207 && !isSuccessStatus(res.status)) {
        throw httpFailure(this.id, `list ${prefix === '' ? '<root>' : prefix}`, res);
      }

      const text = new TextDecoder('utf-8').decode(res.body);
      const entries = parseDavResponses(text);
      if (entries === undefined) {
        return {
          kind: 'corrupt',
          reason: 'malformed-multistatus',
          detail: `PROPFIND response has no parsable <response> (HTTP ${res.status})`,
        };
      }

      const selfPath = pathOfUrl(current.url);
      for (const entry of entries) {
        const hrefUrl = this.resolveHref(entry.href);
        const entryPath = hrefUrl.pathname;
        // 同目录自身（有些服务端把集合也标成非 collection）不应出现在结果里。
        if (entryPath === selfPath || `${entryPath}/` === selfPath) continue;
        const key = this.keyOfHref(entry.href);
        if (key === undefined) continue;
        if (entry.isCollection) {
          if (current.depth >= MAX_DEPTH) {
            // BUG-26：超过递归深度上限属于不完整列举，绝不静默丢弃子树后返回 listOk。
            return {
              kind: 'corrupt',
              reason: 'depth-exceeded',
              detail: `WebDAV directory depth exceeded ${MAX_DEPTH} at ${key}`,
            };
          }
          const childUrl = this.collectionUrl(key);
          const childPath = pathOfUrl(childUrl);
          if (!visited.has(childPath)) {
            visited.add(childPath);
            queue.push({ url: childUrl, depth: current.depth + 1, isRoot: false });
          }
          continue;
        }
        const ref: RemoteObjectRef = { key };
        if (entry.contentLength !== undefined) ref.size = entry.contentLength;
        if (entry.etag !== undefined && entry.etag !== '') ref.version = entry.etag;
        objects.push(ref);
      }
    }
    objects.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return listOk(objects);
  }

  /** 冻结契约入口：missing / corrupt 都抛错，绝不返回 []。 */
  async list(prefix: string): Promise<RemoteObjectRef[]> {
    const outcome = await this.listDetailed(prefix);
    if (outcome.kind === 'ok') return outcome.objects;
    if (outcome.kind === 'missing') throw objectListMissing(this.id, prefix);
    throw objectListCorrupt(this.id, prefix, `${outcome.reason}: ${outcome.detail}`);
  }

  /** 读对象；不存在归 notfound（冻结契约没有三态 read，故用错误类型承载）。 */
  async read(ref: RemoteObjectRef): Promise<Uint8Array> {
    const res = await this.req('GET', this.objectUrl(ref.key), {
      headers: this.authHeaders(),
    });
    if (isDefiniteMissingStatus(res.status)) {
      throw objectMissing(this.id, ref.key);
    }
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `read ${ref.key}`, res);
    return res.body;
  }

  /**
   * 写对象。
   *
   * 父集合不存在时先 MKCOL（WebDAV 的硬要求；v1 在 upload 里同样先建目录）。
   * `ifMatch` → `If-Match`；`ifNoneMatch` → `If-None-Match`（`'*'` = 必须不存在）。
   */
  async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    await this.ensureParentCollections(key);
    const headers: Record<string, string> = {
      ...this.authHeaders(),
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.byteLength),
    };
    if (opts?.ifMatch !== undefined) headers['If-Match'] = quoteEtag(opts.ifMatch);
    if (opts?.ifNoneMatch !== undefined) headers['If-None-Match'] = quoteEtag(opts.ifNoneMatch);

    const res = await this.req('PUT', this.objectUrl(key), { headers, body });
    if (res.status === 412) {
      throw providerConflict(this.id, key, 'If-Match / If-None-Match assertion failed; the remote changed');
    }
    if (res.status === 409 || res.status === 423) {
      throw providerConflict(this.id, key, `server rejected the write (HTTP ${res.status})`);
    }
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `write ${key}`, res);

    const ref: RemoteObjectRef = { key, size: body.byteLength };
    const etag = headerValue(res.headers, 'etag');
    if (etag !== undefined && etag !== '') ref.version = stripEtagQuotes(etag);
    return ref;
  }

  /** 删对象；404 视为已删（幂等）。带 `ifMatch` 时用 `If-Match` 真做条件删。 */
  async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
    const headers: Record<string, string> = { ...this.authHeaders() };
    if (opts?.ifMatch !== undefined) headers['If-Match'] = quoteEtag(opts.ifMatch);
    const res = await this.req('DELETE', this.objectUrl(key), { headers });
    if (res.status === 412) {
      throw providerConflict(this.id, key, 'If-Match assertion failed; the remote changed');
    }
    if (res.status === 207) {
      // BUG-26：WebDAV DELETE 返回 207 Multi-Status 表示部分失败（如资源被锁或权限拒绝），绝不视为删除成功。
      throw providerConflict(this.id, key, 'WebDAV DELETE returned 207 Multi-Status (partial failure)');
    }
    if (isDefiniteMissingStatus(res.status)) return;
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `delete ${key}`, res);
  }

  /** 版本 = ETag（裸值）。404 / 无 ETag 一律 undefined（「不知道」，不编造）。 */
  async getVersion(key: string): Promise<string | undefined> {
    const res = await this.req('HEAD', this.objectUrl(key), { headers: this.authHeaders() });
    if (isDefiniteMissingStatus(res.status)) return undefined;
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `read version of ${key}`, res);
    const etag = headerValue(res.headers, 'etag');
    if (etag === undefined) return undefined;
    const bare = stripEtagQuotes(etag);
    return bare === '' ? undefined : bare;
  }

  /**
   * 端到端复核（R-02）：hash 对**存储字节**算，不看内容语义 ⇒ 加密对象同样成立。
   * 通道没有 read 能力时如实返回 'unsupported'，不猜。
   */
  async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
    if (!this.capabilities.has('read')) return 'unsupported';
    let bytes: Uint8Array;
    try {
      bytes = await this.read(ref);
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') return 'missing';
      throw err;
    }
    return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
  }

  /** Basic 认证头（用户名缺省则不认证，交给服务端判 401）。 */
  private authHeaders(): Record<string, string> {
    if (this.username === undefined || this.password === undefined) return {};
    const raw = `${this.username}:${this.password}`;
    return { Authorization: `Basic ${Buffer.from(raw, 'utf8').toString('base64')}` };
  }

  /** 对象 URL。 */
  private objectUrl(key: string): string {
    assertSafeWebDavKey(this.id, key);
    const path = encodeKeyPath(key);
    const url = path === '' ? this.baseUrl : `${this.baseUrl}${path}`;
    return this.assertUnderBase(url, 'object URL');
  }

  /** 集合 URL（始终带尾斜杠，否则部分服务端 301）。 */
  private collectionUrl(prefix: string): string {
    assertSafeWebDavKey(this.id, prefix);
    const path = encodeKeyPath(prefix);
    if (path === '') return this.baseUrl;
    return this.assertUnderBase(`${this.baseUrl}${path}/`, 'collection URL');
  }

  /** 逐级 MKCOL（已存在时服务端回 405/301，忽略）。 */
  private async ensureParentCollections(key: string): Promise<void> {
    const segments = key.split('/').filter((s) => s !== '');
    if (segments.length <= 1) return;
    let prefix = '';
    for (const segment of segments.slice(0, -1)) {
      prefix = prefix === '' ? segment : `${prefix}/${segment}`;
      const res = await this.req('MKCOL', this.collectionUrl(prefix), {
        headers: this.authHeaders(),
      });
      if (isSuccessStatus(res.status)) continue;
      // 405 = 已存在；301/302 = 已存在且服务端要求尾斜杠；409 = 父级刚被别人建好。
      if (res.status === 405 || res.status === 301 || res.status === 302 || res.status === 409) continue;
      throw httpFailure(this.id, `create collection ${prefix}`, res);
    }
  }

  /**
   * 解析 href：只允许 http(s) 且与基地址同源（同源绝对 URL 兼容；跨域 / `file:` 拒绝）。
   *
   * S-21：旧实现只看 `pathname`，于是 `https://evil.example/dsh/a` 这种跨域绝对
   * href 会被当成基地址下的对象。
   */
  private resolveHref(href: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(href, this.baseUrl);
    } catch {
      throw objectListCorrupt(this.id, this.baseUrl, `href is not a valid URL: ${href}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw objectListCorrupt(this.id, this.baseUrl, `href uses unsupported scheme: ${parsed.protocol}`);
    }
    if (parsed.origin !== new URL(this.baseUrl).origin) {
      throw objectListCorrupt(this.id, this.baseUrl, `href points outside this provider origin: ${parsed.origin}`);
    }
    return parsed;
  }

  /** href → 逻辑 key：必须位于基地址之下，且解码后的每一段都是安全路径段。 */
  private keyOfHref(href: string): string | undefined {
    const parsed = this.resolveHref(href);
    const basePath = new URL(this.baseUrl).pathname;
    if (!parsed.pathname.startsWith(basePath)) {
      throw objectListCorrupt(
        this.id,
        this.baseUrl,
        `href escapes the base collection path: ${href}`,
      );
    }
    const rest = parsed.pathname.slice(basePath.length);
    if (rest === '') return undefined;
    const decoded: string[] = [];
    for (const segment of rest.split('/').filter((seg) => seg !== '')) {
      let value: string;
      try {
        value = decodeURIComponent(segment);
      } catch {
        // 百分号编码坏掉：交给上层当 corrupt 处理更安全，这里返回 undefined 会静默丢对象。
        throw objectListCorrupt(this.id, this.baseUrl, `href percent-encoding cannot be decoded: ${href}`);
      }
      // 解码后的 `.`/`..`/含分隔符/控制字符段可拼出逃出基地址的请求 URL，直接拒绝。
      if (!isSafeDecodedSegment(value)) {
        throw objectListCorrupt(this.id, this.baseUrl, `href contains an unsafe path segment: ${href}`);
      }
      decoded.push(value);
    }
    if (decoded.length === 0) return undefined;
    const key = decoded.join('/');
    // 最终 URL 前缀检查：按 key 重新编码后的对象 URL 必须仍在基地址下。
    if (!isUrlUnderBase(this.baseUrl, `${this.baseUrl}${encodeKeyPath(key)}`)) {
      throw objectListCorrupt(this.id, this.baseUrl, `href resolves outside the base collection: ${href}`);
    }
    return key;
  }

  /** 最终请求 URL 前缀检查：origin 相同且 pathname 在基地址路径之下。 */
  private assertUnderBase(url: string, what: string): string {
    if (!isUrlUnderBase(this.baseUrl, url)) {
      throw webdavPathRejected(this.id, `${what} escapes the configured base URL`);
    }
    return url;
  }
}

/** 已构造的 provider URL → 仅路径（去 query / fragment）。 */
function pathOfUrl(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/** 解码后的逻辑路径段是否安全：不得为 `.`/`..`、不得含路径分隔符或 NUL。 */
function isSafeDecodedSegment(segment: string): boolean {
  if (segment === '' || segment === '.' || segment === '..') return false;
  if (segment.includes('/') || segment.includes('\\') || segment.includes('\u0000')) return false;
  return true;
}

/** 逻辑 key 的每段都必须是安全路径段（空段沿用旧行为折叠）。 */
function assertSafeWebDavKey(providerId: string, key: string): void {
  for (const segment of key.split('/')) {
    if (segment === '') continue;
    if (!isSafeDecodedSegment(segment)) {
      throw webdavPathRejected(providerId, 'key contains an unsafe path segment');
    }
  }
}

/** 最终 URL 是否仍位于基地址（同源且 pathname 前缀匹配）。 */
function isUrlUnderBase(baseUrl: string, url: string): boolean {
  const base = new URL(baseUrl);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.origin === base.origin && parsed.pathname.startsWith(base.pathname);
}

/** WebDAV 路径逃逸（S-21）：结构化协议错误，拒绝前不得发出任何请求。 */
function webdavPathRejected(providerId: string, detail: string): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  WebDAV path rejected: ${detail}`, {
    kind: 'protocol',
    retryable: false,
    code: 'webdav-path-rejected',
  });
}

/** 基地址归一：必须 http(s)、必须以 '/' 结尾、去掉 query/fragment。 */
function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') {
    throw new Error('WebDAV base URL must not be empty');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`WebDAV base URL must be http(s): ${raw}`);
  }
  const path = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
  return `${parsed.origin}${path}`;
}

/** 对象不存在（复用 notfound 分类，不新造 kind）。 */
function objectMissing(providerId: string, key: string): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  object not found: ${key}`, {
    kind: 'notfound',
    retryable: false,
  });
}

/** 错误文案归一（不吞 cause 类型）。 */
function describeError(err: unknown): string {
  if (isSyncTransportError(err)) return `${err.message} (${err.kind})`;
  return err instanceof Error ? err.message : String(err);
}
