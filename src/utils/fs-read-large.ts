/**
 * 整文件读取的**大文件**实现：`open` + 按位置 `read` 分块，不受 `fs.readFile` 的 2 GiB 守卫限制。
 *
 * 为什么需要：`fs.readFile` 对 >2 GiB 的文件直接抛 `ERR_FS_FILE_TOO_LARGE`
 * （实测 2 147 484 672 B → 「File size … is greater than 2 GiB」），而整包上限已经是 2 GiB ——
 * 一个 2 GiB payload 的包**必然**超过 2 GiB，于是导出能写、导入读不回（写宽读窄，t36 明令禁止）。
 *
 * 语义与 `fs.readFile` 对齐：返回从文件开头到 EOF 的全部字节。
 *  - 读期间文件变短：按实际读到的长度裁剪（不保留尾部未初始化内存）；
 *  - 读期间文件变长：继续读到 EOF（不丢尾巴）；
 *  - stat 拿不到稳定 size 的情形由上述两条覆盖，不需要调用方重试。
 *
 * 内存：一次 `Buffer.allocUnsafe(size)`（与 readFile 同量级），不做「分块数组 + concat」的双份驻留；
 * 只有「文件在读期间变大」这条罕见路径才会额外拼接。
 */
import fs from 'node:fs/promises';

/** 单次 `read` 的块大小（64 MiB：够小以摊平系统调用，够大以避免 2 GiB 输入上的 32 次以上循环开销）。 */
export const READ_CHUNK_BYTES = 64 * 1024 * 1024;

export interface ReadFileChunkedOptions {
  /** 分块大小；缺省 `READ_CHUNK_BYTES`。测试注入小值用。 */
  chunkBytes?: number;
  /** 测试注入：stat 之后、首次读之前执行（构造「读过程中文件变大/变小」）。生产不传。 */
  afterStat?: () => Promise<void>;
}

/** 读取整个文件（分块），返回 Buffer。文件不存在/无权限时抛 Node 的原始错误。 */
export async function readFileChunked(filePath: string, opts: ReadFileChunkedOptions = {}): Promise<Buffer> {
  const step = Number.isFinite(opts.chunkBytes) && (opts.chunkBytes ?? 0) > 0
    ? Math.floor(opts.chunkBytes as number)
    : READ_CHUNK_BYTES;
  const handle = await fs.open(filePath, 'r');
  try {
    const { size } = await handle.stat();
    if (opts.afterStat !== undefined) await opts.afterStat();
    const buf = Buffer.allocUnsafe(size);
    let filled = 0;
    while (filled < size) {
      const { bytesRead } = await handle.read(buf, filled, Math.min(step, size - filled), filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled < size) return buf.subarray(0, filled);
    const extra: Buffer[] = [];
    for (;;) {
      const chunk = Buffer.allocUnsafe(step);
      const { bytesRead } = await handle.read(chunk, 0, step, filled);
      if (bytesRead === 0) break;
      extra.push(Buffer.from(chunk.subarray(0, bytesRead)));
      filled += bytesRead;
    }
    return extra.length === 0 ? buf : Buffer.concat([buf, ...extra], filled);
  } finally {
    await handle.close();
  }
}
