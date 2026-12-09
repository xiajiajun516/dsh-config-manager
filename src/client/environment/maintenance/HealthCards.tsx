/**
 * 环境页「健康」段的四张摘要卡（稿 .p-metric-card）。
 *
 * 定位：**导航层**，不是状态层。卡片只显示数字 + 一个去向；点击 = 切到「维护与诊断」，
 * 卡片内部**不执行任何动作** —— 「确认 → 执行 → 验证」的状态机仍在 `RecoveryPanel` 里原生运行
 * （2026-12-09 立项文档 env-seg-project.md §3 的选定做法；拆卡各自承载状态机的做法已被否决）。
 *
 * 数据：四条只读接口各拉一次，用 `src/ui/` 已有的纯函数派生，**不在卡片里重算**。
 * 拿不到（能力缺失 / 接口失败 / 该字段未知）⇒ 整张卡不渲染，绝不写「—」或 0。
 */
import { useEffect, useRef, useState } from 'react'
import { buildCoverageSummary, coverageHeadlineCount } from '../../../ui/coverage/coverage-audit-view.ts'
import { sessionCardHeadline } from '../../../ui/session/session-inventory-view.ts'
import { sessionLayoutPlanCounts } from '../../../ui/session/session-layout-view.ts'
import type { SessionLayoutResponse } from '../../../ui/session/session-layout-view.ts'
import { rollbackSwitchInEffect } from '../../../ui/rollback/rollback-view.ts'
import type { RollbackListResult } from '../../../ui/rollback/rollback-view.ts'
import { Badge } from '../../common/primitives/ui.tsx'
import { bandDetailParts, healthBandView, healthTodoRows, type HealthBandView, type HealthTodoRow } from '../../recovery/recovery-view.ts'
import type { ConfigManagerApi } from '../../api.ts'
import type { LayoutRecoveryApi } from '../../recovery/recovery-api.ts'
import type { TranslateNS } from '../../client-types.ts'
import css from '../../config-manager.module.css'

/** 四张卡的去向（切到维护与诊断后由页面滚动/定位的目标块）。 */
export type HealthTarget = 'layout' | 'coverage' | 'session' | 'rollback'

export interface HealthCardsProps {
  api: ConfigManagerApi
  recoveryApi: LayoutRecoveryApi
  t: TranslateNS<'config-manager'>
  onOpen: (target: HealthTarget) => void
}

/** 一张卡的展示模型（字段全为「已知」，未知时整卡不建）。 */
interface HealthCardView {
  target: HealthTarget
  title: string
  hint: string
  value: string
  lines: { text: string; badge?: { kind: 'info' | 'ok' | 'warn' | 'error'; text: string } }[]
}

export function HealthCards({ api, recoveryApi, t, onOpen }: HealthCardsProps) {
  const mounted = useRef(true)
  const [cards, setCards] = useState<HealthCardView[]>([])
  /* 状态带（稿 `.p-band`）不是第五张卡：它在网格**上方**独占一行，混进 cards 会被两列栅格排掉 */
  const [band, setBand] = useState<HealthBandView | null>(null)
  /* 待办块（稿 `.p-todo`）：与 band 同一份 status，四行各自的名称/说明/动作都只出键 */
  const [todo, setTodo] = useState<HealthTodoRow[]>([])
  useEffect(() => () => { mounted.current = false }, [])

  useEffect(() => {
    // 四个只读源各一次；任一条失败只影响它自己那张卡（其余照常显示）。
    // 能力/方法缺失（旧宿主、夹具缺桩）也走 reject —— 绝不让同步 TypeError 打断整页渲染。
    const call = <T,>(fn: (() => Promise<T>) | undefined): Promise<T> =>
      fn === undefined ? Promise.reject(new Error('capability-missing')) : Promise.resolve().then(fn)
    const layoutFn = recoveryApi.layoutRepairSessions
    const coverageFn = api.runCoverageAudit
    const sessionsFn = recoveryApi.sessions
    const rollbackFn = recoveryApi.rollbackPoints
    /* 第 5 路：恢复状态（状态带的数据源）。与上面四路**同一批**，不新增请求轮次。 */
    const statusFn = recoveryApi.status
    void Promise.allSettled([
      call<SessionLayoutResponse>(layoutFn === undefined ? undefined : () => layoutFn.call(recoveryApi, false)),
      call(coverageFn === undefined ? undefined : () => coverageFn.call(api, {})),
      call(sessionsFn === undefined ? undefined : () => sessionsFn.call(recoveryApi)),
      call<RollbackListResult>(rollbackFn === undefined ? undefined : () => rollbackFn.call(recoveryApi)),
      call(statusFn === undefined ? undefined : () => statusFn.call(recoveryApi)),
    ]).then(([layoutRes, coverageRes, sessionRes, rollbackRes, statusRes]) => {
      if (!mounted.current) return
      const next: HealthCardView[] = []

      /* ① 布局归位：plan 里按 kind 分「需隔离 / 待选定 / 只报告」 */
      if (layoutRes.status === 'fulfilled') {
        const plan = layoutRes.value as unknown as { ok?: boolean; actions?: { kind: string }[]; needsKeep?: string[] }
        // 只有真的回传了 plan（整卡数据齐）才建卡；缺 actions 视为「能力不可用」，整卡不渲染
        if (plan?.ok === true && Array.isArray(plan.actions)) {
          /* 三项计数走纯函数（口径与稿逐字对齐：待归位 = 需隔离 + 待选定，见 `sessionLayoutPlanCounts`） */
          const counts = sessionLayoutPlanCounts(plan as never)
          next.push({
            target: 'layout',
            title: t('environment.health.layout.title'),
            hint: t('environment.health.layout.hint'),
            value: t('environment.health.layout.value', { count: String(counts.toRepair) }),
            lines: [
              { text: t('environment.health.layout.line1', { isolate: String(counts.isolate), choose: String(counts.pendingChoice) }) },
              { text: t('environment.health.layout.line2', { report: String(counts.reportOnly) }) },
            ],
          })
        }
      }

      /* ② 覆盖面体检：总数 / 已跳过 / 运行时归属 / 是否不完整 */
      if (coverageRes.status === 'fulfilled') {
        /* `runCoverageAudit()` 回的是 `CoverageAuditResponse` = `{ ok, report }`，
           而 `buildCoverageSummary()` 吃的是 report 本体（`AuditReportInput`）。
           此前把整个响应传进去 ⇒ 四个桶全 unknown ⇒ `known.length === 0` ⇒
           「覆盖面体检」卡永不渲染（稿 4 卡 / 实现 3 卡）。`ok !== true` 仍按原逻辑整卡不渲染。 */
        const response = coverageRes.value as unknown as { ok?: boolean; report?: unknown }
        const summary = response?.ok === true ? buildCoverageSummary(response.report as never) : null
        const known = summary === null ? [] : summary.buckets.filter((b) => b.count.known)
        // 一个桶都读不到 = 体检没跑过/读不出 → 整卡不渲染（不许把「未知」画成 0）
        if (summary !== null && known.length > 0) {
          /* 主数字 = **只数 covered**（稿 1,284）。求和会写成 1,380（把已跳过的 96 顶上来），
             那是「体检扫过多少」，不是「带走多少」—— 口径见 `coverageHeadlineCount`。 */
          const headline = coverageHeadlineCount(summary)
          const total = headline.known ? (headline.count ?? 0) : 0
          const skipped = summary.buckets.find((b) => b.bucket === 'skipped')?.count.count ?? null
          /* 「运行时归属」不在 `buckets` 里 —— `buildCoverageSummary()` 把它作为独立字段 `dynamic` 返回，
             从 buckets 里 find 恒 undefined ⇒ 说明行永远少一句（稿「已跳过 96 · 运行时归属 42」）。 */
          const dynamic = summary.dynamic.count.count
          const lines: HealthCardView['lines'] = []
          if (skipped !== null && dynamic !== null) {
            lines.push({ text: t('environment.health.coverage.line1', { skipped: String(skipped), dynamic: String(dynamic) }) })
          }
          if (summary.incomplete) {
            lines.push({ text: '', badge: { kind: 'warn', text: t('environment.health.coverage.partial') } })
            lines.push({ text: t('environment.health.coverage.partialNote') })
          }
          next.push({
            target: 'coverage',
            title: t('environment.health.coverage.title'),
            hint: t('environment.health.coverage.hint'),
            value: total.toLocaleString('en-US'),
            lines,
          })
        }
      }

      /* ③ 会话体检：总数 / 需处理 / 结构已校验 / 深校验与未深校验
         **主数字随状态切换**（稿：有异常先看异常）—— 判断在 `sessionCardHeadline()` 里，
         有需处理项时主数字 = 需处理数、总数并进说明行；无异常时回到「总数 + 徽章」。 */
      if (sessionRes.status === 'fulfilled') {
        const summary = sessionRes.value.summary
        const head = sessionCardHeadline(summary as never)
        next.push({
          target: 'session',
          title: t('environment.health.session.title'),
          hint: t('environment.health.session.hint'),
          value: head.headlineIsAttention
            ? t('environment.health.session.attention', { count: String(head.headlineCount) })
            : t('environment.health.session.value', { count: String(head.headlineCount) }),
          lines: head.headlineIsAttention
            ? [
              /* 有异常：一行说清「结构已校验 + 深校验」，不再挂徽章（稿的那一态没有徽章） */
              { text: t('environment.health.session.line1Attention', { count: String(summary.structurallyChecked), deep: String(summary.deepVerified) }) },
            ]
            : [
              {
                text: t('environment.health.session.line1', { count: String(summary.structurallyChecked) }),
                badge: { kind: 'ok', text: t('environment.health.session.attention', { count: String(head.needsAttention) }) },
              },
              { text: t('environment.health.session.line2', { deep: String(summary.deepVerified), unverified: String(summary.deepUnverified) }) },
            ],
        })
      }

      /* ④ 回滚点：点数 / 会话数 / 台账体积 / 开关与上限 */
      if (rollbackRes.status === 'fulfilled') {
        const res = rollbackRes.value
        const sessions = new Set(res.points.map((p) => p.sessionId)).size
        const ledgerBytes = res.storage.ledger?.bytes
        next.push({
          target: 'rollback',
          title: t('environment.health.rollback.title'),
          hint: t('environment.health.rollback.hint'),
          value: t('environment.health.rollback.value', { count: String(res.points.length) }),
          lines: [
            { text: t('environment.health.rollback.line1', { sessions: String(sessions), size: ledgerBytes === undefined ? '—' : formatBytes(ledgerBytes) }) },
            {
              text: t('environment.health.rollback.line2', {
                /* 这一行说的是**本进程**是否在留点（稿：「磁盘已开启，本进程未生效」→ 关），
                 读 `rollbackEnabled`（磁盘配置项）是读错字段 —— 见 `rollbackSwitchInEffect`。 */
              state: rollbackSwitchInEffect(res.storage) ? t('environment.health.rollback.on') : t('environment.health.rollback.off'),
                perSession: String(res.maxRecordsPerSession ?? '—'),
                global: String(res.maxRecords ?? '—'),
              }),
            },
          ],
        })
      }

      setCards(next)
      /* 状态带：拿不到状态就**不画** —— 绝不把「读不到」写成「本机状态正常」（与 t89 同口径） */
      setBand(statusRes.status === 'fulfilled' ? healthBandView(statusRes.value) : null)
      setTodo(statusRes.status === 'fulfilled' ? healthTodoRows(statusRes.value) : [])
    })
  }, [api, recoveryApi, t])

  if (cards.length === 0 && band === null && todo.length === 0) return null

  const bandDetail = band === null
    ? ''
    : bandDetailParts(band).map((part) => t(part.key, part.params)).join(t('environment.health.band.sep'))

  return (
    <>
      {band !== null && (
        <div className={css.band} data-tone={band.tone} role="status">
          <span className={css.bandDot} data-tone={band.tone} aria-hidden="true" />
          <span className={css.bandText}>
            {band.tone === 'ok'
              ? t('environment.health.band.ok')
              : `${t('environment.health.band.alert', { count: String(band.categories) })}${t('environment.health.band.headSep')}${bandDetail}`}
          </span>
          <span className={css.statusSpacer} />
          {band.actionable && (
            <button type="button" className={css.bandAction} onClick={() => { onOpen('layout') }}>
              {t('environment.health.band.action')}
            </button>
          )}
        </div>
      )}
      {todo.length > 0 && (
        <div className={css.todo} role="list">
          {todo.map((row) => (
            <div key={row.key} className={css.todoRow} role="listitem">
              <span className={css.todoName}>{t(row.key, row.params)}</span>
              <span className={css.todoMeta}>{t(row.metaKey, row.metaParams)}</span>
              <span className={css.statusSpacer} />
              {/* 只导航：健康段没有写权限编排，就地执行会把两个写入口并成一处 */}
              <button type="button" className={css.todoAction} onClick={() => { onOpen('layout') }}>
                {t(row.actionKey)}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className={css.metricGrid}>
      {cards.map((card) => (
        <button
          key={card.target}
          type="button"
          className={`${css.card} ${css.metricCard}`}
          title={card.hint}
          onClick={() => { onOpen(card.target) }}
        >
          <div className={css.groupLabel}>{card.title}</div>
          <div className={css.metricValue}>{card.value}</div>
          {card.lines.map((line, i) => (
            <div key={i} className={css.metricLine}>
              {line.badge !== undefined && <Badge kind={line.badge.kind}>{line.badge.text}</Badge>}
              {line.badge !== undefined && line.text !== '' ? ' ' : ''}
              {line.text}
            </div>
          ))}
          <div className={css.metricAction}>
            <span className={css.statusSpacer} />
            <span className={css.metricEnter}>{t('environment.health.enter')}</span>
          </div>
        </button>
      ))}
      </div>
    </>
  )
}

/** 体积文案：与页面其它处同一口径（1024 进制、一位小数）。 */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  const mb = bytes / (1024 * 1024)
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
