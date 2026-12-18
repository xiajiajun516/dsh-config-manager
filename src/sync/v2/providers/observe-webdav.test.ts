/**
 * WebDAV 观测测试（Wave 7）。
 *
 * 六个判据：ok / missing / unparsable / sealed-unreadable / 坏清单下 objects 仍可用 / 能力位如实，
 * 外加一条「可重试故障必须抛而不是折叠成三态」。全程注入 HTTP 桩，零网络。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isRetryableTransportError, isSyncTransportError } from '../../transport.ts';
import { sealWithKey } from '../security/sealed-blob.ts';
import type { SealedBlob } from '../contracts.ts';
import { openWithKey } from '../security/sealed-blob.ts';
import { createWebDavObserver, webDavObserverCapabilities } from './observe-webdav.ts';
import type { ProviderHttpFn, ProviderHttpRequest, ProviderHttpResponse } from './http.ts';
import { encodeText } from './http.ts';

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

/** 一段合法 multistatus：自指集合 + manifest.json + 两个对象。 */
const MULTISTATUS = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/dsh/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/></d:resourcetype></d:prop>
    <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/dsh/manifest.json</d:href><d:propstat><d:prop>
    <d:resourcetype/><d:getcontentlength>42</d:getcontentlength></d:prop>
    <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/dsh/objects/a.json</d:href><d:propstat><d:prop>
    <d:resourcetype/><d:getcontentlength>7</d:getcontentlength></d:prop>
    <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/dsh/objects/b.json</d:href><d:propstat><d:prop>
    <d:resourcetype/><d:getcontentlength>9</d:getcontentlength></d:prop>
    <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`;

/** 一份能通过 validateManifestV2 的清单文本。 */
function manifestJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: 'dsh-sync-manifest',
    schemaVersion: 2,
    groupId: 'group-golden',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'webdav:http://dav.test/dsh/',
    objects: {},
    tombstones: {},
    sections: {},
    capabilitiesUsed: [],
    ...overrides,
  });
}

function observer(request: ProviderHttpFn, extra: { openSealed?: (blob: SealedBlob) => Promise<Uint8Array> } = {}) {
  return createWebDavObserver({ baseUrl: 'http://dav.test/dsh/', request, ...extra });
}

test('ok：清单可解，objects 是远端真实对象且不含清单自身', async () => {
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText(MULTISTATUS) };
    return { status: 200, body: encodeText(manifestJson()) };
  });
  const observation = await observer(request).observe();

  assert.equal(observation.status, 'ok');
  assert.equal(observation.reason, undefined);
  assert.equal(observation.manifest?.generation, 1);
  assert.deepEqual(
    observation.objects?.map((ref) => ref.key),
    ['objects/a.json', 'objects/b.json'],
    'manifest key must not be reported as a synced object',
  );
});

test('missing：空远端（清单与对象都不存在）给 not-found，不是 ok([])', async () => {
  const { request } = scripted(() => ({ status: 404 }));
  const observation = await observer(request).observe();

  assert.deepEqual(observation, { status: 'missing', reason: 'not-found', objects: [] });
});

test('unparsable：清单在但解不开 → corrupt，objects 仍可用', async () => {
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText(MULTISTATUS) };
    return { status: 200, body: encodeText('{"schema": "dsh-sync-manifest", "schemaVersion": 999}') };
  });
  const observation = await observer(request).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'unparsable');
  assert.equal(observation.manifest, undefined, 'a corrupt manifest must never be surfaced as data');
  assert.deepEqual(observation.objects?.map((ref) => ref.key), ['objects/a.json', 'objects/b.json']);
});

test('sealed-unreadable：密文清单 + 没有解密能力 → corrupt，objects 仍可用（ADV-15 那一档）', async () => {
  const sealed = sealWithKey(
    new Uint8Array(32).fill(7),
    { keyId: 'k1', keyVersion: 1 },
    encodeText(manifestJson()),
    'manifest.json',
  );
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText(MULTISTATUS) };
    return { status: 200, body: encodeText(JSON.stringify(sealed)) };
  });
  const observation = await observer(request).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'sealed-unreadable');
  assert.equal(observation.manifest, undefined);
  assert.equal(observation.objects?.length, 2, 'ciphertext objects stay trustworthy even when sealed');
});

test('sealed-unreadable：密钥错（opener 抛）也只降级清单，不降级 objects', async () => {
  const sealed = sealWithKey(
    new Uint8Array(32).fill(7),
    { keyId: 'k1', keyVersion: 1 },
    encodeText(manifestJson()),
    'manifest.json',
  );
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText(MULTISTATUS) };
    return { status: 200, body: encodeText(JSON.stringify(sealed)) };
  });
  const wrongKey = new Uint8Array(32).fill(9);
  const observation = await observer(request, {
    openSealed: async (blob) => openWithKey(wrongKey, blob),
  }).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'sealed-unreadable');
  assert.equal(observation.objects?.length, 2);
});

test('sealed + 正确密钥 → ok（sealed 通道不是「永远读不出」）', async () => {
  const key = new Uint8Array(32).fill(7);
  const sealed = sealWithKey(key, { keyId: 'k1', keyVersion: 1 }, encodeText(manifestJson()), 'manifest.json');
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText(MULTISTATUS) };
    return { status: 200, body: encodeText(JSON.stringify(sealed)) };
  });
  const observation = await observer(request, {
    openSealed: async (blob) => openWithKey(key, blob),
  }).observe();

  assert.equal(observation.status, 'ok');
  assert.equal(observation.manifest?.groupId, 'group-golden');
});

test('坏清单目录：multistatus 解不开 → corrupt，objects 未知就不编造', async () => {
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText('<d:multistatus><broken') };
    return { status: 200, body: encodeText(manifestJson()) };
  });
  const observation = await observer(request).observe();

  assert.equal(observation.status, 'corrupt');
  assert.equal(observation.reason, 'unparsable');
  assert.equal(observation.objects, undefined, 'no listing means no objects, never an empty array claim');
});

test('能力位如实：webdav 有对象级条件写；静态与实例派生一致', () => {
  const instance = observer(scripted(() => ({ status: 207 })).request);
  assert.deepEqual(instance.capabilities(), webDavObserverCapabilities());
  assert.ok(instance.capabilities().includes('conditional-write'));
  assert.ok(!instance.capabilities().includes('write'), 'observation capabilities exclude write/delete');
});

test('可重试故障必须抛：503 不能被折叠成 corrupt', async () => {
  const { request } = scripted(() => ({ status: 503 }));
  await assert.rejects(
    () => observer(request).observe(),
    (error: unknown) => {
      assert.ok(isSyncTransportError(error), 'a 5xx must surface as SyncTransportError');
      assert.ok(isRetryableTransportError(error), 'a 5xx must stay retryable');
      return true;
    },
  );
});

test('issue #213：父集合不存在（PROPFIND 根 404/409 + GET 清单 409）→ missing，不是 corrupt', async () => {
  for (const rootPropfind of [404, 409]) {
    const { request, seen } = scripted((req) => {
      if (req.method === 'PROPFIND') return { status: rootPropfind };
      return { status: 409 };
    });
    const observation = await observer(request).observe();
    assert.deepEqual(
      observation,
      { status: 'missing', reason: 'not-found', objects: [] },
      `根 PROPFIND ${rootPropfind} 时首次同步必须放行`,
    );
    assert.equal(
      seen.some((r) => r.method === 'MKCOL'),
      false,
      '观测是只读，不得 MKCOL',
    );
  }

  // 根 PROPFIND 404，GET 409 后探测父集合也 404（坚果云式）
  const jianguo = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 404 };
    return { status: 409 };
  });
  const observation = await observer(jianguo.request).observe();
  assert.equal(observation.status, 'missing');
  assert.equal(observation.reason, 'not-found');
  assert.ok(jianguo.seen.some((r) => r.method === 'PROPFIND' && r.url === 'http://dav.test/dsh/'));
});

test('issue #213：GET 清单 409 且父集合存在（207）→ 不伪装成 missing，按结构化冲突上抛', async () => {
  const { request } = scripted((req) => {
    if (req.method === 'PROPFIND') return { status: 207, body: encodeText(MULTISTATUS) };
    return { status: 409 };
  });
  await assert.rejects(
    () => observer(request).observe(),
    (error: unknown) => {
      assert.ok(isSyncTransportError(error));
      assert.equal(/corrupt|unparsable/i.test(error.message), false, '真实冲突不得说成清单损坏');
      return true;
    },
  );
});
