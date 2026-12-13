/**
 * 截 Mockup 基准图集。跑法：
 *
 *   node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs
 *   node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs --only sync-main
 *   node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs --dry     # 只列清单不截
 *
 * 口径（与 shot-spec.mjs 一致）：
 *   - 视口 1280×800 打开（外壳画幅），截 `[data-slot="main"]` 元素 → 610×688 槽位图
 *   - 状态切换靠 `document.documentElement.dataset.state`，CSS 用
 *     `[data-state="X"] [data-slot="main"] [data-for~="X"]` 分流（已实测 4 个空间有效）
 *   - 无 `dsh-states` 的屏是单状态，截一张
 *   - 动画禁用 + 字体就绪 + 两帧稳定后才截
 *
 * 输出：
 *   baseline-shots/<空间>/<屏>-<状态>.png   图（不进 git）
 *   baseline-shots/manifest.json            清单（进 git，可复核张数/尺寸/大小）
 */
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { VIEWPORT, SLOT, SLOT_SIZE, OUT_DIR, SETTLE_MS } from './shot-spec.mjs'

const ROOT = process.cwd()
const DESIGN = join(ROOT, '.tmp/design')
const args = process.argv.slice(2)
const DRY = args.includes('--dry')
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null

// ── 1 · 枚举屏与状态 ────────────────────────────────────────────
/** @typedef {{ space: string, file: string, path: string, states: string[], declared: boolean }} Screen */

/** @returns {Screen[]} */
function enumerate() {
  /** @type {Screen[]} */
  const out = []
  const spaces = readdirSync(DESIGN, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort()

  for (const space of spaces) {
    const dir = join(DESIGN, space)
    const htmls = readdirSync(dir)
      .filter((f) => f.endsWith('.html') && !f.startsWith('_'))
      .sort()
    for (const file of htmls) {
      if (ONLY !== null && !file.includes(ONLY)) continue
      const html = readFileSync(join(dir, file), 'utf8')
      const meta = /<meta\s+name="dsh-states"\s+content="([^"]*)"/.exec(html)
      const states = meta
        ? meta[1].split(',').map((s) => s.trim().split(':')[0]).filter(Boolean)
        : []
      out.push({
        space,
        file,
        path: join(dir, file),
        states: states.length > 0 ? states : ['(single)'],
        declared: states.length > 0,
      })
    }
  }
  return out
}

const screens = enumerate()
const totalShots = screens.reduce((n, s) => n + s.states.length, 0)
console.log(`枚举：${screens.length} 屏 / ${totalShots} 张截图目标`)
const undeclared = screens.filter((s) => !s.declared)
console.log(`其中 ${undeclared.length} 屏无 dsh-states（按单状态截）：${undeclared.map((s) => s.file).join(', ') || '无'}`)

if (DRY) {
  for (const s of screens) console.log(`  ${s.space}/${s.file}  →  ${s.states.join(' | ')}`)
  process.exit(0)
}

// ── 2 · 截图 ───────────────────────────────────────────────────
const outRoot = join(ROOT, OUT_DIR)
mkdirSync(outRoot, { recursive: true })

/** 禁动画 + 禁过渡：同一屏两次截图必须逐像素一致，否则 diff 基线没有意义。 */
const FREEZE = `
*, *::before, *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
}
`

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
const page = await context.newPage()

/** @type {any[]} */
const manifest = []
let done = 0
let failed = 0
const t0 = Date.now()

for (const screen of screens) {
  const spaceDir = join(outRoot, screen.space)
  mkdirSync(spaceDir, { recursive: true })

  for (const state of screen.states) {
    const single = state === '(single)'
    const name = single
      ? `${screen.file.replace(/\.html$/, '')}.png`
      : `${screen.file.replace(/\.html$/, '')}--${state}.png`
    const dest = join(spaceDir, name)

    try {
      await page.goto(pathToFileURL(screen.path).href, { waitUntil: 'load' })
      await page.addStyleTag({ content: FREEZE })
      if (!single) {
        await page.evaluate((s) => { document.documentElement.dataset.state = s }, state)
      } else {
        await page.evaluate(() => { delete document.documentElement.dataset.state })
      }
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(SETTLE_MS)

      const slot = page.locator(SLOT).first()
      await slot.waitFor({ state: 'visible', timeout: 5000 })
      const box = await slot.boundingBox()
      if (box === null) throw new Error('槽位无边界框')

      // 空屏保护：有状态声明但槽位内无可见元素 = 该状态没画（今晚 attention 空屏那类）
      const visibleChildren = await slot.evaluate((el) =>
        [...el.querySelectorAll('*')].filter((n) => {
          const r = n.getBoundingClientRect()
          const cs = getComputedStyle(n)
          return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'
        }).length,
      )

      await slot.screenshot({ path: dest, animations: 'disabled' })

      const bytes = statSync(dest).size
      manifest.push({
        space: screen.space,
        screen: screen.file,
        state: single ? null : state,
        file: `${OUT_DIR}/${screen.space}/${name}`,
        slot: { w: Math.round(box.width), h: Math.round(box.height) },
        bytes,
        visibleNodes: visibleChildren,
        declared: screen.declared,
      })
      done++
      const flag = visibleChildren === 0 ? '  ⚠ 空屏' : ''
      process.stdout.write(`\r[${done}/${totalShots}] ${screen.space}/${name} ${Math.round(box.width)}×${Math.round(box.height)} ${bytes}B${flag}\n`)
    } catch (err) {
      failed++
      manifest.push({
        space: screen.space,
        screen: screen.file,
        state: single ? null : state,
        file: null,
        error: String(err instanceof Error ? err.message : err),
      })
      console.error(`✗ ${screen.space}/${name}: ${err instanceof Error ? err.message : err}`)
    }
  }
}

await browser.close()

// ── 3 · 清单 ───────────────────────────────────────────────────
const ok = manifest.filter((m) => m.file !== null)
const totalBytes = ok.reduce((n, m) => n + m.bytes, 0)
const empty = ok.filter((m) => m.visibleNodes === 0)
const sizes = [...new Set(ok.map((m) => `${m.slot.w}×${m.slot.h}`))]

const summary = {
  generatedAt: new Date().toISOString(),
  spec: {
    viewport: VIEWPORT,
    slot: SLOT,
    expectedSlot: SLOT_SIZE,
    settleMs: SETTLE_MS,
  },
  totals: {
    screens: screens.length,
    shots: ok.length,
    failed,
    emptyShots: empty.length,
    totalBytes,
    totalMB: Number((totalBytes / 1024 / 1024).toFixed(2)),
    seconds: Number(((Date.now() - t0) / 1000).toFixed(1)),
  },
  slotSizesSeen: sizes,
  undeclaredScreens: undeclared.map((s) => `${s.space}/${s.file}`),
  emptyShots: empty.map((m) => `${m.space}/${m.file}${m.state ? `?${m.state}` : ''}`),
  shots: manifest,
}

writeFileSync(join(outRoot, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')

console.log('\n=== 汇总 ===')
console.log(`  截图      ${ok.length} 张 / 失败 ${failed}`)
console.log(`  总大小    ${summary.totals.totalMB} MB`)
console.log(`  耗时      ${summary.totals.seconds} s`)
console.log(`  槽位尺寸  ${sizes.join(' / ')}（预期 ${SLOT_SIZE.width}×${SLOT_SIZE.height}）`)
console.log(`  空屏      ${empty.length} 张${empty.length ? '：' + summary.emptyShots.join(', ') : ''}`)
console.log(`  清单      ${OUT_DIR}/manifest.json`)
if (failed > 0) process.exitCode = 1
