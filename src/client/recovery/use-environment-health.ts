/**
 * 环境页「健康」2×2 概览数据聚合 hook。
 *
 * 并发拉取覆盖面体检（复用挂载预热缓存）、会话体检（只读）与布局归位只读计划，
 * 维护「上次体检时刻」与整页刷新；任一子项失败独立降级，不拖垮其余卡片。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_PAGE_LIMIT, type AuditReportInput } from '../../ui/coverage-audit-view.ts'
import type { SessionHealthResponse } from '../../ui/session-inventory-view.ts'
import { sessionLayoutCandidates, type SessionLayoutPlanView } from '../../ui/session-layout-view.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { LayoutRecoveryApi } from './recovery-api.ts'
import type { SessionExportProbe } from './session-export-view.ts'

export function useEnvironmentHealthData(
  recoveryApi: LayoutRecoveryApi,
  diskApi: ConfigManagerApi,
) {
  const mountedRef = useRef(true)
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null)

  // —— 覆盖面体检摘要 ——
  const [coverageReport, setCoverageReport] = useState<AuditReportInput | null>(null)
  const [coverageLoading, setCoverageLoading] = useState(true)
  const coverageSeq = useRef(0)

  const loadCoverage = useCallback((fresh = false): void => {
    const seq = ++coverageSeq.current
    setCoverageLoading(true)
    diskApi.runCoverageAudit({ offset: 0, limit: DEFAULT_PAGE_LIMIT, ...(fresh ? { fresh: true } : {}) }).then(
      (res) => {
        if (!mountedRef.current || seq !== coverageSeq.current) return
        setCoverageReport(res.ok ? res.report : null)
        setCoverageLoading(false)
        setLastCheckedAt(Date.now())
      },
      () => {
        if (!mountedRef.current || seq !== coverageSeq.current) return
        setCoverageLoading(false)
      },
    )
  }, [diskApi])

  // —— 会话体检 + 布局归位摘要 ——
  const [sessionResponse, setSessionResponse] = useState<SessionHealthResponse | null>(null)
  const [sessionLoading, setSessionLoading] = useState(true)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [layoutPlan, setLayoutPlan] = useState<SessionLayoutPlanView | null>(null)
  const sessionSeq = useRef(0)

  const loadSessions = useCallback((fresh = false): void => {
    const seq = ++sessionSeq.current
    setSessionLoading(true)
    setSessionError(null)
    recoveryApi.sessions(undefined, fresh ? { fresh: true } : undefined).then(
      (next) => {
        if (!mountedRef.current || seq !== sessionSeq.current) return
        setSessionResponse(next)
        setSessionLoading(false)
        setLastCheckedAt(Date.now())
        // 若存在待归位候选且宿主支持只读计划，补拉一次只读计划以精确展示隔离/待选定/只报告数
        if (sessionLayoutCandidates(next).length > 0 && recoveryApi.layoutRepairSessions !== undefined) {
          recoveryApi.layoutRepairSessions(false).then(
            (planRes) => {
              if (!mountedRef.current || seq !== sessionSeq.current) return
              if (!('results' in planRes)) setLayoutPlan(planRes)
            },
            () => undefined,
          )
        } else {
          setLayoutPlan(null)
        }
      },
      (err) => {
        if (!mountedRef.current || seq !== sessionSeq.current) return
        setSessionError(err instanceof Error ? err.message : String(err))
        setSessionLoading(false)
      },
    )
  }, [recoveryApi])

  // —— ZIP 导出能力探测（进会话体检详情时懒探一次） ——
  const [zipProbe, setZipProbe] = useState<SessionExportProbe | null>(null)
  const zipChecked = useRef(false)
  const ensureZipProbe = useCallback((): void => {
    if (zipChecked.current) return
    zipChecked.current = true
    diskApi.sessionExportProbe()
      .then((probe) => { if (mountedRef.current) setZipProbe(probe) })
      .catch(() => {
        if (mountedRef.current) {
          setZipProbe({ availability: 'unknown', reason: 'network-error', status: 0, path: '', checkedAt: new Date().toISOString() })
        }
      })
  }, [diskApi])

  useEffect(() => {
    mountedRef.current = true
    loadCoverage(false)
    loadSessions(false)
    return () => { mountedRef.current = false }
  }, [loadCoverage, loadSessions])

  return {
    lastCheckedAt,
    setLastCheckedAt,
    coverageReport,
    coverageLoading,
    loadCoverage,
    sessionResponse,
    sessionLoading,
    sessionError,
    layoutPlan,
    loadSessions,
    zipProbe,
    ensureZipProbe,
  }
}
