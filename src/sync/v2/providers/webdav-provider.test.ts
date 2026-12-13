/**
 * WebDAV provider 测试（WS-C）。
 *
 * 两个判据：R-03 的三态 list（ok / corrupt / missing，索引缺失不得当空）与
 * 真条件写（`If-Match` 必须真的下发，412 必须变成 conflict）。
 * 全部走注入的 HTTP 桩，不碰网络。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { hashBytes } from '../core/handlers/conflict.ts';
import { isSyncTransportError } from '../../transport.ts';
import { WebDavProvider } from './webdav-provider.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

/** 构造一个按脚本回答的 HTTP 桩，并记录收到的请求。 */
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

/** 构造 provider（基地址固定，便于断言 href 归位）。 */
function makeWebDav(request: ProviderHttpFn): WebDavProvider {
  return new WebDavProvider({ baseUrl: 'http://dav.test/dsh/', request });
}

/** 一段合法的 multistatus（含自指集合条目 + 两个文件）。 */
const MULTISTATUS_OK = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dsh/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dsh/manifest.json</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>42</d:getcontentlength>
      <d:getetag>"m1"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dsh/objects/a%20b.json</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>7</d:getcontentlength>
      <d:getetag>"o1"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  </d:response>
</d:multistatus>`;

test('能力声明如实：条件写与对象版本都有，加密不声明', () => {
  const provider = makeWebDav(scripted(() => ({ status: 207 })).request);
  assert.deepEqual([...provider.capabilities].sort(), [
    'conditional-write',
    'delete',
    'list',
    'object-version',
    'read',
    'write',
  ]);
  assert.equal(provider.capabilities.has('encryption'), false);
  assert.equal(provider.capabilities.has('atomic-batch'), false);
});

test('R-03 三态 list：ok 时按基地址归位 key、带 size 与 ETag 版本', async () => {
  const { request } = scripted(() => ({
    status: 207,
    headers: { 'content-type': 'application/xml' },
    body: new TextEncoder().encode(MULTISTATUS_OK),
  }));
  const provider = makeWebDav(request);
  const outcome = await provider.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;
  assert.deepEqual(
    outcome.objects.map((o) => o.key),
    ['manifest.json', 'objects/a b.json'],
  );
  assert.equal(outcome.objects[0]?.size, 42);
  assert.equal(outcome.objects[0]?.version, 'm1', 'ETag 去引号后作为版本令牌');
  assert.equal(outcome.objects[1]?.version, 'o1');
});

test('R-03 三态 list：404 是 missing，且 list() 抛可用错误而不是空数组', async () => {
  const provider = makeWebDav(scripted(() => ({ status: 404 })).request);
  const outcome = await provider.listDetailed('');
  assert.equal(outcome.kind, 'missing');
  await assert.rejects(provider.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-missing');
    return true;
  });
});

test('R-03 三态 list：响应解不出结构时报 corrupt，绝不降级成空列表', async () => {
  const provider = makeWebDav(
    scripted(() => ({
      status: 207,
      body: new TextEncoder().encode('<html><body>proxy error</body></html>'),
    })).request,
  );
  const outcome = await provider.listDetailed('');
  assert.equal(outcome.kind, 'corrupt');
  if (outcome.kind === 'corrupt') assert.equal(outcome.reason, 'malformed-multistatus');

  await assert.rejects(provider.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });
});

test('条件写真的下发 If-Match，412 变成 conflict', async () => {
  const ok = scripted(() => ({ status: 201, headers: { ETag: '"v9"' } }));
  const provider = makeWebDav(ok.request);
  const ref = await provider.write('objects/a.json', new TextEncoder().encode('x'), { ifMatch: 'v8' });
  assert.equal(ref.version, 'v9');
  const put = ok.seen.find((r) => r.method === 'PUT');
  assert.ok(put, '必须发出 PUT');
  assert.equal(put.headers?.['If-Match'], '"v8"');

  const stale = makeWebDav(
    scripted((req) => (req.method === 'MKCOL' ? { status: 201 } : { status: 412 })).request,
  );
  await assert.rejects(
    () => stale.write('objects/a.json', new TextEncoder().encode('x'), { ifMatch: 'old' }),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      return true;
    },
  );
});

test('版本与复核：HEAD 取 ETag，404 视为未知，hash 不符报 mismatch', async () => {
  const provider = makeWebDav(
    scripted((req) => {
      if (req.method === 'HEAD') return { status: 200, headers: { etag: 'W/"abc"' } };
      if (req.method === 'GET') return { status: 200, body: new TextEncoder().encode('hello') };
      return { status: 404 };
    }).request,
  );
  assert.equal(await provider.getVersion('objects/a.json'), 'abc', '弱 ETag 也要剥掉 W/ 与引号');

  const missing = makeWebDav(scripted(() => ({ status: 404 })).request);
  assert.equal(await missing.getVersion('objects/a.json'), undefined);

  const verdict = await provider.checkIntegrity(
    { key: 'objects/a.json' },
    hashBytes(new TextEncoder().encode('hello')),
  );
  assert.equal(verdict, 'ok');
  const mismatch = await provider.checkIntegrity(
    { key: 'objects/a.json' },
    hashBytes(new TextEncoder().encode('other')),
  );
  assert.equal(mismatch, 'mismatch');
});

test('读不到的对象归 notfound，read 之外的 5xx 归可重试', async () => {
  const provider = makeWebDav(
    scripted((req) => (req.method === 'GET' ? { status: 503 } : { status: 200 })).request,
  );
  await assert.rejects(provider.read({ key: 'a.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'server');
    assert.equal(err.retryable, true);
    return true;
  });

  const notFound = makeWebDav(scripted(() => ({ status: 404 })).request);
  await assert.rejects(notFound.read({ key: 'a.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'notfound');
    return true;
  });
  assert.equal(await notFound.checkIntegrity({ key: 'a.json' }, hashBytes(new Uint8Array())), 'missing');
});

test('BUG-26：WebDAV DELETE 返回 207 Multi-Status（部分失败）必须报 conflict，绝不当删除成功', async () => {
  const provider = makeWebDav(scripted(() => ({ status: 207 })).request);
  await assert.rejects(
    () => provider.remove('objects/locked.json'),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'conflict',
  );
});
