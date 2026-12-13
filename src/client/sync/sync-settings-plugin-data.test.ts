/**
 * 同步设置弹窗中「插件数据」内联目录树与插件开关落位守卫。
 *
 * 确认：
 *  - 旧占位子视图（`view === 'pluginData'` / `mode.pluginDataNoSource`）与底部重复「插件数据」行已移除；
 *  - 分区树内的 `pluginData` 行支持展开并渲染插件 → 目录树（复用 `buildBackupAreaTree` 与三态逻辑）；
 *  - 两个插件策略开关（`installPlugins` / `deletePlugins`）仍在内容页，不在加密/设置页。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = dirname(fileURLToPath(import.meta.url))
const read = (file: string): string => readFileSync(join(DIR, file), 'utf8')
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const DIALOG = stripComments(read('SyncSettingsDialog.tsx'))

test('S-01 已移除旧占位子视图与底部重复插件数据入口', () => {
  assert.doesNotMatch(DIALOG, /view === 'pluginData'/, '不再使用旧占位子视图')
  assert.doesNotMatch(DIALOG, /setView\('pluginData'\)/, '不再保留跳转占位子视图的按钮')
  assert.doesNotMatch(DIALOG, /mode\.pluginDataNoSource/, '不再渲染「本版不支持」占位提示')
  assert.doesNotMatch(DIALOG, /mode\.pluginDataOpen/, '不再在底部渲染重复的「插件数据 → 查看明细」行')
})

test('S-02 分区树内联展开 pluginData / pluginAssets 并复用插件 → 目录树三态模型', () => {
  assert.match(DIALOG, /buildBackupAreaTree\('pluginData'/, 'pluginData 必须复用 buildBackupAreaTree')
  assert.match(DIALOG, /buildBackupAreaTree\('pluginAssets'/, 'pluginAssets 必须复用 buildBackupAreaTree')
  assert.match(DIALOG, /syncPluginAreaSectionState\(/, '顶层行必须走三态判定')
  assert.match(DIALOG, /syncPluginAreaGroupState\(/, '插件分组行必须走三态判定')
  assert.match(DIALOG, /isSyncPluginAreaUnitChecked\(/, '目录叶子必须按对应白名单判勾选')
  assert.match(DIALOG, /toggleSyncPluginAreaUnits\(/, '目录/分组勾选必须更新对应白名单')
  assert.match(DIALOG, /toggleSyncPluginAreaSection\(/, '顶层勾选必须联动对应白名单')
})

test('S-03 两个插件开关在内容页，不在加密/设置页', () => {
  const contentIdx = DIALOG.indexOf("tab === 'content' && catalog.length > 0")
  const settingsStart = DIALOG.indexOf("tab === 'settings' ? (")
  const settingsEnd = DIALOG.indexOf(') : catalog.length === 0 ? (')
  assert.ok(contentIdx >= 0, '插件分组必须在内容页')
  assert.ok(settingsStart >= 0 && settingsEnd > settingsStart, '加密页分支边界定位失败（守卫不能静默失效）')
  const installIdx = DIALOG.indexOf("onTogglePluginSwitch('installPlugins'")
  const deleteIdx = DIALOG.indexOf("onTogglePluginSwitch('deletePlugins'")
  assert.ok(installIdx > contentIdx, '「恢复时安装/升级」必须在内容页')
  assert.ok(deleteIdx > contentIdx, '「跟随远端删除」必须在内容页')
  for (const [name, idx] of [['installPlugins', installIdx], ['deletePlugins', deleteIdx]] as const) {
    assert.equal(idx > settingsStart && idx < settingsEnd, false, `${name} 不得再出现在加密页`)
  }
})
