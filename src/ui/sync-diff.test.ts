/**
 * SY-10 差异预览：纯模型（`src/ui/sync-diff.ts`）的断言。
 *
 * 最要紧的一条：`unknown`（无法判定）必须**自成一组**。它被折进「无差异 / 仅本地」里的任何一边，
 * 用户都会把「读不了」读成「没变化」——同步域里那是推错东西的前置条件。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { projectDiff } from './sync-v2/read-models.ts'
import type { SyncV2DiffEntry } from './sync-v2/read-models.ts'
import {
  SYNC_DIFF_FILTERS,
  diffEmpty,
  diffFilterItems,
  diffGroups,
  diffUnknownCount,
  isSyncDiffFilter,
  splitDiffPath,
} from './sync-diff.ts'

/** 一份六类齐活的真实投影（走 `projectDiff`，不用手写 byClass，免得测出假数据）。 */
const ENTRIES: readonly SyncV2DiffEntry[] = [
  { path: 'config/settings.json', class: 'conflict' },
  { path: 'config/ui.json', class: 'new' },
  { path: 'config/cordis.patch.yml', class: 'both' },
  { path: 'sessions/a.jsonl', class: 'local-only' },
  { path: 'sessions/b.jsonl', class: 'local-only' },
  { path: 'sessions/unreadable.jsonl', class: 'unknown' },
]

const VIEW = projectDiff(ENTRIES)
const EMPTY_VIEW = projectDiff([])

test('D-01 筛选值 = all + 六类，顺序固定；脏值不静默退回 all', () => {
  assert.deepEqual([...SYNC_DIFF_FILTERS], [
    'all', 'local-only', 'remote-only', 'both', 'new', 'conflict', 'unknown',
  ])
  assert.equal(isSyncDiffFilter('all'), true)
  assert.equal(isSyncDiffFilter('unknown'), true)
  assert.equal(isSyncDiffFilter('weird'), false)
  assert.equal(isSyncDiffFilter(''), false)
  assert.equal(isSyncDiffFilter(undefined), false)
  // 反向自检：把 all 去掉就必须不被认得
  assert.equal(isSyncDiffFilter('ALL'), false)
})

test('D-02 筛选项计数：all 取 total（不相加六类），每类取 byClass，共 7 项', () => {
  const items = diffFilterItems(VIEW)
  assert.equal(items.length, 7)
  assert.equal(items[0]?.id, 'all')
  assert.equal(items[0]?.count, VIEW.total)
  assert.equal(VIEW.total, ENTRIES.length)
  for (const item of items.slice(1)) {
    assert.equal(item.count, VIEW.byClass[item.id as keyof typeof VIEW.byClass], String(item.id) + ' 的计数必须等于 byClass')
  }
  // 六类的相加在这个样本里等于 total —— 相等才能证明「两个数字没打架」
  const sum = items.slice(1).reduce((acc, item) => acc + item.count, 0)
  assert.equal(sum, VIEW.total)
})

test('D-03 diffGroups(all)：只出非空组、顺序按类定义，unknown 自成一组', () => {
  const groups = diffGroups(VIEW, 'all')
  assert.deepEqual(groups.map((group) => group.cls), ['local-only', 'both', 'new', 'conflict', 'unknown'])
  assert.equal(groups.find((group) => group.cls === 'remote-only'), undefined, '空类不占版面')
  const unknown = groups.find((group) => group.cls === 'unknown')
  assert.equal(unknown?.entries.length, 1)
  assert.equal(unknown?.entries[0]?.path, 'sessions/unreadable.jsonl')
  // 关键不变量：unknown 的条目不得出现在任何别的组里
  for (const group of groups) {
    if (group.cls === 'unknown') continue
    assert.equal(
      group.entries.some((entry) => entry.class === 'unknown'),
      false,
      group.cls + ' 组里混进了 unknown',
    )
  }
})

test('D-04 diffGroups(某一类)：只回那一组，条目全属该类', () => {
  const conflict = diffGroups(VIEW, 'conflict')
  assert.equal(conflict.length, 1)
  assert.equal(conflict[0]?.cls, 'conflict')
  assert.deepEqual(conflict[0]?.entries.map((entry) => entry.path), ['config/settings.json'])
  const localOnly = diffGroups(VIEW, 'local-only')
  assert.equal(localOnly[0]?.entries.length, 2)
  // 该类一条都没有：回一个空组，空态由 diffEmpty 说，不在这里编一句
  const remoteOnly = diffGroups(VIEW, 'remote-only')
  assert.equal(remoteOnly.length, 1)
  assert.equal(remoteOnly[0]?.entries.length, 0)
})

test('D-05 空态两种语义分开：no-diff 只在 total=0；filter-empty 只在「有别的类、这一类空」', () => {
  assert.equal(diffEmpty(EMPTY_VIEW, 'all'), 'no-diff')
  assert.equal(diffEmpty(EMPTY_VIEW, 'conflict'), 'no-diff', 'total=0 时任何筛选都是「没有差异」')
  assert.equal(diffEmpty(VIEW, 'all'), null)
  assert.equal(diffEmpty(VIEW, 'remote-only'), 'filter-empty')
  assert.equal(diffEmpty(VIEW, 'conflict'), null)
  // 反向自检：把 filter-empty 当成 no-diff 会骗人 —— 两者必须不同值
  assert.notEqual(diffEmpty(VIEW, 'remote-only'), diffEmpty(EMPTY_VIEW, 'all'))
})

test('D-06 diffUnknownCount：0 时不出提示，非 0 时给出准确条数', () => {
  assert.equal(diffUnknownCount(VIEW), 1)
  assert.equal(diffUnknownCount(projectDiff([{ path: 'a.json', class: 'both' }])), 0)
  assert.equal(diffUnknownCount(EMPTY_VIEW), 0)
})

test('D-07 byClass 恒含六个键（模型不需要「缺键补 0」的兜底）', () => {
  assert.equal(Object.keys(VIEW.byClass).length, 6)
  assert.equal(Object.keys(EMPTY_VIEW.byClass).length, 6)
  for (const count of Object.values(EMPTY_VIEW.byClass)) assert.equal(count, 0)
})

test('D-08 splitDiffPath：拆目录前缀与文件名且拼接恒等于原路径', () => {
  assert.deepEqual(splitDiffPath('ai/providers.json'), { dir: 'ai/', name: 'providers.json' })
  assert.deepEqual(splitDiffPath('a/b/c.json'), { dir: 'a/b/', name: 'c.json' })
  assert.deepEqual(splitDiffPath('settings.json'), { dir: '', name: 'settings.json' })
  assert.deepEqual(splitDiffPath('dir/'), { dir: '', name: 'dir/' })
  for (const sample of ['ai/providers.json', 'a/b/c.json', 'settings.json', 'dir/']) {
    const parts = splitDiffPath(sample)
    assert.equal(parts.dir + parts.name, sample)
  }
})
