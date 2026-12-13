import assert from 'node:assert/strict';
import test from 'node:test';
import { checkHostClientVersionMismatch } from './version-mismatch.ts';

test('版本号一致（含可选 v 前缀）⇒ 返回 null', () => {
  assert.equal(checkHostClientVersionMismatch('0.15.0', '0.15.0'), null);
  assert.equal(checkHostClientVersionMismatch('v0.15.0', '0.15.0'), null);
  assert.equal(checkHostClientVersionMismatch(' 0.15.0 ', 'v0.15.0'), null);
});

test('任一侧缺失或为空 ⇒ 不误报，返回 null', () => {
  assert.equal(checkHostClientVersionMismatch(undefined, '0.15.0'), null);
  assert.equal(checkHostClientVersionMismatch('0.15.0', undefined), null);
  assert.equal(checkHostClientVersionMismatch('', '0.15.0'), null);
  assert.equal(checkHostClientVersionMismatch(null, null), null);
});

test('宿主与客户端版本不同 ⇒ 返回规范化后的版本对', () => {
  assert.deepEqual(
    checkHostClientVersionMismatch('0.14.2', '0.15.0'),
    { hostVersion: '0.14.2', clientVersion: '0.15.0' },
  );
  assert.deepEqual(
    checkHostClientVersionMismatch('v0.14.2', 'v0.15.0'),
    { hostVersion: '0.14.2', clientVersion: '0.15.0' },
  );
});
