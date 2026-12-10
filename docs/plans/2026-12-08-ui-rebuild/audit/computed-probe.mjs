#!/usr/bin/env node
/**
 * computed-probe.mjs —— 读夹具页里某选择器的**真实 computed 样式**（不是读源码）。
 *
 * 为什么需要它：`box-probe` 只给宽高/位置，`style-diff` 只给两侧的差；要判断
 * 「这条 CSS 到底有没有落到元素上」「形态差是值差还是结构差」，必须拿到运行时
 * 的 computed 值。夹具里类名是 CSS Modules 哈希（`H87Y1q_segItem`），所以选择器
 * 一律用 `[class*="segItem"]` 这种子串形式，字面类名不命中。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/computed-probe.mjs market-browse '[class*="segItem"]'
 *   node docs/plans/2026-12-08-ui-rebuild/audit/computed-probe.mjs market-browse '[class*="segItem"]' --settle 1600 --props height,padding,background-color
 *
 * 参数：
 *   <screen>       夹具文件名（不含 .html）
 *   <selector>     CSS 选择器
 *   --settle ms    挂载等待（默认 900；两步点击链用 1600）
 *   --props a,b,c  只打印这些属性（默认打印 PROPS 全集）
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const HARNESS = join(HERE, 'harness')

const PROPS = [
  'height', 'width', 'min-height', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-color', 'border-top-style',
  'border-radius', 'background-color', 'background-image',
  'color', 'font-size', 'font-weight', 'line-height',
  'box-shadow', 'display', 'align-items', 'gap', 'margin-bottom', 'position',
]

const argv = process.argv.slice(2)
const positional = []
let settle = 900
let props = PROPS
let inject = null
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i]
  if (a === '--settle') { settle = Number(argv[i + 1]); i += 1 }
  else if (a === '--props') { props = argv[i + 1].split(',').map((s) => s.trim()); i += 1 }
  else if (a === '--inject') { inject = argv[i + 1]; i += 1 }
  else positional.push(a)
}
const [screen, ...restSel] = positional
const selector = restSel.join(' ')
if (screen === undefined || selector === '') {
  console.error('用法: node computed-probe.mjs <screen> <css-selector> [--settle ms] [--props a,b]')
  process.exit(2)
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 562, height: 664 } })
await page.goto(pathToFileURL(join(HARNESS, `${screen}.html`)).href)
await page.waitForTimeout(settle)
if (inject !== null) {
  await page.addStyleTag({ content: inject })
  await page.waitForTimeout(180)
}

const out = await page.evaluate(({ sel, names }) => {
  const els = [...document.querySelectorAll(sel)]
  return els.map((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    const style = {}
    for (const n of names) style[n] = cs.getPropertyValue(n)
    return {
      cls: el.className,
      text: (el.textContent ?? '').trim().slice(0, 24),
      active: el.hasAttribute('data-active'),
      rect: { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, x: Math.round(r.left), y: Math.round(r.top) },
      style,
    }
  })
}, { sel: selector, names: props })

console.log(`\n=== ${screen} · ${selector} · ${out.length} 个 · settle=${settle} ===`)
for (const [i, r] of out.entries()) {
  console.log(`\n  [${i}] "${r.text}" data-active=${r.active} ${r.rect.w}×${r.rect.h} @ (${r.rect.x},${r.rect.y})`)
  console.log(`      class="${r.cls}"`)
  for (const n of props) {
    const v = r.style[n]
    if (v !== undefined && v !== '') console.log(`      ${n}: ${v}`)
  }
}
await browser.close()
