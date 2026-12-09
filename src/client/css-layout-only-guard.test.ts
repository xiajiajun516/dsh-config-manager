/**
 * css-layout-only-guard — 「页面外壳只准写布局」的**源级执行者**。
 *
 * 为什么需要它：564px 画布下页面外壳最容易长成「顺手也调个颜色/字号」，
 * 于是同一套视觉在页面与组件里各写一遍（实测 §3/§5 各有 3 套徽章实现）。
 * 本守卫把「页面外壳只准写布局」变成红灯。
 *
 * **类清单必须推导，不能写死**：页面外壳类 = 4 个页面入口组件的 `css.*` 引用
 * 减去 `src/client/common/**` 的引用（共享原语要写颜色，不算页面外壳）。
 * 写死清单会在下一次重构后静默失效——那是比违规更糟的失效（同 scale-07 的教训）。
 *
 * 四组（依据 docs/plans/2026-12-08-ui-rebuild/page-shell-triage.md）：
 *   A 真外壳   → `LAYOUT_ONLY`：禁颜色/字号/行高/圆角/阴影/动效 + 控件档高度。**起步违规必须是 0**
 *   B 应换原语 → 移出白名单、不判（它们是控件，要交给 `common/ui.tsx` 的原语）
 *   C 排版块   → 允许 `font-*` / `line-height`，禁 `color` / `background*` / `border-radius`。记基线、只许降
 *   D 容器底色 → 允许 `background*` / `border-radius` / `min-height`，禁 `color` / `font-*`。记基线、只许降
 *
 * 基线口径照抄 `css-scale-guard` 的 `SPACING_EXEMPT` / `css-token-guard` 的 `TSX_STYLE_WHITELIST`：
 * 登记当前值 + 断言不得增加；某类的某个维度降到 0 就把那个键删掉（死条目由 t-03 抓）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
const CLIENT = path.join(ROOT, 'src/client')
const CSS_PATH = path.join(CLIENT, 'config-manager.module.css')
const CSS = fs.readFileSync(CSS_PATH, 'utf8')

/** 去注释但保留行结构（换行留下，便于报行号）。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

interface Rule { selector: string; line: number; decls: { prop: string; value: string }[] }

/** 解析出全部叶子规则（`@media` 内层也算），带行号与声明。 */
function parseRules(css: string): Rule[] {
  const out: Rule[] = []
  const stack: { at: boolean; selector?: string; line?: number; decls?: Rule['decls'] }[] = []
  let buf = ''
  let line = 1
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '\n') { line++; continue }
    if (ch === '{') {
      const selector = buf.trim().replace(/\s+/g, ' ')
      buf = ''
      if (selector.startsWith('@')) { stack.push({ at: true }); continue }
      stack.push({ at: false, selector, line, decls: [] })
      continue
    }
    if (ch === '}') {
      const top = stack.pop()
      if (top && !top.at && top.selector && top.line !== undefined && top.decls) {
        out.push({ selector: top.selector, line: top.line, decls: top.decls })
      }
      buf = ''
      continue
    }
    if (ch === ';') {
      const top = stack[stack.length - 1]
      if (top && !top.at && top.decls) {
        const d = buf.trim()
        const k = d.indexOf(':')
        if (k > 0) top.decls.push({ prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim() })
      }
      buf = ''
      continue
    }
    buf += ch
  }
  return out
}

/** 一个文件里 `css.<name>` 的引用集合（也认 `css['name']`）。 */
function cssRefsOf(file: string): Set<string> {
  if (!fs.existsSync(file)) return new Set()
  const src = fs.readFileSync(file, 'utf8')
  const set = new Set<string>()
  for (const m of src.matchAll(/\bcss\.([A-Za-z_][\w]*)/g)) set.add(m[1] as string)
  for (const m of src.matchAll(/\bcss\[\s*['"`]([A-Za-z_][\w]*)['"`]\s*\]/g)) set.add(m[1] as string)
  return set
}

/** 递归收集 `.tsx`（跳过 `*.test.tsx`：测试夹具里的类名不是页面外壳）。 */
function collectTsx(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) { collectTsx(full, out); continue }
    if (e.name.endsWith('.tsx') && !e.name.endsWith('.test.tsx')) out.push(full)
  }
  return out
}

/**
 * 页面入口组件（推导的种子）。
 *
 * 2026-12-09：`SyncPanel` 体量下沉后，同步页的**渲染段**也必须是种子 ——
 * 否则「把一段 JSX 搬进同目录的另一个文件」就能让那些类掉出 `PAGE_SHELL`，
 * 页面外壳守卫会静默缩小保护面（`categoryDesc` / `warnList` 就是这样掉出去的）。
 * 加种子只会**扩大**守卫面，不会放宽任何判定。
 */
const PAGE_ENTRIES = [
  'home/HomePanel.tsx',
  'library/LibraryPanel.tsx',
  'sync/views/SyncPanel.tsx',
  'sync/cards/SyncChannelCard.tsx',
  'sync/views/SyncPushDialogs.tsx',
  'environment/EnvironmentPanel.tsx',
] as const

/**
 * 推导页面外壳类：页面入口引用 − `common/**` 引用。
 * 理由：页面入口会直接引用共享原语（`iconBtn` / `input` / `card`），
 * 原语自己必须能写颜色，所以把它们减掉，剩下的才是「只为页面排布服务」的类。
 */
const PAGE_SHELL: ReadonlySet<string> = (() => {
  const page = new Set<string>()
  for (const rel of PAGE_ENTRIES) {
    const abs = path.join(CLIENT, rel)
    assert.ok(fs.existsSync(abs), `页面入口组件不存在：${rel}（推导失效，守卫必须红而不是静默跳过）`)
    for (const c of cssRefsOf(abs)) page.add(c)
  }
  const shared = new Set<string>()
  for (const f of collectTsx(path.join(CLIENT, 'common'))) for (const c of cssRefsOf(f)) shared.add(c)
  return new Set([...page].filter((c) => !shared.has(c)))
})()

/** 只禁「视觉」的判据；`height` 单列，只看是否命中控件档。 */
const BAN_VISUAL = ['color', 'background', 'background-color', 'background-image', 'border-radius', 'box-shadow', 'transition', 'animation'] as const
const BAN_FONT = ['font-size', 'font-weight', 'font-family', 'line-height'] as const
const CONTROL_TIER = new Set(['24px', '28px', '32px']) // --cm-h-sm/md/lg，DESIGN.md:211

type Group = 'A' | 'B' | 'C' | 'D'
interface Entry { group: Group; reason: string; base?: Record<string, number> }

/**
 * 例外表：**B / C / D 三组**，每条带理由与基线。
 *
 * A 组故意不在此表——它由「PAGE_SHELL 减去本表成员」推导出来，所以新增页面外壳类
 * 会自动进 A 组受 LAYOUT_ONLY 约束，不需要改这份表。
 */
const EXCEPTIONS: Record<string, Entry> = {
  // ── B：应换原语（控件），不判布局-only。换完之后从这里删条目 ──
  libraryFilter: { group: 'B', reason: '筛选 chip：height 24px + 三态，该用 Chip（需扩 active/size）' },
  libraryFilterCount: { group: 'B', reason: 'Chip 内的计数文本，跟父色继承' },
  librarySearch: { group: 'B', reason: '搜索框：height 28px + input 底，该用 Field + .input' },
  librarySort: { group: 'B', reason: '排序选择器：height 30px→28，该用 Select' },
  statHealthAction: { group: 'B', reason: '动作按钮：ghost 配方，该用 Button ghost sm' },
  activityRowAction: { group: 'B', reason: '行内动作：accent tint，该用 IconButton / Button ghost' },
  statSeg: { group: 'B', reason: '分段条：三态，该用 Segmented（需加 item dim）' },
  statSegDim: { group: 'B', reason: '分段条的降权项，并入 Segmented item dim' },
  statValueSkeleton: { group: 'B', reason: '骨架块：height 12 + r-1，该用 Skeleton' },
  activityBadge: { group: 'B', reason: '徽章：只有 line-height，该用 Badge' },
  activityEmpty: { group: 'B', reason: '空态：该用 Empty（需加 desc）' },
  formError: { group: 'B', reason: '行内表单错误：该用 Field 的 error 槽（需加 error prop）' },

  // ── C：排版块。允许 font-* / line-height，禁 color / background* / border-radius ──
  // 注意：C 组里有 4 个类当前**零违规**（只写字号、没有 color）——它们仍必须登记在这里，
  // 否则会掉回 A 组被 LAYOUT_ONLY 判死。base 为空对象即「已合规，但允许字号」。
  activityHead: { group: 'C', reason: '列头排版（fs/lh 保留）', base: { color: 1 } },
  activityKind: { group: 'C', reason: '类别文字', base: { color: 1 } },
  activityResultOk: { group: 'C', reason: '结果文字', base: { color: 1 } },
  activityRow: { group: 'C', reason: '活动行（只写字号，已合规）', base: {} },
  activitySummary: { group: 'C', reason: '摘要（mono）', base: { color: 1 } },
  activityTime: { group: 'C', reason: '时间戳（mono）', base: { color: 1 } },
  activityTitle: { group: 'C', reason: '行标题', base: { color: 1 } },
  categoryDesc: { group: 'C', reason: '分类说明', base: { color: 1 } },
  cellMeta: { group: 'C', reason: '行内次要元信息', base: { color: 1 } },
  detailLines: { group: 'C', reason: '明细行（只写字号，已合规）', base: {} },
  envPage: { group: 'C', reason: '环境页内容根：稿把 13px/19.5 行高写在这层（night-env.md §十四 组 A）；本类只写字号/行高/内距，无 color/background/圆角', base: {} },
  kvKey: { group: 'C', reason: '键值行的键', base: { color: 1 } },
  kvRow: { group: 'C', reason: '键值行（只写字号，已合规）', base: {} },
  libraryCount: { group: 'C', reason: '计数文字', base: { color: 1 } },
  profileRowHeader: { group: 'C', reason: '档案行头（只写字号，已合规）', base: {} },
  profileRowMeta: { group: 'C', reason: '档案行元信息', base: { color: 1 } },
  statHealth: { group: 'C', reason: '健康摘要标题', base: { color: 1 } },
  warnList: { group: 'C', reason: '警告列表', base: { color: 1 } },

  // ── D：容器状态底色。允许 background* / border-radius / min-height，禁 color / font-* ──
  libraryFilters: { group: 'D', reason: '筛选条容器底（分区色）' },
  profileRow: { group: 'D', reason: '行容器 + 选中态底' },
  profileRowMain: { group: 'D', reason: '可点行主体 + 选中色', base: { color: 2, 'font-weight': 1 } },
  statStrip: { group: 'D', reason: '统计条：三态底色 + 视觉高度 32px', base: { controlHeight: 1 } },
}

/** 某组某类允许的声明性质。 */
function violationsOf(group: Group, decls: Rule['decls']): Record<string, number> {
  const out: Record<string, number> = {}
  const bump = (k: string): void => { out[k] = (out[k] ?? 0) + 1 }
  for (const d of decls) {
    if (group === 'A') {
      if ((BAN_VISUAL as readonly string[]).includes(d.prop)) bump(d.prop)
      else if ((BAN_FONT as readonly string[]).includes(d.prop)) bump(d.prop)
      else if (/^(min-|max-)?height$/.test(d.prop) && CONTROL_TIER.has(d.value)) bump('controlHeight')
    } else if (group === 'C') {
      if (['color', 'background', 'background-color', 'background-image', 'border-radius'].includes(d.prop)) bump(d.prop)
    } else if (group === 'D') {
      if (d.prop === 'color') bump(d.prop)
      else if ((BAN_FONT as readonly string[]).includes(d.prop)) bump(d.prop)
      else if (/^(min-|max-)?height$/.test(d.prop) && CONTROL_TIER.has(d.value)) bump('controlHeight')
    }
  }
  return out
}

/** 全量分析：返回 类 → 违规计数（只统计「规则里全部类都在 PAGE_SHELL 内」的规则）。 */
function analyse(css: string): { byClass: Map<string, Record<string, number>>; lineOf: Map<string, number[]> } {
  const rules = parseRules(stripComments(css))
  const byClass = new Map<string, Record<string, number>>()
  const lineOf = new Map<string, number[]>()
  for (const r of rules) {
    const classes = [...new Set([...r.selector.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1] as string))]
    if (classes.length === 0) continue
    if (!classes.every((c) => PAGE_SHELL.has(c))) continue
    for (const c of classes) {
      const group: Group = EXCEPTIONS[c]?.group ?? 'A'
      if (group === 'B') continue
      const v = violationsOf(group, r.decls)
      if (Object.keys(v).length === 0) continue
      const acc = byClass.get(c) ?? {}
      for (const [k, n] of Object.entries(v)) acc[k] = (acc[k] ?? 0) + n
      byClass.set(c, acc)
      const lines = lineOf.get(c) ?? []
      lines.push(r.line)
      lineOf.set(c, lines)
    }
  }
  return { byClass, lineOf }
}

const fmt = (m: Map<string, Record<string, number>>): string =>
  [...m.entries()].sort().map(([c, v]) => `  .${c} → ${Object.entries(v).map(([k, n]) => `${k}×${n}`).join(', ')}`).join('\n')

/* ================================================================ 断言 */

test('layout-01 推导本身有效（页面外壳类必须真的被推导出来）', () => {
  assert.ok(PAGE_SHELL.size >= 40, `页面外壳类只有 ${PAGE_SHELL.size} 个，疑似推导失效（应 ≥40）`)
  // 反向：几个必然在页面外壳里的类必须命中，否则说明减法减过头了
  for (const must of ['viewBody', 'activityRows', 'libraryFilters', 'snapshotList']) {
    assert.ok(PAGE_SHELL.has(must), `推导漏掉了 ${must}——页面入口引用 − common 引用的算法可能已失效`)
  }
  // 反向：共享原语不许被算成页面外壳
  for (const notShell of ['button', 'input', 'card', 'badge', 'statusDot']) {
    assert.ok(!PAGE_SHELL.has(notShell), `${notShell} 是共享原语，不该进页面外壳（减法失效）`)
  }
})

test('layout-02 A 组（真外壳）零违规——这是唯一现在就要求清零的一组', () => {
  const { byClass, lineOf } = analyse(CSS)
  const offenders = [...byClass.entries()].filter(([c]) => (EXCEPTIONS[c]?.group ?? 'A') === 'A')
  assert.deepEqual(
    offenders.map(([c]) => `.${c} L${(lineOf.get(c) ?? []).join(',')} ${JSON.stringify(byClass.get(c))}`),
    [],
    '页面外壳里出现了视觉声明 —— 颜色/字号/行高/圆角/阴影/动效归组件，控件档高度归原语：\n' + fmt(new Map(offenders)),
  )
})

test('layout-03 C/D 组违规数不得超过登记基线（棘轮：只许降；键集必须与实测一致）', () => {
  const { byClass } = analyse(CSS)
  const offenders: string[] = []
  for (const [cls, entry] of Object.entries(EXCEPTIONS)) {
    if (entry.group !== 'C' && entry.group !== 'D') continue
    const actual = byClass.get(cls) ?? {}
    const base = entry.base ?? {}
    // ① 不得增长
    for (const [dim, n] of Object.entries(actual)) {
      const allowed = base[dim] ?? 0
      if (n > allowed) offenders.push(`.${cls} 的 ${dim}：${n} > 基线 ${allowed}（${entry.reason}）`)
    }
    // ② 基线不得过期：某个维度已清零就必须把这个键删掉（否则基线变成免死金牌）
    for (const dim of Object.keys(base)) {
      if ((actual[dim] ?? 0) === 0) offenders.push(`.${cls} 的 ${dim} 已清零，请从 base 删掉这个键（棘轮要跟着降）`)
    }
  }
  assert.deepEqual(offenders, [], 'C/D 组基线与实测不一致（增长要修代码，清零要下调基线）：\n' + offenders.join('\n'))
})

test('layout-04 例外表无死条目（每条都必须仍是页面外壳类）', () => {
  const dead: string[] = []
  for (const [cls, entry] of Object.entries(EXCEPTIONS)) {
    if (!PAGE_SHELL.has(cls)) dead.push(`.${cls}（${entry.group}）已不在页面外壳类里（换原语/改名了？删掉这条）`)
  }
  // A 组是「PAGE_SHELL − 例外表」推导出来的，所以例外表不许把 A 组类也列进去
  const overlap = Object.keys(EXCEPTIONS).filter((c) => !PAGE_SHELL.has(c))
  assert.deepEqual(overlap, [], '这些例外类不在页面外壳里，条目已死：' + overlap.join(', '))
  assert.deepEqual(dead, [], '例外表有死条目：\n' + dead.join('\n'))
  // 反向自检：A 组必须非空（否则「A 组零违规」这条会因为没有对象而永远绿）
  const aGroup = [...PAGE_SHELL].filter((c) => EXCEPTIONS[c] === undefined)
  assert.ok(aGroup.length >= 20, `A 组只剩 ${aGroup.length} 个类，疑似例外表吃太多（应 ≥20）`)
})

test('layout-05 反自检：注入视觉声明必须抓到，注入合法布局高度不得误报', () => {
  // ① 往一个 A 组类注入 color / font-size → 必红
  const withColor = CSS.replace(/(\n\.viewBody\s*\{)/, '$1\n  color: red;')
  assert.notEqual(withColor, CSS, '注入锚点失效（.viewBody 规则不在了？）')
  const hitA = analyse(withColor).byClass.get('viewBody')
  assert.ok(hitA?.color === 1, '注入的 color 必须被 A 组抓到：' + JSON.stringify(hitA))

  // ② 注入控件档高度 → 必红
  const withControl = CSS.replace(/(\n\.viewBody\s*\{)/, '$1\n  height: 28px;')
  const hitH = analyse(withControl).byClass.get('viewBody')
  assert.ok(hitH?.controlHeight === 1, '注入的 height:28px 必须被控件档判据抓到：' + JSON.stringify(hitH))

  // ③ 注入布局档高度 → 必须**不**被误报（否则规则会被「连布局高度一起判红」废掉）
  const withLayoutH = CSS.replace(/(\n\.viewBody\s*\{)/, '$1\n  height: 44px;')
  assert.equal(analyse(withLayoutH).byClass.get('viewBody'), undefined, 'height:44px 是布局档，不该被判违规')

  // ④ C 组注入 background → 必红（C 允许字号、禁底色）
  const withBg = CSS.replace(/(\n\.cellMeta\s*\{)/, '$1\n  background: red;')
  assert.notEqual(withBg, CSS, '注入锚点失效（.cellMeta 规则不在了？）')
  assert.ok(analyse(withBg).byClass.get('cellMeta')?.background === 1, 'C 组注入的 background 必须被抓到')
})
