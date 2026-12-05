import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IoAbortedError,
  IoTimeoutError,
  assertNotAborted,
  isIoControlError,
  withIoTimeout,
} from './io-control.ts';

test('withIoTimeout：无参数时零开销直接透传结果与错误', async () => {
  assert.equal(await withIoTimeout(Promise.resolve(42), undefined, 'noop'), 42);
  await assert.rejects(() => withIoTimeout(Promise.reject(new Error('boom')), 0, 'fail'), /boom/);
});

test('withIoTimeout：超时抛出 IoTimeoutError', async () => {
  const stalled = new Promise<string>(() => undefined);
  await assert.rejects(
    () => withIoTimeout(stalled, 20, 'stalled-read'),
    (err: unknown) => err instanceof IoTimeoutError && err.code === 'IO_TIMEOUT' && err.timeoutMs === 20 && isIoControlError(err),
  );
});

test('withIoTimeout & assertNotAborted：signal 触发即抛 IoAbortedError', async () => {
  const preAborted = new AbortController();
  preAborted.abort();
  assert.throws(
    () => assertNotAborted(preAborted.signal, 'step-1', { cursor: 'a/b' }),
    (err: unknown) => err instanceof IoAbortedError && err.code === 'IO_ABORTED'
      && (err.partial as { cursor: string }).cursor === 'a/b',
  );

  const ac = new AbortController();
  const pending = new Promise<string>(() => undefined);
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(
    () => withIoTimeout(pending, 5000, 'in-flight', ac.signal),
    (err: unknown) => err instanceof IoAbortedError && isIoControlError(err),
  );
});
