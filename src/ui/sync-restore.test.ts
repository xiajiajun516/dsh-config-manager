/**
 * SY-12 对象级恢复：纯模型（`src/ui/sync-restore.ts`）的断言。
 *
 * 客户端纯模型只剩候选 / 选择 / 计划摘要 / 覆盖口径：执行已改为单次批量请求 +
 * 运行中心进度（D4-B），串行编排与结果态随弹窗一起移除。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import type { SyncV2SnapshotObjects } from '../sync/v2/view-types.ts'
import {
  EMPTY_RESTORE_SELECTION,
  restoreCandidates,
  restoreCoverage,
  restorePlanSummary,
  selectAllRestore,
  selectedRestorePaths,
  toggleRestorePath,
} from './sync-restore.ts'

const H = (n: number): string => 'sha256:' + String(n).repeat(64)

/** 一份快照对象清单（两个对象 + 一个分区无对象形态 + 一个被跳过条目）。 */
const DATA: SyncV2SnapshotObjects = {
  snapshotId: 'sync-2026-12-03',
  createdAt: '2026-12-03T21:30:00.000Z',
  objects: [
    { path: 'settings/settings.yaml', hash: H(1), size: 1200 },
    { path: 'skills/ponytail/SKILL.md', hash: H(2), size: null },
    { path: 'config/cordis.patch.yml', hash: H(3), size: 300 },
  ],
  nonObjectSections: ['providers'],
  skipped: { redacted: 1, excluded: 0, other: 0 },
}

test('R-01 候选：按 path 升序；size 为 null 不许被写成 0', () => {
  const candidates = restoreCandidates(DATA)
  assert.deepEqual(candidates.map((c) => c.path), [
    'config/cordis.patch.yml',
    'settings/settings.yaml',
    'skills/ponytail/SKILL.md',
  ])
  const unknownSize = candidates.find((c) => c.path === 'skills/ponytail/SKILL.md')
  assert.equal(unknownSize?.size, null, '读不出就是 null，不拿 0 冒充空文件')
})

test('R-02 选择：默认一个都不选；全选/清空；已选路径按候选顺序（执行顺序稳定）', () => {
  const candidates = restoreCandidates(DATA)
  assert.equal(selectedRestorePaths(candidates, EMPTY_RESTORE_SELECTION).length, 0, '不可逆操作不做默认全选')
  const two = toggleRestorePath(toggleRestorePath(EMPTY_RESTORE_SELECTION, 'skills/ponytail/SKILL.md', true), 'config/cordis.patch.yml', true)
  assert.deepEqual(selectedRestorePaths(candidates, two), ['config/cordis.patch.yml', 'skills/ponytail/SKILL.md'])
  const all = selectAllRestore(candidates, true)
  assert.equal(selectedRestorePaths(candidates, all).length, 3)
  assert.equal(selectedRestorePaths(candidates, selectAllRestore(candidates, false)).length, 0)
  // 反向自检：取消一个必须真的少一个
  assert.equal(selectedRestorePaths(candidates, toggleRestorePath(all, 'config/cordis.patch.yml', false)).length, 2)
})

test('R-03 计划摘要：已选数 + 字节合计；有 null 时标记「只是下限」', () => {
  const candidates = restoreCandidates(DATA)
  const both = toggleRestorePath(toggleRestorePath(EMPTY_RESTORE_SELECTION, 'settings/settings.yaml', true), 'config/cordis.patch.yml', true)
  const summary = restorePlanSummary(candidates, both)
  assert.equal(summary.total, 3)
  assert.equal(summary.selected, 2)
  assert.equal(summary.selectedBytes, 1500)
  assert.equal(summary.bytesIncomplete, false)

  const withUnknown = restorePlanSummary(candidates, toggleRestorePath(both, 'skills/ponytail/SKILL.md', true))
  assert.equal(withUnknown.bytesIncomplete, true, '有对象的字节数读不出 ⇒ 不能说「共 X」')
  assert.equal(withUnknown.selectedBytes, 1500, '已知部分照实给，不猜未知那一条')
})

test('R-04 覆盖口径：只有「无整份分区」且「无跳过条目」才算清单完整', () => {
  const coverage = restoreCoverage(DATA)
  assert.equal(coverage.objectCount, 3)
  assert.equal(coverage.nonObjectSections, 1)
  assert.equal(coverage.skippedTotal, 1)
  assert.equal(coverage.objectsAreEverything, false)

  const clean = restoreCoverage({ ...DATA, nonObjectSections: [], skipped: { redacted: 0, excluded: 0, other: 0 } })
  assert.equal(clean.objectsAreEverything, true)

  // 只有一项不干净就足以推翻「就是全部内容」
  assert.equal(restoreCoverage({ ...DATA, nonObjectSections: [], skipped: { redacted: 0, excluded: 2, other: 0 } }).objectsAreEverything, false)
  assert.equal(restoreCoverage({ ...DATA, nonObjectSections: ['settings'], skipped: { redacted: 0, excluded: 0, other: 0 } }).objectsAreEverything, false)
})

test('R-05 候选集合不含被跳过/整份分区条目（由数据面剔除）', () => {
  const candidates = restoreCandidates(DATA)
  assert.equal(candidates.some((c) => c.path === 'providers/x'), false)
  assert.equal(candidates.length, 3)
})
