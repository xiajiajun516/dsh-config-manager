import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { SectionId } from '../../../schema/types.ts'
import type { ContentHash, ObjectPath } from '../contracts.ts'
import type { LocalObjectObservation } from '../repair-contracts.ts'
import { createSyncV2ConflictStore } from './conflict-store.ts'
import { createSyncV2ConflictResolver, SyncV2ConflictResolveError } from './conflict-resolution.ts'

const h = (c: string): ContentHash => `sha256:${c.repeat(64)}` as ContentHash
const A_PATH = 'skills/a.md' as ObjectPath
const B_PATH = 'skills/b.md' as ObjectPath
const LOCAL_A = h('2')
const LOCAL_B = h('3')
const REMOTE_A = h('4')
const REMOTE_B = h('5')

function localIndex(): { query(path: string): Promise<LocalObjectObservation> } {
  return {
    query: async (path) => ({
      kind: 'found',
      path: path as ObjectPath,
      sectionId: 'skills' as SectionId,
      storage: 'file',
      hash: path === A_PATH ? LOCAL_A : LOCAL_B,
      size: 1,
    }),
  }
}

async function seed(dir: string): Promise<ReturnType<typeof createSyncV2ConflictStore>> {
  const store = createSyncV2ConflictStore({ syncDir: dir })
  for (const [path, remote] of [[A_PATH, REMOTE_A], [B_PATH, REMOTE_B]] as const) {
    await store.record({
      path,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-18T00:00:00.000Z',
      ancestor: { hash: h('1'), modifiedAt: null },
      local: { hash: path === A_PATH ? LOCAL_A : LOCAL_B, modifiedAt: null },
      remote: { hash: remote, modifiedAt: null },
      sectionId: 'skills' as SectionId,
    })
  }
  return store
}

test('resolveMany：整批一次远端快照、一次落库；两项都写 pending', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-batch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await seed(dir)
  let snapshots = 0
  const resolver = createSyncV2ConflictResolver({
    conflictStore: store,
    localObjectIndex: localIndex(),
    observeRemoteSnapshot: async (paths) => {
      snapshots += 1
      return { kind: 'ok', hashes: new Map(paths.map((path) => [path, path === A_PATH ? REMOTE_A : REMOTE_B] as const)) }
    },
  })
  const items = (await resolver.list()).map((item) => ({ path: item.path, planId: item.planId }))
  const result = await resolver.resolveMany({ items, choice: 'use-remote' })
  assert.equal(snapshots, 1, '整批只观察远端一次')
  assert.deepEqual(result.applied.map((item) => item.path).sort(), [A_PATH, B_PATH].sort())
  assert.equal(result.failed.length, 0)
  assert.equal((await store.get(A_PATH))?.state, 'resolved-pending')
  assert.equal((await store.get(B_PATH))?.state, 'resolved-pending')
  assert.equal((await store.get(A_PATH))?.intent?.choice, 'use-remote')
})

test('resolveMany：陈旧 planId 只进 failed，不写该项，其余项照常落地', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-batch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await seed(dir)
  const resolver = createSyncV2ConflictResolver({
    conflictStore: store,
    localObjectIndex: localIndex(),
    observeRemoteSnapshot: async (paths) => ({
      kind: 'ok',
      hashes: new Map(paths.map((path) => [path, path === A_PATH ? REMOTE_A : REMOTE_B] as const)),
    }),
  })
  const listed = await resolver.list()
  const items = listed.map((item) => ({
    path: item.path,
    planId: item.path === A_PATH ? 'conflict-stale000000000000' : item.planId,
  }))
  const result = await resolver.resolveMany({ items, choice: 'keep-local' })
  assert.deepEqual(result.applied.map((item) => item.path), [B_PATH])
  assert.deepEqual(result.failed, [{ path: A_PATH, reason: 'plan-changed' }])
  assert.equal((await store.get(A_PATH))?.state, 'open')
  assert.equal((await store.get(B_PATH))?.state, 'resolved-pending')
})

test('resolveMany：远端快照不可判定时整批 fail-closed、零写入', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-batch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = await seed(dir)
  const resolver = createSyncV2ConflictResolver({
    conflictStore: store,
    localObjectIndex: localIndex(),
    observeRemoteSnapshot: async () => ({ kind: 'undetermined', reason: 'network' }),
  })
  const items = (await resolver.list()).map((item) => ({ path: item.path, planId: item.planId }))
  await assert.rejects(
    () => resolver.resolveMany({ items, choice: 'use-remote' }),
    (err: unknown) => err instanceof SyncV2ConflictResolveError && err.code === 'conflict-resolve-unavailable',
  )
  assert.equal((await store.get(A_PATH))?.state, 'open')
  assert.equal((await store.get(B_PATH))?.state, 'open')
})

test('resolveMany：单侧缺席按目标状态也接受 keep-local / use-remote', async () => {
  const LOCAL_GONE = 'skills/local-gone.md' as ObjectPath
  const REMOTE_GONE = 'skills/remote-gone.md' as ObjectPath
  for (const choice of ['keep-local', 'use-remote'] as const) {
    const dir = await mkdtemp(join(tmpdir(), 'dcm-conflict-batch-single-side-'))
    try {
      const store = createSyncV2ConflictStore({ syncDir: dir })
      await store.record({
        path: LOCAL_GONE,
        reason: 'delete-vs-modify',
        detectedAt: '2026-12-18T00:00:00.000Z',
        ancestor: { hash: h('1'), modifiedAt: null },
        remote: { hash: REMOTE_A, modifiedAt: null },
        sectionId: 'skills' as SectionId,
      })
      await store.record({
        path: REMOTE_GONE,
        reason: 'delete-vs-modify',
        detectedAt: '2026-12-18T00:00:00.000Z',
        ancestor: { hash: h('1'), modifiedAt: null },
        local: { hash: LOCAL_B, modifiedAt: null },
        sectionId: 'skills' as SectionId,
      })
      const resolver = createSyncV2ConflictResolver({
        conflictStore: store,
        localObjectIndex: {
          query: async (path): Promise<LocalObjectObservation> => path === LOCAL_GONE
            ? { kind: 'not-found', path: path as ObjectPath, sectionId: 'skills' as SectionId }
            : {
                kind: 'found',
                path: path as ObjectPath,
                sectionId: 'skills' as SectionId,
                storage: 'file',
                hash: LOCAL_B,
                size: 1,
              },
        },
        observeRemoteSnapshot: async () => ({
          kind: 'ok',
          hashes: new Map<ObjectPath, string | null>([
            [LOCAL_GONE, REMOTE_A],
            [REMOTE_GONE, null],
          ]),
        }),
      })
      const items = (await resolver.list()).map((item) => ({ path: item.path, planId: item.planId }))
      const result = await resolver.resolveMany({ items, choice })
      assert.equal(result.applied.length, 2)
      assert.equal(result.failed.length, 0)
      assert.equal((await store.get(LOCAL_GONE))?.intent?.choice, choice)
      assert.equal((await store.get(REMOTE_GONE))?.intent?.choice, choice)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
})
