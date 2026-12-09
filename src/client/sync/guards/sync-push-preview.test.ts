/**
 * sync-view push 预览渲染模型测试（P0-②）：pushPreviewView 的 ok/error、
 * 分区行（计数 + changed 标记）、changedCount/remoteSnapshotCount、
 * 加密提示与只读提示。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { SyncPushPreview, SyncPushReport } from '../../../sync/sync-engine.ts';
import { zhUiT } from '../../../ui/i18n/i18n.ts';
import { pushDoneToastKey, pushPreviewBlocked, pushPreviewView } from '../store/sync-view.ts';

const t = zhUiT;

function okPreview(partial: Partial<SyncPushPreview> = {}): SyncPushPreview {
  return {
    ok: true,
    sections: [
      { section: 'settings', count: 12, changed: true },
      { section: 'prompts', count: 0, changed: false },
    ],
    remoteSnapshotCount: 3,
    encrypted: false,
    credentialsIncluded: false,
    ...partial,
  };
}

test('pushPreviewView: ok 预览 → 分区行 + 变更计数 + 远端快照数（P0-②）', () => {
  const view = pushPreviewView(okPreview(), t);
  assert.ok(view !== null && view.ok);
  assert.equal(view.rows.length, 2);
  assert.deepEqual(view.rows[0], { section: 'settings', count: 12, changed: true, sizeBytes: null, sizeText: '' });
  assert.deepEqual(view.rows[1], { section: 'prompts', count: 0, changed: false, sizeBytes: null, sizeText: '' });
  assert.equal(view.changedCount, 1, '只有一个分区有变化');
  assert.equal(view.remoteSnapshotCount, 3);
  assert.equal(view.error, null);
  assert.equal(view.headline, zhUiT('sync.pushPreviewHeadline', { total: '2', changed: '1' }), '横幅自带分区总数/变化数');
  assert.equal(view.encryptedHint, '');
});

test('pushPreviewView: 加密预览 → 基线不可比提示（P0-②）', () => {
  // 加密时引擎将所有分区标记 changed（无法对比基线）：构造与 previewPush 输出一致的载荷
  const view = pushPreviewView(okPreview({
    encrypted: true,
    sections: [
      { section: 'settings', count: 12, changed: true },
      { section: 'prompts', count: 0, changed: true },
    ],
  }), t);
  assert.ok(view !== null && view.encryptedHint.length > 0, '加密提示非空');
  assert.equal(view.changedCount, 2, '加密时所有分区标记为 changed（无法对比基线）');
});

test('pushPreviewView: 首次推送（远端 0 快照）→ remoteSnapshotCount=0（P0-②）', () => {
  const view = pushPreviewView(okPreview({ remoteSnapshotCount: 0 }), t);
  assert.ok(view !== null);
  assert.equal(view.remoteSnapshotCount, 0);
});

test('pushPreviewView: 失败预览 → error 透传（P0-②）', () => {
  const view = pushPreviewView({ ok: false, sections: [], remoteSnapshotCount: 0, encrypted: false, credentialsIncluded: false, message: 'no portable sections' }, t);
  assert.ok(view !== null && !view.ok);
  assert.equal(view.error, 'no portable sections');
  assert.equal(view.rows.length, 0);
});

test('pushPreviewView: 含凭据推送 → 显式提示「本次含真实凭据值」（issue #38）', () => {
  const withSecrets = pushPreviewView(okPreview({ encrypted: true, credentialsIncluded: true }), t);
  assert.ok(withSecrets !== null && withSecrets.credentialsHint.length > 0, '含凭据时提示非空');
  const withoutSecrets = pushPreviewView(okPreview({ encrypted: true, credentialsIncluded: false }), t);
  assert.ok(withoutSecrets !== null);
  assert.equal(withoutSecrets.credentialsHint, '', '不含凭据时不显示该提示');
});

test('pushPreviewView: 全被冲突扣下 → 不显示「将推送 0 个分区」（issue #146，与 push 同口径）', () => {
  const view = pushPreviewView(okPreview({ sections: [], skipped: 'all-conflicted', message: '没有可推送的分区' }), t);
  assert.ok(view !== null && view.ok, '全扣下不是错误');
  assert.deepEqual(view.rows, []);
  assert.equal(view.headline, zhUiT('sync.pushAllConflicted'), '横幅说的是「没得推」，不是「推送 0 个」');
  assert.equal(view.hint, '没有可推送的分区', '引擎说明照常上屏');
  assert.equal(view.error, null);
});

test('push-preview-all-unlanded: 全被「上一轮没落地」扣下 → 单独一档文案，不冒充成功也不冒充冲突（issue #152）', () => {
  const message = '没有可推送的分区：settings、prompts 上一轮未完整落地';
  const view = pushPreviewView(okPreview({ sections: [], skipped: 'all-unlanded', message }), t);
  assert.ok(view !== null && view.ok, '扣下不是错误');
  assert.deepEqual(view.rows, []);
  assert.equal(view.headline, zhUiT('sync.pushAllUnlanded'), '横幅说清「本轮一个分区都没推」且成因是上一轮没落地');
  assert.notEqual(view.headline, zhUiT('sync.pushAllConflicted'), '不得复用冲突文案（那会让用户去裁决根本不存在的冲突）');
  assert.equal(view.hint, message, '引擎说明（含被扣下的分区名）照常上屏');
  assert.equal(view.error, null);
  assert.equal(view.heldReason, 'unlanded', '卡片据此不显示「首次基线」（引擎早退，根本没列远端）');
  // force 不解除：unlanded 是「本机状态已知不完整」，不是冲突裁决范围（push-skip 不变量 3）
  assert.equal(pushPreviewBlocked({ skipped: 'all-unlanded' }, true), true, '即便勾了强制，这一档仍然禁止推送');
  assert.equal(pushPreviewBlocked({ skipped: 'all-unlanded' }, false), true);
  // 冲突档仍只在未勾强制时禁止
  assert.equal(pushPreviewBlocked({ skipped: 'all-conflicted' }, false), true);
  assert.equal(pushPreviewBlocked({ skipped: 'all-conflicted' }, true), false, '冲突档可被 force 覆盖');
});

test('pushPreviewView: null 预览 → null（无弹窗内容）', () => {
  assert.equal(pushPreviewView(null, t), null);
});

test('pushPreviewView: 引擎告警（分区导出失败已跳过 / 本地源插件未打包 ⇒ 不做「无变化」断言）如实上屏（issue #91）', () => {
  const withHint = pushPreviewView(okPreview({ message: 'plugins 与基线不可比' }), t);
  assert.ok(withHint !== null && withHint.ok);
  assert.equal(withHint.hint, 'plugins 与基线不可比');

  const noHint = pushPreviewView(okPreview(), t);
  assert.ok(noHint !== null);
  assert.equal(noHint.hint, '', '无告警时不占版面');

  const failed = pushPreviewView({ ok: false, sections: [], remoteSnapshotCount: 0, encrypted: false, credentialsIncluded: false, message: 'boom' }, t);
  assert.ok(failed !== null && !failed.ok);
  assert.equal(failed.hint, '', '错误分支只用 error，不重复显示同一句');
});
test('push-done-toast-key: 四档穷尽、表驱动（零推送不得报成「已推送」，未知不往成功兜底）', () => {
  // 审计 AUD-D1-5：以前是 if 链 + `return 'toast.pushDone'`，新增跳因会静默掉进「已推送」
  const cases: { skipped: SyncPushReport['skipped']; expect: ReturnType<typeof pushDoneToastKey> }[] = [
    { skipped: undefined, expect: 'toast.pushDone' }, // 真推了新快照
    { skipped: 'unchanged', expect: 'toast.pushSkipped' },
    { skipped: 'all-conflicted', expect: 'toast.pushAllConflicted' },
    { skipped: 'all-unlanded', expect: 'toast.pushAllUnlanded' },
  ]
  for (const item of cases) {
    assert.equal(pushDoneToastKey(item.skipped), item.expect, '跳因 ' + String(item.skipped) + ' 必须各自一档')
  }
  const keys = new Set(cases.map((c) => c.expect))
  assert.equal(keys.size, cases.length, '四档文案键互不重复（两档零推送不得共用一个说法）')
})
