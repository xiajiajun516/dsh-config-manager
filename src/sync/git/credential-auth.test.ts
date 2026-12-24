import { test } from 'node:test';
import assert from 'node:assert/strict';
import { credentialHeaderEnv } from './credential-auth.ts';

const TOKEN = 'test-token-123';
const EXPECTED_HEADER = 'Authorization: Basic ' + Buffer.from(`oauth2:${TOKEN}`, 'utf8').toString('base64');

test('issue #224：https 认证头使用规范大小写 Authorization: Basic', () => {
  const env = credentialHeaderEnv('https://gitee.com/owner/repo.git', 'oauth2', TOKEN);
  assert.equal(env['GIT_CONFIG_COUNT'], '2');
  assert.equal(env['GIT_CONFIG_KEY_0'], 'credential.helper');
  assert.equal(env['GIT_CONFIG_VALUE_0'], '');
  assert.equal(env['GIT_CONFIG_KEY_1'], 'http.https://gitee.com/.extraheader');
  assert.equal(env['GIT_CONFIG_VALUE_1'], EXPECTED_HEADER);
  assert.ok(
    env['GIT_CONFIG_VALUE_1']!.startsWith('Authorization: Basic '),
    '方案必须是规范大小写 Basic（Gitee 对 basic 返回 401）',
  );
});

test('issue #224：http 源同时注入 http 与 https 两个作用域，两处都是规范前缀', () => {
  const env = credentialHeaderEnv('http://example.test/owner/repo.git', 'oauth2', TOKEN);
  assert.equal(env['GIT_CONFIG_COUNT'], '3');
  assert.equal(env['GIT_CONFIG_KEY_1'], 'http.http://example.test/.extraheader');
  assert.equal(env['GIT_CONFIG_VALUE_1'], EXPECTED_HEADER);
  assert.equal(env['GIT_CONFIG_KEY_2'], 'http.https://example.test/.extraheader');
  assert.equal(env['GIT_CONFIG_VALUE_2'], EXPECTED_HEADER);
});

test('issue #224：空令牌或非法 URL 仍返回空 env（边界不变）', () => {
  assert.deepEqual(credentialHeaderEnv('https://gitee.com/owner/repo.git', 'oauth2', ''), {});
  assert.deepEqual(credentialHeaderEnv('not a url', 'oauth2', TOKEN), {});
});
