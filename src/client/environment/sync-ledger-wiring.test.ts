import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const HERE = import.meta.dirname
const read = (rel: string): string => readFileSync(join(HERE, rel), 'utf8')

test('环境 › 空间接线：同步账本卡的数据源与文案从宿主一路传到卡片', () => {
  const section = read('../ConfigManagerSection.tsx')
  assert.match(section, /<EnvironmentPanel[\s\S]*?syncApi=\{syncApi\}[\s\S]*?syncT=\{syncT\}/)
  const panel = read('./EnvironmentPanel.tsx')
  assert.match(panel, /<EnvironmentSpaceView[^>]*syncApi=\{syncApi\}/)
  assert.match(panel, /<EnvironmentSpaceView[^>]*syncT=\{syncT\}/)
  const space = read('./EnvironmentSpaceView.tsx')
  assert.match(space, /<SyncLedgerSpaceCard/)
  assert.match(space, /refreshToken=\{refreshToken\}/)
  const card = read('./SyncLedgerSpaceCard.tsx')
  assert.match(card, /syncApi\.getSyncV2LedgerSpace\(\)/)
  assert.match(card, /syncApi\.previewSyncV2LedgerCleanup\(\)/)
  assert.match(card, /syncApi\.applySyncV2LedgerCleanup\(current\.planId\)/)
  assert.match(card, /<ConfirmDialog/)
  assert.match(card, /ledgerSpace\.confirmMessage/)
  assert.match(card, /onCleaned\?\.\(\)/)
})
