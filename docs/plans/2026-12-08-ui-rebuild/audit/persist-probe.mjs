/**
 * 持久化探针（阶段 4 · 持久化面）。
 *
 * ## 两个生命周期，必须分开判，混判就会得出错结论
 *
 * `runStore` 的持久化载体是 **sessionStorage**（键 `dsh.cfgMgr.state.v1`）。
 * sessionStorage 是 **per-tab** 存储：关掉 tab / 换一个浏览器上下文，它天然就是空的。
 * 所以：
 *
 * | 想验的 | 正确判据 | 本脚本模式 |
 * | --- | --- | --- |
 * | runStore 状态会不会丢 | **同 tab 刷新**（这是它唯一的生命周期） | `inline` |
 * | 新会话会不会残留敏感值 / 会不会伪造出一个「上一会话」 | **新浏览器上下文** | `newsession` |
 * | 宿主侧数据（快照 / 备份文件 / 恢复 / 任务）真持久 | **杀掉实例再起一个**（同 profile、同端口） | 见 `api-probe.mjs` 的 `compare` |
 *
 * 拿「重启浏览器」去验 sessionStorage 是没有意义的：那不是它承诺过的性质，
 * 失败也证明不了白名单坏了。
 *
 * ## 用法
 *
 *   node .../persist-probe.mjs inline "<token url>"
 *   node .../persist-probe.mjs newsession "<token url>"
 *
 * 退出码：0 = 全部断言通过；1 = 有断言失败（逐条打印）；2 = 用法错误。
 */
import { chromium } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

const MODE = process.argv[2]
const URL = process.argv[3]
if (!['inline', 'newsession'].includes(MODE) || !URL) {
  console.error('用法: node persist-probe.mjs <inline|newsession> "<token url>"')
  process.exit(2)
}

const STATE_KEY = 'dsh.cfgMgr.state.v1'
const OUT = '.tmp/real-ui'
mkdirSync(OUT, { recursive: true })

/** 敏感**叶子**键闸门（webdav / git 是通道 id，不是秘密）。 */
const DENY = /^(password|passwd|token|accessToken|refreshToken|secret|clientSecret|credential|credentials|apiKey|api_key|bearer|pat|privateKey)$/i
/** 名字带 secret 但语义是布尔开关的 —— 不是秘密。 */
const NOT_SECRET = /(includeSecrets|secretsStatus|hasSecret|secretConfigured|passwordConfigured)$/i

const checks = []
const ck = (name, ok, detail) => checks.push({ name, ok, detail })

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))

const enter = async () => {
  await page.locator('[aria-label="账号菜单"]').first().click({ timeout: 12000 })
  await page.waitForTimeout(900)
  await page.locator('[role="menuitem"]', { hasText: '设置' }).first().click({ timeout: 12000 })
  await page.waitForTimeout(2600)
  await page.getByRole('button', { name: '备份与迁移', exact: false }).first().click({ timeout: 12000 })
  await page.waitForTimeout(2000)
}
const boot = async () => {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(5000)
  await enter()
}
const readState = () => page.evaluate((k) => sessionStorage.getItem(k), STATE_KEY)

/** 摊平 payload，只收叶子；返回 [路径, 值, 叶子键名]。 */
const leavesOf = (obj) => {
  const out = []
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return
    for (const [k, v] of Object.entries(node)) {
      if (v !== null && typeof v === 'object') { walk(v, `${path}${k}.`); continue }
      out.push([`${path}${k}`, v, k])
    }
  }
  walk(obj, '')
  return out
}

const setSomeState = async () => {
  await page.getByRole('tab', { name: /^产物库$/ }).first().click({ timeout: 12000 })
  await page.waitForTimeout(3000)

  // 展开一行**必须先做**：紧接着要把搜索框填成不匹配任何行的串，那之后列表是空的，没有可展开的行。
  // 选「可见且启用」的那一个 —— root 内还有始终挂载但隐藏的同类按钮。
  const expanders = page.locator('#dsh-config-manager-root').getByRole('button', { name: /^展开 / })
  const n = await expanders.count()
  let expanded = false
  for (let i = 0; i < n; i++) {
    const el = expanders.nth(i)
    if (!(await el.isVisible().catch(() => false))) continue
    if (!(await el.isEnabled().catch(() => false))) continue
    await el.click({ timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(1200)
    expanded = (await el.getAttribute('aria-expanded')) === 'true'
    break
  }
  await page.waitForTimeout(800)

  const search = page.locator('#dsh-config-manager-root input[type="search"]').first()
  const hasSearch = (await search.count()) > 0
  if (hasSearch) { await search.fill('persist-probe-xyz'); await page.waitForTimeout(1200) }
  await page.getByRole('button', { name: '本机快照', exact: false }).first().click({ timeout: 12000 })
  await page.waitForTimeout(1200)
  const sortBtn = page.getByRole('button', { name: /切换排序/ }).first()
  const hasSort = (await sortBtn.count()) > 0
  if (hasSort) { await sortBtn.click({ timeout: 8000 }); await page.waitForTimeout(1200) }

  await page.getByRole('tab', { name: /^环境$/ }).first().click({ timeout: 12000 })
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: '维护与诊断', exact: false }).first().click({ timeout: 12000 })
  await page.waitForTimeout(2500)
  await page.waitForTimeout(2000) // 落盘有 1s 去抖
  return { hasSearch, hasSort, expanded }
}

await boot()

if (MODE === 'newsession') {
  // 全新上下文 = 全新 tab 会话。断言：默认值 + 零敏感残留。
  const raw = await readState()
  ck('新会话里确有 store 写入（不是永久空）', raw !== null, raw === null ? '读不到（可能尚未写入）' : `${raw.length} 字节`)
  if (raw !== null) {
    const st = JSON.parse(raw)
    ck('新会话回退默认 page=home', st.panel === 'home', `panel=${st.panel}`)
    ck('新会话 library 全默认', st.library?.sourceFilter === null && st.library?.query === '' && st.library?.sort === 'time',
      JSON.stringify(st.library))
    ck('新会话 profiles.subView=list', st.profiles?.subView === 'list', `subView=${st.profiles?.subView}`)
    ck('新会话 recovery.running=false', st.recovery?.running === false, `running=${st.recovery?.running}`)
    const leaks = leavesOf(st).filter(([, v, leaf]) => DENY.test(leaf) && !NOT_SECRET.test(leaf) && v !== null && v !== '' && v !== false)
    ck('新会话零敏感叶子', leaks.length === 0, leaks.length ? leaks.map(([k]) => k).join(',') : `扫描 ${leavesOf(st).length} 个叶子，无命中`)
  }
  ck('零 pageerror', pageErrors.length === 0, pageErrors.slice(0, 3).join(' / ') || '无')
} else {
  const meta = await setSomeState()
  const rawBefore = await readState()
  if (rawBefore === null) { console.log('FAIL: 设置完状态后 sessionStorage 仍为空'); await browser.close(); process.exit(1) }
  writeFileSync(`${OUT}/persist-before.json`, rawBefore, 'utf8')
  const before = JSON.parse(rawBefore)
  console.log('=== 设置后的状态 ===')
  console.log(`panel=${before.panel} subView=${before.profiles?.subView} library=${JSON.stringify(before.library)}`)
  console.log(`hasSearchInput=${meta.hasSearch} hasSortButton=${meta.hasSort}`)

  // 真正的判据：**同 tab 刷新**
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(5000)
  await enter()
  const rawAfter = await readState()
  const after = rawAfter === null ? null : JSON.parse(rawAfter)
  writeFileSync(`${OUT}/persist-after.json`, rawAfter ?? 'null', 'utf8')

  ck('刷新后 store 仍在', after !== null, rawAfter === null ? '读不到' : `${rawAfter.length} 字节`)
  if (after !== null) {
    ck('refresh 后 panel 保持', after.panel === before.panel, `${before.panel} → ${after.panel}`)
    ck('refresh 后 profiles.subView 保持', after.profiles?.subView === before.profiles?.subView,
      `${before.profiles?.subView} → ${after.profiles?.subView}`)
    ck('refresh 后 library.sourceFilter 保持', after.library?.sourceFilter === before.library?.sourceFilter,
      `${before.library?.sourceFilter} → ${after.library?.sourceFilter}`)
    ck('refresh 后 library.query 保持', after.library?.query === before.library?.query,
      `${JSON.stringify(before.library?.query)} → ${JSON.stringify(after.library?.query)}`)
    ck('refresh 后 library.sort 保持', after.library?.sort === before.library?.sort,
      `${before.library?.sort} → ${after.library?.sort}`)
    ck('展开行成功（W131 修好后才可能为 true）', meta.expanded === true, `aria-expanded=${meta.expanded}`)
    ck('expandedKey 落成具体值（不是 null）',
      typeof before.library?.expandedKey === 'string' && before.library.expandedKey !== '',
      `before=${JSON.stringify(before.library?.expandedKey)}`)
    ck('refresh 后 expandedKey 保持', after.library?.expandedKey === before.library?.expandedKey,
      `${JSON.stringify(before.library?.expandedKey)} → ${JSON.stringify(after.library?.expandedKey)}`)
    ck('recovery.running 恒 false', after.recovery?.running === false, `running=${after.recovery?.running}`)
    ck('recovery 不含 write（内存瞬态不落盘）', !('write' in (after.recovery ?? {})),
      Object.keys(after.recovery ?? {}).join(','))

    // 落地到 DOM：界面真的按持久化值还原，而不是只写了 JSON
    await page.getByRole('tab', { name: /^产物库$/ }).first().click({ timeout: 12000 })
    await page.waitForTimeout(3000)
    const dom = await page.evaluate(() => {
      const root = document.querySelector('#dsh-config-manager-root')
      const q = root.querySelector('input[type="search"]')
      // 选中态的真实信号是 `data-active=""`（空串属性）；aria-pressed 全仓没用在这里
      const chips = [...root.querySelectorAll('button[data-active]')].map((b) => (b.innerText || '').trim())
      // 展开态的真实信号是 `[data-expanded]`（行头）；顺带量行高，55 = 收起、>100 = 已展开
      const row = root.querySelector('[data-expanded]')
      return { query: q ? q.value : null, chips, expandedRow: row !== null, rowHeight: row ? Math.round(row.getBoundingClientRect().height) : 0 }
    })
    ck('刷新后搜索框还原（DOM）', dom.query === (before.library?.query ?? ''),
      `${JSON.stringify(before.library?.query)} → ${JSON.stringify(dom.query)}`)
    ck('刷新后来源筛选 chip 高亮（DOM）', dom.chips.some((t) => t.includes('本机快照')), JSON.stringify(dom.chips.slice(0, 6)))

    // 展开态要先把筛选放开：上一步故意填了不匹配的搜索串、又切到了「本机快照」来源，
    // 而被展开的那一行是 backup-file —— 两重筛选都把它挡着。放开后还看不见才是「没还原」。
    await page.locator('#dsh-config-manager-root input[type="search"]').first().fill('')
    await page.waitForTimeout(1200)
    await page.getByRole('button', { name: /^全部/ }).first().click({ timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(1800)
    const domExpanded = await page.evaluate(() => {
      const root = document.querySelector('#dsh-config-manager-root')
      const row = root.querySelector('[data-expanded]') ?? root.querySelector('[aria-expanded="true"]')
      return {
        found: row !== null,
        height: row ? Math.round(row.closest('[class*="artifactRow"]')?.getBoundingClientRect().height ?? 0) : 0,
      }
    })
    ck('刷新后展开行仍展开（DOM，清掉搜索后看）', domExpanded.found === true && domExpanded.height > 100,
      `[data-expanded] 存在=${domExpanded.found} 行高=${domExpanded.height}px`)
  }

  const leaks = after === null ? [] : leavesOf(after).filter(([, v, leaf]) => DENY.test(leaf) && !NOT_SECRET.test(leaf) && v !== null && v !== '' && v !== false)
  ck('刷新后零敏感叶子', leaks.length === 0, leaks.length ? leaks.map(([k]) => k).join(',') : `扫描 ${after === null ? 0 : leavesOf(after).length} 个叶子，无命中`)
  ck('零 pageerror', pageErrors.length === 0, pageErrors.slice(0, 3).join(' / ') || '无')
}

await browser.close()

console.log(`\n=== ${MODE} 段 ===`)
let bad = 0
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  —— ${c.detail}`)
  if (!c.ok) bad++
}
console.log(`\n合计 ${checks.length} 项，通过 ${checks.length - bad}，失败 ${bad}`)
process.exit(bad === 0 ? 0 : 1)
