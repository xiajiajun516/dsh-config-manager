#!/usr/bin/env node
/**
 * modal-inline-probe.mjs —— 页内模式（`Modal inline`）的交互语义实测。
 *
 * 为什么要它：`inline` 声称「不渲染遮罩 / 不锁滚动 / 不做焦点陷阱 / 不设 aria-modal」，
 * 这些都不是代码读一遍就能确认的（Radix 在运行时改 body 样式、给 Content 加 aria 属性）。
 * 本脚本用无头浏览器打开夹具页，读**实际 DOM 状态**，逐项打印「验到的事实」。
 *
 * 用法：node docs/plans/2026-12-08-ui-rebuild/audit/modal-inline-probe.mjs sync-settings,env-rollback
 */
import { chromium } from '@playwright/test'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS = join(HERE, 'harness')
const names = (process.argv[2] ?? 'env-rollback').split(',').map((s) => s.trim()).filter(Boolean)

const browser = await chromium.launch()
for (const name of names) {
  const page = await browser.newPage({ viewport: { width: 562, height: 664 } })
  await page.goto(pathToFileURL(join(HARNESS, `${name}.html`)).href)
  await page.waitForTimeout(900)
  const facts = await page.evaluate(() => {
    const content = document.querySelector('[data-cm-dialog]')
    const mask = document.querySelector('[class*="dialogMask"]')
    const body = getComputedStyle(document.body)
    const locked = document.body.getAttribute('data-scroll-locked') ?? document.body.style.overflow ?? ''
    const active = document.activeElement
    const inContent = content !== null && active !== null && content.contains(active)
    return {
      hasContent: content !== null,
      contentClass: content === null ? null : content.className,
      ariaModal: content === null ? null : content.getAttribute('aria-modal'),
      role: content === null ? null : content.getAttribute('role'),
      hasMask: mask !== null,
      bodyOverflow: body.overflow,
      scrollLockMarker: locked,
      focusInsideContent: inContent,
      activeTag: active === null ? null : active.tagName,
    }
  })
  console.log(`\n=== ${name} ===`)
  console.log(`  Content 存在: ${facts.hasContent}`)
  console.log(`  class: ${String(facts.contentClass).replace(/[A-Za-z0-9]{6}_(?=[a-zA-Z])/g, '')}`)
  console.log(`  aria-modal: ${facts.ariaModal}   role: ${facts.role}`)
  console.log(`  遮罩节点 [class*=dialogMask]: ${facts.hasMask}`)
  console.log(`  body overflow: ${facts.bodyOverflow}   scrollLock 标记: "${facts.scrollLockMarker}"`)
  console.log(`  初始焦点在内容里: ${facts.focusInsideContent} (${facts.activeTag})`)
  await page.close()
}
await browser.close()
