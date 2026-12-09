#!/usr/bin/env node
/**
 * night-step-probe —— 两侧步骤条文本并排（判「步数差」是稿缺陷 / 数据驱动 / 真结构差）。
 *
 * 稿侧：`.hm-wire-t`（市场页步骤条文案）+ 每格 `is-on` / `is-done` 状态。
 * 实现侧：`[class*="stepperLabel"]`（CSS Modules 哈希，必须属性前缀选择器）+ `data-state`。
 *
 * 用法：node night-step-probe.mjs --space market-chat --screen market-detail
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')

const argv = process.argv.slice(2)
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def }
const space = arg('space', 'market-chat')
const screen = arg('screen', 'market-detail')
const designState = arg('design-state', null)
/* 变体屏的稿文件名常与夹具名不同（如市场复核带冲突变体 ↔ 稿仍叫 market-detail）。 */
const designScreen = arg('design-screen', screen)

const designPath = join(REPO, '.tmp/design', space, `${designScreen}.html`)
const implPath = join(HARNESS_DIR, `${screen}.html`)
for (const [l, p] of [['design', designPath], ['impl', implPath]]) if (!existsSync(p)) throw new Error(`${l} missing: ${p}`)

const browser = await chromium.launch()

const dp = await browser.newPage({ viewport: { width: 1280, height: 800 } })
await dp.goto(pathToFileURL(designPath).href)
await dp.waitForTimeout(250)
if (designState !== null) { await dp.evaluate((s) => { document.documentElement.dataset.state = s }, designState); await dp.waitForTimeout(220) }
const designSteps = await dp.evaluate(() => [...document.querySelectorAll('.hm-wire-step')].map((el) => ({
  label: el.querySelector('.hm-wire-t')?.textContent?.trim() ?? '',
  state: el.classList.contains('is-on') ? 'current' : el.classList.contains('is-done') ? 'done' : 'todo',
})))

const ip = await browser.newPage({ viewport: { width: 562, height: 664 } })
await ip.goto(pathToFileURL(implPath).href)
await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
await ip.waitForTimeout(1600)
const implSteps = await ip.evaluate(() => [...document.querySelectorAll('[class*="stepperStep"]')].map((el) => ({
  label: el.querySelector('[class*="stepperLabel"]')?.textContent?.trim() ?? el.textContent?.trim() ?? '',
  state: el.getAttribute('data-state') ?? '',
})))

console.log(JSON.stringify({
  screen, designState: designState ?? 'baked',
  design: { count: designSteps.length, steps: designSteps },
  impl: { count: implSteps.length, steps: implSteps },
  sameLabels: JSON.stringify(designSteps.map((s) => s.label)) === JSON.stringify(implSteps.map((s) => s.label)),
}, null, 2))
await browser.close()
