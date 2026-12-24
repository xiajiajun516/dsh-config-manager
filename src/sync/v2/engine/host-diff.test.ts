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
import type { ProviderSpec } from '../providers/provider-factory.ts';
import { SyncTransportError } from '../../transport.ts';
import { makeManifest } from '../coordinator/test-fixtures.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { wrapChunkedProvider } from '../providers/chunked-provider.ts';
import { defaultChunkKeyDomainId } from '../security/provider-stack.ts';
import {
  computeSyncChannelCredentialFingerprint,
  createHostRemoteReader,
  createRemoteCiphertextProbe,
  decideChannelEncryption,
  deriveS3V2Prefix,
  deriveWebDavV2BaseUrl,
  isHostChannelEncrypted,
  makeHostDiffDeps,
  remoteCiphertextOf,
  resolveHostChannelEncryption,
  resolveHostProviderSpec,
} from './host-diff.ts';
import type { HostCredentialPort } from './host-diff.ts';
import { SyncV2ObservationError } from './port.ts';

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
      throw new SyncTransportError('not found', { kind: 'notfound', retryable: false });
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
    assert.equal(spec.branch, undefined, '未配置 git.branch 时由 provider 自动解析有效分支');
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 5, transport: 'git', git: { repoUrl: 'https://example.com/repo.git', branch: 'release/v2' } }),
      'utf8',
    );
    const explicit = await resolveHostProviderSpec({
      syncDir,
      credentials: credentials({}),
      gitWorkdir: join(syncDir, 'work'),
    });
    assert.ok(explicit !== null && explicit.kind === 'git');
    assert.equal(explicit.branch, 'release/v2');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('BUG-14：远端读取走同一个 provider 栈（分块对象能读回，块不进逻辑清单）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dsh', username: 'u' } }),
      'utf8',
    );
    // 底层通道：扁平 KV，无摘要、无条件写 —— 等价于「没有分块层」的真实远端。
    const store = new Map<string, Uint8Array>();
    const inner = {
      id: 'fake',
      kind: 'webdav',
      capabilities: new Set(['list', 'read', 'write', 'delete']),
      connect: async () => undefined,
      test: async () => ({ ok: true, message: 'ok', capabilities: new Set(['list', 'read']) }),
      list: async (prefix: string) => [...store.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      listDetailed: async (prefix: string) => ({
        kind: 'ok',
        objects: [...store.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      }),
      read: async (ref: { key: string }) => {
        const bytes = store.get(ref.key);
        if (bytes === undefined) {
          throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
        }
        return bytes;
      },
      write: async (key: string, body: Uint8Array) => {
        store.set(key, body);
        return { key };
      },
      remove: async (key: string) => {
        store.delete(key);
      },
      getVersion: async () => undefined,
      checkIntegrity: async () => 'ok',
    } as unknown as SyncProvider;

    // 远端已经存在一个「分块」对象：小块上限写出指针 + chunks/*。
    // 块键的域按 `defaultChunkKeyDomainId(通道身份, 观测前缀)` 派生 —— 读侧必须同域才命中。
    const plaintext = new TextEncoder().encode('0123456789abcdefghij');
    const domain = defaultChunkKeyDomainId({ id: 'fake' }, '');
    await wrapChunkedProvider(inner, { chunkSizeBytes: 8, keyDomain: { id: domain } }).write(
      'skills/a.md',
      plaintext,
    );
    assert.ok([...store.keys()].some((key) => key.startsWith('chunks/')), '前置：确实写下了分块物理块');

    const reader = createHostRemoteReader({
      syncDir,
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD: 'pw' }),
      providerFactory: () => inner,
    });
    assert.equal(
      await reader.hasObject('skills/a.md', hashBytes(plaintext)),
      true,
      '读取侧缺分块层时会拿指针字节去比明文哈希，恒判 false（>16 MiB 的对象永远读不回来）',
    );
    assert.deepEqual(await reader.readObjectBytes('skills/a.md', hashBytes(plaintext)), plaintext);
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
      providerFactory: () => fakeProvider({ kind: 'missing' }),
    });
    assert.ok(webdavSpec !== null && webdavSpec.kind === 'webdav');
    assert.equal(webdavSpec.baseUrl, 'https://dav.example.com/dsh/dsh-config-manager/objects');

    const legacySpec = await resolveHostProviderSpec({
      syncDir,
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD: 'pw' }),
      providerFactory: (spec) => {
        const p = fakeProvider({ kind: 'missing' }) as unknown as { read: () => Promise<Uint8Array> };
        p.read = async () => {
          if (spec.kind === 'webdav' && spec.baseUrl.endsWith('/v2')) return new TextEncoder().encode('{}');
          throw new SyncTransportError('not found', { kind: 'notfound', retryable: false });
        };
        return p as unknown as SyncProvider;
      },
    });
    assert.ok(legacySpec !== null && legacySpec.kind === 'webdav');
    assert.equal(legacySpec.baseUrl, 'https://dav.example.com/dsh/v2');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

/* ─────────── ISSUE #186：加密判据扩到「本地槽位 ∪ 远端事实」 ─────────── */

test('ISSUE-186：远端密文事实只从已捕获观测读（四种观测各有定论，不发请求）', () => {
  // ① 清单可解析、分区摘要自报加密：对端确实用加密通道写过。
  assert.deepEqual(
    remoteCiphertextOf({ status: 'ok', manifest: makeManifest({ objects: 0, sections: 1, encrypted: true }) }),
    { present: true, evidence: 'encrypted-sections' },
  );
  // ② 没有解密能力时清单是密文 —— observer 已经把它降级成 `sealed-unreadable`。
  //    这是「密码被清空 / 换机没迁凭据」的唯一可观测指纹，也是主证据。
  assert.deepEqual(
    remoteCiphertextOf({ status: 'corrupt', reason: 'sealed-unreadable' }),
    { present: true, evidence: 'sealed-manifest' },
  );
  // ③ 确知远端没有清单（不是「读不出」）= 没有密文。
  assert.deepEqual(remoteCiphertextOf({ status: 'missing' }), { present: false, evidence: 'none' });
  // ④ 只是坏 / 认不出：既不能证明有、也不能证明没有，绝不据此拒绝（那是 R-03 的事）。
  assert.deepEqual(remoteCiphertextOf({ status: 'corrupt', reason: 'unparsable' }), {
    present: false,
    evidence: 'unknown',
  });
  // 装配期还没有观测：同样不算「有密文」的证据。
  assert.deepEqual(remoteCiphertextOf(undefined), { present: false, evidence: 'unknown' });
});

test('ISSUE-186：有密码/无密码 × 远端有密文/无密文 —— 四种组合各有定论', () => {
  const sealed = remoteCiphertextOf({ status: 'corrupt', reason: 'sealed-unreadable' });
  const plain = remoteCiphertextOf({ status: 'missing' });

  // ① 有密码 + 远端有密文 ⇒ 按加密通道走（对端写过密文，本地也有钥匙）。
  assert.deepEqual(decideChannelEncryption({ localSlotHasPassword: true, remote: sealed }), {
    state: 'encrypted',
    evidence: 'sealed-manifest',
    canEncrypt: true,
    canDecrypt: true,
    decryptOnly: false,
    allowedDirections: ['pull', 'push', 'bidirectional'],
  });
  // ② 有密码 + 远端无密文 ⇒ 依旧加密（本地槽位优先，本轮开始把后续对象封起来）。
  assert.deepEqual(decideChannelEncryption({ localSlotHasPassword: true, remote: plain }), {
    state: 'encrypted',
    evidence: 'none',
    canEncrypt: true,
    canDecrypt: true,
    decryptOnly: false,
    allowedDirections: ['pull', 'push', 'bidirectional'],
  });
  // ③ 槽位空 + 远端已有密文 ⇒ fail-closed 拒绝，且码可判别。
  assert.deepEqual(decideChannelEncryption({ localSlotHasPassword: false, remote: sealed }), {
    state: 'refused',
    code: 'remote-ciphertext-without-password',
    evidence: 'sealed-manifest',
    canEncrypt: false,
    canDecrypt: false,
    decryptOnly: false,
    allowedDirections: [],
  });
  // ④ 槽位空 + 远端无密文 ⇒ 仍允许明文（正常场景不能被误拦）。
  assert.deepEqual(decideChannelEncryption({ localSlotHasPassword: false, remote: plain }), {
    state: 'plaintext',
    evidence: 'none',
    canEncrypt: false,
    canDecrypt: false,
    decryptOnly: false,
    allowedDirections: ['pull', 'push', 'bidirectional'],
  });
});

test('S-06：{ENCRYPT, DECRYPT} 槽位 × 远端事实 → 模式与允许方向矩阵', () => {
  const sealed = { present: true, evidence: 'sealed-manifest' } as const;
  const encSections = { present: true, evidence: 'encrypted-sections' } as const;
  const none = { present: false, evidence: 'none' } as const;
  const unknown = { present: false, evidence: 'unknown' } as const;

  // ENCRYPT 有值：本地说了算，三种远端事实都走 encrypted 且三向允许（双槽位同档）。
  for (const remote of [sealed, encSections, none, unknown]) {
    for (const decryptSlotHasPassword of [false, true]) {
      const decision = decideChannelEncryption({
        encryptSlotHasPassword: true,
        decryptSlotHasPassword,
        remote,
      });
      assert.equal(decision.state, 'encrypted');
      assert.equal(decision.canEncrypt, true);
      assert.equal(decision.canDecrypt, true);
      assert.equal(decision.decryptOnly, false);
      assert.deepEqual(decision.allowedDirections, ['pull', 'push', 'bidirectional']);
    }
  }

  // 仅 DECRYPT（decrypt-only）：只有远端确有密文时才是可解密的 encrypted；写方向恒被拒。
  const decryptOnlySealed = decideChannelEncryption({
    encryptSlotHasPassword: false,
    decryptSlotHasPassword: true,
    remote: sealed,
  });
  assert.equal(decryptOnlySealed.state, 'encrypted');
  assert.equal(decryptOnlySealed.canEncrypt, false);
  assert.equal(decryptOnlySealed.canDecrypt, true);
  assert.equal(decryptOnlySealed.decryptOnly, true);
  assert.deepEqual(decryptOnlySealed.allowedDirections, ['pull']);

  const decryptOnlySections = decideChannelEncryption({
    encryptSlotHasPassword: false,
    decryptSlotHasPassword: true,
    remote: encSections,
  });
  assert.equal(decryptOnlySections.state, 'encrypted');
  assert.deepEqual(decryptOnlySections.allowedDirections, ['pull']);

  for (const remote of [none, unknown]) {
    const decision = decideChannelEncryption({
      encryptSlotHasPassword: false,
      decryptSlotHasPassword: true,
      remote,
    });
    assert.equal(decision.state, 'undetermined', 'decrypt-only 且远端非密文/未知：不能写明文也不能重加密');
    assert.equal(decision.canEncrypt, false);
    assert.equal(decision.canDecrypt, true);
    assert.equal(decision.decryptOnly, true);
    assert.deepEqual(decision.allowedDirections, ['pull'], '只允许拉取读取/解密');
    assert.equal(decision.code, 'encryption-mode-undetermined');
  }

  // 两槽皆空：远端密文 ⇒ refused；远端确证无密文 ⇒ plaintext；远端未知 ⇒ undetermined（写方向 fail-closed）。
  for (const remote of [sealed, encSections]) {
    const decision = decideChannelEncryption({
      encryptSlotHasPassword: false,
      decryptSlotHasPassword: false,
      remote,
    });
    assert.equal(decision.state, 'refused');
    assert.equal(decision.code, 'remote-ciphertext-without-password');
    assert.deepEqual(decision.allowedDirections, [], '没有钥匙且远端是密文：任何方向都拒绝');
  }
  const plaintext = decideChannelEncryption({
    encryptSlotHasPassword: false,
    decryptSlotHasPassword: false,
    remote: none,
  });
  assert.equal(plaintext.state, 'plaintext');
  assert.deepEqual(plaintext.allowedDirections, ['pull', 'push', 'bidirectional']);

  const undetermined = decideChannelEncryption({
    encryptSlotHasPassword: false,
    decryptSlotHasPassword: false,
    remote: unknown,
  });
  assert.equal(undetermined.state, 'undetermined');
  assert.equal(undetermined.code, 'encryption-mode-undetermined');
  assert.deepEqual(undetermined.allowedDirections, ['pull'], 'undetermined 写方向 fail-closed');
});

test('ISSUE-186：resolveHostChannelEncryption 把远端事实并进判定（无密码 + 密文远端 ⇒ 拒绝）', async () => {
  const syncDir = await makeSyncDir();
  try {
    // 只关心「槽位 ∪ 远端」这一层判定，通道配置用注入替身（git 的完整配置字段不参与本判据）。
    const readConfig = async () => ({ transport: 'git' }) as never;
    const noPassword = credentials({});
    const withPassword: HostCredentialPort = {
      async resolve(ref) {
        return ref.includes('ENCRYPT') ? { value: 'secret-pass' } : undefined;
      },
    };

    const refused = await resolveHostChannelEncryption({
      syncDir,
      credentials: noPassword,
      readConfig,
      remote: { status: 'corrupt', reason: 'sealed-unreadable' },
    });
    assert.equal(refused.state, 'refused', '无密码 + 远端密文必须拒绝，不能压成「未配置」');
    assert.equal(refused.state === 'refused' ? refused.code : null, 'remote-ciphertext-without-password');

    const plaintext = await resolveHostChannelEncryption({
      syncDir,
      credentials: noPassword,
      readConfig,
      remote: { status: 'missing' },
    });
    assert.equal(plaintext.state, 'plaintext', '无密码 + 远端无密文仍是明文通道');

    const encrypted = await resolveHostChannelEncryption({ syncDir, credentials: withPassword, readConfig });
    assert.equal(encrypted.state, 'encrypted', '有密码就是加密通道（与远端事实无关）');

    const decryptOnly: HostCredentialPort = {
      async resolve(ref) {
        return ref.includes('DECRYPT') ? { value: 'secret-pass' } : undefined;
      },
    };
    const decryptOnlyDecision = await resolveHostChannelEncryption({
      syncDir,
      credentials: decryptOnly,
      readConfig,
      remote: { status: 'corrupt', reason: 'sealed-unreadable' },
    });
    assert.equal(decryptOnlyDecision.state, 'encrypted', '仅 DECRYPT + 密文远端可解密拉取');
    assert.equal(decryptOnlyDecision.canEncrypt, false);
    assert.equal(decryptOnlyDecision.decryptOnly, true);
    assert.deepEqual(decryptOnlyDecision.allowedDirections, ['pull']);
    assert.equal(await isHostChannelEncrypted({ syncDir, credentials: decryptOnly, readConfig }), true);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('H3：凭据指纹域分隔 SHA-256，含槽位名与值，仅内存摘要且不含明文', async () => {
  const syncDir = await makeSyncDir();
  try {
    const readConfig = async () => ({ transport: 'git' }) as never;
    const encRef = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_GIT';
    const decRef = 'DSH_CONFIG_MANAGER_SYNC_DECRYPT_PASSWORD_GIT';
    const base = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({}),
      readConfig,
    });
    const same = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({}),
      readConfig,
    });
    assert.equal(same, base, '同样的槽位状态必须得到同一指纹');
    assert.match(base, /^[0-9a-f]{64}$/, '只返回 SHA-256 hex 摘要');

    const encA = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({ [encRef]: 'password-A-very-secret' }),
      readConfig,
    });
    const encB = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({ [encRef]: 'password-B-very-secret' }),
      readConfig,
    });
    assert.notEqual(encA, base, 'ENCRYPT 槽 无→有 必须改变指纹');
    assert.notEqual(encA, encB, '同槽位 A→B 必须改变指纹');
    assert.equal(encA.includes('password-A-very-secret'), false, '指纹不得回显密码');
    assert.equal(encB.includes('password-B-very-secret'), false, '指纹不得回显密码');

    const decOnly = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({ [decRef]: 'password-A-very-secret' }),
      readConfig,
    });
    assert.notEqual(decOnly, encA, '同一密码放在不同槽位必须得到不同指纹（槽位名参与域分隔）');

    const decOnlyB = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({ [decRef]: 'password-B-very-secret' }),
      readConfig,
    });
    assert.notEqual(decOnlyB, decOnly, 'DECRYPT 槽 A→B 必须改变指纹');

    const both = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({
        [encRef]: 'password-A-very-secret',
        [decRef]: 'password-A-very-secret',
      }),
      readConfig,
    });
    assert.notEqual(both, encA, 'DECRYPT 槽 无→有 必须改变指纹');

    // 配置读取抛错按未配置处理，指纹函数本身不得把异常/凭据值带出去。
    const brokenConfig = await computeSyncChannelCredentialFingerprint({
      syncDir,
      credentials: credentials({ [encRef]: 'password-A-very-secret' }),
      readConfig: async () => {
        throw new Error('boom password-A-very-secret');
      },
    });
    assert.equal(brokenConfig.includes('password-A-very-secret'), false);
    assert.match(brokenConfig, /^[0-9a-f]{64}$/);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('ISSUE-186：远端密文判断一次性缓存，同一份观测不重复判定', () => {
  const probe = createRemoteCiphertextProbe();
  const observation = { status: 'corrupt' as const, reason: 'sealed-unreadable' as const };
  const first = probe.factOf(observation);
  const second = probe.factOf(observation);
  assert.equal(second, first, '同一份观测必须复用同一份判定结果（不是每问一次重算一遍）');

  const fresh = createRemoteCiphertextProbe();
  assert.notEqual(fresh.factOf(observation), first, '新的一轮/新的探针必须重新判定，绝不跨轮陈旧');
  assert.deepEqual(fresh.factOf(observation), first, '重算的结果必须与缓存那份一致');
});

test('git 通道 specOf 透传 repoUrl 与按需 token getter（避免 v2/work 未初始化与私有仓鉴权失败）', async () => {
  const syncDir = await makeSyncDir();
  const capturedSpecs: ProviderSpec[] = [];
  try {
    const source = await makeHostDiffDeps({
      syncDir,
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_TOKEN: 'ghp_test_token_12345' }),
      gitWorkdir: join(syncDir, 'v2', 'work'),
      scanLocal: fakeScanLocal(),
      readConfig: async () => ({
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl: 'https://github.com/acme/dsh-private.git', subdir: 'prof' },
      }),
      providerFactory: (spec) => {
        capturedSpecs.push(spec);
        return fakeProvider({ kind: 'ok', objects: [] });
      },
    });
    assert.ok(source !== undefined);
    const view = await source.observe(null);
    assert.ok(['ok', 'missing', 'corrupt'].includes(view.remote.status));
    assert.equal(capturedSpecs.length, 1);
    const spec = capturedSpecs[0];
    assert.equal(spec?.kind, 'git');
    if (spec?.kind === 'git') {
      assert.equal(spec.repoUrl, 'https://github.com/acme/dsh-private.git');
      assert.equal(spec.objectsRoot, 'prof/objects');
      assert.equal(spec.isolatedBranch, true);
      assert.equal(await spec.credentials?.getToken(), 'ghp_test_token_12345');
    }
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('T7：observe 返回一次性 diff-preview 句柄（元数据/身份/pin），preview 仅消费一次', async () => {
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
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD: 'secret-value' }),
      scanLocal: fakeScanLocal(),
      providerFactory: () =>
        fakeProvider({
          kind: 'ok',
          objects: [],
        }),
    });
    assert.ok(source !== undefined);
    const handle = await source.observe(null);
    assert.equal(handle.kind, 'diff-preview');
    assert.equal(handle.singleUse, true);
    assert.equal(handle.groupId, null);
    assert.equal(handle.providerId, 'webdav');
    assert.match(handle.providerIdentity, /^webdav:https:\/\/dav\.example\.com\/dsh\/dsh-config-manager\/objects:unified:(plaintext|encrypted|decrypt-only)$/);
    assert.equal(handle.pin.kind, 'provider-version');
    assert.ok(Number.isFinite(Date.parse(handle.observedAt)));
    assert.equal(JSON.stringify(handle).includes('secret-value'), false, '句柄不得夹带凭据值');

    const entries = await source.preview(handle);
    assert.ok(Array.isArray(entries));
    // 一次性消费：重复使用必须明确拒绝，不得重读远端/重算。
    await assert.rejects(
      () => source.preview(handle),
      (error: unknown) => error instanceof SyncV2ObservationError && error.code === 'observation-expired',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('T7：创建句柄前保留 await provider.connect()（P1-03/B-20）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(
      join(syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 2, transport: 'webdav', webdav: { url: 'https://dav.example.com/dsh', username: 'u' } }),
      'utf8',
    );
    const order: string[] = [];
    const provider = fakeProvider({ kind: 'ok', objects: [] }) as SyncProvider & {
      connect: () => Promise<void>;
      listDetailed: () => Promise<unknown>;
    };
    provider.connect = async () => {
      order.push('connect');
    };
    provider.listDetailed = async () => {
      order.push('listDetailed');
      return { kind: 'ok', objects: [] };
    };
    const source = await makeHostDiffDeps({
      syncDir,
      adapters: [],
      credentials: credentials({ DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD: 'secret-value' }),
      scanLocal: fakeScanLocal(),
      providerFactory: () => provider,
    });
    assert.ok(source !== undefined);
    await source.observe(null);
    assert.equal(order[order.length - 1], 'listDetailed', '必须最后才观测远端');
    assert.ok(order.slice(0, -1).length > 0 && order.slice(0, -1).every((op) => op === 'connect'), '观测前必须先 await connect()');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('决策13：git providerIdentity 纳入 work-identity 的有效分支（自动模式不恒为 auto）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await mkdir(join(syncDir, 'v2'), { recursive: true });
    await writeFile(join(syncDir, 'v2', 'work-identity.json'), JSON.stringify({
      schemaVersion: 1,
      repoUrlNormalized: 'https://example.com/repo.git',
      branch: 'main',
      objectsRoot: 'objects',
      createdAt: '2026-12-22T00:00:00.000Z',
    }), 'utf8');
    const source = await makeHostDiffDeps({
      syncDir,
      credentials: credentials({}),
      gitWorkdir: join(syncDir, 'v2', 'work'),
      scanLocal: fakeScanLocal(),
      readConfig: async () => ({
        schemaVersion: 2, transport: 'git',
        git: { repoUrl: 'https://example.com/repo.git' },
      }),
      providerFactory: () => fakeProvider({ kind: 'ok', objects: [] }),
    });
    assert.ok(source !== undefined);
    const handle = await source.observe(null);
    assert.match(handle.providerIdentity, /:main:plaintext$/);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('T2 云端自动判定：统一优先/仅旧走旧/都无走统一/探测错误 fail-closed；identity 含位置与模式', async () => {
  const syncDir = await makeSyncDir();
  try {
    const config = {
      schemaVersion: 2 as const,
      transport: 'webdav' as const,
      webdav: { url: 'https://dav.example.com/dsh' },
    };
    await writeFile(join(syncDir, 'sync-config.json'), JSON.stringify(config), 'utf8');
    const makeFactory = (unifiedHas: boolean, legacyHas: boolean) => (spec: ProviderSpec): SyncProvider => {
      const p = fakeProvider({ kind: 'missing' }) as unknown as { read: () => Promise<Uint8Array> };
      p.read = async () => {
        const isUnified = spec.kind === 'webdav' && (spec.baseUrl ?? '').endsWith('/dsh-config-manager/objects');
        if (isUnified ? unifiedHas : legacyHas) return new TextEncoder().encode('{}');
        throw new SyncTransportError('not found', { kind: 'notfound', retryable: false });
      };
      return p as unknown as SyncProvider;
    };
    const base = { syncDir, credentials: credentials({}) };
    const both = await resolveHostProviderSpec({ ...base, providerFactory: makeFactory(true, true) });
    assert.ok(both !== null && both.kind === 'webdav');
    assert.equal(both.baseUrl, 'https://dav.example.com/dsh/dsh-config-manager/objects');
    const legacy = await resolveHostProviderSpec({ ...base, providerFactory: makeFactory(false, true) });
    assert.ok(legacy !== null && legacy.kind === 'webdav');
    assert.equal(legacy.baseUrl, 'https://dav.example.com/dsh/v2');
    const none = await resolveHostProviderSpec({ ...base, providerFactory: makeFactory(false, false) });
    assert.ok(none !== null && none.kind === 'webdav');
    assert.equal(none.baseUrl, 'https://dav.example.com/dsh/dsh-config-manager/objects');

    const failing = fakeProvider({ kind: 'missing' }) as unknown as { read: () => Promise<Uint8Array> };
    failing.read = async () => { throw new SyncTransportError('auth failed', { kind: 'auth', retryable: false }); };
    await assert.rejects(
      () => resolveHostProviderSpec({ ...base, providerFactory: () => failing as unknown as SyncProvider }),
      (err: unknown) => err instanceof SyncTransportError && err.kind === 'auth',
    );

    const source = await makeHostDiffDeps({
      ...base,
      scanLocal: fakeScanLocal(),
      providerFactory: makeFactory(false, true),
      readConfig: async () => config,
    });
    assert.ok(source !== undefined);
    const handle = await source.observe(null);
    assert.match(handle.providerIdentity, /\/dsh\/v2:legacy:plaintext$/);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
