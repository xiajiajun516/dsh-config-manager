/**
 * R4-3：6 个崩溃切点真强杀验证（SIGKILL / TerminateProcess + 重启自愈 + 账本一致性）。
 *
 * 每个切点均由真实子进程执行至精确故障点，由父进程发送 `SIGKILL` 强杀（不执行任何 finally），
 * 先核对崩溃瞬间的磁盘半态不变量，再拉起全新进程重启自愈，核对队列、远端清单、本机基线与撤销账本全部一致：
 * 1. 写对象后强杀 → 远端有孤立对象、无清单、无基线；重启自愈后收敛成功
 * 2. 写清单前强杀 → 清单未写、基线未推进；重启自愈后收敛成功
 * 3. 写清单后写基线前强杀 → 远端清单已提交、本机基线尚无；重启自愈后无冲突补齐基线并完成任务
 * 4. 写基线后 queue.complete 前强杀 → 清单与基线均已落盘、任务仍 running；重启自愈后幂等收敛并标记 succeeded
 * 5. 撤销账本 .done 前强杀 → blob 与 .jsonl 已在盘面但缺 .done，重启后事务不可见（绝不做半撤）
 * 6. task-queue journal 半行强杀 → 重启首开自动修复截断尾行并回收僵尸 running 任务重新执行成功
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { baselineOriginFor, createBaselineStore } from '../src/sync/v2/engine/baseline-store.ts';
import { readManifestV2 } from '../src/sync/v2/model/manifest.ts';
import { SYNC_V2_MANIFEST_KEY } from '../src/sync/v2/providers/observe.ts';
import { createSyncV2Ledger } from '../src/sync/v2/state/ledger.ts';
import { PersistentTaskQueue } from '../src/sync/v2/state/task-queue.ts';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const WORKER_SCRIPT = join(HERE, 'helpers', 'sync-v2-crash-worker.ts');

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** 拉起子进程并在其抵达切点打印 `CUT_ARMED` 时立即 `SIGKILL` 强杀。 */
async function runAndKillAtCut(
  mode: string,
  syncDir: string,
  homeDir: string,
  remoteDir: string,
): Promise<void> {
  const child = spawn(process.execPath, [WORKER_SCRIPT, mode, syncDir, homeDir, remoteDir], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (c: Buffer) => {
    stderr += c.toString('utf8');
  });

  await new Promise<void>((resolveArmed, rejectArmed) => {
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectArmed(new Error(`${mode} timed out waiting for CUT_ARMED; stderr=${stderr}`));
    }, 10_000);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.includes('CUT_ARMED')) {
        clearTimeout(timer);
        resolveArmed();
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      rejectArmed(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      rejectArmed(new Error(`${mode} exited before CUT_ARMED (code=${code}); stderr=${stderr}`));
    });
  });

  // 真实操作系统级强杀（跳过所有 finally / cleanup）
  child.kill('SIGKILL');
  await new Promise<void>((resolveClose) => {
    child.on('close', () => resolveClose());
  });
}

interface RecoverResult {
  report: { claimed: number; succeeded: number; failed: number };
  baselineObjects: string[];
  tasks: { id: string; state: string }[];
}

async function runRecover(syncDir: string, homeDir: string, remoteDir: string): Promise<RecoverResult> {
  return await new Promise<RecoverResult>((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [WORKER_SCRIPT, 'recover', syncDir, homeDir, remoteDir], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf8');
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      if (code !== 0) {
        rejectPromise(new Error(`recover failed (code=${code}): ${stderr}`));
        return;
      }
      resolvePromise(JSON.parse(stdout.trim()) as RecoverResult);
    });
  });
}

async function withCrashDirs(fn: (dirs: { syncDir: string; homeDir: string; remoteDir: string }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'dshcm-crash-cut-'));
  try {
    await fn({
      syncDir: join(root, 'sync'),
      homeDir: join(root, 'home'),
      remoteDir: join(root, 'remote'),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('R4-3 Cut 1: 写对象后强杀 ⇒ 远端无清单、无基线；重启自愈后收敛一致', async () => {
  await withCrashDirs(async ({ syncDir, homeDir, remoteDir }) => {
    await runAndKillAtCut('cut1-after-object', syncDir, homeDir, remoteDir);

    // 崩溃瞬间：对象已写远端，但 manifest 与本机基线均未提交
    assert.equal(await exists(join(remoteDir, SYNC_V2_MANIFEST_KEY)), false, '清单未提交前绝不可存在');
    assert.equal(await createBaselineStore({ syncDir }).read('default'), null, '基线绝不可提前推进');

    // 重启自愈
    const recovered = await runRecover(syncDir, homeDir, remoteDir);
    assert.equal(recovered.report.succeeded, 1);
    assert.equal(recovered.baselineObjects.length, 1);
    assert.equal(recovered.tasks.every((t) => t.state === 'succeeded'), true);
    const manifestRaw = new Uint8Array(await readFile(join(remoteDir, SYNC_V2_MANIFEST_KEY)));
    const parsed = readManifestV2(manifestRaw);
    assert.equal(parsed.kind, 'ok');
    assert.equal(Object.keys(parsed.manifest.objects).length, 1);
  });
});

test('R4-3 Cut 2: 写清单前强杀 ⇒ 清单与基线均未写；重启自愈后收敛一致', async () => {
  await withCrashDirs(async ({ syncDir, homeDir, remoteDir }) => {
    await runAndKillAtCut('cut2-before-manifest', syncDir, homeDir, remoteDir);

    assert.equal(await exists(join(remoteDir, SYNC_V2_MANIFEST_KEY)), false);
    assert.equal(await createBaselineStore({ syncDir }).read('default'), null);

    const recovered = await runRecover(syncDir, homeDir, remoteDir);
    assert.equal(recovered.report.succeeded, 1);
    assert.equal(recovered.baselineObjects.length, 1);
    assert.equal(await exists(join(remoteDir, SYNC_V2_MANIFEST_KEY)), true);
  });
});

test('R4-3 Cut 3: 写清单后写基线前强杀 ⇒ 远端清单已在、本机基线为空；重启自愈无冲突补齐基线', async () => {
  await withCrashDirs(async ({ syncDir, homeDir, remoteDir }) => {
    await runAndKillAtCut('cut3-after-manifest-before-baseline', syncDir, homeDir, remoteDir);

    // 崩溃瞬间：远端清单已提交，本机基线尚未写盘
    assert.equal(await exists(join(remoteDir, SYNC_V2_MANIFEST_KEY)), true, '远端清单应已落盘');
    assert.equal(await createBaselineStore({ syncDir }).read('default'), null, '强杀前本机基线尚未写入');

    const recovered = await runRecover(syncDir, homeDir, remoteDir);
    assert.equal(recovered.report.succeeded, 1, '重启重跑应识别远端与本机同内容（in-sync）并无冲突成功');
    assert.equal(recovered.baselineObjects.length, 1, '重启后本机基线必须补齐');
    assert.equal(recovered.tasks.every((t) => t.state === 'succeeded'), true);
  });
});

test('R4-3 Cut 4: 写基线后 queue.complete 前强杀 ⇒ 清单与基线已落盘、任务仍未完成；重启自愈幂等完成', async () => {
  await withCrashDirs(async ({ syncDir, homeDir, remoteDir }) => {
    await runAndKillAtCut('cut4-after-baseline-before-complete', syncDir, homeDir, remoteDir);

    // 崩溃瞬间：远端清单与本机基线均已落盘，队列任务未 complete
    assert.equal(await exists(join(remoteDir, SYNC_V2_MANIFEST_KEY)), true);
    const baseBefore = await createBaselineStore({
      syncDir,
      origin: baselineOriginFor({
        channel: 'webdav',
        baseUrl: 'https://dav.example.com/sync/dsh-config-manager/objects',
      }),
    }).read('default');
    assert.ok(baseBefore !== null, '强杀前本机基线已落盘');

    const recovered = await runRecover(syncDir, homeDir, remoteDir);
    assert.equal(recovered.report.succeeded, 1, '重启自愈回收 running 任务后应幂等收敛');
    assert.equal(recovered.baselineObjects.length, 1);
    assert.equal(recovered.tasks.every((t) => t.state === 'succeeded'), true);
  });
});

test('R4-3 Cut 5: 写撤销账本 .done 前强杀 ⇒ 缺 .done 事务重启后完全不可见，绝不做半撤', async () => {
  await withCrashDirs(async ({ syncDir, homeDir, remoteDir }) => {
    await runAndKillAtCut('cut5-before-ledger-done', syncDir, homeDir, remoteDir);

    // 崩溃瞬间：.jsonl 已在盘面，但 .done 不存在
    assert.equal(await exists(join(syncDir, 'v2', 'ledger', 'tx-crash-cut5.jsonl')), true);
    assert.equal(await exists(join(syncDir, 'v2', 'ledger', 'tx-crash-cut5.done')), false);

    // 重启后账本读侧：缺 .done 整事务不可见
    const ledger = createSyncV2Ledger({ syncDir });
    assert.equal(await ledger.readRecords('tx-crash-cut5'), null, '缺 .done 的未提交事务必须返回 null');
    assert.deepEqual(await ledger.listCommittedTxIds(), [], '已提交列表绝不得包含未完成事务');
  });
});

test('R4-3 Cut 6: queue journal 半行强杀 ⇒ 重启自动修复尾行截断并回收僵尸 running 任务', async () => {
  await withCrashDirs(async ({ syncDir, homeDir, remoteDir }) => {
    await runAndKillAtCut('cut6-journal-half-line', syncDir, homeDir, remoteDir);

    // 新队列实例首开：自动修剪半行并回收僵尸 running → queued
    const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2') });
    const reclaimed = await queue.claim();
    assert.ok(reclaimed !== null, '半行截断 + 僵尸 running 必须自动自愈并可重新 claim');
    assert.equal(reclaimed.idempotencyKey, 'cut6:skills');
    assert.equal(reclaimed.state, 'running');
    await queue.complete(reclaimed.id);
    const done = await queue.get(reclaimed.id);
    assert.equal(done?.state, 'succeeded');
  });
});
