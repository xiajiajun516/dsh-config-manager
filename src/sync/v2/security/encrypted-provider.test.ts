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
  const ref = await encrypted.write('config/settings.json', plaintext);

  const rawStored = inner.rawStore.get('config/settings.json');
  assert.ok(rawStored !== undefined);
  const rawText = new TextDecoder().decode(rawStored);
  assert.equal(rawText.includes('super-secret-settings-payload'), false, '远端严禁出现明文');
  assert.equal(rawText.includes('dcm-sync-sealed'), true, '远端应为 SealedBlob 载荷');
  assert.equal(ref.hash, hashBytes(rawStored), 'R-02：ref.hash 按密文字节计算');

  const decrypted = await encrypted.read({ key: 'config/settings.json' });
  assert.deepEqual(decrypted, plaintext);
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
  const idx = tampered.length - 4;
  tampered[idx] = (tampered[idx] ?? 0) ^ 0xff;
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
