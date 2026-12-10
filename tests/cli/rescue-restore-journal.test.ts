/**
 * W3：救援台快照恢复（runSnapshotRestore）接入 durable journal 与 WAL 生命周期：
 *  1. 恢复全成功 → `transactions/completed/` 落盘 `COMMITTED` journal（含 restore 步骤与 snapshotId）；
 *  2. 恢复部分失败（如一文件成功、另一文件写入被 symlink:reject 拒绝）→ `transactions/active/` 留 `NEEDS_ATTENTION`（INV-RESTORE-007）；
 *  3. 环境锁或未收敛事务阻止写操作 → 返回 ok:false 且零写入。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runSnapshotRestore, type RescuePaths } from '../../src/cli/actions.ts';
import { JournalStore } from '../../src/core/journal.ts';
import { EnvironmentLockManager } from '../../src/utils/env-lock.ts';
import { sha256Hex } from '../../src/utils/hashing.ts';
import type { Snapshot } from '../../src/core/types.ts';

/**
 * blob 内容与其 `before.contentHash` 共用同一常量：四处 hash 一律 `sha256Hex(内容)` 现算，
 * 不写字面量 —— 谁改了 fixture 内容，hash 跟着变，不会留下对不上的假绿。
 */
const RESTORED_OK = 'RESTORED-OK\n';
const OK_BODY = 'OK-BODY\n';
const BAD_BODY = 'BAD-BODY\n';
const SHOULD_NOT_WRITE = 'SHOULD-NOT-WRITE\n';

async function withTmp(fn: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-rescue-journal-'));
  try {
    await fn(tmp);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

async function setupRescueEnv(tmp: string, snapshot: Snapshot, blobs: Record<string, string>): Promise<RescuePaths> {
  const homeDir = path.join(tmp, 'home');
  const dataDir = path.join(homeDir, 'dsh-config-manager');
  const snapshotsDir = path.join(dataDir, 'snapshots');
  const exportsDir = path.join(dataDir, 'exports');
  const locksDir = path.join(dataDir, 'locks');
  const snapDir = path.join(snapshotsDir, snapshot.id);
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(locksDir, { recursive: true });
  await fs.mkdir(exportsDir, { recursive: true });
  for (const [rel, body] of Object.entries(blobs)) {
    const abs = path.join(snapDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, body, 'utf8');
  }
  await fs.writeFile(path.join(snapDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  return {
    homeDir,
    dataDir,
    snapshotsDir,
    exportsDir,
    locksDir,
    controlRoots: [dataDir],
    profile: 'web',
    exporterVersion: '0.14.0',
  };
}

test('W3-1：救援台恢复成功 → transactions/completed 落盘 COMMITTED journal', async () => {
  await withTmp(async (tmp) => {
    const snapshot: Snapshot = {
      id: 'snap-w3-ok',
      createdAt: '2026-12-01T00:00:00.000Z',
      sourceZip: 'backup.zip',
      status: 'done',
      beforePlugins: [],
      hostFileBackups: [],
      entries: [
        { kind: 'file', adapter: 'skills', ref: 'a.md', before: { contentHash: sha256Hex(RESTORED_OK) }, existed: true, copiedTo: 'blobs/a', snapshotId: 'snap-w3-ok' },
      ],
    };
    const paths = await setupRescueEnv(tmp, snapshot, { 'blobs/a': RESTORED_OK });
    const out = await runSnapshotRestore(paths, 'snap-w3-ok');
    assert.equal(out.ok, true, `恢复应成功: ${out.message}`);
    assert.equal(await fs.readFile(path.join(paths.homeDir, 'skills/a.md'), 'utf8'), 'RESTORED-OK\n');

    const store = new JournalStore({ transactionsDir: path.join(paths.dataDir, 'transactions') });
    const active = await store.scanActive();
    assert.deepEqual(active, [], '成功恢复的 journal 应已迁出 active');
    const completedIds = await fs.readdir(path.join(paths.dataDir, 'transactions', 'completed'));
    assert.equal(completedIds.length, 1, 'transactions/completed 必须记录 1 条恢复 journal');
    const raw = JSON.parse(
      await fs.readFile(path.join(paths.dataDir, 'transactions', 'completed', completedIds[0]!), 'utf8'),
    ) as { state: string; snapshotId: string; operationType: string };
    assert.equal(raw.operationType, 'restore');
    assert.equal(raw.snapshotId, 'snap-w3-ok');
    assert.equal(raw.state, 'COMMITTED');
  });
});

test('W3-2：救援台恢复部分失败 → transactions/completed 落盘 NEEDS_ATTENTION journal 并 pin 快照', async () => {
  await withTmp(async (tmp) => {
    const snapshot: Snapshot = {
      id: 'snap-w3-partial',
      createdAt: '2026-12-01T00:00:00.000Z',
      sourceZip: 'backup.zip',
      status: 'done',
      beforePlugins: [],
      hostFileBackups: [],
      entries: [
        { kind: 'file', adapter: 'skills', ref: 'ok.md', before: { contentHash: sha256Hex(OK_BODY) }, existed: true, copiedTo: 'blobs/ok', snapshotId: 'snap-w3-partial' },
        { kind: 'file', adapter: 'skills', ref: 'bad.md', before: { contentHash: sha256Hex(BAD_BODY) }, existed: true, copiedTo: 'blobs/bad', snapshotId: 'snap-w3-partial' },
      ],
    };
    const paths = await setupRescueEnv(tmp, snapshot, {
      'blobs/ok': OK_BODY,
      'blobs/bad': BAD_BODY,
    });
    // 让目标盘面 bad.md 是目录：planRestore 视为存在文件照常生成动作，执行期读/写失败 ⇒ 部分失败
    await fs.mkdir(path.join(paths.homeDir, 'skills/bad.md'), { recursive: true });

    const out = await runSnapshotRestore(paths, 'snap-w3-partial');
    assert.equal(out.ok, false);
    assert.equal(out.code, 'partial');
    assert.equal(await fs.readFile(path.join(paths.homeDir, 'skills/ok.md'), 'utf8'), 'OK-BODY\n');

    const store = new JournalStore({ transactionsDir: path.join(paths.dataDir, 'transactions') });
    assert.deepEqual(await store.scanActive(), [], '已收敛为终态 NEEDS_ATTENTION 的 journal 移入 completed');
    const completedIds = await fs.readdir(path.join(paths.dataDir, 'transactions', 'completed'));
    assert.equal(completedIds.length, 1, 'transactions/completed 必须记录 1 条 NEEDS_ATTENTION journal');
    const raw = JSON.parse(
      await fs.readFile(path.join(paths.dataDir, 'transactions', 'completed', completedIds[0]!), 'utf8'),
    ) as { state: string; snapshotId: string };
    assert.equal(raw.state, 'NEEDS_ATTENTION', '部分失败终态必须是 NEEDS_ATTENTION，绝不写 COMMITTED');
    assert.equal(raw.snapshotId, 'snap-w3-partial');
    const pinned = await store.listReferencedSnapshotIds();
    assert.ok(pinned.has('snap-w3-partial'), 'NEEDS_ATTENTION 必须保护对应快照不被 prune');
  });
});

test('W3-3：GLOBAL 锁被占用时 runSnapshotRestore 拒绝且不写盘、不建 journal', async () => {
  await withTmp(async (tmp) => {
    const snapshot: Snapshot = {
      id: 'snap-w3-locked',
      createdAt: '2026-12-01T00:00:00.000Z',
      sourceZip: 'backup.zip',
      status: 'done',
      beforePlugins: [],
      hostFileBackups: [],
      entries: [
        { kind: 'file', adapter: 'skills', ref: 'a.md', before: { contentHash: sha256Hex(SHOULD_NOT_WRITE) }, existed: true, copiedTo: 'blobs/a', snapshotId: 'snap-w3-locked' },
      ],
    };
    const paths = await setupRescueEnv(tmp, snapshot, { 'blobs/a': SHOULD_NOT_WRITE });
    const holder = new EnvironmentLockManager({ locksDir: paths.locksDir, heartbeatIntervalMs: 60_000 });
    const acq = await holder.acquire({ op: 'export', target: 'bundle' });
    assert.equal(acq.state, 'ACQUIRED');
    try {
      const out = await runSnapshotRestore(paths, 'snap-w3-locked');
      assert.equal(out.ok, false);
      await assert.rejects(() => fs.stat(path.join(paths.homeDir, 'skills/a.md')));
      const store = new JournalStore({ transactionsDir: path.join(paths.dataDir, 'transactions') });
      assert.deepEqual(await store.scanActive(), []);
    } finally {
      if (acq.token !== null) await holder.release(acq.token);
      await holder.stopHeartbeatAndDrain();
    }
  });
});
