/**
 * 移除 v1 → v2 自动迁移后的首推回归（真实本地 bare 仓库）。
 *
 * 证明：本机只有 v1 `sync-state.json`/本地快照、远端只有 v1 文件时，不需要任何自动迁移步骤，
 * v2 正常首次 push 就能把 `objects/` 写到远端；磁盘上遗留的 `v2/migrated-*` 文件不被读写或删除。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { HostContext } from '../src/core/types.ts'
import type { ManifestV2, ObjectEntry, ObjectPath } from '../src/sync/v2/contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../src/sync/v2/contracts.ts'
import { hashBytes } from '../src/sync/v2/core/merge.ts'
import { GitProvider } from '../src/sync/v2/providers/git-provider.ts'
import { makeSyncV2Runtime } from '../src/sync/v2/engine/runtime.ts'
import type { LocalSectionSource } from '../src/sync/v2/engine/executor.ts'
import { SYNC_STATE_SCHEMA_VERSION } from '../src/sync/sync-state.ts'
import type { SectionId } from '../src/schema/types.ts'
import { resetWorkdirLockChainsForTest } from '../src/utils/workdir-lock.ts'

const BODY = new TextEncoder().encode('{"a":1}')

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  }).trim()
}

function localSource(): LocalSectionSource {
  const entry: ObjectEntry = { path: 'settings/a.json', hash: hashBytes(BODY), size: BODY.byteLength, kind: 'file' }
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-a',
    createdAt: '2026-12-24T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: { [entry.path]: entry },
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
  return {
    async scan(_section: SectionId) {
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          if (path !== entry.path) throw new Error(`unexpected path ${path}`)
          return BODY
        },
      }
    },
  }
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

test('无自动迁移也能首次 v2 推送：v1-only 远端写入 objects/，v1 文件保留，遗留 migrated-* 不被读写删除', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-v2-first-push-'))
  resetWorkdirLockChainsForTest()
  try {
    const bare = await makeV1OnlyBare(root)
    const syncDir = join(root, 'sync')
    await mkdir(join(syncDir, 'snapshots'), { recursive: true })
    await mkdir(join(syncDir, 'v2'), { recursive: true })
    const v1State = JSON.stringify({
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-12-23T00:00:00.000Z',
      sections: {},
      lastSnapshotId: '',
      ancestorId: '',
      deviceId: 'dev-1',
      deviceName: 'local',
    }, null, 2) + '\n'
    const migratedState = '{"sentinel":"migrated-state"}\n'
    const migratedManifest = '{"sentinel":"migrated-manifest"}\n'
    await writeFile(join(syncDir, 'sync-state.json'), v1State)
    await writeFile(join(syncDir, 'snapshots', 's1.json'), '{"v1":1}\n')
    const migratedStatePath = join(syncDir, 'v2', 'migrated-state.json')
    const migratedManifestPath = join(syncDir, 'v2', 'migrated-manifest.json')
    await writeFile(migratedStatePath, migratedState)
    await writeFile(migratedManifestPath, migratedManifest)

    const workdir = join(syncDir, 'v2', 'work')
    const provider = new GitProvider({ workdir, repoUrl: bare, isolatedBranch: true, id: 'git:first-push' })
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: bare } }),
      gitWorkdir: workdir,
      providerFactory: () => provider,
      local: localSource(),
    })

    await runtime.enqueue({ sections: ['settings'], direction: 'push' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 0, JSON.stringify({ report, tasks: await runtime.queue.list() }))
    assert.equal(report.succeeded, 1, 'v1-only 远端首次 v2 推送必须成功')

    const tree = git(bare, ['ls-tree', '-r', '--name-only', 'main']).split('\n').filter(Boolean)
    assert.ok(tree.includes('objects/manifest.json'), `远端必须写入 v2 清单 :: ${tree.join(',')}`)
    assert.ok(tree.includes('objects/settings/a.json'), `远端必须写入对象 :: ${tree.join(',')}`)
    assert.ok(tree.includes('snapshots/s1.json'), '远端 v1 文件必须保留')

    assert.equal(await readFile(join(syncDir, 'sync-state.json'), 'utf8'), v1State, '本机 v1 状态不得被改写')
    assert.equal(await readFile(migratedStatePath, 'utf8'), migratedState, '历史 migrated-state.json 不得被读写或删除')
    assert.equal(await readFile(migratedManifestPath, 'utf8'), migratedManifest, '历史 migrated-manifest.json 不得被读写或删除')
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})
