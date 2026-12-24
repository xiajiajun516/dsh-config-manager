import test from 'node:test';
import assert from 'node:assert/strict';
import type { SyncConfig } from '../../sync-config.ts';
import { SyncTransportError } from '../../transport.ts';
import type { SyncProvider } from '../contracts.ts';
import {
  cloudV2Locations,
  deriveS3LegacyV2Prefix,
  deriveS3UnifiedV2Prefix,
  deriveWebDavLegacyV2BaseUrl,
  deriveWebDavUnifiedV2BaseUrl,
  detectCloudNamespace,
  probeCloudNamespace,
} from './cloud.ts';

function fakeProvider(behavior: 'ok' | 'missing' | 'auth'): SyncProvider {
  return {
    id: 'fake',
    kind: 'webdav',
    capabilities: new Set(['list', 'read']),
    async connect() {},
    async list() { return []; },
    async read() {
      if (behavior === 'ok') return new TextEncoder().encode('{}');
      if (behavior === 'missing') throw new SyncTransportError('missing', { kind: 'notfound', retryable: false });
      throw new SyncTransportError('auth failed', { kind: 'auth', retryable: false });
    },
    async write() { return { key: 'x', size: 0 }; },
    async remove() {},
  } as unknown as SyncProvider;
}

test('T1 位置推导：WebDAV 统一/旧位置与尾斜杠、/v2 幂等', () => {
  assert.equal(deriveWebDavUnifiedV2BaseUrl('https://dav.example.com/remote.php/dav/files/u'), 'https://dav.example.com/remote.php/dav/files/u/dsh-config-manager/objects');
  assert.equal(deriveWebDavUnifiedV2BaseUrl('https://dav.example.com/dav/'), 'https://dav.example.com/dav/dsh-config-manager/objects');
  assert.equal(deriveWebDavLegacyV2BaseUrl('https://dav.example.com/dav'), 'https://dav.example.com/dav/v2');
  assert.equal(deriveWebDavLegacyV2BaseUrl('https://dav.example.com/dav/v2/'), 'https://dav.example.com/dav/v2');
  assert.equal(deriveWebDavUnifiedV2BaseUrl(''), '');
});

test('T1 位置推导：S3 统一/旧前缀与自定义 prefix、v2 特例', () => {
  assert.equal(deriveS3UnifiedV2Prefix(undefined), 'dsh-config-manager/objects');
  assert.equal(deriveS3UnifiedV2Prefix(' /custom/ '), 'custom/objects');
  assert.equal(deriveS3LegacyV2Prefix(undefined), 'dsh-config-manager/v2');
  assert.equal(deriveS3LegacyV2Prefix('custom'), 'custom/v2');
  assert.equal(deriveS3LegacyV2Prefix('v2'), 'v2');
  assert.equal(deriveS3LegacyV2Prefix('custom/v2'), 'custom/v2');
});

test('T1 位置描述：channel/kind/label/path 不含凭据', () => {
  const webdav: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } };
  const w = cloudV2Locations(webdav);
  assert.ok(w !== null);
  assert.equal(w.channel, 'webdav');
  assert.equal(w.unified.location.kind, 'webdav-collection');
  assert.equal(w.unified.location.path, 'dsh-config-manager/objects');
  assert.equal(w.legacy.location.path, 'v2');
  assert.equal(w.unified.baseUrl, 'https://dav.example.com/dav/dsh-config-manager/objects');
  const s3: SyncConfig = { schemaVersion: 2, transport: 's3', s3: { provider: 'minio', endpoint: 'https://s3.example.com', region: 'us-east-1', bucket: 'b', accessKeyId: 'id' } };
  const s = cloudV2Locations(s3);
  assert.ok(s !== null);
  assert.equal(s.channel, 's3');
  assert.equal(s.unified.location.kind, 's3-prefix');
  assert.equal(s.unified.location.path, 'dsh-config-manager/objects');
  assert.equal(s.legacy.location.path, 'dsh-config-manager/v2');
});

test('T1 探测与判定：统一有→统一；仅旧有→旧；都无→统一；非 notfound 抛错', async () => {
  assert.equal(detectCloudNamespace({ unifiedExists: true, legacyExists: true }), 'unified');
  assert.equal(detectCloudNamespace({ unifiedExists: true, legacyExists: false }), 'unified');
  assert.equal(detectCloudNamespace({ unifiedExists: false, legacyExists: true }), 'legacy');
  assert.equal(detectCloudNamespace({ unifiedExists: false, legacyExists: false }), 'unified');

  const probe = await probeCloudNamespace({ unified: fakeProvider('missing'), legacy: fakeProvider('ok') });
  assert.deepEqual(probe, { unifiedExists: false, legacyExists: true });
  await assert.rejects(
    () => probeCloudNamespace({ unified: fakeProvider('auth'), legacy: fakeProvider('missing') }),
    (err: unknown) => err instanceof SyncTransportError && err.kind === 'auth',
  );
});
