#!/usr/bin/env node
/**
 * box-probe.mjs —— 量夹具页里某些选择器的**实际盒子**（宽×高 / 位置）。
 *
 * 为什么要它：像素比只告诉你「差多少」，不告诉你「差在哪一维」。
 * 今晚多处问题（卡高 159 vs 169、弹窗宽 514 vs 520、段落被 margin 压扁）
 * 都靠「量盒子」而不是「读 CSS」才定位到。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/box-probe.mjs env-health "[class*='metricCard']"
 *   node docs/plans/2026-12-08-ui-rebuild/audit/box-probe.mjs sync-settings "[data-cm-dialog]"
 * 第二个参数是 CSS 选择器（注意在 PowerShell 里要用单引号包住整个 --sel 参数，或直接用属性选择器短形式）。
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS = join(HERE, 'harness')

const [screen, ...rest] = process.argv.slice(2)
const selector = rest.join(' ')
if (screen === undefined || selector === '') {
  console.error('用法: node box-probe.mjs <screen> <css-selector>')
  process.exit(2)
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 562, height: 664 } })
await page.goto(pathToFileURL(join(HARNESS, `${screen}.html`)).href)
await page.waitForTimeout(900)
const rows = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  return {
    w: Math.round(r.width * 100) / 100,
    h: Math.round(r.height * 100) / 100,
    x: Math.round(r.left),
    y: Math.round(r.top),
    mb: cs.marginBottom,
    rowGap: cs.rowGap,
  }
}), selector)
console.log(`\n=== ${screen} · ${selector} · ${rows.length} 个 ===`)
for (const [i, r] of rows.entries()) {
  console.log(`  [${i}] ${r.w}×${r.h} @ (${r.x},${r.y})  margin-bottom:${r.mb}  row-gap:${r.rowGap}`)
}
await browser.close()
