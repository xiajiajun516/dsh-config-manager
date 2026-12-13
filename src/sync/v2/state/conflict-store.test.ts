import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { hashBytes } from '../core/handlers/conflict.ts';
import { createSyncV2ConflictStore, SyncV2ConflictStoreError } from './conflict-store.ts';

const h = (s: string) => hashBytes(new TextEncoder().encode(s));

test('conflict-store: 空目录返回 null/[]；record → get/list → resolve 完整闭环', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    assert.equal(await store.get('skills/a.md'), null);
    assert.deepEqual(await store.list(), []);

    await store.record({
      path: 'skills/b.md',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-12T10:00:00.000Z',
      ancestor: { hash: h('base'), modifiedAt: null },
      local: { hash: h('local'), modifiedAt: null },
      remote: { hash: null, modifiedAt: null },
    });
    await store.record({
      path: 'config/settings.json',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-12T10:00:01.000Z',
      local: { hash: h('l2'), modifiedAt: null },
      remote: { hash: h('r2'), modifiedAt: null },
    });

    const listed = await store.list();
    assert.deepEqual(listed.map((c) => c.path), ['config/settings.json', 'skills/b.md']);
    const one = await store.get('skills/b.md');
    assert.equal(one?.reason, 'delete-vs-modify');
    assert.equal(one?.remote?.hash, null);

    await store.resolve('skills/b.md');
    assert.equal(await store.get('skills/b.md'), null);
    assert.equal((await store.list()).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conflict-store: 文件损坏或 schema 不符必须抛 SyncV2ConflictStoreError（R-03）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-conflicts-'));
  try {
    await mkdir(join(dir, 'v2'), { recursive: true });
    await writeFile(join(dir, 'v2', 'conflicts.json'), '{not-json', 'utf8');
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await assert.rejects(
      () => store.get('skills/a.md'),
      (err: unknown) => err instanceof SyncV2ConflictStoreError && err.code === 'conflicts-corrupt',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
