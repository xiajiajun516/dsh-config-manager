/**
 * T8 / A16-④：推送预览的**体积**渲染模型单测（node:test，零依赖、无 DOM）。
 *
 * 钉住四件事：
 *  - 口径：分区体积 = 引擎给的白名单载荷字节（`previewPush` 恒给 `sizeBytes`，空载荷 = 0），
 *    客户端只换算成人话、**不按条目数推算**；缺字段（老宿主）就不显示，绝不显示「未知」；
 *  - 0 值：空载荷显示 `0 B`（「确知为空」与「未知」必须分开说）；
 *  - 超阈值只告警不阻断：单分区 > 100 MiB / 合计 > 500 MiB 各出一句，行本身照常渲染；
 *  - 漂移：客户端镜像的两个阈值必须与 adapter 的权威常量逐值相同（客户端不能 value import
 *    带 node fs 的 adapter 模块，所以只能靠这条测试钉住）。
 *
 * 附件口径的专门一格：全库有对象、但只有被会话引用到的那些进载荷（`attachmentWhitelist`），
 * 所以「条目数小、体积不小」和「条目数大、体积很小」都是合法组合 —— 体积只认字节，不认个数。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { zhUiT } from '../../../ui/i18n/i18n.ts';
import { formatBytes } from '../../../ui/shell/report.ts';
import { ATTACHMENT_WARN_TOTAL_BYTES, ATTACHMENT_WARN_UNIT_BYTES } from '../../../adapters/attachments/attachments.ts';
import type { SyncPushPreviewSection } from '../../../sync/sync-engine.ts';
import type { SyncPushPreviewView } from '../api/sync-api.ts';
import { PUSH_PREVIEW_WARN_TOTAL_BYTES, PUSH_PREVIEW_WARN_UNIT_BYTES, pushPreviewView } from '../store/sync-view.ts';

const t = zhUiT;

const MiB = 1024 * 1024;

/** 最小可用预览（`ok` + 两个分区），与 `previewPush` 的线上形状一致。 */
function previewOf(sections: SyncPushPreviewSection[], extra: Partial<SyncPushPreviewView> = {}): SyncPushPreviewView {
  return {
    ok: true,
    sections,
    remoteSnapshotCount: 2,
    encrypted: false,
    credentialsIncluded: false,
    ...extra,
  };
}

/** 跑一次渲染模型；`ok` 预览必须产出模型（返回 null 就是渲染层崩了，直接让断言红）。 */
function modelOf(sections: SyncPushPreviewSection[], extra: Partial<SyncPushPreviewView> = {}) {
  const model = pushPreviewView(previewOf(sections, extra), t);
  assert.ok(model !== null, 'ok 预览必须产出渲染模型');
  return model;
}

test('体积口径：字节 → 人话，空载荷照实说 0 B（不是「未知」）', () => {
  const model = modelOf([
    { section: 'attachments', count: 0, changed: false, sizeBytes: 0 },
    { section: 'settings', count: 4, changed: true, sizeBytes: 2048 },
  ]);
  assert.equal(model.rows[0]?.section, 'attachments');
  assert.equal(model.rows[0]?.sizeBytes, 0, '0 是真实值，不能被当成「没给」');
  assert.equal(model.rows[0]?.sizeText, '0 B', '确知为空就说 0 B');
  assert.equal(model.rows[1]?.sizeText, '2.0 KB');
  // 整个模型里不得出现「未知」式措辞（缺字段的语义是「这条不显示体积」，不是「体积未知」）
  const serialized = JSON.stringify(model);
  assert.ok(!serialized.includes('未知') && !serialized.includes('unknown'), '体积缺字段不许落到「未知」措辞');
});

test('换算四档与 ui/report.ts 的 formatBytes 同口径（B / KB / MB / GiB）', () => {
  const cases: Array<[number, string]> = [
    [0, '0 B'],
    [512, '512 B'],
    [2048, '2.0 KB'],
    [1536 * 1024, '1.5 MB'],
    [2 * 1024 ** 3, '2.00 GiB'],
  ];
  for (const [bytes, text] of cases) {
    const model = modelOf([{ section: 'settings', count: 1, changed: true, sizeBytes: bytes }]);
    assert.equal(model.rows[0]?.sizeText, text, `${bytes} 字节`);
    assert.equal(model.rows[0]?.sizeText, formatBytes(bytes), '必须与共享的 formatBytes 同口径');
  }
});

test('缺 sizeBytes（老宿主）⇒ 不显示体积、不冒充 0，也不产生合计告警', () => {
  const model = modelOf([
    { section: 'settings', count: 3, changed: true },
    { section: 'prompts', count: 1, changed: false },
  ]);
  assert.equal(model.rows[0]?.sizeBytes, null, '缺字段要能与「0 字节」区分开');
  assert.equal(model.rows[0]?.sizeText, '', '缺字段 ⇒ 空串（组件据此不渲染这一段）');
  assert.deepEqual(model.sizeWarn, [], '字节不全时不许拿残值冒充合计');
});

test('超阈值只告警不阻断：单分区 101 MiB 出一句，行照常渲染', () => {
  const model = modelOf([
    { section: 'attachments', count: 1, changed: true, sizeBytes: 101 * MiB },
    { section: 'settings', count: 2, changed: true, sizeBytes: 1024 },
  ]);
  assert.equal(model.rows.length, 2, '告警不得藏行，分区列表照旧');
  assert.equal(model.rows[0]?.sizeText, '101.0 MB');
  assert.equal(model.sizeWarn.length, 1, '只有超阈值的那一个分区');
  const warn = model.sizeWarn[0] ?? '';
  assert.ok(warn.includes('101.0 MB'), `告警要说清实际体积：${warn}`);
  assert.ok(warn.includes('100.0 MB'), `告警要说清阈值：${warn}`);
  assert.ok(warn.includes('attachments'), `告警要点名分区：${warn}`);
});

test('合计超阈值：六个分区各 100 MiB ⇒ 合计一句，且不承诺精确包体积（预览未打包）', () => {
  const rows: SyncPushPreviewSection[] = [
    { section: 'settings', count: 1, changed: true, sizeBytes: 100 * MiB },
    { section: 'ui', count: 1, changed: true, sizeBytes: 100 * MiB },
    { section: 'providers', count: 1, changed: true, sizeBytes: 100 * MiB },
    { section: 'plugins', count: 1, changed: true, sizeBytes: 100 * MiB },
    { section: 'mcp', count: 1, changed: true, sizeBytes: 100 * MiB },
    { section: 'prompts', count: 1, changed: true, sizeBytes: 100 * MiB },
  ];
  const model = modelOf(rows);
  assert.equal(model.sizeWarn.length, 1, '每个分区都不超单分区阈值，只有合计那一句');
  const warn = model.sizeWarn[0] ?? '';
  assert.ok(warn.includes('600.0 MB'), `合计要报总数：${warn}`);
  assert.ok(warn.includes('500.0 MB'), `合计要报阈值：${warn}`);
  // issue #91 的已知取舍：非文件类分区不走打包预览，体积会偏小 ⇒ 文案必须说「预览未打包」，
  // 不许写成「这就是推送包体积」。
  assert.ok(warn.includes('预览未打包'), `文案必须交代预览未打包的取舍：${warn}`);
});

test('孤儿不计入：体积只认白名单载荷字节，不按条目数推算（全库 3 个对象 ≠ 3 倍体积）', () => {
  // 全库有 3 个对象，但只有 1 个被会话引用 ⇒ 引擎上报的白名单载荷只有那 60 MiB。
  // 若客户端按「条目数 × 单对象」推算，会得到 180 MiB 并误报超阈值。
  const withOrphans = modelOf([{ section: 'attachments', count: 3, changed: true, sizeBytes: 60 * MiB }]);
  assert.equal(withOrphans.rows[0]?.count, 3);
  assert.equal(withOrphans.rows[0]?.sizeText, '60.0 MB', '体积来自载荷字节，不来自条目数');
  assert.deepEqual(withOrphans.sizeWarn, [], '孤儿对象不得把体积顶过阈值');

  // 同一份白名单载荷、条目数不同 ⇒ 体积文本完全一致（体积与条目数解耦）
  const oneObject = modelOf([{ section: 'attachments', count: 1, changed: true, sizeBytes: 60 * MiB }]);
  assert.equal(oneObject.rows[0]?.sizeText, withOrphans.rows[0]?.sizeText);
  assert.notEqual(withOrphans.rows[0]?.sizeText, formatBytes(3 * 60 * MiB), '反证：不是 3 × 60 MiB');
});

test('三个早退分支都带空 sizeWarn（组件无条件 .map，缺字段会直接崩）', () => {
  const conflict = pushPreviewView(previewOf([], { skipped: 'all-conflicted' }), t);
  assert.ok(conflict !== null);
  assert.deepEqual(conflict.sizeWarn, []);
  const unlanded = pushPreviewView(previewOf([], { skipped: 'all-unlanded' }), t);
  assert.ok(unlanded !== null);
  assert.deepEqual(unlanded.sizeWarn, []);
  const failed = pushPreviewView(previewOf([], { ok: false, message: 'boom' }), t);
  assert.ok(failed !== null);
  assert.deepEqual(failed.sizeWarn, []);
});

test('阈值漂移守卫：客户端镜像值与 adapter 权威常量逐值相同', () => {
  assert.equal(PUSH_PREVIEW_WARN_UNIT_BYTES, ATTACHMENT_WARN_UNIT_BYTES);
  assert.equal(PUSH_PREVIEW_WARN_TOTAL_BYTES, ATTACHMENT_WARN_TOTAL_BYTES);
  assert.equal(PUSH_PREVIEW_WARN_UNIT_BYTES, 100 * MiB);
  assert.equal(PUSH_PREVIEW_WARN_TOTAL_BYTES, 500 * MiB);
});
