/**
 * Sync 2.0 区块（WS-F）：把三块视图挂到同步页底部的**装配层**。
 *
 * 为什么需要它：视图组件本身只接收数据面答案、不请求（结构性测试钉住这一点），
 * 于是「谁去取数、什么时候取、收起时取不取」必须有一个明确的持有者 —— 就是这个组件。
 * 它同时是这一片里唯一允许自持状态的文件：`open` / `loaded` / `refreshing` / 三份答案。
 *
 * 三条硬规则（来自队长裁决与 AGENTS.md）：
 *
 * 1. **默认收起，收起态零请求。** 今天 6/10 条端点回「读不出」（缺数据源），摊开会是一屏读不出，
 *    用户会以为同步坏了。所以取数只发生在「展开」与「手动刷新」两个时刻，没有任何轮询。
 * 2. **不做任何算术。** 百分比只在 `ui/sync-v2/progress-view.ts` 由引擎给的 `ratio` 算出；
 *    这里连 `0` 兜底都不写 —— 读不出就交给 `SyncV2UnavailableNote` 说读不出，绝不用 0 填满。
 * 3. **请求一律经由 `SyncApi`**（`getSyncV2Tasks/Dashboard/Devices`），本文件不出现 `fetch(`。
 *    网络/超时/端点缺失这类**没拿到数据面答案**的情况，落成 `state-unreadable + request-failed`，
 *    与路由给出的「读不出」同一档，不把传输失败升级成整页红条。
 */

import { useEffect, useRef, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import type { SyncApi } from '../sync-api.ts'
import { Collapse } from '../../common/Motion.tsx'
import { ExpandChevron } from '../../common/Icon.tsx'
import { Spinner } from '../../common/ui.tsx'
import css from '../../config-manager.module.css'
import { SyncV2Dashboard } from './SyncV2Dashboard.tsx'
import { SyncV2Devices } from './SyncV2Devices.tsx'
import { SyncV2TaskProgress } from './SyncV2TaskProgress.tsx'
import type { SyncV2Result } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2DashboardView, SyncV2DevicesView, SyncV2TaskRow } from '../../../ui/sync-v2/read-models.ts'

export interface SyncV2SectionProps {
  /** 同步族的类型化 api（`SyncApi` 实例，由 `SyncPanel` 传入；本组件不 new、不 fetch）。 */
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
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

/** 单条请求的兜底：成功取答案，失败取 `REQUEST_FAILED`（绝不留 `null` 假装「还没有」）。 */
function settle<R>(settled: PromiseSettledResult<SyncV2Result<R>>): SyncV2Result<R> {
  return settled.status === 'fulfilled' ? settled.value : REQUEST_FAILED
}

/** Sync 2.0 实验区块：折叠容器 + 一次取数的装配。 */
export function SyncV2Section({ api, t }: SyncV2SectionProps) {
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

  /* 仅「已展开且还没取过」时取一次：收起态与二次展开都不发请求（零轮询）。 */
  useEffect(() => {
    if (!open || loaded) return
    void loadAll()
    // loadAll 每次渲染都是新函数标识，但它只依赖稳定的 api 与 setState，故不进依赖表。
  }, [open, loaded])

  const toggle = (): void => { setOpen((prev) => !prev) }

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
            <SyncV2TaskProgress result={tasks} t={t} now={stampedAt === null ? undefined : stampedAt} />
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
    </div>
  )
}
