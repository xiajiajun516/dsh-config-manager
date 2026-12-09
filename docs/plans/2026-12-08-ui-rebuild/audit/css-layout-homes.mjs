#!/usr/bin/env node
/**
 * css-layout-homes — 查「骨架/布局规则错位」（阶段 6 Step B 的每批前置检查）。
 *
 * 为什么需要（两次实测代价）：
 *   ① `.viewBody` 的 `display:flex` 长在 `export-import` 节 —— 拆开后产物库拿到 `display:block`，
 *      `compare_design` 差 **17.8%**，而 `style-diff` 报 **0 行**。
 *   ② `.statRow` 的 `display:flex / align-items / gap` 同样长在 `export-import` 节，base 只留了
 *      margin 归零 —— 切完 `RestorePlanView` 统计表变 `display:block`。
 *
 * 规律：**骨架/布局属性落在「第一个用到它的空间」而不是 base，单文件时靠层叠掩盖，拆开就暴露。**
 * 所以每切一个目录之前先跑这个：凡是「定义在空间 A、但被别的空间用」的布局规则，先搬 base。
 *
 * 判据：
 *   - 规则含布局属性（display / flex* / grid* / align-* / justify-* / place-* / gap / position / inset）
 *   - 取规则的**目标类**（选择器最后一个复合选择器里的类）
 *   - 目标类被哪些目录的 tsx 用（`import x from '*.module.css'` + `x.<类>`）
 *   - 定义在非 base 分片、但被 ≥2 个目录用（或用户目录与分片不同名）⇒ 报「错位」
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/css-layout-homes.mjs
 *   node docs/plans/2026-12-08-ui-rebuild/audit/css-layout-homes.mjs --json
 *   node docs/plans/2026-12-08-ui-rebuild/audit/css-layout-homes.mjs --fail   # 有错位即 exit 1
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const CSS_DIR = join(ROOT, 'src/client')
const FAIL = process.argv.includes('--fail')
const JSON_MODE = process.argv.includes('--json')

const LAYOUT_PROPS = /^(?:display|flex|flex-(?:direction|wrap|flow|grow|shrink|basis)|grid|grid-(?:template|auto|area|column|row)[\w-]*|align-(?:items|self|content)|justify-(?:items|self|content)|place-(?:items|content|self)|gap|row-gap|column-gap|position|inset|top|right|bottom|left|float|overflow[\w-]*|order)$/

/** 分片 → 它服务的目录（其余目录用到就算错位；base 不参与）。 */
const SHARD_SPACE = {
  'page-home': ['home'],
  'page-backups': ['library'],
  'page-library': ['library'],
  'page-export-import': ['export', 'import'],
  'page-foreign-import': ['import'],
  'page-sync': ['sync'],
  'mirror-chat': ['chat'],
  'widget-rollback': ['recovery'],
  'widget-consult': ['consult'],
  'widget-merge-market': ['market'],
  'widget-coverage': ['environment'],
  'legacy': ['about', 'history', 'task'],
}

function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 规则：选择器 + 声明块 + 行号（跳过 at-rule 列表本身，但深入其内部规则）。 */
function parseRules(css) {
  const out = []
  const stack = []
  let buf = ''
  let decl = ''
  let line = 1
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '\n') { line++; continue }
    if (ch === '{') {
      const sel = buf.trim().replace(/\s+/g, ' ')
      buf = ''
      if (sel.startsWith('@')) { stack.push({ at: true }); decl = ''; continue }
      stack.push({ at: false, selector: sel, line, start: i + 1, body: '' })
      continue
    }
    if (ch === '}') {
      const top = stack.pop()
      if (top && !top.at) {
        out.push({ selector: top.selector, line: top.line, body: css.slice(top.start, i) })
      }
      decl = ''
      continue
    }
    if (stack.length > 0 && stack[stack.length - 1].at === false) decl += ch
    else buf += ch
  }
  return out
}

const CLASS = /\.(-?[_a-zA-Z][\w-]*)/g
const classesIn = (s) => [...new Set([...s.matchAll(CLASS)].map((m) => m[1]))]

/** 选择器目标类：最后一个复合选择器里的类。 */
function targetClasses(sel) {
  let depth = 0
  let last = ''
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    if (depth === 0 && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) last = ''
    else if (depth === 0) last += ch
  }
  return classesIn(last)
}

/* ① 每个分片里的布局规则（`base` 是归置目标，不参与错位判定） */
const NON_SPACE = new Set(['config-manager.module.css', 'base.module.css'])
const shards = readdirSync(CSS_DIR).filter((f) => f.endsWith('.module.css') && !NON_SPACE.has(f)).sort()
const layoutRules = []
for (const sh of shards) {
  const rel = `src/client/${sh}`
  const rules = parseRules(stripComments(readFileSync(join(CSS_DIR, sh), 'utf8')))
  for (const r of rules) {
    const props = [...r.body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]).filter((p) => LAYOUT_PROPS.test(p))
    if (props.length === 0) continue
    for (const c of targetClasses(r.selector)) {
      layoutRules.push({ shard: sh.replace('.module.css', ''), cls: c, props: [...new Set(props)], selector: r.selector.slice(0, 80) })
    }
  }
}

/* ② 每个类被哪些目录的 tsx 用 */
const dirs = readdirSync(CSS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name)
const users = new Map() // cls -> Set(dir)
const IMPORT = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"][^'"]+\.module\.css['"]/g
for (const d of dirs) {
  for (const f of readdirSync(join(CSS_DIR, d))) {
    if (!f.endsWith('.tsx') && !f.endsWith('.ts')) continue
    const src = readFileSync(join(CSS_DIR, d, f), 'utf8')
    const idents = [...src.matchAll(IMPORT)].map((m) => m[1]).filter(Boolean)
    if (idents.length === 0) continue
    for (const id of idents) {
      for (const m of src.matchAll(new RegExp('\\b' + id + '\\.([A-Za-z_][\\w]*)', 'g'))) {
        const set = users.get(m[1]) ?? new Set()
        set.add(d)
        users.set(m[1], set)
      }
    }
  }
}

/* ③ 错位判定 */
/** base 里也有同名类的：空间分片里的这条规则只是在「改」公共类 —— 拆分后必然失配。 */
const baseClasses = new Set(
  [...stripComments(readFileSync(join(CSS_DIR, 'base.module.css'), 'utf8')).matchAll(CLASS)].map((m) => m[1]),
)

const findings = []
for (const r of layoutRules) {
  const used = users.get(r.cls)
  if (used === undefined) continue
  const own = SHARD_SPACE[r.shard] ?? []
  const outside = [...used].filter((d) => !own.includes(d))
  if (outside.length > 0) {
    findings.push({ ...r, users: [...used].sort(), outside: outside.sort(), own, baseOwned: baseClasses.has(r.cls) })
  }
}

/* 去重：同一 (分片, 类) 的多条规则合并 */
const merged = new Map()
for (const f of findings) {
  const key = `${f.shard}|${f.cls}`
  const cur = merged.get(key)
  if (cur === undefined) merged.set(key, { ...f, selectors: [f.selector] })
  else { cur.props = [...new Set([...cur.props, ...f.props])]; cur.selectors.push(f.selector) }
}
const list = [...merged.values()].sort((a, b) => (Number(b.baseOwned) - Number(a.baseOwned)) || (a.shard + a.cls).localeCompare(b.shard + b.cls))

const fatal = list.filter((f) => f.baseOwned)
const cross = list.filter((f) => !f.baseOwned)

const report = {
  shards: shards.length,
  layoutRuleClassPairs: layoutRules.length,
  findings: list.length,
  fatal: fatal.length,
  cross: cross.length,
  detail: list,
}

if (JSON_MODE) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(FAIL && fatal.length > 0 ? 1 : 0)
}

console.log(`[css-layout-homes] 扫 ${report.shards} 个分片 / ${report.layoutRuleClassPairs} 条「布局属性 × 目标类」`)
console.log(`[css-layout-homes] 错位 ${report.findings} 处：**必然失配** ${report.fatal}（目标类 base 里也有）+ 跨目录使用 ${report.cross}\n`)
for (const f of list) {
  console.log(`  .${f.cls}  ← ${f.shard}${f.baseOwned ? '  ⚠ 目标类在 base 也有（拆开必失配）' : ''}`)
  console.log(`      布局属性：${f.props.join(', ')}`)
  console.log(`      使用目录：${f.users.join(', ')}（本分片服务：${f.own.join(', ') || '未登记'}；越界：${f.outside.join(', ')}）`)
  console.log(`      例：${f.selectors[0]}`)
}
if (list.length === 0) console.log('  无错位。')
else console.log('\n处理方式：布局属性归 base；空间分片里的「改公共类」规则改成钩子类或元素选择器。')

if (FAIL && fatal.length > 0) process.exit(1)
