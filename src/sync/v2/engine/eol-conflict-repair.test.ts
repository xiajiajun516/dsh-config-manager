/**
 * 换行假冲突修复工具（2026-12-17-git-byte-transparent-sync T3）。
 *
 * 真实 git 裸远端 + 真实 syncDir 布局：远端 blob 是 LF、祖先/归档是 CRLF、本机已删除。
 * 只有「仅换行差异」能进修复计划；真正内容不同的冲突绝不触碰。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hashBytes } from '../core/handlers/conflict.ts';
import { GIT_V2_DEFAULT_BRANCH, GitProvider } from '../providers/git-provider.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { ManifestV2, ObjectEntry, ObjectPath } from '../contracts.ts';
import { readManifestV2, writeManifestV2 } from '../model/manifest.ts';
import { baselineOriginFor, createBaselineStore, originBaselinePath } from './baseline-store.ts';
import { createSyncV2ConflictStore } from '../state/conflict-store.ts';
import { projectSectionDigest } from './landed-baseline.ts';
import { applyEolRepair, EolRepairError, planEolRepair } from './eol-conflict-repair.ts';
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const h = (bytes: Uint8Array): string => hashBytes(bytes);
const DETECTED_AT = '2026-12-17T21:20:03.137Z';
const CREATED_AT = '2026-12-17T20:30:30.877Z';

function makeManifest(
  generation: number,
  deviceId: string,
  providerId: string,
  rawEntries: Record<string, { hash: string; size: number }>,
): ManifestV2 {
  const objects: Record<ObjectPath, ObjectEntry> = {};
  for (const [path, entry] of Object.entries(rawEntries)) {
    objects[path] = { path, hash: entry.hash, size: entry.size, kind: 'file', sectionId: 'skills' };
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation,
    parentGeneration: generation > 1 ? generation - 1 : null,
    createdAt: CREATED_AT,
    deviceId,
    providerId,
    objects,
    tombstones: {},
    sections: { skills: projectSectionDigest(objects, [], false) } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write', 'delete'],
  };
}

interface Fixture {
  root: string;
  bare: string;
  syncDir: string;
  workdir: string;
  localDir: string;
  archiveDir: string;
  providerId: string;
}

async function buildFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'dcm-eol-repair-'));
  const bare = join(root, 'remote.git');
  execFileSync('git', ['init', '--bare', '-q', bare], { stdio: 'ignore' });
  const syncDir = join(root, 'sync');
  const workdir = join(syncDir, 'v2', 'work');
  const localDir = join(root, 'skills');
  const archiveDir = join(root, 'skills-archive');
  await mkdir(localDir, { recursive: true });
  await mkdir(join(archiveDir, 'sub'), { recursive: true });

  const crlf = enc('a\r\nb\r\n');
  const lf = enc('a\nb\n');
  const ancestorGenuine = enc('old-content\n');
  const remoteGenuine = enc('remote-changed\n');
  await writeFile(join(archiveDir, 'sub', 'crlf.txt'), crlf);
  await writeFile(join(archiveDir, 'sub', 'genuine.txt'), ancestorGenuine);

  const provider = new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    id: 'git:repair-fixture',
  });
  await provider.connect();
  const remoteManifest = makeManifest(1, 'dev-remote', provider.id, {
    // 远端 manifest 里 crlf.txt 记录的是过期 CRLF 哈希（现场真实形态：清单与实际 blob 不一致）
    'skills/sub/crlf.txt': { hash: h(crlf), size: crlf.byteLength },
    'skills/sub/genuine.txt': { hash: h(remoteGenuine), size: remoteGenuine.byteLength },
  });
  await provider.beginBatch();
  await provider.write('skills/sub/crlf.txt', lf);
  await provider.write('skills/sub/genuine.txt', remoteGenuine);
  await provider.write('manifest.json', writeManifestV2(remoteManifest));
  await provider.flushBatch('seed remote');

  const baseline = makeManifest(1, 'dev-local', provider.id, {
    'skills/sub/crlf.txt': { hash: h(crlf), size: crlf.byteLength },
    'skills/sub/genuine.txt': { hash: h(ancestorGenuine), size: ancestorGenuine.byteLength },
  });
  const origin = baselineOriginFor({ channel: 'git', repoUrl: bare, branch: 'auto', objectsRoot: 'objects' });
  await createBaselineStore({ syncDir, origin }).write('default', baseline);

  const conflicts = createSyncV2ConflictStore({ syncDir });
  await conflicts.record({
    path: 'skills/sub/crlf.txt',
    reason: 'delete-vs-modify',
    sectionId: 'skills',
    detectedAt: DETECTED_AT,
    ancestor: { hash: h(crlf), modifiedAt: null },
    local: { hash: null, modifiedAt: null },
    remote: { hash: h(lf), modifiedAt: null },
  });
  await conflicts.record({
    path: 'skills/sub/genuine.txt',
    reason: 'delete-vs-modify',
    sectionId: 'skills',
    detectedAt: DETECTED_AT,
    ancestor: { hash: h(ancestorGenuine), modifiedAt: null },
    local: { hash: null, modifiedAt: null },
    remote: { hash: h(remoteGenuine), modifiedAt: null },
  });
  return { root, bare, syncDir, workdir, localDir, archiveDir, providerId: provider.id };
}

function repairOptions(f: Fixture) {
  return {
    syncDir: f.syncDir,
    groupId: 'default',
    sectionId: 'skills' as const,
    workdir: f.workdir,
    repoUrl: f.bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    localDir: f.localDir,
    archiveDir: f.archiveDir,
  };
}

function remoteTree(bare: string): string[] {
  return execFileSync('git', ['--git-dir', bare, 'ls-tree', '-r', '--name-only', GIT_V2_DEFAULT_BRANCH], { encoding: 'utf8' })
    .split('\n').filter(Boolean).sort();
}

function remoteManifest(bare: string): ManifestV2 {
  const bytes = execFileSync('git', ['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/manifest.json`]);
  const parsed = readManifestV2(new Uint8Array(bytes));
  assert.equal(parsed.kind, 'ok');
  if (parsed.kind !== 'ok') throw new Error('remote manifest unreadable');
  return parsed.manifest;
}

test('dry-run：只把仅换行差异列为候选，真实内容差异跳过，且不写任何状态', async () => {
  const f = await buildFixture();
  try {
    const baselinePath = originBaselinePath(
      f.syncDir,
      'default',
      baselineOriginFor({ channel: 'git', repoUrl: f.bare, branch: 'auto', objectsRoot: 'objects' }),
    );
    const conflictsPath = join(f.syncDir, 'v2', 'conflicts.json');
    const baselineBefore = await readFile(baselinePath);
    const conflictsBefore = await readFile(conflictsPath);
    const remoteBefore = remoteTree(f.bare);
    const headBefore = execFileSync('git', ['--git-dir', f.bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH], { encoding: 'utf8' }).trim();

    const plan = await planEolRepair(repairOptions(f));

    assert.equal(plan.totalOpenConflicts, 2);
    assert.deepEqual(plan.candidates.map((c) => c.path), ['skills/sub/crlf.txt']);
    const candidate = plan.candidates[0];
    assert.equal(candidate?.remoteHash, h(enc('a\nb\n')));
    assert.equal(candidate?.manifestHash, h(enc('a\r\nb\r\n')), '记录清单与实际 blob 的哈希不一致');
    assert.equal(plan.manifestMismatchCount, 1);
    const skipped = plan.skipped.find((s) => s.path === 'skills/sub/genuine.txt');
    assert.equal(skipped?.reason, 'not-eol-only');

    assert.deepEqual(await readFile(baselinePath), baselineBefore, 'dry-run 不得修改基线');
    assert.deepEqual(await readFile(conflictsPath), conflictsBefore, 'dry-run 不得修改冲突库');
    assert.deepEqual(remoteTree(f.bare), remoteBefore, 'dry-run 不得修改远端树');
    assert.equal(
      execFileSync('git', ['--git-dir', f.bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH], { encoding: 'utf8' }).trim(),
      headBefore,
      'dry-run 不得产生远端提交',
    );
    assert.deepEqual(await readFile(join(f.localDir, 'sub', 'crlf.txt')).catch(() => null), null, 'dry-run 不得恢复本机文件');
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(f.root, { recursive: true, force: true });
  }
});

test('配置预检：工作副本身份的 objectsRoot 与推导值不一致时拒绝执行，绝不隔离改名工作副本', async () => {
  const f = await buildFixture();
  try {
    const identityPath = join(f.syncDir, 'v2', 'work-identity.json');
    const identity = JSON.parse(await readFile(identityPath, 'utf8')) as Record<string, unknown>;
    identity['objectsRoot'] = 'other-root/objects';
    await writeFile(identityPath, `${JSON.stringify(identity, null, 2)}\n`, 'utf8');
    const before = execFileSync('git', ['--git-dir', f.bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH], { encoding: 'utf8' }).trim();

    await assert.rejects(
      () => planEolRepair(repairOptions(f)),
      (err: unknown) => err instanceof EolRepairError && err.code === 'workdir-config-mismatch',
    );
    assert.ok(existsSync(f.workdir), 'workdir 必须保持原位，不得被隔离改名');
    assert.equal(
      execFileSync('git', ['--git-dir', f.bare, 'rev-parse', GIT_V2_DEFAULT_BRANCH], { encoding: 'utf8' }).trim(),
      before,
    );
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(f.root, { recursive: true, force: true });
  }
});

test('apply delete-remote：删除远端假冲突对象、推进清单/基线并关闭冲突，真实冲突保留', async () => {
  const f = await buildFixture();
  try {
    const result = await applyEolRepair({ ...repairOptions(f), direction: 'delete-remote' });
    assert.equal(result.repairedCount, 1);
    assert.deepEqual(result.paths, ['skills/sub/crlf.txt']);
    assert.ok(existsSync(result.snapshotDir));
    for (const file of ['conflicts.json', 'baseline.json', 'remote-manifest.json', 'meta.json', 'plan.json']) {
      assert.ok(existsSync(join(result.snapshotDir, file)), `快照缺文件 ${file}`);
    }

    const tree = remoteTree(f.bare);
    assert.equal(tree.includes('objects/skills/sub/crlf.txt'), false, '远端对象必须删除');
    assert.equal(tree.includes('objects/skills/sub/genuine.txt'), true, '真实冲突对象不得删除');
    const manifest = remoteManifest(f.bare);
    assert.equal(manifest.generation, 2);
    assert.equal(manifest.objects['skills/sub/crlf.txt'], undefined);
    assert.ok(manifest.tombstones['skills/sub/crlf.txt'] !== undefined, '删除必须留下墓碑');
    assert.equal(manifest.objects['skills/sub/genuine.txt']?.hash, h(enc('remote-changed\n')));

    const baseline = await createBaselineStore({
      syncDir: f.syncDir,
      origin: baselineOriginFor({ channel: 'git', repoUrl: f.bare, branch: 'auto', objectsRoot: 'objects' }),
    }).read('default');
    assert.ok(baseline !== null);
    assert.equal(baseline?.objects['skills/sub/crlf.txt'], undefined);
    assert.equal(baseline?.tombstones['skills/sub/crlf.txt'] !== undefined, true);
    assert.equal(baseline?.objects['skills/sub/genuine.txt']?.hash, h(enc('old-content\n')));

    const conflicts = createSyncV2ConflictStore({ syncDir: f.syncDir });
    assert.equal(await conflicts.get('skills/sub/crlf.txt'), null, '已修复冲突必须关闭');
    assert.ok((await conflicts.get('skills/sub/genuine.txt')) !== null, '真实内容冲突必须保留');
    assert.equal(existsSync(join(f.localDir, 'sub', 'crlf.txt')), false);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(f.root, { recursive: true, force: true });
  }
});

test('apply restore-local：按远端字节恢复本机、对齐基线与清单哈希并关闭冲突', async () => {
  const f = await buildFixture();
  try {
    const result = await applyEolRepair({ ...repairOptions(f), direction: 'restore-local' });
    assert.equal(result.repairedCount, 1);
    assert.ok(existsSync(result.snapshotDir));

    assert.deepEqual(
      new Uint8Array(await readFile(join(f.localDir, 'sub', 'crlf.txt'))),
      enc('a\nb\n'),
      '本机必须写入与远端 blob 完全相同的字节',
    );
    const manifest = remoteManifest(f.bare);
    assert.equal(manifest.generation, 2);
    assert.equal(manifest.objects['skills/sub/crlf.txt']?.hash, h(enc('a\nb\n')), '清单哈希必须等于实际 blob 哈希');
    assert.equal(manifest.tombstones['skills/sub/crlf.txt'], undefined);
    assert.equal(manifest.objects['skills/sub/genuine.txt']?.hash, h(enc('remote-changed\n')));
    assert.equal(
      remoteTree(f.bare).includes('objects/skills/sub/crlf.txt'),
      true,
      '恢复方向不得删除远端对象',
    );

    const baseline = await createBaselineStore({
      syncDir: f.syncDir,
      origin: baselineOriginFor({ channel: 'git', repoUrl: f.bare, branch: 'auto', objectsRoot: 'objects' }),
    }).read('default');
    assert.equal(baseline?.objects['skills/sub/crlf.txt']?.hash, h(enc('a\nb\n')));
    const conflicts = createSyncV2ConflictStore({ syncDir: f.syncDir });
    assert.equal(await conflicts.get('skills/sub/crlf.txt'), null);
    assert.ok((await conflicts.get('skills/sub/genuine.txt')) !== null);
  } finally {
    resetWorkdirLockChainsForTest();
    await rm(f.root, { recursive: true, force: true });
  }
});
