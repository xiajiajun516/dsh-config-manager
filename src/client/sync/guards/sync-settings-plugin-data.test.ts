/**
 * SY-05 插件数据（p4/p5）的**诚实占位**守卫。
 *
 * 这一块最容易做坏的方式是「照稿把目录树画出来」：Mockup 有「已选 2 个插件 · 5 个目录」，
 * 而同步侧选择面只有分区级（`SyncSelectionPayload` = `sections` + `sessionsInclude`，没有 `includeItems`）。
 * 照图画就等于编数据，再给几个复选框就是骗人点。
 *
 * 所以这里钉的是「不许画」：
 *  - 视图里**没有** `Checkbox`；
 *  - 字典里**没有**带计数的插件/目录文案（无处可编「N 个插件」）；
 *  - 必须说出「本版不支持」以及为什么。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
/**
 * 阶段 5.7 起 `client/sync` 按职责分目录，被读的部件不再与守卫同层。
 * 因此按**文件名**在整棵 `client/sync` 下递归定位 —— 以后再分目录也不会静默读空。
 */
const SYNC_ROOT = join(DIR, '..')
function findSyncSource(dir: string, name: string): string | null {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      const hit = findSyncSource(p, name)
      if (hit !== null) return hit
    } else if (e.name === name) return p
  }
  return null
}
const read = (file: string): string => {
  const direct = join(SYNC_ROOT, file)
  if (existsSync(direct)) return readFileSync(direct, 'utf8')
  const hit = findSyncSource(SYNC_ROOT, file.split('/').pop() ?? file)
  if (hit === null) throw new Error('client/sync 树下找不到源文件: ' + file)
  return readFileSync(hit, 'utf8')
}
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const DIALOG = stripComments(read('SyncSettingsDialog.tsx'))

/** 取出 `view === 'pluginData'` 那一段（到下一个 `if (view ===` 或文件尾）。 */
function pluginDataBlock(code: string): string {
  const start = code.indexOf("if (view === 'pluginData')")
  assert.ok(start >= 0, '插件数据视图不存在（p4 必须有落点）')
  const next = code.indexOf("if (view === 'sessions')", start)
  return next < 0 ? code.slice(start) : code.slice(start, next)
}

test('S-01 插件数据视图不画复选框（本版没有目录级数据，勾了不生效）', () => {
  const block = pluginDataBlock(DIALOG)
  assert.doesNotMatch(block, /<Checkbox\b/, '不许画点了没用的复选框')
  assert.doesNotMatch(block, /<Switch\b/, '这一页不承载任何开关')
  // 反向自检
  assert.match('<Checkbox checked={x} />', /<Checkbox\b/)
})

test('S-02 必须说出「本版不支持」并给原因', () => {
  const block = pluginDataBlock(DIALOG)
  assert.match(block, /t\('mode\.pluginDataNoSource'\)/)
  assert.match(block, /t\('mode\.pluginDataReason'\)/)
})

test('S-03 内容页有入口行，且点它进 pluginData 视图', () => {
  assert.match(DIALOG, /setView\('pluginData'\)/, '入口必须真的切视图')
  assert.match(DIALOG, /t\('mode\.pluginDataOpen'\)/)
  // 入口在内容页（`tab === 'content'`）而不是加密页
  const contentIdx = DIALOG.indexOf("tab === 'content' && catalog.length > 0")
  assert.ok(contentIdx >= 0, '插件数据分组必须在内容页')
  assert.ok(DIALOG.indexOf("setView('pluginData')") > contentIdx)
})

test('S-04 摘要不许编「N 个插件 · M 个目录」这类计数', () => {
  for (const key of ['mode.pluginDataOn', 'mode.pluginDataOff'] as const) {
    assert.equal(zh[key].includes('{'), false, `${key} 不许带占位符：本版没有可分项的计数`)
    assert.equal(en[key].includes('{'), false, `${key} 不许带占位符`)
  }
  // 反向自检：带 {n} 的形状会被这条抓（示例字符串不进字典，只验规则成立）
  assert.ok('{n} 个插件'.includes('{'))
})

test('S-05 两个插件开关在内容页，不在加密页', () => {
  const contentIdx = DIALOG.indexOf("tab === 'content' && catalog.length > 0")
  // 加密页是三元的第一个分支：`tab === 'settings' ? ( … ) : catalog.length === 0 ? ( … )`
  const settingsStart = DIALOG.indexOf("tab === 'settings' ? (")
  const settingsEnd = DIALOG.indexOf(') : catalog.length === 0 ? (')
  assert.ok(settingsStart >= 0 && settingsEnd > settingsStart, '加密页分支边界定位失败（守卫不能静默失效）')
  const installIdx = DIALOG.indexOf("onTogglePluginSwitch('installPlugins'")
  const deleteIdx = DIALOG.indexOf("onTogglePluginSwitch('deletePlugins'")
  assert.ok(installIdx > contentIdx, '「恢复时安装/升级」必须在内容页')
  assert.ok(deleteIdx > contentIdx, '「跟随远端删除」必须在内容页')
  // 两个开关都不得落在加密页分支里
  for (const [name, idx] of [['installPlugins', installIdx], ['deletePlugins', deleteIdx]] as const) {
    assert.equal(idx > settingsStart && idx < settingsEnd, false, `${name} 不得再出现在加密页`)
  }
})

test('S-06 新键 zh/en 都在且非空', () => {
  const KEYS = [
    'mode.pluginData',
    'mode.pluginDataTitle',
    'mode.pluginDataOn',
    'mode.pluginDataOff',
    'mode.pluginDataOpen',
    'mode.pluginDataScope',
    'mode.pluginDataNoSource',
    'mode.pluginDataReason',
  ] as const
  const zhMissing = KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
})
