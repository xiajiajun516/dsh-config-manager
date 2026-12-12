/**
 * SYNC-LOCK-01：宿主错误应答 → 客户端可判别形状的纯映射，直接单测。
 *
 * 为什么必须钉在这里：`HTTP 423：无效的 JSON 响应` 的报障链路末端就是「有 code 的应答
 * 被当成陌生 JSON」。本文件钉两件事：
 *  - **保真**：宿主 `code` / `error` 原文一律保留；四值锁分类逐值可判、重试语义逐值不同。
 *  - **不猜**：HTML 兜底页、纯文本、空 body、2xx 陌生形状、未知 code 一律 `unknown`，
 *    绝不被塞进 lock 家族（误判会让用户对着 SAFE MODE 反复「稍后重试」）。
 *
 * 另有两道**漂移守卫**：`lockCodeOf` 必须与 `env-lock.ts` 的 `lockSkipToken` 逐值一致；
 * 描述符表必须覆盖 `lockCodeOf` 的全部可能输出。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  describeHostError,
  lockCodeOf,
  MUTATION_REJECTION_DESCRIPTORS,
  type MutationLockCode,
} from '../../src/routes/sync-v2-error-map.ts'
import { lockSkipToken, type LockBlockReason } from '../../src/utils/env-lock.ts'

/* -------------------------------------------------- 423 家族：保真与逐值可判 */

test('SYNC-LOCK-01 423 + mutation-locked：原文保真，且给原因键与出口键', () => {
  const view = describeHostError({
    httpStatus: 423,
    body: { error: '另一个写操作正在执行，请稍后重试', code: 'mutation-locked' },
  })
  assert.equal(view.ok, false)
  assert.equal(view.kind, 'lock')
  assert.equal(view.httpStatus, 423)
  assert.equal(view.code, 'mutation-locked')
  // 宿主文案逐字保留：客户端再猜一遍只会更差。
  assert.equal(view.serverMessage, '另一个写操作正在执行，请稍后重试')
  assert.equal(view.bodyKind, 'json-object')
  assert.equal(view.reasonKey, 'history.autosyncReasonMutationLocked')
  assert.equal(view.hintKey, 'error.mutationLockedHint')
  assert.equal(view.retryable, true)
})

test('SYNC-LOCK-02 423 四值逐值：原因键各不相同，只有「等一会能好」的才可重试', () => {
  const cases: ReadonlyArray<{ code: MutationLockCode; reasonKey: string; retryable: boolean; message: string }> = [
    {
      code: 'mutation-locked',
      reasonKey: 'history.autosyncReasonMutationLocked',
      retryable: true,
      message: '另一个写操作正在执行，请稍后重试',
    },
    {
      code: 'mutation-safe-mode',
      reasonKey: 'history.autosyncReasonSafeMode',
      retryable: false,
      message: '配置修改已被保护（SAFE MODE）',
    },
    {
      code: 'mutation-lock-stale',
      reasonKey: 'history.autosyncReasonLockStale',
      retryable: false,
      message: '检测到残留的环境锁',
    },
    {
      code: 'mutation-lock-unavailable',
      reasonKey: 'history.autosyncReasonLockUnavailable',
      retryable: true,
      message: '环境锁暂时不可用',
    },
  ]
  const seenReasonKeys = new Set<string>()
  for (const item of cases) {
    const view = describeHostError({ httpStatus: 423, body: { error: item.message, code: item.code } })
    assert.equal(view.kind, 'lock', `${item.code} 必须落在 lock 家族`)
    assert.equal(view.code, item.code)
    assert.equal(view.reasonKey, item.reasonKey, `${item.code} 的原因键不许串档`)
    assert.equal(view.retryable, item.retryable, `${item.code} 的重试语义必须是逐值判定的`)
    seenReasonKeys.add(String(view.reasonKey))
  }
  // 一类一个原因键：拍平成同一个键就等于没有分类。
  assert.equal(seenReasonKeys.size, cases.length)
})

test('SYNC-LOCK-03 423 transaction-recovery-required：进 lock 家族但不给原因键（用宿主原文）', () => {
  const view = describeHostError({
    httpStatus: 423,
    body: { error: '存在未收敛的事务 op=17，需人工 reconcile', code: 'transaction-recovery-required' },
  })
  assert.equal(view.kind, 'lock')
  assert.equal(view.code, 'transaction-recovery-required')
  assert.equal(view.reasonKey, null)
  assert.equal(view.hintKey, 'error.transactionRecoveryHint')
  assert.equal(view.retryable, false)
  assert.match(String(view.serverMessage), /未收敛/)
})

/* -------------------------------------------------- 不猜：非业务应答一律 unknown */

test('SYNC-LOCK-04 423 但 body 是 HTML 兜底页：可判、不抛、绝不判成 lock', () => {
  const view = describeHostError({
    httpStatus: 423,
    body: '<!DOCTYPE html><html><head><title>423 Locked</title></head><body>nginx</body></html>',
  })
  assert.equal(view.bodyKind, 'html')
  assert.equal(view.kind, 'unknown', '反代 423 错误页 ≠ 宿主写入门')
  assert.equal(view.code, null)
  assert.equal(view.serverMessage, null)
  assert.equal(view.reasonKey, null)
  assert.equal(view.retryable, false)
  assert.match(String(view.snippet), /<!DOCTYPE html>/)
})

test('SYNC-LOCK-05 423 但 body 是纯文本：判 text，不判 lock', () => {
  const view = describeHostError({ httpStatus: 423, body: 'Locked by upstream proxy' })
  assert.equal(view.bodyKind, 'text')
  assert.equal(view.kind, 'unknown')
  assert.equal(view.code, null)
})

test('SYNC-LOCK-06 200 但 body 无 available 字段：陌生形状，不得冒充业务拒绝', () => {
  const view = describeHostError({ httpStatus: 200, body: { data: { tasks: [] } } })
  assert.equal(view.ok, false)
  assert.equal(view.kind, 'unknown')
  assert.equal(view.httpStatus, 200)
  assert.equal(view.code, null)
  assert.equal(view.bodyKind, 'json-object')
})

test('SYNC-LOCK-07 2xx 里出现 {error, code}：不当业务拒绝（与 sync-api 的 status>=400 同源）', () => {
  const view = describeHostError({ httpStatus: 200, body: { error: 'x', code: 'mutation-locked' } })
  assert.equal(view.kind, 'unknown')
  // 原文仍保留，便于诊断，但不据此分流。
  assert.equal(view.code, 'mutation-locked')
  assert.equal(view.retryable, false)
})

test('SYNC-LOCK-08 未知 code：kind 归 unknown，code 原文不吞', () => {
  const view = describeHostError({ httpStatus: 409, body: { error: 'plan 已变化', code: 'plan-changed' } })
  assert.equal(view.kind, 'unknown')
  assert.equal(view.code, 'plan-changed')
  assert.equal(view.serverMessage, 'plan 已变化')
  assert.equal(view.reasonKey, null, '未知码不许套用锁家族的文案键')
})

/* -------------------------------------------------- 无宿主错误包：按状态码兜底 */

test('SYNC-LOCK-09 500 带 JSON body（无错误包）：server，可重试', () => {
  const view = describeHostError({ httpStatus: 500, body: { message: 'internal' } })
  assert.equal(view.kind, 'server')
  assert.equal(view.httpStatus, 500)
  assert.equal(view.code, null)
  assert.equal(view.retryable, true)
  assert.equal(view.bodyKind, 'json-object')
})

test('SYNC-LOCK-10 状态码大类：401/403 auth、404 not-found、418 client、503 server', () => {
  const cases: ReadonlyArray<[number, string]> = [
    [401, 'auth'],
    [403, 'auth'],
    [404, 'not-found'],
    [418, 'client'],
    [503, 'server'],
  ]
  for (const [status, kind] of cases) {
    assert.equal(describeHostError({ httpStatus: status }).kind, kind, `${status} 应判 ${kind}`)
  }
})

test('SYNC-LOCK-11 缺 code 只有 message：按状态码分类，message 原文保留', () => {
  const view = describeHostError({ httpStatus: 401, body: { error: '需要先登录 GitHub' } })
  assert.equal(view.kind, 'auth')
  assert.equal(view.code, null)
  assert.equal(view.serverMessage, '需要先登录 GitHub')
})

test('SYNC-LOCK-12 空 body 三态：empty，且 423 仍留白为 unknown', () => {
  for (const body of [undefined, null, '', '   ']) {
    const view = describeHostError({ httpStatus: 500, body })
    assert.equal(view.bodyKind, 'empty', `${String(body)} 应判 empty`)
    assert.equal(view.kind, 'server', '状态码可判时仍要给出大类')
    assert.equal(view.snippet, null)
  }
  const blank = describeHostError({ httpStatus: 423 })
  assert.equal(blank.kind, 'unknown')
  assert.equal(blank.bodyKind, 'empty')
  assert.equal(blank.code, null)
})

/* -------------------------------------------------- 传输层 */

test('SYNC-LOCK-13 超时：kind timeout、无状态码、可重试', () => {
  const variants: unknown[] = [
    Object.assign(new Error('aborted'), { name: 'TimeoutError' }),
    Object.assign(new Error('socket hang up'), { code: 'ETIMEDOUT' }),
    new Error('request timed out after 900000ms'),
  ]
  for (const transportError of variants) {
    const view = describeHostError({ transportError })
    assert.equal(view.kind, 'timeout')
    assert.equal(view.httpStatus, null)
    assert.equal(view.code, null)
    assert.equal(view.retryable, true)
  }
})

test('SYNC-LOCK-14 断连/DNS：kind network，可重试，不读 body 里的 code', () => {
  const view = describeHostError({
    transportError: new Error('fetch failed: ECONNREFUSED'),
    httpStatus: 423,
    body: { error: '不该被读到', code: 'mutation-locked' },
  })
  assert.equal(view.kind, 'network')
  assert.equal(view.code, null, '没有应答时不许从伪造 body 里取业务码')
  assert.equal(view.retryable, true)
})

/* -------------------------------------------------- 原文形态与片段 */

test('SYNC-LOCK-15 字符串化 JSON body 也能识别（客户端可直接丢原始文本）', () => {
  const view = describeHostError({
    httpStatus: 423,
    body: '{"error":"另一个写操作正在执行","code":"mutation-locked"}',
  })
  assert.equal(view.bodyKind, 'json-object')
  assert.equal(view.kind, 'lock')
  assert.equal(view.code, 'mutation-locked')
  assert.equal(view.serverMessage, '另一个写操作正在执行')
})

test('SYNC-LOCK-16 snippet：遮挡凭据字面值（JSON 键 / Bearer / k=v 三形态）', () => {
  const view = describeHostError({
    httpStatus: 500,
    body: '{"error":"push failed","token":"ghp_SECRET123","note":"Bearer abc.def.ghi","url":"x?access_token=zzz999"}',
  })
  const snippet = String(view.snippet)
  assert.ok(!snippet.includes('ghp_SECRET123'), '凭据值不得进入片段')
  assert.ok(!snippet.includes('abc.def.ghi'), 'Bearer 值不得进入片段')
  assert.ok(!snippet.includes('zzz999'), '查询串里的凭据值不得进入片段')
  assert.match(snippet, /<redacted>/)
  assert.match(snippet, /push failed/, '脱敏不得顺手把诊断信息抹掉')
})

test('SYNC-LOCK-16b snippet：超长 body 截断到上限且保留省略号', () => {
  const view = describeHostError({ httpStatus: 500, body: { error: 'x'.repeat(400) } })
  const snippet = String(view.snippet)
  assert.ok(snippet.length <= 161, `片段须截断（实际 ${snippet.length}）`)
  assert.ok(snippet.endsWith('…'), '截断要有可见标记')
})

/* -------------------------------------------------- 漂移与穷举守卫 */

test('SYNC-LOCK-17 lockCodeOf 与 env-lock 的 lockSkipToken 逐值一致（漂移守卫）', () => {
  const reasons: LockBlockReason[] = ['locked', 'blocked', 'stale', 'stale-degraded', 'unavailable']
  for (const reason of reasons) {
    assert.equal(lockCodeOf(reason), lockSkipToken(reason), `${reason} 两处映射必须同源`)
  }
  // 未知/缺失 reason：与 lockSkipToken 的 default 同口径，不谎称「被占用」。
  assert.equal(lockCodeOf(undefined), lockSkipToken(undefined))
  assert.equal(lockCodeOf('not-a-reason'), lockSkipToken(undefined))
  assert.equal(lockCodeOf('not-a-reason'), 'mutation-lock-unavailable')
})

test('SYNC-LOCK-18 描述符表覆盖 lockCodeOf 的全部输出（穷举守卫）', () => {
  const reasons: unknown[] = ['locked', 'blocked', 'stale', 'stale-degraded', 'unavailable', undefined, 'junk']
  for (const reason of reasons) {
    const code = lockCodeOf(reason)
    const descriptor = MUTATION_REJECTION_DESCRIPTORS[code]
    assert.ok(descriptor !== undefined, `${code} 必须在描述符表里，否则客户端拿不到原因/出口`)
    assert.equal(descriptor.kind, 'lock')
    assert.ok(descriptor.hintKey.length > 0, `${code} 必须有出口键`)
  }
})

test('SYNC-LOCK-19 描述符表：除 recovery 外每个码都有原因键，且不重复', () => {
  const reasonKeys = new Set<string>()
  for (const [code, descriptor] of Object.entries(MUTATION_REJECTION_DESCRIPTORS)) {
    if (code === 'transaction-recovery-required') {
      assert.equal(descriptor.reasonKey, null, 'recovery 无独立原因键，客户端用宿主原文')
      continue
    }
    assert.ok(descriptor.reasonKey !== null, `${code} 缺原因键`)
    assert.ok(!reasonKeys.has(String(descriptor.reasonKey)), `${code} 的原因键与别的码重复`)
    reasonKeys.add(String(descriptor.reasonKey))
  }
})

/* -------------------------------------------------- 纯函数性 */

test('SYNC-LOCK-20 纯函数：不改输入、同输入同输出、任何输入都不抛', () => {
  const body = { error: 'x', code: 'mutation-locked', nested: { a: 1 } }
  const snapshot = JSON.stringify(body)
  const first = describeHostError({ httpStatus: 423, body })
  const second = describeHostError({ httpStatus: 423, body })
  assert.deepEqual(first, second)
  assert.equal(JSON.stringify(body), snapshot, '输入不许被改写')

  // 乱输入一律有返回值，绝不抛。
  const junk: unknown[] = [undefined, null, 0, '', 'x', [], {}, Symbol('s'), () => 1, { get error() { throw new Error('boom') } }]
  for (const value of junk) {
    assert.doesNotThrow(() => describeHostError({ body: value }))
  }
})
