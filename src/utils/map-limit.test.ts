/**
 * `mapLimit` 的护栏：它是文件类分区并行收集的唯一并发原语，错一点就会把
 * 「顺序」或「失败可见性」弄丢 —— 两者都会变成静默缺陷（导出清单错位 / 错误被吞）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { mapLimit } from './map-limit.ts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('保序：完成顺序乱序，返回值仍与输入一一对应', async () => {
  const input = [30, 5, 20, 1, 10];
  const out = await mapLimit(input, 3, async (ms) => {
    await sleep(ms);
    return ms * 2;
  });
  assert.deepEqual(out, input.map((ms) => ms * 2));
});

test('有界：同时在飞的调用数不超过 limit（且确实跑到了并发）', async () => {
  let inFlight = 0;
  let peak = 0;
  await mapLimit(Array.from({ length: 40 }, (_v, i) => i), 4, async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await sleep(2);
    inFlight -= 1;
    return null;
  });
  assert.equal(peak, 4, '既不能超过 4，也不该退化成串行');
});

test('limit 夹到 [1, n]：0/NaN/负数都当 1，超过 n 就只起 n 个', async () => {
  assert.deepEqual(await mapLimit([1, 2, 3], 0, async (n) => n), [1, 2, 3]);
  assert.deepEqual(await mapLimit([1, 2, 3], Number.NaN, async (n) => n), [1, 2, 3]);
  assert.deepEqual(await mapLimit([1, 2, 3], -5, async (n) => n), [1, 2, 3]);
  assert.deepEqual(await mapLimit([1, 2, 3], 99, async (n) => n), [1, 2, 3]);
});

test('空输入不启动任何 worker', async () => {
  let calls = 0;
  assert.deepEqual(await mapLimit([], 8, async () => { calls += 1; return 0 }), []);
  assert.equal(calls, 0);
});

test('全成功语义：任一项抛错 ⇒ 整体拒绝（绝不静默跳过）', async () => {
  await assert.rejects(
    mapLimit([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error('boom');
      return n;
    }),
    /boom/,
  );
});

test('索引参数与输入下标一致（并行不乱序）', async () => {
  const out = await mapLimit(['a', 'b', 'c', 'd'], 3, async (item, index) => {
    await sleep(index % 2 === 0 ? 6 : 1);
    return `${index}:${item}`;
  });
  assert.deepEqual(out, ['0:a', '1:b', '2:c', '3:d']);
});
