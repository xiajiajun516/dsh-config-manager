import assert from 'node:assert/strict';
import test from 'node:test';
import type { ContentHash, ProviderCapability, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
import type { DomainHashRef } from '../security/integrity.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { SyncTransportError } from '../../transport.ts';
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher, wrapEncryptedProvider } from '../security/encrypted-provider.ts';
import {
  assertValidChunkedPointer,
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

  // 大对象（3 个块，其中前 2 块内容相同 → 同一对象内去重，只写 2 个 chunk + 1 个指针）
  const big = new Uint8Array(2500);
  big.fill(0xaa, 0, 1024);
  big.fill(0xaa, 1024, 2048);
  big.fill(0xbb, 2048, 2500);
  const writesBefore = inner.writeCount;
  const ref = (await chunked.write('attachments/big.bin', big)) as DomainHashRef;

  assert.equal(inner.writeCount - writesBefore, 3, '2 个去重 chunk + 1 个指针对象');
  assert.equal(ref.size, 2500, '逻辑体积');
  assert.equal(ref.hash, hashBytes(big), '逻辑域：明文摘要');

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

/* ────────────────────────────────────────────────────────────────
 * BUG-14：明文块哈希不落盘 / 密钥域隔离 / 指针上限与路径逃逸
 * ──────────────────────────────────────────────────────────────── */

const encodeJson = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const HEX64 = (ch: string): string => ch.repeat(64);
const SHA = (ch: string): ContentHash => `sha256:${HEX64(ch)}`;

test('BUG-14：块名与明文块哈希解耦 —— 远端键名里不得出现明文 sha256', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512 });
  const data = new Uint8Array(1200);
  // 非周期数据：确保三块内容互不相同（周期性填充会被内容寻址去重成一块）
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 37 + (i >> 7) + 11) & 0xff;
  await chunked.write('attachments/x.bin', data);

  const plaintextChunkHex = hashBytes(data.subarray(0, 512)).slice('sha256:'.length);
  const chunkKeys = [...inner.store.keys()].filter((k) => k.startsWith(chunked.chunkKeyPrefix));
  assert.equal(chunkKeys.length, 3);
  for (const key of chunkKeys) {
    assert.equal(key.includes(plaintextChunkHex), false, `块名泄露明文摘要：${key}`);
    assert.match(
      key.slice(chunked.chunkKeyPrefix.length),
      /^[a-f0-9]{32}$/,
      '块名是不透明随机名（128 位）',
    );
  }
  // 明文块摘要只出现在指针内容里（加密通道下指针本身被密封）
  const ptr = detectChunkedPointer(inner.store.get('attachments/x.bin')!)!;
  assert.equal(ptr.chunks[0]!.hash, hashBytes(data.subarray(0, 512)));
});

test('BUG-14：分块按密钥域隔离 —— 两域键集不相交，互不覆盖也互不误读', async () => {
  const inner = memoryProvider();
  const domainA = wrapChunkedProvider(inner, { chunkSizeBytes: 512, keyDomain: { id: 'profile-a' } });
  const domainB = wrapChunkedProvider(inner, { chunkSizeBytes: 512, keyDomain: { id: 'profile-b' } });

  assert.equal(domainA.chunkKeyPrefix, 'chunks/profile-a/');
  assert.equal(domainB.chunkKeyPrefix, 'chunks/profile-b/');

  const data = new Uint8Array(1200);
  for (let i = 0; i < data.length; i += 1) data[i] = (i * 53 + (i >> 6) + 7) & 0xff;
  const refA = await domainA.write('attachments/a.bin', data);
  const refB = await domainB.write('attachments/b.bin', data);

  const chunksA = new Set([...inner.store.keys()].filter((k) => k.startsWith(domainA.chunkKeyPrefix)));
  const chunksB = new Set([...inner.store.keys()].filter((k) => k.startsWith(domainB.chunkKeyPrefix)));
  assert.equal(chunksA.size, 3);
  assert.equal(chunksB.size, 3);
  assert.equal([...chunksA].some((k) => chunksB.has(k)), false, '两个密钥域的分块键集必须完全不相交');

  assert.deepEqual(await domainA.read(refA), data, '域 A 指针仍指向自己的块');
  assert.deepEqual(await domainB.read(refB), data, '域 B 指针仍指向自己的块');
});

test('BUG-14：跨域 chunk.key 被拒（指针不得把读引到别的档案的块上）', async () => {
  const inner = memoryProvider();
  const domainA = wrapChunkedProvider(inner, { chunkSizeBytes: 512, keyDomain: { id: 'profile-a' } });
  const domainB = wrapChunkedProvider(inner, { chunkSizeBytes: 512, keyDomain: { id: 'profile-b' } });

  const data = new Uint8Array(1200).fill(0x42);
  await domainB.write('attachments/b.bin', data);
  const foreignKey = [...inner.store.keys()].find((k) => k.startsWith(domainB.chunkKeyPrefix))!;

  const forged = {
    schema: 'dcm-sync-chunked-object',
    schemaVersion: 1,
    chunkSize: 512,
    totalSize: 512,
    totalHash: SHA('0'),
    chunks: [{ key: foreignKey, hash: SHA('0'), size: 512 }],
  };
  inner.store.set('attachments/bad.bin', encodeJson(forged));

  await assert.rejects(
    () => domainA.read({ key: 'attachments/bad.bin' }),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
  );
});

test('BUG-14：list/listDetailed 只给物理域摘要，且不暴露任何 chunks/ 对象', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512, keyDomain: { id: 'profile-a' } });
  const data = new Uint8Array(1500).fill(0x7a);
  await chunked.write('attachments/big.bin', data);

  const detailed = await chunked.listDetailed('');
  if (detailed.kind !== 'ok') assert.fail(`unexpected list outcome: ${detailed.kind}`);
  assert.deepEqual(detailed.objects.map((o) => o.key), ['attachments/big.bin']);

  const ref = detailed.objects[0]! as DomainHashRef;
  assert.equal(ref.hash, undefined, 'BUG-14：指针字节摘要不得冒充对象身份');
  assert.equal(ref.size, undefined);
  assert.equal(ref.hashDomain, 'chunked');
  assert.equal(
    ref.physicalHash,
    hashBytes(inner.store.get('attachments/big.bin')!),
    '物理摘要只走 physicalHash',
  );
});

test('BUG-14：totalSize 非法/超上限/块数不符一律拒绝（chunk-pointer-invalid）', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512, maxObjectBytes: 4096 });
  const goodKey = `${chunked.chunkKeyPrefix}${'a'.repeat(32)}`;
  const base = {
    schema: 'dcm-sync-chunked-object',
    schemaVersion: 1,
    chunkSize: 512,
    totalHash: SHA('0'),
    chunks: [{ key: goodKey, hash: SHA('0'), size: 512 }],
  };

  for (const totalSize of [0, -1, 1.5, Number.MAX_SAFE_INTEGER, 4097]) {
    inner.store.set('attachments/bad.bin', encodeJson({ ...base, totalSize }));
    await assert.rejects(
      () => chunked.read({ key: 'attachments/bad.bin' }),
      (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
      `totalSize=${totalSize} 必须被拒绝`,
    );
  }

  // 声明块大小之和 != totalSize
  inner.store.set(
    'attachments/bad.bin',
    encodeJson({ ...base, totalSize: 1024, chunks: [{ key: goodKey, hash: SHA('0'), size: 512 }] }),
  );
  await assert.rejects(
    () => chunked.read({ key: 'attachments/bad.bin' }),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
  );

  // 非末块不是满块
  inner.store.set(
    'attachments/bad.bin',
    encodeJson({
      ...base,
      totalSize: 900,
      chunks: [
        { key: goodKey, hash: SHA('0'), size: 400 },
        { key: `${chunked.chunkKeyPrefix}${'b'.repeat(32)}`, hash: SHA('1'), size: 500 },
      ],
    }),
  );
  await assert.rejects(
    () => chunked.read({ key: 'attachments/bad.bin' }),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
  );
});

test('BUG-14：chunk.key 前缀逃逸 / 越级路径 / 形状非法一律拒绝', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512, keyDomain: { id: 'profile-a' } });
  const base = {
    schema: 'dcm-sync-chunked-object',
    schemaVersion: 1,
    chunkSize: 512,
    totalSize: 512,
    totalHash: SHA('0'),
  };

  const badKeys = [
    'manifest.json',
    'chunks/../manifest.json',
    'chunks/a/b/c',
    `${chunked.chunkKeyPrefix}not-a-safe-name!`,
    'chunks\\profile-a\\x',
    'chunks/profile-z/' + 'a'.repeat(32),
  ];

  for (const badKey of badKeys) {
    inner.store.set('attachments/bad.bin', encodeJson({ ...base, chunks: [{ key: badKey, hash: SHA('0'), size: 512 }] }));
    await assert.rejects(
      () => chunked.read({ key: 'attachments/bad.bin' }),
      (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
      `chunk.key=${badKey} 必须被拒绝`,
    );
  }
});

test('BUG-14：assertValidChunkedPointer 直接校验（空对象声明块 / 非法 totalHash / 超上限）', () => {
  const limits = { chunkKeyPrefix: 'chunks/profile-a/', maxObjectBytes: 4096 };
  const base = {
    schema: 'dcm-sync-chunked-object' as const,
    schemaVersion: 1 as const,
    totalSize: 512,
    totalHash: SHA('0'),
    chunkSize: 512,
  };
  const goodKey = `chunks/profile-a/${'a'.repeat(32)}`;

  assert.doesNotThrow(() =>
    assertValidChunkedPointer({ ...base, chunks: [{ key: goodKey, hash: SHA('0'), size: 512 }] }, limits),
  );
  // 空对象却声明块
  assert.throws(
    () =>
      assertValidChunkedPointer(
        { ...base, totalSize: 0, chunks: [{ key: goodKey, hash: SHA('0'), size: 1 }] },
        limits,
      ),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
  );
  // 非法 totalHash
  assert.throws(
    () =>
      assertValidChunkedPointer(
        { ...base, totalHash: 'sha256:zz', chunks: [{ key: goodKey, hash: SHA('0'), size: 512 }] },
        limits,
      ),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
  );
  // 超过上限
  assert.throws(
    () =>
      assertValidChunkedPointer(
        { ...base, totalSize: 8192, chunks: [{ key: goodKey, hash: SHA('0'), size: 4096 }] },
        limits,
      ),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-pointer-invalid',
  );
});

test('BUG-14：checkIntegrity 以明文域比较（大/小对象、指针摘要都不再冒充对象身份）', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512 });
  const small = new Uint8Array([9, 9, 9]);
  const big = new Uint8Array(1500).fill(0x31);
  await chunked.write('attachments/small.bin', small);
  await chunked.write('attachments/big.bin', big);

  assert.equal(await chunked.checkIntegrity({ key: 'attachments/small.bin' }, hashBytes(small)), 'ok');
  assert.equal(await chunked.checkIntegrity({ key: 'attachments/big.bin' }, hashBytes(big)), 'ok');
  assert.equal(await chunked.checkIntegrity({ key: 'attachments/big.bin' }, hashBytes(small)), 'mismatch');
  assert.equal(await chunked.checkIntegrity({ key: 'attachments/none.bin' }, hashBytes(big)), 'missing');
  assert.equal(
    await chunked.checkIntegrity(
      { key: 'attachments/big.bin' },
      hashBytes(inner.store.get('attachments/big.bin')!),
    ),
    'mismatch',
    'BUG-14：指针字节摘要不是对象身份',
  );
});

test('BUG-14：块损坏时 checkIntegrity 返回 mismatch（不把 chunk-corrupt 上抛成异常）', async () => {
  const inner = memoryProvider();
  const chunked = wrapChunkedProvider(inner, { chunkSizeBytes: 512 });
  const data = new Uint8Array(1200).fill(0x11);
  await chunked.write('attachments/c.bin', data);

  const ptr = detectChunkedPointer(inner.store.get('attachments/c.bin')!)!;
  const chunkBytes = new Uint8Array(inner.store.get(ptr.chunks[0]!.key)!);
  chunkBytes[0] = (chunkBytes[0] ?? 0) ^ 0xff;
  inner.store.set(ptr.chunks[0]!.key, chunkBytes);

  assert.equal(await chunked.checkIntegrity({ key: 'attachments/c.bin' }, hashBytes(data)), 'mismatch');
});
