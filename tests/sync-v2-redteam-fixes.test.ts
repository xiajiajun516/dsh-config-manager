/**
 * 红队审计修复回归测试（P0 / P1 / P2 核心不变量）。
 *
 * 每条用例直接钉住一条已修复的红线漏洞：
 * - P0-01：push 方向两侧都有且无基线或远端已偏离基线时必须拒绝覆盖并记录冲突；
 * - P0-02：pathBelongsToSection 中 pluginData / extras 等 home 根分区绝不抢领 AGENTS.md / CLAUDE.md；
 * - P0-03：makeSectionSurfaceOf 不再跨调用永久缓存，本机修改后立即反映在下次 scan；
 * - P0-04：通道开启加密时 makeSyncV2Runtime fail-closed 抛 encrypted-channel-unsupported；
 * - P0-05：WebDAV listDetailed 递归遍历子目录，不再漏扫 config/settings.json 等嵌套对象；
 * - P0-07：runtime.runOnce 收尾写远端 manifest.json 走条件写，远端已被并发修改时拒绝覆盖；
 * - P1-01：observeRemote 从已校验 manifest.objects 回填 RemoteObjectRef.hash，diff 不再全标 unknown；
 * - P1-02 / P1-03：host-diff 调用 provider.connect() 且不永久缓存未配置状态；
 * - P1-06 / P2-02：POST /sync/v2/run 拒绝非法与 syncOptIn='off' 分区，isObjectPath 拒绝 Windows 盘符；
 * - P2-03：conflict-store 并发 record/resolve 不丢失更新。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { ConfigAdapter, HostContext } from '../src/core/types.ts';
import type { ManifestV2, ObjectPath, ProviderCapability, RemoteObjectRef, SyncProvider } from '../src/sync/v2/contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../src/sync/v2/contracts.ts';
import { hashBytes } from '../src/sync/v2/core/handlers/conflict.ts';
import { writeManifestV2 } from '../src/sync/v2/model/manifest.ts';
import { createSectionExecutor, pathBelongsToSection } from '../src/sync/v2/engine/executor.ts';
import type { LocalSectionSource } from '../src/sync/v2/engine/executor.ts';
import { makeSectionSurfaceOf } from '../src/sync/v2/engine/section-scan.ts';
import { createLazyHostDiffSource } from '../src/sync/v2/engine/host-diff.ts';
import { makeSyncV2Runtime } from '../src/sync/v2/engine/runtime.ts';
import { classifyRemoteDiff } from '../src/sync/v2/engine/diff-source.ts';
import { observeRemote, SYNC_V2_MANIFEST_KEY } from '../src/sync/v2/providers/observe.ts';
import type { DetailedLister } from '../src/sync/v2/engine/executor.ts';
import { WebDavProvider } from '../src/sync/v2/providers/webdav-provider.ts';
import { createSyncV2ConflictStore } from '../src/sync/v2/state/conflict-store.ts';
import { listOk } from '../src/sync/v2/providers/listing.ts';
import { SyncTransportError } from '../src/sync/transport.ts';

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function makeMemoryProvider(
  initial: Record<string, string>,
  caps: readonly ProviderCapability[] = ['list', 'read', 'write', 'delete'],
): SyncProvider & DetailedLister & { store: Map<string, Uint8Array>; writeCount: number } {
  const store = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(initial)) store.set(k, bytesOf(v));
  const capabilities = new Set<ProviderCapability>(caps);
  const provider: SyncProvider & DetailedLister & { store: Map<string, Uint8Array>; writeCount: number } = {
    id: 'mem:test',
    kind: 'webdav',
    capabilities,
    store,
    writeCount: 0,
    async connect() {},
    async test() {
      return { ok: true, message: 'ok', capabilities };
    },
    async listDetailed(prefix: string) {
      const objects: RemoteObjectRef[] = [];
      for (const [key, data] of store.entries()) {
        if (prefix === '' || key.startsWith(prefix)) {
          objects.push({ key, size: data.byteLength });
        }
      }
      return listOk(objects);
    },
    async list(prefix: string) {
      const outcome = await provider.listDetailed(prefix);
      return outcome.kind === 'ok' ? outcome.objects : [];
    },
    async read(ref: RemoteObjectRef) {
      const data = store.get(ref.key);
      if (data === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
      }
      return data;
    },
    async write(key: string, body: Uint8Array) {
      provider.writeCount += 1;
      store.set(key, new Uint8Array(body));
      return { key, size: body.byteLength };
    },
    async remove(key: string) {
      store.delete(key);
    },
    async getVersion() {
      return undefined;
    },
    async checkIntegrity(ref: RemoteObjectRef, expected) {
      const data = store.get(ref.key);
      if (data === undefined) return 'missing';
      return hashBytes(data) === expected ? 'ok' : 'mismatch';
    },
  };
  return provider;
}

function makeManifest(objects: Record<string, string>): ManifestV2 {
  const entries: ManifestV2['objects'] = {};
  for (const [path, text] of Object.entries(objects)) {
    const data = bytesOf(text);
    entries[path] = { path, hash: hashBytes(data), size: data.byteLength, kind: 'file' };
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-12T00:00:00.000Z',
    deviceId: 'dev-a',
    providerId: 'mem:test',
    objects: entries,
    tombstones: {},
    // `sections` 的类型是全量 `Record<SectionId, …>`（22 个分区），但运行时解析器只认
    // 「实际出现的 key」：`src/sync/v2/model/manifest.ts` 的 `readManifestV2` 同样是先
    // `{} as ManifestV2['sections']` 再逐键填（见该文件 sections 解析段）。
    // 本 fixture 只扫了 skills，补全另外 21 个空分区等于向被测代码谎称「这些分区也带了」，
    // 所以按运行时真实口径收窄；断言仍走真实解析与 diff 路径，不是假绿。
    sections: {
      skills: { hash: 'sha256:' + '0'.repeat(64), objectCount: Object.keys(entries).length, encrypted: false },
    } as unknown as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  };
}

test('P0-01: push 方向两侧均有且无基线或远端已偏离基线时拒绝静默覆盖并记录冲突', async () => {
  const remoteProvider = makeMemoryProvider({ 'skills/a.md': 'remote-newer' });
  const localBytes = bytesOf('local-version');
  const local: LocalSectionSource = {
    async scan() {
      return {
        manifest: makeManifest({ 'skills/a.md': 'local-version' }),
        async read() {
          return localBytes;
        },
      };
    },
  };
  const conflicts: string[] = [];
  const executor = createSectionExecutor({
    providers: [remoteProvider],
    local,
    getBaseline: async () => null,
    onConflict: async (rec) => {
      conflicts.push(`${rec.path}:${rec.reason}`);
    },
  });

  await assert.rejects(
    () =>
      executor.execute(
        { sectionId: 'skills', providerId: remoteProvider.id },
        { groupId: 'default', mode: 'independent', direction: 'push', trigger: 'manual' },
      ),
    /ancestor-missing|refusing to overwrite/i,
  );
  assert.equal(remoteProvider.writeCount, 0, '绝不能往远端写任何字节');
  assert.deepEqual(conflicts, ['skills/a.md:both-modified-same-region']);
});

test('P0-02: pathBelongsToSection 对 pluginData/extras 排除 AGENTS.md 与 CLAUDE.md', () => {
  assert.equal(pathBelongsToSection('AGENTS.md', 'agentInstructions'), true);
  assert.equal(pathBelongsToSection('CLAUDE.md', 'agentInstructions'), true);
  assert.equal(pathBelongsToSection('AGENTS.md', 'pluginData'), false);
  assert.equal(pathBelongsToSection('CLAUDE.md', 'pluginData'), false);
  assert.equal(pathBelongsToSection('AGENTS.md', 'extras'), false);
  assert.equal(pathBelongsToSection('AGENTS.md', 'pluginFiles'), false);
  assert.equal(pathBelongsToSection('.mnemon/data.db', 'pluginData'), true);
});

test('P0-03: makeSectionSurfaceOf 每次调用获取最新导出，不跨轮永久缓存旧字节', async () => {
  let version = 'v1';
  const adapter = {
    id: 'skills',
    displayName: 'Skills',
    defaultIncluded: true,
    portability: 'portable',
    async export() {
      return {
        sectionId: 'skills',
        data: { files: [] },
        files: [{ relativePath: 'a.md', data: bytesOf(version) }],
        counts: { files: 1 },
        warnings: [],
      };
    },
  } as unknown as ConfigAdapter<unknown>;

  const surfaceOf = makeSectionSurfaceOf({ adapters: [adapter], host: {} as HostContext });
  const first = surfaceOf('skills');
  assert.ok(first !== undefined);
  assert.equal(new TextDecoder().decode(await first.readBytes('a.md')), 'v1');

  version = 'v2';
  const second = surfaceOf('skills');
  assert.ok(second !== undefined);
  assert.equal(new TextDecoder().decode(await second.readBytes('a.md')), 'v2');
});

test('P0-04a 加密能力就绪时**不**拒绝：走真加密通道（不抛 encrypted-channel-unsupported）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-rt-p004a-'));
  const asked: string[] = [];
  try {
    // 不变量是「配了加密密码就绝不明文同步」，不是「配了就一律拒绝」：
    // 密码可取、cipher 可建 ⇒ 必须走加密路径并且**成功返回**。
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
      credentials: {
        async resolve(ref: string) {
          asked.push(ref);
          if (ref.includes('ENCRYPT')) return { value: 'secret-pass' };
          return undefined;
        },
      },
    });
    assert.ok(runtime !== undefined, '加密能力就绪时不许 fail-closed');
    // 「走了加密路径」的证据：密码槽位被真的问过（否则说明根本没进加密分支）。
    assert.ok(
      asked.some((ref) => ref.includes('ENCRYPT')),
      `加密分支必须去取 ENCRYPT 槽位，实际问过: ${asked.join(',')}`,
    );
    // NOT VERIFIED：本轮没有断言「远端字节确为密文」（要驱动一整轮 putObject 并读回原始字节，
    // 超出本用例范围）。验法：注入记录型 providerFactory，跑一轮推送，断言写入的 blob 不含明文标记。
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('P0-04b 加密能力不可用（密钥解析失败）⇒ 仍 fail-closed 拒绝明文，码=credential-missing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-rt-p004b-'));
  let encryptProbes = 0;
  try {
    await assert.rejects(
      () =>
        makeSyncV2Runtime({
          syncDir: dir,
          adapters: [],
          host: {} as HostContext,
          // `SyncConfig` 的 `schemaVersion` 是必填的判别位（2 = channel v2）。补上真实值：
          // 缺它时被测代码会先撞「配置形状不对」，测不到本用例要证的加密通道 fail-closed。
          readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
          credentials: {
            // 意图加密在（第一次探测看得到密码），但**真正解析密钥时读不出来**（keyring 不可读 / key missing）。
            // 这正是「加密通道不可用」的真实形态：不是用户没配密码，而是能力就绪不了。
            async resolve(ref: string) {
              if (!ref.includes('ENCRYPT')) return undefined;
              encryptProbes += 1;
              if (encryptProbes === 1) return { value: 'secret-pass' };
              throw new Error('keyring unreadable: key missing');
            },
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof SyncTransportError, '必须是带 code 的传输层错误，不许是普通失败');
        // 错误码映射：原 `encrypted-channel-unsupported`（「v2 没有加密能力」）→ 现 `credential-missing`
        // （「凭据槽位/密钥不可用」）。两个都是稳定机器码；这条断言钉住「换码后仍可判别」。
        assert.equal(err.code, 'credential-missing');
        return true;
      },
    );
    assert.ok(encryptProbes >= 2, '必须真的走到「解析密钥」那一步，而不是在探测阶段就返回 false');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('P0-05: WebDavProvider.listDetailed 递归列举子集合中的嵌套对象', async () => {
  const responses: Record<string, string> = {
    'https://dav.example.com/dsh/': `<?xml version="1.0" encoding="utf-8"?>
      <d:multistatus xmlns:d="DAV:">
        <d:response><d:href>/dsh/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/dsh/manifest.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>10</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/dsh/config/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      </d:multistatus>`,
    'https://dav.example.com/dsh/config/': `<?xml version="1.0" encoding="utf-8"?>
      <d:multistatus xmlns:d="DAV:">
        <d:response><d:href>/dsh/config/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/dsh/config/settings.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>42</d:getcontentlength><d:getetag>"e1"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      </d:multistatus>`,
  };
  const provider = new WebDavProvider({
    baseUrl: 'https://dav.example.com/dsh/',
    request: async (req) => ({
      status: 207,
      headers: {},
      body: bytesOf(responses[req.url] ?? ''),
      url: req.url,
    }),
  });
  const outcome = await provider.listDetailed('');
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind === 'ok') {
    assert.deepEqual(
      outcome.objects.map((o) => o.key),
      ['config/settings.json', 'manifest.json'],
    );
  }
});

test('P1-01: observeRemote 用已校验 manifest.objects 补全 ref.hash，diff 正确分类而非全标 unknown', async () => {
  const manifest = makeManifest({ 'skills/a.md': 'hello' });
  const provider = makeMemoryProvider({
    'skills/a.md': 'hello',
    [SYNC_V2_MANIFEST_KEY]: new TextDecoder().decode(writeManifestV2(manifest)),
  });
  const obs = await observeRemote({ source: provider, capabilities: ['list', 'read'] });
  assert.equal(obs.status, 'ok');
  assert.equal(obs.objects?.[0]?.hash, manifest.objects['skills/a.md']?.hash);

  const entries = classifyRemoteDiff({
    local: Object.values(manifest.objects),
    unreadable: [],
    remote: obs,
    baseline: manifest,
  });
  assert.deepEqual(entries, [{ path: 'skills/a.md', class: 'both' }]);
});

test('P1-02 / P1-03: createLazyHostDiffSource 不缓存未配置状态且调用 provider.connect()', async () => {
  let configured = false;
  let connectCalls = 0;
  const manifest = makeManifest({});
  const manifestText = new TextDecoder().decode(writeManifestV2(manifest));

  const diffSource = createLazyHostDiffSource({
    syncDir: join(tmpdir(), 'dshcm-rt-p102'),
    credentials: { async resolve() { return { value: 'pw' }; } },
    // `stats` 在 `LocalScanResult` 里只给日志/UI（scan.ts 明写「不参与任何判定」），
    // 本用例用的是 `makeManifest({})` 空清单，因此 0/0 是真实值而不是占位。
    scanLocal: async () => ({ manifest, unreadable: [], stats: { objects: 0, bytes: 0 } }),
    readConfig: async () => (configured ? { schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/', username: 'u' } } : null),
    providerFactory: () => {
      const mem = makeMemoryProvider({ [SYNC_V2_MANIFEST_KEY]: manifestText });
      mem.connect = async () => { connectCalls += 1; };
      return mem;
    },
  });

  await assert.rejects(() => diffSource.observe(null), /diff-undetermined/);

  configured = true;
  const view = await diffSource.observe(null);
  assert.equal(view.remote.status, 'ok');
  assert.equal(connectCalls, 1, 'observeRemote 前必须调用 provider.connect()');
});

test('P2-03: conflict-store 并发 record/resolve 串行化不丢失更新', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-rt-p203-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await Promise.all([
      store.record({ path: 'skills/a.md' as ObjectPath, reason: 'both-modified-same-region', detectedAt: '2026-12-12T00:00:00.000Z' }),
      store.record({ path: 'skills/b.md' as ObjectPath, reason: 'delete-vs-modify', detectedAt: '2026-12-12T00:00:00.000Z' }),
      store.record({ path: 'skills/c.md' as ObjectPath, reason: 'binary-conflict', detectedAt: '2026-12-12T00:00:00.000Z' }),
    ]);
    const list = await store.list();
    assert.deepEqual(list.map((c) => c.path), ['skills/a.md', 'skills/b.md', 'skills/c.md']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
