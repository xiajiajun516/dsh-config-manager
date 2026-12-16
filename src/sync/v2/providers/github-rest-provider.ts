/**
 * GitHub Contents API provider（WS-C）。
 *
 * 为什么单独一条通道而不是复用 gist：gist 是扁平文件 + 整文件替换，**没有对象级版本**；
 * Contents API 每个文件都有 blob `sha`，天然能当版本令牌（`If-Match` 的等价物），
 * 因此本通道可以**如实**声明 `conditional-write` —— 这正是 R-06 要求的「能保护才声明」。
 *
 * 与 v1 的关系：v1 没有这条通道（v1 只有 git / webdav / s3 / gist 四条）。
 * 这里不是「重写协议栈」，而是 GitHub 官方 REST 契约的薄适配：GET / PUT / DELETE / HEAD
 * 四个动作，全部字段来自 API 文档。之所以能在 v2 内独立实现，理由与证据：
 *   - v1 `GitTransport` 走的是本地 git 二进制 + 工作副本（快照级），无法只读引用出
 *     「单文件 CAS」语义；强行复用会变成「为了一次单文件写去 clone 整个仓库」；
 *   - Contents API 的 sha 即对象级版本，`conditional-write` 因此可诚实声明。
 *
 * 能力口径：list / read / write / delete / conditional-write / object-version。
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
import { objectListCorrupt, objectListMissing, providerConflict } from './errors.ts';
import {
  encodeKeyPath,
  encodeText,
  fromBase64,
  headerValue,
  httpFailure,
  isSuccessStatus,
  toBase64,
} from './http.ts';
import { isDefiniteMissingStatus, listOk } from './listing.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';

/** GitHub 默认 API 基地址。 */
export const GITHUB_DEFAULT_API_BASE_URL = 'https://api.github.com';

/** 读取 GitHub token。 */
export interface GitHubRestCredentials {
  getToken(): Promise<string>;
}

/** 构造选项。 */
export interface GitHubRestProviderOptions extends Omit<BaseHttpProviderOptions, 'id'> {
  owner: string;
  repo: string;
  credentials: GitHubRestCredentials;
  apiBaseUrl?: string;
  /** 对象根目录（仓库内相对路径，缺省 dsh-sync-v2/objects） */
  pathPrefix?: string;
  /** 分支（缺省用仓库默认分支） */
  branch?: string;
  /** 提交信息前缀 */
  commitMessage?: string;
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

/**
 * 递归列举上限：任一上限触发即报 corrupt，绝不静默截断。
 *
 * 截断列表会让上层把「没列出来的对象」判成远端已删除，进而生成错误墓碑；
 * 因此宁可失败也不返回不完整结果。
 */
export const GITHUB_REST_LIST_MAX_DIRECTORIES = 2000;
export const GITHUB_REST_LIST_DEPTH_LIMIT = 64;
export const GITHUB_REST_LIST_MAX_PAGES = 200;
export const GITHUB_REST_LIST_MAX_OBJECTS = 100_000;

/** Contents API 文件条目。 */
interface ContentsEntry {
  name?: string;
  path?: string;
  sha?: string;
  size?: number;
  type?: string;
}

/** Contents API 写入响应（只取需要的字段）。 */
interface ContentsWriteResult {
  content?: { sha?: string; size?: number };
}

/** 内部：单个目录（含其 Link 分页）的抓取结果。 */
type DirectoryFetchOutcome =
  | { kind: 'ok'; entries: ContentsEntry[] }
  | { kind: 'missing' }
  | { kind: 'corrupt'; reason: string; detail: string };

/** 内部：Link 头解析结果。 */
type NextLinkOutcome =
  | { ok: true; next: string | undefined }
  | { ok: false };

/** GitHub Contents provider。 */
export class GitHubRestProvider extends BaseHttpProvider implements SyncProvider, DetailedListing {
  readonly kind: ProviderKind = 'github-rest';
  private readonly owner: string;
  private readonly repo: string;
  private readonly credentials: GitHubRestCredentials;
  private readonly apiBaseUrl: string;
  private readonly pathPrefix: string;
  private readonly branch: string | undefined;
  private readonly commitMessage: string;
  private token: string | undefined;

  constructor(options: GitHubRestProviderOptions) {
    super(CAPABILITIES, { ...options, id: options.id ?? `github-rest:${options.owner}/${options.repo}` });
    this.owner = options.owner.trim();
    this.repo = options.repo.trim();
    if (this.owner === '' || this.repo === '') {
      throw new SyncTransportError('invalid GitHub repo config: owner / repo must not be empty', {
        kind: 'config',
        retryable: false,
        code: 'github-repo-invalid',
      });
    }
    this.credentials = options.credentials;
    this.apiBaseUrl = (options.apiBaseUrl ?? GITHUB_DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '');
    this.pathPrefix = (options.pathPrefix ?? 'dsh-sync-v2/objects')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    this.branch = options.branch === undefined || options.branch.trim() === ''
      ? undefined
      : options.branch.trim();
    this.commitMessage = options.commitMessage ?? 'dsh-config-manager sync v2';
  }

  /** 建立会话：预取 token。 */
  async connect(): Promise<void> {
    const token = await this.credentials.getToken();
    if (token.trim() === '') {
      throw new SyncTransportError('GitHub credential missing: token is empty', {
        kind: 'auth',
        retryable: false,
      });
    }
    this.token = token;
  }

  /** 自检：GET 仓库元数据。 */
  async test(): Promise<ProviderProbeResult> {
    try {
      const res = await this.req('GET', this.repoUrl(), { headers: this.authHeaders() });
      if (isSuccessStatus(res.status)) {
        return {
          ok: true,
          message: `GitHub repo usable: ${this.owner}/${this.repo}`,
          capabilities: this.capabilities,
        };
      }
      if (res.status === 401) {
        return {
          ok: false,
          message: 'GitHub auth failed (401)',
          hint: 'check that the token is valid and not expired',
          capabilities: this.capabilities,
        };
      }
      if (isDefiniteMissingStatus(res.status)) {
        return {
          ok: false,
          message: `GitHub repo missing or not accessible: ${this.owner}/${this.repo}`,
          hint: 'check the repo name and grant the token repo (or public_repo) scope',
          capabilities: this.capabilities,
        };
      }
      return {
        ok: false,
        message: `GitHub self-check failed: HTTP ${res.status}`,
        capabilities: this.capabilities,
      };
    } catch (err) {
      return {
        ok: false,
        message: `GitHub self-check failed: ${describeError(err)}`,
        capabilities: this.capabilities,
      };
    }
  }

  /**
   * 三态列表。
   *
   * Contents API 一次只返回目标目录的**直接子项**，没有递归参数；本实现逐目录递归，
   * 把所有 `dir` 下的 `file` 汇总成完整对象集合（`dir` 不会被当成对象或静默跳过）。
   * 若目录响应带 `Link: ... rel="next"` 则跟随下一页；页数/深度/目录数/对象数超限、
   * 链接非法或跨源、响应形状损坏一律报 corrupt，绝不把不完整结果返回为 `ok([])`。
   *
   * 注意 git 的事实约束：**空目录不存在**。因此 404 在这里无法区分
   * 「目录为空」与「目录不存在」——两者都按 `missing` 报（这是 git 的语义决定的，
   * 不是我们把读不出当不存在）。上层据此走「首次同步」，与真实情况一致。
   */
  async listDetailed(prefix: string): Promise<ObjectListOutcome> {
    const label = prefix === '' ? '<root>' : prefix;
    const rootDir = this.dirPathOf(prefix);
    const root = await this.fetchDirectory(rootDir, label, true);
    if (root.kind === 'missing') return { kind: 'missing' };
    if (root.kind === 'corrupt') return root;

    const objects = new Map<string, RemoteObjectRef>();
    const visitedDirs = new Set<string>([rootDir]);
    const stack: { dirPath: string; depth: number; entries: ContentsEntry[] }[] = [
      { dirPath: rootDir, depth: 0, entries: root.entries },
    ];
    let directoryCount = 1;

    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined) break;
      for (const entry of current.entries) {
        if (typeof entry.path !== 'string' || entry.path === '') {
          return { kind: 'corrupt', reason: 'entry-path-missing', detail: 'directory entry has no path' };
        }
        if (this.directChildName(current.dirPath, entry.path) === undefined) {
          return {
            kind: 'corrupt',
            reason: 'entry-outside-directory',
            detail: `entry path ${entry.path} is not a direct child of ${current.dirPath === '' ? '<repo-root>' : current.dirPath}`,
          };
        }

        if (entry.type === 'dir') {
          const nextDepth = current.depth + 1;
          if (nextDepth > GITHUB_REST_LIST_DEPTH_LIMIT) {
            return {
              kind: 'corrupt',
              reason: 'listing-depth-exceeded',
              detail: `directory depth exceeds ${GITHUB_REST_LIST_DEPTH_LIMIT} at ${entry.path}`,
            };
          }
          if (visitedDirs.has(entry.path)) {
            return {
              kind: 'corrupt',
              reason: 'directory-cycle',
              detail: `directory listed more than once: ${entry.path}`,
            };
          }
          directoryCount += 1;
          if (directoryCount > GITHUB_REST_LIST_MAX_DIRECTORIES) {
            return {
              kind: 'corrupt',
              reason: 'listing-limit-exceeded',
              detail: `directory count exceeds ${GITHUB_REST_LIST_MAX_DIRECTORIES}`,
            };
          }
          const child = await this.fetchDirectory(entry.path, label, false);
          if (child.kind === 'missing') {
            return {
              kind: 'corrupt',
              reason: 'directory-missing',
              detail: `subdirectory ${entry.path} disappeared during recursive listing`,
            };
          }
          if (child.kind === 'corrupt') return child;
          visitedDirs.add(entry.path);
          stack.push({ dirPath: entry.path, depth: nextDepth, entries: child.entries });
          continue;
        }

        if (entry.type === 'file') {
          if (entry.sha !== undefined && (typeof entry.sha !== 'string' || entry.sha === '')) {
            return { kind: 'corrupt', reason: 'entry-sha-invalid', detail: `file entry ${entry.path} has an invalid sha` };
          }
          if (
            entry.size !== undefined
            && (typeof entry.size !== 'number' || !Number.isFinite(entry.size) || entry.size < 0)
          ) {
            return { kind: 'corrupt', reason: 'entry-size-invalid', detail: `file entry ${entry.path} has an invalid size` };
          }
          const key = this.toLogicalKey(entry.path);
          if (key === undefined) {
            return {
              kind: 'corrupt',
              reason: 'entry-outside-object-root',
              detail: `file entry ${entry.path} is outside the configured object root`,
            };
          }
          const ref: RemoteObjectRef = { key };
          if (entry.size !== undefined) ref.size = entry.size;
          if (entry.sha !== undefined) ref.version = entry.sha;
          const existing = objects.get(key);
          if (existing !== undefined) {
            if (existing.version === ref.version && existing.size === ref.size) continue;
            return {
              kind: 'corrupt',
              reason: 'duplicate-entry',
              detail: `object ${key} was listed twice with different metadata`,
            };
          }
          if (objects.size >= GITHUB_REST_LIST_MAX_OBJECTS) {
            return {
              kind: 'corrupt',
              reason: 'listing-limit-exceeded',
              detail: `object count exceeds ${GITHUB_REST_LIST_MAX_OBJECTS}`,
            };
          }
          objects.set(key, ref);
          continue;
        }

        // symlink / submodule / 未知类型：不能证明它对应普通对象，fail-closed。
        return {
          kind: 'corrupt',
          reason: 'unsupported-entry-type',
          detail: `directory entry ${entry.path} has unsupported type ${String(entry.type)}`,
        };
      }
    }

    const sorted = [...objects.values()].sort(compareObjectRefs);
    return listOk(sorted);
  }

  /** 冻结契约入口。 */
  async list(prefix: string): Promise<RemoteObjectRef[]> {
    const outcome = await this.listDetailed(prefix);
    if (outcome.kind === 'ok') return outcome.objects;
    if (outcome.kind === 'missing') throw objectListMissing(this.id, prefix);
    throw objectListCorrupt(this.id, prefix, `${outcome.reason}: ${outcome.detail}`);
  }

  /** 读对象：走 raw media type（>1MB 的文件用 JSON 形态会拿到空 content）。 */
  async read(ref: RemoteObjectRef): Promise<Uint8Array> {
    const res = await this.req('GET', this.contentsUrl(this.filePathOf(ref.key)), {
      headers: { ...this.authHeaders(), Accept: 'application/vnd.github.raw' },
    });
    if (isDefiniteMissingStatus(res.status)) throw objectMissing(this.id, ref.key);
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `read ${ref.key}`, res);
    return res.body;
  }

  /**
   * 写对象。
   *
   * `ifMatch`（version = blob sha）→ 放进 body 的 `sha` 字段：GitHub 会在 sha 不匹配时
   * 返回 409/422，这就是真正的 CAS；`ifNoneMatch === '*'` → 不带 sha（要求文件不存在）。
   */
  async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    const payload: Record<string, unknown> = {
      message: `${this.commitMessage}: ${key}`,
      content: toBase64(body),
    };
    if (this.branch !== undefined) payload.branch = this.branch;
    if (opts?.ifMatch !== undefined) payload.sha = opts.ifMatch;
    // ifNoneMatch === '*'：刻意不填 sha（等价「必须不存在」）；其它值无法表达，
    // 但这个分支不会出现（write-guard 只用 '*'）。

    const res = await this.req('PUT', this.contentsUrl(this.filePathOf(key)), {
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: encodeText(JSON.stringify(payload)),
    });
    if (res.status === 409 || res.status === 422 || res.status === 412) {
      throw providerConflict(this.id, key, `conditional write failed (HTTP ${res.status}): sha mismatch or file already exists`);
    }
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `write ${key}`, res);

    const ref: RemoteObjectRef = { key, size: body.byteLength };
    const sha = parseWriteSha(decodeJson(res.body));
    if (sha !== undefined) ref.version = sha;
    return ref;
  }

  /** 删对象：Content API 必须带 sha（这就是它的条件删）。 */
  async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
    const path = this.filePathOf(key);
    let sha = opts?.ifMatch;
    if (sha === undefined) {
      const current = await this.readMeta(path);
      if (current === undefined) return; // 已不存在：幂等
      sha = current.sha;
    }
    if (sha === undefined) {
      throw providerConflict(this.id, key, 'cannot obtain the file sha; refusing an unconditional delete');
    }
    const payload: Record<string, unknown> = {
      message: `${this.commitMessage}: delete ${key}`,
      sha,
    };
    if (this.branch !== undefined) payload.branch = this.branch;
    const res = await this.req('DELETE', this.contentsUrl(path), {
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: encodeText(JSON.stringify(payload)),
    });
    if (res.status === 409 || res.status === 422 || res.status === 412) {
      throw providerConflict(this.id, key, `conditional delete failed (HTTP ${res.status}): sha mismatch`);
    }
    if (isDefiniteMissingStatus(res.status)) return;
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `delete ${key}`, res);
  }

  /** 版本 = blob sha。 */
  async getVersion(key: string): Promise<string | undefined> {
    const meta = await this.readMeta(this.filePathOf(key));
    return meta?.sha;
  }

  /** 端到端复核（R-02）。 */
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

  /** 读文件元数据（sha/size）；404 → undefined。 */
  private async readMeta(path: string): Promise<ContentsEntry | undefined> {
    const res = await this.req('GET', this.contentsUrl(path), { headers: this.authHeaders() });
    if (isDefiniteMissingStatus(res.status)) return undefined;
    if (!isSuccessStatus(res.status)) throw httpFailure(this.id, `read metadata of ${path}`, res);
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(res.body));
    } catch (err) {
      throw metadataCorrupt(this.id, path, `metadata is not valid JSON (${err instanceof Error ? err.message : String(err)})`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw metadataCorrupt(this.id, path, 'metadata is not an object');
    }
    const entry = parsed as ContentsEntry;
    if (entry.sha !== undefined && (typeof entry.sha !== 'string' || entry.sha.trim() === '')) {
      throw metadataCorrupt(this.id, path, 'metadata sha field is not a non-empty string');
    }
    return entry;
  }

  /**
   * 抓取单个目录的全部条目（必要时跟随 `Link: rel="next"`）。
   *
   * 仅根目录首屏允许 404/410 → missing（与既有三态语义一致）；递归中发现的子目录消失、
   * 后续分页请求失败都按 corrupt 处理——已经看到过该目录却读不到，不能假装它为空。
   */
  private async fetchDirectory(
    dirPath: string,
    label: string,
    allowMissing: boolean,
  ): Promise<DirectoryFetchOutcome> {
    const entries: ContentsEntry[] = [];
    const visitedPages = new Set<string>();
    let nextUrl: string | undefined = this.contentsUrl(dirPath);
    let page = 0;

    while (nextUrl !== undefined) {
      if (visitedPages.has(nextUrl)) {
        return { kind: 'corrupt', reason: 'pagination-loop', detail: `pagination revisited ${nextUrl}` };
      }
      visitedPages.add(nextUrl);
      page += 1;
      if (page > GITHUB_REST_LIST_MAX_PAGES) {
        return {
          kind: 'corrupt',
          reason: 'pagination-exceeded',
          detail: `pagination exceeded ${GITHUB_REST_LIST_MAX_PAGES} pages`,
        };
      }
      const isFirstPage = page === 1;
      const res = await this.req('GET', nextUrl, { headers: this.authHeaders() });
      if (isDefiniteMissingStatus(res.status)) {
        if (isFirstPage && allowMissing) return { kind: 'missing' };
        return {
          kind: 'corrupt',
          reason: isFirstPage ? 'directory-missing' : 'pagination-page-failed',
          detail: isFirstPage
            ? `directory ${dirPath === '' ? '<repo-root>' : dirPath} disappeared during recursive listing`
            : `next page request for ${dirPath === '' ? '<repo-root>' : dirPath} failed with HTTP ${res.status}`,
        };
      }
      if (!isSuccessStatus(res.status)) {
        if (res.status === 403 && isGitHubDirectoryCapResponse(res.body)) {
          return {
            kind: 'corrupt',
            reason: 'directory-listing-truncated',
            detail: `GitHub Contents API refused directory ${dirPath === '' ? '<repo-root>' : dirPath}: more than 1,000 entries; refusing a partial listing`,
          };
        }
        if (!isFirstPage) {
          return {
            kind: 'corrupt',
            reason: 'pagination-page-failed',
            detail: `next page request for ${dirPath === '' ? '<repo-root>' : dirPath} failed with HTTP ${res.status}`,
          };
        }
        throw httpFailure(this.id, `list ${label}`, res);
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder('utf-8').decode(res.body));
      } catch (err) {
        return {
          kind: 'corrupt',
          reason: 'malformed-json',
          detail: err instanceof Error ? err.message : String(err),
        };
      }
      if (!Array.isArray(parsed)) {
        if (isTruncatedResponseObject(parsed)) {
          return {
            kind: 'corrupt',
            reason: 'truncated-response',
            detail: `directory ${dirPath === '' ? '<repo-root>' : dirPath} response is marked truncated`,
          };
        }
        // 该路径指向单个文件而不是目录：形状不符，报 corrupt（不猜成空目录）。
        return {
          kind: 'corrupt',
          reason: 'prefix-is-not-directory',
          detail: `path ${dirPath} did not return a directory listing`,
        };
      }
      for (const raw of parsed) {
        if (typeof raw !== 'object' || raw === null) {
          return { kind: 'corrupt', reason: 'entry-invalid', detail: 'directory entry is not an object' };
        }
        entries.push(raw as ContentsEntry);
      }

      const link = parseNextLink(headerValue(res.headers, 'link'));
      if (!link.ok) {
        return {
          kind: 'corrupt',
          reason: 'pagination-link-invalid',
          detail: `directory ${dirPath === '' ? '<repo-root>' : dirPath} has a malformed Link header`,
        };
      }
      if (link.next === undefined) {
        nextUrl = undefined;
        break;
      }
      let resolved: URL;
      try {
        resolved = new URL(link.next, nextUrl);
      } catch {
        return {
          kind: 'corrupt',
          reason: 'pagination-link-invalid',
          detail: `directory ${dirPath === '' ? '<repo-root>' : dirPath} next link is not a valid URL`,
        };
      }
      if (resolved.origin !== apiOriginOf(this.apiBaseUrl)) {
        return {
          kind: 'corrupt',
          reason: 'pagination-origin-mismatch',
          detail: `directory ${dirPath === '' ? '<repo-root>' : dirPath} next link points to a different origin`,
        };
      }
      // 指定分支时，服务端下一页链接若省略 ref 也不能悄悄切回默认分支。
      if (this.branch !== undefined && !resolved.searchParams.has('ref')) {
        resolved.searchParams.set('ref', this.branch);
      }
      nextUrl = resolved.toString();
    }

    return { kind: 'ok', entries };
  }

  /** 条目路径必须是当前目录的直接子项，返回相对名；否则 undefined。 */
  private directChildName(dirPath: string, entryPath: string): string | undefined {
    if (entryPath === '' || entryPath.startsWith('/') || entryPath.includes('\\')) return undefined;
    if (dirPath === '') {
      return entryPath.includes('/') ? undefined : entryPath;
    }
    const prefix = `${dirPath}/`;
    if (!entryPath.startsWith(prefix)) return undefined;
    const rest = entryPath.slice(prefix.length);
    return rest === '' || rest.includes('/') ? undefined : rest;
  }

  /** 仓库 URL。 */
  private repoUrl(): string {
    return `${this.apiBaseUrl}/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
  }

  /** contents URL（path 可为空 = 仓库根）。 */
  private contentsUrl(path: string): string {
    const base = `${this.repoUrl()}/contents`;
    const url = path === '' ? base : `${base}/${encodeKeyPath(path)}`;
    return this.branch === undefined
      ? url
      : `${url}?ref=${encodeURIComponent(this.branch)}`;
  }

  /** 逻辑 key → 仓库内文件路径。 */
  private filePathOf(key: string): string {
    return this.pathPrefix === '' ? key : `${this.pathPrefix}/${key}`;
  }

  /** 逻辑前缀 → 目录路径。 */
  private dirPathOf(prefix: string): string {
    if (prefix === '') return this.pathPrefix;
    const cleaned = prefix.replace(/\/+$/, '');
    return this.pathPrefix === '' ? cleaned : `${this.pathPrefix}/${cleaned}`;
  }

  /** 仓库内路径 → 逻辑 key；不在对象根下返回 undefined。 */
  private toLogicalKey(repoPath: string): string | undefined {
    if (this.pathPrefix === '') return repoPath;
    const prefix = `${this.pathPrefix}/`;
    if (!repoPath.startsWith(prefix)) return undefined;
    const rest = repoPath.slice(prefix.length);
    return rest === '' ? undefined : rest;
  }

  /** 认证头。 */
  private authHeaders(): Record<string, string> {
    if (this.token === undefined) return { Accept: 'application/vnd.github+json' };
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }
}

/** 安全解析 JSON（失败返回 undefined）。 */
function decodeJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return undefined;
  }
}

/** 对象引用按 key 的稳定（UTF-16 码元）升序排列。 */
function compareObjectRefs(a: RemoteObjectRef, b: RemoteObjectRef): number {
  if (a.key < b.key) return -1;
  if (a.key > b.key) return 1;
  return 0;
}

/** 响应体是否显式标记「已截断」。 */
function isTruncatedResponseObject(parsed: unknown): boolean {
  return (
    typeof parsed === 'object'
    && parsed !== null
    && !Array.isArray(parsed)
    && (parsed as { truncated?: unknown }).truncated === true
  );
}

/**
 * GitHub Contents API 对超过 1,000 条目的目录会返回 403，并在 message 中说明上限。
 * 只认这一种明确信号，把它映射为 corrupt；其余 403 仍按权限/限流分类。
 */
function isGitHubDirectoryCapResponse(body: Uint8Array): boolean {
  const parsed = decodeJson(body);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
  const message = (parsed as { message?: unknown }).message;
  if (typeof message !== 'string') return false;
  return /maximum of\s+1,?000\s+entries\s+per\s+directory/iu.test(message);
}

/**
 * 解析目录响应的 `Link` 头，取出 `rel="next"` 的 URL。
 *
 * 没有 Link 头 = 单页完整；有头但没有可解析的链接段 = 损坏。只取 next，
 * 其余 rel（prev/last）不参与遍历；next 指向别处由调用方按同源校验拒绝。
 */
function parseNextLink(header: string | undefined): NextLinkOutcome {
  if (header === undefined) return { ok: true, next: undefined };
  const trimmed = header.trim();
  if (trimmed === '') return { ok: true, next: undefined };
  let sawValidSegment = false;
  for (const segment of trimmed.split(/,\s*(?=<)/u)) {
    const match = /^\s*<([^>]*)>((?:\s*;\s*[^;]*)*)\s*$/u.exec(segment);
    if (match === null) continue;
    sawValidSegment = true;
    const target = (match[1] ?? '').trim();
    const params = match[2] ?? '';
    const rel = /;\s*rel\s*=\s*"?([^";]+)"?/iu.exec(params);
    if (rel === null) continue;
    const rels = (rel[1] ?? '').trim().toLowerCase().split(/\s+/u);
    if (!rels.includes('next')) continue;
    if (target === '') return { ok: false };
    return { ok: true, next: target };
  }
  if (!sawValidSegment) return { ok: false };
  return { ok: true, next: undefined };
}

/** API 基地址的 origin（Link 分页只允许同源）。 */
function apiOriginOf(apiBaseUrl: string): string {
  try {
    return new URL(apiBaseUrl).origin;
  } catch {
    return apiBaseUrl;
  }
}

/** 元数据损坏 / 非对象 / 非法 JSON：协议错误，绝不当作「不存在」。 */
function metadataCorrupt(providerId: string, path: string, detail: string): SyncTransportError {
  return new SyncTransportError(`provider ${providerId}  metadata corrupt: ${path} —— ${detail}`, {
    kind: 'protocol',
    retryable: false,
  });
}

/** 从写入响应里取新 blob sha。 */
function parseWriteSha(parsed: unknown): string | undefined {
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const content = (parsed as ContentsWriteResult).content;
  if (typeof content !== 'object' || content === null) return undefined;
  const sha = content.sha;
  return typeof sha === 'string' && sha !== '' ? sha : undefined;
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

/** fromBase64 未被本文件使用（写入走 content 字段，读走 raw media type）。 */
void fromBase64;
