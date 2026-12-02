/**
 * `executeMigration` / `rollbackMigration` / `verifyMigration`：写入、逐项校验、可回滚。
 *
 * 三条判据都在这份测试里落地：
 * - 执行前快照**落文件**（进程崩了也能回滚），不是内存里的对象；
 * - 回滚是**字节级**还原（原本存在的写回原字节、原本不存在的删掉），并逐项校验；
 * - 幂等：计划已 up-to-date 时执行零写入。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { executeMigration, rollbackMigration, verifyMigration } from './execute.ts';
import { planMigration } from './plan.ts';
import type { PlanMigrationOptions } from './plan.ts';
import { MigrationError } from './types.ts';

const HASH_SKILLS = 'c'.repeat(64);
const HASH_PRESETS = 'e'.repeat(64);

async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-migrate-exec-'));
}

async function writeState(syncDir: string): Promise<void> {
  await mkdir(syncDir, { recursive: true });
  await writeFile(join(syncDir, 'sync-state.json'), JSON.stringify({
    schemaVersion: 3,
    lastSyncAt: '2026-12-01T10:00:00.000Z',
    sections: {
      skills: { hash: HASH_SKILLS, updatedAt: '2026-12-01T09:00:00.000Z' },
      agentPresets: { hash: HASH_PRESETS, updatedAt: '2026-12-01T09:00:00.000Z' },
    },
    transport: { type: 'git', ref: 'https://example.invalid/repo.git' },
    lastSnapshotId: 'snap-1',
    ancestorId: '',
    deviceId: 'dev-1',
  }, null, 2), 'utf8');
}

async function writeSnapshot(dir: string): Promise<void> {
  await mkdir(join(dir, 'custom', 'skills'), { recursive: true });
  await mkdir(join(dir, 'agents', 'presets'), { recursive: true });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({
    id: 'snap-1',
    createdAt: '2026-12-01T08:00:00.000Z',
    manifest: { schemaVersion: 1, sectionIds: ['skills', 'agentPresets'] },
    sectionHashes: { skills: HASH_SKILLS, agentPresets: HASH_PRESETS },
  }, null, 2), 'utf8');
  await writeFile(join(dir, 'custom', 'skills', 'alpha.md'), '# alpha\n', 'utf8');
  await writeFile(join(dir, 'agents', 'presets', 'preset.json'), '{}\n', 'utf8');
}

function options(syncDir: string, snapDir: string): PlanMigrationOptions {
  return {
    syncDir,
    snapshotDirs: [snapDir],
    groupId: 'group-1',
    providerId: 'git',
    deviceId: 'dev-1',
    homeBaseOf: (section) => (section === 'skills' ? 'skills' : section === 'agentPresets' ? '.agent-presets' : null),
    now: () => new Date('2026-12-02T00:00:00.000Z'),
  };
}

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

test('applied：写入两个目标、逐项读回一致、重跑计划变 up-to-date', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const opts = options(syncDir, snapDir);
    const plan = await planMigration(opts);
    assert.equal(plan.status, 'ready');

    const run = await executeMigration(plan);
    assert.equal(run.status, 'applied');
    assert.equal(run.written.length, 2);
    assert.ok(run.checks.every((check) => check.ok), JSON.stringify(run.checks));

    const stateDoc = await readOrNull(join(syncDir, 'v2', 'migrated-state.json'));
    assert.ok(stateDoc !== null);
    const parsed = JSON.parse(stateDoc) as { schema: string; baseline: { generation: null } };
    assert.equal(parsed.schema, 'dcm-sync-migrated-state');
    assert.equal(parsed.baseline.generation, null);

    const verify = await verifyMigration(opts);
    assert.equal(verify.ok, true, JSON.stringify(verify.checks.filter((check) => !check.ok)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('幂等：已 up-to-date 时执行零写入', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const opts = options(syncDir, snapDir);

    const first = await executeMigration(await planMigration(opts));
    assert.equal(first.status, 'applied');
    const before = await readOrNull(join(syncDir, 'v2', 'migrated-state.json'));

    const secondPlan = await planMigration(opts);
    assert.equal(secondPlan.status, 'up-to-date');
    const second = await executeMigration(secondPlan);
    assert.equal(second.status, 'applied');
    assert.deepEqual(second.written, []);
    assert.equal(await readOrNull(join(syncDir, 'v2', 'migrated-state.json')), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('blocked 计划拒绝执行：抛 plan-not-ready，一个字节都不写', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await mkdir(syncDir, { recursive: true });
    await writeFile(join(syncDir, 'sync-state.json'), '{ broken', 'utf8');
    const plan = await planMigration(options(syncDir, join(root, 'snapshots', 'none')));
    assert.equal(plan.status, 'blocked');

    await assert.rejects(
      () => executeMigration(plan),
      (error: unknown) => error instanceof MigrationError && error.code === 'plan-not-ready',
    );
    assert.equal(await readOrNull(join(syncDir, 'v2', 'migrated-state.json')), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rollback：按事务快照字节级还原（存在的写回原字节、不存在的删掉）', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const txId = 'tx-fixture-1';
    const restorePath = join(root, 'tree', 'existing.json');
    const createdPath = join(root, 'tree', 'created.json');
    await mkdir(dirname(restorePath), { recursive: true });
    const previous = '{"before":"migration"}\n';
    await writeFile(restorePath, '{"after":"migration"}\n', 'utf8');
    await writeFile(createdPath, '{"created":"by-migration"}\n', 'utf8');

    const txDir = join(syncDir, 'v2', '.migration-tx');
    await mkdir(txDir, { recursive: true });
    await writeFile(join(txDir, `${txId}.json`), JSON.stringify({
      schema: 'dcm-sync-migration-tx',
      schemaVersion: 1,
      txId,
      takenAt: '2026-12-02T00:00:00.000Z',
      planStatus: 'ready',
      entries: [
        {
          path: restorePath,
          previousBase64: Buffer.from(previous, 'utf8').toString('base64'),
          previousSha256: createHash('sha256').update(previous).digest('hex'),
          targetSha256: createHash('sha256').update('{"after":"migration"}\n').digest('hex'),
        },
        {
          path: createdPath,
          previousBase64: null,
          previousSha256: null,
          targetSha256: createHash('sha256').update('{"created":"by-migration"}\n').digest('hex'),
        },
      ],
    }, null, 2), 'utf8');

    const result = await rollbackMigration(syncDir, txId);
    assert.equal(result.ok, true, JSON.stringify(result.checks));
    assert.equal(await readOrNull(restorePath), previous);
    assert.equal(await readOrNull(createdPath), null);
    // restored 记录「已按快照处置」的路径：写回原字节的 + 被删掉的都算
    assert.deepEqual([...result.restored].sort(), [createdPath, restorePath].sort());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rollback：找不到事务快照时失败，绝不「大概没写过就算了」', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await mkdir(syncDir, { recursive: true });
    await assert.rejects(
      () => rollbackMigration(syncDir, 'no-such-tx'),
      (error: unknown) => error instanceof MigrationError && error.code === 'rollback-failed',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('目标被目录占用时拒绝执行：抛 write-failed，不写任何字节', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const plan = await planMigration(options(syncDir, snapDir));
    assert.equal(plan.status, 'ready');

    // 计划之后把第一个目标路径变成一个目录：没有前像就没有回滚凭据，必须在写盘前拒绝
    await mkdir(join(syncDir, 'v2', 'migrated-state.json'), { recursive: true });

    await assert.rejects(
      () => executeMigration(plan),
      (error: unknown) => error instanceof MigrationError
        && error.code === 'write-failed'
        && error.detail === 'target-not-regular-file',
    );
    // 拒绝后第二个目标一个字节都不该出现
    assert.equal(await readOrNull(join(syncDir, 'v2', 'migrated-manifest.json')), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('已 applied 的迁移可按 run.txId 回滚：目标被删除、字节恢复', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const opts = options(syncDir, snapDir);

    const run = await executeMigration(await planMigration(opts));
    assert.equal(run.status, 'applied');
    assert.equal(run.txId.length, 16);
    assert.ok(await readOrNull(join(syncDir, 'v2', 'migrated-state.json')) !== null);

    const rollback = await rollbackMigration(syncDir, run.txId);
    assert.equal(rollback.ok, true, JSON.stringify(rollback.checks));
    assert.equal(await readOrNull(join(syncDir, 'v2', 'migrated-state.json')), null);
    assert.equal(await readOrNull(join(syncDir, 'v2', 'migrated-manifest.json')), null);
    // 回滚后计划回到 ready（产物确实不在了）
    assert.equal((await planMigration(opts)).status, 'ready');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
