/**
 * Issue #207：非默认 Profile 的 Sync v2 凭据必须与写入端使用同一个逻辑槽位。
 *
 * 这些用例通过 `<tmp>/sync-profiles/<profile>` 布局覆盖真实作用域目录，
 * 只注入档案自己的 `__<PROFILE>` 槽位；默认档案则继续断言历史裸槽位。
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { HostContext } from '../src/core/types.ts';
import type { MutationLockPort, MutationLockToken } from '../src/utils/env-lock.ts';
import { createSyncV2LockScope } from '../src/sync/v2/coordinator/lock-scope.ts';
import { parseSyncBody } from '../src/routes/route-support.ts';
import type { SyncConfig } from '../src/sync/sync-config.ts';
import { writeSyncConfig } from '../src/sync/sync-config.ts';
import { syncScopeFor } from '../src/sync/sync-scope.ts';
import {
  MANIFEST_V2_SCHEMA,
  MANIFEST_V2_VERSION,
  type ContentHash,
  type ManifestV2,
  type ObjectEntry,
  type ProviderCapability,
  type ProviderProbeResult,
  type RemoteObjectRef,
  type SyncProvider,
} from '../src/sync/v2/contracts.ts';
import type { SectionId } from '../src/schema/types.ts';
import { hashBytes } from '../src/sync/v2/core/handlers/conflict.ts';
import { makeManifest } from '../src/sync/v2/coordinator/test-fixtures.ts';
import { makeHostV2AutosyncRunner } from '../src/sync/v2/coordinator/host-autosync.ts';
import type { LocalSectionSource } from '../src/sync/v2/engine/executor.ts';
import type { ProviderSpec } from '../src/sync/v2/providers/provider-factory.ts';
import type { ObjectListOutcome } from '../src/sync/v2/providers/listing.ts';
import type { CapabilityAwareObserver } from '../src/sync/v2/providers/observe.ts';
import { listHostRemoteV2Timeline } from '../src/sync/v2/timeline/remote-timeline.ts';
import {
  createHostRemoteReader,
  makeHostDiffDeps,
  resolveHostChannelCipher,
  resolveHostChannelEncryption,
  resolveHostProviderSpec,
} from '../src/sync/v2/engine/host-diff.ts';
import type { HostCredentialPort } from '../src/sync/v2/engine/host-diff.ts';
import { createSyncV2RunHost } from '../src/sync/v2/engine/host-run.ts';
import { makeSyncV2Runtime } from '../src/sync/v2/engine/runtime.ts';
import { SyncTransportError } from '../src/sync/transport.ts';

const DESKTOP_WEBDAV_PASSWORD = 'DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD__DESKTOP';
const DESKTOP_S3_SECRET = 'DSH_CONFIG_MANAGER_SYNC_S3_SECRET_ACCESS_KEY__DESKTOP';
const DESKTOP_GIT_TOKEN = 'DSH_CONFIG_MANAGER_SYNC_TOKEN__DESKTOP';
const BARE_WEBDAV_PASSWORD = 'DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD';
const BARE_S3_SECRET = 'DSH_CONFIG_MANAGER_SYNC_S3_SECRET_ACCESS_KEY';
const BARE_GIT_TOKEN = 'DSH_CONFIG_MANAGER_SYNC_TOKEN';
const DESKTOP_WEBDAV_ENCRYPT = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_WEBDAV__DESKTOP';
const BARE_WEBDAV_ENCRYPT = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_WEBDAV';

const webdavConfig: SyncConfig = {
  schemaVersion: 2,
  transport: 'webdav',
  webdav: { url: 'https://dav.example.com/dsh', username: 'u' },
};
const s3Config: SyncConfig = {
  schemaVersion: 2,
  transport: 's3',
  s3: {
    provider: 's3',
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    bucket: 'bucket',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  },
};
const gistConfig: SyncConfig = {
  schemaVersion: 2,
  transport: 'gist',
  gist: { gistId: 'abcdef123456' },
};
const gitConfig: SyncConfig = {
  schemaVersion: 2,
  transport: 'git',
  git: { repoUrl: 'https://example.com/repo.git' },
};

async function makeDataDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'dcm-207-'));
}

async function makeSyncDir(dataDir: string, profile: string | null): Promise<string> {
  const syncDir = profile === null ? join(dataDir, 'sync') : join(dataDir, 'sync-profiles', profile);
  await mkdir(syncDir, { recursive: true });
  return syncDir;
}

function credentialPort(values: ReadonlyMap<string, string>): HostCredentialPort & {
  set(ref: string, value: string): Promise<void>;
} {
  return {
    async resolve(ref) {
      const value = values.get(ref);
      return value === undefined ? undefined : { value };
    },
    async set(ref, value) {
      (values as Map<string, string>).set(ref, value);
    },
  };
}

function fakeScanLocal() {
  return async () => ({
    manifest: makeManifest({ objects: 1 }),
    unreadable: [] as string[],
    stats: { objects: 1, bytes: 0 },
  });
}

const LOCAL_BODY = new TextEncoder().encode('{"a":1}');

function localSource(): LocalSectionSource {
  const store = new Map<string, Uint8Array>([['settings/a.json', LOCAL_BODY]]);
  const manifestOf = (): ManifestV2 => {
    const objects: Record<string, ObjectEntry> = {};
    for (const [path, bytes] of store) {
      objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' };
    }
    return {
      schema: MANIFEST_V2_SCHEMA,
      schemaVersion: MANIFEST_V2_VERSION,
      groupId: 'local',
      providerId: 'local',
      deviceId: 'device-a',
      createdAt: '2026-12-16T00:00:00.000Z',
      generation: 1,
      parentGeneration: null,
      objects,
      tombstones: {},
      sections: {} as ManifestV2['sections'],
      capabilitiesUsed: ['list', 'read', 'write'],
    };
  };
  return {
    async scan(_section: SectionId) {
      return {
        manifest: manifestOf(),
        async read(path: string): Promise<Uint8Array> {
          const bytes = store.get(path);
          if (bytes === undefined) throw new Error(`unexpected path ${path}`);
          return bytes;
        },
      };
    },
    async writeObject(_section: SectionId, path: string, body: Uint8Array, expectedHash: ContentHash | null) {
      const current = store.get(path);
      const actual = current === undefined ? null : hashBytes(current);
      if (actual !== expectedHash) throw new Error(`local object changed: ${path}`);
      store.set(path, body);
    },
    async removeObject(_section: SectionId, path: string, expectedHash: ContentHash) {
      const current = store.get(path);
      if (current === undefined || hashBytes(current) !== expectedHash) {
        throw new Error(`local object changed: ${path}`);
      }
      store.delete(path);
    },
    async readCurrentHash(_section: SectionId, path: string): Promise<ContentHash | null> {
      const current = store.get(path);
      return current === undefined ? null : hashBytes(current);
    },
  };
}

function missingObserver(): CapabilityAwareObserver {
  return {
    capabilities: () => ['list', 'read'],
    async observe() {
      return { status: 'missing' };
    },
  };
}

function fakeProvider(kind = 'webdav'): SyncProvider & {
  listDetailed(prefix: string): Promise<ObjectListOutcome>;
} {
  const store = new Map<string, Uint8Array>();
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write', 'delete']);
  return {
    id: `fake-${kind}`,
    kind,
    capabilities,
    async connect() {
      return;
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities };
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key })) };
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }));
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = store.get(ref.key);
      if (bytes === undefined) throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
      return bytes;
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      store.set(key, body);
      return { key };
    },
    async remove(key: string): Promise<void> {
      store.delete(key);
    },
    async getVersion(): Promise<string | undefined> {
      return undefined;
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok';
    },
  } as unknown as SyncProvider & { listDetailed(prefix: string): Promise<ObjectListOutcome> };
}

async function resolveSpec(opts: Parameters<typeof resolveHostProviderSpec>[0]) {
  return await resolveHostProviderSpec({
    ...opts,
    providerFactory: opts.providerFactory ?? (() => fakeProvider()),
  });
}

test('Issue #207：desktop WebDAV 的 v2 spec / observe 读取 __DESKTOP 槽位', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, webdavConfig);
    const credentials = credentialPort(new Map([[DESKTOP_WEBDAV_PASSWORD, 'desktop-webdav-pass']]));

    const spec = await resolveSpec({ syncDir, credentials });
    assert.ok(spec !== null && spec.kind === 'webdav');
    assert.equal(await spec.credentials?.getPassword(), 'desktop-webdav-pass');

    const source = await makeHostDiffDeps({
      syncDir,
      credentials,
      scanLocal: fakeScanLocal(),
      providerFactory: () => fakeProvider(),
    });
    assert.ok(source !== undefined);
    const observed = await source.observe(null);
    assert.ok(['ok', 'missing', 'corrupt'].includes(observed.remote.status));
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：desktop S3 / Git 的 v2 spec 读取带 __DESKTOP 后缀的槽位', async () => {
  const dataDir = await makeDataDir();
  try {
    const s3SyncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(s3SyncDir, s3Config);
    const s3Credentials = credentialPort(new Map([[DESKTOP_S3_SECRET, 'desktop-s3-secret']]));
    const s3Spec = await resolveSpec({ syncDir: s3SyncDir, credentials: s3Credentials });
    assert.ok(s3Spec !== null && s3Spec.kind === 's3');
    assert.equal(await s3Spec.credentials?.getSecretAccessKey(), 'desktop-s3-secret');

    const gitSyncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(gitSyncDir, gitConfig);
    const gitCredentials = credentialPort(new Map([[DESKTOP_GIT_TOKEN, 'ghp_desktop_token']]));
    const gitSpec = await resolveSpec({
      syncDir: gitSyncDir,
      credentials: gitCredentials,
      gitWorkdir: join(gitSyncDir, 'v2', 'work'),
    });
    assert.ok(gitSpec !== null && gitSpec.kind === 'git');
    assert.equal(await gitSpec.credentials?.getToken(), 'ghp_desktop_token');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：desktop Gist 的 v2 spec 读取 __DESKTOP 槽位', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, gistConfig);
    const credentials = credentialPort(new Map([[
      'DSH_CONFIG_MANAGER_SYNC_GIST_TOKEN__DESKTOP',
      'ghp_desktop_gist',
    ]]));
    const spec = await resolveSpec({ syncDir, credentials });
    assert.ok(spec !== null && spec.kind === 'gist');
    assert.equal(await spec.credentials?.getToken(), 'ghp_desktop_gist');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：默认 web 档案继续读取历史裸槽位（零迁移）', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, null);
    const credentials = credentialPort(new Map([
      [BARE_WEBDAV_PASSWORD, 'web-webdav-pass'],
      [BARE_S3_SECRET, 'web-s3-secret'],
      [BARE_GIT_TOKEN, 'ghp_web_token'],
    ]));

    await writeSyncConfig(syncDir, webdavConfig);
    const webdavSpec = await resolveSpec({ syncDir, credentials });
    assert.ok(webdavSpec !== null && webdavSpec.kind === 'webdav');
    assert.equal(await webdavSpec.credentials?.getPassword(), 'web-webdav-pass');

    await writeSyncConfig(syncDir, s3Config);
    const s3Spec = await resolveSpec({ syncDir, credentials });
    assert.ok(s3Spec !== null && s3Spec.kind === 's3');
    assert.equal(await s3Spec.credentials?.getSecretAccessKey(), 'web-s3-secret');

    await writeSyncConfig(syncDir, gitConfig);
    const gitSpec = await resolveSpec({
      syncDir,
      credentials,
      gitWorkdir: join(syncDir, 'v2', 'work'),
    });
    assert.ok(gitSpec !== null && gitSpec.kind === 'git');
    assert.equal(await gitSpec.credentials?.getToken(), 'ghp_web_token');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：desktop 槽位缺失但裸槽位有值 ⇒ 必须报缺凭据，不能跨 Profile 读取', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, webdavConfig);
    const webdavCredentials = credentialPort(new Map([[BARE_WEBDAV_PASSWORD, 'web-secret']]));
    await assert.rejects(
      () => resolveSpec({ syncDir, credentials: webdavCredentials }),
      (error: unknown) => {
        const coded = error as { code?: string; message?: string };
        assert.equal(coded.code, 'credential-missing');
        assert.match(coded.message ?? '', /__DESKTOP/);
        assert.equal((coded.message ?? '').includes('web-secret'), false);
        return true;
      },
    );

    await writeSyncConfig(syncDir, s3Config);
    const s3Credentials = credentialPort(new Map([[BARE_S3_SECRET, 'web-s3-secret']]));
    await assert.rejects(
      () => resolveSpec({ syncDir, credentials: s3Credentials }),
      (error: unknown) => {
        const coded = error as { code?: string; message?: string };
        assert.equal(coded.code, 'credential-missing');
        assert.match(coded.message ?? '', /__DESKTOP/);
        assert.equal((coded.message ?? '').includes('web-s3-secret'), false);
        return true;
      },
    );

    await writeSyncConfig(syncDir, gitConfig);
    const gitCredentials = credentialPort(new Map([[BARE_GIT_TOKEN, 'ghp_web_token']]));
    const gitSpec = await resolveSpec({
      syncDir,
      credentials: gitCredentials,
      gitWorkdir: join(syncDir, 'v2', 'work'),
    });
    assert.ok(gitSpec !== null && gitSpec.kind === 'git');
    assert.equal(await gitSpec.credentials?.getToken(), undefined);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：不同非默认档案只读自己的 __<PROFILE> 槽位', async () => {
  for (const { profile, suffix } of [
    { profile: 'work', suffix: '__WORK' },
    { profile: 'Test-1', suffix: '__TEST_1' },
  ] as const) {
    const dataDir = await makeDataDir();
    try {
      const syncDir = await makeSyncDir(dataDir, profile);
      await writeSyncConfig(syncDir, webdavConfig);
      const ownRef = `${BARE_WEBDAV_PASSWORD}${suffix}`;
      const credentials = credentialPort(new Map([[ownRef, `${profile}-secret`]]));
      const spec = await resolveSpec({ syncDir, credentials });
      assert.ok(spec !== null && spec.kind === 'webdav');
      assert.equal(await spec.credentials?.getPassword(), `${profile}-secret`);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

test('Issue #207：写入与 v2 读取使用同一个槽位（WebDAV / S3 / Git）', async () => {
  for (const { channel, body, readRef, secret } of [
    {
      channel: 'webdav',
      body: { transport: 'webdav', url: 'https://dav.example.com/dsh', username: 'u', password: 'desktop-secret' },
      readRef: DESKTOP_WEBDAV_PASSWORD,
      secret: 'desktop-secret',
    },
    {
      channel: 's3',
      body: {
        transport: 's3',
        provider: 's3',
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        bucket: 'bucket',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secret: 'desktop-secret',
      },
      readRef: DESKTOP_S3_SECRET,
      secret: 'desktop-secret',
    },
    {
      channel: 'git',
      body: { transport: 'git', repoUrl: 'https://example.com/repo.git', token: 'desktop-secret' },
      readRef: DESKTOP_GIT_TOKEN,
      secret: 'desktop-secret',
    },
  ] as const) {
    const dataDir = await makeDataDir();
    try {
      const syncDir = await makeSyncDir(dataDir, 'desktop');
      const values = new Map<string, string>();
      const credentials = credentialPort(values);
      const scope = syncScopeFor(dataDir, 'desktop');
      const cfg = await parseSyncBody(body, {
        credentials: { set: async (ref: string, value: string) => { values.set(String(ref), value) } } as never,
        scope,
      });
      assert.equal(values.get(readRef), secret, `${channel} 写入必须落在档案槽位`);
      assert.equal(values.has(BARE_WEBDAV_PASSWORD), false);
      assert.equal(values.has(BARE_S3_SECRET), false);
      assert.equal(values.has(BARE_GIT_TOKEN), false);
      await writeSyncConfig(syncDir, cfg);

      const spec = await resolveSpec({
        syncDir,
        credentials,
        gitWorkdir: join(syncDir, 'v2', 'work'),
      });
      assert.ok(spec !== null);
      if (spec.kind === 'webdav') assert.equal(await spec.credentials?.getPassword(), secret);
      else if (spec.kind === 's3') assert.equal(await spec.credentials?.getSecretAccessKey(), secret);
      else if (spec.kind === 'git') assert.equal(await spec.credentials?.getToken(), secret);
      else assert.fail(`unexpected spec kind: ${spec.kind}`);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  }
});

test('Issue #207：desktop 加密槽位仍按档案识别，裸槽位不冒充', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, webdavConfig);
    const desktopCreds = credentialPort(new Map([[DESKTOP_WEBDAV_ENCRYPT, 'desktop-encrypt-pass']]));
    const decision = await resolveHostChannelEncryption({ syncDir, credentials: desktopCreds });
    assert.equal(decision.state, 'encrypted');
    assert.ok((await resolveHostChannelCipher({ syncDir, credentials: desktopCreds })) !== null);

    const bareCreds = credentialPort(new Map([[BARE_WEBDAV_ENCRYPT, 'bare-encrypt-pass']]));
    const bareDecision = await resolveHostChannelEncryption({ syncDir, credentials: bareCreds });
    // T6：无本地密码槽位且尚未观测远端密文事实时按 fail-closed 判 undetermined（不再是
    // 旧二态的 plaintext）；关键断言是裸槽位不能被当作本档案密码 —— 不可解密、不可加密。
    assert.equal(bareDecision.state, 'undetermined');
    assert.equal(bareDecision.canDecrypt, false);
    assert.equal(bareDecision.canEncrypt, false);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：desktop 的 v2 remote timeline / 远端对象读取器使用 __DESKTOP 凭据', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, s3Config);
    const credentials = credentialPort(new Map([[DESKTOP_S3_SECRET, 'desktop-s3-secret']]));
    const provider = fakeProvider('s3');

    const timeline = await listHostRemoteV2Timeline({
      syncDir,
      credentials,
      providerFactory: () => provider,
    });
    assert.equal(timeline.kind, 'ok');

    const reader = createHostRemoteReader({
      syncDir,
      credentials,
      providerFactory: () => provider,
    });
    assert.equal(await reader.hasObject('settings.json', `sha256:${'0'.repeat(64)}`), false);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Issue #207：desktop runtime 的 provider spec 读取 __DESKTOP，可入队 push/pull 任务', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, webdavConfig);
    const credentials = credentialPort(new Map([[DESKTOP_WEBDAV_PASSWORD, 'desktop-webdav-pass']]));
    let captured: ProviderSpec | undefined;
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: {} as HostContext,
      credentials,
      local: localSource(),
      observerFactory: () => missingObserver(),
      providerFactory: (spec) => {
        captured = spec;
        return fakeProvider();
      },
    });
    assert.ok(captured !== undefined && captured.kind === 'webdav');
    assert.equal(await captured.credentials?.getPassword(), 'desktop-webdav-pass');

    const pushTasks = await runtime.enqueue({ sections: ['settings'], direction: 'push' });
    const pullTasks = await runtime.enqueue({ sections: ['settings'], direction: 'pull' });
    assert.equal(pushTasks.length, 1);
    assert.equal(pullTasks.length, 1);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

function testLockScope(): ReturnType<typeof createSyncV2LockScope> {
  let active: MutationLockToken | null = null;
  let seq = 0;
  const tokens = new Set<MutationLockToken>();
  const port: MutationLockPort = {
    async acquire() {
      if (active !== null) return { state: 'LOCKED', token: null };
      seq += 1;
      const token: MutationLockToken = {
        tokenId: `tok-${seq}`,
        managerId: 'test-manager',
        instanceId: 'test-instance',
        acquiredAt: Date.now(),
      };
      active = token;
      tokens.add(token);
      return { state: 'ACQUIRED', token };
    },
    async release(token) {
      tokens.delete(token);
      if (active === token) active = null;
    },
    validate(value): value is MutationLockToken {
      return tokens.has(value as MutationLockToken) && active === value;
    },
  };
  return createSyncV2LockScope(port);
}

test('Issue #207：desktop auto-sync 入口读取 __DESKTOP，不因默认槽位报缺凭据', async () => {
  const dataDir = await makeDataDir();
  try {
    const syncDir = await makeSyncDir(dataDir, 'desktop');
    await writeSyncConfig(syncDir, webdavConfig);
    const credentials = credentialPort(new Map([[DESKTOP_WEBDAV_PASSWORD, 'desktop-webdav-pass']]));
    let captured: ProviderSpec | undefined;
    const runHost = createSyncV2RunHost({
      syncDir,
      adapters: [],
      host: {} as HostContext,
      credentials,
      // T4A/T4B：协调器的 enqueue/runOnce 需要注入 GLOBAL 锁作用域。
      lockScope: testLockScope(),
      local: localSource(),
      observerFactory: () => missingObserver(),
      providerFactory: (spec) => {
        captured = spec;
        return fakeProvider();
      },
    });
    const runner = makeHostV2AutosyncRunner({
      syncDir,
      runHost,
      selectedSections: () => ['settings'],
    });
    const outcome = await runner('webdav', { reason: 'timer' });
    assert.equal(outcome.error?.includes('credential-missing') ?? false, false);
    assert.ok(captured !== undefined && captured.kind === 'webdav');
    assert.equal(await captured.credentials?.getPassword(), 'desktop-webdav-pass');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
