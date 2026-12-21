/**
 * 环境 › 空间：统一「占用与删除」单卡页面的布局硬约束（源码级守卫，无 DOM 测试环境）。
 *
 * 2026-12-21 批准 mockup 取代旧的「磁盘占用 + 释放空间 + 同步账本」多卡布局：
 *  - 页面只有一张 `.spaceCard`，占满 `.pageContent` 且自身不溢出（整页不滚动）；
 *  - 卡内三段：固定 `.spaceHead` → 可滚动 `.spaceList`（常显自绘滚动条）→ 固定 `.spaceFooter`；
 *  - 旧 `.envSpaceBody` / `.envSpaceCard` / `.envCleanupCard` / `SyncLedgerSpaceCard` 不得回潮；
 *  - `DiskUsageCard` 非 fillViewport 旧行为保留（由既有 files-layout / legacy 守卫继续钉住）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadBundledCss } from '../../../scripts/css-bundle.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'))
const SPACE = fs.readFileSync(path.join(ROOT, 'src/client/environment/EnvironmentSpaceView.tsx'), 'utf8')
const DISK = fs.readFileSync(path.join(ROOT, 'src/client/recovery/DiskUsageCard.tsx'), 'utf8')
const CARD = fs.readFileSync(path.join(ROOT, 'src/client/environment/SpaceUsageCard.tsx'), 'utf8')
const DIALOG = fs.readFileSync(path.join(ROOT, 'src/client/environment/SpaceDeleteDialog.tsx'), 'utf8')

/** 取一条 CSS 规则的声明块（找不到 → null）。 */
function ruleBody(selector: string): string | null {
  const at = CSS.indexOf('\n' + selector + ' {')
  if (at < 0) return null
  const end = CSS.indexOf('}', at)
  return end < 0 ? null : CSS.slice(at, end)
}

test('SL-01 空间页只挂一张卡：EnvironmentSpaceView → DiskUsageCard(fillViewport) → SpaceUsageCard', () => {
  assert.match(SPACE, /className=\{css\.pageContent\}/, '空间页仍用 .pageContent 承载子视图')
  assert.equal((SPACE.match(/<DiskUsageCard\b/g) ?? []).length, 1, '空间页只能挂一个磁盘占用入口')
  assert.doesNotMatch(SPACE, /<SyncLedgerSpaceCard|envCleanup|envSpaceBody/, '旧多卡结构不得回潮')
  assert.equal(fs.existsSync(path.join(ROOT, 'src/client/environment/SyncLedgerSpaceCard.tsx')), false, '旧同步账本卡文件已删除')
  assert.match(DISK, /if \(props\.fillViewport === true\)[\s\S]*?<SpaceUsageCard/, 'fillViewport 必须走统一单卡组件')
  assert.doesNotMatch(DISK, /envSpaceBody|envCleanupCard|cleanupExtra/, '旧 fillViewport 双卡/合并卡实现应移除')
  assert.equal((CARD.match(/<Card\b/g) ?? []).length, 1, '统一空间页只允许一张外层 Card')
  assert.match(CARD, /<Card className=\{css\.spaceCard\}/, '唯一外层卡挂 .spaceCard')
  assert.doesNotMatch(CARD, /<Card\b[^>]*css\.(?:env|du|card)/, '不得再套第二张 Card')
})

test('SL-02 单卡占满且整页不滚动：卡 flex 填充、内部列表独立滚动、头尾固定', () => {
  const card = ruleBody('.spaceCard')
  assert.ok(card !== null, '.spaceCard 规则必须存在')
  assert.match(card, /flex:\s*1 1 auto/, '卡片吃满 .pageContent 剩余高度')
  assert.match(card, /min-height:\s*0/, 'flex 子项必须可收缩（否则把 shellMain 撑出整页滚动）')
  assert.match(card, /display:\s*flex/, '卡内纵向 flex 三段布局')
  assert.match(card, /flex-direction:\s*column/, '卡内纵向 flex 三段布局')
  assert.match(card, /overflow:\s*hidden/, '卡内不向卡外溢出（旧重叠问题根因）')
  assert.match(card, /padding:\s*0/, '原语 Card 的 padding 由头部/列表/底栏各段分别提供')
  assert.match(card, /margin:\s*0/, '底栏贴卡底，不把卡片顶离 pageContent')

  const head = ruleBody('.spaceHead')
  assert.ok(head !== null, '.spaceHead 规则必须存在')
  assert.match(head, /flex:\s*none/, '卡头固定，不随列表压缩')
  const list = ruleBody('.spaceList')
  assert.ok(list !== null, '.spaceList 规则必须存在')
  assert.match(list, /flex:\s*1 1 auto/, '仅列表吃剩余高度')
  assert.match(list, /min-height:\s*0/, '列表可收缩后才能内部滚动')
  assert.match(list, /overflow-y:\s*auto/, '15 行列表自身滚动（页面不整页滚）')
  assert.match(list, /scrollbar-gutter:\s*stable/, '滚动条常驻槽位，内容不横跳')
  const foot = ruleBody('.spaceFooter')
  assert.ok(foot !== null, '.spaceFooter 规则必须存在')
  assert.match(foot, /flex:\s*none/, '底栏固定在卡内，不随列表滚走')
  assert.match(foot, /border-top:\s*1px solid var\(--cm-line-1\)/, '底栏与列表之间有分隔线')

  assert.match(
    CSS,
    /\.spaceList::-webkit-scrollbar\s*\{[\s\S]*?width:\s*10px/,
    '列表需要常显的自绘滚动条（Windows 默认滚动条在深色卡面不可见）',
  )
  assert.match(
    CSS,
    /\.spaceList::-webkit-scrollbar-thumb\s*\{[\s\S]*?background:\s*color-mix\(in srgb,\s*var\(--cm-text-3\) 60%,\s*transparent\)/,
    '滚动条 thumb 用 --cm-* token 的 color-mix，不得硬编码颜色',
  )
})

test('SL-03 JSX 顺序与 DOM 结构：卡头 → 提示/错误或列表 → 固定底栏；列表行含复选框/名称标签/meta/大小', () => {
  const headAt = CARD.indexOf('css.spaceHead')
  const listAt = CARD.indexOf('css.spaceList')
  const footerAt = CARD.indexOf('css.spaceFooter')
  assert.ok(headAt >= 0 && listAt > headAt && footerAt > listAt, '卡头、列表、底栏必须按固定顺序渲染')
  assert.match(CARD, /model\.rows\.map\(/, '15 行模型必须真的逐行渲染（不是只算不画）')
  assert.match(CARD, /role="list"/, '行列表 role=list')
  assert.match(CARD, /role="listitem"/, '行 role=listitem')
  assert.match(CARD, /type="checkbox"[\s\S]*?checked=\{row\.selected\}[\s\S]*?disabled=\{row\.disabled \|\| deleting \|\| previewing\}/, '复选框由行模型驱动，预览/执行中全禁用')
  assert.match(CARD, /aria-label=\{t\('spaceDelete\.selectRow',\s*\{\s*name:\s*row\.label\s*\}\)\}/, '行复选框必须有含行名的无障碍名')
  assert.match(CARD, /css\.spaceRowName/, '行名')
  assert.match(CARD, /css\.spaceRowMeta/, '行说明/文件数')
  assert.match(CARD, /css\.spaceRowError/, '失败行行内红字原因')
  assert.match(CARD, /css\.spaceRowSize/, '右对齐大小')
  assert.match(CARD, /spaceDelete\.footerSelected/, '底栏固定显示已选/预计释放')
  assert.match(CARD, /spaceDelete\.dangerHint/, '含不可恢复项时显示提示')
  assert.match(CARD, /<SpaceDeleteDialog/, '确认弹窗接在卡内')

  const bodyIndex = DIALOG.indexOf('<Modal.Body')
  const ackIndex = DIALOG.indexOf('css.spaceDlgAck')
  const footerIndex = DIALOG.indexOf('<Modal.Footer>')
  assert.ok(bodyIndex >= 0 && ackIndex > bodyIndex && footerIndex > ackIndex, '弹窗结构：可滚动正文 → 固定知晓行 → 固定按钮区')
})

test('SL-04 状态覆盖：加载骨架/错误重试/未统计 info/空态/预览确认/执行中', () => {
  assert.match(CARD, /<SkeletonRows count=\{7\}/, '加载态给 7 行骨架')
  assert.match(CARD, /spaceDelete\.loadFailed[\s\S]*?t\('commonRetry'\)/, '加载失败给错误横幅与重试按钮')
  assert.match(CARD, /spaceDelete\.notice\.unreadable/, '未统计行给 info 提示条（不计合计、不可勾选）')
  assert.match(CARD, /spaceDelete\.empty/, '空/全 0 态给 info 提示条')
  assert.match(CARD, /spaceDeleteConfirmModel\(model\.rows,\s*pending\.previewTotalBytes/, '确认弹窗模型由 preview 合计驱动')
  assert.match(CARD, /spaceDelete\.preparing/, 'preview 阶段按钮 loading 文案')
  assert.match(CARD, /spaceDelete\.deleting/, '执行中按钮显示 正在删除…')
  assert.match(CARD, /loading=\{previewing \|\| deleting\}/, '预览/执行共用按钮 loading 态')
  assert.match(CARD, /disabled=\{loading \|\| diskStatus === 'error' \|\| previewing \|\| deleting \|\| selection\.count === 0\}/, '未选/加载/错误/预览/执行中禁用主按钮')
  assert.match(CARD, /disabled=\{loading \|\| previewing \|\| deleting\}/, '执行中禁用刷新')
})

test('SL-05 旧空间卡 CSS 全部移除，非 fillViewport 的 .diskUsageCard 固定高度不受影响', () => {
  for (const selector of ['.envSpaceBody', '.envSpaceCard', '.envCleanupCard', '.envCleanupSection', '.envCleanupDivider']) {
    assert.equal(ruleBody(selector), null, `旧样式 ${selector} 应删除（防死样式/回潮）`)
  }
  const disk = ruleBody('.diskUsageCard')
  assert.ok(disk !== null, '非 fillViewport 旧磁盘卡样式必须保留')
  assert.match(disk, /height:\s*var\(--cm-disk-card-h\)/, '旧固定高度不变')
  assert.match(disk, /min-height:\s*var\(--cm-disk-card-h\)/, '旧最小高度不变')
  assert.match(disk, /max-height:\s*var\(--cm-disk-card-h\)/, '旧最大高度不变')
  assert.match(DISK, /<div className=\{css\.duInlineCleanup\}>\{cleanupBlock\}<\/div>/, '旧卡内嵌释放空间保留给非 fillViewport')
  assert.match(DISK, /vm\.legacy\.map\(/, '旧遗留数据渲染保留')
})

test('SL-06 样式 token 契约：新规则颜色只用 --cm-*（含滚动条/选中底/行内错误）', () => {
  const selectors = ['.spaceCard', '.spaceHead', '.spaceRow', '.spaceFooter', '.spaceDlgAck', '.spaceList::-webkit-scrollbar-thumb']
  for (const selector of selectors) {
    const body = selector === '.spaceList::-webkit-scrollbar-thumb' ? ruleBody('.spaceList::-webkit-scrollbar-thumb') : ruleBody(selector)
    assert.ok(body !== null, `${selector} 规则存在`)
    assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, `${selector} 不得硬编码颜色`)
  }
  const row = ruleBody('.spaceRow')
  assert.ok(row !== null)
  assert.match(row, /grid-template-columns:\s*16px minmax\(0,\s*1fr\) auto/, '行几何与 mockup 一致：复选框 | 主体 | 大小')
  assert.match(row, /column-gap:\s*10px/, '列间距 10px')
  const selected = ruleBody(".spaceRow[data-selected='true']")
  assert.ok(selected !== null, '选中行样式必须存在')
  assert.match(selected, /var\(--cm-brand\)/, '选中行用品牌 token，深色/浅色跟随宿主')
})
