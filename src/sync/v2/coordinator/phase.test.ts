/**
 * 状态机（WS-E）：直接以 `contracts.ts` 的 `LEGAL_TRANSITIONS` 为唯一事实源。
 *
 * 这里刻意**不**断言"哪条边存在"（那是契约本身的内容，改了契约该由契约的测试负责），
 * 只断言编排层用它的三个性质：
 * 1. 20 态全部在表里（漏一个就会出现"某态永远无法离开"或"永远无法到达"）；
 * 2. 每个目标都是合法状态（拼错的字符串不得被静默接受）；
 * 3. 自环非法、非法边必须抛错且不改变当前状态 —— 这是 R-07「不许跳过校验直接提交」的
 *    最底层保障：状态都不许瞎跳，提交自然也不能瞎跳。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGAL_TRANSITIONS, SYNC_PHASES } from '../contracts.ts';
import { PHASE_VIOLATION_NAME, assertLegalTransition, createPhaseController, isLegalTransition } from './phase.ts';

test('转移表覆盖全部 20 态，不多不少', () => {
  assert.equal(SYNC_PHASES.length, 20);
  assert.equal(Object.keys(LEGAL_TRANSITIONS).length, SYNC_PHASES.length);
  for (const phase of SYNC_PHASES) {
    assert.ok(phase in LEGAL_TRANSITIONS, `状态 ${phase} 缺少转移定义`);
  }
});

test('转移表的每个目标都是合法状态（无拼写漂移）', () => {
  for (const phase of SYNC_PHASES) {
    for (const target of LEGAL_TRANSITIONS[phase]) {
      assert.ok(SYNC_PHASES.includes(target), `${phase} → ${target}：目标不是合法状态`);
    }
  }
});

test('自环一律非法（同一轮不得原地"重新进入"某阶段）', () => {
  for (const phase of SYNC_PHASES) {
    assert.equal(isLegalTransition(phase, phase), false, `${phase} 自环应为非法`);
  }
});

test('isLegalTransition 与转移表逐条一致', () => {
  for (const from of SYNC_PHASES) {
    for (const to of SYNC_PHASES) {
      const expected = LEGAL_TRANSITIONS[from].includes(to);
      assert.equal(isLegalTransition(from, to), expected, `${from} → ${to}`);
    }
  }
});

test('assertLegalTransition: 非法边抛 SyncPhaseViolation，消息带两端状态', () => {
  assert.throws(
    () => {
      assertLegalTransition('idle', 'committing');
    },
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, PHASE_VIOLATION_NAME);
      assert.match(error.message, /idle/);
      assert.match(error.message, /committing/);
      return true;
    },
  );
});

test('assertLegalTransition: 合法边不抛', () => {
  assert.doesNotThrow(() => {
    assertLegalTransition('idle', 'detecting');
  });
});

test('createPhaseController: 合法推进更新 current', () => {
  const controller = createPhaseController();
  assert.equal(controller.current, 'idle');
  controller.to('detecting');
  controller.to('scanning');
  assert.equal(controller.current, 'scanning');
});

test('createPhaseController: 非法推进抛错且当前状态不动（不允许半途改状态）', () => {
  const controller = createPhaseController();
  controller.to('detecting');
  assert.throws(
    () => {
      controller.to('completed');
    },
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, PHASE_VIOLATION_NAME);
      return true;
    },
  );
  assert.equal(controller.current, 'detecting');
});
