/**
 * S3 兼容 provider 测试（WS-C）。
 *
 * 钉三件事：
 *   1. R-03 三态 list：ListBucketResult 解不出 → corrupt；NoSuchBucket / 404 → missing；绝不返回空数组冒充「没有对象」；
 *   2. 条件写按方言**如实**：etag 方言发 if-match；forbid-overwrite 方言（OSS）收到 ifMatch 必须报能力边界；
 *   3. key 归位：桶内 `<前缀>/<key>` 与逻辑 key 双向一致，前缀外的键不算本 provider 的对象。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isSyncTransportError } from '../../transport.ts';
import { S3Provider } from './s3-provider.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';

/** 固定的签名时刻（避免签名随真实时间漂移，测试可复现）。 */
const FIXED_NOW = (): Date => new Date('2026-01-02T03:04:05.000Z');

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

/** AWS 方言（etag 条件写）provider。 */
function awsS3(request: ProviderHttpFn): S3Provider {
  return new S3Provider({
    provider: 's3',
    bucket: 'bucket-a',
    region: 'us-east-1',
    endpoint: 'http://127.0.0.1:9000',
    pathStyle: true,
    accessKeyId: 'AKIAEXAMPLE',
    credentials: { getSecretAccessKey: async () => 'secret' },
    now: FIXED_NOW,
    request,
  });
}

/** OSS 方言（只有 forbid-overwrite）provider。 */
function ossS3(request: ProviderHttpFn): S3Provider {
  return new S3Provider({
    provider: 'oss',
    bucket: 'bucket-b',
    region: 'oss-cn-hangzhou',
    accessKeyId: 'AKIAEXAMPLE',
    credentials: { getSecretAccessKey: async () => 'secret' },
    now: FIXED_NOW,
    request,
  });
}

/** 一段合法的 ListObjectsV2 响应（含前缀外的键，用于验证归位）。 */
const LIST_OK = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>bucket-a</Name>
  <Prefix>dsh-config-manager/</Prefix>
  <KeyCount>2</KeyCount>
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>dsh-config-manager/objects/manifest.json</Key>
    <Size>42</Size>
    <ETag>&quot;etag-1&quot;</ETag>
  </Contents>
  <Contents>
    <Key>dsh-config-manager/objects/sub/a.bin</Key>
    <Size>7</Size>
    <ETag>&quot;etag-2&quot;</ETag>
  </Contents>
  <Contents>
    <Key>other-app/objects/ignored.json</Key>
    <Size>1</Size>
    <ETag>&quot;etag-3&quot;</ETag>
  </Contents>
</ListBucketResult>`;

test('能力声明随方言变化：AWS 有 conditional-write，OSS 没有', () => {
  const noop = scripted(() => ({ status: 200 })).request;
  assert.ok(awsS3(noop).capabilities.has('conditional-write'));
  assert.equal(ossS3(noop).capabilities.has('conditional-write'), false);
  assert.ok(ossS3(noop).capabilities.has('object-version'), 'ETag 版本对两种方言都成立');
});

test('R-03 三态 list：ok 归位 key、剥前缀、带 size 与 ETag', async () => {
  const { request, seen } = scripted(() => ({
    status: 200,
    body: new TextEncoder().encode(LIST_OK),
  }));
  const provider = awsS3(request);
  const outcome = await provider.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind !== 'ok') return;
  assert.deepEqual(
    outcome.objects.map((o) => o.key),
    ['objects/manifest.json', 'objects/sub/a.bin'],
    '前缀外的键不属于本 provider',
  );
  assert.equal(outcome.objects[0]?.size, 42);
  assert.equal(outcome.objects[0]?.version, 'etag-1');
  const url = seen[0]?.url ?? '';
  assert.match(url, /list-type=2/u);
  assert.match(url, /prefix=dsh-config-manager%2F/u);
});

test('R-03 三态 list：404 与 NoSuchBucket 都是 missing，list() 抛 object-list-missing', async () => {
  const notFound = awsS3(scripted(() => ({ status: 404 })).request);
  assert.equal((await notFound.listDetailed('')).kind, 'missing');

  const noBucket = awsS3(
    scripted(() => ({
      status: 400,
      body: new TextEncoder().encode('<Error><Code>NoSuchBucket</Code></Error>'),
    })).request,
  );
  assert.equal((await noBucket.listDetailed('')).kind, 'missing');
  await assert.rejects(noBucket.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-missing');
    return true;
  });
});

test('R-03 三态 list：结构不对报 corrupt；IsTruncated 无 token 也报 corrupt', async () => {
  const garbage = awsS3(
    scripted(() => ({ status: 200, body: new TextEncoder().encode('<html>oops</html>') })).request,
  );
  const corrupt = await garbage.listDetailed('');
  assert.equal(corrupt.kind, 'corrupt');
  if (corrupt.kind === 'corrupt') assert.equal(corrupt.reason, 'malformed-list-result');
  await assert.rejects(garbage.list(''), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'object-list-corrupt');
    return true;
  });

  const truncated = awsS3(
    scripted(() => ({
      status: 200,
      body: new TextEncoder().encode(
        '<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>',
      ),
    })).request,
  );
  const outcome = await truncated.listDetailed('');
  assert.equal(outcome.kind, 'corrupt');
  if (outcome.kind === 'corrupt') assert.equal(outcome.reason, 'truncated-without-token');
});

test('etag 方言：写入带 if-match；412 变 conflict；返回的 ETag 作版本', async () => {
  const { request, seen } = scripted(() => ({ status: 200, headers: { ETag: '"new-etag"' } }));
  const provider = awsS3(request);
  const ref = await provider.write('objects/a.json', new TextEncoder().encode('x'), { ifMatch: 'old-etag' });
  assert.equal(ref.version, 'new-etag');
  const put = seen.find((r) => r.method === 'PUT');
  assert.ok(put);
  assert.equal(put.headers?.['if-match'], '"old-etag"');
  assert.ok(put.headers?.authorization?.startsWith('AWS4-HMAC-SHA256'), '必须走 SigV4 签名');

  const stale = awsS3(scripted(() => ({ status: 412 })).request);
  await assert.rejects(
    () => stale.write('objects/a.json', new TextEncoder().encode('x'), { ifMatch: 'old' }),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.kind, 'conflict');
      return true;
    },
  );
});

test('forbid-overwrite 方言：ifMatch 直接报能力边界，ifNoneMatch 走 x-oss-forbid-overwrite', async () => {
  const { request, seen } = scripted(() => ({ status: 200 }));
  const provider = ossS3(request);
  await assert.rejects(
    () => provider.write('objects/a.json', new TextEncoder().encode('x'), { ifMatch: 'v1' }),
    (err: unknown) => {
      assert.ok(isSyncTransportError(err));
      assert.equal(err.code, 'provider-unsupported');
      return true;
    },
  );
  assert.equal(seen.length, 0, '报能力边界时不得发出任何请求');

  await provider.write('objects/a.json', new TextEncoder().encode('x'), { ifNoneMatch: '*' });
  const put = seen.find((r) => r.method === 'PUT');
  assert.ok(put);
  assert.equal(put.headers?.['x-oss-forbid-overwrite'], 'true');
  assert.equal(put.headers?.['if-match'], undefined, 'OSS 没有 if-match 语义，不得伪造');
});

test('删除与版本：ifMatch 在 etag 方言走 if-match，在 forbid-overwrite 方言报能力边界', async () => {
  const awsSeen = scripted(() => ({ status: 204 }));
  const aws = awsS3(awsSeen.request);
  await aws.remove('objects/a.json', { ifMatch: 'v3' });
  const del = awsSeen.seen.find((r) => r.method === 'DELETE');
  assert.ok(del);
  assert.equal(del.headers?.['if-match'], '"v3"');

  const oss = ossS3(scripted(() => ({ status: 204 })).request);
  await assert.rejects(oss.remove('objects/a.json', { ifMatch: 'v3' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.code, 'provider-unsupported');
    return true;
  });
});

test('版本取自 HEAD 的 ETag；404 视为未知', async () => {
  const provider = awsS3(
    scripted((req) => (req.method === 'HEAD' ? { status: 200, headers: { etag: '"etag-9"' } } : { status: 200 }))
      .request,
  );
  assert.equal(await provider.getVersion('objects/a.json'), 'etag-9');

  const missing = awsS3(scripted(() => ({ status: 404 })).request);
  assert.equal(await missing.getVersion('objects/a.json'), undefined);
});

test('读路径 D-2：NoSuchBucket 与 NoSuchKey 同档 notfound，其余 4xx 保持 client', async () => {
  // 桶整个不存在时 S3 对 GET 回 400 NoSuchBucket（不是 404）。桶都没有，对象当然没有
  // ⇒ 与 NoSuchKey 同档 notfound，否则观测会把「远端空」报告成「清单读不懂」。
  const noBucket = awsS3(
    scripted(() => ({
      status: 400,
      body: new TextEncoder().encode(
        '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>',
      ),
    })).request,
  );
  await assert.rejects(noBucket.read({ key: 'manifest.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'notfound');
    return true;
  });

  // NoSuchKey：既有行为不变（400 但错误码不同，同一档 notfound）。
  const noKey = awsS3(
    scripted(() => ({
      status: 404,
      body: new TextEncoder().encode('<Error><Code>NoSuchKey</Code></Error>'),
    })).request,
  );
  await assert.rejects(noKey.read({ key: 'manifest.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'notfound');
    return true;
  });
});

test('读路径 D-2 反向：AccessDenied 不得被当成「对象不存在」', async () => {
  // 403 走 v1 既有分类（auth），400 走 client —— 两者都不是 notfound，这就是本条的判据。
  const denied = awsS3(
    scripted(() => ({
      status: 403,
      body: new TextEncoder().encode('<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>'),
    })).request,
  );
  await assert.rejects(denied.read({ key: 'manifest.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.notEqual(err.kind, 'notfound');
    assert.equal(err.kind, 'auth');
    assert.equal(err.status, 403);
    return true;
  });

  // 400 + AccessDenied：错误码不是 NoSuchBucket，保持 client，绝不因为「400」就降级成 notfound。
  const denied400 = awsS3(
    scripted(() => ({
      status: 400,
      body: new TextEncoder().encode('<Error><Code>AccessDenied</Code></Error>'),
    })).request,
  );
  await assert.rejects(denied400.read({ key: 'manifest.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'client');
    assert.notEqual(err.kind, 'notfound');
    return true;
  });

  // 400 但错误码是别的东西（例如 InvalidArgument）同样不许降级。
  const other400 = awsS3(
    scripted(() => ({
      status: 400,
      body: new TextEncoder().encode('<Error><Code>InvalidArgument</Code></Error>'),
    })).request,
  );
  await assert.rejects(other400.read({ key: 'manifest.json' }), (err: unknown) => {
    assert.ok(isSyncTransportError(err));
    assert.equal(err.kind, 'client');
    return true;
  });
});
