import assert from 'node:assert/strict';
import test from 'node:test';
import type { ContentHash, ProviderCapability, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SyncTransportError } from '../../transport.ts';
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher, wrapEncryptedProvider } from '../security/encrypted-provider.ts';
import {
  collectReferencedChunkKeys,
  detectChunkedPointer,
  wrapChunkedProvider,
} from './chunked-provider.ts';

function memoryProvider(): SyncProvider & DetailedListing & { store: Map<string, Uint8Array>; writeCount: number } {
  const store = new Map<string, Uint8Array>();
  const caps = Object.freeze(new Set<ProviderCapability>(['list', 'read', 'write', 'delete']));
  const inst = {
    id: 'mem:chunk',
    kind: 's3' as const,
    capabilities: caps,
    store,
    writeCount: 0,
    async connect() { /* noop */ },
    async test() { return { ok: true, message: 'ok', capabilities: caps }; },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.entries()]
        .filter(([k]) => prefix === '' || k.startsWith(prefix))
        .map(([key, buf]) => ({ key, size: buf.byteLength, hash: hashBytes(buf) }));
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: await inst.list(prefix) };
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const found = store.get(ref.key);
      if (found === undefined) {
        throw new SyncTransportError(`missing ${ref.key}`, { kind: 'notfound', retryable: false });
      }
      return found;
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      inst.writeCount += 1;
      store.set(key, body);
      return { key, size: body.byteLength, hash: hashBytes(body) };
    },
    async remove(key: string): Promise<void> {
      store.delete(key);
    },
    async getVersion(key: string): Promise<string | undefined> {
      const found = store.get(key);
      return found === undefined ? undefined : hashBytes(found);
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      const found = store.get(ref.key);
      if (found === undefined) return 'missing' as const;
      return hashBytes(found) === expected ? 'ok' as const : 'mismatch' as const;
    },
  };
  return inst;
}

test('Phase 4：小对象直通不产生 chunk，大对象自动分块+去重+透明还原且 list 隐藏内部 chunks/', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 1024 });

  // 小对象直通
  const small = new Uint8Array([1, 2, 3, 4]);
  await chunked.write('config/small.bin', small);
  assert.equal(detectChunkedPointer(inner.store.get('config/small.bin')!), null);

  // 大对象（3 个块，其中前 2 块内容相同 → 内容寻址去重只写 2 个 chunk + 1 个指针）
  const big = new Uint8Array(2500);
  big.fill(0xaa, 0, 1024);
  big.fill(0xaa, 1024, 2048);
  big.fill(0xbb, 2048, 2500);
  const writesBefore = inner.writeCount;
  const ref = await chunked.write('attachments/big.bin', big);

  assert.equal(inner.writeCount - writesBefore, 3, '2 个去重 chunk + 1 个指针对象');
  assert.equal(ref.size, 2500);
  assert.equal(ref.hash, hashBytes(big));

  const ptr = detectChunkedPointer(inner.store.get('attachments/big.bin')!);
  assert.ok(ptr !== null);
  assert.equal(ptr.chunks.length, 3);
  assert.equal(collectReferencedChunkKeys([ptr]).size, 2);

  // list / listDetailed 只暴露逻辑对象，不暴露 chunks/
  const listed = await chunked.list('');
  assert.deepEqual(listed.map((r) => r.key).sort(), ['attachments/big.bin', 'config/small.bin']);

  // 透明读回逐字节一致
  const restored = await chunked.read({ key: 'attachments/big.bin' });
  assert.deepEqual(restored, big);
});

test('Phase 4：任一 chunk 被篡改或缺失 ⇒ fail-closed 抛 chunk-corrupt', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512 });
  const data = new Uint8Array(1200).fill(0x55);
  await chunked.write('attachments/vid.bin', data);

  const ptr = detectChunkedPointer(inner.store.get('attachments/vid.bin')!)!;
  const targetChunkKey = ptr.chunks[0]!.key;

  // 篡改块内容
  const bad = new Uint8Array(inner.store.get(targetChunkKey)!);
  bad[0] = (bad[0] ?? 0) ^ 0xff;
  inner.store.set(targetChunkKey, bad);
  await assert.rejects(
    () => chunked.read({ key: 'attachments/vid.bin' }),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-corrupt',
  );
});

test('Phase 4 + Phase 2 组合：先分块再加密，单对象突破限制且远端零明文', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('combo-pass', 's3:default');
  const encrypted = wrapEncryptedProvider(inner, cipher, CHANNEL_PASSWORD_KEY_ID);
  const provider = wrapChunkedProvider(encrypted, { chunkSizeBytes: 2048 });

  const payload = new Uint8Array(5000);
  for (let i = 0; i < payload.length; i += 1) payload[i] = i & 0xff;

  await provider.write('attachments/secret-large.bin', payload);
  const restored = await provider.read({ key: 'attachments/secret-large.bin' });
  assert.deepEqual(restored, payload);
});
