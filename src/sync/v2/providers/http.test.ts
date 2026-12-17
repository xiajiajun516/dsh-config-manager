import assert from 'node:assert/strict';
import test from 'node:test';

import { isSyncTransportError } from '../../transport.ts';
import { createProviderHttp, httpFailure, parseRetryAfterMs } from './http.ts';
import type { ProviderHttpTransport } from './http.ts';

function fakeRes(status: number, headers: Record<string, string> = {}, body = ''): Awaited<ReturnType<ProviderHttpTransport>> {
  return {
    status,
    statusText: '',
    headers: new Headers(headers),
    body: Buffer.from(body, 'utf8'),
  };
}

test('BUG-24：写请求（PUT/DELETE/PATCH）遇到 301/302/303 直接拒绝对话，绝不降级成 GET 造假成功', async () => {
  const seen: Array<{ method: string; url: string }> = [];
  const http = createProviderHttp(async (opts) => {
    seen.push({ method: opts.method ?? 'GET', url: opts.url });
    return fakeRes(302, { Location: 'https://dav.example.com/v2/a.json' });
  });

  await assert.rejects(
    () =>
      http({
        method: 'PUT',
        url: 'https://dav.example.com/a.json',
        body: new TextEncoder().encode('payload'),
      }),
    (err: unknown) => isSyncTransportError(err) && err.kind === 'protocol' && err.code === 'write-redirect-refused',
  );
  assert.equal(seen.length, 1, '绝不能再发第二条降级 GET 请求');
});

test('BUG-24：写请求遇到同源 307/308 保留 method 与 body 跟随；跨域 307/308 硬拒', async () => {
  const calls: Array<{ method: string; url: string; body?: Buffer; auth?: string }> = [];
  const httpSame = createProviderHttp(async (opts) => {
    calls.push({
      method: opts.method ?? 'GET',
      url: opts.url,
      ...(opts.body === undefined ? {} : { body: Buffer.from(opts.body) }),
      ...(opts.headers?.['Authorization'] === undefined ? {} : { auth: opts.headers['Authorization'] }),
    });
    if (calls.length === 1) {
      return fakeRes(307, { Location: '/dav/v2/a.json' });
    }
    return fakeRes(201, {}, 'created');
  });

  const payload = new TextEncoder().encode('hello-put');
  const res = await httpSame({
    method: 'PUT',
    url: 'https://dav.example.com/dav/a.json',
    headers: { Authorization: 'Basic abc' },
    body: payload,
  });
  assert.equal(res.status, 201);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.method, 'PUT');
  assert.equal(calls[1]?.url, 'https://dav.example.com/dav/v2/a.json');
  assert.equal(calls[1]?.body?.toString('utf8'), 'hello-put');
  assert.equal(calls[1]?.auth, 'Basic abc');

  // 跨域 307 写请求必须拒绝
  const httpCross = createProviderHttp(async () => fakeRes(307, { Location: 'https://evil.example.org/steal' }));
  await assert.rejects(
    () =>
      httpCross({
        method: 'PUT',
        url: 'https://dav.example.com/dav/a.json',
        headers: { Authorization: 'Basic secret' },
        body: payload,
      }),
    (err: unknown) =>
      isSyncTransportError(err) && err.kind === 'protocol' && err.code === 'write-redirect-cross-origin',
  );
});

test('BUG-24：GET 跨域 302 跟随但剥离 Authorization / Cookie，防止令牌泄露到 CDN', async () => {
  const seenHeaders: Array<Record<string, string>> = [];
  const http = createProviderHttp(async (opts) => {
    seenHeaders.push({ ...(opts.headers ?? {}) });
    if (seenHeaders.length === 1) {
      return fakeRes(302, { Location: 'https://cdn.example.net/blob/1' });
    }
    return fakeRes(200, {}, 'ok');
  });

  const res = await http({
    method: 'GET',
    url: 'https://api.example.com/raw/1',
    headers: { Authorization: 'Bearer top-secret', Cookie: 'sid=123', Accept: '*/*' },
  });
  assert.equal(res.status, 200);
  assert.equal(seenHeaders.length, 2);
  assert.equal(seenHeaders[1]?.['Authorization'], undefined, '跨域 GET 重定向必须剥离 Authorization');
  assert.equal(seenHeaders[1]?.['Cookie'], undefined, '跨域 GET 重定向必须剥离 Cookie');
  assert.equal(seenHeaders[1]?.['Accept'], '*/*');
});

test('BUG-26：httpFailure 识别 HTTP 429 与 GitHub 403 限流（可重试 + Retry-After 解析）', () => {
  const err429 = httpFailure('webdav:1', 'write a.json', {
    status: 429,
    headers: { 'Retry-After': '45' },
    body: new Uint8Array(),
    url: 'https://dav.example.com/a.json',
  });
  assert.equal(err429.code, 'rate-limited');
  assert.equal(err429.retryable, true);
  assert.match(err429.message, /retry-after=45s/);

  const errGh403 = httpFailure('gist:1', 'write a.json', {
    status: 403,
    headers: { 'X-RateLimit-Remaining': '0' },
    body: new Uint8Array(),
    url: 'https://api.github.com/gists/1',
  });
  assert.equal(errGh403.code, 'rate-limited');
  assert.equal(errGh403.retryable, true);
  assert.equal(errGh403.kind, 'network');

  // 普通 403（非限流）仍归 auth 不可重试
  const errAuth403 = httpFailure('gist:1', 'write a.json', {
    status: 403,
    headers: {},
    body: new Uint8Array(),
    url: 'https://api.github.com/gists/1',
  });
  assert.equal(errAuth403.kind, 'auth');
  assert.equal(errAuth403.retryable, false);

  // HTTP-date 格式 Retry-After 解析
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  assert.equal(parseRetryAfterMs({ 'retry-after': 'Sun, 13 Dec 2026 00:01:00 GMT' }, now), 60_000);
});

const CROSS_ORIGIN_FORWARD_ALLOWLIST = new Set([
  'accept',
  'accept-language',
  'accept-encoding',
  'range',
  'if-none-match',
  'if-modified-since',
  'if-range',
  'cache-control',
  'pragma',
]);

test('S-27：跨域 301/302/303/307/308 只转发白名单头，authorization/cookie/proxy-authorization 与自定义 X-Auth 等全部剥离', async () => {
  const target = 'https://cdn.example.net/blob/1';
  for (const status of [301, 302, 303, 307, 308]) {
    const seen: Array<{ headers: Record<string, string> }> = [];
    const http = createProviderHttp(async (opts) => {
      seen.push({ headers: { ...(opts.headers ?? {}) } });
      if (seen.length === 1) return fakeRes(status, { Location: target });
      return fakeRes(200, {}, 'ok');
    });
    const res = await http({
      method: 'GET',
      url: 'https://api.example.com/raw/1',
      headers: {
        Authorization: 'Bearer top-secret',
        Cookie: 'sid=123',
        'Proxy-Authorization': 'Basic proxy-secret',
        'X-Auth': 'custom-auth-secret',
        'X-API-Key': 'api-key-secret',
        'X-Custom': 'should-not-leak',
        Accept: '*/*',
        'Accept-Language': 'zh-CN',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.url, target, `HTTP ${status}: 最终 URL 必须为重定向目标`);
    assert.equal(seen.length, 2);
    assert.equal(seen[0]?.headers.Authorization, 'Bearer top-secret', '首跳确实携带原鉴权头');

    const secondLower = Object.fromEntries(
      Object.entries(seen[1]?.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]),
    );
    for (const name of [
      'authorization',
      'cookie',
      'proxy-authorization',
      'x-auth',
      'x-api-key',
      'x-custom',
    ]) {
      assert.equal(secondLower[name], undefined, `HTTP ${status}: 跨域目标请求不得带 ${name}`);
    }
    assert.equal(
      JSON.stringify(secondLower).includes('secret'),
      false,
      `HTTP ${status}: 目标请求头不得含任何凭据片段`,
    );
    assert.equal(secondLower['accept'], '*/*');
    assert.equal(secondLower['accept-language'], 'zh-CN');
    for (const key of Object.keys(secondLower)) {
      assert.equal(
        CROSS_ORIGIN_FORWARD_ALLOWLIST.has(key),
        true,
        `HTTP ${status}: 非白名单头 ${key} 不得跨域转发`,
      );
    }
  }
});

test('S-27：同源重定向保留合法鉴权头与自定义头，并跟随到最终 URL', async () => {
  const seen: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  const http = createProviderHttp(async (opts) => {
    seen.push({
      url: opts.url,
      method: opts.method ?? 'GET',
      headers: { ...(opts.headers ?? {}) },
    });
    if (seen.length === 1) return fakeRes(302, { Location: '/raw/2' });
    return fakeRes(200, {}, 'ok');
  });
  const res = await http({
    method: 'GET',
    url: 'https://api.example.com/raw/1',
    headers: {
      Authorization: 'Bearer same-origin',
      'X-Auth': 'custom-same-origin',
      Accept: '*/*',
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.url, 'https://api.example.com/raw/2');
  assert.equal(seen.length, 2);
  assert.equal(seen[1]?.url, 'https://api.example.com/raw/2');
  assert.equal(seen[1]?.headers.Authorization, 'Bearer same-origin');
  assert.equal(seen[1]?.headers['X-Auth'], 'custom-same-origin');
  assert.equal(seen[1]?.headers.Accept, '*/*');
});

test('S-27：重定向次数有上限（超过 3 次报协议错误，不无限跟随/循环）', async () => {
  const seenUrls: string[] = [];
  const http = createProviderHttp(async (opts) => {
    seenUrls.push(opts.url);
    return fakeRes(302, { Location: `/next-${seenUrls.length}` });
  });
  await assert.rejects(
    () =>
      http({
        method: 'GET',
        url: 'https://api.example.com/start',
        headers: { Authorization: 'Bearer secret' },
      }),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'protocol');
      assert.match(err.message, /exceeded 3 redirects/u);
      return true;
    },
  );
  assert.deepEqual(seenUrls, [
    'https://api.example.com/start',
    'https://api.example.com/next-1',
    'https://api.example.com/next-2',
    'https://api.example.com/next-3',
  ]);
});
