/**
 * m3 progress-view 单测：computeProgressView 渲染模型（纯函数，node 可测）。
 *
 * 覆盖（验收 m3-render）：
 *  - 兼容路径：普通 ProgressEvent（无 section/item）→ 阶段文案 + step/total 百分比；
 *  - 分区徽章（导出：settings · 3/12，current=item 序号、total=sectionTotal）；
 *  - 内部计数徽章（导入：plugins · 6/18）；
 *  - 导出冗余：itemTotal === sectionTotal 时内部计数徽章去重；
 *  - detail 与分区 id 相同时去冗余（当前项名）；
 *  - null / 不定态（无 step/total → percent null）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { clampProgressPercent, computeProgressView, progressBarMode, progressPercentFromRatio } from './progress-view.ts'
import type { RunProgress } from './progress-view.ts'
import { makeUiT } from '../../../ui/i18n.ts'

const enT = makeUiT('en')
const zhT = makeUiT('zh')

test('m3-render: null 事件 → 空渲染模型', () => {
  const view = computeProgressView(null, zhT)
  assert.equal(view.label, '')
  assert.equal(view.percent, null)
  assert.equal(view.sectionBadge, null)
  assert.equal(view.countBadge, null)
  assert.equal(view.detail, null)
})

test('m3-render: 兼容路径 —— 普通 ProgressEvent 走原逻辑（阶段 + 百分比）', () => {
  const event: RunProgress = { stage: 'validating', step: 2, total: 4 }
  const view = computeProgressView(event, enT)
  assert.equal(view.label, 'Validating backup...')
  assert.equal(view.percent, 50)
  assert.equal(view.sectionBadge, null)
  assert.equal(view.countBadge, null)
  assert.equal(view.detail, null)
  // zh 字典同样生效
  assert.equal(computeProgressView(event, zhT).label, '正在校验备份…')
})

test('m3-render: 无 step/total → 不定态（percent null）', () => {
  const view = computeProgressView({ stage: 'executing', detail: 'running' }, zhT)
  assert.equal(view.percent, null)
})

test('m3-render: 导出进度 → 分区徽章 settings · 3/12（内部计数去冗余）', () => {
  // m1 导出埋点：section=分区 id、sectionTotal=分区总数、item=1-based 分区序号、itemTotal=总数
  const event: RunProgress = {
    stage: 'exporting',
    section: 'settings',
    sectionTotal: 12,
    item: 3,
    itemTotal: 12,
    detail: 'settings',
  }
  const view = computeProgressView(event, zhT)
  assert.equal(view.percent, 25, '百分比 = item/itemTotal = 3/12')
  assert.deepEqual(view.sectionBadge, { label: 'settings', current: 3, total: 12 })
  assert.equal(view.countBadge, null, '导出内部计数与分区计数同源 → 去冗余')
  assert.equal(view.detail, null, 'detail 与分区 id 相同 → 去冗余')
})

test('m3-render: 导入进度 → 内部计数徽章 plugins · 6/18 + 当前项名', () => {
  // m1 导入埋点：section=当前 adapter、item/itemTotal=计划项进度、detail=计划项 id
  const event: RunProgress = {
    stage: 'executing',
    section: 'plugins',
    sectionTotal: null,
    item: 6,
    itemTotal: 18,
    detail: 'plugin:pkg-a',
  }
  const view = computeProgressView(event, zhT)
  assert.equal(view.percent, 33)
  assert.equal(view.sectionBadge, null, '导入无分区总数语义')
  assert.deepEqual(view.countBadge, { label: 'plugins', current: 6, total: 18 })
  assert.equal(view.detail, 'plugin:pkg-a', '当前项名保留')
})

test('m3-render: 未知阶段回退显示 stage id', () => {
  const view = computeProgressView({ stage: 'weird-stage' }, zhT)
  assert.equal(view.label, 'weird-stage')
})
/**
 * 真机 bug（用户报告「定时备份 / 自动同步 一直在加载」）：定时备份 / 自动同步 / 快照恢复这类 run
 * 从不上报中间计数 → percent 恒 null；旧实现只要 percent 为 null 就走不定态分支，而那是**无限动画**，
 * 于是「已完成」的任务也在一直滚动。轨道形态必须由 active 决定。
 */
test('进度轨道：无百分比 + 仍在跑 → 不定态动画', () => {
  const view = computeProgressView({ stage: 'backing-up' }, zhT)
  assert.equal(view.percent, null)
  assert.equal(progressBarMode(view, true), 'indeterminate')
})

test('进度轨道：无百分比 + 已结束 → 静止条（绝不动画；这是「一直在加载」的修复点）', () => {
  const done = computeProgressView({ stage: 'done' }, zhT)
  assert.equal(progressBarMode(done, false), 'settled')
  const failed = computeProgressView({ stage: 'failed' }, zhT)
  assert.equal(progressBarMode(failed, false), 'settled')
})

test('进度轨道：有百分比 → 定长（与 active 无关，结束态由调用方换色）', () => {
  const view = computeProgressView({ stage: 'exporting', step: 2, total: 4 }, zhT)
  assert.equal(view.percent, 50)
  assert.equal(progressBarMode(view, true), 'determinate')
  assert.equal(progressBarMode(view, false), 'determinate')
})

test('按 run 类型的阶段文案不再串台：备份 / 同步 / 恢复各有自己的措辞', () => {
  assert.equal(computeProgressView({ stage: 'backing-up' }, zhT).label, '正在备份配置…')
  assert.equal(computeProgressView({ stage: 'syncing' }, zhT).label, '正在同步配置…')
  assert.equal(computeProgressView({ stage: 'restoring' }, zhT).label, '正在恢复快照…')
  assert.equal(computeProgressView({ stage: 'failed' }, zhT).label, '已失败')
  assert.equal(computeProgressView({ stage: 'done' }, zhT).label, '已完成')
})

test('clampProgressPercent / progressPercentFromRatio：边界收敛与零分母保护', () => {
  assert.equal(clampProgressPercent(-12), 0)
  assert.equal(clampProgressPercent(0), 0)
  assert.equal(clampProgressPercent(33.4), 33)
  assert.equal(clampProgressPercent(33.6), 34)
  assert.equal(clampProgressPercent(145), 100)
  assert.equal(clampProgressPercent(Number.NaN), 0)
  assert.equal(clampProgressPercent(Number.POSITIVE_INFINITY), 0)

  assert.equal(progressPercentFromRatio(0, 0), null, '分母为 0 必须返回 null（绝不编造 0%）')
  assert.equal(progressPercentFromRatio(3, -5), null, '负分母必须返回 null')
  assert.equal(progressPercentFromRatio(Number.NaN, 10), null)
  assert.equal(progressPercentFromRatio(1, 3), 33)
  assert.equal(progressPercentFromRatio(2, 3), 67)
  assert.equal(progressPercentFromRatio(15, 10), 100, '超过总量时收敛到 100')
  assert.equal(progressPercentFromRatio(-2, 10), 0, '负完成数收敛到 0')
})

test('computeProgressView：越界步数也收敛到 0–100（保证可见百分比与 <progress value> 同值）', () => {
  assert.equal(computeProgressView({ stage: 'exporting', step: 15, total: 10 }, zhT).percent, 100)
  assert.equal(computeProgressView({ stage: 'exporting', step: -1, total: 10 }, zhT).percent, 0)
})
