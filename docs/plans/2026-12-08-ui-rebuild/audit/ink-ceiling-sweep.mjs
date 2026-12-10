#!/usr/bin/env node
/**
 * ink-ceiling-sweep.mjs —— 对一批屏各测「**稿的墨迹上限**」，并与门 10% 比较。
 *
 * 判据（**已修正**；旧版把 ink 当「硬下限」是错的，见 night-ink-ceiling.md §1）：
 *   · 把实现整棵树隐藏（`#root > * { visibility: hidden }`）后与稿逐像素比，
 *     得到的差异 = **「画白」会得多少分**（实现全白时，只有稿的墨会算差异）—— 不是下限。
 *   · **完美实现给 0**，所以 ink 不是任何意义上的天花板。反例就在自家数据里：
 *     `library` 当前 0.73% 而 ink 10.70% —— 比「画白」好 9.97pp。
 *   · 正确的读法：
 *       - `ink >= 10` ⇒ **画白也过不了门**，必须真的把稿的内容画出来（类型 II：内容型）
 *       - `ink <  10` ⇒ **画白就能过门**，只要有墨且不画错（类型 I：参数/重排型）
 *       - `net = cur - ink` ⇒ **实现自己的墨是净收益还是净损失**（负=有帮助，正=画错地方了）
 *
 * 为什么用隐藏树而不是 `opacity`：墨迹稀疏的屏上 opacity 只动 0.25pp，
 * 会把「注入没生效」误判成「没有收益」（market-browse 踩过）。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/ink-ceiling-sweep.mjs            # 跑默认清单
 *   node docs/plans/2026-12-08-ui-rebuild/audit/ink-ceiling-sweep.mjs --settle 1600 --json out/ink.json
 *   node docs/plans/2026-12-08-ui-rebuild/audit/ink-ceiling-sweep.mjs --only sync-main,sync-workdir
 *
 * 说明：纯注入诊断，**不碰源文件、不改夹具**。每屏一次浏览器内循环（同一次 launch、同一份包）。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')
const DESIGN_DIR = join(REPO, '.tmp/design')

const argv = process.argv.slice(2)
let settle = 1600
let threshold = 8
let json = null
let only = null
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i]
  if (a === '--settle') { settle = Number(argv[++i]) }
  else if (a === '--threshold') { threshold = Number(argv[++i]) }
  else if (a === '--json') { json = argv[++i] }
  else if (a === '--only') { only = new Set(argv[++i].split(',').map((s) => s.trim())) }
  else throw new Error(`unknown arg: ${a}`)
}

/* ---- 建立 screen → space 映射：设计稿目录里所有 *.html 的名字（跳过备份目录） ---- */
const map = new Map()
for (const dir of readdirSync(DESIGN_DIR, { withFileTypes: true })) {
  if (!dir.isDirectory() || dir.name.startsWith('.')) continue
  for (const f of readdirSync(join(DESIGN_DIR, dir.name))) {
    if (!f.endsWith('.html')) continue
    const screen = f.slice(0, -5)
    if (!map.has(screen)) map.set(screen, dir.name)
  }
}

/* 已达标 7 屏（本清单只覆盖未达标屏）；数字只用于标注，不参与计算 */
const PASSED = {
  library: 0.7, import: 4.4, 'library-delete': 7.7, 'env-health': 7.19,
  'market-install': 8.64, 'sync-v2-tasks': 9.34, 'env-repair': 9.33,
}

let screens = [...map.keys()].filter((s) => existsSync(join(HARNESS_DIR, `${s}.html`)))
if (only !== null) screens = screens.filter((s) => only.has(s))
screens.sort()

const browser = await chromium.launch()
const diffPage = await browser.newPage()
const diffPct = (a, b) => diffPage.evaluate(async ({ a, b, threshold }) => {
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
}, { a: a.toString('base64'), b: b.toString('base64'), threshold })

const rows = []
for (const screen of screens) {
  const space = map.get(screen)
  const designPath = join(DESIGN_DIR, space, `${screen}.html`)
  const implPath = join(HARNESS_DIR, `${screen}.html`)
  let rec = { screen, space, cur: null, ink: null, gap: null, room: null, band: null, note: null }
  try {
    /* 稿：1280×800，取 main 槽位内容区 */
    const dp = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    await dp.goto(pathToFileURL(designPath).href)
    await dp.waitForTimeout(260)
    const box = await dp.evaluate(() => {
      const num = (v) => Number.parseFloat(v) || 0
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
    })
    if (box === null) throw new Error('稿无 [data-slot="main"]')
    const designShot = await dp.screenshot({ clip: { x: box.x, y: box.y, width: box.w, height: box.h } })
    await dp.close()

    /* 实现：同宽同高视口；先测当前，再隐藏整棵树测墨迹 */
    const ip = await browser.newPage({ viewport: { width: box.w, height: box.h }, deviceScaleFactor: 1 })
    await ip.goto(pathToFileURL(implPath).href)
    await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
    await ip.waitForTimeout(settle)
    const curShot = await ip.screenshot({ clip: { x: 0, y: 0, width: box.w, height: box.h } })
    await ip.addStyleTag({ content: '#root > * { visibility: hidden }' })
    await ip.waitForTimeout(180)
    const blankShot = await ip.screenshot({ clip: { x: 0, y: 0, width: box.w, height: box.h } })
    await ip.close()

    const cur = (await diffPct(designShot, curShot)).pct
    const ink = (await diffPct(designShot, blankShot)).pct
    rec.cur = Number(cur.toFixed(2))
    rec.ink = Number(ink.toFixed(2))
    rec.gap = Number((rec.cur - 10).toFixed(2))
    rec.net = Number((rec.cur - rec.ink).toFixed(2))
    rec.kind = rec.ink >= 10 ? 'II 内容型' : 'I 参数型'
    rec.note = rec.net > 0 ? '实现的墨净损失（画在错的地方）' : '实现比画白更好'
  } catch (err) {
    rec.note = `ERR ${String(err.message).slice(0, 60)}`
  }
  rows.push(rec)
  console.log(`${rec.screen.padEnd(26)} cur ${String(rec.cur).padStart(6)}  blank ${String(rec.ink).padStart(6)}  net ${String(rec.net).padStart(6)}  gap ${String(rec.gap).padStart(6)}  ${rec.kind ?? '?'}  ${rec.note ?? ''}`)
}

/* ---- 汇总（按修正后的类型分，而不是按墨迹高低） ---- */
const ok = rows.filter((r) => r.kind !== null && r.kind !== undefined)
const kinds = { I: ok.filter((r) => r.kind.startsWith('I')), II: ok.filter((r) => r.kind.startsWith('II')) }
console.log(`\n=== 汇总（${ok.length} 屏；门 10%，已达标屏不参与判定）===`)
for (const k of ['I', 'II']) {
  console.log(`\n[${k}] ${kinds[k].length} 屏（${k === 'I' ? '画白就能过门' : '画白也过不了门，必须复刻内容'}）`)
  for (const r of kinds[k]) {
    console.log(`  ${r.screen.padEnd(26)} blank ${String(r.ink).padStart(6)}  cur ${String(r.cur).padStart(6)}  net ${String(r.net).padStart(6)}  gap ${String(r.gap).padStart(6)}  ${r.note}`)
  }
}
if (json !== null) {
  mkdirSync(dirname(resolve(json)), { recursive: true })
  writeFileSync(resolve(json), JSON.stringify({ settle, threshold, passedNote: PASSED, rows, kinds: { I: kinds.I.length, II: kinds.II.length } }, null, 2) + '\n')
  console.log(`\n-> ${json}`)
}
await browser.close()
