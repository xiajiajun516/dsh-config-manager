/**
 * css-structure-guard — CSS 分片结构的**源级 lint 守卫**。
 *
 * 为什么需要它：`src/client/config-manager.module.css` 已从 9,393 行单体拆分为
 * `src/client/styles/{base,pages,widgets,global}/*.css` + 入口 `@import` 清单。
 * 若没有机器门禁，后续改动很容易：
 *   1. 直接把规则写回入口 `config-manager.module.css`（巨石回流）；
 *   2. 在 `src/client/` 某处另建 `.module.css` 或 `.css`（绕过单 `<style>` 注入与全部守卫）；
 *   3. 在 `styles/` 新建分片却忘了加进入口 `@import` 清单（孤儿分片，静默无样式）；
 *   4. 往某个分片无限堆规则直到再次超过 1,100 行；
 *   5. 破坏关键层叠顺序（如把 `base/tokens.css` 挪到后面）。
 *
 * 本守卫挂在 `npm run check:css`（进而进入 `npm run check:all` 与 CI），任何违规直接阻断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loadCssBundle, parseCssImports, stripCssComments } from '../../scripts/css-bundle.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const CLIENT_DIR = path.join(ROOT, 'src/client')
const ENTRY_CSS = path.join(CLIENT_DIR, 'config-manager.module.css')
const STYLES_DIR = path.join(CLIENT_DIR, 'styles')

/** 允许的分片子目录（对应基础层 / 页面层 / 部件层 / 全局层）。 */
const ALLOWED_LAYERS = new Set(['base', 'pages', 'widgets', 'global'])

/** 单个分片文件的行数硬上限（当前最大 990 行，远低于 1,400 行巨型文件棘轮）。 */
const MAX_PARTIAL_LINES = 1100

/** 递归收集目录下所有 `.css` 文件（相对 CLIENT_DIR，POSIX 风格路径）。 */
function collectCssFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectCssFiles(full, out)
      continue
    }
    if (entry.name.endsWith('.css')) {
      out.push(path.relative(CLIENT_DIR, full).split(path.sep).join('/'))
    }
  }
  return out
}

/** 校验入口清单纯净度：去掉注释和合法 `@import` 行后必须完全空白。 */
function findEntryDirectCodeLines(entryContent: string): { line: number; text: string }[] {
  const stripped = stripCssComments(entryContent.replace(/\r\n?/g, '\n'))
  const importLineSet = new Set(parseCssImports(entryContent).map((i) => i.line))
  const violations: { line: number; text: string }[] = []
  const lines = stripped.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    if (importLineSet.has(lineNo)) continue
    const trimmed = (lines[i] ?? '').trim()
    if (trimmed !== '') {
      violations.push({ line: lineNo, text: trimmed.slice(0, 100) })
    }
  }
  return violations
}

const ENTRY_RAW = fs.readFileSync(ENTRY_CSS, 'utf8')
const IMPORTS = parseCssImports(ENTRY_RAW)
const ALL_CLIENT_CSS = collectCssFiles(CLIENT_DIR)
const ALL_STYLE_PARTIALS = collectCssFiles(STYLES_DIR)

test('struct-01 入口 config-manager.module.css 只允许注释与 @import，禁止直接写样式规则', () => {
  assert.ok(IMPORTS.length > 0, '入口清单没有任何 @import 语句')
  const directLines = findEntryDirectCodeLines(ENTRY_RAW)
  assert.deepEqual(
    directLines,
    [],
    '禁止直接往 config-manager.module.css 写样式规则（请写入 src/client/styles/<layer>/*.css）：\n' +
      directLines.map((v) => `  L${v.line}: ${v.text}`).join('\n'),
  )
})

test('struct-02 所有 @import 路径必须规范、存在、无重复，且分片内禁止嵌套 @import', () => {
  const seen = new Set<string>()
  const violations: string[] = []
  const specRe = /^\.\/styles\/([a-z-]+)\/([a-z0-9-]+)\.css$/

  for (const imp of IMPORTS) {
    const m = imp.specifier.match(specRe)
    if (!m) {
      violations.push(`L${imp.line}: 非法 @import 路径 "${imp.specifier}"（必须为 ./styles/<layer>/<kebab-name>.css）`)
      continue
    }
    const layer = m[1] ?? ''
    if (!ALLOWED_LAYERS.has(layer)) {
      violations.push(`L${imp.line}: 未知层级目录 "${layer}"（仅允许 ${[...ALLOWED_LAYERS].join(', ')}）`)
    }
    if (seen.has(imp.specifier)) {
      violations.push(`L${imp.line}: 重复 @import "${imp.specifier}"`)
    }
    seen.add(imp.specifier)

    const targetAbs = path.resolve(CLIENT_DIR, imp.specifier)
    if (!fs.existsSync(targetAbs)) {
      violations.push(`L${imp.line}: 目标文件不存在 "${imp.specifier}"`)
      continue
    }
    const nested = parseCssImports(fs.readFileSync(targetAbs, 'utf8'))
    if (nested.length > 0) {
      violations.push(
        `${imp.specifier}: 分片内禁止嵌套 @import（发现 ${nested.length} 处），请统一登记到 config-manager.module.css`,
      )
    }
  }

  assert.deepEqual(violations, [], 'CSS @import 清单违规：\n' + violations.join('\n'))
})

test('struct-03 src/client/styles/** 下不得存在未登记到入口清单的孤儿 CSS 文件', () => {
  const importedSet = new Set(IMPORTS.map((i) => i.specifier.replace(/^\.\//, '')))
  const orphans = ALL_STYLE_PARTIALS.filter((rel) => !importedSet.has(rel))
  assert.deepEqual(
    orphans,
    [],
    '发现未被 config-manager.module.css 引入的孤儿样式文件（会静默不生效）：\n' +
      orphans.map((f) => `  src/client/${f}`).join('\n'),
  )
})

test('struct-04 禁止在 src/client/styles/** 之外散落新增任何 .css / .module.css 文件', () => {
  const stray = ALL_CLIENT_CSS.filter(
    (rel) => rel !== 'config-manager.module.css' && !rel.startsWith('styles/'),
  )
  assert.deepEqual(
    stray,
    [],
    '禁止在 src/client/styles/** 之外新增 CSS 文件（样式必须按层放入 src/client/styles/ 并经入口清单汇入）：\n' +
      stray.map((f) => `  src/client/${f}`).join('\n'),
  )
})

test(`struct-05 每个 CSS 分片文件不得超过 ${MAX_PARTIAL_LINES} 行（防再次膨胀成巨石）`, () => {
  const oversized: string[] = []
  for (const rel of ALL_STYLE_PARTIALS) {
    const text = fs.readFileSync(path.join(CLIENT_DIR, rel), 'utf8').replace(/\r\n?/g, '\n')
    const count = text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length
    if (count > MAX_PARTIAL_LINES) {
      oversized.push(`src/client/${rel}: ${count} 行 > 上限 ${MAX_PARTIAL_LINES}`)
    }
  }
  assert.deepEqual(
    oversized,
    [],
    '以下 CSS 分片超过体量上限，请继续按职责拆分：\n' + oversized.join('\n'),
  )
})

test('struct-06 关键层叠顺序不变量：tokens 居首，核心基础层先于页面层，responsive/motion 在对应层之后', () => {
  const list = IMPORTS.map((i) => i.specifier.replace(/^\.\/styles\//, ''))
  assert.equal(list[0], 'base/tokens.css', 'base/tokens.css 必须是清单中的第一个 @import')

  const idx = (name: string): number => {
    const i = list.indexOf(name)
    assert.ok(i >= 0, `缺少关键样式分片：${name}`)
    return i
  }

  // 核心基础层（除 view-spacing 外）必须在页面层之前
  const coreBase = ['base/tokens.css', 'base/shell.css', 'base/primitives-core.css', 'base/primitives-controls.css', 'base/surfaces.css', 'base/data-display.css', 'base/overlays.css']
  const firstPageIdx = list.findIndex((f) => f.startsWith('pages/'))
  assert.ok(firstPageIdx > 0, '缺少 pages/* 分片')
  for (const b of coreBase) {
    assert.ok(idx(b) < firstPageIdx, `${b} 必须排在所有 pages/* 之前`)
  }

  // responsive 与 motion 必须在基础层与主页面层之后
  assert.ok(idx('global/responsive.css') > idx('pages/legacy-views.css'), 'global/responsive.css 必须排在主页面层之后')
  assert.ok(idx('global/motion.css') > idx('global/responsive.css'), 'global/motion.css 必须排在 global/responsive.css 之后')
})

test('struct-07 反自检：非法入口规则、缺失 @import、循环 @import 均必须被拦截', () => {
  // 1) 入口直写规则必须被抓到
  const badEntry = '/* header */\n@import "./styles/base/tokens.css";\n.sneaky { color: red; }\n'
  const hits = findEntryDirectCodeLines(badEntry)
  assert.ok(hits.length > 0, '反自检失败：入口直接写 CSS 规则未被拦截')

  // 2) 缺失文件 & 循环引用必须抛错
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dcm-css-struct-'))
  try {
    const missingEntry = path.join(tmp, 'missing.module.css')
    fs.writeFileSync(missingEntry, '@import "./does-not-exist.css";\n', 'utf8')
    assert.throws(() => loadCssBundle(missingEntry), /Missing CSS @import target/)

    const cycA = path.join(tmp, 'a.css')
    const cycB = path.join(tmp, 'b.css')
    fs.writeFileSync(cycA, '@import "./b.css";\n', 'utf8')
    fs.writeFileSync(cycB, '@import "./a.css";\n', 'utf8')
    assert.throws(() => loadCssBundle(cycA), /Circular CSS @import detected/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
