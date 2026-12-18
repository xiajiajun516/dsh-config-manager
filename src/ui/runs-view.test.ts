/**
 * 运行中心模型单测：卡片可终止性 / 待决策态 / 日志聚合 / 决策框默认值。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { cancelDialogModel, KNOWN_RUN_OPS, relativeTimeLabel, runCards, runCardTarget, runKindLabelKey, runLogLineKind, runSummary, RUN_CARD_LOG_TAIL, runsCenterState, statusBarRunningModel } from './runs-view.ts';
import { en as shellEn, zh as shellZh } from '../client/locales/shell.ts';
import type { RunState } from '../core/run-registry.ts';

function run(partial: Partial<RunState> & { runId: string }): RunState {
  return {
    kind: 'import',
    status: 'running',
    section: null,
    sectionTotal: null,
    item: null,
    itemTotal: null,
    detail: null,
    log: [],
    pendingDecision: null,
    createdAt: 0,
    updatedAt: 0,
    ...partial,
  };
}

test('runCards：按 updatedAt 倒序，且不修改入参数组', () => {
  const list = [run({ runId: 'a', updatedAt: 100 }), run({ runId: 'b', updatedAt: 300 })];
  const cards = runCards(list);
  assert.deepEqual(cards.map((c) => c.runId), ['b', 'a']);
  assert.deepEqual(list.map((r) => r.runId), ['a', 'b'], '入参数组顺序不得被就地改写');
});

test('runCards：只有「导入 + running」可终止（其余 run 类型没有安全点，绝不放假按钮）', () => {
  const cards = runCards([
    run({ runId: 'imp', kind: 'import' }),
    run({ runId: 'sync', kind: 'sync-apply' }),
    run({ runId: 'done', status: 'done' }),
    run({ runId: 'auto', kind: 'autosync' }),
  ]);
  assert.deepEqual(cards.filter((c) => c.canCancel).map((c) => c.runId), ['imp']);
});

test('runCards：待决策态优先（在等人 ≠ 卡住）：awaitingDecision 为真时不得同时给出终止按钮', () => {
  const cards = runCards([run({ runId: 'waiting', pendingDecision: 'cancel' })]);
  assert.equal(cards[0]?.awaitingDecision, true);
  assert.equal(cards[0]?.canCancel, false, '已在等决策时再点终止没有意义');
  assert.equal(cards[0]?.canSkip, false, '等待决策期间不得再发跳过');
});

test('runCards：跳过当前插件的判据复用 isSkippablePluginInstall（detail 带 plugin: 前缀）', () => {
  const cards = runCards([
    run({ runId: 'installing', section: 'plugins', detail: 'plugin:@linxin666/dsh-ssh' }),
    run({ runId: 'patching', section: 'plugins', detail: 'plugins:pnpm-workspace.yaml' }),
    run({ runId: 'settings', section: 'settings', detail: 'settings:general' }),
  ]);
  assert.deepEqual(cards.filter((c) => c.canSkip).map((c) => c.runId), ['installing'], '只有正在安装的插件项可跳过');
});

test('runCards：日志聚合出计数与问题数，尾部行按上限截断', () => {
  const log = [
    '▶ plugin:a',
    '✓ plugin:a',
    '▶ plugin:b',
    '⚠ plugin:b',
    '▶ plugin:c',
    '✗ plugin:c',
  ];
  const cards = runCards([run({ runId: 'x', log, item: 2, itemTotal: 5 })]);
  const card = cards[0];
  assert.equal(card?.counts?.ok, 1);
  assert.equal(card?.counts?.warn, 1);
  assert.equal(card?.counts?.fail, 1);
  assert.equal(card?.problems, 2, '问题数 = 警告 + 失败');
  assert.equal(card?.progress.percent, 40);
  const many = Array.from({ length: 30 }, (_v, i) => `line-${i}`);
  assert.equal(runCards([run({ runId: 'y', log: many })])[0]?.logTail.length, RUN_CARD_LOG_TAIL);
  assert.equal(runCards([run({ runId: 'y', log: many })])[0]?.logTail.at(-1), 'line-29');
});

test('runCards：无 item/itemTotal → percent=null（不编造 0% 或 100%）', () => {
  const card = runCards([run({ runId: 'n', item: null, itemTotal: null })])[0];
  assert.equal(card?.progress.percent, null);
  assert.equal(card?.counts, null, '无日志时不产出空计数对象');
});

test('runCards：同步类 run 不用截断日志推导 counts，只读宿主结构化 syncOutcome', () => {
  // 现场形态：500 行截断尾部 = 289 条 ✗ + 211 条 –，不得显示成「失败 289 / 跳过 211」
  const log = ['✗ skills/a.md — content-conflict', '– skills/b.md'];
  const withOutcome = run({
    runId: 'sync-failed',
    kind: 'operation',
    op: 'sync-v2-run',
    status: 'failed',
    log,
    result: { syncOutcome: { failedSections: ['skills'], conflictCount: 1604 } },
  });
  const card = runCards([withOutcome])[0];
  assert.equal(card?.counts, null, '同步卡片不得把截断日志当全量计数');
  assert.equal(card?.status, 'failed');
  assert.deepEqual(card?.syncOutcome, { failedSections: ['skills'], conflictCount: 1604 });

  const withoutOutcome = run({ runId: 'sync-plain', kind: 'autosync', status: 'done', log });
  assert.equal(runCards([withoutOutcome])[0]?.counts, null, '没有结构化结果也不回退到日志计数');
  assert.equal(runCards([withoutOutcome])[0]?.syncOutcome, null);
});

test('runCards：syncOutcome 只接受合法形状（坏字段忽略，不编数）', () => {
  const bad = run({
    runId: 'sync-bad',
    kind: 'operation',
    op: 'sync-v2-run',
    status: 'failed',
    result: { syncOutcome: { failedSections: 'skills', conflictCount: -1 } },
  });
  assert.equal(runCards([bad])[0]?.syncOutcome, null);
  const sectionsOnly = run({
    runId: 'sync-sections',
    kind: 'operation',
    op: 'sync-v2-run',
    status: 'failed',
    result: { syncOutcome: { failedSections: ['skills', '', 3] } },
  });
  assert.deepEqual(runCards([sectionsOnly])[0]?.syncOutcome, { failedSections: ['skills'] });
});

test('runSummary：只统计 running，awaiting 是其中待决策的那部分', () => {
  const summary = runSummary([
    run({ runId: 'a' }),
    run({ runId: 'b', pendingDecision: 'cancel' }),
    run({ runId: 'c', status: 'done' }),
  ]);
  assert.deepEqual(summary, { running: 2, awaiting: 1, total: 3 });
});

test('cancelDialogModel：默认选项跟随用户既有的「失败不回滚」偏好', () => {
  const conservative = cancelDialogModel(run({ runId: 'a', item: 1, itemTotal: 4 }), { defaultRollbackOnError: true });
  assert.equal(conservative.defaultDecision, 'rollback');
  const keepPreferred = cancelDialogModel(run({ runId: 'a', item: 1, itemTotal: 4 }), { defaultRollbackOnError: false });
  assert.equal(keepPreferred.defaultDecision, 'keep');
  assert.deepEqual(keepPreferred.options.map((o) => o.id), ['rollback', 'keep']);
});

test('cancelDialogModel：代价数字可算则算、算不出给 null（绝不编造）', () => {
  const known = cancelDialogModel(run({ runId: 'a', item: 3, itemTotal: 10 }), { defaultRollbackOnError: true });
  assert.equal(known.appliedCount, 3);
  assert.equal(known.pendingCount, 7);
  const unknown = cancelDialogModel(run({ runId: 'a' }), { defaultRollbackOnError: true });
  assert.equal(unknown.appliedCount, null);
  assert.equal(unknown.pendingCount, null);
  assert.equal(unknown.totalCount, null);
});
test('relativeTimeLabel：刚刚 / 分钟 / 小时 / 天（时钟漂移不得产出负数）', () => {
  const now = 10_000_000_000
  assert.deepEqual(relativeTimeLabel(now - 5_000, now), { key: 'overview.time.now' })
  assert.deepEqual(relativeTimeLabel(now - 3 * 60_000, now), { key: 'overview.time.min', params: { n: '3' } })
  assert.deepEqual(relativeTimeLabel(now - 5 * 3_600_000, now), { key: 'overview.time.hour', params: { n: '5' } })
  assert.deepEqual(relativeTimeLabel(now - 50 * 3_600_000, now), { key: 'overview.time.day', params: { n: '2' } })
  assert.deepEqual(relativeTimeLabel(now + 60_000, now), { key: 'overview.time.now' })
});

test('runCards：每张卡片带相对时间（没有它「正在跑」和「几小时前就结束」看起来一样）', () => {
  const now = 10_000_000_000
  const cards = runCards([
    run({ runId: 'old', status: 'done', updatedAt: now - 2 * 3_600_000 }),
    run({ runId: 'fresh', updatedAt: now - 10_000 }),
  ], { now })
  assert.deepEqual(cards.find((c) => c.runId === 'old')?.time, { key: 'overview.time.hour', params: { n: '2' } })
  assert.deepEqual(cards.find((c) => c.runId === 'fresh')?.time, { key: 'overview.time.now' })
});
/**
 * 用户报告的场景：点了「终止」以后界面只说「完成当前任务后终止」，然后就没了 ——
 * 等多久、是不是卡住、还能做什么，全都没有。这三条用例钉住「等待可见 + 超阈值给出路」。
 */
test('cancelWait：已请求终止但未到安全点 → 显示已等待分钟数；超过阈值升级为 stuck', () => {
  const now = 10_000_000
  const fresh = runCards([run({ runId: 'a', cancelRequestedAt: now - 30_000 })], { now })[0]
  assert.deepEqual(fresh?.cancelWait, { minutes: 0, stuck: false }, '刚请求：不显示分钟，也不算卡住');
  const waiting = runCards([run({ runId: 'b', cancelRequestedAt: now - 3 * 60_000 })], { now })[0]
  assert.deepEqual(waiting?.cancelWait, { minutes: 3, stuck: true }, '超过阈值必须标记 stuck（界面要给「先跳过/否则重启」的出路）');
  assert.equal(waiting?.canCancel, false, '已请求过就不再给终止按钮（再点没有任何新效果）');
});

test('cancelWait：未请求终止 → null；已到安全点（待决策）→ 由 awaitingDecision 接管，不再显示等待', () => {
  const now = 10_000_000
  const idle = runCards([run({ runId: 'a' })], { now })[0]
  assert.equal(idle?.cancelWait, null)
  assert.equal(idle?.canCancel, true, '没请求过终止 → 可以终止');
  const atSafePoint = runCards([run({ runId: 'b', cancelRequestedAt: now - 60_000, pendingDecision: 'cancel' })], { now })[0]
  assert.equal(atSafePoint?.cancelWait, null, '已到安全点：界面切到决策框，不再显示「等待」')
  assert.equal(atSafePoint?.awaitingDecision, true)
});

/**
 * 日志行的展示级别：设计稿按 `data-k` 给日志行着色（`$` 命令 / `✓` 通过 / `⚠` 部分生效 / `✗` 失败 /
 * `–`·`⏭` 跳过 / `▶` 开始）。级别只能从**产出行的那一侧**判定，认不出就必须是 `note` ——
 * 猜错会把失败行染成成功色，那比不着色更糟。
 */
test('runLogLineKind：按宿主写入的符号判级别，认不出的行一律 note（绝不猜）', () => {
  // 六个前缀各自的真实出处见 runs-view.ts 的文档注释（analyzer / plugins 的 onLog 调用点）
  assert.equal(runLogLineKind('$ dsh plugin -b install @scope/name'), 'cmd');
  assert.equal(runLogLineKind('✓ settings/app.json'), 'ok');
  assert.equal(runLogLineKind('⚠ skills/fli.json'), 'warn');
  assert.equal(runLogLineKind('✗ plugin:@scope/name'), 'err');
  assert.equal(runLogLineKind('– settings/secrets.json'), 'skip');
  assert.equal(runLogLineKind('⏭ plugin:@scope/name'), 'skip');
  assert.equal(runLogLineKind('▶ settings/app.json'), 'step');
});

test('runLogLineKind：只认行首字符（不 trim）；无前缀、空行、带前导空格一律 note', () => {
  // 宿主写入的行不带前导空格；带前导空格的按 note 原样显示，避免把缩进日志误判成状态行
  for (const line of ['', '导入已到安全点，等待你的决定。', '  ✓ settings/app.json', '\t✗ x']) {
    assert.equal(runLogLineKind(line), 'note', `「${line}」不得被判成带级别`);
  }
  // 符号后面紧跟内容（无空格）仍算该级别：级别看的是符号本身，不是分隔符
  assert.equal(runLogLineKind('✓没有空格'), 'ok');
});

/**
 * 主态判定：验收要「按状态断言」，就必须有**单一判定源** —— 否则只能靠文案去猜状态，
 * 猜不出「环境锁卡片该出现却没出现」这类空屏（本组 attention 态真出过整屏空白）。
 */
test('runsCenterState：四态各一条断言，且优先级 error > attention > empty > live', () => {
  const base = { cardCount: 2, failed: false, lock: null as 'free' | 'held' | 'attention' | null };
  assert.equal(runsCenterState(base), 'live', '有卡片、无失败、无锁事项 → live');
  assert.equal(runsCenterState({ ...base, cardCount: 0 }), 'empty', '无卡片 → empty');
  assert.equal(runsCenterState({ ...base, lock: 'attention' }), 'attention', '残留锁待处理 → attention');
  assert.equal(runsCenterState({ ...base, failed: true }), 'error', '读取失败 → error');
});

test('runsCenterState：高优先级压过低优先级（失败压住锁与卡片；待处理锁压住空列表）', () => {
  assert.equal(runsCenterState({ cardCount: 3, failed: true, lock: 'attention' }), 'error');
  assert.equal(runsCenterState({ cardCount: 0, failed: false, lock: 'attention' }), 'attention');
  // 活锁（held）不是「待用户处理」，不该把注意力抢过去
  assert.equal(runsCenterState({ cardCount: 0, failed: false, lock: 'held' }), 'empty');
  assert.equal(runsCenterState({ cardCount: 1, failed: false, lock: 'free' }), 'live');
});

test('runKindLabelKey：通用 operation 按已知 op 映射到 runs.op.<op>，未知兜底 runs.kind.operation', () => {
  assert.equal(runKindLabelKey({ kind: 'operation', op: 'sync-push' }), 'runs.op.sync-push');
  assert.equal(runKindLabelKey({ kind: 'operation', op: 'unknown-future-op' }), 'runs.kind.operation');
  assert.equal(runKindLabelKey({ kind: 'operation' }), 'runs.kind.operation');
  assert.equal(runKindLabelKey({ kind: 'export' }), 'runs.kind.export');

  const zhKeys = new Set(Object.keys(shellZh));
  const enKeys = new Set(Object.keys(shellEn));
  assert.ok(zhKeys.has('runs.kind.operation') && enKeys.has('runs.kind.operation'));
  for (const op of KNOWN_RUN_OPS) {
    const key = `runs.op.${op}`;
    assert.ok(zhKeys.has(key), `zh 字典缺少 ${key}`);
    assert.ok(enKeys.has(key), `en 字典缺少 ${key}`);
  }
});

test('runCardTarget：运行中按专属详情页路由，无专属页不可点击（null）', () => {
  assert.deepEqual(runCardTarget({ kind: 'import', status: 'running' }), { type: 'task', kind: 'import' });
  assert.deepEqual(runCardTarget({ kind: 'export', status: 'running' }), { type: 'task', kind: 'export' });
  assert.deepEqual(runCardTarget({ kind: 'autosync', status: 'running' }), { type: 'panel', panel: 'sync' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'sync-push', status: 'running' }), { type: 'panel', panel: 'sync' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'sync-v2-run', status: 'running' }), { type: 'panel', panel: 'sync' });
  assert.deepEqual(runCardTarget({ kind: 'restore', status: 'running' }), { type: 'panel', panel: 'library' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'snapshot-delete', status: 'running' }), { type: 'panel', panel: 'library' });
  assert.deepEqual(runCardTarget({ kind: 'recovery', status: 'running' }), { type: 'panel', panel: 'environment', envSubView: 'maintenance' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'rollback-rewind', status: 'running' }), { type: 'panel', panel: 'environment', envSubView: 'maintenance' });
  assert.deepEqual(runCardTarget({ kind: 'profile-switch', status: 'running' }), { type: 'panel', panel: 'environment', envSubView: 'list' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'profile-delete', status: 'running' }), { type: 'panel', panel: 'environment', envSubView: 'list' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'disk-usage-cleanup', status: 'running' }), { type: 'panel', panel: 'environment', envSubView: 'space' });
  assert.deepEqual(runCardTarget({ kind: 'backup-schedule', status: 'running' }), { type: 'panel', panel: 'home' });

  // 无专属详情页的操作：不可点击
  assert.equal(runCardTarget({ kind: 'operation', op: 'model-backup', status: 'running' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'plugin-update', status: 'running' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'history-retention', status: 'running' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'unknown-op', status: 'running' }), null);
});

test('runCardTarget：已结束卡片仅在有迁移历史时跳迁移历史，否则不可点击（null）', () => {
  assert.deepEqual(runCardTarget({ kind: 'import', status: 'done' }), { type: 'task', kind: 'history' });
  assert.deepEqual(runCardTarget({ kind: 'autosync', status: 'failed' }), { type: 'task', kind: 'history' });
  assert.deepEqual(runCardTarget({ kind: 'restore', status: 'done' }), { type: 'task', kind: 'history' });
  assert.deepEqual(runCardTarget({ kind: 'recovery', status: 'done' }), { type: 'task', kind: 'history' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'profile-delete', status: 'done' }), { type: 'task', kind: 'history' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'sync-apply', status: 'failed' }), { type: 'task', kind: 'history' });
  assert.deepEqual(runCardTarget({ kind: 'operation', op: 'rollback-rewind', status: 'done' }), { type: 'task', kind: 'history' });

  // 不写迁移历史的操作：不可点击
  assert.equal(runCardTarget({ kind: 'export', status: 'done' }), null);
  assert.equal(runCardTarget({ kind: 'backup-schedule', status: 'done' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'sync-push', status: 'done' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'sync-v2-run', status: 'failed' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'disk-usage-cleanup', status: 'done' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'model-backup', status: 'done' }), null);
  assert.equal(runCardTarget({ kind: 'operation', op: 'plugin-update', status: 'done' }), null);

  // runCards 透出 target
  const cards = runCards([
    run({ runId: 'imp-running', kind: 'import', status: 'running' }),
    run({ runId: 'foreign-running', kind: 'operation', op: 'foreign-import', status: 'running' }),
    run({ runId: 'exp-done', kind: 'export', status: 'done' }),
  ]);
  assert.deepEqual(cards.find((c) => c.runId === 'imp-running')?.target, { type: 'task', kind: 'import' });
  assert.deepEqual(cards.find((c) => c.runId === 'foreign-running')?.target, { type: 'task', kind: 'import', payload: { foreign: true } });
  assert.equal(cards.find((c) => c.runId === 'exp-done')?.target, null);
});

const NO_LOCAL = { export: false, import: false, sync: false, restore: false, recovery: false };

test('statusBarRunningModel：宿主运行中的任意事件（含 operation / autosync / backup-schedule）全部纳入，忽略已结束 run', () => {
  const model = statusBarRunningModel([
    run({ runId: 'op-generic', kind: 'operation', status: 'running', updatedAt: 100 }),
    run({ runId: 'op-sync', kind: 'operation', op: 'sync-v2-run', status: 'running', updatedAt: 300 }),
    run({ runId: 'auto', kind: 'autosync', status: 'running', updatedAt: 200 }),
    run({ runId: 'done', kind: 'operation', op: 'recovery-dismiss', status: 'done', updatedAt: 999 }),
  ], NO_LOCAL);
  assert.deepEqual(model, {
    count: 3,
    labelKeys: ['runs.op.sync-v2-run', 'runs.kind.autosync', 'runs.kind.operation'],
  });
});

test('statusBarRunningModel：宿主尚未登记时保留全部本地在途标记，不截断成单条', () => {
  const model = statusBarRunningModel([], {
    export: true,
    import: true,
    sync: true,
    restore: false,
    recovery: true,
  });
  assert.deepEqual(model, {
    count: 4,
    labelKeys: ['runs.kind.export', 'runs.kind.import', 'nav.sync', 'runs.kind.recovery'],
  });
});

test('statusBarRunningModel：宿主已有同语义 running run 时去重，不把同一操作算成两条', () => {
  const model = statusBarRunningModel([
    run({ runId: 'exp', kind: 'export', status: 'running', updatedAt: 500 }),
    run({ runId: 'sync', kind: 'operation', op: 'sync-push', status: 'running', updatedAt: 400 }),
    run({ runId: 'rec', kind: 'operation', op: 'recovery-verify', status: 'running', updatedAt: 300 }),
  ], {
    export: true,
    import: false,
    sync: true,
    restore: true,
    recovery: true,
  });
  assert.deepEqual(model, {
    count: 4,
    labelKeys: ['runs.kind.export', 'runs.op.sync-push', 'runs.op.recovery-verify', 'runs.kind.restore'],
  });
});

test('statusBarRunningModel：全部 labelKey 均存在于 shell 字典中', () => {
  const model = statusBarRunningModel([
    run({ runId: 'op', kind: 'operation', status: 'running', updatedAt: 1 }),
  ], {
    export: true,
    import: true,
    sync: true,
    restore: true,
    recovery: true,
  });
  for (const key of model.labelKeys) {
    assert.ok(key in shellZh, `zh 字典缺少键：${key}`);
    assert.ok(key in shellEn, `en 字典缺少键：${key}`);
  }
});
