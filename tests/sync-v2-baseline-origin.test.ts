import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createInMemoryGitHub, memProviderFactory } from './helpers/in-memory-git.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../src/sync/v2/contracts.ts'
import type { ManifestV2, ObjectEntry } from '../src/sync/v2/contracts.ts'
import { hashOf } from '../src/sync/v2/coordinator/test-fixtures.ts'
import {
  baselineOriginFor,
  baselineOriginOf,
  baselineStatusOf,
  collectBaselineKeepHashes,
  createBaselineStore,
  legacyBaselinePath,
} from '../src/sync/v2/engine/baseline-store.ts'
import {
  applySyncV2BaselineReset as rawApplySyncV2BaselineReset,
  previewSyncV2BaselineReset as rawPreviewSyncV2BaselineReset,
  readSyncV2Namespace as rawReadSyncV2Namespace,
} from '../src/sync/v2/namespace/api.ts'
const memGit = createInMemoryGitHub()
const memFactory = memProviderFactory(memGit)
const readSyncV2Namespace = (opts: Parameters<typeof rawReadSyncV2Namespace>[0]) =>
  rawReadSyncV2Namespace({ exec: memGit.exec, providerFactory: memFactory, ...opts })
const previewSyncV2BaselineReset = (opts: Parameters<typeof rawPreviewSyncV2BaselineReset>[0]) =>
  rawPreviewSyncV2BaselineReset({ exec: memGit.exec, providerFactory: memFactory, ...opts })
const applySyncV2BaselineReset = (opts: Parameters<typeof rawApplySyncV2BaselineReset>[0]) =>
  rawApplySyncV2BaselineReset({ exec: memGit.exec, providerFactory: memFactory, ...opts })
import { writeWorkIdentity } from '../src/sync/v2/providers/git-remote-view.ts'

function entry(path: string, seed: number): ObjectEntry {
  return { path, hash: hashOf(seed), size: 8, kind: 'file' }
}

function manifestOf(objects: readonly ObjectEntry[]): ManifestV2 {
  const map: Record<string, ObjectEntry> = {}
  for (const item of objects) map[item.path] = item
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-03T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'provider-a',
    objects: map,
    sections: {},
    tombstones: {},
    capabilitiesUsed: ['list', 'read'],
  } as ManifestV2
}

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args)
}

async function makeV1OnlyBare(root: string): Promise<string> {
  const bare = join(root, 'remote.git')
  const seed = join(root, 'seed')
  git(root, ['init', '--bare', bare])
  git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  git(root, ['init', '-b', 'main', seed])
  git(seed, ['config', 'user.name', 'T'])
  git(seed, ['config', 'user.email', 't@e'])
  git(seed, ['remote', 'add', 'origin', bare])
  await mkdir(join(seed, 'snapshots'), { recursive: true })
  await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":1}\n')
  git(seed, ['add', '.'])
  git(seed, ['commit', '-m', 'main'])
  git(seed, ['push', 'origin', 'main'])
  return bare
}

test('baseline origin isolation and unowned detection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-baseline-origin-store-'))
  try {
    const syncDir = join(root, 'sync')
    const store = createBaselineStore({ syncDir })
    const m1 = manifestOf([entry('a.md', 1)])
    const m2 = manifestOf([entry('b.md', 2)])
    const originA = baselineOriginOf('git', 'git|repo-a|main|objects')
    const originB = baselineOriginOf('git', 'git|repo-b|main|objects')
    await store.write('default', m1, originA)
    const a1 = await store.read('default', originA)
    assert.ok(a1)
    assert.equal(a1.objects['a.md']?.hash, hashOf(1))
    assert.equal(await store.read('default', originB), null)
    await store.write('default', m2, originB)
    const a2 = await store.read('default', originA)
    assert.ok(a2)
    assert.equal(a2.objects['a.md']?.hash, hashOf(1))
    const b2 = await store.read('default', originB)
    assert.ok(b2)
    assert.equal(b2.objects['b.md']?.hash, hashOf(2))
    assert.equal(await baselineStatusOf(syncDir, originA), 'matched')
    assert.equal(await baselineStatusOf(syncDir, baselineOriginOf('git', 'git|repo-c|main|objects')), 'none')
    await store.write('default', m1)
    const unowned = await store.readUnowned('default')
    assert.ok(unowned)
    assert.equal(unowned.manifest.objects['a.md']?.hash, hashOf(1))
    const fresh = baselineOriginOf('git', 'git|repo-new|main|objects')
    assert.equal(await store.read('default', fresh), null)
    assert.equal(await baselineStatusOf(syncDir, fresh), 'unowned')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('baseline reset: v1-only bare repo unowned+uninitialized -> ready -> apply archives, remote untouched; blocked branches', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-baseline-origin-reset-'))
  try {
    const bare = await makeV1OnlyBare(root)
    const syncDir = join(root, 'sync')
    await mkdir(syncDir, { recursive: true })
    const cfg = { schemaVersion: 2 as const, transport: 'git' as const, git: { repoUrl: bare } }
    await writeFile(join(syncDir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'git', git: { repoUrl: bare },
    }), 'utf8')
    const legacyManifest = manifestOf([entry('a.md', 1)])
    await createBaselineStore({ syncDir }).write('default', legacyManifest)
    const legacyPath = legacyBaselinePath(syncDir, 'default')
    const view = (await readSyncV2Namespace({ syncDir, config: cfg })).views[0]!
    assert.equal(view.mode, 'unified')
    assert.equal(view.initialized, false)
    assert.equal(view.baseline, 'unowned')
    const preview = await previewSyncV2BaselineReset({ syncDir, config: cfg })
    assert.equal(preview.status, 'ready')
    assert.match(preview.planId ?? '', /^sha256:[0-9a-f]{64}$/)
    await assert.rejects(
      () => applySyncV2BaselineReset({ syncDir, config: cfg, planId: 'sha256:deadbeef' }),
      (err: unknown) => (err as { code?: string }).code === 'plan-changed',
    )
    assert.ok((await readFile(legacyPath, 'utf8')).length > 0)
    const applied = await applySyncV2BaselineReset({ syncDir, config: cfg, planId: preview.planId! })
    assert.deepEqual(applied, { channel: 'git', status: 'reset', reset: true })
    await assert.rejects(readFile(legacyPath, 'utf8'))
    const archived = await readdir(join(syncDir, 'v2', 'baseline', 'archive'))
    const legacyArchived = archived.filter((name) => name.startsWith('default.') && !name.startsWith('default.compat.'))
    assert.equal(legacyArchived.length, 1)
    const archivedJson = JSON.parse(await readFile(join(syncDir, 'v2', 'baseline', 'archive', legacyArchived[0]!), 'utf8')) as { manifest: ManifestV2 }
    assert.equal(archivedJson.manifest.objects['a.md']?.hash, hashOf(1))
    const keep = await collectBaselineKeepHashes(syncDir)
    assert.equal(keep.ok, true)
    assert.ok(keep.keepHashes.has(hashOf(1)))
    const mainTree = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n')
    assert.ok(mainTree.includes('snapshots/s1.json'))
    assert.equal(mainTree.includes('objects/manifest.json'), false)
    const after = (await readSyncV2Namespace({ syncDir, config: cfg })).views[0]!
    assert.equal(after.baseline, 'none')
    const again = await previewSyncV2BaselineReset({ syncDir, config: cfg })
    assert.equal(again.status, 'blocked')
    assert.equal(again.blockedReason, 'no-legacy-baseline')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('baseline reset blocked: remote has v2 / corrupt legacy baseline', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-baseline-origin-blocked-'))
  try {
    const bare = await makeV1OnlyBare(root)
    const syncDir = join(root, 'sync')
    await mkdir(syncDir, { recursive: true })
    const cfg = { schemaVersion: 2 as const, transport: 'git' as const, git: { repoUrl: bare } }
    await writeFile(join(syncDir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'git', git: { repoUrl: bare },
    }), 'utf8')
    const seed = join(root, 'seed')
    await mkdir(join(seed, 'objects'), { recursive: true })
    await writeFile(join(seed, 'objects', 'manifest.json'), '{"v2":1}\n')
    git(seed, ['add', '.'])
    git(seed, ['commit', '-m', 'v2'])
    git(seed, ['push', 'origin', 'main'])
    await createBaselineStore({ syncDir }).write('default', manifestOf([entry('a.md', 1)]))
    const blocked = await previewSyncV2BaselineReset({ syncDir, config: cfg })
    assert.equal(blocked.status, 'blocked')
    assert.equal(blocked.blockedReason, 'remote-has-v2')
    await writeFile(legacyBaselinePath(syncDir, 'default'), '{not json', 'utf8')
    const corrupt = await previewSyncV2BaselineReset({ syncDir, config: cfg })
    assert.equal(corrupt.status, 'blocked')
    assert.equal(corrupt.blockedReason, 'baseline-corrupt')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('origin consistency: Git origin includes effective branch and objectsRoot; namespace matched only for same origin', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-baseline-origin-branch-'))
  try {
    const bare = await makeV1OnlyBare(root)
    const syncDir = join(root, 'sync')
    await mkdir(syncDir, { recursive: true })
    const cfg = { schemaVersion: 2 as const, transport: 'git' as const, git: { repoUrl: bare } }
    const autoOrigin = baselineOriginFor({ channel: 'git', repoUrl: bare, branch: 'auto', objectsRoot: 'objects' })
    const mainOrigin = baselineOriginFor({ channel: 'git', repoUrl: bare, branch: 'main', objectsRoot: 'objects' })
    assert.notEqual(autoOrigin, mainOrigin, 'branch must be part of origin')
    assert.notEqual(
      mainOrigin,
      baselineOriginFor({ channel: 'git', repoUrl: bare, branch: 'main', objectsRoot: 'sub/objects' }),
      'objectsRoot must be part of origin',
    )
    await createBaselineStore({ syncDir }).write('default', manifestOf([entry('a.md', 1)]), autoOrigin)
    const matched = (await readSyncV2Namespace({ syncDir, config: cfg })).views[0]!
    assert.equal(matched.mode, 'unified')
    assert.equal(matched.initialized, false)
    assert.equal(matched.baseline, 'matched')
    assert.equal(await baselineStatusOf(syncDir, mainOrigin), 'none', 'different branch must not see auto baseline')
    // B3：work-identity 建立后（实际分支 main），auto origin 仍保持一致，不漂移
    await writeWorkIdentity(join(syncDir, 'v2', 'work'), {
      schemaVersion: 1,
      repoUrlNormalized: bare,
      branch: 'main',
      objectsRoot: 'objects',
      createdAt: '2026-12-23T00:00:00.000Z',
    })
    const afterIdentity = (await readSyncV2Namespace({ syncDir, config: cfg })).views[0]!
    assert.equal(afterIdentity.baseline, 'matched', 'identity 建立后仍命中同一 auto origin')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('B1: origin write never touches legacy unowned baseline and GC keeps its referenced hashes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-baseline-origin-b1-'))
  try {
    const syncDir = join(root, 'sync')
    const legacy = manifestOf([entry('old.md', 11)])
    await createBaselineStore({ syncDir }).write('default', legacy)
    const legacyPath = legacyBaselinePath(syncDir, 'default')
    const before = await readFile(legacyPath)
    const originA = baselineOriginFor({ channel: 'git', repoUrl: '/tmp/repo-a', branch: 'auto', objectsRoot: 'objects' })
    await createBaselineStore({ syncDir, origin: originA }).write('default', manifestOf([entry('new.md', 22)]))
    assert.deepEqual(await readFile(legacyPath), before, '旧 v1 无主基线必须逐字节不变')
    const keep = await collectBaselineKeepHashes(syncDir)
    assert.equal(keep.ok, true)
    assert.ok(keep.keepHashes.has(hashOf(11)), 'GC 仍保留旧无主基线引用的 hash')
    assert.ok(keep.keepHashes.has(hashOf(22)))
    assert.equal((await createBaselineStore({ syncDir }).read('default'))?.objects['old.md']?.hash, hashOf(11))
    const originB = baselineOriginFor({ channel: 'git', repoUrl: '/tmp/repo-b', branch: 'auto', objectsRoot: 'objects' })
    assert.equal(await baselineStatusOf(syncDir, originB), 'unowned')
    assert.equal(await createBaselineStore({ syncDir, origin: originB }).read('default'), null)
  } finally { await rm(root, { recursive: true, force: true }) }
})
