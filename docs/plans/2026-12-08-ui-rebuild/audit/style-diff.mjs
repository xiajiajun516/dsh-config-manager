#!/usr/bin/env node
/**
 * restore-style-diff —— 把「视觉差在哪」变成「改哪条 CSS 声明」。
 *
 * 为什么存在：`compare_design` 只给「差 18.7%」，不说改哪一行；前任靠看拼图猜，
 * 4.5 小时只磨出 1 屏。本工具把设计稿与还原夹具同时用 Chromium 打开，按映射表
 * （style-map.json）配对元素，逐条比 computed style，输出「选择器 / 属性 / 稿 / 实现 / 动作」。
 *
 * 用法：
 *   node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space library-page --screen library
 *   node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space environment-page --screens env-profiles,env-health,env-space
 *     多屏模式：复用**同一个 Chromium**（省掉每屏 2~3s 启动），输出一份合并清单（逐屏数字 + 去重后的唯一待改声明
 *     + 按组件聚合 + 缺/多合并 + 单屏明细折叠）。映射表的 `group` 字段决定归类：
 *     `pending`=待用户裁定的结构问题（不进待改）/ `skeleton`=全空间共用外壳 / `missing-component`=稿有实现无 /
 *     `placeholder`=两边语义不同、数字不可直接当待改。多屏时 `-md`/`-json` 产物自动加屏名后缀。
 *   … --only row.row-root 中文标签也可；--json out.json；--md out.md；--emit-map
 *
 * 只读：不写生产 CSS，不改设计稿。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const HERE = import.meta.dirname
const REPO = resolve(HERE, '../../../..')
const HARNESS_DIR = join(HERE, 'harness')

/* ---------- 参数 ---------- */
function parseArgs(argv) {
  const out = { space: 'library-page', screen: 'library', screens: null, only: null, json: null, md: null, emitMap: false, designViewport: '1280x800', settle: 300, designState: null, listStates: false, verbose: false }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--space') out.space = next()
    else if (a === '--screen') out.screen = next()
    else if (a === '--only') out.only = next()
    else if (a === '--json') out.json = next()
    else if (a === '--md') out.md = next()
    else if (a === '--emit-map') out.emitMap = true
    else if (a === '--design-viewport') out.designViewport = next()
    else if (a === '--screens') out.screens = next()
    /* 交互重放型夹具（点开弹窗 / 台账 / 预览）要等它点完才发现：默认 300ms 只够静态屏 */
    else if (a === '--settle') out.settle = Number(next())
    else if (a === '--design-state') out.designState = next()
    else if (a === '--list-states') out.listStates = true
    else if (a === '--verbose') out.verbose = true
    else if (a === '--help' || a === '-h') { console.log(readFileSync(import.meta.filename, 'utf8').split('*/')[0]); process.exit(0) }
    else throw new Error(`unknown arg: ${a}`)
  }
  return out
}

/* ---------- 属性白名单（方案 §2） ---------- */
/** 样式类属性：与内容长度无关，差异一定是「样式没对齐」。 */
const STYLE_PROPS = [
  'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
  'color', 'background-color', 'opacity',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  /* 不用 `gap` 简写：computed 会写成 `0px 10px`，与单值 `10px` 永远不等，是纯噪音。 */
  'row-gap', 'column-gap',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'box-shadow', 'display', 'align-items', 'justify-content', 'flex-direction', 'flex-wrap',
  'white-space', 'text-overflow', 'overflow', 'text-transform',
]
/** 尺寸类属性：默认只在映射表 geometry=true 的条目上比（内容差异也会改尺寸）。 */
const GEOMETRY_PROPS = ['width', 'height']
/** 布局属性：只对「容器」有意义。叶子元素（只剩文本/图标）上比这些是纯噪音：
 *  稿里的 span 作为 flex item 会被 blockify（computed display=block），
 *  实现里常写成 inline-flex —— 同一个观感，两条不同声明。 */
const LAYOUT_PROPS = new Set(['display', 'align-items', 'justify-content', 'flex-direction', 'flex-wrap', 'row-gap', 'column-gap'])
/** 字号类：对纯图标元素没有意义（稿 .lb-icobtn 里的 Arial 13.33px 是 UA 默认值，不是设计意图）。 */
const FONT_PROPS = new Set(['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'white-space', 'text-overflow', 'text-transform'])

/** 边框宽度总是要抽（用来判断「这条颜色差看不看得见」），但不一定参与比对。 */
const BORDER_WIDTHS = ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width']
/** 纯图标元素：盒模型被 width/height 钉死、内容居中，这几项差多少都不改变观感。 */
const ICON_ONLY_SKIP = new Set([...FONT_PROPS, ...BORDER_WIDTHS, 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'])

/** 按条目旗标裁剪属性表：layout / iconOnly / margins 见 style-map.json 的 note。 */
function propsForEntry(c) {
  const compare = []
  for (const p of [...STYLE_PROPS, ...(c.geometry === true ? GEOMETRY_PROPS : [])]) {
    if (LAYOUT_PROPS.has(p) && c.layout !== true) continue
    if (c.iconOnly === true && ICON_ONLY_SKIP.has(p)) continue
    if (p.startsWith('margin-') && c.margins !== true) continue
    if (p.startsWith('border-') && p.endsWith('-color') && c.geometry === true && c.borders !== true) {
      /* 保留：要按宽度判断可见性，见比较循环里的 borderZero */
    }
    compare.push(p)
  }
  return { compare, extract: [...new Set([...compare, ...BORDER_WIDTHS])] }
}

/* ---------- 值归一与比较 ---------- */
const px = (v) => {
  const m = /^(-?\d+(?:\.\d+)?)px$/.exec(v)
  return m === null ? null : Number(m[1])
}
const normColor = (v) => v.replace(/\s+/g, ' ').trim().toLowerCase()
const normFont = (v) => v.replace(/["']/g, '').split(',').map((s) => s.trim().toLowerCase()).join(',')
const normShadow = (v) => v.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * 颜色统一成 [r,g,b,a]。
 * 必须做的原因：实现的徽章用 `color-mix()`，computed 出来是 `color(srgb 0.58 0.38 0.06)`，
 * 稿是 `rgb(143, 84, 6)` —— 同一个颜色，字符串永远不等。不归一就会报一堆假「改」。
 */
function parseColor(v) {
  const s = String(v).trim().toLowerCase()
  const rgbM = /^rgba?\(([^)]+)\)$/.exec(s)
  if (rgbM !== null) {
    const parts = rgbM[1].split(/[,/\s]+/).filter(Boolean).map(Number)
    if (parts.length >= 3) return [parts[0], parts[1], parts[2], parts[3] ?? 1]
  }
  const srgbM = /^color\(srgb ([^)]+)\)$/.exec(s)
  if (srgbM !== null) {
    const parts = srgbM[1].split(/[,/\s]+/).filter(Boolean).map(Number)
    if (parts.length >= 3) return [parts[0] * 255, parts[1] * 255, parts[2] * 255, parts[3] ?? 1]
  }
  return null
}

function normalizeValue(prop, raw) {
  const v = String(raw ?? '')
  if (prop === 'font-family') return normFont(v)
  if (prop === 'box-shadow') return normShadow(v)
  if (prop.endsWith('color')) {
    const c = parseColor(v)
    if (c !== null) return `rgb(${c.slice(0, 3).map((n) => Math.round(n)).join(', ')}${c[3] < 1 ? ` / ${Number(c[3].toFixed(3))}` : ''})`
    return normColor(v)
  }
  return v.replace(/\s+/g, ' ').trim()
}

function isEqual(prop, a, b) {
  const na = normalizeValue(prop, a)
  const nb = normalizeValue(prop, b)
  if (na === nb) return true
  if (prop.endsWith('color')) {
    const ca = parseColor(a)
    const cb = parseColor(b)
    /* 通道容差 1、alpha 容差 0.02：color-mix 与 sRGB 取整会差不到 1 级，肉眼等价。 */
    if (ca !== null && cb !== null) {
      return Math.abs(ca[0] - cb[0]) <= 1 && Math.abs(ca[1] - cb[1]) <= 1 &&
        Math.abs(ca[2] - cb[2]) <= 1 && Math.abs(ca[3] - cb[3]) <= 0.02
    }
  }
  const pa = px(na)
  const pb = px(nb)
  if (pa !== null && pb !== null) return Math.abs(pa - pb) < 0.1
  return false
}

/* ---------- 抽取 ---------- */
const EXTRACT = (el, props) => {
  const cs = getComputedStyle(el)
  const out = {}
  for (const p of props) out[p] = cs.getPropertyValue(p)
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
  return { style: out, text: text.slice(0, 40), tag: el.tagName.toLowerCase(), isLeaf: el.children.length === 0 }
}

/** 设计稿槽位的**内容区**尺寸 —— 夹具页按它开视口，两边宽度才一致。 */
async function measureSlot(page) {
  return page.evaluate(() => {
    const slot = document.querySelector('[data-slot="main"]')
    if (slot === null) return null
    const cs = getComputedStyle(slot)
    const num = (v) => Number.parseFloat(v) || 0
    const rect = slot.getBoundingClientRect()
    return {
      width: Math.round(rect.width - num(cs.paddingLeft) - num(cs.paddingRight)),
      height: Math.round(rect.height - num(cs.paddingTop) - num(cs.paddingBottom)),
      raw: Math.round(rect.width) + 'x' + Math.round(rect.height),
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
    }
  })
}

/* ---------- 主流程 ---------- */
const args = parseArgs(process.argv.slice(2))
/** `--screens a,b,c` 的屏清单；单屏时回落到 `--screen`。 */
const SCREEN_NAMES = args.screens !== null
  ? args.screens.split(',').map((s) => s.trim()).filter((s) => s !== '')
  : [args.screen]
/** 多屏时给产物文件名加屏名后缀（`out/x.md` → `out/x-env-space.md`），单屏保持原样。 */
const artifactPath = (p) => (SCREEN_NAMES.length > 1 ? p.replace(/(\.[A-Za-z0-9]+)$/, `-${args.screen}$1`) : p)
const mapPath = join(HERE, 'style-map.json')
const map = JSON.parse(readFileSync(mapPath, 'utf8'))
const space = map.spaces[args.space]
if (space === undefined) throw new Error(`no such space: ${args.space}`)

/* ---------- 设计稿的多态：`[data-state]` + `[data-for]` ----------
 * 为什么必须有这一段：design 把一屏的多态写在**同一个 DOM** 里，分流是
 *   `[data-slot="main"] [data-for] { display: none; }`
 *   `[data-state="files"] [data-slot="main"] [data-for~="files"] { display: flex; }`
 * ⇒ 不设 `data-state`，所有门控块都是 `display:none`，量到的是「页面态」，
 *   而夹具打开的是「弹窗态 / 第 N 步」，两边根本不是同一个界面。
 *   `sync-restore` 的 80% 就是这么来的假数字（稿的弹窗态 520×661 从来没被测到）。
 *
 * `?state=` 查询参数**无效**（页面里没有读 URL 的脚本，实测 5 档全是同一张图），
 * 只有 `document.documentElement.dataset.state` 生效。
 * 也别照抄 `p1..p5` —— 那是别的页的 token 族，本空间的 token 从 html 自己读。
 */
function readStates(htmlText) {
  const css = new Set()
  for (const m of htmlText.matchAll(/\[data-state\s*=\s*"([^"]+)"\]/g)) css.add(m[1])
  const gated = new Set()
  for (const m of htmlText.matchAll(/data-for\s*=\s*"([^"]+)"/g)) for (const t of m[1].split(/\s+/)) if (t !== '') gated.add(t)
  const cssTokens = [...css].sort()
  const forTokens = [...gated].sort()
  /* 可用态 = 两边都出现过的 token：只有 CSS 没 data-for = 分流动了但这一档没内容；
     只有 data-for 没 CSS = 稿有内容但永远不会显示（分流缺规则，属稿的问题）。 */
  return { cssTokens, forTokens, usable: cssTokens.filter((t) => forTokens.includes(t)) }
}

/** 扫「html + 它链着的样式表」：状态分流规则有时写在外部 css（home-page 就是），只扫 html 会漏。 */
function readStatesFor(designAbsPath) {
  const base = dirname(designAbsPath)
  let text = readFileSync(designAbsPath, 'utf8')
  const cssFiles = []
  for (const m of text.matchAll(/<link[^>]+href="([^"]+\.css)"/g)) {
    const p = resolve(base, m[1])
    if (existsSync(p)) { cssFiles.push(m[1]); text += `\n${readFileSync(p, 'utf8')}` }
  }
  return { ...readStates(text), cssFiles }
}

/** `--list-states`：不起浏览器，直接从 html 文本里把态列出来（避免靠猜）。 */
if (args.listStates) {
  const rows = []
  for (const name of SCREEN_NAMES) {
    const spec = space.screens[name]
    if (spec === undefined) { rows.push(`${name}\t(style-map 里没有这个屏)`); continue }
    const st = readStatesFor(resolve(REPO, space.designDir, spec.design))
    const note = st.usable.length === 0 && st.forTokens.length > 0 ? '\t⚠ 有 data-for 但没有能命中的 [data-state] 规则（稿自身分流缺失）' : ''
    rows.push(`${name}\t可用态=[${st.usable.join(',') || '无'}]\tCSS态=[${st.cssTokens.join(',') || '无'}]\tdata-for=[${st.forTokens.join(',') || '无'}]${note}`)
  }
  console.log(rows.join('\n'))
  process.exit(0)
}

/**
 * 跑一屏。浏览器由调用方传入 —— `--screens a,b,c` 时复用**同一个** Chromium，
 * 省掉每屏 2~3s 的启动开销（12 屏从 ~40s 降到 ~10s）。
 */
async function runScreen(browser, screenName) {
args.screen = screenName
const screen = space.screens[args.screen]
if (screen === undefined) throw new Error(`no such screen: ${args.screen} in ${args.space}`)
if (screen.impl === null) throw new Error(`screen ${args.screen} has no harness page yet (style-map.screens[${args.screen}].impl = null)`)

const designUrl = pathToFileURL(resolve(REPO, space.designDir, screen.design)).href
const implUrl = pathToFileURL(join(HARNESS_DIR, screen.impl)).href
for (const [label, url] of [['design', designUrl], ['impl', implUrl]]) {
  const p = url.replace(/^file:\/\/\//, '').replace(/\//g, '\\')
  if (!existsSync(p)) throw new Error(`${label} page missing: ${p}`)
}

const entries = (args.only === null
  ? map.components
  : map.components.filter((c) => c.id === args.only || c.label.includes(args.only)))
  /* `only: ["restore"]` 的条目只在那屏比（弹窗类元素在默认屏根本不存在，
     留着会让报告永远挂着「缺」）。 */
  .filter((c) => c.only === undefined || c.only.includes(args.screen))

const [dw, dh] = args.designViewport.split('x').map(Number)
const designPage = await browser.newPage({ viewport: { width: dw, height: dh }, deviceScaleFactor: 1 })
await designPage.goto(designUrl)
/* 先把设计稿切到指定态，再量盒子：态会改内容高度，但槽位尺寸不变，所以不影响夹具视口。 */
if (args.designState !== null) {
  await designPage.evaluate((state) => { document.documentElement.dataset.state = state }, args.designState)
  await designPage.waitForTimeout(150)
}
await designPage.waitForTimeout(300)
/* 稿的 `[data-for]` 门控块：总数与当前可见数。若一个都不可见 = 正在按「页面态」比对，
   量到的不是夹具打开的那个界面 —— 这一条要作为 state-mismatch 写进报告，不许静默过去。 */
const designStateInfo = await designPage.evaluate(() => {
  const all = [...document.querySelectorAll('[data-slot="main"] [data-for]')]
  let visible = 0
  for (const el of all) {
    const s = getComputedStyle(el)
    if (s.display !== 'none' && s.visibility !== 'hidden') visible += 1
  }
  return { gated: all.length, visible, applied: document.documentElement.dataset.state ?? null }
})
const designStateTokens = readStatesFor(resolve(REPO, space.designDir, screen.design))
const slot = await measureSlot(designPage)
if (slot === null) throw new Error('design page has no [data-slot="main"]')
if (args.verbose) console.log(`slot ${slot.raw} padding=${slot.padding} → 夹具视口 ${slot.width}x${slot.height}`)

const implPage = await browser.newPage({ viewport: { width: slot.width, height: slot.height }, deviceScaleFactor: 1 })
await implPage.goto(implUrl)
await implPage.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 10000 })
await implPage.waitForTimeout(args.settle)

const props = STYLE_PROPS
const results = []
const textRows = []
const acceptedRows = []
const notes = []

/* 口径守卫（2026-12-09）：两个条件任一成立就算 state-mismatch ——
 *   ① 给了 `--design-state`，但该 token 不在稿的 data-for 集合里（切了个不存在的档）；
 *   ② 没给 `--design-state`，稿有门控块却一档都没显示（= 量到的是空壳）。
 * 都不许静默按「页面态」对比。 */
const badToken = args.designState !== null && !designStateTokens.forTokens.includes(args.designState)
const stateMismatch = badToken || (args.designState === null && designStateInfo.gated > 0 && designStateInfo.visible === 0)
if (args.designState === null && designStateInfo.gated > 0 && designStateInfo.visible === 0) {
  notes.push(`state-mismatch：稿有 ${String(designStateInfo.gated)} 个 [data-for] 门控块，当前一档都没显示 —— 这是「页面态」比对，不是夹具打开的那个界面。可用态：[${designStateTokens.usable.join(',') || '无'}]；加 --design-state <name> 重跑`)
}
if (badToken) {
  notes.push(`state-mismatch：--design-state ${args.designState} 不在稿的 data-for 集合里（可用：[${designStateTokens.forTokens.join(',') || '无'}]）`)
}

for (const c of entries) {
  /* `:visible` 是必须的：稿把一屏的 8 种状态都写在同一个 DOM 里（`[data-for]` + `display:none`），
     不过滤的话 `.lb-row` 会数到 31 个（9 个可见 + 22 个隐藏状态的），与实现的 9 个永远对不上。 */
  const dLoc = designPage.locator(`${c.design}:visible`)
  const iLoc = implPage.locator(`${c.impl}:visible`)
  const dCount = await dLoc.count()
  const iCount = await iLoc.count()
  const propsFor = propsForEntry(c)

  if (dCount === 0) { notes.push(`映射表选择器在设计稿里 0 命中：${c.id} ${c.design}（映射表要改）`); continue }
  if (iCount === 0) {
    results.push({ id: c.id, label: c.label, selector: c.design, implSelector: c.impl, property: '(元素)', design: `${dCount} 个`, impl: '0 个', action: '缺', designText: '', implText: '' })
    if (dCount > 0) notes.push(`${c.id}: 实现侧 0 命中 ${c.impl} —— 要么元素缺失，要么选择器要改`)
    continue
  }
  if (iCount > dCount) {
    results.push({ id: c.id, label: c.label, selector: c.design, implSelector: c.impl, property: '(元素数)', design: String(dCount), impl: String(iCount), action: '多', designText: '', implText: '' })
  }
  if (dCount > iCount) {
    results.push({ id: c.id, label: c.label, selector: c.design, implSelector: c.impl, property: '(元素数)', design: String(dCount), impl: String(iCount), action: '缺', designText: '', implText: '' })
  }

  const n = Math.min(dCount, iCount)
  for (let i = 0; i < n; i += 1) {
    const d = await dLoc.nth(i).evaluate(EXTRACT, propsFor.extract)
    const m = await iLoc.nth(i).evaluate(EXTRACT, propsFor.extract)
    const suffix = n > 1 ? `[${String(i)}]` : ''
    /* 文案差：**只在叶子元素上比**（容器的 textContent 是子元素文本的拼接，会重复计数），
       且忽略空白差异（稿的 HTML 有换行缩进，实现是 JSX 直出）。 */
    if (d.isLeaf && m.isLeaf) {
      const dText = d.text.replace(/\s+/g, '')
      const mText = m.text.replace(/\s+/g, '')
      if (dText !== '' && mText !== '' && dText !== mText) {
        textRows.push({ id: c.id, label: c.label, selector: `${c.design}${suffix}`, design: d.text, impl: m.text })
      }
    }
    /* 边框色差只有在**两边都没有可见边框**时才可以忽略：
       一侧有宽度且不透明才算看得见。两侧都 0 宽、或都全透明 ⇒ 纯声明差异。 */
    const borderVisible = (side) => {
      const dw = px(d.style[`border-${side}-width`]) ?? 0
      const mw = px(m.style[`border-${side}-width`]) ?? 0
      const da = parseColor(d.style[`border-${side}-color`])?.[3] ?? 0
      const ma = parseColor(m.style[`border-${side}-color`])?.[3] ?? 0
      return (dw > 0 && da > 0) || (mw > 0 && ma > 0)
    }
    for (const prop of propsFor.compare) {
      const dv = d.style[prop]
      const mv = m.style[prop]
      if (isEqual(prop, dv, mv)) continue
      if (prop.startsWith('border-') && prop.endsWith('-color') && !borderVisible(prop.split('-')[1])) continue
      /* 映射表里登记过的「刻意差异」：不改，但留档说明为什么，免得下一任又去「修」它。 */
      const accepted = (c.accept ?? []).find((a) => a.property === prop || a.property === '*')
      if (accepted !== undefined) {
        acceptedRows.push({ id: c.id, label: c.label, property: prop, design: normalizeValue(prop, dv), impl: normalizeValue(prop, mv), reason: accepted.reason })
        continue
      }
      results.push({
        id: c.id,
        label: c.label,
        selector: `${c.design}${suffix}`,
        implSelector: `${c.impl}${suffix}`,
        property: prop,
        design: normalizeValue(prop, dv),
        impl: normalizeValue(prop, mv),
        action: '改',
        designText: d.text,
        implText: m.text,
        geometry: prop === 'width' || prop === 'height',
      })
    }
  }
}

/* ---------- 基线：稿的外壳根 vs 夹具根（body 在稿里没样式，比 body 没意义） ---------- */
const implBaseline = await implPage.evaluate(() => {
  const el = document.getElementById('dsh-config-manager-root') ?? document.body
  const cs = getComputedStyle(el)
  return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, color: cs.color }
})
const designBaseline = await designPage.evaluate(() => {
  const el = document.querySelector('.dsh-app') ?? document.body
  const cs = getComputedStyle(el)
  return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, color: cs.color }
})
/** 稿声明了哪几种状态（`<meta name="dsh-states">`）；夹具当前只渲一种，差距要明写出来。 */
const designStates = await designPage.evaluate(() => {
  const meta = document.querySelector('meta[name="dsh-states"]')
  if (meta === null) return null
  const raw = meta.getAttribute('content') ?? ''
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
})

/* ---------- 报告 ---------- */
const changed = results.filter((r) => r.action === '改')
const missing = results.filter((r) => r.action === '缺')
const extra = results.filter((r) => r.action === '多')
const styleChanged = changed.filter((r) => r.geometry !== true)
const geometryChanged = changed.filter((r) => r.geometry === true)

const byComponent = new Map()
for (const r of changed) byComponent.set(r.label, (byComponent.get(r.label) ?? 0) + 1)
const ranked = [...byComponent.entries()].sort((a, b) => b[1] - a[1])

/**
 * 折叠：同一「组件 + 属性 + 稿值 + 实现值」只留一行，标命中元素数。
 * 不折叠的话 27 个元素各报一条 font-size，表就读不动了 —— 而它们要改的是同一条声明。
 */
const groups = new Map()
for (const r of changed) {
  const key = [r.id, r.property, r.design, r.impl].join('\u0000')
  const hit = groups.get(key)
  if (hit === undefined) {
    groups.set(key, { ...r, count: 1, samples: [r.selector] })
  } else {
    hit.count += 1
    if (hit.samples.length < 3 && !hit.samples.includes(r.selector)) hit.samples.push(r.selector)
  }
}
const folded = [...groups.values()].sort((a, b) => (b.count - a.count) || a.id.localeCompare(b.id))

const lines = []
lines.push(`# style-diff · ${args.space} / ${args.screen}`)
lines.push('')
lines.push(`- 设计稿：\`${space.designDir}/${screen.design}\`（视口 ${args.designViewport}，槽位 ${slot.raw}，内容区 ${slot.width}×${slot.height}）`)
lines.push(`- 实现：\`${HARNESS_DIR.replace(REPO + '\\', '')}\\${screen.impl}\`（视口 ${slot.width}×${slot.height}）`)
lines.push(`- 映射表：\`style-map.json\` ${map.components.length} 条组件 / 本屏参与 ${entries.length} 条`)
if (designStates !== null) {
  lines.push(`- 稿声明状态：${designStates.join(' / ')}`)
}
lines.push(`- 稿的 data-state：${designStateInfo.applied === null ? '**未设置（按页面态比对）**' : `\`${designStateInfo.applied}\``}（门控块 ${String(designStateInfo.gated)} 个 / 可见 ${String(designStateInfo.visible)} 个；可用态：[${designStateTokens.usable.join(',') || '无'}]）${stateMismatch ? ' ⚠ **state-mismatch**' : ''}`)
lines.push('')
lines.push(`**「改」${changed.length} 行**（样式 ${styleChanged.length} / 尺寸 ${geometryChanged.length}），折叠成 **${folded.length} 条待改声明** · 缺 ${missing.length} · 多 ${extra.length} · 文案 ${textRows.length} · ✓ 未列`)
lines.push('')
if (ranked.length > 0) {
  lines.push('按组件聚合（先改行数最多的，44 屏同时受益）：')
  lines.push('')
  lines.push('| 组件 | 改 |')
  lines.push('| --- | --- |')
  for (const [label, count] of ranked) lines.push(`| ${label} | ${count} |`)
  lines.push('')
}
lines.push('## 待改声明（折叠后）')
lines.push('')
lines.push('| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |')
lines.push('| --- | --- | --- | --- | --- | --- |')
const cell = (v) => String(v).replace(/\|/g, '\\|')
for (const g of folded) {
  lines.push(`| ${cell(g.label)} | ${cell(g.property)} | ${cell(g.design)} | ${cell(g.impl)} | ${g.count} | \`${cell(g.samples[0])}\` |`)
}
if (textRows.length > 0) {
  const seenText = new Map()
  for (const r of textRows) {
    const key = `${r.id}\u0000${r.design}\u0000${r.impl}`
    if (!seenText.has(key)) seenText.set(key, { ...r, count: 1 })
    else seenText.get(key).count += 1
  }
  lines.push('')
  lines.push('## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）')
  lines.push('')
  lines.push('| 组件 | 稿 | 实现 | 命中 | 选择器 |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const r of seenText.values()) lines.push(`| ${cell(r.label)} | ${cell(r.design)} | ${cell(r.impl)} | ${r.count} | \`${cell(r.selector)}\` |`)
}
if (missing.length > 0 || extra.length > 0) {
  lines.push('')
  lines.push('## 缺 / 多（元素数不一致）')
  lines.push('')
  lines.push('| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const r of [...missing, ...extra]) {
    lines.push(`| \`${cell(r.selector)}\` | \`${cell(r.implSelector)}\` | ${cell(r.design)} | ${cell(r.impl)} | ${r.action} |`)
  }
}
if (acceptedRows.length > 0) {
  const seen = new Map()
  for (const r of acceptedRows) {
    const key = `${r.id}\u0000${r.property}`
    if (!seen.has(key)) seen.set(key, { ...r, count: 1 })
    else seen.get(key).count += 1
  }
  lines.push('')
  lines.push('## 刻意差异（不改，理由在映射表 accept 字段）')
  lines.push('')
  lines.push('| 组件 | 属性 | 稿 | 实现 | 命中 | 为什么保留 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  for (const r of seen.values()) lines.push(`| ${cell(r.label)} | ${cell(r.property)} | ${cell(r.design)} | ${cell(r.impl)} | ${r.count} | ${cell(r.reason)} |`)
}
lines.push('')
lines.push(`基线（继承源）：稿 .dsh-app ${designBaseline.fontFamily} / ${designBaseline.fontSize} / lh ${designBaseline.lineHeight} / ${designBaseline.color}`)
lines.push(`　　　　　　　　　实现 #dsh-config-manager-root ${implBaseline.fontFamily} / ${implBaseline.fontSize} / lh ${implBaseline.lineHeight} / ${implBaseline.color}`)
if (notes.length > 0) {
  lines.push('')
  lines.push('## 映射表待修')
  for (const note of notes) lines.push(`- ${note}`)
}
const md = lines.join('\n')

if (args.md !== null) {
  mkdirSync(dirname(resolve(artifactPath(args.md))), { recursive: true })
  writeFileSync(artifactPath(args.md), md)
}
if (args.json !== null) {
  mkdirSync(dirname(resolve(artifactPath(args.json))), { recursive: true })
  writeFileSync(artifactPath(args.json), JSON.stringify({ space: args.space, screen: args.screen, slot, designBaseline, implBaseline, designState: args.designState, stateMismatch, designStateInfo, designStateTokens, counts: { changed: changed.length, style: styleChanged.length, geometry: geometryChanged.length, missing: missing.length, extra: extra.length, folded: folded.length, accepted: acceptedRows.length }, entries, folded, accepted: acceptedRows, results, notes }, null, 2))
}
if (args.emitMap) {
  const mapMd = []
  mapMd.push('| 稿选择器 | 实现选择器 | 组件 | 尺寸比对 | 备注 |')
  mapMd.push('| --- | --- | --- | --- | --- |')
  for (const c of map.components) mapMd.push(`| \`${cell(c.design)}\` | \`${cell(c.impl)}\` | ${cell(c.label)} | ${c.geometry === true ? '是' : '否'} | ${cell(c.note ?? '')} |`)
  writeFileSync(join(HERE, 'style-map.generated.md'), mapMd.join('\n') + '\n')
}
return {
  screen: screenName,
  md,
  changed: changed.length,
  style: styleChanged.length,
  geometry: geometryChanged.length,
  missing,
  extra,
  folded,
  textRows,
  accepted: acceptedRows,
  entries,
  designState: args.designState,
  stateMismatch,
  designStateInfo,
}
}

/* ---------- 多屏汇总（`--screens`）----------
   一份清单：每屏一行数字 + 去重后的唯一待改声明 + 按组件聚合 + 缺/多合并。
   去重键 = `组件 id|属性`：同一组件同一属性在 12 屏各命中一次，只算一条。
   映射表里的 `group` 字段把它单独归类（`pending` = 待用户裁定的结构问题，不进待改；`skeleton` = 公共骨架）。 */
function rollup(runs, a) {
  const labelOf = new Map()
  for (const r of runs) for (const e of r.entries) labelOf.set(e.label, e)
  const groupOf = (label) => labelOf.get(label)?.group ?? null

  const uniq = new Map()
  for (const r of runs) {
    for (const g of r.folded) {
      const key = `${g.label}\u0000${g.property}`
      if (!uniq.has(key)) uniq.set(key, { ...g, screens: new Set() })
      uniq.get(key).screens.add(r.screen)
    }
  }
  const pick = (pred) => [...uniq.values()].filter(pred).length
  const G = (u) => groupOf(u.label)
  const bucket = { pending: 0, skeleton: 0, 'missing-component': 0, placeholder: 0, real: 0 }
  for (const u of uniq.values()) {
    const g = G(u)
    if (g === 'pending' || g === 'skeleton' || g === 'missing-component' || g === 'placeholder') bucket[g] += 1
    else bucket.real += 1
  }
  const pending = bucket.pending
  const skeleton = bucket.skeleton
  const real = bucket.real

  const gapKey = new Map()
  for (const r of runs) {
    for (const g of [...r.missing, ...r.extra]) {
      const key = `${g.selector}\u0000${g.action}`
      if (!gapKey.has(key)) gapKey.set(key, { ...g, screens: new Set() })
      gapKey.get(key).screens.add(r.screen)
    }
  }
  const textKey = new Map()
  for (const r of runs) for (const t of r.textRows) textKey.set(`${t.label}\u0000${t.design}\u0000${t.impl}`, t)

  const byLabel = new Map()
  for (const u of uniq.values()) byLabel.set(u.label, (byLabel.get(u.label) ?? 0) + 1)

  const cell = (v) => String(v).replace(/\|/g, '\\|')
  const out = []
  out.push(`# style-diff · ${a.space} / ${String(runs.length)} 屏（一次启动）`)
  out.push('')
  out.push(`- 屏：${runs.map((r) => `\`${r.screen}\``).join(' / ')}`)
  out.push(`- 映射表：\`style-map.json\`（本批参与 ${String(new Set(runs.flatMap((r) => r.entries.map((e) => e.label))).size)} 个组件）`)
  out.push('')
  out.push('## 逐屏')
  out.push('')
  out.push('| 屏 | 「改」行 | 折叠 | 缺 | 多 | 文案 | 稿态 |')
  out.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const r of runs) out.push(`| \`${r.screen}\` | ${r.changed} | ${r.folded.length} | ${r.missing.length} | ${r.extra.length} | ${r.textRows.length} | ${r.designState === null ? '页面态' : `\`${r.designState}\``}${r.stateMismatch === true ? ' ⚠' : ''} |`)
  out.push(`| **合计（未去重）** | **${runs.reduce((s, r) => s + r.changed, 0)}** | **${runs.reduce((s, r) => s + r.folded.length, 0)}** | ${runs.reduce((s, r) => s + r.missing.length, 0)} | ${runs.reduce((s, r) => s + r.extra.length, 0)} | ${runs.reduce((s, r) => s + r.textRows.length, 0)} |`)
  out.push('')
  const mism = runs.filter((r) => r.stateMismatch === true).map((r) => `\`${r.screen}\``)
  if (mism.length > 0) {
    out.push(`> ⚠ **state-mismatch（${String(mism.length)} 屏）**：${mism.join(' / ')} —— 稿有 \`[data-for]\` 门控块但当前一档都没显示，这些屏比的是「页面态」，与夹具打开的那个界面不是同一个。加 \`--design-state <name>\` 重跑；可用态用 \`--list-states\` 查。`)
    out.push('')
  }
  out.push(`**去重后唯一待改声明 ${String(uniq.size)} 条**：真待改 **${String(real)}** · 待定(pending) ${String(pending)} · 骨架 ${String(skeleton)} · 缺组件 ${String(bucket['missing-component'])} · 映射占位 ${String(bucket.placeholder)}`)
  out.push('')
  out.push('> 归类说明：`待改` = 同语义元素、改 CSS 就能对齐；`pending` = 等用户裁定的结构问题（不进待改）；`骨架` = 全空间共用的外壳，改 1 处全空间受益；`缺组件` = 稿有而实现没有，需单独立项；`映射占位` = 两边元素语义不同，比出来的数字不可直接当待改。')
  out.push('')
  out.push('## 按组件（唯一声明数）')
  out.push('')
  out.push('| 组件 | 唯一声明 | 归类 | 命中屏 |')
  out.push('| --- | --- | --- | --- |')
  for (const [label, count] of [...byLabel.entries()].sort((x, y) => y[1] - x[1])) {
    const g = groupOf(label)
    const screens = [...uniq.values()].filter((u) => u.label === label).flatMap((u) => [...u.screens])
    const tag = g === 'pending' ? '**待定**'
      : g === 'skeleton' ? '骨架'
        : g === 'missing-component' ? '缺组件'
          : g === 'placeholder' ? '映射占位'
            : '待改'
    out.push(`| ${cell(label)} | ${count} | ${tag} | ${String(new Set(screens).size)} |`)
  }
  out.push('')
  out.push('## 缺 / 多（跨屏合并）')
  out.push('')
  out.push('| 选择器 | 稿 | 实现 | 动作 | 屏 |')
  out.push('| --- | --- | --- | --- | --- |')
  for (const g of gapKey.values()) out.push(`| \`${cell(g.selector)}\` | ${cell(g.design)} | ${cell(g.impl)} | ${g.action} | ${g.screens.size} |`)
  if (textKey.size > 0) {
    out.push('')
    out.push(`## 文案差（${String(textKey.size)} 组不同，改文案不改 CSS）`)
    out.push('')
    out.push('| 组件 | 稿 | 实现 |')
    out.push('| --- | --- | --- |')
    for (const t of textKey.values()) out.push(`| ${cell(t.label)} | ${cell(t.design)} | ${cell(t.impl)} |`)
  }
  out.push('')
  out.push('## 单屏明细')
  for (const r of runs) {
    out.push('')
    out.push(`<details><summary><code>${r.screen}</code> 全文</summary>`)
    out.push('')
    out.push(r.md)
    out.push('</details>')
  }
  return out.join('\n')
}

/* ---------- 驱动：单屏走原路径，多屏复用同一个 Chromium ---------- */
const browser = await chromium.launch()
const runs = []
for (const name of SCREEN_NAMES) runs.push(await runScreen(browser, name))
await browser.close()

process.stdout.write((runs.length === 1 ? runs[0].md : rollup(runs, args)) + '\n')
