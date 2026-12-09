/**
 * Sync 2.0 区块（WS-F）：把三块视图挂到同步页底部的**装配层**。
 *
 * 为什么需要它：视图组件本身只接收数据面答案、不请求（结构性测试钉住这一点），
 * 于是「谁去取数、什么时候取、收起时取不取」必须有一个明确的持有者 —— 就是这个组件。
 * 它同时是这一片里唯一允许自持状态的文件：`open` / `loaded` / `refreshing` / 三份答案，
 * 以及写动作的三个瞬态（待确认动作 / 动作失败原因）。
 *
 * 四条硬规则（来自队长裁决与 AGENTS.md）：
 *
 * 1. **默认收起，收起态零请求。** 今天 6/10 条端点回「读不出」（缺数据源），摊开会是一屏读不出，
 *    用户会以为同步坏了。所以取数只发生在「展开」「手动刷新」「一次写动作成功后」三个时刻，
 *    没有任何轮询。
 * 2. **不做任何算术。** 百分比只在 `ui/sync-v2/progress-view.ts` 由引擎给的 `ratio` 算出；
 *    这里连 `0` 兜底都不写 —— 读不出就交给 `SyncV2UnavailableNote` 说读不出，绝不用 0 填满。
 * 3. **请求一律经由 `SyncApi`**（`getSyncV2Tasks/Dashboard/Devices`、`postSyncV2TaskAction`），
 *    本文件不出现 `fetch(`。网络/超时/端点缺失这类**没拿到数据面答案**的情况，落成
 *    `state-unreadable + request-failed`，与路由给出的「读不出」同一档。
 * 4. **写动作先过确认门**：`ConfirmDialog`（仓库唯一确认原语，初始焦点在取消按钮）。
 *    确认后发 `POST /sync/v2/tasks`；成功只刷新 `tasks` 一张卡（动作改的是队列，
 *    概览计数与设备表不跟着动），失败把原因码原样显示在任务卡下面，不静默、不假装成功。
 */

import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import type { SyncApi } from '../api/sync-api.ts'
import { Collapse } from '../../common/primitives/Motion.tsx'
import { ExpandChevron } from '../../common/primitives/Icon.tsx'
import { ConfirmDialog } from '../../common/primitives/ConfirmDialog.tsx'
import { Spinner } from '../../common/primitives/ui.tsx'
import css from '../../config-manager.module.css'
import { SyncV2Dashboard } from './SyncV2Dashboard.tsx'
import { SyncV2Devices } from './SyncV2Devices.tsx'
import { SyncV2TaskProgress } from './SyncV2TaskProgress.tsx'
import { ACTION_CONFIRM_KEYS, unavailableReasonKey } from './v2-labels.ts'
import type { SyncV2Result, SyncV2Unavailable } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2DashboardView, SyncV2DevicesView, SyncV2TaskRow } from '../../../ui/sync-v2/read-models.ts'
import type { SyncV2TaskAction } from '../../../ui/sync-v2/task-actions.ts'

export interface SyncV2SectionProps {
  /** 同步族的类型化 api（`SyncApi` 实例，由 `SyncPanel` 传入；本组件不 new、不 fetch）。 */
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /**
   * 外部刷新信号：主按钮跑完一轮 v2 任务后 +1（缺省 0 = 从不触发）。
   *
   * 只在**已经取过一次数**时生效 —— 没展开过的区块没有旧数据要更正，留给首次展开即可
   * （「缺省收起、零请求」这条不因它松动）。
   */
  refreshSignal?: number
}

/** 折叠体 id（与头部按钮的 aria-controls 配对；`Collapse` 的 id 恒有值）。 */
const BODY_ID = 'sync-v2-section-body'

/**
 * 客户端侧的「说不出」：请求没拿到数据面答案（网络失败 / 超时 / 端点没挂 / 应答体形状不符）。
 *
 * 与路由给出的 `state-unreadable` 同档同形状 —— 界面因此只有一种「读不出」的呈现，
 * 不需要再为传输失败发明第二套文案；`detail` 是 ASCII 机器碎片，人话由字典给。
 */
const REQUEST_FAILED: SyncV2Result<never> = { available: false, reason: 'state-unreadable', detail: 'request-failed' }

/** 等待确认的写动作。 */
interface PendingAction {
  readonly action: SyncV2TaskAction
  readonly taskId: string
}

/** 单条请求的兜底：成功取答案，失败取 `REQUEST_FAILED`（绝不留 `null` 假装「还没有」）。 */
function settle<R>(settled: PromiseSettledResult<SyncV2Result<R>>): SyncV2Result<R> {
  return settled.status === 'fulfilled' ? settled.value : REQUEST_FAILED
}

/** Sync 2.0 实验区块：折叠容器 + 取数 + 写动作的装配。 */
export function SyncV2Section({ api, t, refreshSignal = 0 }: SyncV2SectionProps) {
  /** 折叠态：缺省收起（页面打开时零请求）。 */
  const [open, setOpen] = useState(false)
  /** 是否已经取过一次（收起后仍保留答案，不重新请求）。 */
  const [loaded, setLoaded] = useState(false)
  /** 取数进行中（同时驱动 Dashboard 的刷新按钮态）。 */
  const [refreshing, setRefreshing] = useState(false)
  const [tasks, setTasks] = useState<SyncV2Result<SyncV2TaskRow[]> | null>(null)
  const [dashboard, setDashboard] = useState<SyncV2Result<SyncV2DashboardView> | null>(null)
  const [devices, setDevices] = useState<SyncV2Result<SyncV2DevicesView> | null>(null)
  /** 取数那一刻的「现在」（ISO）：时间说明以它为基准，随取数刷新，不自行走动。 */
  const [stampedAt, setStampedAt] = useState<string | null>(null)
  /** 已点击、等确认的写动作（null = 不弹确认框）。 */
  const [pending, setPending] = useState<PendingAction | null>(null)
  /** 上一次写动作的失败原因（原因码 + ASCII 机器碎片），成功后清空。 */
  const [actionError, setActionError] = useState<SyncV2Unavailable | null>(null)
  /**
   * 已展开执行日志的任务 id（SY-13 `log` 态）。
   *
   * 放这一层而不是视图里：`view-01` 钉死「v2 视图不自持状态」。它与 `open` 同性质 ——
   * 纯查看状态、不进数据面、不跨渲染段共享，所以不持久化、切任务不影响。
   */
  const [logOpenIds, setLogOpenIds] = useState<readonly string[]>([])
  const isLogOpen = (taskId: string): boolean => logOpenIds.includes(taskId)
  const toggleLog = (taskId: string): void => {
    setLogOpenIds((prev) => (prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]))
  }

  /** 卸载标记：await 回来后若已卸载就不再落状态（React 会对已卸载组件报警）。 */
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  /**
   * 一次拉三个端点。
   *
   * 三条并行、各自兜底：某一条传输失败只影响它自己那张卡（读不出），另外两张照常出数。
   * 没有 `catch` 到 `throw` 的路径 —— 失败落成 `REQUEST_FAILED`，由卡片自己说「读不出」。
   */
  const loadAll = async (): Promise<void> => {
    setRefreshing(true)
    /* 三条并行取数：共享同一个 `refreshing`，因此界面上只有一个刷新动作一个刷新态。 */
    const settled = await Promise.allSettled([
      api.getSyncV2Tasks(),
      api.getSyncV2Dashboard(),
      api.getSyncV2Devices(),
    ])
    if (!alive.current) return
    setTasks(settle(settled[0]))
    setDashboard(settle(settled[1]))
    setDevices(settle(settled[2]))
    setStampedAt(new Date().toISOString())
    setLoaded(true)
    setRefreshing(false)
  }

  /**
   * 只刷任务这一张卡。
   *
   * 写动作改的是队列（取消/暂停/恢复），概览五计数与设备表不因它变化 ——
   * 顺手重取那两张会制造「刚发生的事改动了设备」的错觉，也会白跑两条缺数据源的端点。
   */
  const refreshTasks = async (): Promise<void> => {
    const answer = await api.getSyncV2Tasks().then(
      (value) => value,
      () => REQUEST_FAILED as SyncV2Result<SyncV2TaskRow[]>,
    )
    if (!alive.current) return
    setTasks(answer)
    setStampedAt(new Date().toISOString())
  }

  /* 仅「已展开且还没取过」时取一次：收起态与二次展开都不发请求（零轮询）。 */
  useEffect(() => {
    if (!open || loaded) return
    void loadAll()
    // loadAll 每次渲染都是新函数标识，但它只依赖稳定的 api 与 setState，故不进依赖表。
  }, [open, loaded])

  /* 外部要求刷新（主按钮刚跑完一轮 v2 任务）：已取过数就只刷任务卡；没展开过留给首次展开。 */
  useEffect(() => {
    if (refreshSignal === 0 || !loaded) return
    void refreshTasks()
    // refreshTasks 每次渲染都是新函数标识，但它只依赖稳定的 api 与 setState，故不进依赖表。
  }, [refreshSignal])

  const toggle = (): void => { setOpen((prev) => !prev) }
  /** 点按钮：先摆确认框（此刻不发请求）。 */
  const askAction = (action: SyncV2TaskAction, taskId: string): void => {
    setActionError(null)
    setPending({ action, taskId })
  }

  /**
   * 确认后发请求。
   *
   * 拒绝（404 `not-found` / 503 `state-unreadable`）与传输失败都落进 `actionError`，
   * 由任务卡下面那行如实说出原因码 —— 不吞、不改判成成功。
   */
  const confirmAction = async (): Promise<void> => {
    if (pending === null) return
    const { action, taskId } = pending
    const answer = await api.postSyncV2TaskAction(action, taskId).then(
      (value) => value,
      () => REQUEST_FAILED as SyncV2Result<{ id: string; action: SyncV2TaskAction }>,
    )
    if (!alive.current) return
    setPending(null)
    if (!answer.available) {
      setActionError(answer)
      return
    }
    await refreshTasks()
  }

  return (
    <div className={css.v2Card}>
      <div className={css.cardTitleRow}>
        <span className={css.groupLabel}>{t('v2.section.title')}</span>
        <span className={css.statusSpacer} />
        <button
          type="button"
          className={css.iconBtn}
          data-size="sm"
          aria-expanded={open}
          aria-controls={BODY_ID}
          aria-label={open ? t('channel.collapse') : t('channel.expand')}
          title={open ? t('channel.collapse') : t('channel.expand')}
          onClick={toggle}
        >
          <ExpandChevron open={open} size={14} />
        </button>
      </div>
      <Collapse open={open} id={BODY_ID} className={css.v2Card}>
        {tasks === null || dashboard === null || devices === null ? (
          refreshing ? <Spinner label={t('common.loading')} /> : null
        ) : (
          <>
            {/* 顺序固定：任务进度（真实数据，主位）→ 概览 → 设备。每张卡各自按 result.available 如实渲染。 */}
            <SyncV2TaskProgress
              result={tasks}
              t={t}
              now={stampedAt === null ? undefined : stampedAt}
              onAction={askAction}
              logOpen={isLogOpen}
              onToggleLog={toggleLog}
            />
            {actionError === null ? null : (
              <div className={css.v2ErrorText}>
                {t('v2.task.failed')} - {t(unavailableReasonKey(actionError.reason))}
                {actionError.detail === undefined ? '' : ` (${actionError.detail})`}
              </div>
            )}
            <SyncV2Dashboard
              result={dashboard}
              t={t}
              onRefresh={() => { void loadAll() }}
              refreshing={refreshing}
            />
            <SyncV2Devices result={devices} t={t} now={stampedAt === null ? undefined : stampedAt} />
          </>
        )}
      </Collapse>
      {pending === null ? null : (
        <ConfirmDialog
          open
          title={t(ACTION_CONFIRM_KEYS[pending.action].title)}
          message={t(ACTION_CONFIRM_KEYS[pending.action].body)}
          confirmLabel={t('v2.task.confirm')}
          cancelLabel={t('common.cancel')}
          closeLabel={t('common.close')}
          danger={pending.action === 'cancel'}
          onConfirm={confirmAction}
          onCancel={() => { setPending(null) }}
        />
      )}
    </div>
  )
}
