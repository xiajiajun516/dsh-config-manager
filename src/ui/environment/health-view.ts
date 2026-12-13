/**
 * 环境页「健康」2×2 概览卡的纯函数展示模型（零 DOM / 零 node 依赖，node 可测）。
 *
 * 职责：把各诊断端点的原始数据投影为四张概览卡所需的数字与状态判定，
 * 组件层只做装配与渲染，不在 JSX 里散落业务计算。
 */
import type { SessionHealthResponse } from '../session-inventory-view.ts'
import { sessionHealthSummaryView } from '../session-inventory-view.ts'
import type { SessionLayoutPlanView } from '../session-layout-view.ts'
import { sessionLayoutCandidates, sessionLayoutPlanSkippedCount } from '../session-layout-view.ts'
import type { AuditReportInput, CoverageCount } from '../coverage-audit-view.ts'
import { buildCoverageSummary } from '../coverage-audit-view.ts'
import type { rollbackRetentionLimits } from '../rollback-view.ts'

export type RollbackRetentionLimits = ReturnType<typeof rollbackRetentionLimits>

export type EnvironmentHealthDetail = 'layout' | 'coverage' | 'sessions' | 'rollback'

export interface LayoutCardSummary {
  /** 待归位/待处理的条目数（优先取只读计划的 move+quarantine，未出计划时取体检候选数） */
  pendingCount: number
  /** 需隔离副本数 */
  quarantineCount: number
  /** 待选定保留哪一份的重复 id 数 */
  needsKeepCount: number
  /** 仅报告（跳过）条数 */
  onlyReportCount: number
  /** 是否存在「首帧没有 cwd」导致仅报告的条目 */
  hasMissingCwd: boolean
  /** 数据是否已就绪 */
  ready: boolean
}

export function buildLayoutCardSummary(
  response: SessionHealthResponse | null,
  plan: SessionLayoutPlanView | null,
): LayoutCardSummary {
  if (response === null && plan === null) {
    return {
      pendingCount: 0,
      quarantineCount: 0,
      needsKeepCount: 0,
      onlyReportCount: 0,
      hasMissingCwd: false,
      ready: false,
    }
  }

  if (plan !== null) {
    const onlyReportCount = sessionLayoutPlanSkippedCount(plan)
    const hasMissingCwd = plan.actions.some(
      (a) => a.kind === 'skip' && a.reason === 'no-cwd',
    )
    return {
      pendingCount: plan.summary.move + plan.summary.quarantine,
      quarantineCount: plan.summary.quarantine,
      needsKeepCount: plan.needsKeep.length,
      onlyReportCount,
      hasMissingCwd,
      ready: true,
    }
  }

  const candidates = sessionLayoutCandidates(response)
  const needsKeepSet = new Set<string>()
  let quarantineCount = 0
  for (const c of candidates) {
    if (c.mayNeedKeep) {
      needsKeepSet.add(c.sessionId)
      quarantineCount += 1
    }
  }
  return {
    pendingCount: candidates.length,
    quarantineCount,
    needsKeepCount: needsKeepSet.size,
    onlyReportCount: 0,
    hasMissingCwd: false,
    ready: true,
  }
}

export interface CoverageCardSummary {
  ready: boolean
  covered: CoverageCount
  skipped: CoverageCount
  dynamic: CoverageCount
  partial: boolean
  partialReasonKey: string | null
}

export function buildCoverageCardSummary(report: AuditReportInput | null): CoverageCardSummary {
  const summary = buildCoverageSummary(report)
  const coveredBucket = summary.buckets.find((b) => b.bucket === 'covered')
  const skippedBucket = summary.buckets.find((b) => b.bucket === 'skipped')
  const partialReasonKey =
    summary.partial
    && summary.partialReasonKey !== null
    && summary.partialReasonKey !== 'coverageAudit.partial'
      ? summary.partialReasonKey
      : null
  return {
    ready: report !== null,
    covered: coveredBucket?.count ?? { known: false, count: null },
    skipped: skippedBucket?.count ?? { known: false, count: null },
    dynamic: summary.dynamic.count,
    partial: summary.partial,
    partialReasonKey,
  }
}

export interface SessionHealthCardSummary {
  ready: boolean
  total: number
  needsAttention: number
  structurallyChecked: number
  deepVerified: number
  deepUnverified: number
}

export function buildSessionHealthCardSummary(response: SessionHealthResponse | null): SessionHealthCardSummary {
  const summary = sessionHealthSummaryView(response)
  if (summary === null || response === null) {
    return {
      ready: false,
      total: 0,
      needsAttention: 0,
      structurallyChecked: 0,
      deepVerified: 0,
      deepUnverified: 0,
    }
  }
  return {
    ready: true,
    total: summary.total,
    needsAttention: summary.needsAttention,
    structurallyChecked: response.summary.structurallyChecked,
    deepVerified: response.summary.deepVerified,
    deepUnverified: response.summary.deepUnverified,
  }
}

export interface RollbackCardSummary {
  ready: boolean
  points: number
  sessions: number
  ledgerBytes: number | null
  autoEnabled: boolean | null
  limits: RollbackRetentionLimits | null
}

export function buildRollbackCardSummary(input: {
  ready: boolean
  points: number
  sessions: number
  ledgerBytes: number | null
  autoEnabled: boolean | null
  limits: RollbackRetentionLimits | null
}): RollbackCardSummary {
  return {
    ready: input.ready,
    points: input.points,
    sessions: input.sessions,
    ledgerBytes: input.ledgerBytes,
    autoEnabled: input.autoEnabled,
    limits: input.limits,
  }
}

/** 格式化「上次体检」时刻为 `HH:mm`（本地 24 小时制）；未体检返回 null。 */
export function formatLastCheckTime(timestampMs: number | null): string | null {
  if (timestampMs === null || !Number.isFinite(timestampMs)) return null
  const d = new Date(timestampMs)
  if (Number.isNaN(d.getTime())) return null
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** 千分位格式化整数（未知返回 null）。 */
export function formatCountNumber(n: number | null): string | null {
  if (n === null || !Number.isFinite(n)) return null
  return n.toLocaleString('en-US')
}
