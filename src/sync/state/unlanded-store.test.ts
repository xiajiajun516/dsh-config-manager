/**
 * Sync v2 未落地台账单测（#178）。
 *
 * 口径与 v1 `nextUnlandedRounds` 对齐：
 * - 同一分区一轮多条结论只算一次（任一 false 即未落地）；
 * - 仍在未落地集合里的分区每轮 +1（没碰过也 +1，数的是基线停了几轮）；
 * - 干净落地删键；ENOENT 才是 missing，损坏报 corrupt，绝不把未知当新鲜。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  V2_UNLANDED_FILE,
  V2_UNLANDED_SCHEMA,
  advanceV2UnlandedLedger,
  createV2UnlandedStore,
  readV2UnlandedLedger,
} from './unlanded-store.ts';
import type { V2UnlandedSnapshot } from './unlanded-store.ts';

async function withDir(run: (syncDir: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-unlanded-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('advanceV2UnlandedLedger: unlanded increments each round, clean landing resets, untouched unlanded keeps counting', () => {
  const first = advanceV2UnlandedLedger(null, [{ sectionId: 'plugins', landed: false }], 100);
  assert.equal(first.schema, V2_UNLANDED_SCHEMA);
  assert.deepEqual(first.unlandedSections, ['plugins']);
  assert.deepEqual(first.unlandedRounds, { plugins: 1 });

  const second = advanceV2UnlandedLedger(first, [{ sectionId: 'plugins', landed: false }], 200);
  assert.deepEqual(second.unlandedRounds, { plugins: 2 });

  // 本轮没碰到 plugins（只碰了 settings 且干净落地）：plugins 仍记未落地，轮数继续 +1
  const third = advanceV2UnlandedLedger(
    second,
    [{ sectionId: 'settings', landed: true }, { sectionId: 'plugins', landed: false }],
    300,
  );
  assert.deepEqual(third.unlandedSections, ['plugins']);
  assert.deepEqual(third.unlandedRounds, { plugins: 3 });
  assert.equal(third.updatedAt, 300);

  const untouched = advanceV2UnlandedLedger(third, [], 350);
  assert.deepEqual(untouched.unlandedRounds, { plugins: 4 });

  const landed = advanceV2UnlandedLedger(third, [{ sectionId: 'plugins', landed: true }], 400);
  assert.deepEqual(landed.unlandedSections, []);
  assert.deepEqual(landed.unlandedRounds, {});
});

test('advanceV2UnlandedLedger: multiple outcomes for one section in one round count once (any false wins)', () => {
  const prev: V2UnlandedSnapshot = {
    schema: V2_UNLANDED_SCHEMA,
    updatedAt: 1,
    unlandedSections: ['plugins'],
    unlandedRounds: { plugins: 1 },
  };
  const mixed = advanceV2UnlandedLedger(
    prev,
    [
      { sectionId: 'plugins', landed: true },
      { sectionId: 'plugins', landed: false },
      { sectionId: 'plugins', landed: false },
    ],
    2,
  );
  assert.deepEqual(mixed.unlandedRounds, { plugins: 2 }, '同一轮三条结论只加一轮');

  const allLanded = advanceV2UnlandedLedger(
    prev,
    [
      { sectionId: 'plugins', landed: true },
      { sectionId: 'plugins', landed: true },
    ],
    3,
  );
  assert.deepEqual(allLanded.unlandedSections, []);
  assert.deepEqual(allLanded.unlandedRounds, {});
});

test('advanceV2UnlandedLedger: stale/bad previous rounds fall back to 1 and sections stay sorted', () => {
  const prev = {
    schema: V2_UNLANDED_SCHEMA,
    updatedAt: 0,
    unlandedSections: ['settings', 'plugins'],
    unlandedRounds: { settings: 0, plugins: 3 },
  } as unknown as V2UnlandedSnapshot;
  const next = advanceV2UnlandedLedger(prev, [], 5);
  assert.deepEqual(next.unlandedSections, ['plugins', 'settings']);
  assert.deepEqual(next.unlandedRounds, { plugins: 4, settings: 1 }, '旧值 0 不是证据，按首轮记 1');
});

test('readV2UnlandedLedger: ENOENT is missing, malformed or wrong-schema file is corrupt', async () => {
  await withDir(async (syncDir) => {
    assert.deepEqual(await readV2UnlandedLedger(syncDir), { kind: 'missing' });

    await mkdir(join(syncDir, 'v2'), { recursive: true });
    const filePath = join(syncDir, 'v2', V2_UNLANDED_FILE);

    await writeFile(filePath, '{ not json');
    assert.deepEqual(await readV2UnlandedLedger(syncDir), { kind: 'corrupt' });

    await writeFile(filePath, JSON.stringify({ schema: 'wrong', unlandedSections: [], unlandedRounds: {} }));
    assert.deepEqual(await readV2UnlandedLedger(syncDir), { kind: 'corrupt' });

    await writeFile(filePath, JSON.stringify({
      schema: V2_UNLANDED_SCHEMA,
      updatedAt: 7,
      unlandedSections: ['plugins'],
      unlandedRounds: { plugins: 0 },
    }));
    assert.deepEqual(await readV2UnlandedLedger(syncDir), { kind: 'corrupt' }, '0 轮不是证据，按损坏处理');

    await writeFile(filePath, JSON.stringify({
      schema: V2_UNLANDED_SCHEMA,
      updatedAt: 7,
      unlandedSections: ['plugins'],
      unlandedRounds: { plugins: 2 },
    }));
    const ok = await readV2UnlandedLedger(syncDir);
    assert.equal(ok.kind, 'ok');
    if (ok.kind === 'ok') {
      assert.deepEqual(ok.snapshot.unlandedSections, ['plugins']);
      assert.deepEqual(ok.snapshot.unlandedRounds, { plugins: 2 });
    }
  });
});

test('createV2UnlandedStore: recordRound persists atomically and continues from previous file', async () => {
  await withDir(async (syncDir) => {
    let clock = 10;
    const store = createV2UnlandedStore({ syncDir, now: () => clock });
    await store.recordRound([{ sectionId: 'workspaces', landed: false }]);
    clock = 20;
    const second = await store.recordRound([{ sectionId: 'workspaces', landed: false }]);
    assert.deepEqual(second.unlandedRounds, { workspaces: 2 });

    const reread = await store.read();
    assert.equal(reread.kind, 'ok');
    if (reread.kind === 'ok') {
      assert.equal(reread.snapshot.updatedAt, 20);
      assert.deepEqual(reread.snapshot.unlandedSections, ['workspaces']);
      assert.deepEqual(reread.snapshot.unlandedRounds, { workspaces: 2 });
    }

    const cleared = await store.recordRound([{ sectionId: 'workspaces', landed: true }]);
    assert.deepEqual(cleared.unlandedSections, []);
    assert.deepEqual(cleared.unlandedRounds, {});
  });
});

test('createV2UnlandedStore: serializes recordRound through the injected write lock', async () => {
  await withDir(async (syncDir) => {
    const events: string[] = [];
    const store = createV2UnlandedStore({
      syncDir,
      now: () => 1,
      writeLock: async (fn) => {
        events.push('lock-enter');
        const result = await fn();
        events.push('lock-exit');
        return result;
      },
    });
    await store.recordRound([{ sectionId: 'plugins', landed: false }]);
    assert.deepEqual(events, ['lock-enter', 'lock-exit']);
  });
});

test('createV2UnlandedStore: 新实例从已落盘文件续算轮数（正常回放不回归）', async () => {
  await withDir(async (syncDir) => {
    const first = createV2UnlandedStore({ syncDir, now: () => 10 });
    await first.recordRound([{ sectionId: 'plugins', landed: false }]);

    // 新实例（重启视角）必须读到上一轮轮数并 +1，而不是从空台账重来。
    const second = createV2UnlandedStore({ syncDir, now: () => 20 });
    const next = await second.recordRound([{ sectionId: 'plugins', landed: false }]);
    assert.deepEqual(next.unlandedSections, ['plugins']);
    assert.deepEqual(next.unlandedRounds, { plugins: 2 });
    assert.equal(next.updatedAt, 20);

    const reread = await second.read();
    assert.equal(reread.kind, 'ok');
    if (reread.kind === 'ok') {
      assert.deepEqual(reread.snapshot, next);
    }
  });
});
