import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeSyncConfig, type SyncConfig } from '../../sync-config.ts';
import { SyncTransportError } from '../../transport.ts';
import type { RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import { createInMemoryGitHub, memProviderFactory } from '../../../../tests/helpers/in-memory-git.ts';
import {
  SyncV2NamespaceError,
  applySyncV2NamespaceMigration as rawApplySyncV2NamespaceMigration,
  previewSyncV2NamespaceMigration as rawPreviewSyncV2NamespaceMigration,
  readSyncV2Namespace as rawReadSyncV2Namespace,
} from './api.ts';

const memGit = createInMemoryGitHub();
const memFactory = memProviderFactory(memGit);

const readSyncV2Namespace = (opts: Parameters<typeof rawReadSyncV2Namespace>[0]) =>
  rawReadSyncV2Namespace({ exec: memGit.exec, providerFactory: memFactory, ...opts });
const previewSyncV2NamespaceMigration = (opts: Parameters<typeof rawPreviewSyncV2NamespaceMigration>[0]) =>
  rawPreviewSyncV2NamespaceMigration({ exec: memGit.exec, providerFactory: memFactory, ...opts });
const applySyncV2NamespaceMigration = (opts: Parameters<typeof rawApplySyncV2NamespaceMigration>[0]) =>
  rawApplySyncV2NamespaceMigration({ exec: memGit.exec, providerFactory: memFactory, ...opts });

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args);
}

async function makeGitRepo(root: string, opts: { legacy?: boolean } = {}): Promise<string> {
  const bare = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  git(root, ['init', '--bare', bare]);
  git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(root, ['init', '-b', 'main', seed]);
  git(seed, ['config', 'user.name', 'T']);
  git(seed, ['config', 'user.email', 't@e']);
  git(seed, ['remote', 'add', 'origin', bare]);
  await fs.mkdir(path.join(seed, 'snapshots'), { recursive: true });
  await fs.writeFile(path.join(seed, 'snapshots', 's1.json'), '{"v1":1}\n');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'main']);
  git(seed, ['push', 'origin', 'main']);
  if (opts.legacy !== false) {
    const legacy = path.join(root, 'legacy');
    git(root, ['init', '-b', 'dsh-sync-v2', legacy]);
    git(legacy, ['config', 'user.name', 'T']);
    git(legacy, ['config', 'user.email', 't@e']);
    git(legacy, ['remote', 'add', 'origin', bare]);
    await fs.mkdir(path.join(legacy, 'objects'), { recursive: true });
    await fs.writeFile(path.join(legacy, 'objects', 'manifest.json'), '{"legacy":1}\n');
    await fs.writeFile(path.join(legacy, 'objects', 'skills.md'), 'legacy skill\n');
    git(legacy, ['add', '.']);
    git(legacy, ['commit', '-m', 'legacy']);
    git(legacy, ['push', 'origin', 'dsh-sync-v2']);
  }
  return bare;
}

function makeStores() {
  const store = new Map<string, Map<string, Uint8Array>>();
  const bucket = (loc: string): Map<string, Uint8Array> => {
    let b = store.get(loc);
    if (b === undefined) { b = new Map(); store.set(loc, b); }
    return b;
  };
  const seed = (loc: string, entries: Record<string, string>): void => {
    const b = bucket(loc);
    for (const [key, body] of Object.entries(entries)) b.set(key, new TextEncoder().encode(body));
  };
  return { store, bucket, seed };
}

function fakeFactory(
  store: Map<string, Map<string, Uint8Array>>,
  onRead?: (loc: string) => void,
): (spec: ProviderSpec) => SyncProvider {
  return (spec: ProviderSpec): SyncProvider => {
    if (spec.kind === 'git') return memFactory(spec);
    const loc = spec.kind === 'webdav' ? (spec.baseUrl ?? '') : spec.kind === 's3' ? (spec.prefix ?? '') : 'other';
    const bucket = () => {
      let b = store.get(loc);
      if (b === undefined) { b = new Map(); store.set(loc, b); }
      return b;
    };
    return {
      id: `fake:${loc}`,
      kind: spec.kind,
      capabilities: new Set(['list', 'read', 'write', 'delete']),
      async connect() {},
      async list() { return [...(store.get(loc) ?? new Map()).entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })); },
      async listDetailed() {
        if (!store.has(loc)) return { kind: 'missing' };
        return { kind: 'ok', objects: [...bucket().entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) };
      },
      async read(ref: RemoteObjectRef) {
        onRead?.(loc);
        const bytes = store.get(loc)?.get(ref.key);
        if (bytes === undefined) throw new SyncTransportError('missing', { kind: 'notfound', retryable: false });
        return bytes;
      },
      async write(key: string, bytes: Uint8Array, opts?: { ifNoneMatch?: string }) {
        const b = bucket();
        if (opts?.ifNoneMatch === '*' && b.has(key)) throw new SyncTransportError('conflict', { kind: 'conflict', retryable: false });
        b.set(key, bytes);
        return { key, size: bytes.byteLength };
      },
      async remove() {},
      async getVersion() { return undefined; },
      async checkIntegrity() { return 'ok'; },
    } as unknown as SyncProvider;
  };
}

const gitCfg = (bare: string): SyncConfig => ({
  schemaVersion: 2, transport: 'git', git: { repoUrl: bare },
});
const webdavCfg: SyncConfig = {
  schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' },
};
const s3Cfg: SyncConfig = {
  schemaVersion: 2, transport: 's3',
  s3: { provider: 'minio', endpoint: 'https://s3.example.com', region: 'us-east-1', bucket: 'team-bucket', accessKeyId: 'id' },
};
const gistCfg: SyncConfig = {
  schemaVersion: 2, transport: 'gist', gist: { gistId: 'aa5a315d61ae9438b18d', filePrefix: 'team-sync' },
};
const WEBDAV_LEGACY = 'https://dav.example.com/dav/v2';
const WEBDAV_UNIFIED = 'https://dav.example.com/dav/dsh-config-manager/objects';
const S3_LEGACY = 'dsh-config-manager/v2';
const S3_UNIFIED = 'dsh-config-manager/objects';

function assertUnconfiguredError(error: unknown): boolean {
  return error instanceof SyncV2NamespaceError
    && error.code === 'unconfigured'
    && error.detail === 'channel-unconfigured';
}

function assertUnsupportedError(error: unknown): boolean {
  return error instanceof SyncV2NamespaceError
    && error.code === 'unsupported'
    && error.detail === 'channel-unsupported';
}

test('多通道 GET：无配置 views:[]、单通道 {views:[view]}、Gist unsupported', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-empty-'));
  try {
    assert.deepEqual(await readSyncV2Namespace({ syncDir: root }), { views: [] });
    assert.deepEqual(await readSyncV2Namespace({ syncDir: root, config: null }), { views: [] });

    const bare = await makeGitRepo(root);
    const syncDir = path.join(root, 'sync-single');
    await writeSyncConfig(syncDir, gitCfg(bare));
    const single = await readSyncV2Namespace({ syncDir });
    assert.equal(single.views.length, 1);
    assert.equal(single.views[0]?.channel, 'git');
    assert.equal(single.views[0]?.mode, 'legacy');
    assert.equal(single.views[0]?.legacy?.canMigrate, true);

    const gistDir = path.join(root, 'sync-gist');
    await writeSyncConfig(gistDir, gistCfg);
    const gist = await readSyncV2Namespace({ syncDir: gistDir });
    assert.equal(gist.views.length, 1);
    assert.equal(gist.views[0]?.channel, 'gist');
    assert.equal(gist.views[0]?.mode, 'unsupported');
    assert.equal(gist.views[0]?.reason, 'channel-unsupported');
    assert.equal(gist.views[0]?.active, null);
    assert.equal(gist.views[0]?.legacy, null);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('B1：已配置但配置读取失败/被校验丢弃的通道返回 mode:error/config-invalid，不静默消失', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-config-invalid-'));
  try {
    const syncDir = path.join(root, 'sync');
    await fs.mkdir(syncDir, { recursive: true });
    await fs.writeFile(path.join(syncDir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5,
      transport: 'git',
      git: { repoUrl: 'https://127.0.0.1/private.git' },
    }), 'utf8');
    const single = await readSyncV2Namespace({ syncDir });
    assert.equal(single.views.length, 1, '已配置的 git 通道不得静默消失');
    assert.equal(single.views[0]?.channel, 'git');
    assert.equal(single.views[0]?.mode, 'error');
    assert.equal(single.views[0]?.reason, 'config-invalid');
    assert.equal(single.views[0]?.active, null);
    assert.equal(single.views[0]?.target, null);
    assert.equal(single.views[0]?.legacy, null);
    assert.equal(single.views[0]?.configuredBranch, null);
    const raw = JSON.stringify(single);
    assert.equal(raw.includes('127.0.0.1'), false, '不得回显被拒绝的 repoUrl/绝对地址');
    assert.equal(raw.includes('private.git'), false, '不得回显被拒绝的 repoUrl');

    await writeSyncConfig(syncDir, gistCfg);
    const multi = await readSyncV2Namespace({ syncDir });
    assert.deepEqual(multi.views.map((v) => v.channel), ['git', 'gist']);
    assert.equal(multi.views[0]?.mode, 'error');
    assert.equal(multi.views[0]?.reason, 'config-invalid');
    assert.equal(multi.views[1]?.mode, 'unsupported');

    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir, channel: 'git' }),
      assertUnconfiguredError,
    );
  } finally { await fs.rm(root, { recursive: true, force: true }); }

  const root2 = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-s3-invalid-'));
  try {
    const syncDir = path.join(root2, 'sync');
    await fs.mkdir(syncDir, { recursive: true });
    await fs.writeFile(path.join(syncDir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5,
      transport: 's3',
    }), 'utf8');
    const minio = {
      endpoint: 'https://minio.example.com:9000', region: 'us-east-1', bucket: 'team-bucket', accessKeyId: 'id',
    };
    const oss = {
      endpoint: 'https://oss-cn-hangzhou.aliyuncs.com', region: 'cn-hangzhou', bucket: 'team-bucket', accessKeyId: 'AK',
    };
    await fs.writeFile(path.join(syncDir, 'sync-cloud-config.json'), JSON.stringify({
      schemaVersion: 1,
      savedProviders: { minio, oss },
    }), 'utf8');
    const s3Res = await readSyncV2Namespace({ syncDir });
    assert.equal(s3Res.views.length, 1, '已保存多 S3 provider 但无活动指针时 s3 行不得静默消失');
    assert.equal(s3Res.views[0]?.channel, 's3');
    assert.equal(s3Res.views[0]?.mode, 'error');
    assert.equal(s3Res.views[0]?.reason, 'config-invalid');
    assert.equal(s3Res.views[0]?.active, null);
    const raw = JSON.stringify(s3Res);
    assert.equal(raw.includes('minio.example.com'), false, '不得回显 endpoint');
    assert.equal(raw.includes('accessKeyId'), false, '不得回显凭据字段');
  } finally { await fs.rm(root2, { recursive: true, force: true }); }
});

test('多通道 GET：只列已配置通道，固定顺序 git→webdav→s3→gist，各自 legacy 独立', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-order-'));
  try {
    const bare = await makeGitRepo(root);
    const { store, seed } = makeStores();
    seed(WEBDAV_LEGACY, { 'manifest.json': '{"webdav":1}\n' });
    seed(S3_LEGACY, { 'manifest.json': '{"s3":1}\n' });
    const syncDir = path.join(root, 'sync');
    // 写入顺序故意打乱，验证输出固定按通道顺序
    await writeSyncConfig(syncDir, s3Cfg);
    await writeSyncConfig(syncDir, gistCfg);
    await writeSyncConfig(syncDir, webdavCfg);
    await writeSyncConfig(syncDir, gitCfg(bare));

    const res = await readSyncV2Namespace({ syncDir, providerFactory: fakeFactory(store) });
    assert.deepEqual(res.views.map((v) => v.channel), ['git', 'webdav', 's3', 'gist']);
    const [gitView, webdavView, s3View, gistView] = res.views;
    assert.equal(gitView?.mode, 'legacy');
    assert.equal(gitView?.active?.branch, 'dsh-sync-v2');
    assert.equal(gitView?.legacy?.location.path, 'objects');
    assert.equal(gitView?.legacy?.canMigrate, true);
    assert.equal(webdavView?.mode, 'legacy');
    assert.equal(webdavView?.active?.kind, 'webdav-collection');
    assert.equal(webdavView?.active?.path, 'v2');
    assert.equal(webdavView?.legacy?.canMigrate, true);
    assert.equal(webdavView?.configuredBranch, null);
    assert.equal(s3View?.mode, 'legacy');
    assert.equal(s3View?.active?.kind, 's3-prefix');
    assert.equal(s3View?.active?.path, 'dsh-config-manager/v2');
    assert.equal(s3View?.legacy?.canMigrate, true);
    assert.equal(gistView?.mode, 'unsupported');
    assert.equal(gistView?.reason, 'channel-unsupported');
    for (const view of res.views) {
      assert.equal(JSON.stringify(view).includes('secret'), false);
      assert.equal(JSON.stringify(view).includes('accessKey'), false);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('多通道 GET：单通道探测失败只把该行标为 mode:error，不拖垮其他行且不回显路径/stderr', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-error-'));
  try {
    const bare = await makeGitRepo(root);
    const { store, seed } = makeStores();
    seed(S3_LEGACY, { 'manifest.json': '{"s3":1}\n' });
    const syncDir = path.join(root, 'sync');
    await writeSyncConfig(syncDir, gitCfg(bare));
    await writeSyncConfig(syncDir, webdavCfg);
    await writeSyncConfig(syncDir, s3Cfg);
    await writeSyncConfig(syncDir, gistCfg);

    const secretPath = path.join(root, 'secret-absolute-path');
    const factory = fakeFactory(store, (loc) => {
      if (loc.startsWith('https://dav.example.com/')) {
        throw new Error(`fatal: authentication failed at ${secretPath} token=topsecret`);
      }
    });
    const res = await readSyncV2Namespace({ syncDir, providerFactory: factory });
    assert.deepEqual(res.views.map((v) => v.channel), ['git', 'webdav', 's3', 'gist']);
    const webdavView = res.views[1];
    assert.equal(webdavView?.mode, 'error');
    assert.equal(webdavView?.reason, 'probe-failed');
    assert.equal(webdavView?.active, null);
    assert.equal(webdavView?.target, null);
    assert.equal(webdavView?.legacy, null);
    assert.equal(res.views[0]?.channel, 'git');
    assert.notEqual(res.views[0]?.mode, 'error');
    assert.equal(res.views[2]?.channel, 's3');
    assert.equal(res.views[2]?.mode, 'legacy');
    assert.equal(res.views[3]?.mode, 'unsupported');
    const raw = JSON.stringify(res);
    assert.equal(raw.includes(secretPath), false, '不得回显绝对路径');
    assert.equal(raw.includes('topsecret'), false, '不得回显凭据/原始错误消息');
    assert.equal(raw.includes('fatal:'), false, '不得回显 git stderr');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('多通道 POST：缺省取活动通道；可迁移非活动 S3；跨通道 planId → plan-changed', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-post-'));
  try {
    const bare = await makeGitRepo(root);
    const { store, seed, bucket } = makeStores();
    seed(S3_LEGACY, { 'manifest.json': '{"s3":1}\n', 'settings.json': '{"s":1}\n' });
    const syncDir = path.join(root, 'sync');
    await writeSyncConfig(syncDir, gitCfg(bare));
    await writeSyncConfig(syncDir, s3Cfg); // 活动通道 = s3
    const providerFactory = fakeFactory(store);

    const activePreview = await previewSyncV2NamespaceMigration({ syncDir, providerFactory });
    assert.equal(activePreview.channel, 's3');
    assert.equal(activePreview.status, 'ready');

    const gitPreview = await previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 'git' });
    assert.equal(gitPreview.channel, 'git');
    assert.equal(gitPreview.status, 'ready');

    // 用 git 的 planId 去 apply s3（活动通道）→ 409 plan-changed，零写入
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, providerFactory, planId: gitPreview.planId }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'plan-changed',
    );
    assert.equal(bucket(S3_UNIFIED).has('manifest.json'), false);
    assert.equal(git(bare, ['ls-tree', '-r', '--name-only', 'main']).includes('objects/manifest.json'), false);

    // 非活动通道 s3 按自己的配置迁移成功
    const s3Preview = await previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 's3' });
    const applied = await applySyncV2NamespaceMigration({
      syncDir, providerFactory, channel: 's3', planId: s3Preview.planId,
    });
    assert.equal(applied.channel, 's3');
    assert.equal(applied.migrated, true);
    assert.equal(bucket(S3_UNIFIED).has('manifest.json'), true);
    assert.equal(bucket(S3_LEGACY).has('manifest.json'), true, '旧位置保留');
    assert.equal(bucket(WEBDAV_UNIFIED).has('manifest.json'), false);

    const after = await readSyncV2Namespace({ syncDir, providerFactory });
    assert.deepEqual(after.views.map((v) => [v.channel, v.mode]), [['git', 'legacy'], ['s3', 'unified']]);
    const again = await previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 's3' });
    assert.equal(again.status, 'already-unified');

    // 请求 channel 与 planId 不符 → plan-changed
    const otherS3 = await previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 's3' });
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, providerFactory, channel: 'git', planId: otherS3.planId }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'plan-changed',
    );
    assert.equal(git(bare, ['ls-tree', '-r', '--name-only', 'main']).includes('objects/manifest.json'), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('多通道 POST：活动为 S3 时按 channel 迁移非活动 Git', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-git-'));
  try {
    const bare = await makeGitRepo(root);
    const { store, seed } = makeStores();
    seed(S3_LEGACY, { 'manifest.json': '{"s3":1}\n' });
    const syncDir = path.join(root, 'sync');
    await writeSyncConfig(syncDir, s3Cfg);
    await writeSyncConfig(syncDir, gitCfg(bare));
    await writeSyncConfig(syncDir, s3Cfg); // 活动通道 = s3，git 仍配置

    const preview = await previewSyncV2NamespaceMigration({ syncDir, providerFactory: memFactory, exec: memGit.exec, channel: 'git' });
    assert.equal(preview.channel, 'git');
    assert.equal(preview.status, 'ready');
    const result = await applySyncV2NamespaceMigration({
      syncDir, providerFactory: memFactory, exec: memGit.exec, channel: 'git', planId: preview.planId,
    });
    assert.equal(result.channel, 'git');
    assert.equal(result.migrated, true);
    assert.equal(result.legacyKept, true);
    textIncludes(git(bare, ['ls-tree', '-r', '--name-only', 'main']), 'objects/manifest.json');
    textIncludes(git(bare, ['ls-tree', '-r', '--name-only', 'dsh-sync-v2']), 'objects/manifest.json');
    assert.equal(store.get(S3_UNIFIED)?.has('manifest.json') ?? false, false, '迁移 git 不应触碰 s3');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

function textIncludes(haystack: string, needle: string): void {
  assert.ok(haystack.split('\n').includes(needle), `expected ${needle} in tree`);
}

test('多通道 POST：未配置/不支持/非法 channel/多通道 blocked 各自独立', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-multi-errors-'));
  try {
    const bare = await makeGitRepo(root);
    const { store, seed, bucket } = makeStores();
    seed(S3_LEGACY, { 'manifest.json': '{"s3":1}\n' });
    bucket(S3_UNIFIED).set('manifest.json', new TextEncoder().encode('{"other":1}\n'));
    const syncDir = path.join(root, 'sync');
    await writeSyncConfig(syncDir, gitCfg(bare));
    await writeSyncConfig(syncDir, s3Cfg);
    const providerFactory = fakeFactory(store);

    // 显式未配置通道（webdav/gist 未配置）
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 'webdav' }),
      assertUnconfiguredError,
    );
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 'gist' }),
      assertUnconfiguredError,
    );

    // 非法 channel
    for (const bad of ['', 'ftp', 'GIT', 42]) {
      await assert.rejects(
        () => previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: bad as never }),
        (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'invalid-request',
      );
    }

    // 多通道 blocked 独立：git ready，s3 target-has-different-v2
    const gitPreview = await previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 'git' });
    assert.equal(gitPreview.status, 'ready');
    const s3Preview = await previewSyncV2NamespaceMigration({ syncDir, providerFactory, channel: 's3' });
    assert.equal(s3Preview.status, 'blocked');
    assert.equal(s3Preview.blockedReason, 'target-has-different-v2');
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, providerFactory, channel: 's3', planId: s3Preview.planId }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'migration-blocked',
    );

    // 配置 gist 后显式 gist → channel-unsupported；默认活动 gist 也 unsupported
    await writeSyncConfig(syncDir, gistCfg);
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir, channel: 'gist' }),
      assertUnsupportedError,
    );
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir }),
      assertUnsupportedError,
    );
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, planId: 'sha256:deadbeef', channel: 'gist' }),
      assertUnsupportedError,
    );
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
