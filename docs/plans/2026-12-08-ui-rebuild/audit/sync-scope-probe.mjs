#!/usr/bin/env node
/**
 * sync-scope-probe.mjs —— 「这条差异能不能只改同步页」的判定器。
 *
 * 为什么存在：
 *   设计稿每个空间有自己的类命名前缀（`.sy-*` / `.lb-*` / `.hp-*`），
 *   实现只有一套共享原语（`.badge` / `.viewBody` / `.mono`）。
 *   于是施工单上的「同步页改这一条」往往落在 10 个模块共用的类上，
 *   照单直改 = 把已经过门的首页/产物库一起改坏。
 *   本脚本把每条「改」的实现选择器拆成 class token，再统计该 token 在 tsx 里的使用面：
 *     - 只出现在 src/client/sync/**  → 可安全按同步页施工
 *     - 出现在别处                    → 属于全站原语，必须走 DESIGN.md 决策或加作用域类
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/sync-scope-probe.mjs [--prefix f11-sync-] [--json out.json]
 *
 * 只读：不写 CSS、不启浏览器。
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const OUT = join(HERE, 'out')

function parseArgs(argv) {
  const out = { prefix: 'f11-sync-', json: null }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--prefix') out.prefix = next()
    else if (a === '--json') out.json = resolve(next())
    else if (a === '--help' || a === '-h') { console.log(readFileSync(import.meta.filename, 'utf8').split('*/')[0]); process.exit(0) }
    else throw new Error(`unknown arg: ${a}`)
  }
  return out
}
const args = parseArgs(process.argv.slice(2))

/* ---------- 1. 从 style-diff 产物里抽 class token ---------- */
/** `[class*="badge"][0]` → badge；`.viewBody` → viewBody；`input[type="checkbox"]` → input[type]。 */
function tokensOf(selector) {
  const found = new Set()
  for (const m of selector.matchAll(/class\*=["']([A-Za-z0-9_-]+)["']/g)) found.add(m[1])
  for (const m of selector.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)) found.add(m[1])
  if (/^input\[/.test(selector)) found.add(selector.slice(0, selector.indexOf(']') + 1))
  return [...found]
}

const files = readdirSync(OUT).filter((f) => f.startsWith(args.prefix) && f.endsWith('.json')).sort()
if (files.length === 0) throw new Error(`no ${args.prefix}*.json in ${OUT}`)

const tokens = new Map()
let totalChanged = 0
for (const f of files) {
  const j = JSON.parse(readFileSync(join(OUT, f), 'utf8'))
  for (const r of j.results ?? []) {
    if (r.action !== '改') continue
    totalChanged += 1
    for (const t of tokensOf(r.implSelector ?? '')) {
      if (!tokens.has(t)) tokens.set(t, { token: t, changed: 0, screens: new Set(), decls: new Set() })
      const e = tokens.get(t)
      e.changed += 1
      e.screens.add(j.screen)
      e.decls.add(`${r.property}|${r.design}|${r.impl}`)
    }
  }
}

/* ---------- 2. 该 token 在 tsx 里的使用面 ---------- */
function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else if (/\.tsx?$/.test(e.name)) acc.push(p)
  }
  return acc
}
const SOURCES = walk(join(REPO, 'src/client')).map((p) => ({ path: p, rel: relative(REPO, p).replaceAll('\\', '/'), text: readFileSync(p, 'utf8') }))

const rows = [...tokens.values()].map((e) => {
  const re = new RegExp(`(?:css|styles)\\.${e.token}\\b|\\.${e.token}\\b`)
  const hit = SOURCES.filter((s) => re.test(s.text)).map((s) => s.rel)
  const syncOnly = hit.length > 0 && hit.every((p) => p.includes('/sync/'))
  return {
    token: e.token,
    changed: e.changed,
    screens: e.screens.size,
    decls: e.decls.size,
    files: hit.length,
    syncOnly,
    users: hit.slice(0, 6),
  }
}).sort((a, b) => b.changed - a.changed)

const safe = rows.filter((r) => r.syncOnly)
const shared = rows.filter((r) => !r.syncOnly)
const result = {
  generatedAt: new Date().toISOString(),
  prefix: args.prefix,
  screens: files.length,
  totalChanged,
  safeChanged: safe.reduce((a, r) => a + r.changed, 0),
  sharedChanged: shared.reduce((a, r) => a + r.changed, 0),
  safe,
  shared,
}
if (args.json) writeFileSync(args.json, `${JSON.stringify(result, null, 2)}\n`, 'utf8')

const pad = (s, n) => String(s).padEnd(n)
console.log(`[scope] ${files.length} 屏 / ${totalChanged} 条「改」`)
console.log(`[scope] 可安全施工（仅 sync 用）：${safe.length} 个 token / ${result.safeChanged} 条`)
console.log(`[scope] 全站原语（需裁决）：${shared.length} 个 token / ${result.sharedChanged} 条`)
console.log('')
console.log(`${pad('改变', 5)} ${pad('token', 24)} ${pad('屏', 4)} ${pad('声明', 5)} ${pad('tsx', 5)} 判定`)
for (const r of rows.slice(0, 30)) {
  console.log(`${pad(r.changed, 5)} ${pad(r.token, 24)} ${pad(r.screens, 4)} ${pad(r.decls, 5)} ${pad(r.files, 5)} ${r.syncOnly ? 'SAFE(仅 sync)' : `SHARED → ${r.users.join(' ')}`}`)
}
