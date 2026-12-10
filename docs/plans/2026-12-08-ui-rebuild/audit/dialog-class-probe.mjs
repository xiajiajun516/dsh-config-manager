#!/usr/bin/env node
/**
 * dialog-class-probe.mjs —— 判「`Modal inline` 到底有没有挂上、高度被谁锁住」。
 *
 * 为什么需要：`sync-restore`/`sync-diff` 传了 `inline` 却宽高逐位不变，
 * 光看像素分不清「prop 没传到位」还是「挂上了但被别的规则压住」。
 * 本脚本直接把 classList 与三个关键 computed 打出来，一眼定责。
 *
 * 用法：node docs/plans/2026-12-08-ui-rebuild/audit/dialog-class-probe.mjs restore,diff
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS = join(HERE, 'harness')
const names = (process.argv[2] ?? 'restore').split(',').map((s) => s.trim()).filter(Boolean)

const browser = await chromium.launch()
for (const name of names) {
  const page = await browser.newPage({ viewport: { width: 562, height: 664 } })
  await page.goto(pathToFileURL(join(HARNESS, `${name}.html`)).href)
  await page.waitForTimeout(1200)
  const facts = await page.evaluate(() => {
    const dlg = document.querySelector('[data-cm-dialog]')
    if (dlg === null) return { none: true }
    const cs = getComputedStyle(dlg)
    const body = dlg.querySelector('[class*="dialogBody"]')
    const bodyCs = body === null ? null : getComputedStyle(body)
    // 所有祖先里带 max-height / height 的，找「谁锁住了高度」
    const ancestors = []
    for (let el = dlg; el !== null; el = el.parentElement) {
      const s = getComputedStyle(el)
      if (s.maxHeight !== 'none' || s.height !== 'auto') {
        ancestors.push({ cls: String(el.className).replace(/\s+/g, '.').slice(0, 90), height: s.height, maxHeight: s.maxHeight })
      }
    }
    return {
      className: String(dlg.className),
      position: cs.position, width: cs.width, maxHeight: cs.maxHeight, height: cs.height,
      bodyMaxHeight: bodyCs === null ? null : bodyCs.maxHeight,
      bodyOverflow: bodyCs === null ? null : bodyCs.overflowY,
      ancestors,
    }
  })
  console.log(`\n=== ${name} ===`)
  if (facts.none === true) { console.log('  [data-cm-dialog] 不存在'); await page.close(); continue }
  console.log(`  classList: ${facts.className}`)
  console.log(`  含 dialogInline: ${facts.className.includes('dialogInline')}`)
  console.log(`  position=${facts.position}  width=${facts.width}  height=${facts.height}  max-height=${facts.maxHeight}`)
  console.log(`  body: max-height=${facts.bodyMaxHeight}  overflow-y=${facts.bodyOverflow}`)
  console.log('  锁高度的祖先链:')
  for (const a of facts.ancestors) console.log(`    - ${a.cls}  height=${a.height}  max-height=${a.maxHeight}`)
  await page.close()
}
await browser.close()
