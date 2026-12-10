#!/usr/bin/env node
/**
 * tree-probe.mjs —— 把一个容器**逐层展开**（子元素 + 盒子 + 关键 computed），稿与实现都能读。
 *
 * 为什么需要它：`box-probe` 只给单个选择器的盒子，`design-probe` / `computed-probe` 也是单选择器。
 * 但「某块比稿矮 11px」这类问题必须先看清**容器里到底是哪几层**、每层多高，
 * 才能判断缺的是内距、行高、还是整块元素缺失。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/tree-probe.mjs --side design --space market-chat --screen market-browse '.mc-list-card'
 *   node docs/plans/2026-12-08-ui-rebuild/audit/tree-probe.mjs --side impl --space market-chat --screen market-browse '[class*="marketListCard"]'
 *
 * 选项：--side design|impl（默认 impl）、--depth N（默认 2）、--space、--screen、--settle ms
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS = join(HERE, 'harness')

const argv = process.argv.slice(2)
const positional = []
let side = 'impl'
let depth = 2
let settle = 1200
let space = null
let screen = null
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i]
  if (a === '--side') { side = argv[i + 1]; i += 1 }
  else if (a === '--depth') { depth = Number(argv[i + 1]); i += 1 }
  else if (a === '--settle') { settle = Number(argv[i + 1]); i += 1 }
  else if (a === '--space') { space = argv[i + 1]; i += 1 }
  else if (a === '--screen') { screen = argv[i + 1]; i += 1 }
  else positional.push(a)
}
/* 位置参数：可只给 screen + selector；--space/--screen 显式给时以 flag 为准 */
let restSel = positional
if (screen === null) {
  [screen, ...restSel] = positional
}
const selector = restSel.join(' ')
if (screen === null || selector === '') {
  console.error('用法: tree-probe.mjs [--side design|impl] [--space s] [--screen n] <screen> <selector> [--depth N]')
  process.exit(2)
}
if (side === 'design' && space === null) {
  console.error('--side design 需要 --space')
  process.exit(2)
}

const browser = await chromium.launch()
let page
if (side === 'design') {
  const p = join(REPO, '.tmp/design', space, `${screen}.html`)
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(p).href)
} else {
  page = await browser.newPage({ viewport: { width: 562, height: 664 }, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(join(HARNESS, `${screen}.html`)).href)
  await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
}
await page.waitForTimeout(settle)

const out = await page.evaluate(({ sel, maxDepth }) => {
  const root = document.querySelector(sel)
  if (root === null) return null
  const base = root.getBoundingClientRect()
  const rows = []
  const walk = (el, d) => {
    if (d > maxDepth) return
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    rows.push({
      d,
      tag: el.tagName.toLowerCase(),
      cls: typeof el.className === 'string' ? el.className : '',
      text: (el.textContent ?? '').trim().slice(0, 26),
      w: Math.round(r.width * 100) / 100,
      h: Math.round(r.height * 100) / 100,
      top: Math.round((r.top - base.top) * 100) / 100,
      pt: cs.paddingTop, pb: cs.paddingBottom,
      mt: cs.marginTop, mb: cs.marginBottom,
      lh: cs.lineHeight, fs: cs.fontSize,
    })
    for (const c of el.children) walk(c, d + 1)
  }
  walk(root, 0)
  return { w: Math.round(base.width * 100) / 100, h: Math.round(base.height * 100) / 100, rows }
}, { sel: selector, maxDepth: depth })

if (out === null) { console.error(`0 命中: ${selector}`); await browser.close(); process.exit(3) }
console.log(`\n=== ${side} ${screen} · ${selector} · ${out.w}×${out.h} · depth ${depth} ===`)
for (const r of out.rows) {
  const pad = '  '.repeat(r.d)
  const cls = r.cls === '' ? '' : `.${r.cls.split(/\s+/).join('.')}`
  console.log(`${pad}${r.tag}${cls}  ${r.w}×${r.h} @top ${r.top}  pad ${r.pt}/${r.pb} mar ${r.mt}/${r.mb} lh ${r.lh} fs ${r.fs}  "${r.text}"`)
}
await browser.close()
