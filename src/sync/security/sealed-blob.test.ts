/**
 * 密封对象测试（WS-D）。
 *
 * 守的是判据，不是实现细节：
 * - 加解密往返（含空明文）；
 * - 每条 blob 的 12B nonce 唯一，且注入重复 nonce 时**显式失败**（非概率兜底）；
 * - R-02：同一明文、不同 nonce ⇒ 密文不同 ⇒ 密文 hash 不同 ⇒ 视为变更；
 * - 篡改密文 / nonce / AAD 必须抛 `auth-failed`，不返回半截明文；
 * - AAD 含 formatVersion 与 objectPath：版本字段被改、路径被换位都必须失败。
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { SealedBlob } from '../contracts.ts';
import { isSealedBlobError } from './errors.ts';
import {
  AES_KEY_BYTES,
  GCM_NONCE_BYTES,
  NonceLedger,
  assertKeyMaterial,
  buildSealedAad,
  contentHashOfCiphertext,
  openSealedForObject,
  openWithKey,
  parseSealedAad,
  sealWithKey,
} from './sealed-blob.ts';

/** 固定 32B 测试密钥（不是任何真实密钥）。 */
const KEY = new Uint8Array(AES_KEY_BYTES).fill(0x5a);
const DESC = { keyId: 'TEST', keyVersion: 1 };
const PLAINTEXT = new TextEncoder().encode('同步内容 · secret payload');

/** 断言抛出的密封错误 code。 */
function throwsCode(fn: () => unknown, code: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(isSealedBlobError(err), `期望 SealedBlobError，实际：${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

/** 改 base64 载荷里的一个字节。 */
function flipByte(base64: string, index: number): string {
  const bytes = Buffer.from(base64, 'base64');
  const at = index < 0 ? bytes.byteLength + index : index;
  bytes[at] = (bytes[at] ?? 0) ^ 0xff;
  return bytes.toString('base64');
}

test('seal/open 往返：任意二进制与空明文都逐字节还原', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  assert.deepEqual(openWithKey(KEY, blob), PLAINTEXT);
  assert.deepEqual(openWithKey(KEY, sealWithKey(KEY, DESC, new Uint8Array(0))), new Uint8Array(0));

  const allBytes = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) allBytes[i] = i;
  assert.deepEqual(openWithKey(KEY, sealWithKey(KEY, DESC, allBytes, 'a/b.bin')), allBytes);
});

test('每条 blob 的 nonce 是 12B 随机值，连续 seal 全部唯一', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 64; i += 1) {
    const blob = sealWithKey(KEY, DESC, PLAINTEXT);
    const nonce = Buffer.from(blob.nonce, 'base64');
    assert.equal(nonce.byteLength, GCM_NONCE_BYTES);
    seen.add(blob.nonce);
  }
  assert.equal(seen.size, 64, '64 次 seal 的 nonce 必须互不相同');
});

test('注入重复 nonce：第二个 blob 显式抛 nonce-reuse（不是静默复用）', () => {
  const fixed = new Uint8Array(GCM_NONCE_BYTES).fill(0x11);
  const ledger = new NonceLedger(16);
  const nonceFactory = (): Uint8Array => new Uint8Array(fixed);

  sealWithKey(KEY, DESC, PLAINTEXT, undefined, { nonceFactory, ledger });
  throwsCode(
    () => sealWithKey(KEY, DESC, PLAINTEXT, undefined, { nonceFactory, ledger }),
    'nonce-reuse',
  );
});

test('R-02：同一明文不同 nonce ⇒ 密文不同 ⇒ 密文 hash 不同（视为变更）', () => {
  const first = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  const second = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');

  assert.notEqual(first.nonce, second.nonce, 'nonce 必须不同');
  assert.notEqual(first.ciphertext, second.ciphertext, '密文必须不同');
  assert.notEqual(
    contentHashOfCiphertext(first),
    contentHashOfCiphertext(second),
    'R-02：密文 hash 不同 ⇒ 协调层必须把它视为变更（这是设计选择）',
  );

  // 设计选择的另一半：两份「不同身份」的密文解出同一明文。
  assert.deepEqual(openWithKey(KEY, first), PLAINTEXT);
  assert.deepEqual(openWithKey(KEY, second), PLAINTEXT);
});

test('密文被改一个字节：open 抛 auth-failed，不返回半截明文', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  const tampered: SealedBlob = { ...blob, ciphertext: flipByte(blob.ciphertext, 0) };
  throwsCode(() => openWithKey(KEY, tampered), 'auth-failed');
});

test('nonce 被改：open 抛 auth-failed', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  const tampered: SealedBlob = { ...blob, nonce: flipByte(blob.nonce, 0) };
  throwsCode(() => openWithKey(KEY, tampered), 'auth-failed');
});

test('AAD（objectPath）被改：open 抛 auth-failed，AAD 真的参与认证', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  const tampered: SealedBlob = { ...blob, aad: buildSealedAad('config/other.json') };
  throwsCode(() => openWithKey(KEY, tampered), 'auth-failed');
});

test('AAD 前缀/formatVersion 被改：按 malformed / unsupported-format 显式拒绝', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  throwsCode(() => openWithKey(KEY, { ...blob, aad: 'plain-aad' }), 'malformed');
  throwsCode(() => openWithKey(KEY, { ...blob, aad: undefined }), 'malformed');
  throwsCode(() => openWithKey(KEY, { ...blob, formatVersion: 2 as 1 }), 'unsupported-format');
  throwsCode(() => openWithKey(KEY, { ...blob, format: 'other' as 'dcm-sync-sealed' }), 'unsupported-format');
});

test('nonce / ciphertext 形状不合法：malformed 而非宽容解码', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  throwsCode(() => openWithKey(KEY, { ...blob, nonce: 'not-base64!!' }), 'malformed');
  throwsCode(() => openWithKey(KEY, { ...blob, nonce: Buffer.alloc(11).toString('base64') }), 'malformed');
  throwsCode(() => openWithKey(KEY, { ...blob, ciphertext: 'AAAA' }), 'malformed');
  throwsCode(() => openWithKey(KEY, { ...blob, ciphertext: '' }), 'malformed');
});

test('密文 hash 只由密文字节决定（R-02 字面口径）', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  const sameCiphertext: SealedBlob = { ...blob, nonce: Buffer.alloc(GCM_NONCE_BYTES, 1).toString('base64') };
  assert.equal(
    contentHashOfCiphertext(blob),
    contentHashOfCiphertext(sameCiphertext),
    '只换 nonce 而密文字节不变时，R-02 的 hash 不变（nonce 篡改由 GCM 检出）',
  );
  // 与手工 sha256 对位：hash 输入就是 base64 解码后的字节。
  const manual = `sha256:${crypto
    .createHash('sha256')
    .update(Buffer.from(blob.ciphertext, 'base64'))
    .digest('hex')}`;
  assert.equal(contentHashOfCiphertext(blob), manual);
});

test('AAD 规范串：前缀含 format 与 formatVersion，路径原样保留', () => {
  const aad = buildSealedAad('config/中文 path|with-pipe.json');
  assert.ok(aad.startsWith('dcm-sync-sealed|v=1|path='));
  assert.deepEqual(parseSealedAad(aad), { objectPath: 'config/中文 path|with-pipe.json' });
  assert.equal(parseSealedAad('x'), null);
  assert.deepEqual(parseSealedAad(buildSealedAad()), { objectPath: '' });
});

test('openSealedForObject：路径一致才解密，换位攻击抛 aad-mismatch', () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'config/app.json');
  assert.deepEqual(openSealedForObject(KEY, blob, 'config/app.json'), PLAINTEXT);
  throwsCode(() => openSealedForObject(KEY, blob, 'config/other.json'), 'aad-mismatch');
});

test('同一明文绑定不同 objectPath：密文不同（AAD 进入 GCM）', () => {
  const a = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const b = sealWithKey(KEY, DESC, PLAINTEXT, 'b.json');
  assert.notEqual(a.ciphertext, b.ciphertext);
});

test('密钥长度非法：key-invalid，且错误消息不含密钥内容', () => {
  throwsCode(() => assertKeyMaterial(new Uint8Array(31)), 'key-invalid');
  const wrong = new Uint8Array(31).fill(0x33);
  try {
    sealWithKey(wrong, DESC, PLAINTEXT);
    assert.fail('应当抛出');
  } catch (err) {
    assert.ok(isSealedBlobError(err));
    assert.equal(err.code, 'key-invalid');
    assert.ok(!err.message.includes('33333333'), '错误消息不得包含密钥字节');
  }
});
