#!/usr/bin/env node
/**
 * dialog-rect-probe.mjs —— 量设计稿里弹窗的**真实盒子**，给夹具换掉估出来的 -49/-33。
 *
 * 为什么需要：`harness/*.html` 里 `[data-cm-dialog] { left:0!important; top:0!important;
 * transform:none!important; margin-left:-49px; margin-top:-33px }` 把弹窗钉在槽位坐标系，
 * 那两个数是从「1280 窗心 − 槽位原点」手推的，弹窗高度一变就错。
 *
 * 口径：稿在 1280×800 打开，槽位 `[data-slot="main"]` 实测位于 (SLOT_X, SLOT_Y)。
 * 夹具页本身 = 槽位内容区，所以目标偏移 = 弹窗盒 − 槽位原点。
 *
 * 用法：node docs/plans/2026-12-08-ui-rebuild/audit/dialog-rect-probe.mjs sync-settings,sync-channel-config,sync-autosync
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const DESIGN = join(REPO, '.tmp/design/sync-page')
const { VIEWPORT, SLOT } = await import(pathToFileURL(join(HERE, 'shot-spec.mjs')).href)

const names = (process.argv[2] ?? 'sync-settings,sync-channel-config,sync-autosync').split(',').map((s) => s.trim()).filter(Boolean)

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: VIEWPORT })
for (const name of names) {
  await page.goto(pathToFileURL(join(DESIGN, `${name}.html`)).href)
  await page.waitForTimeout(150)
  const data = await page.evaluate((slotSel) => {
    const slot = document.querySelector(slotSel)
    const slotRect = slot === null ? null : slot.getBoundingClientRect()
    const dialogs = [...document.querySelectorAll('.sy-dialog')]
      .filter((d) => getComputedStyle(d).display !== 'none')
      .map((d) => {
        const r = d.getBoundingClientRect()
        return { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), top: Math.round(r.top) }
      })
    return {
      slot: slotRect === null ? null : { x: Math.round(slotRect.left), y: Math.round(slotRect.top), w: Math.round(slotRect.width), h: Math.round(slotRect.height) },
      dialogs,
    }
  }, SLOT)
  const slot = data.slot
  console.log(`\n=== ${name} ===`)
  console.log(`slot: ${slot === null ? 'null' : `${slot.x},${slot.y} ${slot.w}×${slot.h}`}`)
  for (const d of data.dialogs) {
    const mx = slot === null ? null : d.left - slot.x
    const my = slot === null ? null : d.top - slot.y
    console.log(`  dialog ${d.w}×${d.h} @ (${d.left},${d.top})  →  margin-left:${mx}px margin-top:${my}px`)
  }
}
await browser.close()
