/**
 * 基线清单持久化单测（Wave 8）。
 *
 * 三条必须被钉住的口径：① 只有 ENOENT 是「没建过」；② 读不出必须抛（坏基线 != 首次同步）；
 * ③ groupId 非法即拒，绝不拼进文件名。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import type { ManifestV2, ObjectEntry } from '../contracts.ts'
import { hashOf } from '../coordinator/test-fixtures.ts'
import {
  BASELINE_SCHEMA,
  BaselineStoreError,
  DEFAULT_BASELINE_GROUP,
  baselineKeyOf,
  collectBaselineKeepHashes,
  createBaselineStore,
} from './baseline-store.ts'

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

async function withDir(run: (syncDir: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-baseline-'))
  try {
    await run(join(root, 'sync'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('read：没建过基线返回 null（只有 ENOENT 算「没有」）', async () => {
  await withDir(async (syncDir) => {
    const store = createBaselineStore({ syncDir })
    assert.equal(await store.read(null), null)
    assert.equal(await store.read('group-a'), null)
  })
})

test('write + read：清单原样回来，schema / groupId / savedAt 都在盘上', async () => {
  await withDir(async (syncDir) => {
    const store = createBaselineStore({ syncDir, now: () => 1_700_000_000_000 })
    const manifest = manifestOf([entry('skills/a.md', 1), entry('skills/b.md', 2)])
    await store.write('group-a', manifest)

    const back = await store.read('group-a')
    assert.deepEqual(back, manifest)

    const raw = await readFile(join(syncDir, 'v2', 'baseline', 'group-a.json'), 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    assert.equal(parsed['schema'], BASELINE_SCHEMA)
    assert.equal(parsed['groupId'], 'group-a')
    assert.equal(parsed['savedAt'], 1_700_000_000_000)
  })
})

test('read：JSON 坏了必须抛，不能退化成 null（否则一次误判就全量重推）', async () => {
  await withDir(async (syncDir) => {
    const file = join(syncDir, 'v2', 'baseline', 'group-a.json')
    await writeFile(file, '{ not json', 'utf8').catch(async () => {
      const { mkdir } = await import('node:fs/promises')
      await mkdir(join(syncDir, 'v2', 'baseline'), { recursive: true })
      await writeFile(file, '{ not json', 'utf8')
    })

    const store = createBaselineStore({ syncDir })
    await assert.rejects(
      () => store.read('group-a'),
      (error: unknown) => error instanceof BaselineStoreError && error.code === 'baseline-corrupt',
    )
  })
})

test('read：schema 不符 / 清单校验失败都抛（残缺清单不许当基线）', async () => {
  await withDir(async (syncDir) => {
    const dir = join(syncDir, 'v2', 'baseline')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(dir, { recursive: true })
    const store = createBaselineStore({ syncDir })

    await writeFile(join(dir, 'old-schema.json'), JSON.stringify({ schema: 'x', groupId: 'old-schema', manifest: manifestOf([]) }), 'utf8')
    await assert.rejects(
      () => store.read('old-schema'),
      (error: unknown) => error instanceof BaselineStoreError && error.code === 'baseline-corrupt',
    )

    await writeFile(
      join(dir, 'bad-manifest.json'),
      JSON.stringify({ schema: BASELINE_SCHEMA, groupId: 'bad-manifest', savedAt: 1, manifest: { schema: 'nope' } }),
      'utf8',
    )
    await assert.rejects(
      () => store.read('bad-manifest'),
      (error: unknown) => error instanceof BaselineStoreError && error.code === 'baseline-corrupt',
    )
  })
})

test('groupId 非法：分隔符 / 上跳 / 空串 / 超长都被拒，且不落任何文件', async () => {
  await withDir(async (syncDir) => {
    const store = createBaselineStore({ syncDir })
    const bad = ['../escape', 'a/b', 'a\\b', '', '.hidden', 'x'.repeat(65), 'g roup']
    for (const groupId of bad) {
      assert.throws(
        () => baselineKeyOf(groupId),
        (error: unknown) => error instanceof BaselineStoreError && error.code === 'invalid-group-id',
        '应拒绝: ' + JSON.stringify(groupId),
      )
      await assert.rejects(
        () => store.write(groupId, manifestOf([])),
        (error: unknown) => error instanceof BaselineStoreError && error.code === 'invalid-group-id',
      )
    }
    assert.equal(existsSync(join(syncDir, 'v2', 'baseline')), false)
  })
})

test('目录自动创建；null groupId 落 default，合法 id 原样作文件名', async () => {
  await withDir(async (syncDir) => {
    const store = createBaselineStore({ syncDir })
    await store.write(null, manifestOf([entry('skills/a.md', 1)]))
    await store.write('group-a.b_1', manifestOf([entry('skills/b.md', 2)]))

    const names = (await readdir(join(syncDir, 'v2', 'baseline'))).sort()
    assert.deepEqual(names, [`${DEFAULT_BASELINE_GROUP}.json`, 'group-a.b_1.json'])
    assert.deepEqual(await store.read(null), manifestOf([entry('skills/a.md', 1)]))
  })
})

test('collectBaselineKeepHashes：合并所有 baseline 的对象 hash；任一基线损坏即 ok=false', async () => {
  await withDir(async (syncDir) => {
    const empty = await collectBaselineKeepHashes(syncDir)
    assert.deepEqual(empty, { ok: true, keepHashes: new Set(), baselineCount: 0, unreadableGroups: [] })

    const store = createBaselineStore({ syncDir })
    await store.write(null, manifestOf([entry('skills/a.md', 1)]))
    await store.write('group-a', manifestOf([entry('skills/b.md', 2), entry('skills/c.md', 3)]))

    const normal = await collectBaselineKeepHashes(syncDir)
    assert.equal(normal.ok, true)
    assert.equal(normal.baselineCount, 2)
    assert.deepEqual([...normal.keepHashes].sort(), [hashOf(1), hashOf(2), hashOf(3)].sort())

    await writeFile(join(syncDir, 'v2', 'baseline', 'group-a.json'), '{broken', 'utf8')
    const broken = await collectBaselineKeepHashes(syncDir)
    assert.equal(broken.ok, false, '任一基线读不出就必须 blocking，调用方不得据此删')
    assert.deepEqual(broken.unreadableGroups, ['group-a'])
    assert.deepEqual([...broken.keepHashes], [hashOf(1)], '可读基线的 hash 仍返回供诊断')
  })
})
