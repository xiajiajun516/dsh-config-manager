/**
 * Gist provider 测试（WS-C）。
 *
 * 钉三件事：
 *   1. 能力**如实**：没有 conditional-write、没有对象级版本；带 ifMatch 删除报能力边界；
 *   2. R-03 三态 list：404 = missing、JSON/files 形状不对 = corrupt，绝不返回空数组；
 *   3. 读路径安全：被截断时回落的 raw_url **不带 token**（跨源发 token 等于泄露）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { GistProvider } from './gist-provider.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

const GIST_ID = 'abcdef123456';

/** 脚本化 HTTP 桩。 */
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

function provider(request: ProviderHttpFn): GistProvider {
  return new GistProvider({
    gistId: GIST_ID,
    credentials: { getToken: async () => 'ghp_example' },
    request,
  });
}

/** gist 元数据响应（两个对象，其中一个在别的前缀下）。 */
function gistPayload(files: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      id: GIST_ID,
      files: Object.fromEntries(
        Object.entries(files).map(([name, value]) => [name, { filename: name, size: 8, ...value }]),
      ),
    }),
  );
}

test('能力声明如实：无 conditional-write、无对象级版本', async () => {
  const p = provider(scripted(() => ({ status: 200 })).request);
  assert.deepEqual([...p.capabilities].sort(), ['delete', 'list', 'read', 'write']);
  assert.equal(await p.getVersion('objects/a.json'), undefined);
  await assert.rejects(p.remove('objects/a.json', { ifMatch: 'v1' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'provider-unsupported');
    return true;
  });
});

test('R-03 三态 list：按文件名前缀归位、过滤别的逻辑前缀', async () => {
  const request = scripted(() => ({
    status: 200,
    body: gistPayload({
      'dsh-sync-v2-objects%2Fmanifest.json': { content: 'e30=' },
      'dsh-sync-v2-objects%2Fsub%2Fa.bin': { content: 'AA==' },
      'dsh-sync-v2-sessions%2Fs1.json': { content: 'e30=' },
      'unrelated.txt': { content: 'aGk=' },
    }),
  })).request;
  const p = provider(request);
  const outcome = await p.listDetailed('objects/');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;
  assert.deepEqual(outcome.objects.map((o) => o.key), ['objects/manifest.json', 'objects/sub/a.bin']);
  // 不填 size / version：gist 的 size 是 base64 文本字节数，填了就是假数据。
  assert.equal(outcome.objects[0]?.size, undefined);
  assert.equal(outcome.objects[0]?.version, undefined);
});

test('R-03 三态 list：404 = missing，JSON 坏 = corrupt，list() 各自抛带 code 的错', async () => {
  const missing = provider(scripted(() => ({ status: 404 })).request);
  assert.equal((await missing.listDetailed('')).kind, 'missing');
  await assert.rejects(missing.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-missing');
    return true;
  });

  const corrupt = provider(
    scripted(() => ({ status: 200, body: new TextEncoder().encode('{not json') })).request,
  );
  const outcome = await corrupt.listDetailed('');
  assert.equal(outcome.kind, 'corrupt');
  if (outcome.kind === 'corrupt') assert.equal(outcome.reason, 'malformed-json');
  await assert.rejects(corrupt.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });

  const noFiles = provider(
    scripted(() => ({ status: 200, body: new TextEncoder().encode('{"id":"abcdef123456"}') })).request,
  );
  const missingFiles = await noFiles.listDetailed('');
  assert.equal(missingFiles.kind, 'corrupt');
  if (missingFiles.kind === 'corrupt') assert.equal(missingFiles.reason, 'files-missing');
});

test('写入：PATCH 到 gist 端点，内容 base64，opts 被忽略（不假装带条件头）', async () => {
  const { request, seen } = scripted(() => ({ status: 200 }));
  const p = provider(request);
  const body = new TextEncoder().encode('hello');
  const ref = await p.write('objects/a.txt', body, { ifMatch: 'v1' });
  assert.equal(ref.key, 'objects/a.txt');
  assert.equal(ref.size, 5);

  const patch = seen.find((r) => r.method === 'PATCH');
  assert.ok(patch);
  assert.match(patch.url, new RegExp(`/gists/${GIST_ID}$`, 'u'));
  assert.equal(patch.headers?.['if-match'], undefined, 'gist 无法表达条件写，不得伪造请求头');
  const parsed = JSON.parse(new TextDecoder().decode(patch.body)) as {
    files: Record<string, { content: string }>;
  };
  const entry = parsed.files['dsh-sync-v2-objects%2Fa.txt'];
  assert.ok(entry, '文件名必须是 <prefix>-<encodeURIComponent(key)>');
  assert.equal(Buffer.from(entry.content, 'base64').toString('utf8'), 'hello');
});

test('读取：优先用载荷内 base64；截断时回落 raw_url 且不带 token', async () => {
  const inline = provider(
    scripted(() => ({ status: 200, body: gistPayload({ 'dsh-sync-v2-objects%2Fa.txt': { content: 'aGk=' } }) }))
      .request,
  );
  const bytes = await inline.read({ key: 'objects/a.txt' });
  assert.equal(new TextDecoder().decode(bytes), 'hi');

  // raw_url 返回的是**同一份 base64 文本**（gist 存的是文本，截断只是元数据里省略 content），
  // 所以桩也要回 base64 文本，`read()` 再解码一次。
  const rawText = Buffer.from('raw-bytes').toString('base64');
  const { request, seen } = scripted((req) => {
    if (req.url.includes('/raw/')) return { status: 200, body: new TextEncoder().encode(rawText) };
    return {
      status: 200,
      body: gistPayload({
        'dsh-sync-v2-objects%2Fbig.bin': { truncated: true, raw_url: 'https://gist.githubusercontent.com/x/raw/1' },
      }),
    };
  });
  const p = provider(request);
  const raw = await p.read({ key: 'objects/big.bin' });
  assert.equal(new TextDecoder().decode(raw), 'raw-bytes');
  const rawReq = seen.find((r) => r.url.includes('/raw/'));
  assert.ok(rawReq);
  assert.equal(rawReq.headers?.authorization, undefined, 'raw 请求跨源，绝不带 token');
});

test('S-26：Gist 严格 base64 —— 空白/非法字符/错误 pad 立即拒绝且无部分写入，合法字节精确', async () => {
  const rawBytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  const valid = Buffer.from(rawBytes).toString('base64');
  const validProvider = provider(
    scripted(() => ({
      status: 200,
      body: gistPayload({ 'dsh-sync-v2-objects%2Fbin.dat': { content: valid } }),
    })).request,
  );
  const decoded = await validProvider.read({ key: 'objects/bin.dat' });
  assert.deepEqual(decoded, rawBytes, '合法 base64 解码字节必须逐字节一致');

  const badContents = ['aG k=', 'aG\nk=', 'aGk', 'aGk===', '=aGk', 'aGk*=', '!!!!'];
  for (const bad of badContents) {
    const { request, seen } = scripted(() => ({
      status: 200,
      body: gistPayload({ 'dsh-sync-v2-objects%2Fbad.bin': { content: bad } }),
    }));
    const p = provider(request);
    await assert.rejects(
      () => p.read({ key: 'objects/bad.bin' }),
      (err: unknown) => {
        assert.ok(isSyncTransportError(err), `${JSON.stringify(bad)} 必须是结构化错误`);
        assert.equal(err.kind, 'protocol');
        assert.equal(err.code, 'base64-invalid');
        assert.equal(err.retryable, false);
        return true;
      },
      `bad base64 ${JSON.stringify(bad)}`,
    );
    assert.equal(seen.length, 1, '只做一次元数据 GET，非法内容不得产生后续请求');
    assert.equal(seen.every((r) => r.method === 'GET'), true, '读路径不得产生任何写入请求');
  }

  // 截断回落 raw_url 同样严格校验，且 raw 请求仍不带 token。
  const rawBad = scripted((req) => {
    if (req.url.includes('/raw/')) {
      return { status: 200, body: new TextEncoder().encode('aG k=') };
    }
    return {
      status: 200,
      body: gistPayload({
        'dsh-sync-v2-objects%2Frawbad.bin': {
          truncated: true,
          raw_url: 'https://gist.githubusercontent.com/x/raw/1',
        },
      }),
    };
  });
  await assert.rejects(
    () => provider(rawBad.request).read({ key: 'objects/rawbad.bin' }),
    (err: unknown) =>
      isSyncTransportError(err)
      && err.kind === 'protocol'
      && err.code === 'base64-invalid',
  );
  const rawReq = rawBad.seen.find((r) => r.url.includes('/raw/'));
  assert.ok(rawReq);
  assert.equal(rawReq.headers?.authorization, undefined);
});
