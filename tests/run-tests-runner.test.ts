import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ISOLATED_ALLOWLIST,
  REAL_FSYNC_ALLOWLIST,
  aggregateSummaries,
  buildJobPlan,
  buildShards,
  loadTimings,
  mergeTimingWeights,
  parseArgs,
  parseTapSummary,
  partitionFiles,
  parseTopSlowTests,
  runWithConcurrency,
  saveTimings,
} from '../scripts/run-tests.mjs';

test('parseArgs separates --profile from passthrough args and detects direct runs', () => {
  const a = parseArgs(['--profile']);
  assert.equal(a.profile, true);
  assert.equal(a.passthrough, false);
  assert.deepEqual(a.forwarded, []);

  const b = parseArgs(['src/ui/foo.test.ts']);
  assert.equal(b.profile, false);
  assert.equal(b.passthrough, true);
  assert.deepEqual(b.forwarded, ['src/ui/foo.test.ts']);

  const c = parseArgs(['--test-name-pattern=foo', '--profile']);
  assert.equal(c.profile, true);
  assert.equal(c.passthrough, true);
  assert.deepEqual(c.forwarded, ['--test-name-pattern=foo']);

  const d = parseArgs(['--workers=4', '--shards=10', '--no-compile-cache']);
  assert.equal(d.workers, 4);
  assert.equal(d.shards, 10);
  assert.equal(d.compileCache, false);
  assert.equal(d.passthrough, false);

  assert.equal(parseArgs(['--workers=4']).shards, 16);
  assert.equal(parseArgs([]).childTimeoutMs, 180_000);

  const e = parseArgs(['--compile-cache']);
  assert.equal(e.compileCache, true);
  assert.equal(parseArgs([]).compileCache, process.platform !== 'win32');

  const f = parseArgs(['--real-fsync']);
  assert.equal(f.realFsync, true);
  assert.equal(f.passthrough, false);
  assert.equal(parseArgs([]).realFsync, false);
  assert.ok(REAL_FSYNC_ALLOWLIST.has('src/utils/atomic-write.test.ts'));
  assert.ok(REAL_FSYNC_ALLOWLIST.has('src/utils/env-lock.test.ts'));
});

test('partitionFiles splits allowlisted files from pooled files using POSIX normalization', () => {
  const files = [
    'src/ui/a.test.ts',
    'src\\utils\\env-lock.test.ts',
    'src/client/run-store.test.ts',
    'tests/conformance/x.test.ts',
  ];
  const { isolated, pooled } = partitionFiles(files, DEFAULT_ISOLATED_ALLOWLIST);
  assert.deepEqual(isolated, ['src/client/run-store.test.ts', 'src/utils/env-lock.test.ts']);
  assert.deepEqual(pooled, ['src/ui/a.test.ts', 'tests/conformance/x.test.ts']);
});

test('buildShards distributes files across workers preserving total count and avoiding empty-overload', () => {
  const files = [
    'src/core/a.test.ts',
    'src/core/b.test.ts',
    'src/sync/v2/providers/heavy1.test.ts',
    'src/sync/v2/providers/heavy2.test.ts',
    'src/ui/u1.test.ts',
    'src/ui/u2.test.ts',
    'tests/t1.test.ts',
    'tests/t2.test.ts',
  ];
  const weights = new Map([
    ['src/sync/v2/providers/heavy1.test.ts', 50],
    ['src/sync/v2/providers/heavy2.test.ts', 45],
  ]);
  const shards = buildShards(files, 3, weights);
  assert.equal(shards.length, 3);
  const flat = shards.flat().sort();
  assert.deepEqual(flat, [...files].sort());
  // Heavy files must not land on the same shard when 3 workers are available.
  const heavyShard1 = shards.findIndex((s) => s.includes('src/sync/v2/providers/heavy1.test.ts'));
  const heavyShard2 = shards.findIndex((s) => s.includes('src/sync/v2/providers/heavy2.test.ts'));
  assert.notEqual(heavyShard1, heavyShard2);
});

test('parseTapSummary and aggregateSummaries accumulate counts accurately', () => {
  const out1 = [
    '✔ ok test (1.23ms)',
    'ℹ tests 10',
    'ℹ suites 2',
    'ℹ pass 9',
    'ℹ fail 0',
    'ℹ cancelled 0',
    'ℹ skipped 1',
    'ℹ todo 0',
    'ℹ duration_ms 120.5',
  ].join('\n');
  const out2 = [
    '✖ bad test (45.67ms)',
    'ℹ tests 5',
    'ℹ suites 0',
    'ℹ pass 4',
    'ℹ fail 1',
    'ℹ cancelled 0',
    'ℹ skipped 0',
    'ℹ todo 0',
    'ℹ duration_ms 300.0',
  ].join('\n');
  const s1 = parseTapSummary(out1);
  const s2 = parseTapSummary(out2);
  assert.deepEqual(s1, { tests: 10, suites: 2, pass: 9, fail: 0, cancelled: 0, skipped: 1, todo: 0, durationMs: 120.5 });
  assert.deepEqual(s2, { tests: 5, suites: 0, pass: 4, fail: 1, cancelled: 0, skipped: 0, todo: 0, durationMs: 300.0 });
  const total = aggregateSummaries([s1, s2]);
  assert.equal(total.tests, 15);
  assert.equal(total.suites, 2);
  assert.equal(total.pass, 13);
  assert.equal(total.fail, 1);
  assert.equal(total.skipped, 1);
});

test('parseTopSlowTests extracts and sorts spec reporter timings descending', () => {
  const out = [
    '✔ fast test (2.5ms)',
    '✖ slow failure (1500.25ms)',
    '✔ mid test (200ms)',
  ].join('\n');
  const top = parseTopSlowTests(out, 2);
  assert.equal(top.length, 2);
  assert.equal(top[0]?.name, 'slow failure');
  assert.equal(top[0]?.ms, 1500.25);
  assert.equal(top[1]?.name, 'mid test');
});

test('runWithConcurrency enforces unified concurrency cap and preserves result order', async () => {
  let inFlight = 0;
  let peak = 0;
  const started: number[] = [];
  const items = [1, 2, 3, 4, 5, 6, 7];
  const results = await runWithConcurrency(items, 3, async (item) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    started.push(item);
    await new Promise((r) => setTimeout(r, item % 2 === 0 ? 15 : 5));
    inFlight--;
    return item * 10;
  });
  assert.ok(peak <= 3, `peak concurrency ${peak} exceeded cap 3`);
  assert.equal(peak, 3, 'should saturate available concurrency slots');
  assert.deepEqual(results, [10, 20, 30, 40, 50, 60, 70]);
  assert.deepEqual(started.slice(0, 3), [1, 2, 3]);
});

test('buildJobPlan orders isolated and pooled jobs by descending estimated weight', () => {
  const weights = new Map([
    ['src/a.test.ts', 5],
    ['src/b.test.ts', 25],
    ['src/c.test.ts', 12],
    ['src/d.test.ts', 10],
  ]);
  const plan = buildJobPlan(
    ['src/a.test.ts', 'src/b.test.ts'],
    [['src/c.test.ts', 'src/d.test.ts'], ['src/e.test.ts']],
    weights,
  );
  assert.deepEqual(
    plan.map((j) => j.label),
    ['isolated:src/b.test.ts', 'shard-1(2)', 'isolated:src/a.test.ts', 'shard-2(1)'],
  );
  assert.deepEqual(plan.map((j) => j.weight), [25, 22, 5, 1]);
});

test('mergeTimingWeights overrides weights from recorded ms and falls back cleanly', () => {
  const base = new Map([
    ['src/a.test.ts', 4],
    ['src/b.test.ts', 10],
  ]);
  const merged = mergeTimingWeights(base, {
    'src\\a.test.ts': 12_400,
    'src/new-slow.test.ts': 8_200,
    'src/bad-zero.test.ts': 0,
    'src/bad-nan.test.ts': Number.NaN,
  });
  assert.equal(merged.get('src/a.test.ts'), 25);
  assert.equal(merged.get('src/b.test.ts'), 10);
  assert.equal(merged.get('src/new-slow.test.ts'), 16);
  assert.equal(merged.has('src/bad-zero.test.ts'), false);
  assert.equal(merged.has('src/bad-nan.test.ts'), false);
});

test('loadTimings returns empty object for missing or corrupt file and round-trips valid entries', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dcm-timings-'));
  try {
    const file = path.join(dir, 'nested', 'timings.json');
    assert.deepEqual(loadTimings(file), {});
    saveTimings({}, { 'src/x.test.ts': 1234 }, file);
    assert.deepEqual(loadTimings(file), { 'src/x.test.ts': 1234 });
    saveTimings(loadTimings(file), { 'src/y.test.ts': 567 }, file);
    assert.deepEqual(loadTimings(file), { 'src/x.test.ts': 1234, 'src/y.test.ts': 567 });
    writeFileSync(file, '{not-json', 'utf8');
    assert.deepEqual(loadTimings(file), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
