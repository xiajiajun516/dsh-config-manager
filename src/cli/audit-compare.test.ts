/**
 * `compareAuditReports()` 的纯函数测试（零 I/O、零桩：只喂报告对象）。
 *
 * 口径（对应计划 §3h / §3d.7 与用户 S6 要求）：
 *  - 四桶 `added` / `removed` / `changed` / `unchanged`；
 *  - `changed` 的 content 档只在**两侧都有摘要**时才可能成立；
 *  - 同尺寸 + 没有摘要 ⇒ `unchanged` + `unknowns`（点名「无摘要，无法判内容」），绝不冒充 changed；
 *  - `mtime` 不参与判定（跨机解压不还原 mtime，拿它当判据会把每台机器都报成 changed）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { compareAuditReports } from './audit-compare.ts';
import type { AuditReport } from '../schema/audit-report.ts';
import type { CoverageEntry } from '../schema/coverage-map.ts';

function file(relPath: string, sizeBytes: number, extra: Partial<CoverageEntry> = {}): CoverageEntry {
  return { relPath, bucket: 'covered', sizeBytes, mtimeMs: 1_700_000_000_000, contentUnverified: true, ...extra };
}

/** 夹具报告：buckets/totals 由条目现算，sections 用不到（compare 不读它） */
function report(entries: CoverageEntry[], overrides: Partial<AuditReport> = {}): AuditReport {
  const buckets = { covered: 0, skipped: 0, unknown: 0, dynamic: 0 };
  let bytes = 0;
  for (const entry of entries) {
    buckets[entry.bucket] += 1;
    bytes += entry.sizeBytes ?? 0;
  }
  return {
    schemaVersion: 1,
    createdAt: '2026-11-24T00:00:00.000Z',
    home: '/home/u/.dsh',
    partial: false,
    totals: { entries: entries.length, bytes, unscanned: [] },
    buckets,
    sections: {} as AuditReport['sections'],
    entries,
    ...overrides,
  };
}

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

test('C-01 四桶：右有左无 → added，左有右无 → removed，其余按变更与否归桶', () => {
  const left = report([file('a.txt', 10), file('b.txt', 20)]);
  const right = report([file('b.txt', 20), file('c.txt', 30)]);
  const diff = compareAuditReports(left, right);
  assert.deepEqual(diff.added.map((row) => row.relPath), ['c.txt']);
  assert.deepEqual(diff.removed.map((row) => row.relPath), ['a.txt']);
  assert.deepEqual(diff.unchanged, ['b.txt']);
  assert.deepEqual(diff.changed, []);
  // b.txt 同尺寸且没有摘要 ⇒ 进未知（不是 changed，也不冒充「确认相同」）
  assert.deepEqual(diff.unknowns.map((row) => row.relPath), ['b.txt']);
  assert.deepEqual(diff.counts, { added: 1, removed: 1, changed: 0, unchanged: 1, unknown: 1 });
});

test('C-02 同尺寸且两侧都没有摘要 ⇒ unchanged + 未知（no-hash），绝不进 changed', () => {
  const left = report([file('same.txt', 64)]);
  const right = report([file('same.txt', 64)]);
  const diff = compareAuditReports(left, right);
  assert.deepEqual(diff.changed, []);
  assert.deepEqual(diff.unchanged, ['same.txt']);
  assert.equal(diff.unknowns.length, 1);
  assert.equal(diff.unknowns[0]!.code, 'no-hash');
  assert.match(diff.unknowns[0]!.note, /无法判内容/u);
  assert.deepEqual(diff.hashes, { left: 0, right: 0 });
});

test('C-03 同尺寸 + 两侧都有摘要 ⇒ 摘要不同进 changed[content]，相同进 unchanged', () => {
  const left = report([file('x.json', 64), file('y.json', 64)]);
  const right = report([file('x.json', 64), file('y.json', 64)]);
  const diff = compareAuditReports(left, right, {
    leftHashes: { 'x.json': HASH_A, 'y.json': HASH_A },
    rightHashes: { 'x.json': HASH_B, 'y.json': HASH_A },
  });
  assert.deepEqual(diff.changed.map((row) => row.relPath), ['x.json']);
  assert.deepEqual(diff.changed[0]!.reasons, ['content']);
  assert.deepEqual(diff.unchanged, ['y.json']);
  assert.deepEqual(diff.unknowns, []);
  assert.deepEqual(diff.hashes, { left: 2, right: 2 });
});

test('C-04 尺寸不同 ⇒ changed[size]；两侧都有摘要时以摘要为准（content）', () => {
  const sizeDiff = compareAuditReports(report([file('s.txt', 10)]), report([file('s.txt', 11)]));
  assert.deepEqual(sizeDiff.changed.map((row) => row.reasons), [['size']]);

  const withHashes = compareAuditReports(
    report([file('s.txt', 10)]),
    report([file('s.txt', 11)]),
    { leftHashes: { 's.txt': HASH_A }, rightHashes: { 's.txt': HASH_B } },
  );
  assert.deepEqual(withHashes.changed.map((row) => row.reasons), [['content']]);
});

test('C-05 结构差异各自成因：bucket / section / skip / coverage', () => {
  const left = report([
    file('a', 1),
    { relPath: 'b', bucket: 'skipped', skipCode: 'sensitive' },
    file('c', 1, { sectionId: 'settings' }),
    file('d', 1, { coverage: 'full' }),
  ]);
  const right = report([
    { relPath: 'a', bucket: 'skipped', skipCode: 'unreadable' },
    { relPath: 'b', bucket: 'skipped', skipCode: 'unreadable' },
    file('c', 1, { sectionId: 'prompts' }),
    file('d', 1, { coverage: 'partial' }),
  ]);
  const diff = compareAuditReports(left, right);
  const byPath = new Map(diff.changed.map((row) => [row.relPath, row.reasons]));
  assert.deepEqual(byPath.get('a'), ['bucket', 'skip']);
  assert.deepEqual(byPath.get('b'), ['skip']);
  assert.deepEqual(byPath.get('c'), ['section']);
  assert.deepEqual(byPath.get('d'), ['coverage']);
});

test('C-06 reasons 顺序固定为 bucket/section/skip/coverage/size/content', () => {
  const left = report([file('all', 10, { sectionId: 'settings' })]);
  const right = report([{ relPath: 'all', bucket: 'skipped', skipCode: 'unreadable', coverage: 'partial' }]);
  const diff = compareAuditReports(left, right);
  assert.equal(diff.changed.length, 1);
  // 右侧不再是 covered ⇒ 文件档（size/content）不参与；结构档按固定顺序输出。
  assert.deepEqual(diff.changed[0]!.reasons, ['bucket', 'section', 'skip', 'coverage']);
});

test('C-07 mtime 变化不产生 changed（跨机不还原 mtime）', () => {
  const left = report([file('m.txt', 12, { mtimeMs: 1 })]);
  const right = report([file('m.txt', 12, { mtimeMs: 42 })]);
  const diff = compareAuditReports(left, right);
  assert.deepEqual(diff.changed, []);
  assert.deepEqual(diff.unchanged, ['m.txt']);
});

test('C-08 一侧有尺寸、另一侧是结构行 ⇒ unknown(no-size)；两侧都没尺寸的结构行不算未知', () => {
  const left = report([{ relPath: 'n.txt', bucket: 'covered', sizeBytes: 5, contentUnverified: true }]);
  const right = report([{ relPath: 'n.txt', bucket: 'covered', contentUnverified: true }]);
  const diff = compareAuditReports(left, right);
  assert.deepEqual(diff.changed, []);
  assert.equal(diff.unknowns.length, 1);
  assert.equal(diff.unknowns[0]!.code, 'no-size');

  // 两侧都没有尺寸 = 结构行（例如 sessions 那一行），没有内容可比，不该冒充「未知」
  const structuralLeft = report([{ relPath: 'sessions', bucket: 'covered', coverage: 'partial' }]);
  const structuralRight = report([{ relPath: 'sessions', bucket: 'covered', coverage: 'partial' }]);
  const structural = compareAuditReports(structuralLeft, structuralRight);
  assert.deepEqual(structural.unknowns, []);
  assert.deepEqual(structural.unchanged, ['sessions']);
});

test('C-09 输出按 relPath 升序（输入乱序也稳定）', () => {
  const left = report([file('z', 1), file('b', 1), file('m', 1)]);
  const right = report([file('a', 1), file('y', 1)]);
  const diff = compareAuditReports(left, right);
  assert.deepEqual(diff.added.map((row) => row.relPath), ['a', 'y']);
  assert.deepEqual(diff.removed.map((row) => row.relPath), ['b', 'm', 'z']);
});

test('C-10 空报告对空报告：四桶全空、counts 归零', () => {
  const diff = compareAuditReports(report([]), report([]));
  assert.deepEqual(diff.counts, { added: 0, removed: 0, changed: 0, unchanged: 0, unknown: 0 });
  assert.deepEqual(diff.unknowns, []);
  assert.deepEqual(diff.hashes, { left: 0, right: 0 });
});

test('C-11 单侧摘要不算「可判」：另一侧没有摘要仍进未知', () => {
  const diff = compareAuditReports(report([file('h.txt', 8)]), report([file('h.txt', 8)]), {
    leftHashes: { 'h.txt': HASH_A },
  });
  assert.deepEqual(diff.changed, []);
  assert.equal(diff.unknowns[0]?.code, 'no-hash');
  assert.deepEqual(diff.hashes, { left: 1, right: 0 });
});
