/**
 * utils/zip 单元测试（t25）：
 *  - ① 默认解析器 `parseZip` **本身就是最严版本**：重复条目名 / symlink 条目 / 本地文件头越界
 *    三项加固已内置（此前只存在于 security/zip-security.ts 的可选注入版，默认路径是弱版）；
 *  - ③ 导出侧条目数上限与读侧**同源**（同一常量 DEFAULT_ZIP_SAFETY_LIMITS），
 *    超限抛 ZipSafetyError（可读文案），不再是 EOCD 的 UInt16 溢出裸 RangeError。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  BUNDLE_MAX_BYTES,
  BUNDLE_MAX_COMPRESSED_BYTES,
  BUNDLE_MAX_TOTAL_BYTES,
  BUNDLE_ZIP_LIMITS,
  DEFAULT_ZIP_SAFETY_LIMITS,
  ZIP_MAX_WRITABLE_ENTRIES,
  ZipSafetyError,
  assertZipEntryCount,
  crc32,
  parseZip,
  planZipWrite,
  writeZip,
  zipToBuffer,
} from './zip.ts';

/* ---------------- 手工构造原始 ZIP（绕过写侧，用于读侧攻击样本） ---------------- */

interface RawEntry {
  name: string;
  data: Uint8Array;
  /** 中央目录 external attrs（高 16 位 = Unix mode） */
  externalAttrs?: number;
  /** 覆盖本地文件头偏移（越界样本用） */
  localOffsetOverride?: number;
}

/**
 * `opts.eocdEntryCount`：覆盖 EOCD 里声明的条目数（不改实际中央目录）。
 * 用于构造「声明的条目数超限」样本 —— 默认解析器在遍历中央目录**之前**先按该字段判上限，
 * 因此无需真的写出一万条就能驱动读侧防线（t36 后写侧已不再允许越过读侧上限，
 * 这类样本只能这样造）。
 */
function buildRawZip(entries: RawEntry[], opts: { eocdEntryCount?: number } = {}): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  const offsets: number[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); // store（样本不需要压缩）
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);
    offsets.push(offset);
    offset += 30 + nameBuf.length + data.length;
  }
  const cdOffset = offset;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const nameBuf = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10); // store
    cen.writeUInt32LE(crc32(data), 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(e.externalAttrs ?? 0, 38);
    cen.writeUInt32LE(e.localOffsetOverride ?? offsets[i]!, 42);
    central.push(cen, nameBuf);
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(opts.eocdEntryCount ?? entries.length, 8);
  eocd.writeUInt16LE(opts.eocdEntryCount ?? entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.from(Buffer.concat([...locals, cd, eocd]));
}

const isZipSafetyErrorWith = (re: RegExp) => (err: unknown): boolean =>
  err instanceof ZipSafetyError && re.test((err as Error).message);

/* ---------------- ① 默认解析器即最严 ---------------- */

test('zip: 默认 parseZip 拒绝重复条目名（读取歧义）', () => {
  const buf = buildRawZip([
    { name: 'a.txt', data: Buffer.from('first') },
    { name: 'a.txt', data: Buffer.from('second') },
  ]);
  assert.throws(() => parseZip(buf), isZipSafetyErrorWith(/重复/));
});

test('zip: 默认 parseZip 拒绝 symlink 条目（external attrs S_IFLNK），普通 mode 不误伤', () => {
  const symlinkAttrs = (0xa1ff << 16) >>> 0; // S_IFLNK | 0777
  assert.throws(
    () => parseZip(buildRawZip([{ name: 'link', data: Buffer.from('target'), externalAttrs: symlinkAttrs }])),
    isZipSafetyErrorWith(/符号链接/),
  );
  const normalAttrs = (0x81a4 << 16) >>> 0; // S_IFREG | 0644
  const ok = parseZip(buildRawZip([{ name: 'file.txt', data: Buffer.from('x'), externalAttrs: normalAttrs }]));
  assert.deepEqual(ok.names(), ['file.txt']);
});

test('zip: 默认 parseZip 拒绝本地文件头越界（localOffset + 30 超出 ZIP）', () => {
  const buf = buildRawZip([{ name: 'a.txt', data: Buffer.from('x'), localOffsetOverride: 0xffff_0000 }]);
  assert.throws(() => parseZip(buf), isZipSafetyErrorWith(/本地文件头越界/));
});

test('zip: 默认 parseZip 缺省限额即读侧默认（10001 条被拒，上限文案含常量值）', () => {
  const over = Array.from({ length: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries + 1 }, (_, i) => ({
    name: `f${i}.bin`,
    data: Buffer.alloc(0),
  }));
  assert.throws(() => parseZip(buildRawZip(over)), isZipSafetyErrorWith(/条目数 10001 超过上限 10000/));
});

test('zip: 加固后仍接受自身产物（zipToBuffer 正常 ZIP 可解析并读回）', () => {
  const buf = zipToBuffer([
    { name: 'a/b.txt', data: Buffer.from('hello') },
    { name: 'c.json', data: Buffer.from('{"x":1}') },
  ]);
  const archive = parseZip(buf);
  assert.deepEqual(archive.names(), ['a/b.txt', 'c.json']);
  assert.equal(Buffer.from(archive.readEntry('a/b.txt')).toString(), 'hello');
});

/* ---------------- ③ 导出侧条目数上限 ---------------- */

test('zip: 导出口条目上限与读侧同源（10000），且读侧上限未被调高', () => {
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxEntries, 10_000, '读侧 10000 上限不得调整');
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes, 500 * 1024 * 1024);
  assert.doesNotThrow(() => assertZipEntryCount(DEFAULT_ZIP_SAFETY_LIMITS.maxEntries));
  assert.throws(() => assertZipEntryCount(DEFAULT_ZIP_SAFETY_LIMITS.maxEntries + 1), isZipSafetyErrorWith(/上限 10000/));
  // t36：写侧上限**只允许收紧** —— 传入更大的 maxEntries 会被钳到读侧上限，
  // 故此处报的是 10000，而不是 UInt16 物理上限 65535。
  // （改动前本断言期望 /65535/：那时只与物理上限取 min，读侧上限可被调用方绕过。）
  assert.throws(
    () => assertZipEntryCount(ZIP_MAX_WRITABLE_ENTRIES + 1, { maxEntries: 1_000_000 }),
    isZipSafetyErrorWith(/上限 10000（/),
  );
  // UInt16 物理上限仍是第二因子（当前高于读侧上限，故不先于它生效）
  assert.ok(
    ZIP_MAX_WRITABLE_ENTRIES > DEFAULT_ZIP_SAFETY_LIMITS.maxEntries,
    '物理上限应高于读侧上限，否则第二因子失去意义',
  );
});


test('zip: 显式调高 maxEntries 无法越过读侧上限（t36：不得写出读不回来的 ZIP）', () => {
  const over = Array.from({ length: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries + 1 }, (_, i) => ({
    name: `o${i}.txt`,
    data: new Uint8Array(0),
  }));
  // 改动前：max = min(1_000_000, 0xFFFF) = 65535 → 10001 条**写得出来**，
  // 而默认 parseZip（10_000）必然拒绝 → 「导出成功却导不回」。以下两条断言在改动前均为红。
  assert.throws(() => zipToBuffer(over, { maxEntries: 1_000_000 }), isZipSafetyErrorWith(/上限 10000（/));
  assert.throws(
    () => assertZipEntryCount(over.length, { maxEntries: 1_000_000 }),
    isZipSafetyErrorWith(/上限 10000（/),
  );
  // 只允许**收紧**：往下调的 maxEntries 依然生效
  assert.doesNotThrow(() => zipToBuffer(over.slice(0, 10), { maxEntries: 10 }));
  assert.throws(() => zipToBuffer(over.slice(0, 11), { maxEntries: 10 }), isZipSafetyErrorWith(/上限 10（/));
});

test('zip: 调高 maxEntries 后写出的产物仍能被默认解析器读回（写侧恒不高于读侧）', () => {
  const exactly = Array.from({ length: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries }, (_, i) => ({
    name: `p${i}.txt`,
    data: new Uint8Array(0),
  }));
  const buf = zipToBuffer(exactly, { maxEntries: 1_000_000 }); // 传入值被钳到 10_000
  assert.equal(parseZip(buf).names().length, DEFAULT_ZIP_SAFETY_LIMITS.maxEntries);
});

test('zip: EOCD 声明的条目数超限 → parseZip 先于中央目录遍历拒绝（读侧防线，样本不经写侧）', () => {
  const buf = buildRawZip([{ name: 'a.txt', data: Buffer.from('x') }], {
    eocdEntryCount: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries + 1,
  });
  assert.throws(() => parseZip(buf), isZipSafetyErrorWith(/条目数 10001 超过上限 10000/));
});

test('zip: zipToBuffer 条目数超限抛 ZipSafetyError（而不是 UInt16 溢出的裸 RangeError）', () => {
  const over = Array.from({ length: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries + 1 }, (_, i) => ({
    name: `f${i}.txt`,
    data: new Uint8Array(0),
  }));
  try {
    zipToBuffer(over);
    assert.fail('超限必须抛出');
  } catch (err) {
    assert.ok(err instanceof ZipSafetyError, `应为 ZipSafetyError，实际 ${(err as Error)?.constructor?.name}`);
    assert.ok(!(err instanceof RangeError), '不得是 Buffer 的裸 RangeError');
    assert.match((err as Error).message, /上限 10000/);
  }
});

test('zip: 恰好 10000 条可写出且能被默认解析器读回（读写上限一致）', () => {
  const exactly = Array.from({ length: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries }, (_, i) => ({
    name: `g${i}.txt`,
    data: new Uint8Array(0),
  }));
  const buf = zipToBuffer(exactly);
  assert.equal(parseZip(buf).names().length, DEFAULT_ZIP_SAFETY_LIMITS.maxEntries);
});

/* ---------------- t46：writeZip 流式 + 异步压缩 的格式与行为守卫 ---------------- */

/** 多形态夹具：嵌套路径 / 空文件 / 二进制 / 中文名 / 不可压缩数据 —— 覆盖布局的各类分支。 */
function writeZipFixture(): { name: string; data: Uint8Array }[] {
  return [
    { name: 'config/settings.json', data: Buffer.from(JSON.stringify({ version: 1, namespaces: {} })) },
    { name: 'a/b/c/deep.txt', data: Buffer.from('deep') },
    { name: 'empty.bin', data: new Uint8Array(0) },
    { name: '中文/名字.json', data: Buffer.from('{"k":"中文"}', 'utf8') },
    { name: 'bin/random.dat', data: Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 251)) },
  ];
}

test('zip(t46): writeZip 产物与 zipToBuffer **逐项等价**（流式改写不得改格式）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zip-w-'))
  try {
    const entries = writeZipFixture()
    const viaBuffer = zipToBuffer(entries)
    const outPath = path.join(tmp, 'out.zip')
    await writeZip(outPath, entries)
    const viaStream = await fs.readFile(outPath)
    // 容器尺寸一致（布局逐字节对齐），内容/条目名逐项一致（压缩流不得漂移）
    assert.equal(viaStream.length, viaBuffer.length, '两个写路径产出的 ZIP 长度必须一致')
    const a = parseZip(viaBuffer)
    const b = parseZip(viaStream)
    assert.deepEqual(b.names(), a.names())
    for (const name of a.names()) {
      assert.deepEqual(Buffer.from(b.readEntry(name)), Buffer.from(a.readEntry(name)), name + ' 内容必须一致')
    }
    // 默认解析器可读回（格式契约）
    assert.equal(b.names().length, entries.length)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('zip(t46): writeZip 受同一读侧条目数上限约束，且超限时不留下任何产物', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zip-wl-'))
  try {
    const over = Array.from({ length: DEFAULT_ZIP_SAFETY_LIMITS.maxEntries + 1 }, (_, i) => ({ name: `o${i}.txt`, data: new Uint8Array(0) }))
    const outPath = path.join(tmp, 'over.zip')
    await assert.rejects(() => writeZip(outPath, over, { maxEntries: 1_000_000 }), isZipSafetyErrorWith(/上限 10000（/))
    await assert.rejects(() => fs.stat(outPath), '超限必须在写任何字节前拒绝')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('zip(t46): writeZip 拒绝不安全条目名，且不留残留文件（原子发布）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zip-ws-'))
  try {
    const outPath = path.join(tmp, 'safe.zip')
    await assert.rejects(
      () => writeZip(outPath, [{ name: '../evil.txt', data: Buffer.from('x') }]),
      isZipSafetyErrorWith(/不安全的条目名/),
    )
    assert.deepEqual(await fs.readdir(tmp), [], '失败后目录里不得留下 tmp 或半成品')
    // 正常路径：可覆盖既有文件并原子发布
    await fs.writeFile(outPath, 'old-content')
    await writeZip(outPath, [{ name: 'k.txt', data: Buffer.from('v') }])
    assert.deepEqual(parseZip(await fs.readFile(outPath)).names(), ['k.txt'])
    assert.deepEqual(await fs.readdir(tmp), ['safe.zip'], '发布后不得留下 tmp')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

/* ---------------- 写侧预算复核（extras 计划 §3h / RT4-2） ---------------- */

test('zip(S3): planZipWrite 剔除压缩比超 200 的单元，剔除后包仍可被 parseZip 读回', async () => {
  // 2 MiB 全零 → deflate 后只剩几 KB，压缩比远超 maxRatio(200)，是读侧 accept() 必然拒绝的样本
  const bomb = new Uint8Array(2 * 1024 * 1024)
  const note = new TextEncoder().encode('hello extras')
  const session = new TextEncoder().encode('{"session":1}')
  const entries = [
    { name: 'extras/bomb.bin', data: bomb },
    { name: 'extras/notes.txt', data: note },
    { name: 'sessions/s1.jsonl', data: session },
  ]
  const unitOf = (name: string): string | undefined => (name.startsWith('extras/') ? name : undefined)
  const plan = await planZipWrite(entries, {}, unitOf)
  assert.deepEqual(
    plan.skipped.map((s) => [s.name, s.unit, s.reason]),
    [['extras/bomb.bin', 'extras/bomb.bin', 'ratio-too-high']],
    '超压缩比单元必须整块落 skipped，且原因是机器码',
  )
  assert.deepEqual(plan.kept.map((e) => e.name), ['extras/notes.txt', 'sessions/s1.jsonl'])
  // 按 exporter 的口径把清单写进 manifest（剥掉 extras/ 前缀），包必须仍能被默认解析器读回
  const manifest = {
    schemaVersion: 1,
    extrasSkipped: plan.skipped.map((s) => ({
      path: s.name.slice('extras/'.length), bytes: s.bytes, reason: s.reason,
    })),
  }
  const zip = zipToBuffer([
    ...plan.kept,
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
  ])
  const archive = parseZip(zip)
  assert.deepEqual(archive.names().sort(), ['extras/notes.txt', 'manifest.json', 'sessions/s1.jsonl'])
  const readBack = JSON.parse(Buffer.from(await archive.readEntry('manifest.json')).toString('utf8')) as {
    extrasSkipped: { path: string; reason: string }[]
  }
  assert.equal(readBack.extrasSkipped[0]?.path, 'bomb.bin')
  assert.equal(readBack.extrasSkipped[0]?.reason, 'ratio-too-high')
})

test('zip(S3): 不受预算约束的条目永不剔除，但仍计入累计量（否则别的分区吃满上限后 extras 仍被塞进包）', async () => {
  const bomb = new Uint8Array(2 * 1024 * 1024)
  const note = new TextEncoder().encode('hello')
  const entries = [
    { name: 'sessions/bomb.jsonl', data: bomb },
    { name: 'extras/note.txt', data: note },
  ]
  // 压缩后累计上限收紧到 1 字节：sessions 那条先把它吃满（但不被剔除），
  // extras 单元随即因 compressed-total-too-large 被剔除。
  const plan = await planZipWrite(entries, { maxCompressedBytes: 1 }, (name) =>
    (name.startsWith('extras/') ? name : undefined))
  assert.deepEqual(plan.kept.map((e) => e.name), ['sessions/bomb.jsonl'], '既有分区的条目一条都不许少')
  assert.equal(plan.skipped.length, 1)
  assert.equal(plan.skipped[0]?.reason, 'compressed-total-too-large')
})

test('zip(S3): 单文件超限与条目超限同样按单元剔除（单元原子）', async () => {
  const small = new TextEncoder().encode('x')
  const big = new TextEncoder().encode('0123456789')
  const planSingle = await planZipWrite(
    [{ name: 'extras/big.bin', data: big }, { name: 'extras/small.txt', data: small }],
    { maxSingleBytes: 4 },
    (name) => (name === 'extras/big.bin' || name === 'extras/small.txt' ? 'extras:unit' : undefined),
  )
  assert.equal(planSingle.skipped[0]?.reason, 'single-too-large')
  assert.deepEqual(planSingle.kept, [], '单元内一条超限 ⇒ 整单元不进包')

  const planCount = await planZipWrite(
    [{ name: 'extras/a.txt', data: small }, { name: 'extras/b.txt', data: small }],
    { maxEntries: 1 },
    (name) => (name.startsWith('extras/') ? 'extras:unit' : undefined),
  )
  assert.equal(planCount.skipped[0]?.reason, 'too-many-entries')
})

/* ---------------- 备份包专用限额（BUNDLE_ZIP_LIMITS = 2 GiB，2026-11 整包上限扩容） ---------------- */

test('zip(bundle): BUNDLE_ZIP_LIMITS 三个体积上限都是 2 GiB，条目数与压缩比仍取 DEFAULT', () => {
  assert.equal(BUNDLE_MAX_BYTES, 2 * 1024 * 1024 * 1024);
  assert.equal(BUNDLE_ZIP_LIMITS.maxTotalBytes, BUNDLE_MAX_TOTAL_BYTES);
  assert.equal(BUNDLE_MAX_TOTAL_BYTES, BUNDLE_MAX_BYTES + 64 * 1024 * 1024);
  assert.equal(BUNDLE_ZIP_LIMITS.maxCompressedBytes, BUNDLE_MAX_COMPRESSED_BYTES);
  assert.equal(BUNDLE_MAX_COMPRESSED_BYTES, BUNDLE_MAX_BYTES + 64 * 1024 * 1024);
  assert.equal(BUNDLE_ZIP_LIMITS.maxSingleBytes, BUNDLE_MAX_BYTES);
  // 三个体积上限都必须**高于** DEFAULT（改动前 500 / 200 / 100 MiB 会把 2 GiB 包拒在读侧）
  assert.ok(BUNDLE_MAX_BYTES > DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes!);
  assert.ok(BUNDLE_MAX_BYTES > DEFAULT_ZIP_SAFETY_LIMITS.maxCompressedBytes!);
  assert.ok(BUNDLE_MAX_BYTES > DEFAULT_ZIP_SAFETY_LIMITS.maxSingleBytes!);
  // zip bomb 防护不动：BUNDLE 不覆盖 maxEntries / maxRatio，合并后仍是 DEFAULT 的值
  const merged = { ...DEFAULT_ZIP_SAFETY_LIMITS, ...BUNDLE_ZIP_LIMITS };
  assert.equal(merged.maxEntries, 10_000);
  assert.equal(merged.maxRatio, 200);
  // DEFAULT 本身不得被这笔改动动过（市场包 / 恢复包 / 外部来源仍守原限）
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxTotalBytes, 500 * 1024 * 1024);
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxCompressedBytes, 200 * 1024 * 1024);
  assert.equal(DEFAULT_ZIP_SAFETY_LIMITS.maxSingleBytes, 100 * 1024 * 1024);
});

test('zip(bundle): 读侧三个体积闸门都由 limits 决定 —— 小阈值逐条拒绝，BUNDLE_ZIP_LIMITS 全部放行', () => {
  // 3 × 200 KiB 真随机块（crypto）：单条 200 KiB、累计 600 KiB、压缩后 ≈600 KiB（压缩比 ≈1，不撞 maxRatio）
  const entries = [1, 2, 3].map((n) => ({ name: `d/${n}.bin`, data: randomBytes(200 * 1024) }));
  const buf = zipToBuffer(entries);

  // ① 单条目闸门（readEntry 的 maxOutputLength）
  const single = parseZip(buf, { maxSingleBytes: 100 * 1024 });
  assert.throws(() => single.readEntry('d/1.bin'), isZipSafetyErrorWith(/解压失败/), '单条目超限必须拒读');

  // ② 累计解压闸门（跨条目累加；<= 通过、+1 字节越界即拒）
  const exact = parseZip(buf, { maxTotalBytes: 400 * 1024 });
  assert.equal(exact.readEntry('d/1.bin').length, 200 * 1024, '未越界的那一条必须先成功');
  assert.equal(exact.readEntry('d/2.bin').length, 200 * 1024, '恰好等于上限必须通过（> 才拒）');
  const total = parseZip(buf, { maxTotalBytes: 400 * 1024 - 1 });
  assert.equal(total.readEntry('d/1.bin').length, 200 * 1024, '未越界的那一条必须先成功');
  assert.throws(() => total.readEntry('d/2.bin'), isZipSafetyErrorWith(/解压总字节数超过上限/), '累加越界 1 字节必须拒绝');

  // ③ 压缩总量闸门（中央目录阶段，先于任何解压）
  assert.throws(
    () => parseZip(buf, { maxCompressedBytes: 1024 }),
    isZipSafetyErrorWith(/压缩数据总量超过上限/),
    '压缩总量超限必须在 parseZip 阶段拒绝',
  );

  // BUNDLE：同样三条全部通过，且逐字节读回
  const bundle = parseZip(buf, BUNDLE_ZIP_LIMITS);
  assert.equal(bundle.names().length, 3);
  let sum = 0;
  for (const name of bundle.names()) sum += bundle.readEntry(name).length;
  assert.equal(sum, 600 * 1024, 'BUNDLE 限额下累计 600 KiB 必须读得回');
});

test('zip(bundle): BUNDLE 不放宽压缩比 —— 2 MiB 全零条目仍按 zip bomb 拒绝', () => {
  const buf = zipToBuffer([{ name: 'zero.bin', data: new Uint8Array(2 * 1024 * 1024) }]);
  // 中央目录阶段通过（压缩后只有几 KB，压缩总量远低于 2 GiB）
  const archive = parseZip(buf, BUNDLE_ZIP_LIMITS);
  assert.throws(() => archive.readEntry('zero.bin'), isZipSafetyErrorWith(/压缩比/), '压缩比 200 上限不得随体积放宽');
});

test('zip: 同一条目重读只计入一次解压总量（Analyzer 完整性校验 + extractSections 会读两遍）', () => {
  // 400 KiB 一条、上限 500 KiB：若按「每次 readEntry 累加」，读第二遍就会误判超限。
  const entries = [
    { name: 's/a.bin', data: randomBytes(400 * 1024) },
    { name: 's/b.bin', data: randomBytes(400 * 1024) },
  ];
  const archive = parseZip(zipToBuffer(entries), { maxTotalBytes: 500 * 1024 });
  const first = archive.readEntry('s/a.bin');
  const second = archive.readEntry('s/a.bin');
  const third = archive.readEntry('s/a.bin');
  assert.deepEqual(Buffer.from(second), Buffer.from(first), '同一条目每次读到的字节必须一致');
  assert.deepEqual(Buffer.from(third), Buffer.from(first), '第三次读也不得漂移');
  assert.throws(() => archive.readEntry('s/b.bin'), /解压总字节数超过上限/u, '另一条目再读必须仍计入');
  // 逐条独立：三个条目 100 KiB、上限 250 KiB ⇒ 前两条过、第三条拒
  const tight = parseZip(
    zipToBuffer([{ name: 'x/1', data: randomBytes(100 * 1024) }, { name: 'x/2', data: randomBytes(100 * 1024) }, { name: 'x/3', data: randomBytes(100 * 1024) }]),
    { maxTotalBytes: 250 * 1024 },
  );
  tight.readEntry('x/1');
  tight.readEntry('x/2');
  assert.throws(() => tight.readEntry('x/3'), /解压总字节数超过上限/u);
});

test('zip: maxEntryUncompressed 只取最大条目，不解压', () => {
  const buf = zipToBuffer([
    { name: 's/a.bin', data: randomBytes(1000) },
    { name: 's/b.bin', data: randomBytes(5000) },
    { name: 's/c.bin', data: randomBytes(300) },
  ]);
  const archive = parseZip(buf, BUNDLE_ZIP_LIMITS);
  assert.equal(archive.maxEntryUncompressed, 5000);
  assert.equal(archive.declaredUncompressedTotal, 6300);
  const empty = parseZip(zipToBuffer([]), BUNDLE_ZIP_LIMITS);
  assert.equal(empty.maxEntryUncompressed, 0);
});
