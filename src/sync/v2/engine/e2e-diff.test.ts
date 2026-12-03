/**
 * diff 端到端验收：真实 `scanLocal`（经适配器面）+ 真配置 + 替身 provider。
 * 只替身网络，不替身扫描与差异分类。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { ExportSection } from '../../../core/types.ts';
import type { ManifestV2, SyncProvider } from '../contracts.ts';
import { makeManifest } from '../coordinator/test-fixtures.ts';
import { SyncTransportError } from '../../transport.ts';
import { createSyncV2Engine } from './port.ts';
import { makeHostDiffDeps } from './host-diff.ts';
import type { HostCredentialPort } from './host-diff.ts';
import { makeSectionScanLocal } from './section-scan.ts';

const LOCAL_BYTES = Buffer.from('hello local\n', 'utf8');
const LOCAL_REL = 'a.txt';

function fakeAdapter(): ConfigAdapter<unknown> {
  const section: ExportSection<unknown> = {
    sectionId: 'skills',
    data: { version: 1, files: [] },
    files: [{ relativePath: LOCAL_REL, data: new Uint8Array(LOCAL_BYTES) }],
    counts: { files: 1 },
    warnings: [],
  };
  return {
    id: 'skills',
    displayName: 'skills',
    defaultIncluded: true,
    portability: 'portable',
    fileCollection: true,
    export: async () => section,
  } as unknown as ConfigAdapter<unknown>;
}

const HOST = {} as HostContext;

function credentials(): HostCredentialPort {
  return {
    async resolve(ref) {
      return ref === 'DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD' ? { value: 'not-printed' } : undefined;
    },
  };
}

function fakeProvider(remoteManifest: ManifestV2 | null, objects: readonly unknown[] = []): SyncProvider {
  const bytes = remoteManifest === null ? undefined : new TextEncoder().encode(JSON.stringify(remoteManifest));
  return {
    id: 'fake',
    kind: 'webdav',
    capabilities: new Set(['list', 'read', 'write', 'delete']),
    connect: async () => undefined,
    test: async () => ({ ok: true, message: 'ok', capabilities: new Set(['list', 'read']) }),
    list: async () => [],
    listDetailed: async () => ({ kind: 'ok', objects }),
    read: async () => {
      if (bytes === undefined) {
        throw new SyncTransportError('remote manifest missing', { kind: 'notfound', retryable: false });
      }
      return bytes;
    },
    write: async (key: string) => ({ key }),
    remove: async () => undefined,
    getVersion: async () => undefined,
    checkIntegrity: async () => 'ok',
  } as unknown as SyncProvider;
}

async function makeConfiguredDir(): Promise<string> {
  const syncDir = await mkdtemp(join(tmpdir(), 'dcm-e2e-diff-'));
  await mkdir(join(syncDir, 'v2'), { recursive: true });
  await writeFile(
    join(syncDir, 'sync-config.json'),
    JSON.stringify({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dsh', username: 'u' } }),
    'utf8',
  );
  return syncDir;
}

test('scanLocal：适配器面产出真实 LocalScanResult（objects 非空、unreadable 空）', async () => {
  const scanLocal = makeSectionScanLocal({ adapters: [fakeAdapter()], host: HOST });
  const result = await scanLocal(null);
  assert.ok(Object.keys(result.manifest.objects).length > 0);
  assert.deepEqual(result.unreadable, []);
  assert.ok(result.stats.objects > 0);
});

test('diff 端到端：本机有文件、远端空 ⇒ preview 出 local-only；dashboard 五计数一次给全', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const scanLocal = makeSectionScanLocal({ adapters: [fakeAdapter()], host: HOST });
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal,
      providerFactory: () => fakeProvider(null),
    });
    assert.ok(diff !== undefined);
    await diff.observe(null);
    const entries = await diff.preview(null);
    assert.ok(entries.some((entry) => entry.class === 'local-only'), JSON.stringify(entries));

    const engine = createSyncV2Engine({
      queue: { list: async () => [], cancel: async () => undefined },
      diff,
      devices: { list: async () => [], activeCount: async () => 0 },
    });
    const counts = await engine.dashboardCounts();
    assert.ok(counts.localOnly > 0);
    assert.equal(counts.remoteOnly, 0);
    assert.equal(counts.conflicts, 0);
    assert.equal(counts.failedTasks, 0);
    assert.equal(counts.activeDevices, 0);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('diff 端到端：两边同内容 ⇒ 不再产出 local-only（反向自检）', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const scanLocal = makeSectionScanLocal({ adapters: [fakeAdapter()], host: HOST });
    const local = await scanLocal(null);
    const first = Object.values(local.manifest.objects)[0];
    assert.ok(first !== undefined);
    const remoteManifest = makeManifest({ objects: 0 });
    const remote: ManifestV2 = {
      ...remoteManifest,
      objects: { [first.path]: first },
    };
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal,
      providerFactory: () => fakeProvider(remote, [{ key: first.path, hash: first.hash, size: first.size }]),
    });
    assert.ok(diff !== undefined);
    await diff.observe(null);
    const entries = await diff.preview(null);
    assert.equal(entries.some((entry) => entry.class === 'local-only'), false, JSON.stringify(entries));
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('反向自检：空清单扫描器在同一远端下不产出 local-only', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const emptyScan = async () => ({
      manifest: makeManifest({ objects: 0 }),
      unreadable: [] as string[],
      stats: { objects: 0, bytes: 0 },
    });
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal: emptyScan,
      providerFactory: () => fakeProvider(null),
    });
    assert.ok(diff !== undefined);
    await diff.observe(null);
    const entries = await diff.preview(null);
    assert.equal(entries.some((entry) => entry.class === 'local-only'), false);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
