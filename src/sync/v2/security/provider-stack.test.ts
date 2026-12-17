/**
 * BUG-14：包装栈唯一装配点（`composeProviderStack`）。
 *
 * 守四条判据：
 * 1. **同一份实现**：runtime 侧与 remoteReader 侧用同一组参数 compose 出的栈，
 *    层序、`chunksPrefix`、密钥域必须逐字一致 —— 否则两侧看到的「远端世界」不同。
 * 2. **哈希域统一**：栈对外的 `hash` 只允许是逻辑明文摘要；物理摘要只走 `physicalHash`。
 * 3. **分块层两侧都参与**：> chunkSize 对象必须能被 reader 侧恢复，`chunks/*` 不得进逻辑列表。
 * 4. **身份哈希显式索取**：`logicalHashOf` / `readLogical` 与 `read()` 同域，不靠猜。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ContentHash, ProviderCapability, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { DetailedListing, ObjectListOutcome } from '../providers/listing.ts';
import type { DomainHashRef } from './integrity.ts';
import { SyncTransportError } from '../../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher } from './encrypted-provider.ts';
import { composeProviderStack, defaultChunkKeyDomainId } from './provider-stack.ts';

function memoryProvider(id = 'mem:stack'): SyncProvider & DetailedListing & { store: Map<string, Uint8Array> } {
  const store = new Map<string, Uint8Array>();
  const caps = Object.freeze(new Set<ProviderCapability>(['list', 'read', 'write', 'delete']));
  const inst = {
    id,
    kind: 'webdav' as const,
    capabilities: caps,
    store,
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

const PAYLOAD = (n: number, seed = 7): Uint8Array => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = (i * seed) & 0xff;
  return out;
};

test('BUG-14：同一组参数在 runtime 侧与 remoteReader 侧 compose 出同一栈（层序 / 命名空间逐字一致）', () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('stack-pass', 'webdav:default');
  const options = {
    objectsPrefix: 'objects',
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 512, keyDomainId: 'webdav:default#profileA' },
  } as const;

  const runtimeSide = composeProviderStack(inner, options);
  const readerSide = composeProviderStack(inner, options);

  assert.equal(runtimeSide.encrypted, true);
  assert.equal(runtimeSide.chunked, true);
  assert.equal(runtimeSide.chunksPrefix, 'chunks/');
  assert.equal(runtimeSide.keyDomainId, 'webdav:default#profileA');
  assert.equal(runtimeSide.chunkKeyPrefix, readerSide.chunkKeyPrefix, '两侧写入前缀必须逐字一致');
  assert.ok(runtimeSide.chunkKeyPrefix!.startsWith('chunks/'));
  assert.equal(runtimeSide.provider.capabilities.has('encryption'), true, '能力位仍由加密层声明');
});

test('BUG-14：默认密钥域由通道身份 + 观测前缀派生，同域稳定、跨域不撞', () => {
  const inner = memoryProvider('webdav:alpha');
  assert.equal(defaultChunkKeyDomainId(inner, ''), defaultChunkKeyDomainId(inner, ''));
  assert.notEqual(defaultChunkKeyDomainId(inner, ''), defaultChunkKeyDomainId(inner, 'objects'));
  assert.notEqual(
    defaultChunkKeyDomainId(inner, ''),
    defaultChunkKeyDomainId(memoryProvider('webdav:beta'), ''),
  );

  const first = composeProviderStack(inner, { chunking: true });
  const second = composeProviderStack(inner, { chunking: true });
  assert.equal(first.keyDomainId, second.keyDomainId, '同一通道两次 compose 必须得到同一分块域');
  assert.equal(first.chunkKeyPrefix, second.chunkKeyPrefix);
});

test('BUG-14：栈对外 hash 只有明文域，物理摘要走 physicalHash（两域值不同且都被断言）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('stack-domain', 'webdav:default');
  const stack = composeProviderStack(inner, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 1024 },
  });

  const plaintext = new TextEncoder().encode('{"theme":"dark"}');
  const written = (await stack.provider.write('config/settings.json', plaintext)) as DomainHashRef;

  assert.equal(written.hash, hashBytes(plaintext), '逻辑域：明文摘要（writeGuarded 的期望域）');
  assert.equal(written.logicalHash, hashBytes(plaintext));
  assert.equal(written.size, plaintext.byteLength, '栈层 size 是明文字节数');
  assert.ok(written.physicalHash !== undefined, '物理域摘要必须保留（R-02 观测/排障用）');
  assert.notEqual(written.physicalHash, written.hash, 'BUG-14：物理摘要绝不等于逻辑摘要');
  assert.deepEqual(await stack.provider.read({ key: 'config/settings.json' }), plaintext);
});

test('BUG-14：列表 hash 恒为空（物理摘要冒充不了身份），chunks/* 不进逻辑列表；大对象两侧都可恢复', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('stack-list', 'webdav:default');
  const options = {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 1024 },
  } as const;
  const runtimeSide = composeProviderStack(inner, options);
  const readerSide = composeProviderStack(inner, options);

  const small = PAYLOAD(300, 11);
  const big = PAYLOAD(5000);
  await runtimeSide.provider.write('config/small.json', small);
  await runtimeSide.provider.write('attachments/big.bin', big);

  const listed = await readerSide.provider.listDetailed('');
  if (listed.kind !== 'ok') assert.fail(`unexpected list outcome: ${listed.kind}`);
  assert.deepEqual(
    listed.objects.map((o) => o.key).sort(),
    ['attachments/big.bin', 'config/small.json'],
    'BUG-14：chunks/* 不得作为逻辑对象暴露给观测/读者',
  );

  for (const ref of listed.objects) {
    assert.equal(ref.hash, undefined, `列表不得给出域不明的身份哈希：${ref.key}`);
    assert.ok((ref as DomainHashRef).physicalHash !== undefined, '物理摘要仍在');
  }

  const bigRef = listed.objects.find((o) => o.key === 'attachments/big.bin')!;
  assert.deepEqual(await readerSide.provider.read(bigRef), big);
  assert.deepEqual(await runtimeSide.provider.read(bigRef), big);
  assert.equal(await readerSide.logicalHashOf(bigRef), hashBytes(big));
  const read = await readerSide.readLogical(bigRef);
  assert.deepEqual(read.bytes, big);
  assert.equal(read.hash, hashBytes(big));
  assert.equal(await readerSide.provider.checkIntegrity(bigRef, hashBytes(big)), 'ok');
});

test('BUG-14：只加密不分块时仍是明文域（栈对外语义不随组合变化）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('stack-plain', 'gist:default');
  const stack = composeProviderStack(inner, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
  });

  assert.equal(stack.encrypted, true);
  assert.equal(stack.chunked, false);
  assert.equal(stack.chunkKeyPrefix, null);

  const body = new TextEncoder().encode('{"plain":true}');
  const written = (await stack.provider.write('config/a.json', body)) as DomainHashRef;
  assert.equal(written.hash, hashBytes(body), '栈把加密层的密文 hash 换回明文域');
  assert.notEqual(written.physicalHash, written.hash);
  assert.deepEqual(await stack.provider.read({ key: 'config/a.json' }), body);
  assert.equal(await stack.provider.checkIntegrity({ key: 'config/a.json' }, hashBytes(body)), 'ok');
});

test('T11：checkObjectIntegrity 经加密+分块栈在逻辑明文域逐对象校验（ok/mismatch/missing/unsupported）', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('stack-integrity', 'webdav:default');
  const stack = composeProviderStack(inner, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 512 },
  });

  const small = PAYLOAD(120, 5);
  const big = PAYLOAD(1500, 13);
  await stack.provider.write('config/small.json', small);
  await stack.provider.write('attachments/big.bin', big);
  assert.ok((stack.chunkKeyPrefix ?? '').length > 0, '大对象夹具必须真正走分块域');

  const checks = await stack.checkObjectIntegrity([
    { path: 'config/small.json', expected: hashBytes(small) },
    { path: 'attachments/big.bin', expected: hashBytes(big) },
  ]);
  assert.deepEqual(checks, [
    { path: 'config/small.json', expected: hashBytes(small), verdict: 'ok' },
    { path: 'attachments/big.bin', expected: hashBytes(big), verdict: 'ok' },
  ]);

  const bad = await stack.checkObjectIntegrity([
    { path: 'config/small.json', expected: hashBytes(PAYLOAD(120, 6)) },
    { path: 'attachments/missing.bin', expected: hashBytes(big) },
  ]);
  assert.deepEqual(
    bad.map((entry) => [entry.path, entry.verdict]),
    [
      ['config/small.json', 'mismatch'],
      ['attachments/missing.bin', 'missing'],
    ],
  );

  const noReadBase = memoryProvider('mem:no-read');
  const noRead = {
    ...noReadBase,
    capabilities: Object.freeze(new Set<ProviderCapability>(['list', 'write', 'delete'])),
  };
  const noReadStack = composeProviderStack(noRead, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
  });
  const unsupported = await noReadStack.checkObjectIntegrity([
    { path: 'config/small.json', expected: hashBytes(small) },
  ]);
  assert.deepEqual(unsupported, [
    { path: 'config/small.json', expected: hashBytes(small), verdict: 'unsupported' },
  ]);
});

test('BUG-14：无加密无分块时保持通道语义（hash 本来就是明文摘要，不剥掉）', async () => {
  const inner = memoryProvider();
  const stack = composeProviderStack(inner);
  assert.equal(stack.encrypted, false);
  assert.equal(stack.chunked, false);

  const body = new TextEncoder().encode('{"bare":true}');
  await stack.provider.write('config/b.json', body);

  const listed = await stack.provider.listDetailed('');
  if (listed.kind !== 'ok') assert.fail(`unexpected list outcome: ${listed.kind}`);
  assert.equal(listed.objects[0]!.hash, hashBytes(body), '无包装通道的 hash 就是明文摘要');
});

test('BUG-14：无加密但分块时，大对象 hash 仍是明文域', async () => {
  const inner = memoryProvider();
  const stack = composeProviderStack(inner, { chunking: { chunkSizeBytes: 512 } });
  assert.equal(stack.encrypted, false);
  assert.equal(stack.chunked, true);

  const big = PAYLOAD(1500, 3);
  const written = (await stack.provider.write('attachments/big.bin', big)) as DomainHashRef;
  assert.equal(written.hash, hashBytes(big));
  assert.deepEqual(await stack.provider.read({ key: 'attachments/big.bin' }), big);
  assert.equal(await stack.logicalHashOf({ key: 'attachments/big.bin' }), hashBytes(big));
});

test('BUG-14：身份判不了的对象（密文解不开）列表照给、hash 留空、索取身份时显式抛', async () => {
  const inner = memoryProvider();
  const cipher = createPasswordSnapshotCipher('stack-broken', 'webdav:default');
  const stack = composeProviderStack(inner, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 1024 },
  });

  const good = new TextEncoder().encode('{"ok":true}');
  await stack.provider.write('config/good.json', good);

  const broken = new TextEncoder().encode(
    JSON.stringify({
      format: 'dcm-sync-sealed',
      formatVersion: 1,
      keyId: 'CHANNEL_PASSWORD',
      keyVersion: 1,
      nonce: 'AAAAAAAAAAAAAAAA',
      ciphertext: 'AAAAAAAAAAAAAAAAAAAAAA==',
      aad: 'dcm-sync-sealed|v=1|path=config/broken.json',
    }),
  );
  inner.store.set('config/broken.json', broken);

  const listed = await stack.provider.listDetailed('');
  if (listed.kind !== 'ok') assert.fail(`unexpected list outcome: ${listed.kind}`);
  assert.equal(listed.objects.length, 2, '坏对象仍要出现在清单里（不能被静默吞掉）');
  assert.ok(listed.objects.every((o) => o.hash === undefined), '列表一律不编造身份哈希');

  await assert.rejects(
    () => stack.logicalHashOf({ key: 'config/broken.json' }),
    (err: unknown) => err instanceof Error,
    '解不开时必须显式失败，不得返回一个假哈希',
  );
});

test('BUG-14：非法 chunkSizeBytes 直接拒绝（不静默退化成分块关闭）', () => {
  const inner = memoryProvider();
  assert.throws(
    () => composeProviderStack(inner, { chunking: { chunkSizeBytes: 0 } }),
    (err: unknown) => err instanceof SyncTransportError && err.code === 'chunk-size-invalid',
  );
});

test('ADR-010：无钩子 provider 经 stack 不暴露写后验证；有钩子时 deferred 透传、pinned 视图回到逻辑明文域', async () => {
  const noHook = composeProviderStack(memoryProvider(), { chunking: true });
  assert.equal(
    (noHook.provider as unknown as { openWritePostVerify?: unknown }).openWritePostVerify,
    undefined,
    '内层不支持钩子时 stack 不得伪造该能力',
  );

  type HookView =
    | { readonly kind: 'pinned'; readonly read: (ref: RemoteObjectRef) => Promise<Uint8Array> }
    | { readonly kind: 'deferred'; readonly detail: string };
  let mode: 'deferred' | 'pinned' = 'deferred';
  let hookCalls = 0;
  const inner = Object.assign(memoryProvider('mem:hook'), {
    async openWritePostVerify(): Promise<HookView> {
      hookCalls += 1;
      if (mode === 'deferred') return { kind: 'deferred', detail: 'staged-in-batch' };
      return {
        kind: 'pinned',
        read: async (ref: RemoteObjectRef): Promise<Uint8Array> => await inner.read(ref),
      };
    },
    async openWritePreVerify(): Promise<HookView> {
      return {
        kind: 'pinned',
        read: async (ref: RemoteObjectRef): Promise<Uint8Array> => await inner.read(ref),
      };
    },
  });
  const cipher = createPasswordSnapshotCipher('stack-hook', 'webdav:default');
  const stack = composeProviderStack(inner, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 64 },
  });
  const verifier = stack.provider as unknown as { openWritePostVerify?: () => Promise<HookView> };
  assert.equal(typeof verifier.openWritePostVerify, 'function');

  const deferred = await verifier.openWritePostVerify!();
  assert.deepEqual(deferred, { kind: 'deferred', detail: 'staged-in-batch' }, '批写 deferred 必须原样透传');
  assert.equal(hookCalls, 1);

  const body = PAYLOAD(300, 9);
  await stack.provider.write('config/big.bin', body);
  mode = 'pinned';
  const view = await verifier.openWritePostVerify!();
  assert.equal(view.kind, 'pinned');
  if (view.kind === 'pinned') {
    assert.deepEqual(
      await view.read({ key: 'config/big.bin' }),
      body,
      'pinned 视图必须以同一加密/分块参数回到逻辑明文域，而非原始密文/指针字节',
    );
  }
  assert.equal(hookCalls, 2);

  const pre = await (
    stack.provider as unknown as { openWritePreVerify?: () => Promise<HookView> }
  ).openWritePreVerify?.();
  assert.equal(pre?.kind, 'pinned', 'stack 必须转发写前复核钩子');
  if (pre?.kind === 'pinned') {
    assert.deepEqual(
      await pre.read({ key: 'config/big.bin' }),
      body,
      '写前 pinned 视图同样回到逻辑明文域',
    );
  }
});

test('B-12(a)：无钩子 provider 不暴露固定 pin 树视图；有钩子时转发显式 pin 并按同参数重建逻辑明文域', async () => {
  const noHook = composeProviderStack(memoryProvider(), { chunking: true });
  assert.equal(
    (noHook.provider as unknown as { openRemoteCommitTreeView?: unknown }).openRemoteCommitTreeView,
    undefined,
    '内层不支持固定 pin 树视图时 stack 不得伪造该能力',
  );

  const inner = memoryProvider('mem:tree');
  let capturedPin: unknown;
  const innerView = {
    kind: 'pinned' as const,
    pin: { kind: 'git-commit' as const, oid: 'fake-pin' },
    listDetailed: async (prefix = ''): Promise<ObjectListOutcome> => {
      const objects = [...inner.store.entries()]
        .map(([key, buf]) => ({ key, size: buf.byteLength }))
        .filter((o) => prefix === '' || o.key.startsWith(prefix));
      return { kind: 'ok', objects };
    },
    list: async (prefix = ''): Promise<RemoteObjectRef[]> => {
      const outcome = await innerView.listDetailed(prefix);
      if (outcome.kind === 'ok') return outcome.objects;
      throw new Error('unexpected list outcome');
    },
    read: async (ref: RemoteObjectRef | string): Promise<Uint8Array> =>
      await inner.read(typeof ref === 'string' ? { key: ref } : ref),
  };
  Object.assign(inner, {
    async openRemoteCommitTreeView(pin?: unknown): Promise<typeof innerView> {
      capturedPin = pin;
      return innerView;
    },
  });

  const cipher = createPasswordSnapshotCipher('stack-tree', 'webdav:default');
  const stack = composeProviderStack(inner, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: { chunkSizeBytes: 64 },
  });
  const hook = stack.provider as unknown as {
    openRemoteCommitTreeView?: (pin?: { kind: 'git-commit'; oid: string }) => Promise<{
      readonly kind: string;
      readonly pin: unknown;
      list(prefix?: string): Promise<RemoteObjectRef[]>;
      read(ref: RemoteObjectRef | string): Promise<Uint8Array>;
    }>;
  };
  assert.equal(typeof hook.openRemoteCommitTreeView, 'function');

  const body = PAYLOAD(300, 5);
  await stack.provider.write('config/big.bin', body);
  const pin = { kind: 'git-commit' as const, oid: 'explicit-pin' };
  const view = await hook.openRemoteCommitTreeView!(pin);
  assert.equal(view.kind, 'pinned');
  assert.deepEqual(view.pin, { kind: 'git-commit', oid: 'fake-pin' });
  assert.deepEqual(capturedPin, pin, 'stack 必须把显式 pin 原样转发给内层');
  const listed = await view.list();
  assert.deepEqual(listed.map((o) => o.key), ['config/big.bin'], 'chunks/* 必须被分块层过滤，只留逻辑对象键');
  assert.deepEqual(await view.read('config/big.bin'), body, '固定 pin 视图读取必须回到逻辑明文域');
  assert.deepEqual(await view.read({ key: 'config/big.bin' }), body);
});
