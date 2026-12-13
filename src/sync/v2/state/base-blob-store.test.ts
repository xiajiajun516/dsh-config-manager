import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { SnapshotCipher } from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { openWithKey, sealWithKey } from '../security/sealed-blob.ts';
import {
  BASE_BLOBS_DIR_NAME,
  createSyncV2BaseBlobStore,
  SyncV2BaseBlobStoreError,
} from './base-blob-store.ts';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

test('明文模式：put → has → get 逐字节往返，幂等写入且校验 expectedHash', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-base-blobs-'));
  try {
    const store = createSyncV2BaseBlobStore({ syncDir: dir });
    const bytes = enc('ancestor-content-v1\nline2\n');
    const hash = hashBytes(bytes);

    assert.equal(await store.has(hash), false);
    assert.equal(await store.get(hash), null);

    const storedHash = await store.put(bytes, hash);
    assert.equal(storedHash, hash);
    assert.equal(await store.has(hash), true);

    // 幂等再写一次不抛错
    assert.equal(await store.put(bytes), hash);

    const readBack = await store.get(hash);
    assert.ok(readBack !== null);
    assert.deepEqual(readBack, bytes);

    // expectedHash 不符必须硬拒
    await assert.rejects(
      () => store.put(bytes, hashBytes(enc('different'))),
      (err: unknown) => err instanceof SyncV2BaseBlobStoreError && err.code === 'invalid-hash',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('明文模式：磁盘字节被篡改 ⇒ get 抛 base-blob-corrupt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-base-blobs-corrupt-'));
  try {
    const store = createSyncV2BaseBlobStore({ syncDir: dir });
    const bytes = enc('trusted-ancestor');
    const hash = await store.put(bytes);
    const hex = hash.slice('sha256:'.length);
    await writeFile(join(dir, 'v2', BASE_BLOBS_DIR_NAME, hex), enc('tampered-ancestor'));

    await assert.rejects(
      () => store.get(hash),
      (err: unknown) => err instanceof SyncV2BaseBlobStoreError && err.code === 'base-blob-corrupt',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('加密模式：磁盘只落密文（零明文泄露），读回解密并校验明文 sha256', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-base-blobs-enc-'));
  try {
    const key = new Uint8Array(32).fill(0x42);
    const cipher: SnapshotCipher = {
      seal: async (keyId, plaintext, aad) => sealWithKey(key, { keyId, keyVersion: 1 }, plaintext, aad),
      open: async (blob) => openWithKey(key, blob),
    };
    const store = createSyncV2BaseBlobStore({
      syncDir: dir,
      encryption: { cipher, keyId: 'k1' },
    });

    const secretMarker = 'TOP_SECRET_ANCESTOR_TOKEN_999';
    const bytes = enc(`line1\n${secretMarker}\nline3\n`);
    const hash = await store.put(bytes);
    const hex = hash.slice('sha256:'.length);

    // 磁盘上是 .sealed 密文，绝不含明文
    const onDisk = await readFile(join(dir, 'v2', BASE_BLOBS_DIR_NAME, `${hex}.sealed`), 'utf8');
    assert.equal(onDisk.includes(secretMarker), false, '加密通道的祖先副本磁盘字节绝不能含明文');
    assert.equal(JSON.parse(onDisk).format, 'dcm-sync-sealed');

    // 读回解密后与原字节一致
    const readBack = await store.get(hash);
    assert.ok(readBack !== null);
    assert.deepEqual(readBack, bytes);

    // 破坏密文 JSON ⇒ base-blob-corrupt
    await writeFile(join(dir, 'v2', BASE_BLOBS_DIR_NAME, `${hex}.sealed`), '{broken');
    await assert.rejects(
      () => store.get(hash),
      (err: unknown) => err instanceof SyncV2BaseBlobStoreError && err.code === 'base-blob-corrupt',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('prune 只删未引用且超过保护窗口的旧祖先副本', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-base-blobs-prune-'));
  try {
    let clock = Date.now();
    const store = createSyncV2BaseBlobStore({ syncDir: dir, now: () => clock });
    const h1 = await store.put(enc('keep-me'));
    const h2 = await store.put(enc('drop-me'));

    // 保护窗口内不删
    assert.equal(await store.prune(new Set([h1]), { minAgeMs: 60_000 }), 0);
    assert.equal(await store.has(h2), true);

    // 过窗口后删掉未引用的 h2，保留 h1
    clock += 120_000;
    assert.equal(await store.prune(new Set([h1]), { minAgeMs: 60_000 }), 1);
    assert.equal(await store.has(h1), true);
    assert.equal(await store.has(h2), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
