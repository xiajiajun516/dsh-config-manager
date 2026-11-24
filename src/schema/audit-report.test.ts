import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAuditReport } from './audit-report.ts';
import type { AuditReport } from './audit-report.ts';
import { SECTION_IDS } from './section-registry.ts';
import type { SectionId } from './types.ts';

function baseline(): AuditReport {
  const sections = Object.fromEntries(SECTION_IDS.map((id) => [id, { covered: id !== 'extras' }])) as Record<
    SectionId,
    { covered: boolean; partialCoverage?: boolean }
  >;
  sections['workspaces'] = { covered: true, partialCoverage: true };
  return {
    schemaVersion: 1,
    createdAt: '2026-11-24T00:00:00.000Z',
    home: '/home/u/.dsh',
    partial: false,
    totals: { entries: 3, bytes: 4096, unscanned: [] },
    buckets: { covered: 1, skipped: 1, unknown: 1, dynamic: 0 },
    sections,
    entries: [
      { relPath: 'sessions/a.jsonl', bucket: 'covered', sectionId: 'sessions', sizeBytes: 10, mtimeMs: 1, coverage: 'full', contentUnverified: true },
      { relPath: 'profiles/work/cordis.patch.yml', bucket: 'skipped', skipCode: 'otherProfile' },
      { relPath: '.env', bucket: 'unknown' },
    ],
  };
}

function mutate(patch: (report: Record<string, unknown>) => void): string {
  const report = baseline() as unknown as Record<string, unknown>;
  patch(report);
  return JSON.stringify(report);
}

test('parser：合法报告原样接受（含 partial / partialReason / 可选 entry 字段）', () => {
  const res = parseAuditReport(JSON.stringify(baseline()));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  const report = res.report;
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.partial, false);
  assert.equal(report.partialReason, undefined);
  assert.deepEqual(report.totals, { entries: 3, bytes: 4096, unscanned: [] });
  assert.equal(report.entries.length, 3);
  assert.equal(report.entries[0]?.skipCode, undefined);
  assert.equal(report.entries[1]?.skipCode, 'otherProfile');
  assert.equal(report.sections.extras.covered, false);
  assert.equal(report.sections.workspaces.partialCoverage, true);
  assert.deepEqual(Object.keys(report.sections).sort(), [...SECTION_IDS].sort());
});

test('parser：预算触顶的报告（partial + partialReason + unscanned）可接受', () => {
  const text = mutate((report) => {
    report['partial'] = true;
    report['partialReason'] = 'budget';
    report['totals'] = { entries: 2, bytes: 1, unscanned: ['storages/', 'market/cache/'] };
  });
  const res = parseAuditReport(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.report.partialReason, 'budget');
  assert.deepEqual(res.report.totals.unscanned, ['storages/', 'market/cache/']);
});

test('parser：最小 entry（只有 relPath + bucket）接受', () => {
  const text = mutate((report) => {
    report['entries'] = [{ relPath: 'x/y.txt', bucket: 'dynamic' }];
  });
  const res = parseAuditReport(text);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(res.report.entries[0], { relPath: 'x/y.txt', bucket: 'dynamic' });
});

test('parser：拒绝——顶层形状/schemaVersion/时间/home/partial/partialReason', () => {
  const cases: [string, string][] = [
    ['非 JSON', 'not json at all {'],
    ['空串', '   '],
    ['JSON 数组', JSON.stringify([baseline()])],
    ['JSON null', 'null'],
    ['schemaVersion=2', mutate((r) => { r['schemaVersion'] = 2; })],
    ['schemaVersion 缺省', mutate((r) => { delete r['schemaVersion']; })],
    ['createdAt 不可解析', mutate((r) => { r['createdAt'] = 'yesterday'; })],
    ['createdAt 非字符串', mutate((r) => { r['createdAt'] = 123; })],
    ['home 缺失', mutate((r) => { delete r['home']; })],
    ['partial 非布尔', mutate((r) => { r['partial'] = 'yes'; })],
    ['partialReason 未知值', mutate((r) => { r['partialReason'] = 'timeout'; })],
  ];
  for (const [name, text] of cases) {
    assert.deepEqual(parseAuditReport(text), { ok: false, code: 'audit-invalid' }, name);
  }
});

test('parser：拒绝——totals 形状', () => {
  const cases: [string, (r: Record<string, unknown>) => void][] = [
    ['totals 非对象', (r) => { r['totals'] = [1, 2]; }],
    ['entries 负数', (r) => { r['totals'] = { entries: -1, bytes: 0, unscanned: [] }; }],
    ['bytes 小数', (r) => { r['totals'] = { entries: 0, bytes: 1.5, unscanned: [] }; }],
    ['unscanned 非字符串数组', (r) => { r['totals'] = { entries: 0, bytes: 0, unscanned: [1] }; }],
  ];
  for (const [name, patch] of cases) {
    assert.equal(parseAuditReport(mutate(patch)).ok, false, name);
  }
});

test('parser：拒绝——buckets 必须恰好四个键且都是非负整数', () => {
  const cases: [string, (r: Record<string, unknown>) => void][] = [
    ['缺 dynamic', (r) => { r['buckets'] = { covered: 0, skipped: 0, unknown: 0 }; }],
    ['多一个键', (r) => { r['buckets'] = { covered: 0, skipped: 0, unknown: 0, dynamic: 0, other: 0 }; }],
    ['值非数字', (r) => { r['buckets'] = { covered: '0', skipped: 0, unknown: 0, dynamic: 0 }; }],
    ['值负数', (r) => { r['buckets'] = { covered: 0, skipped: -1, unknown: 0, dynamic: 0 }; }],
  ];
  for (const [name, patch] of cases) {
    assert.deepEqual(parseAuditReport(mutate(patch)), { ok: false, code: 'audit-invalid' }, name);
  }
});

test('parser：拒绝——sections 必须覆盖每个分区（缺一个/多一个/形状不对都不行）', () => {
  const cases: [string, (r: Record<string, unknown>) => void][] = [
    ['缺 extras', (r) => {
      const sections = { ...(r['sections'] as Record<string, unknown>) };
      delete sections['extras'];
      r['sections'] = sections;
    }],
    ['多一个未知分区', (r) => {
      r['sections'] = { ...(r['sections'] as Record<string, unknown>), timeMachine: { covered: true } };
    }],
    ['covered 非布尔', (r) => {
      r['sections'] = { ...(r['sections'] as Record<string, unknown>), sessions: { covered: 'yes' } };
    }],
    ['partialCoverage 非布尔', (r) => {
      r['sections'] = { ...(r['sections'] as Record<string, unknown>), sessions: { covered: true, partialCoverage: 1 } };
    }],
    ['sections 非对象', (r) => { r['sections'] = []; }],
  ];
  for (const [name, patch] of cases) {
    assert.deepEqual(parseAuditReport(mutate(patch)), { ok: false, code: 'audit-invalid' }, name);
  }
});

test('parser：拒绝——entries 的 bucket/skipCode/sectionId/数值/多余字段', () => {
  const cases: [string, unknown][] = [
    ['entries 非数组', { relPath: 'x', bucket: 'covered' }],
    ['entry 非对象', ['x']],
    ['relPath 为空', [{ relPath: '', bucket: 'covered' }]],
    ['bucket 未知值', [{ relPath: 'x', bucket: 'maybe' }]],
    ['skipCode 未知值', [{ relPath: 'x', bucket: 'skipped', skipCode: 'because' }]],
    ['sectionId 未知值', [{ relPath: 'x', bucket: 'covered', sectionId: 'timeMachine' }]],
    ['sizeBytes 小数', [{ relPath: 'x', bucket: 'covered', sizeBytes: 1.5 }]],
    ['mtimeMs 负数', [{ relPath: 'x', bucket: 'covered', mtimeMs: -1 }]],
    ['coverage 未知值', [{ relPath: 'x', bucket: 'covered', coverage: 'most' }]],
    ['contentUnverified 非布尔', [{ relPath: 'x', bucket: 'covered', contentUnverified: 'no' }]],
    ['多余字段', [{ relPath: 'x', bucket: 'covered', secretBytes: 'AA==' }]],
  ];
  for (const [name, entries] of cases) {
    assert.deepEqual(parseAuditReport(mutate((r) => { r['entries'] = entries; })), { ok: false, code: 'audit-invalid' }, name);
  }
});

test('parser：永不抛异常（坏输入一律 audit-invalid）', () => {
  const inputs = ['{', '[]', '{"schemaVersion":1}', '{"schemaVersion":"1"}', '{"a":{"b":{"c":[]}}}'];
  for (const text of inputs) {
    const res = parseAuditReport(text);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'audit-invalid');
  }
});
