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
import { classifyObjectFacts } from './sources.ts';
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
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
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
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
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
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
    assert.equal(entries.some((entry) => entry.class === 'local-only'), false);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

function manifestWith(objects: Record<string, { hash: string; size: number }>): ManifestV2 {
  const base = makeManifest({ objects: 0 });
  const entries: ManifestV2['objects'] = {};
  for (const [path, entry] of Object.entries(objects)) {
    entries[path] = { path, hash: entry.hash, size: entry.size, kind: 'file' };
  }
  return { ...base, objects: entries };
}

const EMPTY_SCAN = async () => ({
  manifest: makeManifest({ objects: 0 }),
  unreadable: [] as string[],
  stats: { objects: 0, bytes: 0 },
});

test('A7 remote-only：远端有、本机没有 ⇒ 判 remote-only，且不出现 local-only/conflict', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const remoteHash = `sha256:${'a'.repeat(64)}`;
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal: EMPTY_SCAN,
      providerFactory: () => fakeProvider(
        manifestWith({ 'skills/remote.txt': { hash: remoteHash, size: 3 } }),
        [{ key: 'skills/remote.txt', hash: remoteHash, size: 3 }],
      ),
    });
    assert.ok(diff !== undefined);
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
    assert.deepEqual(
      entries.filter((entry) => entry.path === 'skills/remote.txt').map((entry) => entry.class),
      ['remote-only'],
    );
    assert.equal(entries.some((entry) => entry.class === 'local-only' || entry.class === 'conflict'), false);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A7 conflict：本机与远端都改过、且都与基线不同 ⇒ 判 conflict', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const local = await makeSectionScanLocal({ adapters: [fakeAdapter()], host: HOST })(null);
    const localEntry = Object.values(local.manifest.objects)[0];
    assert.ok(localEntry !== undefined);
    const remoteHash = `sha256:${'b'.repeat(64)}`;
    const baselineHash = `sha256:${'c'.repeat(64)}`;
    await mkdir(join(syncDir, 'v2', 'baseline'), { recursive: true });
    await writeFile(
      join(syncDir, 'v2', 'baseline', 'default.json'),
      JSON.stringify({
        schema: 'dcm-sync-baseline-v1',
        groupId: 'default',
        savedAt: 1,
        manifest: manifestWith({ [localEntry.path]: { hash: baselineHash, size: 1 } }),
      }),
      'utf8',
    );
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal: async () => local,
      providerFactory: () => fakeProvider(
        manifestWith({ [localEntry.path]: { hash: remoteHash, size: 1 } }),
        [{ key: localEntry.path, hash: remoteHash, size: 1 }],
      ),
    });
    assert.ok(diff !== undefined);
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
    assert.deepEqual(
      entries.filter((entry) => entry.path === localEntry.path).map((entry) => entry.class),
      ['conflict'],
    );
    assert.equal(
      entries.some((entry) => entry.class === 'both' || entry.class === 'local-only' || entry.class === 'remote-only'),
      false,
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A7: preview never emits new (baseline-missing same-hash is both); classifyObjectFacts owns new', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const local = await makeSectionScanLocal({ adapters: [fakeAdapter()], host: HOST })(null);
    const localEntry = Object.values(local.manifest.objects)[0];
    assert.ok(localEntry !== undefined);
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal: async () => local,
      providerFactory: () => fakeProvider(
        manifestWith({ [localEntry.path]: { hash: localEntry.hash, size: localEntry.size } }),
        [{ key: localEntry.path, hash: localEntry.hash, size: localEntry.size }],
      ),
    });
    assert.ok(diff !== undefined);
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
    // 已记录的投影差：classifyRemoteDiff 没有 new 分支，这一格落 both（见 diff-source.ts 注释）。
    assert.deepEqual(
      entries.filter((entry) => entry.path === localEntry.path).map((entry) => entry.class),
      ['both'],
    );
    // 五类权威（计划/合并用）在同一输入下判 new —— preview 是三方比较，没有「计划新增」的位置。
    assert.equal(
      classifyObjectFacts({ path: localEntry.path, localHash: localEntry.hash, remoteHash: localEntry.hash }),
      'new',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A7 both：两侧同 hash（基线缺失）判 both，且不出现 local-only/remote-only/conflict/unknown', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const local = await makeSectionScanLocal({ adapters: [fakeAdapter()], host: HOST })(null);
    const localEntry = Object.values(local.manifest.objects)[0];
    assert.ok(localEntry !== undefined);
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal: async () => local,
      providerFactory: () => fakeProvider(
        manifestWith({ [localEntry.path]: { hash: localEntry.hash, size: localEntry.size } }),
        [{ key: localEntry.path, hash: localEntry.hash, size: localEntry.size }],
      ),
    });
    assert.ok(diff !== undefined);
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
    assert.deepEqual(
      entries.filter((entry) => entry.path === localEntry.path).map((entry) => entry.class),
      ['both'],
    );
    const classes = new Set(entries.map((entry) => entry.class));
    for (const other of ['local-only', 'remote-only', 'conflict', 'unknown'] as const) {
      assert.equal(classes.has(other), false, `unexpected class ${other}`);
    }
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A7 unknown：远端对象引用缺 hash ⇒ 判 unknown，且不落成 both/local-only/remote-only/conflict', async () => {
  const syncDir = await makeConfiguredDir();
  try {
    const diff = await makeHostDiffDeps({
      syncDir,
      credentials: credentials(),
      scanLocal: EMPTY_SCAN,
      // 远端清单为空，但对象列表里有一条没有 hash 的引用：无法判定，只能 unknown。
      providerFactory: () => fakeProvider(manifestWith({}), [{ key: 'skills/no-hash.txt', size: 4 }]),
    });
    assert.ok(diff !== undefined);
    const observation = await diff.observe(null);
    const entries = await diff.preview(observation);
    assert.deepEqual(
      entries.filter((entry) => entry.path === 'skills/no-hash.txt').map((entry) => entry.class),
      ['unknown'],
    );
    const classes = new Set(entries.map((entry) => entry.class));
    for (const other of ['both', 'local-only', 'remote-only', 'conflict'] as const) {
      assert.equal(classes.has(other), false, `unexpected class ${other}`);
    }
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
