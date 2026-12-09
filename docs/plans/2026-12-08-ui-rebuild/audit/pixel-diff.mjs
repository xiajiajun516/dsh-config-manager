#!/usr/bin/env node
/**
 * pixel-diff —— 指定区域成对像素比（`.ev-body` 这类口径的度量工具）。
 *
 * 为什么存在：`compare_design` 只比「外壳里的整槽位」。但环境页的稿把**外壳也画进了槽位**
 * （`.ev-nav` 44px + `.ev-status` 30px ≈ 11.1pp），真产品里这两条由宿主 shellNav / statusBar 渲染，
 * 任何插件实现都改不掉。所以 env 的验收口径是 `.ev-body` 区域，而 `compare_design` 给不了这个数。
 *
 * 口径（与 docs/plans/2026-12-08-ui-rebuild/audit/out/night-env.md §十六 一致）：
 *   1. 稿在 1280×800 打开，按**实测盒子** clip（不是猜坐标）；
 *   2. 夹具按**同宽同高**的视口打开、整页截（面板本体 = 槽位内容区）；
 *   3. 两边用 Canvas 逐像素比，**每通道阈值 8**（容忍字体抗锯齿）；
 *   4. 「整槽位」对照组（`--clip slot`）与 `compare_design` 逐屏吻合，差 ≤0.8pp —— 尺子已验证。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-health
 *   node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-health --clip .ev-body
 *   node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-cleanup --clicks 立即清理
 *   node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-rollback --clicks "查看回滚点" --json out.json
 *   --clip slot            整槽位（对照组，等价于 compare_design 的口径）
 *   --design-state done    在稿上设 document.documentElement.dataset.state
 *   --threshold 8          每通道阈值
 *   --space <space>        设计稿目录名（默认 environment-page）
 *   --click-delay 40       点击重放每次间隔（compare_design 抓图早于 1s 级 setTimeout，点击必须首帧完成）
 *
 * 退出码：0 = 跑完（差异大小不是错误）；1 = 参数/文件/选择器问题。
 */
import { existsSync } from 'node:fs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')

function parseArgs(argv) {
  const out = {
    space: 'environment-page',
    screen: null,
    clip: '.ev-body',
    designState: null,
    clicks: [],
    clickDelay: 40,
    /** 点击后等多久再截图（口径表陷阱 6：弹窗有入场动画，280ms 可能截到未挂载/半透明帧）。
     *  默认 280ms 保持与历史读数可比；要稳定帧传 `--settle 1600`。 */
    settleMs: 280,
    threshold: 8,
    inject: null,
    offsetTop: 0,
    json: null,
    implWidth: 562,
    implHeight: 664,
    verbose: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--space') out.space = next()
    else if (a === '--screen') out.screen = next()
    else if (a === '--clip') out.clip = next()
    else if (a === '--design-state') out.designState = next()
    else if (a === '--clicks') out.clicks = String(next()).split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--click-delay') out.clickDelay = Number(next())
    else if (a === '--settle') out.settleMs = Number(next())
    else if (a === '--threshold') out.threshold = Number(next())
    else if (a === '--inject') out.inject = next()
    /* 区域测量：夹具侧裁剪起点下移 N px（稿用 clip 选择器定位、夹具用偏移对齐同一块区域） */
    else if (a === '--offset-top') out.offsetTop = Number(next())
    else if (a === '--json') out.json = next()
    else if (a === '--verbose') out.verbose = true
    else if (a === '--help' || a === '-h') { console.log(readFileSync(import.meta.filename, 'utf8').split('*/')[0]); process.exit(0) }
    else throw new Error(`unknown arg: ${a}`)
  }
  if (out.screen === null) throw new Error('missing --screen')
  return out
}
const { readFileSync } = await import('node:fs')
const args = parseArgs(process.argv.slice(2))

const designPath = join(REPO, '.tmp/design', args.space, `${args.screen}.html`)
const implPath = join(HARNESS_DIR, `${args.screen}.html`)
for (const [label, p] of [['design', designPath], ['impl', implPath]]) {
  if (!existsSync(p)) throw new Error(`${label} page missing: ${p}`)
}

const browser = await chromium.launch()
const diffPage = await browser.newPage()
const diffPng = (a, b) => diffPage.evaluate(async ({ a, b, threshold }) => {
  const load = (x) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `data:image/png;base64,${x}` })
  const [ia, ib] = await Promise.all([load(a), load(b)])
  const w = Math.min(ia.width, ib.width); const h = Math.min(ia.height, ib.height)
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(ia, 0, 0, ia.width, ia.height, 0, 0, w, h)
  const A = ctx.getImageData(0, 0, w, h).data
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(ib, 0, 0, ib.width, ib.height, 0, 0, w, h)
  const B = ctx.getImageData(0, 0, w, h).data
  let d = 0
  for (let i = 0; i < A.length; i += 4) {
    if (Math.abs(A[i] - B[i]) > threshold || Math.abs(A[i + 1] - B[i + 1]) > threshold || Math.abs(A[i + 2] - B[i + 2]) > threshold) d += 1
  }
  return { w, h, pct: (d / (w * h)) * 100 }
}, { a: a.toString('base64'), b: b.toString('base64'), threshold: args.threshold })

/* ---- 稿：量盒子并截图 ---- */
const dp = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
await dp.goto(pathToFileURL(designPath).href)
await dp.waitForTimeout(250)
if (args.designState !== null) {
  await dp.evaluate((s) => { document.documentElement.dataset.state = s }, args.designState)
  await dp.waitForTimeout(220)
}
const box = await dp.evaluate((clipSel) => {
  const num = (v) => Number.parseFloat(v) || 0
  if (clipSel === 'slot') {
    const slot = document.querySelector('[data-slot="main"]')
    if (slot === null) return null
    const cs = getComputedStyle(slot)
    const r = slot.getBoundingClientRect()
    return {
      x: Math.round(r.left + num(cs.paddingLeft)),
      y: Math.round(r.top + num(cs.paddingTop)),
      w: Math.round(r.width - num(cs.paddingLeft) - num(cs.paddingRight)),
      h: Math.round(r.height - num(cs.paddingTop) - num(cs.paddingBottom)),
    }
  }
  const el = document.querySelector(clipSel)
  if (el === null) return null
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
}, args.clip)
if (box === null) throw new Error(`clip selector 在稿里 0 命中：${args.clip}`)
/* 夹具视口必须是**槽位内容区**（真宿主给面板的高度），不能等于 clip 高度：
   把面板挤进 582 会改变 flex/grid 的伸缩，量到的就不是真实布局。 */
const slotBox = await dp.evaluate(() => {
  const num = (v) => Number.parseFloat(v) || 0
  const slot = document.querySelector('[data-slot="main"]')
  const cs = getComputedStyle(slot)
  const r = slot.getBoundingClientRect()
  return {
    w: Math.round(r.width - num(cs.paddingLeft) - num(cs.paddingRight)),
    h: Math.round(r.height - num(cs.paddingTop) - num(cs.paddingBottom)),
  }
})
const designShot = await dp.screenshot({ clip: { x: box.x, y: box.y, width: box.w, height: box.h } })

/* ---- 夹具：同宽同高视口，必要时先重放点击（首帧完成） ---- */
const ip = await browser.newPage({ viewport: { width: slotBox.w, height: slotBox.h }, deviceScaleFactor: 1 })
await ip.goto(pathToFileURL(implPath).href)
await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
for (const label of args.clicks) {
  await ip.locator('button', { hasText: label }).first().click({ timeout: 4000 }).catch(() => {})
  await ip.waitForTimeout(args.clickDelay)
}
await ip.waitForTimeout(args.settleMs)
if (args.inject !== null) {
  /* 诊断用：注入样式只在夹具页生效，用来做「去掉某条规则会怎样」的对照实验（不碰实现） */
  await ip.addStyleTag({ content: args.inject })
  await ip.waitForTimeout(160)
}
const implShot = await ip.screenshot({ clip: { x: 0, y: args.offsetTop, width: box.w, height: box.h } })

const r = await diffPng(designShot, implShot)
const result = {
  screen: args.screen,
  clip: args.clip,
  designState: args.designState ?? 'baked',
  box: `${box.w}×${box.h}`,
  diffPct: Number(r.pct.toFixed(2)),
  threshold: args.threshold,
  implViewport: `${box.w}×${box.h}`,
  clicks: args.clicks,
}
console.log(`${args.screen} · ${args.clip}${args.designState === null ? '' : ` @${args.designState}`} → **${result.diffPct}%**（比对框 ${result.box}，阈值 ${args.threshold}）`)
if (args.json !== null) {
  mkdirSync(dirname(resolve(args.json)), { recursive: true })
  writeFileSync(resolve(args.json), JSON.stringify(result, null, 2) + '\n')
}
await browser.close()
