/**
 * SY-12 对象级恢复：纯模型（`src/ui/sync-restore.ts`）的断言。
 *
 * 这一屏是**不可逆写操作**，所以最要紧的不是「能选」，而是三件事：
 * ① 串行执行、失败不中断；② 已经成功的项**不因后面的失败而回滚**；
 * ③ 每一项都留在结果里（三个数相加 = 尝试数），用户才知道还剩什么。
 * 另外「覆盖口径」必须能区分「这份清单就是全部」与「还有东西没列出来」。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import type { SyncV2SnapshotObjects } from '../sync/v2/view-types.ts'
import {
  EMPTY_RESTORE_SELECTION,
  failedItems,
  restoreCandidates,
  restoreCoverage,
  restorePlanSummary,
  restoredItems,
  runRestoreSerially,
  selectAllRestore,
  selectedRestorePaths,
  summarizeRestore,
  toggleRestorePath,
  type RestoreItemOutcome,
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

test('R-05 汇总：已写入 + 已是最新 + 失败 恒等于条目数', () => {
  const items: RestoreItemOutcome[] = [
    { kind: 'restored', path: 'a', safetyCopy: { token: 'tok-1', createdAt: '2026-12-09T12:41:00.000Z' } },
    { kind: 'noop', path: 'b' },
    { kind: 'failed', path: 'c', reason: 'state-unreadable', detail: 'EACCES' },
    { kind: 'restored', path: 'd', safetyCopy: null },
  ]
  const result = summarizeRestore(items)
  assert.equal(result.items.length, 4)
  assert.equal(result.restored, 2)
  assert.equal(result.noop, 1)
  assert.equal(result.failed, 1)
  assert.equal(result.restored + result.noop + result.failed, result.items.length, '三个数必须能加回尝试数')
})

test('R-06 串行执行：顺序严格、失败不中断、已成功的项不回滚', async () => {
  const order: string[] = []
  const progress: number[] = []
  const result = await runRestoreSerially(
    ['a', 'b', 'c'],
    async (path) => {
      order.push(path)
      if (path === 'b') return { kind: 'failed', path, reason: 'state-unreadable', detail: 'EACCES' }
      return { kind: 'restored', path, safetyCopy: { token: 'tok-' + path, createdAt: '2026-12-09T12:41:00.000Z' } }
    },
    (item, done, total) => {
      assert.equal(total, 3)
      progress.push(done)
      assert.equal(item.path, order[order.length - 1], '回调顺序必须与执行顺序一致')
    },
  )
  assert.deepEqual(order, ['a', 'b', 'c'], '失败项之后仍要继续跑 c')
  assert.deepEqual(progress, [1, 2, 3])
  assert.equal(result.items.length, 3, '每一项都留在结果里，一项都不许吞')
  assert.equal(result.restored, 2)
  assert.equal(result.failed, 1)
  // 「已成功的不回滚」：a 的结果仍是 restored，且它没被 b 的失败改写
  assert.deepEqual(result.items[0], { kind: 'restored', path: 'a', safetyCopy: { token: 'tok-a', createdAt: '2026-12-09T12:41:00.000Z' } })
})

test('R-07 抛错（网络/超时/423）只算该项失败，不把整批带走，且保留错误 code', async () => {
  const result = await runRestoreSerially(['x', 'lock', 'y'], async (path) => {
    if (path === 'x') throw new Error('network down')
    if (path === 'lock') {
      const err = Object.assign(new Error('safe mode blocked'), { code: 'mutation-safe-mode' })
      throw err
    }
    return { kind: 'noop', path }
  })
  assert.equal(result.failed, 2)
  assert.equal(result.noop, 1)
  const first = result.items[0]
  assert.equal(first?.kind, 'failed')
  if (first?.kind === 'failed') {
    assert.equal(first.reason, 'request-failed')
    assert.match(first.detail ?? '', /network down/)
    assert.equal(first.code, undefined)
  }
  const second = result.items[1]
  assert.equal(second?.kind, 'failed')
  if (second?.kind === 'failed') {
    assert.equal(second.reason, 'request-failed')
    assert.equal(second.code, 'mutation-safe-mode')
  }
})

test('R-08 分类取用：restoredItems 只含真写盘的；failedItems 只含失败', () => {
  const result = summarizeRestore([
    { kind: 'restored', path: 'a', safetyCopy: null },
    { kind: 'noop', path: 'b' },
    { kind: 'failed', path: 'c', reason: 'not-found', detail: null },
  ])
  assert.deepEqual(restoredItems(result).map((i) => i.path), ['a'])
  assert.deepEqual(failedItems(result).map((i) => i.path), ['c'])
  // 反向自检：noop 不属于任何一边（它没写盘，也就没有安全副本）
  assert.equal(restoredItems(result).some((i) => i.path === 'b'), false)
})
