/**
 * `planMigration`：零写入计划 + 四态结论。
 *
 * 这份测试的重点是**计划阶段一个字节都不许写**（dry-run 的判据是「字节完全一致」，不是「没报错」），
 * 以及读不出/损坏/目标冲突必须走 blocked，绝不降级成空状态继续迁移。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPlan, planMigration } from './plan.ts';
import type { PlanMigrationOptions } from './plan.ts';
import { readSnapshotFacts } from './v1-snapshots.ts';

const HASH_SKILLS = 'c'.repeat(64);
const HASH_PRESETS = 'e'.repeat(64);

async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-migrate-plan-'));
}

/** 目录树指纹：路径 ⇒ 内容 sha256（用于断言 dry-run 后字节完全一致）。 */
async function treeFingerprint(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs, rel);
      else out[rel] = createHash('sha256').update(await readFile(abs)).digest('hex');
    }
  }
  await walk(root, '');
  return out;
}

interface StateFixture {
  readonly sections?: Readonly<Record<string, string>>;
  readonly lastSnapshotId?: string | null;
  readonly ancestorId?: string | null;
  readonly deviceId?: string | null;
  readonly extra?: Readonly<Record<string, unknown>>;
}

async function writeState(syncDir: string, fixture: StateFixture = {}): Promise<void> {
  await mkdir(syncDir, { recursive: true });
  const sections: Record<string, { hash: string; updatedAt: string }> = {};
  for (const [section, hash] of Object.entries(fixture.sections ?? { skills: HASH_SKILLS })) {
    sections[section] = { hash, updatedAt: '2026-12-01T09:00:00.000Z' };
  }
  const state: Record<string, unknown> = {
    schemaVersion: 3,
    lastSyncAt: '2026-12-01T10:00:00.000Z',
    sections,
    transport: { type: 'git', ref: 'https://example.invalid/repo.git' },
    lastSnapshotId: fixture.lastSnapshotId === undefined ? 'snap-1' : fixture.lastSnapshotId,
    ancestorId: fixture.ancestorId === undefined ? '' : fixture.ancestorId,
    deviceId: fixture.deviceId === undefined ? 'dev-1' : fixture.deviceId,
    ...(fixture.extra ?? {}),
  };
  await writeFile(join(syncDir, 'sync-state.json'), JSON.stringify(state, null, 2), 'utf8');
}

interface SnapshotFixture {
  readonly id?: string;
  readonly sectionHashes?: Readonly<Record<string, string>>;
  readonly sectionIds?: readonly string[];
  readonly files?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly encrypted?: boolean;
}

async function writeSnapshot(dir: string, fixture: SnapshotFixture = {}): Promise<void> {
  await mkdir(dir, { recursive: true });
  const sectionIds = fixture.sectionIds ?? ['skills', 'agentPresets'];
  const sectionHashes = fixture.sectionHashes
    ?? { skills: HASH_SKILLS, agentPresets: HASH_PRESETS };
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({
    id: fixture.id ?? 'snap-1',
    createdAt: '2026-12-01T08:00:00.000Z',
    manifest: { schemaVersion: 1, sectionIds },
    sectionHashes,
  }, null, 2), 'utf8');
  const files = fixture.files ?? {
    'custom/skills': { 'alpha.md': '# alpha\n' },
    'agents/presets': { 'preset.json': '{}\n' },
  };
  for (const [prefix, entries] of Object.entries(files)) {
    for (const [rel, content] of Object.entries(entries)) {
      const target = join(dir, ...prefix.split('/'), ...rel.split('/'));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    }
  }
  if (fixture.encrypted === true) {
    await writeFile(join(dir, 'sections.encrypted.json'), JSON.stringify({ encrypted: { info: {}, data: 'x' } }), 'utf8');
  }
}

const HOME_BASE: Record<string, string> = { skills: 'skills', agentPresets: '.agent-presets' };

function baseOptions(syncDir: string, snapshotDirs: readonly string[]): PlanMigrationOptions {
  return {
    syncDir,
    snapshotDirs,
    groupId: 'group-1',
    providerId: 'git',
    deviceId: 'dev-1',
    homeBaseOf: (section) => HOME_BASE[section],
    now: () => new Date('2026-12-02T00:00:00.000Z'),
  };
}

test('nothing-to-migrate：v1 没有状态文件时不造产物、不写盘', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const plan = await planMigration(baseOptions(syncDir, []));
    assert.equal(plan.status, 'nothing-to-migrate');
    assert.equal(plan.doc, null);
    assert.deepEqual(plan.targets, []);
    assert.deepEqual(await treeFingerprint(root), {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('blocked/state-corrupt：状态读不出必须显式失败，不出半成品计划', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await mkdir(syncDir, { recursive: true });
    await writeFile(join(syncDir, 'sync-state.json'), '{ "schemaVersion": 3,', 'utf8');
    const plan = await planMigration(baseOptions(syncDir, []));
    assert.equal(plan.status, 'blocked');
    assert.equal(plan.doc, null);
    assert.deepEqual(plan.targets, []);
    assert.equal(plan.blockers[0]?.reason, 'state-corrupt');
    assert.match(plan.blockers[0]?.detail ?? '', /never degrade to an empty state/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ready：v1 三个分区 + 明文快照 → 交接文档 + v2 清单，dry-run 零字节变化', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir, {
      sections: { skills: HASH_SKILLS, agentPresets: HASH_PRESETS, prompts: 'f'.repeat(64) },
    });
    await writeSnapshot(snapDir);

    const before = await treeFingerprint(root);
    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    const after = await treeFingerprint(root);

    // dry-run 判据：执行前后字节完全一致（不是「没报错」）
    assert.deepEqual(after, before);

    assert.equal(plan.status, 'ready');
    assert.deepEqual(plan.blockers, []);
    assert.equal(plan.targets.length, 2);
    const stateTarget = plan.targets.find((target) => target.path.endsWith('migrated-state.json'));
    const manifestTarget = plan.targets.find((target) => target.path.endsWith('migrated-manifest.json'));
    assert.ok(stateTarget !== undefined);
    assert.ok(manifestTarget !== undefined);
    assert.equal(stateTarget.existedBefore, false);
    assert.equal(manifestTarget.existedBefore, false);

    // 基线出身与 generation（R-05 / R-11）
    assert.ok(plan.doc !== null);
    assert.equal(plan.doc.baseline?.provenance, 'v1-local-push');
    assert.equal(plan.doc.baseline?.generation, null);
    assert.equal(plan.doc.baseline?.ancestorGeneration, null);
    assert.deepEqual(plan.doc.tombstones, []);
    assert.equal(plan.doc.source.stateSha256.length, 64);
    assert.deepEqual(
      plan.warnings.map((warning) => warning.code).sort(),
      ['baseline-is-local-push', 'channel-settings-left-in-place', 'generation-unknown', 'tombstones-empty'],
    );

    // prompts 是 JSON 分区，v2 没有对象形态 ⇒ 必须如实进 rescan
    const promptsRescan = plan.rescanRequired.filter((item) => item.section === 'prompts');
    assert.equal(promptsRescan.length, 1);
    assert.equal(promptsRescan[0]?.reason, 'no-object-level-hash');

    // 清单：两个文件分区的对象都在，路径是 home 相对 POSIX 路径
    const manifestBytes = manifestTarget.bytes;
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as {
      generation: number;
      parentGeneration: number | null;
      objects: Record<string, { hash: string; kind: string }>;
      sections: Record<string, { objectCount: number }>;
    };
    assert.equal(manifest.generation, 1);
    assert.equal(manifest.parentGeneration, null);
    assert.deepEqual(Object.keys(manifest.objects).sort(), ['.agent-presets/preset.json', 'skills/alpha.md']);
    assert.match(manifest.objects['skills/alpha.md']?.hash ?? '', /^sha256:[0-9a-f]{64}$/);
    assert.equal(manifest.objects['skills/alpha.md']?.kind, 'file');
    assert.equal(manifest.sections['skills']?.objectCount, 1);

    const checks = checkPlan(plan);
    assert.ok(checks.every((check) => check.ok), JSON.stringify(checks.filter((check) => !check.ok)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ready：祖先副本可读时 baseline 出身记为 v1-ancestor-copy', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir, { ancestorId: 'snap-0' });
    await writeSnapshot(snapDir);
    const ancestorDir = join(root, 'snapshots', 'snap-0');
    await writeSnapshot(ancestorDir, {
      id: 'snap-0',
      sectionIds: ['skills'],
      sectionHashes: { skills: HASH_SKILLS },
      files: { 'custom/skills': { 'alpha.md': '# alpha\n' } },
    });

    const plan = await planMigration(baseOptions(syncDir, [snapDir, ancestorDir]));
    assert.equal(plan.status, 'ready');
    assert.equal(plan.doc?.baseline?.provenance, 'v1-ancestor-copy');
    assert.equal(plan.doc?.baseline?.ancestorSnapshotId, 'snap-0');
    assert.ok(!plan.warnings.some((warning) => warning.code === 'ancestor-copy-missing'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('warning/ancestor-copy-missing：记了 ancestorId 但目录缺失时如实告警', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir, { ancestorId: 'snap-gone' });
    await writeSnapshot(snapDir);
    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    assert.equal(plan.status, 'ready');
    assert.equal(plan.doc?.baseline?.provenance, 'v1-local-push');
    assert.ok(plan.warnings.some((warning) => warning.code === 'ancestor-copy-missing'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('加密快照没密码：不产出清单并记 rescan，但状态照常迁移', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir, { encrypted: true });
    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    assert.equal(plan.status, 'ready');
    assert.equal(plan.manifestPath, null);
    assert.equal(plan.targets.length, 1);
    assert.ok(plan.rescanRequired.some((item) => item.reason === 'encrypted-without-password'));
    assert.ok(plan.doc !== null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('身份缺失：不造空清单，记 manifest-identity-missing', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const plan = await planMigration({ ...baseOptions(syncDir, [snapDir]), groupId: null });
    assert.equal(plan.status, 'ready');
    assert.equal(plan.manifestPath, null);
    const rescan = plan.rescanRequired.find((item) => item.reason === 'manifest-identity-missing');
    assert.ok(rescan !== undefined);
    assert.match(rescan.detail, /groupId/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('blocked/target-conflict：目标已存在且字节不同时拒绝覆盖', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const target = join(syncDir, 'v2', 'migrated-state.json');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, '{"from":"another-tool"}\n', 'utf8');

    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    assert.equal(plan.status, 'blocked');
    assert.equal(plan.blockers[0]?.reason, 'target-conflict');
    assert.match(plan.blockers[0]?.detail ?? '', /never overwrites other artifacts/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('旧迁移产物（schema 属于本迁移器）不算 target-conflict：期望字节变化后按 ready 刷新', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir);
    const target = join(syncDir, 'v2', 'migrated-state.json');
    await mkdir(dirname(target), { recursive: true });
    // 上一次迁移写下的交接文档（本机自己的产物），但当前 v1 状态/快照已变 → 字节不同
    await writeFile(target, JSON.stringify({
      schema: 'dcm-sync-migrated-state',
      schemaVersion: 1,
      generatedAt: '2026-12-01T00:00:00.000Z',
      source: { statePath: join(syncDir, 'sync-state.json'), stateSha256: '0'.repeat(64), syncDir },
    }, null, 2), 'utf8');

    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    assert.equal(plan.status, 'ready', '自己的旧交接文档应可刷新，而不是永远 blocked');
    assert.equal(plan.blockers.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('blocked/unknown-section：快照声明了注册表不认识的分区时拒绝迁移', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await writeSnapshot(snapDir, {
      sectionIds: ['skills', 'future-thing'],
      sectionHashes: { skills: HASH_SKILLS, 'future-thing': 'a'.repeat(64) },
    });
    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.blockers.some((blocker) => blocker.reason === 'unknown-section'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('脱敏分区不进清单：字节已非本机原文，只记 rescan', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    await writeState(syncDir);
    await mkdir(snapDir, { recursive: true });
    await writeFile(join(snapDir, 'manifest.json'), JSON.stringify({
      id: 'snap-1',
      createdAt: '2026-12-01T08:00:00.000Z',
      manifest: {
        schemaVersion: 1,
        sectionIds: ['skills'],
        fileSectionRedactions: [{ section: 'skills', path: 'alpha.md', action: 'redacted' }],
      },
      sectionHashes: { skills: HASH_SKILLS },
    }, null, 2), 'utf8');
    await mkdir(join(snapDir, 'custom', 'skills'), { recursive: true });
    await writeFile(join(snapDir, 'custom', 'skills', 'alpha.md'), '# alpha\n', 'utf8');

    const plan = await planMigration(baseOptions(syncDir, [snapDir]));
    assert.equal(plan.status, 'ready');
    assert.equal(plan.manifestPath, null);
    assert.ok(plan.rescanRequired.some((item) => item.reason === 'redaction-may-alter-bytes'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
// ── WS-I closing: default home base (FILE_BASES) is load-bearing, not an injected guess ──
// Not injecting homeBaseOf must NOT degrade to "identity missing": file sections get real
// object paths, JSON sections keep their own reason code. Two different reasons, two states.

test('default home base: file section yields objects, JSON section reports no-object-level-hash', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    const snapDir = join(root, 'snapshots', 'snap-1');
    // prompts is a JSON section (no object form in v2); skills is a file section.
    await writeState(syncDir, { sections: { skills: HASH_SKILLS, prompts: 'f'.repeat(64) } });
    await writeSnapshot(snapDir, {
      sectionIds: ['skills'],
      sectionHashes: { skills: HASH_SKILLS },
      files: { 'custom/skills': { 'alpha.md': '# alpha\n' } },
    });

    const options: PlanMigrationOptions = {
      syncDir,
      snapshotDirs: [snapDir],
      groupId: 'group-1',
      providerId: 'git',
      deviceId: 'dev-1',
      now: () => new Date('2026-12-02T00:00:00.000Z'),
      // homeBaseOf deliberately omitted: the default must resolve from FILE_BASES.
    };
    const plan = await planMigration(options);
    assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
    assert.notEqual(plan.manifestPath, null);

    const manifestTarget = plan.targets.find((item) => item.path === plan.manifestPath);
    assert.ok(manifestTarget !== undefined);
    const manifest = JSON.parse(new TextDecoder().decode(manifestTarget.bytes)) as {
      objects: Record<string, { hash: string }>;
    };
    assert.deepEqual(Object.keys(manifest.objects), ['skills/alpha.md']);
    assert.match(manifest.objects['skills/alpha.md']?.hash ?? '', /^sha256:[0-9a-f]{64}$/);

    const reasons = plan.rescanRequired.map((item) => `${item.section ?? '*'}:${item.reason}`);
    assert.ok(reasons.includes('prompts:no-object-level-hash'), JSON.stringify(reasons));
    assert.ok(!reasons.some((item) => item.endsWith(':home-base-unknown')), JSON.stringify(reasons));
    assert.ok(!reasons.some((item) => item.startsWith('manifest-identity-missing')), JSON.stringify(reasons));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/* ── 按代际分流：别代快照目录（foreign）不得阻塞整次迁移 ─────────────── */

/** `src/core/backup.ts` 的备份快照形状（顶层键与 v1 同步快照完全不同）。 */
async function writeBackupSnapshot(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({
    schemaVersion: 1,
    snapshotId: 'backup-1',
    entryCount: 3,
    blobHashes: ['a'.repeat(64)],
    metadataHash: 'b'.repeat(64),
  }, null, 2), 'utf8');
}

test('foreign：真备份快照形状 + 裸 uuid 目录名 ⇒ 外来代际，不阻塞', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await writeState(syncDir, {});
    const v1Dir = join(root, 'snapshots', 'sync-good');
    await writeSnapshot(v1Dir);
    const foreignDir = join(root, 'snapshots', '0eb846d0-2eaa-4269-9e82-690f66a0f190');
    await writeBackupSnapshot(foreignDir);

    const facts = await readSnapshotFacts(foreignDir);
    assert.equal(facts.status, 'foreign', facts.detail ?? '');
    assert.equal(facts.sectionIds.length, 0);

    const plan = await planMigration(baseOptions(syncDir, [v1Dir, foreignDir]));
    assert.equal(plan.status, 'ready', JSON.stringify(plan.blockers));
    assert.deepEqual(plan.snapshots.map((item) => item.status).sort(), ['foreign', 'ok']);
    const foreignWarnings = plan.warnings.filter((item) => item.code === 'snapshot-foreign-generation');
    assert.equal(foreignWarnings.length, 1);
    assert.ok(foreignWarnings[0]?.detail.includes('not migrated, not deleted'), foreignWarnings[0]?.detail ?? '');
    assert.ok(!plan.blockers.some((item) => item.reason === 'snapshot-corrupt'), JSON.stringify(plan.blockers));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('foreign 反向自检：同形状但目录名带 sync- 前缀 ⇒ 仍判损坏并阻塞', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await writeState(syncDir, {});
    const dir = join(root, 'snapshots', 'sync-0eb846d0-2eaa-4269-9e82-690f66a0f190');
    await writeBackupSnapshot(dir);

    const facts = await readSnapshotFacts(dir);
    assert.equal(facts.status, 'corrupt', facts.detail ?? '');

    const plan = await planMigration(baseOptions(syncDir, [dir]));
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.blockers.some((item) => item.reason === 'snapshot-corrupt'), JSON.stringify(plan.blockers));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('corrupt：manifest.json 坏 JSON 仍报损坏并阻塞（现有行为不许退化）', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await writeState(syncDir, {});
    const dir = join(root, 'snapshots', 'sync-broken');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'manifest.json'), '{ not json', 'utf8');

    assert.equal((await readSnapshotFacts(dir)).status, 'corrupt');
    const plan = await planMigration(baseOptions(syncDir, [dir]));
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.blockers.some((item) => item.reason === 'snapshot-corrupt'), JSON.stringify(plan.blockers));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('corrupt：身份齐但 sectionHashes 值非字符串仍报损坏并阻塞', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await writeState(syncDir, {});
    const dir = join(root, 'snapshots', 'sync-bad-hash');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({
      id: 'snap-x',
      createdAt: '2026-12-01T08:00:00.000Z',
      manifest: { schemaVersion: 1, sectionIds: ['skills'] },
      sectionHashes: { skills: 42 },
    }), 'utf8');

    assert.equal((await readSnapshotFacts(dir)).status, 'corrupt');
    const plan = await planMigration(baseOptions(syncDir, [dir]));
    assert.equal(plan.status, 'blocked');
    assert.ok(plan.blockers.some((item) => item.reason === 'snapshot-corrupt'), JSON.stringify(plan.blockers));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('混合：2 条 v1 快照 + 1 条外来代际 ⇒ 不阻塞、三条都记账、warning 恰一条', async () => {
  const root = await makeRoot();
  try {
    const syncDir = join(root, 'sync');
    await writeState(syncDir, {});
    const first = join(root, 'snapshots', 'sync-a');
    const second = join(root, 'snapshots', 'sync-b');
    await writeSnapshot(first, { id: 'snap-a' });
    await writeSnapshot(second, { id: 'snap-b' });
    const foreignDir = join(root, 'snapshots', 'fd288d94-d5c6-4412-8864-2fbf27681279');
    await writeBackupSnapshot(foreignDir);

    const plan = await planMigration(baseOptions(syncDir, [first, second, foreignDir]));
    assert.notEqual(plan.status, 'blocked', JSON.stringify(plan.blockers));
    assert.equal(plan.snapshots.length, 3);
    assert.equal(plan.warnings.filter((item) => item.code === 'snapshot-foreign-generation').length, 1);
    assert.equal(plan.blockers.length, 0, JSON.stringify(plan.blockers));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
