/**
 * UI 重构基线（可复核）。跑法：
 *
 *   node docs/plans/2026-12-08-ui-rebuild/audit/baseline.mjs
 *
 * **数字分工（一套数字一个来源，2026-12-09 与 `css-budget.md` 对齐）**：
 *   本脚本管 —— 行数（棘轮口径）、token 消费点数、类选择器数、**Mockup 越界值**。
 *   `.tmp/ds-budget.mjs`（`css-budget.md` 的脚本）管 —— 规则数 / 声明数 / 分节密度 / 孤岛类。
 *   两边**行数口径必须相同**（都是 `split('\n') - 1` + 末行修正）。2026-12-09 00:10 同时跑：
 *   本脚本 9130 / 对方 9130 —— 对齐。任一边报不同数，先查是不是读了不同时点的文件。
 *
 * 为什么不用 PowerShell 统计：`Get-Content -Raw` 在 PS 5.1 默认编码下读这个
 * UTF-8 文件会给出错的数字（同一文件读出 8684 / 7561 / 9239 三个行数，hex 5 vs 14）。
 * 另外 `Measure-Object -Line` 数的是**非空行**，用它报行数会系统性偏低（9 份计划文档全被低估）。
 *
 * 白名单取自真实 token 定义，不是手抄：
 *   字号 → `--cm-fs-meta/table/base/title` = 11 / 12 / **12.5** / 13（无 14 及更大档）
 *   间距 → DESIGN.md §5 九档 2/4/6/8/10/12/14/16/24
 *   圆角 → `--cm-r-1/2/3/surface/pill/chat` = 4/8/12/16/999/20
 *
 * Mockup 去重：同一段规则出现在多个设计空间的共享副本里（sync-ui.css 有 5 份），
 * 按 `selector|prop|value` 去重后再计数 —— 否则 snap 账会把一个决策点算成 5 条。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const MODULE_CSS = join(ROOT, 'src/client/config-manager.module.css')
const DESIGN_DIR = join(ROOT, '.tmp/design')

const lineCount = (text) => {
  let n = text.split('\n').length - 1
  if (text.length > 0 && !text.endsWith('\n')) n += 1
  return n
}
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

// ── 1 · module.css 基线 ────────────────────────────────────────
const css = readFileSync(MODULE_CSS, 'utf8')
const bare = stripComments(css)

console.log('=== module.css 基线（去注释口径）===')
const BASE = {
  'lines (wc -l, 棘轮口径)': lineCount(css),
  'bytes': Buffer.byteLength(css),
  'class selectors (行首 .X)': bare.split('\n').filter((l) => /^\.[A-Za-z]/.test(l.trim())).length,
  'var(--cm-*) 引用': [...css.matchAll(/var\(--cm-/g)].length,
  '--cm-* 全部出现': [...css.matchAll(/--cm-[a-z0-9-]/g)].length,
  '--cm-* 定义行': bare.split('\n').filter((l) => /^\s*--cm-[a-z0-9-]+\s*:/.test(l)).length,
  '--cm-* 唯一名': new Set([...bare.matchAll(/--cm-([a-z0-9-]+)/g)].map((m) => m[1])).size,
  'var(--dsw-*) 引用': [...css.matchAll(/var\(--dsw-/g)].length,
  '--dsw-* 全部出现': [...css.matchAll(/--dsw-[a-z0-9-]/g)].length,
  'font-size 声明': [...bare.matchAll(/font-size\s*:/g)].length,
  'hex 色值（去注释）': [...bare.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].length,
  'rgb()/hsl()（去注释）': [...bare.matchAll(/rgba?\(|hsla?\(/g)].length,
  'hex 色值（含注释）': [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].length,
  '@media': [...bare.matchAll(/@media/g)].length,
  '@keyframes': [...bare.matchAll(/@keyframes/g)].length,
}
for (const [k, v] of Object.entries(BASE)) console.log(`  ${k.padEnd(30)} ${v}`)

// ── 2 · Mockup 越界值（规则级去重）──────────────────────────────
const FONT = new Set([11, 12, 12.5, 13])
/**
 * 间距白名单 = `css-scale-guard.test.ts:29` 的 ALLOWED_SPACING，**11 个值**：
 * 0（无间距）/ 1（发丝线）单列 + 九档 2/4/6/8/10/12/14/16/24。
 * 不是 9 档 —— 早先把 1px 算成越界是错的（`design-system-skeleton.md` §0 已订正）。
 */
const SPACE = new Set([0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 24])
const RADIUS = new Set(['4px', '8px', '12px', '16px', '20px', '999px', '0', '50%'])
const RADIUS_TOKEN = /var\(--(?:dsh|ev|sy|cm|hm|lb|tp)-r/

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) walk(full, out)
    else if (e.name.endsWith('.css')) out.push(full)
  }
  return out
}

/** 抽规则：返回 { selector, prop, value, file }。够用即可，不追求完整 CSS 解析。 */
function* rules(cssText, file) {
  const clean = stripComments(cssText)
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim().replace(/\s+/g, ' ')
    for (const d of m[2].matchAll(/([a-z-]+)\s*:\s*([^;]+)/g)) {
      yield { selector, prop: d[1], value: d[2].trim(), file }
    }
  }
}

const mockFiles = walk(DESIGN_DIR)
const seen = new Set()
const uniq = []
for (const f of mockFiles) {
  const rel = relative(ROOT, f).replace(/\\/g, '/')
  for (const r of rules(readFileSync(f, 'utf8'), rel)) {
    const key = `${r.selector}|${r.prop}|${r.value}`
    if (seen.has(key)) continue
    seen.add(key)
    uniq.push(r)
  }
}
console.log(`\n=== Mockup：${mockFiles.length} 份 CSS / 去重后 ${uniq.length} 条声明 ===`)

const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1)
const fontBad = new Map()
const spaceBad = new Map()
const radiusBad = new Map()
const font115 = []
let hexRules = 0
let rgbRules = 0

for (const r of uniq) {
  if (r.prop === 'font-size') {
    const m = /^([0-9.]+)px$/.exec(r.value)
    if (m) {
      const v = Number(m[1])
      if (v === 11.5) font115.push(r)
      if (!FONT.has(v)) bump(fontBad, v)
    }
  }
  if (/^(padding|margin|gap)(-[a-z]+)?$/.test(r.prop)) {
    for (const p of r.value.matchAll(/([0-9.]+)px/g)) {
      const v = Number(p[1])
      if (!SPACE.has(v)) bump(spaceBad, v)
    }
  }
  if (r.prop === 'border-radius') {
    if (RADIUS_TOKEN.test(r.value)) continue
    if (!RADIUS.has(r.value)) bump(radiusBad, r.value)
  }
  if (/#[0-9a-fA-F]{3,8}\b/.test(r.value)) hexRules++
  if (/rgba?\(|hsla?\(/.test(r.value)) rgbRules++
}

const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0)
const show = (label, m, unit = 'px') => {
  const rows = [...m.entries()].sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]))
  console.log(`\n=== ${label}：${sum(m)} 条 / ${rows.length} 种 ===`)
  for (const [v, n] of rows) console.log(`  ${String(v).padStart(8)}  ×${n}`)
}

show('越界字号（真实只有 11 / 12 / 12.5 / 13 四档）', fontBad)
show('越界间距（ALLOWED_SPACING 11 个值：0/1 + 九档 2/4/6/8/10/12/14/16/24）', spaceBad)
show('越界圆角（4/8/12/16/20/999/0/50%）', radiusBad)
console.log(`\n硬编码颜色：hex ${hexRules} 条 / rgb·hsl ${rgbRules} 条`)
console.log(`\n>>> snap 硬项合计 ${sum(fontBad) + sum(spaceBad) + sum(radiusBad)} 条 + 颜色 ${hexRules + rgbRules} 条`)

console.log('\n=== 11.5px 逐条（规则级去重后）===')
for (const r of font115) console.log(`  ${r.selector}\n      ${r.prop}: ${r.value}   ← ${r.file}`)
