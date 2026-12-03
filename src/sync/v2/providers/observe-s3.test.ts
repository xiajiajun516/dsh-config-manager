/**
 * S3 兼容观测测试（Wave 7）。
 *
 * 与 WebDAV 同一套三态判据，额外钉住一条**方言差异**：etag 方言有对象级条件写，
 * OSS 的 forbid-overwrite 没有 —— 观测必须如实报，不能把「只能禁覆盖」说成「能 CAS」。
 * 全程注入 HTTP 桩，零网络。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isRetryableTransportError, isSyncTransportError } from '../../transport.ts';
import { openWithKey, sealWithKey } from '../security/sealed-blob.ts';
import { encodeText } from './http.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';
import { createS3Observer, s3ObserverCapabilities } from './observe-s3.ts';

const FIXED_NOW = (): Date => new Date('2026-01-02T03:04:05.000Z');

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

function manifestJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: 'dsh-sync-manifest',
    schemaVersion: 2,
    groupId: 'group-golden',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 's3:bucket-a',
    objects: {},
    tombstones: {},
    sections: {},
    capabilitiesUsed: [],
    ...overrides,
  });
}

/** 合法 ListObjectsV2（键含桶内前缀；按 provider 归位成逻辑 key）。 */
const LIST_OK = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>bucket-a</Name>
  <Prefix>dsh-config-manager/</Prefix>
  <KeyCount>3</KeyCount>
  <IsTruncated>false</IsTruncated>
  <Contents><Key>dsh-config-manager/manifest.json</Key><Size>42</Size><ETag>&quot;m1&quot;</ETag></Contents>
  <Contents><Key>dsh-config-manager/objects/a.json</Key><Size>7</Size><ETag>&quot;o1&quot;</ETag></Contents>
  <Contents><Key>dsh-config-manager/objects/b.json</Key><Size>9</Size><ETag>&quot;o2&quot;</ETag></Contents>
</ListBucketResult>`;

function awsObserver(request: ProviderHttpFn, extra: Parameters<typeof createS3Observer>[0] extends infer T ? Partial<T> : never = {}) {
  return createS3Observer({
    provider: 's3',
    bucket: 'bucket-a',
    region: 'us-east-1',
    endpoint: 'http://127.0.0.1:9000',
    pathStyle: true,
    accessKeyId: 'AKIAEXAMPLE',
    credentials: { getSecretAccessKey: async () => 'secret' },
    now: FIXED_NOW,
    request,
    ...extra,
  });
}

function ossObserver(request: ProviderHttpFn) {
  return createS3Observer({
    provider: 'oss',
    bucket: 'bucket-b',
    region: 'oss-cn-hangzhou',
    accessKeyId: 'AKIAEXAMPLE',
    credentials: { getSecretAccessKey: async () => 'secret' },
    now: FIXED_NOW,
    request,
  });
}

/** 列表请求 vs 取对象请求的判别（S3 GET 对象带签名，URL 里含 key）。 */
function isListRequest(req: ProviderHttpRequest): boolean {
  return req.url.includes('list-type=2');
}

test('ok：清单可解，objects 是归位后的真实对象且不含清单自身', async () => {
  const { request } = scripted((req) => {
    if (isListRequest(req)) return { status: 200, body: encodeText(LIST_OK) };
    return { status: 200, body: encodeText(manifestJson()) };
  });
  const observation = await awsObserver(request).observe();

  assert.equal(observation.status, 'ok');
  assert.equal(observation.manifest?.generation, 1);
  assert.deepEqual(observation.objects?.map((ref) => ref.key), ['objects/a.json', 'objects/b.json']);
});

test('missing：桶里什么都没有（404）→ not-found', async () => {
  const { request } = scripted(() => ({ status: 404 }));
  const observation = await awsObserver(request).observe();

  assert.deepEqual(observation, { status: 'missing', reason: 'not-found', objects: [] });
});

test('missing：空桶（列表成功但零对象 + 清单 404）→ not-found 且 objects 是确知为空', async () => {
  const emptyList = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>bucket-a</Name><Prefix>dsh-config-manager/</Prefix><KeyCount>0</KeyCount>
  <IsTruncated>false</IsTruncated>
</ListBucketResult>`;
  const { request } = scripted((req) => {
    if (isListRequest(req)) return { status: 200, body: encodeText(emptyList) };
    return { status: 404, body: encodeText('') };
  });
  const observation = await awsObserver(request).observe();

  assert.deepEqual(observation, { status: 'missing', reason: 'not-found', objects: [] });
});

test('unparsable：清单在但解不开 → corrupt，objects 仍可用', async () => {
  const { request } = scripted((req) => {
    if (isListRequest(req)) return { status: 200, body: encodeText(LIST_OK) };
    return { status: 200, body: encodeText('{"schema":"dsh-sync-manifest","schemaVersion":2}') };
  });
  const observation = await awsObserver(request).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'unparsable');
  assert.equal(observation.manifest, undefined);
  assert.equal(observation.objects?.length, 2);
});

test('sealed-unreadable：密文清单 + 没有解密能力（含错密钥）都只降级清单', async () => {
  const key = new Uint8Array(32).fill(7);
  const sealed = sealWithKey(key, { keyId: 'k1', keyVersion: 1 }, encodeText(manifestJson()), 'manifest.json');
  const { request } = scripted((req) => {
    if (isListRequest(req)) return { status: 200, body: encodeText(LIST_OK) };
    return { status: 200, body: encodeText(JSON.stringify(sealed)) };
  });

  const withoutOpener = await awsObserver(request).observe();
  assert.equal(withoutOpener.status, 'corrupt');
  assert.equal(withoutOpener.reason, 'sealed-unreadable');
  assert.equal(withoutOpener.objects?.length, 2);

  const wrongKey = await awsObserver(request, {
    openSealed: async (blob) => openWithKey(new Uint8Array(32).fill(9), blob),
  }).observe();
  assert.equal(wrongKey.status, 'corrupt');
  assert.equal(wrongKey.reason, 'sealed-unreadable');

  const rightKey = await awsObserver(request, {
    openSealed: async (blob) => openWithKey(key, blob),
  }).observe();
  assert.equal(rightKey.status, 'ok');
});

test('坏 ListBucketResult：有根但缺闭合标签 → corrupt，objects 未知就不编造', async () => {
  // 这是 D-3 的原形：有 `<ListBucketResult>` 根、却没有 `</ListBucketResult>`。
  // 修之前「有根即合法」会把空条目集报成 ok([])，等于把「索引读不懂」冒充成「远端空」。
  const unterminated = `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
<Name>bucket-for-observe</Name>
<KeyCount>0</KeyCount>`;
  const { request } = scripted((req) => {
    if (isListRequest(req)) {
      return { status: 200, body: encodeText(unterminated) };
    }
    return { status: 200, body: encodeText(manifestJson()) };
  });
  const observation = await awsObserver(request).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'unparsable');
  assert.equal(observation.objects, undefined);
});

test('坏 ListBucketResult：完全没有根元素 → corrupt（原断言保留为补充用例）', async () => {
  const { request } = scripted((req) => {
    if (isListRequest(req)) {
      return { status: 200, body: encodeText('<Error><Code>InternalError</Code></Error>') };
    }
    return { status: 200, body: encodeText(manifestJson()) };
  });
  const observation = await awsObserver(request).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'unparsable');
  assert.equal(observation.objects, undefined);
});

test('能力位如实：etag 方言有 conditional-write，OSS 方言没有；静态与派生一致', () => {
  const aws = awsObserver(scripted(() => ({ status: 200 })).request);
  assert.deepEqual(aws.capabilities(), s3ObserverCapabilities(true));
  assert.ok(aws.capabilities().includes('conditional-write'));

  const oss = ossObserver(scripted(() => ({ status: 200 })).request);
  assert.deepEqual(oss.capabilities(), s3ObserverCapabilities(false));
  assert.ok(!oss.capabilities().includes('conditional-write'), 'OSS forbid-overwrite is not object-level CAS');
});

test('可重试故障必须抛：500 不能被折叠成三态', async () => {
  const { request } = scripted(() => ({ status: 500 }));
  await assert.rejects(
    () => awsObserver(request).observe(),
    (error: unknown) => {
      assert.ok(isSyncTransportError(error));
      assert.ok(isRetryableTransportError(error));
      return true;
    },
  );
});
