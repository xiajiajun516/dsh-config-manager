import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { SectionId } from '../../src/schema/types.ts'
import type { ChangeRecord, ContentHash, ObjectPath } from '../../src/sync/v2/contracts.ts'
import { createSyncV2Ledger } from '../../src/sync/v2/state/ledger.ts'
import { makeSyncV2Engine } from '../../src/sync/v2/engine/assemble.ts'

const hash = (n: number): ContentHash => `sha256:${String(n).padStart(64, '0')}`

function rec(partial: Partial<ChangeRecord> & Pick<ChangeRecord, 'seq' | 'txId' | 'at' | 'path' | 'source'>): ChangeRecord {
  return partial
}

test('账本列表：分页无重无漏、搜索/来源/分区/时间过滤与摘要字段', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-undo-list-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const ledger = createSyncV2Ledger({ syncDir: dir })
  const records: Array<[string, ChangeRecord[]]> = [
    ['tx-a', [
      rec({ seq: 1, txId: 'tx-a', at: '2026-12-14T00:00:00.000Z', path: 'skills/a/SKILL.md', beforeHash: hash(1), afterHash: hash(2), source: 'remote', sectionId: 'skills' as SectionId }),
      rec({ seq: 2, txId: 'tx-a', at: '2026-12-14T00:00:01.000Z', path: 'skills/b/SKILL.md', beforeHash: hash(2), afterHash: hash(3), source: 'merge', sectionId: 'skills' as SectionId }),
    ]],
    ['tx-b', [
      rec({ seq: 1, txId: 'tx-b', at: '2026-12-13T00:00:00.000Z', path: 'settings/x.json', beforeHash: hash(4), source: 'delete', sectionId: 'settings' as SectionId }),
    ]],
    ['tx-c', [
      rec({ seq: 1, txId: 'tx-c', at: '2026-12-12T00:00:00.000Z', path: 'skills/c.md', afterHash: hash(5), source: 'remote', sectionId: 'skills' as SectionId }),
    ]],
  ]
  for (const [txId, list] of records) {
    for (const record of list) await ledger.appendRecord(txId, record)
    await ledger.commitTx(txId)
  }
  const engine = makeSyncV2Engine(dir, {
    readCurrentHashes: async () => ({}),
    readObjectBytes: async () => null,
  })

  const seen: string[] = []
  let cursor: string | undefined
  for (let i = 0; i < 5; i += 1) {
    const page = await engine.listUndoTxs!({ limit: 1, ...(cursor === undefined ? {} : { cursor }) })
    seen.push(...page.txs.map((tx) => tx.txId))
    if (page.nextCursor === null) break
    cursor = page.nextCursor
  }
  assert.deepEqual([...seen].sort(), ['tx-a', 'tx-b', 'tx-c'], '分页覆盖全部事务且不重复')
  assert.equal(new Set(seen).size, seen.length)

  const all = await engine.listUndoTxs!({ limit: 20 })
  const txA = all.txs.find((tx) => tx.txId === 'tx-a')!
  assert.equal(txA.sectionId, 'skills')
  assert.equal(txA.objectCount, 2)
  assert.deepEqual(txA.sourceCounts, { local: 0, remote: 1, merge: 1, delete: 0 })
  assert.deepEqual(txA.paths, ['skills/a/SKILL.md', 'skills/b/SKILL.md'])

  const deleted = await engine.listUndoTxs!({ limit: 20, source: 'delete' })
  assert.deepEqual(deleted.txs.map((tx) => tx.txId), ['tx-b'])
  const settings = await engine.listUndoTxs!({ limit: 20, sectionId: 'settings' as SectionId })
  assert.deepEqual(settings.txs.map((tx) => tx.txId), ['tx-b'])
  const searched = await engine.listUndoTxs!({ limit: 20, query: 'SKILL.MD' })
  assert.deepEqual(searched.txs.map((tx) => tx.txId), ['tx-a'])
  const since = await engine.listUndoTxs!({ limit: 20, since: '2026-12-13T12:00:00.000Z' })
  assert.deepEqual(since.txs.map((tx) => tx.txId), ['tx-a'])
  await assert.rejects(() => engine.listUndoTxs!({ cursor: 'bad' }), /undo-ledger-invalid/)
})

test('账本详情与 diff：逐路径动作/来源/撤销判定、before→after 差异与不可用降级', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-undo-detail-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const ledger = createSyncV2Ledger({ syncDir: dir })
  const beforeText = new TextEncoder().encode('name: old\n')
  const afterText = new TextEncoder().encode('name: new\n')
  const beforeHash = await ledger.putBlob(beforeText)
  const afterHash = await ledger.putBlob(afterText)
  const binBefore = new Uint8Array([0, 1, 2, 3])
  const binAfter = new Uint8Array([0, 1, 2, 4])
  const binBeforeHash = await ledger.putBlob(binBefore)
  const binAfterHash = await ledger.putBlob(binAfter)
  const path = 'skills/a.md' as ObjectPath
  const binPath = 'skills/bin.dat' as ObjectPath
  await ledger.appendRecord('tx-d', rec({ seq: 1, txId: 'tx-d', at: '2026-12-14T00:00:00.000Z', path, beforeHash, afterHash, source: 'remote', sectionId: 'skills' as SectionId }))
  await ledger.appendRecord('tx-d', rec({ seq: 2, txId: 'tx-d', at: '2026-12-14T00:00:01.000Z', path: binPath, beforeHash: binBeforeHash, afterHash: binAfterHash, source: 'merge', sectionId: 'skills' as SectionId }))
  await ledger.commitTx('tx-d')
  const bytes = new Map<string, Uint8Array>([
    [beforeHash, beforeText], [afterHash, afterText], [binBeforeHash, binBefore], [binAfterHash, binAfter],
  ])
  const engine = makeSyncV2Engine(dir, {
    readCurrentHashes: async () => ({ [path]: afterHash, [binPath]: binAfterHash }),
    readObjectBytes: async (_p, h) => bytes.get(h) ?? null,
  })

  const detail = await engine.undoDetail!('tx-d')
  assert.equal(detail.sectionId, 'skills')
  assert.equal(detail.entries.length, 2)
  const entry = detail.entries.find((e) => e.path === path)!
  assert.equal(entry.source, 'remote')
  assert.equal(entry.action, 'overwrite')
  assert.deepEqual(entry.undo, { kind: 'restore' })
  assert.equal(detail.entries.find((e) => e.path === binPath)!.action, 'merge')

  const diff = await engine.undoDiff!('tx-d', path)
  assert.equal(diff.available, true)
  if (diff.available) {
    assert.equal(diff.before, 'present')
    assert.equal(diff.after, 'present')
    assert.ok(diff.lines.some((line) => line.kind === 'del' && line.text === 'name: old'))
    assert.ok(diff.lines.some((line) => line.kind === 'add' && line.text === 'name: new'))
  }
  const binary = await engine.undoDiff!('tx-d', binPath)
  assert.equal(binary.available, false)
  if (!binary.available) assert.equal(binary.reason, 'binary')

  await assert.rejects(() => engine.undoDiff!('tx-d', 'skills/not-in-tx.md'), /undo-diff-not-found/)
  await assert.rejects(() => engine.undoDetail!('tx-missing'), /undo-not-found/)
})
