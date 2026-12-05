/**
 * P1-8（恢复元数据）：快照采集 `mode`/`mtimeMs`，恢复时尽力写回（旧快照不 CORRUPT）。
 *
 * 三条硬线：
 *  1. `mode`/`mtimeMs` **绝不进** `computeMetadataHash`：0.13 时代没有这两个字段的旧快照、
 *     以及补录了这两个字段的快照，都必须照常通过 `verifySnapshot`；
 *  2. 真实磁盘上的 `createSnapshot` 采集 `mode`/`mtimeMs`，`planRestore` 透传到动作，
 *     `restore` 写回时还原 `mtimeMs`（POSIX 同时还原权限位，如 `0o600`）；
 *  3. `revertRestore` 把目标还原回恢复前的 `mtimeMs`/权限（且 `restore-plan.json` 不含明文内容）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fssync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { FileSnapshotStore, computeMetadataHash, createSnapshot, verifySnapshot } from './backup.ts';
import { planRestore, restore, revertRestore } from './restore.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { sha256Hex } from '../utils/hashing.ts';
import type { FileSystemFacade, HostContext, ImportPlan, Snapshot, SnapshotManifest } from './types.ts';

function workdir(t: test.TestContext): string {
  const dir = fssync.mkdtempSync(path.join(os.tmpdir(), 'dsh-cm-meta-'));
  t.after(() => fssync.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 真实磁盘 FileSystemFacade（用于端到端测 createSnapshot 读取 real stat mode/mtimeMs） */
function realDiskFs(root: string): FileSystemFacade {
  const resolve = (rel: string): string => (path.isAbsolute(rel) ? rel : path.join(root, rel));
  return {
    async readFile(rel) { return new Uint8Array(await fs.readFile(resolve(rel))); },
    async writeFile(rel, data) {
      const p = resolve(rel);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, data);
    },
    async exists(rel) {
      try { await fs.stat(resolve(rel)); return true; } catch { return false; }
    },
    async copy(from, to) {
      await fs.mkdir(path.dirname(resolve(to)), { recursive: true });
      await fs.copyFile(resolve(from), resolve(to));
    },
    async remove(rel) { await fs.rm(resolve(rel), { force: true }); },
    async mkdir(dir) { await fs.mkdir(resolve(dir), { recursive: true }); },
    async listRecursive(dir) {
      const base = resolve(dir);
      try {
        const entries = await fs.readdir(base, { recursive: true });
        return entries.map((e) => e.replace(/\\/g, '/'));
      } catch {
        return [];
      }
    },
  };
}

test('P1-8a 旧快照（无 mode/mtimeMs）及剥离后同 hash 口径均通过 verifySnapshot（绝不 CORRUPT）', async (t) => {
  const root = workdir(t);
  const snapshotsRoot = path.join(root, 'snapshots');
  const snapId = 'snap-legacy-013';
  const snapDir = path.join(snapshotsRoot, snapId);
  await fs.mkdir(path.join(snapDir, 'blobs', 'host'), { recursive: true });

  const skillBody = Buffer.from('# legacy skill\n', 'utf8');
  const settingsBody = Buffer.from('theme: dark\n', 'utf8');
  await fs.writeFile(path.join(snapDir, 'blobs', 's1'), skillBody);
  await fs.writeFile(path.join(snapDir, 'blobs', 'host', 'h1'), settingsBody);

  // 0.13 时代快照：没有任何 mode / mtimeMs 字段
  const legacySnapshot: Snapshot = {
    id: snapId,
    createdAt: '2026-01-01T00:00:00.000Z',
    sourceZip: 'legacy.zip',
    readiness: 'READY',
    beforePlugins: [],
    entries: [{
      kind: 'file',
      adapter: 'skills',
      ref: 'alpha/SKILL.md',
      before: { contentHash: sha256Hex(skillBody) },
      existed: true,
      copiedTo: 'blobs/s1',
      snapshotId: snapId,
    }],
    hostFileBackups: [{
      relPath: 'settings.yaml',
      blobPath: 'blobs/host/h1',
      existed: true,
    }],
  };

  // 用 0.13 当年的原始破坏性对象计算 metadataHash
  const legacyHash = sha256Hex(new TextEncoder().encode(JSON.stringify({
    entries: legacySnapshot.entries,
    hostFileBackups: legacySnapshot.hostFileBackups,
    beforePlugins: legacySnapshot.beforePlugins,
  })));

  const manifest: SnapshotManifest = {
    schemaVersion: 1,
    snapshotId: snapId,
    entryCount: 1,
    blobHashes: {
      'blobs/s1': sha256Hex(skillBody),
      'blobs/host/h1': sha256Hex(settingsBody),
    },
    metadataHash: legacyHash,
  };

  await fs.writeFile(path.join(snapDir, 'snapshot.json'), JSON.stringify(legacySnapshot, null, 2));
  await fs.writeFile(path.join(snapDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  assert.equal(computeMetadataHash(legacySnapshot), legacyHash, '老快照 hash 口径必须逐字节一致');
  assert.deepEqual(await verifySnapshot(snapshotsRoot, snapId), { ok: true });

  // 现在给同一快照补上 mode/mtimeMs（不改 manifest.json），metadataHash 仍必须完全相等且校验通过
  const withMeta: Snapshot = {
    ...legacySnapshot,
    entries: [{ ...legacySnapshot.entries[0]!, mode: 0o600, mtimeMs: 1700000000000 }],
    hostFileBackups: [{ ...legacySnapshot.hostFileBackups![0]!, mode: 0o600, mtimeMs: 1700000000000 }],
  };
  assert.equal(computeMetadataHash(withMeta), legacyHash, 'mode/mtimeMs 绝不允许影响 metadataHash');
  await fs.writeFile(path.join(snapDir, 'snapshot.json'), JSON.stringify(withMeta, null, 2));
  assert.deepEqual(await verifySnapshot(snapshotsRoot, snapId), { ok: true });
});

test('P1-8b createSnapshot 采集与 restore 还原 mtimeMs / mode，且 planRestore 透传权限位', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  const snapshotsRoot = path.join(root, 'snapshots');
  await fs.mkdir(path.join(homeDir, 'skills', 'demo'), { recursive: true });
  await fs.mkdir(path.join(homeDir, 'profiles', 'web'), { recursive: true });
  await fs.writeFile(path.join(homeDir, 'profiles', 'web', 'package.json'), JSON.stringify({ dependencies: {} }));

  const skillFile = path.join(homeDir, 'skills', 'demo', 'SKILL.md');
  const settingsFile = path.join(homeDir, 'settings.yaml');
  await fs.writeFile(skillFile, 'OLD-SKILL', 'utf8');
  await fs.writeFile(settingsFile, 'old: true\n', 'utf8');

  const expectedMtime = new Date('2025-01-15T12:00:00.000Z');
  await fs.utimes(skillFile, expectedMtime, expectedMtime);
  await fs.utimes(settingsFile, expectedMtime, expectedMtime);
  if (process.platform !== 'win32') {
    await fs.chmod(skillFile, 0o600);
    await fs.chmod(settingsFile, 0o600);
  }

  const ctx: HostContext = makeContext('win32', homeDir, 'web');
  ctx.fs = realDiskFs(homeDir);
  const plan: ImportPlan = {
    items: [{
      id: 'skills:demo/SKILL.md',
      adapter: 'skills',
      kind: 'Create',
      severity: 'info',
      description: 'overwrite skill',
      target: { adapter: 'skills', ref: 'demo/SKILL.md' },
    }],
    globalStrategy: 'merge',
    pathMappings: [],
    missingSecrets: [],
    needsRestart: false,
    estimatedActions: { skills: 1 } as ImportPlan['estimatedActions'],
  };

  const store = new FileSnapshotStore({ dir: snapshotsRoot });
  const snap = await createSnapshot({ ctx, plan, sourceZip: 'test.zip', store, adapters: [] });
  assert.deepEqual(await verifySnapshot(snapshotsRoot, snap.id), { ok: true });

  const skillEntry = snap.entries.find((e) => e.ref === 'demo/SKILL.md');
  assert.ok(skillEntry !== undefined);
  assert.equal(typeof skillEntry.mode, 'number');
  assert.ok(Math.abs((skillEntry.mtimeMs ?? 0) - expectedMtime.getTime()) < 2000, 'snapshot 必须记录文件 mtimeMs');
  const hostEntry = snap.hostFileBackups?.find((h) => h.relPath === 'settings.yaml');
  assert.ok(hostEntry?.mode !== undefined && hostEntry?.mtimeMs !== undefined, 'hostFileBackup 也必须记录元数据');

  // 模拟导入改写了文件内容、时间戳和权限
  await fs.writeFile(skillFile, 'NEW-SKILL', 'utf8');
  await fs.writeFile(settingsFile, 'new: true\n', 'utf8');
  const newerMtime = new Date('2026-10-10T08:00:00.000Z');
  await fs.utimes(skillFile, newerMtime, newerMtime);
  await fs.utimes(settingsFile, newerMtime, newerMtime);
  if (process.platform !== 'win32') {
    await fs.chmod(skillFile, 0o644);
    await fs.chmod(settingsFile, 0o644);
  }

  const snapshotDir = path.join(snapshotsRoot, snap.id);
  const restorePlan = await planRestore({ snapshotDir, homeDir, profile: 'web' });
  const fileAction = restorePlan.actions.find((a) => a.kind === 'fileRestore' && a.target === 'skills/demo/SKILL.md');
  assert.ok(fileAction !== undefined);
  assert.equal(fileAction.mode, skillEntry.mode);
  assert.equal(fileAction.mtimeMs, skillEntry.mtimeMs);

  const report = await restore({ snapshotDir, homeDir, profile: 'web' });
  assert.deepEqual(report.failed, []);
  assert.equal(await fs.readFile(skillFile, 'utf8'), 'OLD-SKILL');
  assert.equal(await fs.readFile(settingsFile, 'utf8'), 'old: true\n');

  const stSkill = await fs.stat(skillFile);
  const stSettings = await fs.stat(settingsFile);
  assert.ok(Math.abs(stSkill.mtimeMs - expectedMtime.getTime()) < 2000, 'restore 后 skill mtimeMs 必须还原');
  assert.ok(Math.abs(stSettings.mtimeMs - expectedMtime.getTime()) < 2000, 'restore 后 settings mtimeMs 必须还原');
  if (process.platform !== 'win32') {
    assert.equal(stSkill.mode & 0o777, 0o600);
    assert.equal(stSettings.mode & 0o777, 0o600);
  }
});

test('P1-8c planRestore 跨平台透传显式 0o600 mode，且 revertRestore 还原恢复前的 mtimeMs', async (t) => {
  const root = workdir(t);
  const homeDir = path.join(root, 'home');
  const snapshotsRoot = path.join(root, 'snapshots');
  const snapId = 'snap-explicit-mode';
  const snapshotDir = path.join(snapshotsRoot, snapId);
  await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
  await fs.mkdir(path.join(homeDir, 'profiles', 'web'), { recursive: true });
  await fs.writeFile(path.join(homeDir, 'profiles', 'web', 'package.json'), JSON.stringify({ dependencies: {} }));

  const snapBody = Buffer.from('snap-secret-config', 'utf8');
  await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', '1'), snapBody);
  const snapTime = new Date('2024-06-01T00:00:00.000Z').getTime();

  const snapshot: Snapshot = {
    id: snapId,
    createdAt: '2026-12-05T00:00:00.000Z',
    sourceZip: 'meta.zip',
    readiness: 'READY',
    beforePlugins: [],
    entries: [],
    hostFileBackups: [{
      relPath: 'settings.yaml',
      blobPath: 'blobs/host/1',
      existed: true,
      mode: 0o600,
      mtimeMs: snapTime,
    }],
  };
  const manifest: SnapshotManifest = {
    schemaVersion: 1,
    snapshotId: snapId,
    entryCount: 0,
    blobHashes: { 'blobs/host/1': sha256Hex(snapBody) },
    metadataHash: computeMetadataHash(snapshot),
  };
  await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2));
  await fs.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const target = path.join(homeDir, 'settings.yaml');
  await fs.writeFile(target, 'current-settings', 'utf8');
  const beforeRestoreTime = new Date('2025-11-11T11:11:11.000Z');
  await fs.utimes(target, beforeRestoreTime, beforeRestoreTime);

  const planned = await planRestore({ snapshotDir, homeDir, profile: 'web' });
  const act = planned.actions.find((a) => a.kind === 'hostFileRestore');
  assert.equal(act?.mode, 0o600, '无论什么平台，planRestore 都必须透传 0o600');

  await restore({ snapshotDir, homeDir, profile: 'web' });
  assert.ok(Math.abs((await fs.stat(target)).mtimeMs - snapTime) < 2000);

  const planRaw = await fs.readFile(path.join(snapshotDir, 'restore-plan.json'), 'utf8');
  assert.equal(planRaw.includes('current-settings'), false, 'restore-plan.json 不得包含文件内容');

  const rev = await revertRestore({ snapshotDir, homeDir, profile: 'web' });
  assert.deepEqual(rev.failed, []);
  assert.equal(await fs.readFile(target, 'utf8'), 'current-settings');
  assert.ok(Math.abs((await fs.stat(target)).mtimeMs - beforeRestoreTime.getTime()) < 2000, 'revertRestore 必须还原恢复前的 mtimeMs');
});
