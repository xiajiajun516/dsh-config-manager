/**
 * css-token-guard — 语义 token 层的**源级执行者**（UI v3 §4.1）。
 *
 * 规则：四态与主色**只能**在 \`--cm-*\` 定义行里引用 \`--dsw-*\`；组件规则一律消费 \`--cm-*\`。
 * 为什么需要它：v2 里 140 处 \`--dsw-alias-state-*\` / \`--dsw-alias-button-info-*\` 直接散落在
 * 4957 行样式里，四态语义各写各的（Badge / Banner / StatusDot / 第二套徽章 / choiceCard 五份实现）——
 * 改一次语义要扫全文件。中间层建立后必须有人守着它不被绕过。
 *
 * 结构类 token（label / border / bg / hover / input / font）**不受约束**：它们语义稳定、直用更短。
 *
 * 2026-11（tech-debt #11）：覆盖面从 `*.module.css` 扩到 **TSX 内联样式** —— 此前把样式写进
 * `style={{ … }}` 就绕开了全部守卫（裸 `var(--dsw-*)`、越界字号、硬编码间距都写在 TSX 里）。
 * 现由 tsx-01 扫 src/client 下全部 TSX；豁免表 `TSX_STYLE_WHITELIST` 逐条登记「哪个文件、哪条规则、
 * 还剩几处、为什么留下」—— 数量只许减不许增，清干净后条目必须一起删（tsx-02 反向自检抓死条目）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBundledCss } from '../../scripts/css-bundle.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'))

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 必须**只在定义行**出现的 \`--dsw-*\` 语义 token（值 = 出现次数上限 1）。 */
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

/** token 定义行：\`--cm-xxx: var(--dsw-...)\`。 */
const DEF_LINE = /^\s*--cm-[\w-]+\s*:\s*var\(--dsw-/

/** \`--cm-*\` 层必须存在的语义 token（删掉任何一个都说明层被拆了）。 */
const REQUIRED_CM = [
  '--cm-accent', '--cm-accent-hover', '--cm-ok', '--cm-info', '--cm-warn', '--cm-error',
  '--cm-fs-meta', '--cm-fs-table', '--cm-fs-base', '--cm-fs-title',
  '--cm-r-1', '--cm-r-2', '--cm-r-3',
  '--cm-z-task', '--cm-z-modal', '--cm-z-pop', '--cm-z-toast',
]

const STRIPPED = stripComments(CSS)

/**
 * `--dsw-*` 的**唯一允许出现方式**（2026-12-09 阶段 6.3 收紧）。
 *
 * 白名单只有一条：`--dsw-font-family`。它在 `body` 上定义字体栈 —— 宿主没有对应的语义层
 * （字体栈不是颜色/表面 token），造一个 `--cm-font-family` 只是把同一个值抄一遍。
 *
 * 收紧前这条守卫只管 `GUARDED_DSW` 那 6 个四态/主色 token；实测组件规则里直用
 * `var(--dsw-*)` 有 **371 处**，绕过中间层。收紧后任何直用都会红。
 */
const DSW_EXEMPT = new Set(['--dsw-font-family'])

/** 收集所有**组件规则里**（非 `--cm-*` 定义行）的 `var(--dsw-*)` 引用。 */
function dswDirectUses(css: string): { tok: string; line: number; text: string }[] {
  const out: { tok: string; line: number; text: string }[] = []
  css.split('\n').forEach((line, i) => {
    if (/--cm-[\w-]+\s*:/.test(line)) return   // 定义行 = 正常中转
    for (const m of line.matchAll(/var\((--dsw-[\w-]+)/g)) {
      const tok = m[1]
      if (tok === undefined || DSW_EXEMPT.has(tok)) continue
      out.push({ tok, line: i + 1, text: line.trim().slice(0, 90) })
    }
  })
  return out
}

test('token-01 全部 --dsw-* 只许出现在 --cm-* 定义行（唯一例外 --dsw-font-family）', () => {
  const violations = dswDirectUses(STRIPPED).map((u) => 'L' + String(u.line) + ' ' + u.tok + '：' + u.text)
  assert.deepEqual(violations, [], '组件规则必须消费 --cm-*（收口见 DESIGN.md §3）：\n' + violations.join('\n'))
})

test('token-01b 反自检：注入一处组件规则里的 var(--dsw-alias-label-primary) 必须被抓到', () => {
  const mutated = STRIPPED.replace('.section {', '.section {\n  color: var(--dsw-alias-label-primary);')
  assert.notEqual(mutated, STRIPPED, '注入锚点失效（.section { 不在文件里？）')
  const caught = dswDirectUses(mutated).filter((u) => u.tok === '--dsw-alias-label-primary')
  assert.ok(caught.length > 0, '注入的直用必须被抓到')
  // 例外必须真的被放过
  assert.equal(dswDirectUses(STRIPPED).some((u) => u.tok === '--dsw-font-family'), false, '例外 token 被误报')
})

test('token-02 每个受约束的 --dsw-* 语义 token 仍被定义且只出现在定义行（不漂移、不失效）', () => {
  for (const tok of GUARDED_DSW) {
    // 判定口径（2026-10-17 对齐原生时放宽「恰好一次」）：既要 ≥1 次
    // —— token 被悄悄删掉会让整条 --cm-* 链解析成无效值（--cm-info 曾经就是这样），
    // 也要每次都在定义行（裸用由 token-01 报错）。允许两个语义名指向同一个原生 token。
    const lines = STRIPPED.split(String.fromCharCode(10)).filter((line) => line.includes(tok))
    assert.ok(lines.length >= 1, tok + ' 在本文件里已不存在（删掉它时忘了同步本表？）')
    const offDef = lines.filter((line) => !DEF_LINE.test(line))
    assert.deepEqual(offDef, [], tok + ' 出现在非定义行：' + JSON.stringify(offDef))
  }
})

test('token-03 --cm-* 层必须完整（语义 + 字号 + 圆角 + 层级）', () => {
  for (const tok of REQUIRED_CM) {
    assert.ok(new RegExp('\\s' + tok.replace(/[-]/g, '\\-') + '\\s*:').test(STRIPPED), tok + ' 定义缺失')
  }
})

test('token-04 四态 token 必须真被消费（定义而不接线 = 死 token）', () => {
  const body = STRIPPED.replace(/^\s*--cm-[\w-]+\s*:.*$/gm, '')
  for (const tok of ['--cm-accent', '--cm-ok', '--cm-info', '--cm-warn', '--cm-error']) {
    assert.ok(body.includes('var(' + tok + ')'), tok + ' 在规则里没有任何消费点')
  }
})

test('token-05 反自检：定义行之外的裸用必须被抓到', () => {
  const mutated = STRIPPED.replace('.section {', '.section {\n  color: var(--dsw-alias-state-error-primary);')
  const hit = mutated.split('\n').some((line) => line.includes('--dsw-alias-state-error-primary') && !DEF_LINE.test(line))
  assert.ok(hit, '注入的裸用必须被 token-01 的判据命中')
})

test('token-07 根节点不另铺背景、页面表面跟随宿主 layer-2（与 DSH 设置面板同底色）', () => {
  const rootMatch = /(?:^|\n)\.section\s*\{([^}]*)\}/.exec(STRIPPED)
  assert.ok(rootMatch, '.section 根规则必须存在')
  const rootBody = rootMatch[1] ?? ''
  assert.doesNotMatch(
    rootBody,
    /(?:^|;|\n)\s*background(?:-color)?\s*:/,
    '.section 不得显式声明背景：根节点应透出宿主 DSH 设置面板的底色',
  )
  const surfaceDefs = [...STRIPPED.matchAll(/--cm-surface-2\s*:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim())
  assert.ok(surfaceDefs.length >= 2, '--cm-surface-2 应在面板与聊天入口两处定义')
  for (const value of surfaceDefs) {
    assert.match(
      value,
      /^var\(--dsw-alias-bg-layer-2\b/,
      '--cm-surface-2 必须跟随宿主 layer-2（当前：' + value + '）',
    )
  }
})

/**
 * 任务面板不得自铺底色，打开时隐藏底页、关闭时立即隐藏（2026-12-17 用户要求：
 * 页面统一透视宿主底色，任务面板也透明，不能再刷一层 `--cm-surface-2`）。
 * 返回违规列表，供正负向自检共用。
 */
function findTaskPanelSurfaceViolations(css: string): string[] {
  const violations: string[] = []
  const panel = /(?:^|\n)\.taskPanel\s*\{([^}]*)\}/.exec(css)
  if (panel === null) {
    violations.push('缺少 .taskPanel 规则')
  } else if (/(?:^|;|\n)\s*background(?:-color)?\s*:/.test(panel[1] ?? '')) {
    violations.push('.taskPanel 仍自铺背景：应透明透出宿主底色')
  }
  const hideRule = /\.shellContent:has\(>\s*\.taskPanel\[data-state='open'\]\)\s*>\s*\.shellMain\s*\{([^}]*)\}/.exec(css)
  if (hideRule === null) {
    violations.push('缺少任务打开时隐藏 .shellMain 的规则')
  } else if (!/visibility:\s*hidden/.test(hideRule[1] ?? '')) {
    violations.push('任务打开时 .shellMain 必须 visibility: hidden（不卸载、保留滚动位置）')
  }
  // visibility 会被后代显式 visibility: visible 覆盖（如 `.collapse[data-open]`），
  // 所以必须连底页后代一起压住，否则展开的折叠体会穿透到任务面板上。
  const hideDescRule = /\.shellContent:has\(>\s*\.taskPanel\[data-state='open'\]\)\s*>\s*\.shellMain\s+\*\s*\{([^}]*)\}/.exec(css)
  if (hideDescRule === null) {
    violations.push('缺少任务打开时隐藏底页后代的规则（.shellMain *）')
  } else if (!/visibility:\s*hidden/.test(hideDescRule[1] ?? '')) {
    violations.push('底页后代也必须 visibility: hidden（.collapse[data-open] 会显式 visible 穿透）')
  }
  const closed = /\.taskPanel\[data-state='closed'\]\s*\{([^}]*)\}/.exec(css)
  if (closed === null) {
    violations.push('缺少 .taskPanel[data-state=closed] 规则')
  } else {
    if (!/visibility:\s*hidden/.test(closed[1] ?? '')) {
      violations.push('关闭态 .taskPanel 必须立即不可见（visibility: hidden）')
    }
    const closedAnimation = /(?:^|;|\n)\s*animation\s*:\s*([^;]+);/.exec(closed[1] ?? '')
    if (closedAnimation !== null && closedAnimation[1]?.trim() !== 'none') {
      violations.push('关闭态 .taskPanel 不再播放退场动画')
    }
  }
  return violations
}

test('token-08 任务面板不铺底色、打开时隐藏底页、关闭时立即隐藏（透明透出宿主底色）', () => {
  const violations = findTaskPanelSurfaceViolations(STRIPPED)
  assert.deepEqual(violations, [], '任务面板底色/底页隐藏口径不合规：\n' + violations.join('\n'))

  // 负向自检：注入背景必须被抓到
  const withBg = STRIPPED.replace(
    /((?:^|\n)\.taskPanel\s*\{)/,
    '$1\n  background: var(--cm-surface-2);',
  )
  assert.ok(
    findTaskPanelSurfaceViolations(withBg).some((v) => v.includes('自铺背景')),
    '负向自检：给 .taskPanel 注入背景必须报红',
  )
  // 负向自检：把「任务打开时隐藏底页」的规则整条去掉必须被抓到
  const withoutHideRule = STRIPPED.replace(
    /\.shellContent:has\(>\s*\.taskPanel\[data-state='open'\]\)\s*>\s*\.shellMain\s*\{[^}]*\}/,
    '',
  )
  assert.notEqual(withoutHideRule, STRIPPED, '负向自检锚点未命中（隐藏规则不存在？）')
  assert.ok(
    findTaskPanelSurfaceViolations(withoutHideRule).some((v) => v.includes('隐藏 .shellMain')),
    '负向自检：去掉底页隐藏规则必须报红',
  )
  // 负向自检：去掉「连后代一起隐藏」的规则必须被抓到
  const withoutDescRule = STRIPPED.replace(
    /\.shellContent:has\(>\s*\.taskPanel\[data-state='open'\]\)\s*>\s*\.shellMain\s+\*\s*\{[^}]*\}/,
    '',
  )
  assert.notEqual(withoutDescRule, STRIPPED, '负向自检锚点未命中（底页后代隐藏规则不存在？）')
  assert.ok(
    findTaskPanelSurfaceViolations(withoutDescRule).some((v) => v.includes('隐藏底页后代')),
    '负向自检：去掉底页后代隐藏规则必须报红',
  )
})

/**
 * 关闭任务面板时底页的入场动画（2026-12-17 用户选方案 3）：
 * 面板立即消失，底页随即占位淡入，必须复用已有入场关键帧并在 reduced-motion 下关掉。
 * 返回违规列表，供正负向自检共用。
 */
function findTaskCloseReturnViolations(css: string): string[] {
  const violations: string[] = []
  const returnRule = /\.shellContent:has\(>\s*\.taskPanel\[data-state='closed'\]\)\s*>\s*\.shellMain\s*\{([^}]*)\}/.exec(css)
  if (returnRule === null) {
    violations.push('缺少关闭态底页入场动画规则（.shellContent:has(> .taskPanel[data-state=closed]) > .shellMain）')
  } else {
    const body = returnRule[1] ?? ''
    const anim = /animation:\s*([\w-]+)\s+var\(--cm-motion-base\)\s+var\(--cm-motion-ease-out\)/.exec(body)
    if (anim === null) {
      violations.push('关闭态底页必须按 --cm-motion-base + --cm-motion-ease-out 播入场动画（不要裸时长/缓动）')
    } else {
      const name = anim[1] ?? ''
      if (!new RegExp('@keyframes\\s+' + name + '\\s*\\{').test(css)) {
        violations.push('底页回场动画 ' + name + ' 必须复用已有关键帧（当前未找到）')
      }
    }
  }
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)
  if (reduced === null) {
    violations.push('缺少 reduced-motion 块')
  } else if (!/\.shellContent:has\(>\s*\.taskPanel\[data-state='closed'\]\)\s*>\s*\.shellMain\b/.test(reduced[1] ?? '')) {
    violations.push('reduced-motion 下必须关掉关闭态底页入场动画（把该 .shellMain 规则并入 animation: none 组）')
  }
  return violations
}

test('token-09 关闭任务面板时底页淡入回场（复用已有入场动画 + reduced-motion 禁用）', () => {
  const violations = findTaskCloseReturnViolations(STRIPPED)
  assert.deepEqual(violations, [], '关闭态底页回场动画不合规：\n' + violations.join('\n'))

  // 负向自检：改成裸缓动必须报红
  const bareEase = STRIPPED.replace(
    /(\.shellContent:has\(>\s*\.taskPanel\[data-state='closed'\]\)\s*>\s*\.shellMain\s*\{[^}]*?)animation:\s*pageEnterBackward\s+var\(--cm-motion-base\)\s+var\(--cm-motion-ease-out\);/,
    '$1animation: pageEnterBackward 180ms ease-out;',
  )
  assert.notEqual(bareEase, STRIPPED, '负向自检锚点未命中（关闭态底页入场动画尚未实现？）')
  assert.ok(
    findTaskCloseReturnViolations(bareEase).some((v) => v.includes('--cm-motion-base')),
    '负向自检：底页回场用裸时长/缓动必须报红',
  )
  // 负向自检：把 reduced-motion 里的该 .shellMain 选择器去掉必须报红
  const noReduced = STRIPPED.replace(
    /(@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?)\s*(?:,\s*)?\.shellContent:has\(>\s*\.taskPanel\[data-state='closed'\]\)\s*>\s*\.shellMain(\s*,?\s*\{)/,
    '$1$2',
  )
  assert.notEqual(noReduced, STRIPPED, '负向自检锚点未命中（reduced-motion 块缺失？）')
  assert.ok(
    findTaskCloseReturnViolations(noReduced).some((v) => v.includes('reduced-motion 下必须关掉关闭态底页入场动画')),
    '负向自检：reduced-motion 未禁用底页回场必须报红',
  )
})

/* ================================================================
 * TSX 内联样式扫描（tech-debt #11）
 *
 * 为什么必须扫 TSX：本文件的 token-01/02 与 css-scale-guard 的 scale-01/05 都只读
 * `config-manager.module.css` —— 把同一条违规写进 React 的 `style={{ … }}` 就完全看不见。
 * 真机后果不比 CSS 里轻：`var(--dsw-alias-state-warn-primary)` 直接把四态语义钉进组件，
 * 换主题/改语义时 CSS 侧已收敛、TSX 侧照旧。
 *
 * 只认「可判定」的四类形状，不试图解析 JSX：
 *   ① `var(--dsw-…)`            —— 组件层必须消费 `--cm-*`（结构色走定义行）
 *   ② `fontSize: '<n>px'`       —— 字号只有 4 档（DESIGN.md §4）
 *   ③ `color/background: '#…'/rgb(…)` —— 零硬编码颜色（DESIGN.md §3）
 *   ④ `padding/margin/gap: '…px'`      —— 间距只有 9 档（DESIGN.md §5）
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

/**
 * 去掉注释但保留行结构（替换为等长空白）。
 * 理由：注释里常**引用**违规写法当反例（「不要写 `gap: '5px'`」），那是文档不是代码。
 */
function stripTsComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    // `//` 前一个字符是冒号时是 URL（https://、file://），不当作注释
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length))
}

interface TsxRule { id: string; why: string; re: RegExp }

const TSX_RULES: TsxRule[] = [
  { id: 'dsw-var', why: '组件层直接引用 --dsw-* token（应消费 --cm-*）', re: /var\(\s*--dsw-/g },
  // 到「同一 style 条目」为止（不在逗号处越界），这样三元/拼接里的 px 也算：
  // fontSize: lv === 1 ? '15px' : '13px' 是字面量，不能因为没紧跟引号就漏掉。
  { id: 'font-px', why: 'fontSize 字面量 px（字号只有 4 档，走 var(--cm-fs-*)）', re: /fontSize\s*:[^,}\n]*?\d(?:\.\d+)?px/g },
  { id: 'color-literal', why: '硬编码颜色（#hex / rgb()）', re: /(?:color|background(?:Color)?)\s*:\s*['"`]\s*(?:#[0-9a-fA-F]{3,8}\b|rgba?\()/g },
  { id: 'space-px', why: 'padding/margin/gap 字面量 px（间距只有 9 档）', re: /(?:padding|margin|gap)(?:Top|Right|Bottom|Left|Inline|InlineStart|InlineEnd|Block|BlockStart|BlockEnd)?\s*:\s*['"`][^'"`]*\d(?:\.\d+)?px/g },
]

/**
 * 豁免表：每条 = 「这个文件的这条规则还剩几处、为什么留下」。
 *
 * 判据（照抄 css-scale-guard 的 SPACING_EXEMPT 惯例）：`max` 是**上限**，只许减不许增；
 * 一处都不剩时条目必须删除（tsx-02 抓死条目）。
 */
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
  assert.deepEqual(violations, [], '这些内联样式必须迁进 config-manager.module.css（或复用已有类）：\n' + violations.join('\n'))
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
  // 注释里的示例不是违规（否则没人敢在注释里写反例）
  const commented = stripTsComments("// 反例：style={{ gap: '5px' }}\nconst x = 1")
  for (const rule of TSX_RULES) {
    rule.re.lastIndex = 0
    assert.equal(rule.re.test(commented), false, '注释内容不得被扫描（会逼人删掉注释里的反例）')
  }
})

/* ================================================================
 * token-06：**用而未定义**的 --cm-*（悬空引用）
 *
 * 为什么前五条抓不到：token-01/02 管「--dsw-* 裸用」，token-04 管「四态 token 定义而不用」。
 * 反方向（`var(--cm-xxx)` 写出来但 `--cm-xxx:` 从未定义）没有任何检查 —— 浏览器把
 * 无法解析的 var() 整条声明**丢弃**，于是颜色/边框静默消失，没有任何报错。
 *
 * 实例：`--cm-danger`（2026-12-09，`.diffUnifiedLine[data-kind='del']`）—— 本仓库四态词表
 * 只有 ok / warn / error / accent，没有 danger。同时 L3268 已有一条注释在警告这件事，
 * 说明是第二次踩；所以落成守卫，而不是再写一条注释。
 *
 * 范围：只管 `--cm-*`（我们自己的层）。`--dsw-*` / `--dsh-*` 由宿主运行时给，不在本表。
 * ================================================================ */

/** 所有 `var(--cm-x)` 引用（返回 name→出现行号）。 */
function collectCmRefs(css: string): Map<string, number[]> {
  const refs = new Map<string, number[]>()
  css.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/var\(\s*(--cm-[\w-]+)/g)) {
      // 捕获组恒参与匹配，但 `noUncheckedIndexedAccess` 下类型是 `string | undefined`
      const name = m[1]
      if (name === undefined) continue
      const list = refs.get(name) ?? []
      list.push(i + 1)
      refs.set(name, list)
    }
  })
  return refs
}

/**
 * 所有 `--cm-x:` 定义（含 body 与 §17 的局部重定义）。
 *
 * 判据必须先把 `var(...)` 整段替换掉：
 *   ① 同一行可以写多个定义（`--cm-h-sm: 24px; --cm-h-md: 28px; --cm-h-lg: 32px;`），
 *      只看行首会漏掉第二、三条 —— 第一版守卫就是这样误报了 8 个已存在的 token。
 *   ② `var(--cm-x)` 里的名字不是定义，不剥掉会被当成定义行（假绿）。
 */
function collectCmDefs(css: string): Set<string> {
  const withoutRefs = css.replace(/var\([^)]*\)/g, 'VAR')
  const defs = new Set<string>()
  for (const m of withoutRefs.matchAll(/(--cm-[\w-]+)\s*:/g)) {
    const name = m[1]
    if (name !== undefined) defs.add(name)
  }
  return defs
}

test('token-06 每个 var(--cm-*) 引用都必须有对应的 --cm-* 定义行（悬空引用 = 静默失效）', () => {
  const body = STRIPPED // 已剥注释：注释里提到 token 名不算引用
  const refs = collectCmRefs(body)
  const defs = collectCmDefs(body)
  const dangling: string[] = []
  for (const [name, lines] of refs) {
    if (!defs.has(name)) dangling.push(`${name}（引用 ${lines.length} 处：L${lines.join(', L')}）`)
  }
  assert.deepEqual(dangling, [], '这些 --cm-* 只有引用没有定义（浏览器会整条丢弃）：\n  ' + dangling.join('\n  '))
})

test('token-06b 反自检：注入一个未定义的 --cm-* 必须被抓到', () => {
  const poisoned = STRIPPED.replace('.section {', '.section {\n  color: var(--cm-not-a-real-token);')
  const refs = collectCmRefs(poisoned)
  const defs = collectCmDefs(poisoned)
  assert.ok(refs.has('--cm-not-a-real-token'), '引用提取失效')
  assert.ok(!defs.has('--cm-not-a-real-token'), '这个假 token 不该被当成已定义')
})

/* ================================================================
 * token-06c：**测试文件里的字符串字面量**也必须只用已定义的 --cm-*
 *
 * 为什么需要：2026-12-09 同一个 `--cm-danger` 踩了两次 ——
 *   第一次在 `module.css`（token-06 抓到），第二次在 `restore-unified-diff.test.ts` 的
 *   **断言**里（`assert.equal(..., '--cm-danger')`）。CSS 侧的守卫看不见测试文件，
 *   于是那条断言把全量测试弄红，而没有任何机制指认根因。
 *
 * 判据（避免误报的三条）：
 *   ① 先剥注释 —— 守卫自己与本文件的注释里写着 `--cm-danger` 作反例说明，不该算引用；
 *   ② 只扫**字符串字面量**（`'--cm-x'` / `"--cm-x"` / 反引号），不扫裸标识符；
 *   ③ 跳过本文件 —— token-06b 的反自检必须在源码里写出假 token 名，否则反自检本身无法成立。
 * ================================================================ */

/** 从一段源码里提取「作为字符串字面量出现的 --cm-*」。 */
function extractCmLiterals(src: string): string[] {
  const noComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  return [...noComments.matchAll(/['"`](--cm-[\w-]+)['"`]/g)]
    .map((m) => m[1])
    .filter((s): s is string => s !== undefined)
}

/** 递归收集 `src/**` 下的 `*.test.ts`（跳过本守卫自己）。 */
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
  // css-scale-guard 的 scale-07 反自检：引用一个未定义的动效 token，断言它必须落地
  '--cm-motion-nonexistent',
])

test('token-06c 测试文件里的 --cm-* 字符串字面量也必须有定义行', () => {
  const defs = collectCmDefs(STRIPPED)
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
  const defs = collectCmDefs(STRIPPED)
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
  // 关键一步：提取出来的假名必须在 defs 里查不到 —— 那才是「会被判悬空」的证明
  const defs = collectCmDefs(STRIPPED)
  assert.deepEqual(extracted.filter((n) => defs.has(n) || FAKE_TOKENS.has(n)), [], '这些假名居然被判成已定义，守卫会漏报')
})
