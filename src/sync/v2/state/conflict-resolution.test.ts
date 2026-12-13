import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ContentHash } from '../contracts.ts';
import { SyncV2NotFoundError } from '../view-types.ts';
import { createSyncV2ConflictStore } from './conflict-store.ts';
import {
  createSyncV2ConflictResolver,
  SyncV2ConflictResolveError,
} from './conflict-resolution.ts';

const H_BASE = `sha256:${'1'.repeat(64)}` as ContentHash;
const H_LOCAL = `sha256:${'2'.repeat(64)}` as ContentHash;
const H_REMOTE = `sha256:${'3'.repeat(64)}` as ContentHash;
const H_REMOTE_NEW = `sha256:${'4'.repeat(64)}` as ContentHash;

test('list 产出稳定 planId；planId 变化时 resolve 拒写并抛 conflict-plan-changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-res-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await store.record({
      path: 'settings/a.md',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });

    const resolver = createSyncV2ConflictResolver({ conflictStore: store });
    const items = await resolver.list();
    assert.equal(items.length, 1);
    const oldPlanId = items[0]!.planId;
    assert.match(oldPlanId, /^conflict-[0-9a-f]{16}$/);

    // 远端在预览与裁决之间发生变化 → planId 必然改变
    await store.record({
      path: 'settings/a.md',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:01:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
      remote: { hash: H_REMOTE_NEW, modifiedAt: null },
    });

    await assert.rejects(
      () => resolver.resolve({ path: 'settings/a.md', choice: 'keep-local', planId: oldPlanId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-plan-changed',
    );
    // 冲突未被误清
    assert.ok((await store.get('settings/a.md')) !== null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('use-remote 透传 expected.current=localHash 给 restoreVersion 并清除冲突', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-remote-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await store.record({
      path: 'settings/a.md',
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });

    let seenCall: { path: string; hash: string; expected?: { readonly current: string | null } } | undefined;
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      restoreVersion: async (path, hash, expected) => {
        seenCall = { path, hash, ...(expected === undefined ? {} : { expected }) };
        return { path, hash, action: 'restored', safetyCopy: null };
      },
    });
    const [item] = await resolver.list();
    const res = await resolver.resolve({ path: 'settings/a.md', choice: 'use-remote', planId: item!.planId });
    assert.equal(res.choice, 'use-remote');
    assert.deepEqual(seenCall, { path: 'settings/a.md', hash: H_REMOTE, expected: { current: H_LOCAL } });
    assert.equal(await store.get('settings/a.md'), null, '裁决成功后冲突必须清除');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('keep-local 与 delete 校验侧存在性，缺失路径抛 SyncV2NotFoundError', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-del-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await store.record({
      path: 'settings/gone-local.md',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });
    await store.record({
      path: 'settings/local-present.md',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
    });

    const removed: Array<{ path: string; expectedHash: string }> = [];
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      removeLocalObject: async (path, expectedHash) => {
        removed.push({ path, expectedHash });
      },
    });
    const list = await resolver.list();
    const goneLocal = list.find((c) => c.path === 'settings/gone-local.md')!;
    const localPresent = list.find((c) => c.path === 'settings/local-present.md')!;

    // local 缺席时 keep-local 非法
    await assert.rejects(
      () => resolver.resolve({ path: goneLocal.path, choice: 'keep-local', planId: goneLocal.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-choice-invalid',
    );

    // local 存在时 delete 调 removeLocalObject(path, localHash) 并清冲突
    await resolver.resolve({ path: localPresent.path, choice: 'delete', planId: localPresent.planId });
    assert.deepEqual(removed, [{ path: 'settings/local-present.md', expectedHash: H_LOCAL }]);
    assert.equal(await store.get(localPresent.path), null);

    // 不存在的冲突路径 → SyncV2NotFoundError
    await assert.rejects(
      () => resolver.resolve({ path: 'settings/nope.md', choice: 'keep-local', planId: 'conflict-0000000000000000' }),
      SyncV2NotFoundError,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
