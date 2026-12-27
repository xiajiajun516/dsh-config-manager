import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createHostSyncTransport,
  createSyncSelectionCache,
  dshPackageJsonCandidates,
  patchRowActivates,
  resolveDshVersion,
  slugOf,
} from './index.ts'
import { zhMsg } from '../core/messages.ts'
import { syncScopeFor } from '../sync/sync-scope.ts'

test('host/dsh-plugins-facade: slugOf & patchRowActivates handle scoped and insert-block rows', () => {
  assert.equal(slugOf('@scope/my-plugin'), 'scope-my-plugin')
  assert.equal(patchRowActivates({ name: 'pkg-a' }, 'pkg-a'), true)
  assert.equal(patchRowActivates({ insert: [{ name: 'pkg-a' }, { name: 'pkg-b' }] }, 'pkg-b'), true)
  assert.equal(patchRowActivates({ insert: [{ name: 'pkg-a' }] }, 'pkg-c'), false)
  assert.equal(patchRowActivates(null, 'pkg-a'), false)
})

test('host/dsh-plugins-facade: dshPackageJsonCandidates & resolveDshVersion respect priority order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dcm-host-ver-'))
  try {
    const anchor = join(dir, 'anchor.json')
    const profilePkg = join(dir, 'profiles', 'custom', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
    mkdirSync(join(dir, 'profiles', 'custom', 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true })
    writeFileSync(anchor, JSON.stringify({ version: '0.2.0-anchor' }))
    writeFileSync(profilePkg, JSON.stringify({ version: '0.1.9-profile' }))

    const candidates = dshPackageJsonCandidates(dir, 'custom', anchor)
    assert.equal(candidates[0], anchor)
    assert.equal(candidates[1], profilePkg)
    assert.equal(resolveDshVersion(dir, 'custom', anchor), '0.2.0-anchor')
    assert.equal(resolveDshVersion(dir, 'custom', join(dir, 'missing.json')), '0.1.9-profile')
    assert.equal(resolveDshVersion(join(dir, 'empty'), 'none', null), 'unknown')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('host/sync-selection-cache: seeds channels and filters gist customData opt-in', async () => {
  const syncDir = mkdtempSync(join(tmpdir(), 'dcm-host-sel-'))
  try {
    const scope = syncScopeFor(syncDir, 'web')
    const cache = createSyncSelectionCache(
      syncDir,
      { resolve: async () => undefined, describe: async () => ({ configured: false }), set: async () => undefined },
      scope,
    )
    const view = await cache.selectionView('git')
    assert.equal(view.mode, 'default')
    assert.deepEqual(cache.selectionOptInSections('git'), [])
    cache.selectionCache.gist = {
      ...cache.selectionCache.gist!,
      mode: 'advanced',
      sections: ['settings', 'customData', 'mcp'],
    }
    assert.deepEqual(cache.selectionOptInSections('gist', false), ['mcp'])
  } finally {
    rmSync(syncDir, { recursive: true, force: true })
  }
})

test('host/autosync-wiring: createHostSyncTransport builds transport per channel kind', () => {
  const syncDir = mkdtempSync(join(tmpdir(), 'dcm-host-tx-'))
  try {
    const scope = syncScopeFor(syncDir, 'web')
    const creds = { resolve: async () => ({ value: 'secret' }), describe: async () => ({ configured: true }), set: async () => undefined }
    const gitTx = createHostSyncTransport({
      cfg: {
        transport: 'git',
        git: { repoUrl: 'https://github.com/example/repo.git' },
        webdav: { url: '', username: '' },
        s3: { provider: 's3', bucket: '', accessKeyId: '', endpoint: '', region: '' },
        gist: { gistId: '' },
      } as unknown as Parameters<typeof createHostSyncTransport>[0]['cfg'],
      syncDir,
      credentials: creds,
      syncScope: scope,
      webdavTimeoutMs: 120_000,
      msg: zhMsg,
    })
    assert.ok(gitTx)
  } finally {
    rmSync(syncDir, { recursive: true, force: true })
  }
})
