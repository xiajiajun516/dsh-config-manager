/**
 * stepper-timeline 纯逻辑单测（node --test，无 DOM）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  stepperActiveIndex,
  stepperKeyTarget,
  stepperProgressRatio,
  stepperTransitionPlan,
} from './stepper-timeline.ts'

test('stepperActiveIndex: 取 current 索引；全 done 时取末位；空数组返回 -1', () => {
  assert.equal(stepperActiveIndex([]), -1)
  assert.equal(stepperActiveIndex([{ state: 'current' }, { state: 'todo' }]), 0)
  assert.equal(stepperActiveIndex([{ state: 'done' }, { state: 'current' }, { state: 'todo' }]), 1)
  assert.equal(stepperActiveIndex([{ state: 'done' }, { state: 'done' }]), 1)
  assert.equal(stepperActiveIndex([{ state: 'todo' }, { state: 'todo' }]), 0)
})

test('stepperProgressRatio: 按首末节点间比例输出 0..1 供 scaleX 使用', () => {
  assert.equal(stepperProgressRatio(0, 6), 0)
  assert.equal(stepperProgressRatio(1, 6), 0.2)
  assert.equal(stepperProgressRatio(5, 6), 1)
  assert.equal(stepperProgressRatio(10, 6), 1)
  assert.equal(stepperProgressRatio(0, 1), 0)
})

test('stepperTransitionPlan: 单步 350ms，每多跨一步 +250ms；前进正序点亮、回退反向熄灭', () => {
  const same = stepperTransitionPlan(2, 2)
  assert.equal(same.direction, 'none')
  assert.equal(same.durationMs, 0)
  assert.equal(same.nodeDelaysMs.size, 0)

  const single = stepperTransitionPlan(0, 1)
  assert.equal(single.direction, 'forward')
  assert.equal(single.durationMs, 350)
  assert.equal(single.nodeDelaysMs.get(1), 350)

  const multiForward = stepperTransitionPlan(0, 3)
  assert.equal(multiForward.direction, 'forward')
  assert.equal(multiForward.durationMs, 850) // 350 + 2 * 250
  assert.ok((multiForward.nodeDelaysMs.get(1) ?? 0) < (multiForward.nodeDelaysMs.get(2) ?? 0))
  assert.ok((multiForward.nodeDelaysMs.get(2) ?? 0) < (multiForward.nodeDelaysMs.get(3) ?? 0))
  assert.equal(multiForward.nodeDelaysMs.get(3), 850)

  const multiBack = stepperTransitionPlan(3, 1)
  assert.equal(multiBack.direction, 'backward')
  assert.equal(multiBack.durationMs, 600) // 350 + 1 * 250
  assert.equal(multiBack.nodeDelaysMs.get(2), 300)
  assert.equal(multiBack.nodeDelaysMs.get(1), 600)
})

test('stepperKeyTarget: 方向键与 Home/End 在合法范围内夹紧', () => {
  assert.equal(stepperKeyTarget('ArrowRight', 0, 4), 1)
  assert.equal(stepperKeyTarget('ArrowRight', 3, 4), 3)
  assert.equal(stepperKeyTarget('ArrowLeft', 0, 4), 0)
  assert.equal(stepperKeyTarget('ArrowLeft', 2, 4), 1)
  assert.equal(stepperKeyTarget('Home', 3, 4), 0)
  assert.equal(stepperKeyTarget('End', 0, 4), 3)
  assert.equal(stepperKeyTarget('Enter', 1, 4), null)
})
