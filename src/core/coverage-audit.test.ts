/**
 * `runCoverageAudit()` 的验收测试（计划 §3p.2 W2：S2 交付物）。
 *
 * 三条不变量在这里被钉住，改动引擎前先看这三条有没有被破坏：
 *  1. **零字节读**：`AuditFs` 只有 readdir / stat；下面的假 fs 挂了一个 `readFile` 探针，
 *     被调用就抛错并计数 —— 全程必须为 0。
 *  2. **计数口径**：`totals.entries === entries.length`，`buckets` 四值之和也等于它；
 *     `totals.bytes` 只算文件。正常展开的目录不占行，否则「未归属 N」会把目录算成文件。
 *  3. **预算触顶不装干净**：三档任一触顶都必须 `partial: true` + `partialReason: 'budget'`
 *     + 非空 `totals.unscanned`，且报告仍能被 `parseAuditReport()` 读回。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIT_LIMITS, clearCoverageAuditCache, createCoverageAuditCache, runCoverageAudit } from './coverage-audit.ts';
import { classifyPath } from '../schema/coverage-map.ts';
import { parseAuditReport } from '../schema/audit-report.ts';
import { isSensitiveHomeRel } from '../utils/paths.ts';
import type { AuditClock, AuditFs, AuditLimits } from './coverage-audit.ts';
import type { AuditReport } from '../schema/audit-report.ts';

type NodeKind = 'file' | 'dir' | 'symlink';

interface Spec {
  rel: string;
  kind: NodeKind;
  sizeBytes?: number;
  mtimeMs?: number;
  /** 该目录 `readdir` 抛 EACCES（模拟读不出） */
  unreadable?: boolean;
}

interface FakeFs extends AuditFs {
  counts: { readdir: number; readFile: number; stat: number };
  readdirPaths: string[];
  statPaths: string[];
  /** 顶层 `mtimeMs` 改成新值（用来构造「摘要变了 ⇒ 缓存必须失效」） */
  touch(rel: string, mtimeMs: number): void;
}

function file(rel: string, sizeBytes = 10, mtimeMs = 1_000): Spec {
  return { rel, kind: 'file', sizeBytes, mtimeMs };
}

function dir(rel: string, options: { unreadable?: boolean } = {}): Spec {
  return { rel, kind: 'dir', ...options };
}

function link(rel: string): Spec {
  return { rel, kind: 'symlink' };
}

function lastSegment(rel: string): string {
  const at = rel.lastIndexOf('/');
  return at === -1 ? rel : rel.slice(at + 1);
}

function parentOf(rel: string): string {
  const at = rel.lastIndexOf('/');
  return at === -1 ? '' : rel.slice(0, at);
}

/**
 * 内存假 fs：自动补齐父目录、`readdir` **故意倒序**返回（引擎必须自己排序才能确定性），
 * 并挂 `readFile` 探针（端口里没有这个方法，调用即违约）。
 */
function createFakeFs(specs: readonly Spec[], options: { rootUnreadable?: boolean } = {}): FakeFs {
  const nodes = new Map<string, Spec>();
  for (const spec of specs) {
    const segments = spec.rel.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      const parent = segments.slice(0, depth).join('/');
      if (!nodes.has(parent)) nodes.set(parent, { rel: parent, kind: 'dir' });
    }
    nodes.set(spec.rel, spec);
  }

  const counts = { readdir: 0, readFile: 0, stat: 0 };
  const readdirPaths: string[] = [];
  const statPaths: string[] = [];

  const childrenOf = (rel: string): Spec[] =>
    [...nodes.values()].filter((node) => parentOf(node.rel) === rel && node.rel !== '');

  const fail = (code: string, rel: string): Error => {
    const error = new Error(`${code}: ${rel === '' ? '<home>' : rel}`);
    Object.assign(error, { code });
    return error;
  };

  const requireNode = (rel: string): Spec => {
    const node = nodes.get(rel);
    if (node === undefined) throw fail('ENOENT', rel);
    return node;
  };

  const fs: FakeFs = {
    counts,
    readdirPaths,
    statPaths,
    async readdir(rel) {
      counts.readdir += 1;
      readdirPaths.push(rel);
      if (rel === '') {
        if (options.rootUnreadable === true) throw fail('EACCES', rel);
      } else {
        const node = requireNode(rel);
        if (node.kind !== 'dir') throw fail('ENOENT', rel);
        if (node.unreadable === true) throw fail('EACCES', rel);
      }
      return childrenOf(rel)
        .reverse()
        .map((node) => ({ name: lastSegment(node.rel), kind: node.kind }));
    },
    async stat(rel) {
      counts.stat += 1;
      statPaths.push(rel);
      const node = requireNode(rel);
      return { sizeBytes: node.sizeBytes ?? 0, mtimeMs: node.mtimeMs ?? 0 };
    },
    touch(rel, mtimeMs) {
      const node = requireNode(rel);
      nodes.set(rel, { ...node, mtimeMs });
    },
  };
  return Object.assign(fs, {
    // 端口里没有 readFile：谁调谁违约（计数留在断言里）
    readFile(): never {
      counts.readFile += 1;
      throw new Error('审计端口不得读字节');
    },
  });
}

function fixedClock(at = 0): AuditClock {
  return { now: () => at };
}

/** 按序列发时钟：越界后停在最后一个值（构造「第 N 次调用越过 30 s」） */
function sequenceClock(times: readonly number[]): { clock: AuditClock; calls: () => number } {
  let index = 0;
  const last = times.length > 0 ? times[times.length - 1] ?? 0 : 0;
  return {
    clock: {
      now() {
        const value = times[Math.min(index, times.length - 1)] ?? last;
        index += 1;
        return value;
      },
    },
    calls: () => index,
  };
}

function movableClock(start = 0): { clock: AuditClock; set(at: number): void } {
  let at = start;
  return {
    clock: { now: () => at },
    set(next) {
      at = next;
    },
  };
}

const NO_LIMITS_HIT: AuditLimits = { maxMs: 600_000, maxEntries: 1_000_000, maxDepth: 32 };
const OTHER_PROFILES: readonly string[] = ['work'];

function relPaths(report: AuditReport): string[] {
  return report.entries.map((entry) => entry.relPath);
}

function entryAt(report: AuditReport, rel: string) {
  const found = report.entries.find((entry) => entry.relPath === rel);
  assert.ok(found !== undefined, `报告里缺少条目：${rel}`);
  return found;
}

/** 一份「每桶至少一条」的标准 home（spec 故意乱序，验证引擎自己排序） */
function standardHome(): FakeFs {
  return createFakeFs([
    file('tmp/scratch.txt', 3),
    file('skills/x/node_modules/pkg/index.js', 4),
    file('settings.yaml', 40),
    file('sessions/a.jsonl', 50),
    file('profiles/work/config.yaml', 5),
    file('profiles/default/cordis.patch.yml', 9),
    file('notes/todo.txt', 7),
    file('logs/app.log', 6),
    file('cordis.patch.yml', 30),
    file('cache/blob.json', 8),
    file('AGENTS.md', 20),
    file('.git/HEAD', 2),
    file('.env', 1),
  ]);
}

test('体检：四桶计数与「一行 = 一条实测路径」口径', async () => {
  const fake = standardHome();
  const report = await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [...OTHER_PROFILES],
    includeSessions: true,
    homeDir: 'C:/homes/standard',
  });

  // 结构跳过、敏感、其他档案、动态、未知各就各位（顺带钉住排序与「展开的目录不占行」）
  assert.deepEqual(relPaths(report), [
    '.env',
    '.git',
    'AGENTS.md',
    'cache',
    'cordis.patch.yml',
    'logs',
    'notes/todo.txt',
    'profiles/default/cordis.patch.yml',
    'profiles/work',
    'sessions/a.jsonl',
    'settings.yaml',
    'skills/x/node_modules',
    'tmp',
  ]);
  assert.deepEqual(report.buckets, { covered: 4, skipped: 7, unknown: 1, dynamic: 1 });
  assert.equal(report.totals.entries, report.entries.length);
  assert.equal(
    report.buckets.covered + report.buckets.skipped + report.buckets.unknown + report.buckets.dynamic,
    report.totals.entries,
  );
  // 只算文件：settings 40 + cordis 30 + AGENTS 20 + session 50 + notes 7 + profile 9
  assert.equal(report.totals.bytes, 156);
  assert.deepEqual(report.totals.unscanned, []);
  assert.equal(report.partial, false);
  assert.equal(report.partialReason, undefined);
  assert.equal(report.home, 'C:/homes/standard');
  assert.equal(report.createdAt, '1970-01-01T00:00:00.000Z');

  // 每个 SkipCode 都有真实来源
  assert.equal(entryAt(report, '.env').skipCode, 'sensitive');
  assert.equal(entryAt(report, '.git').skipCode, 'dotGit');
  assert.equal(entryAt(report, 'cache').skipCode, 'cache');
  assert.equal(entryAt(report, 'logs').skipCode, 'log');
  assert.equal(entryAt(report, 'tmp').skipCode, 'tmp');
  assert.equal(entryAt(report, 'skills/x/node_modules').skipCode, 'nodeModules');
  assert.equal(entryAt(report, 'profiles/work').skipCode, 'otherProfile');
  // 结构性跳过的目录不下钻：子项一条都不出现
  assert.ok(!relPaths(report).some((rel) => rel.startsWith('skills/x/node_modules/')));

  // 体检从不读字节 ⇒ 每条都标 contentUnverified
  assert.ok(report.entries.every((entry) => entry.contentUnverified === true));
  // 文件才有 size/mtime；目录与符号链接没有
  assert.equal(entryAt(report, 'settings.yaml').sizeBytes, 40);
  assert.equal(entryAt(report, 'cache').sizeBytes, undefined);
  assert.equal(entryAt(report, 'cache').mtimeMs, undefined);

  // 共用载体（settings.yaml / cordis.patch.yml）只能判到「部分覆盖」
  assert.equal(entryAt(report, 'settings.yaml').sectionId, 'settings');
  assert.equal(entryAt(report, 'settings.yaml').coverage, 'partial');
  assert.equal(entryAt(report, 'cordis.patch.yml').coverage, 'partial');
  assert.equal(entryAt(report, 'AGENTS.md').coverage, undefined);

  // 分区结论：看到静态根才算 covered；共用载体与 partiallyCoveredBy 一律 partialCoverage
  assert.deepEqual(report.sections.settings, { covered: true, partialCoverage: true });
  assert.deepEqual(report.sections.ui, { covered: true, partialCoverage: true });
  assert.deepEqual(report.sections.providers, { covered: true, partialCoverage: true });
  assert.deepEqual(report.sections.plugins, { covered: true, partialCoverage: true });
  assert.deepEqual(report.sections.agentInstructions, { covered: true });
  assert.deepEqual(report.sections.agentPresets, { covered: false });
  assert.deepEqual(report.sections.workspaces, { covered: false });
  assert.deepEqual(report.sections.attachments, { covered: false });
  assert.deepEqual(report.sections.pluginData, { covered: false });

  // 报告必须能被契约解析器读回（形状合法是硬要求）
  const parsed = parseAuditReport(JSON.stringify(report));
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.deepEqual(parsed.report, report);
});

test('体检：敏感路径由引擎层判（classifyPath 只说 unknown），且不下钻', async () => {
  assert.equal(classifyPath('.env', { otherProfiles: [] }).bucket, 'unknown');
  assert.equal(isSensitiveHomeRel('.env'), true);

  const fake = createFakeFs([file('.env'), file('.env.local'), file('profiles/default/vault', 3)]);
  const report = await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.deepEqual(relPaths(report), ['.env', '.env.local', 'profiles/default/vault']);
  assert.deepEqual(
    report.entries.map((entry) => entry.skipCode),
    ['sensitive', 'sensitive', 'sensitive'],
  );
  assert.deepEqual(report.buckets, { covered: 0, skipped: 3, unknown: 0, dynamic: 0 });
});

test('体检：符号链接只记一行，不 stat 不跟随', async () => {
  const fake = createFakeFs([link('link-to-elsewhere'), file('real.txt', 11)]);
  const report = await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.equal(entryAt(report, 'link-to-elsewhere').skipCode, 'symlink');
  assert.equal(entryAt(report, 'link-to-elsewhere').bucket, 'skipped');
  // 顶层摘要跳过链接、walk 也不碰它：两次 stat 都属于 real.txt
  assert.deepEqual(fake.statPaths, ['real.txt', 'real.txt']);
});

test('体检：零字节读（readFile 探针 0 次），stat 不越过结构性跳过', async () => {
  const fake = standardHome();
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [...OTHER_PROFILES],
    includeSessions: true,
  });
  assert.equal(fake.counts.readFile, 0);
  // stat 只落在「顶层摘要条目」与「真的进到手里的文件」上：结构性跳过的子树一次都没有
  assert.ok(!fake.statPaths.some((rel) => rel.startsWith('cache/') || rel.startsWith('skills/x/node_modules/')));
  assert.ok(!fake.statPaths.includes('.git/HEAD'));
  // 6 个能进到手的文件（settings/cordis/AGENTS/session/notes/profile 的 patch）
  assert.equal(fake.counts.stat, 12 + 6);
});

test('体检：被跳过的静态根不算 covered（分区结论只认真的落在 home 里的落点）', async () => {
  // `skills/` 与 `settings.yaml` 都以符号链接形式出现：路径在、内容不在扫描范围内
  const fake = createFakeFs([link('skills'), link('settings.yaml'), file('cordis.patch.yml', 3)]);
  const report = await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.equal(entryAt(report, 'skills').skipCode, 'symlink');
  assert.deepEqual(report.sections.skills, { covered: false });
  assert.deepEqual(report.sections.settings, { covered: false });
  assert.deepEqual(report.sections.ui, { covered: false });
  // 同一个 home 里真的存在的静态根照旧算 covered
  assert.deepEqual(report.sections.plugins, { covered: true, partialCoverage: true });
});

test('体检：预算 maxMs 触顶（注入 now 让第 3 次调用越过 30 s）', async () => {
  const fake = createFakeFs([file('readme.md', 5), file('notes/todo.txt', 5)]);
  const sequence = sequenceClock([0, 0, 31_000]);
  // 预算取计划默认 30 s（`NO_LIMITS_HIT` 只给「不该触顶」的用例）
  const report = await runCoverageAudit(fake, sequence.clock, { ...NO_LIMITS_HIT, maxMs: AUDIT_LIMITS.maxMs }, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.ok(sequence.calls() >= 3);
  assert.equal(report.partial, true);
  assert.equal(report.partialReason, 'budget');
  assert.deepEqual(report.totals.unscanned, ['notes']);
  // 已经走过的部分仍然记账（不是空报告）
  assert.deepEqual(relPaths(report), ['readme.md']);
  assert.deepEqual(report.buckets, { covered: 0, skipped: 0, unknown: 1, dynamic: 0 });
  const parsed = parseAuditReport(JSON.stringify(report));
  assert.equal(parsed.ok, true);
});

test('体检：预算 maxEntries 触顶（未扫到的顶层条目进 unscanned）', async () => {
  const fake = createFakeFs([file('a.txt', 1), file('b.txt', 1), file('c.txt', 1)]);
  const report = await runCoverageAudit(fake, fixedClock(), { ...NO_LIMITS_HIT, maxEntries: 2 }, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.equal(report.partial, true);
  assert.equal(report.partialReason, 'budget');
  assert.deepEqual(relPaths(report), ['a.txt', 'b.txt']);
  assert.deepEqual(report.totals.unscanned, ['c.txt']);
  assert.equal(report.totals.entries, 2);
});

test('体检：预算 maxDepth 触顶（整棵子树记为 skipped/budget）', async () => {
  const fake = createFakeFs([file('a/b/c.txt', 5), file('d.txt', 5)]);
  const report = await runCoverageAudit(fake, fixedClock(), { ...NO_LIMITS_HIT, maxDepth: 1 }, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.equal(report.partial, true);
  assert.equal(report.partialReason, 'budget');
  assert.deepEqual(relPaths(report), ['a', 'd.txt']);
  assert.equal(entryAt(report, 'a').skipCode, 'budget');
  assert.deepEqual(report.totals.unscanned, ['a']);
  assert.ok(!relPaths(report).some((rel) => rel.startsWith('a/')));
});

test('体检：目录读不出记 skipped/unreadable 并继续，根读不出直接抛', async () => {
  const fake = createFakeFs([dir('broken', { unreadable: true }), file('ok.txt', 5)]);
  const report = await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [],
    includeSessions: true,
  });
  assert.equal(entryAt(report, 'broken').skipCode, 'unreadable');
  assert.equal(entryAt(report, 'ok.txt').bucket, 'unknown');
  // 单个目录读不出不算预算触顶（报告仍然是完整的）
  assert.equal(report.partial, false);

  const unreadableRoot = createFakeFs([file('ok.txt', 5)], { rootUnreadable: true });
  await assert.rejects(
    () => runCoverageAudit(unreadableRoot, fixedClock(), NO_LIMITS_HIT, { otherProfiles: [], includeSessions: true }),
    /EACCES/,
  );
});

test('体检：includeSessions=false 只留一行结论、不下钻；true 时逐条记', async () => {
  const spec = [file('sessions/a.jsonl', 5), file('sessions/b.jsonl', 5), file('settings.yaml', 5)];

  const skipped = await runCoverageAudit(createFakeFs(spec), fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [],
    includeSessions: false,
    homeDir: 'C:/homes/sessions-off',
  });
  assert.deepEqual(relPaths(skipped), ['sessions', 'settings.yaml']);
  const sessionsRow = entryAt(skipped, 'sessions');
  assert.equal(sessionsRow.bucket, 'covered');
  assert.equal(sessionsRow.sectionId, 'sessions');
  assert.equal(sessionsRow.coverage, 'partial');
  assert.deepEqual(skipped.sections.sessions, { covered: true, partialCoverage: true });
  assert.equal(skipped.totals.bytes, 5);

  const included = await runCoverageAudit(createFakeFs(spec), fixedClock(), NO_LIMITS_HIT, {
    otherProfiles: [],
    includeSessions: true,
    homeDir: 'C:/homes/sessions-on',
  });
  assert.deepEqual(relPaths(included), ['sessions/a.jsonl', 'sessions/b.jsonl', 'settings.yaml']);
  assert.equal(included.totals.bytes, 15);
});

test('体检：缓存命中不重复 walk，摘要变了 / TTL 到期才重扫', async () => {
  const fake = createFakeFs([file('settings.yaml', 5), file('notes/todo.txt', 5)]);
  const clock = movableClock(0);
  const opts = { otherProfiles: [] as string[], includeSessions: true, homeDir: 'C:/homes/cache', profile: 'default' };

  const first = await runCoverageAudit(fake, clock.clock, NO_LIMITS_HIT, opts);
  const afterFirst = fake.counts.readdir;
  assert.ok(afterFirst > 1, '首轮至少要读根 + 一个子目录');

  clock.set(1_000);
  const second = await runCoverageAudit(fake, clock.clock, NO_LIMITS_HIT, opts);
  assert.equal(second, first, '命中返回同一份报告对象（只读数据）');
  assert.equal(fake.counts.readdir, afterFirst + 1, '命中只多一次顶层摘要 readdir');

  // 摘要变化（顶层 mtime 变了）⇒ 必须重扫
  fake.touch('settings.yaml', 9_999);
  const third = await runCoverageAudit(fake, clock.clock, NO_LIMITS_HIT, opts);
  assert.notEqual(third, first);
  assert.ok(fake.counts.readdir > afterFirst + 1);
  assert.deepEqual(relPaths(third), relPaths(first));

  // TTL 到期（60 s）⇒ 重扫
  const beforeTtl = fake.counts.readdir;
  clock.set(1_000 + 60_000);
  const fourth = await runCoverageAudit(fake, clock.clock, NO_LIMITS_HIT, opts);
  assert.notEqual(fourth, third);
  assert.ok(fake.counts.readdir > beforeTtl);
});

test('体检：模块级缓存可整体失效（clearCoverageAuditCache）', async () => {
  clearCoverageAuditCache();
  const fake = createFakeFs([file('settings.yaml', 5)]);
  const opts = { otherProfiles: [] as string[], includeSessions: true, homeDir: 'C:/homes/module-cache' };

  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, opts);
  const afterFirst = fake.counts.readdir;
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, opts);
  assert.equal(fake.counts.readdir, afterFirst + 1);

  clearCoverageAuditCache();
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, opts);
  assert.ok(fake.counts.readdir > afterFirst + 1);
  clearCoverageAuditCache();
});

test('体检：不传 homeDir 时绕开缓存（避免跨 home 撞 key）', async () => {
  const fake = createFakeFs([file('settings.yaml', 5)]);
  const opts = { otherProfiles: [] as string[], includeSessions: true };
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, opts);
  const afterFirst = fake.counts.readdir;
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, opts);
  assert.ok(fake.counts.readdir > afterFirst + 1, '没有 homeDir 就必须重扫');
});

test('体检：缓存实例可注入（换 key 不会串档），null 表示不缓存', async () => {
  const fake = createFakeFs([file('settings.yaml', 5), file('profiles/default/cordis.patch.yml', 5)]);
  const cache = createCoverageAuditCache();
  const base = { otherProfiles: [] as string[], includeSessions: true, homeDir: 'C:/homes/inject', cache };

  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, base);
  const afterFirst = fake.counts.readdir;

  // 换档案 ⇒ key 变 ⇒ 不命中
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, { ...base, profile: 'work' });
  assert.ok(fake.counts.readdir > afterFirst + 1);

  // cache: null ⇒ 每次真扫
  const uncached = { ...base, cache: null };
  const before = fake.counts.readdir;
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, uncached);
  const afterUncachedFirst = fake.counts.readdir;
  await runCoverageAudit(fake, fixedClock(), NO_LIMITS_HIT, uncached);
  assert.ok(fake.counts.readdir > afterUncachedFirst && afterUncachedFirst > before, 'null 必须每轮重扫');
});

test('体检：默认预算常量与计划 §3h 一致（唯一来源）', () => {
  assert.deepEqual(AUDIT_LIMITS, { maxMs: 30_000, maxEntries: 200_000, maxDepth: 8 });
});
