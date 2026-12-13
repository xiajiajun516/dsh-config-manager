/**
 * 决策页分区组头 + 确认页会话比对告警的源码级护栏（2026-11-28 用户点名的两处 UI 调整）。
 *
 * 为什么是源码级：本仓库 React 无组件测试框架（AGENTS.md：逻辑提炼到 src/ui/ 保证可测），
 * 「每个分区组都带整组选边按钮」「确认页不再渲染会话比对的数字摘要与口径说明」只能按源码结构钉住。
 * 断言只锚真实代码结构；读入口折 LF（根 `.gitattributes` 钉死 EOL，避免 CRLF 让跨行断言静默失真）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

/** 统一换行后读取（与 import-wizard-split.test.ts 同口径）。 */
const read = (rel: string): string =>
  fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').split('\r\n').join('\n')

const list = read('./ConflictList.tsx')
const steps = read('../../import/import-wizard-steps.tsx')

test('分区组头：每个组都渲染整组选边，危险组不再特判', () => {
  assert.doesNotMatch(
    list,
    /group\.danger\s*&&\s*\(\s*<div className=\{css\.conflictGroupBulk\}/,
    'bulk 不得再被 group.danger 包裹（否则退回「只有危险组能整组选边」）',
  )
  assert.match(list, /<div className=\{css\.conflictGroupBulk\}>/, '组内批量容器必须存在')
  const closeToggle = list.indexOf('</button>')
  const bulkAt = list.indexOf('css.conflictGroupBulk')
  assert.ok(closeToggle >= 0 && bulkAt > closeToggle, 'bulk 必须在折叠按钮关闭之后（兄弟节点）')
  assert.doesNotMatch(
    list.slice(closeToggle, bulkAt),
    /<button\b/,
    'bulk 与折叠按钮之间不得再开 button（塞进开关内部会让点击连带折叠）',
  )

  const fromBulk = list.slice(bulkAt)
  const block = fromBulk.slice(0, fromBulk.indexOf('</section>'))
  assert.equal(
    block.match(/resolveGroup\(/g)?.length,
    2,
    '两条组内批量都必须走 resolveGroup（逐项决议，不新增批量旁路）',
  )
})

test('确认页：只留会改变决定的会话比对告警', () => {
  for (const key of ['title', 'summary', 'sampled', 'hint']) {
    assert.doesNotMatch(
      steps,
      new RegExp('import\\.sessionCompare\\.' + key + '\\b'),
      '不得再渲染 import.sessionCompare.' + key,
    )
  }
  assert.match(steps, /import\.sessionCompare\.overwrite/, '覆盖本机新消息的 warn 必须保留')
  assert.match(steps, /import\.sessionCompare\.attachmentsMissing/, '附件缺失的 warn 必须保留')
  assert.match(steps, /import\.sessionCompare\.unreadable/, '本机读不出的 hint 必须保留')
  assert.match(
    steps,
    /if \(!overwrites && !missingAttachments && !unreadable\) return null/,
    '三条告警都不成立时整块返回 null（不留空 Card）',
  )
})
