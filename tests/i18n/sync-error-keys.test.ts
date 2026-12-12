/**
 * 跨层守卫：`suggestedActionKey` 的每个键在 zh / en 字典里都必须存在且非空（SYNC-DIAG-02）。
 *
 * 为什么需要（真实故障形态）：映射层（`src/routes/sync-v2-error-map.ts`）已经算出「这一档该怎么处置」的键，
 * 但字典里没有这个键时 `t()` 渲染的是**空串** —— 用户看到的是一条没有任何出口提示的错误，
 * 既不报错也不好查（没有任何断言会红）。映射层的 `Record<HostErrorKind, string>` 只在**类型层**保证
 * 「每个 kind 都给了键」，保证不了「键在字典里」。本文件把这两层接上：映射层新增 kind 而忘记落文案，
 * 这里当场红。
 *
 * 同时钉住一条口径不变量：`mutation-lock-unavailable` 被 fail-closed 归 `blocked`（retryable=false），
 * 因此 `blocked` 那一档的文案**不得**写成「稍后重试 / retry later」——那是 `retryable-now` 的说法，
 * 写错等于让用户对着一个可能永远不会好的重试按钮干等。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { zh, en } from '../../src/client/sync/sync-locales.ts';
import { SUGGESTED_ACTION_KEY } from '../../src/routes/sync-v2-error-map.ts';

/** 映射层的 kind 全集（与 `HostErrorKind` 逐字一致；多一个少一个都在下面两条断言里显形）。 */
const HOST_ERROR_KINDS = [
  'retryable-now',
  'blocked',
  'auth',
  'not-found',
  'conflict',
  'client',
  'server',
  'timeout',
  'network',
  'unknown',
] as const;

const zhDict: Record<string, string> = zh;
const enDict: Record<string, string> = en;

test('映射层每个 kind 都有 suggestedActionKey，且键两两不同（同一句文案不得冒充两档）', () => {
  assert.deepEqual(
    Object.keys(SUGGESTED_ACTION_KEY).sort(),
    [...HOST_ERROR_KINDS].sort(),
    'kind 全集必须与 HostErrorKind 逐字一致',
  );
  const keys = HOST_ERROR_KINDS.map((kind) => SUGGESTED_ACTION_KEY[kind]);
  assert.equal(new Set(keys).size, keys.length, '不同 kind 不得复用同一个动作键（否则两档在界面上无法区分）');
  for (const key of keys) assert.ok(key.trim() !== '', 'key 不得为空串');
});

test('每个 suggestedActionKey 在 zh 与 en 字典里都存在且非空（否则 t() 渲染空串）', () => {
  const missingZh: string[] = [];
  const missingEn: string[] = [];
  const blank: string[] = [];
  for (const kind of HOST_ERROR_KINDS) {
    const key = SUGGESTED_ACTION_KEY[kind];
    const zhText = zhDict[key];
    const enText = enDict[key];
    if (typeof zhText !== 'string') missingZh.push(key);
    if (typeof enText !== 'string') missingEn.push(key);
    if (typeof zhText === 'string' && zhText.trim() === '') blank.push('zh:' + key);
    if (typeof enText === 'string' && enText.trim() === '') blank.push('en:' + key);
  }
  assert.deepEqual(missingZh, [], '这些键在 zh 字典里不存在（用户会看到空串）');
  assert.deepEqual(missingEn, [], '这些键在 en 字典里不存在（英文界面会看到空串）');
  assert.deepEqual(blank, [], '键存在但值是空串，等于没写');
});

test('retryable-now 与 blocked 两档文案不同（否则界面上分不出「等一会」与「被挡住」）', () => {
  const retryKey = SUGGESTED_ACTION_KEY['retryable-now'];
  const blockedKey = SUGGESTED_ACTION_KEY.blocked;
  assert.notEqual(retryKey, blockedKey, '两档必须是两个键');
  assert.notEqual(zhDict[retryKey], zhDict[blockedKey], 'zh 两档文案不得相同');
  assert.notEqual(enDict[retryKey], enDict[blockedKey], 'en 两档文案不得相同');
});

test('blocked 档的文案不得写「稍后重试 / retry later」（那是 retryable-now 的说法）', () => {
  const blockedKey = SUGGESTED_ACTION_KEY.blocked;
  const zhBlocked = zhDict[blockedKey] ?? '';
  const enBlocked = enDict[blockedKey] ?? '';
  assert.ok(!zhBlocked.includes('稍后重试'), 'blocked 档不得承诺「稍后重试」：' + zhBlocked);
  assert.ok(!/retry later/i.test(enBlocked), 'en blocked 档不得写 "retry later"：' + enBlocked);
  // 出口必须指向「检查锁 / 权限」这一真实可做的事
  assert.ok(/环境锁|权限/.test(zhBlocked), 'blocked 档必须指向检查环境锁 / 权限：' + zhBlocked);
  assert.ok(/lock|permission/i.test(enBlocked), 'en blocked 档必须指向 lock / permission：' + enBlocked);
});

test('mutation-lock-unavailable 的原因文案与 blocked 口径一致（不再让用户干等重试）', () => {
  // 该码被映射层 fail-closed 归 blocked（retryable=false），文案却写过「稍后重试」—— 两处必须对齐。
  const zhReason = zhDict['history.autosyncReasonLockUnavailable'] ?? '';
  const enReason = enDict['history.autosyncReasonLockUnavailable'] ?? '';
  assert.ok(zhReason !== '', '原因键必须存在');
  assert.ok(enReason !== '', 'en 原因键必须存在');
  assert.ok(!zhReason.includes('稍后重试'), 'zh 原因文案不得再写「稍后重试」：' + zhReason);
  assert.ok(!/retry later/i.test(enReason), 'en 原因文案不得再写 "retry later"：' + enReason);
  assert.ok(/权限|环境锁/.test(zhReason), 'zh 原因文案必须指向检查环境锁 / 权限：' + zhReason);
  assert.ok(/permission|lock directory/i.test(enReason), 'en 原因文案必须指向权限 / 锁目录：' + enReason);
});
