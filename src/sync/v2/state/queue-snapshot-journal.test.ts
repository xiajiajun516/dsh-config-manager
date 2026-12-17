/**
 * T10 / S-25：任务队列 `writeSnapshot` / journal 压缩顺序与崩溃恢复。
 *
 * 契约（本文件逐条钉住）：
 * 1. 提交顺序 = 账本先行（可回放事件）→ 快照原子落盘（提交点）→ 压缩账本（可降级重试）。
 * 2. 快照写失败：调用方收到失败；内存、seq、journal 全部回滚到提交前；磁盘无「仅内存有」的状态；
 *    重开看到的是提交前状态（未提交）。
 * 3. 快照成功但清 journal 失败：提交已生效，调用方收到**成功**；账本保留、重启回放得到相同任务集；
 *    下一次快照写后自动重试压缩。绝不再出现「报错但状态已生效」。
 * 4. 压缩必须发生在快照成功之后：快照失败时账本不得被清空。
 * 5. 快照/journal 两文件各种半写/错位组合崩溃后：可回放的恢复出同一任务集（无丢任务/无重复终态），
 *    真正的损坏显式报 `queue-corrupt`（绝不静默当空队列）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { AtomicHandle, AtomicIo } from '../../../utils/atomic-write.ts';
import { isENOENT } from '../../../utils/guards.ts';
import {
  PersistentTaskQueue,
  TASK_JOURNAL_COMPACT_LINES,
  TASK_JOURNAL_FILE,
  TASK_SNAPSHOT_FILE,
  TaskQueueError,
} from './task-queue.ts';
import type { PersistedSyncTask, TaskQueueOptions } from './task-queue.ts';
import type { SyncTask } from '../contracts.ts';

const BASE_MS = Date.parse('2026-12-03T10:00:00.000Z');

type EnqueueInput = Omit<SyncTask, 'id' | 'attempts' | 'state' | 'createdAt' | 'updatedAt'>;

function taskInput(idempotencyKey: string, over: Partial<EnqueueInput> = {}): EnqueueInput {
  return { kind: 'sync', groupId: 'g1', priority: 1, idempotencyKey, payload: {}, ...over };
}

// ── 故障注入 io（沿用 atomicWriteFile 既有的可注入 AtomicIo 设计） ──────────────

interface FaultState {
  failSnapshotWrite: boolean;
  failJournalCompaction: boolean;
  snapshotFailures: number;
  compactionFailures: number;
}

function newFaultState(): FaultState {
  return { failSnapshotWrite: false, failJournalCompaction: false, snapshotFailures: 0, compactionFailures: 0 };
}

function baseIo(): AtomicIo {
  return {
    async mkdir(dir, opts) {
      await fs.mkdir(dir, opts);
    },
    async lstat(target) {
      try {
        return await fs.lstat(target);
      } catch (error) {
        if (isENOENT(error)) return null;
        throw error;
      }
    },
    async stat(target) {
      try {
        return await fs.stat(target);
      } catch (error) {
        if (isENOENT(error)) return null;
        throw error;
      }
    },
    async realpath(target) {
      return await fs.realpath(target);
    },
    async open(target, flags, mode) {
      return (await fs.open(target, flags as 'wx', mode)) as unknown as AtomicHandle;
    },
    async rename(from, to) {
      await fs.rename(from, to);
    },
    async unlink(target) {
      await fs.unlink(target);
    },
    async copyFile(from, to, mode) {
      await fs.copyFile(from, to);
      if (mode !== undefined) await fs.chmod(to, mode);
    },
    async chmod(target, mode) {
      await fs.chmod(target, mode);
    },
    async fsyncDir() {
      // 测试环境不 fsync 目录（与 Windows 默认路径一致）
    },
    async sleep(ms) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    },
  };
}

function faultIo(faults: FaultState): AtomicIo {
  const base = baseIo();
  return {
    ...base,
    async rename(from, to) {
      const name = path.basename(to);
      if (faults.failSnapshotWrite && name === TASK_SNAPSHOT_FILE) {
        faults.snapshotFailures += 1;
        throw new Error('injected snapshot write failure');
      }
      if (faults.failJournalCompaction && name === TASK_JOURNAL_FILE) {
        faults.compactionFailures += 1;
        throw new Error('injected journal compaction failure');
      }
      await base.rename(from, to);
    },
  };
}

function openQueue(dir: string, faults: FaultState, over: Partial<TaskQueueOptions> = {}): PersistentTaskQueue {
  return new PersistentTaskQueue({
    dir,
    now: () => BASE_MS,
    random: () => 0.5,
    atomicIo: faultIo(faults),
    ...over,
  });
}

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-queue-order-'));
  try {
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function readFileOrNull(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (isENOENT(error)) return null;
    throw error;
  }
}

async function snapshotTasks(dir: string): Promise<PersistedSyncTask[]> {
  const raw = JSON.parse(await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE), 'utf8')) as {
    tasks: PersistedSyncTask[];
  };
  return raw.tasks;
}

async function journalLines(dir: string): Promise<string[]> {
  const text = (await readFileOrNull(path.join(dir, TASK_JOURNAL_FILE)))?.toString('utf8') ?? '';
  return text.split('\n').filter((line) => line !== '');
}

/**
 * 把账本填到压缩阈值之上（只追加 `warn` 行：合法事件、回放不改变任务状态，但计入行数）。
 * 返回填充后的总行数。
 */
async function inflateJournalPastThreshold(dir: string): Promise<number> {
  const journalPath = path.join(dir, TASK_JOURNAL_FILE);
  const existing = (await fs.readFile(journalPath, 'utf8')).split('\n').filter((line) => line !== '');
  let maxSeq = 0;
  let sampleTask: PersistedSyncTask | undefined;
  for (const line of existing) {
    const parsed = JSON.parse(line) as { seq: number; task: PersistedSyncTask };
    maxSeq = Math.max(maxSeq, parsed.seq);
    sampleTask = parsed.task;
  }
  assert.ok(sampleTask !== undefined, '账本里必须已有至少一条任务事件');
  const stripped: PersistedSyncTask = { ...sampleTask, payload: undefined };
  const filler: string[] = [];
  const needed = TASK_JOURNAL_COMPACT_LINES + 1 - existing.length;
  for (let index = 0; index < needed; index += 1) {
    filler.push(JSON.stringify({
      seq: maxSeq + index + 1,
      at: new Date(BASE_MS).toISOString(),
      op: 'warn',
      task: stripped,
      note: 'bulk-filler',
    }));
  }
  if (filler.length > 0) await fs.appendFile(journalPath, `${filler.join('\n')}\n`, 'utf8');
  return existing.length + filler.length;
}

// ── 1. 快照写失败：调用方失败、内存/盘面回滚、重开未提交 ───────────────────────

test('S-25 快照写失败：调用方收到失败，内存与磁盘回滚到提交前，重开无未提交状态', async () => {
  await withDir(async (dir) => {
    const faults = newFaultState();
    const queue = openQueue(dir, faults);
    const a = await queue.enqueue(taskInput('snapshot-fail-a'));
    const snapshotBefore = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));
    const journalBefore = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));

    faults.failSnapshotWrite = true;
    await assert.rejects(
      () => queue.enqueue(taskInput('snapshot-fail-b')),
      /injected snapshot write failure/,
    );
    assert.equal(faults.snapshotFailures, 1, '确实命中快照写失败点');

    // 内存已回滚：同一实例看不到未提交的 b。
    const sameInstance = await queue.list();
    assert.deepEqual(sameInstance.map((task) => task.id), [a.id], '失败提交不得留在内存');
    // 盘面逐字节回到提交前（账本行被截掉、快照旧文件未被替换）。
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE)), snapshotBefore);
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_JOURNAL_FILE)), journalBefore);
    assert.deepEqual(
      (await fs.readdir(dir)).filter((name) => name.endsWith('.tmp')),
      [],
      '失败的原子写不得遗留临时文件',
    );

    // 重开（新进程视角）：只有已提交的 a。
    faults.failSnapshotWrite = false;
    const reopened = openQueue(dir, faults);
    const rows = await reopened.list();
    assert.deepEqual(rows.map((task) => task.id), [a.id], '重开不得出现仅内存有过的状态');
    assert.equal(rows[0]?.state, 'queued');
  });
});

test('S-25 快照写失败（claim/complete）：先前状态保持且可重试成功', async () => {
  await withDir(async (dir) => {
    const faults = newFaultState();
    const queue = openQueue(dir, faults);
    const task = await queue.enqueue(taskInput('retry-claim'));
    const snapshotQueued = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));
    const journalQueued = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));

    faults.failSnapshotWrite = true;
    await assert.rejects(() => queue.claim(), /injected snapshot write failure/);
    assert.equal((await queue.list()).find((row) => row.id === task.id)?.state, 'queued', '失效 claim 不得留在内存');
    assert.equal((await queue.list()).find((row) => row.id === task.id)?.attempts, 0);
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE)), snapshotQueued);
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_JOURNAL_FILE)), journalQueued, 'claim 账本行必须回滚');

    faults.failSnapshotWrite = false;
    const claimed = await queue.claim();
    assert.equal(claimed?.id, task.id);
    assert.equal(claimed?.attempts, 1);
    const snapshotRunning = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));
    const journalRunning = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));

    faults.failSnapshotWrite = true;
    await assert.rejects(() => queue.complete(task.id), /injected snapshot write failure/);
    assert.equal((await queue.peek(task.id))?.state, 'running', '失效 complete 必须保持 running');
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE)), snapshotRunning);
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_JOURNAL_FILE)), journalRunning, 'complete 账本行必须回滚');

    // 撤销故障后重试成功；终态落盘且无重复记录。
    faults.failSnapshotWrite = false;
    await queue.complete(task.id);
    assert.equal((await queue.peek(task.id))?.state, 'succeeded');
    const reopened = openQueue(dir, faults);
    const rows = await reopened.list();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.state, 'succeeded');
    assert.equal(rows[0]?.attempts, 1);
  });
});

// ── 2. 快照成功但清 journal 失败：成功语义 + 可重放 + 重试压缩 ────────────────

test('S-25 快照成功但清 journal 失败：调用方成功、重启恢复相同任务集、后续写重试压缩', async () => {
  await withDir(async (dir) => {
    const faults = newFaultState();
    const seed = openQueue(dir, faults);
    const a = await seed.enqueue(taskInput('compact-fail'));
    const inflated = await inflateJournalPastThreshold(dir);
    assert.ok(inflated > TASK_JOURNAL_COMPACT_LINES);

    faults.failJournalCompaction = true;
    const queue = openQueue(dir, faults);
    const claimed = await queue.claim();
    assert.equal(claimed?.id, a.id, '清 journal 失败不得让已成功的 claim 报错');
    assert.ok(faults.compactionFailures >= 1, '确实命中 journal 压缩失败点');
    // 盘面：快照已是新状态（running），账本保留待下次压缩（回放会跳过 seq <= 快照 seq 的行）。
    const afterClaimSnapshot = await snapshotTasks(dir);
    assert.equal(afterClaimSnapshot[0]?.state, 'running');
    assert.equal(afterClaimSnapshot[0]?.attempts, 1);
    assert.ok((await journalLines(dir)).length > TASK_JOURNAL_COMPACT_LINES, '压缩失败时账本保留');

    await queue.complete(a.id);
    assert.equal((await queue.peek(a.id))?.state, 'succeeded');
    assert.equal((await snapshotTasks(dir))[0]?.state, 'succeeded');
    assert.ok((await journalLines(dir)).length > TASK_JOURNAL_COMPACT_LINES);

    // 重启（新实例）：任务集、终态与 attempts 与盘面完全一致，无丢任务/无重复终态。
    const reopened = openQueue(dir, newFaultState());
    const rows = await reopened.list();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, a.id);
    assert.equal(rows[0]?.state, 'succeeded');
    assert.equal(rows[0]?.attempts, 1);
    assert.equal(rows[0]?.state, 'succeeded', '不得出现第二条终态或回退');

    // 故障恢复后下一次提交重试压缩：账本被清空，盘面仍是完整状态。
    faults.failJournalCompaction = false;
    const b = await queue.enqueue(taskInput('compact-retry'));
    assert.equal(b.state, 'queued');
    assert.deepEqual(await journalLines(dir), [], '重试压缩成功后账本被清空');
    const afterRetry = await reopened.list();
    assert.deepEqual(
      afterRetry.map((task) => `${task.idempotencyKey}:${task.state}`).sort(),
      ['compact-fail:succeeded', 'compact-retry:queued'],
    );
    const fresh = openQueue(dir, newFaultState());
    assert.deepEqual(
      (await fresh.list()).map((task) => task.idempotencyKey).sort(),
      ['compact-fail', 'compact-retry'],
    );
  });
});

// ── 3. 压缩顺序：快照失败时绝不先清 journal ─────────────────────────────────

test('S-25 压缩顺序：快照写失败时账本不得被清空，恢复后状态与磁盘一致', async () => {
  await withDir(async (dir) => {
    const faults = newFaultState();
    const seed = openQueue(dir, faults);
    const a = await seed.enqueue(taskInput('order-check'));
    await inflateJournalPastThreshold(dir);
    const journalBefore = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));
    const snapshotBefore = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));

    faults.failSnapshotWrite = true;
    const queue = openQueue(dir, faults);
    await assert.rejects(() => queue.claim(), /injected snapshot write failure/);
    assert.equal(faults.snapshotFailures, 1);
    assert.equal(faults.compactionFailures, 0, '快照未成功时不得尝试压缩账本');
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_JOURNAL_FILE)), journalBefore, '账本必须原样保留');
    assert.deepEqual(await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE)), snapshotBefore, '快照不得被改写');

    // 内存回滚后 list/claim 与盘面一致（任务仍 queued、attempts 0）。
    const sameInstance = await queue.list();
    assert.equal(sameInstance[0]?.state, 'queued');
    assert.equal(sameInstance[0]?.attempts, 0);

    const reopened = openQueue(dir, newFaultState());
    const rows = await reopened.list();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, a.id);
    assert.equal(rows[0]?.state, 'queued');
    assert.equal(rows[0]?.attempts, 0);
  });
});

test('S-25 压缩成功后 list/claim 与盘面一致（快照为权威、账本清空）', async () => {
  await withDir(async (dir) => {
    const faults = newFaultState();
    const seed = openQueue(dir, faults);
    const a = await seed.enqueue(taskInput('compact-ok'));
    await inflateJournalPastThreshold(dir);

    const queue = openQueue(dir, faults);
    const claimed = await queue.claim();
    assert.equal(claimed?.id, a.id);
    assert.equal(claimed?.state, 'running');
    assert.deepEqual(await journalLines(dir), [], '压缩成功后账本清空');
    const diskRunning = await snapshotTasks(dir);
    assert.equal(diskRunning[0]?.state, 'running');
    assert.equal((await queue.peek(a.id))?.state, 'running');

    await queue.complete(a.id);
    const linesAfterComplete = await journalLines(dir);
    assert.equal(linesAfterComplete.length, 1, '压缩后新的终态事件只落一条');
    const diskDone = await snapshotTasks(dir);
    assert.equal(diskDone[0]?.state, 'succeeded');
    assert.equal(diskDone[0]?.attempts, 1);

    const sameInstance = await queue.list();
    assert.equal(sameInstance.length, 1);
    assert.equal(sameInstance[0]?.state, 'succeeded');
    const fresh = openQueue(dir, newFaultState());
    const freshRows = await fresh.list();
    assert.deepEqual(
      freshRows.map((task) => ({ id: task.id, state: task.state, attempts: task.attempts })),
      [{ id: a.id, state: 'succeeded', attempts: 1 }],
    );
    assert.equal(await fresh.claim(), null, '终态任务不得被再次 claim');
  });
});

// ── 4. 两文件各种半写/错位组合的崩溃恢复 ─────────────────────────────────────

interface CrashBaseline {
  readonly id: string;
  readonly snapshotQueued: Buffer;
  readonly snapshotClaimed: Buffer;
  readonly snapshotSucceeded: Buffer;
  readonly journalEnqueue: Buffer;
  readonly journalClaimed: Buffer;
  readonly journalCompleted: Buffer;
}

async function captureBaseline(): Promise<CrashBaseline> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-v2-queue-baseline-'));
  try {
    const queue = openQueue(dir, newFaultState());
    const task = await queue.enqueue(taskInput('crash-matrix'));
    const snapshotQueued = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));
    const journalEnqueue = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));
    const claimed = await queue.claim();
    assert.equal(claimed?.id, task.id);
    const snapshotClaimed = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));
    const journalClaimed = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));
    await queue.complete(task.id);
    const snapshotSucceeded = await fs.readFile(path.join(dir, TASK_SNAPSHOT_FILE));
    const journalCompleted = await fs.readFile(path.join(dir, TASK_JOURNAL_FILE));
    return {
      id: task.id,
      snapshotQueued,
      snapshotClaimed,
      snapshotSucceeded,
      journalEnqueue,
      journalClaimed,
      journalCompleted,
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

interface CrashCase {
  readonly name: string;
  readonly snapshot: (baseline: CrashBaseline) => Buffer | null;
  readonly journal: (baseline: CrashBaseline) => Buffer | null;
  readonly expect:
    | { readonly kind: 'tasks'; readonly state: SyncTask['state']; readonly attempts: number }
    | { readonly kind: 'corrupt' };
}

const PARTIAL_JOURNAL_TAIL = Buffer.from('{"seq":99,"at":"2026-12-03T10:00:01.000Z","op":"claim","task":{');

const CRASH_CASES: readonly CrashCase[] = [
  {
    name: '快照旧 + 账本新（账本已落、快照未写）→ 回放账本',
    snapshot: (b) => b.snapshotQueued,
    journal: (b) => b.journalClaimed,
    expect: { kind: 'tasks', state: 'queued', attempts: 1 },
  },
  {
    name: '快照新 + 账本旧（清账本前崩溃）→ 快照为准，旧行跳过',
    snapshot: (b) => b.snapshotClaimed,
    journal: (b) => b.journalEnqueue,
    expect: { kind: 'tasks', state: 'queued', attempts: 1 },
  },
  {
    name: '快照新 + 账本空（压缩已完成）',
    snapshot: (b) => b.snapshotClaimed,
    journal: () => Buffer.alloc(0),
    expect: { kind: 'tasks', state: 'queued', attempts: 1 },
  },
  {
    name: '快照缺失 + 账本完整 → 从账本重建',
    snapshot: () => null,
    journal: (b) => b.journalClaimed,
    expect: { kind: 'tasks', state: 'queued', attempts: 1 },
  },
  {
    name: '快照有效 + 账本尾行半截 → 截掉残行，快照保持',
    snapshot: (b) => b.snapshotQueued,
    journal: (b) => Buffer.concat([b.journalEnqueue, PARTIAL_JOURNAL_TAIL]),
    expect: { kind: 'tasks', state: 'queued', attempts: 0 },
  },
  {
    name: '快照缺失 + 账本完整 + 尾行半截 → 截残行后回放完整事件',
    snapshot: () => null,
    journal: (b) => Buffer.concat([b.journalClaimed, PARTIAL_JOURNAL_TAIL]),
    expect: { kind: 'tasks', state: 'queued', attempts: 1 },
  },
  {
    name: '快照已终态 + 账本旧（只有 enqueue/claim）→ 终态不得回退或重复',
    snapshot: (b) => b.snapshotSucceeded,
    journal: (b) => b.journalClaimed,
    expect: { kind: 'tasks', state: 'succeeded', attempts: 1 },
  },
  {
    name: '快照已终态 + 账本完整 → 忽略 seq <= 快照 seq 的旧终态行',
    snapshot: (b) => b.snapshotSucceeded,
    journal: (b) => b.journalCompleted,
    expect: { kind: 'tasks', state: 'succeeded', attempts: 1 },
  },
  {
    name: '快照已终态 + 账本缺失 → 快照独立可读',
    snapshot: (b) => b.snapshotSucceeded,
    journal: () => null,
    expect: { kind: 'tasks', state: 'succeeded', attempts: 1 },
  },
  {
    name: '快照半写（JSON 截断）+ 账本有效 → 显式 queue-corrupt，不当空队列',
    snapshot: (b) => b.snapshotQueued.subarray(0, Math.floor(b.snapshotQueued.length / 2)),
    journal: (b) => b.journalClaimed,
    expect: { kind: 'corrupt' },
  },
  {
    name: '快照空文件 + 账本有效 → 显式 queue-corrupt，不当空队列',
    snapshot: () => Buffer.alloc(0),
    journal: (b) => b.journalClaimed,
    expect: { kind: 'corrupt' },
  },
];

test('S-25 崩溃矩阵：snapshot/journal 各种半写与错位组合重开一致', async () => {
  const baseline = await captureBaseline();
  for (const crash of CRASH_CASES) {
    await withDir(async (root) => {
      const dir = path.join(root, 'v2');
      await fs.mkdir(dir, { recursive: true });
      const snapshotBytes = crash.snapshot(baseline);
      const journalBytes = crash.journal(baseline);
      const snapshotPath = path.join(dir, TASK_SNAPSHOT_FILE);
      const journalPath = path.join(dir, TASK_JOURNAL_FILE);
      if (snapshotBytes !== null) await fs.writeFile(snapshotPath, snapshotBytes);
      if (journalBytes !== null) await fs.writeFile(journalPath, journalBytes);

      const queue = openQueue(dir, newFaultState());
      if (crash.expect.kind === 'corrupt') {
        await assert.rejects(
          () => queue.list(),
          (error: unknown) => error instanceof TaskQueueError && error.code === 'queue-corrupt',
          `${crash.name}：损坏必须显式失败`,
        );
        // 失败路径零写入：两份文件字节保持原样。
        if (snapshotBytes !== null) assert.deepEqual(await fs.readFile(snapshotPath), snapshotBytes);
        if (journalBytes !== null) assert.deepEqual(await fs.readFile(journalPath), journalBytes);
        return;
      }

      const rows = await queue.list();
      assert.equal(rows.length, 1, `${crash.name}：任务集合不得丢/重`);
      assert.equal(rows[0]?.id, baseline.id);
      assert.equal(rows[0]?.state, crash.expect.state, `${crash.name}：状态`);
      assert.equal(rows[0]?.attempts, crash.expect.attempts, `${crash.name}：attempts`);

      // 再次重启：同一任务集、同一终态（无重复行/无永久 running）。
      const reopened = openQueue(dir, newFaultState());
      const second = await reopened.list();
      assert.deepEqual(
        second.map((task) => ({ id: task.id, state: task.state, attempts: task.attempts })),
        [{ id: baseline.id, state: crash.expect.state, attempts: crash.expect.attempts }],
        `${crash.name}：二次重启`,
      );
      assert.equal((await reopened.list({ state: 'running' })).length, 0, `${crash.name}：不得残留 running`);

      // 账本经过修复后每一行都必须是完整 JSON。
      const repairedJournal = await readFileOrNull(journalPath);
      if (repairedJournal !== null && repairedJournal.length > 0) {
        const text = repairedJournal.toString('utf8');
        assert.ok(text.endsWith('\n'), `${crash.name}：账本必须以完整行结尾`);
        for (const line of text.split('\n').filter((row) => row !== '')) {
          assert.doesNotThrow(() => JSON.parse(line), `${crash.name}：账本行必须完整`);
        }
      }
      // 快照仍可解析且不含重复任务 id。
      const diskTasks = await snapshotTasks(dir);
      assert.equal(new Set(diskTasks.map((task) => task.id)).size, diskTasks.length, `${crash.name}：快照无重复 id`);
    });
  }
});
