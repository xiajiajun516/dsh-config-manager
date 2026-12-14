/**
 * Sync v1 → v2 主动迁移协调器单测（Phase 2）。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { probeAutoMigration, resetAutoMigration, runAutoMigration } from './auto-migrate.ts';
import type { AutoMigrationDiffPort, AutoMigrationRunPort } from './auto-migrate.ts';
import { MigrationError } from './types.ts';

async function makeTempSyncDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-auto-migrate-'));
}

async function seedV1State(syncDir: string): Promise<string> {
  const raw = JSON.stringify({
    schemaVersion: 3,
    deviceId: 'dev-a',
    lastSyncAt: '2026-12-13T12:00:00.000Z',
    lastSnapshotId: 'snap-1',
    ancestorId: 'snap-1',
    transport: { type: 'git', ref: 'https://github.com/acme/sync.git' },
    sections: {
      settings: { hash: 'sha256:' + 'a'.repeat(64), updatedAt: '2026-12-13T12:00:00.000Z' },
    },
  });
  await writeFile(join(syncDir, 'sync-state.json'), raw, 'utf8');
  return raw;
}

const gitConfig = async () => ({
  schemaVersion: 2 as const,
  transport: 'git' as const,
  git: { repoUrl: 'https://github.com/acme/sync.git' },
});

test('未配置或 Gist 通道 ⇒ probeAutoMigration 返回 not-needed', async () => {
  const syncDir = await makeTempSyncDir();
  try {
    await seedV1State(syncDir);
    const noCfg = await probeAutoMigration({ syncDir, readConfig: async () => null });
    assert.deepEqual(noCfg, { status: 'not-needed', reason: 'channel-unsupported' });

    const gistCfg = await probeAutoMigration({
      syncDir,
      readConfig: async () => ({ schemaVersion: 2, transport: 'gist', gist: { gistId: 'g1' } }),
    });
    assert.deepEqual(gistCfg, { status: 'not-needed', reason: 'channel-unsupported' });
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('纯 v1 环境 + 远端空仓：三段式 planId 校验 + 本机转化（保留原 v1）+ 触发远端首轮批量推送', async () => {
  const syncDir = await makeTempSyncDir();
  try {
    const v1Raw = await seedV1State(syncDir);
    const probe = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(probe.status, 'needed');
    assert.equal(probe.needsLocalMigration, true);
    assert.equal(probe.needsRemoteBootstrap, true);

    // 错 planId 必须以 plan-changed 拒绝（写操作三段式不变量）
    await assert.rejects(
      () => runAutoMigration({ syncDir, readConfig: gitConfig, sections: ['settings'] }, 'wrong-plan-id'),
      (err: unknown) => err instanceof MigrationError && err.detail === 'plan-changed',
    );

    const enqueuedCalls: Array<{ sections: readonly string[]; direction?: string }> = [];
    const diffPort: AutoMigrationDiffPort = {
      async previewDiff() {
        return [{ path: 'config/settings.json', class: 'local-only' }];
      },
    };
    const runPort: AutoMigrationRunPort = {
      async enqueue(intent) {
        enqueuedCalls.push({ sections: intent.sections, direction: intent.direction });
        return [{ id: 'task-1' }];
      },
      async runOnce() {
        await mkdir(join(syncDir, 'v2', 'baseline'), { recursive: true });
        await writeFile(join(syncDir, 'v2', 'baseline', 'default.json'), '{}', 'utf8');
        return { kind: 'ran', report: { failed: 0, retried: 0 } };
      },
    };

    const result = await runAutoMigration(
      { syncDir, readConfig: gitConfig, sections: ['settings', 'skills'], diffPort, runPort },
      probe.planId,
    );
    assert.equal(result.status, 'done');
    assert.equal(result.localMigrated, true);
    assert.equal(result.remoteBootstrapped, true);
    assert.equal(enqueuedCalls.length, 1);
    assert.equal(enqueuedCalls[0]?.direction, 'push');

    // 原 v1 sync-state.json 逐字节完好无损
    assert.equal(await readFile(join(syncDir, 'sync-state.json'), 'utf8'), v1Raw);

    // 幂等复查：完成后再次探测为 done
    const after = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(after.status, 'done');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('双机场景：远端已有他机 v2 对象时绝不盲目 push 覆盖，只完成本机转化', async () => {
  const syncDir = await makeTempSyncDir();
  try {
    await seedV1State(syncDir);
    const probe = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(probe.status, 'needed');

    let pushed = false;
    const diffPort: AutoMigrationDiffPort = {
      async previewDiff() {
        return [
          { path: 'config/settings.json', class: 'both' },
          { path: 'skills/from-other/SKILL.md', class: 'remote-only' },
        ];
      },
    };
    const runPort: AutoMigrationRunPort = {
      async enqueue() {
        pushed = true;
        return [];
      },
      async runOnce() {
        pushed = true;
        return { kind: 'ran', report: { failed: 0, retried: 0 } };
      },
    };

    const result = await runAutoMigration(
      { syncDir, readConfig: gitConfig, sections: ['settings'], diffPort, runPort },
      probe.planId,
    );
    assert.equal(result.status, 'done');
    assert.equal(result.localMigrated, true);
    assert.equal(result.remoteBootstrapped, false);
    assert.equal(result.remoteAlreadyPresent, true);
    assert.equal(pushed, false, '远端已有 v2 数据时严禁盲目覆盖推送');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('旧迁移产物 + v1 状态变化：不报 target-conflict，probe 回到 needed 并可刷新交接文档', async () => {
  const syncDir = await makeTempSyncDir();
  try {
    await seedV1State(syncDir);
    const first = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(first.status, 'needed');
    if (first.status !== 'needed') return;
    const firstRun = await runAutoMigration({ syncDir, readConfig: gitConfig, sections: ['settings'] }, first.planId);
    assert.equal(firstRun.status, 'done');
    const target = join(syncDir, 'v2', 'migrated-state.json');
    const before = await readFile(target, 'utf8');

    // v1 状态后来变化（lastSyncAt 推进）→ 重新计算的交接文档字节与旧目标不同
    await writeFile(join(syncDir, 'sync-state.json'), JSON.stringify({
      schemaVersion: 3,
      deviceId: 'dev-a',
      lastSyncAt: '2026-12-14T12:00:00.000Z',
      lastSnapshotId: 'snap-1',
      ancestorId: 'snap-1',
      transport: { type: 'git', ref: 'https://github.com/acme/sync.git' },
      sections: {
        settings: { hash: 'sha256:' + 'a'.repeat(64), updatedAt: '2026-12-14T12:00:00.000Z' },
      },
    }), 'utf8');

    const second = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(second.status, 'needed', '自己写过的交接文档应可刷新，不得卡在 blocked');
    if (second.status !== 'needed') return;
    const secondRun = await runAutoMigration({ syncDir, readConfig: gitConfig, sections: ['settings'] }, second.planId);
    assert.equal(secondRun.status, 'done');
    assert.equal(secondRun.localMigrated, true);
    const after = await readFile(target, 'utf8');
    assert.notEqual(after, before, '交接文档应刷新到最新 v1 状态');
    assert.equal(JSON.parse(after).lastSyncAt, '2026-12-14T12:00:00.000Z');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('损坏/冲突目标：probe 返回 blocked，resetAutoMigration 归档迁移目标但不删 v1 原文件', async () => {
  const syncDir = await makeTempSyncDir();
  try {
    const v1Raw = await seedV1State(syncDir);
    await mkdir(join(syncDir, 'v2'), { recursive: true });
    await writeFile(join(syncDir, 'v2', 'migrated-state.json'), '{broken-conflict', 'utf8');

    const blocked = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(blocked.status, 'blocked');
    assert.ok(blocked.blockers.length > 0);

    const reset = await resetAutoMigration(syncDir);
    assert.ok(reset.archivedFiles.length >= 1, '损坏目标必须先归档备份');
    assert.equal(await readFile(join(syncDir, 'sync-state.json'), 'utf8'), v1Raw, '原 v1 状态文件绝不删除');

    const recovered = await probeAutoMigration({ syncDir, readConfig: gitConfig });
    assert.equal(recovered.status, 'needed', '受控重置后可重新进入正常迁移');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
