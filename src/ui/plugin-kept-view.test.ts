/**
 * #176：「保留的插件」展示模型的行为断言。
 *
 * 接缝：`buildPluginKeptView` 是纯函数，输入 = 数据侧 `kept` / `conflicts`，输出 = 已本地化文本。
 * 这里注入假 `t`（模板替换），因此断言的是**本模块的语义**，不是某份词典的内容。
 *
 * 钉住的四条（issue #176 口径）：
 *  1. 4 类真保留原因逐条出现，`still-in-remote` 不逐条；
 *  2. 汇总句全节只出现一次；
 *  3. 版本方向只来自真实两侧版本，且必须出现在文案与整段复制文本里；
 *  4. 空清单不产出任何文本（连 `t` 都不调），而不是一句「无」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  PLUGIN_KEPT_REASON_KEYS,
  PLUGIN_KEPT_TEXT,
  buildPluginKeptView,
  type PluginKeptTextKey,
} from './plugin-kept-view.ts'

/** 假词典：键 → 模板（参数用 {name} 占位，与真实词典同约定）。 */
const DICT: Record<PluginKeptTextKey, string> = {
  [PLUGIN_KEPT_TEXT.title]: '保留的插件（{n}）',
  [PLUGIN_KEPT_TEXT.copy]: '复制本段',
  [PLUGIN_KEPT_TEXT.stillInRemote]: '另有 {n} 个插件远端仍装着，本轮没有删除动作',
  [PLUGIN_KEPT_TEXT.versionArrow]: '{from} → {to}',
  [PLUGIN_KEPT_REASON_KEYS['version-changed']]: '本机版本改过，不替你删',
  [PLUGIN_KEPT_REASON_KEYS.self]: '本插件自己，永不卸载',
  [PLUGIN_KEPT_REASON_KEYS['bundles-only']]: '外壳层条目，由 DSH 安装位置解析',
  [PLUGIN_KEPT_REASON_KEYS['switch-off']]: '「跟随远端删除」开关关着',
  [PLUGIN_KEPT_REASON_KEYS['not-installed']]: '本机没装这个包',
}

interface FakeT {
  (key: PluginKeptTextKey, params?: Record<string, unknown>): string
  readonly calls: PluginKeptTextKey[]
}

function fakeT(): FakeT {
  const calls: PluginKeptTextKey[] = []
  const fn = (key: PluginKeptTextKey, params?: Record<string, unknown>): string => {
    calls.push(key)
    const template = DICT[key]
    assert.ok(template !== undefined, '出现未登记的词典键：' + String(key))
    return template.replace(/\{(\w+)\}/g, (_all, name: string) => String(params?.[name] ?? ''))
  }
  return Object.assign(fn, { calls })
}

function count(haystack: string, needle: string): number {
  if (needle === '') return 0
  return haystack.split(needle).length - 1
}

test('4 类真保留原因各成一行，still-in-remote 不逐条出现', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [
      { name: 'host-layer', reason: 'bundles-only', ancestorVersion: '0.2.0', localVersion: '0.2.0' },
      { name: 'dsh-config-manager', reason: 'self', ancestorVersion: '0.3.1', localVersion: '0.3.1' },
      { name: 'alpha', reason: 'switch-off', ancestorVersion: '1.2.0', localVersion: '1.2.0' },
      { name: 'gone-locally', reason: 'not-installed', ancestorVersion: '4.0.0' },
      { name: 'in-remote', reason: 'still-in-remote', ancestorVersion: '1.0.0' },
    ],
  }, t)

  assert.deepEqual(
    view.rows.map((row) => row.reason),
    ['self', 'bundles-only', 'switch-off', 'not-installed'],
    '4 类原因各一行，顺序按 ROW_ORDER（组内按名升序）',
  )
  assert.equal(view.stillInRemote, 1)
  assert.equal(view.total, 5, '总数 = 逐条 4 + still-in-remote 1')
  assert.equal(view.isEmpty, false)

  const names = view.rows.map((row) => row.name)
  assert.deepEqual(names.includes('in-remote'), false, 'still-in-remote 绝不逐条列出')
  assert.equal(count(view.copyText, 'in-remote'), 0, '整段复制文本里也不出现它的包名')
})

test('still-in-remote 折成一句汇总，全节只出现一次', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [
      { name: 'a', reason: 'still-in-remote' },
      { name: 'b', reason: 'still-in-remote' },
      { name: 'c', reason: 'still-in-remote' },
      { name: 'alpha', reason: 'switch-off' },
    ],
  }, t)

  assert.equal(view.stillInRemote, 3)
  assert.notEqual(view.summary, null)
  const summary = view.summary ?? ''
  assert.match(summary, /3/, '汇总句要带条数')
  assert.equal(count(view.copyText, summary), 1, '汇总句在整段文本里只出现一次')
  assert.equal(
    view.copyText.split('\n').filter((line) => line.includes('远端仍装着')).length,
    1,
    '逐行里不许再重复汇总句',
  )
})

test('版本方向取自真实两侧版本，并出现在原因文案与整段复制文本', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [{ name: 'kept-same', reason: 'switch-off', ancestorVersion: '0.4.0', localVersion: '0.4.0' }],
    conflicts: [{ name: 'dsh-any-background', reason: 'version-changed', ancestorVersion: '0.5.1', localVersion: '0.5.3' }],
  }, t)

  const changed = view.rows.find((row) => row.name === 'dsh-any-background')
  assert.ok(changed !== undefined, 'version-changed 也要作为「留下来等你判断」的一行')
  assert.equal(changed?.reason, 'version-changed')
  assert.equal(changed?.versionArrow, '0.5.1 → 0.5.3')
  assert.match(changed?.line ?? '', /dsh-any-background .* 0\.5\.1 → 0\.5\.3/, '方向要进该行文案')
  assert.match(view.copyText, /dsh-any-background .* 0\.5\.1 → 0\.5\.3/, '方向要进整段复制文本')

  const same = view.rows.find((row) => row.name === 'kept-same')
  assert.equal(same?.versionArrow, undefined, '两侧版本相等 → 不画箭头（「0.4.0 → 0.4.0」没有信息）')
  assert.equal(count(view.copyText, '0.4.0 → 0.4.0'), 0)
})

test('版本缺一侧就只写原因，不拿空串或对侧版本补位', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [
      { name: 'only-ancestor', reason: 'not-installed', ancestorVersion: '2.0.0' },
      { name: 'only-local', reason: 'switch-off', localVersion: '2.0.1' },
      { name: 'empty-strings', reason: 'switch-off', ancestorVersion: '', localVersion: '' },
    ],
  }, t)

  for (const row of view.rows) {
    assert.equal(row.versionArrow, undefined, row.name + ' 缺一侧版本时不得拼方向')
    assert.equal(row.line, row.name + ' · ' + row.reasonText, row.name + ' 行文案只有包名与原因')
  }
  assert.equal(view.copyText.includes('→'), false, '整段文本里一个箭头都不该有')
})

test('空清单返回空模型：不调 t、没有文案、isEmpty 为真（不是一句「无」）', () => {
  const t = fakeT()
  const view = buildPluginKeptView({ kept: [], conflicts: [] }, t)

  assert.equal(view.isEmpty, true)
  assert.deepEqual(view.rows, [])
  assert.equal(view.total, 0)
  assert.equal(view.stillInRemote, 0)
  assert.equal(view.summary, null)
  assert.equal(view.copyText, '')
  assert.equal(view.title, '', '空清单不产出标题（渲染侧整节不出现）')
  assert.equal(view.copyLabel, '')
  assert.deepEqual(t.calls, [], '空清单一个词典键都不该查（连「无」也不许有）')
})

test('缺输入字段（undefined）与空数组同语义', () => {
  const t = fakeT()
  const view = buildPluginKeptView({}, t)
  assert.equal(view.isEmpty, true)
  assert.deepEqual(t.calls, [])
})

test('同名条目只留一行，冲突行优先（版本方向跟着它）', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [{ name: 'alpha', reason: 'switch-off', ancestorVersion: '1.0.0', localVersion: '1.0.0' }],
    conflicts: [{ name: 'alpha', reason: 'version-changed', ancestorVersion: '1.0.0', localVersion: '1.1.0' }],
  }, t)

  const rows = view.rows.filter((row) => row.name === 'alpha')
  assert.equal(rows.length, 1, '同一个包不许在「保留」与「待裁决」各说一遍')
  assert.equal(rows[0]?.reason, 'version-changed')
  assert.equal(rows[0]?.versionArrow, '1.0.0 → 1.1.0')
})

test('行序稳定：先 version-changed，再主动不删，再开关关闭，再本机没装', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [
      { name: 'zzz-not-installed', reason: 'not-installed', ancestorVersion: '1.0.0' },
      { name: 'bbb-switch-off', reason: 'switch-off', ancestorVersion: '1.0.0', localVersion: '1.0.0' },
      { name: 'aaa-switch-off', reason: 'switch-off', ancestorVersion: '1.0.0', localVersion: '1.0.0' },
      { name: 'b-shell', reason: 'bundles-only' },
      { name: 'a-shell', reason: 'bundles-only' },
      { name: 'self', reason: 'self', ancestorVersion: '0.3.1', localVersion: '0.3.1' },
    ],
    conflicts: [{ name: 'changed', reason: 'version-changed', ancestorVersion: '0.5.1', localVersion: '0.5.3' }],
  }, t)

  assert.deepEqual(view.rows.map((row) => row.name), [
    'changed',
    'self',
    'a-shell',
    'b-shell',
    'aaa-switch-off',
    'bbb-switch-off',
    'zzz-not-installed',
  ])
  assert.deepEqual(
    view.copyText.split('\n').slice(1).map((line) => line.split(' · ')[0]),
    view.rows.map((row) => row.name),
    '整段文本的行序与只读模型一致（用户复制到的东西 = 屏上看到的东西）',
  )
})

test('脏数据不渲染：未知原因 / 空包名 / null 条目一律跳过', () => {
  const t = fakeT()
  const view = buildPluginKeptView({
    kept: [
      { name: 'alpha', reason: 'switch-off' },
      { name: '', reason: 'self' },
      { name: 'future-reason', reason: '__proto__' as never },
      null as never,
    ],
  }, t)

  assert.deepEqual(view.rows.map((row) => row.name), ['alpha'], '只留合法的 4 类条目')
  assert.equal(view.total, 1)
  assert.equal(view.copyText.includes('future-reason'), false)
})

test('标题与复制按钮文案来自注入的 t（本模块不硬编码用户可见文案）', () => {
  const t = fakeT()
  const view = buildPluginKeptView({ kept: [{ name: 'alpha', reason: 'self' }] }, t)

  assert.equal(view.title, '保留的插件（1）')
  assert.equal(view.copyLabel, '复制本段')
  assert.equal(view.copyText.split('\n')[0], '保留的插件（1）', '整段文本以标题开头')
  assert.ok(t.calls.includes(PLUGIN_KEPT_TEXT.title))
  assert.ok(t.calls.includes(PLUGIN_KEPT_TEXT.copy))
})
