#!/usr/bin/env node
/**
 * 把 style-diff 的「待改声明」折叠成**规则施工单**。
 *
 * 为什么需要：`style-diff` 按 `组件 + 属性` 报，一条 `border-radius` 会被拆成 4 个角、
 * `padding` 拆成 4 条边，同一组件又在多屏各报一次 —— 于是「142 条声明」看着吓人，
 * 实际要写的 CSS 规则少得多。本脚本按**一条 CSS 规则**重新折叠：
 *   1. 长写归并：border-*-radius → border-radius、padding-* → padding、margin-* → margin、
 *      border-*-width → border-width、border-*-color → border-color、row-gap+column-gap → gap
 *   2. 跨屏合并：同组件同一条规则只算一次（记命中屏数）
 *   3. 尺寸派生剔除：width / height 由父容器与内容决定，是布局结果不是可写规则
 *
 * 归类取 `style-map.json` 的 `group` 字段：pending / skeleton / missing-component / placeholder 独成一组，
 * 不进施工单；尺寸派生单独一组。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/env-rules.mjs
 *   node docs/plans/2026-12-08-ui-rebuild/audit/env-rules.mjs --dir out --prefix env-all-env- --md out/env-rules.md
 *
 * 只读：不改夹具、不改 CSS、不改映射表。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const HERE = import.meta.dirname
const argv = process.argv.slice(2)
const argOf = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback)

const DIR = resolve(HERE, argOf('--dir', 'out'))
const PREFIX = argOf('--prefix', 'env-all-env-')
const MD_OUT = argOf('--md', null)

/* ---------- 长写归并 ---------- */
const LONGHAND = [
  [/^border-(top-left|top-right|bottom-right|bottom-left)-radius$/, () => 'border-radius'],
  [/^border-(top|right|bottom|left)-(width|color|style)$/, (m) => `border-${m[2]}`],
  [/^(padding|margin)-(top|right|bottom|left)$/, (m) => m[1]],
  [/^row-gap$/, () => 'gap'],
  [/^column-gap$/, () => 'gap'],
]
function normalizeProp(prop) {
  for (const [re, to] of LONGHAND) {
    const m = re.exec(prop)
    if (m !== null) return to(m)
  }
  return prop
}
const SHORTHANDS = new Set(['border-radius', 'padding', 'margin', 'gap'])
function ruleShape(prop, values) {
  return SHORTHANDS.has(prop) ? `${prop}: ${values.join(' ')}` : `${prop}: ${values[0]}`
}

/* ---------- 归类 ---------- */
const map = JSON.parse(readFileSync(join(HERE, 'style-map.json'), 'utf8'))
const groupOfLabel = new Map()
for (const c of map.components) if (c.group !== undefined) groupOfLabel.set(c.label, c.group)

const BUCKET_LABEL = {
  real: '可施工',
  pending: '待定（等用户裁 seg / 子页）',
  skeleton: '公共骨架（改 1 处全空间受益）',
  'missing-component': '缺组件（需单独立项）',
  placeholder: '映射占位（两边语义不同，数字不可直接当待改）',
  derived: '尺寸派生（布局结果，不单独改）',
}
const DERIVED_PROPS = new Set(['width', 'height'])

/* ---------- 解析每屏报告 ---------- */
const reports = readdirSync(DIR).filter((f) => f.startsWith(PREFIX) && f.endsWith('.md')).sort()
if (reports.length === 0) {
  console.error(`no reports under ${DIR} matching ${PREFIX}*.md`)
  process.exit(1)
}

const rows = []
for (const file of reports) {
  const screen = file.slice(PREFIX.length, -3)
  let inTable = false
  for (const line of readFileSync(join(DIR, file), 'utf8').split('\n')) {
    if (line.startsWith('## ')) { inTable = line.includes('待改声明'); continue }
    if (line.startsWith('<details') || line.startsWith('</details>')) { inTable = false; continue }
    if (!inTable || !line.startsWith('| ')) continue
    const cells = line.slice(1, -1).split('|').map((c) => c.trim())
    if (cells.length < 6 || cells[0] === '组件' || cells[0].startsWith('---')) continue
    rows.push({ screen, label: cells[0], prop: cells[1], design: cells[2], impl: cells[3], hits: Number(cells[4]) || 0 })
  }
}

/* ---------- 折叠成规则 ---------- */
const rules = new Map()
for (const r of rows) {
  const prop = normalizeProp(r.prop)
  const key = `${r.label}\u0000${prop}`
  if (!rules.has(key)) {
    rules.set(key, { label: r.label, prop, designs: new Map(), impls: new Map(), screens: new Set(), rawProps: new Set(), hits: 0 })
  }
  const rule = rules.get(key)
  rule.designs.set(r.design, (rule.designs.get(r.design) ?? 0) + 1)
  rule.impls.set(r.impl, (rule.impls.get(r.impl) ?? 0) + 1)
  rule.screens.add(r.screen)
  rule.rawProps.add(r.prop)
  rule.hits += r.hits
}

const bucketOf = (rule) => (DERIVED_PROPS.has(rule.prop) ? 'derived' : (groupOfLabel.get(rule.label) ?? 'real'))
const buckets = new Map()
for (const key of Object.keys(BUCKET_LABEL)) buckets.set(key, [])
for (const rule of rules.values()) buckets.get(bucketOf(rule)).push(rule)
for (const list of buckets.values()) list.sort((a, b) => b.rawProps.size - a.rawProps.size)

const declTotal = [...rules.values()].reduce((s, r) => s + r.rawProps.size, 0)
const realRules = buckets.get('real')
const realDecls = realRules.reduce((s, r) => s + r.rawProps.size, 0)

/* ---------- 出表 ---------- */
const out = []
out.push('# 规则施工单 · environment-page')
out.push('')
out.push(`- 来源：\`${DIR.replace(/\\/g, '/').split('/audit/')[1] ?? DIR}\` 下 ${String(reports.length)} 份报告（${reports.map((f) => f.slice(PREFIX.length, -3)).join(' / ')}）`)
out.push('- 折叠口径：长写归并（4 个角 → `border-radius`、4 条边 → `padding`/`margin`、`row-gap`+`column-gap` → `gap`）+ 跨屏合并 + 尺寸派生剔除')
out.push(`- **${String(declTotal)} 条待改声明 → ${String(rules.size)} 条规则**`)
out.push(`- 其中可施工 **${String(realRules.length)} 条规则**，覆盖 **${String(realDecls)} 条声明**`)
out.push('')
for (const [key, list] of buckets.entries()) {
  if (list.length === 0) continue
  const decls = list.reduce((s, r) => s + r.rawProps.size, 0)
  const hits = list.reduce((s, r) => s + r.hits, 0)
  out.push(`## ${BUCKET_LABEL[key]} — ${String(list.length)} 条规则 / ${String(decls)} 条声明 / ${String(hits)} 处命中`)
  out.push('')
  if (key !== 'real') out.push('> 不进施工单，列出仅为让数字对得上。')
  else out.push('> 施工单本体：改这条规则，消掉对应的声明数。')
  out.push('')
  out.push('| # | 组件 | 规则（稿 → 实现） | 声明 | 命中 | 屏 |')
  out.push('| --- | --- | --- | --- | --- | --- |')
  for (const [i, rule] of list.entries()) {
    out.push(`| ${String(i + 1)} | ${rule.label} | \`${ruleShape(rule.prop, [...rule.designs.keys()])}\` → \`${ruleShape(rule.prop, [...rule.impls.keys()])}\` | ${String(rule.rawProps.size)} | ${String(rule.hits)} | ${String(rule.screens.size)} |`)
  }
  out.push('')
}

const md = out.join('\n')
if (MD_OUT !== null) {
  mkdirSync(dirname(resolve(HERE, MD_OUT)), { recursive: true })
  writeFileSync(resolve(HERE, MD_OUT), md + '\n')
}
process.stdout.write(md + '\n')
