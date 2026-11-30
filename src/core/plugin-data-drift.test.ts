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
  EMPTY_LEDGER, LEDGER_MAX_PACKAGES, diffDeclarations, driftPaths, isEmptyDrift, ledgerKey,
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
  assert.deepEqual(recordOf(area({ relPath: '.c', kind: 'cache' })), {
    relPath: '.c', kind: 'cache', backup: 'skip',
  });
  assert.deepEqual(recordOf(area({ relPath: '.k', kind: 'config', backup: 'skip' })), {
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
