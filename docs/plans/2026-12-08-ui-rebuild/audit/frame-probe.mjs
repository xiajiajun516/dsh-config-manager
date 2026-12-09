#!/usr/bin/env node
/**
 * frame-probe.mjs —— 判「这一屏的像素读数是否量在稳定帧上」（口径表陷阱 6）。
 *
 * 为什么需要：`pixel-diff` 在点击后只等 280ms，而弹窗有入场动画（`dialogIn` 只做透明度，
 * 但 Radix Portal 的挂载也发生在那一拍之后）。若 280ms 时 DOM 里还没有 `[data-cm-dialog]`，
 * 那一帧的百分比量的是「弹窗还没出现」的页，数字无意义（实例：sync-channel-config 54.63 vs 稳定 25.25）。
 *
 * 三步判据（本脚本一次跑完）：
 *   ① 280ms 时 `[data-cm-dialog]` 是否存在
 *   ② 它的 computed opacity
 *   ③ 1600ms（稳定帧）同样的读数
 *
 * 用法：node docs/plans/2026-12-08-ui-rebuild/audit/frame-probe.mjs sync-settings,sync-autosync
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS = join(HERE, 'harness')
const names = (process.argv[2] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
if (names.length === 0) {
  console.error('用法: node frame-probe.mjs <screen,screen,...>')
  process.exit(2)
}

const read = async (page) => page.evaluate(() => {
  const el = document.querySelector('[data-cm-dialog]')
  if (el === null) return { present: false, opacity: null, w: null, h: null }
  const cs = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  return { present: true, opacity: cs.opacity, w: Math.round(r.width), h: Math.round(r.height) }
})

const browser = await chromium.launch()
console.log('\n屏 | 280ms 挂载 | 280ms opacity | 1600ms 挂载 | 稳定 opacity | 判定')
console.log('--- | --- | --- | --- | --- | ---')
for (const name of names) {
  const page = await browser.newPage({ viewport: { width: 562, height: 664 } })
  await page.goto(pathToFileURL(join(HARNESS, `${name}.html`)).href)
  await page.waitForFunction(() => document.querySelector('#root') !== null, null, { timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(280)
  const early = await read(page)
  await page.waitForTimeout(1320)
  const stable = await read(page)
  const verdict = early.present === false && stable.present === true
    ? '❌ 旧数作废（280ms 未挂载）'
    : early.present === true && early.opacity !== '1'
      ? '⚠️ 280ms 半透明，可能偏差'
      : early.present === true ? '✅ 已核' : '— 两侧都没有弹窗（偏移块空转）'
  console.log(`${name} | ${early.present} | ${early.opacity ?? '—'} | ${stable.present} | ${stable.opacity ?? '—'} | ${verdict}${early.present ? ` (${early.w}×${early.h})` : ''}`)
  await page.close()
}
await browser.close()
