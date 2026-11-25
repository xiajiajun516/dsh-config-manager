/**
 * 会话日志导出重打包：首帧逐字节原样，其余帧按 4 MiB 明文块重编码（zstd L9 + checksum）。
 *
 * 为什么要做：DSH 的会话日志是**拼接的多帧 zstd 容器**（首帧 = header 行，后续帧 = 每条事件
 * 一个小帧，帧边界刻意不合并）。逐事件小帧的压缩率很差，导出包里会话日志往往占大头。
 * 但整份重编码会连首帧一起搬走 —— DSH 读日志时断言首帧必须是一份合法的单行 header
 * （`assertZstdHeaderFrame`），首帧必须逐字节不动，所以这里只合并首帧之后的数据帧。
 *
 * 全部判定按字节做：切块只允许落在 `0x0A` 之后，不得经过 UTF-8 字符串（日志正文可以是任意
 * 字节序列，CRLF 与非 UTF-8 片段都要原样保留）。
 *
 * 分层纪律：本模块是纯函数（零 IO、零 DSH 依赖），只由宿主适配器在**导出侧**调用；任何无法
 * 自证的形态一律整文件原样搬运并给出 `reason`（导出不中断，导入结果不变）。13 条降级原因见
 * `REPACK_REASONS`。
 *
 * 编码必须走异步 API：导出链上有几十上百 MB 的日志，同步编码会卡住宿主事件循环。
 */
import { Buffer } from 'node:buffer';
import { createHash, type Hash } from 'node:crypto';
import { promisify } from 'node:util';
import * as zlib from 'node:zlib';

import { ZSTD_MAGIC, decodeZstdFrame, scanZstdFrames, zstdAvailable, type ZstdFrameRange } from './zstd-frame.ts';

/** 数据块目标明文体积（与 DSH 的落盘块同量级；过大则标题窗口装不下，过小则压缩率变差）。 */
export const REPACK_BLOCK_BYTES = 4 * 1024 * 1024;

/** zstd 压缩级别（DSH 自身用 3；导出是离线一次性动作，取 9 换体积）。 */
export const REPACK_LEVEL = 9;

/**
 * 单文件输入闸门：达到这个体积就不重打包（解帧 + 重编码的峰值成本太高）。
 *
 * 512 MiB（原 64 MiB）：整包上限抬到 2 GiB 后，单个大会话日志压缩态动辄上百 MB，
 * 旧值会让这些日志**几乎全部**走「原样搬运」—— 包体积没省下来，用户以为开了压缩。
 * 注意这是**单文件**闸门，不是整包闸门；越限仍然原样搬运（不丢数据），见 `kept('too-large')`。
 */
export const REPACK_MAX_INPUT_BYTES = 512 * 1024 * 1024;

/**
 * 单文件累计明文闸门（流式累计，跨文件不共享计数器：一个超大日志不连坐其他日志）。
 *
 * 512 MiB（原 256 MiB）：与输入闸门同值 —— 输入 512 MiB 的 zstd 日志解开后本来就可能超过 256 MiB，
 * 两者不同值会让「输入放行、明文拒绝」变成一个必然踩中的半开闸门。越限同样原样搬运。
 */
export const REPACK_MAX_PLAINTEXT_BYTES = 512 * 1024 * 1024;

/**
 * DSH 读会话标题时只读日志前缀 1 MiB（`src/core/session-title.ts` 的 `SESSION_TITLE_SCAN_BYTES`）。
 * 这里就地复制该常量，避免 utils 反向依赖 core；两者一致性由 `zstd-repack.test.ts` 钉住。
 */
export const SESSION_TITLE_WINDOW_BYTES = 1024 * 1024;

/** 标题窗口内必须装下的上限：1 MiB 减去 64 KiB 余量（首个数据块 + 首帧都可能压不动）。 */
export const TITLE_WINDOW_LIMIT_BYTES = SESSION_TITLE_WINDOW_BYTES - 64 * 1024;

/** 首块超窗口时最多回推重编几次（每次首块帧数减半）。 */
export const TITLE_WINDOW_ADJUST_LIMIT = 4;

/** 换行字节（切块唯一允许的边界）。 */
const LINE_FEED = 0x0a;

/**
 * 整文件原样搬运的原因（命中即降级，导出不中断）。
 *
 * 顺序即检查顺序：越前面的判定越便宜、越基础。
 */
export type RepackReason =
  | 'not-zstd'
  | 'no-zstd'
  | 'no-frames'
  | 'torn-tail'
  | 'header-not-single-line'
  | 'header-only'
  | 'decode-failed'
  | 'too-large'
  | 'title-window'
  | 'plaintext-too-large'
  | 'frame-not-on-record-boundary'
  | 'no-gain'
  | 'roundtrip-mismatch';

/** 13 条降级原因的完整清单（导出侧计数与测试点齐用，顺序 = 检查顺序）。 */
export const REPACK_REASONS: readonly RepackReason[] = [
  'not-zstd',
  'no-zstd',
  'no-frames',
  'torn-tail',
  'header-not-single-line',
  'header-only',
  'decode-failed',
  'too-large',
  'title-window',
  'plaintext-too-large',
  'frame-not-on-record-boundary',
  'no-gain',
  'roundtrip-mismatch',
];

/** 「压不动」：本来就没有收益或本来就没什么可压（报告里与真降级分开计数）。 */
export const REPACK_NO_GAIN_REASONS: readonly RepackReason[] = ['no-gain', 'header-only'];

/** 该原因属于「压不动」还是「降级原样保留」。 */
export function isNoGainReason(reason: RepackReason): boolean {
  return REPACK_NO_GAIN_REASONS.includes(reason);
}

/**
 * zstd 编解码入口（可注入）。
 *
 * 注入只为一件事：让 `no-zstd`/`too-large`/`plaintext-too-large`/`no-gain`/`roundtrip-mismatch`
 * 能在测试里确定性构造，而不是去改模块常量或依赖运行时环境。
 */
/** 解码上限：交给解码器的 maxOutputLength，超限时 node:zlib 抛 ERR_BUFFER_TOO_LARGE。 */
export interface ZstdDecodeOptions {
  /** 单帧允许解出的最大字节数（解压预算必须在解压**之前**生效，见 ADV-3）。 */
  maxOutputLength?: number;
}

export interface ZstdCodec {
  compress(data: Uint8Array): Promise<Uint8Array>;
  decompress(frame: Uint8Array, options?: ZstdDecodeOptions): Uint8Array;
  available(): boolean;
}

export interface RepackDeps {
  /** 缺省用 node:zlib（异步 compress + 同步单帧 decompress）。 */
  zstd?: ZstdCodec;
  /** 测试注入用：覆盖 `REPACK_MAX_INPUT_BYTES`（生产不传 ⇒ 用常量）。 */
  maxInputBytes?: number;
  /** 测试注入用：覆盖 `REPACK_MAX_PLAINTEXT_BYTES`（生产不传 ⇒ 用常量）。 */
  maxPlaintextBytes?: number;
}

/** 一次重打包的计量（全部是原始整数；`null` 语义一律不出现）。 */
export interface RepackStats {
  /** 输入字节 */
  bytesBefore: number;
  /** 产出字节（= `data.length`；降级时等于输入） */
  bytesAfter: number;
  /** 数据帧明文总字节（不含首帧） */
  plaintextBytes: number;
  /** 产出总帧数（含首帧；降级为整文件搬运时为 0） */
  frames: number;
  /** 数据块帧数 */
  dataFrames: number;
  /** 首帧字节（逐字节搬运，长度不变） */
  headerFrameBytes: number;
  /** 首个数据块编码后字节（标题窗口判据的一半） */
  firstBlockEncodedBytes: number;
}

export interface RepackResult extends RepackStats {
  /** 成功 = 重打包字节；降级 = 输入原样（同一份 Buffer，不复制） */
  data: Buffer;
  /** 缺省 = 真的改写了；有值 = 整文件原样搬运的原因 */
  reason?: RepackReason;
}

const zstdCompressAsync =
  typeof zlib.zstdCompress === 'function' ? promisify(zlib.zstdCompress) : undefined;

/** 导出链固定的编码参数：L9 + checksum（与 DSH 自身的 L3 区分开，帧尾校验位保留）。 */
const ZSTD_OPTIONS: zlib.ZstdOptions = {
  params: {
    [zlib.constants.ZSTD_c_compressionLevel]: REPACK_LEVEL,
    [zlib.constants.ZSTD_c_checksumFlag]: 1,
  },
};

/** 把任意 Uint8Array 视图转成 Buffer（视图，不复制）。 */
function toBuffer(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * 读帧头里的 Frame_Content_Size（RFC 8878 §3.1.1.1.4）；读不出就返回 undefined。
 *
 * 用途只有一个：在解码**之前**判上界。流式帧可以不带 FCS，所以 undefined 不等于空帧。
 */
function readFrameContentSize(frame: Uint8Array): number | undefined {
  const view = toBuffer(frame);
  if (view.length < 5) return undefined;
  const descriptor = view.readUInt8(4);
  if ((descriptor & 0x08) !== 0) return undefined; // reserved bit 置位 = 非法帧，交给解码器报错
  const sizeFlag = descriptor >> 6;
  const singleSegment = (descriptor & 0x20) !== 0;
  const dictFlag = descriptor & 0x03;
  let offset = 5;
  if (!singleSegment) offset += 1; // Window_Descriptor
  offset += dictFlag === 3 ? 4 : dictFlag; // Dictionary_ID（3 ⇒ 4 字节）
  const sizeBytes = sizeFlag === 0 ? (singleSegment ? 1 : 0) : sizeFlag === 1 ? 2 : sizeFlag === 2 ? 4 : 8;
  if (sizeBytes === 0 || view.length < offset + sizeBytes) return undefined;
  if (sizeBytes === 1) return view.readUInt8(offset);
  if (sizeBytes === 2) return view.readUInt16LE(offset) + 256;
  if (sizeBytes === 4) return view.readUInt32LE(offset);
  const big = view.readBigUInt64LE(offset);
  return big > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(big);
}

/** 解码器在 maxOutputLength 上溢时抛的错（node:zlib：ERR_BUFFER_TOO_LARGE）。 */
function isBufferTooLarge(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE';
}

const defaultZstdCodec: ZstdCodec = {
  async compress(data: Uint8Array): Promise<Uint8Array> {
    if (zstdCompressAsync === undefined) {
      throw new Error('zstd compression is unavailable on this Node.js runtime');
    }
    return await zstdCompressAsync(toBuffer(data), ZSTD_OPTIONS);
  },
  decompress(frame: Uint8Array, options?: ZstdDecodeOptions): Uint8Array {
    const limit = options?.maxOutputLength;
    if (limit !== undefined && typeof zlib.zstdDecompressSync === 'function') {
      // 带上限时直接用 zlib：maxOutputLength 在分配**之前**生效，炸弹解不出整帧
      return zlib.zstdDecompressSync(toBuffer(frame), { maxOutputLength: limit });
    }
    return decodeZstdFrame(frame);
  },
  available(): boolean {
    return zstdAvailable();
  },
};

/** 一个数据块 = 若干连续数据帧的明文拼起来，再整体编码成一帧。 */
async function encodeBlock(codec: ZstdCodec, frames: readonly Buffer[]): Promise<Buffer> {
  const only = frames.length === 1 ? frames[0] : undefined;
  const plain = only === undefined ? Buffer.concat(frames) : only;
  return toBuffer(await codec.compress(plain));
}

/** 输出侧 round-trip：把产出的每一帧解出来，按顺序喂进 sha256。 */
function hashDecoded(out: Buffer, codec: ZstdCodec): string | undefined {
  let ranges: ZstdFrameRange[];
  try {
    const scan = scanZstdFrames(out);
    if (scan.tornStart !== undefined || scan.frames.length === 0) return undefined;
    ranges = scan.frames;
  } catch {
    return undefined;
  }
  const hash = createHash('sha256');
  try {
    for (const range of ranges) {
      hash.update(toBuffer(codec.decompress(out.subarray(range.start, range.end))));
    }
  } catch {
    return undefined;
  }
  return hash.digest('hex');
}

/** 首帧明文必须是「单行 + 换行结尾」（`\r\n` 允许，只按 `0x0A` 判）。 */
function isSingleHeaderLine(plain: Buffer): boolean {
  if (plain.length === 0) return false;
  if (plain[plain.length - 1] !== LINE_FEED) return false;
  return plain.indexOf(LINE_FEED) === plain.length - 1;
}

/**
 * 原始文件「前 1 MiB 字节里能解出多少明文」（只算完整落在窗口内的帧）。
 *
 * 这是 D9⑤d 的基准：重打包后窗口内的明文不得比它少。解帧失败返回 `undefined`（调用方降级）；
 * 前缀本身就把单文件明文预算吃穿（解压炸弹）返回 `'budget'` —— 这种形状该按
 * `plaintext-too-large` 记账，而不是被 ⑤d 顺手报成 `title-window`（后者会掩盖真实原因）。
 */
function plaintextPrefixBytes(
  ranges: readonly ZstdFrameRange[],
  codec: ZstdCodec,
  decode: (range: ZstdFrameRange, maxOutputLength?: number) => Buffer,
  budget: number,
): number | 'budget' | undefined {
  let total = 0;
  for (const range of ranges) {
    if (range.end > SESSION_TITLE_WINDOW_BYTES) break;
    let plain: Buffer;
    try {
      plain = decode(range, Math.max(1, budget - total));
    } catch (error) {
      return isBufferTooLarge(error) ? 'budget' : undefined;
    }
    total += plain.length;
    if (total > budget) return 'budget';
  }
  return total;
}

/**
 * 重打包一份会话日志。
 *
 * 成功：首帧逐字节原样 + 其余帧按 4 MiB 明文块重编码，且输出严格更小、解帧拼接与输入逐字节
 * 相等；其余一切情况整文件原样搬运并给出 `reason`。
 */
export async function repackSessionLogZstd(
  bytes: Uint8Array,
  deps: RepackDeps = {},
): Promise<RepackResult> {
  const input = toBuffer(bytes);
  const codec = deps.zstd ?? defaultZstdCodec;
  // 限额可注入（仅测试用）：生产一律走 512 MiB 常量，注入只为让边界用例零大缓冲。
  const maxInput = deps.maxInputBytes ?? REPACK_MAX_INPUT_BYTES;
  const maxPlaintext = deps.maxPlaintextBytes ?? REPACK_MAX_PLAINTEXT_BYTES;

  const kept = (reason: RepackReason, plaintextBytes: number = 0): RepackResult => ({
    data: input,
    reason,
    bytesBefore: input.length,
    bytesAfter: input.length,
    plaintextBytes,
    frames: 0,
    dataFrames: 0,
    headerFrameBytes: 0,
    firstBlockEncodedBytes: 0,
  });

  if (!codec.available()) return kept('no-zstd');
  if (input.length === 0) return kept('no-frames');
  if (input.length < 4 || input.readUInt32LE(0) !== ZSTD_MAGIC) return kept('not-zstd');
  if (input.length >= maxInput) return kept('too-large');

  let scan: ReturnType<typeof scanZstdFrames>;
  try {
    scan = scanZstdFrames(input);
  } catch {
    return kept('decode-failed');
  }
  if (scan.tornStart !== undefined) return kept('torn-tail');
  const ranges = scan.frames;
  if (ranges.length === 0) return kept('no-frames');

  const headerRange = ranges[0];
  if (headerRange === undefined) return kept('no-frames');
  const headerFrame = input.subarray(headerRange.start, headerRange.end);
  const headerFrameBytes = headerFrame.length;
  if (headerFrameBytes >= TITLE_WINDOW_LIMIT_BYTES) return kept('title-window');

  const decodeRange = (range: ZstdFrameRange, maxOutputLength?: number): Buffer => {
    const frame = input.subarray(range.start, range.end);
    const plain = maxOutputLength === undefined ? codec.decompress(frame) : codec.decompress(frame, { maxOutputLength });
    return toBuffer(plain);
  };

  // 首帧也按预算封顶：4 GiB 的谎报 FCS 同样要先挡住再解。注意这里判的是**明文预算**
  // （不是标题窗口）—— 窗口比的是编码后字节，明文大小说明不了它装不装得进窗口。
  const headerClaim = readFrameContentSize(headerFrame);
  if (headerClaim !== undefined && headerClaim > maxPlaintext) return kept('plaintext-too-large');
  let headerPlain: Buffer;
  try {
    headerPlain = decodeRange(headerRange, maxPlaintext);
  } catch (error) {
    return kept(isBufferTooLarge(error) ? 'plaintext-too-large' : 'decode-failed');
  }
  if (!isSingleHeaderLine(headerPlain)) return kept('header-not-single-line');
  if (ranges.length === 1) return kept('header-only');

  // 输入明文的整体指纹：首帧 + 全部数据帧按序喂进去，用于输出侧 round-trip 比对（O(1) 内存）
  const inHash: Hash = createHash('sha256').update(headerPlain);
  const pending: Buffer[] = [];
  const blocks: Buffer[] = [];
  let nextFrame = 1;
  let plaintextBytes = 0;
  let failure: RepackReason | undefined;

  /** 取下一条数据帧明文：先取回推队列，再解下一帧并一次性记账。 */
  const pull = (): Buffer | undefined => {
    const queued = pending.shift();
    if (queued !== undefined) return queued;
    if (nextFrame >= ranges.length) return undefined;
    const range = ranges[nextFrame];
    nextFrame += 1;
    if (range === undefined) return undefined;
    // 解压预算必须在解压**之前**钉住：先按帧头 FCS 判上界，再把剩余额度交给解码器的
    // maxOutputLength。否则「输入 100 KB、单帧声称 3.75 GiB」的炸弹会先把整帧解进内存，
    // 之后才被判超预算（ADV-3：实测 100 s / 3.75 GiB）。
    const remaining = maxPlaintext - plaintextBytes;
    const claimed = readFrameContentSize(input.subarray(range.start, range.end));
    if (claimed !== undefined && claimed > remaining) {
      blocks.length = 0;
      pending.length = 0;
      failure = 'plaintext-too-large';
      return undefined;
    }
    let plain: Buffer;
    try {
      plain = decodeRange(range, Math.max(1, remaining));
    } catch (error) {
      blocks.length = 0;
      pending.length = 0;
      failure = isBufferTooLarge(error) ? 'plaintext-too-large' : 'decode-failed';
      return undefined;
    }
    if (plain.length > remaining) {
      // 注入解码器可以无视 maxOutputLength：这里再兜一层，语义仍是「明文超预算」
      blocks.length = 0;
      pending.length = 0;
      failure = 'plaintext-too-large';
      return undefined;
    }
    if (plain.length === 0 || plain[plain.length - 1] !== LINE_FEED) {
      failure = 'frame-not-on-record-boundary';
      return undefined;
    }
    plaintextBytes += plain.length;
    if (plaintextBytes > maxPlaintext) {
      // 单文件明文预算耗尽：释放已占用的块，整文件降级（跨文件不共享计数器）
      blocks.length = 0;
      pending.length = 0;
      failure = 'plaintext-too-large';
      return undefined;
    }
    inHash.update(plain);
    return plain;
  };

  /** 装一个目标 4 MiB 的块（输入耗尽时可能更小）；已置 failure 则返回 undefined。 */
  const fill = (): Buffer[] | undefined => {
    const frames: Buffer[] = [];
    let size = 0;
    while (size < REPACK_BLOCK_BYTES) {
      const plain = pull();
      if (plain === undefined) break;
      frames.push(plain);
      size += plain.length;
    }
    return failure === undefined ? frames : undefined;
  };

  const candidate = fill();
  if (candidate === undefined) return kept(failure ?? 'decode-failed', plaintextBytes);

  const first = candidate;
  let firstBlockEncodedBytes = 0;
  if (first.length > 0) {
    let encoded: Buffer;
    try {
      encoded = await encodeBlock(codec, first);
    } catch {
      return kept('decode-failed', plaintextBytes);
    }
    let adjusted = 0;
    // D9：首块 + 首帧装不进 DSH 的标题窗口时，把首块末尾帧按原序回推出块、首块帧数减半重编
    while (headerFrameBytes + encoded.length > TITLE_WINDOW_LIMIT_BYTES) {
      if (first.length <= 1 || adjusted >= TITLE_WINDOW_ADJUST_LIMIT) {
        return kept('title-window', plaintextBytes);
      }
      const dropped = first.splice(Math.ceil(first.length / 2));
      pending.unshift(...dropped);
      try {
        encoded = await encodeBlock(codec, first);
      } catch {
        return kept('decode-failed', plaintextBytes);
      }
      adjusted += 1;
    }
    firstBlockEncodedBytes = encoded.length;
    // D9⑤d：减半不能把「可读前缀」缩水 —— 重打包后窗口内能读到的明文，必须不少于原始文件
    // 前 1 MiB 里能解出的明文（否则标题/开头几回合的事件会掉出窗口）。不满足就整文件降级。
    const windowPlainBytes = headerPlain.length + first.reduce((sum, frame) => sum + frame.length, 0);
    const prefixPlainBytes = plaintextPrefixBytes(ranges, codec, decodeRange, maxPlaintext);
    if (prefixPlainBytes === undefined) return kept('decode-failed', plaintextBytes);
    if (prefixPlainBytes === 'budget') return kept('plaintext-too-large', plaintextBytes);
    if (windowPlainBytes < prefixPlainBytes) return kept('title-window', plaintextBytes);
    blocks.push(encoded);
  }

  for (;;) {
    const frames = fill();
    if (frames === undefined) return kept(failure ?? 'decode-failed', plaintextBytes);
    if (frames.length === 0) break;
    let encoded: Buffer;
    try {
      encoded = await encodeBlock(codec, frames);
    } catch {
      return kept('decode-failed', plaintextBytes);
    }
    blocks.push(encoded);
  }

  const stats: RepackStats = {
    bytesBefore: input.length,
    bytesAfter: input.length,
    plaintextBytes,
    frames: 1 + blocks.length,
    dataFrames: blocks.length,
    headerFrameBytes,
    firstBlockEncodedBytes,
  };

  const out = Buffer.concat([headerFrame, ...blocks]);
  // 没有收益（含恰好相等）就不换包：省掉一次全量解码
  if (out.length >= input.length) return { data: input, reason: 'no-gain', ...stats };

  const produced = hashDecoded(out, codec);
  const expected = inHash.digest('hex');
  if (produced === undefined || produced !== expected) {
    return { data: input, reason: 'roundtrip-mismatch', ...stats };
  }

  return { ...stats, bytesAfter: out.length, data: out };
}
