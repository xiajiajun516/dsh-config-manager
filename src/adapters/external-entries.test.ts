/**
 * P2（导入内存）：文件后端 ZIP + 超大条目落盘旁路。
 *
 * 覆盖：
 *  ① `openZipFile` 与内存后端 `parseZip` 对同一包给出同一份元数据 / 同一批字节（逐字节相等）；
 *  ② 流式三入口（`readEntryStream` / `readEntryToFile` / `readEntryDigest`）与 `readEntry` 等价；
 *  ③ 文件后端仍守 `maxSingleBytes`（解压超限即抛，不是「落盘就放过」）；
 *  ④ 旁路条目的六态判定只按 `contentHash` 比（`data` 是空的），Apply 走磁盘内容 —— 不能把空 data 写出去；
 *  ⑤ 峰值估算：落盘条目不计入内存项，导出侧不带单条目系数。
 *
 * 阈值：真实阈值 64 MiB 无法在单测里构造（正是它要防的东西），所以旁路路径直接喂 `externalEntries`，
 * 由 analyzer 侧的单测（bundle-memory / analyzer）负责「什么时候进旁路」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { openZipFile, parseZip, writeZip } from '../utils/zip.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { EXTERNAL_ENTRY_THRESHOLD, estimateExportPeakBytes, estimateStreamedImportPeakBytes } from '../core/bundle-memory.ts';
import { SkillsAdapter } from './skills.ts';
import { makeContext, makeImportContext } from './test-helpers.ts';
import type { FileEntry } from '../schema/types.ts';

async function makeTempDir(): Promise<string> {
  return await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-p2-'));
}

async function buildZip(dir: string): Promise<{ zipPath: string; a: Uint8Array; b: Uint8Array }> {
  const a = Buffer.from('hello zip file back end');
  const b = Buffer.alloc(200_000);
  for (let i = 0; i < b.length; i += 1) b[i] = (i * 31) % 251;
  const zipPath = path.join(dir, 'bundle.zip');
  await writeZip(zipPath, [
    { name: 'config/settings.json', data: Buffer.from('{"version":1}') },
    { name: 'custom/skills/a.bin', data: a },
    { name: 'custom/agent-presets/b.bin', data: b },
  ]);
  return { zipPath, a, b };
}

test('openZipFile 与 parseZip 元数据/字节逐项一致（文件后端不读整包）', async () => {
  const dir = await makeTempDir();
  try {
    const { zipPath, a, b } = await buildZip(dir);
    const raw = await fs.readFile(zipPath);
    const memory = parseZip(raw);
    const file = openZipFile(zipPath);

    assert.equal(file.isFileBacked, true);
    assert.equal(memory.isFileBacked, false);
    assert.deepEqual(file.names(), memory.names());
    assert.deepEqual(file.entries(), memory.entries());
    assert.equal(file.declaredUncompressedTotal, memory.declaredUncompressedTotal);
    assert.equal(file.maxEntryUncompressed, memory.maxEntryUncompressed);

    for (const name of memory.names()) {
      assert.deepEqual(Buffer.from(file.readEntry(name)), Buffer.from(memory.readEntry(name)), name);
    }
    assert.deepEqual(Buffer.from(file.readEntry('custom/skills/a.bin')), a);
    assert.deepEqual(Buffer.from(file.readEntry('custom/agent-presets/b.bin')), b);

    // ② 流式三入口与内存字节等价
    const chunks: Buffer[] = [];
    for await (const chunk of file.readEntryStream('custom/agent-presets/b.bin')) chunks.push(Buffer.from(chunk));
    assert.deepEqual(Buffer.concat(chunks), Buffer.from(b));

    const outPath = path.join(dir, 'out.bin');
    const written = await file.readEntryToFile('custom/agent-presets/b.bin', outPath);
    assert.equal(written.size, b.length);
    assert.equal(written.sha256, sha256Hex(b));
    assert.deepEqual(await fs.readFile(outPath), Buffer.from(b));

    const digest = await file.readEntryDigest('custom/skills/a.bin');
    assert.equal(digest.size, a.length);
    assert.equal(digest.sha256, sha256Hex(a));

    // 重读不重复计入累计（countedEntries 只记首次）
    await file.readEntryDigest('custom/skills/a.bin');
    assert.equal(file.declaredUncompressedTotal, memory.declaredUncompressedTotal);

    assert.throws(() => file.readEntry('missing.bin'), /ZIP 中不存在条目/u);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('文件后端仍守 maxSingleBytes：流式解压超限即抛（不是落盘就放过）', async () => {
  const dir = await makeTempDir();
  try {
    const { zipPath } = await buildZip(dir);
    const limits = { maxSingleBytes: 100_000 };
    const file = openZipFile(zipPath, limits);
    const outPath = path.join(dir, 'too-big.bin');
    await assert.rejects(() => file.readEntryToFile('custom/agent-presets/b.bin', outPath), /解压/u);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/* ---------------- ④ 旁路条目：判定只看 hash，写入用磁盘内容 ---------------- */

function externalFile(dir: string, bytes: Uint8Array): string {
  const p = path.join(dir, 'external.bin');
  fsSync.writeFileSync(p, bytes);
  return p;
}

function bundleFile(bytes: Uint8Array): FileEntry {
  return { relativePath: 'a.bin', data: new Uint8Array(0), contentHash: sha256Hex(bytes) };
}

test('旁路条目：本机一致 ⇒ Skip / 不一致 ⇒ Conflict / 本机没有 ⇒ Create', async () => {
  const dir = await makeTempDir();
  const bytes = Buffer.from('payload bytes for external entry');
  try {
    const ext = externalFile(dir, bytes);
    const adapter = new SkillsAdapter();
    const target = makeContext('win32', '/home/u');
    const files = [bundleFile(bytes)];
    const externalEntries = new Map([['a.bin', { path: ext, size: bytes.length }]]);
    const ctx = makeImportContext(target, new Map([['skills', { version: 1, files }]]), { externalEntries });

    // 本机没有 ⇒ Create（空 data 不能让它误判成「本机有且一致」）
    const create = await adapter.analyzeImport({ version: 1, files }, ctx);
    assert.equal(create[0]?.kind, 'Create');

    // 本机一致 ⇒ Skip
    await target.fs.writeFile('skills/a.bin', bytes);
    const skip = await adapter.analyzeImport({ version: 1, files }, ctx);
    assert.equal(skip[0]?.kind, 'Skip');

    // 本机不一致 ⇒ Conflict
    await target.fs.writeFile('skills/a.bin', Buffer.from('different content'));
    const conflict = await adapter.analyzeImport({ version: 1, files }, ctx);
    assert.equal(conflict[0]?.kind, 'Conflict');

    // Apply 必须写磁盘内容，不能写空 data
    const item = create[0]!;
    await target.fs.writeFile('skills/a.bin', Buffer.from('stale'));
    await adapter.applyItem(item, ctx);
    const written = await target.fs.readFile('skills/a.bin');
    assert.deepEqual(Buffer.from(written ?? new Uint8Array(0)), Buffer.from(bytes));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('旁路条目：目标位置拿不到真实路径且体积超大 ⇒ 硬失败（绝不整读进内存）', async () => {
  const dir = await makeTempDir();
  const bytes = Buffer.from('x');
  try {
    const ext = externalFile(dir, bytes);
    const adapter = new SkillsAdapter();
    const target = makeContext('linux', '/home/u');
    const files = [bundleFile(new Uint8Array(0))];
    // 声明尺寸超过阈值：真实文件只有 1 字节也无关 —— 闸门看的是旁路声明的 size。
    const externalEntries = new Map([
      ['a.bin', { path: ext, size: EXTERNAL_ENTRY_THRESHOLD + 1 }],
    ]);
    const ctx = makeImportContext(target, new Map([['skills', { version: 1, files }]]), { externalEntries });
    const plan = await adapter.analyzeImport({ version: 1, files }, ctx);
    await assert.rejects(
      () => adapter.applyItem(plan[0]!, ctx),
      /超大文件|流式写盘|MiB/u,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/* ---------------- ⑤ 峰值估算 ---------------- */

test('峰值估算：落盘条目只算「一条峰值」，导出侧不加单条目系数', () => {
  const small = 1000;
  const oneBig = 2 * 1024 ** 3;
  const streamed = estimateStreamedImportPeakBytes([small, oneBig]);
  // 小条目和 + min(2 GiB, 64 MiB) * 2 + 余量 ⇒ 远小于 2 GiB，绝不随大条目线性增长
  assert.ok(streamed > small);
  assert.ok(streamed < 512 * 1024 * 1024, String(streamed));

  const many = estimateStreamedImportPeakBytes([oneBig, oneBig * 2, oneBig * 3]);
  assert.equal(many, streamed - small, '多个大条目只留一条的解码峰值');
  assert.equal(estimateStreamedImportPeakBytes([]), 4 * 64 * 1024 * 1024);

  // 导出侧：收集字节 + 最大单文件（deflate 输出与其同量级），不再乘 3.5
  assert.equal(estimateExportPeakBytes(1000, 400), 1400);
  assert.equal(estimateExportPeakBytes(1000, 0), 1000);
});

/* ---------------- 阶段 B（审计 F3 / F4）：写回原子性与占用文案 ---------------- */

test('F4：旁路条目写盘走「同目录 tmp + rename」，不留残片、内容逐字节正确', async () => {
  const dir = await makeTempDir();
  const bytes = Buffer.alloc(300_000, 7);
  try {
    const home = path.join(dir, 'home');
    await fs.mkdir(home, { recursive: true });
    const ext = externalFile(dir, bytes);
    const adapter = new SkillsAdapter();
    // 目标根用**真实目录**：只有 homeDir 真的存在，applyItem 才走 copyFile 这条旁路
    const target = makeContext('win32', home);
    const files = [bundleFile(bytes)];
    const externalEntries = new Map([['a.bin', { path: ext, size: bytes.length }]]);
    const ctx = makeImportContext(target, new Map([['skills', { version: 1, files }]]), { externalEntries });
    const plan = await adapter.analyzeImport({ version: 1, files }, ctx);
    await adapter.applyItem(plan[0]!, ctx);

    const written = await fs.readFile(path.join(home, 'skills', 'a.bin'));
    assert.deepEqual(written, bytes, '写出的必须是完整字节');
    const leftovers = (await fs.readdir(path.join(home, 'skills'))).filter((name) => name.includes('.cm-import-'));
    assert.deepEqual(leftovers, [], 'tmp 必须被 rename 掉，不许把半截文件留在目录里');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('F3：目标被占用（Windows EPERM）→ 报「被占用」而不是裸 errno，且不写坏原文件', async () => {
  const dir = await makeTempDir();
  try {
    const bytes = Buffer.from('payload');
    const adapter = new SkillsAdapter();
    const target = makeContext('win32', '/home/u');
    const files = [{ relativePath: 'a.bin', data: bytes, contentHash: sha256Hex(bytes) }];
    const ctx = makeImportContext(target, new Map([['skills', { version: 1, files }]]));
    const plan = await adapter.analyzeImport({ version: 1, files }, ctx);

    const err = Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    (target.fs as { writeFile: (rel: string, data: Uint8Array) => Promise<void> }).writeFile = async () => {
      throw err;
    };
    await assert.rejects(
      () => adapter.applyItem(plan[0]!, ctx),
      /占用/u,
      '占用必须翻译成用户能动作的文案（关掉 DSH 再重试），不许只抛 operation not permitted',
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
