/**
 * tech-debt #7 + env-I11 守卫：恢复面板的**短写盘**动作挂在 runStore 的内存瞬态切片上，
 * 且按**族**互斥 —— 同族（写同一份持久态）只允许一个在飞，跨族可以并行。
 *
 * 背景：会话修复 apply / 批量修复 / 布局归位 / SAFE MODE 解除 / 锁回收 / 救援开关都没有宿主 run
 * （`src/core/run-registry.ts` 的 RunKind 是固定联合，加 kind 要同时改宿主路由，而 tech-debt 的诉求
 * 只是「切页丢进行中视图」）。此前这些「进行中」只活在组件 useState 里 —— 切一下 tab 就没了，
 * 回来还能再点一次同一个写盘动作。
 *
 * env-I11 的两半，本文件各钉一条：
 *  ① **单槽不够**：不同族的动作写的是不同持久态，单槽会让第二个动作覆盖第一个的登记，
 *     前一个按钮在飞行中重新变可点 ⇒ 同一控制面可并发写两次（原症状）。
 *  ② **全锁也不行**：`disk-cleanup` 在飞时 `lock-recover` 必须仍可点，否则清理与锁回收互相堵住，
 *     用户会以为界面卡住（Chief 裁定的硬验收）。
 *
 * 判据分两层：
 *  ① 语义层：`runStore.recovery.writes` 切页（重挂读同一份快照）仍 alive；**不落盘**；
 *     刷新一律回空；同族第二个 begin 被拒且不覆盖前一个；跨族 begin 必须放行；被拒的任务体不执行；
 *  ② 源码层：写盘组件都经 `useRecoveryWriteKeys()` 读集合、经 `withRecoveryWrite()` 写，
 *     disabled 推导是**集合含自己那个 key**，不是 `writeKey !== null`。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { RunStore, runStore, type StoreStorage } from '../run-store.ts';
import { WRITE_FAMILY, WRITE_KEY, writeFamilyOf, withRecoveryWrite } from './use-recovery-write.ts';

/** 与 run-store.test.ts 同口径的内存 store（sessionStorage 替身）。 */
function makeStorage(): { storage: StoreStorage; raw: () => string | null } {
  let value: string | null = null;
  return {
    storage: {
      getItem: () => value,
      setItem: (_key: string, next: string) => { value = next },
      removeItem: () => { value = null },
    },
    raw: () => value,
  };
}

test('#7：写盘中切页（重挂读同一份快照）仍 alive —— 进行中态不再是组件 useState', () => {
  const { storage } = makeStorage();
  const store = new RunStore({ storage });
  assert.equal(store.beginRecoveryWrite('session-layout:apply', writeFamilyOf('session-layout:apply')), true, '空槽必须允许登记');

  const slot = store.getSnapshot().recovery.writes[0];
  assert.ok(slot !== undefined, '登记后应能读到进行中动作');
  assert.equal(slot?.key, 'session-layout:apply');
  assert.equal(slot?.family, WRITE_FAMILY.session, '族由 writeFamilyOf 单点决定');
  assert.equal(typeof slot?.startedAt, 'number', 'startedAt 供「已等待多久」用');

  // 切页 = 组件树卸载后重新挂载：读的是同一份 store 快照（模块级单例）
  assert.deepEqual(
    store.getSnapshot().recovery.writes.map((s) => s.key),
    ['session-layout:apply'],
    '切页回来必须仍显示进行中',
  );
});

test('#7：进行中态不落盘 —— 刷新后回空，不把「正在写」带进新会话', () => {
  const { storage, raw } = makeStorage();
  const store = new RunStore({ storage });
  store.beginRecoveryWrite('session-repair-all', writeFamilyOf('session-repair-all'));

  const text = raw();
  assert.ok(text !== null, 'patch 后已同步持久化');
  const persisted = JSON.parse(text) as Record<string, unknown>;
  const recovery = persisted['recovery'] as Record<string, unknown>;
  assert.equal('write' in recovery, false, 'recovery.write 是内存瞬态，不得进 sessionStorage 白名单');
  assert.equal('writes' in recovery, false, 'recovery.writes 同样是内存瞬态');

  // 新实例复用同 storage = 刷新：上一会话的进行中态绝不复活
  const reloaded = new RunStore({ storage });
  assert.deepEqual(reloaded.getSnapshot().recovery.writes, [], '刷新后进行中态复位为空');
  assert.equal(reloaded.getSnapshot().recovery.write, null, '兼容字段同步复位');
});

test('env-I11 ①：同族互斥 —— 槽被占时第二个 begin 被拒，且绝不覆盖前一个动作', () => {
  const { storage } = makeStorage();
  const store = new RunStore({ storage });

  // lock-recover 与 safe-mode-clear 同属 env-lock 族（写同一份锁/SAFE MODE 控制面）
  assert.equal(store.beginRecoveryWrite(WRITE_KEY.lockRecover, writeFamilyOf(WRITE_KEY.lockRecover)), true);
  assert.equal(
    store.beginRecoveryWrite(WRITE_KEY.safeModeClear, writeFamilyOf(WRITE_KEY.safeModeClear)),
    false,
    '同族第二个动作必须被拒',
  );
  assert.deepEqual(
    store.getSnapshot().recovery.writes.map((s) => s.key),
    [WRITE_KEY.lockRecover],
    '不得被后来者覆盖（覆盖正是 env-I11 的根因：前一个按钮会重新变可点）',
  );

  store.endRecoveryWrite(WRITE_KEY.lockRecover);
  assert.deepEqual(store.getSnapshot().recovery.writes, []);
  assert.equal(
    store.beginRecoveryWrite(WRITE_KEY.safeModeClear, writeFamilyOf(WRITE_KEY.safeModeClear)),
    true,
    '前一个结束后同族可再次登记',
  );
});

test('env-I11 ② 硬验收：磁盘清理在飞时，锁回收仍必须能登记（跨族并行）', () => {
  const { storage } = makeStorage();
  const store = new RunStore({ storage });

  assert.equal(store.beginRecoveryWrite(WRITE_KEY.diskCleanup, writeFamilyOf(WRITE_KEY.diskCleanup)), true);
  assert.equal(
    store.beginRecoveryWrite(WRITE_KEY.lockRecover, writeFamilyOf(WRITE_KEY.lockRecover)),
    true,
    '全锁会把「磁盘清理」与「锁回收」互相堵住 —— 跨族必须放行',
  );
  assert.deepEqual(
    store.getSnapshot().recovery.writes.map((s) => s.key).sort(),
    [WRITE_KEY.diskCleanup, WRITE_KEY.lockRecover].sort(),
    '两个族的动作必须同时在飞（单槽会让第一个按钮重新变可点）',
  );
  // 兼容字段给「有没有写在飞」的布尔读法用，多族并行时取最早那个
  assert.equal(store.getSnapshot().recovery.write?.key, WRITE_KEY.diskCleanup, 'write 恒等于 writes[0]');

  // 反向：清理结束后另一个族仍在飞，write 不得被清空
  store.endRecoveryWrite(WRITE_KEY.diskCleanup);
  assert.deepEqual(store.getSnapshot().recovery.writes.map((s) => s.key), [WRITE_KEY.lockRecover]);
  assert.equal(store.getSnapshot().recovery.write?.key, WRITE_KEY.lockRecover, '还有在飞就不能显示空闲');

  store.endRecoveryWrite(WRITE_KEY.lockRecover);
  assert.equal(store.getSnapshot().recovery.write, null);
});

test('#7：endRecoveryWrite 只清自己的 key —— 别人的 finally 不抹掉在飞动作', () => {
  const { storage } = makeStorage();
  const store = new RunStore({ storage });
  store.beginRecoveryWrite('session-repair:u1', writeFamilyOf('session-repair:u1'));

  store.endRecoveryWrite('session-repair:u2');
  assert.deepEqual(
    store.getSnapshot().recovery.writes.map((s) => s.key),
    ['session-repair:u1'],
    '不匹配的 key 不得清掉别人（否则界面假装写完了）',
  );

  store.endRecoveryWrite('session-repair:u1');
  assert.deepEqual(store.getSnapshot().recovery.writes, []);
});

test('env-I11：withRecoveryWrite 族内互斥 —— 同族第二个被拒且任务体一行都不跑', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve });
  let secondRan = false;

  const first = withRecoveryWrite(WRITE_KEY.rollbackPurge, async () => { await gate; return 'first' });
  const second = await withRecoveryWrite(WRITE_KEY.rollbackDelete, async () => { secondRan = true; return 'second' });

  try {
    assert.deepEqual(second, { ran: false }, '同族（rollback）第二个写必须被拒');
    assert.equal(secondRan, false, '被拒的任务体绝不执行');
    assert.deepEqual(
      runStore.getSnapshot().recovery.writes.map((s) => s.key),
      [WRITE_KEY.rollbackPurge],
      '在飞动作仍归第一个',
    );
  } finally {
    release();
    assert.deepEqual(await first, { ran: true, value: 'first' }, '第一个动作照常完成并带回结果');
  }
  assert.deepEqual(runStore.getSnapshot().recovery.writes, [], '动作结束后清空');
});

test('env-I11：withRecoveryWrite 跨族并行 —— 磁盘清理不被锁回收挡住', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve });
  let cleanupRan = false;

  const lock = withRecoveryWrite(WRITE_KEY.lockRecover, async () => { await gate; return 'lock' });
  const cleanup = await withRecoveryWrite(WRITE_KEY.diskCleanup, async () => { cleanupRan = true; return 'cleanup' });

  try {
    assert.deepEqual(cleanup, { ran: true, value: 'cleanup' }, '跨族必须真正执行');
    assert.equal(cleanupRan, true);
  } finally {
    release();
    await lock;
  }
});

test('env-I11：writeFamilyOf 覆盖每一个 WRITE_KEY，且未知 key 自成一族', () => {
  const keys = [
    WRITE_KEY.sessionRepair('u1'),
    WRITE_KEY.sessionRepairAll,
    WRITE_KEY.sessionLayoutPreview,
    WRITE_KEY.sessionLayoutApply,
    WRITE_KEY.safeModeClear,
    WRITE_KEY.lockRecover,
    WRITE_KEY.rescueOn,
    WRITE_KEY.rescueOff,
    WRITE_KEY.diskCleanup,
    WRITE_KEY.rollbackRewind,
    WRITE_KEY.rollbackDelete,
    WRITE_KEY.rollbackPrefs,
    WRITE_KEY.rollbackPurge,
  ];
  const known = new Set<string>(Object.values(WRITE_FAMILY));
  for (const key of keys) {
    const family = writeFamilyOf(key);
    assert.ok(known.has(family), key + ' 必须落到一个已知族，实际 ' + family);
  }
  // 族划分的口径：只按「写的是不是同一份持久态」
  assert.equal(writeFamilyOf(WRITE_KEY.sessionRepair('a')), writeFamilyOf(WRITE_KEY.sessionRepairAll), '会话修复同族');
  assert.equal(writeFamilyOf(WRITE_KEY.sessionLayoutApply), writeFamilyOf(WRITE_KEY.sessionRepairAll), '布局归位动同一棵会话树');
  assert.equal(writeFamilyOf(WRITE_KEY.lockRecover), writeFamilyOf(WRITE_KEY.safeModeClear), '锁与 SAFE MODE 同族');
  assert.notEqual(writeFamilyOf(WRITE_KEY.diskCleanup), writeFamilyOf(WRITE_KEY.lockRecover), '清理与锁回收必须分族');
  assert.equal(writeFamilyOf('whatever'), 'unknown:whatever', '未知 key 自成一族，不并入任何已知族');
});

test('env-I11 源码守卫：组件读集合（useRecoveryWriteKeys + includes），不退回单 key 比较', () => {
  const files = {
    'RecoveryPanel.tsx': 'RecoveryPanel.tsx',
    'RollbackCard.tsx': 'RollbackCard.tsx',
    'SessionLayoutSection.tsx': 'SessionLayoutSection.tsx',
    'SessionHealthDialog.tsx': 'SessionHealthDialog.tsx',
    'DiskUsageCard.tsx': '../../client/environment/maintenance/DiskUsageCard.tsx',
  } as const;
  const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

  for (const [name, rel] of Object.entries(files)) {
    const src = read(rel);
    assert.ok(src.includes('useRecoveryWriteKeys'), name + ' 必须读在飞集合');
    assert.ok(src.includes('withRecoveryWrite'), name + ' 的写盘动作必须包在 withRecoveryWrite 里');
    // 回归点：单 key 比较会让多族并行时另一族的按钮误判空闲
    assert.equal(/useRecoveryWriteKey\b(?!s)/.test(src), false, name + ' 不得再读单个 key');
    assert.equal(/writeKey\s*(!==|===)\s*null/.test(src), false, name + ' 的 disabled 推导不得写成 writeKey !== null');
  }

  // RecoveryPanel 的按钮 disabled 必须走「同族有在飞」的聚合（anyWrite 或 lockBusy/safeModeBusy）
  const panel = read(files['RecoveryPanel.tsx']);
  assert.ok(
    (panel.match(/disabled=\{anyWrite\}/g) ?? []).length >= 4,
    'RecoveryPanel 至少 4 个写按钮按在飞状态禁用',
  );
  // 磁盘卡只能被自己那族挡：跨族并行是硬验收，退回全局就把清理与锁回收互相堵死
  const disk = read(files['DiskUsageCard.tsx']);
  assert.equal(/const busy = writeKeys\.length > 0/.test(disk), false, 'DiskUsageCard 的 busy 不得看全部族');
});
