/**
 * plugin-count-view 单测（issue #177）：插件计数注记与差值归因。
 *
 * 规矩是「不许猜」：只有差 1 且自身确实在已装清单里才允许归因到自身，
 * 其余差值一律只说口径、不甩锅；数字对得上 / 空清单不出一句话。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PLUGIN_SELF_NAME,
  PLUGINS_EXCLUDES_SELF_KEY,
  PLUGIN_SECTION,
  pluginCountView,
} from './plugin-count-view.ts'

test('只有备份条数（总览/导出页）：出「不含自身」口径说明，不谈差值', () => {
  const view = pluginCountView({ backupCount: 22 })
  assert.equal(view.noteKey, PLUGINS_EXCLUDES_SELF_KEY, '拿不到已装数时也必须给口径说明')
  assert.equal(view.diff, null, '没有已装数就没有差值')
  assert.equal(view.attribution, 'none')
  assert.equal(view.backupCount, 22)
  assert.equal(view.installedCount, null)
  assert.equal(view.noteParams.self, DEFAULT_PLUGIN_SELF_NAME)
})

test('空备份清单：不出注记（0 条时「少一条」不成立）', () => {
  const empty = pluginCountView({ backupCount: 0 })
  assert.equal(empty.noteKey, null)
  assert.equal(empty.attribution, 'none')
  assert.equal(empty.diff, null)

  const withInstalled = pluginCountView({ backupCount: 0, installedCount: 23 })
  assert.equal(withInstalled.noteKey, null, '空清单即便有已装数也不写注记')
  assert.equal(withInstalled.attribution, 'none', '空清单的差值不归因给自身')
})

test('差值为 0：不出注记（数字对得上，再加一句就是噪音）', () => {
  const view = pluginCountView({ backupCount: 23, installedCount: 23, selfInstalled: true })
  assert.equal(view.diff, 0)
  assert.equal(view.noteKey, null)
  assert.equal(view.attribution, 'none')
  assert.equal(view.attributedTo, null)
})

test('市场 23 / 备份 22 且自身在已装清单：差 1 归因 self', () => {
  const view = pluginCountView({ backupCount: 22, installedCount: 23, selfInstalled: true })
  assert.equal(view.diff, 1, '差值 = 已装数 − 备份条数')
  assert.equal(view.attribution, 'self')
  assert.equal(view.attributedTo, DEFAULT_PLUGIN_SELF_NAME)
  assert.equal(view.noteKey, PLUGINS_EXCLUDES_SELF_KEY)
  assert.equal(view.noteParams.self, DEFAULT_PLUGIN_SELF_NAME)
})

test('差 1 但自身不在已装清单：不得归因 self', () => {
  for (const selfInstalled of [false, undefined]) {
    const view = pluginCountView({ backupCount: 22, installedCount: 23, selfInstalled })
    assert.equal(view.diff, 1)
    assert.equal(view.attribution, 'unexplained', '自身不在清单里就没有排除这回事: ' + String(selfInstalled))
    assert.equal(view.attributedTo, null)
    assert.equal(view.noteKey, PLUGINS_EXCLUDES_SELF_KEY, '口径说明仍然成立')
  }
})

test('差 >1 不得归因 self（哪怕自身在清单里）', () => {
  const view = pluginCountView({ backupCount: 22, installedCount: 25, selfInstalled: true })
  assert.equal(view.diff, 3)
  assert.equal(view.attribution, 'unexplained')
  assert.equal(view.attributedTo, null)
  assert.equal(view.noteKey, PLUGINS_EXCLUDES_SELF_KEY)

  const one = pluginCountView({ backupCount: 22, installedCount: 24, selfInstalled: true })
  assert.equal(one.diff, 2)
  assert.equal(one.attribution, 'unexplained', '差 2 就不止是自身被排除了')
})

test('备份反而比已装多（差值为负）：不归因 self，差值如实为负', () => {
  const view = pluginCountView({ backupCount: 23, installedCount: 22, selfInstalled: true })
  assert.equal(view.diff, -1)
  assert.equal(view.attribution, 'unexplained')
  assert.equal(view.attributedTo, null)
  assert.equal(view.noteKey, PLUGINS_EXCLUDES_SELF_KEY)
})

test('selfName 为空串（适配器不过滤自身）：差 1 也不归因 self', () => {
  const view = pluginCountView({ backupCount: 22, installedCount: 23, selfName: '', selfInstalled: true })
  assert.equal(view.attribution, 'unexplained')
  assert.equal(view.attributedTo, null)
  assert.equal(view.noteParams.self, '', '参数如实传空串，不偷偷回落到缺省包名')
})

test('自定义自身包名：归因与文案参数都用调用方给的包名', () => {
  const view = pluginCountView({ backupCount: 1, installedCount: 2, selfName: 'my-fork', selfInstalled: true })
  assert.equal(view.attribution, 'self')
  assert.equal(view.attributedTo, 'my-fork')
  assert.equal(view.noteParams.self, 'my-fork')
})

test('脏计数（负数 / 小数 / NaN / Infinity）不渗进差值', () => {
  assert.equal(pluginCountView({ backupCount: -5 }).backupCount, 0)
  assert.equal(pluginCountView({ backupCount: 22.9 }).backupCount, 22)
  assert.equal(pluginCountView({ backupCount: Number.NaN }).noteKey, null, 'NaN 按空清单处理')
  assert.equal(pluginCountView({ backupCount: 22, installedCount: Number.POSITIVE_INFINITY }).installedCount, null)
  const fractional = pluginCountView({ backupCount: 22, installedCount: 23.7, selfInstalled: true })
  assert.equal(fractional.installedCount, 23)
  assert.equal(fractional.diff, 1)
})

test('纯函数：不修改入参', () => {
  const input = { backupCount: 22, installedCount: 23, selfInstalled: true }
  const snapshot = JSON.stringify(input)
  pluginCountView(input)
  assert.equal(JSON.stringify(input), snapshot)
})

test('常量与适配器同口径：插件分区 id / 缺省自身包名', () => {
  assert.equal(PLUGIN_SECTION, 'plugins')
  assert.equal(DEFAULT_PLUGIN_SELF_NAME, 'dsh-config-manager')
  assert.equal(PLUGINS_EXCLUDES_SELF_KEY, 'overview.sections.pluginsExcludesSelf')
})
