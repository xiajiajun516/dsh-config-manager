/**
 * 一键同步确认弹窗的步骤条模型单测（S-01..S-08）。
 *
 * 与 `import-stepper.test.ts` 同一套口径：只验证「phase/stage → 索引 → 每步 state」，
 * 不碰 React 与字典（labelKey 的字符串形状单独钉一条，防止改名时静默错键）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SYNC_CONFIRM_STEPS, syncConfirmStepIndex, syncConfirmStepperModel,
  type SyncConfirmPhase, type SyncConfirmStage,
} from './sync-confirm-stepper.ts';

test('S-01 三个阶段各自落在自己的索引上', () => {
  const cases: [SyncConfirmStage, number][] = [['decide', 0], ['consult', 1], ['confirm', 2]];
  for (const [stage, index] of cases) {
    assert.equal(syncConfirmStepIndex(stage, 'idle'), index, stage);
  }
});

test('S-02 执行中与完成后由 phase 接管（不再停在确认屏）', () => {
  assert.equal(syncConfirmStepIndex('confirm', 'applying'), 3);
  assert.equal(syncConfirmStepIndex('confirm', 'done'), 4);
  assert.equal(syncConfirmStepIndex('confirm', 'failed'), 4);
});

test('S-03 取消请求在飞时不推进步骤条', () => {
  assert.equal(syncConfirmStepIndex('confirm', 'cancelling'), 2);
  assert.equal(syncConfirmStepIndex('decide', 'cancelling'), 0);
});

test('S-04 五步顺序固定', () => {
  assert.deepEqual([...SYNC_CONFIRM_STEPS], ['decide', 'consult', 'confirm', 'execute', 'result']);
});

test('S-05 index 之前 done、当前 current、之后 todo', () => {
  const model = syncConfirmStepperModel({ stage: 'consult', phase: 'idle' });
  assert.equal(model.index, 1);
  assert.deepEqual(model.steps.map((s) => s.state), ['done', 'current', 'todo', 'todo', 'todo']);
});

test('S-06 终态：前四步 done、完成步 current', () => {
  const model = syncConfirmStepperModel({ stage: 'confirm', phase: 'done' });
  assert.equal(model.index, 4);
  assert.deepEqual(model.steps.map((s) => s.state), ['done', 'done', 'done', 'done', 'current']);
});

test('S-07 labelKey 与 stage key 一一对应（字典键形状）', () => {
  const model = syncConfirmStepperModel({ stage: 'decide', phase: 'idle' });
  assert.deepEqual(model.steps.map((s) => s.labelKey), [
    'syncflow.stage.decide', 'syncflow.stage.consult', 'syncflow.stage.confirm',
    'syncflow.stage.execute', 'syncflow.stage.result',
  ]);
});

test('S-08 退回上一屏时步骤条跟着退（不谎报已看过检查）', () => {
  const phases: SyncConfirmPhase[] = ['idle', 'applying', 'done'];
  // 执行后 phase 恒在不回退的集合里；只验证 idle 下 stage 的真实影响
  for (const stage of ['decide', 'consult', 'confirm'] as SyncConfirmStage[]) {
    assert.equal(syncConfirmStepIndex(stage, phases[0]!), SYNC_CONFIRM_STEPS.indexOf(stage));
  }
});
