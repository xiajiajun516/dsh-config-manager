/**
 * CLI 层的两个无状态小工具。
 *
 * 为什么单独一个文件：`src/cli/index.ts` 顶在体量棘轮上限（`tests/file-size-ratchet.test.ts`
 * 的 1478 行），而棘轮的纪律是「先下沉，不许上调」。这两个函数不承载任何命令语义
 * （一个判存在、一个造随机后缀），下沉后 index 只剩命令注册与分派。
 */
import fsp from 'node:fs/promises';

/**
 * 路径是否存在。
 *
 * 任何 `stat` 失败都按「不存在」处理 —— 调用方只在「要不要改名避免覆盖」这类
 * **非结论性**判断上用它（结论性的「读不出来」必须另行如实上报，见各命令自己的错误分支）。
 */
export async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.stat(p);
    return true;
  } catch {
    return false;
  }
}

/** 4 字节随机十六进制后缀（与宿主导出命名风格一致；动态 import 让 CLI 冷启动不拉 crypto） */
export async function randomHex4(): Promise<string> {
  const { randomBytes } = await import('node:crypto');
  return randomBytes(4).toString('hex');
}
