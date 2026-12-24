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

/** 构造包含自指根条目与一个恶意 href 的 multistatus。 */
function multistatusWithHref(href: string, collection: boolean): string {
  const resourceType = collection ? '<d:collection/>' : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dsh/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>${href}</d:href>
    <d:propstat><d:prop><d:resourcetype>${resourceType}</d:resourcetype></d:prop></d:propstat>
  </d:response>
</d:multistatus>`;
}

test('S-21：恶意 href（编码 .. / 斜杠 / 跨域 / file:）被拒，无请求发往逃逸 URL', async () => {
  const malicious: Array<{ href: string; collection?: boolean }> = [
    { href: '/dsh/..%2Fevil.json' },
    { href: '/dsh/%2e%2e/evil.json' },
    { href: '/dsh/sub/%2e%2e%2fevil.json' },
    { href: '/dsh/a%2Fb.json' },
    { href: '/dsh/objects%2F..%2F..%2Fevil.json' },
    { href: '/dsh/..%2Fsub/', collection: true },
    { href: 'file:///dsh/evil.json' },
    { href: 'https://evil.example/dsh/evil.json' },
    { href: '//evil.example/dsh/evil.json' },
  ];

  for (const { href, collection } of malicious) {
    const { request, seen } = scripted(() => ({
      status: 207,
      headers: { 'content-type': 'application/xml' },
      body: new TextEncoder().encode(multistatusWithHref(href, collection === true)),
    }));
    const provider = makeWebDav(request);
    await assert.rejects(
      () => provider.listDetailed(''),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err), `${href}: 必须是结构化错误`);
        assert.equal(err.code, 'object-list-corrupt', `${href}: 恶意 href 必须按 corrupt 索引拒绝`);
        return true;
      },
      href,
    );
    assert.equal(seen.length, 1, `${href}: 只允许根 PROPFIND，拒绝后不得再发任何请求`);
    assert.equal(seen[0]?.url, 'http://dav.test/dsh/');
    assert.equal(
      seen.some((req) => {
        const u = new URL(req.url);
        return u.origin !== 'http://dav.test' || !u.pathname.startsWith('/dsh/');
      }),
      false,
      `${href}: 请求 URL 必须始终留在基地址下`,
    );
  }
});

test('S-21：对象 URL 最终前缀检查 —— key 含 ./.. /反斜杠/NUL 时零请求拒绝', async () => {
  const unsafeKeys = [
    '../evil.json',
    'objects/../../evil.json',
    '..',
    'objects/./a.json',
    'objects\\evil.json',
    'bad\u0000name',
  ];
  for (const key of unsafeKeys) {
    const { request, seen } = scripted(() => ({ status: 200, body: new TextEncoder().encode('x') }));
    const provider = makeWebDav(request);
    await assert.rejects(
      () => provider.read({ key }),
      (err: unknown) =>
        isSyncTransportError(err)
        && err.kind === 'protocol'
        && err.code === 'webdav-path-rejected',
      `read ${JSON.stringify(key)}`,
    );
    assert.equal(seen.length, 0, `key ${JSON.stringify(key)} 不得发出任何请求`);
  }

  // 写路径同样在发出 MKCOL/PUT 前拒绝逃逸 key。
  const { request, seen } = scripted(() => ({ status: 200 }));
  const provider = makeWebDav(request);
  await assert.rejects(
    () => provider.write('../evil.json', new TextEncoder().encode('x')),
    (err: unknown) =>
      isSyncTransportError(err)
      && err.kind === 'protocol'
      && err.code === 'webdav-path-rejected',
  );
  assert.equal(seen.length, 0);
});

test('S-21：同源绝对 href 与既有合法编码 key 仍兼容（绝对地址不逃出基地址）', async () => {
  const xml = `<d:multistatus xmlns:d="DAV:"><d:response>
    <d:href>http://dav.test/dsh/objects/a%20b.json</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>7</d:getcontentlength></d:prop></d:propstat>
  </d:response></d:multistatus>`;
  const { request, seen } = scripted(() => ({
    status: 207,
    body: new TextEncoder().encode(xml),
  }));
  const provider = makeWebDav(request);
  const outcome = await provider.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;
  assert.deepEqual(outcome.objects.map((o) => o.key), ['objects/a b.json']);
  assert.ok(seen.every((req) => new URL(req.url).origin === 'http://dav.test'));
  assert.ok(seen.every((req) => new URL(req.url).pathname.startsWith('/dsh/')));
});

/* ------------------------------------------------------------ issue #213：父集合缺失与基集合物化 */

test('读 409：父集合 PROPFIND 404/409 确证缺失 → notfound；207 仍是 conflict；其它故障原样上抛', async () => {
  for (const parentStatus of [404, 409, 410]) {
    const { request, seen } = scripted((req) => {
      if (req.method === 'GET') return { status: 409 };
      if (req.method === 'PROPFIND') return { status: parentStatus };
      return { status: 500 };
    });
    const provider = makeWebDav(request);
    await assert.rejects(
      () => provider.read({ key: 'manifest.json' }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err));
        assert.equal(err.kind, 'notfound', `父集合 ${parentStatus} 应判对象不存在`);
        return true;
      },
    );
    const probe = seen.find((r) => r.method === 'PROPFIND');
    assert.ok(probe, '409 后必须探测父集合');
    assert.equal(probe.url, 'http://dav.test/dsh/');
    assert.equal(probe.headers?.Depth, '0');
  }

  const { request: existingParent } = scripted((req) =>
    req.method === 'GET' ? { status: 409 } : { status: 207 },
  );
  await assert.rejects(
    () => makeWebDav(existingParent).read({ key: 'objects/a.json' }),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'conflict' && err.status === 409,
    '父集合存在时 409 是真实冲突，不得伪装成 missing',
  );

  const { request: probeForbidden } = scripted((req) =>
    req.method === 'GET' ? { status: 409 } : { status: 403 },
  );
  await assert.rejects(
    () => makeWebDav(probeForbidden).read({ key: 'manifest.json' }),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'auth',
    '探测父集合遇到 403 必须原样上抛',
  );

  const { request: probeServer } = scripted((req) =>
    req.method === 'GET' ? { status: 409 } : { status: 503 },
  );
  await assert.rejects(
    () => makeWebDav(probeServer).read({ key: 'manifest.json' }),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'server' && err.retryable === true,
    '探测父集合遇到 5xx 必须是可重试故障',
  );
});

test('读 409：HEAD 取版本与 DELETE 同样按父集合缺失判「不存在」', async () => {
  const headProvider = makeWebDav(
    scripted((req) => (req.method === 'HEAD' ? { status: 409 } : { status: 404 })).request,
  );
  assert.equal(await headProvider.getVersion('manifest.json'), undefined);

  const deleteProvider = makeWebDav(
    scripted((req) => (req.method === 'DELETE' ? { status: 409 } : { status: 404 })).request,
  );
  await deleteProvider.remove('manifest.json');

  const deleteConflict = makeWebDav(
    scripted((req) =>
      req.method === 'DELETE' ? { status: 409 } : { status: 207 },
    ).request,
  );
  await assert.rejects(
    () => deleteConflict.remove('manifest.json'),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'conflict',
  );
});

test('listDetailed：根集合 PROPFIND 409 是 missing；子集合 409 仍是错误（不静默丢子树）', async () => {
  const root = makeWebDav(scripted(() => ({ status: 409 })).request);
  const outcome = await root.listDetailed('');
  assert.equal(outcome.kind, 'missing');

  const childXml = `<d:multistatus xmlns:d="DAV:"><d:response>
    <d:href>/dsh/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response><d:response>
    <d:href>/dsh/sub/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response></d:multistatus>`;
  const child = makeWebDav(
    scripted((req) =>
      req.url.endsWith('/sub/')
        ? { status: 409 }
        : { status: 207, body: new TextEncoder().encode(childXml) },
    ).request,
  );
  await assert.rejects(
    () => child.listDetailed(''),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'conflict',
  );
});

test('写路径：先确保基地址集合存在，再按 key 建父集合并 PUT（含单段 manifest.json）', async () => {
  const { request, seen } = scripted((req) => {
    if (req.method === 'MKCOL') return { status: 201 };
    if (req.method === 'PUT') return { status: 201, headers: { ETag: '"m1"' } };
    return { status: 404 };
  });
  const provider = makeWebDav(request);
  await provider.write('manifest.json', new TextEncoder().encode('{}'));
  assert.deepEqual(seen.map((r) => r.method), ['MKCOL', 'PUT']);
  assert.equal(seen[0]?.url, 'http://dav.test/dsh/');

  const nested = scripted((req) => {
    if (req.method === 'MKCOL') return { status: 201 };
    return { status: 201 };
  });
  await makeWebDav(nested.request).write('objects/a.json', new TextEncoder().encode('x'));
  const mkcols = nested.seen.filter((r) => r.method === 'MKCOL').map((r) => r.url);
  assert.deepEqual(mkcols, ['http://dav.test/dsh/', 'http://dav.test/dsh/objects/']);

  // 同一实例第二次写不再重复 MKCOL 基地址
  const once = scripted((req) => (req.method === 'MKCOL' ? { status: 201 } : { status: 201 }));
  const reused = makeWebDav(once.request);
  await reused.write('manifest.json', new TextEncoder().encode('{}'));
  await reused.write('manifest.json', new TextEncoder().encode('{}'));
  assert.equal(
    once.seen.filter((r) => r.method === 'MKCOL' && r.url === 'http://dav.test/dsh/').length,
    1,
  );
});

test('写路径：基地址 MKCOL 409 用 PROPFIND 确证；已存在可继续，确证不了报明确错误且零 PUT', async () => {
  const exists = scripted((req) => {
    if (req.method === 'MKCOL') return { status: 409 };
    if (req.method === 'PROPFIND') return { status: 207 };
    return { status: 201 };
  });
  await makeWebDav(exists.request).write('manifest.json', new TextEncoder().encode('{}'));
  assert.deepEqual(exists.seen.map((r) => r.method), ['MKCOL', 'PROPFIND', 'PUT']);

  for (const probeStatus of [404, 409]) {
    const missing = scripted((req) => {
      if (req.method === 'MKCOL') return { status: 409 };
      if (req.method === 'PROPFIND') return { status: probeStatus };
      return { status: 201 };
    });
    await assert.rejects(
      () => makeWebDav(missing.request).write('manifest.json', new TextEncoder().encode('{}')),
      (err: unknown) =>
        isSyncTransportError(err)
        && err.kind === 'protocol'
        && err.code === 'webdav-collection-create-failed',
      `父集合缺失（PROPFIND ${probeStatus}）必须报明确错误`,
    );
    assert.equal(
      missing.seen.some((r) => r.method === 'PUT'),
      false,
      '基集合没确认存在前不得 PUT',
    );
  }
});

test('写路径：统一深路径基地址逐级创建父集合与基集合（不越过配置根）', async () => {
  const { request, seen } = scripted((req) => {
    if (req.method === 'MKCOL') return { status: 201 };
    if (req.method === 'PUT') return { status: 201 };
    return { status: 207 };
  });
  const provider = new WebDavProvider({
    baseUrl: 'http://dav.test/dav/dsh-config-manager/objects',
    rootUrl: 'http://dav.test/dav',
    request,
  });
  await provider.write('manifest.json', new TextEncoder().encode('{}'));
  const mkcols = seen.filter((r) => r.method === 'MKCOL').map((r) => r.url);
  assert.deepEqual(mkcols, [
    'http://dav.test/dav/dsh-config-manager/',
    'http://dav.test/dav/dsh-config-manager/objects/',
  ]);
  assert.ok(seen.every((r) => r.url.startsWith('http://dav.test/dav/')), '不得越过配置根创建目录');
});
