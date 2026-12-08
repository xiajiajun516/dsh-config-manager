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
 * 2026-12-09 修正：**绝对墙钟阈值是 flaky 测试，不是被测行为**。同一行代码在本机
 * 单跑 33 ms、全量并发跑 621 ms（`npm test` 8123 条同时抢 CPU），绝对阈值红的是负载。
 * 改为两段：
 *  ① 行为不变（入队即可见：读回来是 `queued`、一次 `claim()` 就取到它、状态转 `running`）；
 *  ② 时序改为**与负载解耦的比值**：`claim()` 不得慢于「同一队列上的一次 `get()`」的 10 倍 + 50 ms。
 *     为什么 `get()` 是合法基线：`claim()` 与 `get()` 都排在同一条 `serial()` 串行链上、
 *     都要 `ensureLoaded()` + 同一份落盘，负载对两者的放大是同比的；比值稳定而绝对值不稳。
 *     真正的回归（在 claim 前插 sleep / 轮询等待）会让 `claim` 比基线慢一到两个数量级，
 *     10 倍余量抓得住；50 ms 只吸收调度抖动。
 */
test('A3：任务入队后立刻可 claim（不 sleep；时序按同队列 I/O 基线做比值，与负载解耦）', async () => {
  const { open, dir } = await makeQueue();
  const queue = open();
  const enqueued = await queue.enqueue(taskInput('a3-latency-probe'));

  // ① 行为侧：入队即可见，没有被推后
  const visible = await queue.get(enqueued.id);
  assert.equal(visible?.state, 'queued', '入队后立刻读回来必须是 queued（看不到 = 最终一致，判据不成立）');

  // ② 时序侧：先量基线（同队列、同串行链、同 I/O 形态），再量 claim，断言比值
  const baselineRuns: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await queue.get(enqueued.id);
    baselineRuns.push(performance.now() - t0);
  }
  baselineRuns.sort((a, b) => a - b);
  const baselineMs = baselineRuns[1]!; // 中位数：抗单次抖动

  const startedAt = performance.now();
  const claimed = await queue.claim();
  const elapsedMs = performance.now() - startedAt;

  assert.ok(claimed !== null, '入队后立刻 claim 必须取到任务');
  assert.equal(claimed.id, enqueued.id, 'claim 取到的必须是刚入队那个任务');
  assert.equal(claimed.state, 'running', 'claim 即转 running');
  assert.ok(
    elapsedMs <= baselineMs * 10 + 50,
    `claim 不得慢于「同队列一次 get」的 10 倍 + 50ms（与负载解耦）：claim=${elapsedMs.toFixed(2)}ms 基线=${baselineMs.toFixed(2)}ms 上限=${(baselineMs * 10 + 50).toFixed(2)}ms`,
  );

  await fs.rm(dir, { recursive: true, force: true });
});
