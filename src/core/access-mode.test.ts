/**
 * 围栏拒绝码（access-mode）单测。
 *
 * 守的是「宿主路由与浏览器两半只有一个字面量来源」：
 *  - 三个码的**公开字面量**是跨端契约（客户端按它换文案），期望值写成字面量而不是拿常量自证；
 *  - `isAccessModeCode` 只认这三个码，其它任何输入（含 `''` / `null` / 非字符串）一律 false。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BROWSER_SESSION_CODE,
  HOST_TRUST_UNAVAILABLE_CODE,
  isAccessModeCode,
  LOOPBACK_ONLY_CODE,
  UNTRUSTED_AUTHORITY_CODE,
} from './access-mode.ts';

test('access-mode: 三个码是唯一字面量来源', () => {
  // 期望值是字面量（契约），不能反过来用常量构造期望
  assert.deepEqual(
    [LOOPBACK_ONLY_CODE, UNTRUSTED_AUTHORITY_CODE, BROWSER_SESSION_CODE],
    ['loopback-only', 'untrusted-authority', 'browser-session'],
  );
});

test('access-mode: isAccessModeCode 只认三码', () => {
  for (const code of ['loopback-only', 'untrusted-authority', 'browser-session'] as const) {
    assert.equal(isAccessModeCode(code), true, `${code} → true`);
  }
  for (const value of ['loopback', '', null, undefined, 0, {}, []]) {
    assert.equal(isAccessModeCode(value), false, `${JSON.stringify(value) ?? String(value)} → false`);
  }

  // 守的是「**不多认**」，不是「认得」：
  // 上面只证明三码命中、垃圾串不命中，扔一个「长得像的第四个码」进去仍然全绿。
  // 这里逐个候选从 `isAccessModeCode` 出口观测 —— `ACCESS_MODE_CODES` 是私有常量（未导出），
  // 没法在文件内直接读长度/成员，只能靠「四个候选 → true/false/false/false」把它的边界钉住。
  // 谁往那个数组里加第四个码（如 'admin-bypass'），这条立刻变红：客户端按这三码换文案，
  // 多认一个码等于把新语义静默塞进既有 UI 分支。
  const candidates = [
    ['loopback-only', true],
    ['untrusted-authority', true],
    ['browser-session', true],
    ['admin-bypass', false],
    // 大小写也是契约的一部分：宿主与浏览器必须认得同一串字面量
    ['LOOPBACK-ONLY', false],
  ] as const;
  for (const [value, expected] of candidates) {
    assert.equal(isAccessModeCode(value), expected, `${value} → ${expected}`);
  }
});

test('access-mode: host-trust-unavailable 是独立机器码，不属于三码/访问方式判定', () => {
  assert.equal(HOST_TRUST_UNAVAILABLE_CODE, 'host-trust-unavailable');
  assert.equal(isAccessModeCode(HOST_TRUST_UNAVAILABLE_CODE), false, '503 可重试错误不得被当作访问方式拒绝');
  for (const code of [LOOPBACK_ONLY_CODE, UNTRUSTED_AUTHORITY_CODE, BROWSER_SESSION_CODE]) {
    assert.notEqual(HOST_TRUST_UNAVAILABLE_CODE, code);
  }
});
