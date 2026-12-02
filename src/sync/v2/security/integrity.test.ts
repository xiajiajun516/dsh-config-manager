/**
 * 完整性复核测试（WS-D，brief 第 4 条 / R-02）。
 *
 * 守的判据：
 * - 四态映射：`ok` / `mismatch`（含可解释成因）/ `missing`；`unsupported` 不在此层伪造；
 * - 「双校验」真的两道都跑：hash 不符时不浪费解密；hash 相符但 GCM 拒绝时**必须**报
 *   `auth-failed`，绝不静默降级成 ok；
 * - hash 与解密任一失败都不得返回 ok；非密封层异常（IO / 实现 bug）必须原样抛出，不得折成
 *   `mismatch` 假装状态。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SealedBlob, SnapshotCipher } from '../contracts.ts';
import { isSealedBlobError } from './errors.ts';
import { assertSealedIntegrity, verifySealedIntegrity } from './integrity.ts';
import { AES_KEY_BYTES, contentHashOfCiphertext, openWithKey, sealWithKey } from './sealed-blob.ts';

const KEY = new Uint8Array(AES_KEY_BYTES).fill(0x2c);
const DESC = { keyId: 'TEST', keyVersion: 1 };
const PLAINTEXT = new TextEncoder().encode('integrity payload');

/** 真实解密器（记录调用次数，用于证明 hash 不符时短路）。 */
function countingCipher(): { cipher: Pick<SnapshotCipher, 'open'>; calls: () => number } {
  let count = 0;
  return {
    cipher: {
      open: async (blob: SealedBlob): Promise<Uint8Array> => {
        count += 1;
        return openWithKey(KEY, blob);
      },
    },
    calls: () => count,
  };
}

test('blob 为 null / undefined：verdict = missing（对象确实不存在）', async () => {
  const { cipher } = countingCipher();
  const expected = 'sha256:00';
  assert.deepEqual(await verifySealedIntegrity(cipher, null, expected), { verdict: 'missing' });
  assert.deepEqual(await verifySealedIntegrity(cipher, undefined, expected), { verdict: 'missing' });
});

test('hash 与解密都通过：verdict = ok，且解密确实被执行', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const { cipher, calls } = countingCipher();
  const result = await verifySealedIntegrity(cipher, blob, contentHashOfCiphertext(blob), 'a.json');
  assert.deepEqual(result, { verdict: 'ok' });
  assert.equal(calls(), 1);
});

test('hash 不符：mismatch/hash-mismatch，且不进入解密（第一道就拦住）', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const { cipher, calls } = countingCipher();
  const result = await verifySealedIntegrity(cipher, blob, 'sha256:deadbeef');
  assert.deepEqual(result, { verdict: 'mismatch', reason: 'hash-mismatch' });
  assert.equal(calls(), 0);
});

test('hash 相符但密文被篡改：mismatch/auth-failed（第二道校验不可省）', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const bytes = Buffer.from(blob.ciphertext, 'base64');
  bytes[0] = (bytes[0] ?? 0) ^ 0xff;
  const tampered: SealedBlob = { ...blob, ciphertext: bytes.toString('base64') };

  const { cipher } = countingCipher();
  const result = await verifySealedIntegrity(cipher, tampered, contentHashOfCiphertext(tampered));
  assert.deepEqual(result, { verdict: 'mismatch', reason: 'auth-failed' });
});

test('缺密钥：mismatch/unknown-key（不把「解不开」当成 ok 或 missing）', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const cipher: Pick<SnapshotCipher, 'open'> = {
    open: async (): Promise<Uint8Array> => {
      const { SealedBlobError } = await import('./errors.ts');
      throw new SealedBlobError('unknown-key', '测试替身：密钥缺失');
    },
  };
  const result = await verifySealedIntegrity(cipher, blob, contentHashOfCiphertext(blob));
  assert.deepEqual(result, { verdict: 'mismatch', reason: 'unknown-key' });
});

test('objectPath 核对：AAD 缺失→malformed，路径不符→aad-mismatch，相符→ok', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const { cipher } = countingCipher();
  const hash = contentHashOfCiphertext(blob);

  const noAad: SealedBlob = { ...blob, aad: undefined };
  assert.deepEqual(await verifySealedIntegrity(cipher, noAad, hash, 'a.json'), {
    verdict: 'mismatch',
    reason: 'malformed',
  });
  assert.deepEqual(await verifySealedIntegrity(cipher, blob, hash, 'b.json'), {
    verdict: 'mismatch',
    reason: 'aad-mismatch',
  });
  assert.deepEqual(await verifySealedIntegrity(cipher, blob, hash, 'a.json'), { verdict: 'ok' });
});

test('formatVersion 不受支持：mismatch/unsupported-format（不静默按 v1 解）', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const wrong: SealedBlob = { ...blob, formatVersion: 2 as 1 };
  const { cipher } = countingCipher();
  const result = await verifySealedIntegrity(cipher, wrong, contentHashOfCiphertext(wrong));
  assert.deepEqual(result, { verdict: 'mismatch', reason: 'unsupported-format' });
});

test('封装形状非法（ciphertext 非 base64）：mismatch/malformed', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const broken: SealedBlob = { ...blob, ciphertext: '不是-base64' };
  const { cipher } = countingCipher();
  const result = await verifySealedIntegrity(cipher, broken, 'sha256:00');
  assert.deepEqual(result, { verdict: 'mismatch', reason: 'malformed' });
});

test('非密封层异常原样抛出（不得折成 mismatch 假装状态）', async () => {
  const blob = sealWithKey(KEY, DESC, PLAINTEXT, 'a.json');
  const cipher: Pick<SnapshotCipher, 'open'> = {
    open: async (): Promise<Uint8Array> => {
      throw new Error('磁盘 IO 失败');
    },
  };
  await assert.rejects(
    verifySealedIntegrity(cipher, blob, contentHashOfCiphertext(blob)),
    (err: unknown) => err instanceof Error && err.message === '磁盘 IO 失败',
  );
});

test('assertSealedIntegrity：ok 放行，非 ok 一律显式抛（missing 用 missing-blob）', () => {
  assert.doesNotThrow(() => assertSealedIntegrity({ verdict: 'ok' }));

  assert.throws(
    () => assertSealedIntegrity({ verdict: 'missing' }),
    (err: unknown) => isSealedBlobError(err) && err.code === 'missing-blob',
  );
  assert.throws(
    () => assertSealedIntegrity({ verdict: 'mismatch', reason: 'hash-mismatch' }),
    (err: unknown) => isSealedBlobError(err) && err.code === 'hash-mismatch',
  );
  assert.throws(
    () => assertSealedIntegrity({ verdict: 'mismatch', reason: 'auth-failed' }),
    (err: unknown) => isSealedBlobError(err) && err.code === 'auth-failed',
  );
  assert.throws(
    () => assertSealedIntegrity({ verdict: 'mismatch' }),
    (err: unknown) => isSealedBlobError(err) && err.code === 'malformed',
    'mismatch 缺 reason 时不得被当作 ok',
  );
});
