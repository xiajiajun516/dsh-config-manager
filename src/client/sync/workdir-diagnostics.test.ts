/**
 * 工作副本诊断条目单测（node:test + node:assert，零依赖）。
 *
 * 钉住三件事：
 *  1. **每一种「读不出」都是不同的一类**（stage 与 reasonKey 集合两两不相等，不是同一句文案换皮）；
 *  2. 缺失字段**如实列出**（`missing`），不伪造 path/origin、也不用一句话糊住两行；
 *  3. 出口只指向已有入口，且任何展示文本（路径 / origin / 错误 message 与 code）都过 `redact()` ——
 *     userinfo 与 `token=` 里的凭据不得出现在返回值里（序列化后逐条 grep）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXISTING_ENTRY_KEYS,
  WORKDIR_DIAG_REASON_KEYS,
  buildWorkDirDiagnostics,
  type WorkDirDiagnostics,
} from './workdir-diagnostics.ts';

/** 统一取出（避免每个断言都写 `assert.ok(diag !== null)`）。 */
function diag(input: Parameters<typeof buildWorkDirDiagnostics>[0]): WorkDirDiagnostics {
  const out = buildWorkDirDiagnostics(input);
  assert.ok(out !== null, '有 workDir 入参时必须给出诊断条目');
  return out;
}

const PATH = 'D:\\Projects\\personal\\dsh-config-manager\\.data\\sync-workdir';
const ORIGIN = 'https://github.com/acme/cfg.git';

/* ------------------------------------------------------- 无工作副本信息 */

test('workDir 整体缺失 → null（非 git 通道 / 未配置，调用方本来就不渲染这一区）', () => {
  assert.equal(buildWorkDirDiagnostics(undefined), null);
  assert.equal(buildWorkDirDiagnostics(null), null);
  assert.equal(buildWorkDirDiagnostics({}), null);
  assert.equal(buildWorkDirDiagnostics({ workDir: null }), null);
});

/* ------------------------------------------------------- ① 自检还没回来 */

test('① facts 缺失且无 error → probe-pending（「还没回来」不是「读不出」）', () => {
  const out = diag({ workDir: { } });
  assert.equal(out.stage, 'probe-pending');
  assert.equal(out.severity, 'info');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.pending);
  assert.equal(out.fields.path, null);
  assert.equal(out.fields.origin, null);
  assert.equal(out.fields.errorCode, null);
  assert.deepEqual(out.fields.missing, ['path', 'origin']);
  assert.equal(out.detail, null);
  assert.deepEqual(out.nextStep, { entry: 'retryProbe', key: 'workdir.retryProbe' });
});

test('① facts 显式为 null 且无 error → 仍是 probe-pending（不断言成「不存在」）', () => {
  const out = diag({ workDir: { facts: null } });
  assert.equal(out.stage, 'probe-pending');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.pending);
});

test('错误串为空白 → 视作没有 error（不制造「有原因」的假结论）', () => {
  const out = diag({ workDir: { error: '   ' } });
  assert.equal(out.stage, 'probe-pending');
  assert.equal(out.detail, null);
});

/* ------------------------------------------------------- ② 自检报错 */

test('② error 字符串（带 code）→ probe-failed，错误码与原文都取到', () => {
  const out = diag({ workDir: { error: 'git failed (code: EACCES) while opening the workdir' } });
  assert.equal(out.stage, 'probe-failed');
  assert.equal(out.severity, 'warn');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.failed);
  assert.equal(out.fields.errorCode, 'EACCES');
  assert.equal(out.detail, 'git failed (code: EACCES) while opening the workdir');
  assert.equal(out.fields.path, null, '读不出时不得伪造路径');
  assert.deepEqual(out.fields.missing, ['path', 'origin']);
  assert.deepEqual(out.nextStep, { entry: 'retryProbe', key: 'workdir.retryProbe' });
  assert.equal(out.hintKey, 'workdir.unreadableHint', '「看 DSH 日志」走既有长文案，不新造按钮');
});

test('② error 对象 { message, code } → 两者分别落位', () => {
  const out = diag({ workDir: { error: { message: 'spawn git ENOENT', code: 'ENOENT' } } });
  assert.equal(out.stage, 'probe-failed');
  assert.equal(out.fields.errorCode, 'ENOENT');
  assert.equal(out.detail, 'spawn git ENOENT');
  assert.deepEqual(out.fields.missing, ['path', 'origin']);
});

test('② error 只有 code、没有 message → 仍是 probe-failed 且不丢错误码', () => {
  const out = diag({ workDir: { error: { code: 'ETIMEDOUT' } } });
  assert.equal(out.stage, 'probe-failed');
  assert.equal(out.fields.errorCode, 'ETIMEDOUT');
  assert.equal(out.detail, null, '没有原文就是 null（不拿状态文案顶替）');
  assert.ok(out.reasonKey !== WORKDIR_DIAG_REASON_KEYS.pending, '不得与「还没回来」共用一个键');
  assert.deepEqual(out.fields.missing, ['path', 'origin']);
});

/* ------------------------------------------------------- ③ 工作副本缺失 */

test('③ facts.exists === false → workdir-missing（缺失 ≠ 读不出）', () => {
  const out = diag({ workDir: { facts: { path: PATH, exists: false, origin: null, match: false } } });
  assert.equal(out.stage, 'workdir-missing');
  assert.equal(out.severity, 'info');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.missing);
  assert.equal(out.fields.path, PATH);
  assert.equal(out.fields.origin, null);
  assert.deepEqual(out.fields.missing, ['origin']);
  assert.deepEqual(out.nextStep, { entry: 'none', key: null }, '还没有副本时不该给「重建」这种按钮');
});

/* ------------------------------------------------------- ④ facts 字段不全 */

test('④ exists 未给 → facts-incomplete（连「在不在」都判不了，不冒充结论）', () => {
  const out = diag({ workDir: { facts: { path: PATH, origin: ORIGIN } } });
  assert.equal(out.stage, 'facts-incomplete');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.incomplete);
  assert.equal(out.fields.path, PATH);
  assert.equal(out.fields.origin, ORIGIN);
  assert.deepEqual(out.fields.missing, [], '字段都给了，就不该再报缺');
});

test('④ 路径与 origin 都有但 match 未给 → facts-incomplete（不能默认「已跟随」）', () => {
  const out = diag({ workDir: { facts: { path: PATH, exists: true, origin: ORIGIN } } });
  assert.equal(out.stage, 'facts-incomplete');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.incomplete);
});

/* ------------------------------------------------------- ⑤ 路径缺失 */

test('⑤ 路径为空串 → facts-partial-path（空白不是路径）', () => {
  const out = diag({ workDir: { facts: { path: '   ', exists: true, origin: ORIGIN, match: true } } });
  assert.equal(out.stage, 'facts-partial-path');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.pathUnavailable);
  assert.equal(out.fields.path, null);
  assert.equal(out.fields.origin, ORIGIN);
  assert.deepEqual(out.fields.missing, ['path']);
});

test('⑤ 路径字段整个未给（部分字段 undefined）→ facts-partial-path', () => {
  const out = diag({ workDir: { facts: { exists: true, origin: ORIGIN, match: false } } });
  assert.equal(out.stage, 'facts-partial-path');
  assert.equal(out.fields.origin, ORIGIN);
  assert.deepEqual(out.fields.missing, ['path']);
});

/* ------------------------------------------------------- ⑥ origin 缺失 */

test('⑥ origin 为 null → facts-partial-origin（路径可信，远端未知）', () => {
  const out = diag({ workDir: { facts: { path: PATH, exists: true, origin: null, match: true } } });
  assert.equal(out.stage, 'facts-partial-origin');
  assert.equal(out.severity, 'warn');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.originUnavailable);
  assert.equal(out.fields.path, PATH);
  assert.equal(out.fields.origin, null);
  assert.deepEqual(out.fields.missing, ['origin']);
  assert.deepEqual(out.nextStep, { entry: 'retryProbe', key: 'workdir.retryProbe' });
});

/* ------------------------------------------------------- ⑦⑧ 结论完整 */

test('⑦ match === false → workdir-mismatch，出口是「重指向仓库地址」', () => {
  const out = diag({ workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: false } } });
  assert.equal(out.stage, 'workdir-mismatch');
  assert.equal(out.severity, 'warn');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.mismatch);
  assert.deepEqual(out.fields.missing, []);
  assert.deepEqual(out.nextStep, { entry: 'relink', key: EXISTING_ENTRY_KEYS.relink });
});

test('⑧ 齐全且已跟随 → workdir-ok，无出口、无缺失', () => {
  const out = diag({ workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: true } } });
  assert.equal(out.stage, 'workdir-ok');
  assert.equal(out.severity, 'ok');
  assert.equal(out.reasonKey, WORKDIR_DIAG_REASON_KEYS.ok);
  assert.equal(out.fields.path, PATH);
  assert.equal(out.fields.origin, ORIGIN);
  assert.deepEqual(out.fields.missing, []);
  assert.deepEqual(out.nextStep, { entry: 'none', key: null });
});

/* --------------------------------------------- 四类「读不出」互不相同 */

test('四种「读不出/未回」不是同一类：stage 与 reasonKey 两两不等', () => {
  const pending = diag({ workDir: {} });
  const failed = diag({ workDir: { error: 'git exploded' } });
  const noOrigin = diag({ workDir: { facts: { path: PATH, exists: true, origin: null, match: true } } });
  const noPath = diag({ workDir: { facts: { path: null, exists: true, origin: ORIGIN, match: true } } });
  const all = [pending, failed, noOrigin, noPath];

  assert.equal(new Set(all.map((d) => d.stage)).size, all.length, 'stage 必须两两不同');
  assert.equal(new Set(all.map((d) => d.reasonKey)).size, all.length, 'reasonKey 必须两两不同');
  // 反向兜底：不许任何一类回落成「读不出工作副本状态」这句状态标签
  for (const d of all) assert.notEqual(d.reasonKey, 'workdir.unknown');
});

test('八类 stage 全覆盖且每类给出非空 reasonKey', () => {
  const cases: [string, Parameters<typeof buildWorkDirDiagnostics>[0]][] = [
    ['probe-pending', { workDir: {} }],
    ['probe-failed', { workDir: { error: 'boom' } }],
    ['workdir-missing', { workDir: { facts: { path: PATH, exists: false } } }],
    ['facts-incomplete', { workDir: { facts: { path: PATH } } }],
    ['facts-partial-path', { workDir: { facts: { exists: true, origin: ORIGIN, match: true } } }],
    ['facts-partial-origin', { workDir: { facts: { path: PATH, exists: true, origin: null, match: true } } }],
    ['workdir-mismatch', { workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: false } } }],
    ['workdir-ok', { workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: true } } }],
  ];
  const stages = new Set<string>();
  for (const [expected, input] of cases) {
    const out = diag(input);
    assert.equal(out.stage, expected);
    assert.ok(out.reasonKey.startsWith('workdir.'), 'reasonKey 必须是 i18n 键而非明文: ' + out.reasonKey);
    stages.add(out.stage);
  }
  assert.equal(stages.size, cases.length, '八个 stage 必须互不相同');
});

test('出口只用已有入口的键（不会出现点了没反应的死按钮）', () => {
  const allowed = new Set<string>([EXISTING_ENTRY_KEYS.retryProbe, EXISTING_ENTRY_KEYS.relink]);
  const inputs: Parameters<typeof buildWorkDirDiagnostics>[0][] = [
    { workDir: {} },
    { workDir: { error: 'boom' } },
    { workDir: { facts: { path: PATH, exists: false } } },
    { workDir: { facts: { path: PATH } } },
    { workDir: { facts: { exists: true, origin: ORIGIN, match: true } } },
    { workDir: { facts: { path: PATH, exists: true, origin: null, match: true } } },
    { workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: false } } },
    { workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: true } } },
  ];
  for (const input of inputs) {
    const out = diag(input);
    if (out.nextStep.entry === 'none') {
      assert.equal(out.nextStep.key, null, 'none 分支不得带键');
      continue;
    }
    assert.ok(allowed.has(out.nextStep.key ?? ''), '出口键必须是已有入口: ' + String(out.nextStep.key));
  }
});

/* ------------------------------------------------------- 脱敏出口 */

test('路径里的 userinfo 凭据必须被脱敏（远端 URL 形态）', () => {
  const secret = 'ghp_AbCdEf1234567890abcdef';
  const out = diag({
    workDir: {
      facts: { path: 'https://oauth2:' + secret + '@github.com/acme/cfg.git', exists: true, origin: 'https://oauth2:' + secret + '@github.com/acme/cfg.git', match: true },
    },
  });
  assert.ok(out.fields.path !== null);
  assert.ok(!out.fields.path.includes(secret), '路径里的 token 不得出现在返回值里');
  assert.ok(out.fields.path.includes('***REDACTED***'), '被掩码的位置要能看出来');
  assert.ok(out.fields.origin !== null && !out.fields.origin.includes(secret));
  assert.ok(!JSON.stringify(out).includes(secret), '整个诊断条目序列化后都不得含凭据');
});

test('错误原文里的 token / 密码样式串必须被脱敏', () => {
  const out = diag({
    workDir: { error: 'fatal: unable to access https://oauth2:ghp_AbCdEf1234567890abcdef@github.com/acme/cfg.git token=sk-live-abcdefghijklmn' },
  });
  const json = JSON.stringify(out);
  assert.ok(!json.includes('ghp_AbCdEf1234567890abcdef'), 'URL userinfo 泄露');
  assert.ok(!json.includes('sk-live-abcdefghijklmn'), 'query token 泄露');
  assert.ok(json.includes('***REDACTED***'));
});

test('路径里的 password= 样式片段被脱敏，正常 Windows 路径不被破坏', () => {
  const out = diag({
    workDir: {
      facts: { path: 'D:\\sync\\password=hunter2\\repo', exists: true, origin: 'D:\\sync\\repo', match: true },
    },
  });
  assert.ok(out.fields.path !== null);
  assert.ok(!out.fields.path.includes('hunter2'));
  const plain = diag({ workDir: { facts: { path: PATH, exists: true, origin: 'origin D:\\x', match: true } } });
  assert.equal(plain.fields.path, PATH, '普通路径不得被脱敏规则改写');
});

test('错误码本身也过脱敏（不成为绕过通道）', () => {
  const out = diag({ workDir: { error: { message: 'x', code: 'token=abc123' } } });
  assert.ok(out.fields.errorCode !== null);
  assert.ok(!out.fields.errorCode.includes('abc123'));
});

/* ------------------------------------------------------- 纯度 */

test('纯函数：不改入参、重复调用结果相同', () => {
  const input = {
    workDir: { facts: { path: PATH, exists: true, origin: ORIGIN, match: false } },
  };
  const before = JSON.stringify(input);
  Object.freeze(input.workDir);
  Object.freeze(input.workDir.facts);
  Object.freeze(input);
  const first = buildWorkDirDiagnostics(input);
  const second = buildWorkDirDiagnostics(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), before, '入参不得被改写');
});

test('facts 传了非对象垃圾值 → 当没有 facts（不抛异常）', () => {
  const out = diag({ workDir: { facts: 'oops' as unknown as { readonly path?: string | null } } });
  assert.equal(out.stage, 'probe-pending');
});
