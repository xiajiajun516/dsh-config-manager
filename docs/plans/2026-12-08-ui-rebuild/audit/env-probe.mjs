#!/usr/bin/env node
/**
 * 环境页夹具自检 —— 一次 browser.launch() 跑完全部屏。
 *
 * 目的不是测样式，是确认「夹具真的渲出来了」：没有 console error / page error、
 * #root 有子节点、能看到预期文案，并把**实际渲染出来的 CSS Modules 类名**列出来
 * —— style-map.json 的 impl 选择器必须照这份清单写，不能凭猜。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/env-probe.mjs
 *   node docs/plans/2026-12-08-ui-rebuild/audit/env-probe.mjs --screen env-space
 *
 * 只读：不改任何文件（报告写到 stdout，需要留档用 > 重定向）。
 */
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')

const argv = process.argv.slice(2)
const pick = argv.includes('--screen') ? argv[argv.indexOf('--screen') + 1] : null
const screens = pick !== null
  ? [pick]
  : readdirSync(HARNESS_DIR).filter((f) => f.startsWith('env-') && f.endsWith('.html')).map((f) => f.slice(0, -5)).sort()

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 562, height: 664 }, deviceScaleFactor: 1 })

for (const screen of screens) {
  const errors = []
  const onConsole = (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) }
  const onPageError = (err) => errors.push(`pageerror: ${err.message}`)
  page.on('console', onConsole)
  page.on('pageerror', onPageError)

  const url = pathToFileURL(join(HARNESS_DIR, `${screen}.html`)).href
  await page.goto(url)
  let rendered = false
  try {
    await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
    rendered = true
  } catch { rendered = false }
  await page.waitForTimeout(400)

  const info = await page.evaluate(() => {
    const root = document.querySelector('#root')
    const counts = new Map()
    for (const el of document.querySelectorAll('#root *')) {
      for (const cls of el.classList) {
        /* CSS Modules 的哈希前缀（H87Y1q_xxx / _xxx_hash_7）：只留可读语义部分 */
        const semantic = cls.replace(/^_?[A-Za-z0-9]{5,8}[_-]/, '').replace(/_[\w-]{4,}$/, '')
        if (/[A-Za-z]/.test(semantic)) counts.set(semantic, (counts.get(semantic) ?? 0) + 1)
      }
    }
    return {
      nodes: root === null ? 0 : root.querySelectorAll('*').length,
      text: (root?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 600),
      classes: [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      segItems: [...document.querySelectorAll('#root [role="group"] button, #root button')].slice(0, 12).map((b) => b.textContent.trim()).filter((s) => s !== ''),
      /* 弹层类屏可能在 portal 里（挂在 document.body），#root 里看不见 —— 单独查一遍 */
      dialogs: document.querySelectorAll('[data-cm-dialog]').length,
      dialogText: [...document.querySelectorAll('[data-cm-dialog]')].map((d) => (d.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)),
    }
  })

  page.off('console', onConsole)
  page.off('pageerror', onPageError)

  console.log(`\n===== ${screen} ===== rendered=${String(rendered)} nodes=${String(info.nodes)} errors=${String(errors.length)}`)
  for (const e of errors.slice(0, 6)) console.log(`  ! ${e}`)
  console.log(`  text: ${info.text}`)
  console.log(`  buttons: ${info.segItems.join(' | ')}`)
  console.log(`  dialogs: ${String(info.dialogs)} ${info.dialogText.join(" || ")}`)
  console.log('  classes:')
  for (const [name, count] of info.classes.slice(0, 60)) console.log(`    ${String(count).padStart(3)}  ${name}`)
}

await browser.close()
