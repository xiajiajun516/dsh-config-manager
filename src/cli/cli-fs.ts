/**
 * CLI 层的两个无状态小工具。
 *
 * 为什么单独一个文件：`src/cli/index.ts` 顶在体量棘轮上限（`tests/file-size-ratchet.test.ts`
 * 的 1478 行），而棘轮的纪律是「先下沉，不许上调」。这两个函数不承载任何命令语义
 * （一个判存在、一个造随机后缀），下沉后 index 只剩命令注册与分派。
 */
export { pathExists } from '../utils/atomic-write.ts';

/** 4 字节随机十六进制后缀（与宿主导出命名风格一致；动态 import 让 CLI 冷启动不拉 crypto） */
export async function randomHex4(): Promise<string> {
  const { randomBytes } = await import('node:crypto');
  return randomBytes(4).toString('hex');
}
