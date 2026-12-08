/**
 * tech-debt #7 + env-I11 守卫：恢复面板的**短写盘**动作必须挂在 runStore 的内存瞬态切片上，
 * 且**全局互斥** —— 同一时刻只允许一个写盘动作在飞。
 *
 * 背景：会话修复 apply / 批量修复 / 布局归位 / SAFE MODE 解除 / 锁回收 / 救援开关都没有宿主 run
 * （`src/core/run-registry.ts` 的 RunKind 是固定联合，加 kind 要同时改宿主路由，而 tech-debt 的诉求
 * 只是「切页丢进行中视图」）。此前这些「进行中」只活在组件 useState 里 —— 切一下 tab 就没了，
 * 回来还能再点一次同一个写盘动作。
 *
 * env-I11 的另一半：单槽此前只是「后写覆盖前写」—— 第二个动作把槽换成自己之后，第一个动作的按钮
 * 在飞行中重新变可点，于是同一控制面能被并发写两次。现在 `beginRecoveryWrite` 直接拒绝第二个动作。
 *
 * 判据分两层：
 *  ① 语义层：`runStore.recovery.write` 切页（重新挂载读同一份快照）仍 alive；**不落盘**；
 *     刷新（新实例复用同 storage）一律回 null；第二个 begin 被拒且槽不被覆盖；被拒的任务体不执行；
 *  ② 源码层：写盘组件都经 `useRecoveryWriteKey()` 读、经 `withRecoveryWrite()` 写，
 *     disabled 推导是**全局**（`writeKey !== null`）而不是只看自己那个 key。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { RunStore, runStore, type StoreStorage } from '../run-store.ts';
import { withRecoveryWrite } from './use-recovery-write.ts';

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
  assert.equal(store.beginRecoveryWrite('session-layout:apply'), true, '空槽必须允许登记');

  const write = store.getSnapshot().recovery.write;
  assert.ok(write !== null, '登记后应能读到进行中动作');
  assert.equal(write?.key, 'session-layout:apply');
  assert.equal(typeof write?.startedAt, 'number', 'startedAt 供「已等待多久」用');

  // 切页 = 组件树卸载后重新挂载：读的是同一份 store 快照（模块级单例）
  assert.equal(store.getSnapshot().recovery.write?.key, 'session-layout:apply', '切页回来必须仍显示进行中');
});

test('#7：进行中态不落盘 —— 刷新后回 null，不把「正在写」带进新会话', () => {
  const { storage, raw } = makeStorage();
  const store = new RunStore({ storage });
  store.beginRecoveryWrite('session-repair-all');

  const text = raw();
  assert.ok(text !== null, 'patch 后已同步持久化');
  const persisted = JSON.parse(text) as Record<string, unknown>;
  const recovery = persisted['recovery'] as Record<string, unknown>;
  assert.equal('write' in recovery, false, 'recovery.write 是内存瞬态，不得进 sessionStorage 白名单');

  // 新实例复用同 storage = 刷新：上一会话的进行中态绝不复活
  const reloaded = new RunStore({ storage });
  assert.equal(reloaded.getSnapshot().recovery.write, null, '刷新后进行中态复位为 null');
});

test('env-I11：全局互斥 —— 槽被占时第二个 begin 被拒，且绝不覆盖前一个动作', () => {
  const { storage } = makeStorage();
  const store = new RunStore({ storage });

  assert.equal(store.beginRecoveryWrite('lock-recover'), true, '空槽：第一个动作登记成功');
  assert.equal(store.beginRecoveryWrite('safe-mode-clear'), false, '槽被占：第二个动作必须被拒');
  assert.equal(
    store.getSnapshot().recovery.write?.key,
    'lock-recover',
    '槽不得被后来者覆盖（覆盖正是 env-I11 的根因：前一个按钮会重新变可点）',
  );

  store.endRecoveryWrite('lock-recover');
  assert.equal(store.getSnapshot().recovery.write, null);
  assert.equal(store.beginRecoveryWrite('safe-mode-clear'), true, '前一个结束后槽可再次登记');
});

test('#7：endRecoveryWrite 只清自己的 key —— 别人的 finally 不抹掉槽', () => {
  const { storage } = makeStorage();
  const store = new RunStore({ storage });
  store.beginRecoveryWrite('session-repair:u1');

  store.endRecoveryWrite('session-repair:u2');
  assert.equal(
    store.getSnapshot().recovery.write?.key,
    'session-repair:u1',
    '不匹配的 key 不得清槽（否则界面假装写完了）',
  );

  store.endRecoveryWrite('session-repair:u1');
  assert.equal(store.getSnapshot().recovery.write, null);
});

test('env-I11：withRecoveryWrite 并发两写只允许一个执行（被拒的任务体一行都不跑）', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve });
  let secondRan = false;

  const first = withRecoveryWrite('test:first', async () => { await gate; return 'first' });
  const second = await withRecoveryWrite('test:second', async () => { secondRan = true; return 'second' });

  try {
    assert.deepEqual(second, { ran: false }, '槽被占时第二次写必须被拒');
    assert.equal(secondRan, false, '被拒的任务体绝不执行');
    assert.equal(runStore.getSnapshot().recovery.write?.key, 'test:first', '槽仍归第一个动作');
  } finally {
    release();
    assert.deepEqual(await first, { ran: true, value: 'first' }, '第一个动作照常完成并带回结果');
  }
  assert.equal(runStore.getSnapshot().recovery.write, null, '动作结束后槽清空');
});

test('env-I11 源码守卫：disabled 推导是全局（writeKey !== null），不是只看自己那个 key', () => {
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
    assert.ok(src.includes('useRecoveryWriteKey'), name + ' 必须从 use-recovery-write 读进行中态');
    assert.ok(src.includes('withRecoveryWrite'), name + ' 的写盘动作必须包在 withRecoveryWrite 里');
  }

  // 全局互斥的推导必须出现在四个「按 key 判断自己忙不忙」的组件里
  for (const name of ['RecoveryPanel.tsx', 'RollbackCard.tsx', 'SessionLayoutSection.tsx', 'DiskUsageCard.tsx']) {
    assert.match(read(files[name as keyof typeof files]), /writeKey !== null/, name + ' 的 disabled 推导必须是全局（writeKey !== null）');
  }
  // 反向守卫：RollbackCard 不得退回「只看自己那几个 key」
  assert.equal(
    /const busy = writeKey === WRITE_KEY\./.test(read(files['RollbackCard.tsx'])),
    false,
    'RollbackCard 的 busy 不得只看自己那几个 key（env-I11 回归点）',
  );
  // RecoveryPanel 的按钮 disabled 必须走 anyWrite（至少 4 处：救援进/出、SAFE MODE、锁回收）
  const panel = read(files['RecoveryPanel.tsx']);
  assert.ok((panel.match(/disabled=\{anyWrite\}/g) ?? []).length >= 4, 'RecoveryPanel 至少 4 个写按钮用 anyWrite 做 disabled');
});
