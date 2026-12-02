/**
 * 脱敏出口测试（WS-D，brief 第 5 条）。
 *
 * 判据只有一条，但必须是**断言级**的：敏感样值不出现在任何面向日志/报告/UI 的产物里。
 * 覆盖四类出口：错误三元组、任意对象、文本、密封对象报告与密钥环报告。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { REDACTED } from '../../../security/redaction.ts';
import { SealedBlobError } from './errors.ts';
import {
  keyringStateReport,
  redactSecurityError,
  redactSecurityText,
  redactSecurityValue,
  sealedBlobReport,
} from './redaction.ts';
import { AES_KEY_BYTES, buildSealedAad, contentHashOfCiphertext, sealWithKey } from './sealed-blob.ts';

const KEY = new Uint8Array(AES_KEY_BYTES).fill(0x1d);
const DESC = { keyId: 'TEST', keyVersion: 1 };

test('文本出口：字段名形态与值形状都被掩码，幂等', () => {
  const raw = '{"password":"hunter2","note":"sk-live-abcdef0123456789","auth":"Bearer eyJhbGciOiJIUzI1NiJ9"}';
  const out = redactSecurityText(raw);

  assert.ok(!out.includes('hunter2'), 'password 值不得出现');
  assert.ok(!out.includes('sk-live-abcdef0123456789'), 'sk- 形状不得出现');
  assert.ok(!out.includes('eyJhbGciOiJIUzI1NiJ9'), 'Bearer token 不得出现');
  assert.ok(out.includes(REDACTED));
  assert.equal(redactSecurityText(out), out, '脱敏必须幂等');
});

test('文本出口：URL query 与内嵌凭据的敏感值被替换、参数名保留', () => {
  const out = redactSecurityText('fetch https://h/api?token=abc123&page=2 and https://u:pw456@git.example/repo');
  assert.ok(!out.includes('abc123'));
  assert.ok(!out.includes('pw456'));
  assert.ok(out.includes('token='));
  assert.ok(out.includes('page=2'), '非敏感参数不得被误伤');
});

test('对象出口：敏感键整值替换，普通键递归保留', () => {
  const out = redactSecurityValue({
    keyVersion: 3,
    apiKey: 'abc',
    nested: { password: 'p@ss', label: 'ok' },
    list: [{ secret: 's' }, 'visible'],
  }) as Record<string, unknown>;

  assert.equal(out.keyVersion, 3);
  assert.equal(out.apiKey, REDACTED);
  assert.deepEqual(out.nested, { password: REDACTED, label: 'ok' });
  assert.deepEqual(out.list, [{ secret: REDACTED }, 'visible']);
});

test('错误出口：message 脱敏，密封层错误带 code，非 Error 归 UnknownError', () => {
  const plain = redactSecurityError(new Error('连接失败 password=hunter2'));
  assert.equal(plain.name, 'Error');
  assert.equal(plain.code, undefined);
  assert.ok(!plain.message.includes('hunter2'));

  const sealed = redactSecurityError(new SealedBlobError('auth-failed', 'GCM 拒绝，token=abc123'));
  assert.equal(sealed.code, 'auth-failed');
  assert.ok(!sealed.message.includes('abc123'));

  const weird = redactSecurityError({ detail: 'sk-live-zzz999' });
  assert.equal(weird.name, 'UnknownError');
  assert.ok(!weird.message.includes('sk-live-zzz999'));
});

test('密封对象报告：不含密文原文，给长度与 R-02 hash，AAD 已脱敏', () => {
  const blob = sealWithKey(KEY, DESC, new TextEncoder().encode('payload'), 'config/app.json?token=tok_9f8e7d');
  const report = sealedBlobReport(blob);

  assert.equal(report.format, 'dcm-sync-sealed');
  assert.equal(report.formatVersion, 1);
  assert.equal(report.keyId, 'TEST');
  assert.equal(report.keyVersion, 1);
  assert.equal(report.nonceBytes, 12);
  assert.ok(report.ciphertextBytes > 16);
  assert.equal(report.contentHash, contentHashOfCiphertext(blob));
  assert.ok(report.aad !== null);
  assert.ok(!report.aad.includes('tok_9f8e7d'), 'AAD 里的敏感 query 值不得出现在报告里');
  assert.ok(!report.aad.includes(blob.ciphertext), '报告不得夹带密文载荷');
  assert.ok(!JSON.stringify(report).includes(blob.ciphertext));
});

test('密封对象报告：非法封装不抛，contentHash = null（报告路径不得因坏输入崩溃）', () => {
  const blob = sealWithKey(KEY, DESC, new Uint8Array([1, 2, 3]));
  const report = sealedBlobReport({ ...blob, ciphertext: '不是-base64' });
  assert.equal(report.contentHash, null);
  assert.equal(report.nonceBytes, 12);
});

test('AAD 规范串本身经脱敏：正常路径原样，含敏感值才被替换', () => {
  const safe = sealedBlobReport(sealWithKey(KEY, DESC, new Uint8Array([1]), 'a/b.json'));
  assert.equal(safe.aad, buildSealedAad('a/b.json'));

  const risky = sealedBlobReport(sealWithKey(KEY, DESC, new Uint8Array([1]), 'a?api_key=TOP_SECRET_1'));
  assert.ok(risky.aad !== null);
  assert.ok(!risky.aad.includes('TOP_SECRET_1'));
});

test('密钥环报告：只含描述符，且返回副本（改结果不影响入参）', () => {
  const state = {
    active: { keyId: 'DEFAULT', keyVersion: 2 },
    keys: [
      { keyId: 'DEFAULT', keyVersion: 1 },
      { keyId: 'DEFAULT', keyVersion: 2 },
    ],
  };
  const report = keyringStateReport(state);
  assert.deepEqual(report, state);
  assert.notEqual(report.keys[0], state.keys[0], '必须是副本，不是同一引用');

  report.keys[0]!.keyVersion = 99;
  assert.equal(state.keys[0]!.keyVersion, 1);
});
