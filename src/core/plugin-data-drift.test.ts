/**
 * 漂移记账（`src/core/plugin-data-drift.ts`）单测。
 *
 * 三件事必须成立：
 *  ① 配对只认「稳定 id」或「完全相同的路径」，绝不按相似度猜改名；
 *  ② 台账形状不认识 → 空台账（只丢历史提示，不丢声明、不阻塞收集）；
 *  ③ 台账有上限，且写回是不可变更新（不就地改调用方对象）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EMPTY_LEDGER, LEDGER_MAX_PACKAGES, classifyDrift, diffDeclarations, driftPaths, isEmptyDrift, ledgerKey,
  parseLedger, recordOf, withPackage,
} from './plugin-data-drift.ts';
import type { PluginDataArea } from './plugin-data-registry.ts';

const area = (over: Partial<PluginDataArea>): PluginDataArea => ({
  root: 'osHome', relPath: '.x', role: 'config', ...over,
});

test('recordOf：kind 缺省取 role，backup 缺省按 kind 推导（cache → skip）', () => {
  assert.deepEqual(recordOf(area({ relPath: '.a', areaId: 'a' })), {
    relPath: '.a', kind: 'config', backup: 'take', areaId: 'a',
  });
  assert.deepEqual(recordOf(area({ relPath: '.c', role: 'cache' })), {
    relPath: '.c', kind: 'cache', backup: 'skip',
  });
  assert.deepEqual(recordOf(area({ relPath: '.k', role: 'config', backup: 'skip' })), {
    relPath: '.k', kind: 'config', backup: 'skip',
  });
});

test('diffDeclarations：没有历史 ⇒ 不算漂移（第一次看到不报「新增」）', () => {
  assert.ok(isEmptyDrift(diffDeclarations(undefined, [recordOf(area({ relPath: '.a' }))])));
  assert.ok(isEmptyDrift(diffDeclarations([], [recordOf(area({ relPath: '.a' }))])));
});

test('diffDeclarations：同 id 换路径 = 改名，不报成「消失 + 新增」', () => {
  const prev = [recordOf(area({ relPath: '.a/old', areaId: 'x' }))];
  const next = [recordOf(area({ relPath: '.a/new', areaId: 'x' }))];
  const drift = diffDeclarations(prev, next);
  assert.equal(drift.moved.length, 1);
  assert.equal(drift.moved[0]?.from.relPath, '.a/old');
  assert.equal(drift.moved[0]?.to.relPath, '.a/new');
  assert.equal(drift.added.length, 0);
  assert.equal(drift.removed.length, 0);
});

test('diffDeclarations：没有 id 时只按完全相同路径配对（相似路径不猜）', () => {
  const prev = [recordOf(area({ relPath: '.a/old' }))];
  const next = [recordOf(area({ relPath: '.a/old2' }))];
  const drift = diffDeclarations(prev, next);
  assert.deepEqual(drift.added.map((r) => r.relPath), ['.a/old2']);
  assert.deepEqual(drift.removed.map((r) => r.relPath), ['.a/old']);
  assert.equal(drift.moved.length, 0);
});

test('driftPaths：消失 → 改名 → 新增，超限折叠成计数', () => {
  const drift = {
    added: [recordOf(area({ relPath: '.n1' })), recordOf(area({ relPath: '.n2' }))],
    removed: [recordOf(area({ relPath: '.r1' }))],
    moved: [{ from: recordOf(area({ relPath: '.m-old' })), to: recordOf(area({ relPath: '.m-new' })) }],
  };
  assert.deepEqual(driftPaths(drift, 10), ['.r1', '.m-old → .m-new', '.n1', '.n2']);
  assert.deepEqual(driftPaths(drift, 2), ['.r1', '.m-old → .m-new', '+2']);
});

test('parseLedger：坏形状一律当空台账；合法形状逐字段还原', () => {
  assert.deepEqual(parseLedger(null), EMPTY_LEDGER);
  assert.deepEqual(parseLedger({ version: 2, packages: {} }), EMPTY_LEDGER);
  assert.deepEqual(parseLedger({ version: 1, packages: 'x' }), EMPTY_LEDGER);
  const parsed = parseLedger({
    version: 1,
    packages: {
      'web|pkg-a': {
        at: '2026-11-30T00:00:00.000Z',
        areas: [
          { relPath: '.a', kind: 'cache', backup: 'take', areaId: 'id-a' },
          { relPath: '', kind: 'assets' },
          { relPath: '.b', kind: 'nonsense', backup: 'nonsense' },
        ],
      },
      broken: { at: 1, areas: [] },
    },
  });
  assert.deepEqual(Object.keys(parsed.packages), ['web|pkg-a']);
  assert.deepEqual(parsed.packages['web|pkg-a']?.areas, [
    { relPath: '.a', kind: 'cache', backup: 'take', areaId: 'id-a' },
    { relPath: '.b', kind: 'config', backup: 'take' },
  ]);
});

test('withPackage：不可变更新 + 超出上限淘汰最早的 key', () => {
  const base = EMPTY_LEDGER;
  const one = withPackage(base, ledgerKey('web', 'a'), [recordOf(area({ relPath: '.a' }))], '2026-11-30T00:00:00.000Z');
  assert.equal(Object.keys(base.packages).length, 0, '调用方对象不得被就地修改');
  assert.equal(Object.keys(one.packages).length, 1);

  let ledger = one;
  for (let i = 0; i < LEDGER_MAX_PACKAGES + 5; i += 1) {
    ledger = withPackage(ledger, ledgerKey('web', 'p' + String(i)), [], '2026-11-30T00:00:00.000Z');
  }
  assert.equal(Object.keys(ledger.packages).length, LEDGER_MAX_PACKAGES);
  assert.equal(ledger.packages[ledgerKey('web', 'a')], undefined, '最早写入的 key 应被淘汰');
});

/* ================= P1-9 四分类（`reidentified` / `rekeyed` / `reclassified` / `unclaimed`） ================= */

test('P1-9 reidentified：身份认出来了、路径变了（旧三分类里叫 moved）', () => {
  const prev = [recordOf(area({ relPath: '.p/old', areaId: 'data' }))];
  const next = [recordOf(area({ relPath: '.p/new', areaId: 'data' }))];
  const cls = classifyDrift(prev, next);
  assert.equal(cls.counts.reidentified, 1);
  assert.equal(cls.counts.rekeyed, 0);
  assert.equal(cls.counts.reclassified, 0);
  assert.equal(cls.counts.unclaimed, 0);
  assert.equal(cls.entries[0]?.category, 'reidentified');
  assert.equal(cls.entries[0]?.from?.relPath, '.p/old');
  assert.equal(cls.entries[0]?.to?.relPath, '.p/new');
  assert.equal(cls.entries[0]?.stillOnDisk, true, '身份还在 ⇒ 数据仍在');
  // 与旧三分类共存：同一条仍然报 moved
  const legacy = diffDeclarations(prev, next);
  assert.equal(legacy.moved.length, 1);
});

test('P1-9 rekeyed：身份变了但数据还在（旧三分类里被拆成「消失 + 新增」）', () => {
  const prev = [recordOf(area({ relPath: '.p/data', areaId: 'data-old' }))];
  const next = [recordOf(area({ relPath: '.p/data', areaId: 'data-new' }))];
  const cls = classifyDrift(prev, next);
  assert.equal(cls.counts.rekeyed, 1);
  assert.equal(cls.counts.unclaimed, 0, '同一路径仍有区域声明 ⇒ 不是无人认领');
  assert.equal(cls.entries[0]?.category, 'rekeyed');
  assert.equal(cls.entries[0]?.stillOnDisk, true, '路径没变 ⇒ 数据一定还在原处');
  // 共存：旧口径仍报「消失 + 新增」，逐字不变（回滚后行为一致）
  const legacy = diffDeclarations(prev, next);
  assert.deepEqual(legacy.added.map((r) => r.areaId), ['data-new']);
  assert.deepEqual(legacy.removed.map((r) => r.areaId), ['data-old']);
});

test('P1-9 reclassified：分区归类变了（同身份、同路径，只改 kind/backup）', () => {
  const prev = [recordOf(area({ relPath: '.p/data', areaId: 'data', role: 'config', backup: 'take' }))];
  const next = [recordOf(area({ relPath: '.p/data', areaId: 'data', role: 'cache', backup: 'skip' }))];
  const cls = classifyDrift(prev, next);
  assert.equal(cls.counts.reclassified, 1);
  assert.equal(cls.entries[0]?.category, 'reclassified');
  assert.equal(cls.entries[0]?.stillOnDisk, true);
  // 共存：旧口径对「同 id 同路径」不报任何漂移（逐字不变）
  assert.ok(isEmptyDrift(diffDeclarations(prev, next)));
});

test('P1-9 unclaimed：卸载插件后数据仍在（改前只能报 removed，看起来像没了）', () => {
  const prev = [
    recordOf(area({ relPath: '.p/data', areaId: 'data' })),
    recordOf(area({ relPath: '.p/cache', areaId: 'cache', role: 'cache' })),
  ];
  const next: never[] = []; // 插件已卸载 / 声明整块消失

  // 旧口径：这些区域只进 removed —— 报告能说的最多是「不再声明」，看不出数据还在
  const legacy = diffDeclarations(prev, next);
  assert.equal(legacy.removed.length, 2);

  // 新口径：无人认领，但数据仍在盘上（这条就是本任务的核心价值）
  const cls = classifyDrift(prev, next);
  assert.equal(cls.counts.unclaimed, 2);
  assert.deepEqual(cls.unclaimed.map((r) => r.relPath).sort(), ['.p/cache', '.p/data']);
  assert.ok(cls.entries.every((e) => e.category === 'unclaimed' && e.stillOnDisk === true),
    'unclaimed 恒为「数据仍在」：没有新声明不等于文件被删');
});

test('P1-9 计数聚合：同类多条只出一个计数（告警变多但不刷屏）', () => {
  const prev = Array.from({ length: 12 }, (_, i) => recordOf(area({ relPath: '.p/a' + String(i), areaId: 'a' + String(i) })));
  const cls = classifyDrift(prev, []);
  assert.equal(cls.counts.unclaimed, 12);
  assert.equal(cls.entries.length, 12);
  assert.equal(Object.keys(cls.counts).length, 5, '计数按类聚合，不是一条区域一个键');
});

test('P1-9 旧台账兼容：缺 areaId 的老记录不炸，按路径兜底', () => {
  const parsed = parseLedger({
    version: 1,
    packages: {
      'web|p': {
        at: '2026-11-30T00:00:00.000Z',
        areas: [{ relPath: '.p/x', kind: 'config', backup: 'take' }],
      },
    },
  });
  const prev = parsed.packages['web|p']?.areas ?? [];
  assert.equal(prev[0]?.areaId, undefined, '老台账没有 areaId');

  const cls = classifyDrift(prev, [recordOf(area({ relPath: '.p/x', areaId: 'x' }))]);
  assert.equal(cls.counts.rekeyed, 1, '路径相同 ⇒ 认出是同一块数据换了身份');
  assert.equal(cls.counts.unclaimed, 0, '有对应声明就不算无人认领');

  // 没有历史（第一次看到）不算漂移，与旧三分类口径一致
  assert.equal(classifyDrift(undefined, [recordOf(area({ relPath: '.p/x' }))]).entries.length, 0);
  assert.equal(classifyDrift([], [recordOf(area({ relPath: '.p/x' }))]).entries.length, 0);
});

/* ================= P2-9 台账读写纠正（`F2-12`） ================= */

test('P2-9 parseLedger：读取 60 区域不截断，续扫不误报新增', () => {
  const next = Array.from({ length: 60 }, (_, i) => recordOf(area({ relPath: '.p/a' + String(i), areaId: 'a' + String(i) })));
  const parsed = parseLedger({
    version: 1,
    packages: {
      'web|big-pkg': {
        at: '2026-12-01T00:00:00.000Z',
        areas: next,
      },
    },
  });
  const prev = parsed.packages['web|big-pkg']?.areas ?? [];
  assert.equal(prev.length, 60, '超过 50 区域时 parseLedger 也不得截断');
  assert.ok(isEmptyDrift(diffDeclarations(prev, next)), '全部 60 区域在下一轮不得误报新增');
  assert.equal(classifyDrift(prev, next).counts.added, 0);
});

test('P2-9 withPackage：超上限按 at 时间戳淘汰最旧条目，且新写入 key 不被淘汰', () => {
  let ledger = EMPTY_LEDGER;
  // 先插 200 条较新的记录
  for (let i = 0; i < LEDGER_MAX_PACKAGES - 1; i += 1) {
    ledger = withPackage(ledger, ledgerKey('web', 'newer-' + String(i)), [], '2026-12-05T00:00:00.000Z');
  }
  // 晚插入一条更老时间戳的记录
  ledger = withPackage(ledger, ledgerKey('web', 'oldest-by-at'), [], '2026-01-01T00:00:00.000Z');
  assert.equal(Object.keys(ledger.packages).length, LEDGER_MAX_PACKAGES);

  // 再插入第 201 条（即便它的 at 也很旧，作为本次写入 key 也不得被自己淘汰）
  ledger = withPackage(ledger, ledgerKey('web', 'fresh-write'), [], '2025-01-01T00:00:00.000Z');
  assert.equal(Object.keys(ledger.packages).length, LEDGER_MAX_PACKAGES);
  assert.equal(ledger.packages[ledgerKey('web', 'oldest-by-at')], undefined, '按 at 最早的那条应优先被淘汰');
  assert.ok(ledger.packages[ledgerKey('web', 'fresh-write')] !== undefined, '本次新写入的 key 不得被淘汰');
  assert.ok(ledger.packages[ledgerKey('web', 'newer-0')] !== undefined, 'at 较新的记录应保留');
});
