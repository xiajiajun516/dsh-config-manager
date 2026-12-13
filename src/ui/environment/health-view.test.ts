import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCoverageCardSummary,
  buildLayoutCardSummary,
  buildSessionHealthCardSummary,
  formatCountNumber,
  formatLastCheckTime,
} from './health-view.ts'
import type { SessionHealthResponse } from '../session-inventory-view.ts'
import type { SessionLayoutPlanView } from '../session-layout-view.ts'
import type { AuditReportInput } from '../coverage-audit-view.ts'

function makeSessionResponse(overrides?: Partial<SessionHealthResponse>): SessionHealthResponse {
  return {
    ok: true,
    readOnly: true,
    sessionsDir: '/sessions',
    sessionsDirExists: true,
    targetFormatVersion: 4,
    summary: {
      total: 128,
      bySeverity: {
        ok: 126,
        blocksStartup: 2,
        unloadable: 0,
        nextRequestFails: 0,
        invisible: 0,
      },
      structurallyChecked: 128,
      deepVerified: 96,
      deepUnverified: 32,
      untested: 0,
      unreadableEntries: 0,
    },
    rows: [
      {
        unitId: 'proj-a/sess-1',
        sessionId: 'sess-1',
        projectKey: 'proj-a',
        severity: 'blocksStartup',
        issues: [{ code: 'location-mismatch', severity: 'blocksStartup' }],
      },
      {
        unitId: 'proj-b/sess-2',
        sessionId: 'sess-2',
        projectKey: 'proj-b',
        severity: 'blocksStartup',
        issues: [{ code: 'duplicate-id', severity: 'blocksStartup' }],
      },
    ],
    truncated: 0,
    nextSteps: { commands: [], notes: [] },
    ...overrides,
  }
}

test('buildLayoutCardSummary：无数据时 ready=false', () => {
  const vm = buildLayoutCardSummary(null, null)
  assert.equal(vm.ready, false)
  assert.equal(vm.pendingCount, 0)
})

test('buildLayoutCardSummary：有体检响应无计划时从候选统计', () => {
  const vm = buildLayoutCardSummary(makeSessionResponse(), null)
  assert.equal(vm.ready, true)
  assert.equal(vm.pendingCount, 2)
  assert.equal(vm.quarantineCount, 1)
  assert.equal(vm.needsKeepCount, 1)
  assert.equal(vm.onlyReportCount, 0)
})

test('buildLayoutCardSummary：有只读计划时以计划口径为准（含只报告与首帧缺 cwd）', () => {
  const plan: SessionLayoutPlanView = {
    ok: true,
    readOnly: true,
    summary: { scanned: 3, ok: 0, move: 1, rewriteMove: 0, quarantine: 1, keep: 0, skip: 1, duplicates: 1 },
    actions: [
      { unitId: 'a/s1', sessionId: 's1', kind: 'move', fromProjectKey: 'a', toProjectKey: 'b', reason: 'needs-move', applies: true },
      { unitId: 'a/s2', sessionId: 's2', kind: 'quarantine', fromProjectKey: 'a', reason: 'duplicate-id', applies: true },
      { unitId: 'a/s3', sessionId: 's3', kind: 'skip', fromProjectKey: 'a', reason: 'no-cwd', applies: false },
    ],
    needsAttention: true,
    needsKeep: ['s2'],
  }
  const vm = buildLayoutCardSummary(null, plan)
  assert.equal(vm.ready, true)
  assert.equal(vm.pendingCount, 2)
  assert.equal(vm.quarantineCount, 1)
  assert.equal(vm.needsKeepCount, 1)
  assert.equal(vm.onlyReportCount, 1)
  assert.equal(vm.hasMissingCwd, true)
})

test('buildCoverageCardSummary：未知 ≠ 0，partialReasonKey 仅在部分覆盖且有明确原因时返回', () => {
  const empty = buildCoverageCardSummary(null)
  assert.equal(empty.ready, false)
  assert.equal(empty.covered.known, false)

  const report: AuditReportInput = {
    totals: { entries: 1422, bytes: 102400 },
    buckets: { covered: 1284, skipped: 96, unknown: 0, dynamic: 42 },
    partial: true,
    partialReason: 'budget',
    entries: [],
  }
  const vm = buildCoverageCardSummary(report)
  assert.equal(vm.ready, true)
  assert.equal(vm.covered.known, true)
  assert.equal(vm.covered.count, 1284)
  assert.equal(vm.skipped.count, 96)
  assert.equal(vm.dynamic.count, 42)
  assert.equal(vm.partial, true)
  assert.equal(vm.partialReasonKey, 'coverageAudit.budget')
})

test('buildSessionHealthCardSummary：正确汇总总数、需处理、结构与深度校验', () => {
  const vm = buildSessionHealthCardSummary(makeSessionResponse())
  assert.equal(vm.ready, true)
  assert.equal(vm.total, 128)
  assert.equal(vm.needsAttention, 2)
  assert.equal(vm.structurallyChecked, 128)
  assert.equal(vm.deepVerified, 96)
  assert.equal(vm.deepUnverified, 32)
})

test('formatLastCheckTime 与 formatCountNumber 边界', () => {
  assert.equal(formatLastCheckTime(null), null)
  assert.equal(formatLastCheckTime(Number.NaN), null)
  const sample = new Date(2026, 11, 12, 3, 5).getTime()
  assert.equal(formatLastCheckTime(sample), '03:05')
  assert.equal(formatCountNumber(1284), '1,284')
  assert.equal(formatCountNumber(null), null)
})
