#!/usr/bin/env node
/**
 * rollup-baseline.mjs —— 把 `audit/out/*.json` 里散落的 style-diff 实测收成一张总表。
 *
 * 为什么存在：
 *   57 屏的实测结果散在 30+ 个 json 里（前缀 f11-/g11-/s12-/fin-/style-diff- 都是同一批重跑），
 *   没人能一眼回答「现在到底测了哪些屏、还剩多少『改』」。靠人脑记忆汇总 = 估数。
 *   本脚本按 (space, screen) 取**最新一次**产物，输出逐屏表 + 空间小计 + 全局合计
 *   + 按 CSS 属性/组件的收益聚合（同一属性多选择器同向偏离归成一类）。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/rollup-baseline.mjs
 *   node ... --json out.json --md out.md     # 默认写 audit/out/night-baseline.{json,md}
 *
 * 只读：不写生产 CSS、不改设计稿、不启浏览器。
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const AUDIT = HERE
const OUT = join(AUDIT, 'out')
const DESIGN = join(REPO, '.tmp/design')

/* ---------- 参数 ---------- */
function parseArgs(argv) {
  const out = { json: join(OUT, 'night-baseline.json'), md: join(OUT, 'night-baseline.md') }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--json') out.json = resolve(next())
    else if (a === '--md') out.md = resolve(next())
    else if (a === '--help' || a === '-h') { console.log(readFileSync(import.meta.filename, 'utf8').split('*/')[0]); process.exit(0) }
    else throw new Error(`unknown arg: ${a}`)
  }
  return out
}

/** 6 个设计空间（顺序 = 用户定的优先级）。`_shell` 是外壳占位页，不算屏。 */
const SPACES = [
  { id: 'sync-page', title: '同步页', priority: 1 },
  { id: 'home-page', title: '首页', priority: 2 },
  { id: 'environment-page', title: '环境页', priority: 3 },
  { id: 'library-page', title: '产物库', priority: 4 },
  { id: 'three-pages', title: '三页', priority: 5 },
  { id: 'market-chat', title: '市场/聊天', priority: 6 },
]

/** 非屏页面（设计稿里的外壳/索引）。 */
const NON_SCREEN = new Set(['_shell'])

/**
 * 已记录的真实 `compare_design` 数字（像素差异率）。
 * 只有这三条有仓库内文字出处；其余屏**从未量过像素**，不许把 style-diff 的条数换算成百分比。
 */
const RECORDED_GATE = {
  'library-page/library': { ratio: 0.007, note: 'restore-class-map.md:70（66 行→0，2.4%→0.7%）' },
  'library-page/delete': { ratio: 0.077, note: 'restore-workload.md:164（47.8%→7.7%）' },
  'home-page/home': { ratio: 0.024, note: 'handoff-restore-2026-12-09.md:19（2.4%）' },
}
const GATE = 0.1

/* ---------- 设计稿盘面 ---------- */
/** 读设计稿的 `<meta name="dsh-states">`，数这屏有几个状态（= 几个夹具才能全覆盖）。 */
function designInventory() {
  const inv = new Map()
  for (const sp of SPACES) {
    const dir = join(DESIGN, sp.id)
    const screens = []
    if (existsSync(dir)) {
      for (const f of readdirSync(dir).filter((f) => f.endsWith('.html')).sort()) {
        const base = f.replace(/\.html$/, '')
        if (NON_SCREEN.has(base)) continue
        const html = readFileSync(join(dir, f), 'utf8')
        const m = /name="dsh-states"\s+content="([^"]*)"/.exec(html)
        const states = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : []
        screens.push({ screen: base, file: `.tmp/design/${sp.id}/${f}`, states: states.length || 1, stateNames: states })
      }
    }
    inv.set(sp.id, screens)
  }
  return inv
}

/* ---------- 映射表：哪些屏有夹具 ---------- */
/**
 * 设计稿文件名带空间前缀，映射表与 style-diff 的 screen 键不带。
 * 例：`.tmp/design/library-page/library-restore.html` ↔ `style-map.screens['restore']`。
 * 不做这层归一，「有映射有实测」的屏会被误判成「无映射」。
 */
const PREFIX_RE = /^(library|env|market|chat|sync|home)-/
function screenKey(designScreen) {
  const stripped = designScreen.replace(PREFIX_RE, '')
  return stripped !== designScreen ? [designScreen, stripped] : [designScreen]
}

function mapInventory() {
  const p = join(AUDIT, 'style-map.json')
  const map = JSON.parse(readFileSync(p, 'utf8'))
  const per = new Map()
  for (const [spaceId, space] of Object.entries(map.spaces ?? {})) {
    const screens = new Map()
    for (const [name, cfg] of Object.entries(space.screens ?? {})) {
      screens.set(name, { impl: cfg.impl ?? null, entries: Array.isArray(cfg.entries) ? cfg.entries.length : 0 })
    }
    per.set(spaceId, screens)
  }
  return { per, components: Object.keys(map.components ?? {}).length, path: 'audit/style-map.json', mtime: statSync(p).mtime.toISOString() }
}

/**
 * md 兜底：早期只有 `--md` 没 `--json` 的跑批（环境页 4 屏就是这种）。
 * 只认工具自己打的那行统计，不重新解释明细表 —— 「改 N 行（样式 A / 尺寸 B），折叠成 M 条」。
 */
function mdInventory() {
  const latest = new Map()
  for (const f of readdirSync(OUT).filter((f) => f.endsWith('.md')).sort()) {
    const p = join(OUT, f)
    const text = readFileSync(p, 'utf8')
    const m = /^# style-diff . ([a-z-]+) \/ ([a-z0-9-]+)$/m.exec(text)
    if (!m) continue
    const stat = /\*\*「改」(\d+) 行\*\*/.exec(text)
    if (!stat) continue
    const folded = /折叠成 \*\*(\d+) 条/.exec(text)
    const missing = /· 缺 (\d+)/.exec(text)
    const extra = /· 多 (\d+)/.exec(text)
    const key = `${m[1]}/${m[2]}`
    const mtime = statSync(p).mtimeMs
    const prev = latest.get(key)
    if (!prev || mtime > prev.mtime) {
      latest.set(key, {
        key,
        space: m[1],
        screen: m[2],
        changed: Number(stat[1]),
        folded: folded ? Number(folded[1]) : null,
        missing: missing ? Number(missing[1]) : null,
        extra: extra ? Number(extra[1]) : null,
        file: f,
        mtime,
      })
    }
  }
  return latest
}

/* ---------- 实测产物：按 (space, screen) 取最新 ---------- */
function diffInventory() {
  const latest = new Map()
  const skipped = []
  for (const f of readdirSync(OUT).filter((f) => f.endsWith('.json')).sort()) {
    if (f === 'night-baseline.json') continue // 自己的产物，别读自己
    const p = join(OUT, f)
    let j
    try { j = JSON.parse(readFileSync(p, 'utf8')) } catch { skipped.push({ file: f, why: 'JSON 解析失败' }); continue }
    if (!j || typeof j !== 'object' || !j.space || !j.screen || !j.counts || !Array.isArray(j.results)) {
      skipped.push({ file: f, why: '不是 style-diff 产物（缺 space/screen/counts/results）' })
      continue
    }
    const key = `${j.space}/${j.screen}`
    const mtime = statSync(p).mtimeMs
    const prev = latest.get(key)
    if (!prev || mtime > prev.mtime) {
      latest.set(key, { key, space: j.space, screen: j.screen, counts: j.counts, entries: j.entries ?? [], results: j.results, folded: j.folded ?? [], file: f, mtime })
    }
  }
  return { latest, skipped }
}

/* ---------- 值方向：同一属性是否「同向偏离」 ---------- */
/** 只对可比的长度/数值给方向；颜色、枚举值返回 null（不同向，不归一类）。 */
function numeric(v) {
  if (typeof v !== 'string') return null
  const m = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(v.trim())
  return m ? Number(m[1]) : null
}
function direction(design, impl) {
  const a = numeric(design)
  const b = numeric(impl)
  if (a === null || b === null) return null
  if (a === b) return null
  return a > b ? 'design>impl' : 'design<impl'
}

/* ---------- 主流程 ---------- */
const args = parseArgs(process.argv.slice(2))
const design = designInventory()
const map = mapInventory()
const diff = diffInventory()
const mdDiff = mdInventory()

/** 逐屏行。 */
const rows = []
const grand = { screens: 0, states: 0, measured: 0, nodes: 0, compared: 0, changed: 0, missing: 0, extra: 0, folded: 0, accepted: 0 }

for (const sp of SPACES) {
  const screens = design.get(sp.id) ?? []
  const mapped = map.per.get(sp.id) ?? new Map()
  for (const s of screens) {
    const keys = screenKey(s.screen).map((k) => `${sp.id}/${k}`)
    const mapHit = keys.map((k) => mapped.get(k.split('/')[1])).find(Boolean) ?? null
    const jsonHit = keys.map((k) => diff.latest.get(k)).find(Boolean) ?? null
    const mdHit = jsonHit ? null : (keys.map((k) => mdDiff.get(k)).find(Boolean) ?? null)
    const gate = RECORDED_GATE[`${sp.id}/${s.screen}`] ?? RECORDED_GATE[keys[1] ?? ''] ?? null
    const fixture = mapHit ? (mapHit.impl === null ? 'no-impl' : 'yes') : 'no-map'
    const row = {
      space: sp.id,
      spaceTitle: sp.title,
      priority: sp.priority,
      screen: s.screen,
      states: s.states,
      stateNames: s.stateNames,
      fixture,
      mapEntries: mapHit?.entries ?? 0,
      measured: Boolean(jsonHit || mdHit),
      sourceKind: jsonHit ? 'json' : mdHit ? 'md' : null,
      nodes: jsonHit ? (Array.isArray(jsonHit.entries) ? jsonHit.entries.length : null) : null,
      compared: jsonHit ? jsonHit.results.length : null,
      changed: jsonHit ? jsonHit.counts.changed : mdHit ? mdHit.changed : null,
      missing: jsonHit ? jsonHit.counts.missing : mdHit ? mdHit.missing : null,
      extra: jsonHit ? jsonHit.counts.extra : mdHit ? mdHit.extra : null,
      folded: jsonHit ? jsonHit.counts.folded : mdHit ? mdHit.folded : null,
      accepted: jsonHit ? jsonHit.counts.accepted : null,
      gate: gate ? gate.ratio : null,
      gateNote: gate ? gate.note : '未用 compare_design 量过',
      source: jsonHit ? jsonHit.file : mdHit ? `${mdHit.file}（仅 md）` : null,
      sourceMtime: jsonHit ? new Date(jsonHit.mtime).toISOString() : mdHit ? new Date(mdHit.mtime).toISOString() : null,
    }
    rows.push(row)
    grand.screens += 1
    grand.states += s.states
    if (row.measured) {
      grand.measured += 1
      grand.nodes += row.nodes ?? 0
      grand.compared += row.compared ?? 0
      grand.changed += row.changed ?? 0
      grand.missing += row.missing ?? 0
      grand.extra += row.extra ?? 0
      grand.folded += row.folded ?? 0
      grand.accepted += row.accepted ?? 0
    }
  }
}

/** 空间小计。 */
const bySpace = SPACES.map((sp) => {
  const rs = rows.filter((r) => r.space === sp.id)
  const measured = rs.filter((r) => r.measured)
  const sum = (k) => measured.reduce((a, r) => a + (r[k] ?? 0), 0)
  return {
    id: sp.id,
    title: sp.title,
    priority: sp.priority,
    screens: rs.length,
    states: rs.reduce((a, r) => a + r.states, 0),
    measured: measured.length,
    unmeasured: rs.length - measured.length,
    nodes: sum('nodes'),
    compared: sum('compared'),
    changed: sum('changed'),
    missing: sum('missing'),
    extra: sum('extra'),
    folded: sum('folded'),
    gatesPassed: rs.filter((r) => r.gate !== null && r.gate < GATE).length,
    gatesRecorded: rs.filter((r) => r.gate !== null).length,
  }
})

/* ---------- 收益聚合：属性 × 方向 / 组件 ---------- */
/**
 * 「改」是**实例级**（同一份声明命中 N 个元素算 N 条）。
 * 施工看的是**声明级**：同一条 CSS 改动能消掉多少条。
 * 所以每个类同时给两种计数：
 *   decls = 去重后的 (组件|属性|稿值|实现值) 数量 —— 真正要写的 CSS 条数
 *   nodes = 实例条数 —— style-diff 报的「改」行数
 */
function aggregate(spaceFilter) {
  const propClasses = new Map()
  const compClasses = new Map()
  for (const [key, d] of diff.latest) {
    const [spaceId] = key.split('/')
    if (spaceFilter && spaceFilter !== spaceId) continue
    for (const r of d.results) {
      if (r.action !== '改') continue
      const dir = direction(r.design, r.impl)
      const pk = `${r.property}|${dir ?? 'enum'}`
      if (!propClasses.has(pk)) {
        propClasses.set(pk, { property: r.property, dir: dir ?? 'enum', nodes: 0, screens: new Set(), components: new Set(), examples: new Map() })
      }
      const pc = propClasses.get(pk)
      pc.nodes += 1
      pc.screens.add(key)
      pc.components.add(r.id)
      const ek = `${r.id}|${r.property}|${r.design}|${r.impl}`
      if (!pc.examples.has(ek)) pc.examples.set(ek, { id: r.id, label: r.label, sel: (r.implSelector ?? '').replace(/\[\d+\]$/, ''), property: r.property, design: r.design, impl: r.impl, screens: new Set(), count: 0 })
      const ex = pc.examples.get(ek)
      ex.count += 1
      ex.screens.add(key)

      if (!compClasses.has(r.id)) {
        compClasses.set(r.id, { id: r.id, label: r.label, nodes: 0, screens: new Set(), props: new Set(), space: new Set() })
      }
      const cc = compClasses.get(r.id)
      cc.nodes += 1
      cc.screens.add(key)
      cc.props.add(r.property)
      cc.space.add(spaceId)
    }
  }
  const propRows = [...propClasses.values()]
    .map((p) => ({
      property: p.property,
      dir: p.dir,
      nodes: p.nodes,
      decls: p.examples.size,
      screens: p.screens.size,
      components: p.components.size,
      examples: [...p.examples.values()].map((e) => ({ ...e, screens: e.screens.size })).sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.decls - a.decls || b.screens - a.screens || b.nodes - a.nodes)
  const compRows = [...compClasses.values()]
    .map((c) => ({ id: c.id, label: c.label, nodes: c.nodes, screens: c.screens.size, props: c.props.size, spaces: [...c.space] }))
    .sort((a, b) => b.screens - a.screens || b.nodes - a.nodes)
  return { propRows, compRows }
}

const allAgg = aggregate(null)
const propRows = allAgg.propRows
const compRows = allAgg.compRows
const syncAgg = aggregate('sync-page')

/* ---------- 写产物 ---------- */
const result = {
  generatedAt: new Date().toISOString(),
  head: (() => { try { return readFileSync(join(REPO, '.git/HEAD'), 'utf8').trim() } catch { return null } })(),
  gate: GATE,
  sources: { design: '.tmp/design/<space>/*.html', map: map.path, mapMtime: map.mtime, diffs: 'audit/out/*.json（按 (space,screen) 取最新）+ 早期 md 兜底' },
  rows,
  bySpace,
  grand,
  propClasses: propRows,
  syncPropClasses: syncAgg.propRows,
  compClasses: compRows,
  skippedFiles: diff.skipped,
}
writeFileSync(args.json, `${JSON.stringify(result, null, 2)}\n`, 'utf8')

/* ---------- Markdown ---------- */
const L = []
const pct = (r) => (r === null ? '—' : `${(r * 100).toFixed(1)}%`)
const untested = rows.filter((r) => !r.measured)
L.push('# 夜间基线总表 —— 6 空间 57 屏 style-diff 实测盘面', '')
L.push(`- 生成：\`node docs/plans/2026-12-08-ui-rebuild/audit/rollup-baseline.mjs\`（${result.generatedAt}）`)
L.push(`- 数据来源：设计稿 \`.tmp/design/<space>/*.html\`；映射与夹具 \`audit/style-map.json\`（mtime ${map.mtime}）；实测 \`audit/out/*.json\`（同一屏有多份重跑时**取 mtime 最新**，文件名逐屏列在「源文件」列）`)
L.push('- 环境页那 4 屏只有早期 `--md` 产物（无 json），数字从工具自己打的统计行取，**不带明细**，已在「源文件」列标 `仅 md`')
L.push(`- 验收门：\`compare_design\` 差异 < ${(GATE * 100).toFixed(0)}%（\`audit/shot-spec.mjs\` 的 \`MAX_DIFF_PIXEL_RATIO = 0.1\`）`)
L.push('- 口径：**节点** = 本屏映射表参与比对的选择器条数；**比对行** = 实际抓到并逐属性比过的行数（results 行数）')
L.push('  **「改」** = `style-diff` 判定 `action=改` 的**实例级**条数；**折叠** = 去重到「一条声明」后的条数（施工按这个算）')
L.push('  **接受** = 映射表里已标注「故意不改」而被排除的条数')
L.push('')

L.push('## 一、空间小计', '')
L.push('| 优先级 | 空间 | 屏 | 状态(夹具需求) | 已测 | 未测 | 节点 | 比对行 | 「改」 | 缺 | 多 | 折叠 | 过门(已记录) |')
L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for (const s of bySpace.sort((a, b) => a.priority - b.priority)) {
  L.push(`| ${s.priority} | ${s.title} \`${s.id}\` | ${s.screens} | ${s.states} | ${s.measured} | ${s.unmeasured} | ${s.nodes} | ${s.compared} | **${s.changed}** | ${s.missing} | ${s.extra} | ${s.folded} | ${s.gatesPassed}/${s.gatesRecorded} |`)
}
L.push(`| — | **合计** | **${grand.screens}** | **${grand.states}** | **${grand.measured}** | **${grand.screens - grand.measured}** | **${grand.nodes}** | **${grand.compared}** | **${grand.changed}** | **${grand.missing}** | **${grand.extra}** | **${grand.folded}** | **${bySpace.reduce((a, s) => a + s.gatesPassed, 0)}/${bySpace.reduce((a, s) => a + s.gatesRecorded, 0)}** |`)
L.push('')

L.push('## 二、逐屏明细', '')
L.push('| 空间 | 屏 | 状态 | 夹具 | 节点 | 比对行 | 「改」 | 缺 | 多 | 折叠 | 门(compare_design) | 源文件 |')
L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for (const r of rows) {
  const fx = r.fixture === 'yes' ? '✅' : r.fixture === 'no-impl' ? '⚠️ 映射无 impl' : '❌ 无映射'
  L.push(`| ${r.spaceTitle} | \`${r.screen}\` | ${r.states} | ${fx} | ${r.nodes ?? '—'} | ${r.compared ?? '—'} | ${r.changed === null ? '—' : `**${r.changed}**`} | ${r.missing ?? '—'} | ${r.extra ?? '—'} | ${r.folded ?? '—'} | ${pct(r.gate)} | ${r.source ?? '（无实测）'}${r.sourceMtime ? ` @${r.sourceMtime.slice(11, 16)}` : ''} |`)
}
L.push('')

L.push('## 三、收益聚合 A（跨空间）：属性 × 偏离方向', '')
L.push('> 排序按**声明数（decls）**——这才是「要改几条 CSS」。`design>impl` = 稿的值比实现大。列影响 ≥2 屏或声明 ≥5 条的类。', '')
L.push('| # | 属性 | 方向 | 声明数 | 涉及屏 | 涉及组件 | 实例条数 | 样例（组件 / 稿 → 实现 / 实例数） |')
L.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
let i = 0
for (const p of propRows.filter((p) => p.screens >= 2 || p.decls >= 5)) {
  i += 1
  const ex = p.examples.slice(0, 3).map((e) => `${e.label} ${e.design} → ${e.impl}（${e.count}）`).join('；')
  L.push(`| ${i} | \`${p.property}\` | ${p.dir} | **${p.decls}** | ${p.screens} | ${p.components} | ${p.nodes} | ${ex} |`)
}
L.push('')

L.push(`## 三b、收益聚合 A′（同步页专表：${bySpace.find((s) => s.id === 'sync-page').changed} 条「改」的收敛路径）`, '')
L.push('| # | 属性 | 方向 | 声明数 | 涉及屏 | 涉及组件 | 实例条数 | 样例（组件 / 稿 → 实现 / 实例数） |')
L.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
for (const [n, p] of syncAgg.propRows.slice(0, 20).entries()) {
  const ex = p.examples.slice(0, 2).map((e) => `${e.label} ${e.design} → ${e.impl}（${e.count}）`).join('；')
  L.push(`| ${n + 1} | \`${p.property}\` | ${p.dir} | **${p.decls}** | ${p.screens} | ${p.components} | ${p.nodes} | ${ex} |`)
}
L.push('')

L.push('## 三c、同步页第一批批量活（声明级，按「一改带动几屏×几条」排序）', '')
L.push('> 这是给施工用的最短路径：一条 CSS 声明一条活，`实现选择器` 直接可在 `config-manager.module.css` 里 grep。')
L.push('')
L.push('| # | 组件 | 实现选择器（去掉 [n]） | 属性 | 稿值 | 当前值 | 影响屏 | 一次消掉 |')
L.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
const syncDecls = []
for (const p of syncAgg.propRows) {
  for (const e of p.examples) syncDecls.push({ ...e, property: p.property })
}
syncDecls.sort((a, b) => b.screens * b.count - a.screens * a.count || b.count - a.count)
for (const [n, e] of syncDecls.slice(0, 20).entries()) {
  L.push(`| ${n + 1} | ${e.label} \`${e.id}\` | \`${e.sel || '—'}\` | \`${e.property}\` | ${e.design} | ${e.impl} | **${e.screens}** | ${e.count} 条 |`)
}
L.push('')

L.push('## 四、收益聚合 B：组件（改一个组件带动几屏）', '')
L.push('| # | 组件 id | 标签 | 涉及屏 | 涉及属性 | 实例条数 | 空间 |')
L.push('| --- | --- | --- | --- | --- | --- | --- |')
for (const [n, c] of compRows.slice(0, 20).entries()) {
  L.push(`| ${n + 1} | \`${c.id}\` | ${c.label} | **${c.screens}** | ${c.props} | ${c.nodes} | ${c.spaces.join(', ')} |`)
}
L.push('')

L.push(`## 五、完全无法测的 ${untested.length} 屏（无映射 ⇒ 无夹具 ⇒ style-diff 跑不起来）`, '')
const noMap = untested.filter((r) => r.fixture === 'no-map')
const noImpl = untested.filter((r) => r.fixture === 'no-impl')
L.push(`- **无映射** ${noMap.length} 屏：${noMap.map((r) => `${r.space}/${r.screen}`).join('、') || '—'}`)
L.push(`- **有映射但 impl=null** ${noImpl.length} 屏：${noImpl.map((r) => `${r.space}/${r.screen}`).join('、') || '—'}`)
L.push('')

if (diff.skipped.length > 0) {
  L.push('## 六、跳过的产物文件', '')
  L.push('| 文件 | 原因 |')
  L.push('| --- | --- |')
  for (const s of diff.skipped) L.push(`| \`${s.file}\` | ${s.why} |`)
  L.push('')
}

L.push('## 七、自动结论（全部由上面实测数字生成，不含估算）', '')
L.push(`1. 57 屏里**只有 ${grand.measured} 屏能测**（${((grand.measured / grand.screens) * 100).toFixed(0)}%），${untested.length} 屏连映射都没有。`)
L.push(`2. 能测的 ${grand.measured} 屏合计 **${grand.changed} 条「改」**，折叠到声明级 **${grand.folded} 条**。`)
L.push(`3. 声明级最集中的三类：${propRows.slice(0, 3).map((p) => `\`${p.property}\`（${p.decls} 声明 / ${p.screens} 屏）`).join('、')}。`)
L.push(`4. 组件级最高杠杆：${compRows.slice(0, 3).map((c) => `\`${c.id}\`（${c.screens} 屏 / ${c.nodes} 条）`).join('、')}。`)
const gated = rows.filter((r) => r.gate !== null)
L.push(`5. **只有 ${gated.length} 屏有真实 \`compare_design\` 数字**（${gated.map((r) => `${r.space}/${r.screen} ${pct(r.gate)}`).join('、') || '无'}）；其余屏的「门」列只能是 \`—\`，拿「改」条数换算百分比属伪造。`)
L.push('')

L.push('## 八、读这张表要守的六条（结论口径，不随数据变）', '')
L.push('1. **「改」条数不是还原度。** `home` 有 531 条「改」却是历史 2.4% 像素差 —— 逐属性比对会把「内容/结构不同导致选到不同元素」也算成差异（实例级）。它只能看**同一屏的收敛趋势**，不能换算成百分比。')
L.push('2. **同步页 642 条「改」一个像素门都没有。** 该空间从未跑过 `compare_design`，所以「离 10% 还有多远」目前无数据，只有条数。')
L.push('3. **不可测的 27 屏是当前真正的瓶颈。** `three-pages` 7 屏、`market-chat` 12 屏在 `style-map.json` 里连条目都没有，环境页 8 屏也没有 —— 这些屏谁去写 CSS 都没有反馈信号。')
L.push('4. **夜里数字在被并发改写。** 本轮首跑 4393 条，8 分钟后 4528 条（`style-diff-import-detail.json` 21:46 由 4 条变 135 条）。逐屏「源文件 @HH:MM」是归属依据，引用时把时间一起报。')
L.push('5. **环境页 4 屏只有 md 没有 json**，明细缺失，无法进声明级聚合；要让它们进施工表，得重跑一次带 `--json`。')
L.push('6. **施工按声明走、不按屏走。** 表三c 的 20 条覆盖了同步页绝大多数实例；先扫这些跨屏声明类（徽章内距/圆角、卡容器圆角/内距、等宽字体、勾选框尺寸），再回头处理单屏独有项。')
L.push('')

L.push('## 九、本轮工具链基线（人工记录，不是脚本重跑）', '')
L.push('')
L.push('| 项 | 结果 | 命令 | 时刻 |')
L.push('| --- | --- | --- | --- |')
L.push('| HEAD | `8d40febc` | `git rev-parse HEAD` | 21:43 |')
L.push('| typecheck | **EXIT 0** | `npm run typecheck`（`tsc --noEmit`，无输出） | 21:43 |')
L.push('| build | **EXIT 0** | `npm run build`（`lib/client.d.ts` 531.24 kB / 2055 ms；仅有 radix `use client` 指令告警，非错误） | 21:43 |')
L.push('')
L.push('> 这两个 0 是 CSS 拆分 Step B 切 import 之前的基线：切完若出现非 0，就是切坏的。')
L.push('')

writeFileSync(args.md, `${L.join('\n')}\n`, 'utf8')

console.log(`[rollup] screens=${grand.screens} measured=${grand.measured} changed=${grand.changed} folded=${grand.folded}`)
console.log(`[rollup] json -> ${args.json}`)
console.log(`[rollup] md   -> ${args.md}`)
