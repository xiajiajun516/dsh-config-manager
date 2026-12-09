/**
 * 一键同步入场分派的纯函数单测（node:test，零依赖、无 DOM）。
 *
 * 2026-11-30 起本文件只覆盖仍被编排层调用的判据：`hasMergeBaseline` / `decideSyncEntry`
 * （以及它们共用的 `normalizeDecision`）。分区行投影、裁决草稿、批量语义、结果归一化
 * 随 `MergeModal` / `MergePreviewView` 一起删除 —— 那些用例测的实现已经没有调用方。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { decideSyncEntry, hasMergeBaseline, normalizeDecision } from './merge-view.ts'
import type { MergePreviewResponse, MergePreviewSection, MergeSectionDecision } from '../api/sync-api.ts'

test('merge-view: normalizeDecision —— 未知值 fail-closed 归入「需裁决」，不静默当无变化', () => {
  assert.equal(normalizeDecision('useRemote'), 'useRemote')
  assert.equal(normalizeDecision('keepLocal'), 'keepLocal')
  assert.equal(normalizeDecision('merge'), 'merge')
  assert.equal(normalizeDecision('skip'), 'skip')
  assert.equal(normalizeDecision('conflict'), 'conflict')
  assert.equal(normalizeDecision('brand-new-decision'), 'conflict')
  assert.equal(normalizeDecision(undefined), 'conflict')
  assert.equal(normalizeDecision(42), 'conflict')
});

test('merge-view: hasMergeBaseline —— 只有 boolean true 算有基线（旧宿主 undefined 一律 false）', () => {
  assert.equal(hasMergeBaseline(true), true)
  assert.equal(hasMergeBaseline(false), false)
  assert.equal(hasMergeBaseline(undefined), false)
  assert.equal(hasMergeBaseline(null), false)
  assert.equal(hasMergeBaseline('true'), false)
  assert.equal(hasMergeBaseline(1), false)
});

test('merge-view: decideSyncEntry —— 无基准/预览失败一律回退老路径（fail-safe），全 skip 视为已最新', () => {
  const sec = (decision: MergeSectionDecision): MergePreviewSection => ({ id: 'settings', decision, conflictCount: 0, conflicts: [] })
  const ok = (sections: MergePreviewSection[]): Pick<MergePreviewResponse, 'ok' | 'sections'> => ({ ok: true, sections })
  assert.equal(decideSyncEntry(undefined, null), 'fallback', '缺省（旧宿主）= 未知 → 老路径')
  assert.equal(decideSyncEntry(false, null), 'fallback')
  assert.equal(decideSyncEntry('true', null), 'fallback', '非布尔 true 一律回退')
  assert.equal(decideSyncEntry(true, null), 'fallback', '预览缺失 → 老路径')
  assert.equal(decideSyncEntry(true, { ok: false, sections: [] }), 'fallback', '宿主明确未产出 → 老路径')
  assert.equal(decideSyncEntry(true, ok([])), 'upToDate', '无分区 = 无差异')
  assert.equal(decideSyncEntry(true, ok([sec('skip'), sec('skip')])), 'upToDate', '全 skip = 已是最新')
  assert.equal(decideSyncEntry(true, ok([sec('skip'), sec('conflict')])), 'merge')
  assert.equal(decideSyncEntry(true, ok([sec('merge')])), 'merge')
  // 宿主未来版本可能回传新决策值：类型上不可能，运行时必须 fail-closed（用 cast 模拟线上数据）
  assert.equal(decideSyncEntry(true, ok([sec('brand-new' as MergeSectionDecision)])), 'merge', '未知决策 fail-closed 归入需裁决')
});
