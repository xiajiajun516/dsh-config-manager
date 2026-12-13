import assert from 'node:assert/strict';
import test from 'node:test';
import type { ContentHash, ProviderCapability, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { DetailedListing, ObjectListOutcome } from '../providers/listing.ts';
import { observeRemote, SYNC_V2_MANIFEST_KEY } from '../providers/observe.ts';
import { writeManifestV2 } from '../model/manifest.ts';
import { makeManifest } from '../coordinator/test-fixtures.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SyncTransportError } from '../../transport.ts';
import { SealedBlobError } from './errors.ts';
import type { DomainHashRef } from './integrity.ts';
import {
  CHANNEL_PASSWORD_KEY_ID,
  createPasswordSnapshotCipher,
  wrapEncryptedProvider,
} from './encrypted-provider.ts';

function memoryProvider(): SyncProvider & DetailedListing & { rawStore: Map<string, Uint8Array> } {
  const rawStore = new Map<string, Uint8Array>();
  const caps = Object.freeze(new Set<ProviderCapability>(['list', 'read', 'write', 'delete']));
  return {
    id: 'mem:test',
    kind: 'webdav',
    capabilities: caps,
    rawStore,
    async connect() { /* noop */ },
    async test() { return { ok: true, message: 'ok', capabilities: caps }; },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return [...rawStore.entries()]
        .filter(([k]) => prefix === '' || k.startsWith(prefix))
        .map(([key, buf]) => ({ key, size: buf.byteLength, hash: hashBytes(buf) }));
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      const objects = [...rawStore.entries()]
        .filter(([k]) => prefix === '' || k.startsWith(prefix))
        .map(([key, buf]) => ({ key, size: buf.byteLength, hash: hashBytes(buf) }));
      return { kind: 'ok', objects };
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const found = rawStore.get(ref.key);
      if (found === undefined) {
        throw new SyncTransportError(`missing ${ref.key}`, { kind: 'notfound', retryable: false });
      }
      return found;
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      rawStore.set(key, body);
      return { key, size: body.byteLength, hash: hashBytes(body) };
    },
    async remove(key: string): Promise<void> {
      rawStore.delete(key);
    },
    async getVersion(key: string): Promise<string | undefined> {
      const found = rawStore.get(key);
      return found === undefined ? undefined : hashBytes(found);
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      const found = rawStore.get(ref.key);
      if (found === undefined) return 'missing';
      return hashBytes(found) === expected ? 'ok' : 'mismatch';
    },
  };
}

test('Phase 2：加密 provider 透明加解密往返，远端落盘不含明文且声明 encryption 能力', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('correct-horse-battery-staple', 'webdav:default');
  const encrypted = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);

  assert.equal(encrypted.capabilities.has('encryption'), true);
  assert.equal(inner.capabilities.has('encryption'), false);

  const plaintext = new TextEncoder().encode('super-secret-settings-payload');
  const ref = (await encrypted.write('config/settings.json', plaintext)) as DomainHashRef;

  const rawStored = inner.rawStore.get('config/settings.json');
  assert.ok(rawStored !== undefined);
  const rawText = new TextDecoder().decode(rawStored);
  assert.equal(rawText.includes('super-secret-settings-payload'), false, '远端严禁出现明文');
  assert.equal(rawText.includes('dcm-sync-sealed'), true, '远端应为 SealedBlob 载荷');
  // BUG-14：两个域都必须被显式断言 —— 物理摘要走 physicalHash/hashDomain，明文摘要走 logicalHash；
  // 加密层的 hash 不再承载任何「可被误当对象身份」的值（R-02 的密文摘要并未丢失）。
  assert.equal(ref.hash, undefined, 'BUG-14：密文摘要绝不出现在 hash 上被当成对象身份');
  assert.equal(ref.hashDomain, 'ciphertext');
  assert.equal(ref.logicalHash, hashBytes(plaintext), '逻辑域：明文摘要走 logicalHash');
  assert.equal(ref.size, plaintext.byteLength, 'size 是明文字节数');
  assert.equal(ref.physicalHash, hashBytes(rawStored), 'R-02：密文字节摘要保留在物理域');
  assert.notEqual(ref.logicalHash, ref.physicalHash, '两域值必须不同，混用即永久冲突');

  const decrypted = await encrypted.read({ key: 'config/settings.json' });
  assert.deepEqual(decrypted, plaintext);
  assert.equal(hashBytes(decrypted), ref.logicalHash, 'write 的明文摘要必须等于 read 回来的字节摘要');
  assert.equal(await encrypted.logicalHashOf({ key: 'config/settings.json' }), hashBytes(plaintext));
});

test('Phase 2：换位攻击 / 错密码 / 篡改密文一律 fail-closed 抛 SealedBlobError', async () => {
  const inner = memoryProvider();
  const cipherA = createPasswordSnapshotCipher('pass-one', 'webdav:default');
  const cipherWrong = createPasswordSnapshotCipher('pass-wrong', 'webdav:default');
  const encA = wrapEncryptedProvider(inner, cipherA, CHANNEL_PASSWORD_KEY_ID);
  const encWrong = wrapEncryptedProvider(inner, cipherWrong, CHANNEL_PASSWORD_KEY_ID);

  await encA.write('config/a.json', new TextEncoder().encode('payload-a'));
  const rawA = inner.rawStore.get('config/a.json')!;

  // 换位：把 a.json 密文复制到 b.json
  inner.rawStore.set('config/b.json', rawA);
  await assert.rejects(
    () => encA.read({ key: 'config/b.json' }),
    (err: unknown) => err instanceof SealedBlobError,
  );

  // 错密码
  await assert.rejects(
    () => encWrong.read({ key: 'config/a.json' }),
    (err: unknown) => err instanceof SealedBlobError,
  );

  // 篡改密文
  const tampered = new Uint8Array(rawA);
  tampered[tampered.length - 4] = (tampered[tampered.length - 4] ?? 0) ^ 0xff;
  inner.rawStore.set('config/a.json', tampered);
  await assert.rejects(
    () => encA.read({ key: 'config/a.json' }),
    (err: unknown) => err instanceof SealedBlobError,
  );
});

test('Phase 2 / R-02：加密 manifest 经 observeRemote + openSealed 正常观测，错密码返回 sealed-unreadable 并保留 objects', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('my-pass', 's3:default');
  const wrongCipher = createPasswordSnapshotCipher('bad-pass', 's3:default');
  const enc = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);

  const manifest = makeManifest({ objects: 1 });
  await enc.write('config/settings.json', new TextEncoder().encode('{"theme":"dark"}'));
  await enc.write(SYNC_V2_MANIFEST_KEY, writeManifestV2(manifest));

  const okObs = await observeRemote({
    source: inner,
    capabilities: ['list', 'read'],
    openSealed: (blob) => cipher.open(blob),
  });
  assert.equal(okObs.status, 'ok');
  assert.equal(okObs.manifest?.generation, manifest.generation);

  const badObs = await observeRemote({
    source: inner,
    capabilities: ['list', 'read'],
    openSealed: (blob) => wrongCipher.open(blob),
  });
  assert.equal(badObs.status, 'corrupt');
  assert.equal(badObs.reason, 'sealed-unreadable');
  assert.equal(badObs.objects?.length, 1, 'R-02：密文清单解不开时仍保留真实 objects 列表');
});

/* ────────────────────────────────────────────────────────────────
 * BUG-14 / R4-01：加密层的双域哈希
 * ──────────────────────────────────────────────────────────────── */

test('BUG-14：list/listDetailed 只给物理域摘要，hash 留空（不冒充对象身份）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('list-pass', 'webdav:default');
  const enc = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);
  await enc.write('config/settings.json', new TextEncoder().encode('{"theme":"dark"}'));

  const rawStored = inner.rawStore.get('config/settings.json')!;
  const detailed = await enc.listDetailed('');
  if (detailed.kind !== 'ok') assert.fail(`unexpected list outcome: ${detailed.kind}`);
  const ref = detailed.objects[0]! as DomainHashRef;

  assert.equal(ref.key, 'config/settings.json');
  assert.equal(ref.hash, undefined, 'BUG-14：密文摘要绝不出现在逻辑域 hash 上');
  assert.equal(ref.size, undefined, '物理体积同样不得冒充逻辑体积');
  assert.equal(ref.physicalHash, hashBytes(rawStored), '物理摘要只走 physicalHash');

  const viaList = (await enc.list(''))[0]! as DomainHashRef;
  assert.equal(viaList.hash, undefined, '冻结契约入口 list 同样不得冒充明文哈希');
  assert.equal(viaList.physicalHash, hashBytes(rawStored));
});

test('BUG-14：executor 形状 —— 列表无 hash 时读回来自己算，得到的正是明文身份（不再永久 mismatch）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('domain-pass', 'webdav:default');
  const enc = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);
  const plaintext = new TextEncoder().encode('{"theme":"light"}');
  await enc.write('config/settings.json', plaintext);

  const listed = await enc.listDetailed('');
  if (listed.kind !== 'ok') assert.fail(`unexpected list outcome: ${listed.kind}`);
  const ref = listed.objects[0]!;

  // executor.ts:213 `if (ref.hash !== undefined) return { hash: ref.hash }` 的等价形状
  const remoteHash = ref.hash ?? hashBytes(await enc.read(ref));
  assert.equal(remoteHash, hashBytes(plaintext), 'BUG-14：远端身份与本地明文哈希同域');
});

test('BUG-14：checkIntegrity 以明文域比较（不再把明文期望哈希交给密文比）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('integrity-pass', 'webdav:default');
  const enc = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);
  const plaintext = new TextEncoder().encode('{"a":1}');
  await enc.write('config/a.json', plaintext);

  assert.equal(await enc.checkIntegrity({ key: 'config/a.json' }, hashBytes(plaintext)), 'ok');
  assert.equal(
    await enc.checkIntegrity({ key: 'config/a.json' }, hashBytes(new Uint8Array([0x00]))),
    'mismatch',
  );
  assert.equal(await enc.checkIntegrity({ key: 'config/missing.json' }, hashBytes(plaintext)), 'missing');
  assert.equal(
    await enc.checkIntegrity(
      { key: 'config/a.json' },
      hashBytes(inner.rawStore.get('config/a.json')!),
    ),
    'mismatch',
    'BUG-14：密文摘要不得被当作对象身份通过校验',
  );
});

test('BUG-14：密文被篡改时 checkIntegrity 返回 mismatch（不抛、也不假 ok）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('tamper-pass', 'webdav:default');
  const enc = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);
  const plaintext = new TextEncoder().encode('{"tamper":false}');
  await enc.write('config/t.json', plaintext);

  const raw = new Uint8Array(inner.rawStore.get('config/t.json')!);
  raw[raw.length - 3] = (raw[raw.length - 3] ?? 0) ^ 0xff;
  inner.rawStore.set('config/t.json', raw);

  assert.equal(await enc.checkIntegrity({ key: 'config/t.json' }, hashBytes(plaintext)), 'mismatch');
});
