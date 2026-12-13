/**
 * host-diff 三分支：没配置 → undefined；配置了但凭据取不到 → 带码错误且不泄漏；
 * 配置正常 → observe 返回三态之一。provider 用注入替身，测试不触网。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { SyncProvider } from '../contracts.ts';
import { makeManifest } from '../coordinator/test-fixtures.ts';
import {
  deriveS3V2Prefix,
  deriveWebDavV2BaseUrl,
  makeHostDiffDeps,
  resolveHostProviderSpec,
} from './host-diff.ts';
import type { HostCredentialPort } from './host-diff.ts';
import { GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts';

async function makeSyncDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-host-diff-'));
}

function fakeScanLocal() {
  return async () => ({
    manifest: makeManifest({ objects: 1 }),
    unreadable: [] as string[],
    stats: { objects: 1, bytes: 0 },
  });
}

function credentials(map: Record<string, string>): HostCredentialPort {
  return {
    async resolve(ref) {
      const value = map[ref];
      return value === undefined ? undefined : { value };
    },
  };
}

function fakeProvider(listing: unknown): SyncProvider {
  return {
    id: 'fake',
    kind: 'webdav',
    capabilities: new Set(['list', 'read', 'write', 'delete']),
    connect: async () => undefined,
    test: async () => ({ ok: true, message: 'ok', capabilities: new Set(['list', 'read']) }),
    list: async () => [],
    listDetailed: async () => listing,
    read: async () => {
      const error = new Error('not found');
      (error as { code?: string }).code = 'ENOENT';
      throw error;
    },
    write: async (key: string) => ({ key }),
    remove: async () => undefined,
    getVersion: async () => undefined,
    checkIntegrity: async () => 'ok',
  } as SyncProvider;
}

test('未配置通道 ⇒ makeHostDiffDeps 返回 undefined（不是抛错）', async () => {
  const syncDir = await makeSyncDir();
  try {
    const source = await makeHostDiffDeps({
      syncDir,
      adapters: [],
      credentials: credentials({}),
      scanLocal: fakeScanLocal(),
    });
    assert.equal(source, undefined);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('配置了 webdav 但密码槽位为空 ⇒ 带码错误，detail 只含通道与槽位名', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dsh', username: 'u' } }),
      'utf8',
    );
    const source = await makeHostDiffDeps({
      syncDir,
      adapters: [],
      credentials: credentials({}),
      scanLocal: fakeScanLocal(),
    });
    assert.ok(source !== undefined);
    await assert.rejects(
      () => source.observe(null),
      (error: unknown) => {
        const coded = error as { code?: string; detail?: string; message?: string };
        assert.equal(coded.code, 'credential-missing');
        assert.match(coded.message ?? '', /channel=webdav ref=/);
        assert.equal((coded.message ?? '').includes('secret-value'), false);
        return true;
      },
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('配置正常 ⇒ observe 返回三态之一，且 provider 的底层错误不进 detail', async () => {
  const syncDir = await makeSyncDir();
  try {
    await mkdir(join(syncDir, 'v2'), { recursive: true });
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dsh', username: 'u' } }),
      'utf8',
    );
    const source = await makeHostDiffDeps({
      syncDir,
      adapters: [],
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD: 'secret-value' }),
      scanLocal: fakeScanLocal(),
      providerFactory: () =>
        fakeProvider({
          kind: 'ok',
          objects: [],
        }),
    });
    assert.ok(source !== undefined);
    const view = await source.observe(null);
    assert.ok(['ok', 'missing', 'corrupt'].includes(view.remote.status));
    assert.equal(JSON.stringify(view).includes('secret-value'), false);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('git 通道配置了 subdir ⇒ objectsRoot 自动落入 <subdir>/objects（不污染仓库根目录）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 4, transport: 'git', git: { repoUrl: 'https://example.com/repo.git', subdir: 'backup/dsh' } }),
      'utf8',
    );
    const spec = await resolveHostProviderSpec({
      syncDir,
      credentials: credentials({}),
      gitWorkdir: join(syncDir, 'work'),
    });
    assert.ok(spec !== null && spec.kind === 'git');
    assert.equal(spec.objectsRoot, 'backup/dsh/objects');
    assert.equal(spec.branch, GIT_V2_DEFAULT_BRANCH);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('Phase 1.1：WebDAV 与 S3 派生 /v2 隔离命名空间且幂等', async () => {
  assert.equal(deriveWebDavV2BaseUrl('https://dav.example.com/dsh/'), 'https://dav.example.com/dsh/v2');
  assert.equal(deriveWebDavV2BaseUrl('https://dav.example.com/dsh/v2'), 'https://dav.example.com/dsh/v2');
  assert.equal(deriveWebDavV2BaseUrl('https://dav.example.com/dsh/v2/'), 'https://dav.example.com/dsh/v2');

  assert.equal(deriveS3V2Prefix(undefined), 'dsh-config-manager/v2');
  assert.equal(deriveS3V2Prefix('custom/prefix/'), 'custom/prefix/v2');
  assert.equal(deriveS3V2Prefix('custom/prefix/v2'), 'custom/prefix/v2');
  assert.equal(deriveS3V2Prefix('v2'), 'v2');

  const syncDir = await makeSyncDir();
  try {
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dsh', username: 'u' } }),
      'utf8',
    );
    const webdavSpec = await resolveHostProviderSpec({
      syncDir,
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD: 'pw' }),
    });
    assert.ok(webdavSpec !== null && webdavSpec.kind === 'webdav');
    assert.equal(webdavSpec.baseUrl, 'https://dav.example.com/dsh/v2');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
