import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SyncConfig } from '../../sync-config.ts';
import { SyncTransportError } from '../../transport.ts';
import type { RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import { createInMemoryGitHub, memProviderFactory } from '../../../../tests/helpers/in-memory-git.ts';
import {
  SyncV2NamespaceError,
  applySyncV2NamespaceMigration,
  previewSyncV2NamespaceMigration,
  readSyncV2Namespace,
} from './api.ts';

const memGit = createInMemoryGitHub();
const memFactory = memProviderFactory(memGit);

async function readSingleView(options: Parameters<typeof readSyncV2Namespace>[0]) {
  const res = await readSyncV2Namespace({ exec: memGit.exec, providerFactory: memFactory, ...options });
  assert.equal(res.views.length, 1);
  return res.views[0]!;
}

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args);
}

async function setup(root: string, opts: { legacy?: boolean; defaultV2?: string; legacyManifest?: string } = {}): Promise<{ bare: string; syncDir: string }> {
  const bare = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  const syncDir = path.join(root, 'sync');
  await fs.mkdir(syncDir, { recursive: true });
  git(root, ['init', '--bare', bare]);
  git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(root, ['init', '-b', 'main', seed]);
  git(seed, ['config', 'user.name', 'T']);
  git(seed, ['config', 'user.email', 't@e']);
  git(seed, ['remote', 'add', 'origin', bare]);
  await fs.mkdir(path.join(seed, 'snapshots'), { recursive: true });
  await fs.writeFile(path.join(seed, 'snapshots', 's1.json'), '{"v1":true}\n');
  if (opts.defaultV2 !== undefined) {
    await fs.mkdir(path.join(seed, 'objects'), { recursive: true });
    await fs.writeFile(path.join(seed, 'objects', 'manifest.json'), opts.defaultV2);
  }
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
    await fs.writeFile(path.join(legacy, 'objects', 'manifest.json'), opts.legacyManifest ?? '{"legacy":1}\n');
    await fs.writeFile(path.join(legacy, 'objects', 'skills.md'), 'legacy skill\n');
    git(legacy, ['add', '.']);
    git(legacy, ['commit', '-m', 'legacy v2']);
    git(legacy, ['push', 'origin', 'dsh-sync-v2']);
  }
  return { bare, syncDir };
}

const cfgOf = (bare: string, branch?: string): SyncConfig => ({
  schemaVersion: 2, transport: 'git',
  git: { repoUrl: bare, ...(branch === undefined ? {} : { branch }) },
});

test('T7：legacy 视图 + preview planId + apply 合并默认分支并保留旧分支 + 幂等', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-'));
  try {
    const { bare, syncDir } = await setup(root);
    const cfg = cfgOf(bare);
    const view = await readSingleView({ syncDir, config: cfg });
    assert.equal(view.mode, 'legacy');
    assert.equal(view.active?.branch, 'dsh-sync-v2');
    assert.equal(view.target?.branch, 'main');
    assert.equal(view.legacy?.present, true);
    assert.equal(view.legacy?.canMigrate, true);

    const preview = await previewSyncV2NamespaceMigration({ syncDir, config: cfg, exec: memGit.exec, providerFactory: memFactory });
    assert.equal(preview.status, 'ready');
    assert.match(preview.planId, /^sha256:[0-9a-f]{64}$/);
    assert.equal(preview.objects, 2);
    assert.ok((preview.bytes ?? 0) > 0);

    const result = await applySyncV2NamespaceMigration({ syncDir, config: cfg, planId: preview.planId, exec: memGit.exec, providerFactory: memFactory });
    assert.equal(result.migrated, true);
    assert.equal(result.status, 'migrated');
    assert.equal(result.legacyKept, true);
    const mainFiles = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean).sort();
    assert.ok(mainFiles.includes('snapshots/s1.json'));
    assert.ok(mainFiles.includes('objects/manifest.json'));
    assert.ok(mainFiles.includes('objects/skills.md'));
    assert.equal(git(bare, ['show', 'main:objects/manifest.json']), '{"legacy":1}');
    const legacyFiles = git(bare, ['ls-tree', '-r', '--name-only', 'dsh-sync-v2']).split('\n').filter(Boolean);
    assert.ok(legacyFiles.includes('objects/manifest.json'), '旧分支必须保留');

    const again = await previewSyncV2NamespaceMigration({ syncDir, config: cfg, exec: memGit.exec, providerFactory: memFactory });
    assert.equal(again.status, 'already-unified');
    const noop = await applySyncV2NamespaceMigration({ syncDir, config: cfg, planId: again.planId, exec: memGit.exec, providerFactory: memFactory });
    assert.equal(noop.migrated, false);
    assert.equal(noop.status, 'already-unified');
    const afterView = await readSingleView({ syncDir, config: cfg });
    assert.equal(afterView.mode, 'unified');
    assert.equal(afterView.active?.branch, 'main');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T7：planId 变化 → plan-changed 零写入；目标已有不同 v2 清单 / 显式分支 → blocked', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-plan-'));
  try {
    const { bare, syncDir } = await setup(root);
    const cfg = cfgOf(bare);
    const preview = await previewSyncV2NamespaceMigration({ syncDir, config: cfg, exec: memGit.exec, providerFactory: memFactory });
    // 并发推进默认分支（仅 v1 路径）
    const seed = path.join(root, 'seed');
    await fs.writeFile(path.join(seed, 'snapshots', 's2.json'), '{"v1":2}\n');
    git(seed, ['add', '.']);
    git(seed, ['commit', '-m', 'concurrent']);
    git(seed, ['push', 'origin', 'main']);
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, config: cfg, planId: preview.planId, exec: memGit.exec, providerFactory: memFactory }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'plan-changed',
    );
    assert.ok(!git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').includes('objects/manifest.json'));

    const blockedCfg = cfgOf(bare, 'dsh-sync-v2');
    const blocked = await previewSyncV2NamespaceMigration({ syncDir, config: blockedCfg, exec: memGit.exec, providerFactory: memFactory });
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.blockedReason, 'branch-explicit');
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, config: blockedCfg, planId: blocked.planId, exec: memGit.exec, providerFactory: memFactory }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'migration-blocked',
    );

    const root2 = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-diff-'));
    try {
      const s2 = await setup(root2, { defaultV2: '{"other":1}\n' });
      const diff = await previewSyncV2NamespaceMigration({ syncDir: s2.syncDir, config: cfgOf(s2.bare), exec: memGit.exec, providerFactory: memFactory });
      assert.equal(diff.status, 'blocked');
      assert.equal(diff.blockedReason, 'target-has-different-v2');
    } finally { await fs.rm(root2, { recursive: true, force: true }); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T7：未配置/不支持通道返回 unsupported 视图，preview 抛对应错误', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-unsupported-'));
  try {
    const unconfigured = await readSyncV2Namespace({ syncDir: root, config: null });
    assert.deepEqual(unconfigured, { views: [] });
    assert.deepEqual(await readSyncV2Namespace({ syncDir: root }), { views: [] });
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir: root, config: null }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'unconfigured',
    );
    const gist: SyncConfig = { schemaVersion: 2, transport: 'gist', gist: { gistId: 'abc123' } };
    const view = await readSingleView({ syncDir: root, config: gist });
    assert.equal(view.mode, 'unsupported');
    assert.equal(view.reason, 'channel-unsupported');
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir: root, config: gist }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'unsupported',
    );
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('T3 API：WebDAV/S3 命名空间视图、preview、apply 与 Gist unsupported', async () => {
  const store = new Map<string, Map<string, Uint8Array>>();
  const writes: Array<{ loc: string; key: string; ifNoneMatch: string | undefined }> = [];
  const factory = (spec: ProviderSpec): SyncProvider => {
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
        const bytes = store.get(loc)?.get(ref.key);
        if (bytes === undefined) throw new SyncTransportError('missing', { kind: 'notfound', retryable: false });
        return bytes;
      },
      async write(key: string, bytes: Uint8Array, opts?: { ifNoneMatch?: string }) {
        writes.push({ loc, key, ifNoneMatch: opts?.ifNoneMatch });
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
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-cloud-'));
  try {
    const config: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' } };
    const legacyBase = 'https://dav.example.com/dav/v2';
    const unifiedBase = 'https://dav.example.com/dav/dsh-config-manager/objects';
    store.set(legacyBase, new Map([
      ['manifest.json', new TextEncoder().encode('{"m":1}\n')],
      ['settings.json', new TextEncoder().encode('{"s":1}\n')],
    ]));
    const options = { syncDir: root, config, providerFactory: factory };
    const view = await readSingleView(options);
    assert.equal(view.channel, 'webdav');
    assert.equal(view.mode, 'legacy');
    assert.equal(view.active?.kind, 'webdav-collection');
    assert.equal(view.legacy?.location.path, 'v2');
    assert.equal(view.legacy?.canMigrate, true);
    const preview = await previewSyncV2NamespaceMigration(options);
    assert.equal(preview.status, 'ready');
    const result = await applySyncV2NamespaceMigration({ ...options, planId: preview.planId });
    assert.equal(result.migrated, true);
    assert.ok(store.get(unifiedBase)?.has('manifest.json'));
    assert.ok(store.get(legacyBase)?.has('manifest.json'), '旧位置保留');
    assert.equal(writes[writes.length - 1]?.key, 'manifest.json');
    assert.equal(writes[writes.length - 1]?.ifNoneMatch, '*');
    const again = await previewSyncV2NamespaceMigration(options);
    assert.equal(again.status, 'already-unified');

    const s3Config: SyncConfig = {
      schemaVersion: 2, transport: 's3',
      s3: { provider: 'minio', endpoint: 'https://s3.example.com', region: 'us-east-1', bucket: 'b', accessKeyId: 'id' },
    };
    store.set('dsh-config-manager/v2', new Map([['manifest.json', new TextEncoder().encode('{"s3":1}\n')]]));
    const s3View = await readSingleView({ syncDir: root, config: s3Config, providerFactory: factory });
    assert.equal(s3View.channel, 's3');
    assert.equal(s3View.mode, 'legacy');
    assert.equal(s3View.active?.kind, 's3-prefix');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('B2：显式 git.branch 在多 head 无 symref 仓库上返回视图/preview blocked，不抛 default-branch-unknown', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-explicit-multi-'));
  try {
    const { bare, syncDir } = await setup(root, { legacy: false });
    const seed = path.join(root, 'seed');
    git(seed, ['checkout', '-b', 'other']);
    await fs.writeFile(path.join(seed, 'snapshots', 'other.json'), '{"other":1}\n');
    git(seed, ['add', '.']);
    git(seed, ['commit', '-m', 'other head']);
    git(seed, ['push', 'origin', 'other']);
    git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/missing-default']);

    const explicit = cfgOf(bare, 'main');
    const view = await readSingleView({ syncDir, config: explicit });
    assert.equal(view.active?.branch, 'main');
    assert.equal(view.configuredBranch, 'main');
    const preview = await previewSyncV2NamespaceMigration({ syncDir, config: explicit, exec: memGit.exec, providerFactory: memFactory });
    assert.equal(preview.status, 'blocked');
    assert.equal(preview.blockedReason, 'branch-explicit');

    const auto = await readSingleView({ syncDir, config: cfgOf(bare) });
    assert.equal(auto.mode, 'unsupported');
    assert.equal(auto.reason, 'default-branch-unknown');
    const autoPreview = await previewSyncV2NamespaceMigration({ syncDir, config: cfgOf(bare), exec: memGit.exec, providerFactory: memFactory });
    assert.equal(autoPreview.status, 'blocked');
    assert.equal(autoPreview.blockedReason, 'default-branch-unknown');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('B2/缺口3：陈旧 planId 在全新 syncDir 上不创建 workdir；旧分支无 v2 数据时不误报 legacy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-stale-'));
  try {
    const { bare, syncDir } = await setup(root);
    const cfg = cfgOf(bare);
    const preview = await previewSyncV2NamespaceMigration({ syncDir, config: cfg, exec: memGit.exec, providerFactory: memFactory });
    await assert.rejects(fs.stat(path.join(syncDir, 'v2', 'work')), 'preview 不应创建共享 workdir');
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir, config: cfg, planId: 'sha256:deadbeef', exec: memGit.exec, providerFactory: memFactory }),
      (err: unknown) => err instanceof SyncV2NamespaceError && err.code === 'plan-changed',
    );
    await assert.rejects(fs.stat(path.join(syncDir, 'v2', 'work')), '陈旧 planId 不应创建共享 workdir');
    assert.ok(preview.planId.startsWith('sha256:'));

    const root2 = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-api-no-v2-legacy-'));
    try {
      const s2 = await setup(root2, { legacy: false });
      const legacySeed = path.join(root2, 'legacy-no-v2');
      git(root2, ['init', '-b', 'dsh-sync-v2', legacySeed]);
      git(legacySeed, ['config', 'user.name', 'T']);
      git(legacySeed, ['config', 'user.email', 't@e']);
      git(legacySeed, ['remote', 'add', 'origin', s2.bare]);
      await fs.mkdir(path.join(legacySeed, 'snapshots'), { recursive: true });
      await fs.writeFile(path.join(legacySeed, 'snapshots', 'old.json'), '{"v1":1}\n');
      git(legacySeed, ['add', '.']);
      git(legacySeed, ['commit', '-m', 'old branch without v2']);
      git(legacySeed, ['push', 'origin', 'dsh-sync-v2']);
      const view = await readSingleView({ syncDir: s2.syncDir, config: cfgOf(s2.bare) });
      assert.equal(view.mode, 'unified');
      assert.equal(view.legacy, null, '旧分支不含 v2 manifest 时不得显示旧位置');
    } finally { await fs.rm(root2, { recursive: true, force: true }); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
