/**
 * C：本机半边差异源工厂。基线自建，扫描/加密/远端观测注入。
 *
 * 三分支：正常 observe/preview 出数据；基线不存在 = null（首次同步）；基线损坏 = 抛
 * `baseline-corrupt`（绝不把读不出的基线当「没有基线」，否则会把远端全量当新增推上去）。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { makeManifest } from '../coordinator/test-fixtures.ts';
import { createLocalDiffDeps } from './local-diff-deps.ts';

async function makeSyncDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-local-diff-'));
}

test('C createLocalDiffDeps: 基线缺失 ⇒ null（首次同步），observe/preview 正常出差异', async () => {
  const syncDir = await makeSyncDir();
  try {
    const sources = createLocalDiffDeps({
      syncDir,
      scanLocal: async () => ({ manifest: makeManifest({ objects: 2 }), unreadable: [], stats: { objects: 2, bytes: 0 } }),
      encrypted: () => false,
      observeRemote: async () => ({ status: 'ok', manifest: makeManifest({ objects: 1 }) }),
    });
    const view = await sources.observe(null);
    assert.equal(view.baseline, null);
    assert.equal(view.remote.status, 'ok');
    assert.equal(view.encrypted, false);
    const entries = await sources.preview(null);
    assert.ok(entries.length > 0);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('C createLocalDiffDeps: 基线损坏 ⇒ 抛 baseline-corrupt，不降级成「没有基线」', async () => {
  const syncDir = await makeSyncDir();
  try {
    await mkdir(join(syncDir, 'v2', 'baseline'), { recursive: true });
    await writeFile(join(syncDir, 'v2', 'baseline', 'default.json'), '{ not json', 'utf8');
    const sources = createLocalDiffDeps({
      syncDir,
      scanLocal: async () => ({ manifest: makeManifest({ objects: 1 }), unreadable: [], stats: { objects: 1, bytes: 0 } }),
      encrypted: () => false,
      observeRemote: async () => ({ status: 'ok', manifest: makeManifest({ objects: 1 }) }),
    });
    await assert.rejects(
      () => sources.observe(null),
      (error: unknown) => (error as { code?: unknown }).code === 'baseline-corrupt',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
