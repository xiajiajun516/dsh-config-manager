/**
 * 流式实现 vs 旧「物化」实现的**逐字段等价**（2026-11，P1）。
 *
 * 旧实现是 `sessions.ts` 里私有的两步：`decodeLogText(bytes)`（逐帧解压后用 '\n' 拼成
 * 一个 string）→ `canonicalEventLines(text)`（切行 + canonical）。这里把它原样复刻成
 * `legacyLines`，再用同一批 fixture 跑两条实现：
 *  - 行序列逐元素相等（含空行丢弃、CRLF、末行无换行、非 zstd 明文、多帧拼接、撕裂帧）；
 *  - `compareEventStreams` 与 `compareEventStreamsStreaming` 的结论逐字段相等
 *    （verdict / packEvents / localEvents / packAheadBy / localAheadBy / divergedAt）。
 *
 * 另外钉住附件引用流的等价性：`iterateAttachmentIds` vs `extractAttachmentIds(text)`。
 */
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

import {
  FILE_CHUNK_BYTES, canonicalLinesFromPieces, countCanonicalLines, countCanonicalLinesFromFile, iterateAttachmentIds,
  iterateCanonicalLines, iterateCanonicalLinesFromFile, iterateLogText, scanLog, scanLogFromFile, SessionLogDecodeError,
} from './session-stream.ts';
import { canonicalEventLines, compareEventStreams, compareEventStreamsStreaming, compareEventStreamsStreamingAsync } from './session-compare.ts';
import { extractAttachmentIds } from '../utils/attachment-refs.ts';
import { ZSTD_MAGIC, decodeZstdFrame, encodeZstdFrame, scanZstdFrames, zstdAvailable } from '../utils/zstd-frame.ts';

/* ---------------- 旧实现的复刻（必须与 sessions.ts 的 decodeLogText 同形） ---------------- */

function legacyDecodeLogText(bytes: Uint8Array): string | null {
  const looksZstd = bytes.length >= 4
    && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd
    && ZSTD_MAGIC === 0xfd2fb528;
  if (!looksZstd) return Buffer.from(bytes).toString('utf8');
  if (!zstdAvailable()) return null;
  let frames: { start: number; end: number }[];
  try {
    frames = scanZstdFrames(bytes).frames;
  } catch {
    return null;
  }
  if (frames.length === 0) return null;
  const parts: string[] = [];
  for (const frame of frames) {
    try {
      parts.push(decodeZstdFrame(bytes.subarray(frame.start, frame.end)).toString('utf8'));
    } catch {
      return null;
    }
  }
  return parts.join('\n');
}

function legacyLines(bytes: Uint8Array): string[] | null {
  const text = legacyDecodeLogText(bytes);
  return text === null ? null : canonicalEventLines(text);
}

/* ---------------- 夹具构造 ---------------- */

const zstdLog = (texts: readonly string[]): Uint8Array =>
  Buffer.concat(texts.map((text) => encodeZstdFrame(Buffer.from(text, 'utf8'))));

const plainLog = (text: string): Uint8Array => Buffer.from(text, 'utf8');

const line = (n: number, extra = ''): string => JSON.stringify({ type: 'message', id: n, extra });

const bookkeeping = (n: number): string => JSON.stringify({ type: 'session/end-seed', seq: n });

/** 旧 → 新的行序列对照：解不出时两边都必须「解不出」（null ↔ SessionLogDecodeError）。 */
function assertSameLines(bytes: Uint8Array, label: string): void {
  const expected = legacyLines(bytes);
  if (expected === null) {
    assert.throws(() => [...iterateCanonicalLines(bytes)], SessionLogDecodeError, `${label}: 旧实现读不出，新实现也必须抛`);
    return;
  }
  assert.deepEqual([...iterateCanonicalLines(bytes)], expected, `${label}: 行序列必须逐元素相等`);
}

type Pair = { label: string; pack: Uint8Array; local: Uint8Array };

const FIXTURES: Pair[] = [
  // 完全相同
  { label: '相同：单帧三行', pack: zstdLog([`${line(1)}\n${line(2)}\n${line(3)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n${line(3)}\n`]) },
  { label: '相同：多帧', pack: zstdLog([`${line(1)}\n${line(2)}\n`, `${line(3)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n`, `${line(3)}\n`]) },
  { label: '相同：CRLF', pack: zstdLog([`${line(1)}\r\n${line(2)}\r\n`]), local: zstdLog([`${line(1)}\r\n${line(2)}\r\n`]) },
  { label: '相同：末行无换行', pack: zstdLog([`${line(1)}\n${line(2)}`]), local: zstdLog([`${line(1)}\n${line(2)}`]) },
  { label: '相同：含空行', pack: zstdLog([`${line(1)}\n\n${line(2)}\n`]), local: zstdLog([`${line(1)}\n\n${line(2)}\n`]) },
  { label: '相同：非 zstd 明文', pack: plainLog(`${line(1)}\n${line(2)}\n`), local: plainLog(`${line(1)}\n${line(2)}\n`) },
  { label: '相同：帧尾不带换行', pack: zstdLog([`${line(1)}\n`, line(2)]), local: zstdLog([`${line(1)}\n`, line(2)]) },
  // 包多 / 本机多
  { label: '包多 1 条', pack: zstdLog([`${line(1)}\n${line(2)}\n`]), local: zstdLog([`${line(1)}\n`]) },
  { label: '包多 3 条', pack: zstdLog([`${line(1)}\n${line(2)}\n${line(3)}\n${line(4)}\n`]), local: zstdLog([`${line(1)}\n`]) },
  { label: '本机多 1 条', pack: zstdLog([`${line(1)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n`]) },
  { label: '本机多 3 条', pack: zstdLog([`${line(1)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n${line(3)}\n${line(4)}\n`]) },
  // bookkeeping 后缀
  { label: '本机多：全是 bookkeeping', pack: zstdLog([`${line(1)}\n`]), local: zstdLog([`${line(1)}\n${bookkeeping(2)}\n${bookkeeping(3)}\n`]) },
  { label: '包多：全是 bookkeeping', pack: zstdLog([`${line(1)}\n${bookkeeping(2)}\n`]), local: zstdLog([`${line(1)}\n`]) },
  { label: '本机多：bookkeeping + 内容', pack: zstdLog([`${line(1)}\n`]), local: zstdLog([`${line(1)}\n${bookkeeping(2)}\n${line(3)}\n`]) },
  { label: '包多：session-log- 前缀', pack: zstdLog([`${line(1)}\n${JSON.stringify({ type: 'session-log-maintenance' })}\n`]), local: zstdLog([`${line(1)}\n`]) },
  // 两侧都多 / diverged
  { label: '两侧都多', pack: zstdLog([`${line(1)}\n${line(2)}\n`]), local: zstdLog([`${line(1)}\n${line(3)}\n`]) },
  { label: '首行即分歧', pack: zstdLog([`${line(1)}\n`]), local: zstdLog([`${line(2)}\n`]) },
  { label: '前缀相同后双方各 2 条', pack: zstdLog([`${line(1)}\n${line(2)}\n${line(3)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n${line(4)}\n${line(5)}\n`]) },
  // 空 / 只有空行
  { label: '两侧都空（单帧空文本）', pack: zstdLog(['']), local: zstdLog(['']) },
  { label: '两侧都空（零帧明文）', pack: plainLog(''), local: plainLog('') },
  { label: '包侧只有空行', pack: zstdLog(['\n\n\n']), local: zstdLog(['']) },
  { label: '一侧纯 bookkeeping', pack: zstdLog([`${bookkeeping(1)}\n`]), local: zstdLog(['']) },
  // 明文 vs zstd 混搭
  { label: '包明文 / 本机 zstd', pack: plainLog(`${line(1)}\n`), local: zstdLog([`${line(1)}\n`]) },
  { label: '包 zstd / 本机明文', pack: zstdLog([`${line(1)}\n${line(2)}\n`]), local: plainLog(`${line(1)}\n${line(2)}\n`) },
  // 帧边界上的换行语义
  { label: '两帧都不带换行（join 插一个）', pack: zstdLog([line(1), line(2)]), local: zstdLog([line(1), line(2)]) },
  { label: '中间帧为空（join 出双换行）', pack: zstdLog([`${line(1)}\n`, '', `${line(2)}\n`]), local: zstdLog([`${line(1)}\n`, '', `${line(2)}\n`]) },
  { label: '四帧各一行', pack: zstdLog([`${line(1)}\n`, `${line(2)}\n`, `${line(3)}\n`, `${line(4)}\n`]), local: zstdLog([`${line(1)}\n`, `${line(2)}\n`, `${line(3)}\n`, `${line(4)}\n`]) },
  // 非 JSON 行 / cwd 归一 / 键序
  { label: '非 JSON 行按原文比', pack: zstdLog(['not json\n']), local: zstdLog(['not json\n']) },
  { label: 'cwd 归一后相同', pack: zstdLog([`${JSON.stringify({ type: 'm', cwd: '/a/b' })}\n`]), local: zstdLog([`${JSON.stringify({ type: 'm', cwd: '/x/y' })}\n`]) },
  { label: '键序不同仍相同', pack: zstdLog([`${JSON.stringify({ b: 1, a: 2 })}\n`]), local: zstdLog([`${JSON.stringify({ a: 2, b: 1 })}\n`]) },
  { label: '尾随空格被 trim', pack: zstdLog(['{"a":1}  \n']), local: zstdLog(['{"a":1}\n']) },
  // 多字节字符（分块解码边界）
  { label: '多字节字符', pack: zstdLog([`${JSON.stringify({ t: '中文🙂' })}\n`]), local: zstdLog([`${JSON.stringify({ t: '中文🙂' })}\n`]) },
  { label: '多字节 + 分歧', pack: zstdLog([`${JSON.stringify({ t: '甲' })}\n`]), local: zstdLog([`${JSON.stringify({ t: '乙' })}\n`]) },
  // 长行（超过 1 MiB 分块）
  { label: '长行 2.5 MiB', pack: zstdLog([`${JSON.stringify({ big: 'x'.repeat(2_500_000) })}\n`]), local: zstdLog([`${JSON.stringify({ big: 'x'.repeat(2_500_000) })}\n`]) },
  // 更多组合（把固定夹具抬到 40 组以上）
  { label: '包 2 行 / 本机 1 行且带 CRLF', pack: zstdLog([`${line(1)}\n${line(2)}\n`]), local: zstdLog([`${line(1)}\r\n`]) },
  { label: '本机多 2 条且末行无换行', pack: zstdLog([`${line(1)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n${line(3)}`]) },
  { label: '包侧两帧中间夹空行', pack: zstdLog([`${line(1)}\n\n`, `${line(2)}\n`]), local: zstdLog([`${line(1)}\n${line(2)}\n`]) },
  { label: '五帧全 bookkeeping', pack: zstdLog([bookkeeping(1) + '\n', bookkeeping(2) + '\n', bookkeeping(3) + '\n', bookkeeping(4) + '\n', bookkeeping(5) + '\n']), local: zstdLog(['']) },
  { label: '长行分歧（2 MiB vs 2 MiB）', pack: zstdLog([JSON.stringify({ big: 'a'.repeat(2_000_000) })+'\n']), local: zstdLog([JSON.stringify({ big: 'b'.repeat(2_000_000) })+'\n']) },
  // 解不出的三种
  { label: '撕裂帧（尾部截断）', pack: zstdLog([`${line(1)}\n`]).subarray(0, zstdLog([`${line(1)}\n`]).length - 3), local: zstdLog([`${line(1)}\n`]) },
  { label: '坏魔数', pack: Buffer.from([1, 2, 3, 4, 5]), local: zstdLog([`${line(1)}\n`]) },
  { label: '包坏，本机好', pack: Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0xff, 0xff]), local: zstdLog(['']) },
];

test('行序列等价：固定夹具（' + String(FIXTURES.length) + ' 组）', () => {
  for (const fixture of FIXTURES) {
    assertSameLines(fixture.pack, fixture.label + ' / pack');
    assertSameLines(fixture.local, fixture.label + ' / local');
  }
});

test('compareEventStreams 与流式版逐字段等价：固定夹具', () => {
  for (const fixture of FIXTURES) {
    const packLines = legacyLines(fixture.pack);
    const localLines = legacyLines(fixture.local);
    if (packLines === null || localLines === null) {
      // 任一侧读不出：调用方根本不会走到比对（由「unreadable / 未比对」分支处理），
      // 这里只需保证新实现的读取侧同样抛错 —— 上一组断言已经覆盖。
      continue;
    }
    assert.deepEqual(
      compareEventStreamsStreaming(iterateCanonicalLines(fixture.pack), iterateCanonicalLines(fixture.local)),
      compareEventStreams(packLines, localLines),
      fixture.label,
    );
  }
});

test('compareEventStreams 与流式版逐字段等价：200 组随机序列', () => {
  let seed = 0x5eed1234;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x80000000;
  };
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
  const bodies = [
    line(1), line(2), line(3), line(4), bookkeeping(9),
    JSON.stringify({ type: 'session-log-maintenance' }),
    JSON.stringify({ type: 'm', cwd: '/p/q' }),
    'not json',
  ];
  const build = (count: number): string[] => {
    const out: string[] = [];
    for (let i = 0; i < count; i += 1) out.push(pick(bodies));
    return out;
  };
  for (let round = 0; round < 200; round += 1) {
    const packLines = build(Math.floor(rand() * 9));
    const localLines = rand() < 0.5 ? [...packLines] : build(Math.floor(rand() * 9));
    if (rand() < 0.3) packLines.push(bookkeeping(1), bookkeeping(2));
    if (rand() < 0.3) localLines.push(bookkeeping(3));
    const packBytes = zstdLog([packLines.map((text) => text + '\n').join('')]);
    const localBytes = zstdLog([localLines.map((text) => text + '\n').join('')]);
    assert.deepEqual([...iterateCanonicalLines(packBytes)], canonicalEventLines(legacyDecodeLogText(packBytes) ?? ''), `round ${round} / pack 行`);
    assert.deepEqual([...iterateCanonicalLines(localBytes)], canonicalEventLines(legacyDecodeLogText(localBytes) ?? ''), `round ${round} / local 行`);
    assert.deepEqual(
      compareEventStreamsStreaming(iterateCanonicalLines(packBytes), iterateCanonicalLines(localBytes)),
      compareEventStreams(canonicalEventLines(legacyDecodeLogText(packBytes) ?? ''), canonicalEventLines(legacyDecodeLogText(localBytes) ?? '')),
      `round ${round} / diff`,
    );
  }
});

test('附件引用流式扫描与整份扫描等价（含跨块 id）', () => {
  const hex = (n: number): string => String(n).padStart(64, '0').slice(-64);
  const texts = [
    '',
    JSON.stringify({ attachmentId: `sha256:${hex(1)}`, mediaType: 'image/png' }),
    `${JSON.stringify({ attachmentId: `sha256:${hex(2)}` })}\n${JSON.stringify({ attachmentId: `sha256:${hex(2)}` })}`,
    'nothing here',
    `x${JSON.stringify({ attachmentId: `sha256:${hex(3)}` })}y`,
    JSON.stringify({ attachmentId: 'sha256:not-hex' }),
  ];
  for (const text of texts) {
    const bytes = zstdLog([text]);
    assert.deepEqual([...iterateAttachmentIds(bytes)].sort(), [...extractAttachmentIds(text)].sort(), text);
  }
  // 跨块：把 id 切成两块喂给 scanner 的等价路径 —— 用超大前缀把 id 顶到 1 MiB 块边界上
  const big = 'p'.repeat(1024 * 1024 - 30) + JSON.stringify({ attachmentId: `sha256:${hex(4)}` });
  assert.deepEqual([...iterateAttachmentIds(zstdLog([big]))], [`sha256:${hex(4)}`]);
  // 分块切行入口本身：半行跨块必须被拼回
  assert.deepEqual([...canonicalLinesFromPieces(['{"a":', '1}\n{"b":2}'])], ['{"a":1}', '{"b":2}']);
  // iterateLogText 的帧边界语义：两帧拼起来 = join('\n')
  assert.equal([...iterateLogText(zstdLog(['a', 'b']))].join(''), 'a\nb');
});

/* ---------------- 文件版（P3）：与字节版逐字段等价 ---------------- */

const withTempFile = async <T,>(bytes: Uint8Array, run: (filePath: string) => Promise<T>): Promise<T> => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-stream-test-'));
  const filePath = join(dir, 'log.bin');
  await writeFile(filePath, bytes);
  try {
    return await run(filePath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

/** 字节版读不出 → 文件版也必须读不出（同一 SessionLogDecodeError 语义）。 */
async function assertSameLinesFromFile(bytes: Uint8Array, label: string, dir?: string, name?: string): Promise<void> {
  const runCheck = async (filePath: string): Promise<void> => {
    let expected: string[] | null = null;
    try {
      expected = [...iterateCanonicalLines(bytes)];
    } catch (error) {
      assert.ok(error instanceof SessionLogDecodeError, `${label}: 字节版应抛 SessionLogDecodeError`);
    }
    if (expected === null) {
      const rows: string[] = [];
      await assert.rejects(async () => {
        for await (const text of iterateCanonicalLinesFromFile(filePath)) rows.push(text);
      }, SessionLogDecodeError, `${label}: 文件版也必须抛`);
      return;
    }
    const actual: string[] = [];
    for await (const text of iterateCanonicalLinesFromFile(filePath)) actual.push(text);
    assert.deepEqual(actual, expected, `${label}: 文件版行序列必须逐元素相等`);
    // scanLog / countCanonicalLines 也必须字段相等
    assert.deepEqual(await scanLogFromFile(filePath), scanLog(bytes), `${label}: scanLogFromFile 字段相等`);
    assert.equal(await countCanonicalLinesFromFile(filePath), countCanonicalLines(bytes), `${label}: 行数相等`);
  };
  if (dir !== undefined && name !== undefined) {
    const filePath = join(dir, name);
    await writeFile(filePath, bytes);
    await runCheck(filePath);
    return;
  }
  await withTempFile(bytes, runCheck);
}

test('文件版与字节版逐字段等价：固定夹具（' + String(FIXTURES.length) + ' 组 × 两侧）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-stream-fixtures-'));
  try {
    for (let start = 0; start < FIXTURES.length; start += 16) {
      const slice = FIXTURES.slice(start, start + 16);
      await Promise.all(slice.flatMap((fixture, offset) => {
        const idx = start + offset;
        return [
          assertSameLinesFromFile(fixture.pack, fixture.label + ' / pack', dir, `pack-${idx}.bin`),
          assertSameLinesFromFile(fixture.local, fixture.label + ' / local', dir, `local-${idx}.bin`),
        ];
      }));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('文件版与字节版逐字段等价：200 组随机序列', async () => {
  let seed = 0x1234abcd;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x80000000;
  };
  const bodies = [line(1), line(2), bookkeeping(7), 'not json', JSON.stringify({ t: '中文' })];
  const samples: Array<{ bytes: Uint8Array; round: number }> = [];
  for (let round = 0; round < 200; round += 1) {
    const count = Math.floor(rand() * 7);
    const texts: string[] = [];
    for (let i = 0; i < count; i += 1) texts.push(bodies[Math.floor(rand() * bodies.length)]! + '\n');
    // 帧切法也随机：一帧 / 多帧
    const frames = rand() < 0.5 ? [texts.join('')] : [texts.slice(0, 1).join(''), texts.slice(1).join('')];
    const bytes = zstdLog(frames.filter((text) => text !== '').length > 0 ? frames.filter((text) => text !== '') : ['']);
    samples.push({ bytes, round });
  }
  const dir = await mkdtemp(join(tmpdir(), 'dcm-stream-rand-'));
  try {
    for (let start = 0; start < samples.length; start += 16) {
      await Promise.all(
        samples.slice(start, start + 16).map((s) =>
          assertSameLinesFromFile(s.bytes, `round ${s.round}`, dir, `rand-${s.round}.bin`),
        ),
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('文件版帧边界：帧 > 块 / 帧 < 块 / 跨块半行 / 首帧单行', async () => {
  const bigLine = JSON.stringify({ big: 'x'.repeat(FILE_CHUNK_BYTES + 1024) });
  const cases: { label: string; bytes: Uint8Array }[] = [
    { label: '首帧单行 + 数据帧', bytes: zstdLog(['{"type":"session","id":"x"}\n', `${line(1)}\n`]) },
    { label: '单帧超过 4 MiB 块', bytes: zstdLog([`${bigLine}\n`]) },
    { label: '多帧各小于块', bytes: zstdLog([`${line(1)}\n`, `${line(2)}\n`, `${line(3)}\n`]) },
    { label: '跨块半行（多字节）', bytes: zstdLog([`${'中'.repeat(FILE_CHUNK_BYTES / 3)}尾\n`]) },
  ];
  for (const item of cases) await assertSameLinesFromFile(item.bytes, item.label);
});

test('compareEventStreamsStreamingAsync 与同步版逐字段等价', async () => {
  for (const fixture of FIXTURES) {
    let packBytes: Uint8Array;
    let localBytes: Uint8Array;
    try {
      packBytes = fixture.pack;
      localBytes = fixture.local;
      const expected = compareEventStreamsStreaming(iterateCanonicalLines(packBytes), iterateCanonicalLines(localBytes));
      const actual = await compareEventStreamsStreamingAsync(
        asAsync(iterateCanonicalLines(packBytes)),
        asAsync(iterateCanonicalLines(localBytes)),
      );
      assert.deepEqual(actual, expected, fixture.label);
    } catch (error) {
      assert.ok(error instanceof SessionLogDecodeError, `${fixture.label}: 只有解码失败可以中断`);
    }
  }
});

/** 同步迭代器 → 异步迭代器（比对两侧统一走异步版）。 */
async function* asAsync(lines: Iterable<string>): AsyncGenerator<string> {
  yield* lines;
}
