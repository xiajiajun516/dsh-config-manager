#!/usr/bin/env node
/**
 * night-band-probe —— 按「稿上的纵向分块」切带比像素（块级构成 → 主块排序）。
 *
 * 为什么需要它：`pixel-diff` 一次只给整槽位一个百分比，`--clip` 要求稿侧有单个选择器命中。
 * 要看「哪一块占大头」，必须按稿的各个块各裁一条带，在**同一坐标**下与实现比 —— 实现侧没有
 * 对应的 DOM 结构（或缺整块）时，用同 y 带比才是诚实的：位置不对就该算差。
 *
 * 口径与 `pixel-diff` / `night-frame-probe` 一致：稿取 `[data-slot="main"]` 内容区、夹具同宽同高视口、
 * 每通道阈值 8。块是「稿上该元素的相对 rect（相对槽位内容区原点）」。
 *
 * 用法：
 *   node night-band-probe.mjs --space market-chat --screen market-detail-conflict --design-screen market-detail \
 *        --selectors '.mc-head,.hm-wire-steps,.sy-head,.sy-alert-warn'
 *   --selectors 逗号分隔；每个命中元素在稿上取第一个。同名块会按 y 排序输出。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')

const argv = process.argv.slice(2)
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def }
const space = arg('space', 'market-chat')
const screen = arg('screen', null)
const designScreen = arg('design-screen', screen)
const designState = arg('design-state', null)
const selectors = String(arg('selectors', '')).split(',').map((s) => s.trim()).filter(Boolean)
/* 手工带：稿上**没有元素**覆盖的区域（如「稿末尾一片空白」）无法用选择器表达，用 label:x,y,w,h 手给。 */
const extras = String(arg('extra', '')).split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
  const [label, nums] = s.split(':')
  const [x, y, w, h] = nums.split('x').join(',').split(',').map(Number)
  return { label, x, y, w, h }
})
const threshold = Number(arg('threshold', '8'))
const json = arg('json', null)
if (screen === null) throw new Error('missing --screen')
if (selectors.length === 0) throw new Error('missing --selectors')

const designPath = join(REPO, '.tmp/design', space, `${designScreen}.html`)
const implPath = join(HARNESS_DIR, `${screen}.html`)
for (const [l, p] of [['design', designPath], ['impl', implPath]]) if (!existsSync(p)) throw new Error(`${l} missing: ${p}`)

const browser = await chromium.launch()
const diffPage = await browser.newPage()
const diffPng = (a, b) => diffPage.evaluate(async ({ a, b, threshold }) => {
  const load = (x) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `data:image/png;base64,${x}` })
  const [ia, ib] = await Promise.all([load(a), load(b)])
  const w = Math.min(ia.width, ib.width); const h = Math.min(ia.height, ib.height)
  if (w <= 0 || h <= 0) return { w, h, pct: 0 }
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

/* ---- 稿：槽位内容区 + 每个块相对 rect ---- */
const dp = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
await dp.goto(pathToFileURL(designPath).href)
await dp.waitForTimeout(250)
if (designState !== null) { await dp.evaluate((s) => { document.documentElement.dataset.state = s }, designState); await dp.waitForTimeout(220) }
const { slot, blocks } = await dp.evaluate((sels) => {
  const num = (v) => Number.parseFloat(v) || 0
  const el = document.querySelector('[data-slot="main"]')
  const cs = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  const s = {
    x: Math.round(r.left + num(cs.paddingLeft)), y: Math.round(r.top + num(cs.paddingTop)),
    w: Math.round(r.width - num(cs.paddingLeft) - num(cs.paddingRight)),
    h: Math.round(r.height - num(cs.paddingTop) - num(cs.paddingBottom)),
  }
  const out = []
  for (const sel of sels) {
    const node = document.querySelector(sel)
    if (node === null) { out.push({ sel, missing: true }); continue }
    const br = node.getBoundingClientRect()
    out.push({
      sel,
      x: Math.round(br.left - s.x), y: Math.round(br.top - s.y),
      w: Math.round(br.width), h: Math.round(br.height),
    })
  }
  return { slot: s, blocks: out }
}, selectors)

/* 手工带并入块列表（同一条处理路径） */
for (const e of extras) blocks.push({ sel: e.label, x: e.x, y: e.y, w: e.w, h: e.h })

const designSlotShot = await dp.screenshot({ clip: { x: slot.x, y: slot.y, width: slot.w, height: slot.h } })

/* ---- 夹具：同宽同高视口，稳定帧 ---- */
const ip = await browser.newPage({ viewport: { width: slot.w, height: slot.h }, deviceScaleFactor: 1 })
await ip.goto(pathToFileURL(implPath).href)
await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
await ip.waitForTimeout(1600)
const implSlotShot = await ip.screenshot({ clip: { x: 0, y: 0, width: slot.w, height: slot.h } })

const slotDiff = await diffPng(designSlotShot, implSlotShot)

/* ---- 逐块：同一相对坐标，两侧各裁一条带 ---- */
const rows = []
for (const b of blocks) {
  if (b.missing) { rows.push({ sel: b.sel, missing: true }); continue }
  const cy = Math.max(0, Math.min(b.y, slot.h - 1))
  const ch = Math.max(1, Math.min(b.h, slot.h - cy))
  const cw = Math.max(1, Math.min(b.w, slot.w))
  const cx = Math.max(0, Math.min(b.x, slot.w - cw))
  const dShot = await dp.screenshot({ clip: { x: slot.x + cx, y: slot.y + cy, width: cw, height: ch } })
  const iShot = await ip.screenshot({ clip: { x: cx, y: cy, width: cw, height: ch } })
  const r = await diffPng(dShot, iShot)
  const area = (b.w * b.h) / (slot.w * slot.h)
  rows.push({
    sel: b.sel,
    rect: `${b.w}×${b.h} @(${b.x},${b.y})`,
    areaPct: Number((area * 100).toFixed(2)),
    bandDiffPct: Number(r.pct.toFixed(2)),
    /* pp 贡献 = 该块面积占槽位的比例 × 块内残差 */
    ppContribution: Number((area * r.pct).toFixed(2)),
  })
}

const sum = rows.filter((r) => !r.missing).reduce((a, r) => a + r.ppContribution, 0)
const result = {
  screen, designScreen, designState: designState ?? 'baked', space,
  slot: `${slot.w}×${slot.h}`,
  slotDiffPct: Number(slotDiff.pct.toFixed(2)),
  threshold,
  blocks: rows.sort((a, b) => (b.ppContribution ?? -1) - (a.ppContribution ?? -1)),
  blocksSumPp: Number(sum.toFixed(2)),
  uncoveredPp: Number((slotDiff.pct - sum).toFixed(2)),
}
console.log(JSON.stringify(result, null, 2))
if (json !== null) {
  mkdirSync(dirname(resolve(json)), { recursive: true })
  writeFileSync(resolve(json), JSON.stringify(result, null, 2) + '\n')
}
await browser.close()
