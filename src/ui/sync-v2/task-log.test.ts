/**
 * 任务执行日志视图的断言（SY-13 `log` 态）。
 *
 * 两条最要紧的：**没有日志就不出控件**（`T-01`），**⚠ 并入失败位**（`T-03`）。
 * 前者防止「点开看见空白」，后者防止表头出现「⚠ 2 · ✗ 0」这种没人要判的分类学。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { taskLogView } from './task-log.ts'

test('T-01 空日志 → null（不出折叠头，不是「0 行」）', () => {
  assert.equal(taskLogView({ log: [] }), null)
})

test('T-02 项记录按收尾行计数：成功 / 跳过 / 失败各归各位', () => {
  const view = taskLogView({
    log: ['▶ skills/a.md', '✓ skills/a.md', '▶ skills/b.md', '✓ skills/b.md', '⏭ skills/c.md', '✗ skills/d.md'],
  })
  assert.notEqual(view, null)
  if (view === null) return
  assert.deepEqual(view.counts, { ok: 2, fail: 1, skip: 1 })
  assert.equal(view.lines.length, 6, '行文本要原样保留（渲染层还要逐行脱敏）')
})

test('T-03 ⚠ 并入失败位：用户要判的是「有没有要处理的」', () => {
  const view = taskLogView({ log: ['⚠ settings/x.json', '✗ settings/y.json'] })
  assert.notEqual(view, null)
  if (view === null) return
  assert.equal(view.counts.fail, 2, '⚠ 必须并进失败位，否则表头会出现「⚠ 1 · ✗ 1」')
  assert.equal(view.counts.ok, 0)
})

test('T-04 只有说明行（没有 ▶/✓）也返回视图，计数全 0', () => {
  const view = taskLogView({ log: ['$ dsh sync pull', '读不到远端清单，回退整份比较'] })
  assert.notEqual(view, null)
  if (view === null) return
  assert.deepEqual(view.counts, { ok: 0, fail: 0, skip: 0 })
  assert.equal(view.lines[0], '$ dsh sync pull')
})

test('T-05 字形与导入页同一套（✓ / ✗ / –）', () => {
  const view = taskLogView({ log: ['✓ a'] })
  assert.notEqual(view, null)
  if (view === null) return
  assert.equal(view.glyphs.ok, '\u2713')
  assert.equal(view.glyphs.fail, '\u2717')
  assert.equal(view.glyphs.skip, '\u2013')
})

test('T-06 不截断：行数与输入一致（上限由契约保证，模型不自己砍）', () => {
  const log = Array.from({ length: 120 }, (_, i) => '✓ item-' + String(i))
  const view = taskLogView({ log })
  assert.notEqual(view, null)
  if (view === null) return
  assert.equal(view.lines.length, 120)
  assert.equal(view.counts.ok, 120)
})
