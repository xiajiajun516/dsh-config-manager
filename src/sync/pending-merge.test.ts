import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { pendingMergeFor, recordPendingMerge } from './pending-merge.ts';
import { convergeApplyingResidue } from './apply-accounting.ts';
import { loadSyncState, saveSyncState } from './sync-state.ts';
import { createSnapshotFs } from './fs.ts';
import { zhMsg } from '../core/messages.ts';
import type { SyncState } from './sync-state.ts';
import type { SectionId } from '../schema/types.ts';

const NOW = '2026-11-15T00:00:00.000Z';
const LATER = '2026-11-15T03:00:00.000Z';

function stateWith(sections: SectionId[], remoteSnapshotId: string, since: string): SyncState {
  return { version: 1, sections: {}, pendingMerge: { remoteSnapshotId, sections, since } } as unknown as SyncState;
}

/**
 * issue #146 成因链（follow-up）：pendingMerge 同时是「这轮还要扣下哪些分区」的事实源，
 * 而每轮上报的冲突只是「本轮查出来的那一部分」—— 替换语义会让上一轮的分区凭空消失，
 * 下一轮该分区若判无冲突就整分区上行（正是 #146 的插件列表被覆盖回去）。
 */
test('pendingMergeFor: 同一远端快照上连续上报取并集（不同来源的扣下不得互相抹掉）', () => {
  const first = pendingMergeFor(stateWith(['plugins'], 'sync-r1', NOW), 'sync-r1', ['plugins'], NOW);
  assert.deepEqual(first.sections, ['plugins']);

  const second = pendingMergeFor(stateWith(first.sections, 'sync-r1', first.since), 'sync-r1', ['mcp'], LATER);
  assert.deepEqual(second.sections, ['plugins', 'mcp'], '上一轮的 plugins 必须留下');
  assert.equal(second.since, NOW, '并集不刷新 since（界面上的「等多久」保持首次）');

  const third = pendingMergeFor(stateWith(second.sections, 'sync-r1', second.since), 'sync-r1', ['plugins'], LATER);
  assert.deepEqual(third.sections, ['plugins', 'mcp'], '重复上报不产生重复项');
});

test('pendingMergeFor: 远端换了一版 → 重新计时、重新计集合（旧快照的待裁决已作废）', () => {
  const next = pendingMergeFor(stateWith(['plugins'], 'sync-r1', NOW), 'sync-r2', ['mcp'], LATER);
  assert.deepEqual(next.sections, ['mcp'], '换快照后不继承旧集合');
  assert.equal(next.since, LATER, '换快照要重新计时');
});

test('pendingMergeFor: 没有历史待裁决 → 直接用本轮集合', () => {
  const fresh = pendingMergeFor({ version: 1, sections: {} } as unknown as SyncState, 'sync-r1', ['settings'], NOW);
  assert.deepEqual(fresh, { remoteSnapshotId: 'sync-r1', sections: ['settings'], since: NOW });
});

// ============================================================================
// R-1（同族）：`pendingMerge` 的写盘必须**定向**（链内重读 + 只覆盖自己的键）
//
// 原缺陷：recordPendingMerge 先 load 一份旧状态算出 pending，再整份 save。与**链外**写者
// （此处 = 崩溃残留收敛改 `applyingSections`/`unlandedSections`）交错时，两笔写各自基于
// 自己读到的旧盘面 ⇒ 后落的那笔把前一笔整份盖掉（丢失更新）。修法：两股写都进同一条
// 串行链（state-writes.ts），写前重读、只覆盖点名的键。
// ============================================================================

/** 轮询到 predicate 成立或超时；返回 predicate 最终是否成立。 */
async function waitFor(predicate: () => Promise<boolean>, budgetMs = 200): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return predicate();
}

test('pending-merge-writes-are-targeted: 收敛（改 applyingSections）与记 pendingMerge 交错，两边都保住', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-pending-targeted-'));
  try {
    const deps = { stateDir: tmp, fsx: createSnapshotFs(), msg: zhMsg };
    // 盘面 = 上一轮 apply 崩溃留下的残留（`applyingSections` 有 plugins）
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...seeded, applyingSections: ['plugins'] as SectionId[] });

    // 链 A：崩溃残留收敛。exportApplied 跑在 updateSyncStateKeys 的 mutate 内部 ——
    // 也就是「链 A 已持有写入链、尚未落盘」的那一刻，用闸门把它钉在这个窗口里。
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reachedGate: () => void = () => {};
    const reached = new Promise<void>((resolve) => {
      reachedGate = resolve;
    });
    const chainA = convergeApplyingResidue(deps, () => loadSyncState(tmp), {
      // null = 证明不了「已落地」⇒ fail-closed 转未落地（正是会写盘的那条分支）
      exportApplied: async () => {
        reachedGate();
        await gate;
        return null;
      },
    });
    await reached;

    // 链 B：记待裁决（真实对应 merge 的冲突分支）。固定实现里它排在链 A 之后；
    // 盲写实现里它会立刻读盘 + 立刻写盘，落在链 A 之下。
    const chainB = recordPendingMerge(deps, 'sync-r1', ['sessions'] as SectionId[], '2026-11-25T00:00:00.000Z');
    // 盲写变异体会在这里先把自己的盘写完（固定实现永远等不到 ⇒ 到点放行，语义不变）
    await waitFor(async () => (await loadSyncState(tmp)).pendingMerge !== undefined, 200);
    release();
    const [conv, pending] = await Promise.all([chainA, chainB]);

    assert.equal(conv.writeFailed, undefined, '链 A 必须正常落盘（不许降级成 writeFailed）');
    assert.deepEqual(pending?.sections, ['sessions'], 'B 自己记下的待裁决必须回传');
    const after = await loadSyncState(tmp);
    assert.deepEqual(after.pendingMerge?.sections, ['sessions'], 'B 的待裁决不许被 A 的收敛整份覆盖（盲写会丢）');
    assert.deepEqual(after.unlandedSections, ['plugins'], 'A 的未落地记账同样不许丢');
    assert.equal(after.applyingSections, undefined, 'A 的「摘标记」必须真的落盘');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
