#!/usr/bin/env node
/**
 * console-probe.mjs —— 打开一个夹具页，抓 **运行时错误 / console.error**。
 *
 * 为什么需要它：夹具的 mock 缺字段时会渲染出 `errorBanner`「操作失败 Cannot read properties…」，
 * 那条 banner 本身是「画错的墨」，会让像素读数虚高，而且是**夹具缺陷不是产品行为**。
 * 这类问题只能用运行时日志定，看 DOM 只能看到「多了个红条」。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/console-probe.mjs sync-workdir
 *   node docs/plans/2026-12-08-ui-rebuild/audit/console-probe.mjs sync-workdir --settle 2500
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const HARNESS = join(HERE, 'harness')

const argv = process.argv.slice(2)
const positional = []
let settle = 2000
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--settle') { settle = Number(argv[i + 1]); i += 1 }
  else positional.push(argv[i])
}
const screen = positional[0]
if (screen === undefined) {
  console.error('用法: node console-probe.mjs <screen> [--settle ms]')
  process.exit(2)
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 562, height: 664 } })
const logs = []
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`))
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 400)}`)
})
await page.goto(pathToFileURL(join(HARNESS, `${screen}.html`)).href)
await page.waitForTimeout(settle)

/* 顺手把页面里的错误条文案抓出来（实现会把异常渲染成 visible banner） */
const banners = await page.evaluate(() => {
  const out = []
  for (const el of document.querySelectorAll('[class*="errorBanner"],[class*="alert"]')) {
    const t = (el.textContent ?? '').trim()
    if (t !== '') out.push(t.slice(0, 160))
  }
  return out
})

console.log(`\n=== ${screen} · ${logs.length} 条运行时日志 · ${banners.length} 个错误条 ===`)
for (const l of logs) console.log(l)
if (banners.length > 0) {
  console.log('--- 页面上的错误条 ---')
  for (const b of banners) console.log(`  ${b}`)
}
await browser.close()
