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
import { SyncV2EngineError } from '../../src/sync/v2/engine/port.ts'
import { describeHostError } from '../../src/routes/sync-v2-error-map.ts'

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

test('SYNC-LOCK-05-10 detail 的兜底：无 code 走 message 形状门；形状不像码 → null', () => {
  // SYNC-DATA-02 A 案起：无 code 不再一律 null，而是过 message 形状门（安全文案保留）。
  assert.equal(describeUnreadableDetail(new SyntaxError('bad json')), 'bad json')
  assert.equal(describeUnreadableDetail('boom'), null, '非对象没有 message 可读')
  assert.equal(describeUnreadableDetail(null), null)
  // kebab 小写码是合法形状（`channel-unconfigured` 这类本仓 transport/engine 码）。
  assert.equal(describeUnreadableDetail(Object.assign(new Error('x'), { code: 'channel-unconfigured' })), 'channel-unconfigured')
  // 码本身不干净时**不回退 message**：返回 null，绝不拿 message 顶替。
  for (const bad of ['/home/u/x', 'EACCES: permission denied', 'E ACCES', '..', 'a/b', 'C:\\Users\\x', 'sqlite: disk I/O error']) {
    assert.equal(describeUnreadableDetail(Object.assign(new Error('safe looking message'), { code: bad })), null, `code=${bad} 不该被放行`)
  }
  // 空字符串 code 语义上是「没有码」（不是「脏码」）→ 走 message 门，与无 code 同口径。
  assert.equal(
    describeUnreadableDetail(Object.assign(new Error('safe looking message'), { code: '' })),
    'safe looking message',
  )
})

/* -------------------------------------------------- SYNC-DATA-02 A 案：message 形状门 */

test('SYNC-DATA-02-05 无 code + `sqlite: disk I/O error` → 原样保留（这就是既有 :435 那条的形状）', () => {
  const detail = describeUnreadableDetail(new Error('sqlite: disk I/O error'))
  assert.equal(detail, 'sqlite: disk I/O error', 'I/O 是词内斜杠，不得被当成路径')
})

test('SYNC-DATA-02-06 无 code 但 message 带 Windows 路径 → null', () => {
  assert.equal(describeUnreadableDetail(new Error('EACCES: open C:\\Users\\me\\a.json')), null)
})

test('SYNC-DATA-02-07 无 code 但 message 是 POSIX 绝对路径 → null', () => {
  assert.equal(describeUnreadableDetail(new Error('/home/u/.dsh/x')), null)
})

test('SYNC-DATA-02-08 无 code 但 message 带相对上跳 → null', () => {
  assert.equal(describeUnreadableDetail(new Error('..\\dsh\\x')), null)
})

test('SYNC-DATA-02-09 无 code 但 message 把参数塞进来（含 `=`）→ null', () => {
  assert.equal(describeUnreadableDetail(new Error('open failed?a=1&token=b')), null)
})

test('SYNC-DATA-02-10 无 code 但 message 是多行 → null', () => {
  assert.equal(describeUnreadableDetail(new Error('first line\nsecond line')), null)
})

test('SYNC-DATA-02-11 无 code 但 message 超长（300 字符）→ null', () => {
  assert.equal(describeUnreadableDetail(new Error('x'.repeat(300))), null)
})

test('SYNC-DATA-02-12 有 code 时只取码，完全不走 message 分支', () => {
  // message 本身是路径形状也不影响：code 合法就直接返回码。
  const err = Object.assign(new Error('/home/u/.dsh/x'), { code: 'ENOTDIR' })
  assert.equal(describeUnreadableDetail(err), 'ENOTDIR')
})

test('SYNC-DATA-02-13 反向自检：三条路径用例的 message 都非空，返回 null 只可能是门在拦', () => {
  const samples = [
    'EACCES: open C:\\Users\\me\\a.json',
    '/home/u/.dsh/x',
    '..\\dsh\\x',
  ]
  for (const sample of samples) {
    const err = new Error(sample)
    assert.ok(err.message.length > 0, '样本必须有 message，否则 null 说明不了门在起作用')
    assert.equal(describeUnreadableDetail(err), null, '有 message 却被拒 —— 这正是门的职责')
  }
  // 对照：同一批里「安全形状」的 message 能通过，证明不是「一律拒绝」的假门。
  assert.equal(describeUnreadableDetail(new Error('sqlite: disk I/O error')), 'sqlite: disk I/O error')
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

/* -------------------------------------------------- SYNC-DATA-02：cause 链（/diff 的真实形状） */

/**
 * `port.ts` 的 `wrapSourceError` 会把 `SyncTransportError{kind:'timeout'}` 重写成
 * `SyncV2EngineError('diff-source-failed')`，原错误只挂在 `cause` 上。
 * 不看链，`/diff` 的 120 s 误报就永远修不掉 —— 这四例钉的就是这条链。
 */
test('SYNC-DATA-02-01 EngineError 的 cause 是 {kind:"timeout"} → 判 timeout', () => {
  const transportError = Object.assign(new Error('provider read exceeded 120000ms'), { kind: 'timeout' })
  const wrapped = new SyncV2EngineError('diff-source-failed', 'observe: timed out', { cause: transportError })
  assert.equal(classifyUnavailableReason(wrapped), 'timeout', 'cause 里的 timeout 必须被认出来')
})

test('SYNC-DATA-02-02 cause 链两层（engine → provider → AbortError）→ 仍判 timeout', () => {
  const domAbort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
  const providerError = Object.assign(new Error('provider stage failed'), { cause: domAbort })
  const wrapped = new SyncV2EngineError('diff-source-failed', 'observe: aborted', { cause: providerError })
  assert.equal(classifyUnavailableReason(wrapped), 'timeout', '两层 cause 也要走到')
})

test('SYNC-DATA-02-03 cause 是 provider-aborted（取消）→ 非 timeout，且映射层判不可重试', () => {
  const cancelled = Object.assign(new Error('provider aborted by caller'), { kind: 'provider-aborted' })
  const wrapped = new SyncV2EngineError('diff-source-failed', 'observe: aborted', { cause: cancelled })
  assert.notEqual(classifyUnavailableReason(wrapped), 'timeout', '取消不是超时，不许混')
  // retryable 由映射层的 detail 判据决定（SYNC-LOCK-06-03 同一口径，这里组合确认一次）。
  const view = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'timeout', detail: 'provider-aborted' },
  })
  assert.equal(view.retryable, false, 'provider-aborted 永远不可重试')
})

test('SYNC-DATA-02-04 远端 423（transport 归 kind:"conflict"）→ 非 timeout，也不产 mutation-* 语义', () => {
  const remote423 = Object.assign(new Error('remote repository rejected the request (423)'), { kind: 'conflict' })
  assert.notEqual(classifyUnavailableReason(remote423), 'timeout', '远端 423 不是超时')
  // 它也不该被当成本地写入门：没有 mutation-* code，映射层只会给通用 blocked。
  const view = describeHostError({ httpStatus: 423, body: remote423 })
  assert.notEqual(view.kind, 'retryable-now', '远端冲突不许被说成「等一会就好」')
  assert.equal(view.code, null, 'classify 不产生 code，更不会伪造 mutation-*')
})
