#!/usr/bin/env node
/**
 * night-frame-probe —— 陷阱 6 专用：判别一屏的读数是否量在「弹窗已挂载」的帧上。
 *
 * 背景：`pixel-diff` 硬编码等 280ms（`pixel-diff.mjs:154`），而弹窗有入场动画。
 * `sync-channel-config` 实测在该时刻 DOM 里还没有 `[data-cm-dialog]`，于是 54.63% 量的是空帧，
 * 稳定帧只有 25.25%。凡是弹窗屏，读数都必须先过这把尺子。
 *
 * 三步判据（与口径表「陷阱 6」一致）：
 *   ① DOM：`[data-cm-dialog]` 在该时刻是否存在；
 *   ② opacity：整条祖先链的 computed opacity 连乘（动画中途 < 1）；
 *   ③ 两帧对比：≈280ms 帧 vs 1600ms 稳定帧，用同一 diff 算法出两个百分比。
 *
 * 与 `pixel-diff` 的口径**逐字对齐**：稿按 `[data-slot="main"]` 内容区 clip、夹具同宽同高视口整页截、
 * 每通道阈值 8。差别只有采样时刻（280 → 可配）与多读一份 DOM/动画状态，不改任何比计算法。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/night-frame-probe.mjs --space market-chat --screen market-dialogs
 *   ... --screen activity-cancel --space three-pages --design-state live
 *   --first 280 --stable 1600 --json out.json
 *
 * 退出码：0 = 跑完；1 = 参数/文件/选择器问题。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')

function parseArgs(argv) {
  const out = {
    space: 'market-chat',
    screen: null,
    designScreen: null,
    designState: null,
    first: 280,
    stable: 1600,
    threshold: 8,
    inject: null,
    json: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--space') out.space = next()
    else if (a === '--screen') out.screen = next()
    else if (a === '--design-screen') out.designScreen = next()
    else if (a === '--design-state') out.designState = next()
    else if (a === '--first') out.first = Number(next())
    else if (a === '--stable') out.stable = Number(next())
    else if (a === '--threshold') out.threshold = Number(next())
    else if (a === '--inject') out.inject = next()
    else if (a === '--json') out.json = next()
    else throw new Error(`unknown arg: ${a}`)
  }
  if (out.screen === null) throw new Error('missing --screen')
  return out
}
const args = parseArgs(process.argv.slice(2))

const designScreen = args.designScreen ?? args.screen
const designPath = join(REPO, '.tmp/design', args.space, `${designScreen}.html`)
const implPath = join(HARNESS_DIR, `${args.screen}.html`)
for (const [label, p] of [['design', designPath], ['impl', implPath]]) {
  if (!existsSync(p)) throw new Error(`${label} page missing: ${p}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))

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

/* ---- 稿：与 pixel-diff 完全同一段（slot 内容区） ---- */
const dp = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
await dp.goto(pathToFileURL(designPath).href)
await dp.waitForTimeout(250)
if (args.designState !== null) {
  await dp.evaluate((s) => { document.documentElement.dataset.state = s }, args.designState)
  await dp.waitForTimeout(220)
}
const slotInfo = await dp.evaluate(() => {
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
if (slotInfo === null) throw new Error('稿里没有 [data-slot="main"]')
const designShot = await dp.screenshot({ clip: { x: slotInfo.x, y: slotInfo.y, width: slotInfo.w, height: slotInfo.h } })

/* ---- 夹具：同宽同高视口 ---- */
const ip = await browser.newPage({ viewport: { width: slotInfo.w, height: slotInfo.h }, deviceScaleFactor: 1 })
await ip.goto(pathToFileURL(implPath).href)
await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
const t0 = Date.now()

/** 读弹窗状态：存在性 / 可见性 / 祖先链 opacity 连乘 / 是否仍有动画在跑 */
const readDialogState = () => ip.evaluate(() => {
  const el = document.querySelector('[data-cm-dialog]')
  if (el === null) return { present: false }
  let op = 1
  let node = el
  const chain = []
  while (node !== null && node !== document.documentElement) {
    const o = Number.parseFloat(getComputedStyle(node).opacity)
    if (Number.isFinite(o)) op *= o
    chain.push(o)
    node = node.parentElement
  }
  const r = el.getBoundingClientRect()
  const running = (document.getAnimations?.() ?? []).filter((a) => a.playState === 'running').length
  return {
    present: true,
    opacity: Number(op.toFixed(3)),
    chainOpacity: chain.map((x) => Number(x.toFixed(3))),
    rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
    animationsRunning: running,
    backdrop: document.querySelectorAll('[class*="overlay"],[class*="veil"],[class*="backdrop"],[class*="mask"]').length,
  }
})

const frames = {}
for (const [label, at] of [['first', args.first], ['stable', args.stable]]) {
  await sleep(at - (Date.now() - t0))
  /* 诊断用注入：只作用于**稳定帧**（首帧保持「无注入」作为对照），绝不写回实现文件。 */
  if (label === 'stable' && args.inject !== null) {
    await ip.addStyleTag({ content: args.inject })
    await ip.waitForTimeout(160)
  }
  const elapsed = Date.now() - t0
  const state = await readDialogState()
  const shot = await ip.screenshot({ clip: { x: 0, y: 0, width: slotInfo.w, height: slotInfo.h } })
  const r = await diffPng(designShot, shot)
  frames[label] = { atMs: at, elapsedMs: elapsed, state, diffPct: Number(r.pct.toFixed(2)) }
}

const result = {
  screen: args.screen,
  space: args.space,
  designState: args.designState ?? 'baked',
  box: `${slotInfo.w}×${slotInfo.h}`,
  threshold: args.threshold,
  frames,
  verdict: (() => {
    const f = frames.first.state
    const s = frames.stable.state
    if (!s.present) return 'no-dialog'                       // 实现侧本屏无弹窗（非弹窗屏）
    if (!f.present) return 'first-frame-unmounted'            // 旧数作废
    if (f.opacity < 1 || f.animationsRunning > 0) return 'first-frame-animating' // 旧数偏低可信度，标「动画中」
    return 'first-frame-ok'                                   // 旧数有效
  })(),
}
console.log(JSON.stringify(result, null, 2))
if (args.json !== null) {
  mkdirSync(dirname(resolve(args.json)), { recursive: true })
  writeFileSync(resolve(args.json), JSON.stringify(result, null, 2) + '\n')
}
await browser.close()
