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
  TASK_SNAPSHOT_FILE,
  TaskQueueError,
} from './task-queue.ts';
import type { TaskBackoffPolicy, TaskQueueOptions } from './task-queue.ts';
import type { SyncTask } from '../contracts.ts';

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

test('重启恢复：running 任务经 recover() 回到 queued，attempts 跨重启保留', async () => {
  const { open } = await makeQueue();
  const first = open();
  const enqueued = await first.enqueue(taskInput('k-restart'));
  const claimed = await first.claim();
  assert.equal(claimed?.id, enqueued.id);
  assert.equal(claimed?.state, 'running');

  // 模拟进程被杀：新实例读同一目录
  const second = open();
  const stillRunning = await second.list({ state: 'running' });
  assert.equal(stillRunning.length, 1, '重启后必须还能看见崩溃时在跑的任务');
  assert.equal(stillRunning[0]?.attempts, 1);

  await second.recover();
  assert.equal((await second.list({ state: 'running' })).length, 0);
  const requeued = await second.list({ state: 'queued' });
  assert.equal(requeued.length, 1);
  assert.equal(requeued[0]?.nextAttemptAt, undefined, '崩溃不是失败，不该继承退避');

  const reclaimed = await second.claim();
  assert.equal(reclaimed?.id, enqueued.id);
  assert.equal(reclaimed?.attempts, 2, 'attempts 必须跨重启累计');
});

test('重复入队合并：同 idempotencyKey 只留一条，优先级取更高、payload 取最新', async () => {
  const { open, clock } = await makeQueue();
  const queue = open();
  const first = await queue.enqueue(taskInput('same', { priority: 2, payload: { n: 1 } }));
  clock.now += 10;
  const second = await queue.enqueue(taskInput('same', { priority: 0, payload: { n: 2 }, providerId: 'p2' }));

  assert.equal(second.id, first.id, '合并不得新建任务');
  const all = await queue.list();
  assert.equal(all.length, 1);
  assert.equal(all[0]?.priority, 0, '优先级取更高（0 最高）');
  assert.deepEqual(all[0]?.payload, { n: 2 }, 'payload 取最新入队意图');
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

test('账本回放：快照丢失后仍能从 journal 重建 running 任务', async () => {
  const { dir, open } = await makeQueue();
  const first = open();
  const enqueued = await first.enqueue(taskInput('replay'));
  await first.claim();

  await fs.rm(path.join(dir, TASK_SNAPSHOT_FILE));
  const second = open();
  const rebuilt = await second.get(enqueued.id);
  assert.equal(rebuilt?.state, 'running', '快照丢了不代表事件丢了');
  assert.equal(rebuilt?.attempts, 1);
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
  const ok = await queue.enqueue(taskInput('ok', { payload: { blob: 'y'.repeat(8_192) } }));
  assert.equal(ok.state, 'queued', 'payload 不计入 1 KB 元数据上限');

  await assert.rejects(
    () => queue.enqueue(taskInput('binary', { payload: new Uint8Array([1, 2, 3]) })),
    (err: unknown) => err instanceof TaskQueueError && err.code === 'payload-binary',
  );
});
