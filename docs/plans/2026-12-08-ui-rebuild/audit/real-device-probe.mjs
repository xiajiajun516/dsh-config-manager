/**
 * 真机探测脚本（独立 `web` 实例，不动用户窗口）。
 *
 * 用法：
 *   1) 起实例（stdout 会打印带 token 的 URL）：
 *        dsh --profile web --port 0 --no-open
 *   2) 跑本脚本：
 *        node docs/plans/2026-12-08-ui-rebuild/audit/real-device-probe.mjs "<URL>" "环境,维护与诊断"
 *
 * 第三个参数是点进去的分段项路径（逗号分隔），会先自动走
 * 「账号菜单 → 设置 → 备份与迁移」，再按你给的路径逐级点。
 *
 * 为什么要这个脚本：本插件的渲染面只在 DSH 宿主里。本机没有渲染路径时，
 * 唯一能真机验证的办法就是起独立 `web` 实例 + Playwright 驱动。
 * `browser_open` 工具锁 chromium-1248，本机只有 1234/1255，用不了 —— 所以走
 * `@playwright/test`（仓库 devDependency，v1255）自建 context。
 *
 * 输出：根节点采样（每 500ms × 13 次）、pageerror、console 里的 #185、
 *       该区域文本前 600 字、截图。退出码 0 = 根节点全程存在且无 #185。
 */
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const URL = process.argv[2]
const PATH = (process.argv[3] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
if (!URL) {
  console.error('用法: node real-device-probe.mjs "<token url>" "环境,维护与诊断"')
  process.exit(2)
}

const OUT = '.tmp/real-ui'
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
const page = await context.newPage()

const pageErrors = []
const consoleAll = []
page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))
page.on('console', (m) => consoleAll.push(`[${m.type()}] ${m.text()}`))

const rootState = () =>
  page.evaluate(() => {
    const r = document.querySelector('#dsh-config-manager-root')
    if (!r) return { present: false }
    return { present: true, childCount: r.childElementCount, textLen: (r.textContent || '').length }
  })

const clickText = async (text, settle = 2200) => {
  const loc = page.locator('button', { hasText: text }).first()
  if ((await loc.count()) === 0) throw new Error(`找不到按钮「${text}」`)
  await loc.click({ timeout: 10000 })
  await page.waitForTimeout(settle)
}

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(5000)

// 统一入口：账号菜单 → 设置 → 备份与迁移
await page.locator('[aria-label="账号菜单"]').first().click({ timeout: 8000 })
await page.waitForTimeout(800)
await page.locator('[role="menuitem"]', { hasText: '设置' }).first().click({ timeout: 8000 })
await page.waitForTimeout(2000)
await clickText('备份与迁移', 3000)

for (const seg of PATH) await clickText(seg, 2500)

const label = PATH.length ? PATH.join('>') : '首页'
console.log(`=== 路径 ${label} ===`)

const samples = []
for (let i = 0; i < 13; i++) {
  await page.waitForTimeout(500)
  samples.push({ t: (i + 1) * 500, ...(await rootState()) })
}
console.log('t(ms)  present  children  textLen')
for (const s of samples) {
  console.log(`${String(s.t).padStart(5)}  ${String(s.present).padStart(7)}  ${String(s.childCount ?? '-').padStart(8)}  ${String(s.textLen ?? '-').padStart(7)}`)
}

const text = await page.evaluate(() => {
  const r = document.querySelector('#dsh-config-manager-root')
  return (r?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)
})
console.log('\n=== 区域文本（前 600 字） ===')
console.log(text)

const shot = `${OUT}/${label.replace(/[^\w-]/g, '_')}.png`
await page.screenshot({ path: shot })
console.log('\n截图: ' + shot)

const hit = consoleAll.filter((m) => /185|update depth|Maximum/i.test(m))
console.log('\n=== #185 / update depth ===')
console.log(hit.length ? hit.join('\n') : '（无）')
console.log('\n=== pageerror ===')
console.log(pageErrors.length ? pageErrors.slice(0, 8).join('\n') : '（无）')

await browser.close()

const allPresent = samples.every((s) => s.present)
if (!allPresent || hit.length > 0 || pageErrors.length > 0) {
  console.log('\n结论: FAIL')
  process.exit(1)
}
console.log('\n结论: PASS（根节点全程存在，零 pageerror，零 #185）')
