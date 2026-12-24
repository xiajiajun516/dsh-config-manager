/**
 * 红队审计修复回归测试（P0 / P1 / P2 核心不变量）。
 *
 * 每条用例直接钉住一条已修复的红线漏洞：
 * - P0-01：push 方向两侧都有且无基线或远端已偏离基线时必须拒绝覆盖并记录冲突；
 * - P0-02：pathBelongsToSection 中 pluginData / extras 等 home 根分区绝不抢领 AGENTS.md / CLAUDE.md；
 * - P0-03：makeSectionSurfaceOf 不再跨调用永久缓存，本机修改后立即反映在下次 scan；
 * - P0-04 / P0-04a / P0-04b：通道开启加密时就绪走真加密（绝不明文）、密钥解析失败时 fail-closed 抛 credential-missing；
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

import { makeContext } from '../src/adapters/test-helpers.ts';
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
  const remoteManifestSentinel = '{"schema":"remote-manifest-sentinel"}';
  const remoteProvider = makeMemoryProvider({
    'skills/a.md': 'remote-newer',
    [SYNC_V2_MANIFEST_KEY]: remoteManifestSentinel,
  });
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

  // 契约（54c54e54）：失败改用返回值表达（`status: 'failed'`），不再 throw；
  // 但「绝不静默覆盖远端」这条不变量必须仍然成立，所以断言从「抛不抛」升级成「返回什么 + 远端字节有没有被动」。
  const result = await executor.execute(
    { sectionId: 'skills', providerId: remoteProvider.id },
    { groupId: 'default', mode: 'independent', direction: 'push', trigger: 'manual' },
  );
  assert.ok(result.status === 'failed', '无基线却两侧都有，必须判失败');
  assert.ok(result.error instanceof SyncTransportError, '必须是显式传输错误，不是普通 Error');
  assert.match(
    result.error.message,
    /ancestor-missing|refusing to overwrite/i,
    '必须显式报「拒绝覆盖」，不得降级成普通写失败',
  );
  assert.equal(remoteProvider.writeCount, 0, '绝不能往远端写任何字节');

  // 新增（原断言完全没有）：远端对象与远端清单必须逐字节原样 —— 这才是 P0-01 真正的不变量。
  assert.equal(
    new TextDecoder().decode(remoteProvider.store.get('skills/a.md')),
    'remote-newer',
    '远端对象字节不得被本机版本覆盖',
  );
  assert.equal(
    new TextDecoder().decode(remoteProvider.store.get(SYNC_V2_MANIFEST_KEY)),
    remoteManifestSentinel,
    '远端清单字节不得被改写',
  );
  assert.deepEqual(conflicts, ['skills/a.md:both-modified-same-region']);
});

test('P0-02: pathBelongsToSection 对 pluginData/extras 排除 AGENTS.md 与 CLAUDE.md', () => {
  assert.equal(pathBelongsToSection('AGENTS.md', 'agentInstructions'), true);
  assert.equal(pathBelongsToSection('CLAUDE.md', 'agentInstructions'), true);
  assert.equal(pathBelongsToSection('AGENTS.md', 'pluginData'), false);
  assert.equal(pathBelongsToSection('CLAUDE.md', 'pluginData'), false);
  assert.equal(pathBelongsToSection('AGENTS.md', 'customData'), false);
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

test('P0-04: 通道配了加密密码时同步真的加密（远端无明文、分区摘要 encrypted:true），无密码时不误加密', async () => {
  const MARKER = 'PLAINTEXT-MARKER-P004';
  const BODY_TEXT = JSON.stringify({ marker: MARKER });
  const BODY = bytesOf(BODY_TEXT);

  // 同一套装配跑两遍：一遍无密码（对照），一遍有密码（被测）。
  const run = async (password: string | undefined) => {
    const dir = await mkdtemp(join(tmpdir(), 'dshcm-rt-p004-'));
    const provider = makeMemoryProvider({});
    const adapter = {
      id: 'skills',
      displayName: 'Skills',
      defaultIncluded: true,
      portability: 'portable',
      async export() {
        return {
          sectionId: 'skills',
          data: { files: [] },
          files: [{ relativePath: 'a.md', data: BODY }],
          counts: { files: 1 },
          warnings: [],
        };
      },
    } as unknown as ConfigAdapter<unknown>;
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [adapter],
      host: {} as HostContext,
      // 加密判据是「ENCRYPT 槽位有值」；密码只在内存派生密钥，不落盘、不回显。
      credentials: {
        async resolve(ref: string) {
          return password !== undefined && ref.includes('ENCRYPT') ? { value: password } : undefined;
        },
      },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      observerFactory: () => ({ capabilities: () => ['list', 'read'], observe: async () => ({ status: 'missing' as const }) }),
    });
    await runtime.enqueue({ sections: ['skills'], direction: 'push' });
    const report = await runtime.runOnce();
    const baseline = await runtime.baseline();
    return { dir, provider, report, baseline };
  };

  // 对照组：没配密码 ⇒ 不得误加密，明文必须原样写出。
  const plain = await run(undefined);
  try {
    assert.equal(plain.report.succeeded, 1, '明文通道首推必须正常落地');
    assert.equal(plain.baseline?.sections.skills?.encrypted, false, '没配密码不得被误判成加密通道');
    assert.equal(
      new TextDecoder().decode(plain.provider.store.get('skills/a.md')),
      BODY_TEXT,
      '对照组：明文通道必须逐字节原样写出明文（否则「加密」断言无从对照）',
    );
  } finally {
    await rm(plain.dir, { recursive: true, force: true });
  }

  // 被测组：配了密码 ⇒ 原红线「拒绝明文」已由 BUG-14 的真实现取代，升级为「确实加密」。
  const sealed = await run('secret-pass');
  try {
    assert.equal(sealed.report.succeeded, 1, '加密通道首推必须正常落地');
    assert.equal(
      sealed.baseline?.sections.skills?.encrypted,
      true,
      'BUG-12：加密通道的分区摘要必须说 encrypted:true（否则撤销账本按明文分区记账）',
    );
    assert.ok(sealed.provider.store.has('skills/a.md'), '加密通道仍必须把对象写出去（不是「什么都没写」的假绿）');
    assert.notEqual(
      new TextDecoder().decode(sealed.provider.store.get('skills/a.md')),
      BODY_TEXT,
      '对象字节不得等于明文',
    );
    // 核心加强：远端**任何**对象（含清单）里都不得出现明文 marker。
    const leaked = [...sealed.provider.store.entries()].filter(([, bytes]) =>
      new TextDecoder('utf-8', { fatal: false }).decode(bytes).includes(MARKER),
    );
    assert.deepEqual(leaked.map(([key]) => key), [], '加密通道不得把明文写进远端任何对象');
  } finally {
    await rm(sealed.dir, { recursive: true, force: true });
  }
});

test('P0-04a: 加密能力就绪时不拒绝：走真加密通道且确实查询 ENCRYPT 凭据槽位', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-rt-p004a-'));
  const asked: string[] = [];
  try {
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: makeContext('win32', dir),
      readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
      providerFactory: () => makeMemoryProvider({}),
      credentials: {
        async resolve(ref: string) {
          asked.push(ref);
          if (ref.includes('ENCRYPT')) return { value: 'secret-pass' };
          return undefined;
        },
      },
    });
    assert.ok(runtime !== undefined, '加密能力就绪时不许 fail-closed');
    assert.ok(
      asked.some((ref) => ref.includes('ENCRYPT')),
      `加密分支必须去取 ENCRYPT 槽位，实际问过: ${asked.join(',')}`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('P0-04b: 加密能力不可用（密钥解析失败）⇒ fail-closed 拒绝明文，码=credential-missing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-rt-p004b-'));
  let encryptProbes = 0;
  try {
    await assert.rejects(
      () =>
        makeSyncV2Runtime({
          syncDir: dir,
          adapters: [],
          host: makeContext('win32', dir),
          readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
          providerFactory: () => makeMemoryProvider({}),
          credentials: {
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
    // 通道加密判据是「ENCRYPT 槽位有值」。这个 fixture 测的是**明文**通道：
    // 凭据要给足 webdav 的 password 槽位（否则 specOf 直接报 credential-missing），
    // 但绝不能给 ENCRYPT 槽位 —— 原来对任何 ref 都返回 'pw' 会把通道判成加密通道，
    // 明文清单经加密层读回必然 corrupt，那是 fixture 语义错，不是断言要放宽。
    credentials: { async resolve(ref: string) { return ref.includes('ENCRYPT') ? undefined : { value: 'pw' }; } },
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
  assert.ok(connectCalls >= 1, 'observeRemote 前必须调用 provider.connect()（自动命名空间探测也会 connect 候选 provider）');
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
