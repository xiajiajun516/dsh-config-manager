/**
 * v1 → v2 迁移阻塞的界面接线守卫（2026-12-14 真机：旧交接文档在 v1 状态变化后永久 target-conflict，
 * 每次进同步页都弹裸机器码 toast 且无出口）。
 *
 * 判据：
 *  1. 阻塞落成持久状态（migrationBlocked），不再把 blocker 码 join 进裸 toast；
 *  2. target-conflict 提供受控出口：调 resetSyncV2Migration 后重新探测，不静默吞失败；
 *  3. 文案走字典（zh/en 都有），不硬编码。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { en as syncEn, zh as syncZh } from './sync-locales.ts'

const HOOK = readFileSync(new URL('./use-sync-migration.ts', import.meta.url), 'utf8')
const CONTROLLER = readFileSync(new URL('./use-sync-panel-controller.ts', import.meta.url), 'utf8')
const PANEL = readFileSync(new URL('./SyncPanel.tsx', import.meta.url), 'utf8')

test('迁移阻塞：不再把 blocker 裸码拼进 syncV2Unavailable toast，而是落成 blocked 状态', () => {
  assert.doesNotMatch(HOOK, /blockers\.join\(/, 'blocker 列表不得再被 join 成用户可见文本')
  assert.match(HOOK, /probe\.data\.status === 'blocked'[\s\S]{0,120}setBlocked\(probe\.data\.blockers\)/)
  assert.match(HOOK, /useState<readonly string\[\] \| null>\(null\)/)
})

test('迁移阻塞：target-conflict 的受控出口调用 resetSyncV2Migration，成功后重新探测并刷新页头', () => {
  assert.match(HOOK, /const reset = async[\s\S]{0,500}api\.resetSyncV2Migration\(\)/)
  assert.match(HOOK, /await probeAndRun\(\)/)
  assert.match(HOOK, /toast\.error\(t\('migration\.resetFailed'\)/)
  assert.match(HOOK, /toast\.ok\(t\('migration\.resetDone'\)\)/)
  assert.match(CONTROLLER, /useSyncMigration\(/)
})

test('迁移阻塞横幅：SyncPanel 渲染持久横幅，且只有 target-conflict 才给重置按钮', () => {
  assert.match(PANEL, /migrationBlocked !== null && migrationBlocked\.length > 0/)
  assert.match(PANEL, /migrationBlocked\.includes\('target-conflict'\)[\s\S]{0,200}resetMigrationBlocked/)
  assert.match(PANEL, /t\('migration\.reset'\)/)
})

test('迁移阻塞文案 zh / en 成对存在且非空', () => {
  for (const key of [
    'migration.blockedTitle',
    'migration.blockedTargetConflict',
    'migration.blockedOther',
    'migration.reset',
    'migration.resetDone',
    'migration.resetFailed',
  ] as const) {
    assert.ok(syncZh[key].length > 0, 'zh 缺键：' + key)
    assert.ok(syncEn[key].length > 0, 'en 缺键：' + key)
  }
})
