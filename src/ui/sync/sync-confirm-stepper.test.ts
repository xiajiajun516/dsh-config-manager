/**
 * 步骤条纯函数的单测（`src/ui/` 纯函数必须有 node 单测）。
 *
 * 钉住的是**用户能看见的承诺**：四条腿的顺序固定、"执行中/完成"由 phase 接管、
 * 取消在飞时不推进、回退时步骤条跟着退。这些一旦漂移，界面就会说假话。
 *
 * 2026-11-30 第二轮：中间的"迁移前检查"整步移除（用户要求），四条腿变成
 * 逐项确认 → 确认 → 执行 → 完成。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SYNC_CONFIRM_STEPS, syncConfirmStepIndex, syncConfirmStepperModel,
  type SyncConfirmPhase, type SyncConfirmStage,
} from './sync-confirm-stepper.ts';

test('S-01 两步各自落在自己的索引上', () => {
  const cases: [SyncConfirmStage, number][] = [['decide', 0], ['confirm', 1]];
  for (const [stage, index] of cases) {
    assert.equal(syncConfirmStepIndex(stage, 'idle'), index, stage);
  }
});

test('S-02 执行中与完成后由 phase 接管（不再停在确认屏）', () => {
  assert.equal(syncConfirmStepIndex('confirm', 'applying'), 2);
  assert.equal(syncConfirmStepIndex('confirm', 'done'), 3);
  assert.equal(syncConfirmStepIndex('confirm', 'failed'), 3);
});

test('S-03 取消请求在飞时不推进步骤条', () => {
  assert.equal(syncConfirmStepIndex('confirm', 'cancelling'), 1);
  assert.equal(syncConfirmStepIndex('decide', 'cancelling'), 0);
});

test('S-04 四步顺序固定（迁移前检查已移除）', () => {
  assert.deepEqual([...SYNC_CONFIRM_STEPS], ['decide', 'confirm', 'execute', 'result']);
});

test('S-05 index 之前 done、当前 current、之后 todo', () => {
  const model = syncConfirmStepperModel({ stage: 'confirm', phase: 'idle' });
  assert.equal(model.index, 1);
  assert.deepEqual(model.steps.map((s) => s.state), ['done', 'current', 'todo', 'todo']);
});

test('S-06 终态：前三步 done、完成步 current', () => {
  const model = syncConfirmStepperModel({ stage: 'confirm', phase: 'done' });
  assert.equal(model.index, 3);
  assert.deepEqual(model.steps.map((s) => s.state), ['done', 'done', 'done', 'current']);
});

test('S-07 labelKey 与 stage key 一一对应（字典键形状）', () => {
  const model = syncConfirmStepperModel({ stage: 'decide', phase: 'idle' });
  assert.deepEqual(model.steps.map((s) => s.labelKey), [
    'syncflow.stage.decide', 'syncflow.stage.confirm',
    'syncflow.stage.execute', 'syncflow.stage.result',
  ]);
});

test('S-08 退回上一屏时步骤条跟着退（不谎报已完成）', () => {
  const phases: SyncConfirmPhase[] = ['idle', 'applying', 'done'];
  // 执行后 phase 恒在不回退的集合里；只验证 idle 下 stage 的真实影响
  for (const stage of ['decide', 'confirm'] as SyncConfirmStage[]) {
    assert.equal(syncConfirmStepIndex(stage, phases[0]!), SYNC_CONFIRM_STEPS.indexOf(stage));
  }
});
