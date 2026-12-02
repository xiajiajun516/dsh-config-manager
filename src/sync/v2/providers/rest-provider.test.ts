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
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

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
