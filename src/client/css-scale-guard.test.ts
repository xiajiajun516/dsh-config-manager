/**
 * css-scale-guard — 视觉 scale 的**源级执行者**（UI v3 §4.2/§4.3、§12）。
 *
 * 为什么需要它：`DESIGN.md` 从 v1 起就写着「唯一允许的 scale」，但实测文件里同时存在
 * 10 档字号 / 11 档圆角 / 5 档行高 / 10 档 gap —— 散文规范拦不住新增值。
 * 本守卫把 scale 变成红灯：越界值直接失败。
 *
 * **2026-12-09 阶段 6 Step C（W174）：扫描面从 `config-manager.module.css` 单文件
 * 改成 `src/client/**\/*.module.css` 全部。** 拆分后样式分散到 13 个 module，
 * 只扫旧聚合层的版本对新分片里的越界值完全失明（等于把守卫关掉）。
 * 允许集与豁免表**没有放宽**：新档位仍然要先改 DESIGN.md 与本文件。
 *
 * 覆盖：font-size / border-radius / line-height / z-index / padding / margin / gap。
 * 不覆盖：宽高、定位、媒体查询断点（布局尺寸，不属节奏 scale）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
const CSS_DIR = path.join(ROOT, 'src/client')

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 递归收集 src/client 下全部 `*.module.css`。 */
function collectModuleCss(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) { collectModuleCss(full, out); continue }
    if (entry.name.endsWith('.module.css')) out.push(full)
  }
  return out
}

interface CssFile { rel: string; raw: string; stripped: string }

const CSS_FILES: CssFile[] = collectModuleCss(CSS_DIR).sort().map((abs) => {
  const raw = fs.readFileSync(abs, 'utf8')
  return { rel: path.relative(ROOT, abs).split(path.sep).join('/'), raw, stripped: stripComments(raw) }
})
assert.ok(CSS_FILES.length >= 2, 'module.css 收集失效（拆分后至少是 base + 若干分片）')

const ALL = CSS_FILES.map((f) => f.stripped).join('\n')

/**
 * 2026-12-09 还原（library-page）：**允许集按稿扩展**，不是关掉守卫。
 *
 * 上一轮「差距大」的根因是把稿值 snap 到旧档（稿画 14px 行名、5px 圆角、9px chip 内边距，
 * 而当时允许集里没有这些档，于是逐项取整）。稿是视觉权威，遇到稿有、允许集没有的值：
 * 加进允许集 + 在 DESIGN.md 对应节留一行来源，**不许**再把稿值取整回旧档。
 */
const ALLOWED_FONT_SIZE = new Set(['11px', '12px', '12.5px', '13px', '14px', '15px'])
const ALLOWED_RADIUS = new Set(['0', '4px', '5px', '6px', '8px', '999px', '50%'])
const ALLOWED_LINE_HEIGHT = new Set(['1', '1.25', '1.5', '12.5px', '13.75px', '17px', '18px', '18.75px', '19px', '20px', '21px'])
/** 间距节奏档（--cm-sp-1..9）；1px 是发丝线/描边，单列。 */
const ALLOWED_SPACING = new Set(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '12', '14', '16', '17', '20', '24'])
const SPACING_EXEMPT: { value: string; max: number; why: string }[] = [
  { value: '38px', max: 2, why: '恢复计划/差异行的深层缩进（布局偏移，非节奏间距）' },
  { value: '22px', max: 1, why: '同类深层缩进（布局偏移）' },
  { value: '26px', max: 2, why: '库页展开态左缩进：对齐轴列 12 + 间隔 10 + 稿给的 4（2026-12-09 还原，稿值非节奏档）' },
  { value: '30px', max: 1, why: '库页搜索框左内边距：稿把放大镜绝对定位在 left 9 + 图标 16，文字起点 30（稿值）' },
  { value: '-4px', max: 1, why: '图标与文字的负外边距对齐（布局偏移）' },
]

/**
 * 间距属性面（2026-12-09 扩，审计 T-2）。
 *
 * **原来的写法只认简写**（`padding` / `margin` / `gap`），于是 `padding-left: 18px`
 * 这类**单边声明**完全绕过九档约束。
 */
const SPACING_PROPS = /^(?:padding|margin)(?:-(?:top|bottom|left|right|inline|inline-start|inline-end|block|block-start|block-end))?$|^(?:gap|row-gap|column-gap)$/

interface Decl { prop: string; value: string; line: number; rel: string }

/** 收集全部声明：同一行可含多条（单行规则 `.x { a: 1; b: 2; }`）。 */
function declarations(css: string, rel = '?'): Decl[] {
  const out: Decl[] = []
  css.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)/g)) {
      const prop = m[1]
      const value = m[2]
      if (prop !== undefined && value !== undefined) out.push({ prop, value: value.trim(), line: i + 1, rel })
    }
  })
  return out
}

const DECLS: Decl[] = CSS_FILES.flatMap((f) => declarations(f.stripped, f.rel))

/**
 * **全局 token 块**（`body { … }`）。
 *
 * 为什么 scale 档位只看这里：`--cm-fs-*` / `--cm-r-*` 是全局 scale，定义在 body 上；
 * 而文件里还存在**局部作用域**的同名重定义（如聊天卡「镜像宿主活值」块）——那不是我们的档位。
 * 拆分后 body 块只在 base.module.css 里，所以从全部分片的并集里找第一个。
 */
const GLOBAL_TOKENS = (() => {
  const at = ALL.indexOf('body {')
  if (at < 0) return ''
  const end = ALL.indexOf('}', at)
  return end < 0 ? ALL.slice(at) : ALL.slice(at, end)
})()

function collect(prop: string, pick: (value: string) => string[]): Map<string, { count: number; sites: string[] }> {
  const seen = new Map<string, { count: number; sites: string[] }>()
  for (const d of DECLS) {
    if (d.prop !== prop) continue
    for (const v of pick(d.value)) {
      const cur = seen.get(v) ?? { count: 0, sites: [] }
      cur.count += 1
      if (cur.sites.length < 6) cur.sites.push(`${d.rel}:L${String(d.line)}`)
      seen.set(v, cur)
    }
  }
  return seen
}

/**
 * 2026-10-17（对齐 DSH 原生）：字号不再允许散落字面量，**一律走 `--cm-fs-*`**，
 * 而每个 `--cm-fs-*` 都必须**取自 DSH 原生字体 token**。
 */
const FONT_TOKEN_EXCEPTIONS: Readonly<Record<string, string>> = {
  '--cm-fs-base': '面板密集基准 12.5px：原生最小正文档是 13px，而插件画布 564×720 需要更密半档；改它 = 全站字号地震',
  '--cm-fs-metric': '环境页健康段指标卡主数值 18px（稿 --ev-fs-metric，不进全站 scale）',
}

test('scale-01 字号只走 --cm-fs-*，且 token 必须取自原生字体 token', () => {
  const bad = [...collect('font-size', (v) => (/^[\d.]+px$/.test(v) ? [v] : v.startsWith('var(--cm-fs-') ? [] : [v]))
    .entries()].filter(([v]) => !ALLOWED_FONT_SIZE.has(v))
  assert.deepEqual(bad.map(([v, x]) => `${v} @ ${x.sites.join(',')}`), [], 'font-size 越界值（新档位必须先改 DESIGN.md §4）：')
  const defs = [...GLOBAL_TOKENS.matchAll(/^\s*(--cm-fs-[a-z-]+)\s*:\s*([^;]+);/gm)]
  assert.ok(defs.length >= 4, '字号档位数量异常，疑似扫描失效：' + JSON.stringify(defs.map((m) => m[1])))
  const notNative = defs.filter((m) => !/^var\(--dsw-font-/.test((m[2] ?? '').trim()) && FONT_TOKEN_EXCEPTIONS[m[1] ?? ''] === undefined)
  assert.deepEqual(notNative.map((m) => m[1]), [], '这些字号 token 没有取自 DSH 原生字体 token（--dsw-font-*），也不在例外表里')
  for (const name of Object.keys(FONT_TOKEN_EXCEPTIONS)) {
    assert.ok(defs.some((m) => m[1] === name), '例外表里的 ' + name + ' 在 token 块里已不存在（死条目应当删除）')
  }
})

test('scale-02 圆角只走 --cm-r-*（+ 药丸/50%/0 豁免），且 token 必须派生自原生 radius scale', () => {
  const bad = [...collect('border-radius', (v) => [v]).entries()]
    .filter(([v]) => !ALLOWED_RADIUS.has(v) && !v.startsWith('var(--cm-r-'))
  assert.deepEqual(bad.map(([v, x]) => `${v} @ ${x.sites.join(',')}`), [], 'border-radius 越界值：')
  const defs = [...GLOBAL_TOKENS.matchAll(/^\s*(--cm-r-[a-z0-9-]+)\s*:\s*([^;]+);/gm)]
  assert.ok(defs.length >= 4, '圆角档位数量异常：' + JSON.stringify(defs.map((m) => m[1])))
  const notNative = defs.filter((m) => m[1] !== '--cm-r-pill' && !/^var\(--dsw-radius-/.test((m[2] ?? '').trim()))
  assert.deepEqual(notNative.map((m) => m[1]), [], '这些圆角 token 没有派生自原生 --dsw-radius-* scale')
})

test('scale-03 行高只有允许的几档', () => {
  const bad = [...collect('line-height', (v) => [v]).entries()]
    .filter(([v]) => !ALLOWED_LINE_HEIGHT.has(v) && !v.startsWith('var('))
  assert.deepEqual(bad.map(([v, x]) => `${v} @ ${x.sites.join(',')}`), [], 'line-height 越界值：')
})

test('scale-04 z-index 一律走 --cm-z-* 语义 token（不得写字面量）', () => {
  const seen = collect('z-index', (v) => [v])
  const bad = [...seen.entries()].filter(([v]) => !/^var\(--cm-z-(raise|sticky|task|mask|modal|pop|toast)\)$/.test(v))
  assert.deepEqual(bad.map(([v, x]) => `${v} @ ${x.sites.join(',')}`), [], 'z-index 必须用 --cm-z-* token：')
  assert.ok(seen.size >= 6, 'z-index 层级数量异常（应 ≥6 档）')
})

test('scale-05 间距（padding/margin/gap）只用 9 档 + 显式豁免，且豁免数量不得增长', () => {
  /** 豁免计数去重键：拆分过渡期同一条规则会同时存在于旧聚合层与对应分片里，
   *  按「属性 + 值」逐处计会把 1 处数成 2 处。同一处 = 同一段声明文本。 */
  const seenExempt = new Set<string>()
  const exemptCount = new Map<string, number>()
  const bad: string[] = []
  for (const d of DECLS) {
    if (!SPACING_PROPS.test(d.prop)) continue
    for (const m of d.value.matchAll(/(-?[\d.]+)px/g)) {
      const v = m[1] + 'px'
      if (ALLOWED_SPACING.has(m[1]!)) continue
      const ex = SPACING_EXEMPT.find((e) => e.value === v)
      if (ex !== undefined) {
        const key = `${d.prop}|${d.value}`
        if (seenExempt.has(key)) continue
        seenExempt.add(key)
        exemptCount.set(v, (exemptCount.get(v) ?? 0) + 1)
        continue
      }
      bad.push(`${d.rel}:L${String(d.line)} ${d.prop}: ${d.value}`)
    }
  }
  assert.deepEqual(bad, [], '间距越界值（改到 9 档，或把例外登记进 SPACING_EXEMPT 并说明理由）：' + JSON.stringify(bad))
  for (const ex of SPACING_EXEMPT) {
    const n = exemptCount.get(ex.value) ?? 0
    assert.ok(n <= ex.max, '豁免 ' + ex.value + ' 出现 ' + String(n) + ' 次，超过登记上限 ' + String(ex.max) + '（' + ex.why + '）')
  }
})

function motionRefs(css: string): string[] {
  return [...new Set([...css.matchAll(/var\((--cm-motion-[a-z-]+)\)/g)].map((m) => m[1] as string))].sort()
}

function motionDefs(css: string): string[] {
  return [...new Set([...css.matchAll(/^\s*(--cm-motion-[a-z-]+)\s*:/gm)].map((m) => m[1] as string))].sort()
}

/**
 * scale-07：**动效令牌必须有定义**（2026-10-12 新增）。
 * 拆分后引用与定义分处不同文件，所以两侧都取全部分片的并集。
 */
test('scale-07 动效令牌必须有定义（引用侧的每个 var(--cm-motion-*) 都要能落地）', () => {
  const refs = motionRefs(ALL)
  const defs = motionDefs(ALL)
  assert.ok(refs.length >= 5, '至少应引用 5 个动效令牌，实际：' + JSON.stringify(refs))
  const missing = refs.filter((name) => !defs.includes(name))
  assert.deepEqual(missing, [], '这些动效令牌只有引用、没有定义（animation/transition 会静默失效）：' + missing.join(', '))
  const victim = CSS_FILES.find((f) => f.stripped.includes('animation: dialogIn')) ?? CSS_FILES[0]!
  const mutated = victim.stripped.replace('animation: dialogIn', 'animation-duration: var(--cm-motion-nonexistent);\n  animation: dialogIn')
  assert.notEqual(mutated, victim.stripped, '注入必须真的改到文本（锚点失效会让自检变成假绿）')
  const caught = motionRefs(ALL.replace(victim.stripped, mutated)).filter((name) => !motionDefs(ALL).includes(name))
  assert.ok(caught.includes('--cm-motion-nonexistent'), '注入的未定义令牌必须被抓到：' + JSON.stringify(caught))
})

test('scale-06 反自检：注入越界值必须被抓到（防止守卫因解析失效而永远绿灯）', () => {
  const victim = CSS_FILES.find((f) => f.stripped.includes('.section {')) ?? CSS_FILES[0]!
  const mutated = victim.stripped.replace('.section {', '.section {\n  font-size: 10.5px;\n  gap: 11px;\n  z-index: 9000;')
  const decls = declarations(mutated, victim.rel)
  const fs10 = decls.filter((d) => d.prop === 'font-size' && !ALLOWED_FONT_SIZE.has(d.value))
  const gap5 = decls.filter((d) => d.prop === 'gap' && !ALLOWED_SPACING.has(d.value.replace('px', '')))
  const zLit = decls.filter((d) => d.prop === 'z-index' && !d.value.startsWith('var(--cm-z-'))
  assert.ok(fs10.length > 0 && gap5.length > 0 && zLit.length > 0, '注入的越界值必须被三个检查分别命中')
})

/**
 * scale-06b 反自检（2026-12-09，审计 T-2）：**单边间距属性必须被属性面接住**。
 */
test('scale-06b 反自检：单边与逻辑间距属性都在守卫面内（审计 T-2 的盲区）', () => {
  const SIDES = [
    'padding-left', 'padding-right', 'padding-top', 'padding-bottom',
    'margin-left', 'margin-right', 'margin-top', 'margin-bottom',
    'padding-inline', 'padding-inline-start', 'padding-inline-end',
    'margin-inline', 'margin-inline-start', 'margin-inline-end',
    'padding-block', 'padding-block-start', 'padding-block-end',
    'margin-block', 'margin-block-start', 'margin-block-end',
  ]
  const uncaughtProps = SIDES.filter((p) => !SPACING_PROPS.test(p))
  assert.deepEqual(uncaughtProps, [], '这些间距属性不在守卫面内（写它们等于绕过九档）：' + JSON.stringify(uncaughtProps))
  const victim = CSS_FILES.find((f) => f.stripped.includes('.section {')) ?? CSS_FILES[0]!
  const mutated = victim.stripped.replace('.section {', '.section {\n  padding-left: 11px;')
  assert.notEqual(mutated, victim.stripped, '注入锚点失效（.section { 不在任何分片里？）')
  const bad = declarations(mutated, victim.rel)
    .filter((d) => SPACING_PROPS.test(d.prop))
    .flatMap((d) => [...d.value.matchAll(/(-?[\d.]+)px/g)]
      .map((m) => m[1] + 'px')
      .filter((v) => !ALLOWED_SPACING.has(v.replace('px', '')) && !SPACING_EXEMPT.some((e) => e.value === v))
      .map((v) => d.prop + ': ' + v))
  assert.ok(bad.includes('padding-left: 11px'), '注入的 padding-left: 11px 必须被抓到：' + JSON.stringify(bad))
})

/* ================================================================
 * scale-08：**扫描面覆盖自检**（Step C 新增）
 *
 * 拆分后最容易失效的不是规则，而是「守卫还在扫旧文件」—— 那样它永远绿。
 * ================================================================ */

test('scale-08 扫描面必须覆盖全部 module.css（守卫不能还在只看旧聚合层）', () => {
  const rels = CSS_FILES.map((f) => f.rel)
  assert.ok(rels.length >= 2, '只扫到 ' + String(rels.length) + ' 个 module.css，扫描面失效')
  assert.ok(rels.some((r) => r.endsWith('base.module.css')), 'base.module.css 不在扫描面：' + JSON.stringify(rels))
  assert.ok(rels.some((r) => /page-[\w-]*\.module\.css$/.test(r)), '没有任何 page-*.module.css 在扫描面：' + JSON.stringify(rels))
  // 声明量自检：拆分后总声明数不应异常小（正则失效时这会先炸）
  assert.ok(DECLS.length > 1000, '只解析出 ' + String(DECLS.length) + ' 条声明，疑似解析失效')
})
