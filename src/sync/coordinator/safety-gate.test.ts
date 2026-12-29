/**
 * 提交前安全门（WS-E）：R-01 / R-02 / R-03。
 *
 * 每个用例名带风险编号，因为这三条是本层存在的理由：
 * - R-01：远端被清空/骤降时**不得**放行（v1 的 `push-precheck.ts:49-57` 恰恰是空列表全放行）；
 * - R-02：加密通道下 `sections` 空集 ⇒ 内容级安全网整体失效，且 `unsupported` 不算通过；
 * - R-03：manifest 损坏是独立事实，不得与「不存在」混同。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAX_DROP_RATIO, evaluateIntegrityGate, evaluateRemoteSafety } from './safety-gate.ts';
import type { SafetyAllow, SafetyRisk, SafetyVerdict } from './safety-gate.ts';
import { hashOf, makeManifest } from './test-fixtures.ts';

function expectRefuse(verdict: SafetyVerdict, risk: SafetyRisk, code: string): void {
  assert.equal(verdict.decision, 'refuse', `期望拒绝 ${risk}/${code}，实际放行`);
  if (verdict.decision !== 'refuse') return;
  assert.equal(verdict.risk, risk);
  assert.equal(verdict.code, code);
  assert.ok(verdict.message.length > 0, '拒绝必须给出可读原因');
}

function expectAllow(verdict: SafetyVerdict): SafetyAllow {
  assert.equal(verdict.decision, 'allow');
  if (verdict.decision !== 'allow') {
    throw new Error('unreachable');
  }
  return verdict;
}

test('阈值取计划 §10 B7 的 30%', () => {
  assert.equal(DEFAULT_MAX_DROP_RATIO, 0.3);
});

test('R-03: 远端 manifest 损坏 ⇒ 拒绝，且不得当成「不存在」放行', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest(),
    remote: { status: 'corrupt', reason: 'json truncated' },
    encrypted: false,
  });
  expectRefuse(verdict, 'R-03', 'remote-manifest-corrupt');
});

test('R-03: 损坏优先于骤降判定（数值不可信时不谈降幅）', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ objects: 10 }),
    remote: { status: 'corrupt', reason: 'bad checksum' },
    encrypted: true,
  });
  expectRefuse(verdict, 'R-03', 'remote-manifest-corrupt');
});

test('R-01: 有基线而远端 manifest 消失 ⇒ 拒绝按空远端提交', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ objects: 10 }),
    remote: { status: 'missing' },
    encrypted: false,
  });
  expectRefuse(verdict, 'R-01', 'remote-vanished');
});

test('R-01: 首次同步（无基线）远端也没有 manifest ⇒ 放行（这是合法首推，不是丢数据）', () => {
  const verdict = expectAllow(
    evaluateRemoteSafety({ previous: null, remote: { status: 'missing' }, encrypted: false }),
  );
  assert.match(verdict.reason, /first-push/);
});

test('R-01: 基线为空对象集时远端消失不构成丢数据', () => {
  const verdict = expectAllow(
    evaluateRemoteSafety({ previous: makeManifest({ objects: 0 }), remote: { status: 'missing' }, encrypted: false }),
  );
  assert.match(verdict.reason, /baseline-empty/);
});

test('R-01: 对象数降幅超过 30% ⇒ remote-objects-collapsed', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ objects: 10 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 2 }) },
    encrypted: false,
  });
  expectRefuse(verdict, 'R-01', 'remote-objects-collapsed');
});

test('R-01: 远端对象被清空（0 个）⇒ 拒绝，不存在「空列表即放行」', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ objects: 10 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 0 }) },
    encrypted: false,
  });
  expectRefuse(verdict, 'R-01', 'remote-objects-collapsed');
});

test('R-01: 降幅正好 30% 属于阈值内 ⇒ 放行（判据是 > 而不是 >=）', () => {
  const verdict = expectAllow(
    evaluateRemoteSafety({
      previous: makeManifest({ objects: 10 }),
      remote: { status: 'ok', manifest: makeManifest({ objects: 7 }) },
      encrypted: false,
    }),
  );
  assert.match(verdict.reason, /consistent/);
});

test('R-01: 分区数骤降同样拒绝（对象没少但分区被削掉也是丢内容）', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ objects: 10, sections: 8 }),
    remote: { status: 'ok', manifest: makeManifest({ objects: 10, sections: 1 }) },
    encrypted: false,
  });
  expectRefuse(verdict, 'R-01', 'remote-sections-collapsed');
});

test('R-02: 加密通道 sections 为空 ⇒ 内容级安全网失效，拒绝提交', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ sections: 8 }),
    remote: { status: 'ok', manifest: makeManifest({ sections: 0, encrypted: true }) },
    encrypted: true,
  });
  expectRefuse(verdict, 'R-02', 'encrypted-sections-empty');
});

test('R-02: 加密通道存在未标记加密的分区 ⇒ 拒绝（半加密等于没加密）', () => {
  const verdict = evaluateRemoteSafety({
    previous: makeManifest({ sections: 8 }),
    remote: { status: 'ok', manifest: makeManifest({ sections: 8, encrypted: false }) },
    encrypted: true,
  });
  expectRefuse(verdict, 'R-02', 'encrypted-section-not-marked');
});

test('R-02: 加密通道全部分区标记加密且数量未降 ⇒ 放行', () => {
  const verdict = expectAllow(
    evaluateRemoteSafety({
      previous: makeManifest({ sections: 8, encrypted: true }),
      remote: { status: 'ok', manifest: makeManifest({ sections: 8, encrypted: true }) },
      encrypted: true,
    }),
  );
  assert.match(verdict.reason, /consistent/);
});

test('R-02: 完整性判定 mismatch / missing / unsupported 一律拒绝，unsupported 不算通过', () => {
  const expected = hashOf(1);
  expectRefuse(
    evaluateIntegrityGate([{ path: 'a.json', expected, verdict: 'mismatch' }]),
    'R-02',
    'integrity-mismatch',
  );
  expectRefuse(evaluateIntegrityGate([{ path: 'a.json', expected, verdict: 'missing' }]), 'R-02', 'integrity-missing');
  expectRefuse(
    evaluateIntegrityGate([{ path: 'a.json', expected, verdict: 'unsupported' }]),
    'R-02',
    'integrity-unverified',
  );
});

test('R-02: 全部对象校验通过才放行', () => {
  const verdict = expectAllow(
    evaluateIntegrityGate([
      { path: 'a.json', expected: hashOf(1), verdict: 'ok' },
      { path: 'b.json', expected: hashOf(2), verdict: 'ok' },
    ]),
  );
  assert.match(verdict.reason, /integrity/);
});

test('R-02: 任意位置出现非 ok 都拒绝（前序 ok 不得掩盖后续 mismatch/unsupported）', () => {
  const ok = { path: 'a.json', expected: hashOf(1), verdict: 'ok' } as const;
  expectRefuse(
    evaluateIntegrityGate([ok, { path: 'b.json', expected: hashOf(2), verdict: 'mismatch' }]),
    'R-02',
    'integrity-mismatch',
  );
  expectRefuse(
    evaluateIntegrityGate([
      ok,
      { path: 'b.json', expected: hashOf(2), verdict: 'ok' },
      { path: 'c.json', expected: hashOf(3), verdict: 'unsupported' },
    ]),
    'R-02',
    'integrity-unverified',
  );
  expectRefuse(
    evaluateIntegrityGate([
      { path: 'a.json', expected: hashOf(1), verdict: 'missing' },
      { path: 'b.json', expected: hashOf(2), verdict: 'ok' },
    ]),
    'R-02',
    'integrity-missing',
  );
});

test('R-02: 零个待校验对象放行（无新增/沿用对象时不误伤，且不算作已校验过对象）', () => {
  const verdict = expectAllow(evaluateIntegrityGate([]));
  assert.match(verdict.reason, /integrity-all-ok: 0 objects verified/);
  assert.equal(verdict.detail?.objects, 0);
});
