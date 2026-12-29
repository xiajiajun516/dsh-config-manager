/**
 * D4：单对象大小的「有界内存」判据（v2 无流式入口，超限必须 fail-closed）。
 *
 * 为什么用「拒绝」而不是「流式」：v2 的 `SnapshotCipher.seal` 与 provider 的
 * `read`/`write` 都以完整 `Uint8Array` 为界，整块进内存是结构性的；真流式要改
 * `contracts.ts:121/123` 的全量字节签名（MAJOR）。所以 D4 的判据落成：
 * 超过 `SYNC_V2_MAX_OBJECT_BYTES` 的对象被**显式拒绝**、不 OOM、不留半截。
 *
 * 四条用例缺一不可：
 * 1. 边界（恰好 64 MiB）往返成功；
 * 2. 越界（64 MiB + 1）在加密前被拒，detail 带真实字节数；
 * 3. 拒绝是干净退出（同进程紧接 1 MiB 仍成功）；
 * 4. 反向自检：越界调用后内存增量 < 8 MiB —— 若实现先加密再判，这里会涨到 65 MiB 以上。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { SYNC_V2_MAX_OBJECT_BYTES } from '../contracts.ts';
import { assertSerializedSizeWithinLimit } from '../model/manifest.ts';
import { isSealedBlobError } from './errors.ts';
import { assertCiphertextWithinLimit, openWithKey, sealWithKey } from './sealed-blob.ts';

const KEY = new Uint8Array(32).fill(7);
const DESCRIPTOR = { keyId: 'K1', keyVersion: 1 };
const MAX = SYNC_V2_MAX_OBJECT_BYTES;
const MiB = 1024 * 1024;

/** 固定 seed 的可重复伪随机块：不用全零，避免被稀疏/短路优化绕过。 */
function fillPseudoRandom(buffer: Uint8Array, seed: number): void {
  let x = seed >>> 0;
  for (let i = 0; i < buffer.length; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    buffer[i] = x & 0xff;
  }
}

/** heap + external + arrayBuffers：Buffer 分配落在 external，只测 heapUsed 会漏掉整块拷贝。 */
function memoryBytes(): number {
  const usage = process.memoryUsage();
  return usage.heapUsed + usage.external + usage.arrayBuffers;
}

function collectGarbage(): void {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (gc !== undefined) {
    gc();
    gc();
  }
}

const sealedTooLarge = (error: unknown): boolean => isSealedBlobError(error) && error.code === 'object-too-large';

/** `--expose-gc` 才有真 GC；没有时 retained 只能读作「未被回收的分配上界」。 */
function hasGc(): boolean {
  return typeof (globalThis as { gc?: () => void }).gc === 'function';
}

test('D4 边界：恰好 64 MiB 的对象 seal/open 往返一致（记耗时与 retained）', () => {
  const input = new Uint8Array(MAX);
  fillPseudoRandom(input, 0x9e3779b9);
  collectGarbage();
  const beforeSeal = memoryBytes();

  const t0 = performance.now();
  const blob = sealWithKey(KEY, DESCRIPTOR, input, 'objects/boundary');
  const sealMs = performance.now() - t0;
  // 不 GC 先取一次：这是 seal 期间产生过的分配上界（含临时 concat/base64 副本）。
  const allocatedNoGc = memoryBytes() - beforeSeal;
  collectGarbage();
  const retainedAfterGc = memoryBytes() - beforeSeal;

  const t1 = performance.now();
  const restored = openWithKey(KEY, blob);
  const openMs = performance.now() - t1;

  assert.equal(restored.byteLength, input.byteLength, '往返后长度必须一致');
  assert.equal(Buffer.compare(Buffer.from(restored), Buffer.from(input)), 0, '往返后内容必须逐字节一致');
  // 实测记账（供 D4 报告引用，不作断言阈值：retained 与运行时/GC 时机相关）。
  console.log(
    `[D4] 64MiB seal=${sealMs.toFixed(1)}ms open=${openMs.toFixed(1)}ms ` +
      `alloc_no_gc=${(allocatedNoGc / MiB).toFixed(2)}MiB ` +
      `retained_after_gc=${hasGc() ? `${(retainedAfterGc / MiB).toFixed(2)}MiB` : 'n/a (no --expose-gc)'} ` +
      `ratio=${hasGc() ? `${(retainedAfterGc / MAX).toFixed(2)}x` : 'n/a'}`,
  );
});

test('D4 越界：64 MiB + 1 字节在 seal 入口被拒，detail 带真实字节数与上限', () => {
  const oversize = new Uint8Array(MAX + 1);
  fillPseudoRandom(oversize, 0x1234567);

  assert.throws(
    () => sealWithKey(KEY, DESCRIPTOR, oversize, 'objects/oversize'),
    (error: unknown) => {
      assert.ok(sealedTooLarge(error));
      const sealed = error as { detail: string };
      assert.equal(sealed.detail, `bytes=${MAX + 1} limit=${MAX}`, 'detail 必须给出实际字节数与上限');
      return true;
    },
    '超限对象必须在 cipher.update 之前被拒（抛错即无密文产物）',
  );
});

test('D4 不乱杀：越界拒绝后紧接一次 1 MiB 正常 seal 仍成功', () => {
  const oversize = new Uint8Array(MAX + 1);
  assert.throws(() => sealWithKey(KEY, DESCRIPTOR, oversize, 'objects/oversize'), sealedTooLarge);

  const small = new Uint8Array(MiB);
  fillPseudoRandom(small, 0xabcdef);
  const blob = sealWithKey(KEY, DESCRIPTOR, small, 'objects/small');
  const restored = openWithKey(KEY, blob);
  assert.equal(Buffer.compare(Buffer.from(restored), Buffer.from(small)), 0, '拒绝必须是无状态残留的干净退出');
});

test('D4 反向自检：上限检查发生在加密之前（65 MiB 调用后内存增量 < 8 MiB）', () => {
  // 输入先分配好再取基线，测到的才是 seal 自身的分配。
  const oversize = new Uint8Array(MAX + MiB);
  fillPseudoRandom(oversize, 0x5a5a5a5a);
  collectGarbage();
  const before = memoryBytes();

  assert.throws(() => sealWithKey(KEY, DESCRIPTOR, oversize, 'objects/oversize'), sealedTooLarge);

  // 故意不 GC：若实现先加密再判，cipher 输出 + concat 副本此时仍存活，增量会 ≥ 64 MiB。
  const delta = memoryBytes() - before;
  assert.ok(
    delta < 8 * MiB,
    `越界调用不应产生任何整块分配，实测增量 ${(delta / MiB).toFixed(2)}MiB（阈值 8MiB）`,
  );
  console.log(`[D4] 65MiB 越界调用的内存增量=${(delta / MiB).toFixed(2)}MiB`);
});

test('D4 清单上限：序列化产物超过单对象上限即拒，detail 按 UTF-8 字节计', () => {
  // 直接钉住分支：65 字节 > 64 字节的显式 limit，不必造 64 MiB 清单。
  assert.throws(
    () => assertSerializedSizeWithinLimit('x'.repeat(65), 64),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      const coded = error as { code?: unknown; detail?: unknown };
      assert.equal(coded.code, 'object-too-large');
      assert.equal(coded.detail, 'bytes=65 limit=64');
      return true;
    },
  );
  // 多字节 UTF-8：3 个汉字 = 9 字节，limit=8 必须拒（按字节而不是字符数）。
  assert.throws(
    () => assertSerializedSizeWithinLimit('中文名', 8),
    (error: unknown) => (error as { detail?: unknown }).detail === 'bytes=9 limit=8',
  );
  assertSerializedSizeWithinLimit('x'.repeat(64), 64);
});

test('D4 open 侧上限：超大密文在 base64 解码前就被拒（不分配 128 MiB）', () => {
  // 与 sealed-blob 内部同一条公式：解码后 2× 上限对应的 base64 字符数 + 4 余量。
  const b64Limit = Math.ceil((MAX * 2) / 3) * 4 + 4;
  assert.throws(
    () => assertCiphertextWithinLimit(b64Limit + 1),
    (error: unknown) => {
      assert.ok(sealedTooLarge(error));
      assert.equal(
        (error as { detail: string }).detail,
        `base64Chars=${b64Limit + 1} limit=${b64Limit}`,
        '预检必须只按字符数判定，不解码',
      );
      return true;
    },
  );
  // 解码后精确判定：字符数合规但真实字节数超 2× 上限也要拒。
  assert.throws(
    () => assertCiphertextWithinLimit(10, MAX * 2 + 1),
    (error: unknown) => (error as { detail: string }).detail === `bytes=${MAX * 2 + 1} limit=${MAX * 2}`,
  );
  assertCiphertextWithinLimit(b64Limit);
  assertCiphertextWithinLimit(10, MAX * 2);
});
