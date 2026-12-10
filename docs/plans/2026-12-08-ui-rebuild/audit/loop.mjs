#!/usr/bin/env node
/**
 * 还原内循环：一个命令跑完「重建夹具 → 13 屏 style-diff → 合成一份去重施工单」。
 *
 * 为什么存在：`compare_design` 是终检，一轮要截图拼图（≈30 s），只回「哪块红了」。
 * 改的过程中要的是「哪条 CSS 声明、稿值多少、实现值多少、命中几个元素」——
 * 那是 `style-diff.mjs` 的产出（无截图、可批量）。本脚本把两步串起来，并把多屏结果
 * **去重合并**：同一组件在多屏重复出现只算一条，避免同一处改 8 遍。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/loop.mjs                 # 默认 space=sync-page，全屏
 *   node docs/plans/2026-12-08-ui-rebuild/audit/loop.mjs --space home-page
 *   node docs/plans/2026-12-08-ui-rebuild/audit/loop.mjs --no-build      # 跳过打包（只跑 diff）
 *   node docs/plans/2026-12-08-ui-rebuild/audit/loop.mjs --top 30        # 打印前 N 条明细
 *
 * 产出（都在 audit/out/）：
 *   loop-<space>.md / .json          —— 合并施工单（本脚本生成）
 *   loop-<space>-<screen>.md/.json   —— 逐屏原始清单（style-diff 生成）
 *
 * 边界：只读设计稿与源码；唯一写入是 `harness.js`（夹具产物，已 gitignore）与 out/ 下的清单。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS = join(HERE, 'harness')
const OUT = join(HERE, 'out')

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i === -1 ? fallback : process.argv[i + 1]
}

const space = arg('--space', 'sync-page')
const top = Number(arg('--top', '15'))
const skipBuild = process.argv.includes('--no-build')

/* ---------- 可比的屏：设计目录里有 html、且 harness 里有同名夹具页 ---------- */
const designDir = join(REPO, '.tmp/design', space)
if (!existsSync(designDir)) {
  console.error(`设计目录不存在：${designDir}`)
  process.exit(1)
}
const screens = readdirSync(designDir)
  .filter((f) => f.endsWith('.html') && !f.startsWith('_'))
  .map((f) => f.slice(0, -'.html'.length))
  .filter((s) => existsSync(join(HARNESS, `${s}.html`)))

if (screens.length === 0) {
  console.error(`没有可比的屏：${space}（设计目录有 html，但 harness/ 里没有同名夹具页）`)
  process.exit(1)
}

const run = (file, args) => {
  const started = Date.now()
  const out = execFileSync(process.execPath, [file, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  })
  return { out, ms: Date.now() - started }
}

/* ---------- 1) 重建夹具 ---------- */
let buildMs = 0
if (!skipBuild) {
  const build = run(join(HARNESS, 'build.mjs'), [])
  buildMs = build.ms
}

/* ---------- 2) 多屏 style-diff（一次启动一个 Chromium） ---------- */
const prefix = join(OUT, `loop-${space}`)
const diff = run(join(HERE, 'style-diff.mjs'), [
  '--space', space,
  '--screens', screens.join(','),
  '--md', `${prefix}.md`,
  '--json', `${prefix}.json`,
])

/* ---------- 3) 合并去重 ---------- */
const perScreen = []
for (const screen of screens) {
  const file = `${prefix}-${screen}.json`
  if (!existsSync(file)) continue
  perScreen.push(JSON.parse(readFileSync(file, 'utf8')))
}

/** 一屏的待改行：优先 `results`（逐元素结论），空则退回 `folded`（已折叠） */
const rowsOf = (json) => (Array.isArray(json.results) && json.results.length > 0 ? json.results : (json.folded ?? []))

/** 去重键 = 组件 + 属性 + 稿值 + 实现值：同一条声明在 8 屏出现只算一条 */
const unique = new Map()
for (const json of perScreen) {
  for (const row of rowsOf(json)) {
    const key = [row.id, row.property, row.design, row.impl].join('|')
    const hit = unique.get(key)
    if (hit === undefined) unique.set(key, { ...row, screens: [json.screen] })
    else hit.screens.push(json.screen)
  }
}

const byComponent = new Map()
for (const row of unique.values()) {
  const hit = byComponent.get(row.id)
  if (hit === undefined) byComponent.set(row.id, { id: row.id, label: row.label ?? row.id, n: 1, screens: new Set(row.screens) })
  else { hit.n += 1; for (const s of row.screens) hit.screens.add(s) }
}
const components = [...byComponent.values()].sort((a, b) => b.n - a.n)

const sum = (pick) => perScreen.reduce((n, j) => n + pick(j), 0)
const totalChanged = sum((j) => j.counts?.changed ?? 0)

/* ---------- 4) 写合并清单 ---------- */
const md = []
md.push(`# 合并施工单 · ${space}`, '')
md.push(`- 屏数：${perScreen.length} / ${screens.length}（有夹具页的屏）`)
md.push(`- 未去重「改」行：**${totalChanged}** · 去重后唯一声明：**${unique.size}**`)
md.push(`- 夹具重建：${(buildMs / 1000).toFixed(1)}s · style-diff：${(diff.ms / 1000).toFixed(1)}s`, '')
md.push('## 逐屏', '', '| 屏 | 改 | 折叠 | 缺 | 多 | 文案 |', '| --- | --- | --- | --- | --- | --- |')
for (const j of perScreen) {
  const c = j.counts ?? {}
  md.push(`| \`${j.screen}\` | ${c.changed ?? 0} | ${c.folded ?? 0} | ${c.missing ?? 0} | ${c.extra ?? 0} | ${c.text ?? 0} |`)
}
md.push('', '## 按组件（唯一声明数）', '', '| 组件 | 条数 | 涉及屏数 |', '| --- | --- | --- |')
for (const c of components) md.push(`| ${c.label} | ${c.n} | ${c.screens.size} |`)
md.push('', '## 唯一待改声明', '', '| 组件 | 属性 | 稿 | 实现 | 涉及屏 | 示例选择器 |', '| --- | --- | --- | --- | --- | --- |')
for (const row of unique.values()) {
  md.push(`| ${row.label ?? row.id} | ${row.property} | ${row.design} | ${row.impl} | ${row.screens.length} | \`${row.selector ?? ''}\` |`)
}
writeFileSync(`${prefix}.md`, md.join('\n'), 'utf8')

/* ---------- 5) 打印 ---------- */
console.log(`\n夹具 ${(buildMs / 1000).toFixed(1)}s · style-diff ${(diff.ms / 1000).toFixed(1)}s · ${perScreen.length} 屏 · ${space}`)
console.log(`未去重「改」行 ${totalChanged} → 去重后 ${unique.size} 条\n`)
console.log('逐屏：' + perScreen.map((j) => `${j.screen}=${j.counts?.changed ?? 0}`).join('  '))
console.log('\n按组件（先改行数最多的，多屏同时受益）：')
for (const c of components.slice(0, 12)) console.log(`  ${String(c.n).padStart(3)}  ${c.label}  （${c.screens.size} 屏）`)

if (top > 0) {
  console.log(`\n前 ${top} 条：`)
  for (const row of [...unique.values()].slice(0, top)) {
    console.log(`  ${row.label ?? row.id} · ${row.property}：稿 ${row.design} → 实现 ${row.impl}  \`${row.selector ?? ''}\``)
  }
}

console.log(`\n合并清单：${prefix}.md`)
console.log('终检用 compare_design：screen=设计文件名，url=harness/<screen>.html')
