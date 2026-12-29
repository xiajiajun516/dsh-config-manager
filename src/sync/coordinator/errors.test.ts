/**
 * 错误分类与重试边界（WS-E）。
 *
 * 断言的核心不是"能跑"，而是三条会真正改变行为的判定：
 * 1. HTTP 状态码优先于文案（同一句 message 配 409 与 503 必须是两种结局）；
 * 2. 认不出的错误一律 `permanent`（宁可让用户看到，也不静默重放写坏数据）；
 * 3. 退避上限与 dead 边界（`MAX_ATTEMPTS` 用尽后停在 dead，不再自增排期）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKOFF_JITTER_RATIO,
  BASE_BACKOFF_MS,
  MAX_ATTEMPTS,
  MAX_BACKOFF_MS,
  backoffDelayMs,
  classifyError,
  planRetry,
  toTaskError,
} from './errors.ts';

/** 抖动中位数：`random() === 0.5` → 抖动为 0，便于断言精确值。 */
const noJitter = (): number => 0.5;

test('classifyError: 409/412 判 conflict 且不可重试（条件写失败重放无意义）', () => {
  const precondition = classifyError({ status: 409, message: 'precondition failed' });
  assert.equal(precondition.class, 'conflict');
  assert.equal(precondition.retryable, false);
  assert.equal(precondition.statusCode, 409);

  const stale = classifyError({ statusCode: 412, message: 'etag mismatch' });
  assert.equal(stale.class, 'conflict');
  assert.equal(stale.statusCode, 412);
});

test('classifyError: 401/403 判 auth 且不可重试', () => {
  const unauthorized = classifyError({ status: 401, message: 'bad token' });
  assert.equal(unauthorized.class, 'auth');
  assert.equal(unauthorized.retryable, false);

  const forbidden = classifyError({ status: 403, message: 'no scope' });
  assert.equal(forbidden.class, 'auth');
});

test('classifyError: 429 判 rate-limited 可重试，5xx 判 transient 可重试', () => {
  const limited = classifyError({ status: 429, message: 'slow down' });
  assert.equal(limited.class, 'rate-limited');
  assert.equal(limited.retryable, true);

  const unavailable = classifyError({ status: 503, message: 'backend down' });
  assert.equal(unavailable.class, 'transient');
  assert.equal(unavailable.retryable, true);
});

test('classifyError: 同一句 message，状态码不同则结局不同（状态码优先于文案）', () => {
  const asConflict = classifyError({ status: 409, message: 'integrity mismatch' });
  const asIntegrity = classifyError({ message: 'integrity mismatch' });
  assert.equal(asConflict.class, 'conflict');
  assert.equal(asIntegrity.class, 'integrity');
});

test('classifyError: kind 能识别 integrity / unsupported', () => {
  assert.equal(classifyError({ kind: 'integrity', message: 'hash differs' }).class, 'integrity');
  assert.equal(classifyError({ kind: 'unsupported', message: 'no conditional write' }).class, 'unsupported');
});

test('classifyError: 传输层 kind（network / server）判 transient，不靠 message 字样', () => {
  // SyncTransportError 的 kind 是 network / timeout / server；message 里可能没有任何错误码字样。
  const net = classifyError({ kind: 'network', message: 'connection lost' });
  assert.equal(net.class, 'transient');
  assert.equal(net.retryable, true);

  const server = classifyError({ kind: 'server', message: 'upstream hiccup' });
  assert.equal(server.class, 'transient');
  assert.equal(server.retryable, true);

  // 对照：同为「认不出的 kind」，没有传输层语义时仍落 permanent。
  assert.equal(classifyError({ kind: 'weird', message: 'boom' }).class, 'permanent');
});

test('classifyError: provider-aborted（用户取消）恒归 permanent 且不可重试，即使 kind=timeout', () => {
  const aborted = classifyError({ kind: 'timeout', code: 'provider-aborted', message: 'execution cancelled' });
  assert.equal(aborted.class, 'permanent');
  assert.equal(aborted.retryable, false);
  assert.equal(aborted.kind, 'provider-aborted');
});

test('classifyError: 404 与完全未知的错误都落 permanent（未知不重试）', () => {
  const missing = classifyError({ status: 404, message: 'gone' });
  assert.equal(missing.class, 'permanent');
  assert.equal(missing.statusCode, 404);

  const weird = classifyError('boom');
  assert.equal(weird.class, 'permanent');
  assert.equal(weird.retryable, false);
  assert.equal(weird.kind, 'unknown');
});

test('classifyError: message 超长被截断，不把整段堆栈塞进任务台账', () => {
  const long = classifyError({ kind: 'x', message: 'a'.repeat(1000) });
  assert.ok(long.message.length <= 241, `message 长度 ${long.message.length} 超过上限`);
  assert.ok(long.message.endsWith('…'), '截断后应带省略号标记');
});

test('backoffDelayMs: 1s 起、指数增长、1h 封顶', () => {
  assert.equal(backoffDelayMs(1, noJitter), BASE_BACKOFF_MS);
  assert.equal(backoffDelayMs(2, noJitter), BASE_BACKOFF_MS * 2);
  assert.equal(backoffDelayMs(3, noJitter), BASE_BACKOFF_MS * 4);
  assert.equal(backoffDelayMs(13, noJitter), MAX_BACKOFF_MS);
  assert.equal(backoffDelayMs(40, noJitter), MAX_BACKOFF_MS);
});

test('backoffDelayMs: 抖动落在 ±20% 且不为负', () => {
  const low = backoffDelayMs(1, () => 0);
  const high = backoffDelayMs(1, () => 1);
  assert.equal(low, Math.round(BASE_BACKOFF_MS * (1 - BACKOFF_JITTER_RATIO)));
  assert.equal(high, Math.round(BASE_BACKOFF_MS * (1 + BACKOFF_JITTER_RATIO)));
  assert.ok(backoffDelayMs(1, () => -5) >= 0);
});

test('planRetry: 可重试错误排下一次尝试时间（now + 退避）', () => {
  const failure = classifyError({ status: 503, message: 'down' });
  const nowMs = Date.parse('2026-12-02T00:00:00.000Z');
  const decision = planRetry(0, failure, nowMs, noJitter);
  assert.equal(decision.retryable, true);
  assert.equal(decision.dead, false);
  assert.equal(decision.attemptsAfterFailure, 1);
  assert.equal(decision.nextAttemptAt, new Date(nowMs + BASE_BACKOFF_MS).toISOString());
});

test('planRetry: 不可重试错误不排期（重放只会得到同一结论）', () => {
  const failure = classifyError({ status: 409, message: 'conflict' });
  const decision = planRetry(0, failure, 0, noJitter);
  assert.equal(decision.retryable, false);
  assert.equal(decision.dead, false);
  assert.equal(decision.nextAttemptAt, undefined);
  assert.equal(decision.attemptsAfterFailure, 1);
});

test(`planRetry: 累计失败到 ${MAX_ATTEMPTS} 次即 dead，且不再给下次时间`, () => {
  const failure = classifyError({ status: 500, message: 'still down' });
  const decision = planRetry(MAX_ATTEMPTS - 1, failure, 0, noJitter);
  assert.equal(decision.attemptsAfterFailure, MAX_ATTEMPTS);
  assert.equal(decision.dead, true);
  assert.equal(decision.retryable, true);
  assert.equal(decision.nextAttemptAt, undefined);
});

test('toTaskError: 只带 kind/message/retryable 三字段，不透传 statusCode', () => {
  const failure = classifyError({ status: 429, message: 'slow down' });
  const taskError = toTaskError(failure);
  assert.deepEqual(taskError, { kind: failure.kind, message: failure.message, retryable: true });
});
