/**
 * 运行中心（Run Center）—— task 面板的「进行中」视图（原活动抽屉第三段）。
 *
 * 为什么放在面板里而不是新页面：
 *  - 运行任务是**跨页面**的（用户可能在「市场」页时导入还在跑），而导航条容量是稀缺资源
 *    （放不下的项自动进「更多 ▾」，判定见 ui/nav-model.ts），再塞一个页签的代价大于收益；
 *  - 「活动」图标按钮在 navActions 里**任何页面都在**，状态栏那句「N 个任务进行中」也是它的入口；
 *  - 面板正文已经 `overflow-y:auto; min-height:0`，长卡片列表直接可用。
 *
 * 与「迁移历史」的边界（不合并成一个视图）：
 *  - 本视图 = 宿主 /runs 的**内存瞬时态**（终态 30 分钟后被 prune）；
 *  - 迁移历史 = 已完成操作的**持久审计**。混一页会出现「刷新后历史里少了一半」的认知撕裂。
 *
 * 数据：一次 GET /runs?scope=recent（含 running 与刚结束的），1.5s 轮询；面板关闭即卸载即停表。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import type { RunState } from '../../core/run-registry.ts'
import type { TranslateNS } from '../client-types.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { RecoveryApi } from '../recovery/recovery-api.ts'
import type { RecoveryLockStatus } from '../../ui/types.ts'
import { cancelDialogModel, runCards, runLogLineKind, runSummary, runsCenterState } from '../../ui/runs-view.ts'
import type { CancelDecision, CancelDialogModel, RunCardModel, RunCardTarget } from '../../ui/runs-view.ts'
import { runStateProgress } from '../common/feedback/run-progress.ts'
import { dialogKeyOf, isDialogStillWaiting, isStaleResponse, pickWaitingRun, pruneDismissed, runsPollIntervalMs } from './runs-center-view.ts'
import type { DialogKey } from './runs-center-view.ts'
import { Badge, Banner, Button, Card, Empty, FoldToggle } from '../common/primitives/ui.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import { Icon } from '../common/primitives/Icon.tsx'
import { SkeletonList } from '../common/feedback/Skeleton.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'

/**
 * 宿主/错误文本渲染前统一过 redact（AGENTS.md §UI 硬性规则 7；client-F4）。
 * 单列成一行：plan-text-redaction.test.ts 的「按渲染点」登记表需要一个唯一锚点。
 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

/** t() 的键类型：动态 key（runs.kind.* / runs.status.*）只能经此断言传入（与壳里 nav 标签同一写法）。 */
type CmKey = Parameters<TranslateNS<'config-manager'>>[0]

export interface RunsCenterProps {
  api: ConfigManagerApi
  /**
   * 事故恢复端口：运行中心用它显示**环境锁**状态并回收残留锁。
   * 为什么运行中心要管锁：用户报告的场景是「导入终止不了 → 锁一直被占据」——
   * 残留锁在运行中心看不见时，用户只会一遍遍点终止；把锁摆在「正在跑的任务」旁边才是它该在的位置。
   */
  recoveryApi: RecoveryApi
  t: TranslateNS<'config-manager'>
  /** 用户此前勾选的「失败不回滚」偏好：决策框默认选项跟随它（不推翻既有心智）。 */
  defaultRollbackOnError: boolean
  /** 点击可跳转的任务卡片时回调（由壳层切到对应任务页 / 主页面 / 迁移历史）。 */
  onNavigate?: (target: RunCardTarget) => void
}

/** 判断事件是否发生在卡片内部的交互按钮上（命中时不触发整卡跳转）。 */
function isNestedInteractive(target: EventTarget | null, cardEl: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false
  const hit = target.closest('button, a, input, select, textarea, [role="button"]')
  return hit !== null && hit !== cardEl
}

function badgeKind(status: RunCardModel['status']): 'ok' | 'info' | 'error' {
  if (status === 'done') return 'ok'
  if (status === 'failed') return 'error'
  return 'info'
}

export function RunsCenter({ api, recoveryApi, t, defaultRollbackOnError, onNavigate }: RunsCenterProps) {
  /** null = 首次加载中（与「空列表」区分：空列表不该闪 loading）。 */
  const [runs, setRuns] = useState<RunState[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 环境锁状态（null = 无锁事项；undefined = 还读不到）。 */
  const [lock, setLock] = useState<RecoveryLockStatus | null>(null)
  /** 读锁状态失败的原因（fail-soft：不阻断任务列表，但必须如实说一句）。 */
  const [lockError, setLockError] = useState<string | null>(null)
  /** 正在发请求的 runId（按钮 loading/防重）。 */
  const [busyId, setBusyId] = useState<string | null>(null)
  /**
   * 「重新读取」这一颗钮自己的在途态（与 busyId 分开：那个是 run 动作，这个是整表重读）。
   * 为什么要有这颗钮：轮询每 1.5s 自愈一次，但错误态里没有任何可点对象时，
   * 用户无从判断「它在自己试」还是「它认输停在这儿了」。
   */
  const [retrying, setRetrying] = useState(false)
  /**
   * 已收起执行日志的 runId（缺省 = 展开）。
   * 按 runId 记而不是一个布尔：多张卡片同屏，一个布尔会把所有日志一起收起。
   */
  const [collapsedLogs, setCollapsedLogs] = useState<ReadonlySet<string>>(new Set())
  /** 决策框当前针对的 run（null = 未打开）。 */
  const [dialogRun, setDialogRun] = useState<RunState | null>(null)
  const [decision, setDecision] = useState<CancelDecision>('rollback')
  /** 每发一次 refresh 递增的请求序号（只增不减）。 */
  const seqRef = useRef(0)
  /**
   * 两个通道各自「已落地的最高序号」：晚到的旧响应（序号 ≤ 已落地）整份丢弃。
   * 为什么按通道分开记：单通道一个计数器时，同一次 refresh 的 runs 落地就把序号占掉，
   * 紧接着自己的 lock 落地会被判成陈旧（锁状态再也写不进去）；而共用「最后一个完成的 refresh」
   * 又会让更早发出的 runs 覆盖更新的 runs。各记一份才真正满足「旧不得覆盖新」。
   */
  const runsSeqRef = useRef(0)
  const lockSeqRef = useRef(0)
  /**
   * 用户已关掉的决策框（按 dialogKeyOf 记）：同一个等待事件不再自动弹回来。
   * 必须是**组件内** ref —— 模块级单例会让多实例（多个面板/页面）互相串味。
   */
  const dismissedRef = useRef<Set<DialogKey>>(new Set())

  const refresh = useCallback(async (): Promise<void> => {
    // 序号守卫：1.5s 轮询在慢响应时必然重叠，先发的旧响应后落地会把进度条/状态改回旧值。
    const seq = seqRef.current + 1
    seqRef.current = seq
    try {
      const next = await api.runsRecent()
      // 陈旧只丢这一份数据，**不 return**：下一段是独立的锁请求，不能被 runs 通道的时序连带跳过
      // （runs 端点持续慢时锁状态会跟着停摆，lockError 长期停在旧值）。
      if (!isStaleResponse(runsSeqRef.current, seq)) {
        runsSeqRef.current = seq
        setRuns(next)
        setError(null)
      }
    } catch (err) {
      if (!isStaleResponse(runsSeqRef.current, seq)) {
        runsSeqRef.current = seq
        setError(err instanceof Error ? err.message : String(err))
      }
    }
    // 锁状态单独取：它读不到不该拖垮任务列表（但也不能静默 —— 见 lockError 的渲染）
    try {
      const status = await recoveryApi.status()
      if (!isStaleResponse(lockSeqRef.current, seq)) {
        lockSeqRef.current = seq
        setLock(status.lock ?? null)
        setLockError(null)
      }
    } catch (err) {
      if (!isStaleResponse(lockSeqRef.current, seq)) {
        lockSeqRef.current = seq
        setLockError(err instanceof Error ? err.message : String(err))
      }
    }
  }, [api, recoveryApi])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // 有运行中任务时用更短的轮询间隔（纯函数判档），结束后尽快收敛；空闲保持 1.5s。
  // 拆成独立 effect（只依赖间隔档位），不会因每轮响应换新数组而重置定时器。
  const pollMs = runsPollIntervalMs(runs)
  useEffect(() => {
    const timer = setInterval(() => { void refresh() }, pollMs)
    return () => { clearInterval(timer) }
  }, [refresh, pollMs])

  // now 每轮渲染取一次：轮询本身就每 1.5s 触发一次重渲染，相对时间因此自然更新
  const cards = runs === null ? [] : runCards(runs, { now: Date.now() })
  const summary = runs === null ? { running: 0, awaiting: 0, total: 0 } : runSummary(runs)

  /**
   * 待决策的 run 自动弹框：终止已到达安全点，界面必须马上要一个回答。
   *
   * 但「用户关掉过」必须算数：轮询每 1.5s 会送来一条新的 run 对象，只看 runs 就会把同一个
   * 等待事件反复弹出来。因此按 dialogKeyOf 记忽略集合，并每轮先裁剪掉已不在等待的键
   * （集合有界，不随历史 run 数增长）。写 ref 不触发重渲染，不存在自激循环。
   */
  useEffect(() => {
    dismissedRef.current = pruneDismissed(dismissedRef.current, runs)
    if (dialogRun !== null) {
      // 框里那条 run 已经不在等决定（宿主 5 分钟超时自动裁决 / 从别处提交 / 已结束）⇒ 必须关掉：
      // 否则它在问一个已被回答的问题，而且 dialogRun !== null 会让后面所有等待都不再自动弹。
      if (!isDialogStillWaiting(dialogRun, runs)) setDialogRun(null)
      return
    }
    const waiting = pickWaitingRun(runs, dismissedRef.current)
    if (waiting === null) return
    setDialogRun(waiting)
    setDecision(cancelDialogModel(waiting, { defaultRollbackOnError }).defaultDecision)
  }, [runs, dialogRun, defaultRollbackOnError])

  const fail = (err: unknown): void => {
    const message = redactErrorText(err)
    toast.error(t('runs.actionFailed', { message: message === '' ? t('runs.unsupported') : message }))
  }

  /**
   * 「重新读取」：显式触发同一次 refresh（不自建第二条请求路径 —— 与错误横幅的重试同源）。
   * `refresh` 自己吞异常（错误落到 error 态），所以这里只负责把按钮的点按态显示出来。
   */
  const reloadNow = async (): Promise<void> => {
    setRetrying(true)
    try { await refresh() } finally { setRetrying(false) }
  }

  /** 逐卡折叠执行日志（缺省展开；按 runId 记，互不影响）。 */
  const toggleLog = (runId: string): void => {
    setCollapsedLogs((prev) => {
      const next = new Set(prev)
      if (next.has(runId)) next.delete(runId)
      else next.add(runId)
      return next
    })
  }
  const logBodyId = (runId: string): string => `runs-log-${runId}`

  const requestCancel = async (runId: string): Promise<void> => {
    setBusyId(runId)
    try {
      await api.cancelRun(runId)
      toast.info(t('runs.cancelRequestedToast'))
      await refresh()
    } catch (err) { fail(err) } finally { setBusyId(null) }
  }

  const skipCurrent = async (runId: string): Promise<void> => {
    setBusyId(runId)
    try {
      await api.skipExecute(runId)
      toast.info(t('runs.skipRequestedToast'))
      await refresh()
    } catch (err) { fail(err) } finally { setBusyId(null) }
  }

  const submitDecision = async (): Promise<void> => {
    const run = dialogRun
    if (run === null) return
    setBusyId(run.runId)
    try {
      const res = await api.decideRunCancel(run.runId, decision)
      if (res.accepted) toast.info(t('runs.decisionAcceptedToast'))
      else toast.warn(t('runs.decisionTooLateToast'))
      // 先登记「已忽略」再关框：此刻 refresh 还没回来，runs 快照里那条 run 仍在等决定，
      // effect 重跑会立刻把框重新打开，随后 refresh 落地又因 dialogRun !== null 早退 ——
      // 框就停在一条已结案的 run 上（按钮再点只会拿到 accepted=false）。
      dismissedRef.current.add(dialogKeyOf(run))
      setDialogRun(null)
      await refresh()
    } catch (err) { fail(err) } finally { setBusyId(null) }
  }

  /** 回收残留锁（stale/corrupt 才允许；活锁由宿主按设计拒绝）。 */
  const [lockBusy, setLockBusy] = useState(false)
  const recoverLock = async (): Promise<void> => {
    setLockBusy(true)
    try {
      const res = await recoveryApi.recoverStaleLock(true)
      if (res.ok) toast.ok(t('runs.lock.recoverOk'))
      else toast.warn(t('runs.lock.recoverRefused', { state: res.state }))
      await refresh()
    } catch (err) {
      const message = redactErrorText(err)
      toast.error(t('runs.lock.recoverFailed', { message }))
    } finally { setLockBusy(false) }
  }

  /**
   * 关掉决策框 = 「这一次别再自动弹」。只按 key 记住，不按对象/时间戳：
   * 轮询送来的是新对象、新 updatedAt，按它们记等于没记（框会自己弹回来）。
   * 用户仍可从卡片上的「立即决策」手动打开 —— 忽略只关掉**自动**弹框。
   */
  const dismissDialog = (): void => {
    if (dialogRun !== null) dismissedRef.current.add(dialogKeyOf(dialogRun))
    setDialogRun(null)
  }

  const openDialog = (run: RunState): void => {
    setDialogRun(run)
    setDecision(cancelDialogModel(run, { defaultRollbackOnError }).defaultDecision)
  }

  const dialogModel: CancelDialogModel | null = dialogRun === null
    ? null
    : cancelDialogModel(dialogRun, { defaultRollbackOnError })

  /**
   * 主态标记（设计稿的 live / attention / empty / error）。
   * 只作**验收与样式钩子**，不是显隐开关：attention 态下卡片照常渲染（稿里卡片就标 `live attention`）。
   * 首载未完成时不给标记 —— 那时既不算空、也不算活，宁可没有。
   */
  const centerState = runs === null
    ? undefined
    : runsCenterState({
      cardCount: cards.length,
      failed: error !== null,
      lock: lock === null ? null : lockKind(lock.state),
    })

  return (
    <div className={css.runsCenter} data-state={centerState}>
      <div className={css.runsSummary}>
        <span className={css.runsSummaryTitle}>{t('shell.runs.title')}</span>
        {/* 设计稿 breakdown：圆点 + 文字横排，不套 Badge（Badge 自带边框与底色，
            一个汇总行挂两枚就是两圈框，把「一眼看数」变成「一眼看两个小卡片」）。
            圆点色由 data-k 给（ok / warn），与 Badge 的四态词表同源。 */}
        {summary.running > 0 && (
          <span className={css.runsSummaryItem} data-k="ok">
            <i className={css.runsSummaryDot} aria-hidden="true" />
            {t('runs.runningBadge', { count: String(summary.running) })}
          </span>
        )}
        {summary.awaiting > 0 && (
          <span className={css.runsSummaryItem} data-k="warn">
            <i className={css.runsSummaryDot} aria-hidden="true" />
            {t('runs.awaitingBadge', { count: String(summary.awaiting) })}
          </span>
        )}
        {/* 保留期是设计稿 breakdown 的常驻第三项：原先只挂在标题的 title 上 —— 悬停才看得见的说明
            等于没有，而「刚结束的只留 30 分钟」正是用户判断「要不要现在处理」的依据。
            空列表「为什么什么都没有」的常驻解释仍由下面的 <Empty>（runs.empty）承担。 */}
        <span className={css.hint}>{t('runs.retentionHint')}</span>
      </div>
      {lockError !== null && <Banner kind="warn">{t('runs.lock.readFailed', { message: redact(lockError) })}</Banner>}
      {/* 环境锁卡片：FREE 不显示（绝大多数时候是空闲，别占地方）；
          LOCKED（活锁）与残留锁一律如实显示 —— 即使锁由外部 CLI 进程持有，也能在运行中心一眼看见。 */}
      {lock !== null && lockKind(lock.state) !== 'free' && (
        <LockCard state={lock.state} busy={lockBusy} onRecover={() => { void recoverLock() }} t={t} />
      )}
      {error !== null && (
        <Banner kind="error">
          {t('runs.loadFailed', { message: redact(error) })}
          {' '}
          <Button size="sm" loading={retrying} disabled={retrying} onClick={() => { void reloadNow() }}>
            {t('runs.reread')}
          </Button>
        </Banner>
      )}
      {/* 列表已经在了、只是这一轮刷新失败：必须说一句，否则用户会把「没更新」读成「数据没变」。
          只在确实还有卡片时出现 —— 首次加载失败时这句是假的。 */}
      {error !== null && cards.length > 0 && <div className={css.hint}>{t('runs.staleList')}</div>}
      {runs === null && error === null && <SkeletonList label={t('runs.loading')} />}
      {runs !== null && cards.length === 0 && (
        <Empty>
          <span>{t('runs.empty')}</span>
          {/* 空态两句副文案，顺序即用户的追问顺序：先「过一会儿再回来还有吗」（保留期），
              再「刚才做完的那些去哪了」（迁移历史）。设计稿 empty 态同此顺序。 */}
          <span className={css.hint}>{t('runs.retentionHint')}</span>
          <span className={css.hint}>{t('runs.emptyHistoryHint')}</span>
        </Empty>
      )}
      {cards.map((card) => {
        const run = (runs ?? []).find((r) => r.runId === card.runId)
        if (run === undefined) return null
        const target = card.target
        const clickable = target !== null && onNavigate !== undefined
        const handleCardClick = clickable
          ? (event: MouseEvent<HTMLDivElement>): void => {
            if (isNestedInteractive(event.target, event.currentTarget)) return
            onNavigate(target)
          }
          : undefined
        const handleCardKeyDown = clickable
          ? (event: KeyboardEvent<HTMLDivElement>): void => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            if (isNestedInteractive(event.target, event.currentTarget)) return
            event.preventDefault()
            onNavigate(target)
          }
          : undefined
        return (
          <Card
            key={card.runId}
            className={clickable ? `${css.runsCardStack} ${css.runsCardClickable}` : css.runsCardStack}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={handleCardClick}
            onKeyDown={handleCardKeyDown}
          >
            <div className={css.runsCardHead}>
              <span className={css.runsCardTitle}>{t(card.kindLabelKey as CmKey)}</span>
              <Badge kind={badgeKind(card.status)}>{t(card.statusLabelKey as CmKey)}</Badge>
              {card.awaitingDecision && <Badge kind="warn">{t('runs.awaitingDecision')}</Badge>}
              {/* 相对时间：没有它，「正在跑」和「几小时前就结束的僵尸卡片」长得一模一样 */}
              <span className={css.runsCardTime}>{t(card.time.key as CmKey, card.time.params)}</span>
              {/* 执行日志的折叠开关（稿 live 态的「收起」）：推到卡头右端，用统一原语，
                  不手写 chevron —— 折叠体永远是 Collapse，开关只负责 aria-expanded/controls。 */}
              {card.logTail.length > 0 && (
                <>
                  <span className={css.statusSpacer} />
                  <span onClick={(e) => { e.stopPropagation() }}>
                    <FoldToggle
                      open={!collapsedLogs.has(card.runId)}
                      controls={logBodyId(card.runId)}
                      onToggle={() => { toggleLog(card.runId) }}
                      expandLabel={t('runs.logExpand')}
                      collapseLabel={t('runs.logCollapse')}
                    />
                  </span>
                </>
              )}
            </div>
            {/* 进度条与右端状态标签同排：设计稿把「执行中/已完成/已失败」放到条尾，
                颜色与填充同源（data-status 决定），不靠左端百分比自解释。 */}
            <div className={css.runsProgressRow}>
              <ProgressBar
                event={runStateProgress(run)}
                active={card.status === 'running'}
                // 失败的任务绝不能渲染成「成功绿」（结束态的默认色是 success）
                failed={card.status === 'failed'}
                t={api.t}
              />
              <span className={css.runsProgressStatus} data-status={card.status}>
                {t(card.status === 'running'
                  ? 'runs.progress.running'
                  : card.status === 'failed' ? 'runs.progress.failed' : 'runs.progress.done')}
              </span>
            </div>
            {card.syncOutcome !== null && (
              <div className={css.runsWarnNote}>
                <span>
                  {card.syncOutcome.failedSections.length > 0
                    ? (card.syncOutcome.conflictCount === undefined
                        ? t('runs.syncOutcomeSections', {
                            sections: card.syncOutcome.failedSections.join(t('common.listSeparator')),
                          })
                        : t('runs.syncOutcomeSectionsConflicts', {
                            sections: card.syncOutcome.failedSections.join(t('common.listSeparator')),
                            conflicts: String(card.syncOutcome.conflictCount),
                          }))
                    : (card.syncOutcome.conflictCount === undefined
                        ? null
                        : t('runs.syncOutcomeConflicts', { conflicts: String(card.syncOutcome.conflictCount) }))}
                </span>
              </div>
            )}
            {card.counts !== null && (
              <div className={css.runsCounts}>
                {t('runs.counts', {
                  ok: String(card.counts.ok),
                  warn: String(card.counts.warn),
                  fail: String(card.counts.fail),
                  skip: String(card.counts.skip),
                })}
              </div>
            )}
            {card.logTail.length > 0 && (
              <Collapse open={!collapsedLogs.has(card.runId)} id={logBodyId(card.runId)}>
                <div className={css.runsLogTail}>
                  {card.logTail.map((line, i) => (
                    // data-k = 设计稿的日志着色钩子（`tp-rl[data-k]`：cmd / ok / warn / fail / skip / step）。
                    // 级别由 `runLogLineKind` 从宿主写入的行首符号只读判定；行文本仍原样过 redact，不改写。
                    <div key={`${card.runId}:${i}`} className={css.runsLogLine} data-k={runLogLineKind(line)}>
                      {redact(line)}
                    </div>
                  ))}
                </div>
              </Collapse>
            )}
            {/* 终止请求已到、还没到安全点：把「等了多久」写出来，并在等太久时给出出路。
                没有这一行，用户只能看到按钮点了没反应。 */}
            {card.cancelWait !== null && (
              <div className={css.runsWarnNote}>
                <Icon name="clock" size={12} />
                <span>
                  {card.cancelWait.minutes > 0
                    ? t('runs.cancelWaiting', { minutes: String(card.cancelWait.minutes) })
                    : t('runs.cancelWaitingJustNow')}
                </span>
                {card.cancelWait.stuck && (
                  <div className={css.runsWarnNoteDetail}>{t('runs.cancelStuck')}</div>
                )}
              </div>
            )}
            {(card.canCancel || card.canSkip || card.awaitingDecision) && (
              <div className={css.runsCardActions} onClick={(e) => { e.stopPropagation() }}>
                {card.canSkip && (
                  <Button size="sm" disabled={busyId === card.runId} onClick={() => { void skipCurrent(card.runId) }}>
                    {t('import.skipCurrent')}
                  </Button>
                )}
                {card.awaitingDecision && (
                  <Button size="sm" onClick={() => { openDialog(run) }}>{t('runs.decideNow')}</Button>
                )}
                {card.canCancel && (
                  // 先发终止请求（引擎在**下一个计划项边界**暂停并把 run 置为待决策），
                  // 决策框由「发现 pendingDecision」自动弹出 —— 那时进度计数才是最终值，
                  // 用户看到的代价数字不会在等待期间继续变。
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busyId === card.runId}
                    loading={busyId === card.runId}
                    onClick={() => { void requestCancel(card.runId) }}
                  >
                    {t('runs.cancelAction')}
                  </Button>
                )}
              </div>
            )}
          </Card>
        )
      })}
      {dialogModel !== null && (
        <RunCancelDialog
          model={dialogModel}
          decision={decision}
          busy={busyId === dialogModel.runId}
          onChange={setDecision}
          onConfirm={() => { void submitDecision() }}
          onCancel={dismissDialog}
          t={t}
        />
      )}
    </div>
  )
}

/**
 * 终止决策框：让用户选「回滚」还是「保留已应用项」，并把代价讲清楚。
 *
 * 为什么不复用 ConfirmDialog：确认框只有一个「确认」出口，而这里必须表达两个**语义不同**的处置
 * （回滚 = 撤销；保留 = 留下一笔未完成的导入 + 触发启动安全审计），且默认项要跟随用户偏好。
 */
function RunCancelDialog(props: {
  model: CancelDialogModel
  decision: CancelDecision
  busy: boolean
  onChange: (d: CancelDecision) => void
  onConfirm: () => void
  onCancel: () => void
  t: TranslateNS<'config-manager'>
}) {
  const { model, decision, busy, onChange, onConfirm, onCancel, t } = props
  const cost = model.appliedCount === null || model.pendingCount === null
    ? t('runs.cancelCostUnknown')
    : t('runs.cancelCost', { applied: String(model.appliedCount), pending: String(model.pendingCount) })
  return (
    <Modal open onClose={onCancel} title={t('runs.cancelTitle')} size="sm" busy={busy}>
      <Modal.Header title={t('runs.cancelTitle')} onClose={onCancel} closeLabel={t('common.close')} closeDisabled={busy} />
      <Modal.Body scroll>
        <p className={css.hint}>{cost}</p>
        {model.options.map((option) => (
          <button
            key={option.id}
            type="button"
            className={css.runsOption}
            data-active={decision === option.id ? '' : undefined}
            aria-pressed={decision === option.id}
            disabled={busy}
            onClick={() => { onChange(option.id) }}
          >
            <span className={css.runsOptionTitle}>
              {t(option.labelKey as CmKey)}
              {option.id === model.defaultDecision && <span className={css.runsOptionTag}>{t('runs.recommended')}</span>}
            </span>
            <span className={css.runsOptionDesc}>{t(option.descKey as CmKey)}</span>
          </button>
        ))}
        {/* 「保留」的诚实边界：审计只能压低概率，不能承诺 DSH 一定能起来 */}
        <Banner kind="warn">{t('runs.cancelKeepWarn')}</Banner>
      </Modal.Body>
      <Modal.Footer>
        <Button onClick={onCancel} disabled={busy}>{t('runs.cancelAbort')}</Button>
        <span className={css.statusSpacer} />
        <Button variant="danger" onClick={onConfirm} disabled={busy} loading={busy}>{t('runs.cancelConfirm')}</Button>
      </Modal.Footer>
    </Modal>
  )
}
/**
 * 环境锁分类（宿主只给 state 字符串；这里把它翻成三种展示语义）。
 *  - free：空闲（不显示卡片）
 *  - held：被活着的持有者占用（会自行释放；**不可**回收）
 *  - attention：需用户显式处理（残留锁 / 无法判定）→ 给「回收残留锁」按钮
 */
function lockKind(state: string): 'free' | 'held' | 'attention' {
  if (state === 'FREE') return 'free'
  if (state === 'LOCKED') return 'held'
  return 'attention'
}

/**
 * 环境锁卡片：把「谁在挡着写操作」摆到正在跑的任务旁边，并给出唯一可执行的出路。
 *
 * 为什么必须分清 held / attention：宿主按设计**拒绝回收活锁**（防并发写），所以对活锁
 * 放一个「回收」按钮只会制造「点了没用」的挫败感；活锁的正确出路是「等它自己结束」，
 * 而当它正是那张「长时间等不到安全点」的导入时 —— 只能重启 DSH。
 */
function LockCard(props: {
  state: string
  busy: boolean
  onRecover: () => void
  t: TranslateNS<'config-manager'>
}) {
  const { state, busy, onRecover, t } = props
  const kind = lockKind(state)
  const attention = kind === 'attention'
  return (
    <Card className={css.runsCardStack}>
      <div className={css.runsCardHead}>
        <span className={css.runsCardTitle}>{t('runs.lock.title')}</span>
        <Badge kind={attention ? 'warn' : 'info'}>
          {attention ? t('runs.lock.needsAction') : t('runs.lock.held')}
        </Badge>
      </div>
      <div className={css.runsLockDesc}>
        {attention ? t('runs.lock.attentionDesc') : t('runs.lock.heldDesc')}
      </div>
      {attention && (
        <div className={css.runsCardActions}>
          <Button size="sm" variant="danger" loading={busy} disabled={busy} onClick={onRecover}>
            {t('runs.lock.recover')}
          </Button>
        </div>
      )}
    </Card>
  )
}
