/**
 * P0-1 单测：`verifyBackupZip` 的读侧限额（`V3-E-02`）。
 *
 * 问题：`backup-verify.ts` 用 `createHardenedZipParser()` 裸调 ⇒ 走 `DEFAULT_ZIP_SAFETY_LIMITS`
 * （解压累计 500 MiB / 压缩量 200 MiB / 单条目 100 MiB）。而本插件**自己的**备份包整包上限是 2 GiB
 * （`BUNDLE_ZIP_LIMITS`），于是「自己导出、自己校验」的大包被判 `CORRUPT` —— 用户看到的是
 * 「三个月前那个备份已经坏了」，实际只是校验器拿错了尺子。
 *
 * 修法：`createHardenedZipParser(BUNDLE_ZIP_LIMITS)`。外部来源（市场包 / 外部来源合成 / CLI 审计）
 * 仍守 DEFAULT，那条边界由 `tests/bundle-limits-wiring.test.ts` 的源码级守卫钉住。
 *
 * 四例与性质（**必须分开看**）：
 *  ① >500 MiB 合法包 ⇒ `OK`      —— **唯一红证**：改前必 `CORRUPT`（解压总量闸 zip.ts:941）
 *  ② 高压缩比合法包 ⇒ `OK`       —— 回归护栏：`maxRatio` 两侧都是 200，修复前后皆绿，**不是**红证
 *  ③ 真损坏包 ⇒ `CORRUPT`
 *  ④ 截断包 ⇒ `CORRUPT`；文件不存在 ⇒ `MISSING`
 *
 * 夹具一律用 `utils/zip.ts` 的 `writeZip` 真实构造（不 mock 压缩层）。
 *
 * ① 为什么是「6 × 90 MiB」而不是「1 × 520 MiB」：`ZipArchive.acceptMeta` 的判据顺序是
 * 尺寸 → CRC → **解压累计**（zip.ts:941）→ **压缩比**（zip.ts:947）。单条 520 MiB 会先在 inflate 处
 * 撞 `maxSingleBytes`（100 MiB），红因变成「单条目太大」而不是计划写的「总量超 500 MiB」；
 * 6 × 90 MiB 每条都在单条目闸之内，红因精确落在总量闸上。实测代价：约 2.4 s、峰值 RSS 约 896 MiB。
 *
 * ① 为什么还要掺随机字节：520 MiB 全零 deflate 后约 520 KiB（比值 ≈ 1024），会撞 `maxRatio = 200`
 * —— 那样即使把总量闸放宽到 BUNDLE 也仍然红。掺入不可压缩随机块把比值压到约 150，因果才成立。
 */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomFillSync } from 'node:crypto';

import { verifyBackupZip } from './backup-verify.ts';
import { writeZip } from '../utils/zip.ts';
import { buildChecksums } from '../utils/hashing.ts';
import { stringifyJsonSafe } from '../utils/json.ts';
import { buildManifest, CHECKSUMS_FILE, MANIFEST_FILE } from '../schema/manifest.ts';
import type { Manifest } from '../schema/types.ts';
import type { ZipWriteEntry } from '../utils/zip.ts';

const MIB = 1024 * 1024;

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-p01-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function enc(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, 'utf8'));
}

/** 构造 manifest（skills 分区开启，条目落在 custom/skills/ 下，避免「声明分区无条目」告警） */
function makeManifest(): Manifest {
  const sections = {
    settings: false, ui: false, providers: false, plugins: false, mcp: false, prompts: false,
    skills: true, agentPresets: false, agentInstructions: false, workspaces: false,
    pluginFiles: false, credentialsStatus: false, secrets: false, sessions: false, self: false,
  } as Manifest['sections'];
  return buildManifest({
    exporterVersion: '0.1.58',
    dshVersion: 'test',
    platform: process.platform,
    arch: process.arch,
    sections,
    containsSecrets: false,
    encrypted: false,
    encryption: null,
    exportedAt: '2026-12-05T00:00:00.000Z',
  });
}

/**
 * 低压缩比载荷：零填充 + 均匀掺入不可压缩随机块。
 * 目的：让 deflate 比值落在 `maxRatio`（200）以内，使「体积闸」成为唯一的红因。
 */
function buildLowRatioPayload(bytes: number, randomBytes: number): Buffer {
  const buf = Buffer.alloc(bytes);
  const blocks = 8;
  const blockSize = Math.floor(randomBytes / blocks);
  for (let i = 0; i < blocks; i++) {
    const at = Math.floor((bytes / blocks) * i) + (i === 0 ? 0 : 1024);
    randomFillSync(buf, at, blockSize);
  }
  return buf;
}

/** 写出结构完整的备份 ZIP：数据条目 + checksums（覆盖数据条目）+ manifest */
async function writeBackupZip(zipPath: string, dataEntries: ZipWriteEntry[]): Promise<void> {
  const table = buildChecksums(dataEntries);
  await writeZip(zipPath, [
    ...dataEntries,
    { name: CHECKSUMS_FILE, data: enc(stringifyJsonSafe(table, { space: 2 })) },
    { name: MANIFEST_FILE, data: enc(JSON.stringify(makeManifest(), null, 2)) },
  ]);
}

/* ---------------- ① 唯一红证 ---------------- */

describe('backup-verify', { concurrency: true }, () => {
test('P0-1 ① 大于 500 MiB 的合法备份包 ⇒ OK（改前 DEFAULT 解压总量闸判 CORRUPT）', async () => {
  await withTmp(async (dir) => {
    const zipPath = path.join(dir, 'big-bundle.zip');
    const entryBytes = 90 * MIB;
    const entries: ZipWriteEntry[] = [];
    for (let i = 0; i < 6; i++) {
      entries.push({ name: `custom/skills/big-${i}.bin`, data: buildLowRatioPayload(entryBytes, 512 * 1024) });
    }
    const totalBytes = entries.reduce((sum, e) => sum + e.data.length, 0);
    await writeBackupZip(zipPath, entries);

    // 夹具自检：三条前提不成立时，下面那条 verdict 断言的红因就与计划写的机理不符
    assert.ok(totalBytes > 500 * MIB, `夹具解压总量必须越过 DEFAULT 500 MiB，实际 ${(totalBytes / MIB).toFixed(1)} MiB`);
    assert.ok(entryBytes < 100 * MIB, '每条必须小于 DEFAULT 单条目 100 MiB，否则红因落在 maxSingleBytes 而非总量闸');
    const stat = await fs.stat(zipPath);
    const ratio = totalBytes / stat.size;
    assert.ok(ratio < 200, `夹具压缩比 ${ratio.toFixed(1)} 必须小于 maxRatio(200)，否则改后仍被 ratioExceeded 拒`);

    // 夹具本体已落盘，先松引用，避免把「构造期」内存算进校验峰值
    entries.length = 0;

    const result = await verifyBackupZip(zipPath);
    assert.equal(
      result.verdict,
      'OK',
      '自家 2 GiB 级备份包必须用自家读侧限额校验；实际判为 ' + result.verdict + '：' + result.errors.join(' | '),
    );
    assert.deepEqual(result.errors, [], '合法包不得产生 errors');
  });
});

/* ---------------- ② 回归护栏（不是红证） ---------------- */

test('P0-1 ② 高压缩比合法包 ⇒ OK（回归护栏：maxRatio 两侧都是 200，修复前后皆绿）', async () => {
  await withTmp(async (dir) => {
    const zipPath = path.join(dir, 'high-ratio.zip');
    const payload = buildLowRatioPayload(20 * MIB, 128 * 1024);
    await writeBackupZip(zipPath, [{ name: 'custom/skills/ratio.bin', data: payload }]);

    const stat = await fs.stat(zipPath);
    const ratio = payload.length / stat.size;
    // 前提：这确实是个「高压缩比」包（否则用例空转），且仍在上限 200 之内
    assert.ok(ratio > 50, `夹具应具备高压缩比，实际 ${ratio.toFixed(1)}`);
    assert.ok(ratio < 200, `夹具压缩比 ${ratio.toFixed(1)} 必须小于 maxRatio(200)`);

    const result = await verifyBackupZip(zipPath);
    assert.equal(result.verdict, 'OK', '高压缩比但合法的包必须 OK：' + result.errors.join(' | '));
    assert.deepEqual(result.errors, []);
  });
});

/* ---------------- ③ 真损坏 ---------------- */

test('P0-1 ③ 真损坏包（压缩流里翻一个字节）⇒ CORRUPT', async () => {
  await withTmp(async (dir) => {
    const zipPath = path.join(dir, 'corrupt.zip');
    await writeBackupZip(zipPath, [{ name: 'custom/skills/a.md', data: enc('# skill A\n') }]);

    // writeZip 布局：本地文件头 30 B + 条目名 + 压缩数据（无 extra 字段）。
    // 名字长 18 ⇒ 数据从偏移 48 起；翻它第 4 个字节，落在 deflate 流内部。
    const bytes = await fs.readFile(zipPath);
    const nameLen = Buffer.byteLength('custom/skills/a.md', 'utf8');
    const dataStart = 30 + nameLen;
    assert.ok(bytes.length > dataStart + 8, '夹具过小，偏移假设不成立');
    bytes[dataStart + 4] = bytes[dataStart + 4]! ^ 0xff;
    await fs.writeFile(zipPath, bytes);

    const result = await verifyBackupZip(zipPath);
    assert.equal(result.verdict, 'CORRUPT', '损坏的包绝不能判 OK');
    assert.ok(result.errors.length > 0, '损坏必须给出至少一条 errors');
  });
});

/* ---------------- ④ 截断 / 缺失 ---------------- */

test('P0-1 ④ 截断包 ⇒ CORRUPT；文件不存在 ⇒ MISSING（两种语义必须分开）', async () => {
  await withTmp(async (dir) => {
    const zipPath = path.join(dir, 'truncated.zip');
    await writeBackupZip(zipPath, [
      { name: 'custom/skills/a.md', data: enc('# skill A\n') },
      { name: 'custom/skills/b.md', data: enc('# skill B\n') },
    ]);

    // 砍掉尾部的中央目录 / EOCD ⇒ 结构不完整（不是「文件不在」）
    const bytes = await fs.readFile(zipPath);
    await fs.writeFile(zipPath, bytes.subarray(0, Math.floor(bytes.length * 0.6)));

    const truncated = await verifyBackupZip(zipPath);
    assert.equal(
      truncated.verdict,
      'CORRUPT',
      '截断包在实现里走 parseZip 的 EOCD 判定 ⇒ CORRUPT；MISSING 只留给 ENOENT / 非普通文件（backup-verify.ts:149-159）',
    );

    const absent = await verifyBackupZip(path.join(dir, 'not-there.zip'));
    assert.equal(absent.verdict, 'MISSING', '不存在的文件必须是 MISSING（与「损坏」区分）');
  });
});
});
