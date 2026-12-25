/**
 * D3-A / D5-B / D6-B：所选 v2 版本归属 + 单锁批量 + 统一安全副本生命周期（真实 Git 夹具）。
 *
 * v1 快照已从「从某一版恢复对象」移除：这里覆盖 v2git 版本、本地 v1 snapshotId 被拒、
 * 以及安全副本的列出/退回/裁剪语义。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { describe } from 'node:test'

import type { ContentHash, ManifestV2, ObjectPath } from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { writeManifestV2 } from '../model/manifest.ts'
import { GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts'
import { makeHostRestoreVersion, type HostRestoreFs } from './host-restore.ts'

function homeFs(home: string): HostRestoreFs {
  return {
    readFile: async (rel) => new Uint8Array(await readFile(join(home, rel))),
    writeFile: async (rel, data) => {
      await mkdir(dirname(join(home, rel)), { recursive: true })
      await writeFile(join(home, rel), data)
    },
    remove: async (rel) => {
      await rm(join(home, rel), { force: true })
    },
    exists: async (rel) => {
      try {
        await stat(join(home, rel))
        return true
      } catch {
        return false
      }
    },
  }
}

function sha256(content: string): ContentHash {
  return `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`
}

async function git(cwd: string, args: string[]): Promise<string> {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
  }).trim()
}

interface Fixture {
  readonly syncDir: string
  readonly home: string
  readonly snapshotId: string
  readonly first: { path: ObjectPath; hash: ContentHash; content: string }
  readonly second: { path: ObjectPath; hash: ContentHash; content: string }
  readonly restore: ReturnType<typeof makeHostRestoreVersion>
}

async function makeFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'dcm-restore-batch-'))
  const home = join(root, 'home')
  const syncDir = join(root, 'sync')
  await mkdir(home, { recursive: true })
  const workDir = join(syncDir, 'v2', 'work')
  await mkdir(workDir, { recursive: true })
  await git(workDir, ['init'])
  await git(workDir, ['checkout', '--orphan', GIT_V2_DEFAULT_BRANCH])
  const first = { path: 'skills/a.md' as ObjectPath, hash: sha256('alpha-new'), content: 'alpha-new' }
  const second = { path: 'skills/nested/b.md' as ObjectPath, hash: sha256('beta-new'), content: 'beta-new' }
  const objects: ManifestV2['objects'] = {}
  for (const item of [first, second]) {
    const abs = join(workDir, 'objects', ...item.path.split('/'))
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, item.content, 'utf8')
    objects[item.path] = { path: item.path, hash: item.hash, size: Buffer.byteLength(item.content), kind: 'file' }
  }
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    deviceId: 'device-a',
    deviceName: 'Workstation',
    providerId: 'git:test',
    objects,
    tombstones: {},
    sections: { skills: { hash: sha256('sec-1'), objectCount: 2, encrypted: false } } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  }
  const manifestAbs = join(workDir, 'objects', 'manifest.json')
  await writeFile(manifestAbs, writeManifestV2(manifest))
  await git(workDir, ['add', '-A'])
  await git(workDir, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', 'sync gen 1'])
  const sha = await git(workDir, ['rev-parse', 'HEAD'])
  await writeFile(
    join(syncDir, 'sync-config.json'),
    JSON.stringify({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://example.com/repo.git' } }),
    'utf8',
  )
  const restore = makeHostRestoreVersion({ fs: homeFs(home), homeDir: home, profile: 'web', syncDir })
  return { syncDir, home, snapshotId: `v2git:${sha}`, first, second, restore }
}

async function cleanup(fixture: Fixture): Promise<void> {
  await rm(dirname(fixture.syncDir), { recursive: true, force: true })
}

describe('restore-batch', { concurrency: true }, () => {
test('restoreVersions：按所选 v2git 版本清单批量恢复；precondition 失败只影响该项；副本可列出并退回', async () => {
  const fixture = await makeFixture()
  try {
    const { home, first, second, restore } = fixture
    await mkdir(dirname(join(home, first.path)), { recursive: true })
    await writeFile(join(home, first.path), 'alpha-old', 'utf8')

    const result = await restore.restoreVersions({
      snapshotId: fixture.snapshotId,
      items: [
        { path: first.path, hash: first.hash },
        { path: second.path, hash: second.hash, expectedCurrentHash: sha256('stale-current') },
      ],
    })
    assert.equal(result.restored, 1)
    assert.equal(result.failed, 1)
    assert.equal(result.items[1]?.action, 'failed')
    assert.equal(result.items[1]?.reason, 'version-precondition-failed')
    assert.equal(await readFile(join(home, first.path), 'utf8'), 'alpha-new')
    assert.equal(existsSync(join(home, second.path)), false, 'precondition 失败的项不得写盘')

    const covers = await restore.listRestoreCopies()
    assert.ok(covers.length >= 1)
    const listed = covers.find((copy) => copy.path === first.path)
    assert.ok(listed !== undefined, '第一项应有一份可列出的副本')
    assert.equal(listed.existed, true)

    const reverted = await restore.applyRestoreCopy(listed.token, listed.planId)
    assert.equal(reverted.action, 'reverted')
    assert.equal(await readFile(join(home, first.path), 'utf8'), 'alpha-old')

    const again = covers.find((copy) => copy.path === first.path)!
    await assert.rejects(
      () => restore.applyRestoreCopy(again.token, again.planId),
      (error: unknown) => (error as { code?: string }).code === 'restore-copy-plan-changed',
    )
  } finally {
    await cleanup(fixture)
  }
})

test('restoreVersions：清单外 (path,hash) 整批拒绝且零写入；v1 本地 snapshotId 被拒', async () => {
  const fixture = await makeFixture()
  try {
    const { home, first, restore } = fixture
    await assert.rejects(
      () => restore.restoreVersions({
        snapshotId: fixture.snapshotId,
        items: [
          { path: first.path, hash: first.hash },
          { path: first.path, hash: sha256('not-in-this-version') },
        ],
      }),
      (error: unknown) => error instanceof Error && error.name === 'SyncV2NotFoundError',
    )
    assert.equal(existsSync(join(home, first.path)), false, '整批证据校验失败时零写入')

    await assert.rejects(
      () => restore.restoreVersions({ snapshotId: 'snap-1', items: [{ path: first.path, hash: first.hash }] }),
      (error: unknown) => (error as { code?: string }).code === 'version-record-invalid',
    )
  } finally {
    await cleanup(fixture)
  }
})

test('restoreVersions：原本不存在的对象也返回 existed:false 凭证；退回 = 删除', async () => {
  const fixture = await makeFixture()
  try {
    const { home, first, restore } = fixture
    const result = await restore.restoreVersions({ snapshotId: fixture.snapshotId, items: [{ path: first.path, hash: first.hash }] })
    assert.equal(result.restored, 1)
    assert.equal(result.items[0]?.safetyCopy?.existed, false)
    assert.equal(await readFile(join(home, first.path), 'utf8'), 'alpha-new')
    const copies = await restore.listRestoreCopies()
    const copy = copies.find((entry) => entry.path === first.path)!
    assert.equal(copy.existed, false)
    const removed = await restore.applyRestoreCopy(copy.token, copy.planId)
    assert.equal(removed.action, 'removed')
    assert.equal(existsSync(join(home, first.path)), false)
  } finally {
    await cleanup(fixture)
  }
})

test('listRestoreCopies：保留上限与过期删除（prune 常量可注入）', async () => {
  const { createRestoreCopy, listRestoreCopyMetas, pruneRestoreCopies } = await import('../state/restore-copy-store.ts')
  const root = await mkdtemp(join(tmpdir(), 'dcm-restore-copy-prune-'))
  try {
    const base = 1_700_000_000_000
    const tokenHolder: string[] = []
    for (let index = 0; index < 4; index += 1) {
      const created = await createRestoreCopy({
        syncDir: root,
        path: `skills/${index}.md` as ObjectPath,
        existed: false,
        beforeBytes: null,
        targetHash: sha256(`x-${index}`),
        nowMs: base + index * 1000,
      })
      tokenHolder.push(created.token)
    }
    assert.equal((await listRestoreCopyMetas(root)).length, 4)
    await pruneRestoreCopies({ syncDir: root, maxCount: 2, nowMs: base + 5000 })
    const kept = await listRestoreCopyMetas(root)
    assert.equal(kept.length, 2)
    assert.equal(kept[0]?.token, tokenHolder[3])
    assert.equal(kept[1]?.token, tokenHolder[2])
    await pruneRestoreCopies({ syncDir: root, maxCount: 10, maxAgeMs: 1000, nowMs: base + 100_000 })
    assert.equal((await listRestoreCopyMetas(root)).length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
})
