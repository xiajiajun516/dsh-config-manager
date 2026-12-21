/**
 * issue #126：非回环请求的**宿主信任面委托**（src/routes/request-trust.ts + kit 围栏接线）。
 *
 * 为什么要这层测试：改造前围栏只有一条硬判据（remoteAddress / Host / Origin 全须回环），
 * 宿主以 --host 局域网地址起 dsh web 时，内嵌面板的 84 条路由全被 403 —— 而宿主的 /api
 * 对同一台浏览器是放行的（trustedHosts + dsh-auth cookie）。修复把「回环之外」的判断交给
 * 宿主 HostConnectionService.requestRejection，本文件钉住三条不变量：
 * ① 回环永远先放行（本机 curl / 脚本不被 cookie 需求打回 401）；
 * ② 委托缺失或抛错一律退回严格回环（失败方向更严，不是更松）；
 * ③ 401（地址认了但没登录）与 403（地址不认）必须给不同机器码 —— 两者下一步不同。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { endpoint, setRequestTrustResolver } from '../../src/routes/kit.ts';
import { createHostRequestTrust, installHostRequestTrust, type HostConnectionLike } from '../../src/routes/request-trust.ts';

interface FakeRequestOptions {
  address?: string;
  host?: string;
  origin?: string;
  secFetchSite?: string;
}

/** 与 route-fence.test.ts 同口径的请求桩（真 IncomingMessage 只用到 socket/headers）。 */
function fakeRequest(opts: FakeRequestOptions = {}): IncomingMessage {
  const headers: Record<string, string> = { host: opts.host ?? '10.0.0.10:3080' };
  if (opts.origin !== undefined) headers['origin'] = opts.origin;
  if (opts.secFetchSite !== undefined) headers['sec-fetch-site'] = opts.secFetchSite;
  const req = {
    method: 'GET',
    url: '/',
    socket: { remoteAddress: opts.address ?? '10.0.0.5' },
    headers,
  };
  return req as unknown as IncomingMessage;
}

interface FakeResponse {
  res: ServerResponse;
  status: number;
  body: string;
}

function fakeResponse(): FakeResponse {
  const state = { status: 0, body: '' };
  const res = {
    headersSent: false,
    writeHead(status: number) { state.status = status; this.headersSent = true; return this },
    end(payload?: string) { state.body = payload ?? ''; return this },
  };
  return {
    res: res as unknown as ServerResponse,
    get status() { return state.status },
    get body() { return state.body },
  };
}

/** 局域网请求：remoteAddress 与 Host 都不是回环 —— 与 issue 复现条件一致。 */
function lanRequest(): IncomingMessage {
  return fakeRequest({ address: '10.0.0.5', host: '10.0.0.10:3080' });
}

test('委托缺失或形状不符 → 严格回环（403 loopback-only），绝不因拿不到服务而放行', () => {
  const resolver = createHostRequestTrust(() => null);
  assert.deepEqual(resolver(lanRequest()), {
    status: 403,
    message: 'forbidden: loopback-only',
    code: 'loopback-only',
  });
  const noMethod = createHostRequestTrust(() => ({}) as HostConnectionLike);
  assert.equal(noMethod(lanRequest())?.status, 403);
  assert.equal(noMethod(lanRequest())?.code, 'loopback-only');
});

test('宿主判定放行（undefined）→ 委托返回 undefined，由 endpoint 继续处理', () => {
  const resolver = createHostRequestTrust(() => ({ requestRejection: () => undefined }));
  assert.equal(resolver(lanRequest()), undefined);
});

test('宿主判定 401（地址认了但无会话）与 403（地址不认）给不同机器码', () => {
  const unauthorized = createHostRequestTrust(() => ({ requestRejection: () => 401 }));
  assert.deepEqual(unauthorized(lanRequest()), {
    status: 401,
    message: 'unauthorized: browser-session',
    code: 'browser-session',
  });
  const forbidden = createHostRequestTrust(() => ({ requestRejection: () => 403 }));
  assert.deepEqual(forbidden(lanRequest()), {
    status: 403,
    message: 'forbidden: untrusted-authority',
    code: 'untrusted-authority',
  });
});

test('宿主判定抛错 → 记一行 warn 并退回严格回环（不让异常变成 500）', () => {
  const warnings: string[] = [];
  const resolver = createHostRequestTrust(
    () => ({ requestRejection: () => { throw new Error('browserAuth unavailable') } }),
    { warn: (message) => { warnings.push(message) } },
  );
  assert.equal(resolver(lanRequest())?.code, 'loopback-only');
  assert.equal(warnings.length, 1);
  const warning = warnings[0] ?? '';
  assert.match(warning, /requestRejection threw/);
  assert.match(warning, /browserAuth unavailable/);
});

test('成员调用保留 this：宿主方法依赖自身状态（browserAuth / trustedHosts）', () => {
  const service = {
    trusted: true,
    requestRejection(this: { trusted: boolean }) { return this.trusted ? undefined : 403 },
  };
  assert.equal(createHostRequestTrust(() => service)(lanRequest()), undefined);
  service.trusted = false;
  assert.equal(createHostRequestTrust(() => service)(lanRequest())?.code, 'untrusted-authority');
});

test('kit 围栏：委托放行 → 局域网请求进入 handler（issue #126 的修复面）', async () => {
  let called = 0;
  setRequestTrustResolver(createHostRequestTrust(() => ({ requestRejection: () => undefined })));
  try {
    const route = endpoint({ path: '/x', methods: ['GET'] }, async () => { called++ });
    const res = fakeResponse();
    await route.handler(lanRequest(), res.res);
    assert.equal(called, 1, '宿主信任的局域网请求必须能进 handler');
    assert.notEqual(res.status, 403);
  } finally {
    setRequestTrustResolver(undefined);
  }
});

test('kit 围栏：委托拒绝 → 状态码/机器码透传到响应体，handler 不执行', async () => {
  setRequestTrustResolver(createHostRequestTrust(() => ({ requestRejection: () => 401 })));
  try {
    let called = 0;
    const route = endpoint({ path: '/x', methods: ['GET'] }, async () => { called++ });
    const res = fakeResponse();
    await route.handler(lanRequest(), res.res);
    assert.equal(res.status, 401);
    assert.match(res.body, /browser-session/);
    assert.equal(called, 0);
  } finally {
    setRequestTrustResolver(undefined);
  }
});

test('kit 围栏：回环永远先放行 —— 即使宿主判定会拒（本机 curl / 脚本行为不变）', async () => {
  setRequestTrustResolver(createHostRequestTrust(() => ({ requestRejection: () => 401 })));
  try {
    let called = 0;
    const route = endpoint({ path: '/x', methods: ['GET'] }, async () => { called++ });
    const res = fakeResponse();
    await route.handler(fakeRequest({ address: '127.0.0.1', host: '127.0.0.1:3080' }), res.res);
    assert.equal(called, 1);
    assert.notEqual(res.status, 401);
  } finally {
    setRequestTrustResolver(undefined);
  }
});

test('kit 围栏：无委托时局域网请求仍是 403 loopback-only（老宿主 / 独立 CLI 行为不变）', async () => {
  let called = 0;
  const route = endpoint({ path: '/x', methods: ['GET'] }, async () => { called++ });
  const res = fakeResponse();
  await route.handler(lanRequest(), res.res);
  assert.equal(res.status, 403);
  assert.match(res.body, /forbidden: loopback-only/);
  assert.match(res.body, /"code":"loopback-only"/);
  assert.equal(called, 0);
});

test('读服务抛错 → 记 warn 并退回严格回环（围栏抛错会绕过 endpoint 的 try/catch 变成空体 400）', () => {
  const warnings: string[] = [];
  const resolver = createHostRequestTrust(
    () => { throw new Error('context disposed') },
    { warn: (message) => { warnings.push(message) } },
  );
  assert.equal(resolver(lanRequest())?.code, 'loopback-only');
  assert.equal(warnings.length, 1);
  const warning = warnings[0] ?? '';
  assert.match(warning, /reading the connection service threw/);
  assert.match(warning, /context disposed/);
});

test('安装器：ctx.effect 装上委托，清理函数把围栏卸回严格回环', async () => {
  let dispose: (() => void) | undefined;
  const ctx = {
    effect(callback: () => () => void) {
      dispose = callback();
      return {};
    },
    get(name: string) {
      assert.equal(name, 'connection', '安装器只读 connection 服务');
      return { requestRejection: () => undefined };
    },
  };
  installHostRequestTrust(ctx);
  try {
    let called = 0;
    const res = fakeResponse();
    await endpoint({ path: '/x', methods: ['GET'] }, async () => { called++ }).handler(lanRequest(), res.res);
    assert.equal(called, 1, '安装后局域网请求应被宿主信任面放行');
  } finally {
    dispose?.();
  }
  const after = fakeResponse();
  await endpoint({ path: '/y', methods: ['GET'] }, async () => {}).handler(lanRequest(), after.res);
  assert.equal(after.status, 403);
  assert.match(after.body, /"code":"loopback-only"/);
});

test('安装器：旧实例清理不抹掉新实例的委托（插件重载 / bundle + 隔离 profile 共存）', async () => {
  const disposers: (() => void)[] = [];
  const fakeCtx = (verdict: number | undefined) => ({
    effect(callback: () => () => void) {
      disposers.push(callback());
      return {};
    },
    get() { return { requestRejection: () => verdict } },
  });
  installHostRequestTrust(fakeCtx(undefined)); // 旧实例：放行
  installHostRequestTrust(fakeCtx(403)); // 新实例：拒绝
  disposers[0]!(); // 旧实例卸载
  const res = fakeResponse();
  await endpoint({ path: '/z', methods: ['GET'] }, async () => {}).handler(lanRequest(), res.res);
  assert.equal(res.status, 403);
  assert.match(res.body, /untrusted-authority/, '应仍是新实例的判定，而不是被旧实例清理抹回 loopback-only');
  disposers[1]!();
});

/* ---------------- issue #221：DSH 0.3.0 `connection.admit` 双栈兼容 ---------------- */

function secretLanRequest(): IncomingMessage {
  const req = lanRequest();
  (req.headers as Record<string, string>)['cookie'] = 'dsh-auth=super-secret-cookie';
  (req.headers as Record<string, string>)['authorization'] = 'Bearer super-secret-token';
  return req;
}

test('issue #221：只有 admit 时按 PeerAdmission 映射（peer 放行、401/403/503 精确）', () => {
  const peer = createHostRequestTrust(() => ({ admit: () => ({ peer: { id: 'p1' } }) }));
  assert.equal(peer(lanRequest()), undefined, '{peer} → 放行');

  const unauthorized = createHostRequestTrust(() => ({ admit: () => ({ rejection: 401 }) }));
  assert.deepEqual(unauthorized(lanRequest()), {
    status: 401,
    message: 'unauthorized: browser-session',
    code: 'browser-session',
  });

  const forbidden = createHostRequestTrust(() => ({ admit: () => ({ rejection: 403 }) }));
  assert.deepEqual(forbidden(lanRequest()), {
    status: 403,
    message: 'forbidden: untrusted-authority',
    code: 'untrusted-authority',
  });

  const unavailable = createHostRequestTrust(() => ({ admit: () => ({ rejection: 503 }) }));
  assert.deepEqual(unavailable(lanRequest()), {
    status: 503,
    message: 'service unavailable: host-trust-unavailable',
    code: 'host-trust-unavailable',
  });
});

test('issue #221：admit 收到原 IncomingMessage，且成员调用保留 this', () => {
  const req = lanRequest();
  let seenThis: unknown;
  let seenReq: unknown;
  const service = {
    marker: 'service',
    admit(this: { marker: string }, request: unknown) {
      seenThis = this;
      seenReq = request;
      return { peer: { id: this.marker } };
    },
  };
  const resolver = createHostRequestTrust(() => service);
  assert.equal(resolver(req), undefined);
  assert.equal(seenThis, service, 'admit 的 this 必须仍是 service');
  assert.equal(seenReq, req, 'admit 必须收到原 IncomingMessage 对象');
});

test('issue #221：两者都有时优先 admit，旧 requestRejection 绝不被调用', () => {
  let legacyCalls = 0;
  const legacy = () => {
    legacyCalls += 1;
    return 401;
  };
  const admitted = createHostRequestTrust(() => ({
    admit: () => ({ peer: { id: 'p' } }),
    requestRejection: legacy,
  }));
  assert.equal(admitted(lanRequest()), undefined, 'admit 放行时不得再问旧方法');
  assert.equal(legacyCalls, 0);

  const denied = createHostRequestTrust(() => ({
    admit: () => ({ rejection: 401 }),
    requestRejection: () => undefined,
  }));
  assert.equal(denied(lanRequest())?.status, 401, 'admit 拒绝时以 admit 为准');
});

test('issue #221：admit 抛错/畸形/未知 rejection → warn 且 fail-closed LOOPBACK_ONLY', () => {
  const badVerdicts: unknown[] = [
    null,
    'peer',
    42,
    [],
    {},
    { peer: {}, rejection: 401 },
    { rejection: 418 },
    { rejection: '503' },
    { rejection: 401.5 },
    { peer: undefined },
    { peer: null },
    Promise.resolve({ peer: {} }),
    { then: () => undefined },
  ];
  for (const verdict of badVerdicts) {
    const warnings: string[] = [];
    const resolver = createHostRequestTrust(
      () => ({ admit: () => verdict }),
      { warn: (message) => { warnings.push(message) } },
    );
    const result = resolver(secretLanRequest());
    assert.deepEqual(result, { status: 403, message: 'forbidden: loopback-only', code: 'loopback-only' });
    assert.equal(warnings.length, 1, '畸形返回必须记一条 warn');
    const warning = warnings[0] ?? '';
    assert.ok(!warning.includes('super-secret-cookie'), 'warn 不得带请求 cookie');
    assert.ok(!warning.includes('super-secret-token'), 'warn 不得带请求 authorization');
    assert.ok(!warning.includes('dsh-auth'), 'warn 不得带请求头值');
  }

  const warnings: string[] = [];
  const throwing = createHostRequestTrust(
    () => ({ admit: () => { throw new Error('cookie: dsh-auth=super-secret-cookie') } }),
    { warn: (message) => { warnings.push(message) } },
  );
  assert.equal(throwing(secretLanRequest())?.code, 'loopback-only');
  assert.equal(warnings.length, 1);
  const warning = warnings[0] ?? '';
  assert.match(warning, /admit threw/);
  assert.match(warning, /falling back to loopback-only/);
  assert.ok(!warning.includes('super-secret-cookie'), '抛错文案也要脱敏，不能回显 cookie 值');
});

test('issue #221：旧 requestRejection 路径保留（非 401 的其它非 undefined 值仍映射 untrusted-authority）', () => {
  for (const verdict of [403, 418, 'anything', null]) {
    const resolver = createHostRequestTrust(() => ({ requestRejection: () => verdict }));
    assert.deepEqual(resolver(lanRequest()), {
      status: 403,
      message: 'forbidden: untrusted-authority',
      code: 'untrusted-authority',
    });
  }
  const allowed = createHostRequestTrust(() => ({ requestRejection: () => undefined }));
  assert.equal(allowed(lanRequest()), undefined);
});

test('issue #221：connection 非对象/数组/原始值或两者都无方法 → LOOPBACK_ONLY', () => {
  for (const service of ['x', 42, [], {}, { admit: 'not-a-function', requestRejection: 'not-a-function' }]) {
    const resolver = createHostRequestTrust(() => service as HostConnectionLike);
    assert.deepEqual(resolver(lanRequest()), {
      status: 403,
      message: 'forbidden: loopback-only',
      code: 'loopback-only',
    });
  }
});

test('issue #221：端点级 admit 映射——401/403/503 响应形状正确且 handler 不执行；peer 放行', async () => {
  const cases = [
    {
      verdict: { rejection: 401 },
      status: 401,
      body: { error: 'unauthorized: browser-session', code: 'browser-session' },
    },
    {
      verdict: { rejection: 403 },
      status: 403,
      body: { error: 'forbidden: untrusted-authority', code: 'untrusted-authority' },
    },
    {
      verdict: { rejection: 503 },
      status: 503,
      body: { error: 'service unavailable: host-trust-unavailable', code: 'host-trust-unavailable' },
    },
  ] as const;
  for (const item of cases) {
    setRequestTrustResolver(createHostRequestTrust(() => ({ admit: () => item.verdict })));
    try {
      let called = 0;
      const route = endpoint({ path: '/admit-x', methods: ['GET'] }, async () => { called++ });
      const res = fakeResponse();
      await route.handler(lanRequest(), res.res);
      assert.equal(res.status, item.status);
      assert.deepEqual(JSON.parse(res.body), item.body);
      assert.equal(called, 0, '被拒的请求不得进入 handler');
    } finally {
      setRequestTrustResolver(undefined);
    }
  }

  setRequestTrustResolver(createHostRequestTrust(() => ({ admit: () => ({ peer: { id: 'p' } }) })));
  try {
    let called = 0;
    const route = endpoint({ path: '/admit-ok', methods: ['GET'] }, async (_req, res) => {
      called += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    const res = fakeResponse();
    await route.handler(lanRequest(), res.res);
    assert.equal(res.status, 200);
    assert.equal(res.body, '{"ok":true}');
    assert.equal(called, 1);
  } finally {
    setRequestTrustResolver(undefined);
  }
});

test('issue #221：回环请求在 kit 先放行，不调用 admit/resolver', async () => {
  let admitCalls = 0;
  setRequestTrustResolver(createHostRequestTrust(() => ({
    admit: () => {
      admitCalls += 1;
      return { rejection: 503 };
    },
  })));
  try {
    let called = 0;
    const route = endpoint({ path: '/loopback-admit', methods: ['GET'] }, async (_req, res) => {
      called += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    const res = fakeResponse();
    await route.handler(fakeRequest({ address: '127.0.0.1', host: '127.0.0.1:3080' }), res.res);
    assert.equal(res.status, 200);
    assert.equal(called, 1);
    assert.equal(admitCalls, 0, '回环请求不触发宿主 admit');
  } finally {
    setRequestTrustResolver(undefined);
  }
});

test('issue #221：安装器在仅有 admit 的新宿主上也能装上委托（无 requestRejection）', async () => {
  let dispose: (() => void) | undefined;
  const ctx = {
    effect(callback: () => () => void) {
      dispose = callback();
      return {};
    },
    get(name: string) {
      assert.equal(name, 'connection');
      return { admit: () => ({ peer: { id: 'p' } }) };
    },
  };
  installHostRequestTrust(ctx);
  try {
    let called = 0;
    const res = fakeResponse();
    await endpoint({ path: '/admit-installer', methods: ['GET'] }, async (_req, res) => {
      called += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    }).handler(lanRequest(), res.res);
    assert.equal(called, 1, '仅 admit 的新宿主安装后应放行局域网请求');
    assert.equal(res.status, 200);
  } finally {
    dispose?.();
  }
});

/* ---------------- issue #221 审查小加固：peer 形状与属性读取顺序 ---------------- */

test('issue #221 加固：admit 的 peer 必须是非 null 非数组对象；空对象与真实对象放行', () => {
  for (const peer of [false, 0, 'x', [], 123, null, undefined]) {
    const warnings: string[] = [];
    const resolver = createHostRequestTrust(
      () => ({ admit: () => ({ peer }) }),
      { warn: (message) => { warnings.push(message) } },
    );
    const result = resolver(secretLanRequest());
    assert.deepEqual(
      result,
      { status: 403, message: 'forbidden: loopback-only', code: 'loopback-only' },
      `peer=${JSON.stringify(peer)} 必须 fail-closed`,
    );
    assert.equal(warnings.length, 1, `peer=${JSON.stringify(peer)} 必须记一条 warn`);
    assert.ok(!warnings[0]!.includes('super-secret-cookie'));
  }
  for (const peer of [{}, { id: 'p' }, { scopes: ['read'] }]) {
    const resolver = createHostRequestTrust(() => ({ admit: () => ({ peer }) }));
    assert.equal(resolver(lanRequest()), undefined, `对象 peer=${JSON.stringify(peer)} 应放行`);
  }
});

test('issue #221 加固：admit 优先时不读取 requestRejection 属性；仅 admit 非函数才读取旧属性', () => {
  let legacyReads = 0;
  const warnings: string[] = [];
  const allowed = createHostRequestTrust(
    () => ({
      admit: () => ({ peer: { id: 'p' } }),
      get requestRejection(): never {
        legacyReads += 1;
        throw new Error('removed');
      },
    }),
    { warn: (message) => { warnings.push(message) } },
  );
  assert.equal(allowed(lanRequest()), undefined, 'admit 放行时不得因读取旧属性抛错而 fail-closed');
  assert.equal(legacyReads, 0, 'admit 优先时不得读取 requestRejection 属性');
  assert.equal(warnings.length, 0, '未读取旧属性 → 不应有 warn');

  const denied = createHostRequestTrust(
    () => ({
      admit: () => ({ rejection: 503 }),
      get requestRejection(): never {
        legacyReads += 1;
        throw new Error('removed');
      },
    }),
    { warn: (message) => { warnings.push(message) } },
  );
  assert.equal(denied(lanRequest())?.status, 503, 'admit 拒绝时也只看 admit');
  assert.equal(legacyReads, 0);
  assert.equal(warnings.length, 0);

  // admit 非函数（undefined / 非函数值）才回退旧方法
  const fallback = createHostRequestTrust(() => ({
    admit: undefined,
    requestRejection: () => 401,
  }));
  assert.equal(fallback(lanRequest())?.code, 'browser-session');
  const fallbackNonFn = createHostRequestTrust(() => ({
    admit: 123,
    requestRejection: () => undefined,
  }));
  assert.equal(fallbackNonFn(lanRequest()), undefined);

  // admit 缺失且读取 requestRejection getter 抛错 → 脱敏 warn + LOOPBACK_ONLY，不向外抛
  const legacyReadWarnings: string[] = [];
  let legacyGetters = 0;
  const legacyGetterThrows = createHostRequestTrust(
    () => ({
      get requestRejection(): never {
        legacyGetters += 1;
        throw new Error('cookie: dsh-auth=super-secret-cookie');
      },
    }),
    { warn: (message) => { legacyReadWarnings.push(message) } },
  );
  assert.deepEqual(legacyGetterThrows(secretLanRequest()), {
    status: 403,
    message: 'forbidden: loopback-only',
    code: 'loopback-only',
  });
  assert.equal(legacyGetters, 1);
  assert.equal(legacyReadWarnings.length, 1);
  assert.match(legacyReadWarnings[0]!, /reading|requestRejection/);
  assert.ok(!legacyReadWarnings[0]!.includes('super-secret-cookie'), '读取旧属性抛错的 warn 必须脱敏');
});
