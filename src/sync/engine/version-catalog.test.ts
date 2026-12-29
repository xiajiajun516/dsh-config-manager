/**
 * VersionCatalog（T2）：四类证据源的正/反/损坏用例，三态结论与缓存。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import type { ContentHash, ManifestV2, ObjectEntry, ObjectPath } from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { createBaselineStore } from './baseline-store.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import {
  createUnavailableRemoteCommitTreeSource,
  createSyncV2VersionCatalog,
  type PinnedRemoteCommitTreeSource,
} from './version-catalog.ts'

const sha = (text: string): ContentHash =>
  `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`

async function withSyncDir(t: { after(fn: () => Promise<void>): void }): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), 'dcm-version-catalog-'))
  t.after(async () => { await rm(base, { recursive: true, force: true }) })
  const syncDir = join(base, 'sync')
  await mkdir(syncDir, { recursive: true })
  return syncDir
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(value, null, 2), 'utf8')
}

async function writeSnapshot(
  syncDir: string,
  id: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  const dir = join(syncDir, 'snapshots', id)
  await writeJson(join(dir, 'manifest.json'), {
    id,
    createdAt: '2026-12-16T00:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '0.0.0-test',
      platform: 'linux',
      sectionIds: ['skills'],
      containsSecrets: false,
      deviceId: 'device-a',
    },
    sectionHashes: {},
  })
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, 'custom', 'skills', ...rel.split('/'))
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content, 'utf8')
  }
}

function manifestOf(path: string, hash: ContentHash): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {
    [path]: { path, hash, size: 1, kind: 'file' },
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-16T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'provider-a',
    objects,
    sections: {},
    tombstones: {},
    capabilitiesUsed: ['list', 'read'],
  } as ManifestV2
}

/** 四源齐全、固定 pin 源明确「树不存在」：用于验证三态里的 absent。 */
const remoteMissing: PinnedRemoteCommitTreeSource = {
  sourceId: 'remote-pin-missing',
  readTree: async () => ({ kind: 'missing' }),
}

test('local-snapshot：合法快照 proven；无匹配 absent；损坏/加密快照 undetermined', async (t) => {
  const syncDir = await withSyncDir(t)
  const content = '# foo\n'
  const path = 'skills/foo/SKILL.md' as ObjectPath
  const hash = sha(content)
  await writeSnapshot(syncDir, 'sync-1', { 'foo/SKILL.md': content })

  const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: remoteMissing })
  const proven = await catalog.resolve(path, hash)
  assert.equal(proven.kind, 'proven')
  if (proven.kind === 'proven') {
    assert.equal(proven.path, path)
    assert.equal(proven.hash, hash)
    assert.equal(proven.sectionId, 'skills')
    assert.deepEqual(proven.evidence, [{ kind: 'local-snapshot', sourceId: 'sync-1', sectionId: 'skills' }])
  }
  const other = await catalog.resolve(path, sha('# other\n'))
  assert.equal(other.kind, 'absent')

  // 加密/锁定快照：读不出 → undetermined（不得折成 absent）
  const lockedDir = join(syncDir, 'snapshots', 'sync-locked')
  await writeJson(join(lockedDir, 'manifest.json'), {
    id: 'sync-locked',
    createdAt: '2026-12-16T00:00:00.000Z',
    manifest: { sectionIds: ['skills'] },
    sectionHashes: {},
  })
  await writeJson(join(lockedDir, 'sections.encrypted.json'), { encrypted: { info: {}, data: 'AAAA' } })
  catalog.clearCache()
  const locked = await catalog.resolve(path, sha('# unavailable\n'))
  assert.equal(locked.kind, 'undetermined')
  if (locked.kind === 'undetermined') {
    assert.ok(locked.undeterminedSources.includes('local-snapshot'))
  }

  // 损坏 manifest 同样 undetermined；已有 proven 证据仍优先
  const corruptDir = join(syncDir, 'snapshots', 'sync-corrupt')
  await mkdir(corruptDir, { recursive: true })
  await writeFile(join(corruptDir, 'manifest.json'), '{ broken', 'utf8')
  catalog.clearCache()
  const corrupt = await catalog.resolve(path, sha('# also unavailable\n'))
  assert.equal(corrupt.kind, 'undetermined')
  if (corrupt.kind === 'undetermined') assert.ok(corrupt.undeterminedSources.includes('local-snapshot'))
  catalog.clearCache()
  const stillProven = await catalog.resolve(path, hash)
  assert.equal(stillProven.kind, 'proven')
})

test('committed-ledger：带 .done 的 path/hash 记录 proven；无 .done 不算；损坏 tx 记 undetermined 且不中断其它 tx', async (t) => {
  const syncDir = await withSyncDir(t)
  const ledger = createSyncV2Ledger({ syncDir })
  const pathA = 'skills/a.md' as ObjectPath
  const hashA = sha('a')
  await ledger.appendRecord('tx-1', {
    seq: 1,
    txId: 'tx-1',
    at: '2026-12-16T00:00:00.000Z',
    path: pathA,
    beforeHash: sha('old-a'),
    afterHash: hashA,
    source: 'remote',
  })
  await ledger.commitTx('tx-1')

  // 未提交（缺 .done）的事务不构成证据
  const uncommittedPath = 'skills/uncommitted.md' as ObjectPath
  const uncommittedHash = sha('uncommitted')
  await ledger.appendRecord('tx-open', {
    seq: 1,
    txId: 'tx-open',
    at: '2026-12-16T00:00:00.000Z',
    path: uncommittedPath,
    afterHash: uncommittedHash,
    source: 'remote',
  })

  const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: remoteMissing })
  const proven = await catalog.resolve(pathA, hashA)
  assert.equal(proven.kind, 'proven')
  if (proven.kind === 'proven') {
    assert.ok(proven.evidence.some((entry) => entry.kind === 'committed-ledger' && entry.sourceId === 'tx-1'))
  }
  assert.equal((await catalog.resolve(pathA, sha('other'))).kind, 'absent')
  assert.equal((await catalog.resolve(uncommittedPath, uncommittedHash)).kind, 'absent')

  // 损坏事务（中间行坏 JSON）：计入 undetermined，但不中断合法 tx 的证明
  const ledgerDir = join(syncDir, 'v2', 'ledger')
  await writeFile(join(ledgerDir, 'tx-bad.done'), '', 'utf8')
  await writeFile(join(ledgerDir, 'tx-bad.jsonl'), 'not-json\n{"seq":2}\n', 'utf8')
  catalog.clearCache()
  const broken = await catalog.resolve(pathA, sha('missing-after-corrupt'))
  assert.equal(broken.kind, 'undetermined')
  if (broken.kind === 'undetermined') {
    assert.ok(broken.undeterminedSources.some((source) => source.startsWith('committed-ledger')))
  }
  catalog.clearCache()
  const stillProven = await catalog.resolve(pathA, hashA)
  assert.equal(stillProven.kind, 'proven')
})

test('baseline-manifest：path/hash 命中 proven；无匹配 absent；损坏基线 undetermined', async (t) => {
  const syncDir = await withSyncDir(t)
  const path = 'skills/from-baseline.md' as ObjectPath
  const hash = sha('baseline')
  const store = createBaselineStore({ syncDir })
  await store.write('group-a', manifestOf(path, hash))

  const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: remoteMissing })
  const proven = await catalog.resolve(path, hash)
  assert.equal(proven.kind, 'proven')
  if (proven.kind === 'proven') {
    assert.deepEqual(proven.evidence, [
      { kind: 'baseline-manifest', sourceId: 'group-a.json', sectionId: 'skills' },
    ])
  }
  assert.equal((await catalog.resolve(path, sha('baseline-other'))).kind, 'absent')

  await writeFile(join(syncDir, 'v2', 'baseline', 'bad.json'), '{ not-json', 'utf8')
  catalog.clearCache()
  const broken = await catalog.resolve(path, sha('baseline-other-2'))
  assert.equal(broken.kind, 'undetermined')
  if (broken.kind === 'undetermined') {
    assert.ok(broken.undeterminedSources.some((source) => source.startsWith('baseline-manifest')))
  }
})

test('remote-commit-tree：固定 pin 树精确匹配 path+hash；missing/不在树 absent；unavailable/抛错 undetermined', async (t) => {
  const syncDir = await withSyncDir(t)
  const path = 'skills/remote.md' as ObjectPath
  const hash = sha('remote')
  let calls = 0
  let state:
    | { kind: 'ok'; entries: readonly { path: ObjectPath; hash: ContentHash }[] }
    | { kind: 'missing' }
    | { kind: 'unavailable'; reason: string }
    | { kind: 'throw' } = { kind: 'ok', entries: [{ path, hash }] }
  const source: PinnedRemoteCommitTreeSource = {
    sourceId: 'remote-pin-1',
    readTree: async () => {
      calls += 1
      if (state.kind === 'throw') throw new Error('pin unavailable')
      return state
    },
  }
  const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: source })
  const proven = await catalog.resolve(path, hash)
  assert.equal(proven.kind, 'proven')
  if (proven.kind === 'proven') {
    assert.deepEqual(proven.evidence, [
      { kind: 'remote-commit-tree', sourceId: 'remote-pin-1', sectionId: 'skills' },
    ])
  }
  assert.equal((await catalog.resolve(path, sha('remote-other'))).kind, 'absent')

  state = { kind: 'missing' }
  catalog.clearCache()
  assert.equal((await catalog.resolve(path, hash)).kind, 'absent')

  state = { kind: 'unavailable', reason: 'remote down' }
  catalog.clearCache()
  const unavailable = await catalog.resolve(path, hash)
  assert.equal(unavailable.kind, 'undetermined')
  if (unavailable.kind === 'undetermined') assert.ok(unavailable.undeterminedSources.includes('remote-pin-1'))

  state = { kind: 'throw' }
  catalog.clearCache()
  assert.equal((await catalog.resolve(path, hash)).kind, 'undetermined')
  assert.ok(calls >= 4)
})

test('非法路径/非法 hash 返回 undetermined；缓存复用与 clearCache 生效', async (t) => {
  const syncDir = await withSyncDir(t)
  let calls = 0
  const source: PinnedRemoteCommitTreeSource = {
    sourceId: 'remote-pin-cache',
    readTree: async () => {
      calls += 1
      return { kind: 'ok', entries: [] }
    },
  }
  const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: source })
  const invalidPath = await catalog.resolve('dsh-config-manager/x' as ObjectPath, sha('x'))
  assert.equal(invalidPath.kind, 'undetermined')
  const invalidHash = await catalog.resolve('skills/a.md' as ObjectPath, 'sha256:zzzz' as ContentHash)
  assert.equal(invalidHash.kind, 'undetermined')

  const before = calls
  const first = await catalog.resolve('skills/a.md' as ObjectPath, sha('a'))
  const second = await catalog.resolve('skills/a.md' as ObjectPath, sha('a'))
  assert.equal(first.kind, 'absent')
  assert.equal(second.kind, 'absent')
  assert.equal(calls, before + 1, '同一 (path, hash) 复用缓存')
  catalog.clearCache()
  await catalog.resolve('skills/a.md' as ObjectPath, sha('a'))
  assert.equal(calls, before + 2, 'clearCache 后重新求证据')
})

test('remote-commit-tree 未接入：默认/显式 unavailable 源计 undetermined（不得静默 absent）；有其它合法证据仍 proven', async (t) => {
  const syncDir = await withSyncDir(t)
  const path = 'skills/unwired.md' as ObjectPath
  const hash = sha('unwired')

  // 默认（未注入 remoteCommitTree）也必须显式计入 unavailable，不能静默跳过。
  const catalog = createSyncV2VersionCatalog({ syncDir })
  const result = await catalog.resolve(path, hash)
  assert.equal(result.kind, 'undetermined')
  if (result.kind === 'undetermined') {
    assert.ok(result.undeterminedSources.includes('remote-commit-tree'))
    assert.match(result.reason, /not wired/)
  }

  // 有其它合法证据（基线 manifest）时仍 proven，不被 unavailable 拖成 undetermined。
  const store = createBaselineStore({ syncDir })
  await store.write('group-a', manifestOf(path, hash))
  catalog.clearCache()
  const proven = await catalog.resolve(path, hash)
  assert.equal(proven.kind, 'proven')
  if (proven.kind === 'proven') {
    assert.ok(proven.evidence.some((entry) => entry.kind === 'baseline-manifest'))
  }

  // 显式注入 unavailable 源（装配处接入前用法）同语义，sourceId 可识别。
  const explicit = createSyncV2VersionCatalog({
    syncDir,
    remoteCommitTree: createUnavailableRemoteCommitTreeSource('remote-pin-unwired'),
  })
  const other = await explicit.resolve('skills/other.md' as ObjectPath, sha('other'))
  assert.equal(other.kind, 'undetermined')
  if (other.kind === 'undetermined') {
    assert.ok(other.undeterminedSources.includes('remote-pin-unwired'))
  }
})

test('ledger-retention：发生过淘汰后 absent 标 retentionExpired，未淘汰保持普通 absent', async (t) => {
  const syncDir = await withSyncDir(t)
  const hash = sha('never-seen-version')
  const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: remoteMissing })
  const before = await catalog.resolve('skills/a.md' as ObjectPath, hash)
  assert.deepEqual(before, { kind: 'absent' })

  await writeJson(join(syncDir, 'v2', 'ledger', 'retention.json'), {
    schema: 'dcm-sync-ledger-retention-v1',
    evictedTxCount: 1,
    evictedBlobCount: 1,
    lastEvictedAt: '2026-12-18T00:00:00.000Z',
  })
  catalog.clearCache()
  const after = await catalog.resolve('skills/a.md' as ObjectPath, hash)
  assert.equal(after.kind, 'absent')
  if (after.kind === 'absent') {
    assert.equal(after.retentionExpired, true, '已发生保留期淘汰时不得再把 absent 当成从未存在')
  }
})
