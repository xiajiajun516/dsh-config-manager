/**
 * REST provider 测试（WS-C）。
 *
 * 钉三件事：
 *   1. 能力随配置变化且**不虚报**：没配 listUrl 就没有 list；没显式开启 conditionalWrite 就不发条件头；
 *   2. R-03 三态 list：404 = missing、坏 JSON / 形状不对 = corrupt，绝不返回空数组冒充；
 *   3. 条件写的真假边界：开启时才发 If-Match（带引号），412/409/423 → conflict；
 *      未开启时带 ifMatch 删除直接报能力边界（删除不可逆，不做假成功）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { RestProvider } from './rest-provider.ts';
import type { RestProviderOptions } from './rest-provider.ts';
import { createProviderHttp } from './http.ts';
import type {
  ProviderHttpFn,
  ProviderHttpRequest,
  ProviderHttpResponse,
  ProviderHttpTransport,
} from './http.ts';

function scripted(handler: (req: ProviderHttpRequest) => Partial<ProviderHttpResponse>): {
  request: ProviderHttpFn;
  seen: ProviderHttpRequest[];
} {
  const seen: ProviderHttpRequest[] = [];
  const request: ProviderHttpFn = async (req) => {
    seen.push(req);
    const partial = handler(req);
    return {
      status: partial.status ?? 200,
      headers: partial.headers ?? {},
      body: partial.body ?? new Uint8Array(),
      url: req.url,
    };
  };
  return { request, seen };
}

const BASE = 'https://rest.example.com/objects';
const LIST_URL = 'https://rest.example.com/list';

function provider(request: ProviderHttpFn, extra: Partial<RestProviderOptions> = {}): RestProvider {
  return new RestProvider({ baseUrl: BASE, listUrl: LIST_URL, request, id: 'rest:test', ...extra });
}

test('能力随配置变化：有/无 listUrl、有/无条件写', () => {
  const noop = scripted(() => ({ status: 200 })).request;
  const minimal = new RestProvider({ baseUrl: BASE, request: noop });
  assert.deepEqual([...minimal.capabilities].sort(), ['delete', 'object-version', 'read', 'write']);

  const full = provider(noop, { conditionalWrite: true });
  assert.deepEqual(
    [...full.capabilities].sort(),
    ['conditional-write', 'delete', 'list', 'object-version', 'read', 'write'],
  );
});

test('R-03 三态 list：objects/keys 两种载荷都认，404 = missing，坏载荷 = corrupt', async () => {
  const ok = provider(
    scripted(() => ({
      status: 200,
      body: new TextEncoder().encode(
        JSON.stringify({ objects: [{ key: 'a.json', size: 3, version: 'v1' }, { key: 'b.json' }] }),
      ),
    })).request,
  );
  const outcome = await ok.listDetailed('m/');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind === 'ok') {
    assert.deepEqual(outcome.objects.map((o) => o.key), ['a.json', 'b.json']);
    assert.equal(outcome.objects[0]?.version, 'v1');
  }

  const keysOnly = provider(
    scripted(() => ({ status: 200, body: new TextEncoder().encode(JSON.stringify({ keys: ['x.json'] })) })).request,
  );
  const keysOutcome = await keysOnly.listDetailed('');
  assert.equal(keysOutcome.kind, 'ok');
  if (keysOutcome.kind === 'ok') assert.deepEqual(keysOutcome.objects.map((o) => o.key), ['x.json']);

  const missing = provider(scripted(() => ({ status: 404 })).request);
  assert.equal((await missing.listDetailed('')).kind, 'missing');
  await assert.rejects(missing.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-missing');
    return true;
  });

  const corrupt = provider(
    scripted(() => ({ status: 200, body: new TextEncoder().encode('{"a":1}') })).request,
  );
  const corruptOutcome = await corrupt.listDetailed('');
  assert.equal(corruptOutcome.kind, 'corrupt');
  if (corruptOutcome.kind === 'corrupt') assert.equal(corruptOutcome.reason, 'objects-missing');
  await assert.rejects(corrupt.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });

  const notJson = provider(scripted(() => ({ status: 200, body: new TextEncoder().encode('nope') })).request);
  const notJsonOutcome = await notJson.listDetailed('');
  assert.equal(notJsonOutcome.kind, 'corrupt');
  if (notJsonOutcome.kind === 'corrupt') assert.equal(notJsonOutcome.reason, 'malformed-json');

  const noListUrl = new RestProvider({ baseUrl: BASE, request: scripted(() => ({ status: 200 })).request });
  await assert.rejects(noListUrl.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'provider-unsupported');
    return true;
  });
});

test('条件写：开启时 If-Match 带引号、版本取自响应头；412 → conflict', async () => {
  const { request, seen } = scripted(() => ({ status: 200, headers: { etag: 'v9' } }));
  const p = provider(request, { conditionalWrite: true });
  const ref = await p.write('a.json', new TextEncoder().encode('abc'), { ifMatch: 'v8' });
  assert.equal(ref.version, 'v9');
  const put = seen.find((r) => r.method === 'PUT');
  assert.ok(put);
  assert.equal(put.headers?.['if-match'], '"v8"');

  const stale = provider(scripted(() => ({ status: 412 })).request, { conditionalWrite: true });
  await assert.rejects(stale.write('a.json', new TextEncoder().encode('abc'), { ifMatch: 'v8' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'conflict');
    return true;
  });
});

test('未声明条件写：不发条件头，带 ifMatch 删除报能力边界', async () => {
  const { request, seen } = scripted(() => ({ status: 200 }));
  const p = provider(request);
  await p.write('a.json', new TextEncoder().encode('abc'), { ifMatch: 'v8' });
  const put = seen.find((r) => r.method === 'PUT');
  assert.ok(put);
  assert.equal(put.headers?.['if-match'], undefined, '端点没声明支持，就不得发条件头');

  await assert.rejects(p.remove('a.json', { ifMatch: 'v8' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'provider-unsupported');
    return true;
  });
});

test('版本与端到端复核：HEAD 的 ETag 去引号；checkIntegrity 三分支', async () => {
  const body = new TextEncoder().encode('payload');
  const p = provider(
    scripted((req) => {
      if (req.method === 'HEAD') return { status: 200, headers: { etag: '"v1"' } };
      if (req.method === 'GET') return { status: 200, body };
      return { status: 200 };
    }).request,
  );
  assert.equal(await p.getVersion('a.json'), 'v1');

  const expected = (await import('../core/handlers/conflict.ts')).hashBytes(body);
  assert.equal(await p.checkIntegrity({ key: 'a.json' }, expected), 'ok');
  const other = (await import('../core/handlers/conflict.ts')).hashBytes(new TextEncoder().encode('x'));
  assert.equal(await p.checkIntegrity({ key: 'a.json' }, other), 'mismatch');

  const gone = provider(scripted(() => ({ status: 404 })).request);
  assert.equal(await gone.getVersion('a.json'), undefined);
  assert.equal(await gone.checkIntegrity({ key: 'a.json' }, expected), 'missing');
});

/** 构造底层 requestOnce 返回形状（供 createProviderHttp 注入）。 */
function transportResponse(
  status: number,
  headers: Record<string, string> = {},
  body = '',
): Awaited<ReturnType<ProviderHttpTransport>> {
  return {
    status,
    statusText: '',
    headers: new Headers(headers),
    body: Buffer.from(body, 'utf8'),
  };
}

test('S-27：REST extraHeaders 自定义认证头跨域重定向被剥离，同源保留，最终请求 URL 正确', async () => {
  const crossCalls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  const crossTransport: ProviderHttpTransport = async (opts) => {
    crossCalls.push({
      url: opts.url,
      method: opts.method ?? 'GET',
      headers: { ...(opts.headers ?? {}) },
    });
    if (crossCalls.length === 1) {
      return transportResponse(302, { Location: 'https://cdn.example.net/list' });
    }
    return transportResponse(200, {}, JSON.stringify({ objects: [{ key: 'a.json' }] }));
  };
  const cross = new RestProvider({
    baseUrl: BASE,
    listUrl: LIST_URL,
    request: createProviderHttp(crossTransport),
    id: 'rest:test',
    headers: {
      'X-Auth': 'custom-auth-secret',
      'X-API-Key': 'api-key-secret',
      Cookie: 'sid=rest-secret',
    },
    credentials: { getToken: async () => 'ghp_secret' },
  });
  await cross.connect();
  const crossOutcome = await cross.listDetailed('');
  assert.equal(crossOutcome.kind, 'ok');
  assert.equal(crossCalls.length, 2);
  assert.equal(crossCalls[0]?.headers['X-Auth'], 'custom-auth-secret', '首跳确实带自定义认证头');
  assert.equal(crossCalls[0]?.headers['Authorization'], 'Bearer ghp_secret');
  assert.equal(crossCalls[1]?.url, 'https://cdn.example.net/list', '跨域目标请求 URL 正确');
  const crossLower = Object.fromEntries(
    Object.entries(crossCalls[1]?.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
  );
  for (const name of ['authorization', 'cookie', 'x-auth', 'x-api-key']) {
    assert.equal(crossLower[name], undefined, `跨域 REST 请求不得带 ${name}`);
  }
  assert.equal(JSON.stringify(crossLower).includes('secret'), false);
  assert.equal(crossLower['accept'], 'application/json', '非敏感请求头仍可透传');

  const sameCalls: Array<{ url: string; headers: Record<string, string> }> = [];
  const sameTransport: ProviderHttpTransport = async (opts) => {
    sameCalls.push({ url: opts.url, headers: { ...(opts.headers ?? {}) } });
    if (sameCalls.length === 1) {
      return transportResponse(302, { Location: 'https://rest.example.com/list-v2' });
    }
    return transportResponse(200, {}, JSON.stringify({ objects: [] }));
  };
  const same = new RestProvider({
    baseUrl: BASE,
    listUrl: LIST_URL,
    request: createProviderHttp(sameTransport),
    id: 'rest:test',
    headers: { 'X-Auth': 'custom-auth-secret', 'X-API-Key': 'api-key-secret' },
    credentials: { getToken: async () => 'ghp_secret' },
  });
  await same.connect();
  const sameOutcome = await same.listDetailed('');
  assert.equal(sameOutcome.kind, 'ok');
  assert.equal(sameCalls.length, 2);
  assert.equal(sameCalls[1]?.url, 'https://rest.example.com/list-v2');
  assert.equal(sameCalls[1]?.headers['X-Auth'], 'custom-auth-secret');
  assert.equal(sameCalls[1]?.headers['X-API-Key'], 'api-key-secret');
  assert.equal(sameCalls[1]?.headers['Authorization'], 'Bearer ghp_secret');
});
