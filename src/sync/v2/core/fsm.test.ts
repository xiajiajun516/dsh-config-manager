/**
 * 状态机判定的单测（WS-A / R-10 前置；计划 §6.3）。
 *
 * 穷举那一组**不复制表**：期望值由「计划正文的规则」独立推导（终态只回 detecting/recovering、
 * 主链只进下一态、14 个进行中态各有 5 个控制出口……），再与冻结表逐对比对。这样一旦表被误改，
 * 400 组里会立刻报出具体是哪一对。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { LEGAL_TRANSITIONS, SYNC_PHASES } from '../contracts.ts';
import type { SyncPhase, SyncTask } from '../contracts.ts';
import {
  COMMIT_PHASES,
  IllegalPhaseTransitionError,
  ResumeNotApplicableError,
  TERMINAL_PHASES,
  applyPhasePlan,
  assertTransition,
  canCancelFromRecovering,
  canTransition,
  isTerminalPhase,
  planResume,
  planTransition,
  resolveResumeTarget,
  startsNewRun,
} from './fsm.ts';
import type { ResumePlan, RunAnchors } from './fsm.ts';

const CHAIN: readonly SyncPhase[] = [
  'detecting',
  'scanning',
  'comparing',
  'planning',
  'validating',
  'snapshotting',
  'merging',
  'uploading',
  'downloading',
  'verifying',
  'committing',
];
const CHAIN_SET: ReadonlySet<string> = new Set<string>(CHAIN);
const TERMINAL_SET: ReadonlySet<string> = new Set<string>([
  'completed',
  'partially_completed',
  'conflict',
  'cancelled',
]);

/** 主链「下一态」：merging 之后分叉到上传/下载，committing 落到两个成功终态。 */
const NEXT: Readonly<Record<string, readonly SyncPhase[]>> = {
  detecting: ['scanning'],
  scanning: ['comparing'],
  comparing: ['planning'],
  planning: ['validating'],
  validating: ['snapshotting'],
  snapshotting: ['merging'],
  merging: ['uploading', 'downloading'],
  uploading: ['verifying'],
  downloading: ['verifying'],
  verifying: ['committing'],
  committing: ['completed', 'partially_completed'],
};

/** 每个进行中态共有的 5 个控制出口。 */
const CONTROL_OUT: readonly SyncPhase[] = ['failed', 'cancelled', 'paused', 'retrying', 'conflict'];

/** 由计划正文规则独立推导的期望值（刻意不读 LEGAL_TRANSITIONS）。 */
function expectedTransition(from: SyncPhase, to: SyncPhase): boolean {
  if (from === to) return false; // 表内无自环
  if (TERMINAL_SET.has(from)) return to === 'detecting' || to === 'recovering';
  if (CHAIN_SET.has(from)) return CONTROL_OUT.includes(to) || (NEXT[from] ?? []).includes(to);
  switch (from) {
    case 'idle':
      return to === 'detecting';
    case 'failed':
      return to === 'recovering';
    case 'retrying':
      return CHAIN_SET.has(to) || (CONTROL_OUT.includes(to) && to !== 'retrying');
    case 'paused':
      return CHAIN_SET.has(to) || (CONTROL_OUT.includes(to) && to !== 'paused');
    case 'recovering':
      return to === 'idle' || CHAIN_SET.has(to) || CONTROL_OUT.includes(to);
    default:
      return false;
  }
}

const ANCHOR_ISO = '2026-12-02T10:00:00.000Z';

test('canTransition：20×20 穷举 400 组与规则表逐对一致', () => {
  assert.equal(SYNC_PHASES.length, 20);
  const mismatches: string[] = [];
  let checked = 0;
  for (const from of SYNC_PHASES) {
    for (const to of SYNC_PHASES) {
      checked += 1;
      const actual = canTransition(from, to);
      const expected = expectedTransition(from, to);
      if (actual !== expected) mismatches.push(`${from} -> ${to}：期望 ${expected}，实际 ${actual}`);
    }
  }
  assert.equal(checked, 400);
  assert.deepEqual(mismatches, []);
});

test('无自环：20 个阶段同态一律不可转移', () => {
  for (const phase of SYNC_PHASES) {
    assert.equal(canTransition(phase, phase), false, `${phase} 出现了自环`);
  }
});

test('终态只出到 detecting / recovering，且不得被当成进行中态', () => {
  assert.deepEqual([...TERMINAL_PHASES].sort(), ['cancelled', 'completed', 'conflict', 'partially_completed']);
  for (const phase of TERMINAL_PHASES) {
    assert.deepEqual([...LEGAL_TRANSITIONS[phase]].sort(), ['detecting', 'recovering']);
    assert.equal(isTerminalPhase(phase), true);
    assert.equal(isTerminalPhase('committing'), false);
  }
});

test('assertTransition：非法即抛，同态赋值幂等放行', () => {
  assert.doesNotThrow(() => assertTransition('scanning', 'scanning'));
  assert.doesNotThrow(() => assertTransition('idle', 'detecting'));
  assert.throws(
    () => assertTransition('idle', 'scanning'),
    (err: unknown) =>
      err instanceof IllegalPhaseTransitionError &&
      err.code === 'illegal-phase-transition' &&
      err.from === 'idle' &&
      err.to === 'scanning',
  );
  assert.throws(() => assertTransition('completed', 'committing'), IllegalPhaseTransitionError);
});

test('terminal-to-detecting-starts-new-run', () => {
  const plan = planTransition('partially_completed', 'detecting');
  assert.equal(plan.phase, 'detecting');
  assert.equal(plan.startsNewRun, true);
  assert.deepEqual([...plan.resetFields].sort(), ['error', 'progress']);

  // 上一轮的进度与错误不得带进新任务：UI 只渲染持久化进度，带旧值就是假状态。
  const stale: SyncTask = {
    id: 'task-1',
    kind: 'sync',
    groupId: 'g1',
    priority: 1,
    idempotencyKey: 'k1',
    state: 'queued',
    attempts: 3,
    createdAt: ANCHOR_ISO,
    updatedAt: ANCHOR_ISO,
    phase: 'partially_completed',
    progress: { done: 3, total: 10 },
    error: { kind: 'merge', message: '上一轮的失败原因', retryable: true },
    payload: { section: 'settings' },
  };
  const fresh = applyPhasePlan(stale, plan);
  assert.equal(fresh.phase, 'detecting');
  assert.equal('progress' in fresh, false);
  assert.equal('error' in fresh, false);
  assert.equal(fresh.payload, stale.payload, 'payload 不属于 run 级字段，必须保留');
  assert.equal(stale.progress?.done, 3, '不得修改入参');
  assert.equal(stale.error?.kind, 'merge');

  // 普通转移不重置任何东西
  const mid = planTransition('scanning', 'comparing');
  assert.equal(mid.startsNewRun, false);
  assert.deepEqual([...mid.resetFields], []);
  const kept = applyPhasePlan(stale, { phase: 'scanning', startsNewRun: false, resetFields: [] });
  assert.equal(kept.phase, 'scanning');
  assert.equal(kept.progress?.total, 10);
});

test('canCancelFromRecovering：未进提交阶段可取消，进过则 fail-closed', () => {
  assert.equal(
    canCancelFromRecovering({ phase: 'recovering', failedAt: ANCHOR_ISO, failedPhase: 'planning' }),
    true,
  );
  for (const commitPhase of COMMIT_PHASES) {
    assert.equal(
      canCancelFromRecovering({ phase: 'recovering', failedAt: ANCHOR_ISO, failedPhase: commitPhase }),
      false,
      `${commitPhase} 已产生需补偿的副作用，不得取消`,
    );
  }
  assert.equal(
    canCancelFromRecovering({ phase: 'recovering', failedPhase: 'planning' }),
    false,
    '没有 failedAt：无法证明是失败进入的恢复',
  );
  assert.equal(
    canCancelFromRecovering({ phase: 'recovering', failedAt: ANCHOR_ISO }),
    false,
    '失败阶段未知：保守不放行',
  );
  assert.equal(
    canCancelFromRecovering({ phase: 'uploading', failedAt: ANCHOR_ISO, failedPhase: 'planning' }),
    false,
    '非 recovering 阶段不在本闸门讨论范围',
  );
});

/** 续跑计划的每一跳都必须是合法边（从锚点阶段起算），返回计划本身供断言。 */
function assertPlanLegal(anchors: RunAnchors): ResumePlan {
  const plan = planResume(anchors);
  let cursor = anchors.phase;
  for (const hop of plan.route) {
    assert.equal(canTransition(cursor, hop), true, `计划里出现了非法边 ${cursor} -> ${hop}`);
    cursor = hop;
  }
  assert.equal(plan.target, plan.route[plan.route.length - 1]);
  return plan;
}

test('planResume：有锚点直达续跑目标，缺锚点必走 recovering 且逐跳合法', () => {
  const direct = assertPlanLegal({ phase: 'retrying', failedAt: ANCHOR_ISO, failedPhase: 'uploading', resumePhase: 'uploading' });
  assert.deepEqual([...direct.route], ['uploading']);
  assert.equal(direct.target, 'uploading');
  assert.equal(direct.anchorMissing, undefined);

  const pausedDirect = assertPlanLegal({ phase: 'paused', pausedAt: ANCHOR_ISO, resumePhase: 'merging' });
  assert.deepEqual([...pausedDirect.route], ['merging']);

  const noFailedAt = assertPlanLegal({ phase: 'retrying', resumePhase: 'uploading' });
  assert.deepEqual([...noFailedAt.route], ['failed', 'recovering', 'uploading']);
  assert.equal(noFailedAt.target, 'uploading');
  assert.equal(noFailedAt.anchorMissing, 'failedAt');

  const noPausedAt = assertPlanLegal({ phase: 'paused' });
  assert.deepEqual([...noPausedAt.route], ['failed', 'recovering', 'idle']);
  assert.equal(noPausedAt.anchorMissing, 'pausedAt');

  const noResumePhase = assertPlanLegal({ phase: 'retrying', failedAt: ANCHOR_ISO });
  assert.deepEqual([...noResumePhase.route], ['failed', 'recovering', 'idle']);
  assert.equal(noResumePhase.anchorMissing, 'resumePhase');

  // 脏 resumePhase（不是主链态）不得被当成续跑目标
  const dirty = assertPlanLegal({ phase: 'paused', pausedAt: ANCHOR_ISO, resumePhase: 'completed' });
  assert.equal(dirty.target, 'idle');
  assert.equal(dirty.anchorMissing, 'resumePhase');

  // 缺锚点的计划必须真的经过 recovering
  for (const plan of [noFailedAt, noPausedAt, noResumePhase]) {
    assert.ok(plan.route.includes('recovering'), '缺锚点必走 recovering');
  }

  assert.deepEqual([...planResume({ phase: 'failed' }).route], ['recovering']);
  assert.equal(resolveResumeTarget({ phase: 'recovering' }), 'idle');
  assert.equal(resolveResumeTarget({ phase: 'recovering', resumePhase: 'verifying' }), 'verifying');
  assert.throws(() => planResume({ phase: 'committing' }), ResumeNotApplicableError);
});

test('sequential-tasks-need-no-self-transition：同一 run 内两个任务顺序跑，不需要同态重入', () => {
  const run1: readonly SyncPhase[] = [
    'idle',
    'detecting',
    'scanning',
    'comparing',
    'planning',
    'validating',
    'snapshotting',
    'merging',
    'uploading',
    'verifying',
    'committing',
    'completed',
  ];
  const run2: readonly SyncPhase[] = [
    'completed',
    'detecting',
    'scanning',
    'comparing',
    'planning',
    'validating',
    'snapshotting',
    // snapshotting 只能进 merging，再由 merging 分叉下载：这是表的真实形状，不能抄近路
    'merging',
    'downloading',
    'verifying',
    'committing',
    'partially_completed',
  ];
  const runs: readonly (readonly [string, readonly SyncPhase[]])[] = [
    ['run1', run1],
    ['run2', run2],
  ];
  for (const [name, sequence] of runs) {
    for (let index = 1; index < sequence.length; index++) {
      const from = sequence[index - 1];
      const to = sequence[index];
      assert.ok(from !== undefined && to !== undefined);
      assert.notEqual(from, to, `${name} 第 ${index} 跳是同态 ${from}：说明序列依赖了同态幂等`);
      assert.equal(canTransition(from, to), true, `${name} 出现非法转移 ${from} -> ${to}`);
    }
  }
  // 两个任务的衔接落在「终态 → detecting 新任务首态」这一条边上
  assert.equal(startsNewRun('completed', 'detecting'), true);
  assert.equal(startsNewRun('scanning', 'comparing'), false);
});
