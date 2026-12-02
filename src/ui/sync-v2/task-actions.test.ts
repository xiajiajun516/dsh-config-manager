/**
 * `task-actions.ts` 的判定矩阵。
 *
 * 依据是队列真会接受什么，不是 UI 想给什么：
 * - `src/sync/v2/state/task-queue.ts:setPausedLocked` 只对 `queued` 放开，其余抛 `task-state`；
 * - `cancel` 在队列里对 `queued` / `running` 有效，终态无意义；
 * - 暂停的表达是 `state: 'queued'` + `pausedAt`，`phase` 保持暂停前那一态（不参与判定）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { projectActionVisibility, visibleActions } from './task-actions.ts';
import type { SyncTask } from '../../sync/v2/contracts.ts';

const STATES: readonly SyncTask['state'][] = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'dead',
];

test('action-01 终态一个按钮都不出现（disabled 不是答案，不渲染才是）', () => {
  for (const state of ['succeeded', 'failed', 'cancelled', 'dead'] as const) {
    for (const paused of [false, true]) {
      const visibility = projectActionVisibility({ state, paused });
      assert.deepEqual(visibility, { cancel: false, pause: false, resume: false }, `${state}/${String(paused)}`);
      assert.deepEqual(visibleActions(visibility), []);
    }
  }
});

test('action-02 queued 未暂停：取消 + 暂停，没有恢复', () => {
  const visibility = projectActionVisibility({ state: 'queued', paused: false });
  assert.deepEqual(visibility, { cancel: true, pause: true, resume: false });
  assert.deepEqual(visibleActions(visibility), ['cancel', 'pause']);
});

test('action-03 queued 已暂停：取消 + 恢复，没有暂停（再暂停是幂等空操作，不给按钮）', () => {
  const visibility = projectActionVisibility({ state: 'queued', paused: true });
  assert.deepEqual(visibility, { cancel: true, pause: false, resume: true });
  assert.deepEqual(visibleActions(visibility), ['cancel', 'resume']);
});

test('action-04 running：只有取消 —— 队列会拒绝 running 的 pause，不给必然失败的按钮', () => {
  for (const paused of [false, true]) {
    const visibility = projectActionVisibility({ state: 'running', paused });
    assert.deepEqual(visibility, { cancel: true, pause: false, resume: false }, `paused=${String(paused)}`);
    assert.deepEqual(visibleActions(visibility), ['cancel']);
  }
});

test('action-05 覆盖全部六个状态 × paused 两态，且每格都可解释', () => {
  let cells = 0;
  for (const state of STATES) {
    for (const paused of [false, true]) {
      cells += 1;
      const visibility = projectActionVisibility({ state, paused });
      const terminal = state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'dead';
      if (terminal) assert.equal(visibleActions(visibility).length, 0, `${state} 必须零按钮`);
      else assert.ok(visibleActions(visibility).length > 0, `${state} 至少一个按钮`);
      // 反向自检：任何状态下都不许同时出现「暂停」与「恢复」。
      assert.ok(!(visibility.pause && visibility.resume), `${state}/${String(paused)} 不能两个都出现`);
    }
  }
  assert.equal(cells, 12);
});

test('action-06 顺序固定为取消 → 暂停 → 恢复（渲染顺序不随状态抖动）', () => {
  const order = visibleActions(projectActionVisibility({ state: 'queued', paused: false }));
  assert.deepEqual(order, ['cancel', 'pause']);
  const reversed = [...order].reverse();
  assert.notDeepEqual(reversed, order);
});
