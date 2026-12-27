import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { SectionId } from '../../../schema/types.ts';
import type { ContentHash } from '../contracts.ts';
import type { LocalObjectObservation } from '../repair-contracts.ts';
import { SyncV2NotFoundError } from '../view-types.ts';
import { createSyncV2ConflictStore } from './conflict-store.ts';
import {
  createSyncV2ConflictResolver,
  SyncV2ConflictResolveError,
} from './conflict-resolution.ts';
import type { ConflictRemoteObservation } from './conflict-resolution.ts';

const H_BASE = `sha256:${'1'.repeat(64)}` as ContentHash;
const H_LOCAL = `sha256:${'2'.repeat(64)}` as ContentHash;
const H_REMOTE = `sha256:${'3'.repeat(64)}` as ContentHash;
const H_REMOTE_NEW = `sha256:${'4'.repeat(64)}` as ContentHash;
const PATH = 'skills/a.md';

function localIndex(
  observation: LocalObjectObservation,
): { query(path: string): Promise<LocalObjectObservation> } {
  return { query: async () => observation };
}

const foundLocal = (hash: ContentHash): LocalObjectObservation => ({
  kind: 'found',
  path: PATH,
  sectionId: 'skills' as SectionId,
  storage: 'file',
  hash,
  size: 1,
});

const notFoundLocal = (): LocalObjectObservation => ({
  kind: 'not-found',
  path: PATH,
  sectionId: 'skills' as SectionId,
});

const VIRTUAL_SKILL_PATH = 'skills/backend-architect/SKILL.md';

async function seedConflict(dir: string): Promise<ReturnType<typeof createSyncV2ConflictStore>> {
  const store = createSyncV2ConflictStore({ syncDir: dir });
  await store.record({
    path: PATH,
    reason: 'both-modified-same-region',
    detectedAt: '2026-12-13T00:00:00.000Z',
    ancestor: { hash: H_BASE, modifiedAt: null },
    local: { hash: H_LOCAL, modifiedAt: null },
    remote: { hash: H_REMOTE, modifiedAt: null },
  });
  return store;
}

test('旧虚拟技能 open 冲突：list 自动清理，旧页面的 resolve 返回 not-found 并清除记录，物理技能冲突保留', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-virtual-skill-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    const record = (path: string) => ({
      path,
      reason: 'both-modified-same-region' as const,
      detectedAt: '2026-12-20T00:00:00.000Z',
      sectionId: 'skills' as SectionId,
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });
    await store.record(record(PATH));
    await store.record(record(VIRTUAL_SKILL_PATH));
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(notFoundLocal()),
      listIgnoredVirtualSkillPaths: async () => new Set([VIRTUAL_SKILL_PATH]),
    });

    const items = await resolver.list();
    assert.deepEqual(items.map((item) => item.path), [PATH], '虚拟技能旧冲突不再出现在工作台');
    assert.equal(await store.get(VIRTUAL_SKILL_PATH), null, '旧虚拟技能 open 记录已从冲突库清除');
    assert.ok(await store.get(PATH) !== null, '真实冲突记录不得被误清');

    // 旧页面仍拿着清理前的列表点裁决：不应再卡在 plan-changed，清理后返回 not-found。
    await store.record(record(VIRTUAL_SKILL_PATH));
    await assert.rejects(
      () => resolver.resolve({ path: VIRTUAL_SKILL_PATH, choice: 'use-remote', planId: 'conflict-stale' }),
      (err: unknown) => err instanceof SyncV2NotFoundError,
    );
    assert.equal(await store.get(VIRTUAL_SKILL_PATH), null, 'resolve 也要清掉旧虚拟技能记录');

    // 服务读不出（无 ignored 集合/回调失败）时不得误清任何记录。
    await store.record(record(VIRTUAL_SKILL_PATH));
    const fallback = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(notFoundLocal()),
      listIgnoredVirtualSkillPaths: async () => { throw new Error('skills service unavailable') },
    });
    assert.equal((await fallback.list()).length, 2);
    assert.ok(await store.get(VIRTUAL_SKILL_PATH) !== null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('list 产出稳定 planId/conflictId；记录变化时 resolve 拒写并抛 conflict-plan-changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-res-'));
  try {
    const store = await seedConflict(dir);
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_LOCAL)),
    });
    const items = await resolver.list();
    assert.equal(items.length, 1);
    const planId = items[0]!.planId;
    assert.match(planId, /^conflict-[0-9a-f]{16}$/);
    assert.equal(items[0]!.conflictId, planId);
    assert.equal(items[0]!.state, 'open');

    // 远端在预览与裁决之间发生变化 → 计划指纹必然改变
    await store.record({
      path: PATH,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:01:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
      remote: { hash: H_REMOTE_NEW, modifiedAt: null },
    });

    await assert.rejects(
      () => resolver.resolve({ path: PATH, choice: 'keep-local', planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-plan-changed',
    );
    const after = await store.get(PATH);
    assert.equal(after?.state, 'open', '拒绝后不得写入 pending intent');
    assert.equal(after?.intent, undefined, '冲突未被误清/误写');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolve 只写 durable intent 并返回 state:pending；不产生任何用户文件写入', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-conflict-pending-'));
  try {
    const syncDir = join(root, 'sync');
    const userDir = join(root, 'home');
    await mkdir(join(userDir, 'skills'), { recursive: true });
    const userFile = join(userDir, 'skills', 'a.md');
    await writeFile(userFile, '# local\n', 'utf8');
    const userBefore = await readFile(userFile, 'utf8');

    const store = await seedConflict(syncDir);
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_LOCAL)),
      observeRemote: async () => ({ kind: 'found', hash: H_REMOTE }),
      now: () => Date.parse('2026-12-13T00:02:00.000Z'),
    });
    const [item] = await resolver.list();
    const result = await resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId });

    assert.equal(result.choice, 'keep-local');
    assert.equal(result.state, 'pending');
    assert.equal(result.conflictId, item!.conflictId);
    assert.equal(result.planId, item!.planId);
    assert.equal(result.resolvedAt, '2026-12-13T00:02:00.000Z');
    assert.equal(result.restore, undefined, 'resolve 不做恢复写盘，不返回 restore');
    assert.equal(await readFile(userFile, 'utf8'), userBefore, '用户文件字节不得变化');

    const stored = await store.get(PATH);
    assert.equal(stored?.state, 'resolved-pending');
    assert.equal(stored?.intent?.choice, 'keep-local');
    assert.equal(stored?.intent?.planId, item!.planId);
    assert.equal(stored?.intent?.conflictId, item!.conflictId);
    assert.equal(stored?.intent?.recordedTriple.reason, 'both-modified-same-region');
    assert.equal(stored?.intent?.recordedTriple.local?.hash, H_LOCAL);
    assert.equal(stored?.intent?.recordedTriple.remote?.hash, H_REMOTE);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('resolve 写门内复核 LocalObjectIndex 当前事实：use-remote 本机被改/删除 → 409；keep-local 非空更新允许，删除仍拒', async () => {
  for (const current of [foundLocal(H_REMOTE_NEW), notFoundLocal()] as const) {
    const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-s24-'));
    try {
      const store = await seedConflict(dir);
      const resolver = createSyncV2ConflictResolver({
        conflictStore: store,
        localObjectIndex: localIndex(current),
      });
      const [item] = await resolver.list();
      await assert.rejects(
        () => resolver.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId }),
        (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-plan-changed',
      );
      const after = await store.get(PATH);
      assert.equal(after?.state, 'open', '旧记录不得被静默清除');
      assert.equal(after?.intent, undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // keep-local：本机删除仍拒；本机仍非空时允许写入 pending 并更新 recordedTriple.local
  const dirDel = await mkdtemp(join(tmpdir(), 'dcm-conflict-s24-kl-del-'));
  try {
    const store = await seedConflict(dirDel);
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(notFoundLocal()),
    });
    const [item] = await resolver.list();
    await assert.rejects(
      () => resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-plan-changed',
    );
  } finally {
    await rm(dirDel, { recursive: true, force: true });
  }

  const dirMod = await mkdtemp(join(tmpdir(), 'dcm-conflict-s24-kl-mod-'));
  try {
    const store = await seedConflict(dirMod);
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_REMOTE_NEW)),
    });
    const [item] = await resolver.list();
    const res = await resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId });
    assert.equal(res.state, 'pending');
    const after = await store.get(PATH);
    assert.equal(after?.intent?.recordedTriple.local?.hash, H_REMOTE_NEW);
  } finally {
    await rm(dirMod, { recursive: true, force: true });
  }
});

test('当前本机/远端事实不可判定 → conflict-resolve-unavailable（读不出 ≠ 不存在）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-undet-'));
  try {
    const store = await seedConflict(dir);
    const [item] = await createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_LOCAL)),
      observeRemote: async () => ({ kind: 'found', hash: H_REMOTE }),
    }).list().then((items) => items);

    const undeterminedLocal = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex({
        kind: 'inaccessible',
        path: PATH,
        sectionId: 'skills' as SectionId,
        reason: 'permission',
        code: 'EACCES',
      }),
    });
    await assert.rejects(
      () => undeterminedLocal.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-resolve-unavailable',
    );

    const undeterminedRemote = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_LOCAL)),
      observeRemote: async (): Promise<ConflictRemoteObservation> => ({ kind: 'undetermined', reason: 'timeout' }),
    });
    await assert.rejects(
      () => undeterminedRemote.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-resolve-unavailable',
    );

    const noIndex = createSyncV2ConflictResolver({ conflictStore: store });
    await assert.rejects(
      () => noIndex.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-resolve-unavailable',
    );
    assert.equal((await store.get(PATH))?.state, 'open', '失败路径不写 intent');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('远端在检测后变化：use-remote/delete 拒绝；delete 允许单侧缺席', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-remote-changed-'));
  try {
    const store = await seedConflict(dir);
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_LOCAL)),
      observeRemote: async () => ({ kind: 'found', hash: H_REMOTE_NEW }),
    });
    const [item] = await resolver.list();
    await assert.rejects(
      () => resolver.resolve({ path: PATH, choice: 'use-remote', planId: item!.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-plan-changed',
    );
    assert.equal((await store.get(PATH))?.state, 'open');

    // delete 允许 local 缺席 / remote 缺席，但当前事实仍必须等于记录三元组
    await store.record({
      path: PATH,
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-13T00:03:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });
    const deleteResolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(notFoundLocal()),
      observeRemote: async () => ({ kind: 'found', hash: H_REMOTE }),
    });
    const [delItem] = await deleteResolver.list();
    const delResult = await deleteResolver.resolve({
      path: PATH,
      choice: 'delete',
      planId: delItem!.planId,
    });
    assert.equal(delResult.state, 'pending');
    assert.equal((await store.get(PATH))?.intent?.choice, 'delete');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('choice 合法性（目标状态）：local 缺席 keep-local、remote 缺席 use-remote 均接受', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-choice-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    await store.record({
      path: 'skills/gone-local.md',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });
    await store.record({
      path: 'skills/gone-remote.md',
      reason: 'delete-vs-modify',
      detectedAt: '2026-12-13T00:00:00.000Z',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
    });
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: {
        query: async (path) =>
          path === 'skills/gone-local.md'
            ? {
                kind: 'not-found',
                path: path as never,
                sectionId: 'skills' as SectionId,
              }
            : {
                kind: 'found',
                path: path as never,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: H_LOCAL,
                size: 1,
              },
      },
    });
    const list = await resolver.list();
    const goneLocal = list.find((c) => c.path === 'skills/gone-local.md')!;
    const goneRemote = list.find((c) => c.path === 'skills/gone-remote.md')!;

    const kept = await resolver.resolve({ path: goneLocal.path, choice: 'keep-local', planId: goneLocal.planId });
    assert.equal(kept.state, 'pending');
    assert.equal(kept.choice, 'keep-local');
    const used = await resolver.resolve({ path: goneRemote.path, choice: 'use-remote', planId: goneRemote.planId });
    assert.equal(used.state, 'pending');
    assert.equal(used.choice, 'use-remote');
    // 未知 choice 仍然拒绝，且不覆盖刚写入的 pending intent
    await assert.rejects(
      () => resolver.resolve({ path: goneLocal.path, choice: 'bogus' as never, planId: goneLocal.planId }),
      (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-choice-invalid',
    );
    // 不存在的冲突路径 → SyncV2NotFoundError
    await assert.rejects(
      () => resolver.resolve({ path: 'skills/nope.md', choice: 'delete', planId: 'conflict-0000000000000000' }),
      SyncV2NotFoundError,
    );
    assert.equal((await store.get('skills/gone-local.md'))?.state, 'resolved-pending');
    assert.equal((await store.get('skills/gone-remote.md'))?.state, 'resolved-pending');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolve 幂等重试；pending 期间换 choice 先 supersede 旧 intent 再记录新 pending', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-idem-'));
  try {
    const store = await seedConflict(dir);
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: localIndex(foundLocal(H_LOCAL)),
      observeRemote: async () => ({ kind: 'found', hash: H_REMOTE }),
    });
    const [item] = await resolver.list();
    const first = await resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId });
    const again = await resolver.resolve({ path: PATH, choice: 'keep-local', planId: item!.planId });
    assert.equal(first.state, 'pending');
    assert.equal(again.state, 'pending');
    assert.equal((await store.get(PATH))?.state, 'resolved-pending');
    assert.equal((await store.get(PATH))?.superseded, undefined, '同意图重试不产生 superseded');

    const changed = await resolver.resolve({ path: PATH, choice: 'delete', planId: item!.planId });
    assert.equal(changed.state, 'pending');
    const stored = await store.get(PATH);
    assert.equal(stored?.state, 'resolved-pending');
    assert.equal(stored?.intent?.choice, 'delete');
    assert.equal(stored?.superseded?.choice, 'keep-local');
    assert.equal(stored?.superseded?.planId, item!.planId);
    assert.ok(stored?.superseded?.cause === 'state-changed' || stored?.superseded?.cause === 'new-conflict');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ADR-014：resolve 只写 intent，planId 算法不变并保留记录属主 sectionId', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-owner-'));
  try {
    const store = createSyncV2ConflictStore({ syncDir: dir });
    const sharedPath = 'notes/shared.txt';
    const seeded = await store.record({
      path: sharedPath,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-13T00:00:00.000Z',
      sectionId: 'pluginAssets',
      ancestor: { hash: H_BASE, modifiedAt: null },
      local: { hash: H_LOCAL, modifiedAt: null },
      remote: { hash: H_REMOTE, modifiedAt: null },
    });
    const resolver = createSyncV2ConflictResolver({
      conflictStore: store,
      localObjectIndex: {
        query: async (path) => ({
          kind: 'found',
          path: path as never,
          sectionId: 'pluginAssets' as SectionId,
          storage: 'file',
          hash: H_LOCAL,
          size: 1,
        }),
      },
      observeRemote: async () => ({ kind: 'found', hash: H_REMOTE }),
    });
    const [item] = await resolver.list();
    assert.equal(item!.planId, seeded.conflictId, 'planId 不因 sectionId 改变（向后兼容）');
    const result = await resolver.resolve({ path: sharedPath, choice: 'keep-local', planId: item!.planId });
    assert.equal(result.state, 'pending');
    assert.equal(result.planId, seeded.conflictId);
    const stored = await store.get(sharedPath);
    assert.equal(stored?.state, 'resolved-pending');
    assert.equal(stored?.sectionId, 'pluginAssets', 'resolve 不得丢失属主 sectionId');
    assert.equal(stored?.intent?.planId, seeded.conflictId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
