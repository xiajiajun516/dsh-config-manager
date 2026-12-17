/**
 * Gist provider（WS-C）。
 *
 * 与 v1 的关系：`src/sync/gist/gist-transport.ts` 是**快照级**（索引 + 快照文件，扁平文件名），
 * 没有对象级版本、没有条件写；其协议细节（`Authorization: Bearer`、`truncated` 回落
 * `raw_url`、raw 请求**不带** token、重定向上限）在本文件按同一口径复刻 —— 因为那些
 * 口径已经写在 v1 的注释与测试里（`gist-transport.test.ts` 覆盖截断与跨源跳转）。
 *
 * 能力口径（R-06）：
 *  - 只有 list / read / write / delete；
 *  - **不声明** conditional-write（PATCH 是整文件替换，没有 ETag CAS）；
 *  - **不声明** object-version（gist 的 `updated_at` 是整个 gist 的，不是对象级版本，
 *    拿它当对象版本会在多文件并发时误判）；
 *  - 因此所有写都会经 `write-guard.ts` 的「单写者 + 版本复核」降级路径。
 *
 * 文件名映射：gist 文件名是**扁平**的（不能带目录分隔符），而 v2 的对象 key 是路径形态。
 * 因此 `key → 文件名` 用 `encodeURIComponent(key)`（`/` → `%2F`，可逆、无歧义），
 * 前缀取 `<filePrefix>-`，与 v1 的 `dsh-sync-*.json` 平级但互不覆盖。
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
import { objectListCorrupt, objectListMissing, unsupportedCapability } from './errors.ts';
import {
  BASE64_INVALID_CODE,
  decodeText,
  encodeText,
  fromBase64,
  httpFailure,
  isSuccessStatus,
  toBase64,
} from './http.ts';
import { isDefiniteMissingStatus, listOk } from './listing.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';

/** GitHub 默认 API 基地址（与 v1 `GIST_DEFAULT_API_BASE_URL` 同值）。 */
export const GIST_DEFAULT_API_BASE_URL = 'https://api.github.com';

/** v2 对象默认文件名前缀；与 v1 的 `dsh-sync` 区分，避免在同一个 gist 里互相覆盖。 */
export const GIST_DEFAULT_FILE_PREFIX = 'dsh-sync-v2';

/** 读取 GitHub token（v1 口径：只从凭据槽读，不落盘）。 */
export interface GistCredentials {
  getToken(): Promise<string>;
}

/** 构造选项。 */
export interface GistProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
  /** gist id（必须已存在；本 provider 不代创建，避免隐式写远端） */
  gistId: string;
  credentials: GistCredentials;
  apiBaseUrl?: string;
  /** 文件名前缀（缺省 dsh-sync-v2） */
  filePrefix?: string;
  id?: string;
}

const CAPABILITIES: readonly ProviderCapability[] = ['list', 'read', 'write', 'delete'];

/** gist id 形状（与 v1 `GIST_ID_RE` 同口径）。 */
const GIST_ID_RE = /^[0-9a-f]{5,64}$/i;

/** 单个 gist 文件条目（只取本文件用到的字段）。 */
interface GistFileEntry {
  filename?: string;
  content?: string;
  truncated?: boolean;
  raw_url?: string;
  size?: number;
}

/** Gist provider。 */
export class GistProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
  readonly kind: ProviderKind = 'gist';
  private readonly gistId: string;
  private readonly credentials: GistCredentials;
  private readonly apiBaseUrl: string;
  private readonly filePrefix: string;
  private token: string | undefined;

  constructor(options: GistProviderOptions) {
    super(CAPABILITIES, { ...options, id: options.id ?? `gist:${options.gistId}` });
    const gistId = options.gistId.trim();
    if (!GIST_ID_RE.test(gistId)) {
      throw new SyncTransportError(`invalid gist id: ${gistId}`, {
        kind: 'config',
        retryable: false,
        code: 'gist-id-invalid',
      });
    }
    this.gistId = gistId;
    this.credentials = options.credentials;
    this.apiBaseUrl = (options.apiBaseUrl ?? GIST_DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '');
    this.filePrefix = (options.filePrefix ?? GIST_DEFAULT_FILE_PREFIX)
      .trim()
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    if (this.filePrefix === '') {
      throw new SyncTransportError('gist file name prefix must not be empty', {
        kind: 'config',
        retryable: false,
        code: 'gist-prefix-invalid',
      });
    }
  }

  /** 建立会话：预取 token。 */
  async connect(): Promise<void> {
    const token = await this.credentials.getToken();
    if (token.trim() === '') {
      throw new SyncTransportError('gist credential missing: token is empty', {
        kind: 'auth',
        retryable: false,
      });
    }
    this.token = token;
  }

  /** 自检：GET gist 元数据（同时验证 token 有效与 gist 可见）。 */
  async test(): Promise<ProviderProbeResult> {
    try {
      const res = await this.req('GET', this.gistUrl(), { headers: this.authHeaders() });
      if (isSuccessStatus(res.status)) {
        return { ok: true, message: `Gist reachable: ${this.gistId}`, capabilities: this.capabilities };
      }
      if (res.status === 401) {
        return {
          ok: false,
          message: 'Gist auth failed (401)',
          hint: 'check that the GitHub token is valid and not expired',
          capabilities: this.capabilities,
        };
      }
      if (isDefiniteMissingStatus(res.status)) {
        return {
          ok: false,
          message: `Gist not found: ${this.gistId}`,
          hint: 'check the gist id and that the token can see this gist',
          capabilities: this.capabilities,
        };
      }
      return {
        ok: false,
        message: `Gist self-check failed: HTTP ${res.status}`,
        capabilities: this.capabilities,
      };
    } catch (err) {
      return {
        ok: false,
        message: `Gist self-check failed: ${describeError(err)}`,
        capabilities: this.capabilities,
      };
    }
  }

  /** 三态列表：gist 404 = missing；JSON 解不出 / files 不是对象 = corrupt。 */
  async listDetailed(prefix: string): Promise<ObjectListOutcome> {
    const res = await this.req('GET', this.gistUrl(), { headers: this.authHeaders() });
    if (isDefiniteMissingStatus(res.status)) return { kind: 'missing' };
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, 'read gist metadata', res);

    const parsed = parseGistPayload(decodeText(res.body));
    if (!parsed.ok) return { kind: 'corrupt', reason: parsed.reason, detail: parsed.detail };

    const objects: RemoteObjectRef[] = [];
    for (const [fileName, entry] of Object.entries(parsed.files)) {
      const key = this.toLogicalKey(fileName);
      if (key === undefined) continue;
      if (prefix !== '' && !key.startsWith(prefix)) continue;
      // 刻意不填 size：gist 的 size 是 **base64 文本** 的字节数，不是对象字节数，
      // 填进来会让上层把它当真实大小（假数据）。要准确大小得解码，代价不值。
      // 也刻意不填 version：gist 没有对象级版本（见类注释）。
      void entry;
      objects.push({ key });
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

  /** 读对象：优先用载荷里的 base64 文本；被截断则回落 raw_url（raw 不带 token）。 */
  async read(ref: RemoteObjectRef): Promise<Uint8Array> {
    const payload = await this.loadPayload();
    if (payload.kind === 'missing') throw objectMissing(this.id, ref.key);
    if (payload.kind === 'corrupt') {
      throw objectListCorrupt(this.id, ref.key, `${payload.reason}: ${payload.detail}`);
    }
    const fileName = this.toFileName(ref.key);
    const entry = payload.files[fileName];
    if (entry === undefined) throw objectMissing(this.id, ref.key);
    const text = await this.readFileText(entry, fileName);
    try {
      return fromBase64(text);
    } catch (err) {
      throw new SyncTransportError(`gist file content is not valid base64: ${fileName}`, {
        kind: 'protocol',
        retryable: false,
        code: BASE64_INVALID_CODE,
        cause: err,
      });
    }
  }

  /**
   * 写对象（整文件替换）。
   *
   * `opts` 在无 `conditional-write` 能力时按 §6.2 **忽略**（不是假装执行）：
   * 真正的并发保护由 `write-guard.ts` 的降级路径（写前核对 + 写后复核）承担。
   */
  async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    void opts;
    const fileName = this.toFileName(key);
    const res = await this.req('PATCH', this.gistUrl(), {
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: encodeText(
        JSON.stringify({ files: { [fileName]: { content: toBase64(body) } } }),
      ),
    });
    if (isDefiniteMissingStatus(res.status)) {
      throw new SyncTransportError(`gist not found, cannot write: ${this.gistId}`, {
        kind: 'notfound',
        retryable: false,
        status: res.status,
      });
    }
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `write ${key}`, res);
    return { key, size: body.byteLength };
  }

  /**
   * 删对象（PATCH 里把该文件置 null）。
   *
   * 调用方带 `ifMatch` 时报能力边界：gist 没有对象级版本，静默忽略就等于
   * 「无条件删除」——删除不可逆，不做这种假成功（见报告里的取舍说明）。
   */
  async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
    if (opts?.ifMatch !== undefined) {
      throw unsupportedCapability(this.id, 'conditional-write', 'gist delete cannot express a version precondition');
    }
    const fileName = this.toFileName(key);
    const res = await this.req('PATCH', this.gistUrl(), {
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: encodeText(JSON.stringify({ files: { [fileName]: null } })),
    });
    if (isDefiniteMissingStatus(res.status)) return;
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `delete ${key}`, res);
  }

  /** 无对象级版本：如实返回 undefined（不拿 gist 的 updated_at 冒充）。 */
  async getVersion(key: string): Promise<string | undefined> {
    void key;
    return undefined;
  }

  /** 端到端复核（R-02）：hash 对存储字节算。 */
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

  /** gist 元数据 URL。 */
  private gistUrl(): string {
    return `${this.apiBaseUrl}/gists/${this.gistId}`;
  }

  /** 认证头（Bearer，与 v1 同口径）。 */
  private authHeaders(): Record<string, string> {
    if (this.token === undefined) return {};
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  /** 载入 gist 载荷（列表与读取共用一次往返）。 */
  private async loadPayload(): Promise<
    | { kind: 'ok'; files: Record<string, GistFileEntry> }
    | { kind: 'missing' }
    | { kind: 'corrupt'; reason: string; detail: string }
  > {
    const res = await this.req('GET', this.gistUrl(), { headers: this.authHeaders() });
    if (isDefiniteMissingStatus(res.status)) return { kind: 'missing' };
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, 'read gist metadata', res);
    const parsed = parseGistPayload(decodeText(res.body));
    if (!parsed.ok) return { kind: 'corrupt', reason: parsed.reason, detail: parsed.detail };
    return { kind: 'ok', files: parsed.files };
  }

  /** 取文件文本：载荷内即可用；truncated 或 content 缺失 → raw_url（不带 token）。 */
  private async readFileText(entry: GistFileEntry, fileName: string): Promise<string> {
    if (entry.truncated !== true && typeof entry.content === 'string') return entry.content;
    const rawUrl = typeof entry.raw_url === 'string' && entry.raw_url !== '' ? entry.raw_url : '';
    if (rawUrl === '') {
      throw new SyncTransportError(`gist file is truncated and raw_url is missing: ${fileName}`, {
        kind: 'protocol',
        retryable: false,
      });
    }
    const res = await this.req('GET', rawUrl, {
      // 刻意不带 Authorization：raw 可能被 302 到 CDN，跨源发 token 等于泄露凭据。
      headers: {},
    });
    if (isDefiniteMissingStatus(res.status)) throw objectMissing(this.id, fileName);
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `download raw content ${fileName}`, res);
    return decodeText(res.body);
  }

  /** 逻辑 key → gist 文件名（可逆百分号编码）。 */
  private toFileName(key: string): string {
    return `${this.filePrefix}-${encodeURIComponent(key)}`;
  }

  /** gist 文件名 → 逻辑 key；不属于本前缀的返回 undefined。 */
  private toLogicalKey(fileName: string): string | undefined {
    const prefix = `${this.filePrefix}-`;
    if (!fileName.startsWith(prefix)) return undefined;
    const rest = fileName.slice(prefix.length);
    if (rest === '') return undefined;
    try {
      return decodeURIComponent(rest);
    } catch {
      // 文件名损坏：当作 corrupt 处理，不静默丢对象。
      throw objectListCorrupt(this.id, fileName, 'file name percent-encoding cannot be decoded');
    }
  }
}

/** gist 载荷解析（含 `files` 形状校验）。 */
function parseGistPayload(
  text: string,
):
  | { ok: true; files: Record<string, GistFileEntry> }
  | { ok: false; reason: string; detail: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      reason: 'malformed-json',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, reason: 'payload-not-object', detail: 'gist payload is not a JSON object' };
  }
  const files = (parsed as { files?: unknown }).files;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    return {
      ok: false,
      reason: 'files-missing',
      detail: 'gist payload has no files object',
    };
  }
  const out: Record<string, GistFileEntry> = {};
  for (const [name, value] of Object.entries(files as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) {
      return {
        ok: false,
        reason: 'file-entry-invalid',
        detail: `files["${name}"] is not an object`,
      };
    }
    out[name] = value as GistFileEntry;
  }
  return { ok: true, files: out };
}

/** 对象不存在。 */
function objectMissing(providerId: string, key: string): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  object not found: ${key}`, {
    kind: 'notfound',
    retryable: false,
  });
}

/** 错误文案归一。 */
function describeError(err: unknown): string {
  if (isSyncTransportError(err)) return `${err.message} (${err.kind})`;
  return err instanceof Error ? err.message : String(err);
}
