/**
 * 历史页 · 损坏条目守卫（history-A8）。
 *
 * 为什么必须是源码守卫：`corrupted: string[]` 是宿主已经回传的文件名清单，问题在于面板
 * 只把它渲染成一个计数徽章 —— 用户知道「有坏文件」，但不知道是哪些、也无从处理。
 * 类型检查与纯函数单测都抓不到「拿到清单却只显示长度」。
 *
 * 反向断言：
 *  - 只给计数、不列文件名 → 用户无法定位；
 *  - 给一个调用不存在的清理端点的按钮 → 点了必然失败（造假按钮）；
 *  - 文件名不经 redact 直接渲染 → 历史文件名可能含敏感片段，绕过脱敏兜底。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PANEL_PATH = 'src/client/history/HistoryPanel.tsx'
const panel = readFileSync(PANEL_PATH, 'utf8')

/** 截出损坏条目那段渲染块（从 `corrupted.map(` 往前 700 / 往后 1000 字符） */
function corruptedBlock(): string {
  const at = panel.indexOf('corrupted.map(')
  assert.ok(at >= 0, PANEL_PATH + ' 里找不到 corrupted.map —— 损坏条目又只给计数了')
  return panel.slice(Math.max(0, at - 700), at + 1000)
}

test('A8：损坏条目必须逐条列出文件名（只给计数用户无从处理）', () => {
  assert.match(panel, /corrupted\.map\(/, '必须逐条渲染损坏文件名')
  assert.match(panel, /history\.corruptedList/, '列表必须有可访问名（role=list 的 aria-label）')
  assert.match(
    panel,
    /history\.corruptedHint/,
    '必须说明「插件不读取也不删除这些文件」（否则用户找不到删除按钮会更困惑）',
  )
})

test('A8：文件名渲染前必须过 redact（与页内其它自由文本同口径）', () => {
  const block = corruptedBlock()
  assert.match(block, /redact\(name\)/, '文件名必须经 redact() 兜底')
})

test('A8：后端没有清理端点 → 不得给假按钮', () => {
  const block = corruptedBlock()
  assert.equal(
    /<Button/.test(block),
    false,
    '损坏条目块内不得出现按钮：宿主没有「清理损坏历史」端点，按钮点了只会失败',
  )
})
