#!/usr/bin/env node
/**
 * design-probe.mjs —— 读**设计稿**（`.tmp/design/<space>/<screen>.html`）里某选择器的真实盒子与 computed。
 *
 * 为什么需要它：今晚一直在「grep 稿的 CSS 文本」猜值，而稿是活的页面——
 * 继承、`box-sizing`、`line-height` 都会让「文本里的值」和「渲染的值」不同。
 * 判断「1px 差落在哪一层」必须读**渲染后的 computed**。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/design-probe.mjs market-chat market-browse '[data-slot="main"] .mc-item'
 *   node docs/plans/2026-12-08-ui-rebuild/audit/design-probe.mjs market-chat market-browse '.mc-item-head' --props height,line-height,font-size
 *
 * 参数：<space> <screen> <selector> [--props a,b,c] [--state <dsh-state>] [--index N]
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')

const PROPS = [
  'height', 'width', 'min-height', 'box-sizing',
  'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'margin-top', 'margin-bottom',
  'border-top-width', 'border-bottom-width',
  'font-size', 'font-weight', 'line-height', 'color', 'background-color',
  'display', 'align-items', 'gap',
]

const argv = process.argv.slice(2)
const positional = []
let props = PROPS
let state = null
let index = null
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i]
  if (a === '--props') { props = argv[i + 1].split(',').map((s) => s.trim()); i += 1 }
  else if (a === '--state') { state = argv[i + 1]; i += 1 }
  else if (a === '--index') { index = Number(argv[i + 1]); i += 1 }
  else positional.push(a)
}
const [space, screen, ...restSel] = positional
const selector = restSel.join(' ')
if (space === undefined || screen === undefined || selector === '') {
  console.error('用法: node design-probe.mjs <space> <screen> <selector> [--props a,b] [--state s]')
  process.exit(2)
}

const designPath = join(REPO, '.tmp/design', space, `${screen}.html`)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(designPath).href)
await page.waitForTimeout(300)
if (state !== null) {
  await page.evaluate((s) => { document.documentElement.dataset.state = s }, state)
  await page.waitForTimeout(220)
}

const out = await page.evaluate(({ sel, names, idx }) => {
  const all = [...document.querySelectorAll(sel)]
  const list = idx === null ? all : all.filter((_, i) => i === idx)
  return list.map((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    const style = {}
    for (const n of names) style[n] = cs.getPropertyValue(n)
    return {
      cls: el.className,
      text: (el.textContent ?? '').trim().slice(0, 20),
      rect: { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, x: Math.round(r.left), y: Math.round(r.top) },
      style,
    }
  })
}, { sel: selector, names: props, idx: index })

console.log(`\n=== 稿 ${space}/${screen} · ${selector} · ${out.length} 个${state === null ? '' : ` @${state}`} ===`)
for (const [i, r] of out.entries()) {
  console.log(`\n  [${i}] "${r.text}" ${r.rect.w}×${r.rect.h} @ (${r.rect.x},${r.rect.y})  class="${r.cls}"`)
  for (const n of props) {
    const v = r.style[n]
    if (v !== undefined && v !== '') console.log(`      ${n}: ${v}`)
  }
}
await browser.close()
