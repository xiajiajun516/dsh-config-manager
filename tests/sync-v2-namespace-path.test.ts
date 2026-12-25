import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createInMemoryGitHub, memProviderFactory } from './helpers/in-memory-git.ts'
import type { SyncConfig } from '../src/sync/sync-config.ts'
import {
  applySyncV2NamespaceMigration as rawApplySyncV2NamespaceMigration,
  previewSyncV2NamespaceMigration as rawPreviewSyncV2NamespaceMigration,
  readSyncV2Namespace as rawReadSyncV2Namespace,
} from '../src/sync/v2/namespace/api.ts'

const memGit = createInMemoryGitHub()
const memFactory = memProviderFactory(memGit)
const readSyncV2Namespace = (opts: Parameters<typeof rawReadSyncV2Namespace>[0]) =>
  rawReadSyncV2Namespace({ exec: memGit.exec, providerFactory: memFactory, ...opts })
const previewSyncV2NamespaceMigration = (opts: Parameters<typeof rawPreviewSyncV2NamespaceMigration>[0]) =>
  rawPreviewSyncV2NamespaceMigration({ exec: memGit.exec, providerFactory: memFactory, ...opts })
const applySyncV2NamespaceMigration = (opts: Parameters<typeof rawApplySyncV2NamespaceMigration>[0]) =>
  rawApplySyncV2NamespaceMigration({ exec: memGit.exec, providerFactory: memFactory, ...opts })

function git(cwd: string, args: string[]): string {
  return memGit.gitSync(cwd, args)
}

interface FixtureOptions {
  readonly subdir: string
  readonly defaultV2: boolean
  readonly legacyV2: boolean
}

async function makePathFixture(root: string, opts: FixtureOptions): Promise<string> {
  await mkdir(root, { recursive: true })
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
  await mkdir(join(seed, opts.subdir), { recursive: true })
  await writeFile(join(seed, opts.subdir, 'v1-marker.txt'), 'v1\n')
  if (opts.defaultV2) {
    await mkdir(join(seed, opts.subdir, 'objects'), { recursive: true })
    await writeFile(join(seed, opts.subdir, 'objects', 'manifest.json'), '{"v2":"main"}\n')
  }
  git(seed, ['add', '.'])
  git(seed, ['commit', '-m', 'main'])
  git(seed, ['push', 'origin', 'main'])
  if (opts.legacyV2) {
    const legacy = join(root, 'legacy')
    git(root, ['init', '-b', 'dsh-sync-v2', legacy])
    git(legacy, ['config', 'user.name', 'T'])
    git(legacy, ['config', 'user.email', 't@e'])
    git(legacy, ['remote', 'add', 'origin', bare])
    await mkdir(join(legacy, opts.subdir, 'objects'), { recursive: true })
    await writeFile(join(legacy, opts.subdir, 'objects', 'manifest.json'), '{"v2":"legacy"}\n')
    await writeFile(join(legacy, opts.subdir, 'objects', 'skills.md'), 'legacy skill\n')
    git(legacy, ['add', '.'])
    git(legacy, ['commit', '-m', 'legacy v2'])
    git(legacy, ['push', 'origin', 'dsh-sync-v2'])
  }
  return bare
}

const cfgOf = (bare: string, subdir: string, branch?: string): SyncConfig => ({
  schemaVersion: 2,
  transport: 'git',
  git: { repoUrl: bare, subdir, ...(branch === undefined ? {} : { branch }) },
})

test('中文子目录：main 有 v2 清单时 initialized=true；旧分支有 v2 清单时识别为 legacy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ns-cn-path-'))
  try {
    const subdir = 'dsh备份'
    const unifiedBare = await makePathFixture(join(root, 'u'), { subdir, defaultV2: true, legacyV2: false })
    const unified = (await readSyncV2Namespace({
      syncDir: join(root, 'sync-u'),
      config: cfgOf(unifiedBare, subdir),
    })).views[0]!
    assert.equal(unified.mode, 'unified')
    assert.equal(unified.initialized, true, '中文子目录下 main 的 v2 清单必须被识别')

    const legacyBare = await makePathFixture(join(root, 'l'), { subdir, defaultV2: false, legacyV2: true })
    const legacy = (await readSyncV2Namespace({
      syncDir: join(root, 'sync-l'),
      config: cfgOf(legacyBare, subdir),
    })).views[0]!
    assert.equal(legacy.mode, 'legacy')
    assert.equal(legacy.legacy?.present, true)
    assert.equal(legacy.initialized, true)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('含空格子目录：targetHasOtherData 不误判原始顶层目录，迁移 preview ready 且迁移后 initialized=true', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ns-space-path-'))
  try {
    const subdir = 'dsh 备份'
    const bare = await makePathFixture(root, { subdir, defaultV2: false, legacyV2: true })
    const cfg = cfgOf(bare, subdir)
    const syncDir = join(root, 'sync')
    const preview = await previewSyncV2NamespaceMigration({ syncDir, config: cfg })
    assert.equal(preview.status, 'ready', '含空格顶层目录属于配置的 subdir，不应被判成 target-has-other-data')
    assert.equal(preview.blockedReason, undefined)
    const applied = await applySyncV2NamespaceMigration({ syncDir, config: cfg, planId: preview.planId })
    assert.equal(applied.migrated, true)
    const view = (await readSyncV2Namespace({ syncDir, config: cfg })).views[0]!
    assert.equal(view.initialized, true)
    assert.equal(view.mode, 'unified')
  } finally { await rm(root, { recursive: true, force: true }) }
})
