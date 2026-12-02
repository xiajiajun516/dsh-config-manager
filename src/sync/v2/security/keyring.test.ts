/**
 * 密钥环测试（WS-D）。
 *
 * 守的判据：
 * - keyVersion 轮换后旧数据仍可读、新写入用新 key；
 * - 缺材料/重复登记/非 active 写入一律显式失败；
 * - 可持久化状态只含描述符，任何密钥材料都不出现在 JSON 里；
 * - 槽位命名满足 DSH credentials 的 ref 形状（`/^[A-Z_][A-Z0-9_]*$/`）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SealedBlob } from '../contracts.ts';
import { isSealedBlobError } from './errors.ts';
import {
  DEFAULT_KEY_ID,
  Keyring,
  decodeKeyMaterial,
  encodeKeyMaterialForStorage,
  generateKeyMaterial,
  keySlotRef,
  normalizeKeyId,
} from './keyring.ts';
import type { KeyDescriptor, KeyMaterialSource } from './keyring.ts';
import { AES_KEY_BYTES, openWithKey } from './sealed-blob.ts';

/** 内存槽位：`ref → 原始值`。 */
class MemSource implements KeyMaterialSource {
  readonly slots = new Map<string, string>();

  async resolveKey(ref: string): Promise<string | undefined> {
    return this.slots.get(ref);
  }
}

/** 断言抛出的密封错误 code。 */
function rejectsCode(promise: Promise<unknown>, code: string): Promise<void> {
  return assert.rejects(promise, (err: unknown) => {
    assert.ok(isSealedBlobError(err), `期望 SealedBlobError，实际：${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

/** 固定材料（测试专用，不是真实密钥）。 */
function materialOf(seed: number): Uint8Array {
  return new Uint8Array(AES_KEY_BYTES).fill(seed);
}

/** 把一份材料写进内存槽位。 */
function putSlot(source: MemSource, keyId: string, version: number, seed: number): void {
  source.slots.set(keySlotRef(keyId, version), encodeKeyMaterialForStorage(materialOf(seed)));
}

test('加载 → seal → open：往返通过，blob 记录 keyId/version', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0x21);
  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);

  const plaintext = new TextEncoder().encode('hello sealed');
  const blob = await ring.seal(DEFAULT_KEY_ID, plaintext, 'config/app.json');
  assert.equal(blob.keyId, DEFAULT_KEY_ID);
  assert.equal(blob.keyVersion, 1);
  assert.deepEqual(await ring.open(blob), plaintext);
});

test('轮换：新写入用新 key，旧密文仍可读（保留旧版本）', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0x31);
  putSlot(source, DEFAULT_KEY_ID, 2, 0x32);

  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);
  const oldBlob = await ring.seal(DEFAULT_KEY_ID, new TextEncoder().encode('v1 data'), 'a.json');

  await ring.rotate({ keyId: DEFAULT_KEY_ID, keyVersion: 2 });
  assert.deepEqual(ring.activeKey, { keyId: DEFAULT_KEY_ID, keyVersion: 2 });

  const newBlob = await ring.seal(DEFAULT_KEY_ID, new TextEncoder().encode('v2 data'), 'b.json');
  assert.equal(newBlob.keyVersion, 2);

  // 旧数据可读、新数据可读。
  assert.deepEqual(await ring.open(oldBlob), new TextEncoder().encode('v1 data'));
  assert.deepEqual(await ring.open(newBlob), new TextEncoder().encode('v2 data'));
  assert.deepEqual(
    ring.listKeys().map((k) => k.keyVersion),
    [1, 2],
    '轮换不得删除旧版本',
  );
});

test('只加载新版本时，旧密文显式失败（unknown-key，不静默换钥）', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0x41);
  putSlot(source, DEFAULT_KEY_ID, 2, 0x42);

  const first = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);
  const oldBlob = await first.seal(DEFAULT_KEY_ID, new TextEncoder().encode('old'), 'a.json');

  const second = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 2 }]);
  await rejectsCode(second.open(oldBlob), 'unknown-key');
});

test('可持久化状态只含描述符：JSON 里不出现任何密钥材料字节', async () => {
  const source = new MemSource();
  const material = materialOf(0x51);
  source.slots.set(keySlotRef(DEFAULT_KEY_ID, 1), encodeKeyMaterialForStorage(material));
  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);

  const state = ring.stateForPersistence();
  const json = JSON.stringify(state);
  assert.deepEqual(state, {
    active: { keyId: DEFAULT_KEY_ID, keyVersion: 1 },
    keys: [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }],
  });
  assert.ok(!json.includes(Buffer.from(material).toString('hex')), 'JSON 不得包含材料 hex');
  assert.ok(!json.includes(Buffer.from(material).toString('base64')), 'JSON 不得包含材料 base64');
  assert.ok(!json.includes('material'), 'JSON 不得出现 material 字段');
});

test('seal 指定非 active keyId：unknown-key（审计日志与真实密钥不得错位）', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0x61);
  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);
  await rejectsCode(ring.seal('OTHER', new Uint8Array(1)), 'unknown-key');
});

test('空密钥环 / active 缺失 / 重复登记 / 槽位缺失：各自显式失败', async () => {
  const empty = new MemSource();
  await rejectsCode(Keyring.create(empty, []), 'no-active-key');

  const missing = new MemSource();
  await rejectsCode(Keyring.create(missing, [{ keyId: DEFAULT_KEY_ID, keyVersion: 9 }]), 'unknown-key');

  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0x71);
  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);
  await rejectsCode(ring.rotate({ keyId: DEFAULT_KEY_ID, keyVersion: 1 }), 'key-duplicate');

  const wrongActive = new MemSource();
  putSlot(wrongActive, DEFAULT_KEY_ID, 1, 0x72);
  await rejectsCode(
    Keyring.create(wrongActive, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }], {
      active: { keyId: DEFAULT_KEY_ID, keyVersion: 2 },
    }),
    'unknown-key',
  );
});

test('rotate 可显式给材料（不依赖槽位），并校验长度', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0x81);
  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);

  await ring.rotate({ keyId: DEFAULT_KEY_ID, keyVersion: 2, material: materialOf(0x82) });
  const blob = await ring.seal(DEFAULT_KEY_ID, new Uint8Array([1, 2, 3]));
  assert.equal(blob.keyVersion, 2);
  assert.deepEqual(openWithKey(materialOf(0x82), blob), new Uint8Array([1, 2, 3]));

  await rejectsCode(ring.rotate({ keyId: DEFAULT_KEY_ID, keyVersion: 3, material: new Uint8Array(3) }), 'key-invalid');
});

test('槽位命名与 keyId 归一：满足 credentials ref 形状', () => {
  assert.match(keySlotRef('default', 1), /^[A-Z_][A-Z0-9_]*$/);
  assert.equal(keySlotRef('k-1', 2), 'DSH_CONFIG_MANAGER_SYNC_KEY_K_1_V2');
  assert.equal(normalizeKeyId('  my key  '), 'MY_KEY');
  assert.throws(() => normalizeKeyId('***'), (err: unknown) => isSealedBlobError(err) && err.code === 'key-invalid');
  assert.throws(() => keySlotRef(DEFAULT_KEY_ID, 0), (err: unknown) => isSealedBlobError(err) && err.code === 'key-invalid');
});

test('材料编码：hex / hex: / base64: 三种写法等价，非法长度拒绝', () => {
  const material = materialOf(0x91);
  const hex = Buffer.from(material).toString('hex');

  assert.deepEqual(decodeKeyMaterial(hex), material);
  assert.deepEqual(decodeKeyMaterial(`hex:${hex}`), material);
  assert.deepEqual(decodeKeyMaterial(`base64:${Buffer.from(material).toString('base64')}`), material);

  assert.throws(
    () => decodeKeyMaterial('abcd'),
    (err: unknown) => isSealedBlobError(err) && err.code === 'key-invalid',
  );
  assert.throws(
    () => decodeKeyMaterial('zzzz'),
    (err: unknown) => isSealedBlobError(err) && err.code === 'key-invalid',
  );
});

test('generateKeyMaterial：32B 且每次不同；encode 后仍是秘密（不参与比较）', () => {
  const a = generateKeyMaterial();
  const b = generateKeyMaterial();
  assert.equal(a.byteLength, AES_KEY_BYTES);
  assert.notDeepEqual(a, b);
  assert.equal(encodeKeyMaterialForStorage(a).length, AES_KEY_BYTES * 2);
});

test('Keyring.openForObject：路径换位被 aad-mismatch 拒绝', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0xa1);
  const ring = await Keyring.create(source, [{ keyId: DEFAULT_KEY_ID, keyVersion: 1 }]);
  const blob: SealedBlob = await ring.seal(DEFAULT_KEY_ID, new TextEncoder().encode('x'), 'a.json');

  assert.deepEqual(await ring.openForObject(blob, 'a.json'), new TextEncoder().encode('x'));
  await rejectsCode(ring.openForObject(blob, 'b.json'), 'aad-mismatch');
});

test('descriptor 列表决定 active：缺省取最后一条', async () => {
  const source = new MemSource();
  putSlot(source, DEFAULT_KEY_ID, 1, 0xb1);
  putSlot(source, DEFAULT_KEY_ID, 2, 0xb2);
  const descriptors: KeyDescriptor[] = [
    { keyId: DEFAULT_KEY_ID, keyVersion: 1 },
    { keyId: DEFAULT_KEY_ID, keyVersion: 2 },
  ];
  const ring = await Keyring.create(source, descriptors);
  assert.deepEqual(ring.activeKey, { keyId: DEFAULT_KEY_ID, keyVersion: 2 });
});
