import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONFLICT_PREVIEW_MAX_CHARS,
  conflictHashRows,
  conflictPreviewSections,
  hasConflictPreview,
} from './sync-conflict-preview.ts'

test('三方按固定顺序：本地 → 远端 → 祖先', () => {
  const sections = conflictPreviewSections({ local: { a: 1 }, remote: { a: 2 }, ancestor: { a: 1 } })
  assert.deepEqual(sections.map((s) => s.side), ['local', 'remote', 'ancestor'])
  assert.equal(sections.every((s) => s.absent === false), true)
});

test('对象值序列化成缩进 JSON，字符串原样给（不二次转义）', () => {
  const [local] = conflictPreviewSections({ local: { theme: 'dark', fontSize: 14 } })
  assert.match(local!.text, /"theme": "dark"/)
  assert.match(local!.text, /\n/)

  const [asString] = conflictPreviewSections({ local: 'plain text' })
  assert.equal(asString!.text, 'plain text')
});

test('缺失的一侧标 absent（界面据此显示「无」而不是空白）', () => {
  const sections = conflictPreviewSections({ local: 'x' })
  assert.equal(sections[0]!.absent, false)
  assert.equal(sections[1]!.absent, true)
  assert.equal(sections[1]!.text, '')
  assert.equal(sections[2]!.absent, true)
});

test('超长内容截断并加省略号（一个巨大 JSON 不得撑满整屏）', () => {
  const huge = 'x'.repeat(CONFLICT_PREVIEW_MAX_CHARS + 500)
  const [local] = conflictPreviewSections({ local: huge })
  assert.equal(local!.text.length, CONFLICT_PREVIEW_MAX_CHARS + 1)
  assert.equal(local!.text.endsWith('…'), true)
});

test('循环引用不抛错（渲染期不能把整页打挂）', () => {
  const loop: Record<string, unknown> = {}
  loop.self = loop
  const [local] = conflictPreviewSections({ local: loop })
  assert.equal(typeof local!.text, 'string')
});

test('hasConflictPreview：全空为 false，有 diff 或有任一侧为 true', () => {
  assert.equal(hasConflictPreview(undefined), false)
  assert.equal(hasConflictPreview({}), false)
  assert.equal(hasConflictPreview({ diff: '   ' }), false)
  assert.equal(hasConflictPreview({ diff: '- a\n+ b' }), true)
  assert.equal(hasConflictPreview({ ancestor: null }), true)
});

test('conflictHashRows：过滤空侧、按 local→remote→ancestor 排序并截断超长 sha256', () => {
  assert.deepEqual(conflictHashRows(undefined), [])
  assert.deepEqual(conflictHashRows({}), [])
  const rows = conflictHashRows({
    hashes: {
      ancestor: null,
      remote: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      local: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    },
  })
  assert.deepEqual(rows, [
    { side: 'local', shortHash: 'sha256:aaaaaaaa…' },
    { side: 'remote', shortHash: 'sha256:bbbbbbbb…' },
  ])
});
