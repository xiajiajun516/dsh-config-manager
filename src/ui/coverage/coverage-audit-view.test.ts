/**
 * coverage-audit-view 测试：体检报告 → 界面模型（三桶 / 部分覆盖 / 分页 / 跳过原因 / 四桶对比）。
 *
 * 钉住的三条判定（与实现文件头一一对应）：
 *  ① 没数据说「未知」，绝不说 0；
 *  ② `dynamic` 单列，不并进 `unknown`；
 *  ③ 报告级部分覆盖 ≠ 条目级部分覆盖。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUCKET_LABEL_KEYS,
  COMPARE_BUCKET_ORDER,
  COMPARE_TITLE_KEYS,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  SKIP_CODE_LABEL_KEYS,
  SKIP_CODE_ORDER,
  buildCompareView,
  buildCoverageSummary,
  coverageHeadlineCount,
  buildEntryRows,
  computePageSlice,
  summarizeSkips,
  totalOfThreeBuckets,
} from './coverage-audit-view.ts';
import { uiEn, uiZh } from '../i18n/i18n.ts';
import type { CoverageEntry, SkipCode } from '../../schema/coverage-map.ts';

/** 冻结的 13 个 SkipCode（与 `src/schema/coverage-map.ts` 的联合逐字一致；schema 侧不导出运行时数组） */
const EXPECTED_SKIP_CODES: readonly SkipCode[] = [
  'sensitive',
  'too-large',
  'budget',
  'unreadable',
  'symlink',
  'nodeModules',
  'otherProfile',
  'cache',
  'log',
  'tmp',
  'dotGit',
  'envOverride',
  'sameContent',
];

function assertKeyInDictionaries(key: string): void {
  assert.equal(typeof (uiZh as Record<string, string>)[key], 'string', `zh 字典缺键 ${key}`);
  assert.equal(typeof (uiEn as Record<string, string>)[key], 'string', `en 字典缺键 ${key}`);
  assert.notEqual((uiZh as Record<string, string>)[key], '', `zh 文案不能为空：${key}`);
  assert.notEqual((uiEn as Record<string, string>)[key], '', `en 文案不能为空：${key}`);
}

/* ---------------- 三桶 + dynamic ---------------- */

test('三桶计数各就各位：dynamic 单列，绝不并进 unknown', () => {
  const summary = buildCoverageSummary({
    partial: false,
    totals: { entries: 12, bytes: 4096, unscanned: [] },
    buckets: { covered: 5, skipped: 3, unknown: 1, dynamic: 3 },
    entries: [],
  });
  assert.equal(summary.state, 'ready');
  assert.deepEqual(summary.buckets.map((row) => row.bucket), ['covered', 'skipped', 'unknown']);
  assert.deepEqual(summary.buckets.map((row) => row.count.count), [5, 3, 1]);
  assert.deepEqual(summary.buckets.map((row) => row.labelKey), [
    'coverageAudit.covered',
    'coverageAudit.skipped',
    'coverageAudit.unknown',
  ]);
  assert.equal(summary.dynamic.count.count, 3);
  assert.equal(summary.dynamic.count.known, true);
  // 三桶合计 = 9：若 dynamic 被并进 unknown，这里会变成 12。
  assert.equal(totalOfThreeBuckets(summary).count, 9);
  assert.equal(summary.entries.count, 12);
  assert.equal(summary.incomplete, false);
});

test('没数据说「未知」不是 0：缺 buckets / 缺 totals 一律 known:false', () => {
  const summary = buildCoverageSummary({});
  assert.equal(summary.state, 'ready');
  for (const row of summary.buckets) {
    assert.equal(row.count.known, false, `${row.bucket} 不该被编造成 0`);
    assert.equal(row.count.count, null);
  }
  assert.equal(summary.dynamic.count.known, false);
  assert.equal(summary.entries.known, false);
  assert.equal(summary.entries.count, null);
  assert.equal(summary.bytes.known, false);
  assert.equal(totalOfThreeBuckets(summary).known, false);
});

test('空态：没跑过体检 = not-run，与「跑过但零条目」分开', () => {
  const notRun = buildCoverageSummary(null);
  assert.equal(notRun.state, 'not-run');
  assert.equal(notRun.detailed, false);
  assert.equal(notRun.incomplete, false);
  assert.equal(notRun.partial, false);
  assert.equal(notRun.buckets[0]?.count.known, false);

  const empty = buildCoverageSummary({
    buckets: { covered: 0, skipped: 0, unknown: 0, dynamic: 0 },
    totals: { entries: 0, bytes: 0, unscanned: [] },
    entries: [],
  });
  assert.equal(empty.state, 'ready');
  assert.equal(empty.buckets[0]?.count.count, 0);
  assert.equal(empty.buckets[0]?.count.known, true);
  assert.equal(empty.detailed, true);
  assert.equal(empty.incomplete, false);
});

/* ---------------- 部分覆盖 ---------------- */

test('partial：报告级给原因键，未扫描目录与条目级部分覆盖分别计数', () => {
  const summary = buildCoverageSummary({
    partial: true,
    partialReason: 'budget',
    totals: { entries: 2, bytes: 10, unscanned: ['cache', 'logs'] },
    buckets: { covered: 1, skipped: 1, unknown: 0, dynamic: 0 },
    entries: [
      { relPath: 'a.ts', bucket: 'covered', coverage: 'partial', sectionId: 'settings' },
      { relPath: 'b.ts', bucket: 'skipped', skipCode: 'sensitive', contentUnverified: true },
    ],
  });
  assert.equal(summary.partial, true);
  assert.equal(summary.partialReasonKey, 'coverageAudit.budget');
  assert.deepEqual(summary.unscanned, ['cache', 'logs']);
  // 报告级 partial 与条目级 partial 是两件事：这里分别是 true 与 1 条。
  assert.equal(summary.partialEntries.count, 1);
  assert.equal(summary.contentUnverifiedEntries.count, 1);
  // b.ts 没有 sectionId ⇒ 未归属。
  assert.equal(summary.unownedEntries.count, 1);
  assert.equal(summary.incomplete, true);
  assert.deepEqual(summary.notices, [
    'coverageAudit.partial',
    'coverageAudit.unscanned',
    'coverageAudit.partialEntries',
    'coverageAudit.contentUnverified',
  ]);
});

test('partial 无 budget 原因时回落通用键；非 partial 时为 null', () => {
  assert.equal(buildCoverageSummary({ partial: true }).partialReasonKey, 'coverageAudit.partial');
  assert.equal(
    buildCoverageSummary({ partial: true, partialReason: 'something-new' }).partialReasonKey,
    'coverageAudit.partial',
  );
  assert.equal(buildCoverageSummary({ partial: false }).partialReasonKey, null);
});

/* ---------------- 分页边界 ---------------- */

test('分页：空表 / 正好一页 / 超一页三种边界', () => {
  const empty = computePageSlice({ total: 0 });
  assert.deepEqual(
    [empty.size, empty.page, empty.pageCount, empty.hasPrev, empty.hasNext],
    [0, 1, 0, false, false],
  );
  assert.equal(empty.rangeKey, 'coverageAudit.page.empty');
  assert.deepEqual(empty.rangeParams, { from: 0, to: 0, total: 0 });

  const exact = computePageSlice({ total: 200, limit: 200, offset: 0 });
  assert.deepEqual(
    [exact.size, exact.pageCount, exact.firstIndex, exact.lastIndex, exact.hasNext, exact.hasPrev],
    [200, 1, 1, 200, false, false],
  );
  assert.equal(exact.rangeKey, 'coverageAudit.page.range');

  const over = computePageSlice({ total: 201, limit: 200, offset: 0 });
  assert.equal(over.hasNext, true);
  assert.equal(over.page, 1);
  const second = computePageSlice({ total: 201, limit: 200, offset: 200 });
  assert.deepEqual(
    [second.size, second.page, second.pageCount, second.hasPrev, second.hasNext, second.firstIndex, second.lastIndex],
    [1, 2, 2, true, false, 201, 201],
  );
});

test('分页：缺省 limit 与夹取如实回传（不静默改写调用方的输入）', () => {
  const dflt = computePageSlice({ total: 1000 });
  assert.equal(dflt.limit, DEFAULT_PAGE_LIMIT);
  assert.equal(dflt.limitClamped, false);

  const tooBig = computePageSlice({ total: 1000, limit: 5000 });
  assert.equal(tooBig.limit, MAX_PAGE_LIMIT);
  assert.equal(tooBig.limitClamped, true);

  const nonPositive = computePageSlice({ total: 10, limit: 0 });
  assert.equal(nonPositive.limit, 1);
  assert.equal(nonPositive.limitClamped, true);

  const pastEnd = computePageSlice({ total: 10, limit: 5, offset: 999 });
  assert.equal(pastEnd.offset, 10);
  assert.equal(pastEnd.offsetClamped, true);
  assert.equal(pastEnd.size, 0);
  assert.equal(pastEnd.page, 2, '续页到底落在最后一页，不出现不存在的第 3 页');
  assert.equal(pastEnd.hasNext, false);
  assert.equal(pastEnd.hasPrev, true);
});

test('分页：负数 / 非有限值一律夹成安全值', () => {
  const negative = computePageSlice({ total: -5, offset: -3, limit: Number.NaN });
  assert.equal(negative.total, 0);
  assert.equal(negative.offset, 0);
  assert.equal(negative.limit, DEFAULT_PAGE_LIMIT);
  assert.equal(negative.size, 0);
});

/* ---------------- SkipCode 全枚举 ---------------- */

test('SkipCode 13 个全枚举都有字典键，且键真的在 zh/en 两本字典里', () => {
  assert.equal(EXPECTED_SKIP_CODES.length, 13);
  assert.deepEqual([...SKIP_CODE_ORDER].sort(), [...EXPECTED_SKIP_CODES].sort());
  assert.deepEqual(Object.keys(SKIP_CODE_LABEL_KEYS).sort(), [...EXPECTED_SKIP_CODES].sort());
  for (const code of EXPECTED_SKIP_CODES) {
    assertKeyInDictionaries(SKIP_CODE_LABEL_KEYS[code]);
  }
});

test('桶与对比四桶的标题键都在字典里', () => {
  for (const key of Object.values(BUCKET_LABEL_KEYS)) assertKeyInDictionaries(key);
  for (const key of Object.values(COMPARE_TITLE_KEYS)) assertKeyInDictionaries(key);
  assert.deepEqual([...COMPARE_BUCKET_ORDER], ['added', 'removed', 'changed', 'unchanged']);
});

test('视图模型吐出的每一个键都能在字典里取到', () => {
  const summary = buildCoverageSummary({
    partial: true,
    partialReason: 'budget',
    totals: { entries: 1, bytes: 1, unscanned: ['a'] },
    buckets: { covered: 1, skipped: 1, unknown: 0, dynamic: 0 },
    entries: [{ relPath: 'x', bucket: 'skipped', skipCode: 'cache' }],
  });
  const compare = buildCompareView({});
  const keys: Array<string | null> = [
    summary.titleKey,
    ...summary.buckets.map((row) => row.labelKey),
    summary.dynamic.labelKey,
    summary.partialReasonKey,
    summary.scopeNoteKey,
    ...summary.notices,
    computePageSlice({ total: 1 }).rangeKey,
    computePageSlice({ total: 0 }).rangeKey,
    summarizeSkips([{ relPath: 'x', bucket: 'skipped', skipCode: 'cache' }]).titleKey,
    summarizeSkips([{ relPath: 'x', bucket: 'skipped', skipCode: 'cache' }], { scope: 'full' }).titleKey,
    compare.titleKey,
    compare.unknowns.titleKey,
    ...compare.groups.map((group) => group.titleKey),
    compare.emptyKey,
  ];
  for (const key of keys) {
    if (key === null) continue;
    assertKeyInDictionaries(key);
  }
});

/* ---------------- 跳过原因聚合 ---------------- */

test('跳过原因：明细缺失 → 13 行全未知，不冒充 0', () => {
  const summary = summarizeSkips(undefined);
  assert.equal(summary.detailed, false);
  assert.equal(summary.rows.length, 13);
  assert.deepEqual(summary.rows.map((row) => row.code), [...SKIP_CODE_ORDER]);
  for (const row of summary.rows) {
    assert.equal(row.count.known, false);
    assert.equal(row.count.count, null);
  }
  assert.equal(summary.unattributed.known, false);
});

test('跳过原因：只列出现过的，按条数降序；无 skipCode 的计入 unattributed', () => {
  const entries: CoverageEntry[] = [
    { relPath: 'a', bucket: 'skipped', skipCode: 'cache' },
    { relPath: 'b', bucket: 'skipped', skipCode: 'cache' },
    { relPath: 'c', bucket: 'skipped', skipCode: 'sensitive' },
    { relPath: 'd', bucket: 'skipped' },
    { relPath: 'e', bucket: 'covered' },
  ];
  const summary = summarizeSkips(entries);
  assert.equal(summary.detailed, true);
  assert.deepEqual(summary.rows.map((row) => row.code), ['cache', 'sensitive']);
  assert.deepEqual(summary.rows.map((row) => row.count.count), [2, 1]);
  assert.equal(summary.unattributed.count, 1);
  assert.equal(summary.unattributed.known, true);
});

test('跳过原因：明细回来了但确实没有跳过项 → 空数组（真 0）', () => {
  const summary = summarizeSkips([]);
  assert.equal(summary.detailed, true);
  assert.deepEqual(summary.rows, []);
  assert.equal(summary.unattributed.count, 0);
  assert.equal(summary.unattributed.known, true);
});

test('统计范围：宿主切过的 entries 默认按「当前页」标注，全量必须显式声明', () => {
  // 宿主回的 entries 是 offset/limit 切片 ⇒ 缺省不许冒充全量
  const pageScoped = summarizeSkips([{ relPath: 'a', bucket: 'skipped', skipCode: 'cache' }]);
  assert.equal(pageScoped.scope, 'page');
  assert.equal(pageScoped.titleKey, 'coverageAudit.group.skipsPage');

  const fullScoped = summarizeSkips([{ relPath: 'a', bucket: 'skipped', skipCode: 'cache' }], { scope: 'full' });
  assert.equal(fullScoped.scope, 'full');
  assert.equal(fullScoped.titleKey, 'coverageAudit.group.skips');

  // 明细缺失时计数全未知，标题不带「仅当前页」的限定语
  assert.equal(summarizeSkips(undefined).titleKey, 'coverageAudit.group.skips');
});

test('统计范围：条目级计数缺省标注「只覆盖当前页」，全量时不再提示', () => {
  const report = {
    totals: { entries: 2, bytes: 10, unscanned: [] },
    buckets: { covered: 2, skipped: 0, unknown: 0, dynamic: 0 },
    entries: [{ relPath: 'a', bucket: 'covered' as const, coverage: 'partial' as const }],
  };

  const pageScoped = buildCoverageSummary(report);
  assert.equal(pageScoped.entriesScope, 'page');
  assert.equal(pageScoped.scopeNoteKey, 'coverageAudit.page.scopeNote');

  const fullScoped = buildCoverageSummary({ ...report, entriesScope: 'full' });
  assert.equal(fullScoped.entriesScope, 'full');
  assert.equal(fullScoped.scopeNoteKey, null);

  // 没有明细 ⇒ 条目级计数全未知，不需要再补一条「只覆盖当前页」
  assert.equal(buildCoverageSummary({ totals: report.totals, buckets: report.buckets }).scopeNoteKey, null);
});

/* ---------------- 条目行 ---------------- */

test('条目行：全量明细按绝对偏移切页，跳过原因走键，缺省值不编造 0', () => {
  const entries: CoverageEntry[] = Array.from({ length: 5 }, (_, index) => ({
    relPath: `f${index}.ts`,
    bucket: 'covered',
  }));
  const slice = computePageSlice({ total: 5, limit: 2, offset: 2 });
  const rows = buildEntryRows(entries, slice, { entriesScope: 'full' });
  assert.deepEqual(rows.map((row) => row.relPath), ['f2.ts', 'f3.ts']);
  assert.equal(rows[0]?.bucketKey, 'coverageAudit.covered');
  assert.equal(rows[0]?.skipKey, null);
  assert.equal(rows[0]?.sizeBytes, null);
  assert.equal(rows[0]?.sectionId, null);
  assert.deepEqual(buildEntryRows(undefined, slice), []);
});

test('条目行：宿主已切好的一页不再按绝对偏移切（第 2 页起不许假空态）', () => {
  // 宿主对 offset=400&limit=200 只会回那 200 条；entries[0] 就是本页第一条
  const page: CoverageEntry[] = Array.from({ length: 200 }, (_, index) => ({
    relPath: `p${index}.ts`,
    bucket: 'skipped',
    skipCode: 'cache',
  }));
  const slice = computePageSlice({ total: 1000, limit: 200, offset: 400 });
  const rows = buildEntryRows(page, slice);
  assert.equal(rows.length, 200, '把「已经是本页」当全量再切一次会返回 0 行，被误读成「这页没有条目」');
  assert.equal(rows[0]?.relPath, 'p0.ts');
  assert.equal(rows[0]?.skipKey, 'coverageAudit.skip.cache');
});

test('条目行：skipped 桶带 skipCode 时给键，partial/unverified 如实透传', () => {
  const entries: CoverageEntry[] = [
    { relPath: 'a', bucket: 'skipped', skipCode: 'too-large', coverage: 'partial', contentUnverified: true },
  ];
  const rows = buildEntryRows(entries, computePageSlice({ total: 1 }));
  assert.equal(rows[0]?.skipKey, 'coverageAudit.skip.tooLarge');
  assert.equal(rows[0]?.partial, true);
  assert.equal(rows[0]?.unverified, true);
});

/* ---------------- 对比四桶 + unknowns ---------------- */

test('对比四桶：added/removed/changed/unchanged，unknowns 单独一组', () => {
  const view = buildCompareView({
    added: [{ relPath: 'a.ts', hash: 'h1' }],
    // 计划 §3c 的命名 → 归一成 removed
    missing: [{ relPath: 'b.ts', hash: 'h2' }],
    // 计划 §3c 的命名 → 归一成 changed 且带体积变化标记
    resized: [{ relPath: 'c.ts', hash: 'h3' }],
    changed: [{ relPath: 'd.ts', hash: 'h4' }],
    unchanged: [{ relPath: 'e.ts', hash: 'h5' }],
    unknowns: [{ relPath: 'f.ts' }],
  });
  assert.deepEqual(view.groups.map((group) => group.bucket), ['added', 'removed', 'changed', 'unchanged']);
  assert.deepEqual(view.groups.map((group) => group.count.count), [1, 1, 2, 1]);
  assert.deepEqual(
    view.groups[2]?.rows.map((row) => [row.relPath, row.sizeChanged]),
    [['d.ts', false], ['c.ts', true]],
    '行序 = 输入序：changed 在前、resized 别名在后（不重排，避免上游顺序被静默改写）',
  );
  assert.equal(view.unknowns.count.count, 1);
  assert.equal(view.unknowns.rows[0]?.unverified, true);
  assert.equal(view.differences, 4);
  assert.equal(view.unverifiable, true);
  assert.equal(view.clean, false);
  assert.equal(view.emptyKey, null);
});

test('对比：null = 没做过对比 → 全未知，绝不说「没有差异」', () => {
  const view = buildCompareView(null);
  assert.equal(view.differences, null);
  assert.equal(view.clean, false);
  assert.equal(view.emptyKey, null);
  for (const group of view.groups) {
    assert.equal(group.count.known, false);
    assert.equal(group.count.count, null);
    assert.deepEqual(group.rows, []);
    assert.equal(group.empty, false, '无数据不等于「这个桶是空的」');
  }
  assert.equal(view.unknowns.count.known, false);
});

test('对比：数据齐全且零差异才说「没有差异」', () => {
  const view = buildCompareView({
    added: [],
    removed: [],
    changed: [],
    unchanged: [{ relPath: 'x', hash: 'h' }],
  });
  assert.equal(view.differences, 0);
  assert.equal(view.clean, true);
  assert.equal(view.emptyKey, 'coverageAudit.compare.empty');
  assert.equal(view.unverifiable, false);
  assert.deepEqual(view.groups.map((group) => group.empty), [true, true, true, false]);
});

test('对比：同名 relPath 同时出现在 resized 与 changed 时合并成一行（sizeChanged 取或）', () => {
  const view = buildCompareView({
    resized: [{ relPath: 'x', hash: 'a' }],
    changed: [{ relPath: 'x', hash: 'b' }],
  });
  const changed = view.groups[2];
  assert.equal(changed?.rows.length, 1);
  assert.equal(changed?.rows[0]?.sizeChanged, true);
  assert.equal(changed?.count.count, 1);
});

test('对比：上游标记 contentUnverified 的条目也算不可判定', () => {
  const view = buildCompareView({ unchanged: [{ relPath: 'x', hash: 'h', contentUnverified: true }] });
  assert.equal(view.differences, 0);
  assert.equal(view.unverifiable, true, '零差异但内容未校验时不能宣称可信');
  assert.equal(view.clean, false, '有未校验项就不能说「干净」');
});

test('主计数只数 covered：已跳过 / 未知不算进主数字（稿 1,284 而不是 1,380）', () => {
  const summary = buildCoverageSummary({
    totals: { entries: 1380, bytes: 1 },
    buckets: { covered: 1284, skipped: 96, unknown: 0, dynamic: 42 },
    entries: [],
  });
  assert.deepEqual(coverageHeadlineCount(summary), { count: 1284, known: true });
  assert.equal(totalOfThreeBuckets(summary).count, 1380, '求和是「扫过多少」，两者不能混用');
});

test('主计数：报告没给 covered 时是未知，绝不写成 0', () => {
  const summary = buildCoverageSummary({ totals: { entries: 10 } });
  const headline = coverageHeadlineCount(summary);
  assert.equal(headline.known, false);
  assert.equal(headline.count, null);
});
