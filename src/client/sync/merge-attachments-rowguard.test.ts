/**
 * T8 / A16-①②③⑤：伴随分区（内容寻址分区，当前只有 attachments）的**确认面**守卫。
 *
 * 计划 §4 D7 的两条硬要求，一个都不能靠「渲染后再看」来验（本仓没有 DOM 测试环境）：
 *  - **非冲突不单行**：非冲突时它不得出现在可勾行里，信息只挂在 sessions 行的副行/徽章上；
 *    而「挂上去」这件事必须由 `MergeSectionRow.subline` / `.mark` 承载 —— 组件只渲染字段，
 *    两份 .tsx 里**不许**出现 `attachments` 或「附件」字面量（出现就等于组件在自绘口径）。
 *    这一条只能源码级断言（先例：`src/client/chat/rollback-entry-view.test.ts` 对 .tsx 求值）。
 *  - **冲突必须可裁决**：冲突时它必须留一条独立可裁决行（藏进副行等于不让用户裁决），
 *    且提交的 `resolutions` 里得有它。
 *
 * 另钉三态的唯一判定点：`companionConfirm`（write / idle / absent / pending），以及
 * 「摘要数字沿用引擎全量口径、客户端不重算」「隐藏行不影响批量与可应用计数」两条分层约束。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { zhUiT } from '../../ui/i18n.ts';
import { zh as syncZh } from './sync-locales.ts';
import type { SectionId } from '../../schema/types.ts';
import type { MergePreviewResponse, MergePreviewSection, MergeSectionDecision } from './sync-api.ts';
import { pushPreviewView } from './sync-view.ts';
import {
  COMPANION_SECTION_ID,
  applyBulkResolution,
  buildMergeResolutions,
  companionConfirm,
  companionCountsOf,
  mergeDecisionCounts,
  mergePlanSplit,
  mergeSectionRows,
  mergeSummaryItems,
  setSectionAction,
} from './merge-view.ts';
import type { MergeText } from './merge-view.ts';

const HERE = import.meta.dirname;

/** 字典对象 → MergeText（支持 `{n}` / `{m}` / `{d}` / `{size}`；缺键回退键名，与运行时同口径）。 */
function mkT(dict: Record<string, string>): MergeText {
  return (key, params) => {
    const raw = dict[key] ?? key;
    return params === undefined ? raw : raw.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
  };
}

const t = mkT(syncZh);

function section(
  id: SectionId,
  decision: MergeSectionDecision,
  extra: Partial<MergePreviewSection> = {},
): MergePreviewSection {
  return { id, decision, conflictCount: 0, conflicts: [], ...extra };
}

function preview(
  sections: MergePreviewSection[],
  summary: MergePreviewResponse['summary'] = { auto: 0, review: 0, conflicts: 0, skipped: 0 },
): MergePreviewResponse {
  return { ok: true, snapshotId: 'snap-1', hasAncestor: true, sections, summary };
}

/** 源码字面量守卫的判据本体（返回命中的字面量；空数组 = 干净）。 */
function companionLiteralLeaks(source: string): string[] {
  const hits: string[] = [];
  if (/attachments/i.test(source)) hits.push('attachments');
  if (source.includes('附件')) hits.push('附件');
  return hits;
}

/** 读取同目录 .tsx 源码。根 `.gitattributes` 钉死 EOL，但工作副本可能是 CRLF ⇒ 判前统一折 LF。 */
function readUiSource(name: string): string {
  return readFileSync(join(HERE, name), 'utf8').replace(/\r\n/g, '\n');
}

const COMPONENT_FILES = ['MergeModal.tsx', 'MergePreviewView.tsx'] as const;

test('A16-① 源码级守卫：两份 .tsx 不出现 attachments /「附件」字面量（组件只渲染字段）', () => {
  for (const name of COMPONENT_FILES) {
    const source = readUiSource(name);
    assert.deepEqual(
      companionLiteralLeaks(source),
      [],
      `${name} 出现了伴随分区字面量 —— 组件自己判口径就等于第二个事实源，请改用 MergeSectionRow.subline / .mark`,
    );
  }
});

test('A16-① 反向自检：注入字面量后同一判据必须报红（否则守卫只是「这几个字没写」）', () => {
  const base = readUiSource('MergePreviewView.tsx');
  assert.deepEqual(companionLiteralLeaks(base), [], '基线必须干净');
  assert.notDeepEqual(companionLiteralLeaks(`${base}\nconst rows = attachments\n`), [], '英文 id 必须被抓');
  assert.notDeepEqual(companionLiteralLeaks(`${base}\nconst label = '附件'\n`), [], '中文「附件」必须被抓');
});

test('A16-① 字段落点：组件渲染 row.subline / row.mark，MergeModal 传 t 让副行有文案', () => {
  const view = readUiSource('MergePreviewView.tsx');
  assert.match(view, /row\.subline/, '副行必须由组件渲染该字段');
  assert.match(view, /row\.mark/, '徽章必须由组件渲染该字段');
  assert.match(readUiSource('MergeModal.tsx'), /mergeSectionRows\(preview, \{ t \}\)/, '不传 t 就没有副行文案');
});

test('A16-① 非冲突：不出独立可勾行，信息挂 sessions 行副行（两句分开报数）', () => {
  const rows = mergeSectionRows(
    preview([
      section('sessions', 'merge', { autoMerged: 5 }),
      section('attachments', 'useRemote', {
        companionCounts: { selected: 4, union: 2, dropped: 1, sizeBytes: 2048 },
      }),
    ]),
    { t },
  );
  assert.deepEqual(rows.map((row) => row.id), ['sessions'], '非冲突时不得出独立行');
  const sessions = rows[0];
  assert.ok(sessions !== undefined);
  assert.equal(
    sessions.subline,
    '随所选会话写入 4 个：并集带入对端 2 个（不被本机会话引用）：本机剔除 1 个：体积 2.0 KB',
  );
  assert.equal(sessions.mark, undefined, '非冲突不需要徽章');

  // M=0（对端并集没有新对象）⇒ 第二句整句消失，而 N 照报
  const noUnion = mergeSectionRows(
    preview([
      section('sessions', 'merge'),
      section('attachments', 'useRemote', { companionCounts: { selected: 3, union: 0 } }),
    ]),
    { t },
  );
  assert.equal(noUnion[0]?.subline, '随所选会话写入 3 个');

  // 计数缺席（宿主还没回传对象数）⇒ 只说状态，不编数字
  const unknownCounts = mergeSectionRows(
    preview([section('sessions', 'merge'), section('attachments', 'useRemote')]),
    { t },
  );
  assert.equal(unknownCounts[0]?.subline, '随所选会话一起写入');
  assert.doesNotMatch(unknownCounts[0]?.subline ?? '', /\d/, '未知计数不得落成数字');
});

test('A16-② 冲突：留独立可裁决行，sessions 行带标记，提交的 resolutions 含它', () => {
  const conflict = preview(
    [section('sessions', 'merge'), section('attachments', 'conflict', { conflictCount: 2 })],
    { auto: 1, review: 0, conflicts: 1, skipped: 0 },
  );
  const rows = mergeSectionRows(conflict, { t });
  assert.deepEqual(rows.map((row) => row.id), ['sessions', 'attachments'], '冲突必须出独立可裁决行');
  const row = rows[1];
  assert.ok(row !== undefined);
  assert.equal(row.decision, 'conflict');
  assert.equal(row.needsDecision, true, '可点裁决的前提是 needsDecision');
  assert.equal(row.conflictCount, 2);
  // 不把裁决藏进 sessions 副行：副行留空，改用徽章指路
  assert.equal(rows[0]?.subline, undefined);
  assert.equal(rows[0]?.mark, '附件待裁决');

  const resolutions = buildMergeResolutions(setSectionAction({}, COMPANION_SECTION_ID, 'useRemote'));
  assert.deepEqual(resolutions, [{ id: 'attachments', action: 'useRemote' }]);
});

test('A16-③ 三态由同一纯函数判定：write / idle / absent / pending', () => {
  const write = companionConfirm({
    split: {
      sections: ['sessions', 'attachments'],
      autoApply: ['sessions', 'attachments'],
      skipped: [],
      pendingConflicts: [],
    },
    counts: { selected: 0, union: 3 },
    t,
  });
  assert.equal(write.state, 'write');
  assert.equal(write.subline, '随所选会话写入 0 个：并集带入对端 3 个（不被本机会话引用）');
  assert.equal(write.needsDecisionRow, false);
  assert.equal(write.mark, '');
  assert.equal(write.banner, '');

  const idle = companionConfirm({
    split: { sections: ['sessions', 'attachments'], autoApply: ['sessions'], skipped: ['attachments'], pendingConflicts: [] },
    t,
  });
  assert.equal(idle.state, 'idle');
  assert.equal(idle.subline, '本轮无需写入');

  const absent = companionConfirm({
    split: { sections: ['sessions'], autoApply: ['sessions'], skipped: [], pendingConflicts: [] },
    t,
  });
  assert.equal(absent.state, 'absent');
  assert.equal(absent.subline, '本轮未参与');
  assert.equal(absent.needsDecisionRow, false);

  const pending = companionConfirm({
    split: { sections: ['sessions', 'attachments'], autoApply: ['sessions'], skipped: [], pendingConflicts: ['attachments'] },
    t,
  });
  assert.equal(pending.state, 'pending');
  assert.equal(pending.subline, '', '待裁决不许塞进副行');
  assert.equal(pending.needsDecisionRow, true);
  assert.equal(pending.mark, '附件待裁决');
  assert.equal(pending.banner, pending.mark, '摘要区与 sessions 行标记同源');
});

test('A16-③ 夹具三条：两侧同字节 / 本轮无该分区 / 本机 0 条目且远端有对象', () => {
  // ① 两侧同字节 ⇒ 引擎给 skip（无 merged）⇒ 本轮无需写入
  const same = mergeSectionRows(
    preview([section('sessions', 'useRemote'), section('attachments', 'skip')]),
    { t },
  );
  assert.deepEqual(same.map((row) => row.id), ['sessions']);
  assert.equal(same[0]?.subline, '本轮无需写入');

  // ② 本轮计划里根本没有 sessions / 伴随分区 ⇒ 本轮未参与（与 ① 的「参与但不写」必须分开）
  const noSessions = preview([section('prompts', 'merge')]);
  assert.equal(companionConfirm({ split: mergePlanSplit(noSessions), t }).state, 'absent');
  assert.equal(mergeSectionRows(noSessions, { t })[0]?.subline, undefined, '没有 sessions 行就没有副行可挂');

  // ③ 本机白名单 0 条目 + 远端有 3 个对象 ⇒ useRemote 写的就是那 3 个：N=0 / M=3
  const localEmpty = mergeSectionRows(
    preview([
      section('sessions', 'useRemote'),
      section('attachments', 'useRemote', { companionCounts: { selected: 0, union: 3 } }),
    ]),
    { t },
  );
  assert.equal(localEmpty[0]?.subline, '随所选会话写入 0 个：并集带入对端 3 个（不被本机会话引用）');
});

test('A16-⑤ 不放大：merge 写对端 3 个，随后一次 push 的条目数仍是 0（体积 0 B）', () => {
  // merge 侧：本机会话没引用任何对象，写的是对端并集带进来的 3 个
  const mergeRows = mergeSectionRows(
    preview([
      section('sessions', 'useRemote'),
      section('attachments', 'useRemote', { companionCounts: { selected: 0, union: 3 } }),
    ]),
    { t },
  );
  assert.equal(mergeRows.length, 1);
  assert.match(mergeRows[0]?.subline ?? '', /写入 0 个/);
  assert.match(mergeRows[0]?.subline ?? '', /并集带入对端 3 个/);

  // push 侧：那 3 个对象已写进磁盘，但白名单仍为空（没有会话引用它们）⇒ 条目 0、载荷 0 B。
  // 若把「磁盘上有 3 个」当成「要推 3 个」，就会出现每轮同步反复放大。
  const nextPush = pushPreviewView(
    {
      ok: true,
      sections: [
        { section: 'sessions', count: 0, changed: false, sizeBytes: 4096 },
        { section: 'attachments', count: 0, changed: false, sizeBytes: 0 },
      ],
      encrypted: false,
      credentialsIncluded: false,
    },
    zhUiT,
  );
  assert.ok(nextPush !== null);
  const pushed = nextPush.rows.find((row) => row.section === COMPANION_SECTION_ID);
  assert.ok(pushed !== undefined);
  assert.equal(pushed.count, 0, '磁盘上存在不等于本轮要推：白名单为空就是 0');
  assert.equal(pushed.sizeText, '0 B');
});

test('A16-③ 摘要数字沿用引擎全量口径：客户端只读 preview.summary，不按行重算', () => {
  // sections 的分流结果与 summary 故意不一致：界面必须信 summary（引擎全量算过的）
  const items = mergeSummaryItems(
    preview([section('sessions', 'merge'), section('attachments', 'conflict')], {
      auto: 9,
      review: 1,
      conflicts: 7,
      skipped: 3,
    }),
  );
  assert.deepEqual(items.map((item) => item.value), [9, 1, 7, 3]);
  assert.deepEqual(
    items.map((item) => item.labelKey),
    ['merge.summary.auto', 'merge.summary.review', 'merge.summary.conflicts', 'merge.summary.skipped'],
  );
});

test('D7 分层：非冲突伴随分区隐藏后，批量裁决与可应用计数仍覆盖全量', () => {
  const p = preview([section('sessions', 'merge'), section('attachments', 'useRemote')]);
  assert.deepEqual(mergeSectionRows(p).map((row) => row.id), ['sessions'], '渲染行里没有它');
  assert.equal(mergeDecisionCounts(p, {}).applicable, 2, '两个分区本轮都会落盘，可应用数不得少算');
  assert.deepEqual(
    Object.keys(applyBulkResolution(p, {}, 'keepLocal')).sort(),
    ['attachments', 'sessions'],
    '批量「全部采用本机」仍要覆盖它（名不副实就是骗人）',
  );
});

test('companionCountsOf：宿主没回传 / 形状不合法 ⇒ undefined（界面只说状态）', () => {
  assert.equal(companionCountsOf(preview([section('sessions', 'merge')])), undefined);
  assert.equal(
    companionCountsOf(preview([section('attachments', 'useRemote', { companionCounts: { selected: -1, union: 3 } })])),
    undefined,
    '负数非法',
  );
  assert.deepEqual(
    companionCountsOf(preview([section('attachments', 'useRemote', { companionCounts: { selected: 0, union: 3 } })])),
    { selected: 0, union: 3 },
  );
});

test('兜底：计划里没有 sessions 行可挂时，非冲突也留独立行，且文案挂在它自己那行', () => {
  // 异本快照里只有伴随分区（或对照组被剔除）：挂不上又不出行 ⇒ 用户既看不到「本轮写几个」，
  // 还会看到列表空态却仍能点「执行合并」。
  const rows = mergeSectionRows(
    preview([section('attachments', 'useRemote', { companionCounts: { selected: 2, union: 0 } })]),
    { t },
  );
  assert.deepEqual(rows.map((row) => row.id), ['attachments'], '没有 sessions 行时必须留一条可见行');
  assert.equal(rows[0]?.subline, '随所选会话写入 2 个', '文案挂到它自己那行，不能丢');
});
