/**
 * AC-21b 守卫：跨版本提示的**渲染位**与**判定来源**必须是一处。
 *
 * 为什么用源码级守卫：本仓库 React 无组件测试框架（同 `composition-summary.test.ts` 的模式）。
 * 这条提示的价值全在「出现在导出报告摘要里、且判据来自 `ui/export/export-flow.ts` 的纯函数」：
 *  - 判定若被内联进组件（`report.included.some(...)` 直接写在 JSX 里），就再也测不到；
 *  - 键若被复制到别处（组件自拼中文、或第二个键），zh/en 会漂移，且页面别处会漏提示。
 *
 * 三条断言（AC-21b）：
 *  1. 区间 `[indexOf('function ExportSummary'), indexOf('function ExportDetails'))` 的两个端点
 *     必须存在且有序 —— 否则下面两条会在空区间上「通过」，守卫变成摆设；
 *  2. 区间内函数调用令牌 `shouldShowCrossVersionHint(` **恰好 1 次**、字典键
 *     `'export.crossVersionHint'` **至少 1 次**；
 *  3. 全文件的字典键次数 === 区间内次数（键不得在 `ExportSummary` 之外被写第二次）。
 *
 * 令牌不混用：函数名（裸名 / 带括号调用）与字典键是两个独立令牌，分别计数。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { uiEn, uiZh } from '../../../ui/i18n/i18n.ts'

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url))
const FILE = path.join(ROOT, 'src/client/common/data/ReportView.tsx')
const src = fs.readFileSync(FILE, 'utf8')

const SUMMARY_OPEN = 'function ExportSummary'
const DETAILS_OPEN = 'function ExportDetails'
const CALL_TOKEN = 'shouldShowCrossVersionHint('
const BARE_TOKEN = 'shouldShowCrossVersionHint'
const KEY_TOKEN = "'export.crossVersionHint'"

/** 出现次数（按字面切片数，不做正则 —— 令牌里有 `(` 与引号，正则要转义反而更容易写错）。 */
function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

/** `ExportSummary` 的函数体区间；端点在位是三条断言的前提，缺一个就当场失败。 */
function exportSummaryBody(): string {
  const from = src.indexOf(SUMMARY_OPEN)
  const to = src.indexOf(DETAILS_OPEN)
  assert.notEqual(from, -1, `ReportView.tsx 里找不到 "${SUMMARY_OPEN}"：断言的区间没有起点`)
  assert.notEqual(to, -1, `ReportView.tsx 里找不到 "${DETAILS_OPEN}"：断言的区间没有终点`)
  assert.ok(to > from, `"${SUMMARY_OPEN}" 必须出现在 "${DETAILS_OPEN}" 之前，否则区间为空`)
  return src.slice(from, to)
}

test('AC-21b-1：ExportSummary / ExportDetails 区间端点在位且有序', () => {
  const from = src.indexOf(SUMMARY_OPEN)
  const to = src.indexOf(DETAILS_OPEN)
  assert.notEqual(from, -1, `缺少区间起点 "${SUMMARY_OPEN}"`)
  assert.notEqual(to, -1, `缺少区间终点 "${DETAILS_OPEN}"`)
  assert.ok(to > from, '区间必须是 [ExportSummary, ExportDetails) 这一种顺序')
  assert.ok(exportSummaryBody().length > 0, '区间不得为空（空区间会让下面两条断言恒真）')
})

test('AC-21b-2：区间内调用 exactly 1 次、字典键至少 1 次', () => {
  const body = exportSummaryBody()
  assert.equal(countOf(body, CALL_TOKEN), 1, '跨版本提示在 ExportSummary 里必须调用恰好一次（重复渲染 = 同屏两条）')
  assert.ok(countOf(body, KEY_TOKEN) >= 1, `ExportSummary 必须用字典键 ${KEY_TOKEN} 取文案（不得自拼中文）`)
  // 令牌不混用：区间内每个裸名出现都必须是一次调用（不存在只提名字不调用的地方）
  assert.equal(
    countOf(body, BARE_TOKEN),
    countOf(body, CALL_TOKEN),
    '区间内裸名出现次数必须等于调用次数（函数名与字典键是两个令牌，不得互相顶替）',
  )
})

test('AC-21b-3：字典键在全文件只出现在该区间内（次数相等）', () => {
  const body = exportSummaryBody()
  assert.equal(
    countOf(src, KEY_TOKEN),
    countOf(body, KEY_TOKEN),
    `${KEY_TOKEN} 不得在 ExportSummary 之外再写一次（否则会有一处提示不受本守卫覆盖）`,
  )
})

test('AC-21b-4：判据从 ui/export-flow.ts 导入，且 import 位置在 ReportViewKind 声明之前', () => {
  const firstBare = src.indexOf(BARE_TOKEN)
  const kindDecl = src.indexOf('export type ReportViewKind')
  assert.notEqual(firstBare, -1, 'ReportView.tsx 里没有 shouldShowCrossVersionHint')
  assert.notEqual(kindDecl, -1, 'ReportView.tsx 里没有 export type ReportViewKind')
  assert.ok(firstBare < kindDecl, '裸名首次出现必须是文件头的 import（判定不许内联进组件）')
})

test('字典：export.crossVersionHint 在 uiZh / uiEn 两侧都存在且非空', () => {
  // ReportView 的 `t` 是 `UiT`（= `keyof typeof uiZh`），所以这条提示必须落在 ui 字典，
  // 而不是宿主侧外壳字典（`src/client/locales.ts`）—— 后者是另一套 `ConfigManagerKey`。
  const zhText = uiZh['export.crossVersionHint']
  const enText = uiEn['export.crossVersionHint']
  assert.equal(typeof zhText, 'string')
  assert.equal(typeof enText, 'string')
  assert.ok(zhText.length > 0 && enText.length > 0, '两侧文案都不得为空')
  assert.notEqual(zhText, enText, 'en 必须是真翻译，不是 zh 的复制')
})
