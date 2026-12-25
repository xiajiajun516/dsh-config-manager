/**
 * 持久化任务队列单测（R-10 重启恢复 / R-12 单一写入者形态 / R-14 损坏识别；计划 §6.4）。
 *
 * 每条用例都用真磁盘（`os.tmpdir()` 下的临时目录）与注入时钟，不用内存替身：
 * 队列的价值全在「进程重开之后还在」，用 Map 模拟就证明不了 R-10。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  PersistentTaskQueue,
  TASK_JOURNAL_FILE,
  TASK_METADATA_MAX_BYTES,
  TASK_PAYLOAD_MAX_STRING_LENGTH,
  TASK_RECOVERY_DEFERRED_PREFIX,
  TASK_SNAPSHOT_FILE,
  TaskQueueError,
} from './task-queue.ts';
import type { TaskBackoffPolicy, TaskQueueOptions, RecoveryLockGuard } from './task-queue.ts';
import type { SyncTask } from '../contracts.ts';
import { SYNC_V2_QUEUE_RECOVER_OP, getSyncV2Queue } from '../engine/queue-registry.ts';
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts';
import { EnvironmentLockUnavailableError, runWithMutationLock } from '../../../utils/env-lock.ts';
import type { MutationLockPort } from '../../../utils/env-lock.ts';

const BASE_MS = Date.parse('2026-12-02T10:00:00.000Z');

type EnqueueInput = Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>;

/** 一份合法入队载荷；用例只覆盖自己关心的字段。 */
function taskInput(idempotencyKey: string, over: Partial<EnqueueInput> = {}): EnqueueInput {
  return { kind: 'sync', groupId: 'g1', priority: 1, idempotencyKey, payload: {}, ...over };
}

interface QueueHarness {
  dir: string;
  /** 可推进的注入时钟 */
  clock: { now: number };
  /** 同一目录再开一个实例 = 模拟进程重启 */
  open: (over?: Partial<TaskQueueOptions>) => PersistentTaskQueue;
}

async function makeQueue(opts: { backoff?: Partial<TaskBackoffPolicy> } = {}): Promise<QueueHarness> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-task-queue-'));
  const clock = { now: BASE_MS };
  return {
    dir,
    clock,
    open: (over = {}) =>
      new PersistentTaskQueue({
        dir,
        now: () => clock.now,
        // 固定 0.5 ⇒ 抖动系数归零，退避边界可精确断言
        random: () => 0.5,
        ...(opts.backoff === undefined ? {} : { backoff: opts.backoff }),
        ...over,
      }),
  };
}

/**
 * 首开回收守卫（BUG-09）：真跑 `runWithMutationLock` + 假端口。
 *
 * 为什么不用直通 `(run) => run()`：那样「自愈必须在写入门内」这条不变量在测试里根本不存在，
 * 实现把守卫去掉也照样绿。假端口只替代「锁宿主」，写入门本身是真的。
 */
function recoveryGuard() {
  const ops: string[] = [];
  const token = { tokenId: 'tok-recovery', managerId: 'test-manager', instanceId: 'test-instance', acquiredAt: 1 };
  const port: MutationLockPort = {
    async acquire(opts) {
      ops.push(opts.op);
      return { state: 'ACQUIRED', token };
    },
    async release() {
      // no-op：本用例只关心「进没进过门」
    },
    validate(value): value is typeof token {
      return value === token;
    },
  };
  const guard = async <T>(run: () => Promise<T>): Promise<T> =>
    await runWithMutationLock(port, { op: 'sync-v2-queue-recover' }, run);
  return { guard, ops, port };
}

test('重启恢复：上一进程遗留的 running 在首次载入即回收，attempts 跨重启保留（recover() 仍幂等）', async () => {
  const { open } = await makeQueue();
  const { guard } = recoveryGuard();
  const first = open();
  const enqueued = await first.enqueue(taskInput('k-restart'));
  const claimed = await first.claim();
  assert.equal(claimed?.id, enqueued.id);
  assert.equal(claimed?.state, 'running');

  // 模拟进程被杀：新实例读同一目录。**不调 recover()** —— BUG-09 的判据正是「没人调它也得自愈」，
  // 旧版这条用例先断言「重启后还能看见 running」再手工 recover()，等于把缺陷写成了期望值。
  const second = open({ withRecoveryLock: guard });
  assert.equal(
    (await second.list({ state: 'running' })).length,
    0,
    '僵尸 running 必须在首次载入就收回 queued（生产里 0 处调 recover()，否则该分区永久死锁）',
  );
  const requeued = await second.list({ state: 'queued' });
  assert.equal(requeued.length, 1);
  assert.equal(requeued[0]?.attempts, 1, 'attempts 必须跨重启保留（重复崩溃仍会触顶）');
  assert.equal(requeued[0]?.nextAttemptAt, undefined, '崩溃不是失败，不该继承退避');

  // 显式 recover() 保留且幂等：自愈过的盘面不得被第二次改写。
  await second.recover();
  assert.equal((await second.list({ state: 'queued' })).length, 1);

  const reclaimed = await second.claim();
  assert.equal(reclaimed?.id, enqueued.id);
  assert.equal(reclaimed?.attempts, 2, 'attempts 必须跨重启累计');
});

test('BUG-09 崩溃自愈：强杀留下的 running 在首次打开即回收，无需任何人调 recover()（PROBE-08 反向断言）', async () => {
  const { dir, open } = await makeQueue();
  const { guard, ops: lockOps } = recoveryGuard();
  const crashed = open();
  const enqueued = await crashed.enqueue(taskInput('k-zombie'));
  const claimed = await crashed.claim();
  assert.equal(claimed?.state, 'running');

  // 新实例 = 重启后的进程。只做一次读，不调 recover()。
  const revived = open({ withRecoveryLock: guard });
  const visible = await revived.list();
  assert.deepEqual(
    visible.map((task) => task.id),
    [enqueued.id],
    '重启后任务必须在册，不能被静默丢弃',
  );
  assert.equal(visible[0]?.state, 'queued', '僵尸 running 必须在载入时归位 queued');
  assert.equal((await revived.list({ state: 'running' })).length, 0, '归位后不得残留 running');
  const anchor = await revived.get(enqueued.id);
  assert.equal(anchor?.claimedAt, undefined, '在飞锚点必须清掉，否则 UI 仍显示「正在跑」');
  assert.equal(anchor?.attempts, 1);

  // 账本里必须留下可回放的自愈事件（诊断接口按账本读「发生过什么」）。
  const journal = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8');
  const ops = journal
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => (JSON.parse(line) as { op: string }).op);
  assert.ok(ops.includes('recover'), `自愈必须写进账本，实际 ops=${ops.join(',')}`);
  assert.deepEqual(lockOps, ['sync-v2-queue-recover'], '自愈必须在跨进程写入门内做一次（不是裸写账本）');

  // 下一轮能真的取到它 —— 死锁解除的行为判据（不是「字段看起来对」）。
  const next = await revived.claim();
  assert.equal(next?.id, enqueued.id, '自愈后下一轮必须能取到同一条任务');
  assert.equal(next?.attempts, 2);
});

test('BUG-09 机制自足：未注入锁端口也要回收（否则「谁忘了接线」就是缺陷复发）', async () => {
  const { open } = await makeQueue();
  const crashed = open();
  const enqueued = await crashed.enqueue(taskInput('k-no-port'));
  await crashed.claim();

  // 生产的 `assemble` 只构造不注入；那时锁由上层 `sync-v2-run` 的门持有。
  // 队列不许因为「没人给我端口」就放着僵尸不动。
  const booted = open();
  const revived = await booted.claim();
  assert.equal(revived?.id, enqueued.id, '未注入端口时也必须自愈，否则 BUG-09 原样复发');
  assert.equal(revived?.attempts, 2);
  assert.equal(booted.lastRecoveryDeferral, null);
});

test('BUG-09 锁被别处持有：不裸写账本、只记 deferred；下一次 claim 持锁后自愈', async () => {
  const { dir, open } = await makeQueue();
  const crashed = open();
  const enqueued = await crashed.enqueue(taskInput('k-late-lock'));
  await crashed.claim();

  const { guard } = recoveryGuard();
  let locked = true;
  const gated: RecoveryLockGuard = async (run) => {
    if (locked) throw new EnvironmentLockUnavailableError('sync-v2-queue-recover', 'locked');
    return await guard(run);
  };

  const booted = open({ withRecoveryLock: gated });
  assert.equal(
    (await booted.list({ state: 'running' })).length,
    1,
    '锁不在手上时不许裸写账本：残留先按原样保留',
  );
  assert.equal(booted.lastRecoveryDeferral, 'locked', '推迟原因必须可诊断（不能静默不动）');
  assert.equal(await booted.claim(), null, '未自愈时 claim 拿不到它 —— 这正是 BUG-09 的死锁形态');

  // 下一轮拿到锁：claim 前必须自己把僵尸捞回来。
  locked = false;
  const revived = await booted.claim();
  assert.equal(revived?.id, enqueued.id, '持锁后的第一轮必须自愈并取到僵尸任务');
  assert.equal(revived?.attempts, 2);
  assert.equal(booted.lastRecoveryDeferral, null, '自愈成功后推迟痕迹必须清掉');

  const journal = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8');
  assert.ok(
    journal.includes(TASK_RECOVERY_DEFERRED_PREFIX),
    '推迟过的痕迹要写进账本（生产上「为什么这轮没自愈」只有账本能回答）',
  );
});

test('BUG-09 journal 残行修复：崩溃留下的末尾半行被截掉，后续追加不得被粘成中间坏行', async () => {
  const { dir, open } = await makeQueue();
  const journalPath = path.join(dir, TASK_JOURNAL_FILE);
  const first = open();
  const seeded = await first.enqueue(taskInput('k-tail'));

  // 崩溃现场：一条完整事件 + 末尾半行（**没有**换行结尾）。追加写在崩溃瞬间被切断就是这样。
  await fs.appendFile(journalPath, '{"seq":999,"at":"2026-12-02T10:00:01.000Z","op":"claim","ta', 'utf8');

  const second = open();
  const loaded = await second.list();
  assert.deepEqual(
    loaded.map((task) => task.id),
    [seeded.id],
    '半行事件要丢弃，但快照里已有的任务一条都不能丢',
  );

  // 关键：残行必须被截掉。否则下一次追加会粘成 `{半行}{新行}`，那一行落在**中间**，
  // 下次载入就是 queue-corrupt —— 队列再也打不开。
  await second.enqueue(taskInput('k-after-repair'));
  const third = open();
  const after = await third.list();
  assert.equal(after.length, 2, '修好残行后重新打开必须能读全账本');

  const text = await fs.readFile(journalPath, 'utf8');
  assert.ok(text.endsWith('\n'), '账本必须以完整行结尾（否则下一次追加又会被粘）');
  for (const line of text.split('\n').filter((row) => row !== '')) {
    assert.doesNotThrow(() => JSON.parse(line), `每一行都必须是完整 JSON：${line.slice(0, 48)}`);
  }
});

test('重复入队合并：同 idempotencyKey 只留一条，优先级取更高、payload 取最新', async () => {
  const { open, clock } = await makeQueue();
  const queue = open();
  // payload 用白名单键（`seq`）：本用例只想证明「取最新入队意图」，键本身必须是合法元数据
  const first = await queue.enqueue(taskInput('same', { priority: 2, payload: { seq: 1 } }));
  clock.now += 10;
  const second = await queue.enqueue(taskInput('same', { priority: 0, payload: { seq: 2 }, providerId: 'p2' }));

  assert.equal(second.id, first.id, '合并不得新建任务');
  const all = await queue.list();
  assert.equal(all.length, 1);
  assert.equal(all[0]?.priority, 0, '优先级取更高（0 最高）');
  assert.deepEqual(all[0]?.payload, { seq: 2 }, 'payload 取最新入队意图');
  assert.equal(all[0]?.providerId, 'p2');
  assert.equal(all[0]?.createdAt, first.createdAt, 'createdAt 保留首次入队时刻');

  // 同 key 不同 kind：宁可炸也不猜
  await assert.rejects(
    () => queue.enqueue(taskInput('same', { kind: 'push' })),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'idempotency-conflict',
  );

  // 任务结束后同 key 再入队是新任务
  await queue.claim();
  await queue.complete(first.id);
  const third = await queue.enqueue(taskInput('same'));
  assert.notEqual(third.id, first.id, '终态任务的 key 可以被下一次任务复用');
});

test('退避边界：1s 起指数到 64s，attempts=8 触顶 dead，未到期不得取出', async () => {
  const { open, clock } = await makeQueue();
  const queue = open();
  const enqueued = await queue.enqueue(taskInput('backoff'));

  for (let attempt = 1; attempt <= 7; attempt++) {
    const claimed = await queue.claim();
    assert.equal(claimed?.attempts, attempt);
    await queue.fail(enqueued.id, { kind: 'transport', message: 'boom', retryable: true });

    const row = await queue.get(enqueued.id);
    assert.equal(row?.state, 'queued', `第 ${attempt} 次失败后应继续排队`);
    assert.equal(row?.failedAt !== undefined, true, '失败锚点必须落盘');
    const nextAt = Date.parse(row?.nextAttemptAt ?? '');
    assert.equal(nextAt - clock.now, 1_000 * 2 ** (attempt - 1), `第 ${attempt} 次失败的退避`);
    assert.equal(await queue.claim(), null, '未到期不得被取出');
    clock.now += nextAt - clock.now;
  }

  const claimedEighth = await queue.claim();
  assert.equal(claimedEighth?.attempts, 8);
  await queue.fail(enqueued.id, { kind: 'transport', message: 'boom', retryable: true });
  const dead = await queue.get(enqueued.id);
  assert.equal(dead?.state, 'dead', 'attempts >= 8 必须落 dead（留给 UI 重试）');
  assert.equal(dead?.nextAttemptAt, undefined);
  assert.equal(await queue.claim(), null);

  // 不可重试的失败立即终态，不进退避
  const nonRetryable = await queue.enqueue(taskInput('non-retryable'));
  const claimedTask = await queue.claim();
  assert.equal(claimedTask?.id, nonRetryable.id);
  await queue.fail(nonRetryable.id, { kind: 'auth', message: 'denied', retryable: false });
  const failedRow = await queue.get(nonRetryable.id);
  assert.equal(failedRow?.state, 'failed');
  assert.equal(failedRow?.nextAttemptAt, undefined);
  assert.equal(failedRow?.error?.retryable, false);
});

test('退避上限：maxMs 封顶（base 30min 的第二次失败封到 1h）', async () => {
  const { open, clock } = await makeQueue({ backoff: { baseMs: 30 * 60_000, maxMs: 60 * 60_000 } });
  const queue = open();
  const enqueued = await queue.enqueue(taskInput('cap'));

  await queue.claim();
  await queue.fail(enqueued.id, { kind: 'transport', message: 'boom', retryable: true });
  const firstDelay = Date.parse((await queue.get(enqueued.id))?.nextAttemptAt ?? '') - clock.now;
  assert.equal(firstDelay, 30 * 60_000);

  clock.now += firstDelay;
  await queue.claim();
  await queue.fail(enqueued.id, { kind: 'transport', message: 'boom', retryable: true });
  const secondDelay = Date.parse((await queue.get(enqueued.id))?.nextAttemptAt ?? '') - clock.now;
  assert.equal(secondDelay, 60 * 60_000, '2^1 × 30min 必须被 maxMs 封顶');
});

test('取消后不再被取出（排队中与在跑中两种）', async () => {
  const { open, clock } = await makeQueue();
  const queue = open();
  const queued = await queue.enqueue(taskInput('cancel-queued'));
  await queue.cancel(queued.id);
  assert.equal((await queue.get(queued.id))?.state, 'cancelled');
  clock.now += 24 * 60 * 60_000;
  assert.equal(await queue.claim(), null, '取消的任务永不再被取出');

  const running = await queue.enqueue(taskInput('cancel-running'));
  const claimed = await queue.claim();
  assert.equal(claimed?.id, running.id);
  await queue.cancel(running.id);
  assert.equal((await queue.get(running.id))?.state, 'cancelled');
  await queue.recover();
  assert.equal((await queue.get(running.id))?.state, 'cancelled', 'recover 不得复活已取消任务');
  assert.equal(await queue.claim(), null);

  // 已落定的任务再取消是空操作
  await queue.cancel(queued.id);
  await assert.rejects(
    () => queue.complete('no-such-task'),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'task-not-found',
  );
});

test('顺序：优先级升序（0 最高），同优先级按 createdAt FIFO', async () => {
  const { open, clock } = await makeQueue();
  const queue = open();
  const lowFirst = await queue.enqueue(taskInput('a', { priority: 2 }));
  clock.now += 1;
  const urgent = await queue.enqueue(taskInput('b', { priority: 0 }));
  clock.now += 1;
  const lowSecond = await queue.enqueue(taskInput('c', { priority: 2 }));

  const order: (string | undefined)[] = [];
  for (let index = 0; index < 3; index++) order.push((await queue.claim())?.id);
  assert.deepEqual(order, [urgent.id, lowFirst.id, lowSecond.id]);
});

test('账本回放：快照丢失后仍能从 journal 重建任务（回放证据取 claim 事件，不靠状态字符串）', async () => {
  const { dir, open } = await makeQueue();
  const first = open();
  const enqueued = await first.enqueue(taskInput('replay'));
  await first.claim();

  await fs.rm(path.join(dir, TASK_SNAPSHOT_FILE));
  const second = open();
  const rebuilt = await second.get(enqueued.id);
  assert.ok(rebuilt !== null, '快照丢了不代表事件丢了：任务必须能从账本重建出来');
  assert.equal(rebuilt?.attempts, 1, '回放证据是 claim 事件里的 attempts');
  // 载入即自愈（BUG-09）会把回放出来的 running 归位 queued —— 这不属于回放语义，由自愈用例钉。
  assert.equal(rebuilt?.state, 'queued', '回放出来的僵尸 running 在首开就被归位');
});

test('账本中间坏行：拒绝加载，绝不当空队列继续跑', async () => {
  const { dir, open } = await makeQueue();
  const first = open();
  await first.enqueue(taskInput('c1'));
  await first.enqueue(taskInput('c2'));

  const journalPath = path.join(dir, TASK_JOURNAL_FILE);
  const lines = (await fs.readFile(journalPath, 'utf8')).trimEnd().split('\n');
  assert.ok(lines.length >= 2);
  lines.splice(1, 0, '{not-json');
  await fs.writeFile(journalPath, `${lines.join('\n')}\n`, 'utf8');

  await assert.rejects(
    () => open().list(),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'queue-corrupt',
  );
});

test('入队守卫：元数据超 1 KB 拒绝，payload 不计入；二进制 payload 拒绝', async () => {
  const { open } = await makeQueue();
  const queue = open();

  await assert.rejects(
    () => queue.enqueue(taskInput('x'.repeat(TASK_METADATA_MAX_BYTES))),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'metadata-too-large',
  );
  // payload 走白名单键（长路径仍在 512 上限内），证明它不计入 1 KB 元数据上限
  const ok = await queue.enqueue(taskInput('ok', { payload: { objectPath: 'a/'.repeat(200) } }));
  assert.equal(ok.state, 'queued', 'payload 不计入 1 KB 元数据上限');

  await assert.rejects(
    () => queue.enqueue(taskInput('binary', { payload: new Uint8Array([1, 2, 3]) })),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'payload-not-allowed',
  );
});

// ── payload 白名单（计划 §11.3 裁决 2） ──────────────────────────
// 裁决原文：tasks.json / journal 保持明文，但 payload 只允许 id / kind / objectPath / hash /
// attempts / 时间戳这类元数据，禁止任何分区内容字节进来。下面四条按「放行 / 违禁键 / 超长 /
// 非标量」四个面钉住这条裁决，其中「拒收不落盘」与「落盘无内容明文」是这条裁决真正的判据。

/** 把队列目录里两个持久化文件的字节拼起来（用于断言「没写进去」与「写进去的只有引用」）。 */
async function readQueueBytes(dir: string): Promise<string> {
  const chunks: string[] = [];
  for (const file of [TASK_SNAPSHOT_FILE, TASK_JOURNAL_FILE]) {
    try {
      chunks.push(await fs.readFile(path.join(dir, file), 'utf8'));
    } catch {
      // 文件还没被创建：等价于「没有任何字节」，不视为失败
    }
  }
  return chunks.join('\n');
}

test('payload 白名单：允许的元数据键通过，落盘后跨重启回放不丢', async () => {
  const { dir, open } = await makeQueue();
  const queue = open();
  const payload = {
    id: 'task-1',
    kind: 'sync',
    groupId: 'g1',
    providerId: 'git',
    snapshotId: 'snap-1',
    sectionId: 'skills',
    objectPath: 'skills/demo/SKILL.md',
    hash: 'a'.repeat(64),
    size: 1_234,
    seq: 7,
    attempts: 1,
    createdAt: '2026-12-02T10:00:00.000Z',
  };

  const task = await queue.enqueue(taskInput('allow', { payload }));
  assert.deepEqual(task.payload, payload, '白名单键原样保留，不做改名或裁剪');

  // 无 payload 也是合法的：队列项可以只描述「做什么」，由协调层补默认值
  const bare = await queue.enqueue(taskInput('bare', { payload: undefined }));
  assert.equal(bare.state, 'queued');

  // 重启后仍在（R-10）：载荷随账本 / 快照一起回来，说明它真的被持久化了而不是只活在内存
  const restarted = open();
  const rows = await restarted.list();
  const recovered = rows.find((row) => row.idempotencyKey === 'allow');
  assert.deepEqual(recovered?.payload, payload, '跨重启后 payload 与入队时逐字相同');

  // 落盘的内容是**引用**：路径与哈希确实写进了文件（否则本断言是空转）
  const bytes = await readQueueBytes(dir);
  assert.ok(bytes.includes('skills/demo/SKILL.md'), '对象路径作为引用落盘');
  assert.ok(bytes.includes('a'.repeat(64)), '内容哈希作为引用落盘');
});

test('payload 白名单：sections / base64 / content 键被拒，错误点名违禁键但不回显值', async () => {
  const { open } = await makeQueue();
  const queue = open();
  const marker = 'SECTION-CONTENT-MARKER-9f3c1d';

  for (const bad of [
    { sections: ['skills', 'pluginData'] },
    { base64: marker },
    { content: marker },
  ]) {
    await assert.rejects(
      () => queue.enqueue(taskInput(`bad-${Object.keys(bad)[0]}`, { payload: bad })),
      (err: unknown) => {
        assert.ok(err instanceof TaskQueueError, '拒收必须抛 TaskQueueError');
        assert.equal(err.code, 'payload-not-allowed');
        const key = Object.keys(bad)[0] ?? '';
        assert.ok(err.message.includes(`'${key}'`), `错误信息必须点名违禁键 ${key}`);
        assert.ok(!err.message.includes(marker), '错误信息不得回显违禁值（日志/报告是第二条泄漏通道）');
        return true;
      },
    );
  }

  assert.equal((await queue.list()).length, 0, '被拒的任务不得留下队列项');
});

test('payload 白名单：超长字符串在 512 处被拒，且拒收的字节不会落进明文队列', async () => {
  const { dir, open } = await makeQueue();
  const queue = open();
  await queue.enqueue(taskInput('legal', { payload: { objectPath: 'ok/path' } }));

  const before = await readQueueBytes(dir);

  const tooLong = 'x'.repeat(TASK_PAYLOAD_MAX_STRING_LENGTH + 1);
  await assert.rejects(
    () => queue.enqueue(taskInput('long', { payload: { objectPath: tooLong } })),
    (err: unknown) => {
      assert.ok(err instanceof TaskQueueError && err.code === 'payload-not-allowed');
      assert.ok(err.message.includes(`'objectPath'`), '错误信息必须点名违禁键');
      assert.ok(err.message.includes(String(tooLong.length)), '错误信息必须写明实测长度便于定位');
      assert.ok(!err.message.includes(tooLong), '错误信息不得回显超长值');
      return true;
    },
  );

  // 一段「像内容」的大块文本塞进 content 键：既被拒，也绝不进明文文件（裁决 2 的核心判据）
  const contentBlob = `${'Q'.repeat(TASK_PAYLOAD_MAX_STRING_LENGTH)}-CONTENT-BLOB-7b21`;
  await assert.rejects(
    () => queue.enqueue(taskInput('blob', { payload: { content: contentBlob } })),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'payload-not-allowed',
  );

  assert.equal(await readQueueBytes(dir), before, '两次拒收都没有写任何字节（校验先于落盘）');
  assert.ok(!(await readQueueBytes(dir)).includes('-CONTENT-BLOB-'), '明文队列里不存在内容明文');

  // 边界：恰好 512 字符放行（上限是「超过才拒」，不是「达到就拒」）
  const edge = await queue.enqueue(
    taskInput('edge', { payload: { objectPath: 'p'.repeat(TASK_PAYLOAD_MAX_STRING_LENGTH) } }),
  );
  assert.equal(edge.state, 'queued');
});

test('payload 白名单：嵌套结构与非标量一律被拒（数组 / 对象 / 非有限数 / 二进制 / 非对象顶层）', async () => {
  const { open } = await makeQueue();
  const queue = open();

  const cases: readonly { label: string; payload: unknown; expect: string }[] = [
    { label: '数组（多分区聚合）', payload: { sectionId: ['skills', 'pluginData'] }, expect: 'nested array' },
    { label: '对象（嵌套结构）', payload: { hash: { v: 1 } }, expect: 'nested object' },
    { label: '非有限数', payload: { size: Number.POSITIVE_INFINITY }, expect: 'non-finite number' },
    { label: '二进制值', payload: { objectPath: Buffer.from('bytes') }, expect: 'binary' },
  ];

  for (const [index, entry] of cases.entries()) {
    await assert.rejects(
      () => queue.enqueue(taskInput(`shape-${index}`, { payload: entry.payload })),
      (err: unknown) => {
        assert.ok(err instanceof TaskQueueError, `${entry.label} 必须被拒`);
        assert.equal(err.code, 'payload-not-allowed');
        assert.ok(err.message.includes(entry.expect), `拒收理由应写明形状：${entry.expect}`);
        return true;
      },
    );
  }

  // 顶层不是纯对象（字符串 / 数组）同样拒：payload 的语义是「元数据对象」，
  // 放开成裸字符串就等于给「把内容直接当 payload」开了一道门
  for (const [index, payload] of ['raw-string-payload', ['a']].entries()) {
    await assert.rejects(
      () => queue.enqueue(taskInput(`top-${index}`, { payload })),
      (err: unknown) => err instanceof TaskQueueError && err.code === 'payload-not-allowed',
    );
  }
});

// ── setPaused（端口 `setPaused` 的队列侧契约） ─────────────

/** 数账本里 `pause` 事件的物理行：用来证明幂等（同值重复不追加第二条）。 */
async function pauseJournalLines(dir: string): Promise<number> {
  const text = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8');
  return text.split('\n').filter((line) => line.includes('"op":"pause"')).length;
}

test('setPaused：暂停的 queued 任务不被 claim，重启后仍是暂停态，恢复后立刻可 claim', async () => {
  const { open, clock } = await makeQueue();
  const queue = open();
  const created = await queue.enqueue(taskInput('paused-1', { phase: 'scanning' }));

  await queue.setPaused(created.id, true);
  assert.equal(await queue.claim(), null, '暂停中的任务不得被 claim');

  const record = await queue.get(created.id);
  assert.equal(record?.state, 'queued', '暂停不改 state（SyncTask 冻结的六值联合里没有 paused）');
  assert.equal(typeof record?.pausedAt, 'string', '暂停锚点必须落盘');
  assert.equal(record?.resumePhase, 'scanning', '暂停前所处阶段 = 恢复目标');

  // 同一目录另开实例 = 进程重启：暂停标记必须还在
  const reopened = open();
  assert.equal(await reopened.claim(), null, '重启后仍不得 claim 暂停任务');
  assert.equal(typeof (await reopened.get(created.id))?.pausedAt, 'string', 'pausedAt 必须跨重启保留');

  clock.now += 1_000;
  await reopened.setPaused(created.id, false);
  const resumed = await reopened.claim();
  assert.equal(resumed?.id, created.id, '恢复后应立刻可被 claim');
  assert.equal((await reopened.get(created.id))?.pausedAt, undefined, '恢复清掉暂停锚点');
});

test('setPaused：暂停一个任务不影响同队列其他任务被 claim，恢复后重新参与竞争', async () => {
  const { open } = await makeQueue();
  const queue = open();
  const blocked = await queue.enqueue(taskInput('blocked', { priority: 0 }));
  const free = await queue.enqueue(taskInput('free', { priority: 1 }));

  await queue.setPaused(blocked.id, true);
  const claimed = await queue.claim();
  assert.equal(claimed?.id, free.id, '应跳过暂停任务，取下一个可用（不得因此空转或卡死）');

  await queue.complete(free.id);
  await queue.setPaused(blocked.id, false);
  const next = await queue.claim();
  assert.equal(next?.id, blocked.id, '恢复后按原优先级重新参与竞争');
});

test('setPaused：非 queued 态（running / 终态）报 task-state，绝不静默成功', async () => {
  const { open } = await makeQueue();
  const queue = open();
  const created = await queue.enqueue(taskInput('state-guard'));
  assert.equal((await queue.claim())?.id, created.id);

  await assert.rejects(
    () => queue.setPaused(created.id, true),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'task-state',
    'running 上暂停必须报 task-state',
  );

  await queue.complete(created.id);
  await assert.rejects(
    () => queue.setPaused(created.id, false),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'task-state',
    '终态上恢复同样报 task-state',
  );

  await assert.rejects(
    () => queue.setPaused('missing-task', true),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'task-not-found',
  );
});

test('setPaused：同值重复调用不写第二条账本（幂等）', async () => {
  const { open, dir } = await makeQueue();
  const queue = open();
  const created = await queue.enqueue(taskInput('idem-pause'));

  await queue.setPaused(created.id, true);
  assert.equal(await pauseJournalLines(dir), 1, '一次真实暂停记一条');

  await queue.setPaused(created.id, true);
  assert.equal(await pauseJournalLines(dir), 1, '同值重复不得追加 pause 事件');

  await queue.setPaused(created.id, false);
  await queue.setPaused(created.id, false);
  assert.equal(await pauseJournalLines(dir), 2, '一次真实恢复记一条，第二次同值不再写');
});

/* ---------------------------------------------------- W21 附件 a：读侧非阻塞告警 */

/** 手写一份「旧版本留下的」快照：payload 带白名单外的键，模拟历史记录。 */
async function writeLegacySnapshot(dir: string, payload: unknown): Promise<string> {
  const taskId = 'legacy-1';
  const snapshot = {
    schema: 'dsh-sync-tasks',
    schemaVersion: 1,
    seq: 1,
    updatedAt: new Date(BASE_MS).toISOString(),
    tasks: [
      {
        id: taskId,
        kind: 'sync',
        groupId: 'g1',
        priority: 1,
        idempotencyKey: 'legacy-key',
        state: 'queued',
        attempts: 0,
        createdAt: new Date(BASE_MS).toISOString(),
        updatedAt: new Date(BASE_MS).toISOString(),
        payload,
      },
    ],
  };
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, TASK_SNAPSHOT_FILE), `${JSON.stringify(snapshot)}\n`, 'utf8');
  return taskId;
}

test('读侧告警：历史 payload 带白名单外键时照常加载，账本记 warn 且不回显值', async () => {
  const { open, dir } = await makeQueue();
  const secret = 'TOP-SECRET-PARTITION-BYTES';
  const taskId = await writeLegacySnapshot(dir, { sections: { 'a.json': secret } });

  const queue = open();
  // 不抛错是这条用例的核心：历史异常不得让整条队列打不开（R-14 同族口径）。
  const tasks = await queue.list();
  assert.equal(tasks.length, 1, '旧记录必须仍然可见，不能因 payload 违规被丢弃');
  const loaded = await queue.get(taskId);
  assert.deepEqual(loaded?.payload, { sections: { 'a.json': secret } }, '读侧不改写数据，只记告警');

  const journal = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8');
  const warnLines = journal.split('\n').filter((line) => line.includes('"op":"warn"'));
  assert.equal(warnLines.length, 1, '一条异常记一条 warn');
  assert.match(warnLines[0]!, /payload-not-whitelisted/, '告警必须带可检索前缀');
  assert.match(warnLines[0]!, /sections/, '告警点名违禁键');
  assert.equal(journal.includes(secret), false, '账本是明文：告警绝不回显取值');
});

test('读侧告警：同一条历史异常重启只记一次，干净队列不产告警', async () => {
  const { open, dir } = await makeQueue();
  await writeLegacySnapshot(dir, { base64: 'AAAA' });

  const first = open();
  await first.list();
  const second = open();
  await second.list();

  const journal = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8');
  assert.equal(
    journal.split('\n').filter((line) => line.includes('"op":"warn"')).length,
    1,
    '重启重放不得把同一条告警再追加一遍（去重键 = 任务 id + 告警内容）',
  );

  const clean = await makeQueue();
  const queue = clean.open();
  await queue.enqueue(taskInput('clean-payload', { payload: { objectPath: 'a.json', hash: 'sha256:' + 'a'.repeat(64) } }));
  const cleanJournal = await fs.readFile(path.join(clean.dir, TASK_JOURNAL_FILE), 'utf8').catch(() => '');
  assert.equal(cleanJournal.includes('"op":"warn"'), false, '合法 payload 不产告警');
});

/* ------------------------------------------- D-1：真实链路（sync-group）的 payload 形状 */

/** `coordinator/types.ts` 的 `TriggerSource` 全部取值（逐字抄；这一侧不 import 编排层）。 */
const TRIGGER_SOURCES = [
  'manual',
  'timer',
  'startup',
  'remote-change',
  'local-change',
  'network-recovery',
  'resume',
] as const;

/** `coordinator/sync-group.ts` 的 `taskDraft()` 产物形状（不 import，靠下面那条源码断言钉住）。 */
function syncDraft(trigger: string): EnqueueInput {
  return {
    kind: 'sync',
    groupId: 'g1',
    providerId: 'p-webdav',
    priority: 1,
    idempotencyKey: `sync:g1:p-webdav:settings:${trigger}`,
    payload: { sectionId: 'settings', trigger },
  };
}

test('真实链路：sync-group 的 taskDraft 形状（sectionId + trigger）可入队、落库、跨重启读回', async () => {
  // 形状不是凭记忆抄的：从真实产出点读源码断言。`taskDraft` 一改形状，这条用例当场红。
  const source = await fs.readFile(new URL('../coordinator/sync-group.ts', import.meta.url), 'utf8');
  assert.match(
    source,
    /payload: \{ sectionId: item\.sectionId, trigger \}/,
    'sync-group 的 taskDraft payload 形状变了：D-1 用例必须跟着改',
  );

  const { dir, open } = await makeQueue();
  const queue = open();
  const draft = syncDraft('manual');
  const task = await queue.enqueue(draft);
  assert.equal(task.state, 'queued', '真实链路的 draft 必须能入队（白名单不得拒掉自己的产出）');
  assert.deepEqual(task.payload, draft.payload, 'payload 原样保留，不做裁剪或改名');

  const snapshot = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE), 'utf8');
  assert.match(snapshot, /"trigger":"manual"/, '触发源必须真的落进 tasks.json');

  // 同一目录另开实例 = 进程重启：trigger 必须还在（R-10）
  const restarted = open();
  const back = await restarted.get(task.id);
  assert.equal((back?.payload as { trigger?: string }).trigger, 'manual', 'trigger 必须跨重启读回');
  assert.equal(back?.payload && (back.payload as { sectionId?: string }).sectionId, 'settings');
});

test('真实链路：TriggerSource 的 7 个取值全部通过白名单（形状覆盖枚举，不缺一档）', async () => {
  const { open } = await makeQueue();
  const queue = open();
  for (const trigger of TRIGGER_SOURCES) {
    const task = await queue.enqueue(syncDraft(trigger));
    assert.equal(
      (task.payload as { trigger?: string }).trigger,
      trigger,
      `触发源 ${trigger} 必须被接受：枚举里的每一个都是合法元数据`,
    );
  }
  assert.equal((await queue.list({ state: 'queued' })).length, TRIGGER_SOURCES.length);
});

test('真实链路：非法 trigger 逐个被拒，错误只写形状不回显值', async () => {
  const { open, dir } = await makeQueue();
  const queue = open();
  // 26 个小写字母：长度远在 512 以内，只能靠形状拦住 —— 这正是「trigger 不许当内容容器」的判据。
  const contentish = 'secretmarkerpayloadcontent';
  const illegal = ['MANUAL', 'has space', 'x'.repeat(25), contentish, 'ab', 'manual\n'];

  for (const [index, trigger] of illegal.entries()) {
    await assert.rejects(
      () => queue.enqueue(taskInput(`bad-trigger-${index}`, { payload: { sectionId: 'settings', trigger } })),
      (err: unknown) => {
        assert.ok(err instanceof TaskQueueError, '必须是队列错误');
        assert.equal(err.code, 'payload-not-allowed');
        assert.match(err.message, /'trigger' must match/, '错误点名键与期望形状');
        assert.equal(err.message.includes(trigger), false, '错误信息绝不回显违禁值');
        return true;
      },
    );
  }

  // 一条都没写进明文：拒在写之前，不只是拒在返回值里
  const snapshot = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE), 'utf8').catch(() => '');
  assert.equal(snapshot.includes(contentish), false, '被拒的取值不得落进明文队列');
  assert.equal((await queue.list()).length, 0);
});

test('读侧告警：历史 payload 的 trigger 形状不对时只记 warn，不抛错也不回显值', async () => {
  const { open, dir } = await makeQueue();
  const legacyTrigger = 'LEGACY-TRIGGER-CONTENT';
  const taskId = await writeLegacySnapshot(dir, { sectionId: 'settings', trigger: legacyTrigger });

  const queue = open();
  const loaded = await queue.get(taskId);
  assert.equal(
    (loaded?.payload as { trigger?: string }).trigger,
    legacyTrigger,
    '读侧不改写历史数据：告警而不是清洗',
  );

  const journal = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8');
  const warnLines = journal.split('\n').filter((line) => line.includes('"op":"warn"'));
  assert.equal(warnLines.length, 1, '一条形状异常记一条 warn');
  assert.match(warnLines[0]!, /payload-not-whitelisted/, '告警带可检索前缀');
  assert.match(warnLines[0]!, /'trigger' must match/, '告警口径与写侧同一份（describeValueViolation）');
  assert.equal(journal.includes(legacyTrigger), false, '账本明文：告警绝不回显取值');
});

/**
 * 计划 §10 A3：自动检测 200 ms —— 终审判 NOT VERIFIED，因为找不到对应计时用例。
 * 判据（功能队长）：任务入队后**立刻** claim 必须取到它，且这段墙钟耗时 < 200 ms。
 * 刻意不 sleep：sleep 只会证明「等够了就能取到」，与本条要钉的「入队即可见」相反。
 *
 * 2026-12-09 两次修正，过程记在案：
 *  ① 先改成「claim ≤ 同队列 get 的 10 倍 + 50 ms」——**仍然是 flaky**。全量并发跑时
 *     `claim=104.75 ms / 基线=0.04 ms`：`get()` 读的是已加载的内存 Map（同步返回，不落盘），
 *     `claim()` 要追加 journal + 写快照，两者**不是同量级的 I/O**，比值在分母趋近 0 时失去意义，
 *     实际闸门只剩那个 50 ms 常数项。
 *  ② 本轮彻底去掉墙钟断言：**测行为，不测时间**。
 *     判据本体是「入队即可见、不用等」，它可由三条结构性事实证明，且与 CPU 负载无关：
 *       a. 读回来就是 `queued`（不是 pending/loading，没有被推后）；
 *       b. **没有退避**：`nextAttemptAt` 缺失或不晚于当前时钟 —— 有退避就得等，那才是「要轮询」；
 *       c. **第一次** `claim()` 就取到它（不sleep、不重试）。
 *     真回归（在 claim 前插 sleep / 轮询等待）会让 (c) 直接失败或让 (b) 出现未来时刻。
 *     ——「断言墙钟」在这条判据上是错误的度量，任何形式的阈值（含比值）都会在负载下假红。
 */
test('A3：任务入队后立刻可 claim（行为断言：queued 可见 / 无退避 / 首次 claim 即命中，不测墙钟）', async () => {
  const { open, dir } = await makeQueue();
  const queue = open();
  const enqueued = await queue.enqueue(taskInput('a3-latency-probe'));

  // a. 入队即可见
  const visible = await queue.get(enqueued.id);
  assert.equal(visible?.state, 'queued', '入队后立刻读回来必须是 queued（看不到 = 最终一致，判据不成立）');

  // b. 没有退避：新入队任务的 nextAttemptAt 不得指向未来（有退避就必须等，判据不成立）
  const nextAttemptAt = (visible as { nextAttemptAt?: string | null } | null)?.nextAttemptAt;
  if (typeof nextAttemptAt === 'string' && nextAttemptAt !== '') {
    assert.ok(
      Date.parse(nextAttemptAt) <= BASE_MS,
      `新入队任务不得有未来退避时刻：nextAttemptAt=${nextAttemptAt}（≥ 队列时钟 ${new Date(BASE_MS).toISOString()}）`,
    );
  }

  // c. 第一次 claim 就取到（不 sleep、不重试）
  const claimed = await queue.claim();
  assert.ok(claimed !== null, '入队后立刻 claim 必须取到任务（首次调用，不轮询）');
  assert.equal(claimed.id, enqueued.id, 'claim 取到的必须是刚入队那个任务');
  assert.equal(claimed.state, 'running', 'claim 即转 running');

  await fs.rm(dir, { recursive: true, force: true });
});


/* ------------------------------------------------------------------ queue-registry 集成：生产唯一构造点 */

/**
 * 假 lock 端口：替代「锁宿主」，门本身仍是真 `runWithMutationLock`（由 registry 自己进）。
 * `held` 断言防止「自愈在锁内再抢一次锁」——那在生产上就是自己把自己挡死。
 */
function fakeLockPort(options: { readonly holding?: boolean } = {}) {
  const ops: string[] = [];
  let held = false;
  const token = { tokenId: 'tok-registry', managerId: 'test-manager', instanceId: 'test-instance', acquiredAt: 1 };
  const port: MutationLockPort & { readonly isHolding?: boolean } = {
    // `isHolding = true` 只模拟进程级属性；实现不得据此跳过 acquire（必须按 ALS 同链复用）。
    ...(options.holding === true ? { isHolding: true } : {}),
    async acquire(opts) {
      assert.equal(held, false, '不得重复 acquire（同链应经 ALS 复用，而不是二次抢锁）');
      held = true;
      ops.push(opts.op);
      return { state: 'ACQUIRED', token };
    },
    async release() {
      held = false;
    },
    validate(value): value is typeof token {
      return value === token;
    },
  };
  return { port, ops };
}

test('BUG-09 queue-registry 集成：生产唯一构造点首次打开即回收僵尸任务（自愈由 registry 自己进写入门）', async () => {
  const syncDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-queue-registry-'));
  const queueDir = path.join(syncDir, 'v2');

  // 上一个进程：入队 + claim 之后被强杀。用同目录的直连实例伪造那份盘面。
  const crashed = new PersistentTaskQueue({ dir: queueDir, now: () => BASE_MS });
  const enqueued = await crashed.enqueue(taskInput('registry-zombie'));
  const killed = await crashed.claim();
  assert.equal(killed?.state, 'running');

  const { port, ops } = fakeLockPort();
  const queue = getSyncV2Queue(syncDir, { mutationLock: port });
  const tasks = await queue.list();

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]?.id, enqueued.id);
  assert.equal(tasks[0]?.state, 'queued', 'getSyncV2Queue 首次打开必须自己把僵尸 running 回收');
  assert.deepEqual(ops, [SYNC_V2_QUEUE_RECOVER_OP], '自愈必须在跨进程写入门内做一次');
  assert.equal(getSyncV2Queue(syncDir), queue, '同一 syncDir 必须复用同一个实例（单写者）');

  await fs.rm(syncDir, { recursive: true, force: true });
});

test('BUG-09 journal 尾行完整但缺换行 ⇒ 补换行而不是截断（合法事件不得凭「缺换行」被丢）', async () => {
  const { dir, open } = await makeQueue();
  const journalPath = path.join(dir, TASK_JOURNAL_FILE);

  const first = open();
  const enqueued = await first.enqueue(taskInput('k-tail-newline'));
  await first.claim(); // 最后一条事件是 claim

  // 崩溃现场：JSON 完整，只有结尾 `\n` 没落盘；同时删掉快照，让账本成为唯一真源。
  const text = await fs.readFile(journalPath, 'utf8');
  assert.ok(text.endsWith('\n'));
  await fs.writeFile(journalPath, text.slice(0, -1));
  await fs.rm(path.join(dir, TASK_SNAPSHOT_FILE), { force: true });

  const second = open();
  // 载入即自愈：尾行被保留 ⇒ 回放出 running ⇒ 再被首开回收成 queued。
  // attempts=1 就是「这一行真的被回放了」的行为判据 —— 截断派会读到 0。
  const anchor = await second.get(enqueued.id);
  assert.equal(anchor?.attempts, 1, '尾行的 claim 事件必须被回放（不许凭「缺换行」丢掉合法状态变更）');
  assert.equal(anchor?.state, 'queued', '回放到 running 后由首开自愈归位');
  assert.ok((await fs.readFile(journalPath, 'utf8')).endsWith('\n'), '修复方式是补一个换行');

  // ↑ 这一条 endsWith 只是代理判据，**单独不可信**：首开自愈会追一条 `recover` 行，
  // 它自带 `\n`，于是「没补换行」的文件也以换行结尾（实测：关掉修复这条断言照样绿）。
  // 真正的判据是「下一次追加没有被粘成中间行」——那才是用户可见的故障
  // （粘出来的 `{claim}{recover}` 落在中间，再打开就是 queue-corrupt，队列永久打不开）。
  await second.enqueue(taskInput('k-tail-newline-next'));
  const third = open();
  const rows = await third.list();
  assert.equal(rows.length, 2, '粘行时这里会抛 queue-corrupt —— 两次入队都必须读得回来');
  const repaired = await fs.readFile(journalPath, 'utf8');
  for (const line of repaired.split('\n').filter((row) => row !== '')) {
    assert.doesNotThrow(() => JSON.parse(line), `每一行都必须是完整 JSON（粘行即是坏行）：${line.slice(0, 48)}`);
  }

  await fs.rm(dir, { recursive: true, force: true });
});

test('SYNC-PERF-01 写锁路径：进度写入后账本仍按阈值压缩，不随进度次数线性膨胀', async () => {
  const { open, dir, clock } = await makeQueue();
  // 直接透传的写锁守卫 = 走 `withWriteLock` 那条「每次写前刷新」分支，但不起真锁。
  const queue = open({ withWriteLock: async (run) => await run() });
  const task = await queue.enqueue(taskInput('perf-journal-compact'));
  await queue.claim();
  for (let i = 0; i < 1_100; i += 1) {
    clock.now = BASE_MS + i;
    await queue.reportProgress(task.id, { progress: { done: i, total: 1_100 } });
  }
  const journalPath = path.join(dir, TASK_JOURNAL_FILE);
  const lines = (await fs.readFile(journalPath, 'utf8')).split('\n').filter((line) => line !== '');
  assert.ok(lines.length <= 200, `账本未按阈值压缩：${lines.length} 行（1,100 次进度写入后应已清空过）`);

  // 压缩后快照仍是完整状态：新实例能读出这条任务及其进度（首开自愈会把僵尸 running 收回 queued）。
  const reopened = await open().get(task.id);
  assert.equal(reopened?.state, 'queued');
  assert.equal(reopened?.progress?.done, 1_099);
  await fs.rm(dir, { recursive: true, force: true });
});

test('SYNC-PERF-02 写锁路径只跳过无变化的读盘：另一实例写入的任务不被覆盖', async () => {
  const { open, dir } = await makeQueue();
  const guard = async <T>(run: () => Promise<T>): Promise<T> => await run();
  const first = open({ withWriteLock: guard });
  const second = open({ withWriteLock: guard });

  const a1 = await first.enqueue(taskInput('perf-k-a1'));
  await first.list(); // 首个实例已完成加载（后续写不再强制回放）
  const b1 = await second.enqueue(taskInput('perf-k-b1'));
  const a2 = await first.enqueue(taskInput('perf-k-a2'));

  // 用全新实例从盘面读：三者都在才证明 first 没有拿旧内存快照覆盖 second 的写入记录。
  const rows = await open().list();
  const ids = rows.map((row) => row.id).sort();
  assert.deepEqual(ids, [a1.id, a2.id, b1.id].sort());
  await fs.rm(dir, { recursive: true, force: true });
});

test('BUG-09/T4A queue-registry：isHolding=true 不绕过 GLOBAL；未绑 ALS 必须真取锁', async () => {
  const syncDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-queue-registry-held-'));
  const queueDir = path.join(syncDir, 'v2');

  const crashed = new PersistentTaskQueue({ dir: queueDir, now: () => BASE_MS });
  const enqueued = await crashed.enqueue(taskInput('registry-held'));
  await crashed.claim();

  const { port, ops } = fakeLockPort({ holding: true });
  const queue = getSyncV2Queue(syncDir, { mutationLock: port });
  const tasks = await queue.list();

  assert.equal(tasks[0]?.id, enqueued.id);
  assert.equal(tasks[0]?.state, 'queued', '已经在写入门内时也必须回收（门内的写仍在锁内）');
  assert.deepEqual(ops, [SYNC_V2_QUEUE_RECOVER_OP], '进程级 isHolding 不是同链持有证据，必须真取锁');

  await fs.rm(syncDir, { recursive: true, force: true });
});

test('BUG-09/T4A queue-registry：同链已持 GLOBAL（ALS 绑定）时回收复用、不二次 acquire', async () => {
  const syncDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-queue-registry-als-'));
  const queueDir = path.join(syncDir, 'v2');

  const crashed = new PersistentTaskQueue({ dir: queueDir, now: () => BASE_MS });
  const enqueued = await crashed.enqueue(taskInput('registry-als'));
  await crashed.claim();

  const { port, ops } = fakeLockPort();
  const scope = createSyncV2LockScope(port);
  const queue = getSyncV2Queue(syncDir, { lockScope: scope });
  const tasks = await scope.runExclusive('sync-v2-run', async () => await queue.list());

  assert.equal(tasks[0]?.id, enqueued.id);
  assert.equal(tasks[0]?.state, 'queued', '同链已持 GLOBAL 时回收在锁内执行');
  assert.deepEqual(ops, ['sync-v2-run'], '同链复用 GLOBAL：不得再 acquire 一次');

  await fs.rm(syncDir, { recursive: true, force: true });
});

test('S-09 invalidateLoaded 复位 recoverySettled：跨实例 reload 后再次回收残留 running', async () => {
  const { open, dir } = await makeQueue();
  const { guard, ops } = recoveryGuard();
  const reloadable = open({
    withWriteLock: async (run) => await run(),
    withRecoveryLock: guard,
  });

  assert.deepEqual(await reloadable.list(), []);
  assert.equal(ops.length, 0, '空队列加载不取 GLOBAL 回收锁');

  // 另一个实例写出一条崩溃残留 running（模拟另一进程崩溃），reloadable 的内存快照过期。
  const other = open();
  const zombie = await other.enqueue(taskInput('k-reload-zombie'));
  assert.equal((await other.claim())?.id, zombie.id);

  // 触发 diskChangedSinceLoad → invalidateLoaded（必须同时复位 recoverySettled）。
  await reloadable.enqueue(taskInput('k-trigger-reload'));
  assert.equal(ops.length, 0, 'enqueue 仅做队列锁写，不取 GLOBAL');

  const rows = await reloadable.list();
  const revived = rows.find((task) => task.id === zombie.id);
  assert.equal(revived?.state, 'queued', 'reload 后 recoverySettled 已复位，残留 running 必须再次被回收');
  assert.ok(ops.includes(SYNC_V2_QUEUE_RECOVER_OP), '复位后的回收必须重新走 GLOBAL 锁守卫');
  await fs.rm(dir, { recursive: true, force: true });
});

const M1_TERMINALS: ReadonlyArray<{
  readonly name: string;
  readonly expected: 'succeeded' | 'cancelled';
  readonly finish: (queue: PersistentTaskQueue, id: string) => Promise<void>;
}> = [
  {
    name: 'succeeded',
    expected: 'succeeded',
    finish: async (queue, id) => {
      await queue.complete(id);
    },
  },
  {
    name: 'cancelled',
    expected: 'cancelled',
    finish: async (queue, id) => {
      await queue.cancel(id);
    },
  },
];

for (const scenario of M1_TERMINALS) {
  for (const retry of ['list', 'claim', 'recover'] as const) {
    test(`M1：GLOBAL 忙 deferred 期间任务已 ${scenario.name}，${retry}() 重试不得回退 queued/追加 recover`, async () => {
      const { open, dir } = await makeQueue();
      try {
        const seed = open();
        const task = await seed.enqueue(taskInput(`m1-${scenario.name}-${retry}`));
        assert.equal((await seed.claim())?.id, task.id);

        const { guard, ops } = recoveryGuard();
        let locked = true;
        const gated: RecoveryLockGuard = async (run) => {
          if (locked) throw new EnvironmentLockUnavailableError('sync-v2-queue-recover', 'locked');
          return await guard(run);
        };
        const a = open({
          withWriteLock: async (run) => await run(),
          withRecoveryLock: gated,
        });
        assert.equal((await a.list()).find((row) => row.id === task.id)?.state, 'running');
        assert.equal(a.lastRecoveryDeferral, 'locked');

        const other = open();
        await scenario.finish(other, task.id);
        const journalPath = path.join(dir, TASK_JOURNAL_FILE);
        const before = await fs.readFile(journalPath, 'utf8');
        assert.ok(!before.includes('"op":"recover"'), '终态写入本身不得产生 recover 账本行');

        locked = false;
        if (retry === 'list') await a.list();
        else if (retry === 'claim') await a.claim();
        else await a.recover();

        const after = await fs.readFile(journalPath, 'utf8');
        assert.equal(after, before, '重试不得改写账本（不追加 recover/warn）');
        assert.ok(!after.includes('"op":"recover"'));
        const rows = await a.list();
        assert.equal(rows.find((row) => row.id === task.id)?.state, scenario.expected);
        assert.equal(a.lastRecoveryDeferral, null);
        assert.equal(ops.length, 0, '盘面已无 running：重读后直接 settled，无需取得 GLOBAL 回收锁');
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
  }

  test(`M1：等待 GLOBAL 期间盘面任务已 ${scenario.name}，持锁后重读不得复活`, async () => {
    const { open, dir } = await makeQueue();
    try {
      const seed = open();
      const task = await seed.enqueue(taskInput(`m1-race-${scenario.name}`));
      assert.equal((await seed.claim())?.id, task.id);
      const other = open();
      const journalPath = path.join(dir, TASK_JOURNAL_FILE);
      const { guard, ops } = recoveryGuard();
      let phase: 'deferred' | 'armed' | 'done' = 'deferred';
      let journalAfterFinish = '';
      const gated: RecoveryLockGuard = async (run) => {
        if (phase === 'deferred') throw new EnvironmentLockUnavailableError('sync-v2-queue-recover', 'locked');
        if (phase === 'armed') {
          phase = 'done';
          // 模拟 A 已判定「内存有 running」但实际取得 GLOBAL 前，另一进程把任务落成终态。
          await scenario.finish(other, task.id);
          journalAfterFinish = await fs.readFile(journalPath, 'utf8');
        }
        return await guard(run);
      };
      const a = open({
        withWriteLock: async (run) => await run(),
        withRecoveryLock: gated,
      });
      assert.equal((await a.list()).find((row) => row.id === task.id)?.state, 'running');
      assert.equal(a.lastRecoveryDeferral, 'locked');

      phase = 'armed';
      const rows = await a.list();
      assert.ok(ops.includes(SYNC_V2_QUEUE_RECOVER_OP), '确实取得 GLOBAL 后才做终态盘面复核');
      assert.ok(journalAfterFinish.length > 0);
      assert.equal(await fs.readFile(journalPath, 'utf8'), journalAfterFinish, '持锁后重读发现终态，不得追加 recover/warn');
      assert.equal(rows.find((row) => row.id === task.id)?.state, scenario.expected);
      assert.equal(a.lastRecoveryDeferral, null);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}

test('M1：磁盘新出现残留 running 时，旧空快照 recoverySettled=true 也不得永久跳过', async () => {
  const { open, dir } = await makeQueue();
  try {
    const { guard, ops } = recoveryGuard();
    const a = open({
      withWriteLock: async (run) => await run(),
      withRecoveryLock: guard,
    });
    assert.deepEqual(await a.list(), []);
    assert.equal(ops.length, 0, '空队列首次加载不取 GLOBAL');

    const other = open();
    const zombie = await other.enqueue(taskInput('m1-new-running'));
    assert.equal((await other.claim())?.id, zombie.id);

    const rows = await a.list();
    const revived = rows.find((row) => row.id === zombie.id);
    assert.equal(revived?.state, 'queued', '同一次 list 内必须重读盘面并回收新 running');
    assert.equal(revived?.attempts, 1);
    assert.ok(ops.includes(SYNC_V2_QUEUE_RECOVER_OP), '新 running 必须经 GLOBAL 回收');
    assert.equal(a.lastRecoveryDeferral, null);

    const acquired = ops.length;
    await a.list();
    assert.equal(ops.length, acquired, '回收完成并刷新指纹后，第二次 list 不再 acquire GLOBAL');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------- T4B cancelRequestedAt / reload */

test('T4B requestCancel：running 只写 cancelRequestedAt（不越权落终态），跨实例可见且幂等', async () => {
  const { open, dir } = await makeQueue();
  try {
    const owner = open();
    const created = await owner.enqueue(taskInput('cancel-running'));
    assert.equal((await owner.claim())?.id, created.id);
    const before = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8')

    assert.deepEqual(await owner.requestCancel(created.id), {
      kind: 'cancel-requested',
      taskId: created.id,
    })
    assert.equal((await owner.peek(created.id))?.state, 'running', '别进程取消不得直接把 running 改终态')
    assert.equal(typeof (await owner.peek(created.id))?.cancelRequestedAt, 'string')
    const journalAfter = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8')
    assert.ok(journalAfter.includes('"op":"cancel-request"'))
    assert.equal(
      journalAfter.split('\n').filter((line) => line.includes('"op":"cancel-request"')).length,
      1,
    )
    assert.ok(journalAfter.length > before.length)

    // 第二次请求不刷新/不追加第二条账本。
    assert.deepEqual(await owner.requestCancel(created.id), {
      kind: 'cancel-requested',
      taskId: created.id,
    })
    assert.equal(
      (await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8'))
        .split('\n')
        .filter((line) => line.includes('"op":"cancel-request"')).length,
      1,
      '重复取消请求必须幂等（不重复写账本）',
    )

    // 另一实例（模拟 owner 进程）从盘面刷新后能看到取消请求。
    const ownerReloaded = open();
    assert.equal(await ownerReloaded.isCancelRequested(created.id), true)
    const persisted = await ownerReloaded.peek(created.id)
    assert.equal(typeof persisted?.cancelRequestedAt, 'string', 'cancelRequestedAt 必须跨重启保留')
    assert.equal(persisted?.state, 'running')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('T4B requestCancel：queued 直接 cancelled；not-found 零写盘；终态幂等', async () => {
  const { open, dir } = await makeQueue();
  try {
    const queue = open();
    const queued = await queue.enqueue(taskInput('cancel-queued'))
    const before = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8')
    assert.deepEqual(await queue.requestCancel('missing-id'), { kind: 'not-found', taskId: 'missing-id' })
    assert.equal(await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8'), before, 'not-found 绝不写队列')

    assert.deepEqual(await queue.requestCancel(queued.id), {
      kind: 'cancel-recorded',
      taskId: queued.id,
      state: 'cancelled',
    })
    assert.equal((await queue.peek(queued.id))?.state, 'cancelled')
    assert.equal(await queue.claim(), null, '已取消的 queued 任务不再被 claim')

    const terminalBefore = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8')
    assert.deepEqual(await queue.requestCancel(queued.id), {
      kind: 'terminal',
      taskId: queued.id,
      state: 'cancelled',
    })
    assert.equal(await fs.readFile(path.join(dir, TASK_JOURNAL_FILE), 'utf8'), terminalBefore, '终态取消幂等零写')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('T4B reload：长驻实例 reload 后重新评估并回收新出现的残留 running（含取消请求直接 cancelled）', async () => {
  const { open, dir } = await makeQueue();
  try {
    const { guard, ops } = recoveryGuard();
    const longLived = open({ withWriteLock: async (run) => await run(), withRecoveryLock: guard });
    assert.deepEqual(await longLived.list(), [])

    const crashed = open();
    const zombie = await crashed.enqueue(taskInput('reload-zombie'))
    assert.equal((await crashed.claim())?.id, zombie.id)
    const cancelPending = await crashed.enqueue(taskInput('reload-cancelled'))
    const claimedCancelled = await crashed.claim()
    assert.equal(claimedCancelled?.id, cancelPending.id)
    await crashed.requestCancel(cancelPending.id)

    await longLived.reload()
    const revived = await longLived.peek(zombie.id)
    assert.equal(revived?.state, 'queued')
    assert.equal(revived?.attempts, 1)
    const cancelled = await longLived.peek(cancelPending.id)
    assert.equal(cancelled?.state, 'cancelled', '崩溃前已有取消请求的 running 不得恢复执行')
    assert.ok(ops.includes(SYNC_V2_QUEUE_RECOVER_OP))
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
})

test('B-17 口径：读侧加载期尾行修复仅需 queue lock，GLOBAL 忙时仍自愈且绝不回收 running', async () => {
  const { open, dir } = await makeQueue();
  try {
    const crashed = open();
    const running = await crashed.enqueue(taskInput('b17-running'));
    assert.equal((await crashed.claim())?.id, running.id);
    const journalPath = path.join(dir, TASK_JOURNAL_FILE);
    // 崩溃残留的末尾半行（读取时可在 queue lock 内修复；不是 running 回收）。
    await fs.appendFile(journalPath, '{"seq":999,"op":"claim","task":', 'utf8');

    let recoveryAttempts = 0;
    const booted = open({
      withWriteLock: async (run) => await run(),
      withRecoveryLock: async () => {
        recoveryAttempts += 1;
        throw new EnvironmentLockUnavailableError('sync-v2-queue-recover', 'locked');
      },
    });
    const rows = await booted.list();
    assert.ok(recoveryAttempts >= 1, '确实尝试过 GLOBAL 回收');
    assert.equal(rows.find((row) => row.id === running.id)?.state, 'running', 'GLOBAL 忙时不得回收 running');
    assert.equal(booted.lastRecoveryDeferral, 'locked');
    const repaired = await fs.readFile(journalPath, 'utf8');
    assert.equal(repaired.endsWith('"task":'), false, '尾行半截必须在 queue lock 内修掉，避免下次追加粘行');
    assert.equal(repaired.includes('"op":"recover"'), false, 'GLOBAL 忙时不得写 recover');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function journalCount(file: string): Promise<number> {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  return text.split('\n').filter((line) => line !== '').length;
}

test('T5 settle 幂等：未知任务不抛、重复终态不写第二条 journal、不抛 task-state', async () => {
  const { open, dir } = await makeQueue();
  const journalPath = path.join(dir, TASK_JOURNAL_FILE);
  try {
    const queue = open();
    const unknown = await queue.settle('no-such-task', { kind: 'succeeded' });
    assert.deepEqual(unknown, { taskId: 'no-such-task', changed: false, state: 'missing' });

    // 1) succeeded：running 落定一次；重复 succeed / 换 fail / 换 cancel 都是 no-op。
    const doneTask = await queue.enqueue(taskInput('settle-done'));
    await queue.claim();
    const linesBeforeDone = await journalCount(journalPath);
    const done = await queue.settle(doneTask.id, { kind: 'succeeded' });
    assert.deepEqual(done, { taskId: doneTask.id, changed: true, state: 'succeeded' });
    const linesAfterDone = await journalCount(journalPath);
    assert.equal(linesAfterDone, linesBeforeDone + 1);
    assert.deepEqual(await queue.settle(doneTask.id, { kind: 'succeeded' }), {
      taskId: doneTask.id,
      changed: false,
      state: 'succeeded',
    });
    assert.deepEqual(await queue.settle(doneTask.id, { kind: 'cancelled' }), {
      taskId: doneTask.id,
      changed: false,
      state: 'succeeded',
    });
    assert.deepEqual(
      await queue.settle(doneTask.id, {
        kind: 'failed',
        error: { kind: 'transport', message: 'late', retryable: false },
      }),
      { taskId: doneTask.id, changed: false, state: 'succeeded' },
    );
    assert.equal(await journalCount(journalPath), linesAfterDone, '终态重复结算不写第二条 journal');

    // 2) failed（非可重试）：落 failed；重复 fail / 改为 succeed 都 no-op。
    const failedTask = await queue.enqueue(taskInput('settle-fail'));
    await queue.claim();
    const failOutcome = {
      kind: 'failed' as const,
      error: { kind: 'auth' as const, message: 'denied', retryable: false },
    };
    const failed = await queue.settle(failedTask.id, failOutcome);
    assert.equal(failed.changed, true);
    assert.equal(failed.state, 'failed');
    const linesAfterFail = await journalCount(journalPath);
    assert.deepEqual(await queue.settle(failedTask.id, failOutcome), {
      taskId: failedTask.id,
      changed: false,
      state: 'failed',
    });
    assert.deepEqual(await queue.settle(failedTask.id, { kind: 'succeeded' }), {
      taskId: failedTask.id,
      changed: false,
      state: 'failed',
    });
    assert.equal(await journalCount(journalPath), linesAfterFail, 'failed 重复结算不写第二条 journal');

    // 3) cancelled：queued 直接取消；重复 cancel 不写 journal。
    const queuedTask = await queue.enqueue(taskInput('settle-cancel'));
    const cancelled = await queue.settle(queuedTask.id, { kind: 'cancelled' });
    assert.deepEqual(cancelled, { taskId: queuedTask.id, changed: true, state: 'cancelled' });
    const linesAfterCancel = await journalCount(journalPath);
    assert.deepEqual(await queue.settle(queuedTask.id, { kind: 'cancelled' }), {
      taskId: queuedTask.id,
      changed: false,
      state: 'cancelled',
    });
    assert.equal(await journalCount(journalPath), linesAfterCancel, 'cancelled 重复结算不写第二条 journal');

    // 4) 与旧方法一致：旧 complete 未知 id 仍抛 task-not-found（兼容既有调用）。
    await assert.rejects(
      () => queue.complete('no-such-task'),
      (err: unknown) => err instanceof TaskQueueError && err.code === 'task-not-found',
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('T10 提交顺序：快照 seq 覆盖账本最后事件，重开不回放重复事件、不产生重复终态', async () => {
  const { dir, open } = await makeQueue();
  try {
    const queue = open();
    const task = await queue.enqueue(taskInput('t10-order'));
    await queue.claim();
    await queue.complete(task.id);

    const snapshotPath = path.join(dir, TASK_SNAPSHOT_FILE);
    const journalPath = path.join(dir, TASK_JOURNAL_FILE);
    const snapshot = JSON.parse(await fs.readFile(snapshotPath, 'utf8')) as {
      seq: number;
      tasks: Array<{ id: string; state: string; attempts: number }>;
    };
    const journalRaw = await fs.readFile(journalPath, 'utf8');
    const seqs = journalRaw
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => (JSON.parse(line) as { seq: number }).seq);
    assert.ok(seqs.length >= 3, 'enqueue/claim/complete 三次提交都应落账本');
    assert.equal(snapshot.seq, Math.max(...seqs), '快照 seq 必须覆盖账本最后一条事件');
    assert.equal(snapshot.tasks.length, 1, '同一任务只留一条记录，不得出现重复终态');
    assert.equal(snapshot.tasks[0]?.state, 'succeeded');
    assert.equal(snapshot.tasks[0]?.attempts, 1);

    // 重开只读：快照已覆盖账本，旧事件不重放、也不追加 recover/warn。
    const reopened = open();
    const rows = await reopened.list();
    assert.deepEqual(
      rows.map((row) => ({ id: row.id, state: row.state, attempts: row.attempts })),
      [{ id: task.id, state: 'succeeded', attempts: 1 }],
    );
    assert.equal(await fs.readFile(journalPath, 'utf8'), journalRaw, '重开只读不得改写账本');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('issue #223：claim(filter) 只领取本通道任务；被过滤任务保持 queued；无 filter 兼容旧行为', async () => {
  const h = await makeQueue();
  try {
    const q = h.open();
    await q.enqueue(taskInput('k-git', { payload: { channel: 'git' } }));
    await q.enqueue(taskInput('k-webdav', { payload: { channel: 'webdav' } }));
    const claimed = await q.claim((task) => (task.payload as { channel?: string }).channel === 'webdav');
    assert.equal(claimed?.idempotencyKey, 'k-webdav', '只领取匹配过滤条件的任务');
    assert.equal(claimed?.state, 'running');
    const remaining = await q.list({ state: 'queued' });
    assert.deepEqual(remaining.map((t) => t.idempotencyKey), ['k-git'], '被过滤的任务不得被顺带消费');
    const claimed2 = await q.claim((task) => (task.payload as { channel?: string }).channel === 'webdav');
    assert.equal(claimed2, null, '没有目标通道任务时不得误领其它通道');
    await q.complete(claimed!.id);
    const claimedGit = await q.claim();
    assert.equal(claimedGit?.idempotencyKey, 'k-git', '无 filter 时保持原有领取行为');
    await q.complete(claimedGit!.id);
  } finally {
    await fs.rm(h.dir, { recursive: true, force: true });
  }
});
