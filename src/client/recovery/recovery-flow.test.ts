/**
 * `recovery-flow.ts` 的行为守卫：5 步流程的「现在第几步」逐态钉住。
 *
 * 为什么值得测：`Stepper` 只是画，真值全在这个纯函数里；它一错，用户看到的是
 * 「已经执行完了却还停在第 3 步」这类不可自证的状态谎报。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  RECOVERY_FLOW_STEPS, recoveryFlowCurrent, recoveryFlowIndex, recoveryFlowSteps,
  type RecoveryFlowInput, type RecoveryFlowStepKey,
} from './recovery-flow.ts'

const base: RecoveryFlowInput = { selected: false, confirming: false, running: false, verified: false }

const LABELS: Record<RecoveryFlowStepKey, string> = {
  list: '列表', preview: '预览', confirm: '确认', execute: '执行', verify: '校验',
}

test('R-F1：五步顺序固定，且与判定顺序同源', () => {
  assert.deepEqual(RECOVERY_FLOW_STEPS, ['list', 'preview', 'confirm', 'execute', 'verify'])
})

test('R-F2：空态停在第 1 步（列表）', () => {
  assert.equal(recoveryFlowCurrent(base), 'list')
  assert.equal(recoveryFlowIndex(base), 0)
})

test('R-F3：逐态推进——选中→预览，确认中→确认，执行中→执行，有校验结果→校验', () => {
  assert.equal(recoveryFlowCurrent({ ...base, selected: true }), 'preview')
  assert.equal(recoveryFlowCurrent({ ...base, selected: true, confirming: true }), 'confirm')
  assert.equal(recoveryFlowCurrent({ ...base, selected: true, confirming: true, running: true }), 'execute')
  assert.equal(recoveryFlowCurrent({ ...base, selected: true, confirming: true, running: true, verified: true }), 'verify')
  assert.equal(recoveryFlowIndex({ ...base, selected: true, confirming: true, running: true, verified: true }), 4)
})

test('R-F4：后发生的信号优先（执行完仍 running 时不得退回确认步）', () => {
  // 确认弹窗没关、但已经在跑：必须显示「执行」而不是「确认」
  assert.equal(recoveryFlowCurrent({ ...base, selected: true, confirming: true, running: true }), 'execute')
  // 有校验结果时，running 残留也不得覆盖终态
  assert.equal(recoveryFlowCurrent({ ...base, running: true, verified: true }), 'verify')
})

test('R-F5：Stepper 的 done/current/todo 分段与当前步一致', () => {
  const steps = recoveryFlowSteps({ ...base, selected: true, confirming: true }, LABELS)
  assert.equal(steps.length, 5)
  assert.deepEqual(steps.map((s) => s.state), ['done', 'done', 'current', 'todo', 'todo'])
  assert.deepEqual(steps.map((s) => s.label), ['列表', '预览', '确认', '执行', '校验'])
  assert.deepEqual(steps.map((s) => s.key), ['list', 'preview', 'confirm', 'execute', 'verify'])
})

test('R-F6：第一态全部 todo 除首步；终态前四步 done', () => {
  assert.deepEqual(recoveryFlowSteps(base, LABELS).map((s) => s.state), ['current', 'todo', 'todo', 'todo', 'todo'])
  const last = recoveryFlowSteps({ ...base, selected: true, confirming: true, running: true, verified: true }, LABELS)
  assert.deepEqual(last.map((s) => s.state), ['done', 'done', 'done', 'done', 'current'])
})

/**
 * 接线守卫（源码模式，与本仓 `profiles-incomplete-ui.test.ts` 同风格）。
 *
 * 纯函数测对了不等于界面接上了：本仓 React 侧没有组件测试框架，所以「组件确实把**真实状态字段**
 * 传给了模型、并且真的渲染了 Stepper」这一条只能用源码断言钉住。
 */
test('R-F7：RecoveryPanel 真的把 4 个真实状态字段接进 recoveryFlowSteps 并渲染 Stepper', async () => {
  const fs = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const src = fs.readFileSync(fileURLToPath(new URL('./RecoveryIncidentSection.tsx', import.meta.url)), 'utf8')

  assert.match(src, /import \{[^}]*\bStepper\b[^}]*\} from '\.\.\/common\/primitives\/ui\.tsx'/, '必须从共享原语引入 Stepper，不得自绘')
  assert.match(src, /<Stepper\b/, '必须真的渲染 Stepper')

  // 四个字段逐个钉：少一个，「第几步」就会永远停在第 1 步而没人发现
  assert.match(src, /selected:\s*state\.selectedOperationId !== null/, '第一步判据必须是真实的选中态')
  assert.match(src, /confirming:\s*confirmOpen/, '确认步判据必须是真实的弹窗开关')
  assert.match(src, /running:\s*state\.running/, '执行步判据必须是真实的进行中态')
  assert.match(src, /verified:\s*state\.verifyResult !== null/, '校验步判据必须是真实的校验结果')
  assert.match(src, /steps=\{recoveryFlowSteps\(/, 'steps 必须来自纯函数模型，不得在组件里另算')
})

test('R-F8：5 步文案在 zh/en 两套字典里都存在且非空', async () => {
  const { zh, en } = await import('./recovery-locales.ts')
  const keys = [
    'recovery.flow.label', 'recovery.flow.list', 'recovery.flow.preview',
    'recovery.flow.confirm', 'recovery.flow.execute', 'recovery.flow.verify',
  ] as const
  for (const key of keys) {
    assert.equal(typeof zh[key], 'string', 'zh 缺键：' + key)
    assert.equal(typeof en[key], 'string', 'en 缺键：' + key)
    assert.ok(zh[key].trim() !== '', 'zh 文案不得为空：' + key)
    assert.ok(en[key].trim() !== '', 'en 文案不得为空：' + key)
  }
})
