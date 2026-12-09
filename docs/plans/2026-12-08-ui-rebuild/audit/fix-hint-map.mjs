#!/usr/bin/env node
/**
 * fix-hint-map.mjs —— 按裁决 3 拆 `sync-hint` 映射（2026-12-09 夜间）。
 *
 * 问题：`sync-hint` 没有 `only` 字段 → 套到**所有** sync 屏，design 一律 `.sy-hint`。
 *       但 `.sy-hint` 只在部分屏存在（sync-main 是 0 命中），0 命中的屏会产出假「改」。
 * 做法：① 扫描设计稿，算出真正含 `.sy-hint` 的屏集合，写进 `sync-hint.only`；
 *       ② 给 `sync-main` 新增 `sync-main-desc`（design `.sy-card-desc`，impl `[class*="hint"]`），
 *          因为该屏的灰色说明用的是卡片描述类。
 * 幂等：重复运行不会重复插入 `sync-main-desc`，`only` 每次按扫描结果重写。
 *
 * 用法：node docs/plans/2026-12-08-ui-rebuild/audit/fix-hint-map.mjs [--dry]
 * 只读设计稿，只写 style-map.json。
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = import.meta.dirname
const REPO = join(HERE, '../../../..')
const DESIGN = join(REPO, '.tmp/design/sync-page')
const MAP = join(HERE, 'style-map.json')
const dry = process.argv.includes('--dry')

const screens = readdirSync(DESIGN)
  .filter((f) => f.endsWith('.html') && f !== '_shell.html')
  .map((f) => f.replace(/\.html$/, ''))

/** 该屏的设计稿里是否真的渲染了 `.sy-hint` / `.sy-card-desc`。 */
function countClass(screen, cls) {
  const html = readFileSync(join(DESIGN, `${screen}.html`), 'utf8')
  return (html.match(new RegExp(`class="[^"]*${cls}`, 'g')) ?? []).length
}

const withHint = screens.filter((s) => countClass(s, 'sy-hint') > 0)
const withDesc = screens.filter((s) => countClass(s, 'sy-card-desc') > 0)

const map = JSON.parse(readFileSync(MAP, 'utf8'))
const hint = map.components.find((c) => c.id === 'sync-hint')
if (hint === undefined) throw new Error('components 里找不到 sync-hint')
const before = JSON.stringify(hint)
hint.only = withHint

const descId = 'sync-main-desc'
let added = false
if (!map.components.some((c) => c.id === descId)) {
  map.components.push({
    id: descId,
    label: '卡内灰色说明',
    design: '[data-slot="main"] .sy-card-desc',
    impl: '[class*="hint"]',
    only: withDesc,
    note: 'sync-main 的灰色说明是卡片描述类（.sy-card-desc），不是 .sy-hint；裁决 3 拆条 2026-12-09',
  })
  added = true
}

console.log(`含 .sy-hint 的屏（${withHint.length}）：${withHint.join(', ') || '—'}`)
console.log(`含 .sy-card-desc 的屏（${withDesc.length}）：${withDesc.join(', ') || '—'}`)
console.log(`sync-hint.only 前：${before}`)
console.log(`sync-hint.only 后：${JSON.stringify(hint.only)}`)
console.log(`${descId} ${added ? '已新增' : '已存在，跳过'}`)
if (!dry) {
  writeFileSync(MAP, `${JSON.stringify(map, null, 2)}\n`, 'utf8')
  console.log('written')
} else {
  console.log('dry-run, not written')
}
