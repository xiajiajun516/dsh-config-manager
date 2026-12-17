/**
 * GitHub REST（Contents API）remove 测试。
 *
 * AUDIT-H2 转正（S-19）：原实现把 200 但非对象 / 非法 JSON 的元数据当作「不存在」，
 * 不发 DELETE 就静默成功。本文件用记录请求的假 GitHub Contents 服务断言：
 *   - 损坏 / 非对象 / 非 JSON 元数据抛协议错误，且一个 DELETE 请求都不发、远端树不变；
 *   - 仅 404/410（明确缺失）可以幂等成功；其它 HTTP 失败保持既有错误分类；
 *   - 条件删除的 409/412/422 保持既有 conflict 映射，失败后远端对象仍在；
 *   - 正常删除确实按元数据 sha 发条件 DELETE，最终远端树移除该对象。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { GitHubRestProvider } from './github-rest-provider.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

const API = 'https://api.github.com';
const PREFIX = 'dsh-sync-v2/objects';

const jsonBytes = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const rawBytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const metaOf = (content: string): { sha: string; size: number } => ({
  sha: createHash('sha1').update(content).digest('hex'),
  size: Buffer.byteLength(content, 'utf8'),
});
const pathOf = (url: string): string => {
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
  /** 覆盖某次请求的响应；未覆盖的请求由内存文件树处理。 */
  onRequest?: (req: ProviderHttpRequest, info: { path: string }) => Partial<ProviderHttpResponse> | undefined;
}

/** 内存 GitHub Contents 服务：GET 返回元数据、DELETE 按 sha 条件删除并记录请求。 */
function createFakeContentsService(
  initialFiles: Record<string, string>,
  options: FakeOptions = {},
): { request: ProviderHttpFn; requests: ProviderHttpRequest[]; files: Map<string, string> } {
  const files = new Map<string, string>(Object.entries(initialFiles));
  const requests: ProviderHttpRequest[] = [];
  const request: ProviderHttpFn = async (req) => {
    requests.push(req);
    const method = req.method.toUpperCase();
    const path = pathOf(req.url);
    const respond = (status: number, body: unknown, headers: Record<string, string> = {}): ProviderHttpResponse => ({
      status,
      headers,
      body: jsonBytes(body),
      url: req.url,
    });

    const override = options.onRequest?.(req, { path });
    if (override !== undefined) {
      return {
        status: override.status ?? 200,
        headers: override.headers ?? {},
        body: override.body ?? new Uint8Array(),
        url: override.url ?? req.url,
      };
    }

    if (method === 'GET') {
      const content = files.get(path);
      if (content === undefined) return respond(404, { message: 'Not Found' });
      return respond(200, {
        type: 'file',
        name: path.slice(path.lastIndexOf('/') + 1),
        path,
        ...metaOf(content),
      });
    }

    if (method === 'DELETE') {
      const content = files.get(path);
      if (content === undefined) return respond(404, { message: 'Not Found' });
      let payload: unknown;
      try {
        payload = JSON.parse(new TextDecoder().decode(req.body ?? new Uint8Array()));
      } catch {
        return respond(400, { message: 'Invalid JSON body' });
      }
      const sha = typeof payload === 'object' && payload !== null
        ? (payload as { sha?: unknown }).sha
        : undefined;
      if (typeof sha !== 'string' || sha === '') {
        return respond(422, { message: 'Invalid request: sha is required' });
      }
      if (sha !== metaOf(content).sha) {
        return respond(409, { message: 'sha does not match' });
      }
      files.delete(path);
      return respond(200, { content: null, commit: { sha: 'commit-sha' } });
    }

    return respond(405, { message: 'Method Not Allowed' });
  };
  return { request, requests, files };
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

const sortedEntries = (files: Map<string, string>): [string, string][] => [...files.entries()].sort();

test('S-19 / AUDIT-H2：元数据损坏/非对象/非 JSON 抛协议错误、不发 DELETE、远端树不变', async () => {
  const cases: { name: string; body: Uint8Array }[] = [
    { name: 'malformed-json', body: rawBytes('{not-json') },
    { name: 'json-array', body: jsonBytes([]) },
    { name: 'json-string', body: jsonBytes('oops') },
    { name: 'json-null', body: jsonBytes(null) },
    { name: 'json-number', body: jsonBytes(7) },
    { name: 'sha-wrong-type', body: jsonBytes({ type: 'file', path: `${PREFIX}/a.json`, sha: 123 }) },
    { name: 'sha-empty', body: jsonBytes({ type: 'file', path: `${PREFIX}/a.json`, sha: '   ' }) },
  ];

  for (const testCase of cases) {
    const initial = {
      [`${PREFIX}/a.json`]: 'a',
      [`${PREFIX}/b.json`]: 'b',
    };
    const server = createFakeContentsService(initial, {
      onRequest: (req) => (req.method.toUpperCase() === 'GET' ? { status: 200, body: testCase.body } : undefined),
    });
    const before = sortedEntries(server.files);

    await assert.rejects(provider(server.request).remove('a.json'), (err: unknown) => {
      assert.ok(isSyncTransportError(err), `${testCase.name}: 应为 SyncTransportError`);
      assert.equal(err.kind, 'protocol', `${testCase.name}: kind`);
      assert.equal(err.retryable, false, `${testCase.name}: retryable`);
      assert.equal(err.code, undefined, `${testCase.name}: 不新增未登记错误码`);
      return true;
    });

    assert.equal(
      server.requests.filter((r) => r.method.toUpperCase() === 'DELETE').length,
      0,
      `${testCase.name}: 不得发出 DELETE`,
    );
    assert.ok(server.requests.every((r) => r.method.toUpperCase() === 'GET'), `${testCase.name}: 只有元数据 GET`);
    assert.deepEqual(sortedEntries(server.files), before, `${testCase.name}: 远端树必须保持不变`);
  }
});

test('S-19：仅明确缺失（404/410）幂等成功且不发 DELETE；显式 ifMatch 遇 404 也幂等', async () => {
  const missing = createFakeContentsService({});
  await provider(missing.request).remove('missing.json');
  assert.deepEqual(missing.requests.map((r) => r.method.toUpperCase()), ['GET']);
  assert.equal(missing.files.size, 0);

  const gone410 = createFakeContentsService({ [`${PREFIX}/a.json`]: 'a' }, {
    onRequest: (req) => (req.method.toUpperCase() === 'GET' ? { status: 410, body: jsonBytes({ message: 'Gone' }) } : undefined),
  });
  await provider(gone410.request).remove('a.json');
  assert.deepEqual(gone410.requests.map((r) => r.method.toUpperCase()), ['GET']);
  assert.deepEqual([...gone410.files.keys()], [`${PREFIX}/a.json`]);

  const deleteMissing = createFakeContentsService({});
  await provider(deleteMissing.request).remove('missing.json', { ifMatch: 'old-sha' });
  assert.deepEqual(deleteMissing.requests.map((r) => r.method.toUpperCase()), ['DELETE']);
  assert.equal(deleteMissing.files.size, 0);
});

test('S-19：取元数据遇非缺失错误保持分类（401/500）且不发 DELETE', async () => {
  const initial = { [`${PREFIX}/a.json`]: 'a' };

  const unauthorized = createFakeContentsService(initial, {
    onRequest: () => ({ status: 401, body: jsonBytes({ message: 'Bad credentials' }) }),
  });
  await assert.rejects(provider(unauthorized.request).remove('a.json'), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'auth');
    assert.equal(err.retryable, false);
    assert.equal(err.status, 401);
    return true;
  });
  assert.deepEqual(unauthorized.requests.map((r) => r.method.toUpperCase()), ['GET']);
  assert.deepEqual(sortedEntries(unauthorized.files), sortedEntries(new Map(Object.entries(initial))));

  const serverError = createFakeContentsService(initial, {
    onRequest: () => ({ status: 500, body: jsonBytes({ message: 'boom' }) }),
  });
  await assert.rejects(provider(serverError.request).remove('a.json'), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'server');
    assert.equal(err.retryable, true);
    assert.equal(err.status, 500);
    return true;
  });
  assert.deepEqual(serverError.requests.map((r) => r.method.toUpperCase()), ['GET']);
  assert.equal(serverError.files.get(`${PREFIX}/a.json`), 'a');
});

test('S-19：隐式删除先 GET 元数据再按当前 sha 发条件 DELETE，最终远端树只移除目标对象', async () => {
  const initial = {
    [`${PREFIX}/a.json`]: 'a',
    [`${PREFIX}/b.json`]: 'b',
  };
  const server = createFakeContentsService(initial);
  await provider(server.request).remove('a.json');

  assert.deepEqual(server.requests.map((r) => r.method.toUpperCase()), ['GET', 'DELETE']);
  const del = server.requests.find((r) => r.method.toUpperCase() === 'DELETE');
  assert.ok(del !== undefined);
  const payload = JSON.parse(new TextDecoder().decode(del.body)) as Record<string, unknown>;
  assert.equal(payload.sha, metaOf('a').sha);
  assert.deepEqual([...server.files.keys()], [`${PREFIX}/b.json`]);
  assert.equal(server.files.get(`${PREFIX}/b.json`), 'b');
});

test('S-19：显式 ifMatch 直接条件删除（不先 GET），sha 不符返回 conflict 且远端树不变', async () => {
  const initial = { [`${PREFIX}/a.json`]: 'a' };

  const success = createFakeContentsService(initial);
  await provider(success.request).remove('a.json', { ifMatch: metaOf('a').sha });
  assert.deepEqual(success.requests.map((r) => r.method.toUpperCase()), ['DELETE']);
  assert.equal(success.files.size, 0);

  for (const status of [409, 412, 422]) {
    const conflict = createFakeContentsService(initial);
    await assert.rejects(
      provider(conflict.request).remove('a.json', { ifMatch: 'stale-sha' }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'conflict', `HTTP ${status}: kind`);
        assert.equal(err.code, 'provider-conflict', `HTTP ${status}: code`);
        assert.equal(err.status, 412, `HTTP ${status}: providerConflict 的既有状态映射`);
        assert.equal(err.retryable, false, `HTTP ${status}: retryable`);
        return true;
      },
    );
    assert.deepEqual(
      conflict.requests.map((r) => r.method.toUpperCase()),
      ['DELETE'],
      `HTTP ${status}: 不得追加 GET 或重试`,
    );
    assert.equal(conflict.files.get(`${PREFIX}/a.json`), 'a', `HTTP ${status}: 远端对象仍在`);
  }
});

test('S-19：显式 ifMatch 删除收到 409/412/422 映射 conflict，收到 404 幂等成功', async () => {
  const initial = { [`${PREFIX}/a.json`]: 'a' };

  for (const status of [409, 412, 422]) {
    const server = createFakeContentsService(initial, {
      onRequest: (req) => (req.method.toUpperCase() === 'DELETE' ? { status, body: jsonBytes({ message: 'sha mismatch' }) } : undefined),
    });
    await assert.rejects(provider(server.request).remove('a.json', { ifMatch: metaOf('a').sha }), (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      assert.equal(err.code, 'provider-conflict');
      assert.equal(err.status, 412);
      return true;
    });
    assert.deepEqual(server.requests.map((r) => r.method.toUpperCase()), ['DELETE']);
    assert.equal(server.files.get(`${PREFIX}/a.json`), 'a');
  }

  const missingDelete = createFakeContentsService(initial, {
    onRequest: (req) => (req.method.toUpperCase() === 'DELETE' ? { status: 404, body: jsonBytes({ message: 'Not Found' }) } : undefined),
  });
  await provider(missingDelete.request).remove('a.json', { ifMatch: metaOf('a').sha });
  assert.deepEqual(missingDelete.requests.map((r) => r.method.toUpperCase()), ['DELETE']);
  assert.equal(missingDelete.files.get(`${PREFIX}/a.json`), 'a');
});
