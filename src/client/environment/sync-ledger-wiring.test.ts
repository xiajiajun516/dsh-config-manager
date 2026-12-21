/**
 * 环境 › 空间：统一「占用与删除」页对同步账本数据源与 wipe 流程的接线守卫（无 DOM）。
 *
 * 原守卫钉的是旧 `SyncLedgerSpaceCard`（cleanup preview/apply）；新页改为合并账本行 +
 * `wipe-preview` / `wipe-apply`，这里保留「宿主 → 环境面板 → 空间页 → 卡片」的数据源透传链，
 * 以及账本读/预览/执行的真实调用点。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const HERE = import.meta.dirname
const read = (rel: string): string => readFileSync(join(HERE, rel), 'utf8')

test('环境 › 空间接线：同步账本的数据源与文案从宿主一路传到统一单卡', () => {
  const section = read('../ConfigManagerSection.tsx')
  assert.match(section, /<EnvironmentPanel[\s\S]*?syncApi=\{syncApi\}[\s\S]*?syncT=\{syncT\}/)
  const panel = read('./EnvironmentPanel.tsx')
  assert.match(panel, /<EnvironmentSpaceView[^>]*syncApi=\{syncApi\}/)
  assert.match(panel, /<EnvironmentSpaceView[^>]*syncT=\{syncT\}/)
  const space = read('./EnvironmentSpaceView.tsx')
  assert.match(space, /<DiskUsageCard api=\{api\} fillViewport syncApi=\{syncApi\} syncT=\{syncT\}/)
  const disk = read('../recovery/DiskUsageCard.tsx')
  assert.match(disk, /<SpaceUsageCard api=\{props\.api\} syncApi=\{props\.syncApi\} syncT=\{props\.syncT\}/)
  const card = read('./SpaceUsageCard.tsx')
  assert.match(card, /syncApi\.getSyncV2LedgerSpace\(\)/)
  assert.match(card, /syncApi\.previewSyncV2LedgerWipe\(\)/)
  assert.match(card, /syncApi\.applySyncV2LedgerWipe\(current\.ledgerPlanId\)/)
  assert.match(card, /syncT === undefined[\s\S]*?syncT\(key, params\)/)
  assert.match(card, /<SpaceDeleteDialog/)
  assert.match(card, /onConfirm=\{confirmDelete\}/)
  assert.equal(card.includes('previewSyncV2LedgerCleanup'), false, '新页不得调用旧 cleanup preview')
  assert.equal(card.includes('applySyncV2LedgerCleanup'), false, '新页不得调用旧 cleanup apply')
})

test('环境 › 空间接线：账本行与 sync 同时勾选时走纯模型计划的磁盘删除分支（不单独 wipe）', () => {
  const card = read('./SpaceUsageCard.tsx')
  assert.match(card, /planSpaceDelete\(selectedIds\)/, '必须由纯模型决定 preview 计划')
  assert.match(card, /plan\.previewLedger/, '账本预览按计划执行')
  assert.match(card, /plan\.diskAreas/, '磁盘预览按计划执行')
  assert.match(card, /current\.plan\.runLedgerWipe/, '执行阶段仅在需要时调用账本 wipe')
})
