/**
 * ADV-15 / ADV-16（计划 §11.3）：push 预览的**沿用远端副本**行与**窄化丢分区**提示。
 *
 * 钉住四件事，一件都不靠「渲染后再看」（本仓没有 DOM 测试环境）：
 *  - 沿用行（引擎 `preserved:true`）**不是本轮导出的字节**：不报体积（`sizeBytes`/`sizeText` 空）、
 *    `changed` 恒 false、不计入「有几个有变化」、不触发体积告警，也不许被压成「无改动」——
 *    它有自己的徽章（`pushRowStatusKey` → `syncflow.pushPreserved`）；
 *  - 窄化提示（引擎 `droppedRemoteSections`）念的是**分区显示名**而不是裸 id，语气是提示不是错误，
 *    空/缺省 = 不占版面；三个早退分支都要给出空串（组件无条件渲染该字段，缺字段会直接崩）；
 *  - 字典两侧齐备（zh 逐字 + en 镜像 + 列表分隔符），`{sections}` 占位符不得缺；
 *  - 组件只渲染字段：`PushPreviewCard.tsx` 里不得出现提示原文，也不得自己写行状态键字面量
 *    （出现就等于组件在自绘口径 —— 同一套路先在合并弹窗组件上用过，那份守卫已随组件于 2026-11-30 删除）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { zhUiT } from '../../../ui/i18n/i18n.ts';
import { formatBytes } from '../../../ui/shell/report.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { SyncPushPreview, SyncPushPreviewSection } from '../../../sync/sync-engine.ts';
import { en as syncEn, zh as syncZh } from '../i18n/sync-locales.ts';
import type { SyncPushPreviewSectionView, SyncPushPreviewView } from '../api/sync-api.ts';
import {
  PUSH_PREVIEW_WARN_TOTAL_BYTES,
  PUSH_PREVIEW_WARN_UNIT_BYTES,
  pushPreviewView,
  pushRowStatusKey,
  type SyncTextFn,
} from '../store/sync-view.ts';

/** 类型层守卫（编译期）：引擎契约必须能原样交给客户端镜像。
 *  任何一侧字段名 / 可选性漂移（比如引擎把 `preserved` 改成必填、或镜像里写错 `droppedRemoteSections`）
 *  都会让 typecheck 红 —— 这比运行时抽样更能证明「逐字一致」。 */
const enginePreviewFitsView = (preview: SyncPushPreview): SyncPushPreviewView => preview;
const engineRowFitsView = (row: SyncPushPreviewSection): SyncPushPreviewSectionView => row;
void enginePreviewFitsView;
void engineRowFitsView;

const HERE = import.meta.dirname;
const t = zhUiT;
const MiB = 1024 * 1024;

/** sync 命名空间的取词器（与运行时同口径：`{param}` 替换、缺参原样保留）。 */
function mkSyncT(dict: Record<string, string>): SyncTextFn {
  return (key, params) => {
    const raw = dict[key] ?? key;
    return params === undefined ? raw : raw.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
  };
}

const zhSyncT = mkSyncT(syncZh);
const enSyncT = mkSyncT(syncEn);

/** 分区显示名（真实实现来自宿主的分区注册表；测试只验「提示念的是显示名」）。 */
const sectionName = (id: SectionId): string =>
  ({ settings: '设置', plugins: '插件', attachments: '附件' } as Record<string, string>)[id] ?? String(id);

/** 同一份显示名在英文界面下的形态（宿主字典随语言变，句子/名字/分隔符必须同语言）。 */
const sectionNameEn = (id: SectionId): string =>
  ({ settings: 'Settings', plugins: 'Plugins', attachments: 'Attachments' } as Record<string, string>)[id] ?? String(id);

/** 最小可用预览（`ok` + 分区），与 `previewPush` 的线上形状一致。 */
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
function modelOf(
  sections: SyncPushPreviewSection[],
  extra: Partial<SyncPushPreviewView> = {},
  options: { sectionName?: (id: SectionId) => string; syncText?: SyncTextFn } = {},
) {
  const model = pushPreviewView(previewOf(sections, extra), t, options);
  assert.ok(model !== null, 'ok 预览必须产出渲染模型');
  return model;
}

test('沿用行：不报体积、不算本轮改动、不进「有变化」计数（ADV-15）', () => {
  const model = modelOf([
    // 引擎对沿用行给的就是这个形状：count/sizeBytes 都是占位 0，changed 恒 false + preserved:true
    { section: 'settings', count: 0, changed: false, sizeBytes: 0, preserved: true },
    { section: 'attachments', count: 2, changed: true, sizeBytes: 2048 },
  ]);

  assert.deepEqual(model.rows[0], {
    section: 'settings',
    count: 0,
    changed: false,
    preserved: true,
    sizeBytes: null,
    sizeText: '',
  }, '沿用行：preserved 出键、体积为空、changed 钉死 false');
  assert.equal(model.rows[0]?.sizeText, '', '沿用行不显示体积（0 是引擎占位，不是「空载荷」）');
  assert.equal(model.changedCount, 1, '只有真正有变化的那一行计数');
  assert.equal(
    model.headline,
    t('sync.pushPreviewHeadline', { total: '2', changed: '1' }),
    '沿用行算「在快照里」，但不算「有变化」',
  );
  // 普通行不带 preserved 键：既有「行对象精确相等」的断言（sync-push-preview.test.ts:32）才不会被无谓打破
  assert.equal('preserved' in (model.rows[1] ?? {}), false, '普通行不得凭空长出 preserved:false');
});

test('沿用行不是「无改动」：徽章走独立键，且优先于 changed', () => {
  assert.equal(pushRowStatusKey({ changed: false, preserved: true }), 'syncflow.pushPreserved');
  assert.equal(pushRowStatusKey({ changed: true, preserved: true }), 'syncflow.pushPreserved', '沿用优先：来源比「有没有改」更重要');
  assert.equal(pushRowStatusKey({ changed: true }), 'syncflow.pushChanged');
  assert.equal(pushRowStatusKey({ changed: false }), 'syncflow.pushUnchanged');
  assert.notEqual(
    pushRowStatusKey({ changed: false, preserved: true }),
    pushRowStatusKey({ changed: false }),
    '沿用行不许被压成「无改动」（那就把来源吞掉了）',
  );
});

test('体积告警口径：沿用行按「本轮没入包」算，既不自己告警也不吞掉合计', () => {
  // 单分区阈值：沿用行从引擎拿到 0，怎么都到不了阈值；就算宿主换了口径给个大数也不许报
  const preservedHuge = modelOf([{ section: 'settings', count: 0, changed: false, sizeBytes: 900 * MiB, preserved: true }]);
  assert.deepEqual(preservedHuge.sizeWarn, [], '沿用行不参与单分区体积告警');
  assert.equal(preservedHuge.rows[0]?.sizeText, '', '也不许借机显示体积');

  // 合计阈值：6 × 90 MiB = 540 MiB（每行都低于单分区阈值）⇒ 合计必须报；沿用行按 0 计但不破坏判定前提
  const six = (['settings', 'ui', 'providers', 'plugins', 'mcp', 'prompts'] as SectionId[]);
  const narrowed = modelOf([
    { section: 'skills', count: 0, changed: false, sizeBytes: 0, preserved: true },
    ...six.map((id): SyncPushPreviewSection => ({ section: id, count: 1, changed: true, sizeBytes: 90 * MiB })),
  ]);
  assert.deepEqual(narrowed.sizeWarn, [
    t('sync.pushPreviewSizeTotal', {
      total: formatBytes(540 * MiB),
      limit: formatBytes(PUSH_PREVIEW_WARN_TOTAL_BYTES),
    }),
  ], '一个沿用行不得把合计告警压掉（它按 0 计，不参与「都报了字节」的前提）');
  assert.ok(540 * MiB > PUSH_PREVIEW_WARN_TOTAL_BYTES && 90 * MiB < PUSH_PREVIEW_WARN_UNIT_BYTES);
});

test('窄化提示：念分区显示名（不是裸 id），并说清「历史快照仍在」（ADV-16）', () => {
  const dropped: SectionId[] = ['settings', 'plugins'];
  const zhModel = modelOf([], { droppedRemoteSections: dropped }, { sectionName, syncText: zhSyncT });
  assert.equal(
    zhModel.remoteDropHint,
    zhSyncT('syncflow.pushDroppedRemote', { sections: '设置、插件' }),
    '提示由结构化字段 + 显示名生成（zh 列表用「、」）',
  );
  assert.match(zhModel.remoteDropHint, /设置/);
  assert.match(zhModel.remoteDropHint, /插件/);
  assert.match(zhModel.remoteDropHint, /历史快照仍然保留/, '必须说清「只是最新快照没有它，历史快照还在」');
  assert.doesNotMatch(zhModel.remoteDropHint, /失败|错误/, '语气是提示，不是错误');

  // en：同一份结构化数据 + en 字典 + en 列表分隔符（显示名的语言由宿主字典决定，这里跟着界面走）
  const enModel = modelOf([], { droppedRemoteSections: dropped }, { sectionName: sectionNameEn, syncText: enSyncT });
  assert.equal(enModel.remoteDropHint, enSyncT('syncflow.pushDroppedRemote', { sections: 'Settings, Plugins' }));
  assert.doesNotMatch(enModel.remoteDropHint, /[\u4e00-\u9fff]/, '英文界面不得露出中文（句子、名字、分隔符同一语言）');
  assert.match(enModel.remoteDropHint, /Historical snapshots still keep them/);
});

test('窄化提示缺省不注入：回落裸 id + 当前语言的 sync 字典（组件没接线也不崩、不吞事实）', () => {
  const bare = modelOf([], { droppedRemoteSections: ['settings'] });
  assert.match(bare.remoteDropHint, /settings/, '显示名缺失就回落裸 id，绝不让整条提示消失');
  assert.notEqual(bare.remoteDropHint, '');
});

test('空/缺省 droppedRemoteSections ⇒ 提示恒空（不占版面）', () => {
  assert.equal(modelOf([]).remoteDropHint, '', '缺字段 = 没有这件事');
  assert.equal(modelOf([], { droppedRemoteSections: [] }).remoteDropHint, '', '空数组 = 同一件事');
});

test('三个早退分支都带空 remoteDropHint（组件无条件渲染字段，缺字段会直接崩）', () => {
  const conflict = pushPreviewView(previewOf([], { skipped: 'all-conflicted' }), t);
  assert.ok(conflict !== null);
  assert.equal(conflict.remoteDropHint, '');
  const unlanded = pushPreviewView(previewOf([], { skipped: 'all-unlanded' }), t);
  assert.ok(unlanded !== null);
  assert.equal(unlanded.remoteDropHint, '');
  const failed = pushPreviewView(previewOf([], { ok: false, message: 'boom' }), t);
  assert.ok(failed !== null);
  assert.equal(failed.remoteDropHint, '');
});

test('字典两侧齐备：zh 逐字、en 镜像、占位符与列表分隔符都在', () => {
  for (const key of ['syncflow.pushPreserved', 'syncflow.pushDroppedRemote', 'syncflow.listSeparator'] as const) {
    assert.equal(typeof syncZh[key], 'string', 'zh 缺键：' + key);
    assert.equal(typeof syncEn[key], 'string', 'en 缺键：' + key);
    assert.notEqual(syncZh[key], '', 'zh 空值：' + key);
    assert.notEqual(syncEn[key], '', 'en 空值：' + key);
  }
  assert.equal(syncZh['syncflow.pushPreserved'], '沿用远端', 'zh 行徽章逐字钉住');
  assert.equal(syncZh['syncflow.listSeparator'], '、');
  assert.equal(syncEn['syncflow.listSeparator'], ', ');
  for (const [lang, dict] of [['zh', syncZh], ['en', syncEn]] as const) {
    assert.match(dict['syncflow.pushDroppedRemote'], /\{sections\}/, lang + ' 提示必须留 {sections} 占位符（否则分区名进不去）');
  }
});

test('组件只渲染字段：提示原文与行状态键都不得写进 .tsx', () => {
  const card = readFileSync(join(HERE, '../cards/PushPreviewCard.tsx'), 'utf8').replace(/\r\n/g, '\n');
  // ① 提示与徽章都来自渲染模型
  assert.match(card, /view\.remoteDropHint !== ''/, '窄化提示必须按字段是否为空渲染');
  assert.match(card, /<Banner kind="info">\{view\.remoteDropHint\}<\/Banner>/, '语气 = 提示（info），不是错误');
  assert.match(card, /t\(pushRowStatusKey\(row\)\)/, '行徽章只能由 pushRowStatusKey 出');
  // ② 体积（连计数）只能在「非沿用」分支里渲染
  assert.match(card, /row\.preserved !== true/);
  assert.ok(
    card.indexOf('row.preserved !== true') < card.indexOf('row.sizeText'),
    '体积渲染必须在 preserved 判定之后（沿用行不许出体积）',
  );
  // ③ 无内联文案 / 无自绘状态键
  assert.ok(!card.includes(syncZh['syncflow.pushDroppedRemote']), '.tsx 不得内联窄化提示原文');
  assert.ok(
    !card.includes(syncZh['syncflow.pushDroppedRemote'].replace(/\{sections\}.*$/, '')),
    '.tsx 不得内联窄化提示的前半句',
  );
  for (const key of ['syncflow.pushChanged', 'syncflow.pushUnchanged', 'syncflow.pushPreserved']) {
    assert.ok(!card.includes(key), '行状态键字面量不得出现在组件里：' + key);
  }
});
