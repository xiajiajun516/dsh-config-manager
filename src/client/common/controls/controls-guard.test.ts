/**
 * 控件层守卫（`common/controls/`，2026-12-09）。
 *
 * 与 `layout/layout-guard.test.ts` 同构、同理由：本仓库没有 DOM 渲染测试基建，
 * 这三件是**纯装配**（没有状态、没有推导），会腐坏的是纪律 —— 有人在控件里写内联样式
 * 或自己造视觉类，绕过 `config-manager.module.css` 的 token 层。
 *
 * 断言：
 *   C-01 三件文件存在且全部从 `index.ts` 导出（建了不导出 = 下一个人找不到，会重建第二套）
 *   C-02 不得写内联 style 字面量（颜色 / 字号 / 尺寸）
 *   C-03 复用的是既有类（factCell / factValue / factLabel / factGrid / searchRow / searchRowInput）——
 *        这条同时防止「控件层偷偷引入新视觉」与「类名写错成不存在的类」
 *   C-04 每个组件导出 XxxProps 接口
 *   C-05 反自检：注入内联样式必须被抓到（防止正则失效后永远绿灯）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { loadBundledCss } from '../../../../scripts/css-bundle.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = join(HERE, '..', '..', 'config-manager.module.css')

/** 本次交付的三件（Table / Tooltip 已裁决不建，理由见 index.ts 与 DESIGN.md §6）。 */
const COMPONENTS = ['StatTile', 'KeyValueList', 'SearchInput'] as const

/** 控件层允许从 module.css 取用的类（都在 CSS 里真实存在，由 C-03 双向核对）。 */
const ALLOWED_CSS = ['factGrid', 'factCell', 'factValue', 'factLabel', 'mono', 'searchRow', 'searchRowInput']
/** 不许建的类：Table / Tooltip 的替代物（防止「不建组件但偷偷建类」）。 */
const FORBIDDEN_CSS = ['tooltipBox', 'tooltipBubble', 'popover', 'dataGrid']

function read(name: string): string {
  return readFileSync(join(HERE, `${name}.tsx`), 'utf8')
}

test('C-01 三件文件存在且全部从 index.ts 导出', () => {
  const files = new Set(readdirSync(HERE).filter((f) => f.endsWith('.tsx')))
  const barrel = readFileSync(join(HERE, 'index.ts'), 'utf8')
  for (const name of COMPONENTS) {
    assert.ok(files.has(`${name}.tsx`), `缺少 ${name}.tsx`)
    assert.match(barrel, new RegExp(`from '\\./${name}\\.tsx'`), `index.ts 未导出 ${name}`)
  }
})

test('C-02 控件不得写内联 style 字面量（颜色 / 字号 / 尺寸）', () => {
  const banned = [/style=\{\{[^}]*color:/, /style=\{\{[^}]*fontSize:/, /style=\{\{[^}]*background:/, /style=\{\{[^}]*\d+px/]
  for (const name of COMPONENTS) {
    const src = read(name)
    for (const re of banned) assert.doesNotMatch(src, re, `${name}.tsx 出现内联视觉样式：${String(re)}`)
  }
})

test('C-03 只消费既有类，且这些类在 module.css 里真实存在', () => {
  const cssText = loadBundledCss(CSS_PATH)
  for (const cls of ALLOWED_CSS) {
    assert.ok(cssText.includes(`.${cls}`), `module.css 里没有 .${cls}（类名写错了？）`)
  }
  for (const name of COMPONENTS) {
    const src = read(name)
    // `noUncheckedIndexedAccess` 下 `m[1]` 是 `string | undefined`：收窄后再进断言，
    // 否则 `.includes(cls)` 直接 TS2345（正则第 1 组恒存在，但类型系统不知道）。
    const used = [...src.matchAll(/css\.([A-Za-z0-9_]+)/g)]
      .map((m) => m[1])
      .filter((s): s is string => s !== undefined)
    for (const cls of used) {
      assert.ok(ALLOWED_CSS.includes(cls), `${name}.tsx 用了未登记的类 .${cls}（控件层不得引入新视觉）`)
      assert.ok(!FORBIDDEN_CSS.includes(cls), `${name}.tsx 用了被裁决不建的类 .${cls}`)
    }
  }
})

test('C-04 每个组件导出 XxxProps 接口', () => {
  for (const name of COMPONENTS) {
    const src = read(name)
    assert.match(src, new RegExp(`export interface ${name}Props`), `${name}.tsx 未声明 ${name}Props`)
    assert.match(src, new RegExp(`export function ${name}\\(`), `${name}.tsx 未导出同名组件函数`)
  }
})

test('C-05 反自检：注入内联样式与越界类必须被抓到', () => {
  const poisoned = `<div style={{ color: 'red' }} />`
  assert.match(poisoned, /style=\{\{[^}]*color:/, '内联颜色正则失效')
  const usedOutside = 'css.tooltipBox'
  const cls = usedOutside.slice(4)
  assert.ok(!ALLOWED_CSS.includes(cls), '越界类未被白名单拦下')
})

/* ---------------- C-06：MoreMenu 分隔线语义（2026-12-09 同步页需求单 ①） ----------------
 *
 * 分隔线是**数据**（`MoreMenuItem[]` 里的一条 `{ kind:'separator' }`），不是 `[data-danger]::before`
 * 伪元素 —— 伪元素会让每一个 danger 项都带线，而线只在危险分组之前出现一次。
 *
 * 这条守卫钉住三件事，它们都是「加错了不会报错、只在读屏或键盘上坏掉」的类型：
 *   ① 分隔线渲染成 `role="separator"`（读屏才知道那是分隔而不是菜单项）；
 *   ② 分隔线不可聚焦、不可点（没有 onClick / tabIndex / data-active）；
 *   ③ `options` 只从 `selectable` 生成（否则键盘导航会停在分隔线上，commit 会命中错项）。
 */

/**
 * 在 `common/` 下递归找 `MoreMenu.tsx`。
 *
 * **不硬编码路径**：2026-12-09 那次目录重组把 `common/MoreMenu.tsx` 挪到了
 * `common/primitives/`，硬编码的 `join(HERE, '..', 'MoreMenu.tsx')` 当场 ENOENT，
 * 整条守卫文件红 —— 而它守的东西一个字都没变。守卫不该因为文件搬家而失效。
 */
function findFile(dir: string, name: string): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const hit = findFile(full, name)
      if (hit !== null) return hit
    } else if (entry.name === name) {
      return full
    }
  }
  return null
}

const MORE_MENU_PATH = findFile(join(HERE, '..'), 'MoreMenu.tsx')
if (MORE_MENU_PATH === null) throw new Error('找不到 MoreMenu.tsx（common/ 下递归搜索）')
const MORE_MENU = readFileSync(MORE_MENU_PATH, 'utf8')

test('C-06 MoreMenu 分隔线：role=separator、不可聚焦、不进 options', () => {
  assert.match(MORE_MENU, /role="separator"/, '分隔线必须有 role="separator"')
  // 分隔线那一行：取含 role="separator" 的整行，断言它没有交互属性
  const sepLine = MORE_MENU.split('\n').find((l) => l.includes('role="separator"'))
  assert.ok(sepLine !== undefined, '找不到分隔线的渲染行')
  for (const banned of ['onClick', 'onMouseEnter', 'tabIndex', 'data-active', 'data-danger']) {
    assert.equal(sepLine.includes(banned), false, `分隔线不得带 ${banned}（它不是一个选项）`)
  }
  // options 的来源必须是 selectable（过滤掉 separator 之后的集合）
  assert.match(MORE_MENU, /const selectable = items\.filter\(\(item\) => item\.kind !== 'separator'\)/, 'selectable 的过滤判据缺失')
  assert.match(MORE_MENU, /const options: SelectOption\[\] = selectable\.map/, 'options 必须从 selectable 生成')
})

test('C-06b 反自检：把 onClick 挂到分隔线上必须被抓到', () => {
  const poisoned = `<div role="separator" onClick={() => {}} />`
  const line = poisoned.split('\n')[0]
  assert.ok(line !== undefined && line.includes('onClick'), '注入失败')
  assert.equal(line.includes('onClick'), true, '这条注入必须含 onClick 才能证明判据有效')
})
