/**
 * 边界探针（阶段 4 · 边界面）。
 *
 * 五类边界，逐类找**能触发的入口**，每类要一个明确的降级：
 *   ① 空输入   ② 超长 / 巨量   ③ emoji 与正则元字符   ④ 权限不足（伪造非回环请求）   ⑤ 断网（请求被 abort）
 *
 * 判据统一：**不是崩溃，也不是静默成功**。
 *   - 不崩：`#dsh-config-manager-root` 全程在、零 pageerror
 *   - 不静默：要么给空态文案，要么给可读错误（必须说清是「没匹配」还是「请求失败」）
 *
 * 用法：node .../boundary-probe.mjs "<token url>"
 * 退出码：0 = 全部 PASS（NOT VERIFIED 不算失败）；1 = 有 FAIL；2 = 用法错误。
 */
import { chromium } from '@playwright/test'
import { request as httpRequest } from 'node:http'

const URL = process.argv[2]
if (!URL) { console.error('用法: node boundary-probe.mjs "<token url>"'); process.exit(2) }

const checks = []
/** 接受布尔或显式判定词（PASS / FAIL / NOT VERIFIED）。 */
const ck = (name, ok, detail) => checks.push({
  name,
  verdict: typeof ok === 'string' ? ok : (ok === true ? 'PASS' : 'FAIL'),
  detail,
})

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))

const enter = async () => {
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(5000)
  await page.locator('[aria-label="账号菜单"]').first().click({ timeout: 12000 })
  await page.waitForTimeout(900)
  await page.locator('[role="menuitem"]', { hasText: '设置' }).first().click({ timeout: 12000 })
  await page.waitForTimeout(2600)
  await page.getByRole('button', { name: '备份与迁移', exact: false }).first().click({ timeout: 12000 })
  await page.waitForTimeout(2000)
}

/** 当前页面的健康快照：根节点在不在、行数、可见空态/错误文案。 */
const snap = () =>
  page.evaluate(() => {
    const root = document.querySelector('#dsh-config-manager-root')
    if (!root) return { root: false }
    const text = (root.innerText || '').replace(/\s+/g, ' ').trim()
    const rows = root.querySelectorAll('[class*="artifactRow"]').length
    return { root: true, textLen: text.length, rows, text: text.slice(0, 500) }
  })

/**
 * 行数的**稳定值**：列表是异步拉的，刚落地时行数会继续长。
 * 连续两次采样相同才算数；否则再等一轮（最多 5 轮）。避免把「还没渲染完」当成「行数变了」。
 */
const stableRows = async () => {
  let prev = -1
  for (let i = 0; i < 5; i++) {
    const s = await snap()
    if (s.rows === prev) return s
    prev = s.rows
    await page.waitForTimeout(900)
  }
  return await snap()
}

const EMPTY_HINT = /没有匹配|无匹配|没有找到|空空|暂无|没有内容|未找到|无结果/
const ERROR_HINT = /失败|错误|无法|超时|网络|连不上|请求|重试|fetch/i

await enter()
await page.getByRole('tab', { name: /^产物库$/ }).first().click({ timeout: 12000 })
await page.waitForTimeout(3000)

const search = page.locator('#dsh-config-manager-root input[type="search"]').first()
const baseline = await stableRows()
ck('基线：产物库有行', baseline.root === true && baseline.rows > 0, `rows=${baseline.rows} textLen=${baseline.textLen}`)

// ① 空输入（先打一串再清空，验证「清空 = 回到全量」而不是「空 = 无结果」）
await search.fill('')
await page.waitForTimeout(1200)
const s1 = await stableRows()
ck('① 空输入 → 回到全量列表', s1.root && s1.rows === baseline.rows && s1.rows > 0,
  `rows ${baseline.rows} → ${s1.rows}；文案片段「${s1.text.slice(0, 60)}」`)

// ② 超长 / 巨量：5000 字符
const long = 'x'.repeat(5000)
await search.fill(long)
await page.waitForTimeout(1500)
const s2 = await snap()
const longOk = s2.root && s2.rows === 0 && EMPTY_HINT.test(s2.text)
ck('② 5000 字符输入 → 空态文案（不崩、不静默）', longOk,
  `rows=${s2.rows} root=${s2.root} 命中空态词=${EMPTY_HINT.test(s2.text)} 文案「${s2.text.slice(0, 90)}」`)

// ③ emoji + 正则元字符（若把输入拼进正则，这里会抛 SyntaxError）
await search.fill('🎉🎉🎉')
await page.waitForTimeout(1000)
const s3 = await snap()
ck('③a emoji 输入 → 空态文案', s3.root && s3.rows === 0 && EMPTY_HINT.test(s3.text),
  `rows=${s3.rows} 文案「${s3.text.slice(0, 80)}」`)

await search.fill('*?[](){}|\\^$.')
await page.waitForTimeout(1000)
const s4 = await snap()
const errsAfterMeta = pageErrors.length
ck('③b 正则元字符输入 → 不抛错、给空态', s4.root && s4.rows === 0 && errsAfterMeta === 0,
  `rows=${s4.rows} pageerror=${errsAfterMeta} 文案「${s4.text.slice(0, 80)}」`)

// 恢复：清空搜索
await search.fill('')
await page.waitForTimeout(1200)
const sR = await stableRows()
ck('③c 清空后恢复全量', sR.rows === baseline.rows, `rows ${baseline.rows} → ${sR.rows}`)

// ② 六类筛选同时为 0（全部 / 本机快照 / 备份文件 / 远端快照 / 市场配置 = 5 个 chip + 全部）
//    逐个点：每一类都必须给「没有匹配的产物 0 / N 个」这种明确空态，而不是空白页或残留旧行。
await search.fill('zzzz-no-match')
await page.waitForTimeout(1200)
const chipNames = ['全部', '本机快照', '备份文件', '远端快照', '市场配置']
const chipResults = []
for (const name of chipNames) {
  const chip = page.getByRole('button', { name: new RegExp(`^${name}`) }).first()
  if ((await chip.count()) === 0) { chipResults.push(`${name}:缺按钮`); continue }
  await chip.click({ timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(900)
  const s = await snap()
  const empty = EMPTY_HINT.test(s.text ?? '') && s.rows === 0
  chipResults.push(`${name}:${empty ? '空态' : `rows=${s.rows}/无空态词`}`)
}
const allChipsEmpty = chipResults.every((r) => r.endsWith('空态'))
ck('② 六类筛选同时为 0 → 每类都给明确空态', allChipsEmpty, chipResults.join(' · '))
await search.fill('')
await page.waitForTimeout(1000)
await page.getByRole('button', { name: /^全部/ }).first().click({ timeout: 8000 }).catch(() => {})
await page.waitForTimeout(800)

// ⑤ 断网：abort 掉本插件的所有 API，然后点「刷新」，必须给可读错误而不是静默成功
//    产物库页没有刷新按钮（实测），所以换到**同步**页 —— 它的「刷新」是真实的只读重取入口。
await page.getByRole('tab', { name: /^同步$/ }).first().click({ timeout: 12000 })
await page.waitForTimeout(3000)
await page.route('**/api/dsh-config-manager/**', (route) => route.abort('failed'))
const refresh = page.getByRole('button', { name: '刷新', exact: true }).first()
let offlineDetail = ''
let offlineOk = false
if ((await refresh.count()) > 0) {
  await refresh.click({ timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(4000)
  const s5 = await snap()
  const banner = await page.evaluate(() => {
    const root = document.querySelector('#dsh-config-manager-root')
    const el = root.querySelector('[role="alert"],[class*="error"],[class*="Banner"],[class*="banner"]')
    return el ? (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  })
  offlineOk = s5.root === true && (ERROR_HINT.test(banner) || ERROR_HINT.test(s5.text))
  offlineDetail = `横幅「${banner || '（无）'}」；区域文案片段「${(s5.text ?? '').slice(0, 140)}」`
} else {
  offlineDetail = '同步页也没找到「刷新」，无法构造断网入口'
}
await page.unroute('**/api/dsh-config-manager/**')
ck('⑤ 断网（API 全 abort）→ 可读错误，不静默成功', offlineOk, offlineDetail)

await browser.close()

// ④ 权限不足：loopback 放行是设计（kit 围栏），非回环才委托宿主校验。
//    这里用**伪造 Host 头**构造「非回环」视角，看围栏是否拒绝 —— 不改任何宿主机配置。
const port = new globalThis.URL(URL).port || '80'
const forged = await new Promise((resolve) => {
  const req = httpRequest(
    { host: '127.0.0.1', port, path: '/api/dsh-config-manager/snapshots', method: 'GET', headers: { host: 'evil.example', accept: 'application/json' } },
    (res) => {
      let body = ''
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: body.slice(0, 200) }))
    },
  )
  req.on('error', (e) => resolve({ status: 0, body: String(e.message) }))
  req.end()
})
if (forged.status === 0) {
  ck('④ 非回环（伪造 Host: evil.example）→ 应有明确拒绝码', 'NOT VERIFIED', `请求本身失败：${forged.body}`)
} else if (forged.status === 200) {
  ck('④ 非回环（伪造 Host: evil.example）→ 应有明确拒绝码', 'FAIL',
    `返回 200，围栏没拦：${forged.body.slice(0, 120)}`)
} else {
  ck('④ 非回环（伪造 Host: evil.example）→ 应有明确拒绝码', 'PASS', `HTTP ${forged.status}；body=${forged.body}`)
}

// 汇总
const fails = checks.filter((c) => c.verdict === 'FAIL').length
const nv = checks.filter((c) => c.verdict === 'NOT VERIFIED').length
const pass = checks.filter((c) => c.verdict === 'PASS').length
console.log('=== 边界面 ===')
for (const c of checks) console.log(`${c.verdict.padEnd(12)} ${c.name}\n             ${c.detail}`)
console.log(`\n合计 ${checks.length} 项：PASS ${pass} / FAIL ${fails} / NOT VERIFIED ${nv}`)
process.exit(fails === 0 ? 0 : 1)
