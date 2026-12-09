/**
 * 会话日志导出重打包单测（issue #45 重打包计划 S1）。
 *
 * 钉住的语义：13 条降级原因各一条（命中即整文件原样搬运、导出不中断）、5 种补充输入形态
 * （CRLF / 非 UTF-8 / 恰好 64 MiB / 末块恰好 4 MiB / 首帧超 4 MiB）、首帧逐字节不变、
 * 以及「重打包后解帧拼接与输入逐字节相等」这条唯一的正确性判据。
 *
 * 注入口 `deps.zstd` 只服务两件事：让 `no-zstd` 能在有 zstd 的机器上确定性构造，
 * 以及让 `no-gain`/`roundtrip-mismatch` 不必依赖真实压缩率。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

import { SESSION_TITLE_SCAN_BYTES } from '../core/session-title.ts';
import { decodeZstdFrame, encodeZstdFrame, scanZstdFrames, zstdAvailable } from './zstd-frame.ts';
import {
  REPACK_BLOCK_BYTES,
  REPACK_LEVEL,
  REPACK_MAX_INPUT_BYTES,
  REPACK_MAX_PLAINTEXT_BYTES,
  REPACK_NO_GAIN_REASONS,
  REPACK_REASONS,
  SESSION_TITLE_WINDOW_BYTES,
  TITLE_WINDOW_ADJUST_LIMIT,
  TITLE_WINDOW_LIMIT_BYTES,
  isNoGainReason,
  repackSessionLogZstd,
  type RepackReason,
  type RepackResult,
  type ZstdCodec,
} from './zstd-repack.ts';

/** 首帧明文：一行合法 header（DSH 断言首帧是单行 header，故必须带换行结尾）。 */
const HEADER_LINE = `${JSON.stringify({ type: 'session', version: 4, id: 'session-fixture', cwd: 'C:\\w' })}\n`;

/** 真编解码（与导出缺省实现同一套 API），可按需覆写单项做 hermetic 构造。 */
function codec(overrides: Partial<ZstdCodec> = {}): ZstdCodec {
  return {
    compress: async (data) => encodeZstdFrame(data),
    decompress: (frame) => decodeZstdFrame(frame),
    available: () => zstdAvailable(),
    ...overrides,
  };
}

/** 确定性伪随机字节（无外部依赖；用来造不可压缩的明文/帧体）。 */
function pseudoRandom(size: number, seed: number = 0x9e3779b9): Buffer {
  const out = Buffer.alloc(size);
  let x = seed >>> 0;
  for (let i = 0; i < size; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

/** 一条事件行（长度可控，结尾带换行）。 */
function eventLine(index: number, length: number = 200): Buffer {
  const head = `{"i":${index},"pad":"`;
  const tail = '"}\n';
  const pad = Math.max(0, length - head.length - tail.length);
  return Buffer.from(head + 'x'.repeat(pad) + tail, 'utf8');
}

/** 一份容器：首帧 + 若干已编码数据帧。 */
function container(plains: readonly Buffer[], headerLine: string = HEADER_LINE): Buffer {
  return Buffer.concat([
    encodeZstdFrame(Buffer.from(headerLine, 'utf8')),
    ...plains.map((plain) => encodeZstdFrame(plain)),
  ]);
}

/** 典型日志：首帧 + `count` 条各自一帧的事件行。 */
function typicalLog(count: number, lineLength: number = 200): Buffer {
  const plains: Buffer[] = [];
  for (let i = 0; i < count; i += 1) plains.push(eventLine(i, lineLength));
  return container(plains);
}

/** 把容器的每一帧解出来按序拼起来（正确性判据的参考实现）。 */
function plaintextOf(bytes: Buffer): Buffer {
  const scan = scanZstdFrames(bytes);
  assert.equal(scan.tornStart, undefined);
  return Buffer.concat(scan.frames.map((range) => decodeZstdFrame(bytes.subarray(range.start, range.end))));
}

/**
 * 注入 codec：首帧走真解码（header 必须是合法单行），其余数据帧一律返回 `bytesPerFrame` 的
 * 合成明文（末字节 `0x0A`，保证不先撞 `frame-not-on-record-boundary`）。
 * 用途：在不分配 256 MiB 真实缓冲的前提下，把「明文预算」两个闸门分别打到。
 */
function inflatingCodec(bytesPerFrame: number, headerFrameBytes: number): ZstdCodec {
  return codec({
    // 闸门判定必须确定：能力位钉死 true，不跟随本机是否编入 zstd（AUD-1 残留）
    available: () => true,
    decompress: (frame) => {
      // 首帧按字节长度识别（它是唯一的小帧）：前缀扫描也会再解一次首帧，按调用序判断会错判。
      // 这是**测试夹具技巧**，不进生产路径 —— 前提由 assertHeaderFrameLengthUnique 钉住。
      if (frame.length === headerFrameBytes) return decodeZstdFrame(frame);
      const plain = Buffer.alloc(bytesPerFrame, 0x20);
      plain[plain.length - 1] = 0x0a;
      return plain;
    },
  });
}

/** 夹具前提：容器里除首帧外没有别的帧与首帧**同长**（否则注入解码器会把数据帧当 header 解）。 */
function assertHeaderFrameLengthUnique(input: Buffer, headerFrameBytes: number): void {
  const sameLength = scanZstdFrames(input).frames.filter((range) => range.end - range.start === headerFrameBytes);
  assert.equal(sameLength.length, 1, '注入解码器靠「帧长度 == 首帧长度」识别首帧，夹具必须保证该长度唯一');
}

function assertKept(result: RepackResult, input: Buffer, reason: RepackReason): void {
  assert.equal(result.reason, reason);
  assert.equal(result.data, input, '降级必须原样搬运同一份字节');
  assert.equal(result.bytesBefore, input.length);
  assert.equal(result.bytesAfter, input.length);
}

test('zstd-repack：常量与 DSH 标题窗口口径对齐（1 MiB − 64 KiB）', () => {
  assert.equal(SESSION_TITLE_WINDOW_BYTES, SESSION_TITLE_SCAN_BYTES);
  assert.equal(TITLE_WINDOW_LIMIT_BYTES, SESSION_TITLE_SCAN_BYTES - 64 * 1024);
  assert.equal(REPACK_BLOCK_BYTES, 4 * 1024 * 1024);
  assert.equal(REPACK_LEVEL, 9);
  assert.equal(REPACK_MAX_INPUT_BYTES, 512 * 1024 * 1024);
  assert.equal(REPACK_MAX_PLAINTEXT_BYTES, 512 * 1024 * 1024);
  assert.equal(TITLE_WINDOW_ADJUST_LIMIT, 4);
  assert.equal(REPACK_REASONS.length, 13);
  assert.equal(new Set(REPACK_REASONS).size, 13);
});

test('zstd-repack：压不动与降级原样保留分两组计数', () => {
  assert.deepEqual([...REPACK_NO_GAIN_REASONS], ['no-gain', 'header-only']);
  for (const reason of REPACK_NO_GAIN_REASONS) assert.equal(isNoGainReason(reason), true);
  const degraded = REPACK_REASONS.filter((reason) => !isNoGainReason(reason));
  assert.equal(degraded.length, 11);
  assert.equal(degraded.includes('no-gain'), false);
  assert.equal(degraded.includes('header-only'), false);
});

test('zstd-repack：典型日志重打包，输出更小且解帧拼接逐字节相等（byte-roundtrip）', async () => {
  const input = typicalLog(400, 200);
  const result = await repackSessionLogZstd(input);
  assert.equal(result.reason, undefined);
  assert.ok(result.data.length < input.length, '重打包必须严格变小');
  assert.equal(result.bytesBefore, input.length);
  assert.equal(result.bytesAfter, result.data.length);
  assert.deepEqual(plaintextOf(result.data), plaintextOf(input));
  assert.equal(result.frames, 1 + result.dataFrames);
  assert.ok(result.dataFrames >= 1);
  assert.equal(result.plaintextBytes, 400 * 200);
  assert.ok(result.headerFrameBytes > 0);
  assert.ok(result.headerFrameBytes + result.firstBlockEncodedBytes <= TITLE_WINDOW_LIMIT_BYTES);
});

test('zstd-repack：首帧逐字节不变（first-frame-identical）', async () => {
  const input = typicalLog(50, 120);
  const headerEnd = scanZstdFrames(input).frames[0]?.end ?? 0;
  const headerBytes = input.subarray(0, headerEnd);
  const result = await repackSessionLogZstd(input);
  assert.equal(result.headerFrameBytes, headerBytes.length);
  assert.equal(result.data.subarray(0, headerBytes.length).equals(headerBytes), true);
  assert.equal(decodeZstdFrame(result.data.subarray(0, headerBytes.length)).toString('utf8'), HEADER_LINE);
});

test('zstd-repack：同输入两次产出一致（异步编码不改语义）', async () => {
  const input = typicalLog(120, 160);
  const first = await repackSessionLogZstd(input);
  const second = await repackSessionLogZstd(input);
  assert.equal(first.reason, undefined);
  assert.equal(second.reason, undefined);
  assert.equal(first.data.equals(second.data), true);
});

test('zstd-repack：not-zstd —— 非 zstd 字节原样搬运', async () => {
  const input = Buffer.from('{"type":"session"}\nnot a zstd container\n', 'utf8');
  assertKept(await repackSessionLogZstd(input), input, 'not-zstd');
});

test('zstd-repack：no-zstd —— 运行时不提供 zstd 时原样搬运', async () => {
  const input = typicalLog(3, 120);
  const result = await repackSessionLogZstd(input, { zstd: codec({ available: () => false }) });
  assertKept(result, input, 'no-zstd');
});

test('zstd-repack：no-frames —— 空文件原样搬运', async () => {
  const input = Buffer.alloc(0);
  assertKept(await repackSessionLogZstd(input), input, 'no-frames');
});

test('zstd-repack：torn-tail —— 末帧撕裂时整文件原样搬运', async () => {
  const whole = typicalLog(5, 120);
  const lastFrame = encodeZstdFrame(eventLine(99, 120));
  const input = Buffer.concat([whole, lastFrame.subarray(0, 6)]);
  const result = await repackSessionLogZstd(input);
  // 撕裂末帧的起始偏移存在即降级（不截断、不修复）
  assert.notEqual(scanZstdFrames(input).tornStart, undefined);
  assertKept(result, input, 'torn-tail');
});

test('zstd-repack：header-not-single-line —— 首帧不是单行时原样搬运', async () => {
  const input = container([eventLine(0, 120)], '{"a":1}\n{"b":2}\n');
  assertKept(await repackSessionLogZstd(input), input, 'header-not-single-line');
});

test('zstd-repack：header-only —— 只有首帧时原样搬运（压不动档）', async () => {
  const input = encodeZstdFrame(Buffer.from(HEADER_LINE, 'utf8'));
  assertKept(await repackSessionLogZstd(input), input, 'header-only');
});

test('zstd-repack：decode-failed —— 解帧抛错时原样搬运', async () => {
  const input = typicalLog(4, 120);
  const result = await repackSessionLogZstd(input, {
    zstd: codec({
      decompress: () => {
        throw new Error('decode boom');
      },
    }),
  });
  assertKept(result, input, 'decode-failed');
});

test('zstd-repack：too-large —— 输入恰好等于尺寸闸门时原样搬运（闸门值可注入，零大缓冲）', async () => {
  // 闸门按 input.length 判，所以边界必须「恰好等于」。生产闸门是 512 MiB，直接造 512 MiB
  // 会让单测吃掉 1 GiB 内存；这里注入 4 KiB 闸门（RepackDeps.maxInputBytes）测同一条代码路径，
  // 生产值由上面的常量钉子单独钉住。恒等式：闸门值 = 注入值。
  const GATE = 4096;
  const header = encodeZstdFrame(Buffer.from(HEADER_LINE, 'utf8'));
  const input = Buffer.concat([header, Buffer.alloc(GATE - header.length)]);
  assert.equal(input.length, GATE);
  // 注入 codec 并把能力位钉成 true：闸门顺序是 no-zstd 先于 too-large，
  // 若跟随「本机是否编入 zstd」的能力位，无 zstd 机器上这条会先报 no-zstd（AUD-1 残留）。
  // 完全 hermetic 不可达（fixture 自己要真 encodeZstdFrame 编出魔数），最小修 = 钉住闸门判定。
  assertKept(await repackSessionLogZstd(input, { zstd: codec({ available: () => true }), maxInputBytes: GATE }), input, 'too-large');
  // 闸门内侧一格必须放行（否则「恰好等于也拒」会被误判成通过）
  const smaller = input.subarray(0, GATE - 1);
  assert.notEqual((await repackSessionLogZstd(smaller, { zstd: codec({ available: () => true }), maxInputBytes: GATE })).reason, 'too-large');
});

test('zstd-repack：plaintext-too-large（前缀预算）—— 源前 1 MiB 可解明文超预算时原样搬运', async () => {
  // 90 个极小帧（编码后几 KB 全落在 1 MiB 窗口内），注入解码器每帧膨胀到 3 MiB：
  // 前缀扫描累计超过注入的 8 MiB 预算即降级。零大缓冲（AUD-1）：预算可注入（maxPlaintextBytes），
  // 生产的 512 MiB 只体现在常量钉子上。
  const BUDGET = 8 * 1024 * 1024;
  const plains = Array.from({ length: 90 }, () => Buffer.from('{"i":0}\n', 'utf8'));
  const input = container(plains);
  assert.ok(input.length < 64 * 1024, '包体必须很小，否则证明不了明文是注入出来的');
  const headerFrameBytes = scanZstdFrames(input).frames[0]?.end ?? 0;
  assertHeaderFrameLengthUnique(input, headerFrameBytes);
  const result = await repackSessionLogZstd(input, {
    zstd: inflatingCodec(3 * 1024 * 1024, headerFrameBytes),
    maxPlaintextBytes: BUDGET,
  });
  assertKept(result, input, 'plaintext-too-large');
  // 撞破的是「源前 1 MiB 能解出多少明文」的前缀预算：流式累加器还没到闸门。
  // 不许把它报成 title-window：那会把「明文预算耗尽」误标成「标题窗口装不进」。
  assert.ok(result.plaintextBytes < BUDGET);
});

test('zstd-repack：plaintext-too-large（pull 流式累加器）—— 逐帧膨胀用满明文预算后原样搬运', async () => {
  // 每条输入帧的编码都 ≥ ~600 KiB ⇒ 源前 1 MiB 只装得下 1 帧，前缀预算不会先撞破；
  // 注入 16 MiB 明文预算、每帧膨胀 8 MiB：累加器用满两帧后拒绝第三帧（AUD-3）。
  const BUDGET = 16 * 1024 * 1024;
  const FRAME_PLAIN = 8 * 1024 * 1024;
  const bigPlain = Buffer.concat([pseudoRandom(600 * 1024 - 1), Buffer.from('\n')]);
  const input = container(Array.from({ length: 40 }, () => bigPlain));
  assert.ok(input.length < REPACK_MAX_INPUT_BYTES, '必须远小于 512 MiB 尺寸闸门');
  const headerFrameBytes = scanZstdFrames(input).frames[0]?.end ?? 0;
  assertHeaderFrameLengthUnique(input, headerFrameBytes);
  const result = await repackSessionLogZstd(input, {
    zstd: inflatingCodec(FRAME_PLAIN, headerFrameBytes),
    maxPlaintextBytes: BUDGET,
  });
  assertKept(result, input, 'plaintext-too-large');
  // 预算在解压**之前**生效：累加器正好用满 16 MiB 后拒绝下一帧（旧实现是解完再判、会超出预算）
  assert.equal(result.plaintextBytes, BUDGET);
  assert.equal(result.plaintextBytes % FRAME_PLAIN, 0);
});

test('zstd-repack：frame-not-on-record-boundary —— 数据帧不以换行结尾时原样搬运', async () => {
  const input = container([Buffer.from('{"i":0}'), eventLine(1, 120)]);
  assertKept(await repackSessionLogZstd(input), input, 'frame-not-on-record-boundary');
});

test('zstd-repack：title-window —— 首个数据块装不进标题窗口时原样搬运', async () => {
  // 单帧 4 MiB 不可压缩明文：首块只能装这一帧，编码后仍远超窗口（回退也无帧可回退）
  const plain = Buffer.concat([pseudoRandom(REPACK_BLOCK_BYTES - 1), Buffer.from('\n')]);
  const input = container([plain]);
  assertKept(await repackSessionLogZstd(input), input, 'title-window');
});

test('zstd-repack：title-window 减半后覆盖量闸（⑤d）—— 窗口覆盖的明文缩水就原样搬运', async () => {
  // 6 × 200 KiB 不可压缩明文：整块约 1.2 MB 超窗口 ⇒ 首块会减半到 3 帧（约 600 KB，③④两路都不拦），
  // 但减半后窗口只覆盖约 600 KiB 明文，而源文件前 1 MiB 里能完整解出约 1 MB ⇒ **覆盖量缩水** ⇒ 降级。
  // 这条闸的存在理由：标题行在前 1 MiB 内，覆盖量一旦变少，readSessionTitleFromLog 就可能读不到标题。
  // 减半**成功**的路径（覆盖量不缩水）用真样本形状的 fixture 在 src/adapters/sessions/sessions.test.ts 里断言。
  const plains: Buffer[] = [];
  for (let i = 0; i < 6; i += 1) {
    plains.push(Buffer.concat([pseudoRandom(200 * 1024 - 1, 0x1234 + i), Buffer.from('\n')]));
  }
  const input = container(plains);
  assertKept(await repackSessionLogZstd(input), input, 'title-window');
});

test('zstd-repack：no-gain —— 重打包后不变小时原样搬运（不换包）', async () => {
  const input = typicalLog(3, 120);
  const result = await repackSessionLogZstd(input, {
    zstd: codec({
      // 每块都多塞 4 KiB：产出必然不小于输入
      compress: async (data) => Buffer.concat([Buffer.from(data), Buffer.alloc(4096, 0x41)]),
    }),
  });
  assert.equal(result.reason, 'no-gain');
  assert.equal(result.data, input);
  assert.ok(result.dataFrames >= 1, '计量仍应反映已编码的块');
});

test('zstd-repack：roundtrip-mismatch —— 解帧拼接不等时原样搬运', async () => {
  const input = typicalLog(400, 200);
  const result = await repackSessionLogZstd(input, {
    zstd: codec({
      // 用同长度但内容全 'A' 的明文重编码：块更小（过 no-gain 闸门），但解出来对不上
      compress: async (data) => encodeZstdFrame(Buffer.alloc(data.length, 0x41)),
    }),
  });
  assert.equal(result.reason, 'roundtrip-mismatch');
  assert.equal(result.data, input);
});

test('zstd-repack：CRLF 行尾原样保留（只按 0x0A 切块）', async () => {
  const plains = [
    Buffer.from('{"i":0,"pad":"x"}\r\n', 'utf8'),
    Buffer.from('{"i":1,"pad":"y"}\r\n', 'utf8'),
    Buffer.from('{"i":2,"pad":"z"}\r\n', 'utf8'),
  ];
  const input = container(plains);
  const result = await repackSessionLogZstd(input);
  assert.equal(result.reason, undefined);
  assert.deepEqual(plaintextOf(result.data), plaintextOf(input));
  const decoded = decodeZstdFrame(result.data.subarray(scanZstdFrames(result.data).frames[1]?.start ?? 0));
  assert.ok(decoded.includes(Buffer.from('\r\n', 'utf8')));
});

test('zstd-repack：非 UTF-8 字节原样保留（字节级搬运，不出现替换字符）', async () => {
  const raw = Buffer.from([0x7b, 0x22, 0xff, 0xfe, 0x80, 0x22, 0x3a, 0x31, 0x7d, 0x0a]);
  const input = container([raw, Buffer.from([0xc3, 0x28, 0x0a])]);
  const result = await repackSessionLogZstd(input);
  assert.equal(result.reason, undefined);
  assert.deepEqual(plaintextOf(result.data), plaintextOf(input));
  const merged = Buffer.concat([raw, Buffer.from([0xc3, 0x28, 0x0a])]);
  const decoded = Buffer.concat(scanZstdFrames(result.data).frames.slice(1).map((range) => decodeZstdFrame(result.data.subarray(range.start, range.end))));
  assert.equal(decoded.equals(merged), true);
  assert.equal(
    Buffer.from(decoded.toString('utf8'), 'utf8').equals(merged),
    false,
    '这串字节过一遍 UTF-8 字符串就不再相等 —— 所以切块与搬运只能按字节做',
  );
});

test('zstd-repack：末块恰好 4 MiB —— 边界不切坏记录', async () => {
  const plains: Buffer[] = [];
  const perFrame = 64 * 1024;
  for (let i = 0; i < 64; i += 1) {
    const plain = Buffer.alloc(perFrame, 0x61);
    plain[plain.length - 1] = 0x0a;
    plains.push(plain);
  }
  const input = container(plains);
  const totalPlain = 64 * perFrame;
  assert.equal(totalPlain, REPACK_BLOCK_BYTES);
  const result = await repackSessionLogZstd(input);
  assert.equal(result.reason, undefined);
  assert.equal(result.plaintextBytes, totalPlain);
  assert.equal(result.dataFrames, 1);
  assert.deepEqual(plaintextOf(result.data), plaintextOf(input));
});

test('zstd-repack：首帧超 4 MiB —— 首帧不被切块规则拆开', async () => {
  const bigHeader = `${JSON.stringify({ type: 'session', version: 4, id: 'big', pad: 'a'.repeat(5 * 1024 * 1024) })}\n`;
  const input = container([eventLine(0, 200), eventLine(1, 200)], bigHeader);
  const headerFrameLen = scanZstdFrames(input).frames[0]?.end ?? 0;
  assert.ok(Buffer.byteLength(bigHeader, 'utf8') > REPACK_BLOCK_BYTES, '形态：首帧明文大于一个数据块');
  const result = await repackSessionLogZstd(input);
  assert.ok(result.reason === undefined || result.reason === 'no-gain');
  assert.equal(result.headerFrameBytes, headerFrameLen);
  assert.equal(result.data.subarray(0, headerFrameLen).equals(input.subarray(0, headerFrameLen)), true);
  assert.equal(
    decodeZstdFrame(result.data.subarray(0, headerFrameLen)).toString('utf8'),
    bigHeader,
  );
});

test('zstd-repack：降级不影响字节口径（bytesAfter 恒等于 data.length）', async () => {
  const input = typicalLog(10, 120);
  const hash = createHash('sha256').update(input).digest('hex');
  const result = await repackSessionLogZstd(input, { zstd: codec({ available: () => false }) });
  assert.equal(result.bytesAfter, result.data.length);
  assert.equal(createHash('sha256').update(result.data).digest('hex'), hash);
});

/**
 * 造一个「帧头谎报 FCS」的炸弹：header 帧 = 真实小帧，只把 Frame_Content_Size 改写成
 * `claimed`（flag=3 ⇒ 8 字节），块体沿用真实帧的字节。解码器真跑会报帧不完整，
 * 这正说明这类输入必须在**解码之前**被预算挡住（ADV-3）。
 */
function lyingFrame(plain: Buffer, claimed: bigint): Buffer {
  const real = encodeZstdFrame(plain); // 真帧：magic(4) + FHD(1) + FCS(1) + blocks + checksum(4)
  const header = Buffer.alloc(4 + 1 + 8);
  header.writeUInt32LE(0xfd2fb528, 0);
  header.writeUInt8(0xe4, 4); // FCS_flag=3, Single_Segment=1, Content_Checksum=1
  header.writeBigUInt64LE(claimed, 5);
  return Buffer.concat([header, real.subarray(6)]);
}

test('zstd-repack：解压炸弹（单帧谎报 4 GiB、输入约 100 KB）⇒ 解压前判超预算', async () => {
  const bomb = lyingFrame(eventLine(0, 120), 4_022_902_712n);
  const filler = Array.from({ length: 5_000 }, () => Buffer.from('{"i":0}\n', 'utf8'));
  const input = Buffer.concat([
    encodeZstdFrame(Buffer.from(HEADER_LINE, 'utf8')),
    bomb,
    ...filler.map((plain) => encodeZstdFrame(plain)),
  ]);
  assert.ok(input.length > 60_000 && input.length < 200_000, `输入体量应约 100 KB，实际 ${input.length}`);

  const rssBefore = process.memoryUsage().rss;
  const startedAt = Date.now();
  const result = await repackSessionLogZstd(input);
  const elapsedMs = Date.now() - startedAt;
  const rssDelta = process.memoryUsage().rss - rssBefore;

  assert.equal(result.reason, 'plaintext-too-large');
  assert.equal(result.data, input, '降级必须原样搬运同一份字节');
  assert.equal(result.plaintextBytes, 0, '预算在解压前就撞破 ⇒ 一条数据帧都没进账');
  assert.ok(elapsedMs < 1_000, `解压预算必须前置，实际耗时 ${elapsedMs} ms（修前实测约 100 s）`);
  assert.ok(
    rssDelta < 16 * 1024 * 1024,
    `RSS 增量必须 <16 MiB（修前会把 3.75 GiB 解进内存），实际 ${(rssDelta / 1024 / 1024).toFixed(1)} MiB`,
  );
  assert.ok(input.length > 4 * 1024, '输入远小于它声称的明文，才构成「小输入炸大内存」');
  assert.ok(result.data.length < 4_022_902_712, '断言记录：声称的明文远大于输入与产出');
});

test('zstd-repack：剩余解压预算传给解码器（maxOutputLength），注入解码器也被兜住', async () => {
  /** @type {number[]} */
  const limits: number[] = [];
  const plainFrames = Array.from({ length: 6 }, (_, index) => eventLine(index, 400));
  const input = container(plainFrames);
  const result = await repackSessionLogZstd(input, {
    zstd: codec({
      decompress: (frame, options) => {
        limits.push(options?.maxOutputLength ?? -1);
        return decodeZstdFrame(frame);
      },
    }),
  });
  assert.equal(result.reason, undefined);
  // 首帧与第一条数据帧都按完整明文预算封顶（首帧不明文受标题窗口约束：窗口比的是编码后字节）；
  // 之后按「剩余预算」逐帧递减 —— 额度都是解压**之前**给的。
  // 注意同一次调用里还有第三条解码路径：round-trip 复核要解整包，按设计**不带**上限（先记 -1）。
  const bounded = limits.filter((limit) => limit !== -1);
  assert.ok(bounded.some((limit) => limit === REPACK_MAX_PLAINTEXT_BYTES), '必须有一帧拿到完整预算');
  assert.ok(
    bounded.some((limit) => limit < REPACK_MAX_PLAINTEXT_BYTES),
    `剩余预算必须真的被扣减（实际：${bounded.join(', ')}）`,
  );
  assert.ok(
    bounded.every((limit) => limit > 0 && limit <= REPACK_MAX_PLAINTEXT_BYTES),
    '额度必须落在 (0, 明文预算] 内',
  );
  assert.ok(limits.includes(-1), 'round-trip 复核解整包，按设计不带单帧上限');
});

/**
 * 造一帧「小窗口 + 谎报大 FCS」：FCS 字段 8 字节（FCS_flag=3）、Single_Segment=0、窗口描述符
 * 0x38（windowLog 17 ⇒ 128 KiB 窗口，合法），块体全是 RLE 块（每 128 KiB 明文只占 4 字节）。
 * 于是 46 字节的帧能解出 1 MiB 明文，却声称 `claimed` 字节。
 *
 * 这个形状才能区分解压前拦与解压后拦：与 ADV-3 的 `lyingFrame`（Single_Segment=1 ⇒ 窗口 4 GiB）
 * 不同，解码器**不会**以 windowTooLarge 提前拒（ADV-7），所以只有「按 FCS 先判预算」的实现
 * 才拦得住 —— 把预算挪到解压之后，reason 与耗时都会变。
 */
function rleFrameBigFcsSmallWindow(claimed: number, actualPlain: number, byte = 0x20): Buffer {
  const blocks = Math.ceil(actualPlain / 131_072);
  const frame = Buffer.alloc(4 + 1 + 1 + 8 + blocks * 4);
  frame.writeUInt32LE(0xfd2fb528, 0);
  frame.writeUInt8(0xc0, 4); // FCS_flag=3（8 字节 FCS），Single_Segment=0，带窗口描述符
  frame.writeUInt8(0x38, 5); // windowLog 17 ⇒ 128 KiB
  frame.writeBigUInt64LE(BigInt(claimed), 6);
  let offset = 14;
  let left = actualPlain;
  for (let index = 0; index < blocks; index += 1) {
    const size = Math.min(131_072, left);
    left -= size;
    const last = index === blocks - 1 ? 1 : 0;
    const header = (last << 0) | (1 << 1) | (size << 3); // last_block | block_type=RLE | block_size
    frame.writeUIntLE(header, offset, 3);
    frame.writeUInt8(byte, offset + 3);
    offset += 4;
  }
  return frame;
}

test('zstd-repack：小窗口 + 谎报 4 GiB 的 RLE 帧 ⇒ 解压前拦（ADV-7，RSS/耗时非空转）', async () => {
  const evil = rleFrameBigFcsSmallWindow(4 * 1024 * 1024 * 1024, 1024 * 1024);
  assert.equal(evil.length, 46, `构造必须真的小：46 B 帧解出 1 MiB，实际 ${evil.length} B`);
  assert.equal(scanZstdFrames(evil).frames.length, 1, '帧必须能被 scanZstdFrames 认出来（否则先撞 decode-failed）');
  const input = Buffer.concat([encodeZstdFrame(Buffer.from(HEADER_LINE, 'utf8')), evil]);

  // 这个形状的关键后果：谎报的帧**绝不能**交给解码器。注入记录器把这一点钉成结构性断言，
  // 不依赖计时抖动；耗时/RSS 再兜一层「先解压再判」的回归。
  const decodedFrameBytes: number[] = [];
  const rssBefore = process.memoryUsage().rss;
  const startedAt = Date.now();
  const result = await repackSessionLogZstd(input, {
    zstd: codec({
      decompress: (frame) => {
        decodedFrameBytes.push(frame.length);
        return decodeZstdFrame(frame);
      },
    }),
  });
  const elapsedMs = Date.now() - startedAt;
  const rssDelta = process.memoryUsage().rss - rssBefore;

  assert.equal(result.reason, 'plaintext-too-large');
  assert.equal(result.data, input, '降级必须原样搬运同一份字节');
  assert.equal(result.plaintextBytes, 0, '预算在解压前就撞破 ⇒ 一条数据帧都没进账');
  assert.ok(
    !decodedFrameBytes.includes(evil.length),
    `谎报 4 GiB 的帧必须在解压前被拒，实际解码帧长：${decodedFrameBytes.join(', ')}`,
  );
  assert.ok(elapsedMs < 1_000, `解压预算必须前置，实际耗时 ${elapsedMs} ms`);
  assert.ok(
    rssDelta < 16 * 1024 * 1024,
    `RSS 增量必须 <16 MiB（解出整帧会随 FCS 分配），实际 ${(rssDelta / 1024 / 1024).toFixed(1)} MiB`,
  );
});

test('zstd-repack：小窗口 + 512 MiB 明文帧 ⇒ 预算前置，RSS 断言非空转（ADV-7）', async () => {
  // 与上一条互补：上一形状（谎报 4 GiB / 实际 1 MiB）的解压会以尺寸不符失败，RSS 涨不起来；
  // 这一条是**诚实的** 512 MiB 明文（16 KB 帧，4,096 个 RLE 块）。生产预算 512 MiB 与帧声称值相等，
  // 拦不住（要真解 512 MiB）；这里注入 256 MiB 预算复现「帧声称 > 预算 ⇒ 解压前拦」的原语义：
  // 解压前拦 ⇒ RSS 不动；解压后拦 ⇒ 实测 RSS +1043 MiB / 487 ms（本机实测，见证据文档）。
  const BUDGET = 256 * 1024 * 1024;
  const frame = rleFrameBigFcsSmallWindow(512 * 1024 * 1024, 512 * 1024 * 1024);
  assert.ok(frame.length < 20_000, `帧体量应约 16 KB，实际 ${frame.length}`);
  const input = Buffer.concat([encodeZstdFrame(Buffer.from(HEADER_LINE, 'utf8')), frame]);
  const decodedFrameBytes: number[] = [];
  const rssBefore = process.memoryUsage().rss;
  const startedAt = Date.now();
  const result = await repackSessionLogZstd(input, {
    maxPlaintextBytes: BUDGET,
    zstd: codec({
      decompress: (frameBytes) => {
        decodedFrameBytes.push(frameBytes.length);
        return decodeZstdFrame(frameBytes);
      },
    }),
  });
  const elapsedMs = Date.now() - startedAt;
  const rssDelta = process.memoryUsage().rss - rssBefore;

  assert.equal(result.reason, 'plaintext-too-large');
  assert.equal(result.data, input, '降级必须原样搬运同一份字节');
  assert.ok(!decodedFrameBytes.includes(frame.length), '超标帧必须在解压前被拒，不得交给解码器');
  assert.ok(elapsedMs < 1_000, `解压前拦应 <1 s（解压后拦实测 487 ms 且 RSS +1 GiB），实际 ${elapsedMs} ms`);
  assert.ok(
    rssDelta < 16 * 1024 * 1024,
    `RSS 增量必须 <16 MiB（解压后拦实测 +1043 MiB），实际 ${(rssDelta / 1024 / 1024).toFixed(1)} MiB`,
  );
});
