/**
 * 环境 › 空间页的布局硬约束（源码级守卫，无 DOM 测试环境）。
 *
 * 2026-12-19 用户截图（约 901×784）：顶部「磁盘占用」卡之后的「释放空间」卡与
 * 「同步账本与祖先缓存」卡重叠。根因是空间页有三张兄弟卡、`DiskUsageCard` 的
 * fillViewport 分支又自建了一层 `.envSpaceBody`，第三张卡挤进来后释放空间卡溢出。
 *
 * B 方案（用户已确认）：底部只保留**一张**清理卡，内部用分隔线分成
 * 「释放空间」与「同步账本与祖先缓存」两个分区；`EnvironmentSpaceView` 只挂
 * 磁盘占用卡一棵组件树，同步账本区作为 `cleanupExtra` 嵌进同一张底部卡。
 *
 * 反向断言（改回旧结构必须红灯）：
 *  - 同步账本区作为独立兄弟节点出现 → 又变成三张卡、底部重叠；
 *  - `DiskUsageCard` 或 `SyncLedgerSpaceCard` 再画 `.envSpaceBody` / 第二层 Card → 双边框、竞争高度；
 *  - 底部合并卡没有内部滚动 / 磁盘卡失去 min-height 240px → 变矮窗口裁切或压扁重叠。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadBundledCss } from '../../../scripts/css-bundle.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'))
const SPACE = fs.readFileSync(path.join(ROOT, 'src/client/environment/EnvironmentSpaceView.tsx'), 'utf8')
const LEDGER = fs.readFileSync(path.join(ROOT, 'src/client/environment/SyncLedgerSpaceCard.tsx'), 'utf8')
const DISK = fs.readFileSync(path.join(ROOT, 'src/client/recovery/DiskUsageCard.tsx'), 'utf8')

/** 取一条 CSS 规则的声明块（找不到 → null）。 */
function ruleBody(selector: string): string | null {
  const at = CSS.indexOf('\n' + selector + ' {')
  if (at < 0) return null
  const end = CSS.indexOf('}', at)
  return end < 0 ? null : CSS.slice(at, end)
}

test('空间-01 EnvironmentSpaceView 只有磁盘占用卡 + 一张底部清理卡，同步账本区不再是独立第三张卡', () => {
  assert.match(SPACE, /className=\{css\.pageContent\}/, '空间页仍用 .pageContent 承载两块布局')
  assert.equal((SPACE.match(/css\.pageContent/g) ?? []).length, 1, '只允许一个页面内容栈')
  assert.equal((SPACE.match(/<DiskUsageCard\b/g) ?? []).length, 1, '磁盘占用卡只能挂载一次')
  assert.equal((SPACE.match(/<SyncLedgerSpaceCard\b/g) ?? []).length, 1, '同步账本区只能挂载一次')
  assert.match(
    SPACE,
    /<DiskUsageCard[\s\S]*?cleanupExtra=\{[\s\S]*?<SyncLedgerSpaceCard/,
    '同步账本区必须作为 cleanupExtra 嵌入底部合并卡，不能作为兄弟卡并列',
  )
  assert.match(
    SPACE,
    /:\s*undefined\s*\}/,
    '宿主未提供同步数据源时必须传 undefined（否则空底部卡会在加载态冒出来）',
  )
  assert.doesNotMatch(SPACE, /envSpaceBody/, '空间页不得再出现自建的双卡容器 .envSpaceBody')
})

test('空间-02 DiskUsageCard 的 fillViewport 分支只负责磁盘卡与一张底部合并卡', () => {
  const at = DISK.indexOf('if (!fillViewport) return usageCard')
  assert.ok(at >= 0, 'fillViewport 分支必须存在')
  const tail = DISK.slice(at)
  assert.doesNotMatch(DISK, /envSpaceBody/, 'fillViewport 不得再包一层 .envSpaceBody 与外部竞争高度')
  assert.equal((tail.match(/<Card\b/g) ?? []).length, 1, 'fillViewport 分支只允许一张底部合并 Card（加顶部磁盘卡已在 usageCard 里）')
  assert.match(tail, /className=\{css\.envCleanupCard\}/, '底部合并卡挂 .envCleanupCard')
  assert.match(tail, /\{showCleanup && cleanupBlock\}/, '第一区必须是原有释放空间内容（磁盘卡就绪时渲染）')
  assert.match(tail, /\{cleanupExtra\}/, '第二区必须渲染传入的同步账本区')
  assert.match(tail, /css\.envCleanupDivider/, '两区之间必须有分隔线元素')
  assert.match(tail, /role="separator"/, '分隔线要有语义角色')
  // 第一区未就绪（磁盘卡加载/失败）时不能只剩一条悬空分隔线
  assert.match(
    tail,
    /\{showCleanup && cleanupExtra !== undefined && \(\s*<div className=\{css\.envCleanupDivider\}/,
    '分隔线只在释放空间区确实渲染时出现',
  )
  assert.match(tail, /<ConfirmDialog/, 'fillViewport 仍要挂清理确认弹窗（只渲染一次）')
})

test('空间-03 SyncLedgerSpaceCard 改为可嵌入的无外层 Card 分区', () => {
  assert.doesNotMatch(LEDGER, /<Card\b/, '同步账本区不得再画第二层 Card 边框/背景')
  assert.doesNotMatch(LEDGER, /css\.envCleanupCard/, '同步账本区不再自己占一张底部卡')
  assert.match(LEDGER, /className=\{css\.envCleanupSection\}/, '同步账本区要有自己的分区包装（可带 aria-busy）')
  assert.match(LEDGER, /aria-busy=\{status === 'loading' \|\| busy \? 'true' : undefined\}/, '嵌入后仍保留加载/清理中的忙碌语义')
  assert.match(LEDGER, /<ConfirmDialog/, '第二区仍保留自己的二次确认弹窗')
})

test('空间-04 非 fillViewport 的磁盘卡固定高度与卡内清理行为不变', () => {
  assert.match(
    DISK,
    /\{!fillViewport && <div className=\{css\.duInlineCleanup\}>\{cleanupBlock\}<\/div>\}/,
    '非 fillViewport 仍把释放空间内嵌在磁盘卡里',
  )
  assert.match(DISK, /!fillViewport && \(\s*<ConfirmDialog/, '非 fillViewport 仍把确认弹窗挂在卡内')
  const diskBody = ruleBody('.diskUsageCard')
  assert.ok(diskBody !== null, '.diskUsageCard 规则必须保留')
  assert.match(diskBody, /height:\s*var\(--cm-disk-card-h\)/, '非 fillViewport 固定高度不变')
  assert.match(diskBody, /min-height:\s*var\(--cm-disk-card-h\)/, '非 fillViewport 最小高度不变')
  assert.match(diskBody, /max-height:\s*var\(--cm-disk-card-h\)/, '非 fillViewport 最大高度不变')
})

test('空间-05 CSS 契约：顶部磁盘卡吃剩余高度，底部合并卡自身内滚且不被压扁', () => {
  assert.equal(ruleBody('.envSpaceBody'), null, '旧的双卡容器 .envSpaceBody 应删除')
  const card = ruleBody('.envSpaceCard')
  assert.ok(card !== null, '.envSpaceCard 规则必须存在')
  assert.match(card, /flex:\s*1 100 auto/, '磁盘占用卡吃掉剩余高度，且空间不足时优先压缩自身')
  assert.match(card, /box-sizing:\s*border-box/, 'min-height 240px 必须按外框计算（渲染高度不低于 240px）')
  assert.match(card, /min-height:\s*240px/, '磁盘占用卡不得被压到 240px 以下（否则与底部卡重叠）')
  assert.match(card, /height:\s*auto/, '覆盖 .diskUsageCard 的固定高度')
  assert.match(card, /max-height:\s*none/, '覆盖 .diskUsageCard 的最大高度')
  const bottom = ruleBody('.envCleanupCard')
  assert.ok(bottom !== null, '.envCleanupCard 规则必须存在')
  assert.match(bottom, /flex:\s*0 1 auto/, '底部合并卡按内容占高、空间不足时可收缩')
  assert.match(bottom, /min-height:\s*0/, '允许收缩到可用高度以内，而不是溢出盖住别的卡')
  assert.match(bottom, /overflow-y:\s*auto/, '变矮时两区内容在合并卡自身内部滚动')
  assert.match(bottom, /margin-bottom:\s*0/, '底部卡不带额外下外边距')
  const divider = ruleBody('.envCleanupDivider')
  assert.ok(divider !== null, '.envCleanupDivider 规则必须存在')
  assert.match(divider, /margin:\s*10px 0/, '两区之间 10px 节奏')
  assert.match(divider, /border-top:\s*1px solid var\(--cm-line-1\)/, '两区之间一条分隔线')
})
