/**
 * 会话日志的**流式**解码与规范行迭代（2026-11，P1）。
 *
 * 为什么需要它：单条目 2 GiB 的会话日志包，旧路径在比对阶段同时驻留三份大对象 ——
 * 整份明文（`decodeLogText` 拼成一个 string，2 GiB 压缩 ≈ 7 GiB 明文）、它的行数组
 * （`canonicalEventLines` 再产出一份 7 GiB 的新字符串），本机侧再来一遍。峰值 10.5 GiB
 * 主要就来自这两份「物化的文本」。这里改成逐帧解码、增量切行、逐行 canonical 后**只保留
 * 当前一行**，于是内存占用与日志总长无关。
 *
 * 语义等价是硬约束：对任意输入，`iterateCanonicalLines(bytes)` 产出的序列必须与
 * `canonicalEventLines(decodeLogText(bytes)!)` 逐元素相同（`session-stream.test.ts` 用
 * 固定用例 + 随机序列钉住）。两条容易踩的细节：
 *  1. `decodeLogText` 是**逐帧解码再用 '\n' 拼接**，所以帧与帧之间等于插入了一个换行；
 *     这里同样在每帧之前产出 '\n'（首帧除外），否则「帧尾无换行」的日志会少切一行。
 *  2. 切行规则是 `/\r?\n/`（单独的 `\r` 不是分隔符，`\r\n` 里的 `\r` 属于分隔符）。
 *
 * 解不出的判定也与旧实现一致：非 zstd 明文照读；zstd 但缺能力、帧扫描失败、帧数为 0、
 * 任一帧解压失败 ⇒ 抛 {@link SessionLogDecodeError}（调用方按「读不出」处理，绝不猜）。
 */
import fs from 'node:fs/promises';
import { ZSTD_MAGIC, decodeZstdFrame, scanZstdFrames, zstdAvailable } from '../utils/zstd-frame.ts';
import { canonicalEventLine } from './session-compare.ts';
import { AttachmentIdScanner } from '../utils/attachment-refs.ts';

/** 明文分块解码的大小：1 MiB 只影响吞吐，不影响峰值（任何时刻只有一块 + 一行）。 */
const TEXT_CHUNK_BYTES = 1024 * 1024;

/** 日志解不出（容器损坏 / 缺 zstd 能力 / 帧撕裂）。调用方必须按「读不出」处理。 */
export class SessionLogDecodeError extends Error {
  constructor() {
    super('session log is not decodable');
    this.name = 'SessionLogDecodeError';
  }
}

/** 与 `sessions.ts` 的 `decodeLogText` 同一判据：只认 zstd 魔数，其余当明文。 */
function isZstdLog(bytes: Uint8Array): boolean {
  return bytes.length >= 4
    && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd
    && ZSTD_MAGIC === 0xfd2fb528;
}

/**
 * 分块解码 UTF-8。`stream: true` 让跨块的多字节字符不会被拆成两个替换字符 ——
 * 与一次性 `Buffer.toString('utf8')` 结果一致（随机等价测试里带非法字节的用例覆盖这一点）。
 */
function* decodeUtf8Chunked(bytes: Uint8Array): Generator<string> {
  const decoder = new TextDecoder('utf-8');
  for (let offset = 0; offset < bytes.length; offset += TEXT_CHUNK_BYTES) {
    const end = Math.min(bytes.length, offset + TEXT_CHUNK_BYTES);
    const text = decoder.decode(bytes.subarray(offset, end), { stream: end < bytes.length });
    if (text !== '') yield text;
  }
}

/** 日志字节 → 文本片段（帧边界处产出 '\n'，与 `decodeLogText` 的 join 等价）。 */
export function* iterateLogText(bytes: Uint8Array): Generator<string> {
  if (!isZstdLog(bytes)) {
    yield* decodeUtf8Chunked(bytes);
    return;
  }
  if (!zstdAvailable()) throw new SessionLogDecodeError();
  let frames: { start: number; end: number }[];
  try {
    frames = scanZstdFrames(bytes).frames;
  } catch {
    throw new SessionLogDecodeError();
  }
  if (frames.length === 0) throw new SessionLogDecodeError();
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]!;
    let text: string;
    try {
      text = decodeZstdFrame(bytes.subarray(frame.start, frame.end)).toString('utf8');
    } catch {
      throw new SessionLogDecodeError();
    }
    // 首帧之前不插换行；其余帧前插一个，复刻 `parts.join('\n')`
    if (index > 0) yield '\n';
    if (text !== '') yield text;
  }
}

/**
 * 文本片段 → 规范事件行（空行丢弃，与 `canonicalEventLines` 同一过滤口径）。
 *
 * 半行留在 `carry` 里等下一块；结束时把残行也产出（末行无换行是最常见的真实形态）。
 */
export class CanonicalLineSplitter {
  private carry = '';

  /** 喂一块文本，返回这一块**完整**切出来的规范行（空行丢弃）。 */
  push(piece: string): string[] {
    const out: string[] = [];
    if (piece === '') return out;
    this.carry += piece;
    let start = 0;
    for (let index = 0; index < this.carry.length; index += 1) {
      if (this.carry.charCodeAt(index) !== 10) continue;
      // `/\r?\n/`：紧邻的左 CR 属于分隔符（但没有左 CR 时不多吃字符）
      const end = index > start && this.carry.charCodeAt(index - 1) === 13 ? index - 1 : index;
      const canonical = canonicalEventLine(this.carry.slice(start, end));
      if (canonical !== '') out.push(canonical);
      start = index + 1;
      index = start - 1;
    }
    if (start > 0) this.carry = this.carry.slice(start);
    return out;
  }

  /** 收尾：残行也产出（末行无换行是最常见的真实形态）；空串返回 null。 */
  flush(): string | null {
    const tail = canonicalEventLine(this.carry);
    this.carry = '';
    return tail === '' ? null : tail;
  }
}

export function* canonicalLinesFromPieces(pieces: Iterable<string>): Generator<string> {
  const splitter = new CanonicalLineSplitter();
  for (const piece of pieces) {
    yield* splitter.push(piece);
  }
  const tail = splitter.flush();
  if (tail !== null) yield tail;
}

/**
 * 一遍拿到「事件条数 + 附件引用」（P1：比对与附件统计共用同一次解码）。
 *
 * 旧实现为了同一份日志做了两件事：`extractAttachmentIds(text)` 与 `canonicalEventLines(text)`，
 * 而 `text` 本身就是 7 GiB 的物化明文。这里只保留当前半行与 1 KiB 的扫描窗口。
 */
export function scanLog(bytes: Uint8Array): { events: number; attachmentIds: Set<string> } {
  const splitter = new CanonicalLineSplitter();
  const scanner = new AttachmentIdScanner();
  let events = 0;
  for (const piece of iterateLogText(bytes)) {
    scanner.push(piece);
    events += splitter.push(piece).length;
  }
  if (splitter.flush() !== null) events += 1;
  return { events, attachmentIds: scanner.result() };
}

/** 日志字节 → 规范事件行（流式；内存与日志长度无关）。 */
export function* iterateCanonicalLines(bytes: Uint8Array): Generator<string> {
  yield* canonicalLinesFromPieces(iterateLogText(bytes));
}

/**
 * 日志字节 → 被引用的 attachmentId（流式；与 `extractAttachmentIds(decodeLogText(...))` 等价）。
 *
 * 与规范行迭代共用同一次解码：比对与附件引用统计不再各解一遍（旧实现是两遍全量解压）。
 * 解不出的判定与 {@link iterateCanonicalLines} 相同（抛 {@link SessionLogDecodeError}）。
 */
export function iterateAttachmentIds(bytes: Uint8Array): Set<string> {
  const scanner = new AttachmentIdScanner();
  for (const piece of iterateLogText(bytes)) scanner.push(piece);
  return scanner.result();
}

/**
 * 只数事件行、不产数组（`verdict: 'new' | 'unreadable'` 这些分支需要总数）。
 *
 * 解不出时同样抛 {@link SessionLogDecodeError}，由调用方决定「读不出」的处置；
 * 抛之前已数过的行数不会被用到（调用方在 catch 里整条日志作废）。
 */
export function countCanonicalLines(bytes: Uint8Array): number {
  let count = 0;
  for (const _line of iterateCanonicalLines(bytes)) count += 1;
  return count;
}

/* ---------------- P3：文件版本（内存与日志长度、单帧大小都无关） ---------------- */

/** 文件读取块：4 MiB 只影响吞吐；峰值上限 = 最大单帧（zstd 必须整帧解码）。 */
export const FILE_CHUNK_BYTES = 4 * 1024 * 1024;

/** 读文件头部若干字节（只用来判 zstd 魔数；读不到按空处理）。 */
async function readHead(filePath: string): Promise<Uint8Array> {
  const handle = await fs.open(filePath, 'r');
  try {
    const head = Buffer.alloc(4);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead);
  } finally {
    await handle.close().catch(() => {});
  }
}

/** 明文日志：分块解码 UTF-8（`stream: true` 保证跨块多字节字符不被拆坏）。 */
async function* decodeFileText(filePath: string): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8');
  const handle = await fs.open(filePath, 'r');
  try {
    for (;;) {
      const chunk = Buffer.allocUnsafe(TEXT_CHUNK_BYTES);
      const { bytesRead } = await handle.read(chunk, 0, TEXT_CHUNK_BYTES, null);
      if (bytesRead === 0) {
        const tail = decoder.decode();
        if (tail !== '') yield tail;
        return;
      }
      const text = decoder.decode(chunk.subarray(0, bytesRead), { stream: true });
      if (text !== '') yield text;
    }
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * 顺序产出**完整帧**的字节（不整包入内存；`carry` 只保留当前未完成帧）。
 *
 * 语义与字节版一致：末尾撕裂帧**忽略**（`iterateLogText` 也只解完整帧），
 * 魔数/保留位/块类型非法 ⇒ {@link SessionLogDecodeError}。
 */
async function* frameBuffersFromFile(filePath: string): AsyncGenerator<Buffer> {
  const handle = await fs.open(filePath, 'r');
  try {
    let carry = Buffer.alloc(0);
    for (;;) {
      const chunk = Buffer.allocUnsafe(FILE_CHUNK_BYTES);
      const { bytesRead } = await handle.read(chunk, 0, FILE_CHUNK_BYTES, null);
      if (bytesRead > 0) {
        carry = carry.length === 0
          ? chunk.subarray(0, bytesRead)
          : Buffer.concat([carry, chunk.subarray(0, bytesRead)]);
      }
      let scan: { frames: { start: number; end: number }[]; tornStart?: number };
      try {
        scan = scanZstdFrames(carry);
      } catch {
        throw new SessionLogDecodeError();
      }
      for (const frame of scan.frames) yield carry.subarray(frame.start, frame.end);
      if (bytesRead === 0) return;
      carry = carry.subarray(scan.tornStart ?? carry.length);
    }
  } finally {
    await handle.close().catch(() => {});
  }
}

/** 日志**文件** → 文本片段（与 {@link iterateLogText} 逐字符等价，内存只留当前帧）。 */
export async function* iterateLogTextFromFile(filePath: string): AsyncGenerator<string> {
  const head = await readHead(filePath);
  if (!isZstdLog(head)) {
    yield* decodeFileText(filePath);
    return;
  }
  if (!zstdAvailable()) throw new SessionLogDecodeError();
  let index = 0;
  for await (const frame of frameBuffersFromFile(filePath)) {
    let text: string;
    try {
      text = decodeZstdFrame(frame).toString('utf8');
    } catch {
      throw new SessionLogDecodeError();
    }
    // 首帧之前不插换行；其余帧前插一个，复刻 `parts.join('\n')`
    if (index > 0) yield '\n';
    if (text !== '') yield text;
    index += 1;
  }
  if (index === 0) throw new SessionLogDecodeError();
}

/** 日志文件 → 规范事件行（流式异步；与 {@link iterateCanonicalLines} 等价）。 */
export async function* iterateCanonicalLinesFromFile(filePath: string): AsyncGenerator<string> {
  const splitter = new CanonicalLineSplitter();
  for await (const piece of iterateLogTextFromFile(filePath)) {
    yield* splitter.push(piece);
  }
  const tail = splitter.flush();
  if (tail !== null) yield tail;
}

/** 文件版 {@link scanLog}：一遍拿事件条数 + 附件引用（不物化明文与行数组）。 */
export async function scanLogFromFile(
  filePath: string,
): Promise<{ events: number; attachmentIds: Set<string> }> {
  const splitter = new CanonicalLineSplitter();
  const scanner = new AttachmentIdScanner();
  let events = 0;
  for await (const piece of iterateLogTextFromFile(filePath)) {
    scanner.push(piece);
    events += splitter.push(piece).length;
  }
  if (splitter.flush() !== null) events += 1;
  return { events, attachmentIds: scanner.result() };
}

/** 文件版 {@link countCanonicalLines}（`verdict: new` 分支只要总数）。 */
export async function countCanonicalLinesFromFile(filePath: string): Promise<number> {
  let count = 0;
  for await (const _line of iterateCanonicalLinesFromFile(filePath)) count += 1;
  return count;
}
