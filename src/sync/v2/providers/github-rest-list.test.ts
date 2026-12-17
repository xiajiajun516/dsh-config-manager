/**
 * GitHub REST（Contents API）目录递归列举测试。
 *
 * AUDIT-H1 转正（S-12）：原实现只取 Contents API 一次直接子项并跳过 `dir`，
 * 非空子目录会被报成 `ok([])`。本文件用带真实内存树的假 GitHub Contents 服务记录
 * 每个 HTTP 请求，断言：
 *   - 递归后返回的 key 集合与假服务真实树完全一致；
 *   - 截断 / 分页未完成 / 超限 / 损坏响应一律 corrupt，绝不出现 `ok([])` 假阴性；
 *   - 空目录（200 []）与不存在的对象根（404）语义分开；
 *   - HTTP 失败保持既有分类（限流/鉴权/5xx），不伪装成空列表。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import {
  GITHUB_REST_LIST_DEPTH_LIMIT,
  GITHUB_REST_LIST_MAX_DIRECTORIES,
  GitHubRestProvider,
} from './github-rest-provider.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

const API = 'https://api.github.com';
const PREFIX = 'dsh-sync-v2/objects';

const jsonBytes = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const metaOf = (content: string): { sha: string; size: number } => ({
  sha: createHash('sha1').update(content).digest('hex'),
  size: Buffer.byteLength(content, 'utf8'),
});
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const fileEntry = (path: string, content: string): Record<string, unknown> => ({
  type: 'file',
  name: nameOf(path),
  path,
  ...metaOf(content),
});
const dirEntry = (path: string): Record<string, unknown> => ({ type: 'dir', name: nameOf(path), path });
const decodedContentsPath = (url: string): string => {
  const parsed = new URL(url);
  const marker = '/repos/o/r/contents';
  const rel = parsed.pathname.startsWith(marker) ? parsed.pathname.slice(marker.length) : '';
  return rel
    .replace(/^\/+/u, '')
    .split('/')
    .filter((part) => part !== '')
    .map((part) => decodeURIComponent(part))
    .join('/');
};

interface FakeOptions {
  /** 显式存在的目录（用于「存在但为空」的目录）。 */
  explicitDirs?: string[];
  /** 覆盖某次请求的响应；未覆盖的请求按内存树正常返回。 */
  onRequest?: (req: ProviderHttpRequest, info: { dirPath: string }) => Partial<ProviderHttpResponse> | undefined;
}

/** 内存 GitHub Contents 服务：按真实目录树响应 GET 并记录请求。 */
function createFakeContentsServer(
  files: Record<string, string>,
  options: FakeOptions = {},
): { request: ProviderHttpFn; requests: ProviderHttpRequest[] } {
  const blobs = new Map<string, { sha: string; size: number }>();
  for (const [path, content] of Object.entries(files)) {
    blobs.set(path, metaOf(content));
  }
  const dirs = new Set<string>();
  const addAncestors = (path: string): void => {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join('/'));
    }
  };
  for (const path of blobs.keys()) addAncestors(path);
  for (const dir of options.explicitDirs ?? []) {
    if (dir === '') continue;
    addAncestors(dir);
    dirs.add(dir);
  }

  const defaultResponse = (req: ProviderHttpRequest, dirPath: string): ProviderHttpResponse => {
    const respond = (status: number, body: unknown, headers: Record<string, string> = {}): ProviderHttpResponse => ({
      status,
      headers,
      body: jsonBytes(body),
      url: req.url,
    });

    const blob = blobs.get(dirPath);
    if (blob !== undefined) {
      return respond(200, { type: 'file', path: dirPath, ...blob });
    }
    if (!dirs.has(dirPath)) return respond(404, { message: 'Not Found' });

    const children = new Map<string, Record<string, unknown>>();
    for (const [path, meta] of blobs) {
      const slash = path.lastIndexOf('/');
      const parent = slash === -1 ? '' : path.slice(0, slash);
      if (parent !== dirPath) continue;
      children.set(nameOf(path), { type: 'file', name: nameOf(path), path, ...meta });
    }
    for (const dir of dirs) {
      const slash = dir.lastIndexOf('/');
      const parent = slash === -1 ? '' : dir.slice(0, slash);
      if (parent !== dirPath) continue;
      children.set(nameOf(dir), { type: 'dir', name: nameOf(dir), path: dir });
    }
    const entries = [...children.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, entry]) => entry);
    return respond(200, entries);
  };

  const requests: ProviderHttpRequest[] = [];
  const request: ProviderHttpFn = async (req) => {
    requests.push(req);
    const dirPath = decodedContentsPath(req.url);
    const base = defaultResponse(req, dirPath);
    const override = options.onRequest?.(req, { dirPath });
    if (override === undefined) return base;
    return {
      status: override.status ?? base.status,
      headers: override.headers ?? base.headers,
      body: override.body ?? base.body,
      url: override.url ?? req.url,
    };
  };
  return { request, requests };
}

function provider(request: ProviderHttpFn): GitHubRestProvider {
  return new GitHubRestProvider({
    owner: 'o',
    repo: 'r',
    credentials: { getToken: async () => 'ghp_example' },
    apiBaseUrl: API,
    request,
    id: 'github-rest:test',
  });
}

test('S-12 / AUDIT-H1：多级目录递归完整列举，key 集合与假服务真实树完全一致', async () => {
  const files: Record<string, string> = {
    [`${PREFIX}/a.json`]: 'a',
    [`${PREFIX}/sub/b.json`]: 'b',
    [`${PREFIX}/sub/deep/c.json`]: 'c',
    [`${PREFIX}/other/nested/d.bin`]: 'd',
    'outside.json': 'outside',
    'dsh-sync-v2/other-e/ignored.json': 'ignored',
  };
  const { request, requests } = createFakeContentsServer(files);
  const p = provider(request);
  const outcome = await p.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;

  const expectedKeys = Object.keys(files)
    .filter((path) => path.startsWith(`${PREFIX}/`))
    .map((path) => path.slice(PREFIX.length + 1))
    .sort();
  assert.deepEqual(outcome.objects.map((o) => o.key), expectedKeys);
  for (const object of outcome.objects) {
    const content = files[`${PREFIX}/${object.key}`];
    assert.ok(content !== undefined);
    const meta = metaOf(content);
    assert.equal(object.version, meta.sha);
    assert.equal(object.size, meta.size);
  }
  // 每个目录恰好 GET 一次，没有写请求，也没有越过对象根的请求。
  const expectedDirs = [PREFIX, `${PREFIX}/other`, `${PREFIX}/other/nested`, `${PREFIX}/sub`, `${PREFIX}/sub/deep`].sort();
  assert.deepEqual(requests.map((r) => decodedContentsPath(r.url)).sort(), expectedDirs);
  assert.ok(requests.every((r) => r.method === 'GET'));

  // 冻结契约入口返回同样的集合。
  assert.deepEqual((await p.list('')).map((o) => o.key), expectedKeys);
});

test('S-12：prefix 只递归该子树，返回完整逻辑 key', async () => {
  const files: Record<string, string> = {
    [`${PREFIX}/a.json`]: 'a',
    [`${PREFIX}/sub/b.json`]: 'b',
    [`${PREFIX}/sub/deep/c.json`]: 'c',
    [`${PREFIX}/other/x.json`]: 'x',
  };
  const { request, requests } = createFakeContentsServer(files);
  const p = provider(request);
  const outcome = await p.listDetailed('sub');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;
  assert.deepEqual(outcome.objects.map((o) => o.key), ['sub/b.json', 'sub/deep/c.json']);
  assert.deepEqual(
    requests.map((r) => decodedContentsPath(r.url)).sort(),
    [`${PREFIX}/sub`, `${PREFIX}/sub/deep`],
  );
});

test('S-12：不存在对象根=missing，显式空目录=ok([])，两者不混淆', async () => {
  const absent = createFakeContentsServer({ 'README.md': 'r' });
  const absentProvider = provider(absent.request);
  assert.equal((await absentProvider.listDetailed('')).kind, 'missing');
  await assert.rejects(absentProvider.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-missing');
    return true;
  });

  const empty = createFakeContentsServer({}, { explicitDirs: [PREFIX] });
  const emptyProvider = provider(empty.request);
  const emptyOutcome = await emptyProvider.listDetailed('');
  assert.equal(emptyOutcome.kind, 'ok');
  if (emptyOutcome.kind === 'ok') assert.deepEqual(emptyOutcome.objects, []);
  assert.deepEqual(await emptyProvider.list(''), []);

  const rootOnly = createFakeContentsServer({ [`${PREFIX}/a.json`]: 'a' });
  assert.equal((await provider(rootOnly.request).listDetailed('nope')).kind, 'missing');
});

test('S-12：子目录在递归中消失报 corrupt，不返回已列出的部分结果', async () => {
  const files: Record<string, string> = {
    [`${PREFIX}/a.json`]: 'a',
    [`${PREFIX}/sub/b.json`]: 'b',
  };
  const server = createFakeContentsServer(files, {
    onRequest: (req, { dirPath }) => {
      if (dirPath === `${PREFIX}/sub`) {
        return { status: 404, body: jsonBytes({ message: 'Not Found' }) };
      }
      return undefined;
    },
  });
  const p = provider(server.request);
  const outcome = await p.listDetailed('');
  assert.equal(outcome.kind, 'corrupt');
  if (outcome.kind === 'corrupt') assert.equal(outcome.reason, 'directory-missing');
  await assert.rejects(p.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });
});

test('S-12：损坏/截断/超限/未知条目类型响应报 corrupt，绝不返回 ok([])', async () => {
  const tree = { [`${PREFIX}/a.json`]: 'a' };

  const malformed = createFakeContentsServer(tree, {
    onRequest: () => ({ status: 200, body: new TextEncoder().encode('{not-json') }),
  });
  const malformedOutcome = await provider(malformed.request).listDetailed('');
  assert.equal(malformedOutcome.kind, 'corrupt');
  if (malformedOutcome.kind === 'corrupt') assert.equal(malformedOutcome.reason, 'malformed-json');
  await assert.rejects(provider(malformed.request).list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });

  const truncated = createFakeContentsServer(tree, {
    onRequest: () => ({ status: 200, body: jsonBytes({ truncated: true }) }),
  });
  const truncatedOutcome = await provider(truncated.request).listDetailed('');
  assert.equal(truncatedOutcome.kind, 'corrupt');
  if (truncatedOutcome.kind === 'corrupt') assert.equal(truncatedOutcome.reason, 'truncated-response');

  // GitHub 对超过 1,000 条目的目录返回 403 并在 message 中说明上限。
  const capped = createFakeContentsServer(tree, {
    onRequest: () => ({
      status: 403,
      body: jsonBytes({
        message: 'This API returns a maximum of 1,000 entries per directory. To list more than 1,000 entries, use the Git Trees API.',
      }),
    }),
  });
  const cappedOutcome = await provider(capped.request).listDetailed('');
  assert.equal(cappedOutcome.kind, 'corrupt');
  if (cappedOutcome.kind === 'corrupt') assert.equal(cappedOutcome.reason, 'directory-listing-truncated');

  const unknownType = createFakeContentsServer(tree, {
    onRequest: () => ({
      status: 200,
      body: jsonBytes([{ type: 'symlink', path: `${PREFIX}/a.json`, sha: 'sha-link', size: 1 }]),
    }),
  });
  const unknownTypeOutcome = await provider(unknownType.request).listDetailed('');
  assert.equal(unknownTypeOutcome.kind, 'corrupt');
  if (unknownTypeOutcome.kind === 'corrupt') assert.equal(unknownTypeOutcome.reason, 'unsupported-entry-type');

  const badEntry = createFakeContentsServer(tree, {
    onRequest: () => ({ status: 200, body: jsonBytes([{ type: 'file', path: `${PREFIX}/a.json`, sha: 7 }]) }),
  });
  const badEntryOutcome = await provider(badEntry.request).listDetailed('');
  assert.equal(badEntryOutcome.kind, 'corrupt');
  if (badEntryOutcome.kind === 'corrupt') assert.equal(badEntryOutcome.reason, 'entry-sha-invalid');
});

test('S-12：Link rel=next 分页被完整跟随，合并后集合与真实树一致', async () => {
  const files: Record<string, string> = {
    [`${PREFIX}/a.json`]: 'a',
    [`${PREFIX}/b.json`]: 'b',
    [`${PREFIX}/sub/c.json`]: 'c',
  };
  const pageUrl = (page: number): string => `${API}/repos/o/r/contents/${PREFIX}?page=${page}`;
  const server = createFakeContentsServer(files, {
    onRequest: (req, { dirPath }) => {
      if (dirPath !== PREFIX) return undefined;
      const page = new URL(req.url).searchParams.get('page');
      if (page === null) {
        return {
          status: 200,
          headers: { Link: `<${pageUrl(2)}>; rel="next", <${pageUrl(2)}>; rel="last"` },
          body: jsonBytes([fileEntry(`${PREFIX}/a.json`, 'a'), dirEntry(`${PREFIX}/sub`)]),
        };
      }
      if (page === '2') {
        return {
          status: 200,
          body: jsonBytes([fileEntry(`${PREFIX}/b.json`, 'b')]),
        };
      }
      return { status: 404, body: jsonBytes({ message: 'Not Found' }) };
    },
  });
  const p = provider(server.request);
  const outcome = await p.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;
  assert.deepEqual(outcome.objects.map((o) => o.key), ['a.json', 'b.json', 'sub/c.json']);
  const rootPages = server.requests
    .filter((r) => decodedContentsPath(r.url) === PREFIX)
    .map((r) => new URL(r.url).searchParams.get('page') ?? '1');
  assert.deepEqual(rootPages.sort(), ['1', '2']);
});

test('S-12：分页未完成/链接非法/跨源/循环报 corrupt，不返回部分结果也不外发请求', async () => {
  const tree = { [`${PREFIX}/a.json`]: 'a' };

  const incomplete = createFakeContentsServer(tree, {
    onRequest: (req) => {
      const page = new URL(req.url).searchParams.get('page');
      if (page === null) {
        return {
          status: 200,
          headers: { Link: `<${API}/repos/o/r/contents/${PREFIX}?page=2>; rel="next"` },
          body: jsonBytes([fileEntry(`${PREFIX}/a.json`, 'a')]),
        };
      }
      return { status: 500, body: jsonBytes({ message: 'boom' }) };
    },
  });
  const incompleteOutcome = await provider(incomplete.request).listDetailed('');
  assert.equal(incompleteOutcome.kind, 'corrupt');
  if (incompleteOutcome.kind === 'corrupt') assert.equal(incompleteOutcome.reason, 'pagination-page-failed');

  const invalidLink = createFakeContentsServer(tree, {
    onRequest: () => ({
      status: 200,
      headers: { Link: 'not-a-link' },
      body: jsonBytes([fileEntry(`${PREFIX}/a.json`, 'a')]),
    }),
  });
  const invalidLinkOutcome = await provider(invalidLink.request).listDetailed('');
  assert.equal(invalidLinkOutcome.kind, 'corrupt');
  if (invalidLinkOutcome.kind === 'corrupt') assert.equal(invalidLinkOutcome.reason, 'pagination-link-invalid');

  const crossOrigin = createFakeContentsServer(tree, {
    onRequest: () => ({
      status: 200,
      headers: { Link: '<https://evil.example/next>; rel="next"' },
      body: jsonBytes([fileEntry(`${PREFIX}/a.json`, 'a')]),
    }),
  });
  const crossOriginRequests: ProviderHttpRequest[] = [];
  const crossOriginProvider = provider(async (req) => {
    crossOriginRequests.push(req);
    return crossOrigin.request(req);
  });
  const crossOriginOutcome = await crossOriginProvider.listDetailed('');
  assert.equal(crossOriginOutcome.kind, 'corrupt');
  if (crossOriginOutcome.kind === 'corrupt') assert.equal(crossOriginOutcome.reason, 'pagination-origin-mismatch');
  assert.ok(crossOriginRequests.every((r) => new URL(r.url).origin === API));

  const looping = createFakeContentsServer(tree, {
    onRequest: (req) => ({
      status: 200,
      headers: { Link: `<${req.url}>; rel="next"` },
      body: jsonBytes([fileEntry(`${PREFIX}/a.json`, 'a')]),
    }),
  });
  const loopingOutcome = await provider(looping.request).listDetailed('');
  assert.equal(loopingOutcome.kind, 'corrupt');
  if (loopingOutcome.kind === 'corrupt') assert.equal(loopingOutcome.reason, 'pagination-loop');
  assert.equal(looping.requests.length, 1);
});

test('S-12：目录深度与目录数量超限报 corrupt，不静默截断', async () => {
  const segments = Array.from({ length: GITHUB_REST_LIST_DEPTH_LIMIT + 1 }, (_, i) => `d${i + 1}`);
  const deep = createFakeContentsServer({
    [`${PREFIX}/${segments.join('/')}/leaf.json`]: 'leaf',
  });
  const deepOutcome = await provider(deep.request).listDetailed('');
  assert.equal(deepOutcome.kind, 'corrupt');
  if (deepOutcome.kind === 'corrupt') assert.equal(deepOutcome.reason, 'listing-depth-exceeded');
  assert.ok(deep.requests.length <= GITHUB_REST_LIST_DEPTH_LIMIT + 2);

  const wideFiles: Record<string, string> = {};
  for (let i = 0; i < GITHUB_REST_LIST_MAX_DIRECTORIES; i += 1) {
    wideFiles[`${PREFIX}/dir-${i}/file.txt`] = 'x';
  }
  const wide = createFakeContentsServer(wideFiles);
  const wideOutcome = await provider(wide.request).listDetailed('');
  assert.equal(wideOutcome.kind, 'corrupt');
  if (wideOutcome.kind === 'corrupt') assert.equal(wideOutcome.reason, 'listing-limit-exceeded');
});

test('S-12：列举 HTTP 失败保持既有分类，不伪装成空列表或 corrupt', async () => {
  const tree = { [`${PREFIX}/a.json`]: 'a' };

  const rateLimited = createFakeContentsServer(tree, {
    onRequest: () => ({ status: 403, headers: { 'x-ratelimit-remaining': '0' }, body: jsonBytes({ message: 'rate limited' }) }),
  });
  await assert.rejects(provider(rateLimited.request).listDetailed(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'rate-limited');
    assert.equal(err.retryable, true);
    assert.equal(err.status, 403);
    return true;
  });

  const forbidden = createFakeContentsServer(tree, {
    onRequest: () => ({ status: 403, body: jsonBytes({ message: 'Forbidden' }) }),
  });
  await assert.rejects(provider(forbidden.request).listDetailed(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'auth');
    assert.equal(err.retryable, false);
    assert.equal(err.code, undefined);
    return true;
  });

  const serverError = createFakeContentsServer(tree, {
    onRequest: () => ({ status: 500, body: jsonBytes({ message: 'boom' }) }),
  });
  await assert.rejects(provider(serverError.request).listDetailed(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'server');
    assert.equal(err.retryable, true);
    return true;
  });
});
