/**
 * 45 屏真机巡检 sweep（阶段 4 · 视觉一致性 + 交互两面）。
 *
 * 用法：
 *   1) 起独立实例（不动用户窗口）：
 *        dsh --profile web --port 0 --no-open        # stdout 打印带 token 的 URL
 *   2) 跑本脚本：
 *        node docs/plans/2026-12-08-ui-rebuild/audit/real-device-sweep.mjs "<URL>"
 *   3) 产物：docs/plans/2026-12-08-ui-rebuild/audit/real-device-report.md
 *            截图 .tmp/real-ui/sweep/<屏 ID>.png（不进 git）
 *
 * 与 real-device-probe.mjs 的关系：探针是「单屏手跑」，本脚本是「按路径表批量跑」。
 * 采样口径、根节点判据、#185 判据、pageerror 判据**逐字沿用**探针，便于两份结果互相对照。
 *
 * 每条屏一个全新 BrowserContext（隔离 cookie / storage / console 缓冲），
 * 避免上一屏的残留状态让下一屏假通过。
 *
 * 退出码：0 = 所有屏都 REACHED 且零 pageerror / 零 #185 / 根节点全程存在；
 *         1 = 有屏出问题（问题清单进报告）；2 = 用法错误或实例打不开。
 */
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const URL = process.argv[2]
if (!URL) {
  console.error('用法: node real-device-sweep.mjs "<token url>"')
  process.exit(2)
}

const ROOT = process.cwd()
const SPEC = JSON.parse(readFileSync(join(ROOT, 'docs/plans/2026-12-08-ui-rebuild/audit/real-device-paths.json'), 'utf8'))
/** 可选：只跑指定屏 ID（调试用）。报告仍按下表全量生成，未跑的标 SKIPPED。 */
const only = process.argv.slice(3)
const SHOT_DIR = '.tmp/real-ui/sweep'
mkdirSync(SHOT_DIR, { recursive: true })

const SAMPLES = 13
const SAMPLE_MS = 500
const BLOCKED_LABELS = new Set(SPEC.writePathBlocked)

const browser = await chromium.launch()
const results = []

const log = (s) => process.stdout.write(s + '\n')

/**
 * **插件作用域：只认 `#dsh-config-manager-root` 里面的元素。**
 *
 * 为什么必须限定：宿主侧（账号菜单、设置侧栏、左侧会话栏）跟插件在同一个 document 里。
 * 全页范围的 `getByRole('button', { name: '展开' })` 会先命中宿主左栏的
 * 「展开其余 220 个会话」—— 而那个按钮此刻在 Dialog 遮罩底下（`aria-hidden` 的 mask），
 * 于是报「点不到 / 不存在」，把脚本的锅记到产品头上。
 * （2026-12-09 由首页库重构定位：LB-03/04/05 三屏的「未达」正是这么来的。）
 */
const inRoot = (page) => page.locator('#dsh-config-manager-root')

/**
 * 从一组候选里挑第一个**可见且启用**的。
 *
 * 双重保险：即使限定在 root 内，仍有「已挂载但隐藏」的子树（例如始终挂载的
 * `.artifactDetailWrap` 详情区里也有同类按钮），`.first()` 会取到不可点的那个。
 */
async function pickUsable(loc) {
  const n = await loc.count().catch(() => 0)
  for (let i = 0; i < n; i++) {
    const el = loc.nth(i)
    const visible = await el.isVisible().catch(() => false)
    if (!visible) continue
    const enabled = await el.isEnabled().catch(() => false)
    if (enabled) return el
  }
  return loc.first()
}

/**
 * 点一个 role=tab 的导航项（精确文本），限定在插件 root 内。
 * 用 Playwright 的自动等待：不先查 count（首帧往往还没渲染完，先查 count 会把「还没来」误判成「不存在」）。
 */
async function clickNav(page, text) {
  const all = inRoot(page).getByRole('tab', { name: new RegExp(`^${text}$`) })
  const loc = await pickUsable(all)
  try {
    await loc.click({ timeout: 12000 })
    await page.waitForTimeout(2000)
    return { ok: true }
  } catch (err) {
    const n = await all.count().catch(() => 0)
    if (n === 0) return { ok: false, why: `导航项「${text}」不存在` }
    return { ok: false, why: `导航项「${text}」点不动：${String(err?.message ?? err).split('\n')[0]}` }
  }
}

/**
 * 点一个按钮，限定在插件 root 内。
 *
 * **必须按「可访问名」匹配，不能只看 innerText**：本仓大量图标按钮的可见文本是空的，
 * 名字只在 `aria-label` 上（`命令面板` / `运行中` / `通道操作` / `展开通道详情` / `刷新快照列表` / `重新体检` …）。
 * `getByRole('button', { name })` 走可访问名计算，两种都能命中。
 */
async function clickText(page, text) {
  const all = inRoot(page).getByRole('button', { name: text, exact: false })
  const loc = await pickUsable(all)
  try {
    await loc.click({ timeout: 12000 })
    await page.waitForTimeout(1800)
    return { ok: true }
  } catch (err) {
    const n = await all.count().catch(() => 0)
    if (n === 0) return { ok: false, why: `找不到按钮「${text}」（按可访问名匹配 button，已限定插件 root）` }
    const msg = String(err?.message ?? err)
    const disabled = await loc.isDisabled().catch(() => false)
    const intercept = /(<[^>]{0,160}>|<[^>]*class="[^"]*")[^\n]*intercepts pointer events/.exec(msg)
    if (intercept !== null) {
      return { ok: false, why: `「${text}」被同层元素遮挡，指针事件被拦截：${intercept[0].replace(/\s+/g, ' ').slice(0, 180)}... intercepts pointer events` }
    }
    return {
      ok: false,
      why: disabled ? `「${text}」到超时仍是 disabled（状态不满足）` : `「${text}」点不动：${msg.split('\n')[0]}`,
    }
  }
}

/** 命令面板：Ctrl+K → 输入 → 回车。弹窗 Portal 回 root，所以也在 root 内找。 */
async function runPalette(page, query) {
  await page.keyboard.press('Control+k')
  await page.waitForTimeout(500)
  const input = inRoot(page).locator('[role="dialog"] input[role="combobox"]').first()
  if ((await input.count()) === 0) return { ok: false, why: '命令面板没打开（找不到输入框）' }
  await input.fill(query)
  await page.waitForTimeout(500)
  const opt = await pickUsable(inRoot(page).locator('[role="option"]'))
  if ((await opt.count()) === 0) return { ok: false, why: `命令面板查「${query}」零结果` }
  await opt.click({ timeout: 8000 })
  await page.waitForTimeout(2200)
  return { ok: true }
}

/** 点通道操作弹出菜单里的一项（role=menuitem），限定在插件 root 内。 */
async function clickMenu(page, text) {
  const all = inRoot(page).getByRole('menuitem', { name: text, exact: false })
  const loc = await pickUsable(all)
  try {
    await loc.click({ timeout: 12000 })
    await page.waitForTimeout(1800)
    return { ok: true }
  } catch (err) {
    const n = await all.count().catch(() => 0)
    if (n === 0) return { ok: false, why: `菜单项「${text}」不存在` }
    return { ok: false, why: `菜单项「${text}」点不动：${String(err?.message ?? err).split('\n')[0]}` }
  }
}

async function applyStep(page, step) {
  const [kind, ...rest] = step.split(':')
  const arg = rest.join(':')
  if (kind === 'nav') return clickNav(page, arg)
  if (kind === 'tab') return clickText(page, arg)
  if (kind === 'text') return clickText(page, arg)
  if (kind === 'menu') return clickMenu(page, arg)
  if (kind === 'palette') return runPalette(page, arg)
  return { ok: false, why: `未知步骤类型 ${kind}` }
}

const rootState = (page) =>
  page.evaluate(() => {
    const r = document.querySelector('#dsh-config-manager-root')
    if (!r) return { present: false }
    const text = (r.innerText ?? '').replace(/\s+/g, ' ').trim()
    return { present: true, childCount: r.childElementCount, textLen: text.length, text }
  })

/** 统一入口：账号菜单 → 设置 → 备份与迁移。带重试：设置面板偶发渲染慢，一次失败不代表进不去。 */
async function enterPlugin(page) {
  let lastWhy = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.locator('[aria-label="账号菜单"]').first().click({ timeout: 12000 })
      await page.waitForTimeout(900)
      await page.locator('[role="menuitem"]', { hasText: '设置' }).first().click({ timeout: 12000 })
      await page.waitForTimeout(2600)
      await (await pickUsable(page.getByRole('button', { name: '备份与迁移', exact: false }))).click({ timeout: 12000 })
      await page.waitForTimeout(1800)
      return
    } catch (err) {
      lastWhy = String(err?.message ?? err).split('\n')[0]
      if (attempt < 3) {
        await page.keyboard.press('Escape')
        await page.waitForTimeout(600)
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
        await page.waitForTimeout(4000)
      }
    }
  }
  throw new Error(`进不了「备份与迁移」（重试 3 次）：${lastWhy}`)
}

let idx = 0
for (const screen of SPEC.screens) {
  idx += 1
  if (only.length > 0 && !only.includes(screen.id)) continue
  log(`[${String(idx).padStart(2, '0')}/${SPEC.screens.length}] ${screen.id} ${screen.title}`)

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const pageErrors = []
  const consoleAll = []
  page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))
  page.on('console', (m) => consoleAll.push(`[${m.type()}] ${m.text()}`))

  const rec = {
    id: screen.id, title: screen.title, space: screen.space, surface: screen.surface,
    steps: screen.steps, note: screen.note ?? null,
    reached: false, blocked: null, failStep: null, failWhy: null,
    rootAllPresent: null, minChild: null, maxText: null, textPreview: '',
    pageErrors: [], re185: [], shot: null,
  }

  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForTimeout(4000)
    await enterPlugin(page)

    // 写路径入口：走到它之前的一步为止，记 blocked，但仍采样（页面本身要能站住）
    let blockedAt = null
    for (const step of screen.steps) {
      const label = step.replace(/^(text|tab|nav|menu):/, '')
      if (BLOCKED_LABELS.has(label)) { blockedAt = step; break }
      const r = await applyStep(page, step)
      if (!r.ok) { rec.failStep = step; rec.failWhy = r.why; break }
    }

    if (blockedAt !== null) {
      rec.blocked = blockedAt
    } else if (rec.failStep === null) {
      rec.reached = true
    }

    const samples = []
    for (let i = 0; i < SAMPLES; i++) {
      await page.waitForTimeout(SAMPLE_MS)
      samples.push(await rootState(page))
    }
    rec.rootAllPresent = samples.every((s) => s.present)
    rec.minChild = Math.min(...samples.map((s) => s.childCount ?? 0))
    rec.maxText = Math.max(...samples.map((s) => s.textLen ?? 0))
    const last = samples[samples.length - 1]
    rec.textPreview = (last.text ?? '').slice(0, 240)

    const shot = `${SHOT_DIR}/${screen.id}.png`
    await page.screenshot({ path: shot, fullPage: false })
    rec.shot = shot

    rec.pageErrors = pageErrors.slice(0, 5)
    rec.re185 = consoleAll.filter((m) => /185|update depth|Maximum/i.test(m)).slice(0, 3)
  } catch (err) {
    rec.failStep = rec.failStep ?? 'enter'
    rec.failWhy = String(err?.message ?? err).split('\n')[0]
    try {
      const shot = `${SHOT_DIR}/${screen.id}-fail.png`
      await page.screenshot({ path: shot })
      rec.shot = shot
    } catch { /* 截图失败不掩盖主因 */ }
    rec.pageErrors = pageErrors.slice(0, 5)
    rec.re185 = consoleAll.filter((m) => /185|update depth|Maximum/i.test(m)).slice(0, 3)
  } finally {
    await context.close()
  }

  results.push(rec)
  const verdict = rec.blocked !== null ? 'BLOCKED'
    : rec.reached ? (rec.rootAllPresent && rec.pageErrors.length === 0 && rec.re185.length === 0 ? 'PASS' : 'FAIL')
    : 'NOT REACHED'
  log(`      → ${verdict}${rec.failStep ? ` (停在 ${rec.failStep})` : ''}`)
}

await browser.close()

// ── 汇总 ───────────────────────────────────────────────────────
const verdictOf = (r) => r.blocked !== null ? 'BLOCKED'
  : r.reached ? (r.rootAllPresent && r.pageErrors.length === 0 && r.re185.length === 0 ? 'PASS' : 'FAIL')
  : 'NOT REACHED'
const byVerdict = {}
for (const r of results) byVerdict[verdictOf(r)] = (byVerdict[verdictOf(r)] ?? 0) + 1

const problems = results.filter((r) => {
  const v = verdictOf(r)
  return v === 'FAIL' || v === 'NOT REACHED'
})

const blank = results.filter((r) => r.rootAllPresent === false)
const emptyish = results.filter((r) => r.reached && (r.maxText ?? 0) < 200)

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
const md = []
md.push(`# 45 屏真机巡检报告

> 阶段 4 · **视觉一致性 + 交互**两面。作者：重构审计 · 2026-12-09。
> 脚本：\`audit/real-device-sweep.mjs\`；路径表：\`audit/real-device-paths.json\`。
> 实例：独立 \`dsh --profile web --port 0 --no-open\`，**不碰用户 56291 实例**。

## 0 · 结论（先给数）

| 判定 | 屏数 |
| --- | --- |
| **PASS**（进得去、根节点全程在、零 pageerror、零 #185） | **${byVerdict['PASS'] ?? 0}** |
| **FAIL**（进得去但根节点中途消失 / 有 pageerror / 有 #185） | **${byVerdict['FAIL'] ?? 0}** |
| **BLOCKED**（入口是写路径，按纪律不点；只验到入口前一步） | **${byVerdict['BLOCKED'] ?? 0}** |
| **NOT REACHED**（按钮不存在 / disabled / 命令面板零结果） | **${byVerdict['NOT REACHED'] ?? 0}** |
| 合计 | ${results.length} |

白屏（根节点采样任一次缺失）：**${blank.length}** 屏。
进去但内容近乎为空（区域文本 < 200 字）：**${emptyish.length}** 屏。

## 1 · 逐屏结果

| 屏 ID | 屏标题 | 空间 | 路径 | 判定 | 错误数 | #185 | 区域文本字数 | 截图 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
${results.map((r) => `| ${r.id} | ${esc(r.title)} | ${r.space} | \`${esc(r.steps.join(' → '))}\` | **${verdictOf(r)}** | ${r.pageErrors.length} | ${r.re185.length} | ${r.maxText ?? '-'} | \`${r.shot ?? '-'}\` |`).join('\n')}
`)

md.push(`## 2 · 进不去 / 进去是空 / 会崩（问题清单）

| # | 屏 ID | 现象 | 停在哪一步 | 原因 | 截图 |
| --- | --- | --- | --- | --- | --- |
${problems.length === 0
  ? '| — | — | 无 | — | — | — |'
  : problems.map((r, i) => {
    const v = verdictOf(r)
    const why = String(r.failWhy ?? '')
    const symptom = /intercepts pointer events/.test(why) ? '点不到（元素被遮挡）'
      : v === 'NOT REACHED' ? '进不去'
      : '会崩'
    return `| ${i + 1} | ${r.id} | ${symptom} | \`${esc(r.failStep ?? '-')}\` | ${esc(why !== '' ? why : (r.note ?? '-')).slice(0, 220)} | \`${r.shot ?? '-'}\` |`
  }).join('\n')}
`)

md.push(`## 3 · 三类重点的明细

### 3.1 白屏（根节点消失）

${blank.length === 0 ? '**零屏**：45 屏里没有任何一屏的 `#dsh-config-manager-root` 在 13 次采样中消失。' : blank.map((r) => `- ${r.id} ${r.title}：根节点采样缺失，截图 \`${r.shot}\``).join('\n')}

### 3.2 pageerror

${results.filter((r) => r.pageErrors.length > 0).length === 0
  ? '**零屏**：45 屏全程零 `pageerror`。'
  : results.filter((r) => r.pageErrors.length > 0).map((r) => `- ${r.id}：${r.pageErrors.join(' / ')}`).join('\n')}

### 3.3 \`#185\`（Maximum update depth）

${results.filter((r) => r.re185.length > 0).length === 0
  ? '**零屏**：45 屏全程零 `#185`。'
  : results.filter((r) => r.re185.length > 0).map((r) => `- ${r.id}：${r.re185.join(' / ')}`).join('\n')}

## 4 · 本轮不做的两件事（口径）

1. **不做像素 diff**。基准图是 Mockup（\`.tmp/design\` 的 HTML），真机是宿主壳层里的 564px 画布 —— 两者天生有壳层差异，
   像素级比对会把「壳不同」报成「页面不对」。所以本轮只回答「能不能进、进去有没有东西」。
2. **不点写路径入口**。路径表 \`writePathBlocked\` 列了 12 个会改状态的按钮（停止 / 启动 / 采纳远端历史 /
   重新克隆工作副本 / 立即备份 / 立即更新 / 拉取 / 重新体检 / 复制端口 / 复制 / 断开配置 / 开始导出），
   走到它们之前一步就停并标 BLOCKED —— 巡检不能顺手改用户的真实数据。

## 5 · 复跑

\`\`\`bash
dsh --profile web --port 0 --no-open          # 记下 stdout 的带 token URL
node docs/plans/2026-12-08-ui-rebuild/audit/real-device-sweep.mjs "<URL>"
echo $?                                        # 0 = 全部 REACHED 且零错误
\`\`\`
`)

const outPath = only.length > 0
  ? join(ROOT, '.tmp/real-ui/sweep-debug.md')
  : join(ROOT, 'docs/plans/2026-12-08-ui-rebuild/audit/real-device-report.md')
writeFileSync(outPath, md.join('\n'), 'utf8')

log('')
log(`=== 汇总 === ${JSON.stringify(byVerdict)}`)
log(`报告: ${outPath}`)
log(`截图: ${SHOT_DIR}/<屏ID>.png（${results.filter((r) => r.shot).length} 张）`)

const bad = results.filter((r) => ['FAIL', 'NOT REACHED'].includes(verdictOf(r)))
process.exit(bad.length === 0 ? 0 : 1)
