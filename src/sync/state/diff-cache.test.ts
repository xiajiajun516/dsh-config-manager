import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  SYNC_V2_DIFF_CACHE_FILE,
  diffCacheFingerprint,
  readDiffCache,
  writeDiffCache,
} from './diff-cache.ts';
import type { SyncV2DiffEntry } from '../view-types.ts';

const ENTRIES: readonly SyncV2DiffEntry[] = [
  { path: 'a.txt', class: 'local-only' },
  { path: 'b.txt', class: 'both' },
];

async function makeSyncDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'dcm-diff-cache-'));
}

test('diff-cache 读写往返：命中返回 entries 与 ageMs', async () => {
  const syncDir = await makeSyncDir();
  try {
    const fp = await diffCacheFingerprint(syncDir);
    const now = Date.parse('2026-12-14T12:00:00.000Z');
    await writeDiffCache(syncDir, fp, ENTRIES, { now: () => now });
    const hit = await readDiffCache(syncDir, { now: () => now + 12_345 });
    assert.ok(hit !== null);
    assert.deepEqual(hit.entries, ENTRIES);
    assert.equal(hit.ageMs, 12_345);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('diff-cache 指纹覆盖通道配置与分区选择：任一变化即不命中', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(join(syncDir, 'sync-config.json'), '{"transport":"git"}', 'utf8');
    await writeFile(join(syncDir, 'sync-selection.json'), '{"schemaVersion":2}', 'utf8');
    const fp = await diffCacheFingerprint(syncDir);
    await writeDiffCache(syncDir, fp, ENTRIES);

    await writeFile(join(syncDir, 'sync-selection.json'), '{"schemaVersion":2,"channels":{}}', 'utf8');
    assert.equal(await readDiffCache(syncDir), null, '选择变化后旧快照不能再当作当前差异');

    const fp2 = await diffCacheFingerprint(syncDir);
    assert.notEqual(fp2, fp);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('diff-cache 损坏/形状不符/路径越界都按未命中处理（缓存故障不冒充差异）', async () => {
  const syncDir = await makeSyncDir();
  try {
    const fp = await diffCacheFingerprint(syncDir);
    const path = join(syncDir, 'v2', SYNC_V2_DIFF_CACHE_FILE);

    await writeDiffCache(syncDir, fp, ENTRIES);
    const good = await readFile(path, 'utf8');
    assert.ok(good.includes('"a.txt"'));

    await writeFile(path, '{not-json', 'utf8');
    assert.equal(await readDiffCache(syncDir), null);

    await writeFile(path, JSON.stringify({
      schemaVersion: 1,
      fingerprint: fp,
      at: new Date().toISOString(),
      entries: [{ path: 'x', class: 'weird' }],
    }), 'utf8');
    assert.equal(await readDiffCache(syncDir), null);

    await writeFile(path, JSON.stringify({
      schemaVersion: 1,
      fingerprint: fp,
      at: new Date().toISOString(),
      entries: [{ path: '../escape', class: 'both' }],
    }), 'utf8');
    assert.equal(await readDiffCache(syncDir), null);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
