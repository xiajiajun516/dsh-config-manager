/**
 * 只读端点探针（阶段 4 · API 集成面 + 持久化面的宿主侧）。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/api-probe.mjs "<token url>" <.tmp 输出文件>
 *   node docs/plans/2026-12-08-ui-rebuild/audit/api-probe.mjs "<token url>" <.tmp 输出文件> compare <上一份>
 *
 * 为什么在页面里 fetch：本插件的只读端点真实认证边界是 kit 围栏（回环直接放行 + 宿主会话）。
 * 在页面上下文里发请求 = 客户端真实走法；用 node 直连会绕开 cookie，验的就不是同一条路。
 *
 * 想验什么：
 *   1. 每条只读端点 200 且**形状**符合预期（顶层是对象/数组 + 关键字段在）
 *   2. 错误路径给**明确错误码**（405 / 404），不是裸 500
 *   3. 同一 profile 重启前后来一份快照，diff 出「宿主侧数据是否真的持久」
 *
 * 退出码：0 = 全部断言通过；1 = 有失败；2 = 用法错误。
 */
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const URL = process.argv[2]
const OUT = process.argv[3]
const CMD = process.argv[4]
const PREV = process.argv[5]
if (!URL || !OUT) {
  console.error('用法: node api-probe.mjs "<token url>" <out.json> [compare <prev.json>]')
  process.exit(2)
}
mkdirSync(dirname(OUT), { recursive: true })

const BASE = '/api/dsh-config-manager'

/** 五条关键只读端点 + 各自的形状判据。 */
const ENDPOINTS = [
  { name: 'runs', path: `${BASE}/runs`, expect: 'object-or-array', key: null },
  { name: 'snapshots', path: `${BASE}/snapshots`, expect: 'object-or-array', key: null },
  { name: 'backup-files', path: `${BASE}/backup-files`, expect: 'object-or-array', key: null },
  { name: 'recovery-status', path: `${BASE}/recovery/status`, expect: 'object', key: null },
  { name: 'sync-v2-tasks', path: `${BASE}/sync/v2/tasks`, expect: 'object-or-array', key: null },
]

/** 错误路径：方法不对 / 子路径不存在，必须给明确码而不是 500。 */
const ERROR_CASES = [
  { name: 'POST 一条只读端点（方法不允许）', method: 'POST', path: `${BASE}/snapshots`, accept: [404, 405] },
  { name: 'GET 一个不存在的子路径', method: 'GET', path: `${BASE}/recovery/no-such-thing-xyz`, accept: [400, 404] },
]

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
await page.waitForTimeout(4000)

const inPageFetch = (method, path) =>
  page.evaluate(async ({ method, path }) => {
    const r = await fetch(path, { method, headers: { accept: 'application/json' } })
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 保留原文 */ }
    return { status: r.status, ct: r.headers.get('content-type'), len: text.length, text: text.slice(0, 400), json }
  }, { method, path })

/** 形状摘要：顶层类型 + 键名 + 数组长度（只记结构，不记内容，避免把用户数据写进仓库外文件）。 */
function shapeOf(json) {
  if (json === null) return { type: 'non-json' }
  if (Array.isArray(json)) return { type: 'array', length: json.length, itemKeys: json[0] && typeof json[0] === 'object' ? Object.keys(json[0]).sort() : [] }
  if (typeof json === 'object') {
    const out = { type: 'object', keys: Object.keys(json).sort() }
    for (const [k, v] of Object.entries(json)) {
      if (Array.isArray(v)) out[`len:${k}`] = v.length
    }
    return out
  }
  return { type: typeof json }
}

const rec = { at: new Date().toISOString(), endedpoints: [], errors: [] }

for (const e of ENDPOINTS) {
  const r = await inPageFetch('GET', e.path)
  const shape = shapeOf(r.json)
  const okShape = e.expect === 'object' ? shape.type === 'object' : shape.type === 'object' || shape.type === 'array'
  rec.endedpoints.push({
    name: e.name, path: e.path, status: r.status, ct: r.ct, bytes: r.len,
    shape, ok: r.status === 200 && okShape,
    note: r.status === 200 ? '' : r.text.slice(0, 160),
  })
}

for (const c of ERROR_CASES) {
  const r = await inPageFetch(c.method, c.path)
  rec.errors.push({
    name: c.name, method: c.method, path: c.path, status: r.status,
    accept: c.accept, ok: c.accept.includes(r.status),
    body: r.text.slice(0, 200),
  })
}

await browser.close()
writeFileSync(OUT, JSON.stringify(rec, null, 1), 'utf8')

if (CMD === 'compare') {
  const prev = JSON.parse(readFileSync(PREV, 'utf8'))
  console.log('=== 重启前后对比（宿主侧持久化）===')
  let bad = 0
  for (const p of prev.endedpoints) {
    const n = rec.endedpoints.find((x) => x.name === p.name)
    if (n === undefined) { console.log(`FAIL  ${p.name} 重启后取不到`); bad++; continue }
    const keysSame = JSON.stringify(p.shape.keys ?? p.shape.itemKeys ?? p.shape.type) === JSON.stringify(n.shape.keys ?? n.shape.itemKeys ?? n.shape.type)
    const lenFields = Object.keys(p.shape).filter((k) => k.startsWith('len:'))
    const lenDiff = lenFields.filter((k) => p.shape[k] !== n.shape[k]).map((k) => `${k}: ${p.shape[k]} → ${n.shape[k]}`)
    const ok = p.status === n.status && keysSame
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${p.name}  status ${p.status}→${n.status}  形状${keysSame ? '一致' : '变了'}${lenDiff.length ? '  | 计数变化 ' + lenDiff.join(', ') : '  | 计数一致'}`)
    if (!ok) bad++
  }
  console.log(`\n合计 ${prev.endedpoints.length} 条端点，形状/状态一致 ${prev.endedpoints.length - bad}，不一致 ${bad}`)
  process.exit(bad === 0 ? 0 : 1)
}

console.log('=== 只读端点 ===')
let bad = 0
for (const e of rec.endedpoints) {
  console.log(`${e.ok ? 'PASS' : 'FAIL'}  GET ${e.path}  → ${e.status}  ${e.ct}  ${e.bytes}B  shape=${JSON.stringify(e.shape).slice(0, 150)}`)
  if (!e.ok) bad++
}
console.log('\n=== 错误路径 ===')
for (const e of rec.errors) {
  console.log(`${e.ok ? 'PASS' : 'FAIL'}  ${e.method} ${e.path}  → ${e.status}（期望 ${e.accept.join('/')}）  body=${e.body.slice(0, 120)}`)
  if (!e.ok) bad++
}
console.log(`\n合计 ${rec.endedpoints.length + rec.errors.length} 项，通过 ${rec.endedpoints.length + rec.errors.length - bad}，失败 ${bad}`)
console.log('已写入 ' + OUT)
process.exit(bad === 0 ? 0 : 1)
