/**
 * 磁盘卡 · 遗留数据渲染守卫（env-D01）。
 *
 * 为什么必须是源码守卫：`src/ui/library/disk-usage-view.ts` 已经算出 `legacy` 行（纯函数有单测），
 * `src/core/disk-usage.ts` 也已经把 `checkpoints/` 这类旧目录体检出来 —— 唯一缺的是
 * **组件根本没读 `vm.legacy`**。类型检查（字段存在且被类型化）、view 单测（模型有值）
 * 全都抓不到「算出来却不画」，只有真实渲染可见。
 *
 * 反向断言（改回旧实现必须红灯）：
 *  - 卡片不渲染 `vm.legacy` → 用户看到「总计很小但磁盘在涨」；
 *  - 丢掉 legacy.hint → 用户会以为点「立即清理」能腾出这块空间；
 *  - 读不到时显示 0 字节 → 用户以为盘是空的。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const CARD_PATH = 'src/client/environment/maintenance/DiskUsageCard.tsx'
const card = readFileSync(CARD_PATH, 'utf8')

/** 截出遗留数据那段渲染块（从 `vm.legacy` 起 1400 字符；足够覆盖标题/说明/行/未统计分支） */
function legacyBlock(): string {
  const at = card.indexOf('vm.legacy')
  assert.ok(at >= 0, CARD_PATH + ' 里找不到 vm.legacy —— 遗留数据又没被渲染')
  return card.slice(at, at + 1400)
}

test('D01：遗留数据行必须真的画出来（不是只算不画）', () => {
  assert.match(card, /vm\.legacy\.map\(/, '末尾必须逐条渲染 vm.legacy（否则模型算出来也看不见）')
  assert.match(card, /diskUsage\.legacy\.title/, '遗留数据必须有独立分组标题（与上方分区区分开）')
  assert.match(
    card,
    /diskUsage\.legacy\.hint/,
    '必须说明「插件不再读取 / 不会自动删除 / 不计入上方合计」（否则用户以为清理能腾出它）',
  )
})

test('D01：遗留数据与上方分区同形（区域名 + 体积 + 策略），不合并进合计', () => {
  const block = legacyBlock()
  for (const cls of ['duList', 'duRow', 'duRowName', 'duRowSize', 'duRowPolicy']) {
    assert.ok(block.includes('css.' + cls), '遗留行必须复用 .duRow 系列（与分区行同形）: ' + cls)
  }
  assert.ok(
    block.includes("t('diskUsage.policy.protected')"),
    '遗留行策略必须标 protected（只报告、不提供清理）',
  )
})

test('D01：遗留目录读不到时显示「未统计」，绝不伪报 0 字节', () => {
  const block = legacyBlock()
  assert.match(
    block,
    /unreadable \? t\('diskUsage\.unreadable'\)/,
    'unreadable 必须走「未统计」文案（硬边界：读不出 ≠ 0）',
  )
})
