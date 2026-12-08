/**
 * env-P01 / env-P02 客户端守卫：档案错误码 → 文案必须**按结构化 code 查表**，
 * 不能只靠 `message.includes(code)`。
 *
 * 为什么需要：route 回写 `{ error: message, code }`，`ConfigManagerApiError` 也透传 `code`；
 * 但 `deleteFailed` / `copyFailed` 的 message 是裸 OS 文本（`EPERM: …` / `copyFailed: EACCES …`），
 * `message.includes('deleteFailed')` 永远不命中 ⇒ 用户看到 `EPERM…` 而不是
 * 「删除失败：档案目录被占用或权限不足，档案仍在磁盘上」。
 *
 * 本仓库 React 侧无组件测试框架，沿用 `profiles-incomplete-ui.test.ts` 的**源码守卫**模式：
 *  1. `ERROR_CODES` 必须含 `copyFailed`（否则查表表本身缺项）；
 *  2. `profileErrorText` 必须先读 `error.code`，字符串包含只作回落；
 *  3. `profiles.error.copyFailed` 必须在 zh / en 两套字典里都存在。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../locales.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const PANEL = path.join(ROOT, 'src', 'client', 'environment', 'EnvironmentPanel.tsx')

/** 剥掉块注释与行注释（注释里提到同一处文字会造成假阳性）。 */
function stripComments(src: string): string {
  return src.replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

const panelSrc = stripComments(fs.readFileSync(PANEL, 'utf8'))

const FN_START = panelSrc.indexOf('function profileErrorText(')

test('env-P01 UI：ERROR_CODES 必须包含 copyFailed（查表表缺项 ⇒ 落 generic 显示裸英文码）', () => {
  const decl = panelSrc.match(/const ERROR_CODES = \[([^\]]*)\] as const/)
  assert.ok(decl !== null, '找不到 ERROR_CODES 声明')
  const codes = (decl[1] ?? '').split(',').map((item) => item.trim().replace(/^'|'$/g, '')).filter((item) => item !== '')
  assert.ok(codes.includes('copyFailed'), 'ERROR_CODES 缺 copyFailed：manager 抛的 copyFailed 永远查不到文案')
  assert.ok(codes.includes('deleteFailed'), 'ERROR_CODES 必须保留 deleteFailed')
})

test('env-P02 UI：profileErrorText 必须先读 error.code，字符串包含只作回落', () => {
  assert.ok(FN_START > 0, '找不到 profileErrorText')
  const body = panelSrc.slice(FN_START, panelSrc.indexOf('\n}', FN_START))

  const rawCodeAt = body.indexOf('rawCode')
  const fallbackAt = body.indexOf('message === c || message.includes(c)')
  assert.ok(rawCodeAt > 0, 'profileErrorText 必须读 error 上的 code 字段（结构化错误已透传它）')
  assert.ok(fallbackAt > rawCodeAt, 'code 必须先于 message 字符串匹配被判定，否则 deleteFailed 的裸 OS 文本会漏成 generic')

  assert.match(body, /error as \{ code\?: unknown \}/, '按结构化 code 读，不得靠 message 里出现码名')
})

test('env-P01 UI：profiles.error.copyFailed 在 zh / en 两套字典都存在', () => {
  const key = 'profiles.error.copyFailed' as const
  assert.equal(typeof zh[key], 'string', 'zh 缺 profiles.error.copyFailed')
  assert.equal(typeof en[key], 'string', 'en 缺 profiles.error.copyFailed')
  assert.ok(zh[key].length > 0 && en[key].length > 0, '文案不能为空')
})

test('env-P02 UI：deleteFailed 文案必须说清「档案仍在磁盘上」（用户据此判断要不要重试）', () => {
  assert.match(zh['profiles.error.deleteFailed'], /仍在磁盘上/)
  assert.match(en['profiles.error.deleteFailed'], /still on disk/)
})
