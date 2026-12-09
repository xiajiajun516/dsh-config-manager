#!/usr/bin/env node
/**
 * frame-scan —— 弹窗/抽屉屏的「帧核」探针：多点采样 + 挂载态读取 + 每帧各比一次。
 *
 * 为什么存在（陷阱 6）：
 *   `pixel-diff` 只在点击后等 280ms 截一张。弹窗有入场动画，异步取数后才挂载的屏
 *   （`sync-channel-config`）在 280ms 时 DOM 里**根本没有** `[data-cm-dialog]`，
 *   量到的是空帧（54.63%），稳定帧只有 25.25~29.52%。这个坑一次差 25pp。
 *
 * 三步判据（本工具一次跑完）：
 *   ① 每个采样点读 `[data-cm-dialog]` / `[role=dialog]` / 抽屉 / 遮罩 是否存在、盒子多大
 *   ② 读 computed opacity / transform / animationName，判断是否还在动画中
 *   ③ 每个采样点各截一帧、各与稿比一次 ⇒ 帧间像素是否稳定
 *
 * 判定口径：
 *   280ms 有节点且 opacity=1 且四帧同值  ⇒ 旧数有效（已核）
 *   280ms 无节点、后帧出现               ⇒ 旧数作废，取稳定帧
 *   全程无节点                           ⇒ 该屏不是弹窗屏，帧无影响
 *
 * 与 `pixel-diff` 完全同一口径：
 *   稿 1280×800 打开、按 `--clip` 实测盒子裁剪；夹具按 562×664 槽位视口打开、整页截图；
 *   Canvas 逐通道阈值 8；`diffPng` 用 min(w,h)，故 `.ev-body` 裁剪时实测比对框是 562×582。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen env-cleanup --clicks 立即清理
 *   node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen sync-channel-config --clip slot
 *   node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen env-profile-drawer --json out.json
 *
 *   --space <dir>      设计稿目录名（默认 environment-page）
 *   --clip <sel|slot>  稿侧裁剪选择器（默认 .ev-body；slot = 槽位内容区）
 *   --design-state <s> 在稿上设 document.documentElement.dataset.state
 *   --clicks a,b       重放点击（按按钮文案）
 *   --click-delay 40   每次点击间隔
 *   --frames 280,600,1600,2400  采样点（ms，自点击链结束起算）
 *   --threshold 8      每通道阈值
 *   --offset-top 0     夹具侧裁剪起点下移
 *   --json <path>      写 JSON
 *
 * 退出码：0 = 跑完（差异大小不是错误）；1 = 参数/文件/选择器问题。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
    threshold: 8,
    offsetTop: 0,
    implWidth: 562,
    implHeight: 664,
    frames: [280, 600, 1600, 2400],
    json: null,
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
    else if (a === '--threshold') out.threshold = Number(next())
    else if (a === '--offset-top') out.offsetTop = Number(next())
    else if (a === '--frames') out.frames = String(next()).split(',').map((s) => Number(s.trim())).filter((n) => n > 0)
    else if (a === '--json') out.json = next()
    else if (a === '--help' || a === '-h') {
      console.log(readFileSync(import.meta.filename, 'utf8').split('*/')[0])
      process.exit(0)
    } else throw new Error(`unknown arg: ${a}`)
  }
  if (out.screen === null) throw new Error('missing --screen')
  return out
}

const args = parseArgs(process.argv.slice(2))
const designPath = join(REPO, '.tmp/design', args.space, `${args.screen}.html`)
const implPath = join(HARNESS_DIR, `${args.screen}.html`)
for (const [label, p] of [['design', designPath], ['impl', implPath]]) {
  if (!existsSync(p)) throw new Error(`${label} page missing: ${p}`)
}

const browser = await chromium.launch()
const diffPage = await browser.newPage()
const diffPng = (a, b) =>
  diffPage.evaluate(
    async ({ a, b, threshold }) => {
      const load = (x) =>
        new Promise((res, rej) => {
          const i = new Image()
          i.onload = () => res(i)
          i.onerror = rej
          i.src = `data:image/png;base64,${x}`
        })
      const [ia, ib] = await Promise.all([load(a), load(b)])
      const w = Math.min(ia.width, ib.width)
      const h = Math.min(ia.height, ib.height)
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(ia, 0, 0, ia.width, ia.height, 0, 0, w, h)
      const A = ctx.getImageData(0, 0, w, h).data
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(ib, 0, 0, ib.width, ib.height, 0, 0, w, h)
      const B = ctx.getImageData(0, 0, w, h).data
      let d = 0
      for (let i = 0; i < A.length; i += 4) {
        if (
          Math.abs(A[i] - B[i]) > threshold ||
          Math.abs(A[i + 1] - B[i + 1]) > threshold ||
          Math.abs(A[i + 2] - B[i + 2]) > threshold
        )
          d += 1
      }
      return { w, h, pct: (d / (w * h)) * 100 }
    },
    { a: a.toString('base64'), b: b.toString('base64'), threshold: args.threshold },
  )

/* ---- 稿：1280×800 打开，按实测盒子裁剪 ---- */
const dp = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
await dp.goto(pathToFileURL(designPath).href)
await dp.waitForTimeout(250)
if (args.designState !== null) {
  await dp.evaluate((s) => {
    document.documentElement.dataset.state = s
  }, args.designState)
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
const designShot = await dp.screenshot({ clip: { x: box.x, y: box.y, width: box.w, height: box.h } })
/* 稿侧弹层参照物：有就记下盒子，用于判断「稿有弹窗 / 实现无弹窗」这类结构差 */
const designNode = await dp.evaluate(() => {
  const dlg = document.querySelector('[role="dialog"], [data-cm-dialog], .p-dialog, .p-drawer')
  if (dlg === null) return null
  const r = dlg.getBoundingClientRect()
  return {
    cls: typeof dlg.className === 'string' ? dlg.className.slice(0, 70) : '',
    w: Math.round(r.width),
    h: Math.round(r.height),
    x: Math.round(r.left),
    y: Math.round(r.top),
  }
})

/* ---- 夹具：同宽同高视口，重放点击链，按采样点各读状态 + 各截一帧 ---- */
const ip = await browser.newPage({
  viewport: { width: args.implWidth, height: args.implHeight },
  deviceScaleFactor: 1,
})
await ip.goto(pathToFileURL(implPath).href)
await ip.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
for (const label of args.clicks) {
  await ip.locator('button', { hasText: label }).first().click({ timeout: 4000 }).catch(() => {})
  await ip.waitForTimeout(args.clickDelay)
}

const probe = () =>
  ip.evaluate(() => {
    const q = (s) => document.querySelector(s)
    const info = (el) => {
      if (el === null) return null
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return {
        cls: typeof el.className === 'string' ? el.className.slice(0, 90) : '',
        rect: `${Math.round(r.width)}×${Math.round(r.height)}@${Math.round(r.left)},${Math.round(r.top)}`,
        opacity: cs.opacity,
        transform: cs.transform === 'none' ? 'none' : cs.transform.slice(0, 48),
        animation: cs.animationName,
        display: cs.display,
        visibility: cs.visibility,
      }
    }
    const masks = [...document.querySelectorAll('[class*="dialogMask"], [class*="dialogVeil"], [class*="backdrop"]')].filter(
      (e) => e.getBoundingClientRect().width > 0,
    )
    return {
      dialog: info(q('[data-cm-dialog]')),
      drawer: info(q('[class*="drawer"], [class*="Drawer"]')),
      roleDialog: info(q('[role="dialog"]')),
      masks: masks.map(info),
      /* 口径提示：实现侧通常没有稿的容器类（如 .ev-body），裁剪实际按 min(w,h) 取 */
      hasDesignClipClass: (() => {
        try {
          return q('.ev-body') !== null
        } catch {
          return false
        }
      })(),
      text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 90),
    }
  })

const samples = []
const t0 = Date.now()
for (const target of args.frames) {
  const wait = target - (Date.now() - t0)
  if (wait > 0) await ip.waitForTimeout(wait)
  const at = Date.now() - t0
  const state = await probe()
  const shot = await ip.screenshot({ clip: { x: 0, y: args.offsetTop, width: box.w, height: box.h } })
  const r = await diffPng(designShot, shot)
  samples.push({ at, ...state, diffPct: Number(r.pct.toFixed(2)) })
}

/* ---- 判定：stable 只取帧间一致，不替代人对「该不该用这一帧」的判断 ---- */
const diffs = samples.map((s) => s.diffPct)
const stable = Math.max(...diffs) - Math.min(...diffs) < 0.01
const first = samples[0]
const verdict =
  first.dialog === null && first.roleDialog === null && first.masks.length === 0
    ? samples.every((s) => s.dialog === null)
      ? '非弹窗屏（全程无节点）'
      : '旧帧未挂载 ⇒ 旧数作废，取稳定帧'
    : Number(first.dialog?.opacity ?? first.roleDialog?.opacity ?? 1) < 1
      ? '280ms 半透明 ⇒ 需看稳定帧'
      : stable
        ? '已核（280ms 已挂载，四帧同值）'
        : '帧间不稳定 ⇒ 需看稳定帧'

const result = {
  screen: args.screen,
  clip: args.clip,
  designState: args.designState ?? 'baked',
  box: `${box.w}×${box.h}`,
  designNode,
  frames: args.frames,
  stable,
  verdict,
  samples,
}
console.log(`${args.screen} · ${args.clip} → **${verdict}**`)
for (const s of samples) {
  const d = s.dialog
  console.log(
    `  ${String(s.at).padStart(4)}ms  dlg=${d === null ? 'null' : d.rect}  op=${d === null ? '-' : d.opacity}  diff=${s.diffPct}%`,
  )
}
if (args.json !== null) {
  mkdirSync(dirname(resolve(args.json)), { recursive: true })
  writeFileSync(resolve(args.json), JSON.stringify(result, null, 2) + '\n')
}
await browser.close()
