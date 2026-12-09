/**
 * 档案行 `⋯` 菜单的行为守卫。
 *
 * 替代原先 `profiles-incomplete-ui.test.ts:52-66` 的两条**源码模式**断言
 * （「字面出现 `caps.duplicate &&`」「删除按钮紧跟 `caps.rename` 块闭合」）——
 * 那两条只在动作是三个并排按钮时成立，动作收进菜单后失去意义。
 *
 * 换成的断言**强度更高**，因为它证的是原来证不到的三件事：
 *   ① 三个动作各自可达（按能力层给出的项逐个在）；
 *   ② 点下去写的是**三种不同**的 state 片段（不是同一个 handler 兜住三个按钮）；
 *   ③ 删除是危险项，且**不受能力限制**（残留行的唯一动作）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  profileRowMenuItems, profileRowMenuLabelKey, profileRowMenuPatch,
  type ProfileRowMenuContext,
} from './profile-row-menu.ts'

/** 普通档案：四项能力全开（`profileRowCapabilities` 对非 current、非残留档案的返回）。 */
const FULL = { detail: true, launchOrStop: true, duplicate: true, rename: true, delete: true }
/** 残留行：只有删除（`profileRowCapabilities` 对 incomplete 的返回）。 */
const INCOMPLETE = { detail: true, launchOrStop: false, duplicate: false, rename: false, delete: true }
/** 当前实例：不能改名（宿主以 currentProfile 拒绝），其余相同。 */
const CURRENT = { detail: true, launchOrStop: false, duplicate: true, rename: false, delete: true }

const CTX: ProfileRowMenuContext = { name: 'web', copyName: 'web-copy', hasNodeModules: true }

test('M-1：普通档案三项齐全且顺序固定（复制 → 改名 → 删除）', () => {
  const items = profileRowMenuItems(FULL)
  assert.deepEqual(items.map((i) => i.id), ['duplicate', 'rename', 'delete'])
  assert.deepEqual(items.map((i) => i.danger), [false, false, true], '只有删除是危险项')
})

test('M-2：残留行只剩删除——与旧断言「删除不被把守」同一不变量，但改成行为判定', () => {
  const items = profileRowMenuItems(INCOMPLETE)
  assert.deepEqual(items.map((i) => i.id), ['delete'], '残留行不得出现复制/改名（源清单都没写完，注定失败）')
  assert.equal(items[0]?.danger, true)
})

test('M-3：当前实例不出改名（宿主会以 currentProfile 拒绝），复制与删除仍在', () => {
  assert.deepEqual(profileRowMenuItems(CURRENT).map((i) => i.id), ['duplicate', 'delete'])
})

test('M-4：三个动作写三种互不相同的 state 片段（不是同一个 handler）', () => {
  const dup = profileRowMenuPatch('duplicate', CTX)
  const ren = profileRowMenuPatch('rename', CTX)
  const del = profileRowMenuPatch('delete', CTX)

  // 各自写各自的字段
  assert.equal(dup.copyTargetName, 'web')
  assert.equal(dup.copyValue, 'web-copy')
  assert.equal(dup.copyIncludeModules, true)
  assert.equal(ren.renameTargetName, 'web')
  assert.equal(ren.renameValue, 'web')
  assert.equal(del.deleteTargetName, 'web')
  assert.equal(del.deleteCurrentConfirmed, false, '删除必须先经过「当前实例」二次确认位')

  // 互不串台：任一动作都不得携带另外两个动作的字段
  const keys = (o: object): string[] => Object.keys(o).sort()
  assert.deepEqual(keys(dup), ['copyIncludeModules', 'copyTargetName', 'copyValue', 'error'])
  assert.deepEqual(keys(ren), ['error', 'renameTargetName', 'renameValue'])
  assert.deepEqual(keys(del), ['deleteCurrentConfirmed', 'deleteTargetName', 'error'])

  // 三个 payload 两两不等 —— 这是「按钮接错 handler」这类缺陷唯一的静态判据
  const sigs = [dup, ren, del].map((p) => JSON.stringify(p))
  assert.equal(new Set(sigs).size, 3, '三个动作的 payload 必须两两不同')
})

test('M-5：三个动作都清上一轮错误（error: null），文案键与动作一一对应', () => {
  for (const id of ['duplicate', 'rename', 'delete'] as const) {
    assert.equal(profileRowMenuPatch(id, CTX).error, null)
  }
  assert.equal(profileRowMenuLabelKey('duplicate'), 'profiles.duplicate')
  assert.equal(profileRowMenuLabelKey('rename'), 'profiles.rename')
  assert.equal(profileRowMenuLabelKey('delete'), 'profiles.delete')
})

/**
 * 条件 1（派工单）：命令变体必须是新 role，且导航用法一字不动。
 * 本仓无组件渲染测试，所以这条只能钉共享原语的**语义分流结构**——但它能挡住最常见的那种退化：
 * 顺手把 menuitemradio 也用在命令模式下。
 */
test('M-6：MoreMenu 的 command 模式用 menuitem 且不带 aria-checked；nav 模式原样保留', async () => {
  const fs = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const src = fs.readFileSync(fileURLToPath(new URL('../common/primitives/MoreMenu.tsx', import.meta.url)), 'utf8')

  assert.match(src, /export type MoreMenuMode = 'nav' \| 'command'/, '必须有 nav/command 两种模式')
  assert.match(src, /mode = 'nav'/, '默认值必须是 nav（既有调用方不传就保持旧行为）')
  assert.match(src, /role=\{command \? 'menuitem' : 'menuitemradio'\}/, '命令项用 menuitem，导航项保持 menuitemradio')
  // 2026-12-09：`MoreMenu` 加 separator 条目后，比较基准从 `option.value` 换成 `item.id`
  // （separator 没有 option）。语义未变：命令模式仍不带 aria-checked，导航模式仍是单选。
  assert.match(src, /aria-checked=\{command \? undefined : item\.id === activeId\}/, '命令项不得带 aria-checked')
  // 同上：`items[index]?.danger` → `item.danger`（separator 分支提前 return，循环体内已 narrowed）
  assert.match(src, /data-danger=\{command && item\.danger === true \? '' : undefined\}/, '危险项只在命令模式标红')

  // 导航形态原样：页签外观 + 文案 + chevron
  assert.match(src, /className=\{command \? css\.iconBtn : css\.navMore\}/, '导航用 .navMore 页签外观，命令用 .iconBtn 图标钮')
  assert.match(src, /\{label\}\s*\n\s*<ChevronDownIcon/, '导航触发器必须仍是「文案 + chevron」')
})
