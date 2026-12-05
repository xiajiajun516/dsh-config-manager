/**
 * P2-7 / F4-11 · F4-12：扫描断点续扫与 Exporter/Restore 超时及 AbortSignal 接线验证。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { listRecursiveFollowingLinks } from '../utils/recursive-walk.ts';
import { IoAbortedError, IoTimeoutError } from '../utils/io-control.ts';
import { collectBackupEntries } from './backup-plan.ts';
import { Exporter } from './exporter.ts';
import { restore } from './restore.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import type { ConfigAdapter, HostContext, Snapshot } from './types.ts';

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-io-ctrl-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('P2-7/F4-12 backup-plan & recursive-walk：支持 signal 中断与 resumeAfterRel 续扫其余条目', async () => {
  await withTmp(async (home) => {
    await fs.mkdir(path.join(home, 'skills', 'a'), { recursive: true });
    await fs.mkdir(path.join(home, 'skills', 'b'), { recursive: true });
    await fs.writeFile(path.join(home, 'skills', 'a', '1.md'), 'one', 'utf8');
    await fs.writeFile(path.join(home, 'skills', 'b', '2.md'), 'two', 'utf8');

    const full = await listRecursiveFollowingLinks(path.join(home, 'skills'), home);
    assert.deepEqual(full.paths, ['skills/a/1.md', 'skills/b/2.md']);

    // 传入游标 skills/a/1.md ⇒ 续扫只收集后面的 skills/b/2.md
    const resumedWalk = await listRecursiveFollowingLinks(path.join(home, 'skills'), home, {
      resumeAfterRel: 'skills/a/1.md',
    });
    assert.deepEqual(resumedWalk.paths, ['skills/b/2.md']);

    const resumedPlan = await collectBackupEntries(home, ['skills'], {
      resumeAfterRel: 'skills/a/1.md',
    });
    assert.deepEqual(resumedPlan.entries.map((e) => e.name), ['custom/skills/b/2.md']);

    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(
      () => collectBackupEntries(home, ['skills'], { signal: aborted.signal }),
      (err: unknown) => err instanceof IoAbortedError,
    );
  });
});

test('P2-7/F4-11 Exporter：支持 ioTimeoutMs 超时与 signal 中断（绝不吞成 sectionFailed）', async () => {
  await withTmp(async (tmp) => {
    const ctx = makeContext('linux', '/home/alice');
    const stalledAdapter: ConfigAdapter = {
      id: 'settings',
      displayName: 'Settings',
      defaultIncluded: true,
      portability: 'portable',
      export() { return new Promise(() => undefined); },
      async validate() { return { valid: true, issues: [] }; },
      async analyzeImport() { return []; },
      async applyItem() { return { ok: true }; },
    };
    await assert.rejects(
      () => new Exporter({ ctx: ctx as HostContext, adapters: [stalledAdapter] }).export({
        includeSecrets: false,
        only: ['settings'],
        outPath: path.join(tmp, 'timeout.zip'),
        ioTimeoutMs: 25,
      }),
      (err: unknown) => err instanceof IoTimeoutError && err.code === 'IO_TIMEOUT',
    );

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => new Exporter({ ctx: ctx as HostContext, adapters: [stalledAdapter] }).export({
        includeSecrets: false,
        only: ['settings'],
        outPath: path.join(tmp, 'abort.zip'),
        signal: ac.signal,
      }),
      (err: unknown) => err instanceof IoAbortedError && err.code === 'IO_ABORTED',
    );
  });
});

test('P2-7/F4-11 restore：已取消 signal 在动作执行前中止并抛 IoAbortedError', async () => {
  await withTmp(async (tmp) => {
    const home = path.join(tmp, 'home');
    const snapshots = path.join(tmp, 'data', 'snapshots');
    const snapshotDir = path.join(snapshots, 'snap-abort');
    await fs.mkdir(home, { recursive: true });
    await fs.mkdir(path.join(snapshotDir, 'blobs', 'host'), { recursive: true });
    await fs.writeFile(path.join(home, 'settings.yaml'), 'new: 2\n', 'utf8');
    await fs.writeFile(path.join(snapshotDir, 'blobs', 'host', 's'), 'old: 1\n', 'utf8');
    const snapshot: Snapshot = {
      id: 'snap-abort',
      createdAt: '2026-12-05T00:00:00.000Z',
      sourceZip: 'src.zip',
      entries: [],
      status: 'done',
      beforePlugins: [],
      hostFileBackups: [{ relPath: 'settings.yaml', blobPath: 'blobs/host/s', existed: true }],
    };
    await fs.writeFile(path.join(snapshotDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => restore({
        snapshotDir,
        homeDir: home,
        profile: 'web',
        snapshotsRoot: snapshots,
        signal: ac.signal,
      }),
      (err: unknown) => err instanceof IoAbortedError,
    );
    assert.equal(await fs.readFile(path.join(home, 'settings.yaml'), 'utf8'), 'new: 2\n', '中止时不得写盘');
  });
});
