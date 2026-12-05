/**
 * P0-D 第二件回归（S1 / D1 / D2 / D4 / Q1 / Q2）：CLI `dcm backup` 并发锁与写入门。
 *
 * 覆盖：
 *  - GLOBAL 锁被占用（恢复/导出/另一实例）→ `dcm backup` 拒绝执行、exit 1、零产出；
 *  - 损坏/残留锁 → 拒绝执行、exit 1、不自动删锁（Q1）；
 *  - DSH 正在运行（running/*.json 心跳）→ 默认拒绝、exit 1、零产出（D4）；
 *  - 不提供 `--force` / `--allow-running` 旁路（Q2）；
 *  - SAFE MODE 激活下 `dcm backup` 仍成功（D2）；
 *  - `--dry-run` 零锁零写（持锁 + DSH 运行中也只打印计划并 exit 0）；
 *  - 串行备份可重复执行且结束后锁已释放。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseCli, runCli, type CliIo } from '../../src/cli/index.ts';
import { EnvironmentLockManager, OWNERSHIP_FILE } from '../../src/utils/env-lock.ts';
import { SAFE_MODE_MARKER, TRANSACTIONS_DIR } from '../../src/core/journal.ts';

function captureIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { log: (s) => out.push(s), error: (s) => err.push(s) },
    out,
    err,
  };
}

async function seedBackupHome(t: test.TestContext): Promise<{
  dir: string;
  home: string;
  dataRoot: string;
  exportsDir: string;
  locksDir: string;
}> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-backup-lock-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const dataRoot = path.join(home, 'dsh-config-manager');
  const exportsDir = path.join(dataRoot, 'exports');
  const locksDir = path.join(dataRoot, 'locks');
  await fs.mkdir(path.join(home, 'skills'), { recursive: true });
  await fs.writeFile(path.join(home, 'skills', 'a.md'), '# skill a\n', 'utf8');
  return { dir, home, dataRoot, exportsDir, locksDir };
}

async function listZips(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((f) => f.endsWith('.zip'));
  } catch {
    return [];
  }
}

test('T-BL-1 GLOBAL 锁被占用 → dcm backup 拒绝执行、exit 1、零产出', async (t) => {
  const { home, exportsDir, locksDir } = await seedBackupHome(t);
  const holder = new EnvironmentLockManager({
    locksDir, op: 'restore', target: 'snap-1', lockVersion: '0.1.0',
  });
  const acq = await holder.acquire({ op: 'restore', target: 'snap-1' });
  assert.equal(acq.state, 'ACQUIRED');
  assert.ok(acq.token !== null);

  try {
    const { io, err } = captureIo();
    const code = await runCli(['backup'], io, { DSH_HOME: home });
    assert.equal(code, 1, 'GLOBAL 锁被占用时 dcm backup 必须拒绝');
    assert.match(err.join('\n'), /拒绝执行/);
    assert.deepEqual(await listZips(exportsDir), [], '被拒绝时不得写出任何 zip');
  } finally {
    await holder.release(acq.token!).catch(() => undefined);
  }
});

test('T-BL-2 残留/损坏锁 → 拒绝执行、exit 1、零产出且不自动删锁（Q1）', async (t) => {
  const { home, exportsDir, locksDir } = await seedBackupHome(t);
  await fs.mkdir(locksDir, { recursive: true });
  const ownershipPath = path.join(locksDir, OWNERSHIP_FILE);
  await fs.writeFile(ownershipPath, 'not-json', 'utf8');

  const { io, err } = captureIo();
  const code = await runCli(['backup'], io, { DSH_HOME: home });
  assert.equal(code, 1);
  assert.match(err.join('\n'), /拒绝执行/);
  assert.deepEqual(await listZips(exportsDir), []);
  assert.equal(await fs.readFile(ownershipPath, 'utf8'), 'not-json', '损坏锁必须原样保留，绝不自动摘锁');
});

test('T-BL-3 D4：DSH 正在运行 → 默认拒绝、exit 1、零产出', async (t) => {
  const { home, dataRoot, exportsDir } = await seedBackupHome(t);
  const runningDir = path.join(dataRoot, 'running');
  await fs.mkdir(runningDir, { recursive: true });
  await fs.writeFile(path.join(runningDir, 'web.json'), JSON.stringify({
    schemaVersion: 1, name: 'web', pid: process.pid, port: 3099,
    startedAt: new Date().toISOString(), updatedAt: Date.now(),
  }), 'utf8');

  const { io, err } = captureIo();
  const code = await runCli(['backup'], io, { DSH_HOME: home });
  assert.equal(code, 1, 'DSH 运行时默认拒绝离线 backup');
  assert.match(err.join('\n'), /检测到 DSH 正在运行/);
  assert.deepEqual(await listZips(exportsDir), [], '拒绝时不得写出任何 zip');
});

test('T-BL-4 Q2：不提供 --force / --allow-running 旁路', () => {
  assert.equal(parseCli(['backup', '--force']).ok, false, '不得接受 --force');
  assert.equal(parseCli(['backup', '--allow-running']).ok, false, '不得接受 --allow-running');
});

test('T-BL-5 D2：SAFE MODE 激活下 dcm backup 仍成功（不受 SAFE MODE 阻断）', async (t) => {
  const { home, dataRoot, exportsDir } = await seedBackupHome(t);
  const marker = path.join(dataRoot, TRANSACTIONS_DIR, SAFE_MODE_MARKER);
  await fs.mkdir(path.dirname(marker), { recursive: true });
  await fs.writeFile(marker, `${JSON.stringify({ blocked: true, at: new Date().toISOString() })}\n`, 'utf8');

  const { io, out, err } = captureIo();
  const code = await runCli(['backup'], io, { DSH_HOME: home });
  assert.equal(code, 0, `SAFE MODE 下 backup 必须放行: ${err.join('\n')} | ${out.join('\n')}`);
  assert.equal((await listZips(exportsDir)).length, 1);
});

test('T-BL-6 --dry-run 零锁零写：持锁且 DSH 运行中也只打印计划并 exit 0', async (t) => {
  const { home, dataRoot, exportsDir, locksDir } = await seedBackupHome(t);
  const holder = new EnvironmentLockManager({
    locksDir, op: 'restore', target: 'snap-1', lockVersion: '0.1.0',
  });
  const acq = await holder.acquire({ op: 'restore', target: 'snap-1' });
  assert.equal(acq.state, 'ACQUIRED');
  assert.ok(acq.token !== null);

  const runningDir = path.join(dataRoot, 'running');
  await fs.mkdir(runningDir, { recursive: true });
  await fs.writeFile(path.join(runningDir, 'web.json'), JSON.stringify({
    schemaVersion: 1, name: 'web', pid: process.pid, port: 3099,
    startedAt: new Date().toISOString(), updatedAt: Date.now(),
  }), 'utf8');

  try {
    const { io, out } = captureIo();
    const code = await runCli(['backup', '--dry-run'], io, { DSH_HOME: home });
    assert.equal(code, 0, 'dry-run 零锁零写，应成功打印计划');
    assert.match(out.join('\n'), /备份计划/);
    assert.deepEqual(await listZips(exportsDir), []);
  } finally {
    await holder.release(acq.token!).catch(() => undefined);
  }
});

test('T-BL-7 串行备份可重复执行且锁已释放', async (t) => {
  const { home, exportsDir, locksDir } = await seedBackupHome(t);
  const { io } = captureIo();
  assert.equal(await runCli(['backup'], io, { DSH_HOME: home }), 0);
  assert.equal(fssync.existsSync(path.join(locksDir, OWNERSHIP_FILE)), false, '第一次备份后必须释放锁');
  assert.equal(await runCli(['backup'], io, { DSH_HOME: home }), 0);
  assert.equal(fssync.existsSync(path.join(locksDir, OWNERSHIP_FILE)), false, '第二次备份后必须释放锁');
  assert.equal((await listZips(exportsDir)).length, 2);
});

test('T-BL-8 源码守卫：backup-run.ts 走 runWithMutationLock（不传 isBlocked）+ readRunningInstances，且 index.ts 委托它', async () => {
  const backupRunSrc = (await fs.readFile(new URL('../../src/cli/backup-run.ts', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(backupRunSrc, /runWithMutationLock\(/, '必须经 runWithMutationLock 进 GLOBAL 锁');
  assert.doesNotMatch(backupRunSrc, /isBlocked\s*:/, 'D2：backup 不得传 isBlocked（SAFE MODE 下仍须可备份）');
  assert.match(backupRunSrc, /readRunningInstances\(controlRoots\)/, 'D4：必须检查 DSH 运行态');

  const cliIndexSrc = (await fs.readFile(new URL('../../src/cli/index.ts', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(cliIndexSrc, /executeGuardedOfflineBackup\(/, 'runBackup 非 dry-run 分支必须委托 executeGuardedOfflineBackup');
});
