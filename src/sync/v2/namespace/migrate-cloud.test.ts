import test from 'node:test';
import assert from 'node:assert/strict';
import type { SyncConfig } from '../../sync-config.ts';
import { SyncTransportError } from '../../transport.ts';
import type { RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import { cloudV2Locations } from './cloud.ts';
import {
  applyCloudNamespaceMigration,
  previewCloudNamespaceMigration,
  readCloudNamespaceView,
} from './migrate-cloud.ts';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

interface WriteEvent { readonly loc: string; readonly key: string; readonly ifNoneMatch: string | undefined }

function makeStoreFactory(store: Map<string, Map<string, Uint8Array>>, events: WriteEvent[], failKeys?: Set<string>) {
  return (spec: ProviderSpec): SyncProvider => {
    const loc = spec.kind === 'webdav' ? (spec.baseUrl ?? '') : spec.kind === 's3' ? (spec.prefix ?? '') : 'other';
    const bucket = (): Map<string, Uint8Array> => {
      let b = store.get(loc);
      if (b === undefined) { b = new Map(); store.set(loc, b); }
      return b;
    };
    return {
      id: `fake:${loc}`,
      kind: spec.kind,
      capabilities: new Set(['list', 'read', 'write', 'delete']),
      async connect() {},
      async list(): Promise<RemoteObjectRef[]> {
        return [...(store.get(loc) ?? new Map()).entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength }));
      },
      async listDetailed() {
        if (!store.has(loc)) return { kind: 'missing' };
        return { kind: 'ok', objects: [...bucket().entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) };
      },
      async read(ref: RemoteObjectRef): Promise<Uint8Array> {
        const bytes = store.get(loc)?.get(ref.key);
        if (bytes === undefined) throw new SyncTransportError('missing', { kind: 'notfound', retryable: false });
        return bytes;
      },
      async write(key: string, bytes: Uint8Array, opts?: { ifNoneMatch?: string }) {
        const b = bucket();
        events.push({ loc, key, ifNoneMatch: opts?.ifNoneMatch });
        if (failKeys?.has(key) === true) {
          throw new SyncTransportError(`write failed: ${key}`, { kind: 'server', retryable: true });
        }
        if (opts?.ifNoneMatch === '*' && b.has(key)) {
          throw new SyncTransportError('conflict', { kind: 'conflict', retryable: false });
        }
        b.set(key, bytes);
        return { key, size: bytes.byteLength };
      },
      async remove() {},
      async getVersion() { return undefined; },
      async checkIntegrity() { return 'ok'; },
    } as unknown as SyncProvider;
  };
}

const WEBDAV: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } };
const S3: SyncConfig = {
  schemaVersion: 2, transport: 's3',
  s3: { provider: 'minio', endpoint: 'https://s3.example.com', region: 'us-east-1', bucket: 'b', accessKeyId: 'id' },
};

function locationsOf(config: SyncConfig): { legacy: string; unified: string } {
  const loc = cloudV2Locations(config);
  assert.ok(loc !== null);
  return {
    legacy: config.transport === 'webdav' ? loc.legacy.baseUrl! : loc.legacy.prefix!,
    unified: config.transport === 'webdav' ? loc.unified.baseUrl! : loc.unified.prefix!,
  };
}

function seedLegacy(config: SyncConfig): { store: Map<string, Map<string, Uint8Array>>; events: WriteEvent[] } {
  const store = new Map<string, Map<string, Uint8Array>>();
  const events: WriteEvent[] = [];
  const loc = locationsOf(config);
  const legacy = new Map<string, Uint8Array>([
    ['manifest.json', enc('{"manifest":1}\n')],
    ['config/settings.json', enc('{"a":1}\n')],
    ['chunks/aa/bb', enc('chunk-bytes')],
    ['history/manifests/v1.json', enc('{"hist":1}\n')],
    ['skills/s.md', enc('sealed-bytes')],
  ]);
  store.set(loc.legacy, legacy);
  return { store, events };
}

test('T3 迁移：原始字节逐键复制、manifest 最后写并带 ifNoneMatch、旧位置保留、幂等', async () => {
  for (const config of [WEBDAV, S3]) {
    const { store, events } = seedLegacy(config);
    const loc = locationsOf(config);
    const options = { syncDir: '/tmp/sync', config, providerFactory: makeStoreFactory(store, events) };
    const view = await readCloudNamespaceView(options);
    assert.equal(view.mode, 'legacy');
    assert.equal(view.active?.kind, config.transport === 'webdav' ? 'webdav-collection' : 's3-prefix');
    assert.equal(view.legacy?.canMigrate, true);

    const preview = await previewCloudNamespaceMigration(options);
    assert.equal(preview.status, 'ready');
    assert.match(preview.planId, /^sha256:[0-9a-f]{64}$/);
    assert.equal(preview.objects, 5);
    assert.equal(events.length, 0, 'preview 只读不写');

    const result = await applyCloudNamespaceMigration({ ...options, planId: preview.planId });
    assert.equal(result.migrated, true);
    assert.equal(result.legacyKept, true);
    const target = store.get(loc.unified)!;
    const legacy = store.get(loc.legacy)!;
    assert.deepEqual([...target.keys()].sort(), [...legacy.keys()].sort());
    for (const [key, bytes] of legacy) assert.deepEqual(target.get(key), bytes);
    assert.deepEqual([...legacy.keys()].sort(), ['chunks/aa/bb', 'config/settings.json', 'history/manifests/v1.json', 'manifest.json', 'skills/s.md'], '旧位置零删除');
    const manifestWrite = events.find((e) => e.key === 'manifest.json');
    assert.ok(manifestWrite !== undefined);
    assert.equal(manifestWrite.ifNoneMatch, '*');
    assert.equal(events[events.length - 1]?.key, 'manifest.json', 'manifest 必须最后写');

    const again = await previewCloudNamespaceMigration(options);
    assert.equal(again.status, 'already-unified');
    const noop = await applyCloudNamespaceMigration({ ...options, planId: again.planId });
    assert.equal(noop.migrated, false);
    assert.equal(noop.status, 'already-unified');
    assert.equal((await readCloudNamespaceView(options)).mode, 'unified');
  }
});

test('T3 迁移：目标已有不同 manifest/对象字节/额外键 → blocked 不覆盖；中断续跑跳过相同字节', async () => {
  const { store, events } = seedLegacy(WEBDAV);
  const loc = locationsOf(WEBDAV);
  const options = { syncDir: '/tmp/sync', config: WEBDAV, providerFactory: makeStoreFactory(store, events) };

  // 不同 manifest
  store.set(loc.unified, new Map([['manifest.json', enc('{"other":1}\n')]]));
  const diffManifest = await previewCloudNamespaceMigration(options);
  assert.equal(diffManifest.status, 'blocked');
  assert.equal(diffManifest.blockedReason, 'target-has-different-v2');
  const viewDiff = await readCloudNamespaceView(options);
  assert.equal(viewDiff.mode, 'unified');
  assert.equal(viewDiff.legacy?.reason, 'target-has-different-v2');

  // 中断续跑：目标有部分相同对象、无 manifest
  const legacy = store.get(loc.legacy)!;
  store.set(loc.unified, new Map([['config/settings.json', legacy.get('config/settings.json')!]]));
  const resume = await previewCloudNamespaceMigration(options);
  assert.equal(resume.status, 'ready');
  events.length = 0;
  const applied = await applyCloudNamespaceMigration({ ...options, planId: resume.planId });
  assert.equal(applied.migrated, true);
  assert.equal(events.some((e) => e.key === 'config/settings.json'), false, '相同字节对象应跳过');
  assert.equal(events[events.length - 1]?.key, 'manifest.json');

  // 目标已有不同字节对象（同 key 同 size 也不覆盖）
  store.set(loc.unified, new Map([['config/settings.json', enc('{"a":2}\n')]]));
  const preview = await previewCloudNamespaceMigration(options);
  assert.equal(preview.status, 'ready');
  events.length = 0;
  await assert.rejects(
    () => applyCloudNamespaceMigration({ ...options, planId: preview.planId }),
    (err: unknown) => (err as { code?: string; detail?: string }).code === 'migration-blocked'
      && (err as { detail?: string }).detail === 'target-has-other-data',
  );
  assert.equal(store.get(loc.unified)?.has('manifest.json'), false, '冲突时不得写目标 manifest');
  assert.equal(events.some((e) => e.key === 'manifest.json'), false);
  assert.deepEqual(store.get(loc.unified)?.get('config/settings.json'), enc('{"a":2}\n'), '不得覆盖目标已有字节');

  // 目标额外键
  store.set(loc.unified, new Map([['extra.json', enc('extra')]]));
  const extra = await previewCloudNamespaceMigration(options);
  assert.equal(extra.status, 'blocked');
  assert.equal(extra.blockedReason, 'target-has-other-data');
});

test('T3 迁移：planId 过期（旧清单变化）→ plan-changed；视图两处都有清单的语义', async () => {
  const { store, events } = seedLegacy(S3);
  const loc = locationsOf(S3);
  const options = { syncDir: '/tmp/sync', config: S3, providerFactory: makeStoreFactory(store, events) };
  const preview = await previewCloudNamespaceMigration(options);
  store.get(loc.legacy)!.set('manifest.json', enc('{"manifest":2}\n'));
  await assert.rejects(
    () => applyCloudNamespaceMigration({ ...options, planId: preview.planId }),
    (err: unknown) => (err as { code?: string }).code === 'plan-changed',
  );
  assert.equal(store.get(loc.unified)?.has('manifest.json') ?? false, false);

  // 两处都有相同清单 → unified + legacy.present already-unified
  store.set(loc.unified, new Map([['manifest.json', enc('{"manifest":2}\n')]]));
  const sameView = await readCloudNamespaceView(options);
  assert.equal(sameView.mode, 'unified');
  assert.equal(sameView.legacy?.present, true);
  assert.equal(sameView.legacy?.canMigrate, false);
  assert.equal(sameView.legacy?.reason, 'already-unified');
});

test('T3 迁移：中途写失败 → 目标无 manifest、旧位置完整、重新 preview/apply 可续跑', async () => {
  const { store, events } = seedLegacy(WEBDAV);
  const loc = locationsOf(WEBDAV);
  const failKeys = new Set(['skills/s.md']);
  const factory = makeStoreFactory(store, events, failKeys);
  const options = { syncDir: '/tmp/sync', config: WEBDAV, providerFactory: factory };
  const legacyKeys = [...store.get(loc.legacy)!.keys()].sort();
  const preview = await previewCloudNamespaceMigration(options);
  await assert.rejects(
    () => applyCloudNamespaceMigration({ ...options, planId: preview.planId }),
    (err: unknown) => err instanceof SyncTransportError && err.kind === 'server',
  );
  const target = store.get(loc.unified);
  assert.equal(target?.has('manifest.json') ?? false, false, '失败时不得写目标 manifest');
  assert.equal(target?.has('skills/s.md') ?? false, false, '失败对象未写入');
  assert.ok((target?.size ?? 0) > 0, '失败前已复制的对象保留，可续跑');
  assert.deepEqual([...store.get(loc.legacy)!.keys()].sort(), legacyKeys, '旧位置完整');

  failKeys.clear();
  const retryPreview = await previewCloudNamespaceMigration(options);
  assert.equal(retryPreview.status, 'ready', '目标无 manifest 且已有部分相同字节对象 → 可续跑');
  const applied = await applyCloudNamespaceMigration({ ...options, planId: retryPreview.planId });
  assert.equal(applied.migrated, true);
  assert.ok(store.get(loc.unified)?.has('manifest.json'));
  assert.ok(store.get(loc.unified)?.has('skills/s.md'));
});
