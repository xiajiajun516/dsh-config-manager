/**
 * `dcm audit` / `dcm audit --compare` 的编排层测试（真临时目录，不放桩）。
 *
 * 这一份盯的是**对外行为**：人读摘要说什么、`--json` 打得开不开（必须过 `parseAuditReport`）、
 * `--out` 才写文件、`--deep` 的摘要侧车、`--compare` 的四桶与三种退出码。
 * 纯函数对比的语义在 `audit-compare.test.ts`；适配器在 `audit-fs-node.test.ts`（RT19-5：分文件）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runAuditCommand } from './audit.ts';
import type { AuditHashSidecar, AuditIo } from './audit.ts';
import { parseAuditReport } from '../schema/audit-report.ts';
import type { AuditReport } from '../schema/audit-report.ts';
import type { CoverageEntry } from '../schema/coverage-map.ts';
import { SECTION_IDS } from '../schema/section-registry.ts';
import type { SectionId } from '../schema/types.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { stringifyJsonSafe } from '../utils/json.ts';

interface Capture {
  io: AuditIo;
  out: string[];
  err: string[];
}

function capture(): Capture {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { log: (line: string) => out.push(line), error: (line: string) => err.push(line) }, out, err };
}

async function withTmp(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dcm-audit-cli-'));
  try {
    await run(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

/** 一个像样的 DSH home：共享载体、时区配置、provider 凭据、会话目录、敏感文件 */
async function seedHome(home: string): Promise<void> {
  await fsp.mkdir(path.join(home, 'sessions', 'logs'), { recursive: true });
  await fsp.mkdir(path.join(home, 'providers'), { recursive: true });
  await fsp.mkdir(path.join(home, 'profiles', 'api'), { recursive: true });
  await fsp.writeFile(path.join(home, 'settings.yaml'), 'theme: dark\n');
  await fsp.writeFile(path.join(home, 'cordis.patch.yml'), 'plugins: []\n');
  await fsp.writeFile(path.join(home, 'providers', 'credentials.json'), '{"token":"x"}\n');
  await fsp.writeFile(path.join(home, 'sessions', 'logs', 'a.jsonl'), '{"seq":0}\n');
  await fsp.writeFile(path.join(home, 'profiles', 'api', 'settings.yaml'), 'theme: light\n');
}

/** 目录树快照（名字 + 类型 + 尺寸 + mtime），用来证明「只读」不是嘴上说说 */
async function tree(dir: string): Promise<string[]> {
  const rows: string[] = [];
  async function walk(rel: string): Promise<void> {
    const abs = rel === '' ? dir : path.join(dir, ...rel.split('/'));
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    for (const entry of entries) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const st = await fsp.lstat(path.join(dir, ...childRel.split('/')));
      const kind = entry.isSymbolicLink() ? 'l' : entry.isDirectory() ? 'd' : 'f';
      rows.push(`${childRel}:${kind}:${st.size}:${st.mtimeMs}`);
      if (entry.isDirectory()) await walk(childRel);
    }
  }
  await walk('');
  return rows.sort();
}

function sectionsRecord(covered: readonly SectionId[] = []): AuditReport['sections'] {
  const out = {} as AuditReport['sections'];
  for (const id of SECTION_IDS) out[id] = { covered: covered.includes(id) };
  return out;
}

function fixtureReport(entries: CoverageEntry[]): AuditReport {
  const buckets = { covered: 0, skipped: 0, unknown: 0, dynamic: 0 };
  let bytes = 0;
  for (const entry of entries) {
    buckets[entry.bucket] += 1;
    bytes += entry.sizeBytes ?? 0;
  }
  return {
    schemaVersion: 1,
    createdAt: '2026-11-24T00:00:00.000Z',
    home: '<dsh-home>',
    partial: false,
    totals: { entries: entries.length, bytes, unscanned: [] },
    buckets,
    sections: sectionsRecord(['settings']),
    entries,
  };
}

async function writeJson(target: string, payload: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, stringifyJsonSafe(payload, { space: 2 }), 'utf8');
}

test('T-01 人读摘要：四桶计数 + 关键告警 + partial 口径都要说清', async () => {
  await withTmp(async (dir) => {
    await seedHome(dir);
    const cap = capture();
    const code = await runAuditCommand({ home: dir, profile: 'web' }, cap.io, {});
    assert.equal(code, 0);
    const text = cap.out.join('\n');
    assert.match(text, /覆盖 covered \d+/u);
    assert.match(text, /跳过 skipped \d+/u);
    assert.match(text, /未知 unknown \d+/u);
    assert.match(text, /动态 dynamic \d+/u);
    assert.match(text, /sessions 未纳入/u);
    assert.match(text, /告警：/u);
    assert.match(text, /条目 \d+/u);
    // 没有 --out 时必须明确告诉用户「只在内存里」
    assert.match(text, /--out <path>/u);
  });
});

test('T-02 --json：输出必须过 parseAuditReport，home 缺省折成 <dsh-home>；--absolute 才给绝对路径', async () => {
  await withTmp(async (dir) => {
    await seedHome(dir);

    const masked = capture();
    assert.equal(await runAuditCommand({ home: dir, json: true }, masked.io, {}), 0);
    assert.equal(masked.out.length, 1, '--json 只应打一份 JSON');
    const parsed = parseAuditReport(masked.out[0]!);
    assert.ok(parsed.ok, '自己产出的 --json 必须能被严格校验器读回');
    if (parsed.ok) {
      assert.equal(parsed.report.home, '<dsh-home>');
      assert.ok(parsed.report.entries.some((entry) => entry.relPath === 'settings.yaml'));
      assert.ok(parsed.report.totals.entries > 0);
    }

    const absolute = capture();
    assert.equal(await runAuditCommand({ home: dir, json: true, absolute: true }, absolute.io, {}), 0);
    const parsedAbsolute = parseAuditReport(absolute.out[0]!);
    assert.ok(parsedAbsolute.ok);
    if (parsedAbsolute.ok) assert.equal(parsedAbsolute.report.home, path.resolve(dir));
  });
});

test('T-03 只读：没有 --out 时目录树逐项不变（名字/尺寸/mtime 都比）', async () => {
  await withTmp(async (dir) => {
    await seedHome(dir);
    const before = await tree(dir);
    assert.equal(await runAuditCommand({ home: dir, json: true }, capture().io, {}), 0);
    assert.equal(await runAuditCommand({ home: dir }, capture().io, {}), 0);
    assert.deepEqual(await tree(dir), before);
  });
});

test('T-04 --out：目录自动建、报告落盘且可读回；人读摘要点名写了什么', async () => {
  await withTmp(async (dir) => {
    await seedHome(dir);
    const outPath = path.join(dir, '.tmp', 'nested', 'audit.json');
    const cap = capture();
    assert.equal(await runAuditCommand({ home: dir, out: outPath }, cap.io, {}), 0);
    assert.match(cap.out.join('\n'), /已写入/u);
    const parsed = parseAuditReport(await fsp.readFile(outPath, 'utf8'));
    assert.ok(parsed.ok);
    if (parsed.ok) assert.equal(parsed.report.home, '<dsh-home>');
  });
});

test('T-05 --out --deep：摘要侧车写 <out>.hashes.json，sha256 与本地现算一致', async () => {
  await withTmp(async (dir) => {
    await seedHome(dir);
    const outPath = path.join(dir, 'audit.json');
    const cap = capture();
    assert.equal(await runAuditCommand({ home: dir, out: outPath, deep: true }, cap.io, {}), 0);
    const sidecar = JSON.parse(await fsp.readFile(`${outPath}.hashes.json`, 'utf8')) as AuditHashSidecar;
    assert.equal(sidecar.kind, 'dcm-audit-hashes');
    assert.equal(sidecar.schemaVersion, 1);
    assert.equal(sidecar.algorithm, 'sha256');
    assert.equal(sidecar.truncation, null);
    const expected = sha256Hex(await fsp.readFile(path.join(dir, 'settings.yaml')));
    assert.equal(sidecar.files['settings.yaml'], expected);
    assert.equal(sidecar.unreadable.length, 0);
  });
});

test('T-06 --compare：四桶计数 + 结构化输出（带侧车时同尺寸也能判内容）', async () => {
  await withTmp(async (dir) => {
    const leftPath = path.join(dir, 'a.json');
    const rightPath = path.join(dir, 'b.json');
    const changedPath = 'providers/credentials.json';
    await writeJson(leftPath, fixtureReport([
      { relPath: 'gone.txt', bucket: 'covered', sizeBytes: 5, mtimeMs: 1, contentUnverified: true },
      { relPath: 'same.txt', bucket: 'covered', sizeBytes: 8, mtimeMs: 1, contentUnverified: true },
      { relPath: changedPath, bucket: 'covered', sizeBytes: 12, mtimeMs: 1, contentUnverified: true },
    ]));
    await writeJson(rightPath, fixtureReport([
      { relPath: 'new.txt', bucket: 'covered', sizeBytes: 3, mtimeMs: 1, contentUnverified: true },
      { relPath: 'same.txt', bucket: 'covered', sizeBytes: 8, mtimeMs: 1, contentUnverified: true },
      { relPath: changedPath, bucket: 'covered', sizeBytes: 12, mtimeMs: 1, contentUnverified: true },
    ]));
    const hashA = 'c'.repeat(64);
    const hashB = 'd'.repeat(64);
    await writeJson(`${leftPath}.hashes.json`, { kind: 'dcm-audit-hashes', schemaVersion: 1, algorithm: 'sha256', home: '<dsh-home>', files: { 'same.txt': hashA, [changedPath]: hashA }, truncation: null, unreadable: [] });
    await writeJson(`${rightPath}.hashes.json`, { kind: 'dcm-audit-hashes', schemaVersion: 1, algorithm: 'sha256', home: '<dsh-home>', files: { 'same.txt': hashA, [changedPath]: hashB }, truncation: null, unreadable: [] });

    const human = capture();
    assert.equal(await runAuditCommand({ compare: [leftPath, rightPath] }, human.io, {}), 0);
    const text = human.out.join('\n');
    assert.match(text, /added 1 · removed 1 · changed 1 · unchanged 1 · 未知 0/u);
    assert.match(text, /\+ added（右有左无）/u);
    assert.match(text, /~ changed（可证差异）/u);
    assert.match(text, /内容变了/u);

    const json = capture();
    assert.equal(await runAuditCommand({ compare: [leftPath, rightPath], json: true }, json.io, {}), 0);
    const payload = JSON.parse(json.out[0]!) as { counts: Record<string, number>; changed: Array<{ relPath: string; reasons: string[] }> };
    assert.deepEqual(payload.counts, { added: 1, removed: 1, changed: 1, unchanged: 1, unknown: 0 });
    assert.deepEqual(payload.changed[0]!.reasons, ['content']);
    assert.equal(payload.changed[0]!.relPath, changedPath);
  });
});

test('T-07 --compare 没有侧车：同尺寸只进「未知」，并说清为什么', async () => {
  await withTmp(async (dir) => {
    const leftPath = path.join(dir, 'a.json');
    const rightPath = path.join(dir, 'b.json');
    const rows: CoverageEntry[] = [{ relPath: 'same.txt', bucket: 'covered', sizeBytes: 8, mtimeMs: 1, contentUnverified: true }];
    await writeJson(leftPath, fixtureReport(rows));
    await writeJson(rightPath, fixtureReport(rows));
    const cap = capture();
    assert.equal(await runAuditCommand({ compare: [leftPath, rightPath] }, cap.io, {}), 0);
    const text = cap.out.join('\n');
    assert.match(text, /摘要可用：左 0 条 \/ 右 0 条/u);
    assert.match(text, /无法判内容/u);
    assert.match(text, /changed 0/u);
  });
});

test('T-08 退出码：报告不是 JSON → 2；文件不在 → 1；体检根不在 → 1', async () => {
  await withTmp(async (dir) => {
    const broken = path.join(dir, 'broken.json');
    await fsp.writeFile(broken, '{ not json', 'utf8');
    const good = path.join(dir, 'good.json');
    await writeJson(good, fixtureReport([]));

    const brokenCap = capture();
    assert.equal(await runAuditCommand({ compare: [good, broken] }, brokenCap.io, {}), 2);
    assert.match(brokenCap.err.join('\n'), /不是合法的体检报告/u);

    const missingCap = capture();
    assert.equal(await runAuditCommand({ compare: [good, path.join(dir, 'nope.json')] }, missingCap.io, {}), 1);
    assert.match(missingCap.err.join('\n'), /读不到/u);

    const noHome = capture();
    assert.equal(await runAuditCommand({ home: path.join(dir, 'no-such-home') }, noHome.io, {}), 1);
    assert.match(noHome.err.join('\n'), /体检根目录读不到/u);
  });
});

test('T-09 --deep 没配 --out：摘要没出口，必须在 stderr 说清（不静默丢能力）', async () => {
  await withTmp(async (dir) => {
    await seedHome(dir);
    const cap = capture();
    assert.equal(await runAuditCommand({ home: dir, deep: true }, cap.io, {}), 0);
    assert.match(cap.err.join('\n'), /摘要只在 --out 时落侧车/u);
    assert.match(cap.out.join('\n'), /--deep 已算摘要/u);
  });
});
