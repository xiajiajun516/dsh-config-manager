/**
 * T5 / R-8：`RemoteMutationSet` 分类表逐行单测。
 *
 * 纯函数：landed + observed + baseline ⇒ 远端对象变更 / 墓碑推进 / manifestRequired。
 * 关键红线：`manifestRequired` 不得由 direction 推导，无变化轮永不 bootstrap，metadata-only
 * 不单独触发 manifest 提交（§2.7）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import type { ContentHash, ManifestV2, ObjectEntry, ObjectPath } from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { LandedObjectRecord } from '../coordinator/types.ts'
import type { DeriveRemoteMutationSet } from '../repair-contracts.ts'
import { deriveRemoteMutationSet } from './remote-mutation.ts'

// 编译期契约检查：实现签名必须满足 T0 冻结的 DeriveRemoteMutationSet（值与类型均不反向 import）。
const _frozenSignature: DeriveRemoteMutationSet = deriveRemoteMutationSet
void _frozenSignature

function hashOf(seed: string): ContentHash {
  return `sha256:${seed.repeat(64).slice(0, 64)}` as ContentHash
}

function entry(path: string, hash: ContentHash): ObjectEntry {
  return { path: path as ObjectPath, hash, size: 1, kind: 'file' }
}

const DEFAULT_SECTION_DIGEST = { hash: hashOf('d'), objectCount: 1, encrypted: false }

function manifest(
  objects: Record<string, ContentHash>,
  sections: Record<string, { hash: ContentHash; objectCount: number; encrypted: boolean }> = { settings: DEFAULT_SECTION_DIGEST },
): ManifestV2 {
  const out: Record<ObjectPath, ObjectEntry> = {}
  for (const [path, hash] of Object.entries(objects)) out[path as ObjectPath] = entry(path, hash)
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    providerId: 'provider-a',
    deviceId: 'device-a',
    createdAt: '2026-12-04T00:00:00.000Z',
    generation: 3,
    parentGeneration: 2,
    objects: out,
    tombstones: {},
    sections: sections as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  }
}

function landed(partial: Partial<LandedObjectRecord> & Pick<LandedObjectRecord, 'path' | 'action' | 'localHash' | 'remoteHash'>): LandedObjectRecord {
  return {
    path: partial.path as ObjectPath,
    action: partial.action,
    localHash: partial.localHash,
    remoteHash: partial.remoteHash,
    size: 1,
    kind: 'file',
    sectionId: 'settings',
  }
}

const A = hashOf('a')
const B = hashOf('b')
const M = hashOf('c')

function derive(overrides: {
  landed: readonly LandedObjectRecord[]
  observed: ManifestV2 | null
  baseline?: ManifestV2 | null
}) {
  return deriveRemoteMutationSet({
    groupId: 'group-a',
    sectionId: 'settings',
    landed: overrides.landed,
    observed: overrides.observed,
    baseline: overrides.baseline ?? null,
  })
}

test('push / pushed：put(path,H) + manifestRequired=true', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'pushed', localHash: A, remoteHash: A })],
    observed: manifest({}),
  })
  assert.deepEqual(set.objectMutations, [{ kind: 'put', path: 'settings/x.json', hash: A }])
  assert.equal(set.tombstonesChanged, false)
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['remote-object-changed'])
})

test('removed-remote：delete(path,priorHash) + 曾见过才推进墓碑 + manifestRequired', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'removed-remote', localHash: null, remoteHash: null })],
    observed: manifest({ 'settings/x.json': A }),
    baseline: manifest({ 'settings/x.json': A }),
  })
  assert.deepEqual(set.objectMutations, [{ kind: 'delete', path: 'settings/x.json', priorHash: A }])
  assert.equal(set.tombstonesChanged, true)
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['remote-object-changed', 'tombstone-advance'])
})

test('removed-remote：observed/baseline 都没见过 ⇒ delete 但不造墓碑', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'removed-remote', localHash: null, remoteHash: null })],
    observed: manifest({}),
    baseline: manifest({}),
  })
  assert.deepEqual(set.objectMutations, [{ kind: 'delete', path: 'settings/x.json', priorHash: null }])
  assert.equal(set.tombstonesChanged, false)
  assert.equal(set.manifestRequired, true)
})

test('merged（bidirectional 且远端新 hash）：put(path,merged) + manifestRequired', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'merged', localHash: M, remoteHash: M })],
    observed: manifest({ 'settings/x.json': A }),
  })
  assert.deepEqual(set.objectMutations, [{ kind: 'put', path: 'settings/x.json', hash: M }])
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['remote-object-changed'])
})

test('merged（mergedHash == remoteHash / pull 保留本机）：无远端变更、不提交 manifest', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'merged', localHash: B, remoteHash: B })],
    observed: manifest({ 'settings/x.json': B }),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.tombstonesChanged, false)
  assert.equal(set.manifestRequired, false)
  assert.deepEqual(set.reasons, [])
})

test('pulled：只动本机，零远端对象变更、manifestRequired=false', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'pulled', localHash: B, remoteHash: B })],
    observed: manifest({ 'settings/x.json': B }),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.tombstonesChanged, false)
  assert.equal(set.manifestRequired, false)
})

test('pulled（远端 manifest 与真实对象已漂移）：发出 put(path,remoteHash) 供可写轮当轮自愈 manifest', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'pulled', localHash: B, remoteHash: B })],
    observed: manifest({ 'settings/x.json': A }),
  })
  assert.deepEqual(set.objectMutations, [{ kind: 'put', path: 'settings/x.json', hash: B }])
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['remote-object-changed'])
})

test('removed-local：只删本机，零远端变更、manifestRequired=false', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'removed-local', localHash: null, remoteHash: null })],
    observed: manifest({}),
    baseline: manifest({ 'settings/x.json': A }),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.manifestRequired, false)
})

test('in-sync：双侧一致，无对象变更、manifestRequired=false', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'in-sync', localHash: B, remoteHash: B })],
    observed: manifest({ 'settings/x.json': B }),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.manifestRequired, false)
  assert.deepEqual(set.reasons, [])
})

test('skipped：方向/能力不允许，什么都不做', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'skipped', localHash: A, remoteHash: null })],
    observed: manifest({}),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.tombstonesChanged, false)
  assert.equal(set.manifestRequired, false)
})

test('both-null：双方都不存在且曾见过 ⇒ 墓碑推进，仅 tombstone-advance 需要提交', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'in-sync', localHash: null, remoteHash: null })],
    observed: manifest({}),
    baseline: manifest({ 'settings/x.json': A }),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.tombstonesChanged, true)
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['tombstone-advance'])
})

test('metadata-only：分区元数据缺口不单独触发 manifest 提交（metadataRequired=true, manifestRequired=false）', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'in-sync', localHash: B, remoteHash: B })],
    observed: manifest({ 'settings/x.json': B }, {}),
  })
  assert.deepEqual(set.objectMutations, [])
  assert.equal(set.manifestRequired, false)
  assert.equal(set.metadataRequired, true)
  assert.deepEqual(set.reasons, ['section-metadata'])
})

test('bootstrap：远端尚无清单且确有对象变更 ⇒ manifestRequired + manifest-bootstrap', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'pushed', localHash: A, remoteHash: A })],
    observed: null,
  })
  assert.deepEqual(set.objectMutations, [{ kind: 'put', path: 'settings/x.json', hash: A }])
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['remote-object-changed', 'manifest-bootstrap'])
})

test('bootstrap 不凭空发生：远端无清单且本轮零变更 ⇒ manifestRequired=false', () => {
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'skipped', localHash: A, remoteHash: null })],
    observed: null,
  })
  assert.equal(set.objectMutations.length, 0)
  assert.equal(set.tombstonesChanged, false)
  assert.equal(set.manifestRequired, false)
  assert.deepEqual(set.reasons, [])
})

test('无变化轮（全 in-sync 且远端清单/分区元数据完整）⇒ 不提交、不 bootstrap', () => {
  const digest = { hash: hashOf('d'), objectCount: 1, encrypted: false }
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'in-sync', localHash: B, remoteHash: B })],
    observed: manifest({ 'settings/x.json': B }, { settings: digest }),
    baseline: manifest({ 'settings/x.json': B }, { settings: digest }),
  })
  assert.equal(set.manifestRequired, false)
  assert.equal(set.metadataRequired, false)
  assert.deepEqual(set.reasons, [])
})

test('push 撤销同名墓碑：tombstonesChanged=true', () => {
  const observed = manifest({})
  observed.tombstones['settings/x.json' as ObjectPath] = { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-b', generation: 1 }
  const set = derive({
    landed: [landed({ path: 'settings/x.json', action: 'pushed', localHash: A, remoteHash: A })],
    observed,
  })
  assert.equal(set.tombstonesChanged, true)
  assert.equal(set.manifestRequired, true)
  assert.deepEqual(set.reasons, ['remote-object-changed', 'tombstone-advance'])
})
