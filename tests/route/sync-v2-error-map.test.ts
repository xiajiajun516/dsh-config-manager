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
import type { ServerResponse } from 'node:http'

import {
  describeHostError,
  lockCodeOf,
  MUTATION_REJECTION_DESCRIPTORS,
  SUGGESTED_ACTION_KEY,
  type HostErrorKind,
  type MutationLockCode,
} from '../../src/routes/sync-v2-error-map.ts'
import { writeMutationError, type MutationLogSink } from '../../src/routes/kit.ts'
import { EnvironmentLockUnavailableError, lockSkipToken, type LockBlockReason } from '../../src/utils/env-lock.ts'
import { SYNC_V2_UNAVAILABLE_REASONS } from '../../src/ui/sync-v2/availability.ts'

/* -------------------------------------------------- 423 家族：保真与逐值可判 */

test('SYNC-LOCK-01 423 + mutation-locked：原文保真，且给原因键、出口键与建议动作', () => {
  const view = describeHostError({
    httpStatus: 423,
    body: { error: '另一个写操作正在执行，请稍后重试', code: 'mutation-locked' },
  })
  assert.equal(view.ok, false)
  assert.equal(view.kind, 'retryable-now', '锁被活着的写操作占用 = 等它释放就能成功')
  assert.equal(view.httpStatus, 423)
  assert.equal(view.code, 'mutation-locked')
  // 宿主文案逐字保留：客户端再猜一遍只会更差。
  assert.equal(view.serverMessage, '另一个写操作正在执行，请稍后重试')
  assert.equal(view.bodyKind, 'json-object')
  assert.equal(view.reasonKey, 'history.autosyncReasonMutationLocked')
  assert.equal(view.hintKey, 'error.mutationLockedHint')
  assert.equal(view.retryable, true)
  assert.equal(view.suggestedActionKey, 'sync.lock.retryHint')
})

test('SYNC-LOCK-02 423 四值逐值：只有「被活着的写操作占用」才是 retryable-now', () => {
  const cases: ReadonlyArray<{ code: MutationLockCode; kind: string; reasonKey: string; retryable: boolean; message: string }> = [
    {
      code: 'mutation-locked',
      kind: 'retryable-now',
      reasonKey: 'history.autosyncReasonMutationLocked',
      retryable: true,
      message: '另一个写操作正在执行，请稍后重试',
    },
    {
      code: 'mutation-safe-mode',
      kind: 'blocked',
      reasonKey: 'history.autosyncReasonSafeMode',
      retryable: false,
      message: '配置修改已被保护（SAFE MODE）',
    },
    {
      code: 'mutation-lock-stale',
      kind: 'blocked',
      reasonKey: 'history.autosyncReasonLockStale',
      retryable: false,
      message: '检测到残留的环境锁',
    },
    {
      // 锁 IO/权限不可用：映射层分不出「瞬时抖动」与「权限坏掉」，按 fail-closed 归 blocked。
      code: 'mutation-lock-unavailable',
      kind: 'blocked',
      reasonKey: 'history.autosyncReasonLockUnavailable',
      retryable: false,
      message: '环境锁暂时不可用',
    },
  ]
  const seenReasonKeys = new Set<string>()
  for (const item of cases) {
    const view = describeHostError({ httpStatus: 423, body: { error: item.message, code: item.code } })
    assert.equal(view.kind, item.kind, `${item.code} 的档位判错`)
    assert.equal(view.code, item.code)
    assert.equal(view.reasonKey, item.reasonKey, `${item.code} 的原因键不许串档`)
    assert.equal(view.retryable, item.retryable, `${item.code} 的重试语义必须是逐值判定的`)
    seenReasonKeys.add(String(view.reasonKey))
  }
  // 一类一个原因键：拍平成同一个键就等于没有分类。
  assert.equal(seenReasonKeys.size, cases.length)
})

test('SYNC-LOCK-03 423 transaction-recovery-required：blocked，不给原因键（用宿主原文）', () => {
  const view = describeHostError({
    httpStatus: 423,
    body: { error: '存在未收敛的事务 op=17，需人工 reconcile', code: 'transaction-recovery-required' },
  })
  assert.equal(view.kind, 'blocked', '未收敛事务等不会好，必须归 blocked')
  assert.equal(view.code, 'transaction-recovery-required')
  assert.equal(view.reasonKey, null)
  assert.equal(view.hintKey, 'error.transactionRecoveryHint')
  assert.equal(view.retryable, false)
  assert.equal(view.suggestedActionKey, 'sync.lock.blockedHint')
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

test('SYNC-LOCK-08 未知 code：fail-closed 归 blocked，绝不归 retryable-now', () => {
  const view = describeHostError({ httpStatus: 409, body: { error: 'plan 已变化', code: 'plan-changed' } })
  // 硬规则：让用户等一个永远不会来的重试，比直接说「被挡住了」更糟。
  assert.equal(view.kind, 'blocked')
  assert.equal(view.retryable, false)
  assert.equal(view.suggestedActionKey, 'sync.lock.blockedHint')
  assert.equal(view.code, 'plan-changed', '原文不吞，便于升级宿主/提 issue')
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
  assert.equal(view.kind, 'retryable-now')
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
    assert.ok(
      descriptor.kind === 'retryable-now' || descriptor.kind === 'blocked',
      `${code} 的档位必须是两档之一（实际 ${descriptor.kind}）`,
    )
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

/* -------------------------------------------------- 两档锁裁决的一致性守卫 */

test('SYNC-LOCK-21 kind 与 retryable 不许打架：retryable-now ⇒ true，blocked ⇒ false', () => {
  for (const [code, descriptor] of Object.entries(MUTATION_REJECTION_DESCRIPTORS)) {
    const view = describeHostError({ httpStatus: 423, body: { error: 'x', code } })
    assert.equal(view.kind, descriptor.kind, `${code} 的 view.kind 与描述符不一致`)
    assert.equal(view.retryable, descriptor.retryable, `${code} 的 view.retryable 与描述符不一致`)
    if (view.kind === 'retryable-now') {
      assert.equal(view.retryable, true, `${code} 判为 retryable-now 却不可重试`)
    }
    if (view.kind === 'blocked') {
      assert.equal(view.retryable, false, `${code} 判为 blocked 却仍声称可重试`)
    }
  }
  // 未知 code 同样受这条约束。
  const unseen = describeHostError({ httpStatus: 423, body: { error: 'x', code: 'never-seen-before' } })
  assert.equal(unseen.kind, 'blocked')
  assert.equal(unseen.retryable, false)
})

test('SYNC-LOCK-22 suggestedActionKey：每个 kind 都有非空键且互不重复', () => {
  const kinds: HostErrorKind[] = [
    'retryable-now', 'blocked', 'auth', 'not-found', 'conflict',
    'client', 'server', 'timeout', 'network', 'unknown',
  ]
  for (const kind of kinds) {
    const key = SUGGESTED_ACTION_KEY[kind]
    assert.ok(typeof key === 'string' && key.length > 0, `${kind} 缺建议动作键`)
  }
  // 两档锁用 sync.lock.* 命名空间（文案由队长在 sync-locales.ts 统一收口）。
  assert.equal(SUGGESTED_ACTION_KEY['retryable-now'], 'sync.lock.retryHint')
  assert.equal(SUGGESTED_ACTION_KEY.blocked, 'sync.lock.blockedHint')
  // 键不许重复：撞键等于两档显示同一句动作，档位就白分了。
  assert.equal(new Set(Object.values(SUGGESTED_ACTION_KEY)).size, kinds.length)
  // 具体某条应答必须带出它所归档位的键。
  const shared = describeHostError({ httpStatus: 423, body: { error: 'x', code: 'mutation-locked' } })
  assert.equal(shared.suggestedActionKey, 'sync.lock.retryHint')
})

test('SYNC-LOCK-23 未见过的一批 code：不许有一个漏进 retryable-now', () => {
  const unseen = ['sync-v2-paused', 'rate-limited', 'quota-exceeded', 'lock', 'mutation', '  ']
  for (const code of unseen) {
    const view = describeHostError({ httpStatus: 423, body: { error: 'x', code } })
    assert.notEqual(
      view.kind,
      'retryable-now',
      `未见过 code=${JSON.stringify(code)} 被当成「可立即再试」，会让用户空等`,
    )
  }
  // 判据只能来自 code：同一个 code 无论 message 写什么都不许改变档位。
  const withScaryMessage = describeHostError({ httpStatus: 423, body: { error: 'SAFE MODE 已启用', code: 'mutation-locked' } })
  assert.equal(withScaryMessage.kind, 'retryable-now', '档位只由 code 决定，msg 只是展示文案')
})

/* -------------------------------------------------- 接线后：kit 的 423 出口真的逐值下发 */

interface CapturedResponse {
  status: number
  body: string
}

/** 只实现 `writeJson` 会碰的两个方法，记录状态码与载荷。 */
function captureResponse(): { res: ServerResponse; read: () => CapturedResponse } {
  let status = 0
  let body = ''
  const res = {
    headersSent: false,
    writeHead(next: number) { status = next; return res },
    end(payload?: string) { body = payload ?? ''; return res },
  }
  return { res: res as unknown as ServerResponse, read: () => ({ status, body }) }
}

function sinkHost(): MutationLogSink {
  return { log: { warn: () => {} } }
}

test('SYNC-LOCK-24 接线后：reason=blocked 经 kit 出口下发 mutation-safe-mode（不再写死 mutation-locked）', () => {
  const { res, read } = captureResponse()
  const error = new EnvironmentLockUnavailableError('sync-v2-run', 'blocked', 'detail=holder-op')
  assert.equal(writeMutationError(res, sinkHost(), error), true)
  const { status, body } = read()
  assert.equal(status, 423)
  const parsed = JSON.parse(body) as Record<string, unknown>
  // 响应体仍是 `{error, code}` 两字段且顺序不变（有别的测试整份钉住，这里只防串味）。
  assert.deepEqual(Object.keys(parsed), ['error', 'code'])
  assert.equal(parsed['code'], 'mutation-safe-mode', 'reason=blocked 必须落成 safe-mode')
  assert.ok(!body.includes('detail=holder-op'), '内部诊断只进日志，不进用户可见文案')
})

test('SYNC-LOCK-25 接线后：未知 reason 兜底成 mutation-lock-unavailable（不谎称被占用）', () => {
  const { res, read } = captureResponse()
  // 模拟「env-lock 将来新增第六种 reason、映射表还没跟上」。
  const error = new EnvironmentLockUnavailableError('sync-v2-run', 'future-reason' as LockBlockReason)
  assert.equal(writeMutationError(res, sinkHost(), error), true)
  const parsed = JSON.parse(read().body) as Record<string, unknown>
  assert.equal(parsed['code'], 'mutation-lock-unavailable')
  assert.equal(parsed['code'], lockSkipToken(undefined), '兜底口径必须与 lockSkipToken 的 default 一致')
})

/* -------------------------------------------------- SYNC-LOCK-06：数据面信封 {available:false, reason} */

test('SYNC-LOCK-06-01 503 + reason=timeout：必须被读成 timeout（不是 server），detail 原样透传', () => {
  const view = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'timeout', detail: 'observe-timeout' },
  })
  assert.equal(view.kind, 'timeout', '数据面说 timeout，就不许退化成 server')
  assert.equal(view.retryable, true)
  assert.equal(view.unavailableReason, 'timeout')
  assert.equal(view.detail, 'observe-timeout', 'detail 必须上行，界面要靠它区分「等太久」与「被取消」')
  assert.equal(view.code, null, '数据面信封没有宿主 code，不许编一个')
  assert.equal(view.suggestedActionKey, 'sync.error.timeoutHint')
})

test('SYNC-LOCK-06-02 503 + reason=state-unreadable + detail=EACCES：不可重试，原因与 detail 都在', () => {
  const view = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'state-unreadable', detail: 'EACCES' },
  })
  assert.equal(view.unavailableReason, 'state-unreadable')
  assert.equal(view.detail, 'EACCES')
  assert.equal(view.retryable, false, '读不出不是时间问题，别让用户干等')
  assert.equal(view.kind, 'server', '非 timeout 的 reason 保持状态码大类')
})

test('SYNC-LOCK-06-03 detail 优先于 reason：provider-aborted 是取消，不许算可重试', () => {
  const aborted = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'timeout', detail: 'provider-aborted' },
  })
  assert.equal(aborted.unavailableReason, 'timeout', 'reason 仍是 timeout')
  assert.equal(aborted.retryable, false, 'detail=provider-aborted 说明是被取消，再试只会立刻再取消')

  const observed = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'state-unreadable', detail: 'observe-timeout' },
  })
  assert.equal(observed.retryable, true, 'detail=observe-timeout 说明确实是观察超时')

  // 对照：同一 reason 去掉 detail → 回到 reason 判据。
  const plain = describeHostError({ httpStatus: 503, body: { available: false, reason: 'timeout' } })
  assert.equal(plain.retryable, true)
})

test('SYNC-LOCK-06-04 423 但没有 mutation-* code（反代/网关）：不许归进锁家族', () => {
  const view = describeHostError({ httpStatus: 423, body: { error: 'Locked by nginx', code: 'upstream-423' } })
  assert.notEqual(view.kind, 'retryable-now', '非 mutation 码不许被说成「等一会就好」')
  assert.equal(view.reasonKey, null, '不许套用锁家族的原因键')
  assert.equal(view.kind, 'blocked', 'fail-closed：仍然算「被挡住」，但走通用建议')
  assert.equal(view.suggestedActionKey, 'sync.lock.blockedHint')
  assert.equal(view.code, 'upstream-423', '原文保留，便于排查是谁挡的')
})

test('SYNC-LOCK-06-05 中文超时文案也要认（webdav 的「请求超时（…ms）」没有 timed out 字样）', () => {
  const view = describeHostError({ transportError: new Error('请求超时（120000ms）') })
  assert.equal(view.kind, 'timeout', '只认英文正则会把它判成「读不出」')
  assert.equal(view.retryable, true)
})

test('SYNC-LOCK-03：detail 接受冒号分隔的安全码链，路径/超长链仍被丢弃', () => {
  const chain = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'state-unreadable', detail: 'conflict-source-failed: resolve: restore-write-failed' },
  })
  assert.equal(chain.detail, 'conflict-source-failed: resolve: restore-write-failed', '安全码链必须原样上行')

  const withPath = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'state-unreadable', detail: 'resolve: restore-write-failed: C:\\secret\\x' },
  })
  assert.equal(withPath.detail, undefined, '链里出现路径片段时整条丢弃')

  const tooLong = describeHostError({
    httpStatus: 503,
    body: { available: false, reason: 'state-unreadable', detail: 'a-b: c-d: e-f: g-h: i-j' },
  })
  assert.equal(tooLong.detail, undefined, '超过 4 段的链不再接受')
})

test('SYNC-LOCK-06-06 五种 reason 全部识别（与 SYNC_V2_UNAVAILABLE_REASONS 逐值一致）', () => {
  for (const reason of SYNC_V2_UNAVAILABLE_REASONS) {
    const view = describeHostError({ httpStatus: 503, body: { available: false, reason } })
    assert.equal(view.unavailableReason, reason, `${reason} 被信封分支漏掉了`)
    assert.equal(view.retryable, reason === 'timeout', `${reason} 的可重试判断不许漂移`)
  }
  // 白名单外的 reason：不冒充数据面信封，走状态码兜底（unknown 语义由 kinds 表说话）。
  const rogue = describeHostError({ httpStatus: 503, body: { available: false, reason: 'future-reason' } })
  assert.equal(rogue.unavailableReason, undefined)
})
