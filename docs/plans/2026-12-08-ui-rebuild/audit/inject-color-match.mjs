#!/usr/bin/env node
/**
 * inject-color-match.mjs —— 把 `style-diff` 的 JSON 结果转成一段**临时注入 CSS**：
 * 把「实现色值」按属性硬写成「稿色值」，用来回答一个问题——
 *
 *   **「如果所有颜色都对齐了，这一屏能降多少？」**
 *
 * 这是「值不值得为某个空间立一层专属色板 token」的上界试验：不改 token、不改源文件，
 * 只在夹具页注入，量一次像素。结论若 ≈ 0，说明那些「颜色差」不是色板差（多为配对 artifact）；
 * 结论若明显，才值得立 token。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/inject-color-match.mjs .tmp/sd-browse.json > .tmp/inject-browse.css
 *   node docs/plans/2026-12-08-ui-rebuild/audit/inject-color-match.mjs .tmp/sd-browse.json --skip 'rgb\(143, 84, 6' > .tmp/inject-browse-token.css
 *
 * 选项：
 *   --skip <regex>   跳过 design 或 impl 色值命中该正则的行（用来排除「稿 warn ↔ 实现 ok」
 *                    这类**数据配对 artifact**：换色板不会让 OK 徽章变成 WARN 徽章）
 *   --prefix <str>   给每条选择器加前缀（默认空；例如 `[class*="marketView"] `）
 *   --props <list>   只处理这些属性（默认全部 color 类）
 *   --stats          只打印统计，不输出 CSS
 */
import { readFileSync } from 'node:fs'

const COLOR_PROP = /^(color|background-color|border(-(top|right|bottom|left))?-color|outline-color|text-decoration-color|fill|stroke)$/

const argv = process.argv.slice(2)
const file = argv.find((a) => !a.startsWith('--'))
let skip = null
let prefix = ''
let props = null
let statsOnly = false
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i]
  if (a === '--skip') { skip = new RegExp(argv[i + 1]); i += 1 }
  else if (a === '--prefix') { prefix = argv[i + 1]; i += 1 }
  else if (a === '--props') { props = new Set(argv[i + 1].split(',').map((s) => s.trim())); i += 1 }
  else if (a === '--stats') { statsOnly = true }
}
if (file === undefined) {
  console.error('用法: node inject-color-match.mjs <style-diff.json> [--skip regex] [--prefix p] [--props a,b] [--stats]')
  process.exit(2)
}

/** `rgb(0, 0, 0 / 0.12)` → `rgba(0, 0, 0, 0.12)`；其它原样返回（Chrome 吃混写，但别赌） */
function norm(v) {
  const m = /^rgb\(([^/()]+)\/([^)]+)\)$/.exec(v.trim())
  if (m === null) return v.trim()
  return `rgba(${m[1].trim()}, ${m[2].trim()})`
}

/** style-diff 的 `[1]` / `[2]` 是**索引记号**，不是合法 CSS ⇒ 去掉 */
function stripIndex(sel) {
  return sel.replace(/\[\d+\]/g, '')
}

const data = JSON.parse(readFileSync(file, 'utf8'))
const rows = (data.results ?? []).filter((r) => {
  if (r.action !== '改') return false
  if (!COLOR_PROP.test(r.property ?? '')) return false
  if (props !== null && !props.has(r.property)) return false
  if (skip !== null && (skip.test(String(r.design)) || skip.test(String(r.impl)))) return false
  return typeof r.design === 'string' && r.design !== '' && r.design !== '—'
})

/* 按 (选择器, 属性) 去重：同一个元素同一属性只写一条，值取稿值 */
const bySel = new Map()
for (const r of rows) {
  const sel = stripIndex(String(r.implSelector ?? ''))
  if (sel === '') continue
  const key = `${sel}\u0000${r.property}`
  if (!bySel.has(key)) bySel.set(key, { sel, property: r.property, value: norm(r.design), design: r.design, impl: r.impl })
}

const items = [...bySel.values()]
const pairCount = new Map()
for (const r of rows) {
  const k = `${r.property} | ${r.design} <- ${r.impl}`
  pairCount.set(k, (pairCount.get(k) ?? 0) + 1)
}

if (statsOnly) {
  console.log(`行数 ${rows.length}，去重后声明 ${items.length} 条，选择器 ${new Set(items.map((i) => i.sel)).size} 个`)
  for (const [k, n] of [...pairCount.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ×${String(n).padStart(2)}  ${k}`)
  process.exit(0)
}

const group = new Map()
for (const it of items) {
  if (!group.has(it.sel)) group.set(it.sel, [])
  group.get(it.sel).push(it)
}
console.log(`/* inject-color-match: ${rows.length} 行 → ${items.length} 条声明 / ${group.size} 个选择器（稿色值硬写，仅诊断） */`)
for (const [sel, list] of group) {
  const decls = list.map((d) => `  ${d.property}: ${d.value};`).join('\n')
  console.log(`${prefix}${sel} {\n${decls}\n}`)
}
