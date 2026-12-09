/**
 * P3 计划期标记的守卫：比对结论只改展示字段，不能把「已被阻断的项」降级。
 *
 * 背景（审查第 4 条）：这里曾经无条件写 severity='warning'，而 SEC-05 在 analyzeBundle
 * 期已把表外条目设成 kind='Error' + severity='error'——那正是「为什么不导」的红色原因，
 * 被降成普通警告后用户会以为只是提醒。
 *
 * D6 补充：会话日志在导出侧被重打包（首帧逐字节原样、其余帧合并）后，包内字节与本机不同但事件
 * 逐条一致 —— 文件哈希判等必然判冲突。这一组用例钉住「只有 identical + sessions + 无单边领先的
 * Conflict 才改判 Skip」，其它一切照旧。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { markSessionVerdicts } from './session-verdict-plan.ts';
import { zhMsg } from './messages.ts';
import { planItemWritesTarget } from './backup.ts';
import { sessionFormatBlocksPlan, sessionFormatFactsFromPlan } from '../ui/session/session-format-disposition.ts';
import type { PlanItem, SessionCompareRow } from './types.ts';

function planItem(patch: Partial<PlanItem> & { id: string }): PlanItem {
  return {
    kind: 'Create',
    adapter: 'sessions',
    description: 'desc',
    severity: 'info',
    ...patch,
  } as PlanItem;
}

const ROW: SessionCompareRow = {
  unitId: 'proj-1/sess-1',
  verdict: 'localAhead',
  packEvents: 4,
  localEvents: 7,
  localAheadBy: 3,
};

/** 「包内日志被重打包过」在计划期的样子：冲突项 + 事件逐条一致 + 两侧都没有单边领先。 */
const IDENTICAL: SessionCompareRow = { unitId: 'proj-1/sess-1', verdict: 'identical', packEvents: 9, localEvents: 9 };

test('P3-P1 已被阻断的项（kind=Error / severity=error）不得被降级', () => {
  const item = planItem({ id: 'sessions:proj-1/sess-1', kind: 'Error', severity: 'error' });
  markSessionVerdicts([item], [ROW], zhMsg);
  assert.equal(item.severity, 'error', '「为什么不导」的红标必须留着');
  assert.equal(item.kind, 'Error');
  assert.equal(item.sessionVerdict?.verdict, 'localAhead', '结论本身仍要标出来');
});

test('P3-P2 普通项遇到 localAhead / diverged ⇒ 升为 warning 并带覆盖条数', () => {
  const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1' });
  markSessionVerdicts([item], [ROW], zhMsg);
  assert.equal(item.severity, 'warning');
  assert.deepEqual(item.sessionVerdict, {
    verdict: 'localAhead', packEvents: 4, localEvents: 7, localAheadBy: 3,
  });
});

test('P3-P3 一致 / 包内更新的项不改 severity，只带结论', () => {
  const item = planItem({ id: 'sessions:proj-1/sess-1', severity: 'info' });
  markSessionVerdicts([item], [{ ...ROW, verdict: 'identical', localAheadBy: undefined }], zhMsg);
  assert.equal(item.severity, 'info');
  assert.equal(item.sessionVerdict?.verdict, 'identical');
});

test('P3-P4 没有对应结论的项原样不动；结论为空时整轮 no-op', () => {
  const other = planItem({ id: 'sessions:proj-1/sess-9' });
  markSessionVerdicts([other], [ROW], zhMsg);
  assert.equal(other.sessionVerdict, undefined);
  assert.equal(other.severity, 'info');

  const untouched = planItem({ id: 'sessions:proj-1/sess-1' });
  assert.equal(markSessionVerdicts([untouched], [], zhMsg), 0);
  assert.equal(untouched.sessionVerdict, undefined);
});

test('P3-P5 键空间两侧都认：包内单元 id 与计划项 unitId 前缀不一致也能对上', () => {
  const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'sessions:proj-1/sess-1' });
  markSessionVerdicts([item], [ROW], zhMsg);
  assert.equal(item.sessionVerdict?.verdict, 'localAhead');
});

test('P3-D6-1 identical + sessions + 无单边领先的 Conflict ⇒ 改判 Skip（返回 1）', () => {
  const item = planItem({
    id: 'sessions:proj-1/sess-1',
    unitId: 'proj-1/sess-1',
    kind: 'Conflict',
    severity: 'warning',
    target: { adapter: 'sessions', ref: 'proj-1/sess-1/session.v4.jsonl.zstd' },
    conflict: { itemId: 'sessions:proj-1/sess-1', resolution: 'review' },
  } as Partial<PlanItem> & { id: string });
  const converted = markSessionVerdicts([item], [IDENTICAL], zhMsg);
  assert.equal(converted, 1);
  assert.equal(item.kind, 'Skip');
  assert.equal(item.target, undefined, 'Skip 项不得再带快照目标');
  assert.equal(item.severity, 'info');
  assert.equal(item.description, zhMsg('import.sessionIdentical'));
  assert.equal(/\{\w+\}/.test(item.description), false, '文案不得残留占位符');
  assert.equal(item.sessionVerdict?.verdict, 'identical', '比对结论仍要留着给界面展示');
  // `applyItem` 只判 `item.target?.ref`、**不看 kind**（file-collection.ts:414-431）：
  // 只改 kind 不清 target，Skip 项照样会被写盘 —— 这条断言是 D6 的半个实现。
  assert.equal(planItemWritesTarget(item), false, 'Skip 项不得被判成「会写目标」');
});

test('P3-D6-2 只动 Conflict：Create / Update / Skip / Warning 一律不改判', () => {
  for (const kind of ['Create', 'Update', 'Skip', 'Warning'] as const) {
    const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1', kind, description: 'keep' });
    assert.equal(markSessionVerdicts([item], [IDENTICAL], zhMsg), 0, `${kind} 不该被改判`);
    assert.equal(item.kind, kind);
    assert.equal(item.description, 'keep');
  }
});

test('P3-D6-2b Error / Skip 项连 target 与 severity 都不得被碰（逐字段不变）', () => {
  for (const kind of ['Error', 'Skip'] as const) {
    const target = { adapter: 'sessions' as const, ref: 'proj-1/sess-1/session.v4.jsonl.zstd' };
    const item = planItem({
      id: 'sessions:proj-1/sess-1',
      unitId: 'proj-1/sess-1',
      kind,
      severity: 'error',
      description: 'reserved-internal-namespace',
      target,
    } as Partial<PlanItem> & { id: string });
    assert.equal(markSessionVerdicts([item], [IDENTICAL], zhMsg), 0);
    assert.equal(item.kind, kind, `${kind} 的 kind 不得被改`);
    assert.equal(item.severity, 'error', `${kind} 的 severity 不得被降`);
    assert.equal(item.description, 'reserved-internal-namespace', `${kind} 的说明不得被覆盖`);
    assert.deepEqual(item.target, target, `${kind} 的快照目标不得被清`);
  }
});

test('P3-D6-3 只动 sessions 分区：其它分区（skills / attachments）的 Conflict 保持冲突', () => {
  const skills = planItem({ id: 'skills:bar/SKILL.md', unitId: 'proj-1/sess-1', kind: 'Conflict', adapter: 'skills' });
  assert.equal(markSessionVerdicts([skills], [IDENTICAL], zhMsg), 0);
  assert.equal(skills.kind, 'Conflict');

  // unitId 能对上、分区却不是 sessions ⇒ 仍不许改判（判定的是分区，不是「能不能查到结论」）
  const attachments = planItem({ id: 'attachments:proj-1/sess-1/blob', unitId: 'proj-1/sess-1', kind: 'Conflict', adapter: 'attachments' });
  assert.equal(markSessionVerdicts([attachments], [IDENTICAL], zhMsg), 0);
  assert.equal(attachments.kind, 'Conflict');
  assert.equal(attachments.sessionVerdict?.verdict, 'identical', '结论仍要标出来，只是不改 kind');
});

test('P3-D6-4 任一侧有单边领先的事件条数 ⇒ 内容确实不同，保持 Conflict', () => {
  for (const row of [{ ...IDENTICAL, localAheadBy: 1 }, { ...IDENTICAL, packAheadBy: 2 }]) {
    const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1', kind: 'Conflict' });
    assert.equal(markSessionVerdicts([item], [row], zhMsg), 0);
    assert.equal(item.kind, 'Conflict');
  }
});

test('P3-D6-5 改判同时清掉 formatUnsupported（不再谎称读不了）', () => {
  const item = planItem({
    id: 'sessions:proj-1/sess-1',
    unitId: 'proj-1/sess-1',
    kind: 'Conflict',
    formatUnsupported: { version: 5, target: 4 },
  } as Partial<PlanItem> & { id: string });
  assert.equal(markSessionVerdicts([item], [IDENTICAL], zhMsg), 1);
  assert.equal(item.formatUnsupported, undefined);
  // 清标记必须真的让「格式不支持」这条处置失效：计划期事实为空、abort 不再阻断。
  assert.equal(sessionFormatFactsFromPlan([item]), null, '改判后不得再声称读不了该会话');
  assert.equal(sessionFormatBlocksPlan(sessionFormatFactsFromPlan([item]), 'abort'), false, 'abort 不得因它 409');
});

test('P3-D6-6 幂等：改判过的项再跑一次不再计数（kind 已不是 Conflict）', () => {
  const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1', kind: 'Conflict' });
  assert.equal(markSessionVerdicts([item], [IDENTICAL], zhMsg), 1);
  assert.equal(markSessionVerdicts([item], [IDENTICAL], zhMsg), 0);
  assert.equal(item.kind, 'Skip');
});

test('P3-D6-7 顺序无关：计划项与结论的排列顺序不影响改判结果', () => {
  const items = [
    planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1', kind: 'Conflict' }),
    planItem({ id: 'sessions:proj-1/sess-2', unitId: 'proj-1/sess-2', kind: 'Conflict' }),
    planItem({ id: 'sessions:proj-1/sess-3', unitId: 'proj-1/sess-3', kind: 'Conflict' }),
  ];
  const rows = [
    IDENTICAL,
    { unitId: 'proj-1/sess-2', verdict: 'localAhead', packEvents: 1, localEvents: 2, localAheadBy: 1 },
    { unitId: 'proj-1/sess-3', verdict: 'identical', packEvents: 3, localEvents: 3 },
  ] as SessionCompareRow[];
  const converted = markSessionVerdicts(items, [...rows].reverse(), zhMsg);
  assert.equal(converted, 2);
  assert.deepEqual(items.map((item) => item.kind), ['Skip', 'Conflict', 'Skip']);
});

test('P3-D6-8 identical 的 Error 项（保留命名空间等）绝不被改判', () => {
  const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1', kind: 'Error', severity: 'error', description: 'reserved' });
  assert.equal(markSessionVerdicts([item], [IDENTICAL], zhMsg), 0);
  assert.equal(item.kind, 'Error');
  assert.equal(item.description, 'reserved');
  assert.equal(item.severity, 'error');
});

test('P3-D6-9 带子目录段的 unitId 同样命中（projectKey/会话目录/日志名 的会话项）', () => {
  const row: SessionCompareRow = { unitId: '--D-proj--/session-abc', verdict: 'identical', packEvents: 2, localEvents: 2 };
  const item = planItem({
    id: 'sessions:--D-proj--/session-abc/session.v4.jsonl.zstd',
    unitId: 'sessions:--D-proj--/session-abc',
    kind: 'Conflict',
  });
  assert.equal(markSessionVerdicts([item], [row], zhMsg), 1);
  assert.equal(item.kind, 'Skip');
});

test('P3-D6-10 两侧总条数不等但都没单边领先 ⇒ 仍改判（D6 取代 A2④b 的旧措辞：rt13-1）', () => {
  // 审查第 13 轮 rt13-1：拿 `packEvents === localEvents` 当守卫会被「日志 A 本机多 2 条、
  // 日志 B 包内多 2 条」正负抵消骗过（两处真差异被静音），所以 D6 明确改用
  // `packAheadBy`/`localAheadBy` 判零 —— 它们只在 >0 时写入，天然等价「每份日志都不多出条数」，
  // 并刻意容忍 bookkeeping 行（如 session/title）造成的总数差异。
  const item = planItem({ id: 'sessions:proj-1/sess-1', unitId: 'proj-1/sess-1', kind: 'Conflict' });
  const row: SessionCompareRow = { unitId: 'proj-1/sess-1', verdict: 'identical', packEvents: 5, localEvents: 7 };
  assert.equal(markSessionVerdicts([item], [row], zhMsg), 1, '计划 A2④b 的旧要求与 D6 冲突，按 D6 执行');
  assert.equal(item.kind, 'Skip');
});
