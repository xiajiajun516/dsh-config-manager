/**
 * 守卫：库页弹窗的三处结构不变量。
 *
 * 本仓库没有组件渲染测试框架（沿用 `modal-close-label.test.ts` 的源码守卫模式），
 * 所以这里钉的是**源码形状**，每一条都对应一次实测过的回归：
 *
 *  1. `ConfirmDialog` 的 `description` 槽位必须真的渲染在正文里 ——
 *     稿的删除确认是三段（结论 / 等宽文件名 / 边界说明），少了它就是「缺 2 个元素」。
 *  2. 库页 5 个弹窗**不得再传 `wide`**：`wide` = `.dialogWide`（min(720, 100vw-48, 96%)），
 *     与 `.dialogLibrary` 的 520 是同特异度两条宽度规则，后者在文件里更靠前 ⇒ 永远 wide 赢，
 *     稿的 520 从没生效（实测 562 视口下 = 514）。
 *  3. `.dialogLibrary` 必须显式 `max-width: none` —— 只删 `wide` 不够：
 *     `.dialogCard` 的 `max-width: calc(100vw - 48px)` 同样会把 520 夹回 514。
 *  4. `Badge` 的尺寸档必须是 `data-size`（而不是给每个屏写一份 className 覆盖盒模型）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url))

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

test('ConfirmDialog 渲染 description 槽位（删除确认的第二段）', () => {
  const src = stripComments(read('src/client/common/primitives/ConfirmDialog.tsx'))
  assert.match(src, /description !== undefined/, '必须按存在性渲染，缺省不占位')
  assert.match(src, /css\.confirmDescription/, '必须套 .confirmDescription（等宽文件名那一段的容器）')
  const css = read('src/client/config-manager.module.css')
  assert.match(css, /\.confirmDescription \{/, '样式表里必须有 .confirmDescription')
  assert.match(css, /\.confirmDescription code \{/, '文件名走 code + 等宽')
})

test('删除确认调用点把边界说明走字典（不硬编码）', () => {
  const src = stripComments(read('src/client/library/LibraryActions.tsx'))
  assert.match(src, /backupFiles\.deleteBoundary/, '第二段必须来自字典键')
  const zh = read('src/client/locales/backup.ts')
  assert.match(zh, /'backupFiles\.deleteBoundary'/, '字典里必须有这个键')
})

test('库页弹窗不再传 wide（否则 .dialogLibrary 的 520 永远被压到 514）', () => {
  const src = stripComments(read('src/client/library/LibraryActions.tsx'))
  // 允许注释里提到 wide，源码里不得出现独立的 wide 属性行
  const wideLines = src.split('\n').filter((line) => /^\s+wide\s*$/.test(line))
  assert.equal(wideLines.length, 0, '不得再传 wide；宽度由 .dialogLibrary 决定')
  const modalCount = (src.match(/<Modal(?=[\s>])/g) ?? []).length
  const libraryCount = (src.match(/css\.dialogLibrary(?![A-Za-z])/g) ?? []).length
  assert.ok(modalCount >= 5, `本组件应有 5 个弹窗，实际 ${String(modalCount)}`)
  assert.ok(libraryCount >= modalCount, `每个弹窗都要挂 .dialogLibrary（${String(modalCount)} 个 Modal / ${String(libraryCount)} 次引用）`)
})

test('.dialogLibrary 显式取消 .dialogCard 的 max-width 钳制', () => {
  const css = read('src/client/config-manager.module.css')
  const at = css.indexOf('.dialogLibrary {')
  assert.ok(at > 0, '必须有 .dialogLibrary 规则')
  const block = css.slice(at, css.indexOf('}', at))
  assert.match(block, /width: 520px/, '宽度取稿的 520')
  assert.match(block, /max-width: none/, '必须取消 .dialogCard 的 calc(100vw - 48px) 钳制')
})

test('Badge 尺寸档走 data-size，而不是逐屏 className 覆盖', () => {
  const css = read('src/client/config-manager.module.css')
  assert.match(css, /\.badge\[data-size='stat'\] \{/, 'stat 档必须由 CSS 定义')
  assert.match(css, /\.badge\[data-size='score'\] \{/, 'score 档必须由 CSS 定义')
  const ui = stripComments(read('src/client/common/primitives/ui.tsx'))
  assert.match(ui, /data-size=\{size\}/, 'Badge 必须把 size 落到 data-size')
})
