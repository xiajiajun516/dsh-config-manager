import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendGitConfigEnv, credentialHeaderEnv, credentialUsernameForRepoUrl, NON_INTERACTIVE_GIT_ENV } from './credential-auth.ts';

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

test('issue #261：NON_INTERACTIVE_GIT_ENV 禁用终端提示、askpass 与 GCM 弹窗', () => {
  assert.equal(NON_INTERACTIVE_GIT_ENV['GIT_TERMINAL_PROMPT'], '0');
  assert.equal(NON_INTERACTIVE_GIT_ENV['GIT_ASKPASS'], '');
  assert.equal(NON_INTERACTIVE_GIT_ENV['GCM_INTERACTIVE'], 'never');
});

test('issue #261：appendGitConfigEnv 追加而不覆盖已有 GIT_CONFIG_COUNT 条目', () => {
  const base = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://gitcode.com/.extraheader',
    GIT_CONFIG_VALUE_0: EXPECTED_HEADER,
  };
  const next = appendGitConfigEnv(base, [['credential.helper', '']]);
  assert.equal(next['GIT_CONFIG_COUNT'], '2');
  assert.equal(next['GIT_CONFIG_KEY_0'], 'http.https://gitcode.com/.extraheader');
  assert.equal(next['GIT_CONFIG_VALUE_0'], EXPECTED_HEADER);
  assert.equal(next['GIT_CONFIG_KEY_1'], 'credential.helper');
  assert.equal(next['GIT_CONFIG_VALUE_1'], '');
  // 原对象不被就地修改
  assert.equal(base['GIT_CONFIG_COUNT'], '1');
});

test('issue #261：credentialUsernameForRepoUrl 按托管方返回要求的 HTTP Basic 用户名', () => {
  assert.equal(credentialUsernameForRepoUrl('https://github.com/owner/repo.git'), 'oauth2');
  assert.equal(credentialUsernameForRepoUrl('https://gitcode.com/owner/repo.git'), 'oauth2');
  assert.equal(credentialUsernameForRepoUrl('https://gitee.com/owner/repo.git'), 'oauth2');
  assert.equal(credentialUsernameForRepoUrl('https://gitlab.com/owner/repo.git'), 'oauth2');
  assert.equal(credentialUsernameForRepoUrl('https://bitbucket.org/ws/repo.git'), 'x-token-auth');
  assert.equal(credentialUsernameForRepoUrl('https://cnb.cool/owner/repo.git'), 'cnb');
  assert.equal(credentialUsernameForRepoUrl('not a url', 'custom-fallback'), 'custom-fallback');
});
