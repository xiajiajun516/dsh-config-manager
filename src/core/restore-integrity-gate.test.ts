/**
 * P0-3（F4-01）：恢复前完整性校验**缺省开启**。
 *
 * 判据面只有一件事：`planRestore` 不再依赖调用方传 `snapshotsRoot` 才校验。
 * 缺省推导 = `path.dirname(path.resolve(snapshotDir))`，两侧一律 resolve 到同一坐标系
 * （含 `..` 的相对写法不会把根指到兄弟目录 —— 不 resolve 会误拒，见 IG-03）。
 *
 * 口径（与 restore.ts:231-233 既有注释一致）：CORRUPT / INVALID / UNSAFE_PATH / WRONG_ENVIRONMENT
 * 拒绝计划；LEGACY_REQUIRES_CONFIRMATION 仍放行（旧快照无 manifest，完整性无从校验）。
 * 把 LEGACY 也改成硬拒属于另一个方案，会打碎 restore-failure-state.test.ts 的 core-F1/F2。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { computeMetadataHash } from './backup.ts';
import { planRestore } from './restore.ts';
import { sha256Hex } from '../utils/hashing.ts';
import type { Snapshot } from './types.ts';

const SNAP_ID = 'snap-ig-01';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-restore-gate-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

interface GateFixture {
  homeDir: string;
  snapshotDir: string;
}

/** 一份**可被完整性校验**的快照：manifest 齐全 + readiness READY + blob hash 对得上。 */
async function makeVerifiableSnapshot(root: string): Promise<GateFixture> {
  const homeDir = path.join(root, 'home');
  const snapshotDir = path.join(root, 'data', 'snapshots', SNAP_ID);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });

  await fs.writeFile(path.join(homeDir, 'a.yaml'), 'CURRENT-a', 'utf8');
  const blobBody = 'SNAP-a';
  await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', 'a'), blobBody, 'utf8');

  const snapshot: Snapshot = {
    id: SNAP_ID,
    createdAt: '2026-12-05T00:00:00.000Z',
    sourceZip: 'audit.zip',
    entries: [],
    status: 'done',
    readiness: 'READY',
    operationId: 'op-ig-01',
    ownerInstanceId: 'owner-ig-01',
    beforePlugins: [],
    hostFileBackups: [{ relPath: 'a.yaml', blobPath: 'blobs/host/a', existed: true }],
  };
  await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  await fs.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify({
    schemaVersion: 1,
    snapshotId: SNAP_ID,
    entryCount: 0,
    blobHashes: { 'blobs/host/a': sha256Hex(new TextEncoder().encode(blobBody)) },
    metadataHash: computeMetadataHash(snapshot),
  }, null, 2), 'utf8');
  return { homeDir, snapshotDir };
}

test('IG-01 corrupted blob + no snapshotsRoot => rejected with CORRUPT and zero writes', async (t) => {
  const root = workdir(t);
  const f = await makeVerifiableSnapshot(root);

  // 篡改 blob：hash 与 manifest 对不上 => verifySnapshot 判 CORRUPT（backup.ts blobHashMismatch）。
  await fs.writeFile(path.join(f.snapshotDir, 'blobs', 'host', 'a'), 'TAMPERED', 'utf8');

  const snapshotListingBefore = (await fs.readdir(f.snapshotDir)).sort();

  await assert.rejects(
    () => planRestore({ snapshotDir: f.snapshotDir, homeDir: f.homeDir, profile: 'web' }),
    (err: unknown) => {
      assert.ok(err instanceof Error, 'rejection must be an Error');
      // 只断言语言无关的判据 token：verdict 与出事的目标路径（错误文案本身走 i18n）
      assert.match(err.message, /CORRUPT/);
      assert.match(err.message, /blobs\/host\/a/);
      return true;
    },
    'a verifiable snapshot with a corrupted blob must be rejected even when the caller omits snapshotsRoot',
  );

  // 零写入：home 原封，快照目录条目不变（无 pre-restore / 无临时目录）
  assert.equal(await fs.readFile(path.join(f.homeDir, 'a.yaml'), 'utf8'), 'CURRENT-a');
  assert.deepEqual((await fs.readdir(f.snapshotDir)).sort(), snapshotListingBefore);
  assert.deepEqual(await fs.readdir(f.homeDir), ['a.yaml']);
});

/** 旧快照：只有 snapshot.json，无 manifest.json、无 readiness —— LEGACY 的常态形状。 */
async function makeLegacySnapshot(root: string, id: string, homeDir: string): Promise<string> {
  const snapshotDir = path.join(root, 'data', 'snapshots', id);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(homeDir, { recursive: true });
  await fs.writeFile(path.join(homeDir, 'b.yaml'), 'CURRENT-b', 'utf8');
  await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', 'b'), 'SNAP-b', 'utf8');
  const snapshot: Snapshot = {
    id,
    createdAt: '2026-12-05T00:00:00.000Z',
    sourceZip: 'audit.zip',
    entries: [],
    status: 'done',
    beforePlugins: [],
    hostFileBackups: [{ relPath: 'b.yaml', blobPath: 'blobs/host/b', existed: true }],
  };
  await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  return snapshotDir;
}

test('IG-02 legacy snapshot (no manifest, no readiness) still plans without snapshotsRoot', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  const snapshotDir = await makeLegacySnapshot(root, 'snap-ig-02', homeDir);

  const plan = await planRestore({ snapshotDir, homeDir, profile: 'web' });
  assert.equal(plan.snapshotId, 'snap-ig-02');
  assert.equal(
    plan.actions.filter((a) => a.kind === 'hostFileRestore').length,
    1,
    'legacy snapshots stay restorable: forced validation must not turn LEGACY into a hard rejection',
  );
});

test('IG-03 non-standard layout => explicit INVALID (never a silently green case)', async (t) => {
  const root = workdir(t);

  // 3a 显式传错根：snapshotDir 不在传入的根下面 => INVALID。
  // 缺省推导恒产单段 rel，这条分支只有「显式传错根」才可达 —— 靠缺省触发会绿得没有意义。
  const f = await makeVerifiableSnapshot(root);
  await assert.rejects(
    () => planRestore({
      snapshotDir: f.snapshotDir,
      snapshotsRoot: path.join(root, 'elsewhere'),
      homeDir: f.homeDir,
      profile: 'web',
    }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /INVALID/);
      return true;
    },
    'snapshotDir outside the supplied snapshotsRoot must be INVALID',
  );

  // 3b 卷根当 snapshotDir：dirname(根) === 根 => rel 为空 => INVALID（缺省路径下唯一的越界可达形态）
  await assert.rejects(
    () => planRestore({
      snapshotDir: path.parse(path.resolve(root)).root,
      homeDir: path.join(root, 'home-3b'),
      profile: 'web',
    }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /INVALID/);
      return true;
    },
    'a volume root can never be a snapshot dir',
  );
});

test('IG-03c snapshot dir itself is a symlink => UNSAFE_PATH (skipped where symlinks cannot be created)', async (t) => {
  const root = workdir(t);
  const snapshotsDir = path.join(root, 'data', 'snapshots');
  const target = path.join(root, 'real-snap');
  await fs.mkdir(snapshotsDir, { recursive: true });
  await fs.mkdir(target, { recursive: true });
  const link = path.join(snapshotsDir, 'snap-ig-03c');
  try {
    await fs.symlink(target, link, 'dir');
  } catch (error) {
    t.skip(`symlink unavailable on this host (${error instanceof Error ? error.message : String(error)}); `
      + 'POSIX: run `node --test src/core/restore-integrity-gate.test.ts` on Linux/macOS');
    return;
  }

  await assert.rejects(
    () => planRestore({ snapshotDir: link, homeDir: path.join(root, 'home-3c'), profile: 'web' }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /UNSAFE_PATH/);
      return true;
    },
    'a symlinked snapshot dir must be UNSAFE_PATH',
  );
});
