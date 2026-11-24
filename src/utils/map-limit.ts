/**
 * 有界并发 `map`（零依赖，保序）。
 *
 * 为什么需要它：文件类分区的收集是**几千到几万次 I/O** 的循环。串行 `await` 在 Windows 上
 * 实测 20k 次 `stat` 要 2.36 s，并发 24 只要 0.84 s（本机实测，见 `extras.test.ts` 的
 * 「并发桩不死锁」用例与提交说明）—— 而 UI 的「选择要导出的内容」每次打开都会跑一遍预览。
 * 全量 `Promise.all` 不行：几万个句柄会撞 `EMFILE`，而且内存与磁盘队列都会失控。
 *
 * 语义边界（调用方必须自己保证）：
 * - **保序**：返回值顺序与 `items` 一致，即使内部乱序完成；
 * - **全成功**：任何一项 `fn` 抛错 ⇒ 整个 promise 拒绝（不做部分成功，调用方据此判失败）；
 * - **`limit` 夹到 `[1, items.length]`**：空数组直接返回 `[]`，不启动任何 worker。
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const total = items.length;
  if (total === 0) return [];
  const workers = Math.max(1, Math.min(Math.trunc(limit) || 1, total));
  const out = new Array<R>(total);
  let next = 0;
  const run = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= total) return;
      out[index] = await fn(items[index] as T, index);
    }
  };
  await Promise.all(Array.from({ length: workers }, run));
  return out;
}
