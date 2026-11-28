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
});
