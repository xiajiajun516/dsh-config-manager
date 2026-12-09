/**
 * css-token-guard — 语义 token 层的**源级执行者**（UI v3 §4.1）。
 *
 * 规则：四态与主色**只能**在 `--cm-*` 定义行里引用 `--dsw-*`；组件规则一律消费 `--cm-*`。
 * 为什么需要它：v2 里 140 处 `--dsw-alias-state-*` 直接散落在 4957 行样式里，四态语义各写各的
 * （Badge / Banner / StatusDot / 第二套徽章 / choiceCard 五份实现）——改一次语义要扫全文件。
 *
 * **2026-12-09 阶段 6 Step C（W174）：扫描面从 `config-manager.module.css` 单文件
 * 改成 `src/client/**\/*.module.css` 全部**。拆分后样式分散到 13 个 module，
 * 只扫旧聚合层的版本对新文件里的 `--dsw-*` 裸用完全失明（等于把守卫关掉）。
 * 三层依赖规则没有放宽：组件规则只写 `--cm-*`，`--dsw-*` 只出现在 `--cm-*` 定义行。
 *
 * 2026-11（tech-debt #11）：覆盖面从 `*.module.css` 扩到 **TSX 内联样式** —— 此前把样式写进
 * `style={{ … }}` 就绕开了全部守卫。tsx-01 扫 src/client 下全部 TSX；豁免表 `TSX_STYLE_WHITELIST`
 * 逐条登记「哪个文件、哪条规则、还剩几处、为什么留下」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(import.meta.dirname, '../..')
const CSS_DIR = path.join(ROOT, 'src/client')

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 递归收集 src/client 下全部 `*.module.css`（**不再只扫旧聚合层**）。 */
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

/** 所有分片拼起来（用于「某个 token 是否被定义/消费」这类全局判定）。 */
const ALL = CSS_FILES.map((f) => f.stripped).join('\n')

/** 必须**只在定义行**出现的 `--dsw-*` 语义 token。 */
const GUARDED_DSW = [
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-success-primary',
  // 2026-10-17（对齐原生）：DSH 主题**没有** --dsw-alias-state-info-primary（旧条目指了个不存在的 token，
  // 导致 --cm-info 的整条 var() 链无效、三处消费点静默退化）。--cm-info 现按同义别名接 --cm-accent。
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-button-info-fill',
  '--dsw-alias-button-info-hover',
]

/** token 定义行：`--cm-xxx: var(--dsw-...)`。 */
const DEF_LINE = /^\s*--cm-[\w-]+\s*:\s*var\(--dsw-/

/** `--cm-*` 层必须存在的语义 token（删掉任何一个都说明层被拆了）。 */
const REQUIRED_CM = [
  '--cm-accent', '--cm-accent-hover', '--cm-ok', '--cm-info', '--cm-warn', '--cm-error',
  '--cm-fs-meta', '--cm-fs-table', '--cm-fs-base', '--cm-fs-title',
  '--cm-r-1', '--cm-r-2', '--cm-r-3',
  '--cm-z-task', '--cm-z-modal', '--cm-z-pop', '--cm-z-toast',
]

/**
 * `--dsw-*` 的**唯一允许出现方式**（2026-12-09 阶段 6.3 收紧）。
 *
 * 白名单只有一条：`--dsw-font-family`。它在 `body` 上定义字体栈 —— 宿主没有对应的语义层
 * （字体栈不是颜色/表面 token），造一个 `--cm-font-family` 只是把同一个值抄一遍。
 */
const DSW_EXEMPT = new Set(['--dsw-font-family'])

/** 收集**组件规则里**（非 `--cm-*` 定义行）的 `var(--dsw-*)` 引用。 */
function dswDirectUses(css: string, rel = '?'): { tok: string; line: number; text: string; rel: string }[] {
  const out: { tok: string; line: number; text: string; rel: string }[] = []
  css.split('\n').forEach((line, i) => {
    if (/--cm-[\w-]+\s*:/.test(line)) return   // 定义行 = 正常中转
    for (const m of line.matchAll(/var\((--dsw-[\w-]+)/g)) {
      const tok = m[1]
      if (tok === undefined || DSW_EXEMPT.has(tok)) continue
      out.push({ tok, line: i + 1, text: line.trim().slice(0, 90), rel })
    }
  })
  return out
}

/** 全部分片里的直用。 */
function allDswDirectUses(): ReturnType<typeof dswDirectUses> {
  return CSS_FILES.flatMap((f) => dswDirectUses(f.stripped, f.rel))
}

test('token-01 全部 --dsw-* 只许出现在 --cm-* 定义行（唯一例外 --dsw-font-family）', () => {
  const violations = allDswDirectUses().map((u) => `${u.rel}:L${String(u.line)} ${u.tok}：${u.text}`)
  const files = [...new Set(allDswDirectUses().map((u) => u.rel))]
  assert.deepEqual(
    violations,
    [],
    '组件规则必须消费 --cm-*（收口见 DESIGN.md §3）。已扫 ' + String(CSS_FILES.length) + ' 个 module.css，'
    + '命中文件：' + JSON.stringify(files) + '\n' + violations.join('\n'),
  )
})

test('token-01b 反自检：注入一处组件规则里的 var(--dsw-alias-label-primary) 必须被抓到', () => {
  const victim = CSS_FILES.find((f) => f.stripped.includes('.section {')) ?? CSS_FILES[0]!
  const mutated = victim.stripped.replace('.section {', '.section {\n  color: var(--dsw-alias-label-primary);')
  assert.notEqual(mutated, victim.stripped, '注入锚点失效（.section { 不在任何分片里？）')
  const caught = dswDirectUses(mutated, victim.rel).filter((u) => u.tok === '--dsw-alias-label-primary')
  assert.ok(caught.length > 0, '注入的直用必须被抓到')
  // 例外必须真的被放过
  assert.equal(allDswDirectUses().some((u) => u.tok === '--dsw-font-family'), false, '例外 token 被误报')
})

test('token-02 每个受约束的 --dsw-* 语义 token 仍被定义且只出现在定义行（不漂移、不失效）', () => {
  for (const tok of GUARDED_DSW) {
    const hits = CSS_FILES.flatMap((f) => f.stripped.split('\n')
      .map((line, i) => ({ line, rel: f.rel, no: i + 1 }))
      .filter((x) => x.line.includes(tok)))
    assert.ok(hits.length >= 1, tok + ' 在所有分片里都已不存在（删掉它时忘了同步本表？）')
    const offDef = hits.filter((h) => !DEF_LINE.test(h.line)).map((h) => `${h.rel}:L${String(h.no)} ${h.line.trim()}`)
    assert.deepEqual(offDef, [], tok + ' 出现在非定义行：' + JSON.stringify(offDef))
  }
})

test('token-03 --cm-* 层必须完整（语义 + 字号 + 圆角 + 层级）', () => {
  for (const tok of REQUIRED_CM) {
    assert.ok(new RegExp('\\s' + tok.replace(/[-]/g, '\\-') + '\\s*:').test(ALL), tok + ' 定义缺失（所有分片都没有）')
  }
})

test('token-04 四态 token 必须真被消费（定义而不接线 = 死 token）', () => {
  const body = ALL.replace(/^\s*--cm-[\w-]+\s*:.*$/gm, '')
  for (const tok of ['--cm-accent', '--cm-ok', '--cm-info', '--cm-warn', '--cm-error']) {
    assert.ok(body.includes('var(' + tok + ')'), tok + ' 在所有分片里没有任何消费点')
  }
})

test('token-05 反自检：定义行之外的裸用必须被抓到', () => {
  const victim = CSS_FILES.find((f) => f.stripped.includes('.section {')) ?? CSS_FILES[0]!
  const mutated = victim.stripped.replace('.section {', '.section {\n  color: var(--dsw-alias-state-error-primary);')
  const hit = mutated.split('\n').some((line) => line.includes('--dsw-alias-state-error-primary') && !DEF_LINE.test(line))
  assert.ok(hit, '注入的裸用必须被 token-01 的判据命中')
})

/* ================================================================
 * TSX 内联样式扫描（tech-debt #11）
 * ================================================================ */

const CLIENT_DIR = path.join(ROOT, 'src/client')

/** 递归收集 src/client 下全部 TSX，跳过 `*.test.tsx`（测试夹具里允许写字面量）。 */
function collectTsx(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collectTsx(full, out)
    else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) out.push(full)
  }
  return out
}

function stripTsComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    // `//` 前一个字符是冒号时是 URL（https://、file://），不当作注释
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length))
}

interface TsxRule { id: string; why: string; re: RegExp }

const TSX_RULES: TsxRule[] = [
  { id: 'dsw-var', why: '组件层直接引用 --dsw-* token（应消费 --cm-*）', re: /var\(\s*--dsw-/g },
  { id: 'font-px', why: 'fontSize 字面量 px（字号只有 4 档，走 var(--cm-fs-*)）', re: /fontSize\s*:[^,}\n]*?\d(?:\.\d+)?px/g },
  { id: 'color-literal', why: '硬编码颜色（#hex / rgb()）', re: /(?:color|background(?:Color)?)\s*:\s*['"`]\s*(?:#[0-9a-fA-F]{3,8}\b|rgba?\()/g },
  { id: 'space-px', why: 'padding/margin/gap 字面量 px（间距只有 9 档）', re: /(?:padding|margin|gap)(?:Top|Right|Bottom|Left|Inline|InlineStart|InlineEnd|Block|BlockStart|BlockEnd)?\s*:\s*['"`][^'"`]*\d(?:\.\d+)?px/g },
]

const TSX_STYLE_WHITELIST: { file: string; rule: string; max: number; why: string }[] = [
  {
    file: 'src/client/about/ReleaseBody.tsx',
    rule: 'font-px',
    max: 1,
    why: 'Markdown 标题三级要 15/14/13px 区分；14/15px 不在 DESIGN.md §4 四档内，写进 CSS 会让 scale-01 直接变红。',
  },
]

interface TsxHit { file: string; rule: string; line: number; text: string }

const TSX_FILES = collectTsx(CLIENT_DIR)
const TSX_HITS: TsxHit[] = []
for (const full of TSX_FILES) {
  const rel = path.relative(ROOT, full).split(path.sep).join('/')
  const lines = stripTsComments(fs.readFileSync(full, 'utf8')).split('\n')
  lines.forEach((line, i) => {
    for (const rule of TSX_RULES) {
      rule.re.lastIndex = 0
      if (rule.re.test(line)) TSX_HITS.push({ file: rel, rule: rule.id, line: i + 1, text: line.trim().slice(0, 100) })
    }
  })
}

test('tsx-01 TSX 内联样式不得绕过 token 层与 scale（var(--dsw-) / 字号·颜色·间距字面量）', () => {
  const violations: string[] = []
  for (const hit of TSX_HITS) {
    const allow = TSX_STYLE_WHITELIST.find((a) => a.file === hit.file && a.rule === hit.rule)
    if (allow === undefined) {
      const rule = TSX_RULES.find((r) => r.id === hit.rule)
      violations.push(hit.file + ':' + String(hit.line) + ' [' + hit.rule + '] ' + (rule?.why ?? '') + ' — ' + hit.text)
    }
  }
  assert.deepEqual(violations, [], '这些内联样式必须迁进 module.css（或复用已有类）：\n' + violations.join('\n'))
})

test('tsx-02 豁免表的每一条都必须仍然命中（删干净后条目要一起删）', () => {
  const counts = new Map<string, number>()
  for (const hit of TSX_HITS) {
    const key = hit.file + '|' + hit.rule
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const dead: string[] = []
  const grown: string[] = []
  for (const allow of TSX_STYLE_WHITELIST) {
    const n = counts.get(allow.file + '|' + allow.rule) ?? 0
    if (n === 0) dead.push(allow.file + ' [' + allow.rule + ']')
    else if (n > allow.max) grown.push(allow.file + ' [' + allow.rule + '] 现有 ' + String(n) + ' 处 > 登记上限 ' + String(allow.max))
  }
  assert.deepEqual(dead, [], '这些豁免已经没有对应违规（已迁干净 ⇒ 请删除条目）：' + JSON.stringify(dead))
  assert.deepEqual(grown, [], '豁免数量增长（新写的内联样式必须迁走）：' + JSON.stringify(grown))
})

test('tsx-03 反自检：四类形状必须真的被抓到（防止正则失效后永远绿灯）', () => {
  const sample = [
    '<li style={{ color: warn ? \'var(--dsw-alias-state-warn-primary)\' : undefined }} />',
    "<span style={{ fontSize: '11px' }} />",
    "<div style={{ color: '#ff0000', background: 'rgb(1,2,3)' }} />",
    "<div style={{ padding: '4px', marginTop: '8px', gap: '6px' }} />",
  ].join('\n')
  const caught = new Set<string>()
  for (const rule of TSX_RULES) {
    rule.re.lastIndex = 0
    if (rule.re.test(sample)) caught.add(rule.id)
  }
  assert.deepEqual(TSX_RULES.map((r) => r.id).filter((id) => !caught.has(id)), [], '注入的违规形状必须被对应规则命中')
  const commented = stripTsComments("// 反例：style={{ gap: '5px' }}\nconst x = 1")
  for (const rule of TSX_RULES) {
    rule.re.lastIndex = 0
    assert.equal(rule.re.test(commented), false, '注释内容不得被扫描（会逼人删掉注释里的反例）')
  }
})

/* ================================================================
 * token-06：**用而未定义**的 --cm-*（悬空引用）
 *
 * 浏览器把无法解析的 var() 整条声明**丢弃**，颜色/边框静默消失。
 * 拆分后定义与引用分处不同文件，所以判定必须**跨文件合并**：引用侧取全部分片的并集，
 * 定义侧同样取并集。
 * ================================================================ */

function collectCmRefs(css: string): Map<string, number[]> {
  const refs = new Map<string, number[]>()
  css.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/var\(\s*(--cm-[\w-]+)/g)) {
      const name = m[1]
      if (name === undefined) continue
      const list = refs.get(name) ?? []
      list.push(i + 1)
      refs.set(name, list)
    }
  })
  return refs
}

function collectCmDefs(css: string): Set<string> {
  const withoutRefs = css.replace(/var\([^)]*\)/g, 'VAR')
  const defs = new Set<string>()
  for (const m of withoutRefs.matchAll(/(--cm-[\w-]+)\s*:/g)) {
    const name = m[1]
    if (name !== undefined) defs.add(name)
  }
  return defs
}

/** 跨文件：某 token 的引用位置（file:L）。 */
function cmRefSites(tok: string): string[] {
  return CSS_FILES.flatMap((f) => {
    const ls = collectCmRefs(f.stripped).get(tok) ?? []
    return ls.map((n) => `${f.rel}:L${String(n)}`)
  })
}

test('token-06 每个 var(--cm-*) 引用都必须有对应的 --cm-* 定义行（悬空引用 = 静默失效）', () => {
  const refs = collectCmRefs(ALL)
  const defs = collectCmDefs(ALL)
  const dangling: string[] = []
  for (const [name] of refs) {
    if (!defs.has(name)) dangling.push(`${name}（引用位置：${cmRefSites(name).slice(0, 6).join(', ')}）`)
  }
  assert.deepEqual(dangling, [], '这些 --cm-* 只有引用没有定义（浏览器会整条丢弃）：\n  ' + dangling.join('\n  '))
})

test('token-06b 反自检：注入一个未定义的 --cm-* 必须被抓到', () => {
  const victim = CSS_FILES.find((f) => f.stripped.includes('.section {')) ?? CSS_FILES[0]!
  const poisoned = ALL.replace(victim.stripped, victim.stripped.replace('.section {', '.section {\n  color: var(--cm-not-a-real-token);'))
  const refs = collectCmRefs(poisoned)
  const defs = collectCmDefs(poisoned)
  assert.ok(refs.has('--cm-not-a-real-token'), '引用提取失效')
  assert.ok(!defs.has('--cm-not-a-real-token'), '这个假 token 不该被当成已定义')
})

/* ================================================================
 * token-06c：**测试文件里的字符串字面量**也必须只用已定义的 --cm-*
 * ================================================================ */

function extractCmLiterals(src: string): string[] {
  const noComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  return [...noComments.matchAll(/['"`](--cm-[\w-]+)['"`]/g)]
    .map((m) => m[1])
    .filter((s): s is string => s !== undefined)
}

function collectTestFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) { collectTestFiles(full, out); continue }
    if (!entry.name.endsWith('.test.ts')) continue
    if (full === fileURLToPath(import.meta.url)) continue
    out.push(full)
  }
  return out
}

/** 反自检专用假名（**故意不存在**，是守卫自身的反例证据，不是待修的缺口）。 */
const FAKE_TOKENS = new Set([
  '--cm-motion-nonexistent',
])

test('token-06c 测试文件里的 --cm-* 字符串字面量也必须有定义行', () => {
  const defs = collectCmDefs(ALL)
  const dangling: string[] = []
  for (const file of collectTestFiles(ROOT)) {
    const src = fs.readFileSync(file, 'utf8')
    for (const name of extractCmLiterals(src)) {
      if (defs.has(name) || FAKE_TOKENS.has(name)) continue
      dangling.push(`${path.relative(ROOT, file)} → '${name}'`)
    }
  }
  assert.deepEqual([...new Set(dangling)].sort(), [], '这些测试断言里引用的 --cm-* 没有定义行：\n  ' + dangling.join('\n  '))
})

test('token-06c2 白名单无死条目（假名真被定义了就要删条目）', () => {
  const defs = collectCmDefs(ALL)
  const dead = [...FAKE_TOKENS].filter((n) => defs.has(n))
  assert.deepEqual(dead, [], '这些「假名」已经有定义行了，从 FAKE_TOKENS 删掉：' + JSON.stringify(dead))
})

test('token-06d 反自检：字符串字面量提取器必须认三种引号、跳过注释、不认裸标识符，且假名会被判悬空', () => {
  const src = [
    "assert.equal(a, '--cm-alpha')",
    'assert.equal(b, "--cm-beta")',
    'assert.equal(c, `--cm-gamma`)',
    '// 注释里的 --cm-delta 不是引用',
    '/* 块注释里的 --cm-epsilon 也不是 */',
    'const bare = --cm-zeta',
  ].join('\n')
  const extracted = extractCmLiterals(src)
  assert.deepEqual(extracted, ['--cm-alpha', '--cm-beta', '--cm-gamma'], '提取器判据失效')
  assert.equal(extracted.includes('--cm-delta'), false, '注释未被剥掉')
  assert.equal(extracted.includes('--cm-zeta'), false, '裸标识符不该被当成字面量')
  const defs = collectCmDefs(ALL)
  assert.deepEqual(extracted.filter((n) => defs.has(n) || FAKE_TOKENS.has(n)), [], '这些假名居然被判成已定义，守卫会漏报')
})

/* ================================================================
 * token-07：**扫描面覆盖自检**（Step C 新增）
 *
 * 拆分后最大的风险不是「规则写错」，而是「守卫还在扫旧文件」——
 * 那样它永远是绿的。这条把「扫了几个文件、里面有没有新分片」变成断言。
 * ================================================================ */

test('token-07 扫描面必须覆盖全部 module.css（守卫不能还在只看旧聚合层）', () => {
  const rels = CSS_FILES.map((f) => f.rel)
  assert.ok(rels.length >= 2, '只扫到 ' + String(rels.length) + ' 个 module.css，扫描面失效')
  assert.ok(rels.some((r) => r.endsWith('base.module.css')), 'base.module.css 不在扫描面：' + JSON.stringify(rels))
  assert.ok(rels.some((r) => /page-[\w-]*\.module\.css$/.test(r)), '没有任何 page-*.module.css 在扫描面：' + JSON.stringify(rels))
  // 反过来：每个文件都必须真的被读过（内容非空）
  const empties = CSS_FILES.filter((f) => f.raw.trim() === '').map((f) => f.rel)
  assert.deepEqual(empties, [], '这些分片读出来是空的（路径或编码问题）：' + JSON.stringify(empties))
})
