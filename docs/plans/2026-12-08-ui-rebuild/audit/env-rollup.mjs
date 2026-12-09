#!/usr/bin/env node
/** 把 env 三屏的 style-diff 报告汇总成「去重后的待改声明」。只读 stdout，不写文件。 */
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HERE = import.meta.dirname
const SCREENS = ['env-profiles', 'env-health', 'env-space']
const SEG = new Set(['分段导航', '分段项（待定-seg）', '分段项·选中'])
const SKELETON = new Set(['环境页根', '分段导航行', ...SEG])

const rows = new Map()   // `${label}|${prop}` -> { label, prop, design, impl, hits:Set }
const perScreen = new Map()
const gaps = []

for (const screen of SCREENS) {
  const file = join(HERE, 'out', `${screen}.md`)
  if (!existsSync(file)) { console.log(`missing ${file}`); continue }
  const lines = readFileSync(file, 'utf8').split('\n')
  let inFolded = false
  for (const line of lines) {
    if (line.startsWith('**「改」')) {
      const m = /「改」(\d+) 行.*折叠成 \*\*(\d+) 条待改声明\*\* · 缺 (\d+) · 多 (\d+) · 文案 (\d+)/.exec(line)
      if (m) perScreen.set(screen, { changed: +m[1], folded: +m[2], missing: +m[3], extra: +m[4], text: +m[5] })
      continue
    }
    if (line.startsWith('## 待改声明（折叠后）')) { inFolded = true; continue }
    if (line.startsWith('## ')) inFolded = false
    if (!inFolded || !line.startsWith('| ')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    if (cells.length < 6 || cells[0] === '组件' || cells[0] === '---') continue
    const key = `${cells[0]}|${cells[1]}`
    if (!rows.has(key)) rows.set(key, { label: cells[0], prop: cells[1], design: cells[2], impl: cells[3], hits: new Set() })
    rows.get(key).hits.add(screen)
  }
  /* 缺 / 多 段 */
  let inGap = false
  for (const line of lines) {
    if (line.startsWith('## 缺 / 多')) { inGap = true; continue }
    if (line.startsWith('## ')) inGap = false
    if (!inGap || !line.startsWith('| ')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    if (cells.length < 5 || cells[0] === '选择器' || cells[0] === '---') continue
    gaps.push({ screen, selector: cells[0], impl: cells[1], design: cells[2], real: cells[3], action: cells[4] })
  }
}

const byLabel = new Map()
for (const r of rows.values()) {
  if (!byLabel.has(r.label)) byLabel.set(r.label, { total: 0, seg: SEG.has(r.label) })
  byLabel.get(r.label).total += 1
}

console.log('== 每屏 ==')
for (const [s, v] of perScreen) console.log(`${s}: 改 ${v.changed} 行 / 折叠 ${v.folded} / 缺 ${v.missing} / 多 ${v.extra} / 文案 ${v.text}`)

const segCount = [...rows.values()].filter((r) => SEG.has(r.label)).length
const skelCount = [...rows.values()].filter((r) => SKELETON.has(r.label)).length
console.log(`\n== 去重后（三屏合并）==`)
console.log(`唯一待改声明: ${rows.size}`)
console.log(`  其中 待定-seg: ${segCount}`)
console.log(`  其中 骨架（含 seg）: ${skelCount}`)
console.log(`  真待改（去掉骨架）: ${rows.size - skelCount}`)

console.log('\n== 按组件（唯一声明数）==')
for (const [label, v] of [...byLabel.entries()].sort((a, b) => b[1].total - a[1].total)) {
  console.log(`${String(v.total).padStart(3)}  ${label}${v.seg ? '   ← 待定-seg' : ''}`)
}

console.log('\n== 缺 / 多（聚）==')
const gapKey = new Map()
for (const g of gaps) {
  const k = `${g.selector}||${g.action}`
  if (!gapKey.has(k)) gapKey.set(k, { ...g, screens: new Set() })
  gapKey.get(k).screens.add(g.screen)
}
for (const g of gapKey.values()) console.log(`${g.action}  ${g.selector}  (稿 ${g.design} / 实现 ${g.real})  [${[...g.screens].join(',')}]`)
