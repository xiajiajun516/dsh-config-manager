/**
 * SYNC-LOCK-05：「超时」与「读不出」的判据必须是**类型**，不能是 message。
 *
 * 为什么这组用例值得单列：两者的处置方向相反 —— 超时只要再点一次，读不出要去查权限/盘面。
 * 旧的 message 白名单认不出内层冒上来的 `AbortError`，于是「读得太慢」被说成「读不出」。
 * 这里用假 provider（不碰网络）把三种竞态钉死，再用反向守卫证明非超时不会被误收。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  classifyUnavailableReason,
  describeUnreadableDetail,
  LEGACY_TIMEOUT_MESSAGES,
  PROVIDER_READ_TIMEOUT_TARGET_MS,
} from '../../src/routes/sync-v2-reason.ts'
import { WithTimeoutError, withTimeout } from '../../src/routes/route-support.ts'
import { DEFAULT_SYNC_TIMEOUT_MS } from '../../src/sync/transport.ts'

const PROVIDER_TIMEOUT_MESSAGE = 'sync-v2-provider-read-timeout'

/** 假 provider：到点 reject 指定错误。不碰网络，也不依赖宿主。 */
function rejectingProvider(error: unknown, delayMs: number): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    setTimeout(() => reject(error), delayMs)
  })
}

/** 永不 settle 的 promise：专供「外层先超时」用（无定时器，不拖住进程退出）。 */
function neverSettles(): Promise<never> {
  return new Promise<never>(() => {})
}

function abortError(): Error {
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
}

/* -------------------------------------------------- 类型本身 */

test('SYNC-LOCK-05-01 WithTimeoutError：code=ETIMEDOUT、name 正确，仍是 Error', () => {
  const error = new WithTimeoutError(PROVIDER_TIMEOUT_MESSAGE)
  assert.ok(error instanceof Error)
  assert.equal(error.name, 'WithTimeoutError')
  assert.equal(error.code, 'ETIMEDOUT')
  // message 只是兼容：原样保留调用方给的文案。
  assert.equal(error.message, PROVIDER_TIMEOUT_MESSAGE)
})

/* -------------------------------------------------- 三种竞态 */

test('SYNC-LOCK-05-02 竞态①内层先超时：AbortError 冒上来仍判 timeout', async () => {
  const inner = rejectingProvider(abortError(), 1)
  // 外层给足预算，确保是内层先到 —— 这正是真机上发生的那一种。
  await assert.rejects(
    withTimeout(inner, PROVIDER_READ_TIMEOUT_TARGET_MS, PROVIDER_TIMEOUT_MESSAGE),
    (error: unknown) => {
      assert.equal(classifyUnavailableReason(error), 'timeout', 'AbortError 不许被说成「读不出」')
      return true
    },
  )
})

test('SYNC-LOCK-05-03 竞态②外层先超时：WithTimeoutError → timeout', async () => {
  await assert.rejects(
    withTimeout(neverSettles(), 5, PROVIDER_TIMEOUT_MESSAGE),
    (error: unknown) => {
      assert.ok(error instanceof WithTimeoutError, '外层超时必须抛带类型的错误')
      assert.equal(classifyUnavailableReason(error), 'timeout')
      return true
    },
  )
})

test('SYNC-LOCK-05-04 竞态③两层同刻：无论谁先 reject，结论都是 timeout', async () => {
  // 同刻：内层 5ms 后抛 AbortError，外层预算也是 5ms —— 胜者不确定，结论必须确定。
  const race = withTimeout(rejectingProvider(abortError(), 5), 5, PROVIDER_TIMEOUT_MESSAGE)
  await assert.rejects(race, (error: unknown) => {
    assert.equal(classifyUnavailableReason(error), 'timeout', '同刻竞态不允许落到 state-unreadable')
    return true
  })
})

/* -------------------------------------------------- 类型 / code / name 各路的判定 */

test('SYNC-LOCK-05-05 ETIMEDOUT 与 TimeoutError 也认作 timeout（判据不看 message）', () => {
  assert.equal(classifyUnavailableReason(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), 'timeout')
  assert.equal(classifyUnavailableReason(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout')
  // 不带任何 message 也能判对：这正说明判据不是 message。
  assert.equal(classifyUnavailableReason(Object.assign(new Error(''), { code: 'ETIMEDOUT' })), 'timeout')
})

test('SYNC-LOCK-05-06 ERR_CANCELED 同样归 timeout（本路径的 abort 只由内层预算触发）', () => {
  assert.equal(classifyUnavailableReason(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })), 'timeout')
})

test('SYNC-LOCK-05-07 message 兼容通道：命中旧白名单仍算 timeout，且可注入替换', () => {
  for (const message of LEGACY_TIMEOUT_MESSAGES) {
    assert.equal(classifyUnavailableReason(new Error(message)), 'timeout', `${message} 兼容通道失效`)
  }
  // 注入空列表 = 关掉兼容通道：同一条 message 不再被判成超时，证明它只是兜底、不起判据作用。
  assert.equal(classifyUnavailableReason(new Error(PROVIDER_TIMEOUT_MESSAGE), []), 'state-unreadable')
})

/* -------------------------------------------------- 反向守卫：非超时不许被误收 */

test('SYNC-LOCK-05-08 反向守卫：EACCES / EPERM / SyntaxError / 非 Error 一律 state-unreadable', () => {
  const eacces = Object.assign(new Error('EACCES: permission denied, open \'/home/u/.dsh/state.json\''), { code: 'EACCES' })
  const eperm = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
  const brokenJson = new SyntaxError('Unexpected token < in JSON at position 0')

  for (const [label, error] of [['EACCES', eacces], ['EPERM', eperm], ['SyntaxError', brokenJson]] as const) {
    assert.equal(classifyUnavailableReason(error), 'state-unreadable', `${label} 不许被判成超时`)
  }
  for (const value of ['boom', null, undefined, 42, Symbol('s'), []]) {
    assert.equal(classifyUnavailableReason(value), 'state-unreadable', `${String(value)} 不许被判成超时`)
  }
})

test('SYNC-LOCK-05-09 detail 只取 code：EACCES → "EACCES"，绝不带 message 原文', () => {
  const error = Object.assign(
    new Error('EACCES: permission denied, open \'/home/user/.dsh/config-manager/state.json\''),
    { code: 'EACCES' },
  )
  const detail = describeUnreadableDetail(error)
  assert.equal(detail, 'EACCES')
  assert.ok(!String(detail).includes('/home/user'), 'detail 不许带出绝对路径')
  assert.ok(!String(detail).includes('permission denied'), 'detail 不许带出 message 原文')
})

test('SYNC-LOCK-05-10 detail 的兜底：无 code → null；形状不像码 → null', () => {
  assert.equal(describeUnreadableDetail(new SyntaxError('bad json')), null)
  assert.equal(describeUnreadableDetail('boom'), null)
  assert.equal(describeUnreadableDetail(null), null)
  // 形状不合法（小写 / 带斜杠 / 带空格）一律拒绝，防止把路径或整句话当 detail 透出去。
  for (const bad of ['eacces', '/home/u/x', 'EACCES: permission denied', 'E ACCES', '']) {
    assert.equal(describeUnreadableDetail(Object.assign(new Error('x'), { code: bad })), null, `code=${bad} 不该被放行`)
  }
})

/* -------------------------------------------------- 预算目标值 */

test('SYNC-LOCK-05-11 外层目标必须严格大于内层预算，且内层不小于 120 s', () => {
  assert.equal(PROVIDER_READ_TIMEOUT_TARGET_MS, 150_000, '目标值被改动过：先解释再改这条断言')
  assert.ok(
    PROVIDER_READ_TIMEOUT_TARGET_MS > DEFAULT_SYNC_TIMEOUT_MS,
    `外层 ${PROVIDER_READ_TIMEOUT_TARGET_MS} 必须大于内层 ${DEFAULT_SYNC_TIMEOUT_MS}，否则打不赢内层`,
  )
  assert.ok(DEFAULT_SYNC_TIMEOUT_MS >= 120_000, '内层预算不许被收紧（会误杀正常大包上传）')
})
