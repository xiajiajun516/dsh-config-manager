/**
 * 轻量 Git 托管方仓库适配器（`listPrivateRepos` / `createPrivateRepo`）。
 *
 * 设计约束：
 * - **安全不变量下沉到适配器层**：
 *   1. `listPrivateRepos()` 始终只返回 `private === true` 的仓库（即使远端忽略过滤参数也不透出公开仓库）；
 *   2. `createPrivateRepo()` 的选项**不包含 `private` 字段**，各适配器在请求体中恒定写死私有参数；
 * - **零秘密泄露**：token 仅经 `getToken()` 按需读取，绝不写入返回对象、错误消息或日志；
 * - **GitHub 零重复实现**：`createGitHubRepoAdapter()` 直接复用既有 `GitHubAuthRest`。
 */
import type { GitHubRepoInfo, GitHubRepoSummary } from '../../market/github-repos.ts';

/** 统一私有仓库摘要（与前端 `RepoPickerRepo` / 宿主 `GitHubRepoSummary` 结构同形）。 */
export interface GitHostRepoSummary {
  readonly fullName: string;
  readonly htmlUrl: string;
  readonly cloneUrl: string;
  readonly defaultBranch: string;
  readonly private: boolean;
  readonly fork: boolean;
  readonly pushedAt: string;
  readonly updatedAt: string;
}

/** 创建私有仓库入参（刻意不提供 `private` 字段：安全约束强制在宿主侧）。 */
export interface CreatePrivateRepoOptions {
  readonly description?: string;
}

/** 托管方适配器统一契约。 */
export interface GitHostRepoAdapter {
  readonly hostId: SupportedGitRepoHost;
  listPrivateRepos(limit?: number): Promise<GitHostRepoSummary[]>;
  createPrivateRepo(name: string, options?: CreatePrivateRepoOptions): Promise<GitHostRepoSummary>;
}

/** 当前内置仓库适配器的托管方 id。 */
export type SupportedGitRepoHost = 'github' | 'gitcode' | 'gitee' | 'gitlab';

export type GitHostRepoErrorCode = 'auth' | 'invalid_response' | 'network' | 'unsupported';

export class GitHostRepoError extends Error {
  readonly code: GitHostRepoErrorCode;
  readonly status: number | undefined;

  constructor(message: string, code: GitHostRepoErrorCode, status?: number) {
    super(message);
    this.name = 'GitHostRepoError';
    this.code = code;
    this.status = status;
  }
}

/** 适配器共用构造选项（token 按需读取，fetcher 可注入便于单测）。 */
export interface RestRepoAdapterOptions {
  readonly getToken: () => Promise<string>;
  readonly fetcher?: typeof fetch;
  /** 可选覆盖 API 根地址（主要供测试或自建实例复用） */
  readonly apiBaseUrl?: string;
}

/** `createGitHubRepoAdapter` 所需的最小 `GitHubAuthRest` 接口切片（便于测试 mock 与解耦）。 */
export interface GitHubRepoRestLike {
  listRepos(limit?: number): Promise<GitHubRepoSummary[]>;
  createRepo(name: string, options: { private: boolean; description?: string }): Promise<GitHubRepoInfo>;
}

const DEFAULT_LIMIT = 100;

function clampLimit(limit: number | undefined): number {
  const n = limit ?? DEFAULT_LIMIT;
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(n), 1), 100);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

async function requireToken(getToken: () => Promise<string>): Promise<string> {
  const raw = await getToken();
  const token = typeof raw === 'string' ? raw.trim() : '';
  if (token === '') {
    throw new GitHostRepoError('missing repository access token', 'auth', 401);
  }
  return token;
}

async function requestJson(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  hostId: SupportedGitRepoHost,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(url, init);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GitHostRepoError(`${hostId} API request failed: ${detail}`, 'network');
  }
  if (response.status === 401 || response.status === 403) {
    throw new GitHostRepoError(`${hostId} API authentication failed (HTTP ${String(response.status)})`, 'auth', response.status);
  }
  if (!response.ok) {
    throw new GitHostRepoError(`${hostId} API error (HTTP ${String(response.status)})`, 'network', response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new GitHostRepoError(`${hostId} API returned invalid JSON`, 'invalid_response', response.status);
  }
}

function normalizeV5Repo(data: unknown): GitHostRepoSummary {
  const obj = asRecord(data);
  return {
    fullName: str(obj['full_name']),
    htmlUrl: str(obj['html_url']),
    cloneUrl: str(obj['clone_url']) || str(obj['http_url']),
    defaultBranch: str(obj['default_branch']),
    private: obj['private'] === true,
    fork: obj['fork'] === true,
    pushedAt: str(obj['pushed_at']),
    updatedAt: str(obj['updated_at']),
  };
}

function normalizeGitLabProject(data: unknown): GitHostRepoSummary {
  const obj = asRecord(data);
  return {
    fullName: str(obj['path_with_namespace']),
    htmlUrl: str(obj['web_url']),
    cloneUrl: str(obj['http_url_to_repo']),
    defaultBranch: str(obj['default_branch']),
    private: obj['visibility'] === 'private',
    fork: obj['forked_from_project'] !== undefined && obj['forked_from_project'] !== null,
    pushedAt: str(obj['last_activity_at']),
    updatedAt: str(obj['last_activity_at']),
  };
}

/** 根据 repoUrl 识别当前仓库对应的适配器托管方 id。 */
export function resolveGitHostId(repoUrl: string): SupportedGitRepoHost | 'unsupported' {
  let host: string;
  try {
    host = new URL(repoUrl.trim()).hostname.toLowerCase();
  } catch {
    return 'unsupported';
  }
  if (host === 'github.com' || host.endsWith('.github.com')) return 'github';
  if (host === 'gitcode.com' || host.endsWith('.gitcode.com')) return 'gitcode';
  if (host === 'gitee.com' || host.endsWith('.gitee.com')) return 'gitee';
  if (host === 'gitlab.com' || host.endsWith('.gitlab.com')) return 'gitlab';
  return 'unsupported';
}

/** 校验并收窄托管方 id。 */
export function parseSupportedGitRepoHost(value: unknown): SupportedGitRepoHost | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'github' || normalized === 'gitcode' || normalized === 'gitee' || normalized === 'gitlab') {
    return normalized;
  }
  return null;
}

/** 按托管方 id 构造对应仓库适配器（集中工厂，路由无需写 switch 分支）。 */
export function createGitHostRepoAdapter(
  hostId: SupportedGitRepoHost,
  deps: {
    readonly githubRest: GitHubRepoRestLike;
    readonly getToken: () => Promise<string>;
    readonly fetcher?: typeof fetch;
  },
): GitHostRepoAdapter {
  const restOpts: RestRepoAdapterOptions = {
    getToken: deps.getToken,
    ...(deps.fetcher === undefined ? {} : { fetcher: deps.fetcher }),
  };
  switch (hostId) {
    case 'github':
      return createGitHubRepoAdapter(deps.githubRest);
    case 'gitcode':
      return createGitCodeRepoAdapter(restOpts);
    case 'gitee':
      return createGiteeRepoAdapter(restOpts);
    case 'gitlab':
      return createGitLabRepoAdapter(restOpts);
  }
}

/** GitHub 适配器：直接复用既有 `GitHubAuthRest`，零重复实现。 */
export function createGitHubRepoAdapter(githubRest: GitHubRepoRestLike): GitHostRepoAdapter {
  return {
    hostId: 'github',
    async listPrivateRepos(limit?: number): Promise<GitHostRepoSummary[]> {
      const repos = await githubRest.listRepos(clampLimit(limit));
      return repos.filter((repo) => repo.private === true);
    },
    async createPrivateRepo(name: string, options?: CreatePrivateRepoOptions): Promise<GitHostRepoSummary> {
      const description = options?.description?.trim() ?? '';
      const created = await githubRest.createRepo(name, {
        private: true,
        ...(description !== '' ? { description } : {}),
      });
      return {
        fullName: created.fullName,
        htmlUrl: created.htmlUrl,
        cloneUrl: created.cloneUrl,
        defaultBranch: created.defaultBranch,
        private: true,
        fork: false,
        pushedAt: '',
        updatedAt: '',
      };
    },
  };
}

/** GitCode REST v5 适配器（https://api.gitcode.com/api/v5）。 */
export function createGitCodeRepoAdapter(options: RestRepoAdapterOptions): GitHostRepoAdapter {
  const fetcher = options.fetcher ?? fetch;
  const base = stripTrailingSlash(options.apiBaseUrl ?? 'https://api.gitcode.com/api/v5');
  return {
    hostId: 'gitcode',
    async listPrivateRepos(limit?: number): Promise<GitHostRepoSummary[]> {
      const token = await requireToken(options.getToken);
      const cap = clampLimit(limit);
      const query = new URLSearchParams({ sort: 'updated', per_page: String(cap) });
      const data = await requestJson(
        fetcher,
        `${base}/user/repos?${query.toString()}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        },
        'gitcode',
      );
      if (!Array.isArray(data)) {
        throw new GitHostRepoError('gitcode API repos response is not an array', 'invalid_response');
      }
      return data
        .slice(0, cap)
        .map((item) => normalizeV5Repo(item))
        .filter((repo) => repo.private === true);
    },
    async createPrivateRepo(name: string, createOptions?: CreatePrivateRepoOptions): Promise<GitHostRepoSummary> {
      const token = await requireToken(options.getToken);
      const description = createOptions?.description?.trim() ?? '';
      const body: Record<string, unknown> = { name, private: true, auto_init: true };
      if (description !== '') body['description'] = description;
      const data = await requestJson(
        fetcher,
        `${base}/user/repos`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        'gitcode',
      );
      return normalizeV5Repo(data);
    },
  };
}

/** Gitee REST v5 适配器（https://gitee.com/api/v5）。 */
export function createGiteeRepoAdapter(options: RestRepoAdapterOptions): GitHostRepoAdapter {
  const fetcher = options.fetcher ?? fetch;
  const base = stripTrailingSlash(options.apiBaseUrl ?? 'https://gitee.com/api/v5');
  return {
    hostId: 'gitee',
    async listPrivateRepos(limit?: number): Promise<GitHostRepoSummary[]> {
      const token = await requireToken(options.getToken);
      const cap = clampLimit(limit);
      const query = new URLSearchParams({
        access_token: token,
        visibility: 'private',
        sort: 'updated',
        per_page: String(cap),
      });
      const data = await requestJson(
        fetcher,
        `${base}/user/repos?${query.toString()}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        'gitee',
      );
      if (!Array.isArray(data)) {
        throw new GitHostRepoError('gitee API repos response is not an array', 'invalid_response');
      }
      return data
        .slice(0, cap)
        .map((item) => normalizeV5Repo(item))
        .filter((repo) => repo.private === true);
    },
    async createPrivateRepo(name: string, createOptions?: CreatePrivateRepoOptions): Promise<GitHostRepoSummary> {
      const token = await requireToken(options.getToken);
      const description = createOptions?.description?.trim() ?? '';
      const body: Record<string, unknown> = {
        access_token: token,
        name,
        private: true,
        auto_init: true,
      };
      if (description !== '') body['description'] = description;
      const data = await requestJson(
        fetcher,
        `${base}/user/repos`,
        {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        'gitee',
      );
      return normalizeV5Repo(data);
    },
  };
}

/** GitLab REST v4 适配器（https://gitlab.com/api/v4）。 */
export function createGitLabRepoAdapter(options: RestRepoAdapterOptions): GitHostRepoAdapter {
  const fetcher = options.fetcher ?? fetch;
  const base = stripTrailingSlash(options.apiBaseUrl ?? 'https://gitlab.com/api/v4');
  return {
    hostId: 'gitlab',
    async listPrivateRepos(limit?: number): Promise<GitHostRepoSummary[]> {
      const token = await requireToken(options.getToken);
      const cap = clampLimit(limit);
      const query = new URLSearchParams({
        membership: 'true',
        visibility: 'private',
        order_by: 'updated_at',
        per_page: String(cap),
      });
      const data = await requestJson(
        fetcher,
        `${base}/projects?${query.toString()}`,
        {
          method: 'GET',
          headers: { 'PRIVATE-TOKEN': token, Accept: 'application/json' },
        },
        'gitlab',
      );
      if (!Array.isArray(data)) {
        throw new GitHostRepoError('gitlab API projects response is not an array', 'invalid_response');
      }
      return data
        .slice(0, cap)
        .map((item) => normalizeGitLabProject(item))
        .filter((repo) => repo.private === true);
    },
    async createPrivateRepo(name: string, createOptions?: CreatePrivateRepoOptions): Promise<GitHostRepoSummary> {
      const token = await requireToken(options.getToken);
      const description = createOptions?.description?.trim() ?? '';
      const body: Record<string, unknown> = {
        name,
        visibility: 'private',
        initialize_with_readme: true,
      };
      if (description !== '') body['description'] = description;
      const data = await requestJson(
        fetcher,
        `${base}/projects`,
        {
          method: 'POST',
          headers: {
            'PRIVATE-TOKEN': token,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        'gitlab',
      );
      return normalizeGitLabProject(data);
    },
  };
}
