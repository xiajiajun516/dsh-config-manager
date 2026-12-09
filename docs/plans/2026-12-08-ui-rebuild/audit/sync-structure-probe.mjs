/** 只读取证：同一屏的「稿」与「实现」各自是不是模态框，以及盒子尺寸。
 *  判据用 [role="dialog"] / [data-cm-dialog]（上轮踩过的坑：Radix portal 挂在 #root 外）。 */
import { chromium } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const HARNESS = resolve('docs/plans/2026-12-08-ui-rebuild/audit/harness')
const DESIGN = resolve('.tmp/design/sync-page')

const screens = process.argv.slice(2)
const b = await chromium.launch()

const rect = (el) => {
  if (el === null) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
}

for (const screen of screens) {
  /* 稿：1280x800 整窗 */
  const dp = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  await dp.goto(pathToFileURL(resolve(DESIGN, `${screen}.html`)).href)
  await dp.waitForTimeout(400)
  const d = await dp.evaluate(() => {
    const pick = (sel) => document.querySelector(`[data-slot="main"] ${sel}`)
    const rr = (el) => { if (el === null) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
    return {
      veil: pick('.sy-veil') !== null,
      dialog: rr(pick('.sy-dialog')),
      page: rr(pick('.sy')),
      head: pick('.sy-head') !== null,
      marks: [...document.querySelectorAll('[data-slot="main"] *')]
        .filter((e) => typeof e.className === 'string' && /^(sy-(diff|restore|file|chips|chip|conf|card|list)|hm-)/.test(e.className.split(' ')[0] ?? ''))
        .map((e) => e.className.split(' ')[0])
        .filter((v, i, a) => a.indexOf(v) === i)
        .slice(0, 16),
    }
  })
  await dp.close()

  /* 实现：562x664 槽位视口 */
  const ip = await b.newPage({ viewport: { width: 562, height: 664 }, deviceScaleFactor: 1 })
  await ip.goto(pathToFileURL(resolve(HARNESS, `${screen}.html`)).href)
  await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
  await ip.waitForTimeout(1800)
  const m = await ip.evaluate(() => {
    const rr = (el) => { if (el === null) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
    const dlg = document.querySelector('[role="dialog"]')
    const cm = document.querySelector('[data-cm-dialog]')
    const mask = document.querySelector('[class*="dialogMask"]')
    return {
      roleDialog: document.querySelectorAll('[role="dialog"]').length,
      cmDialog: rr(cm),
      mask: rr(mask),
      ariaModal: dlg?.getAttribute('aria-modal') ?? null,
      classes: cm === null ? [] : [...new Set(String(cm.className).split(/\s+/).map((c) => c.replace(/^[A-Za-z0-9]+_/, '')))].slice(0, 10),
    }
  })
  await ip.close()

  console.log(`\n### ${screen}`)
  console.log('  稿 :', JSON.stringify(d))
  console.log('  实现:', JSON.stringify(m))
}
await b.close()
