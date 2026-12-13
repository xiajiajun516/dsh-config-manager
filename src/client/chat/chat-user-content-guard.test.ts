/**
 * 聊天用户消息正文的**委托规则**守卫（`AGENTS.md` §UI 的硬规矩）。
 *
 * 规矩一句话：接管 `conversation.chat.node` 的 `user` cell 之后，**正文不得自绘** ——
 * 必须 `renderFactorySlot('conversation.chat.user.content', …)` 委托宿主，自绘气泡只能当
 * `options.fallback`。
 *
 * 为什么这条要单独钉：
 *  · 自绘气泡在**当下**看不出问题（文字、引用、文件卡都能画出来），只有宿主改图片位实现、
 *    或用户滚动到「带附件的消息」时才暴露成「图片没了 / 与宿主原生消息不同构」；
 *  · 本机没有插件渲染路径（无 DOM/React 运行时），跑不出「图片没渲染」的现象 —— 只能在源码层
 *    钉住**调用形状**，让「顺手改回自绘」这件事变成红灯，而不是一次静默退化。
 *
 * 断言一律钉在调用表达式上：改注释不会误绿，拆掉委托必红。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fsSync from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (rel: string): string => fsSync.readFileSync(path.join(root, rel), 'utf8')

const ENTRY = read('src/client/chat/ChatEntryView.tsx')
const PURE = read('src/client/chat/chat-entry-view.ts')
const SLOTS = read('src/client/chat/chat-slots.ts')

/* ================================================================ 常量与调用形状 */

test('C-01 委托键必须是宿主的 conversation.chat.user.content（不得改名/自造键）', () => {
  assert.ok(
    /export const CHAT_USER_CONTENT_FACTORY = 'conversation\.chat\.user\.content'/.test(PURE),
    'factory 键是宿主契约的一部分，改名等于委托到一条不存在的 factory（FactoryOutlet 会静默走 fallback）',
  )
})

test('C-02 正文必须委托宿主：renderFactorySlot(常量, 入参, { fallback })', () => {
  assert.ok(
    /renderFactorySlot as HostContentFactoryRenderer\)\(/.test(ENTRY),
    '必须通过 renderFactorySlot 渲染正文（宿主的 content factory 渲染位）',
  )
  // 三个参数的形状：键 → 宿主 UserStyleBubble 的入参 → options.fallback
  assert.ok(
    /CHAT_USER_CONTENT_FACTORY,\s*\{[\s\S]{0,400}?\},\s*\{ fallback: ownContent \},/.test(ENTRY),
    '调用形状必须是 renderFactorySlot(键, 入参, { fallback: 自绘气泡 })：自绘只能是 fallback',
  )
})

test('C-03 委托判据是「宿主注册没注册 factory」，不是「renderFactorySlot 在不在」', () => {
  assert.ok(
    /typeof renderFactorySlot === 'function'\s*\?[\s\S]{0,600}?: ownContent/.test(ENTRY),
    '席位在新旧宿主上都存在（standardKit 无条件发放）；用它的有无当判据会让老宿主整条气泡消失',
  )
})

/* ================================================================ 正文不得自绘 */

test('C-04 自绘气泡只能在两处出现：定义处与 fallback/else —— 多一处就是「正文自己画」', () => {
  const hits = ENTRY.match(/ownContent/g) ?? []
  assert.equal(
    hits.length,
    3,
    `ownContent 只应出现 3 次（定义 :354、{ fallback: ownContent }、三元 else）。` +
      `实测 ${hits.length} 次 —— 多出来的那处很可能把自绘气泡直接渲染成了正文。`,
  )
  assert.ok(
    /const ownContent = \(/.test(ENTRY),
    '自绘气泡必须先被命名成 ownContent，才谈得上「只当 fallback」',
  )
})

test('C-05 委托入参逐字对齐宿主 UserStyleBubble（content / loadImage / facts / interactive）', () => {
  for (const field of ['content:', 'loadImage', 'facts:', 'interactive: true']) {
    assert.ok(
      new RegExp(`${field}`).test(ENTRY),
      `入参缺 ${field}：委托后正文由宿主渲染，缺一个字段就等于换了一份不同的气泡`,
    )
  }
})

/* ================================================================ 槽位镜像不得吃掉委托位 */

test('C-06 槽位镜像必须承认 renderMessageImages 已可选（0.2.1 起宿主删掉了它）', () => {
  assert.ok(
    /renderMessageImages\?:/.test(SLOTS),
    '镜像里 renderMessageImages 写成必填会让新宿主上的类型直接错，且诱导实现去走旧的自绘图片位',
  )
  assert.ok(
    /loadImage\?:/.test(SLOTS),
    'loadImage 是新宿主上唯一的图片加载来源（转发给 content factory），镜像里必须给它留席位',
  )
})
