import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createGitCodeRepoAdapter,
  createGiteeRepoAdapter,
  createGitHostRepoAdapter,
  createGitHubRepoAdapter,
  createGitLabRepoAdapter,
  GitHostRepoError,
  parseSupportedGitRepoHost,
  resolveGitHostId,
} from './repo-adapter.ts';
import type { GitHubRepoInfo, GitHubRepoSummary } from '../../market/github-repos.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('resolveGitHostId：精确匹配与子域匹配正确区分托管方', () => {
  assert.equal(resolveGitHostId('https://github.com/u/r.git'), 'github');
  assert.equal(resolveGitHostId('https://gitcode.com/u/r.git'), 'gitcode');
  assert.equal(resolveGitHostId('https://gitee.com/u/r.git'), 'gitee');
  assert.equal(resolveGitHostId('https://gitlab.com/u/r.git'), 'gitlab');
  assert.equal(resolveGitHostId('https://bitbucket.org/ws/r.git'), 'unsupported');
  assert.equal(resolveGitHostId('https://git.example.com/u/r.git'), 'unsupported');
  assert.equal(resolveGitHostId('not a url'), 'unsupported');
  assert.equal(parseSupportedGitRepoHost('GitCode'), 'gitcode');
  assert.equal(parseSupportedGitRepoHost('bitbucket'), null);
  const created = createGitHostRepoAdapter('gitlab', {
    githubRest: { async listRepos() { return []; }, async createRepo() { throw new Error('unused'); } },
    getToken: async () => 'tok',
  });
  assert.equal(created.hostId, 'gitlab');
});

test('createGitHubRepoAdapter：复用 GitHubAuthRest、过滤公开仓库并强制 private:true', async () => {
  const sampleRepos: GitHubRepoSummary[] = [
    {
      fullName: 'alice/pub',
      htmlUrl: 'https://github.com/alice/pub',
      cloneUrl: 'https://github.com/alice/pub.git',
      defaultBranch: 'main',
      private: false,
      fork: false,
      pushedAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      fullName: 'alice/priv',
      htmlUrl: 'https://github.com/alice/priv',
      cloneUrl: 'https://github.com/alice/priv.git',
      defaultBranch: 'main',
      private: true,
      fork: false,
      pushedAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
    },
  ];
  let capturedCreate: { name: string; options: { private: boolean; description?: string } } | null = null;
  const adapter = createGitHubRepoAdapter({
    async listRepos() {
      return sampleRepos;
    },
    async createRepo(name, options): Promise<GitHubRepoInfo> {
      capturedCreate = { name, options };
      return {
        fullName: `alice/${name}`,
        htmlUrl: `https://github.com/alice/${name}`,
        cloneUrl: `https://github.com/alice/${name}.git`,
        defaultBranch: 'main',
        private: true,
        fork: false,
      };
    },
  });

  const listed = await adapter.listPrivateRepos();
  assert.deepEqual(listed.map((r) => r.fullName), ['alice/priv']);

  const created = await adapter.createPrivateRepo('dsh-sync', { description: 'backup' });
  assert.equal(created.private, true);
  assert.deepEqual(capturedCreate, {
    name: 'dsh-sync',
    options: { private: true, description: 'backup' },
  });
});

test('createGitCodeRepoAdapter：Bearer 鉴权、只列私有、强制 private:true 创建', async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const adapter = createGitCodeRepoAdapter({
    getToken: async () => 'gc_secret_token',
    fetcher: async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (init?.method === 'POST') {
        return jsonResponse({
          full_name: 'alice/sync-bak',
          html_url: 'https://gitcode.com/alice/sync-bak',
          clone_url: 'https://gitcode.com/alice/sync-bak.git',
          default_branch: 'main',
          private: true,
          fork: false,
          updated_at: '2026-12-01T00:00:00Z',
        });
      }
      return jsonResponse([
        { full_name: 'alice/public', clone_url: 'https://gitcode.com/alice/public.git', private: false },
        { full_name: 'alice/private', clone_url: 'https://gitcode.com/alice/private.git', private: true },
      ]);
    },
  });

  const list = await adapter.listPrivateRepos(50);
  assert.deepEqual(list.map((r) => r.fullName), ['alice/private']);
  assert.equal((calls[0]!.init?.headers as Record<string, string>)['Authorization'], 'Bearer gc_secret_token');

  const created = await adapter.createPrivateRepo('sync-bak', { description: 'dsh' });
  assert.equal(created.fullName, 'alice/sync-bak');
  assert.equal(created.private, true);
  const body = JSON.parse(String(calls[1]!.init?.body)) as Record<string, unknown>;
  assert.equal(body['private'], true);
  assert.equal(body['auto_init'], true);
  assert.equal(body['description'], 'dsh');
});

test('createGiteeRepoAdapter：visibility=private、过滤公开、强制 private:true 创建', async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const adapter = createGiteeRepoAdapter({
    getToken: async () => 'gt_secret_token',
    fetcher: async (input, init) => {
      calls.push({ url: String(input), init });
      if (init?.method === 'POST') {
        return jsonResponse({
          full_name: 'alice/gitee-bak',
          html_url: 'https://gitee.com/alice/gitee-bak',
          clone_url: 'https://gitee.com/alice/gitee-bak.git',
          default_branch: 'master',
          private: true,
          fork: false,
        });
      }
      return jsonResponse([
        { full_name: 'alice/pub', private: false },
        { full_name: 'alice/priv', private: true },
      ]);
    },
  });

  const list = await adapter.listPrivateRepos();
  assert.deepEqual(list.map((r) => r.fullName), ['alice/priv']);
  assert.ok(calls[0]!.url.includes('visibility=private'));

  const created = await adapter.createPrivateRepo('gitee-bak');
  assert.equal(created.fullName, 'alice/gitee-bak');
  const body = JSON.parse(String(calls[1]!.init?.body)) as Record<string, unknown>;
  assert.equal(body['private'], true);
  assert.equal(body['access_token'], 'gt_secret_token');
});

test('createGitLabRepoAdapter：PRIVATE-TOKEN 鉴权、字段归一化、强制 visibility=private', async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const adapter = createGitLabRepoAdapter({
    getToken: async () => 'glpat_secret_token',
    fetcher: async (input, init) => {
      calls.push({ url: String(input), init });
      if (init?.method === 'POST') {
        return jsonResponse({
          path_with_namespace: 'alice/gl-bak',
          web_url: 'https://gitlab.com/alice/gl-bak',
          http_url_to_repo: 'https://gitlab.com/alice/gl-bak.git',
          default_branch: 'main',
          visibility: 'private',
          last_activity_at: '2026-12-01T00:00:00Z',
        });
      }
      return jsonResponse([
        { path_with_namespace: 'alice/pub', visibility: 'public' },
        { path_with_namespace: 'alice/priv', visibility: 'private', http_url_to_repo: 'https://gitlab.com/alice/priv.git' },
      ]);
    },
  });

  const list = await adapter.listPrivateRepos();
  assert.deepEqual(list.map((r) => r.fullName), ['alice/priv']);
  assert.equal(list[0]!.cloneUrl, 'https://gitlab.com/alice/priv.git');
  assert.equal((calls[0]!.init?.headers as Record<string, string>)['PRIVATE-TOKEN'], 'glpat_secret_token');

  const created = await adapter.createPrivateRepo('gl-bak');
  assert.equal(created.fullName, 'alice/gl-bak');
  assert.equal(created.private, true);
  const body = JSON.parse(String(calls[1]!.init?.body)) as Record<string, unknown>;
  assert.equal(body['visibility'], 'private');
  assert.equal(body['initialize_with_readme'], true);
});

test('错误路径：空 token / 401 / 非数组响应均抛结构化 GitHostRepoError（不含 token）', async () => {
  const noToken = createGitCodeRepoAdapter({ getToken: async () => '   ' });
  await assert.rejects(
    () => noToken.listPrivateRepos(),
    (err: unknown) => err instanceof GitHostRepoError && err.code === 'auth' && err.status === 401,
  );

  const authFail = createGitLabRepoAdapter({
    getToken: async () => 'super_secret_val',
    fetcher: async () => new Response('unauthorized', { status: 401 }),
  });
  await assert.rejects(
    () => authFail.listPrivateRepos(),
    (err: unknown) => err instanceof GitHostRepoError
      && err.code === 'auth'
      && err.status === 401
      && !err.message.includes('super_secret_val'),
  );

  const badShape = createGiteeRepoAdapter({
    getToken: async () => 'tok',
    fetcher: async () => jsonResponse({ not: 'an array' }),
  });
  await assert.rejects(
    () => badShape.listPrivateRepos(),
    (err: unknown) => err instanceof GitHostRepoError && err.code === 'invalid_response',
  );
});
