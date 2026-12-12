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
const PANEL_FILES = ['EnvironmentPanel.tsx', 'EnvironmentProfilesView.tsx', 'use-environment-profiles.ts', 'ProfileActionDialogs.tsx']
  .map((f) => path.join(ROOT, 'src', 'client', 'environment', f))
const readPanel = (): string => PANEL_FILES.map((p) => fs.readFileSync(p, 'utf8')).join('\n')

/** 剥掉块注释与行注释（注释里提到同一处文字会造成假阳性）。 */
function stripComments(src: string): string {
  return src.replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

const panelSrc = stripComments(readPanel())

const FN_START = panelSrc.indexOf('function profileErrorText(')

test('env-P01 UI：ERROR_CODES 必须包含 copyFailed（查表表缺项 ⇒ 落 generic 显示裸英文码）', () => {
  const decl = panelSrc.match(/const ERROR_CODES = \[([^\]]*)\] as const/)
  assert.ok(decl !== null, '找不到 ERROR_CODES 声明')
  const codes = (decl[1] ?? '').split(',').map((item) => item.trim().replace(/^'|'$/g, '')).filter((item) => item !== '')
  assert.ok(codes.includes('copyFailed'), 'ERROR_CODES 缺 copyFailed：manager 抛的 copyFailed 永远查不到文案')
  assert.ok(codes.includes('deleteFailed'), 'ERROR_CODES 必须保留 deleteFailed')
  // env-P01（第三轮）：checkProfileName 抛的正是这个码（空 / 超 64 / 含分隔符 / . / .. / node_modules）
  assert.ok(codes.includes('invalidNameInput'), 'ERROR_CODES 缺 invalidNameInput：输入校验失败会落 generic 显示裸英文码')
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

test('env-P01（第三轮）UI：invalidNameInput 在 zh / en 两套字典都存在且讲清判据', () => {
  const key = 'profiles.error.invalidNameInput' as const
  assert.equal(typeof zh[key], 'string', 'zh 缺 profiles.error.invalidNameInput')
  assert.equal(typeof en[key], 'string', 'en 缺 profiles.error.invalidNameInput')
  // 用户撞到的原因是「名字本身不合法」，文案必须给出可操作判据，不是一句「不合法」
  assert.match(zh[key], /64/)
  assert.match(en[key], /64/)
})

test('env-P03 UI：格式版本基准取路由回传的 currentSessionFormatVersion，不再用当前档案行', () => {
  // 基准必须来自 GET /profiles 的 currentSessionFormatVersion（本实例的真实格式版本）
  assert.ok(panelSrc.includes('snapshot.currentSessionFormatVersion'), '必须读 snapshot.currentSessionFormatVersion')
  // 旧判据（当前档案行自己的 sessionFormatVersion）依赖该档案的 node_modules，没装依赖时恒 null ⇒ 整列沉默
  assert.doesNotMatch(
    panelSrc,
    /profileList\.find\(\(p\) => p\.isCurrent\)\?\.sessionFormatVersion/,
    '基准不得再从当前档案行推导',
  )
})

test('env-P06 UI：外部实例（无 URL）至少可复制端口，不伪造「打开」', () => {
  assert.match(panelSrc, /record\.url === null && record\.port !== null/, '无 URL 且有端口时必须给复制入口')
  assert.ok(panelSrc.includes("copyText(String(record.port), t)"), '复制的是端口号本身')
  assert.equal(typeof zh['profiles.running.copyPort'], 'string', 'zh 缺 profiles.running.copyPort')
  assert.equal(typeof en['profiles.running.copyPort'], 'string', 'en 缺 profiles.running.copyPort')
})

test('env-P10 UI：详情里的档案目录可复制（复用 copyText，不新造组件）', () => {
  assert.ok(panelSrc.includes('copyText(detail.dir, t)'), '目录必须可复制：用户要拿它去文件管理器/终端')
  assert.doesNotMatch(panelSrc, /CopyButton/, '仓库没有 CopyButton 组件，不得新造第二套复制原语')
})
