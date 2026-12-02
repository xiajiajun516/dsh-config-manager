/**
 * GitHub REST（Contents API）provider 测试（WS-C）。
 *
 * 钉三件事：
 *   1. 能力如实：blob sha 是真正的对象级版本 ⇒ 可以声明 conditional-write / object-version；
 *   2. R-03 三态 list：404 = missing（git 空目录不存在，这是 git 语义不是把读不出当空）、
 *      形状不对 = corrupt；
 *   3. 条件写走 Contents API 的 sha 字段：ifMatch → body.sha，ifNoneMatch '*' → 不带 sha，
 *      409/422 → conflict；删除拿不到 sha 时拒绝无条件删除。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { GitHubRestProvider } from './github-rest-provider.ts';
import { headerValue } from './http.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

const API = 'https://api.github.com';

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

const json = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

test('能力声明：有条件写与对象级版本（blob sha）', () => {
  const p = provider(scripted(() => ({ status: 200 })).request);
  assert.deepEqual(
    [...p.capabilities].sort(),
    ['conditional-write', 'delete', 'list', 'object-version', 'read', 'write'],
  );
});

test('R-03 三态 list：目录条目归位、非文件条目跳过、404 = missing、形状不对 = corrupt', async () => {
  const { request, seen } = scripted(() => ({
    status: 200,
    body: json([
      { type: 'file', path: 'dsh-sync-v2/objects/a.json', size: 12, sha: 'sha-a' },
      { type: 'dir', path: 'dsh-sync-v2/objects/sub' },
      { type: 'file', path: 'elsewhere/b.json', size: 1, sha: 'sha-b' },
    ]),
  }));
  const p = provider(request);
  const outcome = await p.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind === 'ok') {
    assert.deepEqual(outcome.objects.map((o) => o.key), ['a.json']);
    assert.equal(outcome.objects[0]?.version, 'sha-a');
    assert.equal(outcome.objects[0]?.size, 12);
  }
  assert.match(seen[0]?.url ?? '', /\/repos\/o\/r\/contents\/dsh-sync-v2\/objects$/u);

  const missing = provider(scripted(() => ({ status: 404 })).request);
  assert.equal((await missing.listDetailed('')).kind, 'missing');
  await assert.rejects(missing.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-missing');
    return true;
  });

  const notDir = provider(scripted(() => ({ status: 200, body: json({ type: 'file' }) })).request);
  const corrupt = await notDir.listDetailed('');
  assert.equal(corrupt.kind, 'corrupt');
  if (corrupt.kind === 'corrupt') assert.equal(corrupt.reason, 'prefix-is-not-directory');
  await assert.rejects(notDir.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });
});

test('条件写：ifMatch → body.sha、ifNoneMatch "*" → 不带 sha，冲突回 409/422 → conflict', async () => {
  const { request, seen } = scripted(() => ({ status: 200, body: json({ content: { sha: 'new-sha' } }) }));
  const p = provider(request);

  const ref = await p.write('a.json', new TextEncoder().encode('abc'), { ifMatch: 'old-sha' });
  assert.equal(ref.version, 'new-sha');
  const put = seen.find((r) => r.method === 'PUT');
  assert.ok(put);
  const payload = JSON.parse(new TextDecoder().decode(put.body)) as Record<string, unknown>;
  assert.equal(payload.sha, 'old-sha');
  assert.equal(Buffer.from(String(payload.content), 'base64').toString('utf8'), 'abc');

  seen.length = 0;
  await p.write('new.json', new TextEncoder().encode('x'), { ifNoneMatch: '*' });
  const created = seen.find((r) => r.method === 'PUT');
  assert.ok(created);
  const createdPayload = JSON.parse(new TextDecoder().decode(created.body)) as Record<string, unknown>;
  assert.equal('sha' in createdPayload, false, '"必须不存在" 的语义就是不填 sha');

  const conflict = provider(scripted(() => ({ status: 409 })).request);
  await assert.rejects(
    conflict.write('a.json', new TextEncoder().encode('abc'), { ifMatch: 'stale' }),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      return true;
    },
  );
});

test('删除：带 ifMatch 直接用；不带则先取 sha；取不到 sha 且不是不存在 → 拒绝无条件删除', async () => {
  const { request, seen } = scripted((req) => {
    if (req.method === 'GET') return { status: 200, body: json({ sha: 'from-meta' }) };
    return { status: 200, body: json({ commit: {} }) };
  });
  const p = provider(request);
  await p.remove('a.json');
  const del = seen.find((r) => r.method === 'DELETE');
  assert.ok(del);
  const payload = JSON.parse(new TextDecoder().decode(del.body)) as Record<string, unknown>;
  assert.equal(payload.sha, 'from-meta');

  const gone = provider(scripted(() => ({ status: 404 })).request);
  await gone.remove('missing.json'); // 幂等：不存在直接返回

  const metaBroken = provider(
    scripted((req) => (req.method === 'GET' ? { status: 200, body: json({ noSha: true }) } : { status: 200 })).request,
  );
  await assert.rejects(metaBroken.remove('a.json'), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'conflict');
    return true;
  });
});

test('读取走 raw media type；版本 = HEAD/GET 元数据的 sha', async () => {
  const { request, seen } = scripted((req) => {
    const accept = headerValue(req.headers ?? {}, 'accept') ?? '';
    if (req.method === 'GET' && accept.includes('raw')) {
      return { status: 200, body: new TextEncoder().encode('raw-payload') };
    }
    return { status: 200, body: json({ sha: 'sha-1' }) };
  });
  const p = provider(request);
  const bytes = await p.read({ key: 'a.json' });
  assert.equal(new TextDecoder().decode(bytes), 'raw-payload');
  const get = seen.find((r) => r.method === 'GET' && r.url.includes('a.json'));
  assert.ok(get);
  assert.equal(headerValue(get.headers ?? {}, 'accept'), 'application/vnd.github.raw');

  assert.equal(await p.getVersion('a.json'), 'sha-1');
});
