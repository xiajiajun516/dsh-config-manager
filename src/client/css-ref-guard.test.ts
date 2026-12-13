/**
 * CSS 引用完整性守卫（`ref-*`，2026-12-09）。
 *
 * 为什么需要它：`a1f4f120` 之前，`83d6df8b` 提交的 `HistoryPanel.tsx` 引用了 4 个类
 * （`historyGroupHead` / `historyGroupTitle` / `historyGroupRule` / `historyGroupCount`），
 * 而当时的 `module.css` 里没有它们 —— **HEAD 是断的，且没有任何守卫会报**。
 * 后果是静默视觉回归：分组头没有分隔线、没有排版，CSS Modules 对不存在的类返回
 * `undefined`，`className={undefined}` 不报错、不渲染，页面上看不出任何异常。
 *
 * 这条守卫补的就是这个洞：**TSX 里出现的每个 `css.<name>`，CSS 里必须有一条 `.name` 选择器**。
 *
 * 判据边界（容易写错的地方）：
 *   `.` 后必须跟 `{` / `,` / `:` / 空白 / `[` / `.` 之一，才算是「这个类名」——
 *   否则 `.historyGroupHeadExtra` 会被误判成满足 `.historyGroupHead`。
 *
 * 命名沿用现有四条守卫（token-* / scale-* / layout-* / tsx-*）的风格：
 *   ref-01 等价类（引用 ↔ 定义）  ref-02 白名单只减不增  ref-03 反自检
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'
import { loadBundledCss } from '../../scripts/css-bundle.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = HERE
const CSS_PATH = join(HERE, 'config-manager.module.css')
const CSS = loadBundledCss(CSS_PATH)

/**
 * 已知缺口白名单（**只减不增**）。
 *
 * 每条必须写：类名 / 谁引用的 / 去处 / 为什么现在不补。
 * 归零条件：对应文件补齐 CSS 或改用现有类之后，把这条删掉。
 * 出现第二条即算违规 —— 那时说明「引用先于样式」成了常态，机制要重审。
 */
const ALLOWED_MISSING: { name: string; where: string; why: string }[] = []

/** 递归收集 tsx（跳过 node_modules 与测试文件 —— 测试里不写 className）。 */
function collectTsx(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) { collectTsx(full, out); continue }
    if (!entry.endsWith('.tsx') || entry.endsWith('.test.tsx')) continue
    out.push(full)
  }
  return out
}

/** 剥掉 JS/TS 注释：注释里写 `css.xxx` 是在讲历史，不是在引用。 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** 判定 CSS 里是否存在 `.name` 这个选择器（边界见文件头判据）。 */
function hasSelector(css: string, name: string): boolean {
  return new RegExp('\\.' + name + '(?=[\\s,{:[.])').test(css)
}

/**
 * 从一段源码文本里提取 `css.<name>` / `styles.<name>`。
 *
 * **抽成纯函数是为了让反自检能直接调它**（2026-12-09，总队长）：反自检若自己重写一遍
 * `matchAll`，等于用同一段代码证明同一段代码 —— 正则坏了它照样绿。喂假源码进来才算证据。
 */
function extractCssRefs(src: string): string[] {
  return [...src.matchAll(/\b(?:css|styles)\.([A-Za-z0-9_]+)/g)]
    .map((m) => m[1])
    // 捕获组恒参与匹配，但 `noUncheckedIndexedAccess` 下类型是 `string | undefined`
    .filter((s): s is string => s !== undefined)
}

/** 收集所有 `css.<name>` / `styles.<name>` 引用（文件名 + 类名）。 */
function collectRefs(): { name: string; where: string }[] {
  const refs: { name: string; where: string }[] = []
  for (const file of collectTsx(CLIENT_DIR)) {
    const src = stripComments(readFileSync(file, 'utf8'))
    for (const name of extractCssRefs(src)) {
      refs.push({ name, where: relative(join(HERE, '..', '..', '..'), file) })
    }
  }
  return refs
}

const REFS = collectRefs()
const MISSING = REFS.filter((r) => !hasSelector(CSS, r.name))

test('ref-01 TSX 引用的每个 css.<name> 都必须在 module.css 里存在', () => {
  const allowed = new Set(ALLOWED_MISSING.map((a) => a.name))
  const unallowed = MISSING.filter((m) => !allowed.has(m.name))
  const detail = unallowed.map((m) => `${m.where} → .${m.name}`).join('\n')
  assert.deepEqual(unallowed, [], '这些 className 在 CSS 里不存在（写了个不存在的类 = 静默无样式）：\n' + detail)
})

test('ref-02 白名单无死条目（补上了就必须删掉，否则白名单会掩盖下一个缺口）', () => {
  const dead = ALLOWED_MISSING.filter((a) => hasSelector(CSS, a.name))
  assert.deepEqual(dead, [], '这些类已在 CSS 里，请从 ALLOWED_MISSING 删掉：' + JSON.stringify(dead.map((d) => d.name)))
})

test('ref-03 反自检：直接调被测函数，喂一段已知缺类的源码必须判缺', () => {
  const fake = 'notARealClassW107'
  // 前提：这个名字确实不在 CSS 里（否则这条反自检没有意义）
  assert.equal(hasSelector(CSS, fake), false, `前提失效：.${fake} 已存在于 CSS，换一个更假的名字`)
  // 直接调被测函数，不重写正则
  const extracted = extractCssRefs(`export const X = () => <div className={css.${fake}} />`)
  assert.deepEqual(extracted, [fake], 'extractCssRefs 没提取到注入的类名（正则失效）')
  const first = extracted[0]
  assert.ok(first !== undefined, '捕获组为空')
  assert.equal(hasSelector(CSS, first), false, '不存在的类必须判定为缺失')
  // 另一种前缀也要认（styles）
  assert.deepEqual(extractCssRefs('const a = <b className={styles.onlyHere} />'), ['onlyHere'], 'styles. 前缀失效')
})

test('ref-04 边界判据：前缀相同的类名不得互相满足', () => {
  // 真有 `historyGroup` 与 `historyGroupHead`：前者存在不代表后者存在（反之亦然）
  // 这里用一个必然存在的类做正向、用它的长前缀做反向，确保正则不是前缀匹配。
  const existing = 'historySections'
  assert.ok(hasSelector(CSS, existing), `前提失效：${existing} 应存在于 CSS`)
  assert.equal(hasSelector(CSS, existing + 'NotThere'), false, '正则退化成前缀匹配了')
})
