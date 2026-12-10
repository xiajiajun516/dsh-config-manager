/**
 * 市场「我的配置」删除忙态的跨挂载守卫（源码级断言）。
 *
 * 为什么是源码断言而不是组件测试：本仓库刻意不引 React 组件测试框架（AGENTS.md：
 * 逻辑提炼到 `src/ui/` 保证可测），而这条缺陷的成因**恰恰是组件内的一行 `useState`**
 * —— 切页 = 卸载整棵页面（`ConfigManagerSection.tsx` 的 `key={panel}`），本地态一丢，
 * 行内 spinner 消失、重入闸门失效，回来再点同一行就是第二份 `/me/delete`。
 *
 * 所以这里钉住四件必须同时成立的事：
 *  - 忙态不再是组件内 state（`useState` 写法必须消失）；
 *  - 读的是 `in-flight` 的载荷（`useFlightDetail('market.delete')`），不是本地副本；
 *  - 重入闸门读同一份 store（`isInFlight('market.delete')`）；
 *  - 收尾 `endDelete()` **无条件**在 `finally` 里（夹在挂载守卫里 = 离页后永远转圈）。
 * 载荷语义（同 key 多枚取最近）由 `../in-flight.test.ts` 覆盖，这里只钉接线。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8')

const MAIN = read('MyConfigsView.tsx')
const LIST = read('MyConfigsList.tsx')

test('删除忙态走 in-flight 载荷：本地 useState 必须消失', () => {
  assert.ok(!MAIN.includes('const [deletingId, setDeletingId]'),
    'deletingId 不得再是组件内 state（切页即丢 ⇒ 闸门与 spinner 一起失效）')
  assert.ok(!MAIN.includes('setDeletingId('), '不得再写本地 setter')
  assert.match(MAIN, /const deletingId = useFlightDetail\('market\.delete'\)/,
    '忙态必须来自 in-flight 载荷（跨挂载）')
})

test('删除闸门读同一份 store，发起时把条目 id 作为载荷', () => {
  assert.match(MAIN, /if \(isInFlight\('market\.delete'\)\) return/,
    '闸门必须同步读跨挂载 store，否则切回来能对同一条目再发一份删除')
  assert.match(MAIN, /beginFlight\('market\.delete', entry\.id\)/,
    '载荷 = 条目 id，重挂载后行级 spinner 才落得回那一行')
})

test('收尾无条件：endDelete() 直接放在 finally 里，不夹挂载守卫', () => {
  assert.match(MAIN, /finally \{\s*(?:\/\/[^\n]*\n\s*)*endDelete\(\)\s*\n\s*\}/,
    'end() 必须在 finally 里无条件调用（夹在 aliveRef 里 = 离页那次不放手）')
})

test('列表侧：被删那行显示行内 spinner，其余行禁用（都读同一个跨挂载载荷）', () => {
  // 定稿裁决 2 之后「删除」不再是行内 Button，而是 `⋯` 里的菜单项：忙态把 `⋯` **触发器**
  // 原地换成 `Spinner(删除)`（同 library/ArtifactRow.tsx）。判据不变 —— 只落在被删的那一行。
  assert.match(LIST, /const deleting = deletingId === view\.id/, '忙态按条目 id 落到行')
  assert.match(LIST, /\{deleting \? \(\s*<Spinner label=\{t\('market\.delete'\)\} \/>/,
    '行级 spinner 只落在被删的条目上（⋯ 换成带动作名的转圈）')
  assert.match(LIST, /disabled=\{deletingId !== null\}/, '删除进行中其余行的 ⋯ 一并禁用')
})
