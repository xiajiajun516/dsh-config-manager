/**
 * 布局层守卫（`common/layout/`，2026-12-09）。
 *
 * 为什么是源码文本断言而不是渲染测试：本仓库没有 DOM 测试基建（全仓无 `*.test.tsx`、
 * 无 `renderToString`），组件层历来只做装配、逻辑放 `src/ui/` 纯函数。布局七件是**纯装配**
 * ——没有状态、没有推导，渲染测试只能证明「JSX 写成了 JSX」。真正会腐坏的是**纪律**：
 * 有人在布局组件里写内联颜色、字号、控件尺寸，绕过 `config-manager.module.css` 的 token 层。
 * 这条守卫就是拦它（与 `css-scale-guard` / `css-layout-only-guard` 同一种做法）。
 *
 * 断言：
 *   L-01 七个组件文件存在，且全部从 `index.ts` 导出（建了不导出 = 下一个人找不到，会重建第二套）
 *   L-02 不得写内联 style 字面量（`style={{` 后面跟 px / 颜色 / 字号）
 *   L-03 不得在 TSX 里写视觉样式对象键（fontSize / color / background / border）
 *   L-04 每个组件必须声明 props 接口并以 `XxxProps` 导出（props 显式，AGENTS.md 代码节）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { loadBundledCss } from '../../../../scripts/css-bundle.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/** 布局五件（顺序即依赖顺序；与 index.ts 的导出顺序一致）。 */
const COMPONENTS = ['PageHeader', 'Toolbar', 'SectionCard', 'RowList', 'PageFooter'] as const

function read(name: string): string {
  return readFileSync(join(HERE, `${name}.tsx`), 'utf8')
}

test('L-01 五个组件文件存在且全部从 index.ts 导出', () => {
  const files = new Set(readdirSync(HERE).filter((f) => f.endsWith('.tsx')))
  const barrel = readFileSync(join(HERE, 'index.ts'), 'utf8')
  for (const name of COMPONENTS) {
    assert.ok(files.has(`${name}.tsx`), `缺少 ${name}.tsx`)
    assert.match(barrel, new RegExp(`export \\{ ${name} \\} from '\\./${name}\\.tsx'`), `index.ts 未导出 ${name}`)
  }
})

test('L-02 组件不得写内联 style 字面量（颜色 / 字号 / 尺寸）', () => {
  const banned = [
    /style=\{\{\s*[^}]*color:/,
    /style=\{\{\s*[^}]*fontSize:/,
    /style=\{\{\s*[^}]*background:/,
    /style=\{\{\s*[^}]*border/,
    /style=\{\{\s*[^}]*\d+px/,
  ]
  for (const name of COMPONENTS) {
    const src = read(name)
    for (const re of banned) {
      assert.doesNotMatch(src, re, `${name}.tsx 出现内联视觉样式：${String(re)}`)
    }
  }
})

test('L-03 组件不得在 TSX 里写视觉样式对象键（一律走 CSS Modules 类）', () => {
  const banned = [/\bfontSize\s*:/, /\bfontWeight\s*:/, /\bbackground(Color)?\s*:/, /\bborderRadius\s*:/, /\blineHeight\s*:/]
  for (const name of COMPONENTS) {
    const src = read(name)
    for (const re of banned) {
      assert.doesNotMatch(src, re, `${name}.tsx 出现视觉样式键：${String(re)}`)
    }
  }
})

test('L-04 每个组件导出 XxxProps 接口（props 显式）', () => {
  for (const name of COMPONENTS) {
    const src = read(name)
    assert.match(src, new RegExp(`export interface ${name}Props`), `${name}.tsx 未声明 ${name}Props`)
    assert.match(src, new RegExp(`export function ${name}\\(`), `${name}.tsx 未导出同名组件函数`)
  }
})

test('L-05 反自检：注入一段内联样式必须被抓到（防止正则失效后永远绿灯）', () => {
  const poisoned = `export function PageHeader() { return <div style={{ color: 'red' }} /> }`
  const banned = /style=\{\{\s*[^}]*color:/
  assert.match(poisoned, banned, '内联颜色正则失效')
  const poisoned2 = `const s = { fontSize: 12 }`
  assert.match(poisoned2, /\bfontSize\s*:/, '视觉样式键正则失效')
})

/**
 * RowList 行项宽度口径：`width: 100%` + 横向 padding 在仓库没有全局 `*{box-sizing:border-box}`
 * 复位时，`<div>` 行会按 content-box 撑出卡片（同步页最近操作 / 未裁决冲突卡片：按钮贴右边框、
 * 分割线越界）。`<button>` 行因 UA 默认 border-box 而幸免，所以必须显式声明才不会分叉。
 * 返回违规列表，供正负向自检共用。
 */
function findRowListBoxSizingViolations(css: string): string[] {
  const rule = /(?:^|\n)\.rowListItem\s*\{([^}]*)\}/.exec(css)
  if (rule === null) return ['缺少 .rowListItem 规则']
  if (!/box-sizing:\s*border-box/.test(rule[1] ?? '')) {
    return ['.rowListItem 必须显式声明 box-sizing: border-box（width:100% + 横向 padding 会撑出卡片）']
  }
  return []
}

test('L-06 RowList 行项必须 border-box：width:100% + 横向 padding 不得撑出卡片边框', () => {
  // 先剥注释：注释里写有 `*{box-sizing}` 之类反例，`[^}]*` 会在注释的 `}` 处提前截断
  const css = loadBundledCss(join(HERE, '../../config-manager.module.css')).replace(/\/\*[\s\S]*?\*\//g, '')
  const violations = findRowListBoxSizingViolations(css)
  assert.deepEqual(violations, [], violations.join('\n'))
  // 负向自检：去掉 box-sizing 必须报红
  const removed = css.replace(/(\.rowListItem\s*\{[^}]*?)box-sizing:\s*border-box;?/, '$1')
  assert.notEqual(removed, css, '负向自检锚点未命中：.rowListItem 缺少 box-sizing:border-box')
  assert.ok(findRowListBoxSizingViolations(removed).length > 0, '负向自检：去掉 box-sizing 必须报红')
})
