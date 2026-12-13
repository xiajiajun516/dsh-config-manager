/**
 * R4-4：双进程真锁验证（child_process.spawn 真实操作系统级双进程并发争抢）。
 *
 * 绝非单进程模拟：直接通过 `spawn(process.execPath, [workerPath, ...])` 拉起两个独立 Node 进程，
 * 共同指向同一 `syncDir`，验证：
 * 1. 严格互斥：进程 A 持 `EnvironmentLockManager` 锁期间，进程 B 对 v2 四域（task-queue / baseline / conflicts / ledger）
 *    的写请求全部被 `EnvironmentLockUnavailableError` 拦截，零泄漏落盘；进程 A 释放后进程 B 四域全部接续成功；
 * 2. 双进程并发争抢（hammer）：两个真实进程同时多轮读写四域状态，严格互斥、零 JSON/账本损坏、所有提交条目完整可读。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createBaselineStore } from '../src/sync/v2/engine/baseline-store.ts';
import { createSyncV2ConflictStore } from '../src/sync/v2/state/conflict-store.ts';
import { createSyncV2Ledger } from '../src/sync/v2/state/ledger.ts';
import { PersistentTaskQueue } from '../src/sync/v2/state/task-queue.ts';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const WORKER_SCRIPT = join(HERE, 'helpers', 'sync-v2-lock-worker.ts');

interface SpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runWorker(args: readonly string[]): Promise<SpawnResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [WORKER_SCRIPT, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

test('R4-4a: 双进程真锁互斥 — 进程 A 持锁时进程 B 四域写全被拒，释放后四域全部接续成功', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-dual-lock-a-'));
  try {
    // 1. 拉起真实进程 A 并等待它拿到 env-lock
    const holder = spawn(process.execPath, [WORKER_SCRIPT, 'hold', dir, 'procA'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let holderErr = '';
    holder.stderr.on('data', (c: Buffer) => {
      holderErr += c.toString('utf8');
    });

    const holderPid = await new Promise<number>((resolveLock, rejectLock) => {
      let buf = '';
      const timer = setTimeout(() => rejectLock(new Error(`holder timed out: ${holderErr}`)), 10_000);
      holder.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const m = /LOCKED:(\d+)/.exec(buf);
        if (m !== null && m[1] !== undefined) {
          clearTimeout(timer);
          resolveLock(Number(m[1]));
        }
      });
      holder.on('error', (err) => {
        clearTimeout(timer);
        rejectLock(err);
      });
      holder.on('close', (code) => {
        clearTimeout(timer);
        rejectLock(new Error(`holder exited early (${code}): ${holderErr}`));
      });
    });

    assert.notEqual(holderPid, process.pid, '进程 A 必须是独立 OS 子进程');

    try {
      // 2. 进程 A 持锁期间拉起真实进程 B 尝试写四域 ⇒ 必须全部被锁拒绝
      const blocked = await runWorker(['contend-all', dir, 'procB-blocked']);
      assert.equal(blocked.code, 0, `进程 B 应干净返回 JSON，stderr=${blocked.stderr}`);
      const blockedJson = JSON.parse(blocked.stdout.trim()) as {
        pid: number;
        results: Record<'queue' | 'baseline' | 'conflicts' | 'ledger', 'ok' | 'locked'>;
      };
      assert.notEqual(blockedJson.pid, holderPid, '进程 B 必须是另一独立 OS 子进程');
      assert.deepEqual(
        blockedJson.results,
        { queue: 'locked', baseline: 'locked', conflicts: 'locked', ledger: 'locked' },
        '进程 A 持锁期间，进程 B 对四域的写必须全部 fail-closed 拒写',
      );
    } finally {
      // 3. 通知进程 A 释放锁并等待干净退出
      holder.stdin.write('RELEASE\n');
      holder.stdin.end();
      const holderCode = await new Promise<number | null>((resolveExit) => {
        holder.on('close', (code) => resolveExit(code));
      });
      assert.equal(holderCode, 0, `进程 A 应正常释放并退出，stderr=${holderErr}`);
    }

    // 4. 锁释放后，进程 B 再次尝试写四域 ⇒ 必须全部成功落盘
    const unblocked = await runWorker(['contend-all', dir, 'procB-after']);
    assert.equal(unblocked.code, 0, `释放后进程 B 应成功，stderr=${unblocked.stderr}`);
    const unblockedJson = JSON.parse(unblocked.stdout.trim()) as {
      pid: number;
      results: Record<'queue' | 'baseline' | 'conflicts' | 'ledger', 'ok' | 'locked'>;
    };
    assert.deepEqual(
      unblockedJson.results,
      { queue: 'ok', baseline: 'ok', conflicts: 'ok', ledger: 'ok' },
      '锁释放后进程 B 四域写必须全部成功接续',
    );

    // 5. 父进程验证四域磁盘产物全部完好可读
    const queue = new PersistentTaskQueue({ dir: join(dir, 'v2') });
    assert.equal((await queue.list()).length, 1);
    const baseline = createBaselineStore({ syncDir: dir });
    assert.equal((await baseline.read('default'))?.deviceId, 'dev-procB-after');
    const conflicts = createSyncV2ConflictStore({ syncDir: dir });
    assert.ok((await conflicts.get('settings/procB-after.json')) !== null);
    const ledger = createSyncV2Ledger({ syncDir: dir });
    assert.deepEqual(await ledger.listCommittedTxIds(), ['tx-procB-after']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R4-4b: 双进程并发争抢（hammer）写 v2 四域状态 — 零损坏、无丢失提交', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshcm-dual-lock-b-'));
  const ROUNDS = 4;
  try {
    const [resA, resB] = await Promise.all([
      runWorker(['hammer', dir, 'pA', String(ROUNDS)]),
      runWorker(['hammer', dir, 'pB', String(ROUNDS)]),
    ]);

    assert.equal(resA.code, 0, `hammer pA 失败: ${resA.stderr}`);
    assert.equal(resB.code, 0, `hammer pB 失败: ${resB.stderr}`);

    const parsedA = JSON.parse(resA.stdout.trim()) as { pid: number; succeededRounds: number };
    const parsedB = JSON.parse(resB.stdout.trim()) as { pid: number; succeededRounds: number };
    assert.notEqual(parsedA.pid, parsedB.pid, '两个 hammer 必须是不同 OS 进程');
    assert.equal(parsedA.succeededRounds, ROUNDS);
    assert.equal(parsedB.succeededRounds, ROUNDS);

    // 验证四域全部零损坏且无丢失写入
    const queue = new PersistentTaskQueue({ dir: join(dir, 'v2') });
    const tasks = await queue.list();
    assert.equal(tasks.length, ROUNDS * 2, `两进程各入队 ${ROUNDS} 条任务，总计应为 ${ROUNDS * 2}`);

    const baseline = createBaselineStore({ syncDir: dir });
    const loadedBaseline = await baseline.read('default');
    assert.ok(loadedBaseline !== null, '基线文件不得损坏');

    const conflicts = createSyncV2ConflictStore({ syncDir: dir });
    const conflictList = await conflicts.list();
    assert.equal(conflictList.length, ROUNDS * 2, `两进程各记录 ${ROUNDS} 条冲突，零丢失`);

    const ledger = createSyncV2Ledger({ syncDir: dir });
    const txIds = await ledger.listCommittedTxIds();
    assert.equal(txIds.length, ROUNDS * 2, `两进程各提交 ${ROUNDS} 笔账本事务，零损坏零丢失`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
