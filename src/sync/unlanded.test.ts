/**
 * issue #155：未落地分区的纯判定（`src/sync/unlanded.ts`）。
 *
 * 这层单独有测试的原因：#155 的两个伤害都不是「算错一次」，而是**判据用错字段**与
 * **该清的时候没清 / 不该清的时候清了** ——
 *  - 用 `adapter` 派生分区 ⇒ 拿到展示串 `'plugin'`，永远匹配不到适配器 ⇒ 静默失效；
 *  - 「应用了就清除」⇒ 重新合并仍带着旧未生效项时分区的 unlanded 被抹掉 ⇒ 下一轮立刻推不完整状态；
 *  - 「永远不清」⇒ 一次古老失败把分区永久钉住，同步再也不上行。
 * 三个方向都在这里逐条钉住（含缺 `sectionId` 的旧项走保守侧）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  hasUnattributedIneffective,
  ineffectiveSectionsOf,
  landedAfterUnlanded,
  nextUnlandedSections,
  normalizeUnlandedSections,
  recordUnlandedAfterApply,
  unlandedSetOf,
} from './unlanded.ts';
import { loadSyncState, saveSyncState } from './sync-state.ts';
import { updateSyncStateKeys } from './state-writes.ts';
import { createSnapshotFs } from './fs.ts';
import type { SectionId } from '../schema/types.ts';
import type { ImportIneffectiveItem } from '../core/types.ts';
import { zhMsg } from '../core/messages.ts';

/** 插件安装失败的未生效项：`adapter` 是展示串 'plugin'（**不是**分区 id），真分区在 sectionId。 */
function pluginFailure(sectionId?: SectionId): ImportIneffectiveItem {
  return {
    itemId: 'plugin:@acme/not-installed',
    adapter: 'plugin',
    message: 'install failed',
    category: 'plugin-install',
    ...(sectionId === undefined ? {} : { sectionId }),
  };
}

test('unlanded-判据只认-sectionId：adapter-展示串绝不派生分区', () => {
  assert.deepEqual(ineffectiveSectionsOf([pluginFailure('plugins')]), ['plugins']);
  // 关键反例：拿 adapter 派生会得到 ['plugin'] —— 那个 id 永远匹配不到适配器（静默失效）
  assert.deepEqual(ineffectiveSectionsOf([pluginFailure('plugins')]).includes('plugin' as SectionId), false);
  // 缺 sectionId ⇒ 不猜（不返回 'plugin'），交给 hasUnattributedIneffective 走保守侧
  assert.deepEqual(ineffectiveSectionsOf([pluginFailure()]), []);
  assert.equal(hasUnattributedIneffective([pluginFailure()]), true);
  assert.equal(hasUnattributedIneffective([pluginFailure('plugins')]), false);
  assert.equal(hasUnattributedIneffective(undefined), false);
  // 去重 + 排序（state 文件人工可读，顺序必须稳定）
  assert.deepEqual(
    ineffectiveSectionsOf([pluginFailure('plugins'), pluginFailure('settings'), pluginFailure('plugins')]),
    ['plugins', 'settings'],
  );
});

test('unlanded-写入：未生效项进集合，干净落地才清除，没碰过的原样保留', () => {
  const clean = nextUnlandedSections(['plugins'] as SectionId[], ['plugins'] as SectionId[], []);
  assert.deepEqual(clean, [], '应用了且本轮无未生效项 ⇒ 清除（干净落地）');

  const stillBroken = nextUnlandedSections(['plugins'] as SectionId[], ['plugins'] as SectionId[], [pluginFailure('plugins')]);
  assert.deepEqual(stillBroken, ['plugins'], '应用了但仍有未生效项 ⇒ **不得**清除（否则下一轮立刻推不完整状态）');

  const untouched = nextUnlandedSections(['plugins'] as SectionId[], ['settings'] as SectionId[], []);
  assert.deepEqual(untouched, ['plugins'], '本轮没应用到的分区证不了完整 ⇒ 保留');

  const fresh = nextUnlandedSections(undefined, ['settings'] as SectionId[], [pluginFailure('settings')]);
  assert.deepEqual(fresh, ['settings'], '首次出现未生效项 ⇒ 记账（缺省 undefined 视同空集）');

  const unattributed = nextUnlandedSections(undefined, ['settings', 'plugins'] as SectionId[], [pluginFailure()]);
  assert.deepEqual(unattributed, ['plugins', 'settings'], '缺 sectionId ⇒ 宁可多 hold（本轮应用过的全记上）');
});

test('unlanded-减集：只扣 unlanded，其余照推（宁可不推，不许推错）', () => {
  assert.deepEqual(landedAfterUnlanded(['plugins', 'settings'] as SectionId[], ['plugins'] as SectionId[]), ['settings']);
  assert.deepEqual(landedAfterUnlanded(['plugins'] as SectionId[], ['plugins'] as SectionId[]), [], '全被扣 ⇒ 一个都不进基线');
  assert.deepEqual(landedAfterUnlanded(['settings'] as SectionId[], []), ['settings']);
  assert.deepEqual(normalizeUnlandedSections(['b', '', 'a', 7, 'a']), ['a', 'b'], '形状不符/空串/重复一律归一');
  assert.deepEqual(normalizeUnlandedSections(undefined), []);
  assert.deepEqual([...unlandedSetOf({ unlandedSections: ['plugins'] as SectionId[] })], ['plugins']);
  assert.deepEqual([...unlandedSetOf(undefined)], [], '缺字段 = 空集（老文件绝不当作全都不完整）');
});

test('unlanded-state-写入与清除：落盘 → 读回 → 干净落地后删键', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-unlanded-'));
  try {
    const deps = { stateDir: tmp, fsx: createSnapshotFs(), msg: zhMsg };
    const first = await recordUnlandedAfterApply(deps, {
      applied: ['plugins'] as SectionId[],
      ineffective: [pluginFailure('plugins')],
    });
    assert.deepEqual(first, ['plugins']);
    assert.deepEqual((await loadSyncState(tmp)).unlandedSections, ['plugins'], '必须真的落盘（重启后仍然生效）');

    // 同一结论再跑一次：不重复写盘（内容没变就不落盘）
    const before = await fs.readFile(path.join(tmp, 'sync-state.json'), 'utf8');
    await recordUnlandedAfterApply(deps, { applied: ['plugins'] as SectionId[], ineffective: [pluginFailure('plugins')] });
    assert.equal(await fs.readFile(path.join(tmp, 'sync-state.json'), 'utf8'), before, '内容未变 ⇒ 不动盘');

    // 干净落地 ⇒ 清除，且键整个消失（老读侧看到的形状与从未写过时一致）
    const cleared = await recordUnlandedAfterApply(deps, { applied: ['plugins'] as SectionId[], ineffective: [] });
    assert.deepEqual(cleared, []);
    const state = await loadSyncState(tmp);
    assert.equal(state.unlandedSections, undefined, '清空后字段必须缺席，而不是留 []');
    const raw = JSON.parse(await fs.readFile(path.join(tmp, 'sync-state.json'), 'utf8')) as Record<string, unknown>;
    assert.equal('unlandedSections' in raw, false);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-旧文件与损坏形状：缺字段/非数组/含垃圾一律当空集', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-unlanded-shape-'));
  try {
    await saveSyncState(tmp, {
      schemaVersion: 3, lastSyncAt: '2026-11-15T00:00:00.000Z', sections: {}, ancestorId: '', lastSnapshotId: '',
    } as never);
    assert.equal((await loadSyncState(tmp)).unlandedSections, undefined, '没写过的老文件读回 undefined');

    const rawPath = path.join(tmp, 'sync-state.json');
    const raw = JSON.parse(await fs.readFile(rawPath, 'utf8')) as Record<string, unknown>;
    raw['unlandedSections'] = ['plugins', '', 42, null, 'plugins', 'settings'];
    await fs.writeFile(rawPath, JSON.stringify(raw), 'utf8');
    assert.deepEqual((await loadSyncState(tmp)).unlandedSections, ['plugins', 'settings'], '只留非空字符串、去重排序');

    raw['unlandedSections'] = 'plugins';
    await fs.writeFile(rawPath, JSON.stringify(raw), 'utf8');
    assert.equal((await loadSyncState(tmp)).unlandedSections, undefined, '非数组 ⇒ 视同空集（诊断字段绝不抛错）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});


// ============================================================================
// R-1：unlanded 的写盘必须**定向**（链内重读 + 只覆盖 applyingSections/unlandedSections）
//
// 原缺陷：recordUnlandedAfterApply 是 load→save 盲写整份状态；结算期间另一写者刚落盘的字段
// （pendingMerge / 基线 / 任何并发改动）会被它读到的旧快照整份覆盖 —— 与 A-3 同一类丢失更新。
// 修法：所有写路径都走 state-writes.ts 的 updateSyncStateKeys（进程内串行 + 链内重读 + 只写这两键）。
// ============================================================================

test('unlanded-writes-are-targeted: 结算期间另一写者刚落盘，结算后两边都还在（R-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-unlanded-targeted-'));
  try {
    const deps = { stateDir: tmp, fsx: createSnapshotFs(), msg: zhMsg };
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      pendingMerge: { remoteSnapshotId: 'snap-x', sections: ['sessions'] as SectionId[], since: '2026-11-20T00:00:00.000Z' },
    });

    // 另一写者抢在结算之前进入同一条串行链（真实对应：pending-merge / baseline 的落盘），
    // 它的写会被门挡一下 —— 结算的写必须排在它后面、并且**只覆盖自己那两个键**。
    let releaseWrite: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const otherWriter = updateSyncStateKeys(deps, async () => {
      await gate;
      return { applyingSections: ['settings'] as SectionId[] };
    });

    const written = recordUnlandedAfterApply(deps, {
      applied: ['plugins'] as SectionId[],
      ineffective: [pluginFailure('plugins')],
    });
    releaseWrite();
    await otherWriter;
    assert.deepEqual(await written, ['plugins']);

    const after = await loadSyncState(tmp);
    assert.deepEqual(after.unlandedSections, ['plugins'], '结算结论必须还在（盲写会被后落的写者整份覆盖）');
    assert.deepEqual(after.applyingSections, ['settings'], '另一写者刚落盘的分区不得被结算覆盖');
    assert.deepEqual(after.pendingMerge?.sections, ['sessions'], '待裁决不许被结算顺手抹掉');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
