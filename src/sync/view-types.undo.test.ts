import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChangeRecord, ContentHash } from './contracts.ts'
import {
  decodeUndoTxCursor,
  encodeUndoTxCursor,
  selectRepresentativePaths,
  summarizeUndoRecords,
  undoActionOf,
  undoSourceCounts,
} from './view-types.ts'

const H1 = `sha256:${'1'.repeat(64)}` as ContentHash
const H2 = `sha256:${'2'.repeat(64)}` as ContentHash
const H3 = `sha256:${'3'.repeat(64)}` as ContentHash

test('代表路径：排序后按父目录去重各取一条，最多 2 条，不足用剩余路径补足', () => {
  assert.deepEqual(
    selectRepresentativePaths(['skills/b/SKILL.md', 'skills/a/SKILL.md', 'skills/a/other.md', 'settings/x.json']),
    ['settings/x.json', 'skills/a/SKILL.md'],
  )
  assert.deepEqual(selectRepresentativePaths(['skills/a/one.md', 'skills/a/two.md', 'skills/a/three.md']), ['skills/a/one.md', 'skills/a/three.md'])
  assert.deepEqual(selectRepresentativePaths(['only.json']), ['only.json'])
  assert.deepEqual(selectRepresentativePaths([]), [])
})

test('账本记录聚合：每路径取最早 before / 最晚 after 与 source；来源计数合计=文件数', () => {
  const records: ChangeRecord[] = [
    { seq: 1, txId: 'tx1', at: '2026-12-14T00:00:00.000Z', path: 'skills/a.md', beforeHash: H1, afterHash: H2, source: 'remote', sectionId: 'skills' },
    { seq: 2, txId: 'tx1', at: '2026-12-14T00:00:01.000Z', path: 'skills/a.md', beforeHash: H2, afterHash: H3, source: 'merge', sectionId: 'skills' },
    { seq: 3, txId: 'tx1', at: '2026-12-14T00:00:02.000Z', path: 'skills/new.md', afterHash: H3, source: 'remote', sectionId: 'skills' },
    { seq: 4, txId: 'tx1', at: '2026-12-14T00:00:03.000Z', path: 'skills/gone.md', beforeHash: H1, source: 'delete', sectionId: 'skills' },
  ]
  const summary = summarizeUndoRecords(records)
  assert.equal(summary.at, '2026-12-14T00:00:03.000Z')
  assert.equal(summary.sectionId, 'skills')
  assert.deepEqual(summary.paths.map((p) => p.path), ['skills/a.md', 'skills/gone.md', 'skills/new.md'])
  const a = summary.paths[0]!
  assert.equal(a.beforeHash, H1, '最早 before 保留')
  assert.equal(a.afterHash, H3, '最晚 after')
  assert.equal(a.source, 'merge', '最后写入的 source')
  assert.deepEqual(undoSourceCounts(summary.paths), { local: 0, remote: 1, merge: 1, delete: 1 })
  assert.equal(undoActionOf(summary.paths[1]!), 'delete')
  assert.equal(undoActionOf(summary.paths[2]!), 'create')
  assert.equal(undoActionOf(a), 'merge')
  assert.equal(undoActionOf({ source: 'remote', beforeHash: H1, afterHash: H2 }), 'overwrite')
  assert.equal(undoActionOf({ source: 'merge', beforeHash: H1, afterHash: H2 }), 'merge')
})

test('缺 sectionId 的旧记录降级为 null；多处不一致也 fail-closed 为 null', () => {
  const legacy: ChangeRecord[] = [
    { seq: 1, txId: 'old', at: '2026-12-01T00:00:00.000Z', path: 'a.md', beforeHash: H1, afterHash: H2, source: 'remote' },
  ]
  assert.equal(summarizeUndoRecords(legacy).sectionId, null)
  const mixed: ChangeRecord[] = [
    { seq: 1, txId: 'm', at: '2026-12-01T00:00:00.000Z', path: 'a.md', beforeHash: H1, afterHash: H2, source: 'remote', sectionId: 'settings' },
    { seq: 2, txId: 'm', at: '2026-12-01T00:00:01.000Z', path: 'b.md', beforeHash: H1, afterHash: H2, source: 'remote', sectionId: 'skills' },
  ]
  assert.equal(summarizeUndoRecords(mixed).sectionId, null)
})

test('cursor 编解码：合法往返，非法形状返回 null', () => {
  const encoded = encodeUndoTxCursor({ txId: 'tx-1', doneMtimeMs: 1234.5 })
  assert.deepEqual(decodeUndoTxCursor(encoded), { txId: 'tx-1', doneMtimeMs: 1234.5 })
  assert.equal(decodeUndoTxCursor('not-a-cursor'), null)
  assert.equal(decodeUndoTxCursor('12:../escape'), null)
  assert.equal(decodeUndoTxCursor('abc:tx-1'), null)
})
