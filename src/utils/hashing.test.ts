/**
 * `sha256Hex`：分块喂入后的摘要必须与一次性喂入完全一致；
 * 2 GiB+1 的真实输入用环境变量门控（`DCM_BIG_HASH=1`），不进入常态 `npm test`。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { SHA256_CHUNK_BYTES, sha256Hex } from './hashing.ts';

test('sha256Hex：任意分块大小与一次性摘要相同', () => {
  const data = randomBytes(10_000);
  const oneShot = createHash('sha256').update(data).digest('hex');
  for (const chunkBytes of [1, 7, 4096, 9999, data.length, data.length + 1]) {
    assert.equal(sha256Hex(data, chunkBytes), oneShot, `chunkBytes=${chunkBytes}`);
  }
});

test('sha256Hex：字符串输入按 UTF-8 处理，与 Buffer 路径同值', () => {
  const text = '备份 {"version":1,"namespaces":{"a":1}}';
  assert.equal(sha256Hex(text), sha256Hex(Buffer.from(text, 'utf8')));
});

test('sha256Hex：空输入与非法分块大小（回落默认值）', () => {
  const emptyDigest = createHash('sha256').digest('hex');
  assert.equal(sha256Hex(new Uint8Array(0)), emptyDigest);
  assert.equal(sha256Hex(''), emptyDigest);
  const data = randomBytes(1024);
  assert.equal(sha256Hex(data, 0), createHash('sha256').update(data).digest('hex'));
  assert.equal(sha256Hex(data, Number.NaN), createHash('sha256').update(data).digest('hex'));
});

test('SHA256_CHUNK_BYTES = 64 MiB（块大小本身就是文档承诺）', () => {
  assert.equal(SHA256_CHUNK_BYTES, 64 * 1024 * 1024);
});

test('sha256Hex：2 GiB + 1 字节输入可算出摘要（DCM_BIG_HASH=1 门控）', { skip: process.env['DCM_BIG_HASH'] !== '1' }, () => {
  // 单次 Hash.update 的上限是 2^31−1；这个用例证明分块后该上限不再约束输入。
  const big = Buffer.alloc(2 ** 31 + 1);
  const digest = sha256Hex(big);
  assert.equal(digest.length, 64);
  // 同一输入按 1 GiB 块手工喂入，结果必须相同（证明分块不改变语义）。
  const manual = createHash('sha256');
  for (let off = 0; off < big.length; off += 1024 * 1024 * 1024) {
    manual.update(big.subarray(off, Math.min(off + 1024 * 1024 * 1024, big.length)));
  }
  assert.equal(digest, manual.digest('hex'));
});
